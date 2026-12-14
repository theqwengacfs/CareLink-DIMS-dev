/* A paper form's lifecycle is decided by the server, in the shape the client
   actually sends.

   Three defects, all measured against the real handler rather than read:

   1. REGRESSION. The content-freeze guard (v6.11.65) refused any field on a
      submitted or verified record that was neither a content field nor named
      in FORM_WRITABLE_WHEN_FROZEN. The shipped client's verify() writes
      `verifyNote`, `publishedAt` and `publishedBy` (forms.js:774-775) and its
      returnForCorrection() writes `history` (forms.js:829) - none of the four
      was named. So the ordinary enter-submit-verify path, sent in the shape
      the browser produces, came back `["form_content_frozen"]` and the form
      stayed `submitted`: a clinician could not attest a paper form at all.
      The existing suites did not see it because they send the minimal
      `{status, verifiedBy, verifiedAt}` patch instead of the client's.

   2. A caregiver could set `status:'returned'` with their own returnReason on
      a form awaiting attestation - returning is a verifying officer's
      decision (forms.js:824).

   3. A caregiver could move a submitted form back to `draft`, after which the
      content freeze no longer applied and the recorded weight was theirs to
      rewrite: the exact edit the freeze exists to refuse, reached by changing
      the status first.

   And the attribution: actor and time fields were stored verbatim from the
   patch, so a caregiver could name somebody else as `submittedBy` on a date in
   2001 and have it recorded.

   Synthetic hosted API only: no real account, patient or record is used. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const f = await clinicalFixture();
const t = f.tokens;
const put = (user, patches) => f.call('state', { method: 'PUT', token: t[user], body: { patches } });
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const form = (id) => (f.state().db.formRecords || []).find((r) => r && r.id === id);
const idOf = (u) => (f.state().db.users || []).find((x) => x.username === u).id;

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};

let seq = 0;
/* A submitted record, seeded straight into the store the way a legacy client
   would leave it. New records are not frozen, so this is the shape a
   verification is actually taken against. */
const install = async (status = 'submitted') => {
  const id = `FR-LIFE-${++seq}`;
  f.change((s) => {
    s.db.formRecords = s.db.formRecords || [];
    s.db.formRecords.push({
      id, patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
      kind: 'patient_assessment', status, formDate: f.today,
      data: { weightKg: 40 }, enteredBy: idOf('caregiver.nairobird'),
      enteredAt: new Date().toISOString(), version: 1,
    });
  });
  return id;
};

/* ---- 1. the client's own verify and return shapes still work ----------- */

const realVerify = await install('submitted');
const now = new Date().toISOString();
const verified = await put('mcm.kisumu', [{ c: 'formRecords', id: realVerify, set: {
  status: 'verified', verifiedBy: idOf('mcm.kisumu'), verifiedAt: now,
  verifyNote: 'Checked against the paper original', publishedAt: now,
  publishedBy: idOf('mcm.kisumu'), version: 2 } }]);
ok('the client\u2019s own verify patch is accepted, not refused as frozen',
  reasons(verified).length === 0, JSON.stringify(reasons(verified)));
ok('and the form is verified with its note and publication recorded',
  form(realVerify).status === 'verified' && form(realVerify).verifyNote === 'Checked against the paper original'
    && typeof form(realVerify).publishedAt === 'string' && form(realVerify).publishedAt.length > 0,
  JSON.stringify({ s: form(realVerify).status, n: form(realVerify).verifyNote, p: form(realVerify).publishedAt }));

const realReturn = await install('submitted');
const returned = await put('mcm.kisumu', [{ c: 'formRecords', id: realReturn, set: {
  status: 'returned', returnedBy: idOf('mcm.kisumu'), returnedAt: now,
  returnReason: 'Synthetic: date not legible',
  history: [{ at: f.today, by: idOf('mcm.kisumu'), action: 'returned', reason: 'Synthetic: date not legible' }],
  version: 2 } }]);
ok('the client\u2019s own return patch is accepted', reasons(returned).length === 0,
  JSON.stringify(reasons(returned)));
ok('and the form is returned with its history entry kept',
  form(realReturn).status === 'returned' && Array.isArray(form(realReturn).history)
    && form(realReturn).history.length === 1, JSON.stringify(form(realReturn).history));

/* ---- 2. returning is a verifying officer's decision -------------------- */

const caregiverReturn = await install('submitted');
const cgReturn = await put('caregiver.nairobird', [{ c: 'formRecords', id: caregiverReturn,
  set: { status: 'returned', returnReason: 'Synthetic self-return' } }]);
ok('a caregiver cannot return a submitted form for correction',
  reasons(cgReturn).includes('form_verify_required'), JSON.stringify(reasons(cgReturn)));
ok('and it is still awaiting attestation', form(caregiverReturn).status === 'submitted');

/* ---- 3. a submitted form cannot be reopened to draft by its author ----- */

