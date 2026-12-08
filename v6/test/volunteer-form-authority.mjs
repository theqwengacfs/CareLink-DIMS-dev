/* Synthetic checks for volunteer (CHW) form authority. No real volunteers,
   patients or registrations are used; every account is a fixture seat.

   Before this gate, `chw` was simply a role in FORM_CREATE_ROLES: a seat that
   had learned a password could enter any paper form, anywhere in the county,
   with nothing recording whether the person was still an active volunteer or
   who had registered them. These checks pin the replacement boundary:

     - a CHW with no registration record enters nothing;
     - an incomplete or inactive registration enters nothing;
     - a registered CHW enters home visits only, inside the areas its
       registration names, and never for a patient outside its county;
     - a registered CHW still cannot verify, reopen or delete a verified form;
     - the area is taken from the patient record, not from the patch;
     - refusals are audited by reason and never echo the attempted content;
     - every other role is untouched by the gate. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const VOLUNTEER_ACCOUNTS = [
  { id: 'fx-chw-unregistered', username: 'synthetic-chw-unregistered.localtest', roleId: 'chw', countyId: 'kisumu', areaIds: ['nairobird'] },
  { id: 'fx-chw-registered', username: 'synthetic-chw-registered.localtest', roleId: 'chw', countyId: 'kisumu', areaIds: ['nairobird'] },
  { id: 'fx-chw-suspended', username: 'synthetic-chw-suspended.localtest', roleId: 'chw', countyId: 'kisumu', areaIds: ['nairobird'] },
  { id: 'fx-chw-invalid', username: 'synthetic-chw-invalid.localtest', roleId: 'chw', countyId: 'kisumu', areaIds: ['nairobird'] },
];

const fixture = await clinicalFixture({ extraAccounts: VOLUNTEER_ACCOUNTS });

const REGISTRATION = {
  kind: 'chw',
  areas: ['nairobird'],
  status: 'active',
  registeredBy: 'fx-coordinator',
  registeredAt: '2026-02-14',
};

/* Only the two healthy/inactive seats and one deliberately incomplete record
   start with a registration; the fourth seat stays unregistered. */
fixture.change((s) => {
  const set = (id, volunteer) => {
    const user = s.db.users.find((u) => u && u.id === id);
    assert.ok(user, `${id} must exist in the fixture`);
    user.volunteer = volunteer;
  };
  set('fx-chw-registered', { ...REGISTRATION });
  set('fx-chw-suspended', { ...REGISTRATION, status: 'suspended' });
  set('fx-chw-invalid', { kind: 'chw', areas: [], status: 'active', registeredBy: '', registeredAt: '' });
});

const patch = (user, patches) => fixture.call('state', { method: 'PUT', token: fixture.tokens[user], body: { patches } });
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const formRecord = (id) => (fixture.state().db.formRecords || []).find((r) => r && r.id === id);
const auditDetails = () => (fixture.state().audit || []).map((a) => String(a.detail || ''));

const homeVisit = (id, patientId, extra = {}) => ({
  c: 'formRecords',
  id,
  set: { id, patientId, kind: 'home_visit', status: 'draft', data: { conditionToday: 'SYNTHETIC-VOLUNTEER-PRIVATE-NOTE' }, ...extra },
});

const checks = [];
const check = async (name, fn) => {
  try {
    await fn();
    checks.push(name);
  } catch (error) {
    error.message = `${name}: ${error.message}`;
    throw error;
  }
};

/* An unregistered volunteer holds the `chw` role and nothing else. */
await check('an unregistered CHW enters no form at all', async () => {
  const res = await patch('synthetic-chw-unregistered.localtest', [homeVisit('synthetic-chw-unregistered-visit', 'long')]);
  assert.equal(res.status, 200, 'an ordinary patch response is still returned');
  assert.deepEqual(reasons(res), ['volunteer_not_registered']);
  assert.equal(formRecord('synthetic-chw-unregistered-visit'), undefined, 'a refused write must not be stored');
});

await check('a malformed registration fails closed', async () => {
  const res = await patch('synthetic-chw-invalid.localtest', [homeVisit('synthetic-chw-invalid-visit', 'long')]);
  assert.deepEqual(reasons(res), ['volunteer_registration_invalid']);
  assert.equal(formRecord('synthetic-chw-invalid-visit'), undefined);
});

await check('an inactive registration enters nothing', async () => {
  const res = await patch('synthetic-chw-suspended.localtest', [homeVisit('synthetic-chw-suspended-visit', 'long')]);
  assert.deepEqual(reasons(res), ['volunteer_registration_inactive']);
  assert.equal(formRecord('synthetic-chw-suspended-visit'), undefined);
});

