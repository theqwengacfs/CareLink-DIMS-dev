/* Synthetic authorization tests for non-patient collections on the generic
   patch path. No real accounts, staff, budgets or hosted records are used.

   Before this gate, any signed-in role could create or edit staff records,
   budgets, leave decisions, publications and the public request queues. These
   checks pin the boundary: the role that owns a screen keeps working, and an
   unrelated field role is refused with a named reason. */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const serverSource = readFileSync(new URL('../../api/index.js', import.meta.url), 'utf8');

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

/* The asset register had the same write/read asymmetry: a caregiver could not
   change it after the earlier gate, but still received every serial number and
   monetary value. The register's own on-screen notice says device identifiers
   and values stay on the office host, so a view-only role gets the row without
   them. */
fixture.change((s) => {
  s.db.inventoryItems = [
    { id: 'synthetic-inv-1', item: 'Synthetic Laptop', serial: 'SYNTHETIC-SERIAL-AAA',
      value: 'SYNTHETIC-VALUE-1', qty: 2, loc: 'Synthetic safe' },
  ];
});
const readInventory = async (user) => {
  const r = await fixture.call('state', { token: fixture.tokens[user] });
  return { rows: r.body.db?.inventoryItems || [], raw: JSON.stringify(r.body) };
};
const caregiverInv = await readInventory(caregiver);
assert.equal(caregiverInv.rows.length, 0, 'a role without inventory.view receives no register rows');
assert.equal(caregiverInv.raw.includes('SYNTHETIC-SERIAL-AAA'), false);
assert.equal(caregiverInv.raw.includes('SYNTHETIC-VALUE-1'), false);
const managerInv = await readInventory(countyAdmin);
assert.equal(managerInv.rows.length, 1, 'an inventory.manage role still reads the register');
assert.equal(managerInv.raw.includes('SYNTHETIC-SERIAL-AAA'), true, 'the manager keeps device identifiers');
assert.equal(managerInv.raw.includes('SYNTHETIC-VALUE-1'), true, 'the manager keeps recorded values');
/* A view-only role keeps the operational row but loses the identifier and the
   monetary value, which is exactly what the register notice promises. */
fixture.change((s) => {
  const uname = 'synthetic-director.localtest';
  s.db.users.find((u) => u.username === uname).roleId = 'assistant';
  s.creds[uname].roleId = 'assistant';
});
const viewOnlyInv = await readInventory('synthetic-director.localtest');
assert.equal(viewOnlyInv.rows.length, 1, 'a view-only role still sees the asset rows it governs');
assert.equal(viewOnlyInv.rows[0].item, 'Synthetic Laptop', 'the operational fields survive for a view-only role');
assert.equal(viewOnlyInv.raw.includes('SYNTHETIC-SERIAL-AAA'), false, 'a view-only role does not receive serial numbers');
assert.equal(viewOnlyInv.raw.includes('SYNTHETIC-VALUE-1'), false, 'a view-only role does not receive recorded values');

/* Gating the write is only half the boundary: the stored rows were still
   returned to every signed-in role. Budgets, payroll/contract fields, leave
   reasons and supplier contacts must not be readable by a role that may not
   change them, while the owning role and the person's own row stay visible. */
fixture.change((s) => {
  s.db.budgets = [{ id: 'synthetic-read-budget', note: 'SYNTHETIC-READ-BUDGET', amount: 1 }];
  s.db.employees = [{ id: 'synthetic-read-emp', userId: 'fx-someone-else',
    username: 'someone.else', contract: 'SYNTHETIC-READ-CONTRACT' }];
  s.db.leaveRequests = [{ id: 'synthetic-read-leave', userId: 'fx-someone-else',
    reason: 'SYNTHETIC-READ-LEAVE-REASON' }];
  s.db.adminOpsSuppliers = [{ id: 'synthetic-read-supplier', contact: 'SYNTHETIC-READ-CONTACT' }];
});
const readState = async (user) => JSON.stringify((await fixture.call('state', { token: fixture.tokens[user] })).body);
const leaked = await readState(caregiver);
for (const secret of ['SYNTHETIC-READ-BUDGET', 'SYNTHETIC-READ-CONTRACT',
  'SYNTHETIC-READ-LEAVE-REASON', 'SYNTHETIC-READ-CONTACT']) {
  assert.equal(leaked.includes(secret), false, `a field role must not receive ${secret}`);
}
/* An ungoverned-but-owned row is still readable: a person keeps their own
   record even without the capability that governs the collection. */
fixture.change((s) => {
  const id = s.db.users.find((u) => u.username === caregiver).id;
  s.db.leaveRequests = [{ id: 'synthetic-own-leave', userId: id, reason: 'SYNTHETIC-OWN-LEAVE' },
    { id: 'synthetic-other-leave', userId: 'fx-someone-else', reason: 'SYNTHETIC-OTHER-LEAVE' }];
});
const ownView = await readState(caregiver);
assert.equal(ownView.includes('SYNTHETIC-OWN-LEAVE'), true, 'a person keeps their own leave record');
assert.equal(ownView.includes('SYNTHETIC-OTHER-LEAVE'), false, "another person's leave stays withheld");
/* The HR role is the legitimate owner of the staff register, so the same
   filter must not lock it out. The fixture resolves the role from the
   credential record, so both are updated the way a real role change would. */
fixture.change((s) => {
  const uname = 'synthetic-director.localtest';
  s.db.users.find((u) => u.username === uname).roleId = 'hr';
  s.creds[uname].roleId = 'hr';
  s.db.employees = [{ id: 'synthetic-hr-emp-1', contract: 'SYNTHETIC-HR-CONTRACT-1' },
    { id: 'synthetic-hr-emp-2', contract: 'SYNTHETIC-HR-CONTRACT-2' }];
});
const hrView = await readState('synthetic-director.localtest');
assert.equal(hrView.includes('SYNTHETIC-HR-CONTRACT-1'), true, 'HR must still read the staff register');
assert.equal(hrView.includes('SYNTHETIC-HR-CONTRACT-2'), true, 'HR must still read the whole register');


/* A broader read sweep found the same asymmetry on the operational, financial
   and governance collections: admin-operations ledgers, cost standards,
   vehicles and trips, the policy knowledge base, targets, welfare and the
   executive agenda were all being returned to every signed-in role. */
