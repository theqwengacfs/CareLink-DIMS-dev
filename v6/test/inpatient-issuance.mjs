/* Synthetic checks for inpatient-only issuance: the LMMK 020 inpatient sheet
   is an inpatient-only record, so CareLink will not attest one without an open
   hospital admission episode on file.

   The episode model (v6/src/episodes.js, item 8) shipped with `inpatientOnly()`
   and no callers, so the inpatient sheet could be submitted and verified while
   the patient's admission status was unknown. These checks pin the boundary:

     - a draft of the sheet is still allowed (recording paper is data entry);
     - submitting or verifying it without an open episode is refused, by
       reason, with nothing stored;
     - an episode for a different patient, or one that was discharged or
       cancelled, does not authorise it;
     - opening the episode makes submission possible, and verification is then
       refused until an episode exists;
     - no other form type and no other role is affected;
     - the refusal is audited by reason and echoes no content. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const fixture = await clinicalFixture();
const patch = (user, patches) => fixture.call('state', { method: 'PUT', token: fixture.tokens[user], body: { patches } });
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const formRecord = (id) => (fixture.state().db.formRecords || []).find((r) => r && r.id === id);
const auditDetails = () => (fixture.state().audit || []).map((a) => String(a.detail || '')).join('\n');
const auditActions = () => (fixture.state().audit || []).map((a) => String(a.action || ''));

const sheet = (id, patientId, status = 'submitted', extra = {}) => ({
  c: 'formRecords',
  id,
  set: { id, patientId, kind: 'hospital_inpatient', status, data: { conditionToday: 'SYNTHETIC-INPATIENT-PRIVATE-NOTE' }, ...extra },
});

const setEpisodes = (rows) => fixture.change((s) => { s.db.hospitalEpisodes = rows.map((r) => ({ ...r })); });
const episode = (over = {}) => ({
  id: 'epi-synthetic-long', patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
  facility: 'Synthetic County Referral Hospital', ward: 'Synthetic ward 3',
  admittedAt: '2026-11-01', admittedBy: 'fx-mcm', admittedByName: 'Synthetic MCM',
  recordedAt: '2026-11-01T08:00:00.000Z', status: 'inpatient',
  dischargedAt: null, dischargedBy: null, dischargeOutcome: null, cancelledAt: null, cancelReason: null,
  history: [{ event: 'admitted', at: '2026-11-01T08:00:00.000Z', by: 'fx-mcm', byName: 'Synthetic MCM', detail: 'Synthetic' }],
  version: 1, ...over,
});

let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed++; } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
};

setEpisodes([]);

await check('an inpatient sheet cannot be attested without an episode', async () => {
  const res = await patch('caregiver.nairobird', [sheet('synthetic-ip-unbacked', 'long')]);
  assert.equal(res.status, 200, 'an ordinary patch response is still returned');
  assert.deepEqual(reasons(res), ['inpatient_episode_required']);
  assert.equal(formRecord('synthetic-ip-unbacked'), undefined, 'a refused attestation must not be stored');
});

await check('recording the paper sheet as a draft is still possible', async () => {
  const res = await patch('caregiver.nairobird', [sheet('synthetic-ip-draft', 'long', 'draft')]);
  assert.deepEqual(reasons(res), [], 'data entry of a paper sheet is not blocked');
  assert.equal(formRecord('synthetic-ip-draft').status, 'draft');
});

await check('an episode for another patient does not authorise the sheet', async () => {
  setEpisodes([episode({ id: 'epi-other', patientId: 'short' })]);
  const res = await patch('caregiver.nairobird', [sheet('synthetic-ip-wrong-patient', 'long')]);
  assert.deepEqual(reasons(res), ['inpatient_episode_required']);
  assert.equal(formRecord('synthetic-ip-wrong-patient'), undefined);
});

await check('a discharged or cancelled episode does not authorise the sheet', async () => {
  setEpisodes([
    episode({ id: 'epi-discharged', status: 'discharged', dischargedAt: '2026-11-10', dischargeOutcome: 'recovered' }),
  ]);
  const discharged = await patch('caregiver.nairobird', [sheet('synthetic-ip-discharged', 'long')]);
  assert.deepEqual(reasons(discharged), ['inpatient_episode_required'], 'a closed episode means unknown, not inpatient');
  setEpisodes([episode({ id: 'epi-cancelled', status: 'cancelled', cancelledAt: '2026-11-02', cancelReason: 'Recorded in error' })]);
  const cancelled = await patch('caregiver.nairobird', [sheet('synthetic-ip-cancelled', 'long')]);
  assert.deepEqual(reasons(cancelled), ['inpatient_episode_required']);
  assert.equal(formRecord('synthetic-ip-discharged'), undefined);
  assert.equal(formRecord('synthetic-ip-cancelled'), undefined);
});

await check('an open episode lets the sheet be submitted, and drafts can then be submitted', async () => {
  setEpisodes([episode()]);
  const res = await patch('caregiver.nairobird', [sheet('synthetic-ip-backed', 'long')]);
  assert.deepEqual(reasons(res), []);
  assert.equal(formRecord('synthetic-ip-backed').status, 'submitted');
  const fromDraft = await patch('caregiver.nairobird', [
    { c: 'formRecords', id: 'synthetic-ip-draft', set: { status: 'submitted' } },
  ]);
  assert.deepEqual(reasons(fromDraft), [], 'a draft entered earlier can be submitted once the episode exists');
  assert.equal(formRecord('synthetic-ip-draft').status, 'submitted');
});

await check('a sheet entered before the gate cannot be verified without an episode', async () => {
  /* A submitted sheet that predates the rule: written straight into the store
     the way a legacy client would have left it. */
  fixture.change((s) => {
    s.db.formRecords = s.db.formRecords || [];
    s.db.formRecords.push({ id: 'synthetic-ip-legacy', patientId: 'short', kind: 'hospital_inpatient',
      status: 'submitted', data: { conditionToday: 'synthetic legacy' }, version: 1 });
  });
  setEpisodes([episode()]);
  const refused = await patch('mcm.kisumu', [
    { c: 'formRecords', id: 'synthetic-ip-legacy', set: { status: 'verified' } },
  ]);
  assert.deepEqual(reasons(refused), ['inpatient_episode_required'],
    'verification is the second attestation and needs the same episode');
  assert.equal(formRecord('synthetic-ip-legacy').status, 'submitted');
  setEpisodes([episode(), episode({ id: 'epi-synthetic-short', patientId: 'short' })]);
  const verified = await patch('mcm.kisumu', [
    { c: 'formRecords', id: 'synthetic-ip-legacy', set: { status: 'verified' } },
  ]);
  assert.deepEqual(reasons(verified), []);
  assert.equal(formRecord('synthetic-ip-legacy').status, 'verified');
});

