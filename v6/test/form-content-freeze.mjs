/* A submitted form's content is evidence, and evidence does not change.

   The client already refuses this: forms.js:702 says "A submitted or verified
   form cannot be edited. Record an amendment or await its return for
   correction." But that refusal lives in the browser. The server's authority
   check had four branches - verified attestation, re-opening, delete, and new
   or draft/returned entry - and `submitted` matched none of them, so it fell
   through to the end and was allowed.

   Measured before the fix, against the real handler: a caregiver changed a
   submitted form's recorded weight from 40 kg to 99 kg. No refusal, no audit
   line, and the form still read as awaiting verification - while the whole
   point of that state is an attestation checked against the paper original.

   A client guard is not an authority boundary. These checks drive the server.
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
const seed = (status) => ({ id: 'FR-' + status, patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
  kind: 'patient_assessment', status, formDate: f.today, fields: { weightKg: 40 },
  enteredAt: new Date().toISOString(), demo: false });

/* Every scenario seeds a NEW record rather than re-seeding an existing one. That
   is not tidiness: re-seeding a verified form means writing content to a frozen
   record, which the fix now refuses - so a helper that did that would be
   measuring its own helper. New records are not frozen. */
let seq = 0;
const install = async (status) => {
  const id = `FR-${status}-${++seq}`;
  const st = f.state();
  const r = await f.call('state', { method: 'PUT', token: t['synthetic-assistant.localtest'], body: { patches: [
    { c: 'formRecords', id, set: { ...seed(status), id } },
  ], baseRev: st.rev } });
  assert.deepEqual((r.body.rejected || []).map((x) => x.reason), [], 'the fixture itself must be accepted');
  return id;
};
const write = async (id, set, tok) => {
  const st = f.state();
  const r = await f.call('state', { method: 'PUT', token: tok, body: { patches: [{ c: 'formRecords', id, set }], baseRev: st.rev } });
  const row = (f.state().db.formRecords || []).find((x) => x.id === id);
  return { reasons: (r.body.rejected || []).map((x) => x.reason), row };
};

/* ---- content is frozen once submitted ---------------------------------- */

for (const status of ['submitted', 'verified']) {
  const id = await install(status);
  const out = await write(id, { fields: { weightKg: 99 } }, t['caregiver.nairobird']);
  ok(`a ${status} form's recorded weight cannot be rewritten`,
    out.reasons.includes('form_content_frozen'), JSON.stringify(out.reasons));
  ok(`and the stored value is unchanged on the ${status} form`,
    out.row && out.row.fields && out.row.fields.weightKg === 40, String(out.row && out.row.fields && out.row.fields.weightKg));
  ok(`and its status did not move out of ${status}`,
    out.row && out.row.status === status, String(out.row && out.row.status));
}

/* A draft is still the author's to work on. If this ever stops working, the
   freeze has been drawn too wide and the fix has broken entry. */
const draftId = await install('draft');
const draft = await write(draftId, { fields: { weightKg: 99 } }, t['caregiver.nairobird']);
ok('a draft can still be edited', draft.reasons.length === 0, JSON.stringify(draft.reasons));
ok('and the draft keeps the new value', draft.row && draft.row.fields.weightKg === 99);

/* ---- the decisions a frozen form still needs --------------------------- */

const verifyId = await install('submitted');
const verify = await write(verifyId, { status: 'verified', verifiedBy: 'mcm.kisumu',
  verifiedAt: new Date().toISOString() }, t['mcm.kisumu']);
ok('an authorised officer can still verify a submitted form',
  verify.reasons.length === 0 && verify.row.status === 'verified', JSON.stringify(verify.reasons));

/* Returning a form for correction is the route the client's own message points
   at, so it must still work - and it must actually reopen the form. */
const backId = await install('submitted');
const sendBack = await write(backId, { status: 'returned', returnedBy: 'mcm.kisumu',
  returnedAt: new Date().toISOString(),
  returnReason: 'Synthetic: weight not legible on the paper original' }, t['mcm.kisumu']);
ok('a submitted form can still be returned for correction',
  sendBack.reasons.length === 0, JSON.stringify(sendBack.reasons));
ok('and returning it puts it back in the author\u2019s hands', sendBack.row.status === 'returned', String(sendBack.row.status));
const corrected = await write(backId, { fields: { weightKg: 41 } }, t['caregiver.nairobird']);
ok('and only then can the content be corrected',
  corrected.reasons.length === 0 && corrected.row.fields.weightKg === 41, JSON.stringify(corrected.reasons));

/* A mixed patch - content plus a state change - is refused, because the content
   half is what the raw route was being used for. */
const mixedId = await install('submitted');
const mixed = await write(mixedId, { status: 'verified', verifiedBy: 'mcm.kisumu',
  verifiedAt: new Date().toISOString(), fields: { weightKg: 99 } }, t['mcm.kisumu']);
ok('an attestation smuggled alongside a content change is refused',
  mixed.reasons.includes('form_content_frozen'), JSON.stringify(mixed.reasons));
ok('and the content is still the original', mixed.row.fields.weightKg === 40);

/* An unnamed key is content too. A form that grows a field the freeze does not
   know about must still be protected - otherwise the guard is a list and the
   next field added is a hole. */
const unknownId = await install('submitted');
const unknown = await write(unknownId, { someNewClinicalField: 'rewritten' }, t['caregiver.nairobird']);
ok('an unfamiliar content field is refused on a submitted form',
  unknown.reasons.includes('form_content_frozen'), JSON.stringify(unknown.reasons));
ok('and it was not stored',
  unknown.row && unknown.row.someNewClinicalField === undefined, JSON.stringify(unknown.row && unknown.row.someNewClinicalField));

/* A caregiver may not verify whatever the freeze says; that rule is older and
   must still answer. */
const caregiverId = await install('submitted');
const caregiverVerify = await write(caregiverId, { status: 'verified', verifiedBy: 'caregiver.nairobird',
  verifiedAt: new Date().toISOString() }, t['caregiver.nairobird']);
ok('a caregiver still cannot attest a form', caregiverVerify.reasons.length > 0, JSON.stringify(caregiverVerify.reasons));

console.log(`\n${passed} form content freeze checks passed\n`);