const SWEEP = {
  adminOpsTransport: 'SYNTHETIC-SWEEP-TRANSPORT',
  adminOpsStatutory: 'SYNTHETIC-SWEEP-STATUTORY',
  adminOpsUtilities: 'SYNTHETIC-SWEEP-UTILITIES',
  adminOpsOpEx: 'SYNTHETIC-SWEEP-OPEX',
  adminOpsMonthlyReports: 'SYNTHETIC-SWEEP-MONTHLY',
  adminOpsAnnualBudgets: 'SYNTHETIC-SWEEP-ANNUAL',
  costStandards: 'SYNTHETIC-SWEEP-COST',
  vehicles: 'SYNTHETIC-SWEEP-VEHICLE',
  trips: 'SYNTHETIC-SWEEP-TRIP',
  kbDocs: 'SYNTHETIC-SWEEP-KB',
  targets: 'SYNTHETIC-SWEEP-TARGET',
  welfareActivities: 'SYNTHETIC-SWEEP-WELFARE',
  execMeetings: 'SYNTHETIC-SWEEP-EXEC',
};
fixture.change((s) => {
  for (const [coll, secret] of Object.entries(SWEEP)) s.db[coll] = [{ id: `row-${coll}`, note: secret }];
});
const sweepRead = async (user) => JSON.stringify((await fixture.call('state', { token: fixture.tokens[user] })).body);
const fieldView = await sweepRead(caregiver);
for (const [coll, secret] of Object.entries(SWEEP)) {
  assert.equal(fieldView.includes(secret), false, `a field role must not receive ${coll}`);
}
/* The owning roles must keep working, and must not all receive the same set -
   otherwise the boundary is not actually discriminating by capability. */
const adminView = await sweepRead(countyAdmin);
for (const coll of ['adminOpsTransport', 'costStandards', 'vehicles', 'targets', 'welfareActivities']) {
  assert.equal(adminView.includes(SWEEP[coll]), true, `the county administrator governs ${coll}`);
}
/* execMeetings is governed by its own executive-membership check rather than
   this map, so it is asserted against that rule: the field role must not see
   it, and a member must. */
assert.equal(fieldView.includes(SWEEP.execMeetings), false,
  'a field role does not receive the executive agenda');
const financeView = await sweepRead('synthetic-finance.localtest');
assert.equal(financeView.includes(SWEEP.adminOpsTransport), true, 'finance reads the admin-operations ledger');
assert.equal(financeView.includes(SWEEP.welfareActivities), false, 'finance does not read welfare records');
/* Earlier blocks reassign the shared fixture accounts (the director row became
   HR for the register test), so this block restores it to director first. The
   session resolves the role from the credential record on every request, so the
   existing token immediately reflects the restored role - and a fresh sign-in
   is rate limited when the suite has just signed in repeatedly. */
fixture.change((s) => {
  s.db.users.find((u) => u.username === 'synthetic-director.localtest').roleId = 'director';
  s.creds['synthetic-director.localtest'].roleId = 'director';
});
const directorView = await sweepRead('synthetic-director.localtest');
assert.equal(directorView.includes(SWEEP.execMeetings), true, 'an active director reads the executive agenda');
assert.equal(directorView.includes(SWEEP.adminOpsTransport), true, 'the director reads finance-scoped ledgers');
/* Owner-kept collections: a person keeps their own schedule draft and approval
   rows, and does not receive another person's. */
fixture.change((s) => {
  const me = s.db.users.find((u) => u.username === caregiver).id;
  s.db.scheduleDrafts = [
    { id: 'synthetic-own-draft', userId: me, note: 'SYNTHETIC-OWN-DRAFT' },
    { id: 'synthetic-other-draft', userId: 'fx-someone-else', note: 'SYNTHETIC-OTHER-DRAFT' },
  ];
});
const ownerView = await sweepRead(caregiver);
assert.equal(ownerView.includes('SYNTHETIC-OWN-DRAFT'), true, 'a person keeps their own schedule draft');
assert.equal(ownerView.includes('SYNTHETIC-OTHER-DRAFT'), false, "another person's draft stays withheld");

/* ---------- the delta path must agree with the full read ---------- *
 * The state read withholds rows a role does not govern. The delta path is the
 * other way a client learns a row exists, and it carried none of that
 * containment: a caregiver asking for changes since a revision received the
 * budget patch the full read had just withheld.
 */
{
  const since = (await fixture.call('state', { token: fixture.tokens[caregiver] })).body.rev;
  const write = (user, collection, set) => fixture.call('state', {
    method: 'PUT', token: fixture.tokens[user],
    body: { patches: [{ c: collection, id: set.id, set }] },
  });
  const delta = async (user) => (await fixture.call(`state?since=${since}`, {
    token: fixture.tokens[user],
  })).body;

  await write(countyAdmin, 'budgets', { id: 'synthetic-delta-budget', amount: 4321, note: 'SYNTHETIC-DELTA-BUDGET' });
  const own = await delta(countyAdmin);
  assert.ok((own.patches || []).some((p) => p.c === 'budgets'),
    'the role that governs budgets receives its own delta');
  const field = await delta(caregiver);
  assert.equal(JSON.stringify(field).includes('SYNTHETIC-DELTA-BUDGET'), false,
    'a field role must not receive a governed collection in its delta');
  assert.equal((field.patches || []).some((p) => p.c === 'budgets'), false,
    'the budget patch is absent from the field role delta, not merely redacted');

  /* A person still receives the delta for a row they own. */
  const me = fixture.state().db.users.find((u) => u.username === caregiver).id;
  const draftSince = (await fixture.call('state', { token: fixture.tokens[caregiver] })).body.rev;
  await write(caregiver, 'scheduleDrafts', { id: 'synthetic-delta-draft', userId: me, note: 'SYNTHETIC-DELTA-DRAFT' });
  const draftDelta = (await fixture.call(`state?since=${draftSince}`, { token: fixture.tokens[caregiver] })).body;
  assert.ok((draftDelta.patches || []).some((p) => p.c === 'scheduleDrafts'),
    'a person receives the delta for their own schedule draft');
}

/* ---------- dual control cannot be forged on the server ---------- *
 * The client refuses a self-countersignature, a duplicate signer and an
 * unauthorised approver. None of that was enforced server-side, so two array
 * elements could be written straight into a request and read back as an
 * approved dual-control decision.
 */
{
  const me = fixture.state().db.users.find((u) => u.username === caregiver).id;
  const adminId = fixture.state().db.users.find((u) => u.username === countyAdmin).id;
  const approve = (user, set) => fixture.call('state', {
    method: 'PUT', token: fixture.tokens[user],
    body: { patches: [{ c: 'approvals', id: set.id, set }] },
  });
  const reasonOf = (res) => (res.body.rejected || []).map((r) => r.reason);

  /* A requester opens their own request. */
  assert.deepEqual(reasonOf(await approve(caregiver, {
    id: 'synthetic-approval-1', requestedBy: me, type: 'patient data export',
    status: 'pending', required: 2, approvals: [{ userId: me, role: 'initiator' }],
  })), [], 'a person may open their own dual-control request');

  /* The same person then tries to be both signatures. */
  assert.deepEqual(reasonOf(await approve(caregiver, {
    id: 'synthetic-approval-1', requestedBy: me, type: 'patient data export',
    status: 'approved', required: 2,
    approvals: [{ userId: me, role: 'initiator' }, { userId: me, role: 'approver' }],
  })), ['approval_duplicate_signer'], 'one person cannot supply both signatures');
  const held = (fixture.state().db.approvals || []).find((a) => a.id === 'synthetic-approval-1');
  assert.equal(held.status, 'pending', 'the refused approval left the request pending');

  /* An unauthorised role cannot forge somebody else's decision. */
  assert.deepEqual(reasonOf(await approve(caregiver, {
    id: 'synthetic-approval-2', requestedBy: adminId, type: 'patient data export',
    status: 'approved', required: 2,
    approvals: [{ userId: adminId, role: 'initiator' }],
  })), ['collection_authority_required'], 'a field role cannot write another person\'s approval');

  /* Approved with too few distinct signatures is refused. */
  assert.deepEqual(reasonOf(await approve(countyAdmin, {
    id: 'synthetic-approval-3', requestedBy: me, type: 'patient data export',
    status: 'approved', required: 2, approvals: [{ userId: me, role: 'initiator' }],
  })), ['approval_signatures_missing'], 'approval needs the countersignature, not just a status');

  /* The legitimate path still works: an authorised approver countersigns. */
  assert.deepEqual(reasonOf(await approve(countyAdmin, {
    id: 'synthetic-approval-1', requestedBy: me, type: 'patient data export',
    status: 'approved', required: 2,
    approvals: [{ userId: me, role: 'initiator' }, { userId: adminId, role: 'approver' }],
  })), [], 'an authorised approver can countersign');
  assert.equal((fixture.state().db.approvals || []).find((a) => a.id === 'synthetic-approval-1').status,
    'approved', 'the correctly signed request is approved');
}

