/* ============================================================================
   session-and-single-client.js — one live client per account, and a session
   that ends when the person leaves rather than 31 minutes later.

   The Foundation asked for four things that all meet at the same place:
     B1  the session must end immediately when the tab or window closes;
     C4  sign-in must not require "browser approval" or a 31-minute wait;
     D4  one account may only be signed in once at a time.

   Both ends are asserted here against the *real* `api/index.js` handler behind a
   real `fetch`, not a stub, because the failure mode lives in the interaction
   between the account lease, the stored session record and the signed token.

   The 31 minutes came from two idle windows that disagreed: the screen ended at
   900 s, the server kept accepting the token for 1800 s, and the lease ran 60 s
   past that. Both ends now use one number, and a lease that changes hands retires
   the older token at once instead of leaving it valid until a sweep.
   ============================================================================ */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeKv, installKvFetch, makeBrowser, loadHandler } = require('./api-host-harness.cjs');
const { makeCtx } = require('./dom');

process.env.KV_REST_API_URL = 'https://kv-carelink.test';
process.env.KV_REST_API_TOKEN = 'session-test-token';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
/* The duplicate-submission grace exists so a double-tapped sign-in cannot bounce
   two windows against each other. A deliberate second sign-in is not a duplicate,
   so this suite switches the grace off and exercises the takeover itself; the
   duplicate rule is pinned by api-security.mjs ("parallel attempts have one
   winner"). */
process.env.CARELINK_LOGIN_GRACE_MS = '0';

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const API = fs.readFileSync(path.join(__dirname, '..', '..', 'api', 'index.js'), 'utf8');
const ACCOUNT = 'system.admin';
const TEMP = 'Kx9!vQ2#mTz7Lp';
const PRIVATE = 'Safe#Vault2027!Xy9';

async function openBrowser(handler) {
  const br = makeBrowser(handler);
  const c = makeCtx({
    location: br.location,
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36' },
    fetch: br.fetch,
    performance: { now: () => Date.now() },
  });
  c.ctx.__fd = (f) => ({ get: (k) => (k in f ? f[k] : null) });
  await c.run('boot()');
  c.__br = br;
  return c;
}

