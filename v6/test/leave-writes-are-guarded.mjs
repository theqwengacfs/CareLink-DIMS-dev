/* A leave roster is a decision record, and the server is what decides.

   v6/src/leave.js refuses an inverted range, insists every application starts
   `pending`, refuses a decision by the officer who applied, and refuses a person
   deciding their own leave — "another approving officer must decide it". Measured
   through the real handler with none of that on the server: an inverted range was
   stored, a garbage date was stored, and a director approved their own leave in a
   single write. That last one is self-dealing on a record the franchise depends
   on, and it is refused twice over on the client.

   The server cannot ask the client, so the same rules live there too. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const fixture = await clinicalFixture();
const patch = (user, patches) =>
  fixture.call('state', { method: 'PUT', token: fixture.tokens[user], body: { patches } });
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const rows = () => fixture.state().db.leaveRequests || [];
const row = (id) => rows().find((r) => r.id === id) || {};
const clear = () => fixture.change((s) => {
  s.db.leaveRequests = (s.db.leaveRequests || []).filter((r) => !String(r.id || '').startsWith('lv-probe'));
});
const DIRECTOR = 'synthetic-director.localtest';
const leave = (id, over = {}) => ({
  c: 'leaveRequests', id,
  set: { employeeId: 'fx-caregiver', fromDate: '2026-11-10', toDate: '2026-11-12',
    type: 'annual', reason: 'synthetic probe', status: 'pending', appliedBy: 'fx-director', ...over },
});

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

/* --- the range means something ------------------------------------------ */
{
  clear();
  const res = await patch(DIRECTOR, [leave('lv-probe-inverted',
    { fromDate: '2026-11-20', toDate: '2026-11-10' })]);
  ok('a range whose last day precedes its first is refused',
    reasons(res).join() === 'leave_range_inverted', JSON.stringify(reasons(res)));
  ok('and nothing is stored', row('lv-probe-inverted').id === undefined);
}
{
  clear();
  const res = await patch(DIRECTOR, [leave('lv-probe-garbage', { fromDate: 'not-a-date' })]);
  ok('a value that is not a date is refused',
    reasons(res).join() === 'leave_from_date_invalid', JSON.stringify(reasons(res)));
  ok('and nothing is stored', row('lv-probe-garbage').id === undefined);
}
{
  clear();
  const res = await patch(DIRECTOR, [leave('lv-probe-feb30', { fromDate: '2026-02-30' })]);
  ok('a date-shaped string that is not a real date is refused',
    reasons(res).join() === 'leave_from_date_invalid', JSON.stringify(reasons(res)));
}

/* --- an application is not an outcome ----------------------------------- */
{
  clear();
  const res = await patch(DIRECTOR, [leave('lv-probe-new-approved', { status: 'approved' })]);
  ok('a new row cannot be created already approved by the officer who applied',
    reasons(res).join() === 'leave_own_application_denied', JSON.stringify(reasons(res)));
  ok('and nothing is stored', row('lv-probe-new-approved').id === undefined);
}
{
  clear();
  const res = await patch(DIRECTOR, [leave('lv-probe-nonsense', { status: 'blessed' })]);
  ok('an unknown status is refused',
    reasons(res).join() === 'leave_status_invalid', JSON.stringify(reasons(res)));
}

/* --- nobody decides their own leave -------------------------------------- */
/* The fixture ships no employee directory, so the "your own employee record"
   rule cannot be reached here: the match is against `state.db.employees`, which
   is empty. Asserting it would be asserting a fixture that names a field the
   code never reads. What IS reachable, and is the same protection seen from the
   other side, is the applicant rule below: the officer who filed the row is the
   one the client refuses to let decide it. */
{
  const emps = fixture.state().db.employees || [];
  ok('the fixture has no employee directory, so only the applicant rule is reachable',
    emps.length === 0, `employees: ${emps.length}`);
}
{
  clear();
  assert.deepEqual(reasons(await patch(DIRECTOR, [leave('lv-probe-appliedby')])), [],
    'a colleague’s application is accepted');
  const res = await patch(DIRECTOR, [{ c: 'leaveRequests', id: 'lv-probe-appliedby',
    set: { status: 'approved' } }]);
  ok('the officer who applied may not also decide it',
    reasons(res).join() === 'leave_own_application_denied', JSON.stringify(reasons(res)));
  ok('and it stays pending', row('lv-probe-appliedby').status === 'pending');
}

/* --- another officer still can decide ----------------------------------- */
{
  clear();
  assert.deepEqual(reasons(await patch(DIRECTOR, [leave('lv-probe-colleague')])), []);
  const res = await fixture.call('state', { method: 'PUT', token: fixture.tokens.chief,
    body: { patches: [{ c: 'leaveRequests', id: 'lv-probe-colleague',
      set: { status: 'approved', decidedBy: 'fx-chief' } }] } });
  ok('a different officer approves the same application',
    (res.body.rejected || []).length === 0, JSON.stringify(res.body.rejected));
  ok('and it is recorded as approved', row('lv-probe-colleague').status === 'approved');
}
{
  clear();
  assert.deepEqual(reasons(await patch(DIRECTOR, [leave('lv-probe-valid')])), []);
  ok('a well-formed application is accepted and stored pending',
    row('lv-probe-valid').id === 'lv-probe-valid' && row('lv-probe-valid').status === 'pending');
  ok('with its dates intact',
    row('lv-probe-valid').fromDate === '2026-11-10' && row('lv-probe-valid').toDate === '2026-11-12');
}

/* --- the capability gate still holds ------------------------------------ */
{
  clear();
  const res = await patch('caregiver.nairobird', [leave('lv-probe-cg')]);
  ok('a field role with no leave authority cannot write the roster',
    reasons(res).join() === 'collection_authority_required', JSON.stringify(reasons(res)));
}

console.log(`\n${passed} leave-write checks passed\n`);