/* ---------- the server's role sets must match the client catalogue ------ *
 * Every earlier increment hand-copied role names. That is how `scheduleDrafts`
 * ended up gated on a capability every role holds, and how three role sets
 * drifted from the catalogue they were supposed to mirror. This derives the
 * holders straight from the client source, so a future edit to either side
 * fails here instead of silently widening or narrowing access.
 */
{
  const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
  const client = read('data.js') + read('data6.js');
  const rules = read('access_rules.js');
  const dept = {};
  const perms = {};
  for (const m of client.matchAll(/id:\s*'([a-z.]+)'[\s\S]{0,300}?dept:'([a-z]+)'/g)) {
    if (!dept[m[1]]) dept[m[1]] = m[2];
  }
  for (const m of client.matchAll(/id:\s*'([a-z.]+)'[\s\S]{0,700}?perms:\[([^\]]*)\]/g)) {
    const set = new Set(m[2].split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean));
    perms[m[1]] = perms[m[1]] ? new Set([...perms[m[1]], ...set]) : set;
  }
  for (const block of ['V6_ROLE_GRANTS', 'ROLE_ADDITIONS']) {
    const found = client.match(new RegExp(`const ${block} = \\{([\\s\\S]*?)\\n\\};`));
    if (!found) continue;
    for (const m of found[1].matchAll(/([a-z.]+):\s*\[([^\]]*)\]/g)) {
      const add = m[2].split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean);
      perms[m[1]] = perms[m[1]] || new Set();
      for (const c of add) perms[m[1]].add(c);
    }
  }
  /* Wildcard grants are real: the Finance Officer holds `finance.*`, which is
     why omitting them made that role look unable to read its own ledger. */
  for (const set of Object.values(perms)) {
    if (set.has('finance.*')) {
      for (const c of ['finance.view', 'finance.budget.manage', 'finance.commit', 'finance.pay', 'finance.reconcile', 'finance.report']) set.add(c);
    }
    if (set.has('system.*')) {
      for (const c of ['system.config', 'system.backup', 'system.restore', 'system.export', 'system.audit']) set.add(c);
    }
  }
  const capDept = {};
  const block = rules.match(/const CAP_DEPT = \{([\s\S]*?)\n\};/);
  if (block) {
    for (const m of block[1].matchAll(/'([a-z.]+)':\s*\[([^\]]*)\]/g)) {
      capDept[m[1]] = m[2].split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean);
    }
  }
  const holdersOf = (cap) => Object.keys(perms)
    .filter((id) => perms[id].has(cap) && (!capDept[cap] || capDept[cap].includes(dept[id])))
    .sort();
  const serverTable = serverSource.slice(
    serverSource.indexOf('const COLLECTION_CAPABILITY_ROLES'),
    serverSource.indexOf('const COLLECTION_CAPABILITY_ROLES') + 3000);
  assert.ok(serverTable.length > 100, 'the server role table was located');

  /* Only capability-gated collections are checked; OWNER_ONLY has no role set
     by design, and a capability with no catalogue entry cannot be derived. */
  let checked = 0;
  for (const [, cap] of serverTable.matchAll(/'([a-z][a-z.]*)':\s*\[/g)) {
    const holders = holdersOf(cap);
    if (holders.length === 0) continue; /* cost.ledger, report.targets.view: no literal catalogue entry */
    const literal = serverTable.match(new RegExp(`'${cap.replace(/\./g, '\\.')}':\\s*\\[([^\\]]*)\\]`));
    if (!literal) continue;
    const declared = literal[1].split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean).sort();
    assert.deepEqual(declared, holders,
      `${cap}: the server role set must equal the client catalogue's holders`);
    checked += 1;
  }
  assert.ok(checked >= 8, `at least eight capabilities were cross-checked, got ${checked}`);
}

