/* Three collections the generic state path allowed through, and the envelope
   it destroyed.

   `delegations`, `mondayDepartmentUpdates` and `meta` were not named in the
   server's capability table (`COLLECTION_CAPABILITY`), and an unnamed
   collection is allowed by `collectionWriteRefusal`: `if (!cap) return ''`.
   So the generic PUT path accepted whatever a signed-in account sent, and the
   client rules that govern them were the client's alone.

   Measured through the real handler before these rules existed:

     delegations             a caregiver wrote a row naming themselves reliever,
                             a window ending in 2099, self-approved and
                             self-accepted. Stored, no refusal, no audit line -
                             the widest grant in the system, issued by the
                             person it widens.
     mondayDepartmentUpdates a caregiver stored a row already `status:'accepted'`
                             with `submittedBy` naming another officer.
     meta                    a caregiver turned `db.meta` into `[{evil:'yes'}]`,
                             destroying the label, the schema version and the
                             reference-master digest for every other console.

   Every rule is checked in both directions: the forgery refused, and the
   ordinary workflow still working. Synthetic hosted API only. */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const f = await clinicalFixture();
const t = f.tokens;
const put = (user, patches) => f.call('state', { method: 'PUT', token: t[user], body: { patches } });
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const db = () => f.state().db;
const rows = (c) => db()[c] || [];
const row = (c, id) => rows(c).find((r) => r && String(r.id) === String(id));

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};

/* ---- meta: the envelope is not application data ------------------------- */

const metaBefore = JSON.stringify(db().meta);
const metaForge = await put('caregiver.nairobird', [{ c: 'meta', id: 'meta', set: { evil: 'yes' } }]);
ok('a caregiver cannot overwrite the state envelope',
  reasons(metaForge).includes('meta_server_owned'), JSON.stringify(reasons(metaForge)));
ok('and db.meta is still the server\u2019s object, not an array',
  JSON.stringify(db().meta) === metaBefore && !Array.isArray(db().meta),
  JSON.stringify(db().meta).slice(0, 80));
ok('and its label and schema survive',
  typeof db().meta.label === 'string' && db().meta.schema != null, JSON.stringify(db().meta));

const metaChief = await put('chief', [{ c: 'meta', id: 'meta', set: { note: 'synthetic chief note' } }]);
ok('the system administrator keeps the meta path', reasons(metaChief).length === 0, JSON.stringify(reasons(metaChief)));

/* ---- delegations: parties, leave, window, decisions --------------------- */

/* The absent person needs a linked employee record and approved leave
   covering the window - the same two conditions delegation.js applies. */
const seedLeave = (over = {}) => f.change((s) => {
  s.db.employees = [{ id: 'emp-absent', userId: 'fx-caregiver', name: 'Synthetic Absent' }];
  s.db.leaveRequests = [{ id: 'lv-1', employeeId: 'emp-absent', status: 'approved',
    from: '2027-03-01', to: '2027-03-31', ...over }];
});
const draft = (extra = {}) => ({
  c: 'delegations', id: 'DEL-SYN-1', set: {
    absentUsername: 'caregiver.nairobird', relieverUsername: 'coord.nairobird',
    supervisorUsername: 'kisumu.admin', from: '2027-03-05', to: '2027-03-10',
    duties: ['patients.view'], areas: ['nairobird'], note: 'Synthetic cover', ...extra } });

/* The forgery that motivated the rule: a caregiver naming themselves reliever,
   self-approved and self-accepted, on a window ending in 2099. */
const selfForged = await put('caregiver.nairobird', [{ c: 'delegations', id: 'DEL-FORGED',
  set: { absentUsername: 'coord.nairobird', relieverUsername: 'caregiver.nairobird',
    supervisorUsername: 'kisumu.admin', from: '2027-03-05', to: '2099-01-01',
    duties: ['patients.view'], areas: ['nairobird'],
    approval: { at: '2027-03-04T00:00:00Z', by: 'caregiver.nairobird' },
    acceptance: { at: '2027-03-04T00:00:00Z', by: 'caregiver.nairobird' } } }]);
ok('a self-relieving handover is refused', reasons(selfForged).length > 0, JSON.stringify(reasons(selfForged)));
ok('and nothing is stored for it', row('delegations', 'DEL-FORGED') === undefined);

seedLeave();
const tooLong = await put('caregiver.nairobird', [draft({ id: 'DEL-LONG', to: '2027-05-30' })]);
ok('a handover longer than 60 days is refused',
  reasons(tooLong).includes('delegation_window_too_long'), JSON.stringify(reasons(tooLong)));

const selfRelief = await put('caregiver.nairobird', [draft({ id: 'DEL-SELF',
  relieverUsername: 'caregiver.nairobird', areas: ['nairobird'] })]);