await check('the gate is not a blanket form refusal', async () => {
  setEpisodes([]);
  const outpatient = await patch('caregiver.nairobird', [
    { c: 'formRecords', id: 'synthetic-op-form', set: { id: 'synthetic-op-form', patientId: 'long', kind: 'hospital_outpatient', status: 'submitted', data: { notes: 'synthetic' } } },
  ]);
  assert.deepEqual(reasons(outpatient), [], 'an outpatient sheet is not an inpatient-only record');
  const visit = await patch('caregiver.nairobird', [
    { c: 'formRecords', id: 'synthetic-home-visit', set: { id: 'synthetic-home-visit', patientId: 'long', kind: 'home_visit', status: 'submitted', data: { notes: 'synthetic' } } },
  ]);
  assert.deepEqual(reasons(visit), []);
  const assessment = await patch('synthetic-assistant.localtest', [
    { c: 'formRecords', id: 'synthetic-assessment', set: { id: 'synthetic-assessment', patientId: 'long', kind: 'patient_assessment', status: 'submitted', data: { notes: 'synthetic' } } },
  ]);
  assert.deepEqual(reasons(assessment), []);
});

await check('a clinical lead is refused by the same rule', async () => {
  setEpisodes([]);
  const res = await patch('mcm.kisumu', [sheet('synthetic-ip-mcm', 'long')]);
  assert.deepEqual(reasons(res), ['inpatient_episode_required'], 'authority to enter forms is not authority to attest an inpatient record');
  assert.equal(formRecord('synthetic-ip-mcm'), undefined);
});

await check('refusals are audited by reason and carry no content', async () => {
  const details = auditDetails();
  assert.match(details, /inpatient_episode_required/, 'the chained audit must record the refusal reason');
  assert.doesNotMatch(details, /SYNTHETIC-INPATIENT-PRIVATE-NOTE/, 'audit detail must never carry form content');
});