/* ---------- generic writes are idempotent when given an identifier ---- *
 * The clinical command path had actor-bound receipts; the generic patch path
 * had none, so a response lost after the commit left the client's held work
 * "unknown" and a replay duplicated it. Same identifier and same content must
 * return the recorded outcome; different content or a different account must
 * be a conflict.
 */
{
  const write = (user, opId, patches) => fixture.call('state', {
    method: 'PUT', token: fixture.tokens[user], body: { opId, patches },
  });
  const opId = 'synthetic-write-receipt-0001';
  const batch = (id, plate) => [{ c: 'vehicles', id, set: { id, plate, note: `SYNTHETIC-${id}` } }];

  const first = await write(countyAdmin, opId, batch('synthetic-receipt-vehicle', 'SYNTH-RECEIPT-1'));
  assert.equal(first.status, 200, 'the first write is accepted');
  assert.equal(first.body.opId, opId, 'the identifier is echoed back');
  const countAfterFirst = (fixture.state().db.vehicles || []).filter((v) => v.id === 'synthetic-receipt-vehicle').length;
  assert.equal(countAfterFirst, 1, 'the row exists once after the first write');

  /* The response was lost; the client replays the identical batch. */
  const replay = await write(countyAdmin, opId, batch('synthetic-receipt-vehicle', 'SYNTH-RECEIPT-1'));
  assert.equal(replay.status, 200, 'a replay is acknowledged, not errored');
  assert.equal(replay.body.duplicate, true, 'the replay is identified as a duplicate');
  assert.deepEqual(replay.body.patches, [], 'a duplicate returns no patch contents');
  const countAfterReplay = (fixture.state().db.vehicles || []).filter((v) => v.id === 'synthetic-receipt-vehicle').length;
  assert.equal(countAfterReplay, 1, 'a replay must not apply the write twice');

  /* Same identifier, different content: a conflict, not a silent replay. */
  const changed = await write(countyAdmin, opId, batch('synthetic-receipt-other', 'SYNTH-RECEIPT-2'));
  assert.equal(changed.status, 409, 'changed content under the same identifier is refused');
  assert.equal(changed.body.code, 'request_id_conflict', 'the refusal names the conflict');
  assert.equal((fixture.state().db.vehicles || []).some((v) => v.id === 'synthetic-receipt-other'), false,
    'the conflicting write was not applied');

  /* Another account must not be able to consume or replay the identifier. */
  const stolen = await write('synthetic-finance.localtest', opId, batch('synthetic-receipt-vehicle', 'SYNTH-RECEIPT-1'));
  assert.equal(stolen.status, 409, 'another account cannot reuse the identifier');
  assert.equal((stolen.body.patches || []).length, 0, 'the refusal leaks no patch contents');

  /* A malformed identifier is refused rather than silently ignored. */
  const malformed = await write(countyAdmin, 'short', batch('synthetic-receipt-bad', 'SYNTH-BAD'));
  assert.equal(malformed.status, 400, 'a malformed identifier is refused');
  assert.equal(malformed.body.code, 'request_id_invalid');

  /* Older clients send no identifier and must keep working. */
  const legacy = await write(countyAdmin, undefined, batch('synthetic-receipt-legacy', 'SYNTH-LEGACY'));
  assert.equal(legacy.status, 200, 'a write without an identifier still succeeds');
  assert.equal(legacy.body.opId, undefined, 'no identifier is invented for the client');

  /* Read containment and delta containment must agree. A collection withheld
     from a full snapshot must also be withheld from the delta that describes the
     same commit; otherwise the same record arrives through the side door. */
  {
    const hiddenBase = (await fixture.call('state', { method: 'GET', token: fixture.tokens[caregiver] })).body.rev;
    await fixture.call('state', {
      method: 'PUT', token: fixture.tokens[countyAdmin], body: { patches: [
        { c: 'visits', id: 'synthetic-delta-visible', set: { id: 'synthetic-delta-visible', patientId: 'long', countyId: 'kisumu', notes: 'SYNTH-DELTA-VISIBLE' } },
        { c: 'budgets', id: 'synthetic-delta-hidden', set: { id: 'synthetic-delta-hidden', note: 'SYNTH-DELTA-HIDDEN', amount: 5 } },
      ] },
    });
    const delta = await fixture.call(`state?since=${hiddenBase}`, { method: 'GET', token: fixture.tokens[caregiver] });
    const deltaText = JSON.stringify(delta.body);
    assert.ok(deltaText.includes('SYNTH-DELTA-VISIBLE'),
      'the delta still carries a collection the role may read');
    assert.ok(!deltaText.includes('SYNTH-DELTA-HIDDEN'),
      'a collection withheld from a snapshot is withheld from the delta too');
  }

  /* A lost response must be resolvable by asking, not by guessing. The lookup
     is read-only, actor-bound, and returns no patch contents. */
  {
    const lookId = 'synthetic-lookup-receipt-01';
    const lookPatch = [{ c: 'budgets', id: 'synthetic-lookup-budget', set: { id: 'synthetic-lookup-budget', note: 'SYNTH-LOOKUP-CONTENT', amount: 3 } }];
    const lookWrite = await write(countyAdmin, lookId, lookPatch);
    assert.equal(lookWrite.status, 200, 'the write carrying a lookup receipt succeeds');

    const mine = await fixture.call(`state/receipt?opId=${lookId}`, { method: 'GET', token: fixture.tokens[countyAdmin] });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.known, true, 'the author can confirm a write landed');
    assert.equal(mine.body.applied, 1, 'the receipt reports what applied');
    assert.equal(mine.body.rejected, 0);
    assert.doesNotMatch(JSON.stringify(mine.body), /SYNTH-LOOKUP-CONTENT/,
      'a receipt never returns the contents that were written');
    /* Content leakage is prevented structurally, not by a filter: the receipt
       row stores the outcome only, so there is no copy of the batch to leak. */
    assert.doesNotMatch(JSON.stringify(fixture.state().db.stateWriteReceipts || []),
      /SYNTH-LOOKUP-CONTENT/, 'a receipt row does not retain the batch it acknowledged');

    /* Another account must not be able to tell "someone else's write" from
       "no such write", or this becomes an identifier probe. */
    const foreign = await fixture.call(`state/receipt?opId=${lookId}`, { method: 'GET', token: fixture.tokens[caregiver] });
    const absent = await fixture.call('state/receipt?opId=synthetic-never-written-01', { method: 'GET', token: fixture.tokens[caregiver] });
    assert.equal(foreign.body.known, false, "another account cannot confirm this receipt");
    assert.deepEqual(Object.keys(foreign.body).sort(), Object.keys(absent.body).sort(),
      'a foreign receipt is indistinguishable from one that does not exist');

    /* Not a write path: the same identifier cannot be cleared or overwritten here. */
    const stillApplied = await write(countyAdmin, lookId, lookPatch);
    assert.equal(stillApplied.body.duplicate, true, 'lookup leaves the receipt intact for a real replay');

    const malformedLookup = await fixture.call('state/receipt?opId=short', { method: 'GET', token: fixture.tokens[countyAdmin] });
    assert.equal(malformedLookup.status, 400);
    const anonLookup = await fixture.call(`state/receipt?opId=${lookId}`, { method: 'GET', token: '' });
    assert.equal(anonLookup.status, 401, 'the lookup requires a session');
  }

  /* Preserve existing document references but pause every generic document
     mutation. The hosted service has no approved document-byte store,
     document-level authorisation, malware scanning or publication workflow, so
     even an uploader cannot forge metadata that resembles an uploaded file or
     a publication decision. The same refusal before a scope check also avoids
     turning the route into a patient-scope oracle. */
  {
    const docPatch = (id, patientId = 'long') => [{ c: 'documents', id,
      set: { id, patientId, countyId: patientId === 'homa' ? 'homabay' : 'kisumu', title: `SYNTH-${id}`, publication: 'approved' } }];
    for (const [user, label] of [[caregiver, 'a field uploader'], [countyAdmin, 'a county administrator'], ['synthetic-director.localtest', 'a director']]) {
      const attempt = await fixture.call('state', {
        method: 'PUT', token: fixture.tokens[user], body: { patches: docPatch(`synthetic-doc-${user.replace(/\W/g, '-')}`) },
      });
      assert.ok(reasons(attempt).includes('document_workflow_paused'),
        `${label} cannot create a document row while document storage is paused`);
    }

    const outOfScope = await fixture.call('state', {
      method: 'PUT', token: fixture.tokens[caregiver], body: { patches: docPatch('synthetic-doc-far', 'homa') },
    });
    assert.ok(reasons(outOfScope).includes('document_workflow_paused'),
      'the paused path refuses before revealing whether the patient is in scope');

    for (const [method, suffix] of [['GET', ''], ['POST', '']]) {
      const files = await fixture.call(`files${suffix}`, { method, token: fixture.tokens[caregiver], body: {} });
      assert.equal(files.status, 503, `hosted file ${method} is explicitly unavailable rather than a retryable legacy route`);
      assert.equal(files.body.code, 'document_storage_unavailable');
      assert.doesNotMatch(JSON.stringify(files.body), /SYNTH-|fileId|patientId/i,
        'the unavailable file route does not reveal document metadata');
    }
  }

  /* A notice is addressed *to* people. Following the publish capability for
     reads meant only the media head could see any notice at all, including one
     addressed to a caregiver's own county, which makes the feature useless for
     everyone it exists to inform. Reads follow the audience; writes do not. */
  {
    const notices = [
      { id: 'synthetic-notice-kisumu', body: 'SYNTH-NOTICE-KISUMU', audience: 'county', countyId: 'kisumu' },
      { id: 'synthetic-notice-homabay', body: 'SYNTH-NOTICE-HOMABAY', audience: 'county', countyId: 'homabay' },
      { id: 'synthetic-notice-everyone', body: 'SYNTH-NOTICE-EVERYONE', audience: 'everyone' },
      { id: 'synthetic-notice-caregivers', body: 'SYNTH-NOTICE-ROLE', audience: 'role', roleId: 'caregiver' },
      { id: 'synthetic-notice-named', body: 'SYNTH-NOTICE-NAMED', audience: 'people', userIds: ['fx-caregiver'] },
      { id: 'synthetic-notice-bogus', body: 'SYNTH-NOTICE-BOGUS', audience: 'not-a-real-audience' },
      { id: 'synthetic-notice-legacy', body: 'SYNTH-NOTICE-LEGACY' },
    ];
    fixture.change((state) => { state.db.announcements = notices; });
    const seenBy = async (user) => ((await fixture.call('state', { method: 'GET', token: fixture.tokens[user] })).body.db.announcements || []).map((a) => a.id);

    const caregiverSees = await seenBy(caregiver);
    assert.ok(caregiverSees.includes('synthetic-notice-kisumu'), 'a notice reaches the county it addresses');
    assert.ok(!caregiverSees.includes('synthetic-notice-homabay'), 'a county notice does not reach another county');
    assert.ok(caregiverSees.includes('synthetic-notice-everyone'), 'a notice addressed to everyone reaches a field role');
    assert.ok(caregiverSees.includes('synthetic-notice-caregivers'), 'a role notice reaches a holder of that role');
    assert.ok(caregiverSees.includes('synthetic-notice-named'), 'a named-person notice reaches the person named');
    assert.ok(!caregiverSees.includes('synthetic-notice-bogus'), 'an unrecognised audience reaches nobody, not everybody');
    assert.ok(caregiverSees.includes('synthetic-notice-legacy'), 'a notice predating audiences reaches everyone');

    const homaSees = await seenBy('synthetic-homa-mcm.localtest');
    assert.ok(homaSees.includes('synthetic-notice-homabay'), 'the other county sees its own notice');
    assert.ok(!homaSees.includes('synthetic-notice-kisumu'), 'and not the first county\'s');
    assert.ok(!homaSees.includes('synthetic-notice-caregivers'), 'a role notice does not reach a role that does not hold it');

    /* Reading is opened to the addressed staff; publishing is not. */
    const publishAttempt = await fixture.call('state', {
      method: 'PUT', token: fixture.tokens[caregiver],
      body: { patches: [{ c: 'announcements', id: 'synthetic-notice-forged', set: { id: 'synthetic-notice-forged', body: 'SYNTH-NOTICE-FORGED', audience: 'everyone' } }] },
    });
    assert.ok(reasons(publishAttempt).includes('collection_authority_required'),
      'a field role still cannot publish a notice');
  }

  /* The receipt table names the actor and commit revision of other accounts'
     writes, and no screen reads it. It must be withheld on every state
     transport, not merely protected against writes. */
  const receiptView = await fixture.call('state', { method: 'GET', token: fixture.tokens[countyAdmin] });
  assert.equal((receiptView.body.db.stateWriteReceipts || []).length, 0,
    'write receipts are not published to clients');
  assert.doesNotMatch(JSON.stringify(receiptView.body),
    /synthetic-write-receipt-0001/, 'a receipt identifier is not disclosed in a snapshot');
  /* The replay still works after the write, because the server answers from its
     own copy rather than from anything the client can see. */
  const replayAfterHide = await write(countyAdmin, opId,
    batch('synthetic-receipt-vehicle', 'SYNTH-RECEIPT-1'));
  assert.equal(replayAfterHide.body.duplicate, true,
    'a receipt remains usable while being invisible to the client');

  /* The receipt table is server-owned: a client cannot patch it, or it could
     forge an acknowledgement for work that never happened. */
  const forge = await write(countyAdmin, 'synthetic-write-receipt-0002', [
    { c: 'stateWriteReceipts', id: 'forged', set: { id: 'forged', actor: 'x', digest: 'y' } },
  ]);
  assert.ok((forge.body.rejected || []).some((r) => r.reason === 'server_owned_security'),
    'the receipt table cannot be written by a client');

  /* Receipt history cannot be silently truncated. At the retained boundary an
     exact retry remains available, while a new receipt-bearing write pauses
     without changing the state it would otherwise acknowledge. */
  const retainedId = 'synthetic-retained-write-0001';
  const retainedBatch = batch('synthetic-retained-vehicle', 'SYNTH-RETAINED-1');
  assert.equal((await write(countyAdmin, retainedId, retainedBatch)).status, 200);
  const retainedReceipt = fixture.state().db.stateWriteReceipts.find((row) => row.id === retainedId);
  const receiptsBeforeCapacity = structuredClone(fixture.state().db.stateWriteReceipts);
  const retainedRows = Array.from({ length:4999 }, (_, i) => ({
    id:`synthetic-retention-${String(i).padStart(5, '0')}`, actor:'synthetic-actor', digest:'a'.repeat(64),
    commitRev:1, at:'2026-01-01T00:00:00.000Z', applied:0, rejected:0,
  }));
  fixture.change((state) => { state.db.stateWriteReceipts = [...retainedRows, retainedReceipt]; });
  assert.equal(fixture.state().db.stateWriteReceipts.length, 5000);
  const receiptCapacityState = JSON.stringify(fixture.state());
  const retainedRetry = await write(countyAdmin, retainedId, retainedBatch);
  assert.equal(retainedRetry.status, 200);assert.equal(retainedRetry.body.duplicate, true,
    'an exact write retry remains available at receipt capacity');
  const retainedBlocked = await write(countyAdmin, 'synthetic-retained-write-new',
    batch('synthetic-retained-vehicle-new', 'SYNTH-RETAINED-2'));
  assert.equal(retainedBlocked.status, 503);assert.equal(retainedBlocked.body.code, 'state_receipt_retention_capacity');
  assert.equal(JSON.stringify(fixture.state()), receiptCapacityState,
    'receipt capacity cannot save or discard generic-write history');
  fixture.change((state) => { state.db.stateWriteReceipts = receiptsBeforeCapacity; });
}

