/* Three collections the client treats as governed, and the generic write path
   did not.

   Found by listing every collection the shipped modules write and checking each
   against the server, instead of reading one module at a time. That sweep is
   what found the care notes in 6.11.64, and it is kept here as a test so the
   list cannot drift again silently.

   Measured before this, as an ordinary caregiver:
     - a work plan created with somebody else's userId
     - the head of the clinical review queue released with no reason
     - a ministry team row replaced
   All three were accepted.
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
const users = () => f.state().db.users;
const idOf = (u) => users().find((x) => x.username === u)?.id;
const put = async (tok, patch) => {
  const st = f.state();
  const r = await f.call('state', { method: 'PUT', token: tok, body: { patches: [patch], baseRev: st.rev } });
  return (r.body.rejected || []).map((x) => x.reason);
};

/* ---- a work plan belongs to one person -------------------------------- */

const otherId = idOf('mcm.kisumu');
const forged = await put(f.tokens['caregiver.nairobird'], {
  c: 'workPlans', id: 'wp-probe-1',
  set: { id: 'wp-probe-1', userId: otherId, period: '2027-01', status: 'submitted',
    objectives: 'Synthetic: written on somebody else behalf' } });
ok('a work plan cannot be created under another person\u2019s name',
  forged.includes('work_plan_owner_denied'), JSON.stringify(forged));
ok('and nothing was stored', !(f.state().db.workPlans || []).some((w) => w.id === 'wp-probe-1'));

const own = await put(f.tokens['caregiver.nairobird'], {
  c: 'workPlans', id: 'wp-probe-2',
  set: { id: 'wp-probe-2', userId: idOf('caregiver.nairobird'), period: '2027-01', status: 'submitted',
    objectives: 'Synthetic: my own plan', focus: 'Outreach', supervisorId: otherId } });
ok('a person may write their own plan', own.length === 0, JSON.stringify(own));

const overwrite = await put(f.tokens['mcm.kisumu'], {
  c: 'workPlans', id: 'wp-probe-2', set: { objectives: 'Synthetic: rewritten by a supervisor' } });
ok('somebody else cannot rewrite it, even a supervisor',
  overwrite.includes('work_plan_owner_denied'), JSON.stringify(overwrite));
ok('and the plan still says what its owner wrote',
  /my own plan/.test((f.state().db.workPlans || []).find((w) => w.id === 'wp-probe-2')?.objectives || ''));

const removed = await put(f.tokens['caregiver.nairobird'], { c: 'workPlans', id: 'wp-probe-2', del: true });
ok('and it cannot be deleted', removed.includes('work_plan_retained'), JSON.stringify(removed));

/* ---- releasing the review queue needs review authority and a reason ---- */

const noReason = await put(f.tokens['mcm.kisumu'], {
  c: 'reviewQueueReleases', id: 'rqr-probe-1',
  set: { id: 'rqr-probe-1', reviewId: 'rv-1', reason: 'skip' } });
ok('a release with no real reason is refused',
  noReason.includes('review_release_reason_required'), JSON.stringify(noReason));

const caregiverRelease = await put(f.tokens['caregiver.nairobird'], {
  c: 'reviewQueueReleases', id: 'rqr-probe-2',
  set: { id: 'rqr-probe-2', reviewId: 'rv-1', reason: 'Synthetic: releasing this one to move on' } });
ok('a caregiver cannot release the head of the queue',
  caregiverRelease.includes('review_release_authority_required'), JSON.stringify(caregiverRelease));

const forgedActor = await put(f.tokens['mcm.kisumu'], {
  c: 'reviewQueueReleases', id: 'rqr-probe-3a',
  set: { id: 'rqr-probe-3a', reviewId: 'rv-1', reason: 'Synthetic: this report needs the MCM today', releasedBy: 'somebody-else' } });
ok('a release cannot name somebody else as the releaser',
  forgedActor.includes('review_release_actor_forged'), JSON.stringify(forgedActor));

const good = await put(f.tokens['mcm.kisumu'], {
  c: 'reviewQueueReleases', id: 'rqr-probe-3',
  set: { id: 'rqr-probe-3', reviewId: 'rv-1', reason: 'Synthetic: this report needs the MCM today' } });
ok('a clinical reviewer may release one', good.length === 0, JSON.stringify(good));
const stored = (f.state().db.reviewQueueReleases || []).find((r) => r.id === 'rqr-probe-3') || {};
ok('and the releaser is the session\u2019s, not the payload\u2019s',
  stored.releasedBy === idOf('mcm.kisumu'), String(stored.releasedBy));

/* ---- ministry teams are reference data --------------------------------- */

const teamWrite = await put(f.tokens['mcm.kisumu'], {
  c: 'ministryTeams', id: 'mt-probe-1',
  set: { id: 'mt-probe-1', areaId: 'nairobird', name: 'Synthetic: invented leadership' } });
ok('a ministry team row cannot be invented',
  teamWrite.includes('ministry_team_reference_denied'), JSON.stringify(teamWrite));
ok('and none was stored', !(f.state().db.ministryTeams || []).some((t) => t.id === 'mt-probe-1'));

console.log(`\n${passed} collection write authority checks passed\n`);
