/* A visit is what happened on a day; a form record is a sheet a family signed.

   The patient record refuses an identity rewrite and the episode ledger refuses
   a patient re-bind, but these collections had neither: any clinical writer
   could delete an encounter, or move an encounter - or a verified form - onto a
   different patient. The delete of a verified form was already refused; the
   *re-bind* of that same verified form was not, which silently credits one
   patient's signed evidence to another.

   Synthetic hosted API only: no real account, patient, form or record is used. */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const require = createRequire(import.meta.url);
const fixture = await clinicalFixture();

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};
const db = () => fixture.state().db;
const caregiver = 'caregiver.nairobird';
const me = db().users.find((u) => u.username === caregiver);
const sameCounty = (db().patients || []).filter((p) => p && p.countyId === me.countyId);
const PATIENT = sameCounty[0].id;
const OTHER = sameCounty[1].id;
const rows = (c) => db()[c] || [];
const row = (c, id) => rows(c).find((r) => r && r.id === id);
const put = (patches, user = caregiver) => fixture.call('state', {
  method: 'PUT', token: fixture.tokens[user], body: { patches },
});
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const seed = (c, extra = {}) => fixture.change((s) => {
  s.db[c] = (s.db[c] || []).filter((r) => r.id !== `syn-keep-${c}`)
    .concat([{ id: `syn-keep-${c}`, patientId: PATIENT, countyId: me.countyId, kind: 'home_visit', summary: 'Synthetic visit summary', ...extra }]);
});

/* ---- an encounter is history ------------------------------------------- */
for (const collection of ['visits', 'encounters']) {
  seed(collection);
  const before = JSON.stringify(row(collection, `syn-keep-${collection}`));
  const res = await put([{ c: collection, id: `syn-keep-${collection}`, del: true }]);
  ok(`${collection}: a recorded encounter cannot be deleted`,
    JSON.stringify(reasons(res)) === '["clinical_history_retained"]', JSON.stringify(reasons(res)));
  ok(`${collection}: the row is untouched`, row(collection, `syn-keep-${collection}`) && JSON.stringify(row(collection, `syn-keep-${collection}`)) === before);

  const rebind = await put([{ c: collection, id: `syn-keep-${collection}`, set: { id: `syn-keep-${collection}`, patientId: OTHER } }]);
  ok(`${collection}: an encounter cannot be moved to another patient`,
    JSON.stringify(reasons(rebind)) === '["clinical_record_rebind_denied"]', JSON.stringify(reasons(rebind)));
  ok(`${collection}: it stays with the patient who was visited`, row(collection, `syn-keep-${collection}`).patientId === PATIENT);

  const rewrite = await put([{ c: collection, id: `syn-keep-${collection}`, set: { id: 'syn-renamed-visit', patientId: PATIENT } }]);
  ok(`${collection}: its identifier cannot be rewritten`,
    JSON.stringify(reasons(rewrite)) === '["clinical_record_identity_rewrite_denied"]', JSON.stringify(reasons(rewrite)));
  ok(`${collection}: no renamed row exists`, !row(collection, 'syn-renamed-visit'));
}

/* ---- a form is bound to the patient it was entered for ------------------ */
for (const status of ['draft', 'returned', 'submitted', 'verified']) {
  const id = `syn-form-${status}`;
  fixture.change((s) => {
    s.db.formRecords = (s.db.formRecords || []).filter((r) => r.id !== id)
      .concat([{ id, patientId: PATIENT, countyId: me.countyId, kind: 'home_visit', status, enteredBy: me.id }]);
  });
  const rebind = await put([{ c: 'formRecords', id, set: { id, patientId: OTHER } }]);
  ok(`a ${status} form cannot be re-bound to another patient`,
    JSON.stringify(reasons(rebind)) === '["form_patient_rebind_denied"]', JSON.stringify(reasons(rebind)));
  ok(`the ${status} form stays with its patient`, row('formRecords', id).patientId === PATIENT);
  const rewrite = await put([{ c: 'formRecords', id, set: { id: `renamed-${status}`, patientId: PATIENT } }]);
  ok(`the ${status} form cannot be given another identifier`,
    JSON.stringify(reasons(rewrite)) === '["form_identity_rewrite_denied"]', JSON.stringify(reasons(rewrite)));
}
ok('the verified form is still refused a delete by the lifecycle rule, not silently removed',
  JSON.stringify(reasons(await put([{ c: 'formRecords', id: 'syn-form-verified', del: true }]))) === '["form_verify_required"]');