/* ---------------------------------------------------------------------------
   Paper-form authority. `form.create` (enter a paper form) and `form.verify`
   (attest it against the original) are different capability sets, and the
   server previously checked neither: only an explicit account-level deny was
   honoured, so a role with no verification authority could write
   `status:'verified'` and have a clinical store accept the attestation.
   `submitted` means awaiting verification, not verified - conflating the two
   is what let submitted -> verified skip every authority branch.
   --------------------------------------------------------------------------- */
{
  const formPut = (user, patches) => fixture.call('state', {
    method: 'PUT', token: fixture.tokens[user], body: { patches },
  });
  const rows = () => Object.fromEntries((fixture.state().db.formRecords || []).map((r) => [r.id, r.status]));

  fixture.change((state) => {
    state.db.formRecords = [
      { id: 'synthetic-form-submitted', patientId: 'long', countyId: 'kisumu', status: 'submitted' },
      { id: 'synthetic-form-draft', patientId: 'long', countyId: 'kisumu', status: 'draft' },
    ];
  });

  /* A caregiver enters paper forms but cannot attest them. */
  const attest = await formPut(caregiver, [
    { c: 'formRecords', id: 'synthetic-form-submitted', set: { status: 'verified' } },
  ]);
  assert.ok(reasons(attest).includes('form_verify_required'),
    'a role without form.verify cannot attest a paper form');
  assert.equal(rows()['synthetic-form-submitted'], 'submitted', 'the refused attestation did not land');

  /* Entering a draft is the capability the same role does hold. */
  const draft = await formPut(caregiver, [
    { c: 'formRecords', id: 'synthetic-form-new', set: { patientId: 'long', countyId: 'kisumu', status: 'draft' } },
  ]);
  assert.deepEqual(reasons(draft), [], 'a role with form.create can still enter a draft');

  /* Writing an attestation field is the attestation, whatever the status says
     in the same patch; otherwise the field is a forgery hole around the check. */
  const forgedField = await formPut(caregiver, [
    { c: 'formRecords', id: 'synthetic-form-draft', set: { verifiedBy: 'someone-else' } },
  ]);
  assert.ok(reasons(forgedField).includes('form_verify_required'),
    'an attestation field cannot be written without verification authority');

  /* Re-opening and deleting a verified record are verification decisions. */
  fixture.change((state) => {
    state.db.formRecords.find((r) => r.id === 'synthetic-form-submitted').status = 'verified';
  });
  const reopen = await formPut(caregiver, [
    { c: 'formRecords', id: 'synthetic-form-submitted', set: { status: 'draft' } },
  ]);
  assert.ok(reasons(reopen).includes('form_verify_required'),
    're-opening a verified form needs verification authority');
  const remove = await formPut(caregiver, [
    { c: 'formRecords', id: 'synthetic-form-submitted', del: true },
  ]);
  assert.ok(reasons(remove).includes('form_verify_required'),
    'deleting a verified form needs verification authority');

  /* The capability is real, not just a refusal: an authorised role verifies. */
  const authorised = await formPut(countyAdmin, [
    { c: 'formRecords', id: 'synthetic-form-draft', set: { status: 'verified' } },
  ]);
  assert.deepEqual(reasons(authorised), [], 'a role with form.verify can attest');
  assert.equal(rows()['synthetic-form-draft'], 'verified', 'the authorised attestation landed');

  /* An explicit account denial still beats a role that would otherwise qualify. */
  fixture.change((state) => {
    const account = state.db.users.find((u) => String(u.username || '').toLowerCase().startsWith('synthetic-assistant'));
    account.permOverrides = { deny: ['form.verify'] };
    state.db.formRecords.push({ id: 'synthetic-form-denied', patientId: 'long', countyId: 'kisumu', status: 'submitted' });
  });
  const denied = await formPut('synthetic-assistant.localtest', [
    { c: 'formRecords', id: 'synthetic-form-denied', set: { status: 'verified' } },
  ]);
  assert.ok(reasons(denied).includes('form_verify_required'),
    'an account-level denial beats a role that holds the capability');
}

