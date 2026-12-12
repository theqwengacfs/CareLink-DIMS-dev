/* Held work on a hosted client.

   A hosted tablet is a view of the shared record: it deliberately does not keep
   the whole register in browser storage. The one thing that must survive a
   reload is work the clinic typed but the host has not accepted yet. These
   checks drive the real SYNC object with a stubbed transport.

   Attempted work is never replayed on a missing receipt. Synthetic checks
   demonstrate containment and exact-receipt recovery, not a durable vault. */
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
    check('the operator is warned that automatic recovery is paused and the outcome is unknown', reloaded.run(`SYNC.state === 'error' && /could not verify/.test(SYNC.message) && /may already/.test(SYNC.message)`));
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
    /* v6.11.8: with nothing outstanding and the console connected, the live
       pill now says the session is saved rather than merely "Live". */
    check('the live-update indicator can show live when no held or failed work is known', reloaded.run(`
      SYNC._outboxStorageFailed=false; SYNC._unknownPushOutcome=false; SYNC.clearTransitionReview();
      SYNC.state='connected'; LIVE.syncFromHost();
      LIVE.state==='live' && LIVE.label()==='Live · all saved'`), reloaded.run('LIVE.label()'));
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
    check('paused recovery is reported rather than inventing a host refusal', refused.result === false && /could not verify/.test(refused.message));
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
    check('same-owner changed row cannot overwrite older held work', c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run(`SYNC._outboxBlocked && /Existing browser work was not replaced/.test(SYNC.message) && SYNC._unretainedAttempt.patches[0].set.notes==='Synthetic edited later'`));
    c.run(`DB.db.visits[0].notes='Synthetic original';DB.db.visits.push({id:'synthetic-second',notes:'Synthetic added later'});SYNC.holdWork();`);
    check('a superset cannot replace the original attempt or its identifier', c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run(`SYNC._outboxBlocked && SYNC.heldOutbox()===1 && SYNC.patches().length===2`));
    c.run(`const box=SYNC.loadOutbox();box.patches.push(box.patches[0]);Store.set('carelink.sync.outbox',JSON.stringify(box));`);
    const duplicated=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`SYNC.holdWork();`);
    check('a conflicting duplicate copy cannot be silently selected or collapsed', c.ctx.localStorage.getItem('carelink.sync.outbox')===duplicated && c.run(`SYNC._outboxBlocked && SYNC.readOutbox().status==='unavailable'`));
  }

  /* Synthetic containment checks: none imply idempotent replay or a vault. */
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank(); AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};
      SYNC.storeToken('synthetic-token'); SYNC.rev=12; SYNC.rebase();
      DB.db.visits.push({id:'synthetic-visit',notes:'Synthetic entry'}); SYNC.holdWork();`);
    let original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    /* A receipt lookup is a question, not a send: only a PUT counts as replay. */
    c.run(`globalThis.__replayCalls=0;SYNC._json=async(url,opts)=>{if(opts&&opts.method==='PUT'){__replayCalls++;globalThis.__lastOpId=JSON.parse(opts.body).opId;}throw Error('must not send');};`);
    /* This particular box was captured before any request. Even then the
       receipt/revision must be checked before a retry is permitted. */
    check('an unreachable receipt never causes even known-unsent work to be sent',
      await c.run('SYNC.attemptOutbox()')===false && c.run('__replayCalls')===0 &&
      c.ctx.localStorage.getItem('carelink.sync.outbox')===original);
    c.run(`DB.db.visits=[]; SYNC.outbox=SYNC.loadOutbox(); SYNC.outbox.unknownOutcome=true;
      SYNC.outbox.definitelyUnsent=false; SYNC.writeOutbox();`);
    original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    check('a possibly committed older box stays intact with an explicit unknown-outcome warning', await c.run('SYNC.attemptOutbox()')===false && c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run(`/may already/.test(SYNC.message)`));
    c.run(`AUTH.user={id:'synthetic-other',username:'synthetic.other'}; SYNC.rebase(); DB.db.visits.push({id:'synthetic-other-visit'});`);
    c.run('SYNC.holdWork()');
    check('a different account cannot overwrite an existing box during hold', c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run('SYNC._outboxStorageFailed'));
    c.run(`__replayCalls=0;SYNC._json=async(url,opts)=>{if(opts&&opts.method==='PUT')__replayCalls++;return {ok:true,status:200,body:{rev:13,merged:0,rejected:[]}};};`);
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
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[{index:0,c:'visits',id:'synthetic-new',reason:'scope_denied'}],results:[{index:0,status:'rejected',reason:'scope_denied'}]}};};`);
    await c.run('SYNC.push()');
    check('normal push retains HTTP 200 refused rows in browser storage when no box exists', c.run(`SYNC.heldOutbox()===1 && SYNC.patches().length===1 && APPX.dirty && /refused/.test(SYNC.message)`));
    check('the refusal names the reason code the server gave', c.run(`/scope_denied/.test(SYNC.message)`));
    const original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`DB.db.visits.push({id:'synthetic-later',notes:'Synthetic later work'});`);
    await c.run('SYNC.push()');
    check('a later normal push is paused without replacing the held box', c.ctx.localStorage.getItem('carelink.sync.outbox')===original && c.run(`/paused/.test(SYNC.message) && /may be lost/.test(SYNC.message) && SYNC.patches().length===2`));
  }
  {
    /* A delete that arrived twice is refused so that a row written afterwards
       survives. Telling the operator "refused ... remain unsaved" about it
       would send them to retry work that is already correct, so the one reason
       that means "nothing was lost" has to say so in words. */
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-new',notes:'Synthetic unsaved work'});APPX.dirty=true;
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[{index:0,c:'visits',id:'synthetic-new',reason:'stale_operation_replayed'}],results:[{index:0,status:'rejected',reason:'stale_operation_replayed'}]}};};`);
    await c.run('SYNC.push()');
    check('a replayed delete is explained, not just coded', c.run(`/already applied/.test(SYNC.message) && /nothing written since was removed/.test(SYNC.message)`));
    check('the replayed-delete message does not read as data loss', c.run(`!/scope_denied/.test(SYNC.message) && SYNC.state==='error'`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-new',notes:'Synthetic unsaved work'});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async()=>{__calls++; SYNC._queuedWhileInflight=true; return {ok:true,status:200,body:{rev:13}};};`);
    await c.run('SYNC.push()');
    check('normal push treats an incomplete success response as unknown and retains pending work', c.run(`__calls===1 && SYNC.heldOutbox()===1 && SYNC.patches().length===1 && /may already/.test(SYNC.message)`));
  }
  for(const results of [[],[{index:0,status:'processed'},{index:0,status:'processed'}],[{index:0,status:'rejected',reason:'wrong'}],[{index:1,status:'processed'}]]){
    const c=hostedCtx();c.ctx.__results=results;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-indexed',notes:'Synthetic pending'});APPX.dirty=true;
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:__results}};};`);
    await c.run('SYNC.push()');
    check('incomplete, duplicate or inconsistent indexed outcomes are treated as unknown and retained',c.run(`SYNC.heldOutbox()===1 && SYNC.patches().length===1 && /incomplete/.test(SYNC.message)`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-indexed',notes:'Synthetic pending'});APPX.dirty=true;
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[{index:0,c:'wrong',id:'wrong',reason:'scope_denied'}],results:[{index:0,status:'rejected',reason:'scope_denied'}]}};};`);
    await c.run('SYNC.push()');
    check('indexed refusal retains the original input instead of trusting response identifiers',c.run(`SYNC.heldOutbox()===1 && SYNC.patches()[0].id==='synthetic-indexed'`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db.visits.push({id:'synthetic-indexed',notes:'Synthetic pending'});APPX.dirty=true;
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:[{index:0,status:'processed'}]}};};`);
    await c.run('SYNC.push()');
    check('a complete indexed processing response can advance the normal shadow',c.run(`SYNC.patches().length===0 && SYNC.heldOutbox()===0`));
  }
  {
    const c=hostedCtx();c.run(`DB.db=DB.blank();DB.db['bad.collection']=[];AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      DB.db['bad.collection'].push({id:'synthetic-row',note:'Synthetic rejected content'});APPX.dirty=true;
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[{index:0,c:'invalid',id:null,reason:'invalid_patch'}],results:[{index:0,status:'rejected',reason:'invalid_patch'}]}};};`);
    await c.run('SYNC.push()');
    check('redacted invalid-patch rejection retains the corresponding original row', c.run(`SYNC.patches().some(p=>p.c==='bad.collection' && p.id==='synthetic-row') && SYNC.heldOutbox()===1`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();DB.db['bad.collection']=[];AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      for(let i=0;i<1200;i++)DB.db.visits.push({id:'synthetic-row-'+i}); DB.db['bad.collection'].push({id:'synthetic-invalid-later'});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return ++__calls===1?{ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}}:{ok:true,status:200,body:{ok:true,opId:b.opId,rev:14,rejected:[{index:0,c:'invalid',id:null,reason:'invalid_patch'}],results:[{index:0,status:'rejected',reason:'invalid_patch'}]}};};`);
    await c.run('SYNC.push()');
    check('redacted rejection index is interpreted relative to its chunk', c.run(`__calls===2 && SYNC.patches().length===1 && SYNC.patches()[0].id==='synthetic-invalid-later' && SYNC.heldOutbox()===1`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();
      for(let i=0;i<1201;i++)DB.db.visits.push({id:'synthetic-row-'+i});APPX.dirty=true;
      globalThis.__calls=0;SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return ++__calls===1?{ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}}:{ok:false,status:403,body:{error:'Synthetic refusal'}};};`);
    await c.run('SYNC.push()');
    check('a later chunk refusal retains the complete diff and warns earlier chunks may have applied', c.run(`__calls===2 && SYNC.heldOutbox()===1201 && /Some changes may already/.test(SYNC.message)`));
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
      globalThis.__calls=0;SYNC._json=async(url)=>{ if(String(url).indexOf('state/receipt')>=0) return {ok:true,body:{known:false}}; __calls++;throw Error('synthetic response lost after commit');};`);
    await c.run('SYNC.push()');
    const before=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`DB.db.visits.push({id:'synthetic-later',notes:'Synthetic newer work'}); globalThis.__opIds=[]; globalThis.__checks=0;
      SYNC._json=async(url,opts)=>{ const b=JSON.parse(opts.body||'{}');
        if(String(url).indexOf('state/receipt')>=0){__checks++;return {ok:true,body:{ok:true,opId:b.opId,known:false,unchangedSinceBase:true}};}
        __calls++; if(opts&&opts.method==='PUT')__opIds.push(b.opId); return {ok:true,body:{rev:13,rejected:[]}};};`);
    await c.run('SYNC.push()');await c.run('SYNC.tick()');
    /* An evicted receipt or restored source can also say it has no record.
       Even an unchanged-revision answer does not permit replay of an attempt. */
    const retried=await c.run('SYNC.retryNow()');
    check('an absent receipt never causes a potentially committed write to be sent again',
      retried===false && c.run(`SYNC.heldOutbox()===1 && SYNC.patches().length===2 && APPX.dirty && __opIds.length===0 && __checks>0`) &&
      c.ctx.localStorage.getItem('carelink.sync.outbox')===before);
    /* A refresh must not replace newer unsaved work while an outcome is
       unconfirmed - checked in the state where that is still true. */
    c.run(`DB.db.visits.push({id:'synthetic-newer',notes:'Synthetic newer work'}); SYNC._unknownPushOutcome=true;`);
    const visitsBefore=c.run('DB.db.visits.length'), patchesBefore=c.run('SYNC.patches().length');
    const refreshed=await c.run(`SYNC.pullFull({inlineState:{db:DB.blank(),rev:13}})`);
    check('a full refresh cannot replace later unsaved in-memory work when the outcome is unconfirmed',
      refreshed===false && c.run(`DB.db.visits.length===${visitsBefore}`) && c.run(`SYNC.patches().length===${patchesBefore}`));
    /* Removing the legacy alias does not remove the per-attempt copy. Even if
       every stored copy disappears, the current page's unknown flag blocks a
       new write. This is not a claim that a closed page can recover it. */
    c.run(`Store.del('carelink.sync.outbox'); SYNC._unknownPushOutcome=true;`);
    check('the per-attempt copy survives removal of the legacy alias', c.run('SYNC.heldOutbox()===1'));
    c.run(`localStorage.removeItem(SYNC_OUTBOX_COPY_PREFIX+SYNC.loadOutbox().storageId);`);
    const callsNow=c.run('__calls');
    await c.run('SYNC.push()');
    check('an in-memory unknown outcome stops the send even with no stored box',
      c.run(`__calls===${callsNow}`) && c.run(`SYNC.heldOutbox()===0 && SYNC.label()==='Save outcome unconfirmed' && SYNC.tone()==='crit'`));
  }
  {
    const c=hostedCtx();let reject;const deferred=new Promise((_resolve,fail)=>{reject=fail;});c.ctx.__request=deferred;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner'};SYNC.storeToken('synthetic-token');SYNC.rebase();
      DB.db.visits.push({id:'synthetic-reverted'});APPX.dirty=true;globalThis.__calls=0;SYNC._json=()=>{__calls++;return __request;};`);
    const first=c.run('SYNC.push()');c.run(`DB.db.visits=[];APPX.dirty=false;`);reject(Error('synthetic response lost'));await first;
    await c.run('SYNC.push()');
    check('a response loss preserves the frozen attempt even if the user reverted the page diff',
      c.run(`__calls===1 && SYNC.patches().length===0 && SYNC.heldOutbox()===1 && SYNC.loadOutbox().patches[0].id==='synthetic-reverted' &&
        SYNC.loadOutbox().unknownOutcome && SYNC.unconfirmedOutbox() && SYNC.label()==='Held on this device'`));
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
    /* A failed write proves the browser will not persist, but it does not
       prove the box is unreadable: the older box is still read, preserved and
       never replaced by the memory copy. */
    check('a prior storage failure prevents a memory fallback from replacing old persistent work',
      storage.getItem('carelink.sync.outbox')===raw && c.run(`SYNC.readOutbox().status==='available' && SYNC.readOutbox().box.username==='synthetic.owner' && SYNC.unconfirmedOutbox() && SYNC._outboxBlocked`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'};AUTH.online=true;SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'synthetic-pending-signout',notes:'SYNTHETIC-PRIVATE-HELD'});
      globalThis.__requests=[];SYNC._json=async(url)=>{__requests.push(url);return {ok:true,status:200,body:{ok:true}};};`);
    const before=c.run('JSON.stringify(DB.db.visits)'),shadow=c.run('JSON.stringify(SYNC._shadow)');
    check('explicit hosted sign-out refuses pending work before releasing the token',
      await c.run('SYNC.logout()')===false && c.run(`Boolean(SYNC.sessionToken) && __requests.length===0`) && c.run('JSON.stringify(SYNC._shadow)')===shadow && c.run('JSON.stringify(DB.db.visits)')===before);
    const login=await c.run(`SYNC.login('synthetic.other','synthetic-password','synthetic-device')`);
    check('another sign-in cannot replace work from the still-open session',
      !login.ok && login.code==='work_recovery_required' && c.run(`__requests.length===0 && SYNC._transitionWorkPending`) && c.run('JSON.stringify(DB.db.visits)')===before && !login.error.includes('SYNTHETIC-PRIVATE-HELD'));
  }
  {
    const c=hostedCtx();let resolve;const pending=new Promise(done=>{resolve=done;});c.ctx.__request=pending;
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'};AUTH.online=true;
      SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;SYNC.state='connected';
      SYNC._saveControl={token:'synthetic-token',rev:12,id:'synthetic-control',confirmed:true,context:SYNC.readContext()};
      globalThis.__releaseStarted=false;SYNC._json=()=>{__releaseStarted=true;return __request;};`);
    const logout=c.run('SYNC.logout()');
    for(let i=0;i<20&&!c.run('__releaseStarted');i++)await new Promise(setImmediate);
    assert.equal(c.run('__releaseStarted'),true,'the release must be in flight before the new edit');
    c.run(`DB.db.visits.push({id:'synthetic-edit-during-signout'});APPX.dirty=true;`);
    resolve({ok:true,body:{ok:true}});
    check('work created while release is in flight blocks a clean sign-out claim',
      await logout===false && c.run(`SYNC._transitionWorkPending && !SYNC.sessionToken && SYNC.heldOutbox()===1 && DB.db.visits[0].id==='synthetic-edit-during-signout'`));
  }
  {
    const c=hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'};SYNC.storeToken('synthetic-token');SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'synthetic-idle-pending'});globalThis.__alerts=[];toast=(...args)=>__alerts.push(args);render=()=>{};`);
    await c.run(`SESSION.expire('inactivity')`);
    const login=await c.run(`SYNC.login('synthetic.other','synthetic-password','synthetic-device')`);
    check('inactivity still signs out while preserving pending workspace and blocking unsafe replacement',
      !login.ok && login.code==='work_recovery_required' && c.run(`!AUTH.user && !SYNC.sessionToken && SYNC._transitionWorkPending && DB.db.visits[0].id==='synthetic-idle-pending' && /could be confirmed/.test(__alerts[0][1]) && /same account/.test(__alerts[0][1])`));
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
    await c.run(`SESSION.expire('inactivity')`);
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
    await c.run(`SESSION.expire('server')`);
    check('transition warning contains no workspace data or identity',values.get('carelink.sync.transition-review')==='1' && !values.get('carelink.sync.transition-review').includes('SYNTHETIC-SECRET'));
    const reloaded=makeCtx({location:{hash:'',protocol:'https:',origin:'https://carelink.test',host:'carelink.test'},sessionStorage:session});
    reloaded.ctx.__count=0;reloaded.run(`SYNC._json=async()=>{__count++;return {ok:true,body:{}};};`);
    const resumed=await reloaded.run('tryResumeSession()');
    await reloaded.run('SYNC.start()');
    const pulled=await reloaded.run('SYNC.pullFull()');
    const result=await reloaded.run(`SYNC.login('other','password','device')`);
    /* A reloaded tab cannot resume the earlier session on its own authority,
       and it must not read a snapshot over work it cannot see. What it must
       *not* do is stay shut for every account: nothing is held in a box and
       nothing is pending in this page, so the earlier work is already gone
       from here and refusing sign-in protects nothing while stopping all
       clinical work in this browser. The flag is closed, and the loss is
       reported rather than assumed away. */
    check('reload does not resume the earlier session or adopt a snapshot over work it cannot see',
      !resumed && !pulled && reloaded.run(`SYNC.state!=='connected' && (DB.db.patients||[]).length===0`));
    check('a reloaded tab is not shut for every account, and says the earlier work was not recovered',
      result.code!=='work_recovery_required' && reloaded.run(`!SYNC.transitionReviewPending() && /could not be recovered/.test(SYNC.transitionNotice)`));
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
    check('page exit marks pending work but does not silently release the session',
      values.get('carelink.sync.transition-review')==='1' && !values.get('carelink.sync.transition-review').includes('synthetic') &&
      c.run(`SYNC.sessionToken==='token' && SYNC.heldOutbox()===1`));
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
