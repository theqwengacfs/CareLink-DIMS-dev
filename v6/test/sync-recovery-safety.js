/* Synthetic browser-state checks for recovery. No hosted service or real data. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');

function context(extra={}){
  const session=new Map();
  const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},
    navigator:{userAgent:'synthetic',onLine:true},performance:{now:()=>Date.now()},
    sessionStorage:{getItem:k=>session.has(k)?session.get(k):null,setItem:(k,v)=>session.set(k,String(v)),removeItem:k=>session.delete(k)},
    ...extra});
  c.session=session;
  c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'};AUTH.online=true;
    SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.state='connected';SYNC.rebase();APPX.dirty=false;`);
  return c;
}
/* The transport now hands an ABSOLUTE url, so this suite must compare paths.
 *
 * 951da68 made resolveApiUrl() return an absolute URL for api/ paths, because the
 * native desktop client has no page origin to resolve a relative one against.
 * This fixture compared `url === 'api/state'`, which stopped matching, so its
 * fetch fell through to `throw Error('Unexpected synthetic route ...')`.
 *
 * That throw is why the assertion below failed, and the chain of consequences is
 * the interesting part: a thrown fetch is indistinguishable to SYNC from a lost
 * response, so the attempt was correctly marked as an unknown outcome and
 * `definitelyUnsent` correctly became false. The suite was not finding a bug in
 * the sync path - it was finding its own stale URL comparison, and reporting it
 * as a durability defect in the most alarming way possible.
 *
 * Same fault and same correction as hosted-e2e.js, v6105-sync-bandwidth.js and
 * four others in this round. A red suite cannot report a second defect, and here
 * it could not even report its own first one honestly.
 */
