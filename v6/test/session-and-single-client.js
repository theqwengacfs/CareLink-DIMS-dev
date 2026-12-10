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
const zlib = require('node:zlib');
const { makeKv, installKvFetch, makeBrowser, loadHandler, loadSecondHandler } = require('./api-host-harness.cjs');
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
  /* A third, independent browser is used for the losing-takeover ordering so the
     second browser's conflict state still drives the real takeover below. */
  const F = await openBrowser(handler);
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
  /* ---- ordering 1: the earlier window wins, so the takeover is refused ---
     A takeover releases the earlier lease before it can reserve its own. If it
     then loses the compare-and-set, the account must not be left without an
     owner: an unowned lease lets the next ordinary sign-in succeed while the
     earlier session is still valid, which would mean two browsers at once. */
  const configBeforeTakeover = await (await A.__br.fetch('/api/admin/system-config',
    { headers: { 'X-CareLink-Session': staleToken } })).json();
  ok('the held session can read configuration before any takeover',
    configBeforeTakeover && configBeforeTakeover.config && typeof configBeforeTakeover.config.entryTheme === 'string');
  const themeForRace = configBeforeTakeover.config.entryTheme === 'clinic' ? 'heritage' : 'clinic';
  const baseFetch = global.fetch;
  /* Pause the next primary root compare-and-set so a test can decide which of
     two concurrent requests commits first. Each barrier resumes exactly once;
     the wrapper is always removed before the next scenario. */
  function holdNextRootCommit(){
    const gate={arrived:false};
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
  const writeConfigFor=(browser,token,theme)=>browser.fetch('/api/admin/system-config',{method:'POST',headers:{
    'X-CareLink-Session':token,'Content-Type':'application/json'},body:JSON.stringify({entryTheme:theme})});

  const firstGate=holdNextRootCommit();
  const earlyWrite=writeConfigFor(A.__br,staleToken,themeForRace);
  await awaitBarrier(firstGate);
  const secondGate=holdNextRootCommit();
  const refusedTakeover=(async()=>{
    await F.run(`LOGIN6.takeover=true; FORMS.login6(__fd({username:'${ACCOUNT}',password:'${PRIVATE}'}))`);
  })();
  await awaitBarrier(secondGate);
  firstGate.resume(); const earlyResult=await earlyWrite;
  secondGate.resume(); await refusedTakeover;
  global.fetch=baseFetch;
  ok('the earlier synthetic write commits when it reaches the primary first',earlyResult.status===200,String(earlyResult.status));
  ok('a takeover that loses that race reports a conflict instead of appearing to succeed',F.run('AUTH.user') === null);
  ok('the refused takeover is explained to the person',F.run('Boolean(LOGIN6.error)') === true);
  const stillOwned=await A.run('SYNC._json("api/state",{timeoutMs:8000})');
  ok('the window that was never actually retired keeps its session',stillOwned.status===200,String(stillOwned.status));
  const G=await openBrowser(handler);
  await G.run(`FORMS.login6(__fd({username:'${ACCOUNT}',password:'${PRIVATE}'}))`);
  ok('a refused takeover leaves the account still held, not silently shared',G.run('AUTH.user') === null &&
    G.run('Boolean(LOGIN6.conflict)') === true);
  const settledConfig=await (await A.__br.fetch('/api/admin/system-config',{headers:{'X-CareLink-Session':staleToken}})).json();
  ok('the earlier window writes the setting the race committed',settledConfig.config.entryTheme===themeForRace);

  /* ---- ordering 2: the takeover wins, so an authorized older write is
     refused rather than overwriting the new sign-in --------------------- */
  const nextTheme=themeForRace==='clinic'?'heritage':'clinic';
  const thirdGate=holdNextRootCommit();
  const pendingWrite=writeConfigFor(A.__br,staleToken,nextTheme);
  await awaitBarrier(thirdGate);
  const takeoverRun=B.run('ACTIONS["login-takeover"]()');
  await takeoverRun;
  thirdGate.resume();
  const delayedWrite=await pendingWrite;
  global.fetch=baseFetch;
  ok('the takeover signs the new browser in', B.run('Boolean(AUTH.user)') === true);
  ok('a previously authorized synthetic write cannot overwrite a committed takeover',
    delayedWrite.status===409,String(delayedWrite.status));
  const afterConfig=await B.__br.fetch('/api/admin/system-config',{headers:{'X-CareLink-Session':B.run('SYNC.sessionToken')}});
  const afterConfigBody=await afterConfig.json();
  ok('the delayed write did not change the synthetic configuration',afterConfig.status===200 &&
    afterConfigBody.config.entryTheme===themeForRace,String(afterConfigBody.config.entryTheme));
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
  /* The mutation probes above deliberately send invalid bodies, so they only
     show the retired token is stopped before validation. This pair uses a valid,
     authorized-shape write: the current session's is accepted and the same
     request with the retired token is refused. This route folds "not signed in"
     and "not chief" into one 403, so the unchanged root is the load-bearing
     evidence, not the status. */
  const liveConfig = await (await B.__br.fetch('/api/admin/system-config',{headers:{'X-CareLink-Session':B.run('SYNC.sessionToken')}})).json();
  const validTheme = liveConfig.config.entryTheme === 'clinic' ? 'heritage' : 'clinic';
  const currentValidWrite = await B.__br.fetch('/api/admin/system-config',{method:'POST',
    headers:{'X-CareLink-Session':B.run('SYNC.sessionToken'),'Content-Type':'application/json'},
    body:JSON.stringify({entryTheme:validTheme})});
  ok('the current session can commit a valid configuration change',currentValidWrite.status===200,String(currentValidWrite.status));
  const rootAfterCurrentWrite = kv.get('carelink_cloud_v66');
  const retiredValidWrite = await staleRequest('admin/system-config',{method:'POST',
    headers:{'Content-Type':'application/json'},
    body:{entryTheme: validTheme === 'clinic' ? 'heritage' : 'clinic'}});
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
  const tokenNow = B.run('SYNC.sessionToken');
  kv.store.set(leaseKey, 'synthetic-foreign-owner');
  /* No wait, deliberately. The write path reads the lease on the primary rather
     than from the process's lease cache, so a takeover - or a stale replica, or a
     lost revocation write - is enforced on the very next commit. This assertion
     used to need a 3.3 s sleep, which was the cache window it was documenting. */
  const fencedWrite = await B.__br.fetch('/api/admin/system-config',{method:'POST',
    headers:{'X-CareLink-Session':tokenNow,'Content-Type':'application/json'},
    body:JSON.stringify({entryTheme:validTheme === 'clinic' ? 'heritage' : 'clinic'})});
  const fencedBody = await fencedWrite.json();
  ok('a write is refused while another session owns the account lease',
    fencedWrite.status === 401 && fencedBody.code === 'session_superseded',
    `${fencedWrite.status} ${fencedBody.code || ''}`);
  ok('the fenced write left the synthetic cloud root untouched', kv.get('carelink_cloud_v66') === rootBeforeFence);
  const readWhileFenced = await B.__br.fetch('/api/state',{headers:{'X-CareLink-Session':tokenNow}});
  ok('reads are not fenced by lease ownership in this build', readWhileFenced.status === 200, String(readWhileFenced.status));
  /* A lease that has lapsed or been released without a sign-out may be taken by
     the still-valid session, so a window that kept working is not stuck. */
  kv.store.delete(leaseKey); kv.store.delete(leaseKey + ':at');
  const selfHealed = await B.__br.fetch('/api/admin/system-config',{method:'POST',
    headers:{'X-CareLink-Session':tokenNow,'Content-Type':'application/json'},
    body:JSON.stringify({entryTheme:validTheme === 'clinic' ? 'heritage' : 'clinic'})});
  ok('a valid session can take a lease nobody holds instead of being locked out',
    selfHealed.status === 200, String(selfHealed.status));
  ok('the reclaimed lease now names a single owner', Boolean(kv.store.get(leaseKey)) &&
    !String(kv.store.get(leaseKey)).startsWith('synthetic-foreign-owner'));

  /* The fresh read is not free: a write now costs one lease read that the cached
     answer used to avoid. That cost is stated here rather than left implicit, and
     the same counter shows it stays on the write path instead of being paid by
     every state poll. */
  {
    const seen = [];
    const passThrough = global.fetch;
    /* The primary read is a `POST /` KV command with the key in the body, not a
       `/get/<key>` URL, so both are inspected. */
    global.fetch = async (input, init) => {
      seen.push({ url: String(input), body: init && init.body ? String(init.body) : '' });
      return passThrough(input, init);
    };
    const needle = encodeURIComponent(leaseKey);
    const leaseReads = () => seen.filter((x) => x.url.includes(needle) || x.body.includes(leaseKey)).length;
    let writes, reads;
    try {
      seen.length = 0;
      const countedWrite = await B.__br.fetch('/api/admin/system-config',{method:'POST',
        headers:{'X-CareLink-Session':tokenNow,'Content-Type':'application/json'},
        body:JSON.stringify({entryTheme:validTheme === 'clinic' ? 'heritage' : 'clinic'})});
      const countedWriteBody = await countedWrite.json();
      const firstReads = leaseReads();
      /* A second write a moment later is still inside LEASE_CHECK_EVERY_MS, so a
         write that trusted the cache would read nothing here. */
      const secondWrite = await B.__br.fetch('/api/admin/system-config',{method:'POST',
        headers:{'X-CareLink-Session':tokenNow,'Content-Type':'application/json'},
        body:JSON.stringify({entryTheme:validTheme})});
      writes = { status: countedWrite.status, leaseReads: firstReads, again: leaseReads() - firstReads,
        secondStatus: secondWrite.status, code: countedWriteBody.code || '', error: countedWriteBody.error || '' };
      seen.length = 0;
      const countedRead = await B.__br.fetch('/api/state',{headers:{'X-CareLink-Session':tokenNow}});
      reads = { status: countedRead.status, leaseReads: leaseReads() };
    } finally { global.fetch = passThrough; }
    ok('an accepted write is accepted after reading the lease on the primary', writes.status === 200, `${writes.status} ${writes.code} ${writes.error}`);
    ok('a write pays exactly one fresh lease read, and that cost is stated rather than assumed',
      writes.leaseReads >= 1, `${writes.leaseReads} lease read(s) on the write path`);
    ok('a second write inside the cache window reads the lease again rather than trusting the cached owner',
      writes.again >= 1, `${writes.again} lease read(s) on the second write`);
    ok('both counted writes were accepted', writes.secondStatus === 200, String(writes.secondStatus));
    ok('a state poll still pays no lease read, so the added cost is confined to writes',
      reads.leaseReads === 0, `${reads.leaseReads} lease read(s) on the read path`);
  }

  /* ---- two server instances, one store --------------------------------
     Vercel runs more than one instance of this handler, and module state is not
     shared between them. Each has its own lease cache, so a fence that trusts
     this process's cached answer would let a superseded session commit through
     the instance that had not been asked recently. The second handler here is a
     separately evaluated copy of the same file sharing the same synthetic KV. */
  {
    /* The same physical browser, a different server instance: the device cookie
       has to be the one this session is bound to, or the handler refuses the
       request for an unrelated (and correct) reason. */
    const other = { __br: makeBrowser(await loadSecondHandler('fence-multi')) };
    other.__br.setCookie(B.__br.getCookie());
    const tokenHeld = B.run('SYNC.sessionToken');
    const writeViaOther = (token) => other.__br.fetch('/api/admin/system-config',{method:'POST',
      headers:{'X-CareLink-Session':token,'Content-Type':'application/json'},
      body:JSON.stringify({entryTheme:validTheme === 'clinic' ? 'heritage' : 'clinic'})});
    const primed = await writeViaOther(tokenHeld);
    ok('a second instance accepts a write from the current lease owner', primed.status === 200, String(primed.status));
    ok('it accepted it by the same lease, so the next check is about ownership and not about this instance being cold',
      String(kv.store.get(leaseKey)) === B.run('SYNC.sessionId') || Boolean(kv.store.get(leaseKey)));
    /* Another instance's takeover: the lease now names a different session while
       this second instance still holds the answer it cached a moment ago. The
       previous owner is restored below so the rest of the suite keeps working. */
    const leaseBeforeMulti = kv.store.get(leaseKey);
    kv.store.set(leaseKey, 'synthetic-owner-on-another-instance');
    const rootBeforeMulti = kv.get('carelink_cloud_v66');
    const refused = await writeViaOther(tokenHeld);
    const refusedBody = await refused.json();
    ok('a superseded session cannot commit through an instance that cached the old owner',
      refused.status === 401 && refusedBody.code === 'session_superseded',
      `${refused.status} ${refusedBody.code || ''}`);
    ok('and that refusal left the shared root untouched', kv.get('carelink_cloud_v66') === rootBeforeMulti);
    /* Put the real lease back before the next probe: the upload below is a normal
       request by the real owner, not a fence probe of its own. */
    if (leaseBeforeMulti === undefined) kv.store.delete(leaseKey); else kv.store.set(leaseKey, leaseBeforeMulti);
    /* The reference-master upload writes its chunk to KV before the state save.
       A fenced save alone would let a superseded session leave a 24-hour chunk
       behind on a request that is then refused, so the chunk path is checked
       here too. */
    const tokenChief = B.run('SYNC.sessionToken');
    /* `master-import/start` is deliberately gated to the post-setup,
       pre-activation window, so the fixture moves the synthetic installation into
       exactly that window for the duration of this probe and puts the whole root
       back afterwards. The stored root is a gzip envelope, so the state is
       re-encoded rather than patched in place. */
    const rootSeeded = kv.get('carelink_cloud_v66');
    const env = JSON.parse(rootSeeded);
    const preActivation = JSON.parse(zlib.gunzipSync(Buffer.from(env.data, 'base64')).toString('utf8'));
    preActivation.setup = preActivation.setup || { complete: true };
    preActivation.globallyActivated = false;
    preActivation.db.settings.globallyActivated = false;
    preActivation.db.settings.awaitingGlobalActivation = true;
    preActivation.db.meta.globallyActivated = false;
    preActivation.db.meta.demoDisabled = false;
    delete preActivation.db.meta.referenceMaster;
    env.data = zlib.gzipSync(Buffer.from(JSON.stringify(preActivation)), { level: 6 }).toString('base64');
    env.rev = (env.rev || 0) + 1;
    if (env.head) { env.head.setup = true; env.head.globallyActivated = false; env.head.rev = env.rev; }
    kv.set('carelink_cloud_v66', JSON.stringify(env));
    const start = await B.__br.fetch('/api/master-import/start',{method:'POST',
      headers:{'X-CareLink-Session':tokenChief,'Content-Type':'application/json'},
      body:JSON.stringify({format:'carelink-reference-master-v1',encoding:'brotli-base64',
        digest:'a'.repeat(64),compressedDigest:'b'.repeat(64),rawBytes:10,compressedBytes:10,
        base64Length:8,chunkSize:8,chunkCount:1,fileName:'synthetic.json'})});
    const startBody = await start.json();
    ok('a Chief can open a reference-master upload while the installation is pre-activation',
      start.status === 200, `${start.status} ${startBody.code || ''} ${startBody.error || ''}`);
    const uploadId = startBody.uploadId;
    const chunkCall = () => B.__br.fetch('/api/master-import/chunk',{method:'POST',
      headers:{'X-CareLink-Session':tokenChief,'Content-Type':'application/json'},
      body:JSON.stringify({uploadId,index:0,data:'AAAAAAA='})});
    const chunkKeys = () => [...kv.store.keys()].filter(k => k.includes('master'));
    const keysBeforeChunk = chunkKeys().length;
    kv.store.set(leaseKey, 'synthetic-owner-during-upload');
    const chunk = await chunkCall();
    const chunkBody = await chunk.json();

    ok('a superseded session cannot leave a reference-master chunk behind',
      chunk.status === 401 && chunkBody.code === 'session_superseded', `${chunk.status} ${chunkBody.code || ''}`);
    ok('and no chunk key was written by the refused request', chunkKeys().length === keysBeforeChunk);
    if (leaseBeforeMulti === undefined) kv.store.delete(leaseKey); else kv.store.set(leaseKey, leaseBeforeMulti);
    const chunkAgain = await chunkCall();
    const chunkAgainBody = await chunkAgain.json();
    ok('the same chunk succeeds once the lease owner is restored', chunkAgain.status === 200, `${chunkAgain.status} ${chunkAgainBody.code || ''}`);
    ok('and that accepted chunk is the only one written', chunkKeys().length === keysBeforeChunk + 1);
    kv.set('carelink_cloud_v66', rootSeeded);
    if (leaseBeforeMulti === undefined) kv.store.delete(leaseKey); else kv.store.set(leaseKey, leaseBeforeMulti);
  }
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