await check('a registered CHW enters a home visit for a patient in a covered area', async () => {
  const res = await patch('synthetic-chw-registered.localtest', [homeVisit('synthetic-chw-visit', 'long')]);
  assert.deepEqual(reasons(res), [], 'the registered volunteer must keep working');
  const rec = formRecord('synthetic-chw-visit');
  assert.ok(rec, 'the accepted write must be stored');
  assert.equal(rec.kind, 'home_visit');
  assert.equal(rec.status, 'draft');
});

await check('the patient record, not the patch, decides the area', async () => {
  const res = await patch('synthetic-chw-registered.localtest', [
    homeVisit('synthetic-chw-spoofed-area', 'otherarea', { areaId: 'nairobird', countyId: 'kisumu' }),
  ]);
  assert.deepEqual(reasons(res), ['volunteer_area_denied'],
    'a spoofed area/county on the patch must not widen the registration');
  assert.equal(formRecord('synthetic-chw-spoofed-area'), undefined);
});

await check('an area outside the registration is refused', async () => {
  const res = await patch('synthetic-chw-registered.localtest', [homeVisit('synthetic-chw-other-area', 'otherarea')]);
  assert.deepEqual(reasons(res), ['volunteer_area_denied']);
  assert.equal(formRecord('synthetic-chw-other-area'), undefined);
});

await check('a patient in another county is refused', async () => {
  const res = await patch('synthetic-chw-registered.localtest', [
    homeVisit('synthetic-chw-other-county', 'homa', { areaId: 'nairobird', countyId: 'kisumu' }),
  ]);
  assert.deepEqual(reasons(res), ['volunteer_area_denied']);
});

await check('a task outside the registration is refused', async () => {
  for (const [kind, id] of [['hospital_inpatient', 'synthetic-chw-inpatient'], ['patient_assessment', 'synthetic-chw-assessment'], ['discharge', 'synthetic-chw-discharge']]) {
    const res = await patch('synthetic-chw-registered.localtest', [
      { c: 'formRecords', id, set: { id, patientId: 'long', kind, status: 'draft', data: { notes: 'synthetic' } } },
    ]);
    assert.deepEqual(reasons(res), ['volunteer_task_denied'], `${kind} is not a volunteer task`);
    assert.equal(formRecord(id), undefined);
  }
});

await check('an unlabelled record is not a volunteer task by default', async () => {
  const res = await patch('synthetic-chw-registered.localtest', [
    { c: 'formRecords', id: 'synthetic-chw-unlabelled', set: { id: 'synthetic-chw-unlabelled', patientId: 'long', status: 'draft' } },
  ]);
  assert.deepEqual(reasons(res), ['volunteer_task_denied']);
});

await check('a patient that is not in the register is refused', async () => {
  const res = await patch('synthetic-chw-registered.localtest', [homeVisit('synthetic-chw-ghost', 'synthetic-patient-that-does-not-exist')]);
  assert.deepEqual(reasons(res), ['volunteer_patient_unknown']);
});

await check('a registered CHW still cannot verify a form', async () => {
  const submitted = await patch('synthetic-chw-registered.localtest', [homeVisit('synthetic-chw-submitted', 'long', { status: 'submitted' })]);
  assert.deepEqual(reasons(submitted), [], 'submission is a form.create act and stays allowed');
  const verify = await patch('synthetic-chw-registered.localtest', [
    { c: 'formRecords', id: 'synthetic-chw-submitted', set: { status: 'verified' } },
  ]);
  assert.deepEqual(reasons(verify), ['form_verify_required'], 'registration never confers verification');
  assert.equal(formRecord('synthetic-chw-submitted').status, 'submitted', 'the refused attestation must not be stored');
});

await check('a registered CHW may still discard its own draft', async () => {
  const res = await patch('synthetic-chw-registered.localtest', [
    homeVisit('synthetic-chw-discard', 'long'),
  ]);
  assert.deepEqual(reasons(res), []);
  const discard = await patch('synthetic-chw-registered.localtest', [{ c: 'formRecords', id: 'synthetic-chw-discard', del: true }]);
  assert.deepEqual(reasons(discard), [], 'discarding an unverified draft is still form.create');
  assert.equal(formRecord('synthetic-chw-discard'), undefined);
});

await check('withdrawing the registration stops the same signed-in session', async () => {
  fixture.change((s) => {
    const user = s.db.users.find((u) => u && u.id === 'fx-chw-registered');
    user.volunteer = { ...user.volunteer, status: 'ended' };
  });
  try {
    const res = await patch('synthetic-chw-registered.localtest', [homeVisit('synthetic-chw-after-end', 'long')]);
    assert.deepEqual(reasons(res), ['volunteer_registration_inactive']);
    assert.equal(formRecord('synthetic-chw-after-end'), undefined);
  } finally {
    fixture.change((s) => {
      const user = s.db.users.find((u) => u && u.id === 'fx-chw-registered');
      user.volunteer = { ...REGISTRATION };
    });
  }
});