const apiPath = (url) => String(url || '').replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
const add=`DB.db.visits.push({id:'synthetic-visit',patientId:'synthetic-patient',notes:'Synthetic note'});APPX.dirty=true;`;
function changeContext(c,kind){
  c.ctx.__kind=kind;c.run(`if(__kind==='account')AUTH.user={id:'other',username:'synthetic.other',roleId:'caregiver'};
    if(__kind==='user-reference')AUTH.user={...AUTH.user};
    if(__kind==='token')SYNC.sessionToken='replacement-token';
    if(__kind==='scope-flag')SYNC._scopeRefreshRequired=true;
    if(__kind==='opening')SYNC._openingLoginToken='different-opening';
    if(__kind==='session')AUTH.session={id:'replacement'};
    if(__kind==='role')AUTH.user.roleId='finance';
    if(__kind==='area')AUTH.user.areaIds=['other'];
    if(__kind==='legacy-area')AUTH.user.areaId='other';
    if(__kind==='status')AUTH.user.status='inactive';
    if(__kind==='online')AUTH.online=false;
    if(__kind==='acting')SYNC._acting={id:'other',username:'synthetic.other'};`);
}
(async()=>{
  // Once an unsent retry begins, an ambiguous outcome must not retain the
  // permission to replay after a receipt goes missing (including a rollback).
  {
    const c=context();c.run(add+'SYNC.holdWork();');
    assert.equal(c.run('SYNC.loadOutbox().definitelyUnsent'),true);
    c.run(`globalThis.__puts=0;SYNC._json=async(url,opts)=>{
      const b=JSON.parse(opts.body||'{}');
      if(url==='api/state/receipt')return {ok:true,status:200,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
      if(url==='api/state'){__puts++;globalThis.__armedBeforeSend=SYNC.loadOutbox().definitelyUnsent===false;throw Error('response lost');}
      throw Error('unexpected request');
    };`);
    const first=await c.run('SYNC.resendHeldWork()');
    assert.equal(first.ok,false);assert.equal(first.reason,'send_unavailable');
    assert.equal(c.run('__armedBeforeSend'),true,'uncertainty must be durable before any retry leaves the browser');
    assert.equal(c.run('SYNC.loadOutbox().definitelyUnsent'),false);
    assert.equal(c.run('SYNC.loadOutbox().unknownOutcome'),true);
    const second=await c.run('SYNC.resendHeldWork()');
    assert.equal(second.ok,false);assert.equal(second.reason,'receipt_window');
    assert.equal(c.run('__puts'),1,'a missing receipt after an uncertain retry cannot trigger a second send');
    const saved=c.ctx.localStorage.getItem('carelink.sync.outbox');
    const reloaded=context();reloaded.ctx.localStorage.setItem('carelink.sync.outbox',saved);
    reloaded.run(`globalThis.__puts=0;SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body||'{}');
      if(url==='api/state/receipt')return {ok:true,status:200,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
      __puts++;throw Error('must not send');};`);
    const afterReload=await reloaded.run('SYNC.resendHeldWork()');
    assert.equal(afterReload.reason,'receipt_window');assert.equal(reloaded.run('__puts'),0);
  }
  // A scope invalidation blocks even known-unsent replay, but an exact
  // receipt remains a safe way to check an already attempted held write.
  for(const known of [false,true]){
    const c=context();c.run(add+`SYNC.holdWork();SYNC._scopeRefreshRequired=true;globalThis.__puts=0;globalThis.__receipts=0;
      globalThis.__known=${known};SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);
        if(url==='api/state/receipt'){__receipts++;return {ok:true,body:__known
          ?{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}
          :{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};}
        __puts++;throw Error('A scoped refresh must happen before another write');};`);
    const before=c.run('JSON.stringify(SYNC.loadOutbox())'),result=await c.run('SYNC.resendHeldWork()');
    assert.equal(c.run('__receipts'),1);assert.equal(c.run('__puts'),0);assert.equal(c.run('SYNC._scopeRefreshRequired'),true);
    if(known){assert.equal(result.ok,true);assert.equal(c.run('SYNC.heldOutbox()'),0);assert.equal(c.run('SYNC.state'),'error');assert.match(c.run('SYNC.message'),/scope still needs/i);}
    else{assert.equal(result.reason,'scope_unverified');assert.equal(c.run('JSON.stringify(SYNC.loadOutbox())'),before);}
  }
  // Opening-login recovery is the narrow exemption: the opening token and
  // verified acting principal must match the owner before any known-unsent
  // write is sent, and a stale marker cannot grant that exemption.
  {
    const c=context();c.run(add+`SYNC.holdWork();SYNC._scopeRefreshRequired=true;SYNC._openingLoginToken='stale-opening';
      SYNC._acting={id:'synthetic-user',username:'synthetic.owner'};globalThis.__calls=[];
      SYNC._json=async(url,opts)=>{__calls.push({url,openingRequest:opts.openingRequest,body:JSON.parse(opts.body)});const b=JSON.parse(opts.body);
        if(url==='api/state/receipt')return {ok:true,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
        return {ok:true,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}};};`);
    assert.equal((await c.run(`SYNC.resendHeldWork('synthetic.owner')`)).reason,'signin_in_progress');assert.equal(c.run('__calls.length'),0);
    c.run('SYNC._openingLoginToken=SYNC.sessionToken');
    assert.equal((await c.run(`SYNC.resendHeldWork('synthetic.other')`)).reason,'signin_in_progress');assert.equal(c.run('__calls.length'),0);
    c.run(`SYNC._acting={id:'different-id',username:'synthetic.owner'}`);
    assert.equal((await c.run(`SYNC.resendHeldWork('synthetic.owner')`)).reason,'other_account');assert.equal(c.run('__calls.length'),0);
    c.run(`SYNC._acting={id:'synthetic-user',username:'synthetic.owner'}`);
    const accepted=await c.run(`SYNC.resendHeldWork('synthetic.owner')`);
    assert.equal(accepted.ok,true);assert.equal(c.run('__calls.length'),2);
    assert.equal(c.run(`__calls.every(c=>c.openingRequest===true)`),true);
    assert.equal(c.run('__calls[1].body.requireUnchangedRevision'),12);
    assert.equal(c.run('SYNC._scopeRefreshRequired'),true,'the subsequent scoped login pull is still required');
  }
  // Matching a token alone does not bind a delayed receipt to the account,
  // scope and session which started the recovery. A replacement context must
  // never consume the answer, clear the box, or send a new write.
  for(const kind of ['account','session','role','area','legacy-area','status','online','acting']){
    const c=context();c.run(`AUTH.session={id:'original'};`+add+`SYNC.holdWork();globalThis.__puts=0;
      SYNC._json=(url,opts)=>{if(url==='api/state'){__puts++;throw Error('must not write');}
        const b=JSON.parse(opts.body);return new Promise(resolve=>{globalThis.__answer=()=>resolve({ok:true,body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}});});};`);
    const before=c.run('JSON.stringify(SYNC.loadOutbox())'),pending=c.run('SYNC.resendHeldWork()');
    changeContext(c,kind);c.run(`SYNC.state='replacement';SYNC.message='Replacement context';__answer()`);const result=await pending;
    assert.equal(result.reason,'changed',kind+' stale receipt');assert.equal(c.run('JSON.stringify(SYNC.loadOutbox())'),before);
    assert.equal(c.run('SYNC.state'),'replacement',kind+' stale recovery cannot overwrite replacement state');
    assert.equal(c.run('SYNC.message'),'Replacement context',kind+' stale recovery cannot overwrite replacement message');
    assert.equal(c.run('__puts'),0);assert.equal(c.run('SYNC.heldOutbox()'),1);
  }
  // A delayed generic save belongs to the complete initiating context, even
  // when the replacement keeps the same token. It must neither rebase a new
  // workspace nor lose the frozen attempt if the response is lost.
  for(const kind of ['account','user-reference','token','session','role','area','legacy-area','status','online','acting','scope-flag','opening']){
    for(const fails of [false,true]){
      const c=context();c.run(`AUTH.session={id:'original'};`+add+`
        globalThis.__requests=0;SYNC._json=(url,opts)=>{__requests++;const b=JSON.parse(opts.body);
          return new Promise((resolve,reject)=>{globalThis.__answer=()=>resolve({ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}});
            globalThis.__fail=()=>reject(Error('Synthetic response loss'));});};`);
      const pending=c.run('SYNC.push()');changeContext(c,kind);
      c.run(`DB.db.visits=[{id:'replacement-workspace'}];SYNC.rev=21;SYNC.rebase();APPX.dirty=false;`);
      const shadow=c.run('JSON.stringify(SYNC._shadow)');c.run(fails?'__fail()':'__answer()');await pending;
      assert.equal(c.run('SYNC.rev'),21,kind+' must not advance replacement revision');
      assert.equal(c.run('DB.db.visits[0].id'),'replacement-workspace',kind+' keeps replacement records');
      assert.equal(c.run('JSON.stringify(SYNC._shadow)'),shadow,kind+' must not rebase replacement shadow');
      assert.equal(c.run('__requests'),1,kind+' must not send a follow-up write');
      assert.equal(c.run('SYNC._unretainedAttempt?.patches[0].id'),'synthetic-visit',kind+' keeps the frozen attempt in this page');
      assert.equal(c.run('SYNC._unretainedAttempt?.ownerId'),'synthetic-user',kind+' retains the original owner');
      assert.equal(c.run('SYNC._unretainedAttempt?.unknownOutcome'),true,kind+' does not assume the result');
      assert.equal(c.run('SYNC.transitionReviewPending()'),true);
    }
  }
  // If a different page-only copy appears during the old push, retain both
  // rather than letting confirmation of either erase the other.
  {
    const c=context();c.run(`AUTH.session={id:'original'};`+add+`
      SYNC._json=(url,opts)=>{const b=JSON.parse(opts.body);return new Promise(resolve=>{globalThis.__answer=()=>resolve({ok:true,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}});});};`);
    const pending=c.run('SYNC.push()');
    c.run(`SYNC._unretainedAttempt={patches:[{c:'visits',id:'separate',set:{notes:'Synthetic separate entry'}}],opIds:['synthetic-separate-id'],rev:12,
      username:'synthetic.owner',ownerId:'synthetic-user',unknownOutcome:true,sessionOnly:true};AUTH.session={id:'replacement'};__answer();`);
    await pending;
    assert.equal(c.run('SYNC._unretainedAttempt.patches[0].id'),'separate');
    assert.equal(c.run('SYNC._unretainedAttempt.additionalAttempts[0].patches[0].id'),'synthetic-visit');
    assert.equal(c.run('SYNC.dropOutbox()'),false,'neither unresolved page-only copy may be dropped');
    assert.equal((await c.run('SYNC.resendHeldWork()')).reason,'multiple_copies');
  }
  // If the marker cannot be retained/read back, the retry must not go out.
  {
    const c=context();c.run(add+'SYNC.holdWork();');
    const original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    c.run(`Store.set=()=>false;globalThis.__puts=0;SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body||'{}');
      if(url==='api/state/receipt')return {ok:true,status:200,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
      __puts++;throw Error('must not send');};`);
    const r=await c.run('SYNC.resendHeldWork()');
    assert.equal(r.reason,'retry_marker_failed');assert.equal(c.run('__puts'),0);
    assert.equal(c.ctx.localStorage.getItem('carelink.sync.outbox'),original,'the older device copy is preserved');
  }
  // A 401 on a later chunk says nothing about already acknowledged chunks.
  {
    let calls=0;
    const c=context({fetch:async(url,opts)=>{
      /* SYNC.fetch resolves the api/ path to an absolute origin before it
         calls fetch (resolveApiUrl, added for the native desktop client), so
         the synthetic host never sees the relative form these routes are
         written in. Normalise on arrival rather than rewriting every route -
         the routes stay readable, and an unexpected origin still reaches the
         "Unexpected synthetic route" guard below. */
      url=String(url).replace(/^[a-z]+:\/\/[^/]+\//i,'');
      const body=JSON.parse(opts.body);calls++;
      if(calls===1)return {ok:true,status:200,json:async()=>({ok:true,opId:body.opId,rev:13,merged:0,rejected:[],results:body.patches.map((_,index)=>({index,status:'processed'}))})};
      return {ok:false,status:401,json:async()=>({ok:false,code:'session_expired',error:'Synthetic session expired'})};
    }});
    c.run(`SESSION.serverExpired=()=>{};for(let i=0;i<1201;i++) DB.db.visits.push({id:'synthetic-'+i,patientId:'synthetic-patient'});APPX.dirty=true;`);
    await c.run('SYNC.push()');
    assert.equal(calls,2);assert.equal(c.run('SYNC.heldOutbox()'),1201);
    assert.equal(c.run('SYNC.loadOutbox().unknownOutcome'),true);
    assert.equal(c.run('SYNC.loadOutbox().definitelyUnsent'),false);
    assert.equal(c.run('SYNC.loadOutbox().authFailed'),true);
    c.run(`SYNC.storeToken('synthetic-next-token');globalThis.__recoveryPuts=0;SYNC._json=async(url,opts)=>{
      const b=JSON.parse(opts.body||'{}');if(url==='api/state/receipt'){
        if(b.patches.length===1200)return {ok:true,status:200,body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:1200,rejected:0}};
        return {ok:true,status:200,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
      }__recoveryPuts++;throw Error('must not resend');};`);
    const r=await c.run('SYNC.resendHeldWork()');
    assert.equal(r.reason,'receipt_window');assert.equal(c.run('__recoveryPuts'),0);
    assert.equal(c.run('SYNC.heldOutbox()'),1201);
  }
  // A real first-chunk 401 is a definite refusal. If the owner signs back
  // in and that unsent work is accepted, the earlier inline login snapshot is
  // stale and must not replace the just-saved row.
  {
    let c, first=true, saved=false, reads=0;
    const response=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body});
    c=context({fetch:async(url,opts={})=>{
      /* SYNC.fetch resolves the api/ path to an absolute origin before it
         calls fetch (resolveApiUrl, added for the native desktop client), so
         the synthetic host never sees the relative form these routes are
         written in. Normalise on arrival rather than rewriting every route -
         the routes stay readable, and an unexpected origin still reaches the
         "Unexpected synthetic route" guard below. */
      url=String(url).replace(/^[a-z]+:\/\/[^/]+\//i,'');
      const b=JSON.parse(opts.body||'{}');
      url=apiPath(url);
      if(url==='api/state'&&opts.method==='PUT'){
        if(first){first=false;return response(401,{ok:false,code:'session_expired',error:'Synthetic expiry'});}
        saved=true;return response(200,{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))});
      }
      if(url==='api/state/receipt')return response(200,{ok:true,known:false,opId:b.opId,unchangedSinceBase:true});
      if(url==='api/auth/login'){
        const db=JSON.parse(c.run('JSON.stringify(DB.blank())'));
        return response(200,{ok:true,token:'synthetic-next',rev:12,username:'synthetic.owner',
          principal:{userId:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'},user:{id:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'},inlineState:{db,rev:12}});
      }
      if(url==='api/state'){
        reads++;const db=JSON.parse(c.run('JSON.stringify(DB.blank())'));
        if(saved)db.visits.push({id:'synthetic-visit',patientId:'synthetic-patient',notes:'Synthetic note'});
        return response(200,{ok:true,rev:saved?13:12,db,pagedCollections:[]});
      }
      if(url==='api/auth/logout')return response(200,{ok:true});
      throw Error('Unexpected synthetic route '+url);
    }});
    c.run(`AUTH.session={id:'first-401'};SYNC._canDecompressGzip=()=>false;`+add);
    await c.run('SYNC.push()');
    assert.equal(c.run('SYNC.loadOutbox().definitelyUnsent'),true);
    assert.equal(c.run('Boolean(SYNC._unknownPushOutcome)'),false,'first-chunk 401 must not become an ambiguous commit during expiry');
    assert.equal(c.run('Boolean(SYNC._unretainedAttempt)'),false);
    const result=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(result.ok,true,JSON.stringify(result));assert.equal(saved,true);
    assert.ok(reads>0,'the stale inline login snapshot must be replaced by a fresh scoped read');
    assert.equal(c.run(`DB.db.visits.some(v=>v.id==='synthetic-visit')`),true);
    assert.equal(c.run('SYNC.rev'),13);assert.equal(c.run('SYNC.heldOutbox()'),0);
  }
  // Losing read access is not proof that an older device copy is absent.
  {
    const values=new Map();let blocked=false;
    const storage={get length(){return values.size;},key:i=>Array.from(values.keys())[i]??null,getItem(k){if(blocked&&k==='carelink.sync.outbox')throw Error('read blocked');return values.has(k)?values.get(k):null;},
      setItem(k,v){if(blocked)throw Error('write blocked');values.set(k,String(v));},removeItem(k){values.delete(k);}};
    const c=context({localStorage:storage});c.run(add+'SYNC.holdWork();');
    const old=values.get('carelink.sync.outbox');blocked=true;c.run(`Store.set('synthetic-failure','x')`);
    assert.equal(c.run('SYNC.readOutbox().status'),'unavailable');
    assert.equal(c.run('SYNC.dropOutbox()'),false,'an unreadable copy must not be removed');
    assert.equal(values.get('carelink.sync.outbox'),old);
    assert.notEqual(c.run('SYNC.label()'),'Online · all saved');
    blocked=false;
    assert.equal(c.run('SYNC.readOutbox().status'),'available');
    assert.equal(values.get('carelink.sync.outbox'),old);
  }
  // If access disappears during a lost response, retain the exact sent batch
  // separately in the page until storage can be checked again.
  {
    const values=new Map();let blocked=false;
    const storage={get length(){return values.size;},key:i=>Array.from(values.keys())[i]??null,getItem(k){if(blocked&&k==='carelink.sync.outbox')throw Error('read blocked');return values.has(k)?values.get(k):null;},
      setItem(k,v){values.set(k,String(v));},removeItem(k){values.delete(k);}};
    const c=context({localStorage:storage});c.ctx.blockStorage=()=>{blocked=true;};
    c.run(add+`SYNC._json=async()=>{blockStorage();throw Error('response lost');};`);
    await c.run('SYNC.push()');
    assert.equal(c.run('SYNC.readOutbox().status'),'unavailable');
    assert.equal(c.run('SYNC._unretainedAttempt.patches[0].id'),'synthetic-visit');
    assert.equal(c.run('SYNC._unretainedAttempt.unknownOutcome'),true);
    assert.equal(c.run('SYNC.dropOutbox()'),false);
    blocked=false;
    assert.equal(c.run('SYNC.loadOutbox().sessionOnly'),true);
    c.run(`SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,
      body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}};};`);
    assert.equal((await c.run('SYNC.resendHeldWork()')).ok,true);
    assert.equal(c.run('SYNC.heldOutbox()'),0);
  }
  // An explicit storage-check sign-in may load only the new scoped snapshot,
  // never the previous person's cached workspace or a pending page edit.
  {
    const values=new Map();let blocked=false;
    const storage={get length(){return values.size;},key:i=>Array.from(values.keys())[i]??null,getItem(k){if(blocked&&k==='carelink.sync.outbox')throw Error('read blocked');return values.has(k)?values.get(k):null;},
      setItem(k,v){values.set(k,String(v));},removeItem(k){values.delete(k);}};
    const c=context({localStorage:storage});
    c.run(`DB.db.visits=[{id:'synthetic-previous-private'}];SYNC.rebase();APPX.dirty=false;AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);SYNC.markTransitionReview();`);
    blocked=true;
    c.run(`SYNC._json=async(url)=>{if(url!=='api/auth/login')throw Error('unexpected '+url);
      const db=DB.blank();db.visits=[{id:'synthetic-new-scoped'}];
      return {ok:true,status:200,body:{ok:true,token:'synthetic-new-token',rev:12,username:'synthetic.new',
        principal:{userId:'synthetic-new',username:'synthetic.new',roleId:'caregiver'},user:{id:'synthetic-new',username:'synthetic.new',roleId:'caregiver'},inlineState:{db,rev:12}}};};`);
    const result=await c.run(`SYNC.login('synthetic.new','synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.equal(c.run(`DB.db.visits.some(v=>v.id==='synthetic-previous-private')`),false);
    assert.equal(c.run(`DB.db.visits.some(v=>v.id==='synthetic-new-scoped')`),true);
    assert.equal(c.run('SYNC.outboxReadRisk()'),true);
    assert.notEqual(c.run('SYNC.label()'),'Online · all saved');
  }
  // A comparison, its later explicit decision, and the acknowledgement of
  // that decision all belong to the same full authenticated context, even
  // when a replacement session happens to retain the same token.
  for(const kind of ['account','session','role','area','legacy-area','status','online','acting']){
    const c=context();c.run(`AUTH.session={id:'original'};Store.set(SYNC_OUTBOX_KEY,JSON.stringify({username:'synthetic.owner',ownerId:'synthetic-user',rev:12,unknownOutcome:true,
      patches:[{c:'visits',id:'synthetic-held',set:{notes:'Synthetic held'},before:{}}]}));
      SYNC._json=()=>new Promise(resolve=>{globalThis.__answer=()=>resolve({ok:true,body:{ok:true,rev:12,results:['matches_shared'],reviewable:[true],details:[{fields:[{field:'notes',present:true,value:'Synthetic held'}]}]}});});`);
    const pending=c.run('SYNC.reviewHeldWork()');changeContext(c,kind);c.run('__answer()');
    assert.equal((await pending).reason,'changed',kind+' stale comparison');
    assert.equal(c.run('SYNC._heldComparison'),null);assert.equal(c.run('SYNC.heldOutbox()'),1);
  }
  for(const kind of ['account','session','role','area','legacy-area','status','online','acting']) for(const decision of ['confirm','apply']){
    const c=context();c.ctx.__decision=decision;
    c.run(`AUTH.session={id:'original'};Store.set(SYNC_OUTBOX_KEY,JSON.stringify({username:'synthetic.owner',ownerId:'synthetic-user',rev:12,unknownOutcome:true,
      patches:[{c:'visits',id:'synthetic-held',set:{notes:'Synthetic held'},before:{}}]}));
      globalThis.__calls=0;SYNC._json=async()=>{__calls++;return {ok:true,body:{ok:true,rev:12,results:[__decision==='apply'?'needs_review':'matches_shared'],reviewable:[true],details:[{fields:[{field:'notes',present:true,value:'Current synthetic value'}]}]}}};`);
    const compared=await c.run('SYNC.reviewHeldWork()');assert.equal(compared.ok,true);
    changeContext(c,kind);const result=await c.run(decision==='apply'?'SYNC.applyReviewedHeld()':'SYNC.confirmHeldMatches()');
    assert.equal(result.reason,'review_changed',kind+' '+decision+' stale decision');assert.equal(c.run('__calls'),1,'no decision sent');
    assert.equal(c.run('SYNC.heldOutbox()'),1);
  }
  for(const kind of ['account','session','area','legacy-area','status','online','acting']){
    const c=context();c.run(`AUTH.session={id:'original'};Store.set(SYNC_OUTBOX_KEY,JSON.stringify({username:'synthetic.owner',ownerId:'synthetic-user',rev:12,unknownOutcome:true,
      patches:[{c:'visits',id:'synthetic-held',set:{notes:'Synthetic held'},before:{}}]}));
      SYNC._json=(url,opts)=>{const b=JSON.parse(opts.body);if(!b.confirm)return Promise.resolve({ok:true,body:{ok:true,rev:12,results:['matches_shared'],reviewable:[true],details:[{fields:[{field:'notes',present:true,value:'Synthetic held'}]}]}});
        return new Promise(resolve=>{globalThis.__answer=()=>resolve({ok:true,body:{ok:true,rev:12,results:['matches_shared'],controlId:b.controlId,duplicate:false}});});};`);
    assert.equal((await c.run('SYNC.reviewHeldWork()')).ok,true);const pending=c.run('SYNC.confirmHeldMatches()');
    changeContext(c,kind);c.run('__answer()');assert.equal((await pending).reason,'changed',kind+' stale confirmation');
    assert.equal(c.run('SYNC.heldOutbox()'),1);
  }
  // Review acceptance requires a visible comparison and an acknowledgement of
  // the audit control, not just a generic comparison response from an old host.
  {
    const c=context();
    c.run(`Store.set(SYNC_OUTBOX_KEY,JSON.stringify({username:'synthetic.owner',ownerId:'synthetic-user',rev:12,unknownOutcome:true,
      patches:[{c:'visits',id:'synthetic-held',set:{notes:'Synthetic held'},before:{}}]}));
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:b.confirm
        ? {ok:true,rev:12,results:['matches_shared']}
        : {ok:true,rev:12,results:['matches_shared'],reviewable:[true],details:[{fields:[{field:'notes',present:true,value:'Synthetic held'}]}]}};};`);
    const compared=await c.run('SYNC.reviewHeldWork()');assert.equal(compared.comparison.canAccept,true);
    const incomplete=await c.run('SYNC.confirmHeldMatches()');
    assert.equal(incomplete.reason,'review_unconfirmed');assert.equal(c.run('SYNC.heldOutbox()'),1);
    c.run(`SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);if(b.confirm)return new Promise(resolve=>{globalThis.__finishReview=()=>resolve({ok:true,status:200,body:{ok:true,rev:12,results:['matches_shared'],controlId:b.controlId,duplicate:false}});});};`);
    const pending=c.run('SYNC.confirmHeldMatches()');
    assert.equal(c.run('SYNC._heldReviewBusy'),true);
    assert.equal((await c.run('SYNC.resendHeldWork()')).reason,'review_busy');
    assert.equal((await c.run('SYNC.settleBeforeLeaving()')).ok,false,'sign-out must wait for the comparison control');
    c.run(`DB.db.visits.push({id:'synthetic-new-edit',notes:'Newer in-page work'});APPX.dirty=true;__finishReview();`);
    const changed=await pending;
    assert.equal(changed.reason,'changed');assert.equal(c.run('SYNC.heldOutbox()'),1,'new page edits must not be rebased away');
  }
  {
    const c=context();
    c.run(`Store.set(SYNC_OUTBOX_KEY,JSON.stringify({username:'synthetic.owner',ownerId:'synthetic-user',rev:12,unknownOutcome:true,
      patches:[{c:'visits',id:'synthetic-held',set:{notes:'Synthetic held'},before:{}}]}));
      SYNC._json=async()=>({ok:true,status:200,body:{ok:true,rev:12,results:['matches_shared'],reviewable:[true],details:[null]}});`);
    const compared=await c.run('SYNC.reviewHeldWork()');
    assert.equal(compared.comparison.canAccept,false,'a value omitted from the display cannot be accepted as reviewed');
    assert.equal((await c.run('SYNC.confirmHeldMatches()')).ok,false);
    assert.equal(c.run('SYNC.heldOutbox()'),1);
  }
  // A revision change between groups may leave an audit for the first group,
  // but must never clear the entire box or accept a stale comparison.
  {
    const c=context();c.run(`const patches=Array.from({length:26},(_,i)=>({c:'visits',id:'synthetic-review-'+i,set:{notes:'Synthetic match'}}));
      Store.set(SYNC_OUTBOX_KEY,JSON.stringify({username:'synthetic.owner',ownerId:'synthetic-user',rev:12,unknownOutcome:true,patches}));
      globalThis.__groupsConfirmed=0;SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);
        if(b.confirm){__groupsConfirmed++;
          if(__groupsConfirmed===2)return {ok:false,status:409,body:{ok:false,code:'held_review_changed',error:'Synthetic revision changed'}};
          return {ok:true,body:{ok:true,rev:12,controlId:b.controlId,duplicate:false,results:b.patches.map(()=> 'matches_shared')}};
        }
        return {ok:true,body:{ok:true,rev:12,results:b.patches.map(()=> 'matches_shared'),reviewable:b.patches.map(()=>true),
          details:b.patches.map(()=>({fields:[{field:'notes',present:true,value:'Synthetic match'}]}))}};};`);
    const compared=await c.run('SYNC.reviewHeldWork()');
    assert.equal(compared.ok,true);assert.equal(compared.comparison.canAccept,true);assert.equal(compared.comparison.groups.length,2);
    const result=await c.run('SYNC.confirmHeldMatches()');
    assert.equal(result.ok,false);assert.equal(result.reason,'review_unconfirmed');
    assert.equal(c.run('__groupsConfirmed'),2);assert.equal(c.run('SYNC.heldOutbox()'),26);
    assert.equal(c.run('SYNC._heldComparison.controlIds.length'),2);
  }
  // A success status without complete accounting is an unknown outcome.
  {
    const c=context();c.run(add+`SYNC._json=async()=>({ok:true,status:200,body:{ok:true,rev:13,rejected:[]}});`);
    await c.run('SYNC.push()');
    assert.equal(c.run('SYNC.heldOutbox()'),1);assert.equal(c.run('SYNC._unknownPushOutcome'),true);
    assert.notEqual(c.run('SYNC.label()'),'Online · all saved');
  }
  // A tab-held copy stays in that tab if persistence becomes available on
  // reload. Its pre-send marker must not leave an older tab copy behind.
  {
    const device=new Map(),tab=new Map();let denyWrites=true;
    const localStorage={get length(){return device.size;},key:i=>Array.from(device.keys())[i]??null,getItem:k=>device.has(k)?device.get(k):null,
      setItem(k,v){if(denyWrites)throw Error('write denied');device.set(k,String(v));},removeItem:k=>device.delete(k)};
    const sessionStorage={getItem:k=>tab.has(k)?tab.get(k):null,setItem:(k,v)=>tab.set(k,String(v)),removeItem:k=>tab.delete(k)};
    const first=context({localStorage,sessionStorage});first.run(add+'SYNC.holdWork();');
    assert.equal(first.run('SYNC.tabOnlyHeld()'),true);
    denyWrites=false;
    const reloaded=context({localStorage,sessionStorage});
    reloaded.run(`SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);
      if(url==='api/state/receipt')return {ok:true,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
      return {ok:true,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}};};`);
    const result=await reloaded.run('SYNC.resendHeldWork()');
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.equal(reloaded.run('SYNC.heldOutbox()'),0);
  }
  // A different box may appear while a request is in flight. Its presence
  // must not make the exact lost request disappear from page memory.
  {
    const c=context();c.run(add+`SYNC._json=()=>new Promise((_,reject)=>{globalThis.__loseWrite=reject;});`);
    const pushing=c.run('SYNC.push()');
    c.run(`Store.set(SYNC_OUTBOX_KEY,JSON.stringify({username:'synthetic.other',rev:12,unknownOutcome:true,
      patches:[{c:'visits',id:'synthetic-older',set:{notes:'Other box'}}],opIds:['op-12-0-aabbccddeeff0011']}));
      __loseWrite(Error('response lost'));`);
    await pushing;
    assert.equal(c.run('SYNC.loadOutbox().username'),'synthetic.other');
    assert.equal(c.run('SYNC._unretainedAttempt?.patches[0].id'),'synthetic-visit');
    assert.equal(c.run('SYNC._unretainedAttempt?.unknownOutcome'),true);
    assert.equal(c.run('SYNC.dropOutbox()'),false,'one account cannot clear a separate in-page attempt');
  }
  // Readback failure on deletion never reports successful recovery.
  {
    const c=context();c.run(add+'SYNC.holdWork();');
    const remove=c.ctx.localStorage.removeItem;
    c.ctx.localStorage.removeItem=k=>{if(k==='carelink.sync.outbox')throw Error('synthetic delete failure');return remove(k);};
    c.run(`SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}};};`);
    const result=await c.run('SYNC.resendHeldWork()');
    assert.equal(result.ok,false);assert.equal(result.reason,'clear_unconfirmed');
    assert.equal(c.run('SYNC.heldOutbox()'),1);
  }
  // Model two tabs that both observed no legacy box before either writes.
  // Their distinct device copies must survive the interleaved writes.
  {
    const values=new Map();let arm=false,fired=false,second;
    const storage={get length(){return values.size;},key:i=>Array.from(values.keys())[i]??null,
      getItem:k=>values.has(k)?values.get(k):null,
      setItem(k,v){
        if(arm&&!fired&&(k==='carelink.sync.outbox'||k.startsWith('carelink.sync.outbox.copy.'))){fired=true;second.run('SYNC.holdWork()');}
        values.set(k,String(v));
      },removeItem:k=>values.delete(k)};
    const first=context({localStorage:storage});second=context({localStorage:storage});
    first.run(add);
    second.run(`AUTH.user={id:'second-user',username:'synthetic.second',roleId:'caregiver'};SYNC.rebase();
      DB.db.visits.push({id:'synthetic-other-tab',patientId:'synthetic-patient'});APPX.dirty=true;`);
    arm=true;first.run('SYNC.holdWork()');assert.equal(fired,true);
    const saved=[...values.entries()].filter(([k])=>k==='carelink.sync.outbox'||k.startsWith('carelink.sync.outbox.copy.'))
      .map(([,v])=>JSON.parse(v).patches[0].id);
    assert.ok(saved.includes('synthetic-visit')&&saved.includes('synthetic-other-tab'),JSON.stringify(saved));
    assert.equal(first.run('SYNC.outboxReadRisk()'),true);
    assert.equal(second.run('SYNC.outboxReadRisk()'),true);
    assert.equal(first.run('SYNC.dropOutbox()'),false,'neither distinct copy may be silently removed');
  }
  // A different tab may write after the last read but before the legacy key
  // is removed. Its separate device copy must survive that deletion.
  {
    const values=new Map();let arm=false,fired=false;
    const other={username:'synthetic.other',rev:12,unknownOutcome:true,storageId:'synthetic-copy-other-00001',
      patches:[{c:'visits',id:'synthetic-arrived-during-clear',set:{notes:'Synthetic other'}}],opIds:['op-12-0-aabbccddeeff0011']};
    const storage={get length(){return values.size;},key:i=>Array.from(values.keys())[i]??null,
      getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,String(v)),
      removeItem(k){if(arm&&!fired&&k==='carelink.sync.outbox'){
        fired=true;const raw=JSON.stringify(other);values.set(k,raw);values.set('carelink.sync.outbox.copy.'+other.storageId,raw);
      }values.delete(k);}};
    const c=context({localStorage:storage});c.run(add+'SYNC.holdWork();');
    c.run(`SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}};};`);
    arm=true;const result=await c.run('SYNC.resendHeldWork()');
    assert.equal(fired,true);assert.equal(result.ok,false);
    assert.equal(c.run('SYNC.loadOutbox()?.patches[0].id'),'synthetic-arrived-during-clear');
    assert.equal(values.has('carelink.sync.outbox.copy.'+other.storageId),true);
  }
  // Even if a transition marker was missing, an unrelated account must not
  // be admitted to the previous account's still-dirty in-memory workspace.
  {
    const c=context();c.run(add+`AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);
      globalThis.__loginCalls=0;SYNC._json=async()=>{__loginCalls++;return {ok:true,body:{ok:true,token:'other-token',rev:12,
        username:'synthetic.other',principal:{userId:'other',username:'synthetic.other',roleId:'caregiver'},user:{id:'other',username:'synthetic.other',roleId:'caregiver'}}};};`);
    const other=await c.run(`SYNC.login('synthetic.other','synthetic-password','device')`);
    assert.equal(other.ok,false);assert.equal(other.code,'work_recovery_required');
    assert.equal(c.run('__loginCalls'),0,'a different identity must not inherit the previous dirty page');
    assert.equal(c.run(`DB.db.visits[0].id`),'synthetic-visit');
    assert.equal(c.run('SYNC.transitionReviewPending()'),true);
  }
  // Recovering an owner's held copy cannot reopen their stale workspace:
  // record scope may have changed while they were signed out.
  {
    const c=context();c.run(`DB.db.patients=[{id:'synthetic-formerly-visible',name:'Old private scoped record'}];SYNC.rebase();`+add+`
      SYNC._json=async()=>{throw Error('synthetic response loss');};`);
    await c.run('SYNC.push()');
    c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);
      globalThis.__recoveryPuts=0;SYNC._json=async(url,opts)=>{
        if(url==='api/auth/login'){const db=DB.blank();db.patients=[{id:'synthetic-current-scope',name:'Current scoped record'}];
          return {ok:true,body:{ok:true,token:'same-owner-token',rev:12,username:'synthetic.owner',
            principal:{userId:'synthetic-user',username:'synthetic.owner',roleId:'caregiver',countyId:'new-county'},user:{id:'synthetic-user',username:'synthetic.owner',roleId:'caregiver',countyId:'new-county'},inlineState:{db,rev:12}}};}
        if(url==='api/state/receipt'){const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};}
        if(url==='api/state'&&opts.method==='PUT')__recoveryPuts++;
        throw Error('unexpected '+url);
      };`);
    const recovered=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(recovered.ok,true,JSON.stringify(recovered));
    assert.equal(c.run(`DB.db.patients.some(p=>p.id==='synthetic-formerly-visible')`),false,'old scope must not be reopened');
    assert.equal(c.run(`DB.db.patients.some(p=>p.id==='synthetic-current-scope')`),true);
    assert.equal(c.run('SYNC.heldOutbox()'),1,'the unconfirmed copy stays intact');
    assert.equal(c.run('__recoveryPuts'),0,'a missing receipt is not a replay authorization');
  }
  // A later edit while the scoped snapshot is downloading invalidates that
  // exception. Neither the page nor its held box may be replaced.
  {
    const c=context();c.run(add+`SYNC._json=async()=>{throw Error('response lost');};`);await c.run('SYNC.push()');
    c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);SYNC._canDecompressGzip=()=>false;
      SYNC._json=async(url,opts)=>{
        if(url==='api/auth/login')return {ok:true,body:{ok:true,token:'same-owner-token',rev:12,username:'synthetic.owner',principal:{userId:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'},user:{id:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'}}};
        if(url==='api/state/receipt'){const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};}
        if(url==='api/state' && (!opts || !opts.method))return new Promise(resolve=>{globalThis.__finishScopedPull=()=>resolve({ok:true,body:{ok:true,rev:12,db:DB.blank()}});});
        if(url==='api/auth/logout')return {ok:true,body:{ok:true}};
        throw Error('unexpected '+url);
      };`);
    const signing=c.run(`SYNC.login('synthetic.owner','synthetic-password','device',{resumeHeldWork:true})`);
    for(let i=0;i<20&&!c.run(`typeof __finishScopedPull==='function'`);i++)await Promise.resolve();
    assert.equal(c.run(`typeof __finishScopedPull`),'function');
    c.run(`DB.db.visits.push({id:'synthetic-edited-during-pull'});APPX.dirty=true;__finishScopedPull();`);
    const result=await signing;
    assert.equal(result.ok,false);assert.equal(result.code,'work_recovery_required');
    assert.equal(c.run(`DB.db.visits.some(v=>v.id==='synthetic-edited-during-pull')`),true);
    assert.equal(c.run('SYNC.heldOutbox()'),1);assert.equal(c.run('SYNC.sessionToken'),null);
  }
  // A malformed success must never open a workspace as an unspecified or
  // mismatched account. Its issued token is solely for release and, if the
  // reply is lost, gets the same unopened-session retry protection.
  {
    const c=context();c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);globalThis.__calls=[];globalThis.__releases=0;
      SYNC.pullFull=async()=>{__calls.push('pull');return true;};
      SYNC._json=async(url)=>{__calls.push(url);
        if(url==='api/auth/login')return {ok:true,status:200,body:{ok:true,token:'malformed-token',rev:12,username:'synthetic.owner'}};
        if(url==='api/auth/logout'){__releases++;if(__releases===1)throw Error('release lost');return {ok:true,body:{ok:true}};}
        throw Error('unexpected request');};`);
    const first=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device')`);
    assert.equal(first.code,'signin_unconfirmed');
    assert.equal(c.run('SYNC.sessionToken'),null,'a release-only token is not an active workspace token');
    assert.equal(c.run('SYNC._unopenedLoginToken'),'malformed-token');
    assert.equal(c.run('SYNC.unopenedLoginPending()'),true);
    assert.equal(c.run(`__calls.includes('pull')`),false,'no scoped state may be adopted for a malformed account');
    assert.equal(await c.run('tryResumeSession()'),false);
    c.run(`__calls=[];SYNC._json=async(url)=>{__calls.push(url);return url==='api/auth/logout'?{ok:true,body:{ok:true}}:{ok:false,status:401,body:{error:'Synthetic refusal'}};};`);
    await c.run(`SYNC.login('synthetic.owner','synthetic-password','device')`);
    assert.equal(c.run('__calls[0]'),'api/auth/logout');
    assert.equal(c.run('__calls[1]'),'api/auth/login');
    assert.equal(c.run('SYNC.unopenedLoginPending()'),false);
  }
  for(const field of ['wrong-username','missing-role','missing-revision']){
    const c=context();c.ctx.__field=field;
    c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);globalThis.__pulls=0;globalThis.__releases=0;
      SYNC.pullFull=async()=>{__pulls++;return true;};
      SYNC._json=async(url)=>{if(url==='api/auth/logout'){__releases++;return {ok:true,body:{ok:true}};}
        const user={id:'synthetic-user',username:__field==='wrong-username'?'other':'synthetic.owner',roleId:'caregiver'};
        if(__field==='missing-role')delete user.roleId;
        const body={ok:true,token:'malformed-token',rev:12,username:'synthetic.owner',user};
        if(__field==='missing-revision')delete body.rev;
        return {ok:true,status:200,body};};`);
    const r=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device')`);
    assert.equal(r.code,'signin_unconfirmed',field);
    assert.equal(c.run('__pulls'),0,field);assert.equal(c.run('__releases'),1,field);
    assert.equal(c.run('SYNC.sessionToken'),null,field);
  }
  // Failure to release an unopened sign-in must retain the token for an
  // idempotent retry, including after a same-tab reload; it must never resume
  // that session as an open workspace.
  {
    const c=context();c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken('unopened-token');globalThis.__releaseCalls=0;
      SYNC._json=async()=>{__releaseCalls++;throw Error('release response lost');};`);
    assert.equal(await c.run(`SYNC.abandonUnopenedLogin('unopened-token')`),false);
    assert.equal(c.run('SYNC.sessionToken'),null);
    assert.equal(c.run('SYNC._unopenedLoginToken'),'unopened-token');
    assert.ok(c.session.get('carelink.session.unopened'));
    const tab=c.ctx.sessionStorage;
    const reloaded=makeCtx({location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},
      navigator:{userAgent:'synthetic',onLine:true},performance:{now:()=>Date.now()},sessionStorage:tab});
    reloaded.run(`DB.db=DB.blank();APPX.host={setup:true};globalThis.__calls=[];globalThis.__releaseWorks=false;
      SYNC._json=async(url)=>{__calls.push(url);if(url==='api/auth/logout'){
        if(!__releaseWorks)throw Error('still offline');return {ok:true,body:{ok:true}};}
        return {ok:false,status:401,body:{error:'Synthetic login refused'}};};`);
    assert.equal(await reloaded.run('tryResumeSession()'),false);
    assert.equal(reloaded.run('__calls.length'),0,'an unopened token must never automatically open a workspace');
    const failed=await reloaded.run(`SYNC.login('synthetic.owner','synthetic-password','device')`);
    assert.equal(failed.code,'session_release_pending');
    assert.equal(reloaded.run('__calls.length'),1,'failed release must not start another sign-in');
    assert.ok(tab.getItem('carelink.session.unopened'));
    reloaded.run(`__releaseWorks=true;__calls=[];`);
    await reloaded.run(`SYNC.login('synthetic.owner','synthetic-password','device')`);
    assert.equal(reloaded.run('__calls[0]'),'api/auth/logout','sign-in retries the previous release before authentication');
    assert.equal(reloaded.run('__calls[1]'),'api/auth/login');
    assert.equal(tab.getItem('carelink.session.unopened'),null);
  }
  {
    const c=context();const set=c.ctx.sessionStorage.setItem;
    c.ctx.sessionStorage.setItem=(key,value)=>{if(key==='carelink.session.unopened')throw Error('marker denied');return set(key,value);};
    c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken('memory-release-token');SYNC._json=async()=>{throw Error('offline');};`);
    assert.equal(await c.run(`SYNC.abandonUnopenedLogin('memory-release-token')`),false);
    assert.equal(c.run('SYNC.sessionToken'),null);
    assert.equal(c.run('SYNC._unopenedLoginToken'),'memory-release-token');
    assert.equal(c.ctx.sessionStorage.getItem('carelink.session'),null,'an unmarked token must not survive reload as an open session');
    assert.equal(c.run('SYNC.unopenedLoginPending()'),true,'the current page can still retry the release');
  }
  // The marker is present during the scoped pull, not only after a failed
  // release. A same-tab reload cannot resume the half-opened token.
  {
    const c=context();c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);SYNC._canDecompressGzip=()=>false;
      globalThis.__calls=[];SYNC._json=async(url,opts)=>{__calls.push(url);
        if(url==='api/auth/login')return {ok:true,status:200,body:{ok:true,token:'opening-token',rev:12,username:'synthetic.owner',principal:{userId:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'},user:{id:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'}}};
        if(url==='api/state')return new Promise(resolve=>{globalThis.__finishOpen=()=>resolve({ok:true,body:{ok:true,rev:12,db:DB.blank()}});});
        throw Error('unexpected '+url);};`);
    const signing=c.run(`SYNC.login('synthetic.owner','synthetic-password','device')`);
    for(let i=0;i<20&&!c.run(`typeof __finishOpen==='function'`);i++)await Promise.resolve();
    assert.equal(c.run(`typeof __finishOpen`),'function');
    assert.equal(c.ctx.sessionStorage.getItem('carelink.session.unopened'),'1');
    assert.equal(c.ctx.sessionStorage.getItem('carelink.session'),'opening-token');
    assert.equal((await c.run(`SYNC.login('synthetic.owner','synthetic-password','device')`)).code,'signin_in_progress');
    const tab=c.ctx.sessionStorage;
    const reloaded=makeCtx({location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},
      navigator:{userAgent:'synthetic',onLine:true},performance:{now:()=>Date.now()},sessionStorage:tab});
    reloaded.run(`DB.db=DB.blank();APPX.host={setup:true};globalThis.__calls=[];SYNC._json=async(url)=>{__calls.push(url);throw Error('must not resume');};`);
    assert.equal(await reloaded.run('tryResumeSession()'),false);assert.equal(reloaded.run('__calls.length'),0);
    c.run('__finishOpen()');assert.equal((await signing).ok,true);
    assert.equal(tab.getItem('carelink.session.unopened'),null);
    assert.equal(tab.getItem('carelink.session'),'opening-token');
  }
  // Release-only status is armed before the request settles, and the real
  // sign-in handler must not erase the token before attempting its retry.
  {
    const c=context();c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken('release-in-flight');
      SYNC._json=(url)=>new Promise(resolve=>{globalThis.__finishRelease=resolve;});`);
    const releasing=c.run(`SYNC.abandonUnopenedLogin('release-in-flight')`);
    assert.equal(c.run('SYNC.sessionToken'),null);
    assert.equal(c.ctx.sessionStorage.getItem('carelink.session.unopened'),'1');
    assert.equal(c.ctx.sessionStorage.getItem('carelink.session'),'release-in-flight');
    c.run(`__finishRelease({ok:false,status:503,body:{ok:false}});`);assert.equal(await releasing,false);
    const tab=c.ctx.sessionStorage;
    const reloaded=makeCtx({location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},
      navigator:{userAgent:'synthetic',onLine:true},performance:{now:()=>Date.now()},sessionStorage:tab});
    reloaded.run(`DB.db=DB.blank();APPX.host={setup:true};globalThis.__calls=[];
      SYNC._json=async(url,opts)=>{__calls.push({url,token:opts.headers&&opts.headers['X-CareLink-Session']});
        return url==='api/auth/logout'?{ok:true,body:{ok:true}}:{ok:false,status:401,body:{error:'Synthetic refusal'}};};`);
    await reloaded.run(`FORMS.login6({get:k=>k==='username'?'synthetic.owner':k==='password'?'synthetic-password':''})`);
    assert.equal(reloaded.run('__calls[0].url'),'api/auth/logout');
    assert.equal(reloaded.run('__calls[0].token'),'release-in-flight');
    assert.equal(reloaded.run('__calls[1].url'),'api/auth/login');
    assert.equal(tab.getItem('carelink.session.unopened'),null);
  }
  // Browser storage cannot choose the principal for a resumed host token.
  for(const mode of ['wrong-name','wrong-id','wrong-role','matching']){
    const c=context();c.ctx.__mode=mode;
    c.run(`AUTH.user=null;AUTH.session=null;AUTH.online=false;APPX.host={setup:true};
      sessionStorage.setItem('carelink.lastUser',__mode==='wrong-name'?'synthetic.other':'synthetic.owner');
      globalThis.__pulls=0;globalThis.__released=0;SYNC.pullFull=async()=>{__pulls++;DB.db.users=[{id:__mode==='wrong-id'?'other-id':'synthetic-user',username:'synthetic.owner',roleId:__mode==='wrong-role'?'chief':'caregiver'}];return true;};
      SYNC._json=async(url)=>{if(url==='api/session/whoami')return {ok:true,body:{ok:true,session:{userId:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'}}};
        if(url==='api/auth/logout'){__released++;return {ok:true,body:{ok:true}};}throw Error('unexpected '+url);};
      SESSION.start=()=>{};SYNC.startPolling=()=>{};`);
    const result=await c.run('tryResumeSession()');
    if(mode==='matching'){
      assert.equal(result,true);assert.equal(c.run('AUTH.user.id'),'synthetic-user');assert.equal(c.run('__released'),0);
    }else{
      assert.equal(result,false,mode);assert.equal(c.run('AUTH.user'),null,mode);assert.equal(c.run('__released'),1,mode);
      if(mode==='wrong-name')assert.equal(c.run('__pulls'),0,'a mismatched username must fail before a scoped pull');
    }
  }
  // A save-control reply and a release reply belong to the complete session,
  // not merely a token string. A changed account/scope must not consume an
  // old confirmation, release again, or clear the replacement context.
  for(const kind of ['account','session','role','area','legacy-area','status','online','acting']){
    const c=context();c.run(`AUTH.session={id:'original'};SYNC._json=(url,opts)=>{
      const b=JSON.parse(opts.body);return new Promise(resolve=>{globalThis.__answer=()=>resolve({ok:true,body:{ok:true,controlId:b.controlId,duplicate:false}});});};`);
    const pending=c.run('SYNC.recordSessionSave()');changeContext(c,kind);c.run('__answer()');
    assert.equal((await pending).ok,false,kind+' old save control');
    assert.notEqual(c.run('SYNC._saveControl?.confirmed'),true);
  }
  for(const kind of ['account','session','role','area','legacy-area','status','online','acting']){
    const c=context();c.run(`AUTH.session={id:'original'};SYNC._json=async(url,opts)=>{
      if(url==='api/session/save-control'){const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,controlId:b.controlId,duplicate:false}};}
      if(url==='api/auth/logout')return new Promise(resolve=>{globalThis.__answer=()=>resolve({ok:true,body:{ok:true}});});
      throw Error('unexpected '+url);};`);
    assert.equal((await c.run('SYNC.recordSessionSave()')).ok,true);
    const pending=c.run('SYNC.logout()');
    for(let i=0;i<20&&!c.run(`typeof __answer==='function'`);i++)await new Promise(setImmediate);
    assert.equal(c.run('typeof __answer'),'function','release must be in flight');changeContext(c,kind);c.run('__answer()');
    assert.equal(await pending,false,kind+' old release');assert.equal(c.run('SYNC.sessionToken'),'synthetic-token',kind+' must not clear the replacement context');
  }
  // The acknowledged release can race an edit or a newly opened form. The
  // page stays with its owner, and a later sign-out preserves the held edit.
  {
    const c=context();c.run(`AUTH.session={id:'race-session'};globalThis.__formOpen=false;unsubmittedFormPending=()=>__formOpen;
      globalThis.__authCalls=0;globalThis.__puts=0;globalThis.__raceReleaseStarted=false;SYNC._json=async(url,opts)=>{
        if(url==='api/session/save-control'){const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,controlId:b.controlId}};}
        if(url==='api/auth/logout'){if(__raceReleaseStarted)return {ok:true,body:{ok:true}};__raceReleaseStarted=true;return new Promise(resolve=>{globalThis.__finishRace=()=>resolve({ok:true,body:{ok:true}});});}
        if(url==='api/auth/login'){__authCalls++;const db=DB.blank(),input=JSON.parse(opts.body||'{}').username;
          const name=input==='synthetic.other'?'synthetic.other':'synthetic.owner',id=name==='synthetic.other'?'synthetic-other':'synthetic-user';
          return {ok:true,body:{ok:true,token:'recovery-token',rev:12,username:name,principal:{userId:id,username:name,roleId:'caregiver'},user:{id,username:name,roleId:'caregiver'},inlineState:{db,rev:12}}};}
        if(url==='api/state/receipt'){const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,known:false,opId:b.opId}};}
        if(url==='api/state'&&opts.method==='PUT')__puts++;
        throw Error('unexpected '+url);};`);
    const leaving=c.run('ACTIONS.logout()');
    for(let i=0;i<20&&!c.run(`typeof __finishRace==='function'`);i++)await new Promise(setImmediate);
    assert.equal(c.run(`typeof __finishRace`),'function');
    c.run(add+`__formOpen=true;__finishRace();`);await leaving;
    assert.equal(c.run('SYNC.sessionToken'),null);assert.equal(c.run('AUTH.user.username'),'synthetic.owner');
    assert.equal(c.run('SYNC.heldOutbox()'),1);
    await c.run('ACTIONS.logout()');assert.equal(c.run('AUTH.user.username'),'synthetic.owner','an open form blocks the second transition');
    c.run('__formOpen=false');await c.run('ACTIONS.logout()');assert.equal(c.run('AUTH.user'),null);
    const wrong=await c.run(`SYNC.login('synthetic.other','synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(wrong.code,'work_recovery_required');assert.equal(c.run('__authCalls'),1,'the canonical identity is checked after authentication');
    assert.equal(c.run('__puts'),0,'a different authenticated account cannot send the page work');
    const owner=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(owner.ok,true,JSON.stringify(owner));assert.equal(c.run('__puts'),0);
    assert.equal(c.run('SYNC.loadOutbox().patches[0].id'),'synthetic-visit');
  }
  // The switch path must describe the same race accurately and never start
  // the incoming account after a released session acquired new work.
  {
    const c=context();c.run(`AUTH.session={id:'switch-race'};globalThis.__newLogin=0;globalThis.__notice='';
      toast=(title,msg)=>{__notice=title+' '+msg;};AUTH.loginOnline=async()=>{__newLogin++;return {ok:false};};
      SYNC._json=async(url,opts)=>{if(url==='api/session/save-control'){const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,controlId:b.controlId}};}
        if(url==='api/auth/logout')return new Promise(resolve=>{globalThis.__finishSwitch=()=>resolve({ok:true,body:{ok:true}});});throw Error('unexpected '+url);};`);
    const switching=c.run(`ACCOUNT_SWITCHER.executeLiveSwitch({get:k=>k==='username'?'synthetic.other':'synthetic-password'})`);
    for(let i=0;i<20&&!c.run(`typeof __finishSwitch==='function'`);i++)await new Promise(setImmediate);
    assert.equal(c.run(`typeof __finishSwitch`),'function');
    c.run(add+'__finishSwitch()');await switching;
    assert.equal(c.run('__newLogin'),0);assert.equal(c.run('AUTH.user.username'),'synthetic.owner');
    assert.equal(c.run('SYNC.sessionToken'),null);assert.match(c.run('__notice'),/server released the session/i);
    assert.equal(c.run('SYNC.heldOutbox()'),1);
  }
  // A lost logout response can mean the token was already revoked. Retry the
  // release with the existing save control, even after a transport error made
  // the status chip pessimistic; do not try to write a new control first.
  {
    const c=context();c.run(`AUTH.session={id:'logout-session'};globalThis.__controls=0;globalThis.__releases=0;
      SYNC._json=async(url,opts)=>{
        const b=JSON.parse(opts.body||'{}');
        if(url==='api/session/save-control'){__controls++;return {ok:true,body:{ok:true,controlId:b.controlId,duplicate:false}};}
        if(url==='api/auth/logout'){__releases++;if(__releases===1)throw Error('logout response lost');return {ok:true,body:{ok:true}};}
        throw Error('unexpected '+url);
      };`);
    assert.equal((await c.run('settleThenLeave()')).ok,true);
    assert.equal(await c.run('SYNC.logout()'),false);assert.equal(c.run('SYNC._logoutReleasePending'),true);
    c.run(`SYNC.state='error';SYNC.message='Synthetic transport error';`);
    const retry=await c.run('settleThenLeave()');
    assert.equal(retry.releaseRetry,true,JSON.stringify(retry));
    assert.equal(await c.run('SYNC.logout()'),true);
    assert.equal(c.run('__controls'),1);assert.equal(c.run('__releases'),2);
    assert.equal(c.run('SYNC.sessionToken'),null);
  }
  // HTTP 200 alone is not a logout acknowledgement.
  {
    const c=context();c.run(`AUTH.session={id:'logout-incomplete'};globalThis.__release=0;
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body||'{}');
        if(url==='api/session/save-control')return {ok:true,body:{ok:true,controlId:b.controlId,duplicate:false}};
        if(url==='api/auth/logout'){__release++;return {ok:true,body:__release===1?{}:{ok:true}};}
        throw Error('unexpected request');};`);
    assert.equal((await c.run('settleThenLeave()')).ok,true);
    assert.equal(await c.run('SYNC.logout()'),false);assert.ok(c.run('SYNC.sessionToken'));
    assert.equal((await c.run('settleThenLeave()')).releaseRetry,true);
    assert.equal(await c.run('SYNC.logout()'),true);
  }
  // The first group of a multi-group held retry can be committed while the
  // session changes. The page must not claim the outcome, must not send the
  // remainder, and must not clear the copy - but it can still be checked
  // through the original account's receipt once that account signs in again.
  {
    const c=context();
    const many=Array.from({length:1300},(_,i)=>`{c:'visits',id:'synthetic-lost-${i}',set:{id:'synthetic-lost-${i}',notes:'Synthetic group row ${i}'}}`).join(',');
    c.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[${many}],rev:12,username:'synthetic.owner',ownerId:'synthetic-user',
      opIds:['op-12-0-cccccccccccc','op-12-1-dddddddddddd'],definitelyUnsent:true,unknownOutcome:false}));
      AUTH.session={id:'original'};globalThis.__puts=0;
      SYNC._json=(url,opts)=>{const b=JSON.parse(opts.body);
        if(url==='api/state/receipt')return Promise.resolve({ok:true,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}});
        if(url==='api/state'){__puts++;throw Error('Synthetic response loss');}
        throw Error('unexpected '+url);};`);
    const result=await c.run('SYNC.resendHeldWork()');
    assert.equal(result.ok,false);assert.equal(result.reason,'send_unavailable');
    assert.equal(c.run('__puts'),1,'only the first group was attempted');
    assert.equal(c.run('SYNC.loadOutbox().definitelyUnsent'),false,'the copy is marked uncertain before sending');
    assert.equal(c.run('SYNC.loadOutbox().unknownOutcome'),true);
    assert.equal(c.run('SYNC.loadOutbox().patches.length'),1300);
    // A later automatic retry cannot prove non-application and must not resend.
    assert.equal((await c.run('SYNC.resendHeldWork()')).reason,'receipt_window');
    assert.equal(c.run('__puts'),1);
  }
  // A heartbeat can rotate a token, so its response must not be installed into
  // a replacement account/scope that happens to retain the original token.
  for(const kind of ['account','user-reference','session','role','area','legacy-area','status','online','acting','scope-flag','opening']){
    const c=context();c.run(`AUTH.session={id:'original'};SYNC._json=()=>new Promise(resolve=>{globalThis.__answer=()=>resolve({ok:true,body:{ok:true,token:'old-context-rotated',expiresIn:60}});});`);
    const pending=c.run('SYNC.beat()');changeContext(c,kind);c.run('__answer()');
    assert.equal(await pending,null,kind+' cannot consume a stale heartbeat');
    assert.equal(c.run('SYNC.sessionToken'),'synthetic-token',kind+' cannot replace the current token');
  }
  // Held work made of several request groups: if the session changes after the
  // first group was accepted, no later group is sent and nothing is cleared.
  {
    const c=context();
    const many=Array.from({length:1300},(_,i)=>`{c:'visits',id:'synthetic-multi-'+${i},set:{id:'synthetic-multi-${i}',notes:'Synthetic group row ${i}'}}`).join(',');
    c.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[${many}],rev:12,username:'synthetic.owner',ownerId:'synthetic-user',
      opIds:['op-12-0-aaaaaaaaaaaa','op-12-1-bbbbbbbbbbbb'],definitelyUnsent:true,unknownOutcome:false}));
      AUTH.session={id:'original'};globalThis.__groups=[];
      SYNC._json=(url,opts)=>{const b=JSON.parse(opts.body);__groups.push(url);
        if(url==='api/state/receipt')return Promise.resolve({ok:true,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}});
        if(url==='api/state'){if(__groups.filter(x=>x==='api/state').length>1)throw Error('a later group must not be sent');
          return new Promise(resolve=>{globalThis.__answer=()=>resolve({ok:true,body:{ok:true,opId:b.opId,rev:13,rejected:[],
            results:b.patches.map((_,index)=>({index,status:'processed'}))}});});}
        throw Error('unexpected '+url);};`);
    const pending=c.run('SYNC.resendHeldWork()');
    for(let i=0;i<30&&!c.run(`typeof __answer==='function'`);i++)await new Promise(setImmediate);
    assert.equal(c.run(`typeof __answer`),'function','the first group must be in flight');
    c.run(`AUTH.session={id:'replacement'};__answer()`);
    const result=await pending;
    assert.equal(result.ok,false);assert.equal(result.reason,'changed');
    assert.equal(c.run(`__groups.filter(x=>x==='api/state').length`),1,'the second group is never sent');
    assert.equal(c.run('SYNC.loadOutbox().patches.length'),1300,'the whole multi-group copy remains');
    assert.equal(c.run('AUTH.session.id'),'replacement');
  }
  // The inactivity task is serialized and tied to the session it started for.
  {
    const c=context();
    c.run(`AUTH.session={id:'original'};globalThis.__logoutCalls=0;
      settleThenLeave=()=>new Promise(resolve=>{globalThis.__finishExpiry=resolve;});
      SYNC.logout=async()=>{__logoutCalls++;return true;};`);
    const expiry=c.run(`SESSION.expire('inactivity')`);
    assert.equal(c.run('SESSION._expiring'),true);
    await c.run(`SESSION.serverExpired('server')`);
    c.run(`AUTH.user={id:'replacement',username:'replacement'};AUTH.session={id:'new'};SYNC.storeToken('replacement-token');__finishExpiry({ok:true});`);
    await expiry;
    assert.equal(c.run('AUTH.user.id'),'replacement');
    assert.equal(c.run('SYNC.sessionToken'),'replacement-token');
    assert.equal(c.run('__logoutCalls'),0);
    assert.equal(c.run('SESSION._expiring'),false);
  }
  // A hosted logout/expiry is audited by the host, not by a fresh local row
  // that would be left behind without a token. Offline sessions still retain
  // their local expiry and logout events.
  {
    const hosted=context();hosted.run(`AUTH.session={id:'hosted-expiry'};DB.db.audit=[];SYNC.rebase();APPX.dirty=false;`);
    await hosted.run(`SESSION.expire('server')`);
    assert.equal(hosted.run(`(DB.db.audit||[]).filter(a=>a.action==='auth.logout'||a.action==='session.expired').length`),0);
    const offline=context();offline.run(`SYNC.storeToken(null);SYNC.deviceOnlyOverride=true;AUTH.online=false;
      AUTH.session={id:'offline-expiry'};DB.db.audit=[];SYNC.rebase();APPX.dirty=false;`);
    await offline.run(`SESSION.expire('inactivity')`);
    assert.equal(offline.run(`DB.db.audit.filter(a=>a.action==='session.expired').length`),1);
    assert.equal(offline.run(`DB.db.audit.filter(a=>a.action==='auth.logout').length`),1);
    assert.equal(offline.run(`JSON.parse(Store.get(DB.KEY)).audit.filter(a=>a.action==='auth.logout').length`),1);
  }
  // Reusing a username for a different stable account does not confer the
  // earlier account's page, send its known-unsent work, or expose its review.
  {
    const c=context();c.run(add+`SYNC.holdWork();SYNC.markTransitionReview();AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);
      globalThis.__puts=0;globalThis.__receipts=0;globalThis.__release=0;
      SYNC._json=async(url)=>{
        if(url==='api/auth/login')return {ok:true,status:200,body:{ok:true,token:'replacement-account',rev:12,username:'synthetic.owner',
          principal:{userId:'replacement-id',username:'synthetic.owner',roleId:'caregiver'},user:{id:'replacement-id',username:'synthetic.owner',roleId:'caregiver'}}};
        if(url==='api/auth/logout'){__release++;return {ok:true,body:{ok:true}};}
        if(url==='api/state/receipt')__receipts++;else __puts++;throw Error('must not send');};`);
    assert.equal(c.run('SYNC.loadOutbox().ownerId'),'synthetic-user');
    const original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    const blocked=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(blocked.code,'work_recovery_required');assert.equal(c.run('__puts'),0);assert.equal(c.run('__receipts'),0);
    assert.equal(c.run('__release'),1);assert.equal(c.ctx.localStorage.getItem('carelink.sync.outbox'),original);
    assert.equal(c.run(`DB.db.visits.some(v=>v.id==='synthetic-visit')`),true);
    c.run(`DB.db=DB.blank();SYNC.rebase();APPX.dirty=false;`);
    const heldOnly=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(heldOnly.ok,false);assert.equal(c.run('__receipts'),0,'a different account ID cannot even check the copy');
    assert.equal(c.ctx.localStorage.getItem('carelink.sync.outbox'),original);
  }
  // A legacy box without the author's stable ID is not relabelled or resent.
  // A server receipt for the exact content can still confirm its own actor.
  {
    const c=context();c.run(`Store.set(SYNC_OUTBOX_KEY,JSON.stringify({username:'synthetic.owner',rev:12,definitelyUnsent:true,
      patches:[{c:'visits',id:'legacy-synthetic',set:{notes:'Synthetic legacy'}}],opIds:['op-12-0-1234567890abcdef']}));
      globalThis.__puts=0;SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body||'{}');
        if(url==='api/state/receipt')return {ok:true,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
        __puts++;throw Error('must not send');};`);
    const original=c.ctx.localStorage.getItem('carelink.sync.outbox');
    assert.equal((await c.run('SYNC.resendHeldWork()')).reason,'owner_unverified');
    assert.equal((await c.run('SYNC.reviewHeldWork()')).reason,'other_account');
    assert.equal(c.run('__puts'),0);assert.equal(c.ctx.localStorage.getItem('carelink.sync.outbox'),original);
    c.run(`SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:1,rejected:0}};};`);
    assert.equal((await c.run('SYNC.resendHeldWork()')).ok,true,'an exact actor-bound receipt, not a username, confirms the legacy write');
  }
  // Reject a mismatched principal before any scoped read or recovery. When an
  // old host omits the new principal envelope, whoami must verify it instead.
  for(const mode of ['wrong-principal','old-matching','old-unavailable']){
    const c=context();c.ctx.__mode=mode;
    c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);globalThis.__reads=0;globalThis.__who=0;globalThis.__released=0;
      SYNC.pullFull=async()=>{__reads++;return true;};
      SYNC._json=async(url)=>{
        if(url==='api/auth/login')return {ok:true,status:200,body:{ok:true,token:'identity-token',rev:12,username:'synthetic.owner',
          ...(__mode==='wrong-principal'?{principal:{userId:'other-id',username:'synthetic.owner',roleId:'caregiver'}}:{}),
          user:{id:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'}}};
        if(url==='api/session/whoami'){__who++;return __mode==='old-matching'?{ok:true,body:{ok:true,session:{userId:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'}}}:{ok:false,status:503,body:{}};}
        if(url==='api/auth/logout'){__released++;return {ok:true,body:{ok:true}};}
        throw Error('unexpected request');};`);
    const r=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device')`);
    if(mode==='old-matching'){assert.equal(r.ok,true);assert.equal(c.run('__who'),1);assert.equal(c.run('__reads'),1);}
    else{assert.equal(r.code,'signin_unconfirmed',mode);assert.equal(c.run('__reads'),0);assert.equal(c.run('__released'),1);}
  }
  // A scoped snapshot cannot silently select a conflicting or duplicated row.
  for(const mode of ['wrong-id','wrong-role','duplicate']){
    const c=context();c.ctx.__mode=mode;
    c.run(`AUTH.user=null;AUTH.online=false;SYNC.storeToken(null);globalThis.__released=0;
      SYNC.pullFull=async()=>{const row={id:__mode==='wrong-id'?'other-id':'synthetic-user',username:'synthetic.owner',roleId:__mode==='wrong-role'?'chief':'caregiver'};
        DB.db.users=__mode==='duplicate'?[row,{...row}]:[row];return true;};
      SYNC._json=async(url)=>url==='api/auth/logout'?(__released++,{ok:true,body:{ok:true}}):{ok:true,body:{ok:true,token:'scoped-token',rev:12,username:'synthetic.owner',
        principal:{userId:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'},user:{id:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'}}};`);
    const r=await c.run(`SYNC.login('synthetic.owner','synthetic-password','device')`);
    assert.equal(r.code,'signin_unconfirmed',mode);assert.equal(c.run('__released'),1);assert.equal(c.run('AUTH.user'),null);
  }
  // Workspaces and legacy direct-file requests cannot use an opening token.
  {
    let network=0;
    const c=context({fetch:async()=>{network++;return {ok:true,status:200,json:async()=>({ok:true})};}});
    c.run(`SYNC.beginUnopenedLogin('opening-token');`);
    const blocked=await c.run(`SYNC._json('api/equipment-loans',{method:'POST',body:'{}'})`);
    assert.equal(blocked.body.code,'signin_in_progress');assert.equal(network,0);
    assert.equal(await c.run('SYNC.pullFull()'),false);
    assert.equal(await c.run('FILEVAULT.list()').then(x=>x.length),0);assert.equal(network,0);
  }
  // A health probe started before sign-in cannot pull with the newer opening
  // token; a failed resume verification must not start the background client.
  {
    const c=context();c.run(`AUTH.user=null;SYNC.storeToken(null);APPX.host=null;globalThis.__pulls=0;
      SYNC.pullFull=async()=>{__pulls++;return true;};
      SYNC._json=async(url)=>new Promise(resolve=>{globalThis.__finishHealth=resolve;});`);
    const start=c.run('SYNC.start()');
    c.run(`SYNC.beginUnopenedLogin('opening-during-health');__finishHealth({ok:true,body:{setup:true,rev:12}});`);
    await start;assert.equal(c.run('__pulls'),0);
    const d=context();d.run(`AUTH.user=null;AUTH.online=false;APPX.host={setup:true};sessionStorage.setItem('carelink.lastUser','synthetic.owner');
      globalThis.__pulls=0;SYNC.pullFull=async()=>{__pulls++;return true;};
      SYNC._json=async()=>({ok:false,status:503,body:{}});`);
    assert.equal(await d.run('tryResumeSession()'),false);await d.run('SYNC.start()');
    assert.equal(d.run('__pulls'),0);assert.equal(d.run('AUTH.user'),null);
    assert.equal(d.run('SYNC.sessionToken'),null,'an unverified token is release-only');
    assert.equal(d.run('SYNC.unopenedLoginPending()'),true,'failed release remains retryable');
  }
  // The typed handle can be a unique email or the singleton Chief alias.
  // Recovery must compare the credential-derived canonical identity instead.
  for(const [canonical,alias,id,role] of [
    ['synthetic.owner','owner@example.invalid','synthetic-user','caregiver'],
    ['chief.admin','system.admin','synthetic-chief','chief']
  ]){
    const c=context();Object.assign(c.ctx,{__canonical:canonical,__alias:alias,__id:id,__role:role});
    c.run(`AUTH.user={id:__id,username:__canonical,roleId:__role};SYNC.rebase();`+add+`SYNC.holdWork();SYNC.markTransitionReview();
      AUTH.user=null;AUTH.session=null;SYNC.storeToken(null);globalThis.__logins=0;globalThis.__puts=0;
      SYNC.pullFull=async()=>true;
      SYNC._json=async(url,opts={})=>{const b=JSON.parse(opts.body||'{}');
        if(url==='api/auth/login'){__logins++;return {ok:true,body:{ok:true,token:'alias-token',rev:12,username:__canonical,
          principal:{userId:__id,username:__canonical,roleId:__role},user:{id:__id,username:__canonical,roleId:__role}}};}
        if(url==='api/state/receipt')return {ok:true,body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}};
        if(url==='api/auth/logout')return {ok:true,body:{ok:true}};__puts++;throw Error('must not resend');};`);
    const offered=await c.run(`SYNC.login(__alias,'synthetic-password','device')`);
    assert.equal(offered.canResume,true);assert.equal(c.run('__logins'),0);
    const recovered=await c.run(`SYNC.login(__alias,'synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(recovered.ok,true,JSON.stringify(recovered));assert.equal(c.run('SYNC.heldOutbox()'),0);
    assert.equal(c.run('__logins'),1);assert.equal(c.run('__puts'),0);
  }
  // A password gate cannot blank the workspace while unsent page work or a
  // held copy remains. Keep both and direct the owner to change it elsewhere.
  {
    const c=context();c.run(add+`SYNC.holdWork();SYNC.markTransitionReview();AUTH.user=null;SYNC.storeToken(null);
      globalThis.__other=0;SYNC._json=async(url)=>{
        if(url==='api/auth/login')return {ok:true,body:{ok:true,token:'first-password-token',rev:12,username:'synthetic.owner',
          principal:{userId:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'},
          user:{id:'synthetic-user',username:'synthetic.owner',roleId:'caregiver'},passwordBeforeWorkspace:true,mustChange:true}};
        if(url==='api/auth/logout')return {ok:true,body:{ok:true}};__other++;throw Error('must not read or send');};`);
    const before=c.ctx.localStorage.getItem('carelink.sync.outbox');
    const r=await c.run(`SYNC.login('owner@example.invalid','synthetic-password','device',{resumeHeldWork:true})`);
    assert.equal(r.code,'password_change_with_held_work');assert.equal(c.run('__other'),0);
    assert.equal(c.ctx.localStorage.getItem('carelink.sync.outbox'),before);
    assert.equal(c.run(`DB.db.visits.some(v=>v.id==='synthetic-visit')`),true);
  }
  console.log('Sync safety client: recovery markers, principal-bound work, receipt/accounting, storage failures, tab copies, conflicting attempts and session expiry passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