ok('a person cannot relieve themselves',
  reasons(selfRelief).includes('delegation_self_relief_denied'), JSON.stringify(reasons(selfRelief)));

const outside = await put('caregiver.nairobird', [draft({ id: 'DEL-AREA', areas: ['nyalenda'] })]);
ok('a handover may only carry the absent person\u2019s own areas',
  reasons(outside).includes('delegation_area_outside_absentee'), JSON.stringify(reasons(outside)));

f.change((s) => { s.db.leaveRequests = [{ id: 'lv-1', employeeId: 'emp-absent', status: 'pending',
  from: '2027-03-01', to: '2027-03-31' }]; });
const noLeave = await put('caregiver.nairobird', [draft({ id: 'DEL-NOLEAVE' })]);
ok('a handover with no approved leave behind it is refused',
  reasons(noLeave).includes('delegation_leave_not_approved'), JSON.stringify(reasons(noLeave)));

const noDuty = await put('caregiver.nairobird', [draft({ id: 'DEL-DUTY', duties: ['everything'] })]);
ok('an unnamed duty is not a duty',
  reasons(noDuty).includes('delegation_duties_invalid'), JSON.stringify(reasons(noDuty)));

/* ---- the ordinary lifecycle still works -------------------------------- */

seedLeave();
const created = await put('caregiver.nairobird', [draft()]);
ok('a properly formed draft is accepted', reasons(created).length === 0, JSON.stringify(reasons(created)));
ok('and it is created as a draft that grants nothing yet',
  row('delegations', 'DEL-SYN-1').approval === null && row('delegations', 'DEL-SYN-1').acceptance === null
    && row('delegations', 'DEL-SYN-1').createdBy === 'caregiver.nairobird',
  JSON.stringify({ a: row('delegations', 'DEL-SYN-1').approval, by: row('delegations', 'DEL-SYN-1').createdBy }));

const selfApprove = await put('caregiver.nairobird', [{ c: 'delegations', id: 'DEL-SYN-1',
  set: { approval: { at: '2027-03-04T00:00:00Z', by: 'caregiver.nairobird' } } }]);
ok('the person going on leave cannot approve their own handover',
  reasons(selfApprove).includes('delegation_self_approval_denied'), JSON.stringify(reasons(selfApprove)));

const approved = await put('kisumu.admin', [{ c: 'delegations', id: 'DEL-SYN-1',
  set: { approval: { at: '2027-03-04T00:00:00Z', by: 'kisumu.admin' } } }]);
ok('the named supervisor can approve it', reasons(approved).length === 0, JSON.stringify(reasons(approved)));
ok('and the approval is stamped from the session',
  row('delegations', 'DEL-SYN-1').approval.by === 'kisumu.admin'
    && row('delegations', 'DEL-SYN-1').approval.at !== '2027-03-04T00:00:00Z',
  JSON.stringify(row('delegations', 'DEL-SYN-1').approval));

const wrongAccept = await put('caregiver.nairobird', [{ c: 'delegations', id: 'DEL-SYN-1',
  set: { acceptance: { at: '2027-03-04T00:00:00Z', by: 'caregiver.nairobird' } } }]);
ok('only the named reliever can accept',
  reasons(wrongAccept).includes('delegation_acceptance_authority_required'), JSON.stringify(reasons(wrongAccept)));

const accepted = await put('coord.nairobird', [{ c: 'delegations', id: 'DEL-SYN-1',
  set: { acceptance: { at: '2027-03-04T00:00:00Z', by: 'coord.nairobird' } } }]);
ok('the reliever accepts it', reasons(accepted).length === 0, JSON.stringify(reasons(accepted)));
ok('and the history records created, approved and accepted in order',
  row('delegations', 'DEL-SYN-1').history.map((h) => h.action).join(',') === 'created,approved,accepted',
  JSON.stringify(row('delegations', 'DEL-SYN-1').history.map((h) => h.action)));

const doubleAccept = await put('coord.nairobird', [{ c: 'delegations', id: 'DEL-SYN-1',
  set: { acceptance: { at: '2027-03-05T00:00:00Z', by: 'coord.nairobird' } } }]);
ok('a second acceptance is refused', reasons(doubleAccept).includes('delegation_already_accepted'),
  JSON.stringify(reasons(doubleAccept)));

const retime = await put('kisumu.admin', [{ c: 'delegations', id: 'DEL-SYN-1', set: { to: '2027-04-30' } }]);
ok('the window cannot be quietly extended after approval',
  reasons(retime).includes('delegation_terms_immutable'), JSON.stringify(reasons(retime)));

const revokeNoReason = await put('kisumu.admin', [{ c: 'delegations', id: 'DEL-SYN-1',
  set: { revokedAt: '2027-03-06T00:00:00Z' } }]);