const reopen = await install('submitted');
const cgReopen = await put('caregiver.nairobird', [{ c: 'formRecords', id: reopen,
  set: { status: 'draft' } }]);
ok('a caregiver cannot reopen a submitted form to draft',
  reasons(cgReopen).includes('form_verify_required'), JSON.stringify(reasons(cgReopen)));
ok('and the status did not move', form(reopen).status === 'submitted');

/* The weight is still frozen after the refused reopen: the refusal must not
   have let the content through in the same patch. */
const sneak = await put('caregiver.nairobird', [{ c: 'formRecords', id: reopen,
  set: { status: 'draft', data: { weightKg: 99 } } }]);
ok('and a content change smuggled with the reopen is refused too',
  reasons(sneak).length > 0 && form(reopen).data.weightKg === 40, JSON.stringify(reasons(sneak)));

/* ---- returning does reopen it, and only then is the content editable --- */

const fixed = await put('caregiver.nairobird', [{ c: 'formRecords', id: realReturn,
  set: { data: { weightKg: 41 } } }]);
ok('a returned form can be corrected by its author',
  reasons(fixed).length === 0 && form(realReturn).data.weightKg === 41, JSON.stringify(reasons(fixed)));
const resubmitted = await put('caregiver.nairobird', [{ c: 'formRecords', id: realReturn,
  set: { status: 'submitted', submittedBy: idOf('caregiver.nairobird'), submittedAt: now } }]);
ok('and resubmitted for checking', reasons(resubmitted).length === 0 && form(realReturn).status === 'submitted',
  JSON.stringify(reasons(resubmitted)));

/* A draft can still be returned by a verifying officer without a form.verify
   denial blocking it, and a verifying officer may still reopen a submitted
   form to draft. */
const officerReopen = await install('submitted');
const allowed = await put('kisumu.admin', [{ c: 'formRecords', id: officerReopen,
  set: { status: 'draft' } }]);
ok('a verifying officer may reopen a submitted form to draft',
  reasons(allowed).length === 0 && form(officerReopen).status === 'draft', JSON.stringify(reasons(allowed)));

/* ---- 4. the server stamps who acted and when --------------------------- */

const stampMe = `FR-STAMP-${++seq}`;
f.change((s) => {
  s.db.formRecords.push({
    id: stampMe, patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
    kind: 'patient_assessment', status: 'draft', formDate: f.today,
    data: { weightKg: 40 }, enteredBy: idOf('caregiver.nairobird'), version: 1,
  });
});
const forgedStamp = await put('caregiver.nairobird', [{ c: 'formRecords', id: stampMe,
  set: { status: 'submitted', submittedBy: 'somebody-else', submittedAt: '2001-01-01T00:00:00.000Z' } }]);
ok('a forged submitter is accepted as a patch but not stored',
  reasons(forgedStamp).length === 0 && form(stampMe).submittedBy === idOf('caregiver.nairobird')
    && form(stampMe).submittedAt !== '2001-01-01T00:00:00.000Z',
  JSON.stringify({ by: form(stampMe).submittedBy, at: form(stampMe).submittedAt }));

const forgedVerify = await put('mcm.kisumu', [{ c: 'formRecords', id: stampMe,
  set: { status: 'verified', verifiedBy: 'somebody-else', verifiedAt: '2001-01-01T00:00:00.000Z' } }]);
ok('a forged verifier is not stored either',
  reasons(forgedVerify).length === 0 && form(stampMe).verifiedBy === idOf('mcm.kisumu')
    && form(stampMe).verifiedAt !== '2001-01-01T00:00:00.000Z',
  JSON.stringify({ by: form(stampMe).verifiedBy, at: form(stampMe).verifiedAt }));

const forgedReturn = await install('submitted');
const ret = await put('mcm.kisumu', [{ c: 'formRecords', id: forgedReturn,
  set: { status: 'returned', returnedBy: 'somebody-else', returnedAt: '2001-01-01T00:00:00.000Z',
    returnReason: 'Synthetic: illegible' } }]);
ok('the returning officer is the session, not the patch',
  reasons(ret).length === 0 && form(forgedReturn).returnedBy === idOf('mcm.kisumu')
    && form(forgedReturn).returnedAt !== '2001-01-01T00:00:00.000Z',
  JSON.stringify({ by: form(forgedReturn).returnedBy }));

/* ---- the freeze itself is unchanged ------------------------------------ */

const frozen = await install('submitted');
const rewrite = await put('caregiver.nairobird', [{ c: 'formRecords', id: frozen,
  set: { data: { weightKg: 99 } } }]);
ok('the content freeze still refuses a rewritten weight',
  reasons(rewrite).includes('form_content_frozen'), JSON.stringify(reasons(rewrite)));
ok('and the stored weight is unchanged', form(frozen).data.weightKg === 40);

console.log(`\n${passed} form lifecycle authority checks passed\n`);
