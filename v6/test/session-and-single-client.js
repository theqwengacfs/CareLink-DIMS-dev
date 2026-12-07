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
  const activeConfig = await A.__br.fetch('/api/admin/system-config', {headers:{'X-CareLink-Session':staleToken}});
  const oldConfig = await activeConfig.json();
  ok('the original session can read configuration before the takeover',activeConfig.status===200);
  const desiredTheme = oldConfig.config.entryTheme === 'clinic' ? 'heritage' : 'clinic';
  const baseFetch = global.fetch;
  /* Pause the next primary root compare-and-set so a test can decide which of
     two concurrent requests commits first. Each barrier resumes exactly once;
     the wrapper is always removed before the next scenario. */
  function holdNextRootCommit(){
    const gate={arrived:false,resume:null,reached:null};
    gate.reached=new Promise(r=>{gate._reached=r;});
    gate.release=new Promise(r=>{gate.resume=r;});
    let closed=false;
    global.fetch=async (input,init={})=>{
      let cmd;
      try { cmd=JSON.parse(init.body || 'null'); } catch (_e) { cmd=null; }
      if(!closed && Array.isArray(cmd) && cmd[0]==='EVAL' && typeof cmd[1]==='string' &&
         cmd[1].includes('redis.sha1hex') && cmd[1].includes("redis.call('SET'") && cmd[3]==='carelink_cloud_v66'){
        closed=true; gate.arrived=true; gate._reached(); await gate.release;
      }
      return baseFetch(input,init);
    };
    return gate;
  }
  async function awaitBarrier(gate){
    let timer;
    try {
      await Promise.race([gate.reached,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('synthetic CAS barrier was not reached')),10000);})]);
    } finally { clearTimeout(timer); }
  }
  const writeConfig=(token,theme)=>A.__br.fetch('/api/admin/system-config',{method:'POST',headers:{
    'X-CareLink-Session':token,'Content-Type':'application/json'},body:JSON.stringify({entryTheme:theme})});

  /* ---- ordering 1: the earlier window wins, so the takeover is refused ---
     A takeover releases the earlier lease before it can reserve its own. If it
     then loses the compare-and-set, the account must not be left without an
     owner: an unowned lease lets the next ordinary sign-in succeed while the
     earlier session is still valid, which would mean two browsers at once. */
  const firstGate=holdNextRootCommit();
  const earlyWrite=writeConfig(staleToken,desiredTheme);
  await awaitBarrier(firstGate);
  const secondGate=holdNextRootCommit();
  const refusedTakeover=B.run(`LOGIN6.takeover=true; FORMS.login6(__fd({username:'${ACCOUNT}',password:'${PRIVATE}'}))`);
  await awaitBarrier(secondGate);
  firstGate.resume(); const earlyResult=await earlyWrite;
  secondGate.resume(); await refusedTakeover;
  global.fetch=baseFetch;
  ok('the earlier synthetic write commits when it reaches the primary first',earlyResult.status===200,String(earlyResult.status));
  ok('a takeover that loses that race reports a conflict instead of appearing to succeed',B.run('AUTH.user') === null);
  ok('the refused takeover is explained to the person',B.run('Boolean(LOGIN6.error)') === true);
  const stillOwned=await A.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the window that was never actually retired keeps its session',stillOwned.status===200,String(stillOwned.status));
  const other=await openBrowser(handler);
  await other.run(`FORMS.login6(__fd({username:'${ACCOUNT}',password:'${PRIVATE}'}))`);
  ok('a refused takeover leaves the account still held, not silently shared',other.run('AUTH.user') === null &&
    other.run('Boolean(LOGIN6.conflict)') === true);

  /* ---- ordering 2: the takeover wins, so an authorized older write is
     refused rather than overwriting the new sign-in --------------------- */
  const settledConfig=await (await A.__br.fetch('/api/admin/system-config',{headers:{'X-CareLink-Session':staleToken}})).json();
  ok('the earlier window writes a second, different setting before the next attempt',
    settledConfig.config.entryTheme===desiredTheme);
  const nextTheme=desiredTheme==='clinic'?'heritage':'clinic';
  const gate=holdNextRootCommit();
  const pendingWrite=writeConfig(staleToken,nextTheme);
  await awaitBarrier(gate);
  const takeover=B.run(`LOGIN6.takeover=true; FORMS.login6(__fd({username:'${ACCOUNT}',password:'${PRIVATE}'}))`);
  await takeover;
  gate.resume();
  const delayedWrite=await pendingWrite;
  global.fetch=baseFetch;
  ok('the takeover signs the new browser in', B.run('Boolean(AUTH.user)') === true);
  ok('a previously authorized synthetic write cannot overwrite a committed takeover',delayedWrite.status===409,String(delayedWrite.status));
  const afterConfig=await B.__br.fetch('/api/admin/system-config',{headers:{'X-CareLink-Session':B.run('SYNC.sessionToken')}});
  const afterConfigBody=await afterConfig.json();
  ok('the delayed write did not change the synthetic configuration',afterConfig.status===200 &&
    afterConfigBody.config.entryTheme===desiredTheme,String(afterConfigBody.config.entryTheme));
  ok('and needs no administrator approval to get there', B.run('LOGIN6.busy') === false);

  /* ---- the older window is retired at once, not in 31 minutes ---------- */
  const stale = await A.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the earlier window stops reading shared state immediately', stale.status === 401, String(stale.status));
  ok('the client treated that as an ended session, not a glitch', A.run('AUTH.user') === null);
  const staleWho = await A.__br.fetch('/api/session/whoami', { headers: { 'X-CareLink-Session': staleToken } });
  const staleWhoBody = await staleWho.json();
  ok('the older window is told plainly that the account signed in elsewhere',
    staleWhoBody.code === 'session_superseded', JSON.stringify(staleWhoBody));

  /* Compare retired and current sessions on real handler routes in the same
     synthetic KV fixture. Current-session controls prevent a missing/disabled
     route or a malformed request from being mistaken for revocation coverage.
     The mutation probes are intentionally invalid and must not write. */
  const guardedProbes = [
    ['snapshot','state','GET',undefined,200,401],
    ['delta','state?since=1','GET',undefined,200,401],
    ['collection','state/collection?name=patients','GET',undefined,200,401],
    ['receipt','state/receipt?opId=retired_session_test_001','GET',undefined,200,401],
    ['credential metadata','credentials','GET',undefined,200,401],
    ['device review','admin/devices','GET',undefined,200,403],
    ['paused audit','audit','GET',undefined,503,401],
    ['state mutation','state','PUT',{receipt:{},opId:'synthetic_id_for_conflict'},400,401],
    ['configuration mutation','admin/system-config','POST',{entryTheme:'synthetic-invalid-theme'},400,403],
  ];
  const cloudBeforeProbes = kv.get('carelink_cloud_v66');
  const activeToken = B.run('SYNC.sessionToken');
  for(const [name,route,method,body,activeStatus,retiredStatus] of guardedProbes){
    const call = (browser,token)=>browser.fetch('/api/'+route,{method,
      headers:{'X-CareLink-Session':token,...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    const active = await call(B.__br,activeToken);
    const retired = await call(A.__br,staleToken);
    ok(`current-session control reaches ${name}`,active.status === activeStatus, String(active.status));
    ok(`retired session cannot reach ${name}`,retired.status === retiredStatus, String(retired.status));
  }
  ok('paired read and rejected-write probes preserve the synthetic cloud root',kv.get('carelink_cloud_v66') === cloudBeforeProbes);
  /* The mutation probes above deliberately send invalid bodies, so they only
     show the retired token is stopped before validation. These two use a valid,
     authorized-shape write: the current session's is accepted and the same
     request with the retired token is refused without changing the root. */
  const validTheme = oldConfig.config.entryTheme === 'clinic' ? 'heritage' : 'clinic';
  const currentValidWrite = await B.__br.fetch('/api/admin/system-config',{method:'POST',
    headers:{'X-CareLink-Session':activeToken,'Content-Type':'application/json'},
    body:JSON.stringify({entryTheme:validTheme})});
  ok('the current session can commit a valid configuration change',currentValidWrite.status===200,String(currentValidWrite.status));
  const rootAfterCurrentWrite = kv.get('carelink_cloud_v66');
  const otherTheme = validTheme === 'clinic' ? 'heritage' : 'clinic';
  const retiredValidWrite = await A.__br.fetch('/api/admin/system-config',{method:'POST',
    headers:{'X-CareLink-Session':staleToken,'Content-Type':'application/json'},
    body:JSON.stringify({entryTheme:otherTheme})});
  /* This route folds "not signed in" and "not chief" into one 403, so the
     status alone is not the evidence; the unchanged root below is. */
  ok('a retired session cannot commit a valid configuration change',retiredValidWrite.status===403,String(retiredValidWrite.status));
  ok('the refused retired write left the synthetic cloud root untouched',kv.get('carelink_cloud_v66') === rootAfterCurrentWrite);
  /* ---- write-side lease fence ------------------------------------------
     Revocation normally retires a superseded session, but revocation is only a
     record in the database being written. Here the revocation record is absent
     and the lease names another owner, which is what a stale replica, a lost
     revocation write or a takeover that failed after releasing the lease can
     look like. The write must be refused and the root must not change; a read is
     still served, which is a documented limitation rather than a guarantee. */
  const leaseKey = [...kv.store.keys()].find(k => k.startsWith('carelink_account_session_v3_') && !k.endsWith(':at'));
  ok('the synthetic lease key is present for the fence probe', Boolean(leaseKey));
  const rootBeforeFence = kv.get('carelink_cloud_v66');
  kv.store.set(leaseKey, 'synthetic-foreign-owner');
  /* The lease answer is cached for a few seconds; this window is a documented
     bound on how long a superseded session could still commit. */
  await new Promise(r => setTimeout(r, 3300));
  const fencedWrite = await B.__br.fetch('/api/admin/system-config',{method:'POST',
    headers:{'X-CareLink-Session':activeToken,'Content-Type':'application/json'},
    body:JSON.stringify({entryTheme:otherTheme})});
  const fencedBody = await fencedWrite.json();
  ok('a write is refused while another session owns the account lease',
    fencedWrite.status === 401 && fencedBody.code === 'session_superseded',
    `${fencedWrite.status} ${fencedBody.code || ''}`);
  ok('the fenced write left the synthetic cloud root untouched', kv.get('carelink_cloud_v66') === rootBeforeFence);
  const readWhileFenced = await B.__br.fetch('/api/state',{headers:{'X-CareLink-Session':activeToken}});
  ok('reads are not fenced by lease ownership in this build', readWhileFenced.status === 200, String(readWhileFenced.status));
  /* A lease that has lapsed or been released without a sign-out may be taken by
     the still-valid session, so a window that kept working is not stuck. The
     lease answer is cached for a few seconds, so wait past that interval. */
  kv.store.delete(leaseKey); kv.store.delete(leaseKey + ':at');
  await new Promise(r => setTimeout(r, 3300));
  const selfHealed = await B.__br.fetch('/api/admin/system-config',{method:'POST',
    headers:{'X-CareLink-Session':activeToken,'Content-Type':'application/json'},
    body:JSON.stringify({entryTheme:otherTheme})});
  ok('a valid session can take a lease nobody holds instead of being locked out',
    selfHealed.status === 200, String(selfHealed.status));
  ok('the reclaimed lease now names a single owner', Boolean(kv.store.get(leaseKey)) &&
    !String(kv.store.get(leaseKey)).startsWith('synthetic-foreign-owner'));
  /* Disabled workspace-flow routes return 404 before session lookup; that gate
     is not evidence the enabled workflow checks a retired session. */
  for(const token of [activeToken,staleToken]){
    const browser=token===activeToken?B.__br:A.__br;
    const hidden=await browser.fetch('/api/workspace-flows',{headers:{'X-CareLink-Session':token}});
    ok('the disabled workspace route remains hidden for this synthetic client',hidden.status===404,String(hidden.status));
  }

  /* ---- the arriving window works -------------------------------------- */
  const live = await B.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the newest window keeps working', live.status === 200, String(live.status));

  /* Exercise token renewal with the real API handler and synthetic KV. A fresh
     token must be installed before testing a later authenticated request. */
  const preBeatToken = B.run('SYNC.sessionToken');
  const beatSeconds = await B.run('SYNC.beat()');
  const postBeatToken = B.run('SYNC.sessionToken');
  ok('an activity beat returns the fifteen-minute server window', beatSeconds === 900, String(beatSeconds));
  ok('the client installs the server-issued replacement token',
    /^s1\.[^.]+\.[^.]+$/.test(postBeatToken || '') && postBeatToken !== preBeatToken);
  const renewed = await B.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the browser can use its renewed token', renewed.status === 200, String(renewed.status));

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
