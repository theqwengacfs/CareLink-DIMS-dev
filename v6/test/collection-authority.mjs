/* Synthetic authorization tests for non-patient collections on the generic
   patch path. No real accounts, staff, budgets or hosted records are used.

   Before this gate, any signed-in role could create or edit staff records,
   budgets, leave decisions, publications and the public request queues. These
   checks pin the boundary: the role that owns a screen keeps working, and an
   unrelated field role is refused with a named reason. */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const require = createRequire(import.meta.url);
const fixture = await clinicalFixture();
const put = (user, collection, extra = {}) => fixture.call('state', {
  method: 'PUT',
  token: fixture.tokens[user],
  body: { patches: [{ c: collection, id: `synthetic-${collection}`, set: { id: `synthetic-${collection}`, ...extra } }] },
});
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const stored = (collection) => (fixture.state().db[collection] || []).some?.((row) => row && row.id === `synthetic-${collection}`);

/* A caregiver holds clinical scope but none of the governing capabilities. */
const caregiver = 'caregiver.nairobird';
const GATED = [
  ['employees', 'hr.manage'],
  ['budgets', 'finance.budget.manage'],
  ['leaveRequests', 'hr.leave.approve'],
  ['leaveCover', 'hr.leave.approve'],
  ['libraryItems', 'library.manage'],
  ['borrowRequests', 'library.manage'],
  ['libraryBorrows', 'library.manage'],
  ['interns', 'intern.manage'],
  ['ohsIncidents', 'ohs.manage'],
  ['ohsChecks', 'ohs.manage'],
  ['indicators', 'indicator.manage'],
  ['dataElements', 'indicator.manage'],
  ['announcements', 'media.publish'],
  ['publications', 'media.publish'],
  ['mediaProjects', 'media.publish'],
  ['enquiries', 'pr.publish'],
  ['stakeholders', 'pr.publish'],
  ['meetings', 'meeting.manage'],
  ['adminOpsSuppliers', 'procurement.manage'],
  ['adminOpsSocieties', 'procurement.manage'],
  ['handoverPartners', 'team.manage'],
];

for (const [collection, cap] of GATED) {
  const res = await put(caregiver, collection);
  assert.equal(res.status, 200, `${collection}: expected an ordinary patch response`);
  assert.deepEqual(reasons(res), ['collection_authority_required'],
    `${collection} must be refused (governing capability ${cap})`);
  assert.equal(stored(collection), false, `${collection}: a refused write must not be stored`);
}

/* A refusal must not echo the attempted content back to the caller. */
const echo = await put(caregiver, 'budgets', { note: 'SYNTHETIC-PRIVATE-BUDGET-NOTE', amount: 999999 });
assert.doesNotMatch(JSON.stringify(echo.body), /SYNTHETIC-PRIVATE-BUDGET-NOTE/,
  'a refusal must not disclose the attempted values');

/* The role that owns each screen must still work. The fixture's county
   administrator holds the financial, HR and welfare capabilities; the
   director holds hr.leave.approve but not media.publish, which makes it a
   useful negative discriminator. */
const countyAdmin = 'kisumu.admin';
for (const collection of ['budgets', 'leaveRequests', 'interns', 'ohsIncidents', 'ohsChecks']) {
  const res = await put(countyAdmin, collection);
  assert.deepEqual(reasons(res), [], `${collection}: ${countyAdmin} should be permitted`);
  assert.equal(stored(collection), true, `${collection}: a permitted write should be stored`);
}
/* media.publish belongs to the media head alone; the county administrator is
   deliberately excluded from media governance, exactly as the client catalogue
   has it. */
for (const collection of ['announcements', 'publications']) {
  const res = await put(countyAdmin, collection);
  assert.deepEqual(reasons(res), ['collection_authority_required'],
    `${collection}: county administration does not govern media publication`);
}

const director = 'synthetic-director.localtest';
assert.deepEqual(reasons(await put(director, 'leaveRequests')), [],
  'the director holds hr.leave.approve and should still decide leave');
assert.deepEqual(reasons(await put(director, 'budgets')), ['collection_authority_required'],
  'the director does not hold finance.budget.manage in the catalogue');

