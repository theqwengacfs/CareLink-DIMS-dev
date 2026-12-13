/* A budget line is an append-only statement, and the server must say so.

   special_budgets.js is careful: a change never rewrites a figure, it appends a
   new version naming the one it replaced, the person, the date and the reason.
   That care was entirely client-side. `specialBudgetLines` was never registered
   in COLLECTION_CAPABILITY, so the generic write path accepted it from anybody.

   Measured against the real handler before this: a caregiver created a line of
   KES 9,999,999, and then overwrote an existing version in place - so the
   superseded amount and the reason recorded for it both disappeared. A versioned
   ledger whose history can be rewritten is not a ledger.
 */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const f = await clinicalFixture();
const t = f.tokens;
const NINE_MILLION = 9999999;

const put = async (tok, patch) => {
  const st = f.state();
  const r = await f.call('state', { method: 'PUT', token: tok, body: { patches: [patch], baseRev: st.rev } });
  return (r.body.rejected || []).map((x) => x.reason);
};
const lines = () => (f.state().db.specialBudgetLines || []);
const line = (payload) => ({ c: 'specialBudgetLines', id: payload.id, set: payload });

/* ---- who may set a budget line ----------------------------------------- */

const caregiver = await put(t['caregiver.nairobird'], line({
  id: 'sbl-caregiver-1', countyId: 'kisumu', line: 'Synthetic line', period: '2026-12',
  amount: NINE_MILLION, version: 1, currency: 'KES' }));
ok('a caregiver cannot set a budget line', caregiver.includes('collection_authority_required'), JSON.stringify(caregiver));
ok('and nothing was stored', !lines().some((l) => l.id === 'sbl-caregiver-1'));

const mcm = await put(t['mcm.kisumu'], line({
  id: 'sbl-mcm-1', countyId: 'kisumu', line: 'Synthetic line', period: '2026-12',
  amount: NINE_MILLION, version: 1, currency: 'KES' }));
ok('a clinical officer cannot set a budget line either',
  mcm.length > 0 && !lines().some((l) => l.id === 'sbl-mcm-1'), JSON.stringify(mcm));

/* ---- the authorised officer can, and the server states who did it ------ */

const financeTok = t['synthetic-finance.localtest'];
ok('the fixture has a finance seat to test with', !!financeTok);
const created = await put(financeTok, line({
  id: 'sbl-kis-2026-12-v1', countyId: 'kisumu', line: 'Synthetic outreach line', period: '2026-12',
  amount: 500000, version: 1, currency: 'KES', special: true }));
ok('a finance officer may set a budget line', created.length === 0, JSON.stringify(created));
const first = lines().find((l) => l.id === 'sbl-kis-2026-12-v1');
ok('and it was stored', !!first && first.amount === 500000);
ok('the actor is taken from the session, not from the payload',
  first && first.setBy && first.setBy !== 'caregiver' && first.setAt, JSON.stringify({ setBy: first && first.setBy }));

/* A forged actor in the payload is refused rather than silently corrected: the
   client is not entitled to claim it wrote a row it did not. */
const forged = await put(financeTok, line({
  id: 'sbl-forged-actor', countyId: 'kisumu', line: 'Synthetic forged', period: '2026-12',
  amount: 1000, version: 1, setBy: 'someone-else' }));
ok('a payload that names a different author is refused',
  forged.includes('budget_actor_forged'), JSON.stringify(forged));

/* ---- history is append-only -------------------------------------------- */

const overwrite = await put(financeTok, { c: 'specialBudgetLines', id: 'sbl-kis-2026-12-v1', set: { amount: 1 } });
ok('an existing budget version cannot be rewritten in place',
  overwrite.includes('budget_line_immutable'), JSON.stringify(overwrite));
const unchanged = lines().find((l) => l.id === 'sbl-kis-2026-12-v1');
ok('and the figure in force is unchanged', unchanged.amount === 500000, String(unchanged.amount));

const deleted = await put(financeTok, { c: 'specialBudgetLines', id: 'sbl-kis-2026-12-v1', del: true });
ok('a budget version cannot be deleted', deleted.includes('budget_line_immutable'), JSON.stringify(deleted));
ok('and it is still there', lines().some((l) => l.id === 'sbl-kis-2026-12-v1'));

/* A revision is a NEW version that names the one it replaces. */
const revision = await put(financeTok, line({
  id: 'sbl-kis-2026-12-v2', countyId: 'kisumu', line: 'Synthetic outreach line', period: '2026-12',
  amount: 750000, version: 2, currency: 'KES',
  supersedes: { id: 'sbl-kis-2026-12-v1', version: 1, amount: 500000 },
  reason: 'Synthetic mid-month increase' }));
ok('a revision is accepted as a new version', revision.length === 0, JSON.stringify(revision));
const both = lines().filter((l) => String(l.line) === 'Synthetic outreach line');
ok('and both versions are kept', both.length === 2, String(both.length));
ok('the earlier figure is still readable',
  both.some((l) => l.amount === 500000) && both.some((l) => l.amount === 750000));
ok('and the new version names what it replaced',
  both.find((l) => l.amount === 750000).supersedes.id === 'sbl-kis-2026-12-v1');

/* ---- scope ------------------------------------------------------------- */

const otherCounty = await put(financeTok, line({
  id: 'sbl-homa-1', countyId: 'homabay', line: 'Synthetic other county', period: '2026-12',
  amount: 1000, version: 1 }));
ok('a line cannot be set for a county outside the officer\u2019s scope',
  otherCounty.length > 0 && !lines().some((l) => l.id === 'sbl-homa-1'), JSON.stringify(otherCounty));

/* ---- shape ------------------------------------------------------------- */

const badAmount = await put(financeTok, line({
  id: 'sbl-bad-amount', countyId: 'kisumu', line: 'Synthetic bad', period: '2026-12',
  amount: -5, version: 1 }));
ok('a negative amount is refused', badAmount.length > 0, JSON.stringify(badAmount));

const badVersion = await put(financeTok, line({
  id: 'sbl-bad-version', countyId: 'kisumu', line: 'Synthetic bad', period: '2026-12',
  amount: 1000, version: 7 }));
ok('a client cannot claim to be writing version seven of nothing',
  badVersion.length > 0, JSON.stringify(badVersion));

console.log(`\n${passed} budget line authority checks passed\n`);
