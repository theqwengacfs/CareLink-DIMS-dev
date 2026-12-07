/* ============================================================================
   signed-session-boundary.mjs — a stateless session remains server-owned
   --------------------------------------------------------------------------
   Online CareLink normally uses a small signed session token rather than
   rewriting the whole cloud snapshot at every poll. That is also its read-after-
   write / replica-lag path: the newly issued token can be accepted before a
   replica has its session row.

   A signed token has old role, county and device claims in it. Those claims may
   make the token verifiable, but they must NEVER become its authority. This test
   uses the actual API behind its KV contract and proves four boundaries:

     * the signature cannot be changed;
     * the HttpOnly same-origin device proof is still required;
     * an old chief claim loses chief powers immediately after a server demotion;
     * account and device revocation end the token immediately.

   The mutable credential/device values are altered directly in the KV fixture
   to model the current primary state while a route observes a token that has no
   corresponding `state.sessions[token]` record. That is deliberately stricter
   than an ordinary request: it pins the stateless token path itself, instead
   of accidentally exercising only the stored-session path. This primary-state
   mock does not simulate stale replicas or prove immediate revocation in a
   real deployment.
   ============================================================================ */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeKv, installKvFetch, makeBrowser, loadHandler } = require('./api-host-harness.cjs');

process.env.KV_REST_API_URL = 'https://kv-carelink.test';
process.env.KV_REST_API_TOKEN = 'signed-session-boundary-token';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const ROOT = 'carelink_cloud_v66';
const PASSWORD = 'Signed#Boundary2027!X';
let passed = 0;
function ok(name, condition, detail = '') {
  assert.ok(condition, `${name}${detail ? ` — ${detail}` : ''}`);
  passed++;
  console.log(`  ok  ${name}`);
}

function readRoot(kv) {
  const raw = kv.get(ROOT);
  assert.ok(raw, 'fixture must have a cloud root');
  return JSON.parse(raw);
}
function changeRoot(kv, mutate) {
  const state = readRoot(kv);
  mutate(state);
  kv.set(ROOT, JSON.stringify(state));
  return state;
}
async function call(browser, route, { method = 'GET', body, token } = {}) {
  const response = await browser.fetch(`/api/${route}`, {
    method,
    headers: {
      ...(token ? { 'X-CareLink-Session': token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

const kv = makeKv();
installKvFetch(kv);
const handler = await loadHandler();
const ownerBrowser = makeBrowser(handler);

const setup = await call(ownerBrowser, 'setup', {
  method: 'POST',
  body: {
    admin: { username: 'chief.admin', password: PASSWORD, name: 'Chief boundary fixture' },
    db: { meta: { schema: 6, label: 'signed-session-boundary' }, settings: {}, users: [], patients: [] },
  },
});
ok('a separately commissioned fixture starts cleanly', setup.status === 200, JSON.stringify(setup.body));

const login = await call(ownerBrowser, 'auth/login', {
  method: 'POST', body: { username: 'chief.admin', password: PASSWORD },
});
ok('the fixture has a server-signed session token', login.status === 200 && /^s1\.[^.]+\.[^.]+$/.test(login.body.token || ''), JSON.stringify(login.body));
const token = login.body.token;

const afterLogin = readRoot(kv);
ok('the exercised request has no stored session row to fall back on',
  !Object.hasOwn(afterLogin.sessions || {}, token), Object.keys(afterLogin.sessions || {}).join(','));
const deviceId = Object.keys(afterLogin.devices || {})[0];
ok('the password-verified browser has an approved server device record',
  Boolean(deviceId) && afterLogin.devices[deviceId].status === 'approved' && afterLogin.devicePolicyInstalled === true);

const usable = await call(ownerBrowser, 'state', { token });
ok('the signed token works for its original browser without a session row', usable.status === 200, JSON.stringify(usable.body));

const altered = await call(ownerBrowser, 'state', { token: `${token}x` });
ok('one changed token character invalidates the HMAC signature', altered.status === 401, JSON.stringify(altered.body));

const copiedTokenBrowser = makeBrowser(handler);
const copied = await call(copiedTokenBrowser, 'state', { token });
ok('a copied token without its HttpOnly device proof is refused', copied.status === 401, JSON.stringify(copied.body));

changeRoot(kv, (state) => { state.creds['chief.admin'].roleId = 'finance'; });
const demotedIdentity = await call(ownerBrowser, 'session/whoami', { token });
ok('a stateless signed token takes its role from current server credentials',
  demotedIdentity.status === 200 && demotedIdentity.body.session.roleId === 'finance', JSON.stringify(demotedIdentity.body));
const demotedChiefRoute = await call(ownerBrowser, 'admin/devices', { token });
ok('a chief claim embedded before demotion cannot retain chief access',
  demotedChiefRoute.status === 403, JSON.stringify(demotedChiefRoute.body));

changeRoot(kv, (state) => { state.devices[deviceId].status = 'revoked'; });
const revokedDevice = await call(ownerBrowser, 'state', { token });
ok('device revocation stops the stateless signed token immediately', revokedDevice.status === 401, JSON.stringify(revokedDevice.body));

changeRoot(kv, (state) => {
  state.devices[deviceId].status = 'approved';
  state.creds['chief.admin'].revokedAt = new Date().toISOString();
});
const revokedAccount = await call(ownerBrowser, 'state', { token });
ok('account revocation stops the stateless signed token immediately', revokedAccount.status === 401, JSON.stringify(revokedAccount.body));

console.log(`signed session boundary: ${passed} checks passed, 0 failed`);