ok('a revocation needs a reason', reasons(revokeNoReason).includes('delegation_revocation_reason_required'),
  JSON.stringify(reasons(revokeNoReason)));

const revoked = await put('kisumu.admin', [{ c: 'delegations', id: 'DEL-SYN-1',
  set: { revokedAt: '2027-03-06T00:00:00Z', revocation: { reason: 'Synthetic: reliever transferred' } } }]);
ok('the named supervisor may revoke it', reasons(revoked).length === 0, JSON.stringify(reasons(revoked)));
ok('and the revocation is stamped from the session with its reason',
  row('delegations', 'DEL-SYN-1').revokedAt !== '2027-03-06T00:00:00Z'
    && row('delegations', 'DEL-SYN-1').revocation.reason === 'Synthetic: reliever transferred',
  JSON.stringify(row('delegations', 'DEL-SYN-1').revocation));

const delHandover = await put('kisumu.admin', [{ c: 'delegations', id: 'DEL-SYN-1', del: true }]);
ok('a handover is history and cannot be deleted',
  reasons(delHandover).includes('delegation_history_retained'), JSON.stringify(reasons(delHandover)));
ok('and the row is still there', row('delegations', 'DEL-SYN-1') !== undefined);

/* ---- mondayDepartmentUpdates: submitted by the officer, decided by the chair */

const update = (extra = {}) => ({ c: 'mondayDepartmentUpdates', id: 'mdu-kisumu-2027-03-01-medical', set: {
  countyId: 'kisumu', week: '2027-03-01', departmentId: 'medical',
  summary: 'Synthetic departmental update for the sitting, long enough.', ...extra } });

const decidedForged = await put('caregiver.nairobird', [update({ status: 'accepted',
  submittedBy: 'fx-mcm', submittedByName: 'Synthetic MCM' })]);
ok('a caregiver cannot record an update already accepted',
  reasons(decidedForged).includes('monday_update_chair_required'), JSON.stringify(reasons(decidedForged)));
ok('and nothing is stored for it', row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical') === undefined);

const submitted = await put('caregiver.nairobird', [update({ submittedBy: 'fx-mcm' })]);
ok('a caregiver may submit their department\u2019s update', reasons(submitted).length === 0,
  JSON.stringify(reasons(submitted)));
ok('and the submitter is the session, not the patch',
  row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical').submittedBy === 'fx-caregiver'
    && row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical').status === 'submitted',
  JSON.stringify({ by: row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical').submittedBy }));

const cgDecide = await put('caregiver.nairobird', [update({ status: 'accepted' })]);
ok('a caregiver cannot decide it', reasons(cgDecide).includes('monday_update_chair_required'),
  JSON.stringify(reasons(cgDecide)));

const bareHold = await put('kisumu.admin', [update({ status: 'held', decision: { reason: '' } })]);
ok('holding an update needs a stated reason', reasons(bareHold).includes('monday_update_reason_required'),
  JSON.stringify(reasons(bareHold)));

const held = await put('kisumu.admin', [update({ status: 'held', decision: { reason: 'Synthetic: answer the question' } })]);
ok('the chair may hold it with a reason', reasons(held).length === 0, JSON.stringify(reasons(held)));
ok('and the decision is dated and named from the session',
  row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical').decision.by === 'fx-admin'
    && row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical').decision.outcome === 'held',
  JSON.stringify(row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical').decision));

const acceptedLater = await put('kisumu.admin', [update({ status: 'accepted' })]);
ok('a held update can still be accepted', reasons(acceptedLater).length === 0, JSON.stringify(reasons(acceptedLater)));
const reopen = await put('kisumu.admin', [update({ status: 'not_accepted' })]);
ok('but a first acceptance is not reopened here',
  reasons(reopen).includes('monday_update_already_decided'), JSON.stringify(reasons(reopen)));

const correction = await put('caregiver.nairobird', [update({ summary: 'Synthetic corrected update text, long enough.' })]);
ok('the department can correct the text', reasons(correction).length === 0, JSON.stringify(reasons(correction)));
ok('and the wording it replaced is kept',
  row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical').corrections[0].previousSummary
    === 'Synthetic departmental update for the sitting, long enough.',
  JSON.stringify(row('mondayDepartmentUpdates', 'mdu-kisumu-2027-03-01-medical').corrections));

const delUpdate = await put('kisumu.admin', [{ c: 'mondayDepartmentUpdates',
  id: 'mdu-kisumu-2027-03-01-medical', del: true }]);
ok('a decided update is history and cannot be deleted',
  reasons(delUpdate).includes('monday_update_history_retained'), JSON.stringify(reasons(delUpdate)));

console.log(`\n${passed} governed collection authority checks passed\n`);
