/* Hosted PC/tablet regression coverage for the single online-source workflow. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');

let passed = 0;
function check(name, condition) {
  assert.ok(condition, name);
  passed++;
  console.log(`  ok  ${name}`);
}
function hostedCtx() {
  return makeCtx({
    location: { hash: '', protocol: 'https:', origin: 'https://carelink.test', host: 'carelink.test' },
    navigator: { userAgent: 'hosted-regression-test' },
    performance: { now: () => Date.now() },
    sessionStorage: { getItem(){ return null; }, setItem(){}, removeItem(){} },
  });
}
const setupHealth = {
  ok: true, cloud: true, onlineDatabase: true, setup: true, commissioned: true,
  demoMode: false, globallyActivated: false, demoDisabled: false, rev: 7,
  storageDriver: 'cloud-kv-redis', host: 'carelink.test',
};

(async () => {
  {
    const c = hostedCtx();
    c.run(`localStorage.removeItem(DB.KEY); DB.db = null; DB.load();`);
    check('a fresh hosted tablet does not auto-seed a device-local demo register',
      c.run(`DB.db.patients.length === 0 && DB.db.users.length === 0 && !DB.db.meta.freshSeeded`));
  }

  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); APPX.host = null; SYNC.server = null;
      SYNC._json = async () => ({ ok:false, status:503, body:{ ok:false, error:'KV unavailable' } });`);
    const before = c.run('JSON.stringify(DB.db)');
    await assert.rejects(
      c.run(`PROD_SETUP.completeFourStepHostSetup({ orgNameVal:'Test Org', shortNameVal:'TEST', seedMode:'empty', chiefPassword:'Kx9!vQ2#mTz7Lp' })`),
      /KV unavailable/
    );
    check('a failed hosted setup cannot report success or leave the commissioned local document behind',
      c.run('JSON.stringify(DB.db)') === before && c.run(`!DB.db.settings.hostSetupComplete && !APPX.host`));
  }

  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); APPX.host = null; SYNC.server = null;
      SYNC._json = async (url) => url === 'api/setup'
        ? { ok:true, status:200, body:{ ok:true, rev:7 } }
        : { ok:true, status:200, body:${JSON.stringify(setupHealth)} };`);
    const result = await c.run(`PROD_SETUP.completeFourStepHostSetup({ orgNameVal:'Test Org', shortNameVal:'TEST', seedMode:'empty', chiefPassword:'Kx9!vQ2#mTz7Lp' })`);
    check('hosted setup returns success only after the shared health state confirms commissioning',
      result && result.cloudVerified === true && c.run(`APPX.host.setup === true && APPX.host.commissioned === true`));

    const tabletLogin = c.run(`(()=>{
      /* Simulate a fresh tablet: no cached users, only the same health snapshot. */
      AUTH.user = null; DB.db = DB.blank(); APPX.screen = 'login'; LOGIN6.tab = 'demo';
      return renderLogin6();
    })()`);
    check('a fresh tablet with the commissioned health snapshot sees sign-in, not demo or first-run setup',
      c.run(`LOGIN6.tab === 'signin'`) &&
      !/data-tab="demo"|data-act="load-demo"|First-run online setup|Live host setup/i.test(tabletLogin));
  }

  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); APPX.host = { setup:false, commissioned:false, demoMode:false, globallyActivated:false }; SYNC.server = APPX.host;
      SYNC._json = async (url) => url === 'api/setup'
        ? { ok:true, status:200, body:{ ok:true, rev:8 } }
        : { ok:false, status:503, body:{ ok:false, error:'health unavailable' } };`);
    await assert.rejects(
      c.run(`PROD_SETUP.completeFourStepHostSetup({ orgNameVal:'Test Org', shortNameVal:'TEST', seedMode:'empty', chiefPassword:'Kx9!vQ2#mTz7Lp' })`),
      /fresh health read/
    );
    check('an accepted-but-unverified setup stays fail-closed without claiming completion',
      c.run(`APPX.host.commissioned === true && APPX.host.setup === true`) &&
      !/data-tab="demo"|First-run online setup/i.test(c.run(`(()=>{ APPX.screen='login'; LOGIN6.tab='demo'; return renderLogin6(); })()`)));
  }

  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); APPX.host = { setup:false, commissioned:false, demoMode:false, globallyActivated:false };
      SYNC.server = APPX.host; APPX.screen = 'onboard'; ONB.step = 4; ONB.seed = 'reference';`);
    const html = c.run(`renderOnboarding6()`);
    check('live Vercel commissioning offers only the safe empty production register',
      c.run(`ONB.seed === 'empty'`) && !/data-seed="reference"/.test(html) &&
      /empty production register/.test(html) && /4\.5 MB Function request limit/.test(html));
  }

  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); APPX.host = null; SYNC.server = null; __setupCalled = false;
      SYNC._json = async () => { __setupCalled = true; return { ok:true, status:200, body:{ok:true} }; };`);
    const before = c.run('JSON.stringify(DB.db)');
    await assert.rejects(
      c.run(`PROD_SETUP.completeFourStepHostSetup({ orgNameVal:'Test Org', shortNameVal:'TEST', seedMode:'reference', chiefPassword:'Kx9!vQ2#mTz7Lp' })`),
      /empty patient register/
    );
    check('an oversized hosted reference setup is refused before seeding or sending a request',
      c.run(`__setupCalled === false`) && c.run('JSON.stringify(DB.db)') === before);
  }

  {
    const c = hostedCtx();
    c.run(`fetch = async () => ({ ok:false, status:413, json:async () => { throw new Error('Vercel HTML error page'); } });`);
    const response = await c.run(`SYNC._json('api/setup', { method:'POST' })`);
    check('a Vercel 413 response becomes an actionable payload-limit error',
      response && response.status === 413 && response.body.code === 'payload_too_large' &&
      /empty patient register/.test(response.body.error));
  }

  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); seedOfficial(DB.db, new Date(), { patients:0, mustChange:true });
      AUTH.user = DB.db.users.find(u => u.username === 'chief.admin');
      AUTH.session = { started:todayISO(), last:Date.now(), token:'chief-session' };
      APPX.host = { setup:true, commissioned:true, demoMode:false, globallyActivated:false };
      SYNC.server = APPX.host; SYNC.sessionToken = 'chief-session';
      SYNC._json = async () => ({ ok:false, status:503, body:{ ok:false, error:'KV write failed' } });`);
    const result = await c.run(`PROD_SETUP.activateSystemGlobally({})`);
    check('a failed hosted global activation returns no credential pack and rolls back the local activation flag',
      result === null && c.run(`!DB.db.settings.globallyActivated && !APPX.host.globallyActivated && !PROD_SETUP.lastPack`));
  }

  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); seedOfficial(DB.db, new Date(), { patients:0, mustChange:true });
      AUTH.user = DB.db.users.find(u => u.username === 'chief.admin');
      AUTH.session = { started:todayISO(), last:Date.now(), token:'chief-session' };
      APPX.host = { setup:true, commissioned:true, demoMode:false, globallyActivated:false };
      SYNC.server = APPX.host; SYNC.sessionToken = 'chief-session';
      SYNC._json = async (url, opts) => {
        if(url === 'api/setup/activate-global'){
          __activationRequest = JSON.parse(opts.body);
          __serverIssued=__activationRequest.accounts.map((a,index)=>({username:a.username,password:'Fixture#Generated'+index+'!Xy',expiresAt:'2026-11-29T00:00:00Z',mustChange:true}));
          return { ok:true, status:200, body:{ ok:true, rev:12, issued:__serverIssued, preserved:[] } };
        }
        if(url === 'api/health') return { ok:true, status:200, body:{ ok:true, setup:true, commissioned:true,
          demoMode:false, globallyActivated:true, demoDisabled:true, rev:12, storageDriver:'cloud-kv-redis' } };
        throw new Error('unexpected request '+url);
      };`);
    const pack = await c.run(`PROD_SETUP.activateSystemGlobally({})`);
    check('hosted activation sends roster metadata only and uses server-generated passwords in the confidential pack',
      pack && pack.count > 0 && c.run(`__activationRequest.accounts.length === ${pack.count} &&
        __activationRequest.accounts.every(a => a.username && !Object.hasOwn(a,'password') && !Object.hasOwn(a,'tempPassword')) &&
        PROD_SETUP.lastPack.rows.every(row=>__serverIssued.some(issued=>issued.username===row.username && issued.password===row.tempPassword && issued.expiresAt===row.expiresAt)) &&
        APPX.host.globallyActivated === true`));
  }

  // Delayed activation uses an isolated staging copy and does not release
  // credentials across a session transition. All records here are synthetic.
  for(const scenario of ['refused','edit-after-accept','session-switch','expiry-on-refresh']){
    const c=hostedCtx();let resolve;c.ctx.__request=new Promise(done=>{resolve=done;});
    c.run(`DB.db=DB.blank();seedOfficial(DB.db,new Date(),{patients:0,mustChange:true});
      AUTH.user=DB.db.users.find(u=>u.username==='chief.admin');AUTH.online=true;
      APPX.host={setup:true,commissioned:true,demoMode:false,globallyActivated:false};SYNC.server=APPX.host;
      SYNC.storeToken('chief-token');SYNC.rebase();APPX.dirty=false;
      globalThis.__alerts=[];toast=(...args)=>__alerts.push(args);
      SYNC._json=async(url)=>url==='api/setup/activate-global'?__request:
        {ok:true,body:{ok:true,setup:true,commissioned:true,globallyActivated:true,rev:12}};`);
    if(scenario==='expiry-on-refresh') c.run(`SYNC.pullFull=async()=>{SYNC.storeToken(null);AUTH.user=null;return false;};`);
    const task=c.run(`PROD_SETUP.activateSystemGlobally({})`);
    check(`${scenario}: activation is protected while the request is in flight`,c.run(`SYNC._activationBusy && SYNC.transitionWorkAtRisk()`));
    if(scenario==='refused' || scenario==='edit-after-accept') c.run(`DB.db.visits.push({id:'synthetic-concurrent-edit'});APPX.dirty=true;`);
    if(scenario==='session-switch') c.run(`SYNC.storeToken('new-token');AUTH.user={id:'new',username:'new',roleId:'chief'};`);
    resolve(scenario==='refused'?{ok:false,body:{error:'synthetic refusal'}}:{ok:true,body:{ok:true,rev:12,issued:[]}});
    const pack=await task;
    if(scenario==='refused') check('activation refusal preserves edits made during the request',pack===null && c.run(`DB.db.visits.some(v=>v.id==='synthetic-concurrent-edit') && !SYNC._activationBusy`));
    if(scenario==='edit-after-accept') check('activation refresh does not replace concurrent edits',c.run(`DB.db.visits.some(v=>v.id==='synthetic-concurrent-edit') && APPX.dirty && !SYNC._activationBusy`));
    if(scenario==='session-switch' || scenario==='expiry-on-refresh') check(`${scenario}: no activation credentials are released`,pack===null && c.run(`!SYNC._activationBusy && !PROD_SETUP.lastPack`));
  }

  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();seedOfficial(DB.db,new Date(),{patients:0,mustChange:true});
      AUTH.user=DB.db.users.find(u=>u.username==='chief.admin');AUTH.online=true;
      APPX.host={setup:true,commissioned:true,demoMode:false,globallyActivated:false};SYNC.server=APPX.host;
      SYNC.storeToken('chief-token');SYNC.rebase();APPX.dirty=false;SYNC._sleep=async()=>{};
      render=()=>{};toast=()=>{};globalThis.__writes=0;DB.persistState=()=>{__writes++;};
      fetch=async()=>({ok:false,status:401,json:async()=>({code:'session_superseded'})});
      const original=SYNC._json.bind(SYNC);
      SYNC._json=async(url,opts)=>url==='api/setup/activate-global'?{ok:true,body:{ok:true,rev:12,issued:[]}}:
        url==='api/health'?{ok:true,body:{ok:true,setup:true,commissioned:true,globallyActivated:true,rev:12}}:original(url,opts);`);
    const pack=await c.run('PROD_SETUP.activateSystemGlobally({})');
    check('a real 401 during activation refresh ends the session without releasing credentials or persisting the workspace',
      pack===null && c.run(`!AUTH.user && !SYNC.sessionToken && SYNC._transitionWorkPending && !SYNC._activationBusy && __writes===0 && !PROD_SETUP.lastPack`));
  }

  /* Server refusals, including offline errors, must not create local sessions. */
  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); APPX.screen = 'login'; APPX.host = { setup:true, commissioned:true, demoMode:false };
      AUTH.loginOnline = async () => ({ ok:false, code:'offline', error:'server unavailable' });
      __seed = {salt:newSalt()}; __seed.hash=strongHash('Correct#Local9',__seed.salt);
      DB.db.users.push({ id:'u-local-1', name:'Local Responder', username:'chief.admin',
        roleId:'chief', status:'active', active:true, hash:__seed.hash, salt:__seed.salt });
      __form = { username:'chief.admin', password:'Correct#Local9' };`);
    await c.run(`(async()=>{ await FORMS.login6(new FormData()); })()`);
    check('a hosted failure does not fall back to a local account',
      c.run(`!AUTH.user && APPX.screen === 'login' && Boolean(LOGIN6.error)`));
    for (const code of ['invalid_credentials','session_conflict','device_rejected']) {
      c.run(`AUTH.loginOnline = async () => ({ok:false, code:${JSON.stringify(code)}, error:'server refused'});
        LOGIN6.error=''; __form = {username:'chief.admin',password:'Correct#Local9'};`);
      await c.run(`FORMS.login6(new FormData())`);
      check(`${code} does not fall back to a local account`, c.run(`!AUTH.user && APPX.screen === 'login'`));
    }
  }

  {
    const c = hostedCtx();
    /* The login response identifies the account, and whoami is the server's
       own proof of the same principal; the mock answers both. */
    c.run(`SYNC._json = async url => url==='api/session/whoami'
      ? { ok:true, status:200, body:{ ok:true, session:{ username:'staff.one', userId:'u-staff-one', roleId:'caregiver' } } }
      : { ok:true, status:200, body:{ ok:true, token:'tablet-token', rev:4, username:'staff.one',
          user:{ id:'u-staff-one', username:'staff.one', roleId:'caregiver' }, mustChange:false } };
      SYNC.pullFull = async () => { __pulledBeforeConsole = true; return true; };`);
    const result = await c.run(`SYNC.login('staff.one', 'temporary-password', 'tablet')`);
    check('successful online login pulls the shared state before returning to the console',
      result.ok === true && c.run(`__pulledBeforeConsole === true && SYNC.sessionToken === 'tablet-token'`));
  }

  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank(); DB.db.meta.serverRev=4; DB.db.meta.snapshotOwner='staff.one';
      DB.db.audit=[{detail:'SYNTHETIC-CACHED-SECRET'}];
      SYNC._json = async url => { if(url.includes('since=')) { __reusedOldScope=true; return {ok:true,body:{unchanged:true,rev:4}}; }
        if(url==='api/session/whoami') return {ok:true,status:200,body:{ok:true,session:{username:'staff.one',userId:'u-staff-one',roleId:'caregiver'}}};
        return {ok:true,status:200,body:{ok:true,token:'tablet-token',rev:4,username:'staff.one',user:{id:'u-staff-one',username:'staff.one',roleId:'caregiver'}}}; };
      SYNC.pullFull=async()=>{ __freshScope=true; return true; };`);
    const result=await c.run(`SYNC.login('staff.one','temporary-password','tablet')`);
    check('same-owner unchanged revision still requires a fresh scoped snapshot',result.ok===true && c.run(`__freshScope===true && typeof __reusedOldScope==='undefined'`));
  }

  {
    const c = hostedCtx();
    c.run(`SYNC._json = async url => url==='api/session/whoami'
      ? { ok:true, status:200, body:{ ok:true, session:{ username:'staff.one', userId:'u-staff-one', roleId:'caregiver' } } }
      : { ok:true, status:200, body:{ ok:true, token:'bad-state-token', rev:4, username:'staff.one',
          user:{ id:'u-staff-one', username:'staff.one', roleId:'caregiver' }, mustChange:false } };
      SYNC.pullFull = async () => false;`);
    const result = await c.run(`SYNC.login('staff.one', 'temporary-password', 'tablet')`);
    check('a login that cannot load shared state is rejected and its token is cleared',
      result.ok === false && result.code === 'state_unavailable' && c.run(`SYNC.sessionToken === null`));
  }

  console.log(`hosted-clients UI: ${passed} checks passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
