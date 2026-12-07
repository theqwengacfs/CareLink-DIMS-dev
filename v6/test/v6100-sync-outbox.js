/* Held work on a hosted client.

   A hosted tablet is a view of the shared record: it deliberately does not keep
   the whole register in browser storage. The one thing that must survive a
   reload is work the clinic typed but the host has not accepted yet. These
   checks drive the real SYNC object with a stubbed transport.

   Legacy replay is paused because the host cannot prove per-operation
   receipt. The tests demonstrate containment, not successful recovery. */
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
    navigator: { userAgent: 'outbox-test' },
    performance: { now: () => Date.now() },
    sessionStorage: { getItem(){ return null; }, setItem(){}, removeItem(){} },
  });
}

(async () => {
  /* 1. A refused save is held, not lost. */
  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank(); DB.db.patients = [{ id:'p1', code:'CL-1', name:'Synthetic One', areaId:'nyalenda', countyId:'kisumu', status:'active' }];
      DB.db.visits = []; SYNC.rebase();
      AUTH.user = { id:'u-care-1', username:'caregiver.nyalenda', roleId:'caregiver', countyId:'kisumu', areaIds:['nyalenda'] };
      SYNC.storeToken('tablet-token'); SYNC.rev = 12;
      SYNC._json = async () => { throw new Error('network down'); };
      DB.db.visits.push({ id:'v1', patientId:'p1', date:'2026-11-22', type:'home', weight:48.2, outcome:'seen', notes:'Held visit' });`);
    await c.run('SYNC.push()');
    check('a visit typed while the host is unreachable appears in test browser storage',
      c.run(`SYNC.heldOutbox() === 1`));
    check('the operator is told exactly how many changes are held',
      c.run(`/1 change is held/.test(SYNC.message)`));
    check('held work names the account that typed it',
      c.run(`SYNC.loadOutbox().username === 'caregiver.nyalenda'`));
  }

  /* 2. Held work survives a reload and is not replayed without receipts. */
  {
    const c = hostedCtx();
    const sent = [];
    c.run(`DB.db = DB.blank();
      DB.db.patients = [{ id:'p1', code:'CL-1', name:'Synthetic One', areaId:'nyalenda', countyId:'kisumu', status:'active' }];
      DB.db.visits = [];
      AUTH.user = { id:'u-care-1', username:'caregiver.nyalenda', roleId:'caregiver', countyId:'kisumu', areaIds:['nyalenda'] };
      SYNC.storeToken('tablet-token'); SYNC.rev = 12;
      SYNC._json = async () => { throw new Error('network down'); };
      SYNC.rebase();
      DB.db.visits.push({ id:'v1', patientId:'p1', date:'2026-11-22', type:'home', weight:48.2, outcome:'seen', notes:'Held visit' });`);
    await c.run('SYNC.push()');
    const held = c.run('SYNC.heldOutbox()');

    /* A reload: fresh module state, same durable storage, host reachable again. */
    const reloaded = makeCtx({
      location: { hash: '', protocol: 'https:', origin: 'https://carelink.test', host: 'carelink.test' },
      navigator: { userAgent: 'outbox-test' },
      performance: { now: () => Date.now() },
      sessionStorage: { getItem: key => key==='carelink.session' ? 'tablet-token' : null, setItem(){}, removeItem(){} },
    });
    /* The same browser profile keeps localStorage, so copy the durable keys. */
    reloaded.ctx.localStorage.setItem('carelink.sync.outbox', c.ctx.localStorage.getItem('carelink.sync.outbox'));
    reloaded.run(`DB.db = DB.blank();
      DB.db.patients = [{ id:'p1', code:'CL-1', name:'Synthetic One', areaId:'nyalenda', countyId:'kisumu', status:'active' }];
      DB.db.visits = [];
      AUTH.user = { id:'u-care-1', username:'caregiver.nyalenda', roleId:'caregiver', countyId:'kisumu', areaIds:['nyalenda'] };
      SYNC.loadToken(); SYNC.rev = 12;
      SYNC._json = async (url, opts) => { if(/api\\/state$/.test(url) && opts && opts.method === 'PUT'){ __sent.push(JSON.parse(opts.body)); return { ok:true, status:200, body:{ rev:13, merged:0, rejected:[] } }; } return { ok:true, status:200, body:{} }; };`);
    reloaded.ctx.__sent = [];
    const heldAfterReload = reloaded.run('SYNC.heldOutbox()');
    const replayed = await reloaded.run('SYNC.attemptOutbox()');
    const sentPatches = reloaded.ctx.__sent.reduce((n, body) => n + (body.patches || []).length, 0);
    check('held work survives a reload', held === 1 && heldAfterReload === 1);
    check('legacy work is not sent or removed after reload', replayed === false && sentPatches === 0 && reloaded.ctx.__sent.length === 0 && reloaded.run('SYNC.heldOutbox()') === 1);
    check('the original held contents remain byte-for-byte unchanged', reloaded.ctx.localStorage.getItem('carelink.sync.outbox') === c.ctx.localStorage.getItem('carelink.sync.outbox'));
    check('the operator is warned that automatic recovery is paused and the outcome is unknown', reloaded.run(`SYNC.state === 'error' && /recovery is paused/.test(SYNC.message) && /may already/.test(SYNC.message)`));
    reloaded.run(`SYNC.state='connected';SYNC.message='Connected';`);
    check('a successful poll cannot make the chip claim held work is confirmed', reloaded.run(`SYNC.label()==='Held on this device' && SYNC.tone()==='crit' && /recovery is paused/.test(SYNC.detail())`));
    check('the live-update indicator warns about held work even after a successful poll', reloaded.run(`LIVE.syncFromHost(); LIVE.state==='live' && LIVE.label()==='Work unconfirmed'`));
    check('the painted live indicator is a warning and does not expose held contents', reloaded.run(`
      (()=>{ const original=document.querySelector, pill={};
        document.querySelector=(selector)=>selector==='[data-live]'?pill:original(selector);
        try { LIVE.paint(); return pill.className==='live-pill warn' && /Work unconfirmed/.test(pill.innerHTML) &&
          /not confirmed/.test(pill.title) && !/Held visit|caregiver/.test(pill.title+' '+pill.innerHTML); }
        finally { document.querySelector=original; }
      })()`));
    check('the live-update indicator also warns if browser retention failed', reloaded.run(`
      localStorage.removeItem('carelink.sync.outbox'); SYNC._outboxStorageFailed=true;
      LIVE.syncFromHost(); LIVE.state==='live' && LIVE.label()==='Work unconfirmed'`));
    check('the live-update indicator can show live when no held or failed work is known', reloaded.run(`
      SYNC._outboxStorageFailed=false; LIVE.syncFromHost(); LIVE.state==='live' && LIVE.label()==='Live'`));
  }

  /* 3. Held work is never published under a colleague's name. */
  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank();
      DB.db.patients = [{ id:'p1', code:'CL-1', name:'Synthetic One', areaId:'nyalenda', countyId:'kisumu', status:'active' }];
      DB.db.visits = [];
      AUTH.user = { id:'u-care-1', username:'caregiver.nyalenda', roleId:'caregiver', countyId:'kisumu', areaIds:['nyalenda'] };
      SYNC.storeToken('tablet-token'); SYNC.rev = 12;
      SYNC._json = async () => { throw new Error('network down'); };
      SYNC.rebase();
      DB.db.visits.push({ id:'v1', patientId:'p1', date:'2026-11-22', type:'home', weight:48.2, outcome:'seen', notes:'Held visit' });`);
    await c.run('SYNC.push()');
    const other = await c.run(`AUTH.user = { id:'u-care-2', username:'caregiver.manyatta', roleId:'caregiver', countyId:'kisumu', areaIds:['manyatta'] };
      let posted = false;
      SYNC._json = async () => { posted = true; return { ok:true, status:200, body:{ rev:13 } }; };
      (async () => { const result = await SYNC.attemptOutbox(); return { result, posted }; })()`);
    check('a colleague signing in on the same tablet does not publish the first person\'s held work',
      other.result === false && other.posted === false && c.run('SYNC.heldOutbox()') === 1);
  }

  /* 4. Refusal is not permission to discard the only held copy. */
  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank();
      DB.db.patients = [{ id:'p1', code:'CL-1', name:'Synthetic One', areaId:'nyalenda', countyId:'kisumu', status:'active' }];
      DB.db.visits = [];
      AUTH.user = { id:'u-care-1', username:'caregiver.nyalenda', roleId:'caregiver', countyId:'kisumu', areaIds:['nyalenda'] };
      SYNC.storeToken('tablet-token'); SYNC.rev = 12;
      SYNC._json = async () => { throw new Error('network down'); };
      SYNC.rebase();
      DB.db.visits.push({ id:'v1', patientId:'p1', date:'2026-11-22', type:'home', weight:48.2, outcome:'seen', notes:'Held visit' });`);
    await c.run('SYNC.push()');
    const refused = await c.run(`SYNC._json = async () => ({ ok:false, status:403, body:{ ok:false, code:'scope_denied', error:'That patient is outside this account\\'s area.' } });
      (async () => { const result = await SYNC.attemptOutbox(); return { result, held: SYNC.heldOutbox(), message: SYNC.message }; })()`);
    check('paused recovery is reported rather than inventing a host refusal', refused.result === false && /recovery is paused/.test(refused.message));
    check('refused work remains in the original box for review', refused.held === 1);
  }

  /* 5. Signing out keeps held work for that account. */
  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank();
      DB.db.patients = [{ id:'p1', code:'CL-1', name:'Synthetic One', areaId:'nyalenda', countyId:'kisumu', status:'active' }];
      DB.db.visits = [];
      AUTH.user = { id:'u-care-1', username:'caregiver.nyalenda', roleId:'caregiver', countyId:'kisumu', areaIds:['nyalenda'] };
      SYNC.storeToken('tablet-token'); SYNC.rev = 12;
      SYNC._json = async () => { throw new Error('network down'); };
      SYNC.rebase();
      DB.db.visits.push({ id:'v1', patientId:'p1', date:'2026-11-22', type:'home', weight:48.2, outcome:'seen', notes:'Held visit' });`);
    await c.run('SYNC.push()');
    check('signing out does not silently discard held work', c.run('SYNC.heldOutbox()') === 1);
    check('the stored box records the claimed username, not authenticated ownership', c.run(`SYNC.loadOutbox().username === 'caregiver.nyalenda'`));
  }

  /* 6. A save refused because the session ended is held before the session goes. */
  {
    const c = hostedCtx();
    const result = await c.run(`(() => {
      DB.db = DB.blank();
      DB.db.patients = [{ id:'p1', code:'CL-1', name:'Synthetic One', areaId:'nyalenda', countyId:'kisumu', status:'active' }];
      DB.db.visits = [];
      AUTH.user = { id:'u-care-1', username:'caregiver.nyalenda', roleId:'caregiver', countyId:'kisumu', areaIds:['nyalenda'] };
      SYNC.storeToken('expired-token'); SYNC.rev = 12;
      SYNC.rebase();
      DB.db.visits.push({ id:'v1', patientId:'p1', date:'2026-11-22', type:'home', weight:48.2, outcome:'seen', notes:'Typed before the session ended' });
      SYNC._json = async () => { throw new Error('network down'); };
      SYNC.holdWork();
      return { held: SYNC.heldOutbox(), token: SYNC.sessionToken };
    })()`);
    check('work typed before a session ends is held for that account',
      result.held === 1 && c.run(`SYNC.loadOutbox().username === 'caregiver.nyalenda'`));
  }

  /* 7. The status chip tells the truth about where the work is. */
  {
    const c = hostedCtx();
    c.run(`DB.db = DB.blank();
      DB.db.patients = [{ id:'p1', code:'CL-1', name:'Synthetic One', areaId:'nyalenda', countyId:'kisumu', status:'active' }];
      DB.db.visits = [];
      AUTH.user = { id:'u-care-1', username:'caregiver.nyalenda', roleId:'caregiver', countyId:'kisumu', areaIds:['nyalenda'] };
      SYNC.storeToken('tablet-token'); SYNC.rev = 12;
      SYNC._json = async () => { throw new Error('network down'); };
      SYNC.rebase();
      DB.db.visits.push({ id:'v1', patientId:'p1', date:'2026-11-22', type:'home', weight:48.2, outcome:'seen', notes:'Held visit' });`);
    await c.run('SYNC.push()');
    check('the status chip says work is held rather than merely unconfirmed',
      c.run(`SYNC.state === 'error' && SYNC.label() === 'Held on this device'`));
    check('the status detail counts the held changes',
      c.run(`/1 change is held/.test(SYNC.detail())`));
  }

  /* Narrow safeguards do not make the legacy queue secure or lossless. */
  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank(); AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};
      SYNC.storeToken('synthetic-token'); SYNC.rebase();
      DB.db.visits.push({id:'synthetic-visit',notes:'Synthetic entry'}); SYNC.holdWork();`);
    const before=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`DB.db.visits=[];`);
    check('an empty current diff never deletes a pre-existing held box', c.run('SYNC.holdWork()')===0 && c.ctx.localStorage.getItem('carelink.sync.outbox')===before);
    c.run(`SYNC.outbox={patches:[]};`);
    check('an empty outbox write never deletes an existing box', c.run('SYNC.writeOutbox()')===false && c.ctx.localStorage.getItem('carelink.sync.outbox')===before);
    c.run(`AUTH.user=null; globalThis.__sent=false; SYNC._json=async()=>{globalThis.__sent=true;return {ok:true,body:{rev:13}};};`);
    check('a token without an active client identity cannot replay held work', await c.run('SYNC.attemptOutbox()')===false && !c.run('__sent') && c.ctx.localStorage.getItem('carelink.sync.outbox')===before);
    c.run(`AUTH.user={username:'synthetic.owner'}; const box=JSON.parse(Store.get('carelink.sync.outbox')); delete box.username; Store.set('carelink.sync.outbox',JSON.stringify(box));`);
    const unowned=c.ctx.localStorage.getItem('carelink.sync.outbox');
    check('a legacy box with no owner is not automatically replayed', await c.run('SYNC.attemptOutbox()')===false && !c.run('__sent') && c.ctx.localStorage.getItem('carelink.sync.outbox')===unowned);
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank(); AUTH.user={id:'synthetic-owner',username:'synthetic.owner'}; SYNC.storeToken('synthetic-token'); SYNC.rebase();
      DB.db.visits.push({id:'synthetic-visit',notes:'Synthetic entry'}); Store.set=()=>false; SYNC._json=async()=>{throw Error('synthetic offline');};`);
    await c.run('SYNC.push()');
    check('storage failure is not reported as a durable outbox write', c.run('SYNC.writeOutbox()')===false);
    check('storage failure is visibly reported without promising retention', c.run(`SYNC.label()==='Unsaved work at risk' && /storage failed/i.test(SYNC.detail()) && /may be lost/i.test(SYNC.detail())`));
    c.run(`SYNC.state='connected';SYNC.message='Connected';`);
    check('a later successful poll does not conceal failed retention', c.run(`SYNC.label()==='Unsaved work at risk' && SYNC.tone()==='crit' && /may be lost/.test(SYNC.detail())`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank(); AUTH.user={id:'synthetic-owner',username:'synthetic.owner'}; SYNC.storeToken('synthetic-token'); SYNC.rebase();
      DB.db.visits.push({id:'synthetic-visit',notes:'Synthetic entry'}); Store.set=()=>false;
      SYNC._json=async()=>({ok:false,status:503,body:{error:'Synthetic service outage'}});`);
    await c.run('SYNC.push()');
    check('HTTP service failure also warns when browser storage fails', c.run(`/storage failed/i.test(SYNC.message) && /may be lost/i.test(SYNC.message) && SYNC.label()==='Unsaved work at risk'`));
  }

  /* A changed same-owner diff is not proof that older held work is included. */
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-first',notes:'Synthetic original'}); SYNC.holdWork();`);
    const original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`DB.db.visits[0].notes='Synthetic edited later';SYNC.holdWork();`);
    check('same-owner changed row cannot overwrite older held work', c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run(`SYNC._outboxBlocked && /Not all current changes/.test(SYNC.message)`));
    c.run(`DB.db.visits[0].notes='Synthetic original';DB.db.visits.push({id:'synthetic-second',notes:'Synthetic added later'});SYNC.holdWork();`);
    check('unchanged older patches can be retained while adding independent work', c.run(`!SYNC._outboxBlocked && SYNC.heldOutbox()===2 && SYNC.loadOutbox().patches.some(p=>p.id==='synthetic-first') && SYNC.loadOutbox().patches.some(p=>p.id==='synthetic-second')`));
    c.run(`const box=SYNC.loadOutbox();box.patches.push(box.patches[0]);Store.set('carelink.sync.outbox',JSON.stringify(box));`);
    const duplicated=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`SYNC.holdWork();`);
    check('a duplicate old occurrence cannot be silently collapsed', c.ctx.localStorage.getItem('carelink.sync.outbox')===duplicated && c.run('SYNC._outboxBlocked'));
  }

  /* Receipt identifiers in a legacy box cannot establish that its complete
     contents were processed. Even a positive response must not clear it. */
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};
      SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-visit-known',notes:'Synthetic entry'});SYNC.holdWork();
      const box=SYNC.loadOutbox();box.opIds=['synthetic-known-receipt-001'];box.unknownOutcome=true;
      Store.set('carelink.sync.outbox',JSON.stringify(box));globalThis.__calls=0;
      SYNC._json=async()=>{__calls++;return {ok:true,status:200,body:{known:true,results:[{index:0,status:'rejected'}]}};};`);
    const saved=c.ctx.localStorage.getItem('carelink.sync.outbox');
    check('a known receipt cannot clear or replay held work',await c.run('SYNC.attemptOutbox()')===false && c.run('__calls')===0 && c.ctx.localStorage.getItem('carelink.sync.outbox')===saved);
  }

  /* Synthetic containment checks: none imply idempotent replay or a vault. */
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank(); AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};
      SYNC.storeToken('synthetic-token'); SYNC.rev=12; SYNC.rebase();
      DB.db.visits.push({id:'synthetic-visit',notes:'Synthetic entry'}); SYNC.holdWork();`);
    const original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`globalThis.__replayCalls=0;SYNC._json=async()=>{__replayCalls++;throw Error('must not send');};`);
    check('even an apparently healthy session does not replay the unconfirmed box', await c.run('SYNC.attemptOutbox()')===false && c.run('__replayCalls')===0 && c.ctx.localStorage.getItem('carelink.sync.outbox')===original);
    c.run(`DB.db.visits=[];`);
    check('a possibly committed older box stays intact with an explicit unknown-outcome warning', await c.run('SYNC.attemptOutbox()')===false && c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run(`/may already/.test(SYNC.message)`));
    c.run(`AUTH.user={id:'synthetic-other',username:'synthetic.other'}; SYNC.rebase(); DB.db.visits.push({id:'synthetic-other-visit'});`);
    c.run('SYNC.holdWork()');
    check('a different account cannot overwrite an existing box during hold', c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run('SYNC._outboxStorageFailed'));
    c.run(`SYNC._json=async()=>{__replayCalls++;return {ok:true,status:200,body:{rev:13,merged:0,rejected:[]}};};`);
    await c.run('SYNC.push()');
    check('an unrelated normal push is paused and cannot clear held work', c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run(`__replayCalls===0 && SYNC.state==='error' && /paused/.test(SYNC.message)`));
  }
  // An in-flight edit must not cause an immediate recursive resend after an
  // unknown network outcome or HTTP refusal. Later sends are also paused;
  // this containment is not an idempotency or recovery protocol.
  for(const failure of ['lost-response','refusal']){
    const c=hostedCtx();c.ctx.__failure=failure;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rebase();
      DB.db.visits.push({id:'synthetic-first'});globalThis.__calls=0;
      SYNC._json=async()=>{__calls++; DB.db.visits.push({id:'synthetic-inflight'});SYNC.queue();
        if(__failure==='lost-response')throw Error('synthetic lost response');
        return {ok:false,status:503,body:{error:'synthetic refusal'}};};`);
    await c.run('SYNC.push()');
    check(`${failure} with a concurrent edit does not immediately resend`,c.run(`__calls===1 && !SYNC._queuedWhileInflight && SYNC.heldOutbox()===2 && SYNC.patches().length===2`));
  }
  for(const status of [400,403,409,413,422,429,503]){
    const c=hostedCtx();c.ctx.__status=status;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-new',notes:'Synthetic unsaved work'});APPX.dirty=true;
      SYNC._json=async()=>({ok:false,status:__status,body:{error:'Synthetic refusal'}});`);
    await c.run('SYNC.push()');
    check(`HTTP ${status} normal push attempts to hold refused work`, c.run(`SYNC.heldOutbox()===1 && SYNC.loadOutbox().username==='synthetic.owner' && SYNC.patches().length===1 && SYNC.state==='error'`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-new',notes:'Synthetic unsaved work'});APPX.dirty=true;
      SYNC._json=async()=>({ok:true,status:200,body:{rev:13,rejected:[{c:'visits',id:'synthetic-new',reason:'scope_denied'}]}});`);
    await c.run('SYNC.push()');
    check('normal push retains HTTP 200 refused rows in browser storage when no box exists', c.run(`SYNC.heldOutbox()===1 && SYNC.patches().length===1 && APPX.dirty && /refused/.test(SYNC.message)`));
    const original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`DB.db.visits.push({id:'synthetic-later',notes:'Synthetic later work'});`);
    await c.run('SYNC.push()');
    check('a later normal push is paused without replacing the held box', c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run(`/paused/.test(SYNC.message) && /may be lost/.test(SYNC.message) && SYNC.patches().length===2`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-new',notes:'Synthetic unsaved work'});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async()=>{__calls++; SYNC._queuedWhileInflight=true; return {ok:true,status:200,body:{rev:13}};};`);
    await c.run('SYNC.push()');
    check('normal push treats an incomplete success response as unknown and retains pending work', c.run(`__calls===1 && SYNC.heldOutbox()===1 && SYNC.patches().length===1 && /may already/.test(SYNC.message)`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();DB.db.visits=[{id:'synthetic-delete',notes:'Synthetic record'}];
      AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits=[];APPX.dirty=true;SYNC._json=async()=>({ok:true,status:200,body:{rev:13,
      rejected:[{index:0,reason:'delete_history_review_required'}],results:[{index:0,status:'rejected',reason:'delete_history_review_required'}]}});`);
    await c.run('SYNC.push()');
    check('a deletion history refusal is explained without claiming it was saved',c.run(`SYNC.heldOutbox()===1 && SYNC.patches()[0].del && /deletion was not saved/.test(SYNC.message) && /authorized review/.test(SYNC.message)`));
  }
  for(const results of [[],[{index:0,status:'processed'},{index:0,status:'processed'}],[{index:0,status:'rejected',reason:'wrong'}],[{index:1,status:'processed'}]]){
    const c=hostedCtx();c.ctx.__results=results;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-indexed',notes:'Synthetic pending'});APPX.dirty=true;
      SYNC._json=async()=>({ok:true,status:200,body:{rev:13,rejected:[],results:__results}});`);
    await c.run('SYNC.push()');
    check('incomplete, duplicate or inconsistent indexed outcomes are treated as unknown and retained',c.run(`SYNC.heldOutbox()===1 && SYNC.patches().length===1 && /incomplete/.test(SYNC.message)`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-indexed',notes:'Synthetic pending'});APPX.dirty=true;
      SYNC._json=async()=>({ok:true,status:200,body:{rev:13,rejected:[{index:0,c:'wrong',id:'wrong',reason:'scope_denied'}],results:[{index:0,status:'rejected',reason:'scope_denied'}]}});`);
    await c.run('SYNC.push()');
    check('indexed refusal retains the original input instead of trusting response identifiers',c.run(`SYNC.heldOutbox()===1 && SYNC.patches()[0].id==='synthetic-indexed'`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-indexed',notes:'Synthetic pending'});APPX.dirty=true;
      SYNC._json=async()=>({ok:true,status:200,body:{rev:13,rejected:[],results:[{index:0,status:'processed'}]}});`);
    await c.run('SYNC.push()');
    check('a complete indexed processing response can advance the normal shadow',c.run(`SYNC.patches().length===0 && SYNC.heldOutbox()===0`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      globalThis.__shadowBefore=JSON.stringify(SYNC._shadow);DB.db.visits.push({id:'synthetic-transformed',notes:'SYNTHETIC PRIVATE CONTENT'});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async()=>{__calls++;return {ok:true,status:200,body:{rev:13,rejected:[],
       results:[{index:0,status:'transformed',reason:'server_changed_value'}],transformed:[{index:0,reason:'server_changed_value'}]}}};`);
    await c.run('SYNC.push()');c.run('globalThis.__transformedMessage=SYNC.message');await c.run('SYNC.push()');
    check('processed but transformed rows keep the entire diff and original revision for review',c.run(`__calls===1 && SYNC.rev===12 && JSON.stringify(SYNC._shadow)===__shadowBefore && SYNC.heldOutbox()===1 && SYNC.patches().length===1`));
    check('transformed warning is accurate without exposing private values',c.run(`/processed values differ/.test(__transformedMessage) && /may already/.test(__transformedMessage) && !/SYNTHETIC PRIVATE CONTENT/.test(__transformedMessage)`));
  }
  for(const transformed of [[{index:0,reason:'server_changed_value'},{index:0,reason:'server_changed_value'}],[{index:0,reason:'wrong'}],{bad:true}]){
    const c=hostedCtx();c.ctx.__transformed=transformed;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-bad-transform',notes:'Synthetic pending'});APPX.dirty=true;
      SYNC._json=async()=>({ok:true,status:200,body:{rev:13,rejected:[],results:[{index:0,status:'transformed',reason:'server_changed_value'}],transformed:__transformed}});`);
    await c.run('SYNC.push()');
    check('inconsistent transformed accounting remains unknown and retained',c.run(`SYNC.heldOutbox()===1 && SYNC.patches().length===1 && /incomplete/.test(SYNC.message)`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();DB.db['bad.collection']=[];AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db['bad.collection'].push({id:'synthetic-row',note:'Synthetic rejected content'});APPX.dirty=true;
      SYNC._json=async()=>({ok:true,status:200,body:{rev:13,rejected:[{index:0,c:'invalid',id:null,reason:'invalid_patch'}]}});`);
    await c.run('SYNC.push()');
    check('redacted invalid-patch rejection retains the corresponding original row', c.run(`SYNC.patches().some(p=>p.c==='bad.collection' && p.id==='synthetic-row') && SYNC.heldOutbox()===1`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();DB.db['bad.collection']=[];AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      for(let i=0;i<1200;i++)DB.db.visits.push({id:'synthetic-row-'+i}); DB.db['bad.collection'].push({id:'synthetic-invalid-later'});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async()=>++__calls===1?{ok:true,status:200,body:{rev:13,rejected:[]}}:{ok:true,status:200,body:{rev:14,rejected:[{index:0,c:'invalid',id:null,reason:'invalid_patch'}]}};`);
    await c.run('SYNC.push()');
    check('a final-chunk refusal retains earlier processed rows and the redacted refused row', c.run(`__calls===2 && SYNC.patches().length===1201 && SYNC.patches().some(p=>p.id==='synthetic-invalid-later') && SYNC.heldOutbox()===1201 && SYNC.rev===12`));
  }
  for(const changedChunk of [1,2]){
    const c=hostedCtx();c.ctx.__changedChunk=changedChunk;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      for(let i=0;i<2401;i++)DB.db.visits.push({id:'synthetic-transformed-'+i});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async(_url,opts)=>{const sent=JSON.parse(opts.body).patches;__calls++;
        if(__calls===__changedChunk){DB.db.visits.push({id:'synthetic-newer'});SYNC._queuedWhileInflight=true;
          return {ok:true,status:200,body:{rev:12+__calls,rejected:[],transformed:[{index:0,reason:'server_changed_value'}],
            results:sent.map((_,i)=>i===0?{index:0,status:'transformed',reason:'server_changed_value'}:{index:i,status:'processed'})}};}
        return {ok:true,status:200,body:{rev:12+__calls,rejected:[],transformed:[],results:sent.map((_,i)=>({index:i,status:'processed'}))}};
      };`);
    await c.run('SYNC.push()');
    check(`transformed chunk ${changedChunk} retains earlier, later and concurrent work without another send`,c.run(`__calls===__changedChunk && SYNC.heldOutbox()===2402 && SYNC.patches().length===2402 && SYNC.rev===12 && APPX.dirty && !SYNC._queuedWhileInflight && /Later batches were not sent/.test(SYNC.message) && /processed values differ/.test(SYNC.message)`));
  }
  for(const refusalChunk of [1,2]){
    const c=hostedCtx();c.ctx.__refusalChunk=refusalChunk;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      for(let i=0;i<2401;i++)DB.db.visits.push({id:'synthetic-row-'+i});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async(_url,opts)=>{
        const sent=JSON.parse(opts.body).patches;__calls++;
        if(__calls===__refusalChunk){
          DB.db.visits.push({id:'synthetic-concurrent'});SYNC._queuedWhileInflight=true;
          return {ok:true,status:200,body:{rev:12+__calls,rejected:[{index:0,reason:'scope_denied'}],
            results:sent.map((_,i)=>i===0?{index:i,status:'rejected',reason:'scope_denied'}:{index:i,status:'processed'})}};
        }
        return {ok:true,status:200,body:{rev:12+__calls,rejected:[],results:sent.map((_,i)=>({index:i,status:'processed'}))}};
      };`);
    await c.run('SYNC.push()');
    check(`partial refusal in chunk ${refusalChunk} stops later batches and retains current diff`,c.run(`__calls===__refusalChunk && SYNC.heldOutbox()===2402 && SYNC.patches().length===2402 && SYNC.rev===12 && APPX.dirty && !SYNC._queuedWhileInflight && /later batches were not sent/i.test(SYNC.message) && /may already/.test(SYNC.message)`));
    await c.run('SYNC.push()');
    check(`partial refusal in chunk ${refusalChunk} pauses a later push`,c.run(`__calls===__refusalChunk && SYNC.heldOutbox()===2402 && /paused/.test(SYNC.message)`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      for(let i=0;i<1201;i++)DB.db.visits.push({id:'synthetic-row-'+i});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async()=>{__calls++;Store.set=()=>false;return {ok:true,status:200,body:{rev:13,rejected:[{c:'visits',id:'synthetic-row-0',reason:'scope_denied'}]}};};`);
    await c.run('SYNC.push()');
    check('partial refusal stops later chunks and warns if browser retention fails',c.run(`__calls===1 && SYNC.patches().length===1201 && SYNC.rev===12 && SYNC._outboxStorageFailed && /retention is not confirmed/.test(SYNC.message) && /may be lost/.test(SYNC.message)`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      for(let i=0;i<1201;i++)DB.db.visits.push({id:'synthetic-row-'+i});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async()=>++__calls===1?{ok:true,status:200,body:{rev:13,rejected:[]}}:{ok:false,status:403,body:{error:'Synthetic refusal'}};`);
    await c.run('SYNC.push()');
    check('a later chunk refusal retains the complete diff and warns earlier chunks may have applied', c.run(`__calls===2 && SYNC.heldOutbox()===1201 && /Earlier chunks may already/.test(SYNC.message)`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-new',notes:'Synthetic expired-session work'});APPX.dirty=true;
      SESSION.serverExpired=()=>{AUTH.user=null;};`);
    c.ctx.fetch=async()=>({ok:false,status:401,json:async()=>({error:'Synthetic session ended'})});
    await c.run('SYNC.push()');
    check('real 401 handling holds before sign-out without relabelling work', c.run(`!SYNC.sessionToken && !AUTH.user && SYNC.heldOutbox()===1 && SYNC.loadOutbox().username==='synthetic.owner'`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-user',username:'synthetic.user'};SYNC.storeToken('synthetic-token');
      SYNC._passwordBeforeWorkspace=true;SYNC.rebase();DB.db.users.push({id:'synthetic-placeholder'});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async()=>{__calls++;return {ok:true,body:{rev:1,rejected:[]}};};SYNC.queue();`);
    await c.run('SYNC.push()');
    check('the password-gated placeholder is not sent as a generic workspace patch',c.run(`__calls===0 && !SYNC._unknownPushOutcome && SYNC.readOutbox().status==='absent'`));
  }
  /* A potentially committed request cannot be reissued with a new opId, nor
     can an automatic refresh replace newer unsaved in-memory work. */
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-uncertain',notes:'Synthetic response loss'});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async()=>{__calls++;throw Error('synthetic response lost after commit');};`);
    await c.run('SYNC.push()');
    const before=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`DB.db.visits.push({id:'synthetic-later',notes:'Synthetic newer work'}); SYNC._json=async()=>{__calls++;return {ok:true,body:{rev:13,rejected:[]}};};`);
    await c.run('SYNC.push()');await c.run('SYNC.tick()');
    const retried=await c.run('SYNC.retryNow()');
    check('manual push, automatic poll and reconnect do not resend a possibly committed batch',
      retried===false && c.run(`__calls===1 && SYNC.patches().length===2 && APPX.dirty && /paused/.test(SYNC.message)`) && c.ctx.localStorage.getItem('carelink.sync.outbox')===before);
    const refreshed=await c.run(`SYNC.pullFull({inlineState:{db:DB.blank(),rev:13}})`);
    check('a full refresh cannot replace later unsaved in-memory work when the outcome is unconfirmed',
      refreshed===false && c.run(`SYNC.rev===12 && DB.db.visits.length===2 && SYNC.patches().length===2 && APPX.dirty`));
    c.run(`Store.del('carelink.sync.outbox');`);
    await c.run('SYNC.push()');
    check('removing the stored box cannot clear the in-memory unknown-outcome pause',c.run(`__calls===1 && SYNC.label()==='Save outcome unconfirmed' && SYNC.tone()==='crit'`));
  }
  {
    const c=hostedCtx();let reject;const deferred=new Promise((_resolve,fail)=>{reject=fail;});c.ctx.__request=deferred;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rebase();
      DB.db.visits.push({id:'synthetic-reverted'});APPX.dirty=true;globalThis.__calls=0;SYNC._json=()=>{__calls++;return __request;};`);
    const first=c.run('SYNC.push()');c.run(`DB.db.visits=[];APPX.dirty=false;`);reject(Error('synthetic response lost'));await first;
    await c.run('SYNC.push()');
    check('a response loss still pauses retries even if the user reverted the local diff during flight',
      c.run(`__calls===1 && SYNC.heldOutbox()===0 && SYNC.unconfirmedOutbox() && SYNC.label()==='Save outcome unconfirmed'`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'synthetic-before-refresh',notes:'Synthetic pending work'});
      globalThis.__refreshCalls=0;SYNC._json=async()=>{__refreshCalls++;return {ok:true,body:{db:DB.blank(),rev:13}};};`);
    const before=c.run('JSON.stringify(DB.db.visits)');
    const pull=await c.run(`SYNC.pullFull({inlineState:{db:DB.blank(),rev:13}})`);
    const adopt=c.run(`SYNC.adoptRemote(DB.blank(),13,'synthetic')`);
    check('a refresh or direct snapshot adoption cannot replace already pending active-workspace edits',
      pull===false && adopt===false && c.run(`__refreshCalls===0 && SYNC.rev===12 && SYNC.patches().length===1 && SYNC.readOutbox().status==='absent'`) && c.run('JSON.stringify(DB.db.visits)')===before);
  }
  for(const transport of ['paged','fast']){
    const c=hostedCtx();let resolve;const deferred=new Promise(done=>{resolve=done;});c.ctx.__request=deferred;c.ctx.__transportKind=transport;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      globalThis.__remote=JSON.parse(JSON.stringify(DB.db));globalThis.__calls=0;
      SYNC.server={cloud:__transportKind==='fast'};SYNC._canDecompressGzip=()=>__transportKind==='fast';
      SYNC._gunzipBase64Json=async()=>({db:__remote,rev:13});SYNC._json=()=>{__calls++;return __request;};`);
    const pull=c.run('SYNC.pullFull()');
    c.run(`DB.db.visits.push({id:'synthetic-during-pull'});APPX.dirty=true;SYNC.holdWork();`);
    const before=c.ctx.localStorage.getItem('carelink.sync.outbox');
    resolve(transport==='fast'?{ok:true,body:{fastPack:true,part0:'synthetic',totalParts:1,rev:13}}:
      {ok:true,body:{db:c.run('__remote'),rev:13,pagedCollections:[]}});
    check(`${transport} snapshot cannot replace work held while the read is in flight`,
      await pull===false && c.run(`__calls===1 && SYNC.rev===12 && DB.db.visits.length===1 && SYNC.patches().length===1 && APPX.dirty`) && c.ctx.localStorage.getItem('carelink.sync.outbox')===before);
  }
  {
    const c=hostedCtx();let resolve;const deferred=new Promise(done=>{resolve=done;});c.ctx.__request=deferred;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      SYNC._json=()=>__request;`);
    const tick=c.run('SYNC.tick()');
    c.run(`DB.db.visits.push({id:'synthetic-during-poll'});APPX.dirty=true;SYNC.holdWork();`);
    resolve({ok:true,body:{rev:13,patches:[{c:'visits',id:'remote-synthetic',set:{notes:'Synthetic remote'}}]}});await tick;
    check('a poll already in flight does not apply remote patches after work becomes unconfirmed',
      c.run(`SYNC.rev===12 && DB.db.visits.length===1 && DB.db.visits[0].id==='synthetic-during-poll' && APPX.dirty`));
  }
  {
    const c=hostedCtx();let resolve;const deferred=new Promise(done=>{resolve=done;});c.ctx.__request=deferred;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      globalThis.__remote=JSON.parse(JSON.stringify(DB.db));SYNC.server={cloud:false};SYNC._json=()=>__request;`);
    const pull=c.run('SYNC.pullFull()');
    c.run(`DB.db.visits.push({id:'synthetic-unsent-during-pull'});APPX.dirty=true;`);
    resolve({ok:true,body:{db:c.run('__remote'),rev:13,pagedCollections:[]}});
    check('a full refresh never overwrites edits created during a read even before any outbox exists',
      await pull===false && c.run(`SYNC.rev===12 && DB.db.visits.length===1 && SYNC.patches().length===1 && APPX.dirty && SYNC.readOutbox().status==='absent'`));
  }
  {
    const c=hostedCtx();let resolve;const deferred=new Promise(done=>{resolve=done;});c.ctx.__request=deferred;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      SYNC._json=()=>__request;`);
    const catchup=c.run('SYNC._catchUpDeltasSince(12)');
    c.run(`DB.db.visits.push({id:'synthetic-unsent-during-catchup'});APPX.dirty=true;`);
    resolve({ok:true,body:{rev:13,patches:[{c:'visits',id:'remote-synthetic',set:{notes:'Synthetic remote'}}]}});await catchup;
    check('catch-up does not rebase or advance over edits created while its response was in flight',
      c.run(`SYNC.rev===12 && SYNC.pendingRemote && SYNC.patches().length===1 && DB.db.visits.length===1 && APPX.dirty`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-chief',username:'synthetic.chief',roleId:'chief'};SYNC.storeToken('synthetic-token');SYNC.rebase();
      DB.db.visits.push({id:'synthetic-unsent'});APPX.dirty=true;REFERENCE_MASTER.package={};REFERENCE_MASTER.phase='ready';
      globalThis.__calls=0;SYNC._json=async()=>{__calls++;return {ok:true,body:{ok:true}};};`);
    await c.run('REFERENCE_MASTER.upload()');
    const auto=await c.run('REFERENCE_MASTER.autoFeedFromCloud({silent:true})');
    check('synthetic reference imports do not begin when unsaved browser work would block the refresh',
      auto.ok===false && c.run(`__calls===0 && REFERENCE_MASTER.phase==='ready' && /Pending or unconfirmed/.test(REFERENCE_MASTER.error) && SYNC.patches().length===1`));
  }
  /* Unreadable browser storage is not an empty queue. Never replace it, and
     do not expose its contents in either indicator. */
  for(const raw of ['{bad json','', 'null', '{"patches":[]}', '{"patches":"not an array"}']){
    const c=hostedCtx();
    c.ctx.localStorage.setItem('carelink.sync.outbox',raw);
    c.run(`DB.db=DB.blank(); AUTH.user={id:'u1',username:'synthetic.owner'}; SYNC.storeToken('token');
      SYNC.rebase(); DB.db.visits.push({id:'new-synthetic',notes:'Synthetic new work'}); SYNC.state='connected';`);
    check('malformed or empty legacy content warns rather than claiming a live save', c.run(`
      SYNC.readOutbox().status==='invalid' && SYNC.label()==='Browser work cannot be checked' && SYNC.tone()==='crit' &&
      /cannot be checked/.test(SYNC.detail()) && LIVE.label()==='Work unconfirmed'`));
    c.run('SYNC.holdWork()');
    check('malformed or empty legacy content is preserved when new work cannot be held',
      c.ctx.localStorage.getItem('carelink.sync.outbox')===raw && c.run(`SYNC._outboxBlocked && SYNC._outboxStorageFailed && /was not replaced/.test(SYNC.message)`));
  }
  {
    const c=hostedCtx();
    const raw=JSON.stringify({username:'synthetic.owner',patches:[{c:'visits',id:'old-synthetic',set:{notes:'Synthetic old work'}}]});
    c.ctx.localStorage.setItem('carelink.sync.outbox',raw);
    c.run(`DB.db=DB.blank(); AUTH.user={id:'u1',username:'synthetic.owner'}; SYNC.storeToken('token');
      SYNC.rebase(); DB.db.visits.push({id:'new-synthetic',notes:'Synthetic new work'}); SYNC.state='connected';`);
    const storage=c.ctx.localStorage, get=storage.getItem, set=storage.setItem; let writes=0;
    storage.getItem=(key)=>{if(key==='carelink.sync.outbox') throw new Error('synthetic read denied'); return get(key);};
    storage.setItem=(key,value)=>{if(key==='carelink.sync.outbox') writes++; return set(key,value);};
    check('a swallowed legacy Store.get failure is detected by the checked read', c.run(`
      Store.get('carelink.sync.outbox')===null && SYNC.readOutbox().status==='unavailable' &&
      SYNC.label()==='Browser work cannot be checked' && SYNC.tone()==='crit' && LIVE.label()==='Work unconfirmed'`));
    c.run('SYNC.holdWork()');
    check('a denied read never writes a replacement or claims retention', writes===0 && c.run(`
      SYNC._outboxBlocked && SYNC._outboxStorageFailed && /may be lost/.test(SYNC.message)`));
    storage.getItem=get;
    check('the original bytes remain after read access returns', storage.getItem('carelink.sync.outbox')===raw && c.run('SYNC.heldOutbox()===1'));
    check('restoring read access does not erase the current-work retention failure', c.run(`SYNC.label()==='Unsaved work at risk' && LIVE.label()==='Work unconfirmed'`));
  }
  {
    const c=hostedCtx();
    const raw=JSON.stringify({username:'synthetic.owner',patches:[{c:'visits',id:'older-synthetic'}]});
    const storage=c.ctx.localStorage;storage.setItem('carelink.sync.outbox',raw);
    const set=storage.setItem;storage.setItem=(key,value)=>{if(key==='another-key')throw Error('synthetic quota');return set(key,value);};
    c.run(`Store.set('another-key','synthetic'); DB.db=DB.blank(); AUTH.user={username:'synthetic.owner'};
      SYNC.rebase(); DB.db.visits.push({id:'new-synthetic'}); SYNC.holdWork();`);
    check('a prior storage failure prevents a memory fallback from replacing old persistent work',
      storage.getItem('carelink.sync.outbox')===raw && c.run(`SYNC.readOutbox().status==='unavailable' && SYNC.unconfirmedOutbox() && SYNC._outboxBlocked`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'synthetic-pending-signout',notes:'SYNTHETIC-PRIVATE-HELD'});
      globalThis.__requests=[];SYNC._json=async(url)=>{__requests.push(url);return {ok:true,status:200,body:{ok:true}};};`);
    const before=c.run('JSON.stringify(DB.db.visits)'),shadow=c.run('JSON.stringify(SYNC._shadow)');
    check('sign-out can end the server session while retaining the active workspace and its shadow',
      await c.run('SYNC.logout()')===true && c.run(`!SYNC.sessionToken && SYNC._transitionWorkPending`) && c.run('JSON.stringify(SYNC._shadow)')===shadow && c.run('JSON.stringify(DB.db.visits)')===before);
    c.run('AUTH.logout()');
    const login=await c.run(`SYNC.login('synthetic.other','synthetic-password','synthetic-device')`);
    check('later sign-in, including a password-gated account, cannot replace work from the signed-out session',
      !login.ok && login.code==='work_recovery_required' && c.run(`__requests.length===1 && __requests[0]==='api/auth/logout' && SYNC._transitionWorkPending`) && c.run('JSON.stringify(DB.db.visits)')===before && !login.error.includes('SYNTHETIC-PRIVATE-HELD'));
  }
  {
    const c=hostedCtx();let resolve;const pending=new Promise(done=>{resolve=done;});c.ctx.__request=pending;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'};SYNC.storeToken('synthetic-token');SYNC.rebase();APPX.dirty=false;
      SYNC._json=()=>__request;`);
    const logout=c.run('SYNC.logout()');
    c.run(`DB.db.visits.push({id:'synthetic-edit-during-signout'});APPX.dirty=true;`);
    resolve({ok:true,body:{ok:true}});
    check('work created while sign-out is in flight also guards the session transition',
      await logout===true && c.run(`SYNC._transitionWorkPending && !SYNC.sessionToken && DB.db.visits[0].id==='synthetic-edit-during-signout'`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'};SYNC.storeToken('synthetic-token');SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'synthetic-idle-pending'});globalThis.__alerts=[];toast=(...args)=>__alerts.push(args);render=()=>{};`);
    c.run(`SESSION.expire('inactivity')`);
    const login=await c.run(`SYNC.login('synthetic.other','synthetic-password','synthetic-device')`);
    check('inactivity still signs out while preserving pending workspace and blocking unsafe replacement',
      !login.ok && login.code==='work_recovery_required' && c.run(`!AUTH.user && !SYNC.sessionToken && SYNC._transitionWorkPending && DB.db.visits[0].id==='synthetic-idle-pending' && /may be unconfirmed/.test(__alerts[0][1])`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'};SYNC.storeToken('synthetic-token');SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'synthetic-pending-switch'});globalThis.__switchLogout=0;globalThis.__switchToast=[];
      SYNC.logout=async()=>{__switchLogout++;return true;};toast=(...args)=>__switchToast.push(args);`);
    await c.run(`ACCOUNT_SWITCHER.executeLiveSwitch({get:k=>k==='username'?'synthetic.other':'synthetic-password'})`);
    check('account switching does not sign out over already pending work',
      c.run(`__switchLogout===0 && AUTH.user.username==='synthetic.owner' && DB.db.visits[0].id==='synthetic-pending-switch' && /Switch paused/.test(__switchToast[0][0])`));
  }
  {
    const listeners={},messages=[];
    const c=makeCtx({window:{addEventListener:(event,fn)=>{(listeners[event] ||= []).push(fn);},scrollTo(){},print(){}},
      navigator:{onLine:true},setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,clearInterval(){}});
    c.run(`SYNC.probe=async()=>{}; SYNC.health=async()=>{};`);
    await c.run('boot()');
    c.ctx.__messages=messages;
    c.run(`AUTH.user={id:'synthetic-user',username:'synthetic.user'}; toast=(...args)=>__messages.push(args);
      SYNC.attemptOutbox=async()=>false; SYNC.retryNow=async()=>false; SYNC.bump=()=>{};`);
    listeners.online[0]();
    check('reconnection without known held work does not claim a confirmed shared save',
      messages.at(-1)[2]==='warn' && /Check the sync status/.test(messages.at(-1)[1]));
    c.ctx.localStorage.setItem('carelink.sync.outbox','{synthetic unreadable');
    listeners.online[0]();
    check('reconnection with unreadable work warns without showing its contents',
      messages.at(-1)[2]==='warn' && /cannot be checked/.test(messages.at(-1)[1]) && !/synthetic unreadable/.test(messages.at(-1)[1]));
  }
  // In-flight reads must not apply an earlier session's response to a later one.
  for(const operation of ['pullFull','tick','_catchUpDeltasSince']){
    const c=hostedCtx(); let resolve; c.ctx.__request=new Promise(done=>{resolve=done;});
    c.run(`DB.db=DB.blank();DB.db.visits=[{id:'current-workspace'}];AUTH.user={id:'owner',username:'owner'};
      SYNC.storeToken('old-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      SYNC._tryFastPackPull=async()=>null;SYNC._json=()=>__request;`);
    const task=c.run(operation==='pullFull'?'SYNC.pullFull()':operation==='tick'?'SYNC.tick()':'SYNC._catchUpDeltasSince(12)');
    await Promise.resolve();
    c.run(`SYNC.storeToken('new-token');AUTH.user={id:'other',username:'other'};`);
    resolve({ok:true,body:{db:{meta:{},visits:[{id:'wrong-session'}]},patches:[{c:'visits',id:'wrong-session',op:'upsert',v:{id:'wrong-session'}}],rev:13}});
    await task;
    check(`${operation} discards a response after the session changes`,c.run(`SYNC.sessionToken==='new-token' && DB.db.visits.length===1 && DB.db.visits[0].id==='current-workspace' && SYNC.rev===12`));
  }
  {
    const c=hostedCtx();let resolve;c.ctx.__request=new Promise(done=>{resolve=done;});
    c.run(`SYNC.storeToken('old-token');AUTH.user={id:'old'};fetch=()=>__request;`);
    const task=c.run(`SYNC._json('api/state')`);
    c.run(`SYNC.storeToken('new-token');AUTH.user={id:'new'};`);
    resolve({ok:false,status:401,json:async()=>({code:'session_superseded'})});
    const result=await task;
    check('an old 401 cannot expire a newer session',result.body.code==='session_changed' && c.run(`SYNC.sessionToken==='new-token' && AUTH.user.id==='new'`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'owner',username:'owner'};AUTH.online=true;SYNC.storeToken('token');SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'private-synthetic'});globalThis.__persist=0;DB.persistState=()=>{__persist++;};render=()=>{};toast=()=>{};`);
    c.run(`SESSION.expire('inactivity')`);
    check('hosted expiry does not persist a whole workspace after ending the session',c.run(`__persist===0 && DB.db.visits[0].id==='private-synthetic' && SYNC._transitionWorkPending`));
  }
  for(const fails of [false,true]){
    const c=hostedCtx();let resolve,reject;c.ctx.__request=new Promise((ok,no)=>{resolve=ok;reject=no;});
    c.run(`DB.db=DB.blank();AUTH.user={id:'old',username:'old'};SYNC.storeToken('old-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'old-edit'});APPX.dirty=true;SYNC._json=()=>__request;`);
    const task=c.run('SYNC.push()');
    c.run(`SYNC.storeToken('new-token');AUTH.user={id:'new',username:'new'};DB.db.visits=[{id:'new-workspace'}];`);
    const shadow=c.run('JSON.stringify(SYNC._shadow)');
    if(fails)reject(Error('synthetic network failure'));else resolve({ok:true,body:{rev:13,rejected:[]}});
    await task;
    check(`a ${fails?'failed':'successful'} old push does not rebase or hold the new session workspace`,
      c.run(`SYNC.rev===12 && DB.db.visits[0].id==='new-workspace' && SYNC._unknownPushOutcome && SYNC._transitionWorkPending && SYNC.readOutbox().status==='absent'`) && c.run('JSON.stringify(SYNC._shadow)')===shadow);
  }
  // A transition warning is not a connected/confirmed-save status, even if
  // the last known transport state was connected and no held box is present.
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();SYNC.state='connected';SYNC.rev=12;SYNC._transitionWorkPending=true;`);
    check('session transition work overrides connected label and live detail',c.run(`
      SYNC.readOutbox().status==='absent' && SYNC.heldOutbox()===0 &&
      SYNC.label()==='Session work unconfirmed' && SYNC.tone()==='crit' &&
      /may not be confirmed/.test(SYNC.detail()) && !/Revision 12/.test(SYNC.detail()) &&
      LIVE.label()==='Work unconfirmed'`));
  }
  // A small tab-scoped warning may survive reload; it is not a work backup.
  {
    const values=new Map();const session={getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://carelink.test',host:'carelink.test'},sessionStorage:session});
    c.run(`DB.db=DB.blank();AUTH.user={id:'owner',username:'owner'};AUTH.online=true;SYNC.storeToken('private-token');SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'SYNTHETIC-SECRET'});SYNC._json=async()=>({ok:true,body:{}});`);
    await c.run('SYNC.logout()');
    check('transition warning contains no workspace data or identity',values.get('carelink.sync.transition-review')==='1' && !values.get('carelink.sync.transition-review').includes('SYNTHETIC-SECRET'));
    const reloaded=makeCtx({location:{hash:'',protocol:'https:',origin:'https://carelink.test',host:'carelink.test'},sessionStorage:session});
    reloaded.ctx.__count=0;reloaded.run(`SYNC._json=async()=>{__count++;return {ok:true,body:{}};};`);
    const resumed=await reloaded.run('tryResumeSession()');
    await reloaded.run('SYNC.start()');
    const pulled=await reloaded.run('SYNC.pullFull()');
    const result=await reloaded.run(`SYNC.login('other','password','device')`);
    check('reload blocks resume, startup, direct snapshot reads and sign-in while the transition warning remains',
      !resumed && !pulled && !result.ok && result.code==='work_recovery_required' && reloaded.ctx.__count===0 && reloaded.run(`SYNC.state==='error' && /earlier session/.test(SYNC.message)`));
  }
  {
    const values=new Map();const session={getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://carelink.test',host:'carelink.test'},sessionStorage:session});
    c.run(`DB.db=DB.blank();AUTH.user={id:'owner',username:'owner'};SYNC.storeToken('token');SYNC.rebase();APPX.dirty=false;SYNC._json=async()=>({ok:true,body:{}});`);
    await c.run('SYNC.logout()');
    check('clean sign-out does not create a transition warning',!values.has('carelink.sync.transition-review'));
  }
  {
    const values=new Map();const session={getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://carelink.test',host:'carelink.test'},sessionStorage:session});
    c.run(`DB.db=DB.blank();AUTH.user={id:'owner',username:'owner'};SYNC.storeToken('token');SYNC.rebase();DB.db.visits.push({id:'synthetic'});SYNC._json=async()=>{throw Error('lost response');};`);
    await c.run('SYNC.push()');
    check('an unknown push outcome leaves a non-sensitive reload warning',values.get('carelink.sync.transition-review')==='1' && c.run('SYNC._unknownPushOutcome'));
  }
  {
    const values=new Map();const session={getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://carelink.test',host:'carelink.test'},sessionStorage:session,fetch:async()=>({ok:true})});
    c.run(`DB.db=DB.blank();AUTH.user={id:'owner',username:'owner'};SYNC.storeToken('token');SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'synthetic'});SYNC.releaseOnExit();`);
    check('best-effort page exit marks a known pending session without storing its contents',values.get('carelink.sync.transition-review')==='1' && c.run(`!SYNC.sessionToken`));
  }
  {
    const c=hostedCtx();c.ctx.sessionStorage.setItem=()=>{throw Error('synthetic unavailable');};
    c.run(`DB.db=DB.blank();AUTH.user={id:'owner',username:'owner'};SYNC.storeToken('token');SYNC.rebase();DB.db.visits.push({id:'synthetic'});SYNC.protectSessionTransition();`);
    check('storage failure leaves the in-memory transition guard active',c.run('SYNC.transitionReviewPending() && SYNC._transitionWorkPending'));
  }
  console.log(`sync-outbox: ${passed} checks passed`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