await check('refusals are audited by reason and echo no attempted content', async () => {
  const details = auditDetails().join('\n');
  assert.match(details, /volunteer_not_registered/, 'the chained audit must record the refusal reason');
  assert.match(details, /volunteer_task_denied/);
  assert.doesNotMatch(details, /SYNTHETIC-VOLUNTEER-PRIVATE-NOTE/, 'audit detail must never carry form content');
});

/* The gate is scoped to volunteers: staff roles keep the authority they had. */
await check('staff roles are unaffected by the volunteer gate', async () => {
  const caregiver = await patch('caregiver.nairobird', [homeVisit('synthetic-staff-visit', 'long')]);
  assert.deepEqual(reasons(caregiver), []);
  const assistant = await patch('synthetic-assistant.localtest', [
    { c: 'formRecords', id: 'synthetic-staff-assessment', set: { id: 'synthetic-staff-assessment', patientId: 'long', kind: 'patient_assessment', status: 'draft', data: { notes: 'synthetic' } } },
  ]);
  assert.deepEqual(reasons(assistant), [], 'a staff role may still enter an assessment form');
});

/* Recording the registration itself. */
await check('a coordinator records a volunteer registration for a CHW in its county', async () => {
  const res = await patch('coord.nairobird', [
    { c: 'users', id: 'fx-chw-unregistered', set: { volunteer: { kind: 'chw', areas: ['nairobird'], status: 'active', registeredBy: 'somebody-else', registeredAt: '2020-01-01' } } },
  ]);
  assert.deepEqual(reasons(res), [], 'the supervisor must be able to register a volunteer');
  const user = fixture.state().db.users.find((u) => u && u.id === 'fx-chw-unregistered');
  assert.equal(user.volunteer.registeredBy, 'coord.nairobird', 'the registrar comes from the session, not the patch');
  assert.notEqual(user.volunteer.registeredAt, '2020-01-01', 'a browser-supplied date must not be accepted');
  assert.equal(user.volunteer.status, 'active');
  assert.match(auditDetails().join('\n'), /volunteer\.registration_recorded|Volunteer chw registration recorded/);
  const visit = await patch('synthetic-chw-unregistered.localtest', [homeVisit('synthetic-chw-registered-visit', 'long')]);
  assert.deepEqual(reasons(visit), [], 'the newly registered volunteer may enter a home visit');
  assert.ok(formRecord('synthetic-chw-registered-visit'));
});

await check('a volunteer cannot register itself', async () => {
  const res = await patch('synthetic-chw-registered.localtest', [
    { c: 'users', id: 'fx-chw-registered', set: { volunteer: { kind: 'chw', areas: ['nairobird', 'manyatta'], status: 'active' } } },
  ]);
  assert.deepEqual(reasons(res), ['volunteer_registrar_required']);
  const user = fixture.state().db.users.find((u) => u && u.id === 'fx-chw-registered');
  assert.deepEqual(user.volunteer.areas, ['nairobird'], 'the refused self-registration must not widen the areas');
});

await check('a coordinator cannot register outside its county', async () => {
  const res = await patch('synthetic-homa-mcm.localtest', [
    { c: 'users', id: 'fx-chw-suspended', set: { volunteer: { ...REGISTRATION } } },
  ]);
  assert.deepEqual(reasons(res), ['volunteer_registrar_out_of_county']);
});

await check('a registration patch may not smuggle another user field', async () => {
  const res = await patch('coord.nairobird', [
    { c: 'users', id: 'fx-chw-suspended', set: { volunteer: { ...REGISTRATION }, roleId: 'nurse' } },
  ]);
  assert.deepEqual(reasons(res), ['volunteer_registration_denied']);
  const user = fixture.state().db.users.find((u) => u && u.id === 'fx-chw-suspended');
  assert.equal(user.roleId, 'chw', 'the role must not change with a registration patch');
});

await check('only a CHW seat carries a volunteer registration', async () => {
  const res = await patch('coord.nairobird', [
    { c: 'users', id: 'fx-caregiver', set: { volunteer: { ...REGISTRATION } } },
  ]);
  assert.deepEqual(reasons(res), ['volunteer_target_not_chw']);
});

await check('an incomplete registration is refused at the point of recording', async () => {
  const res = await patch('coord.nairobird', [
    { c: 'users', id: 'fx-chw-suspended', set: { volunteer: { kind: 'chw', areas: [], status: 'active' } } },
  ]);
  assert.deepEqual(reasons(res), ['volunteer_registration_invalid']);
});

console.log(`${checks.length} volunteer form authority groups passed`);