/* ---------------------------------------------------------------------------
   A delete is the one operation where a duplicate is destructive.

   Current receipt capacity now pauses new receipt-bearing writes rather than
   evicting a receipt. A delete carries no content, though, so an older or
   externally rolled-back snapshot where that receipt is already absent still
   cannot tell a stale retry from a new instruction naming the same row. Before
   this guard the retry removed a row that had been written *after* the original
   delete. This was reproduced, not assumed.

   The tombstone is one entry per deleted record rather than per write. It must
   refuse only the same operation arriving twice; a person genuinely deleting a
   row a second time is a new operation and must still be obeyed.
   --------------------------------------------------------------------------- */
{
  const delOpId = 'op-synthetic-delete-0001';
  const recreateOpId = 'op-synthetic-recreate-01';
  const laterDeleteOpId = 'op-synthetic-delete-0002';
  /* Use an ordinary scoped concern row rather than a document: Item 3 now
     deliberately pauses document mutations, while this block tests generic
     receipt/tombstone behaviour independent of the document workflow. */
  const deleteRow = { c: 'concerns', id: 'synthetic-delete-concern', del: true };
  const createRow = (title) => ({
    c: 'concerns', id: 'synthetic-delete-concern',
    set: { id: 'synthetic-delete-concern', patientId: 'long', countyId: 'kisumu', title },
  });
  const receiptWrite = (opId, patches) => fixture.call('state', {
    method: 'PUT', token: fixture.tokens[caregiver], body: { patches, opId },
  });
  const rowOf = () => (fixture.state().db.concerns || []).find((r) => r && r.id === 'synthetic-delete-concern');
  const tombstones = () => fixture.state().db.stateDeleteTombstones || [];
  /* Simulate a legacy/rollback snapshot where this old receipt is absent. Keep
     enough free slots for the stale retry, real second delete and forge test;
     current code will not create this receipt-loss state by evicting entries. */
  let receiptBeforeLegacySimulation;
  const simulateLegacyReceiptLoss = (tag) => fixture.change((state) => {
    state.db.stateWriteReceipts = Array.from({ length:4997 }, (_, i) => ({
      id: `${tag}-${String(i).padStart(8, '0')}`, actor: 'synthetic-actor', digest: 'a'.repeat(64),
      commitRev: 1, at: '2026-01-01T00:00:00.000Z', applied: 0, rejected: 0,
    }));
  });

  await receiptWrite('op-synthetic-create-0001', [createRow('SYNTHETIC-DELETE-V1')]);
  const firstDelete = await receiptWrite(delOpId, [deleteRow]);
  assert.deepEqual(reasons(firstDelete), [], 'a permitted delete applies');
  assert.equal(rowOf(), undefined, 'the deleted row is gone');
  assert.equal(tombstones().length, 1, 'a committed delete records the operation that performed it');

  await receiptWrite(recreateOpId, [createRow('SYNTHETIC-DELETE-V2')]);
  assert.ok(rowOf(), 'the row is recreated after the delete');

  receiptBeforeLegacySimulation = structuredClone(fixture.state().db.stateWriteReceipts || []);
  simulateLegacyReceiptLoss('synthetic-legacy-receipt');
  const absentLegacyReceipt = await fixture.call(`state/receipt?opId=${delOpId}`, { method: 'GET', token: fixture.tokens[caregiver] });
  assert.equal(absentLegacyReceipt.body.known, false, 'the simulated older snapshot lacks the original delete receipt');

  const staleRelay = await receiptWrite(delOpId, [deleteRow]);
  assert.ok(reasons(staleRelay).includes('stale_operation_replayed'),
    'the same delete arriving twice is refused when an older snapshot lacks its receipt');
  assert.ok(rowOf() && rowOf().title === 'SYNTHETIC-DELETE-V2',
    'a retried delete must not destroy a row written after it');
  assert.equal(tombstones().length, 1, 'a refused retry does not disturb the recorded delete');

  /* Refusing the duplicate must not become refusing deletion. */
  const realSecondDelete = await receiptWrite(laterDeleteOpId, [deleteRow]);
  assert.deepEqual(reasons(realSecondDelete), [], 'a new delete of the same row is a new instruction, not a replay');
  assert.equal(rowOf(), undefined, 'the new delete applies');
  assert.equal(tombstones().find((entry) => entry.id === 'synthetic-delete-concern').op, laterDeleteOpId,
    'the record keeps only the newest destructive operation');

  /* The bookkeeping names another account's operation, so it is server-only. */
  const snapshot = await fixture.call('state', { method: 'GET', token: fixture.tokens[countyAdmin] });
  assert.equal(Object.hasOwn(snapshot.body.db || {}, 'stateDeleteTombstones'), false,
    'the deletion ledger is withheld from snapshots');
  assert.ok(!JSON.stringify(snapshot.body).includes(laterDeleteOpId),
    'a deletion identifier is not disclosed to clients');
  const paged = await fixture.call('state/collection?name=concerns', { method: 'GET', token: fixture.tokens[caregiver] });
  assert.ok(!JSON.stringify(paged.body).includes('stateDeleteTombstones'),
    'the deletion ledger is withheld from paged reads');
  const forgeTombstone = await receiptWrite('op-synthetic-forge-00001', [
    { c: 'stateDeleteTombstones', id: 'forged', set: { id: 'forged', c: 'documents' } },
  ]);
  assert.ok(reasons(forgeTombstone).includes('server_owned_security'),
    'a client cannot write the deletion ledger');

  /* The legacy/recovery guard is bounded too. Its old rolling behaviour would
     drop another record's last destructive-operation identity and reopen the
     exact stale-delete risk this guard exists to contain. Unlike a receipt,
     replacing the tombstone for the same record needs no new retained slot. */
  const tombstonesBeforeCapacity = structuredClone(fixture.state().db.stateDeleteTombstones || []);
  const concernsBeforeCapacity = structuredClone(fixture.state().db.concerns || []);
  const fullTombstoneId = (i) => `synthetic-full-tombstone-${String(i).padStart(4, '0')}`;
  const capacityTarget = 'synthetic-tombstone-capacity-target';
  const replacementTarget = fullTombstoneId(0);
  fixture.change((state) => {
    state.db.stateWriteReceipts = []; // model an older/recovery state with receipts already absent
    state.db.stateDeleteTombstones = Array.from({ length: 5000 }, (_, i) => ({
      c: 'concerns', id: fullTombstoneId(i),
      op: `op-synthetic-full-tombstone-${String(i).padStart(4, '0')}`,
      actor: 'synthetic-actor', at: '2026-01-01T00:00:00.000Z',
    }));
    state.db.concerns = [...concernsBeforeCapacity,
      { id: capacityTarget, patientId: 'long', countyId: 'kisumu', title: 'SYNTHETIC-TOMBSTONE-CAPACITY-TARGET' },
      { id: replacementTarget, patientId: 'long', countyId: 'kisumu', title: 'SYNTHETIC-TOMBSTONE-REPLACEMENT-TARGET' },
    ];
  });
  const tombstoneCapacityState = JSON.stringify(fixture.state());
  const blockedAtTombstoneCapacity = await receiptWrite('op-synthetic-tombstone-capacity-01', [
    { c: 'concerns', id: 'synthetic-tombstone-capacity-first',
      set: { id: 'synthetic-tombstone-capacity-first', patientId: 'long', countyId: 'kisumu', title: 'SYNTHETIC-TOMBSTONE-UNAPPLIED' } },
    { c: 'concerns', id: capacityTarget, del: true },
  ]);
  assert.equal(blockedAtTombstoneCapacity.status, 503,
    'a new delete tombstone pauses when retained delete protection is full');
  assert.equal(blockedAtTombstoneCapacity.body.code, 'state_delete_tombstone_retention_capacity');
  assert.equal(JSON.stringify(fixture.state()), tombstoneCapacityState,
    'tombstone capacity cannot apply an earlier patch, delete a row, discard a tombstone or save a receipt');
  assert.doesNotMatch(JSON.stringify(blockedAtTombstoneCapacity.body), /SYNTHETIC-TOMBSTONE-UNAPPLIED/,
    'the refusal does not echo attempted record contents');

  const replacementAtCapacity = await receiptWrite('op-synthetic-tombstone-replace-01', [
    { c: 'concerns', id: replacementTarget, del: true },
  ]);
  assert.deepEqual(reasons(replacementAtCapacity), [],
    'a new delete for a record with an existing tombstone replaces it without needing another slot');
  assert.equal(tombstones().length, 5000, 'replacing a retained record tombstone keeps the ledger at capacity');
  assert.equal(tombstones().find((entry) => entry.id === replacementTarget).op, 'op-synthetic-tombstone-replace-01',
    'the retained record now names its newest destructive operation');
  assert.ok(tombstones().some((entry) => entry.id === fullTombstoneId(1)),
    'replacing one record tombstone does not evict a different retained record');

  fixture.change((state) => {
    state.db.stateWriteReceipts = receiptBeforeLegacySimulation;
    state.db.stateDeleteTombstones = tombstonesBeforeCapacity;
    state.db.concerns = concernsBeforeCapacity;
  });
}

