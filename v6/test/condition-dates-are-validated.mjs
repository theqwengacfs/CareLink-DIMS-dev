/* A condition's dates mean something, and the server is what decides.

   v6/src/care.js refuses a TB treatment start in the future, an expected
   completion date before that start, and a subtype that is not Pulmonary or
   Extra-pulmonary TB. The server refused none of them: measured through the real
   handler, all three were stored, and the condition register prints
   treatmentStartedAt and expectedCompletionAt to the reader as the patient's
   treatment dates.

   A gate in the console is not a gate on the record. These checks drive the
   handler, not the form. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const fixture = await clinicalFixture();
const patch = (user, patches) =>
  fixture.call('state', { method: 'PUT', token: fixture.tokens[user], body: { patches } });
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const cond = (id) => (fixture.state().db.patientConditions || []).find((r) => r.id === id) || {};
const clear = () => fixture.change((s) => {
  s.db.patientConditions = (s.db.patientConditions || []).filter((r) => !String(r.id || '').startsWith('cond-probe'));
});

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const probe = (id, details) => ({
  c: 'patientConditions', id,
  set: { patientId: 'long', key: 'tb', label: 'Tuberculosis', status: 'active', details },
});

/* --- the client's three rules, now enforced by the server ---------------- */
{
  clear();
  const res = await patch('mcm.kisumu', [probe('cond-probe-future', {
    tbType: 'Pulmonary TB', treatmentStartedAt: '2099-01-01', expectedCompletionAt: '2099-06-01' })]);
  ok('a treatment start in the future is refused',
    reasons(res).join() === 'condition_treatment_start_future', JSON.stringify(reasons(res)));
  ok('and nothing is stored', cond('cond-probe-future').id === undefined);
}
{
  clear();
  const res = await patch('mcm.kisumu', [probe('cond-probe-backward', {
    tbType: 'Pulmonary TB', treatmentStartedAt: '2026-06-01', expectedCompletionAt: '2026-01-01' })]);
  ok('an expected completion before the start is refused',
    reasons(res).join() === 'condition_completion_before_start', JSON.stringify(reasons(res)));
  ok('and nothing is stored', cond('cond-probe-backward').id === undefined);
}
{
  clear();
  const res = await patch('mcm.kisumu', [probe('cond-probe-subtype', { tbType: 'Not a real subtype' })]);
  ok('an unsupported TB subtype is refused',
    reasons(res).join() === 'condition_tb_subtype_invalid', JSON.stringify(reasons(res)));
  ok('and nothing is stored', cond('cond-probe-subtype').id === undefined);
}

/* --- shapes that are not dates at all ------------------------------------ */
{
  clear();
  const res = await patch('mcm.kisumu', [probe('cond-probe-garbage', { treatmentStartedAt: '2026-13-45' })]);
  ok('a date-shaped string that is not a real date is refused',
    reasons(res).join() === 'condition_treatment_start_invalid', JSON.stringify(reasons(res)));
}
{
  clear();
  const res = await patch('mcm.kisumu', [probe('cond-probe-partial', {
    treatmentStartedAt: '2026-06-01', expectedCompletionAt: 'soon' })]);
  ok('a completion value that is not a date is refused',
    reasons(res).join() === 'condition_treatment_completion_invalid', JSON.stringify(reasons(res)));
}

/* --- the legitimate record still lands ----------------------------------- */
{
  clear();
  const res = await patch('mcm.kisumu', [probe('cond-probe-valid', {
    tbType: 'Pulmonary TB', treatmentStartedAt: '2026-06-01', expectedCompletionAt: '2026-12-01' })]);
  ok('a properly dated TB condition is accepted', reasons(res).length === 0, JSON.stringify(reasons(res)));
  const rec = cond('cond-probe-valid');
  ok('and stored with its dates', rec.id === 'cond-probe-valid'
    && rec.details.treatmentStartedAt === '2026-06-01', JSON.stringify(rec.details || {}));
}
{
  clear();
  const res = await patch('mcm.kisumu', [probe('cond-probe-nodates', { tbType: 'Extra-pulmonary TB' })]);
  ok('a condition with no treatment dates is accepted — the rules refuse forgeries, not sparse records',
    reasons(res).length === 0, JSON.stringify(reasons(res)));
}

/* --- a non-TB condition is not caught by the TB rules --------------------- */
{
  clear();
  const res = await patch('mcm.kisumu', [{ c: 'patientConditions', id: 'cond-probe-malaria',
    set: { patientId: 'long', key: 'malaria', label: 'Malaria', status: 'confirmed',
      details: { severity: 'moderate' } } }]);
  ok('a malaria record with no TB fields is unaffected', reasons(res).length === 0, JSON.stringify(reasons(res)));
}

console.log(`\n${passed} condition-date checks passed\n`);
