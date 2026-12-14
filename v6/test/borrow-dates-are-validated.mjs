/* A loan's dates decide whether it is overdue.

   v6/src/workplace.js derives "overdue" from `to`:

       (DB.db.borrowRequests || []).filter(r => r.status === 'approved' && r.to
         && dateOnly(r.to) < t)

   so a row whose dates are inverted or unparseable makes the loan ledger wrong
   for the person holding the book. Measured through the real handler with no
   server rule: from '2026-11-20' to '2026-11-10' stored, and from 'not-a-date'
   stored.

   The self-decision guard on this collection is already pinned by
   library-loan-durability.mjs. This file covers the dates, the ordinary request
   that must still land, and the capability the collection still requires for a
   row that is not your own. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const fixture = await clinicalFixture();
const patch = (user, patches) =>
  fixture.call('state', { method: 'PUT', token: fixture.tokens[user], body: { patches } });
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const rows = () => fixture.state().db.borrowRequests || [];
const row = (id) => rows().find((r) => r.id === id) || {};
const clear = () => fixture.change((s) => {
  s.db.borrowRequests = (s.db.borrowRequests || []).filter((r) => !String(r.id || '').startsWith('br-probe'));
});
const CAREGIVER = 'caregiver.nairobird';
const borrow = (id, over = {}) => ({
  c: 'borrowRequests', id,
  set: { itemId: 'item-1', item: 'Synthetic Book', requestedBy: 'fx-caregiver',
    requested: '2026-11-10', from: '2026-11-10', to: '2026-11-20',
    status: 'requested', ...over },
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
  const res = await patch(CAREGIVER, [borrow('br-probe-inverted',
    { from: '2026-11-20', to: '2026-11-10' })]);
  ok('a loan whose return date precedes its issue date is refused',
    reasons(res).join() === 'borrow_range_inverted', JSON.stringify(reasons(res)));
  ok('and nothing is stored', row('br-probe-inverted').id === undefined);
}
{
  clear();
  const res = await patch(CAREGIVER, [borrow('br-probe-garbage-from', { from: 'not-a-date' })]);
  ok('a value that is not a date is refused',
    reasons(res).join() === 'borrow_from_date_invalid', JSON.stringify(reasons(res)));
  ok('and nothing is stored', row('br-probe-garbage-from').id === undefined);
}
{
  clear();
  const res = await patch(CAREGIVER, [borrow('br-probe-garbage-to', { to: 'someday' })]);
  ok('the return date is held to the same rule',
    reasons(res).join() === 'borrow_to_date_invalid', JSON.stringify(reasons(res)));
}
{
  clear();
  const res = await patch(CAREGIVER, [borrow('br-probe-feb30', { from: '2026-02-30' })]);
  ok('a date-shaped string that is not a real date is refused',
    reasons(res).join() === 'borrow_from_date_invalid', JSON.stringify(reasons(res)));
}

/* --- the ordinary request still lands ----------------------------------- */
{
  clear();
  const res = await patch(CAREGIVER, [borrow('br-probe-valid')]);
  ok('an ordinary request is accepted', reasons(res).length === 0, JSON.stringify(reasons(res)));
  ok('with its dates intact and its status as asked',
    row('br-probe-valid').from === '2026-11-10'
    && row('br-probe-valid').to === '2026-11-20'
    && row('br-probe-valid').status === 'requested', JSON.stringify(row('br-probe-valid')));
}
{
  clear();
  const res = await patch(CAREGIVER, [borrow('br-probe-nodates', { from: undefined, to: undefined })]);
  ok('a request that names no dates at all is accepted — the rule refuses impossible ranges, not sparse rows',
    reasons(res).length === 0, JSON.stringify(reasons(res)));
}

/* --- the guards already in place are not disturbed ---------------------- */
{
  clear();
  const res = await patch(CAREGIVER, [borrow('br-probe-self', { status: 'approved' })]);
  ok('a person still cannot open their own loan already approved',
    reasons(res).join() === 'self_decision_not_permitted', JSON.stringify(reasons(res)));
}
{
  clear();
  const res = await patch(CAREGIVER, [borrow('br-probe-other',
    { requestedBy: 'fx-someone-else' })]);
  ok('a person still cannot write somebody else’s loan',
    reasons(res).join() === 'collection_authority_required', JSON.stringify(reasons(res)));
}

console.log(`\n${passed} borrow-date checks passed\n`);