/* ---------------------------------------------------------------------------
   Server state that lives beside the client database.

   `sessions`, `revokedSessions`, `deltas`, `mergeJournal`, `presence` and
   `weatherCache` exist as *top-level* server state, and the service answers
   from there. A generic patch naming one of them used to fall through to the
   ordinary array upsert: it was acknowledged `processed`, and it changed
   nothing that anything reads. A client was told its write had been applied
   when it had not, and could replace the key with an array of its choosing.

   The client never sends these - sync6.patches() skips presence, mergeJournal,
   weatherCache and audit outright, and presence has its own route - so
   refusing them by name cannot break a real screen.
   --------------------------------------------------------------------------- */
{
  const serverState = ['sessions', 'revokedSessions', 'deltas', 'mergeJournal', 'presence', 'weatherCache'];
  const putPatch = (patch, opId) => fixture.call('state', {
    method: 'PUT', token: fixture.tokens[caregiver], body: { patches: [patch], opId },
  });
  /* A real session row, so the check is not vacuous on an empty fixture. */
  const sessionToken = 'synthetic-session-secret-0001';
  fixture.change((state) => {
    state.sessions = state.sessions || {};
    state.sessions[sessionToken] = {
      username: 'caregiver.nairobird', userId: 'fx-caregiver', roleId: 'caregiver',
      countyId: 'kisumu', deviceId: 'synthetic-device-serial-0001',
    };
  });

  let op = 0;
  for (const collection of serverState) {
    const create = await putPatch(
      { c: collection, id: 'synthetic-server-state', set: { id: 'synthetic-server-state', note: 'SYNTHETIC' } },
      `op-synthetic-state-${String(++op).padStart(4, '0')}`,
    );
    assert.ok(reasons(create).includes('server_state_not_client_owned'),
      `${collection}: a client create must be refused by name, not silently dropped`);
    assert.equal(create.body.results[0].status, 'rejected',
      `${collection}: the per-index result must say refused, not processed`);

    const remove = await putPatch(
      { c: collection, id: 'synthetic-server-state', del: true },
      `op-synthetic-state-${String(++op).padStart(4, '0')}`,
    );
    assert.ok(reasons(remove).includes('server_state_not_client_owned'),
      `${collection}: a client delete must be refused by name`);
  }

  /* The stored session row is untouched, and no read path republishes it. */
  assert.ok(fixture.state().sessions[sessionToken], 'the stored session survives a refused patch');
  for (const [who, token] of [['caregiver', fixture.tokens[caregiver]], ['countyadmin', fixture.tokens[countyAdmin]]]) {
    const snapshot = await fixture.call('state', { method: 'GET', token });
    const text = JSON.stringify(snapshot.body);
    assert.equal(Object.hasOwn(snapshot.body.db || {}, 'sessions'), false,
      `${who}: a snapshot does not carry the session table`);
    assert.equal(text.includes(sessionToken), false, `${who}: no session token is disclosed`);
    assert.equal(text.includes('synthetic-device-serial-0001'), false, `${who}: no session device id is disclosed`);
    const paged = await fixture.call('state/collection?name=sessions', { method: 'GET', token });
    assert.equal(paged.status, 404, `${who}: a session table cannot be enumerated by name`);
  }

  /* Refusing these must not disturb ordinary writes or the delta feed. The
     feed is capped, so the earlier blocks in this file have already filled it;
     "it grew" would be the wrong check. The newest entry is the right one. */
  const ordinary = await fixture.call('state', {
    method: 'PUT', token: fixture.tokens[countyAdmin],
    body: { patches: [{ c: 'budgets', id: 'synthetic-after-refusal', set: { id: 'synthetic-after-refusal', amount: 7 } }] },
  });
  assert.deepEqual(reasons(ordinary), [], 'an ordinary governed write still applies');
  const newest = (fixture.state().deltas || []).slice(-1)[0];
  assert.ok(newest && (newest.patches || []).some((p) => p && p.id === 'synthetic-after-refusal'),
    'the server still records the ordinary write in its delta feed after refusing a state patch');
}

