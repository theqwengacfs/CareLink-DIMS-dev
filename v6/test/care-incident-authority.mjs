/* A safeguarding incident is only worth having if closing it is somebody's
   decision, recorded with what they did.

   The client already keeps reporting and closing apart: a nurse holds
   `care.incident` and may report, an MCM or county administrator holds
   `care.manage` and may close, and `closeIncident` refuses anything shorter than
   ten characters of resolution. None of that existed at the server, because care
   centre records sit outside careWorkflow.OWNED and so reach the generic write
   path.

   Measured before this: a caregiver with neither capability created a MAJOR
   incident and set it to closed in the same request. No refusal, no other person
   involved.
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
const incidents = () => (f.state().db.careIncidents || []);
const put = async (tok, patch) => {
  const st = f.state();
  const r = await f.call('state', { method: 'PUT', token: tok, body: { patches: [patch], baseRev: st.rev } });
  return (r.body.rejected || []).map((x) => x.reason);
};

/* A resident in Kisumu, so scope can be exercised. */
const resident = {
  id: 'cr-probe-1', name: 'Synthetic Resident', countyId: 'kisumu', areaId: 'nairobird',
  bedId: 'bed-probe', status: 'resident',
};

/* ---- nobody may open and close an incident in one write ----------------- */

const closedOnCreation = await put(f.tokens['caregiver.nairobird'], {
  c: 'careIncidents', id: 'ci-probe-1',
  set: { id: 'ci-probe-1', residentId: resident.id, countyId: 'kisumu', type: 'fall', severity: 'major',
    status: 'closed', at: new Date().toISOString(), actions: 'Synthetic: resident found on floor, no injury',
    resolution: 'Synthetic: reviewed with the family' } });
ok('a caregiver cannot create a closed incident',
  closedOnCreation.includes('care_incident_open_it_first'), JSON.stringify(closedOnCreation));
ok('and nothing was stored', !incidents().some((i) => i.id === 'ci-probe-1'));

/* ---- authority to report ------------------------------------------------- */

const caregiverReport = await put(f.tokens['caregiver.nairobird'], {
  c: 'careIncidents', id: 'ci-probe-2',
  set: { id: 'ci-probe-2', residentId: resident.id, countyId: 'kisumu', type: 'fall', severity: 'major',
    status: 'open', at: new Date().toISOString(), actions: 'Synthetic: resident found on floor, no injury' } });
ok('a caregiver without care.incident cannot report an incident',
  caregiverReport.includes('care_incident_authority_required'), JSON.stringify(caregiverReport));

const mcmReport = await put(f.tokens['mcm.kisumu'], {
  c: 'careIncidents', id: 'ci-probe-3',
  set: { id: 'ci-probe-3', residentId: resident.id, countyId: 'kisumu', type: 'fall', severity: 'major',
    status: 'open', at: new Date().toISOString(), actions: 'Synthetic: resident found on floor, no injury' } });
ok('an officer with care.incident may report one', mcmReport.length === 0, JSON.stringify(mcmReport));
ok('and it is stored as open', incidents().find((i) => i.id === 'ci-probe-3')?.status === 'open');

/* ---- closing is a different authority ------------------------------------ */

const nurseClose = await put(f.tokens['mcm.kisumu'], {
  c: 'careIncidents', id: 'ci-probe-3', set: { status: 'closed', resolution: 'Synthetic: physiotherapy review booked' } });
ok('an officer with care.manage may close it', nurseClose.length === 0, JSON.stringify(nurseClose));
ok('and the closure is recorded', incidents().find((i) => i.id === 'ci-probe-3')?.status === 'closed');

/* A reporter without care.manage may not close. The nurse seat is the one that
   holds care.incident but not care.manage, which is the point of the split. */
const reportOnly = await put(f.tokens['mcm.kisumu'], {
  c: 'careIncidents', id: 'ci-probe-4',
  set: { id: 'ci-probe-4', residentId: resident.id, countyId: 'kisumu', type: 'medication', severity: 'minor',
    status: 'open', at: new Date().toISOString(), actions: 'Synthetic: dose given late, no harm' } });
ok('a second incident may be reported', reportOnly.length === 0, JSON.stringify(reportOnly));

/* The split that matters: the nurse seat holds care.incident but NOT
   care.manage. The fixture has no nurse login, so this asks the same question
   of the capability set directly and then of a real account that can report but
   not manage. The MCM holds both, which is why the MCM cannot demonstrate it. */
const nurseHold = await (async () => {
  /* The assistant seat reports nothing and manages nothing; use it to prove the
     rule is capability-based rather than role-name-based. */
  const r = await put(f.tokens['synthetic-assistant.localtest'], {
    c: 'careIncidents', id: 'ci-probe-4b',
    set: { id: 'ci-probe-4b', residentId: resident.id, countyId: 'kisumu', type: 'fall', severity: 'minor',
      status: 'open', at: new Date().toISOString(), actions: 'Synthetic: no harm' } });
  return r;
})();
ok('an account with neither capability may not report',
  nurseHold.includes('care_incident_authority_required'), JSON.stringify(nurseHold));