/* An explicit denial still wins, and a malformed override is not permission. */
fixture.change((s) => {
  const u = s.db.users.find((x) => x.username === countyAdmin);
  u.permOverrides = { deny: ['finance.budget.manage'] };
});
assert.deepEqual(reasons(await put(countyAdmin, 'budgets')), ['collection_authority_required'],
  'an explicit denial overrides the role grant');
fixture.change((s) => {
  const u = s.db.users.find((x) => x.username === countyAdmin);
  u.permOverrides = { deny: 'finance.budget.manage' };
});
assert.deepEqual(reasons(await put(countyAdmin, 'budgets')), ['collection_authority_required'],
  'a malformed denial fails closed rather than being ignored');
fixture.change((s) => {
  const u = s.db.users.find((x) => x.username === countyAdmin);
  delete u.permOverrides;
});
assert.deepEqual(reasons(await put(countyAdmin, 'budgets')), [],
  'removing the restriction restores the role grant');

/* Deleting a governed record is covered by the same gate, not only create. */
fixture.change((s) => { s.db.budgets = [{ id: 'synthetic-protected-budget', amount: 1 }]; });
const del = await fixture.call('state', {
  method: 'PUT', token: fixture.tokens[caregiver],
  body: { patches: [{ c: 'budgets', id: 'synthetic-protected-budget', del: true }] },
});
assert.deepEqual(reasons(del), ['collection_authority_required'], 'a governed delete is refused too');
assert.ok((fixture.state().db.budgets || []).some((r) => r.id === 'synthetic-protected-budget'),
  'the retained record is untouched');

/* The provision/recovery queues are written by the server's public routes and
   by the account-administration screens. A field role must not forge a request
   (which a reviewer could action), and must not be able to enumerate other
   people's applications. */
for (const collection of ['accountRequests', 'recoveryRequests']) {
  const res = await fixture.call('state', {
    method: 'PUT', token: fixture.tokens[caregiver],
    body: { patches: [{ c: collection, id: 'synthetic-forged-request', set: { id: 'synthetic-forged-request', status: 'open' } }] },
  });
  assert.deepEqual(reasons(res), ['account_queue_server_owned'],
    `${collection} must not accept a client-forged request record`);
}
fixture.change((s) => {
  s.db.accountRequests = [{ id: 'synthetic-queue-row', name: 'Synthetic Applicant',
    username: 'synthetic.applicant', countyId: 'kisumu', status: 'submitted' }];
});
const readQueue = async (user) => {
  const r = await fixture.call('state', { token: fixture.tokens[user] });
  return r.body.db?.accountRequests || [];
};
assert.equal((await readQueue(caregiver)).length, 0,
  'a field role must not enumerate the provisioning queue');
assert.equal((await readQueue(countyAdmin)).length, 1,
  'the county administrator must still review requests in their county');
/* A reviewer decides; they cannot rewrite who decided or mint a username. */
for (const reserved of [{ reviewedBy: 'synthetic-forged-reviewer' }, { reviewedAt: '2020-01-01' },
  { generatedUsername: 'synthetic.chosen.username' }]) {
  const res = await fixture.call('state', {
    method: 'PUT', token: fixture.tokens[countyAdmin],
    body: { patches: [{ c: 'accountRequests', id: 'synthetic-queue-row', set: reserved }] },
  });
  assert.deepEqual(reasons(res), ['account_queue_server_owned'],
    `reviewer fields must be server-owned (${Object.keys(reserved)[0]})`);
}
const decision = await fixture.call('state', {
  method: 'PUT', token: fixture.tokens[countyAdmin],
  body: { patches: [{ c: 'accountRequests', id: 'synthetic-queue-row', set: { status: 'reviewed', note: 'Synthetic note' } }] },
});
assert.deepEqual(reasons(decision), [], 'an ordinary decision is still recorded');
assert.deepEqual(reasons(await fixture.call('state', {
  method: 'PUT', token: fixture.tokens[caregiver],
  body: { patches: [{ c: 'accountRequests', id: 'synthetic-queue-row', set: { status: 'approved' } }] },
})), ['account_queue_server_owned'], 'a field role cannot decide a request');

console.log('Non-patient collection authority: 21 governed collections refuse a field role, '
  + 'the owning roles still write, denials win, and forged request records are refused.');