/* A receipt or delete tombstone is safety state, not disposable cache. A
   malformed present ledger must pause the dependent request before it can be
   reset, overwrite a receipt or apply part of a mixed batch. */
{
  const receiptWrite = (opId, patches) => fixture.call('state', {
    method: 'PUT', token: fixture.tokens[countyAdmin], body: { patches, opId },
  });
  const receiptId = 'synthetic-invalid-receipt-01';
  fixture.change((state) => {
    state.db.stateWriteReceipts = [{
      id: receiptId, actor: 'synthetic-owner', digest: 'not-a-sha256-digest',
      commitRev: 1, at: '2026-01-01T00:00:00.000Z', applied: 1, rejected: 0,
    }];
  });
  const receiptSnapshot = JSON.stringify(fixture.state().db);
  const receiptRev = fixture.state().rev;
  const lookup = await fixture.call(`state/receipt?opId=${receiptId}`, { method: 'GET', token: fixture.tokens[countyAdmin] });
  assert.equal(lookup.status, 503, 'malformed receipt storage is not treated as an empty ledger');
  assert.equal(lookup.body.code, 'state_receipts_invalid');
  const blockedWrite = await receiptWrite('synthetic-blocked-write-01', [
    { c: 'budgets', id: 'synthetic-invalid-receipt-budget', set: { id: 'synthetic-invalid-receipt-budget', amount: 8 } },
  ]);
  assert.equal(blockedWrite.status, 503, 'a receipt-bound write pauses before applying');
  assert.equal(blockedWrite.body.code, 'state_receipts_invalid');
  assert.equal(JSON.stringify(fixture.state().db), receiptSnapshot, 'a malformed receipt ledger is retained, not reset or overwritten');
  assert.equal(fixture.state().rev, receiptRev, 'a paused receipt-bound write does not advance revision');

  fixture.change((state) => {
    state.db.stateWriteReceipts = [];
    state.db.stateDeleteTombstones = [{
      c: 'documents', id: 'synthetic-invalid-tombstone-doc', op: 'synthetic-invalid-tombstone-01',
      actor: 'synthetic-owner', at: 'not-a-date',
    }];
  });
  const tombstoneSnapshot = JSON.stringify(fixture.state().db);
  const tombstoneRev = fixture.state().rev;
  const blockedDelete = await receiptWrite('synthetic-blocked-delete-01', [
    { c: 'documents', id: 'synthetic-invalid-tombstone-doc', del: true },
  ]);
  assert.equal(blockedDelete.status, 503, 'malformed delete replay protection pauses before a delete');
  assert.equal(blockedDelete.body.code, 'state_delete_tombstones_invalid');
  assert.equal(JSON.stringify(fixture.state().db), tombstoneSnapshot, 'a malformed tombstone ledger is retained, not reset or replaced');
  assert.equal(fixture.state().rev, tombstoneRev, 'a paused delete does not advance revision');
}

console.log('Non-patient collection authority: 21 governed collections refuse a field role, '
  + 'the owning roles still write, denials win, forged request records are refused, '
  + 'paper-form entry is separated from verification authority, retained receipts and tombstones '
  + 'pause new records without eviction, replayed deletes cannot destroy newer rows, '
  + 'and malformed receipt/tombstone ledgers pause safely.');