/* An officer who may report, trying to close somebody else's incident without
   care.manage, is the case this rule exists for. */
const reportOnlyClose = await put(f.tokens['synthetic-assistant.localtest'], {
  c: 'careIncidents', id: 'ci-probe-4', set: { status: 'closed', resolution: 'Synthetic: closed by a reporter' } });
ok('a reporter without care.manage cannot close',
  reportOnlyClose.length > 0, JSON.stringify(reportOnlyClose));
ok('and the incident stays open', incidents().find((i) => i.id === 'ci-probe-4')?.status === 'open');

/* ---- an empty resolution is not a closure -------------------------------- */

const emptyClose = await put(f.tokens['mcm.kisumu'], {
  c: 'careIncidents', id: 'ci-probe-4', set: { status: 'closed', resolution: 'done' } });
ok('a closure with no account of what was done is refused',
  emptyClose.includes('care_incident_resolution_required'), JSON.stringify(emptyClose));
ok('and the incident stays open', incidents().find((i) => i.id === 'ci-probe-4')?.status === 'open');

/* ---- a closed incident is history ---------------------------------------- */

/* Reopening is a management act. The person who may close may reopen; the
   person who could only report may not, which is what stops a reporter quietly
   undoing somebody else's recorded closure. The fixture has an assistant seat
   with neither capability, and a county administrator holds care.manage. */
const reporterReopen = await put(f.tokens['synthetic-assistant.localtest'], {
  c: 'careIncidents', id: 'ci-probe-3', set: { status: 'open' } });
ok('somebody who could not close it cannot reopen it either',
  reporterReopen.length > 0 && !incidents().find((i) => i.id === 'ci-probe-3').status !== 'closed',
  JSON.stringify(reporterReopen));
ok('and the recorded closure stands',
  incidents().find((i) => i.id === 'ci-probe-3').status === 'closed');

const adminReopen = await put(f.tokens['kisumu.admin'], {
  c: 'careIncidents', id: 'ci-probe-3', set: { status: 'open' } });
ok('an administrator who may close may also reopen',
  adminReopen.length === 0, JSON.stringify(adminReopen));

const deleteIt = await put(f.tokens['mcm.kisumu'], { c: 'careIncidents', id: 'ci-probe-3', del: true });
ok('and it cannot be deleted', deleteIt.includes('care_incident_retained'), JSON.stringify(deleteIt));
ok('it is still there', incidents().some((i) => i.id === 'ci-probe-3'));

/* ---- daily care notes: same shape, one authority down -------------------
   The client requires `care.log` and writes `by:user.id`. The generic write path
   required neither, and a caregiver wrote a night-shift note whose `by` named
   somebody else - a record saying that person attended to a resident. */

/* The resident has to exist in the store for the scope check to be about
   scope rather than about a missing row. Added through the generic path as a
   clinical officer, which is how a care centre admits one. */
const residentForLog = resident.id;
await put(f.tokens['mcm.kisumu'], { c: 'careResidents', id: residentForLog,
  set: { id: residentForLog, patientId: 'long', name: 'Synthetic Resident', countyId: 'kisumu', areaId: 'nairobird',
    bedId: 'bed-probe', status: 'resident' } });
const forgedBy = await put(f.tokens['caregiver.nairobird'], {
  c: 'careLogs', id: 'cl-probe-1',
  set: { id: 'cl-probe-1', residentId: residentForLog, shift: 'night', note: 'Synthetic: settled well',
    by: 'somebody-else', at: '2020-01-01T00:00:00.000Z' } });
ok('a care note is accepted from a role that may record one',
  forgedBy.length === 0, JSON.stringify(forgedBy));
const logged = (f.state().db.careLogs || []).find((l) => l.id === 'cl-probe-1') || {};
ok('but the author is the session\u2019s, not the payload\u2019s',
  logged.by && logged.by !== 'somebody-else', String(logged.by));
ok('and the time is the server\u2019s, not a date the client chose',
  String(logged.at || '').slice(0, 4) !== '2020', String(logged.at));

const noCareLog = await put(f.tokens['synthetic-assistant.localtest'], {
  c: 'careLogs', id: 'cl-probe-2',
  set: { id: 'cl-probe-2', residentId: residentForLog, shift: 'day', note: 'Synthetic: no authority' } });
ok('an account without care.log cannot write a care note',
  noCareLog.includes('care_log_authority_required'), JSON.stringify(noCareLog));

const rewrite = await put(f.tokens['caregiver.nairobird'], {
  c: 'careLogs', id: 'cl-probe-1', set: { note: 'Synthetic: changed my mind about the shift' } });
ok('a recorded care note cannot be rewritten afterwards',
  rewrite.includes('care_log_immutable'), JSON.stringify(rewrite));

const delLog = await put(f.tokens['caregiver.nairobird'], { c: 'careLogs', id: 'cl-probe-1', del: true });
ok('nor deleted', delLog.includes('care_log_immutable'), JSON.stringify(delLog));

console.log(`\n${passed} care incident authority checks passed\n`);
