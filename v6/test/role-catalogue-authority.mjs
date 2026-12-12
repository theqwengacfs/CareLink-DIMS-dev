/* The permission catalogue is not application data.

   The client resolves a role from the shared state before its compiled
   catalogue, so a `roles` row that any signed-in account could write redefined
   what every console in the installation was allowed to draw: `perms: ['*']`
   with `scope: {geo:'global'}` is a privilege escalation aimed at other
   people's screens, and a forged delete removes a role somebody is working
   under. The server's own decisions use compiled role sets and were not
   escalated - which is why the two must not disagree.

   Synthetic hosted API only: no real account, credential or record is used. */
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
const put = (user, collection, id, set, extra = {}) => fixture.call('state', {
  method: 'PUT', token: fixture.tokens[user],
  body: { patches: [{ c: collection, id, set: { id, ...set }, ...extra }] },
});
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const rows = (collection) => fixture.state().db[collection] || [];

const FORGED = { name: 'Caregiver', perms: ['*'], scope: { geo: 'global', records: 'all' } };

/* ---- the catalogue itself ------------------------------------------------- */
for (const user of ['caregiver.nairobird', 'mcm.kisumu', 'coord.nairobird',
  'kisumu.admin', 'synthetic-director.localtest', 'synthetic-finance.localtest']) {
  const res = await put(user, 'roles', 'caregiver', FORGED);
  ok(`${user} cannot redefine a compiled role`, res.status === 200 &&
    JSON.stringify(reasons(res)) === '["role_catalogue_server_owned"]', JSON.stringify(reasons(res)));
}
ok('nothing was stored for the refused catalogue writes', rows('roles').length === 0,
  String(rows('roles').length));

const created = await put('caregiver.nairobird', 'roles', 'synthetic-super', { name: 'Synthetic Super', perms: ['*'] });
ok('a field role cannot add a catalogue entry either',
  JSON.stringify(reasons(created)) === '["role_catalogue_server_owned"]');
ok('and no such entry exists', !rows('roles').some((r) => r.id === 'synthetic-super'));

const deleted = await fixture.call('state', {
  method: 'PUT', token: fixture.tokens['caregiver.nairobird'],
  body: { patches: [{ c: 'roles', id: 'mcm', del: true }] },
});
ok('a catalogue delete is refused by name',
  JSON.stringify(reasons(deleted)) === '["role_catalogue_server_owned"]');

/* Even the system administrator cannot write it through this path: the setup
   merge owns the catalogue, and a patch path that can rewrite it is a patch
   path that can be aimed at somebody else's session. */
const chief = await put('chief', 'roles', 'caregiver', FORGED);
ok('the system administrator is refused too, because setup owns this collection',
  JSON.stringify(reasons(chief)) === '["role_catalogue_server_owned"]');

/* ---- the custom-role list ------------------------------------------------ */
for (const user of ['caregiver.nairobird', 'mcm.kisumu', 'kisumu.admin',
  'synthetic-director.localtest', 'synthetic-intl.localtest']) {
  const res = await put(user, 'customRoles', `syn-${user}`, { name: 'Synthetic Role', perms: ['*'] });
  ok(`${user} cannot write the custom-role list`,
    JSON.stringify(reasons(res)) === '["role_catalogue_authority_required"]', JSON.stringify(reasons(res)));
}
ok('none of those rows were stored',
  !rows('customRoles').some((r) => r && String(r.id).startsWith('syn-')));
ok('the county administrator is not the catalogue administrator',
  JSON.stringify(reasons(await put('kisumu.admin', 'customRoles', 'syn-admin-role', {}))) ===
  '["role_catalogue_authority_required"]');

const chiefCustom = await put('chief', 'customRoles', 'syn-chief-role', { name: 'Synthetic Chief Role', perms: ['report.departmental'] });
ok('the development console keeps its path: the system administrator may restore a custom role',
  JSON.stringify(reasons(chiefCustom)) === '[]', JSON.stringify(reasons(chiefCustom)));
ok('and that row is stored as written',
  rows('customRoles').some((r) => r.id === 'syn-chief-role'));

/* An explicit denial is authoritative for the one account it names. The
   fixture's chief session belongs to an account named chief.admin that has no
   users row yet, so one is added - the denial lives on the server-owned
   account, not on the session. */
fixture.change((s) => {
  /* The directory row must carry the same ID the credential was issued with.
     A row with its own invented ID is a second candidate for that username, and
     the server treats an ambiguous identity as a stale session, not as an
     account whose denial it can evaluate. */
  s.db.users.push({ id: s.creds['chief.admin'].id, name: 'Synthetic Chief', username: 'chief.admin', roleId: 'chief',
    countyId: 'kisumu', areaIds: [], status: 'active', permOverrides: { deny: ['role.manage'] } });
});
ok('an explicit role.manage denial stops the administrator as well',
  JSON.stringify(reasons(await put('chief', 'customRoles', 'syn-denied-role', {}))) ===
  '["role_catalogue_authority_required"]');
fixture.change((s) => {
  const u = s.db.users.find((x) => x.username === 'chief.admin');
  delete u.permOverrides;
});
ok('the denial is recorded on an account, so it is the account that is checked',
  (fixture.state().db.users || []).some((u) => u.username === 'chief.admin'));
ok('removing the denial restores it',
  JSON.stringify(reasons(await put('chief', 'customRoles', 'syn-restored-role', {}))) === '[]');

/* ---- what a refusal may say ---------------------------------------------- */
const echo = await put('caregiver.nairobird', 'roles', 'caregiver',
  { name: 'Caregiver', perms: ['SYNTHETIC-ESCALATION-MARKER'] });
ok('a refusal does not echo the attempted values',
  !JSON.stringify(echo.body).includes('SYNTHETIC-ESCALATION-MARKER'));

/* ---- and it does not leak through the state a client reads -------------- */
await put('caregiver.nairobird', 'roles', 'caregiver', FORGED);
const state = await fixture.call('state', { token: fixture.tokens['caregiver.nairobird'] });
ok('the forged entry is in neither the stored state nor the client\'s reads',
  !(state.body.db?.roles || []).some((r) => r && r.id === 'caregiver') &&
  !(fixture.state().db.roles || []).some((r) => r && r.id === 'caregiver'));

/* ---- the same shape must not slip in through another collection --------- */
ok('a role row cannot be smuggled in as a user override',
  JSON.stringify(reasons(await fixture.call('state', {
    method: 'PUT', token: fixture.tokens['caregiver.nairobird'],
    body: { patches: [{ c: 'users', id: 'u-caregiver-nairobi', set: { id: 'u-caregiver-nairobi', perms: ['*'] } }] },
  }))).length > 0);

console.log(`role-catalogue-authority: ${passed} checks passed`);