/* The episode ledger is what the sheet gate trusts, so the ledger has its own
   authority: admitting and discharging belong to the `care.manage` and
   `patient.discharge.approve` holders (mcm, countyadmin in this catalogue). */
const episodePatch = (over = {}) => {
  const id = over.id || 'epi-synthetic-patch';
  return {
    c: 'hospitalEpisodes',
    id,
    set: { patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
      facility: 'Synthetic Referral Hospital', ward: 'Synthetic ward 1', admittedAt: '2026-11-05',
      status: 'inpatient', history: [], version: 1, ...over, id },
  };
};
const episodesNow = () => fixture.state().db.hospitalEpisodes || [];

await check('a field role cannot open the episode that would authorise its sheet', async () => {
  setEpisodes([]);
  const res = await patch('caregiver.nairobird', [episodePatch()]);
  assert.deepEqual(reasons(res), ['episode_authority_required']);
  assert.equal(episodesNow().some((e) => e.id === 'epi-synthetic-patch'), false);
  const sheetRes = await patch('caregiver.nairobird', [sheet('synthetic-ip-forged-gate', 'long')]);
  assert.deepEqual(reasons(sheetRes), ['inpatient_episode_required'], 'with no episode the sheet is still refused');
});

await check('an admitted episode is recorded with the server’s officer and time', async () => {
  const res = await patch('mcm.kisumu', [episodePatch({ admittedBy: 'somebody-else', admittedByName: 'Somebody Else', recordedAt: '2001-01-01T00:00:00.000Z', updatedAt: '2001-01-01T00:00:00.000Z' })]);
  assert.deepEqual(reasons(res), []);
  const rec = episodesNow().find((e) => e.id === 'epi-synthetic-patch');
  assert.ok(rec, 'the episode must be stored');
  assert.equal(rec.admittedBy, 'fx-mcm', 'the admitting officer comes from the session');
  assert.notEqual(rec.recordedAt, '2001-01-01T00:00:00.000Z', 'the recording time is the server’s');
  assert.equal(rec.updatedAt === rec.recordedAt, true);
  assert.ok(auditActions().includes('hospital_episode.recorded'), 'the ledger write is in the chained audit');
  assert.doesNotMatch(auditDetails(), /Synthetic Referral Hospital/, 'audit detail carries no facility or clinical text');
});

await check('the sheet is then accepted', async () => {
  const res = await patch('caregiver.nairobird', [sheet('synthetic-ip-after-patch', 'long')]);
  assert.deepEqual(reasons(res), []);
  assert.equal(formRecord('synthetic-ip-after-patch').status, 'submitted');
});

await check('the ledger refuses a delete, a patient rebind and a second open episode', async () => {
  const del = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-synthetic-patch', del: true }]);
  assert.deepEqual(reasons(del), ['episode_ledger_server_owned']);
  const rebind = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-synthetic-patch', set: { patientId: 'short' } }]);
  assert.deepEqual(reasons(rebind), ['episode_patient_rebind_denied']);
  const second = await patch('mcm.kisumu', [episodePatch({ id: 'epi-synthetic-second' })]);
  assert.deepEqual(reasons(second), ['episode_already_inpatient']);
  assert.equal(episodesNow().some((e) => e.id === 'epi-synthetic-second'), false);
});

await check('a discharge needs an outcome and closes the sheet gate again', async () => {
  const bare = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-synthetic-patch', set: { status: 'discharged', dischargedAt: '2026-11-20' } }]);
  assert.deepEqual(reasons(bare), ['episode_outcome_required']);
  const closed = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-synthetic-patch', set: { status: 'discharged', dischargedAt: '2026-11-20', dischargeOutcome: 'recovered' } }]);
  assert.deepEqual(reasons(closed), []);
  assert.equal(episodesNow().find((e) => e.id === 'epi-synthetic-patch').status, 'discharged');
  const sheetRes = await patch('caregiver.nairobird', [sheet('synthetic-ip-after-discharge', 'long')]);
  assert.deepEqual(reasons(sheetRes), ['inpatient_episode_required'], 'a closed episode means the status is unknown again');
});

await check('an episode for a patient outside the officer’s scope is refused', async () => {
  /* The lead MCM's existing clinical reach covers Homa Bay, so this uses the
     fixture's third county rather than asserting a scope the build grants. */
  const res = await patch('mcm.kisumu', [episodePatch({ id: 'epi-synthetic-other', patientId: 'other', countyId: 'other', areaId: 'elsewhere' })]);
  assert.deepEqual(reasons(res), ['episode_scope_denied']);
  assert.equal(episodesNow().some((e) => e.id === 'epi-synthetic-other'), false);
});