(async () => {
  /* ---- the windows agree on one duration -------------------------------- */
  const idle = Number((API.match(/const IDLE_SECONDS = (\d+);/) || [])[1]);
  ok('the server idle window is fifteen minutes', idle === 900, String(idle));
  ok('the lease is the idle window plus one minute, not plus a second window',
    API.includes('const SESSION_LEASE_SECONDS = IDLE_SECONDS + 60;'));
  ok('the screen ends at the same fifteen minutes the server does',
    /WARN_AT: 870,\s*\/\/[^\n]*\n\s*END_AT: 900,/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8')));
  ok('nobody has to wait 31 minutes for a lease to lapse',
    !/IDLE_SECONDS = 1800/.test(API) && !/IDLE_SECONDS = 1860/.test(API));

  /* ---- close the tab, lose the account --------------------------------- */
  const sync = fs.readFileSync(path.join(__dirname, '..', 'src', 'sync6.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
  ok('an exit release mechanism is present', /releaseOnExit\(\)\{/.test(sync));
  ok('the release requests keepalive', /keepalive:true/.test(sync));
  ok('closing the tab is wired to pagehide', /addEventListener\('pagehide'/.test(app));
  ok('an idle hidden page attempts an exit release',
    /addEventListener\('visibilitychange'/.test(app) && /visibilityState!=='hidden'/.test(app));
  ok('the release only gives up the session and never touches records',
    !/releaseOnExit[\s\S]{0,600}?DB\.save\(|releaseOnExit[\s\S]{0,600}?DB\.db\s*=/.test(sync));

  const page=makeCtx();
  page.run(`DB.load(); DB.seedDemo(); AUTH.user=DB.db.users[0]; globalThis.__exitCalls=0; SYNC.releaseOnExit=()=>{__exitCalls++};`);
  page.run(`releaseSessionOnPageHide({persisted:true})`);
  ok('back-forward cache navigation does not release the session',page.run('__exitCalls')===0);
  page.run(`releaseSessionOnPageHide({persisted:false})`);
  ok('a non-cached exit attempts release without claiming delivery',page.run('__exitCalls')===1);
  ok('server conflict text does not promise a browser close succeeded',!/Closing that window releases the account immediately|A closed window releases the account immediately/.test(API));
  /* Operational guidance is a safety boundary too. Historical notes once
     overclaimed that pagehide releases were definitive and that browser-held
     work replayed safely. Pin the current, deliberately narrower statement so
     a future wording cleanup cannot turn a best-effort attempt into a promise. */
  const promptAudit = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'audit', 'PROMPT-AUDIT-001.md'), 'utf8');
  const buildLog = fs.readFileSync(path.join(__dirname, '..', 'docs', 'BUILD_LOG.md'), 'utf8');
  const offlineRequirements = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'OFFLINE_SECURITY_REQUIREMENTS.md'), 'utf8');
  ok('the prompt audit labels browser-close release partial and best effort',
    /\| B1 \|[\s\S]*?\*\*PARTIAL[\s\S]*?best effort only[\s\S]*?must \*\*not\*\* be represented as immediate logout/.test(promptAudit));
  ok('the build log corrects historical close, outbox and offline-sign-in overclaims',
    /Current safety corrections to historical release notes below/.test(buildLog) &&
    /Browser close is not definitive logout/.test(buildLog) &&
    /Legacy held work is not a durable or encrypted outbox/.test(buildLog) &&
    /Browser-local offline sign-in is paused/.test(buildLog));
  ok('offline requirements say a held generic batch is never automatically resent',
    /selected hosted client does \*\*not\*\* automatically resend a browser-held generic batch/.test(offlineRequirements) &&
    /actor-bound, receipt-only GET checks/.test(offlineRequirements));

  /* ---- a real host, two real browsers ---------------------------------- */
  const kv = makeKv();
  installKvFetch(kv);
  const handler = await loadHandler();

  const A = await openBrowser(handler);
  await A.run(`PROD_SETUP.completeFourStepHostSetup({orgNameVal:'LOMAMO Foundation Kenya',shortNameVal:'LOMAMO',seedMode:'empty',chiefUsername:'${ACCOUNT}',chiefPassword:'${TEMP}',loginUrl:'https://carelink.test'})`);
  await A.run(`FORMS.login6(__fd({username:'${ACCOUNT}',password:'${TEMP}'}))`);
  await A.run(`FORMS.mustchange6(__fd({current:'${TEMP}',password:'${PRIVATE}',password2:'${PRIVATE}',autoFeedCloudMaster:'1'}))`);
  ok('the commissioning account can sign in and take a private password',
    A.run('Boolean(AUTH.user)') === true && A.run('AUTH.mustChange') === false);

  const before = await A.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the signed-in client can read shared state', before.status === 200);
  /* Keep the retired window's token so the test can ask the host what happened
     to it, exactly as the client's own beat would. */
  const staleToken = A.run('SYNC.sessionToken');

  /* ---- a second browser signs in: no approval step, no waiting --------- */
  const B = await openBrowser(handler);
  ok('the second browser is a different physical device',
    B.__br.getCookie() !== A.__br.getCookie(), 'device cookies matched');
  await B.run(`FORMS.login6(__fd({username:'${ACCOUNT}',password:'${PRIVATE}'}))`);
  /* The account is open on A, so the second browser is refused - but it is refused
     with an offer, not with a waiting room. */
  ok('the second browser is not signed in silently over the first', B.run('AUTH.user') === null);
  ok('the refusal offers a takeover instead of asking the person to wait 31 minutes',
    B.run('Boolean(LOGIN6.conflict && LOGIN6.conflict.username)') === true);
  ok('a takeover is never offered for what looks like a duplicate submission',
    /canTakeover: !duplicateSubmission/.test(API));
  /* Take the account over deliberately, as the person would by pressing the button. */
  await B.run('ACTIONS["login-takeover"]()');
  ok('the takeover signs the new browser in', B.run('Boolean(AUTH.user)') === true);
  ok('and needs no administrator approval to get there', B.run('LOGIN6.busy') === false);

  /* ---- the older window is retired at once, not in 31 minutes ---------- */
  const stale = await A.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the earlier window stops reading shared state immediately', stale.status === 401, String(stale.status));
  ok('the client treated that as an ended session, not a glitch', A.run('AUTH.user') === null);
  const staleWho = await A.__br.fetch('/api/session/whoami', { headers: { 'X-CareLink-Session': staleToken } });
  const staleWhoBody = await staleWho.json();
  ok('the older window is told plainly that the account signed in elsewhere',
    staleWhoBody.code === 'session_superseded', JSON.stringify(staleWhoBody));

  /* A takeover must retire the old signed token at each representative active
     authenticated boundary, not only the main state read above. Use the actual handler and the
     retired browser's device proof so a route cannot accidentally pass merely
     because it sees an unfamiliar device. These requests intentionally use
     valid-enough payloads: a denial proves revocation happened before a command,
     export or mutation could examine or change anything. */
  const staleRequest = (route, options = {}) => A.__br.fetch(`/api/${route}`, {
    method: options.method || 'GET',
    headers: { 'X-CareLink-Session': staleToken, ...(options.headers || {}) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  /* A lost acknowledgement may cause the retired browser to retry logout. That
     is intentionally idempotent, but its former session ID must not release the
     lease which now belongs to B. This is a different safety property from
     merely rejecting a stale state read: the old client is allowed an `ok` reply
     only because the compare-and-release is owner-bound on the server. */
  const cloudBeforeRetiredLogout = kv.get('carelink_cloud_v66');
  const retiredLogout = await staleRequest('auth/logout', { method:'POST', body:{} });
  const retiredLogoutBody = await retiredLogout.json();
  ok('a retired browser may only acknowledge its own idempotent logout',
    retiredLogout.status === 200 && retiredLogoutBody.ok === true, JSON.stringify(retiredLogoutBody));
  ok('a retired logout cannot release the newer browser lease or change state',
    kv.get('carelink_cloud_v66') === cloudBeforeRetiredLogout &&
    /* A state read alone does not renew the owner lease. A successful beat does,
       so it proves the stale compare-and-release did not delete B's lease. */
    (await B.run('SYNC.beat()')) === 900);

  const staleProbe = [
    ['state snapshot', 'state'],
    ['state delta', 'state?since=1'],
    ['scoped collection', 'state/collection?name=patients'],
    ['write receipt', 'state/receipt?opId=retired-session-request-001'],
    ['equipment-ledger lookup', 'equipment-loans'],
    ['credential export', 'credentials'],
    ['chief device review', 'admin/devices'],
    ['audit/merge diagnostic', 'audit'],
    ['session renewal', 'session/beat', { method:'POST', body:{} }],
    ['generic state mutation', 'state', { method:'PUT', body:{ baseRev:0, patches:[] } }],
    ['care command', 'care/command', { method:'POST', body:{ command:'case.open', payload:{}, requestId:'retired-session-request-003' } }],
    ['administrative mutation', 'admin/system-config', { method:'POST', body:{ entryTheme:'default' } }],
  ];
  const cloudBeforeStaleProbes = kv.get('carelink_cloud_v66');
  for (const [name, route, options] of staleProbe) {
    const response = await staleRequest(route, options);
    /* Some role-gated administrative handlers deliberately use 403 for both a
       missing session and an insufficient role. The security invariant is that
       a revoked token never receives a 2xx result, regardless of that wording. */
    ok(`the retired token is denied before ${name}`,
      response.status >= 400 && response.status < 500, `${route} returned ${response.status}`);
  }
  ok('retired-token commands leave the shared snapshot unchanged',
    kv.get('carelink_cloud_v66') === cloudBeforeStaleProbes);
  /* Workspace-flow routes are disabled in this fixture before the database is
     loaded, intentionally returning a route-hiding 404 even to a valid session.
     This test does not mistake that deployment gate for session enforcement: it
     separately proves the retired token cannot turn a hidden endpoint into a
     successful lookup or command. The enabled referral workflow needs its own
     approved deployment/device acceptance path. */
  for (const [name, route, options] of [
    ['hidden workspace-flow lookup', 'workspace-flows'],
    ['hidden workspace-flow command', 'workspace-flows', { method:'POST', body:{ command:'referral.submit', payload:{}, requestId:'retired-session-request-002' } }],
  ]) {
    const response = await staleRequest(route, options);
    ok(`the retired token receives no successful ${name}`, response.status === 404, `${route} returned ${response.status}`);
  }

  /* ---- the arriving window works -------------------------------------- */
  const live = await B.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the newest window keeps working', live.status === 200, String(live.status));

  /* A signed token has a 15-minute issued-at window. The server returns a fresh
     signed token on a successful beat instead of rewriting the full cloud state;
     the browser must actually install it or an active person will be signed out
     exactly one idle window later despite the visible activity beat. */
  const preBeatToken = B.run('SYNC.sessionToken');
  const beatSeconds = await B.run('SYNC.beat()');
  const postBeatToken = B.run('SYNC.sessionToken');
  ok('an activity beat refreshes the fifteen-minute server window', beatSeconds === 900, String(beatSeconds));
  ok('the client installs the server-issued replacement token',
    /^s1\.[^.]+\.[^.]+$/.test(postBeatToken || '') && postBeatToken !== preBeatToken);
  const renewed = await B.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the browser keeps working with the token it installed from the beat', renewed.status === 200, String(renewed.status));

  /* ---- signing out frees the account immediately ----------------------- */
  await B.run('SYNC.logout()');
  const leaseKeys = () => [...kv.store.keys()].filter((k) => /account_session_v3|<no-r>/i.test(String(k)) && /session/.test(String(k)));
  ok('signing out releases the account lease', leaseKeys().length === 0, leaseKeys().join(','));

  const C = await openBrowser(handler);
  await C.run(`FORMS.login6(__fd({username:'${ACCOUNT}',password:'${PRIVATE}'}))`);
  ok('the same account can sign in again straight away, with no wait',
    C.run('Boolean(AUTH.user)') === true);

  /* ---- an explicitly delivered synthetic exit request ----------------- */
  C.run('SYNC.releaseOnExit()');
  await new Promise((r) => setTimeout(r, 400));
  const D = await openBrowser(handler);
  await D.run(`FORMS.login6(__fd({username:'${ACCOUNT}',password:'${PRIVATE}'}))`);
  ok('a delivered synthetic exit release frees the account for the next sign-in',
    D.run('Boolean(AUTH.user)') === true);

  /* ---- the audit trail records the supersession ---------------------- */
  /* ---- a double-tapped sign-in must not bounce two windows --------------- */
  const duplicateRule = fs.readFileSync(path.join(__dirname, '..', '..', 'api', 'index.js'), 'utf8');
  ok('a duplicate submission inside the grace window is refused rather than bouncing two windows',
    /LOGIN_DUPLICATE_GRACE_MS/.test(duplicateRule) && /duplicateSubmission/.test(duplicateRule));
  ok('the grace window is short enough not to feel like a lockout',
    /CARELINK_LOGIN_GRACE_MS\);[\s\S]{0,80}?: 5000;/.test(duplicateRule) || /: 5000;/.test(duplicateRule));

  ok('the takeover is in the audit trail, not silent',
    /auth\.client_superseded/.test(API) && /supersededSessionId/.test(API));
  ok('the losing session id is revoked in the same write as the new sign-in',
    /state\.revokedSessions\[`sid:\$\{supersededSessionId\}`\]/.test(API));
  ok('a takeover does not cost every later poll an extra KV read',
    !/lease\.owner !== s\.sessionId/.test(API) && !/lease\.owner !== verified\.sid/.test(API));
  /* The lease is consulted where a session changes hands, not on every poll, and
     an unreadable store reports `known:false` rather than "nobody is signed in". */
  ok('an unreadable KV store never signs a working person out',
    /known: false, owner: null/.test(API) && /if \(!sessionReserved\)/.test(API));
  ok('the single-client lease is still what decides who owns the account',
    /reserveLoginSession/.test(API) && /releaseSessionLease/.test(API) && /SESSION_LEASE_SECONDS = IDLE_SECONDS \+ 60/.test(API));

  console.log(`session-and-single-client: ${passed} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