ok('and an unverified form may still be discarded, so a wrong patient is corrected by re-entry',
  JSON.stringify(reasons(await put([{ c: 'formRecords', id: 'syn-form-draft', del: true }]))) === '[]' &&
  !row('formRecords', 'syn-form-draft'));

/* ---- a document upload belongs to the patient it was filed against ------ */
seed('documents');
const docRebind = await put([{ c: 'documents', id: 'syn-keep-documents', set: { id: 'syn-keep-documents', patientId: OTHER } }]);
ok('a document cannot be moved to another patient while its workflow is paused',
  JSON.stringify(reasons(docRebind)) === '["document_workflow_paused"]', JSON.stringify(reasons(docRebind)));
ok('and it stays where it was filed', row('documents', 'syn-keep-documents').patientId === PATIENT);

/* ---- the rule is precise, not a blanket --------------------------------- */
seed('visits');
const samePatient = await put([{ c: 'visits', id: 'syn-keep-visits', set: { id: 'syn-keep-visits', patientId: PATIENT, summary: 'Corrected summary after review.' } }]);
ok('re-stating the same patient on an update is not a re-bind', JSON.stringify(reasons(samePatient)) === '[]');
ok('an ordinary field correction is still accepted and stored',
  row('visits', 'syn-keep-visits').summary === 'Corrected summary after review.');
const created = await put([{ c: 'visits', id: 'syn-new-visit', set: { id: 'syn-new-visit', patientId: PATIENT, summary: 'New visit' } }]);
ok('a new encounter can still be recorded', JSON.stringify(reasons(created)) === '[]' && Boolean(row('visits', 'syn-new-visit')));
fixture.change((s) => { s.db.requests = (s.db.requests || []).filter((r) => r.id !== 'syn-wd').concat([{ id: 'syn-wd', patientId: PATIENT, status: 'open' }]); });
ok('a collection outside this rule keeps its existing behaviour',
  JSON.stringify(reasons(await put([{ c: 'requests', id: 'syn-wd', del: true }]))) === '[]');

/* ---- history is not a privilege ---------------------------------------- */
for (const user of ['mcm.kisumu', 'kisumu.admin']) {
  seed('visits', { countyId: (db().users.find((u) => u.username === user) || {}).countyId });
  fixture.change((s) => {
    const u = s.db.users.find((x) => x.username === user);
    const p = (s.db.patients || []).find((x) => x.countyId === u.countyId);
    s.db.visits = s.db.visits.map((r) => r.id === 'syn-keep-visits' ? { ...r, patientId: p.id } : r);
  });
  const res = await put([{ c: 'visits', id: 'syn-keep-visits', del: true }], user);
  ok(`${user} cannot delete a recorded encounter either`,
    JSON.stringify(reasons(res)) === '["clinical_history_retained"]', JSON.stringify(reasons(res)));
}

/* ---- a refusal says what it refused and nothing else ------------------- */
seed('visits');
const echo = await put([{ c: 'visits', id: 'syn-keep-visits', set: { id: 'syn-keep-visits', patientId: OTHER, summary: 'SYNTHETIC-REBIND-MARKER' } }]);
ok('a refusal does not echo the attempted values', !JSON.stringify(echo.body).includes('SYNTHETIC-REBIND-MARKER'));
const state = await fixture.call('state', { token: fixture.tokens[caregiver] });
ok('and the refused row is still in the state a client reads',
  (state.body.db?.visits || []).some((r) => r && r.id === 'syn-keep-visits' && r.patientId === PATIENT));

console.log(`clinical-record-identity: ${passed} checks passed`);