await check('an existing episode may not be renamed by a patch', async () => {
  const res = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-synthetic-patch',
    set: { id: 'epi-renamed', status: 'inpatient', patientId: 'long' } }]);
  assert.deepEqual(reasons(res), ['episode_identity_rewrite_denied']);
  assert.equal(episodesNow().some((e) => e.id === 'epi-renamed'), false);
});


/* ---- the dates an episode means ------------------------------------- *
   The client refuses a future admission, an episode older than 400 days,
   a discharge dated before its admission, and a quiet rewrite of the
   admission date. The server refused none of them: measured through the
   real handler, an admission dated 2099 was stored, a discharge dated
   2020 against it was accepted (status became "discharged" on a date
   preceding the admission), and an admission dated 1990 was stored.
   That is not a cosmetic gap - an open episode is exactly what authorises
   an inpatient-only sheet, so a forged date opens the gate.

   A gate on the button is not a gate on the action. */
const freshEpisode = async (over = {}) => {
  fixture.change((s) => { s.db.hospitalEpisodes = []; });
  return patch('mcm.kisumu', [episodePatch({ id: 'epi-dated', admittedAt: '2026-11-05', ...over })]);
};
const episodeRow = () => episodesNow().find((e) => e.id === 'epi-dated') || {};

await check('the server refuses an admission dated in the future', async () => {
  const res = await freshEpisode({ admittedAt: '2099-01-01' });
  assert.deepEqual(reasons(res), ['episode_admission_date_future']);
  assert.equal(episodesNow().some((e) => e.id === 'epi-dated'), false, 'nothing is stored');
});

await check('the server refuses an episode older than the 400-day limit the client enforces', async () => {
  const res = await freshEpisode({ admittedAt: '1990-01-01' });
  assert.deepEqual(reasons(res), ['episode_admission_date_too_old']);
  assert.equal(episodesNow().some((e) => e.id === 'epi-dated'), false);
});

await check('the server refuses a discharge dated before its own admission', async () => {
  assert.deepEqual(reasons(await freshEpisode()), [], 'a valid admission first');
  const res = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-dated',
    set: { status: 'discharged', dischargedAt: '2026-11-01', dischargeOutcome: 'recovered' } }]);
  assert.deepEqual(reasons(res), ['episode_discharge_before_admission']);
  assert.equal(episodeRow().status, 'inpatient', 'the episode stays open');
  assert.equal(episodeRow().dischargedAt, undefined, 'and no discharge date is written');
});

await check('the server refuses a discharge dated in the future or not dated at all', async () => {
  assert.deepEqual(reasons(await freshEpisode()), []);
  const future = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-dated',
    set: { status: 'discharged', dischargedAt: '2099-01-01', dischargeOutcome: 'recovered' } }]);
  assert.deepEqual(reasons(future), ['episode_discharge_date_future']);
  const undated = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-dated',
    set: { status: 'discharged', dischargeOutcome: 'recovered' } }]);
  assert.deepEqual(reasons(undated), ['episode_discharge_date_required']);
  assert.equal(episodeRow().status, 'inpatient', 'neither attempt closes it');
});

await check('the admission date cannot be quietly rewritten to legitimise a later discharge', async () => {
  assert.deepEqual(reasons(await freshEpisode()), []);
  const res = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-dated',
    set: { admittedAt: '2026-10-01' } }]);
  assert.deepEqual(reasons(res), ['episode_admission_date_immutable']);
  assert.equal(episodeRow().admittedAt, '2026-11-05', 'the recorded date is unchanged');
});

await check('a properly dated admission and discharge are still accepted', async () => {
  assert.deepEqual(reasons(await freshEpisode()), []);
  const closed = await patch('mcm.kisumu', [{ c: 'hospitalEpisodes', id: 'epi-dated',
    set: { status: 'discharged', dischargedAt: '2026-11-20', dischargeOutcome: 'recovered' } }]);
  assert.deepEqual(reasons(closed), [], 'the rules refuse forgeries, not ordinary work');
  assert.equal(episodeRow().status, 'discharged');
  assert.equal(episodeRow().dischargedAt, '2026-11-20');
});

console.log(`${passed} inpatient issuance groups passed`);
