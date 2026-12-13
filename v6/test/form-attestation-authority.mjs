/* Entering a form and attesting it are two different authorities.

   forms.js keeps them apart: a caregiver may enter paper, a second officer must
   check it against the paper copy, and the person who entered it may not also
   verify it (forms.js:766-772). On the server, attestation was only recognised
   when the status was the word `verified`, and the self-verification rule was
   not there at all.

   Measured against the handler before this: a caregiver created a draft and set
   status 'approved' with approvedBy naming themselves, and the row was accepted
   with no refusal. Whatever word a record is moved into that means "done", the
   authority required is the attesting one.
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
const users = () => f.state().db.users;
const idOf = (u) => users().find((x) => x.username === u).id;
const form = (id) => (f.state().db.formRecords || []).find((r) => r.id === id);

const put = async (tok, patch, keep) => {
  const st = f.state();
  const body = { patches: [patch], baseRev: st.rev };
  if (keep) body.keep = keep;
  const r = await f.call('state', { method: 'PUT', token: tok, body });
  return (r.body.rejected || []).map((x) => x.reason);
};
const pat = () => (f.state().db.patients || []).find((p) => p.id === 'long');

/* A caregiver enters a draft in their own area. */
const draft = { id: 'fr-attest-1', patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
  kind: 'soap', status: 'draft', title: 'Synthetic attestation probe', enteredBy: idOf('caregiver.nairobird') };
const created = await put(t['caregiver.nairobird'], { c: 'formRecords', id: draft.id, set: draft });
ok('a caregiver may still enter a draft', created.length === 0 && !!form(draft.id), JSON.stringify(created));

/* ---- attestation is not data entry ------------------------------------- */

const approveSelf = await put(t['caregiver.nairobird'], { c: 'formRecords', id: draft.id,
  set: { status: 'approved', approvedBy: idOf('caregiver.nairobird') } });
ok('a caregiver cannot attest by choosing a different status word',
  approveSelf.includes('form_verify_required'), JSON.stringify(approveSelf));
ok('and the draft is untouched', form(draft.id).status === 'draft', form(draft.id).status);

const completeSelf = await put(t['caregiver.nairobird'], { c: 'formRecords', id: draft.id,
  set: { status: 'completed' } });
ok('nor by marking it completed', completeSelf.includes('form_verify_required'), JSON.stringify(completeSelf));

const verifySelf = await put(t['caregiver.nairobird'], { c: 'formRecords', id: draft.id,
  set: { status: 'verified', verifiedBy: idOf('caregiver.nairobird') } });
ok('nor by verifying it outright', verifySelf.includes('form_verify_required'), JSON.stringify(verifySelf));

/* ---- the person who entered it cannot be the one who attests it -------- */

const submitted = await put(t['caregiver.nairobird'], { c: 'formRecords', id: draft.id, set: { status: 'submitted' } });
ok('the caregiver may submit it for checking', submitted.length === 0, JSON.stringify(submitted));

const selfVerify = await put(t['mcm.kisumu'], { c: 'formRecords', id: draft.id,
  set: { status: 'verified', verifiedBy: idOf('mcm.kisumu') } });
ok('an officer who did not enter it may verify it', selfVerify.length === 0, JSON.stringify(selfVerify));
ok('and the attestation is recorded', form(draft.id).status === 'verified'
  && form(draft.id).verifiedBy === idOf('mcm.kisumu'), JSON.stringify({ s: form(draft.id).status }));

/* Now the reverse: an officer who entered it may not verify it. The coordinator
   seat has no clinical scope for this patient, so the officer who both enters
   and would attest is the MCM - which is also the realistic case: one clinician,
   one record, nobody else on shift. */
const ownEntry = { id: 'fr-attest-2', patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
  kind: 'soap', status: 'draft', title: 'Synthetic own entry', enteredBy: idOf('mcm.kisumu') };
await put(t['mcm.kisumu'], { c: 'formRecords', id: ownEntry.id, set: ownEntry });
await put(t['mcm.kisumu'], { c: 'formRecords', id: ownEntry.id, set: { status: 'submitted' } });
const nurseSelf = await put(t['mcm.kisumu'], { c: 'formRecords', id: ownEntry.id,
  set: { status: 'verified', verifiedBy: idOf('mcm.kisumu') } });
ok('the person who entered a form cannot also verify it',
  nurseSelf.includes('form_self_verification_denied'), JSON.stringify(nurseSelf));
ok('and it is still awaiting a second officer', form(ownEntry.id).status === 'submitted', form(ownEntry.id).status);

const otherOfficer = await put(t['kisumu.admin'], { c: 'formRecords', id: ownEntry.id,
  set: { status: 'verified', verifiedBy: idOf('kisumu.admin') } });
ok('a second officer can', otherOfficer.length === 0, JSON.stringify(otherOfficer));

/* ---- the client's own path still works -------------------------------- */

const fresh = { id: 'fr-attest-3', patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
  kind: 'soap', status: 'draft', title: 'Synthetic normal path', enteredBy: idOf('caregiver.nairobird') };
await put(t['caregiver.nairobird'], { c: 'formRecords', id: fresh.id, set: fresh });
await put(t['caregiver.nairobird'], { c: 'formRecords', id: fresh.id, set: { status: 'submitted' } });
const normal = await put(t['kisumu.admin'], { c: 'formRecords', id: fresh.id,
  set: { status: 'verified', verifiedBy: idOf('kisumu.admin'), verifiedAt: new Date().toISOString() } });
ok('the ordinary enter-submit-verify path is unaffected', normal.length === 0, JSON.stringify(normal));

/* Returning a form for correction stays a verifying officer's decision. */
const returned = await put(t['mcm.kisumu'], { c: 'formRecords', id: fresh.id,
  set: { status: 'returned', returnReason: 'Synthetic: date legibility' } });
ok('a verifying officer may return it for correction', returned.length === 0, JSON.stringify(returned));

console.log(`\n${passed} form attestation authority checks passed\n`);
