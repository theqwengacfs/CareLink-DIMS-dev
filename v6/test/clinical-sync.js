/* Real browser modules with controlled promises/timers. Synthetic data only. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
let checks=0;
const reply=(body,status=200)=>({ok:status>=200&&status<300,status,body});
/* Receipt responses must echo the exact queried operation ID. The production
   handler does so; fixtures model that contract explicitly so an unrelated
   complete receipt cannot accidentally bless a held chunk. */
const receiptReply=(url,body={},status=200)=>reply({ok:true,opId:new URL(String(url),'https://clinical.test').searchParams.get('opId'),...body},status);
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const microtasks=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function hosted(){
 const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://clinical.test',host:'clinical.test'},
  setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,clearInterval(){},
  sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}}});
 c.run(`DB.db=DB.blank();DB.db.patients=[{id:'synthetic-p1',name:'Synthetic one',countyId:'kisumu',areaId:'ombeyi',status:'approved_enrolment'},
   {id:'synthetic-p2',name:'Synthetic two',countyId:'kisumu',areaId:'ombeyi',status:'active',intake:'2026-10-01'}];
   DB.db.visits=[{id:'synthetic-v1',patientId:'synthetic-p1',notes:'Synthetic confirmed note',weight:40}];
   AUTH.user={id:'synthetic-mcm',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',areaIds:[]};
   SYNC.storeToken('synthetic-session');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;`);
 c.requests=[];c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});return reply({ok:true,rev:13,patches:[]});};
 c.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);return c;
}
async function check(name,fn){await fn();checks++;console.log('  ok  '+name);}
(async()=>{
 await check('hosted browser timers cannot impersonate a global scheduler or dirty Chief-owned settings',async()=>{
  const c=hosted();const before=c.run('JSON.stringify(DB.db.settings)');
  assert.equal(c.run('REPORTS.mondayTick()'),null);assert.equal(c.run('JSON.stringify(DB.db.settings)'),before);assert.equal(c.run('DB.db.reports.length'),0);assert.equal(c.run('SYNC.patches().length'),0);
 });
 await check('AI default reads / dock renders never mutate Chief-owned configuration or block a clinical preflight',async()=>{
  const c=hosted(),before=c.run('JSON.stringify(DB.db.settings)');
  assert.equal(c.run(`Object.hasOwn(DB.db.settings.ai,'mode')`),false,'fixture matches a hosted row without the optional default');
  assert.equal(c.run('AI.cfg().mode'),'auto');c.run(`AI.cfg().mode='offline';renderAIDock();`);
  assert.equal(c.run('JSON.stringify(DB.db.settings)'),before);assert.equal(c.run('SYNC.patches().length'),0);
  await c.run(`ACTIONS['ai-save-cfg']()`);assert.equal(c.run('JSON.stringify(DB.db.settings)'),before,'a field role cannot explicitly change shared configuration either');
  const result=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-pure-config-read')`);
  assert.equal(result.ok,true);assert.equal(c.requests.length,1);assert.equal(c.requests[0].url,'api/care/command');
 });
 await check('command reserves the preflight gap; double clicks / polls / full reads / outbox replay cannot overlap',async()=>{
  const c=hosted(),put=deferred(),post=deferred();
  c.run(`DB.db.visits.push({id:'synthetic-dirty',patientId:'synthetic-p1',notes:'Synthetic pending home visit'});APPX.dirty=true;`);
  c.ctx.__transport=(url,opts)=>{c.requests.push({url,opts});return opts?.method==='PUT'?put.promise:post.promise;};
  const first=c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-first-click')`);
  assert.equal(c.run('SYNC._clinicalBusy'),true);assert.equal(c.requests.length,1);
  const second=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-second-click')`);assert.equal(second.ok,false);
  await c.run('SYNC.tick()');assert.equal(await c.run('SYNC.pullFull()'),false);assert.equal(await c.run('SYNC.attemptOutbox()'),false);await c.run('SYNC.push()');
  assert.equal(c.requests.length,1);put.resolve(reply({ok:true,rev:13,appliedCount:1,rejected:[]}));await microtasks();
  assert.equal(c.requests.length,2);assert.equal(c.requests[1].url,'api/care/command');
  post.resolve(reply({ok:true,rev:14,patches:[]}));assert.equal((await first).ok,true);assert.equal(c.run('SYNC._clinicalBusy'),false);
 });
 await check('acknowledgement rebases only its exact rows and preserves concurrent same-row / other-row edits',async()=>{
  const c=hosted(),post=deferred();c.ctx.__transport=(url,opts)=>{c.requests.push({url,opts});return post.promise;};
  const saving=c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-same-row')`);await microtasks();
  c.run(`DB.db.patients[0].notes='Synthetic note typed during save';DB.db.patients[0].status='forged-local-status';
    DB.db.patients[1].notes='Synthetic unrelated patient note';DB.db.visits[0].notes='Synthetic home visit edit';APPX.dirty=true;`);
  post.resolve(reply({ok:true,rev:13,patches:[{c:'patients',id:'synthetic-p1',set:{id:'synthetic-p1',name:'Synthetic one',countyId:'kisumu',areaId:'ombeyi',status:'active',careCycleId:'synthetic-cycle',intake:'2026-11-22',notes:'Server note'}}]}));
  assert.equal((await saving).ok,true);assert.equal(c.run('DB.db.patients[0].status'),'active');assert.equal(c.run('DB.db.patients[0].notes'),'Synthetic note typed during save');
  assert.equal(c.run('SYNC.patches().length'),3);assert.equal(c.run('APPX.dirty'),true);assert.equal(c.run('SYNC.rev'),13);
  assert.equal(c.run(`SYNC.patches().some(p=>p.set?.status)`),false);
 });
 await check('command never clears newly held unrelated work; acknowledgements cannot bless a whole dirty collection',async()=>{
  const c=hosted(),post=deferred();c.ctx.__transport=()=>post.promise;
  const saving=c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-held-during')`);await microtasks();
  c.run(`DB.db.visits.push({id:'synthetic-held',patientId:'synthetic-p1',notes:'Synthetic held unrelated visit'});SYNC.holdWork();`);
  const before=c.ctx.localStorage.getItem('carelink.sync.outbox');
  post.resolve(reply({ok:true,rev:13,patches:[{c:'visits',id:'synthetic-v1',set:{weight:41}}]}));await saving;
  assert.equal(c.ctx.localStorage.getItem('carelink.sync.outbox'),before);assert.equal(c.run('SYNC.heldOutbox()'),1);
  assert.equal(c.run(`SYNC.patches().some(p=>p.id==='synthetic-held')`),true);assert.equal(c.run('DB.db.visits[0].weight'),41);
 });
 await check('host refusals inside HTTP200 stay unsaved and stop clinical preflight',async()=>{
  const c=hosted();c.run(`DB.db.visits[0].notes='Synthetic refused visit';APPX.dirty=true;`);
  c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});return reply({ok:true,rev:13,appliedCount:0,rejected:[{c:'visits',id:'synthetic-v1',reason:'clinical_scope_denied'}]});};
  const r=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-refused-preflight')`);
  assert.equal(r.ok,false);assert.equal(c.requests.length,1);assert.equal(c.requests[0].url,'api/state');assert.equal(c.run('SYNC.patches().length'),1);assert.equal(c.run('APPX.dirty'),true);assert.equal(c.run('SYNC._clinicalBusy'),false);
 });
 await check('a refusal pauses queued accessibility edits rather than retrying an uncertain batch',async()=>{
  const c=hosted(),first=deferred();let puts=0;
  c.run(`DB.db.settings.syntheticRefused='Synthetic settings change';DB.db.personalPrefs[AUTH.user.id]={wtheme:'harbour'};APPX.dirty=true;`);
  c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});puts++;return first.promise;};
  const saving=c.run('SYNC.push()');
  c.run(`DB.db.personalPrefs[AUTH.user.id].font='editorial';DB.db.personalPrefs[AUTH.user.id].textScale=110;`);
  const queued=c.run('SYNC.push()');first.resolve(reply({ok:true,rev:13,rejected:[{c:'settings',id:'settings',reason:'chief_configuration_required'}]}));
  await Promise.all([saving,queued]);assert.equal(puts,1,'the refused batch and later edits are not automatically resent');
  assert.equal(c.run(`SYNC.patches().filter(p=>p.c==='settings').length`),1);assert.equal(c.run(`SYNC.patches().filter(p=>p.c==='personalPrefs').length`),1);
  assert.equal(c.run(`SYNC.loadOutbox().patches.some(p=>p.c==='personalPrefs' && p.set.font==='editorial')`),true);
  assert.equal(c.run('APPX.dirty'),true);assert.match(c.run('SYNC.message'),/paused/);
 });
 await check('received first-chunk verified generic no-mutation pauses are held as definite refusals without automatic replay',async()=>{
  for(const [status,code,notice,change] of [
    [503,'state_receipts_invalid',/receipt storage needs authorized review/,`DB.db.visits[0].notes='Synthetic malformed receipt ledger';APPX.dirty=true;`],
    [503,'state_receipt_retention_capacity',/receipt retention is full/,`DB.db.visits[0].notes='Synthetic receipt capacity pause';APPX.dirty=true;`],
    [503,'state_delete_tombstones_invalid',/delete replay protection needs authorized review/,`DB.db.visits.splice(0,1);APPX.dirty=true;`],
    [503,'state_delete_tombstone_retention_capacity',/delete replay-protection retention is full/,`DB.db.visits.splice(0,1);APPX.dirty=true;`],
    [409,'rebuild_refresh_required',/hierarchy changed/,`DB.db.visits[0].notes='Synthetic stale hierarchy write';APPX.dirty=true;`],
    [413,'patch_batch_too_large',/patch batch exceeds/,`DB.db.visits[0].notes='Synthetic server limit mismatch';APPX.dirty=true;`],
  ]){
    const c=hosted();
    c.run(change);
    c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});return reply({ok:false,code,error:'Synthetic verified no-mutation pause'},status);};
    await c.run('SYNC.push()');
    assert.equal(c.requests.length,1,`${code} is received once`);
    assert.match(c.run('SYNC.message'),notice,`${code} identifies the verified no-mutation pause`);
    assert.equal(c.run('SYNC._unknownPushOutcome'),false,`${code} is not represented as a possible commit`);
    assert.equal(c.run('SYNC.transitionReviewPending()'),false,`${code} does not mark a session transition as uncertain`);
    assert.equal(c.run('SYNC.loadOutbox().unknownOutcome'),false,`${code} is retained only as definite refused work`);
    assert.equal(c.run('SYNC.patches().length'),1,`${code} leaves the local change unsent`);
    assert.equal(c.run('APPX.dirty'),true,`${code} leaves the workspace dirty`);
    assert.equal(await c.run('SYNC.attemptOutbox()'),false,`${code} has no receipt to probe`);
    assert.equal(c.requests.length,1,`${code} spends no confirmation request`);
    await c.run('SYNC.push()');
    assert.equal(c.requests.length,1,`${code} does not automatically replay retained refused work`);
    assert.match(c.run('SYNC.message'),/definitely refused.*not automatically resent/);
    assert.equal(await c.run('SYNC.retryNow()'),false,`${code} retry control preserves the no-replay pause`);
    assert.equal(c.requests.length,1,`${code} retry control sends nothing`);
  }
 });
 await check('generic no-mutation handling remains fail-closed for a wrong status, unrecognised code, or later chunk',async()=>{
  for(const [status,code] of [
    [503,'synthetic_other_capacity'],
    [500,'state_receipt_retention_capacity'],
    [503,'rebuild_refresh_required'],
    [409,'state_receipt_retention_capacity'],
    [413,'state_receipt_retention_capacity'],
  ]){
    const c=hosted();
    c.run(`DB.db.visits[0].notes='Synthetic unrecognised capacity response';APPX.dirty=true;`);
    c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});return reply({ok:false,code,error:'Synthetic non-allow-listed response'},status);};
    await c.run('SYNC.push()');
    assert.equal(c.requests.length,1,`${status}/${code} reaches the generic handler once`);
    assert.equal(c.run('SYNC._unknownPushOutcome'),true,`${status}/${code} stays a possible commit`);
    assert.equal(c.run('SYNC.transitionReviewPending()'),true,`${status}/${code} still requires transition review`);
    assert.equal(c.run('SYNC.loadOutbox().unknownOutcome'),true,`${status}/${code} is held for receipt-only confirmation`);
  }
  const later=hosted();let puts=0;
  later.run(`for(let i=0;i<1201;i++)DB.db.visits.push({id:'synthetic-capacity-later-'+i,patientId:'synthetic-p1',notes:'Synthetic later capacity '+i});APPX.dirty=true;`);
  later.ctx.__transport=async(url,opts)=>{
    later.requests.push({url,opts});
    if(opts && opts.method==='PUT' && ++puts===1)return reply({ok:true,rev:13,appliedCount:1200,rejected:[]});
    return reply({ok:false,code:'state_receipt_retention_capacity',error:'Synthetic later capacity pause'},503);
  };
  await later.run('SYNC.push()');
  assert.equal(puts,2,'the synthetic later-chunk case reaches the second chunk');
  assert.equal(later.run('SYNC._unknownPushOutcome'),true,'a later capacity pause cannot forget that an earlier chunk may have committed');
  assert.equal(later.run('SYNC.transitionReviewPending()'),true,'a later capacity pause retains transition review');
  assert.equal(later.run('SYNC.loadOutbox().unknownOutcome'),true,'a later capacity pause stays receipt-confirmation-only');
  assert.match(later.run('SYNC.message'),/Earlier chunks may already have reached/);
 });
 await check('full refresh waits for an already-started ordinary save instead of failing first-login reconciliation',async()=>{
  const c=hosted(),put=deferred();c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});return put.promise;};
  c.run(`DB.db.visits[0].notes='Synthetic just-saved note';`);const saving=c.run('SYNC.push()');
  const refreshing=c.run(`SYNC.pullFull({inlineState:{db:DB.db,rev:13}})`);await microtasks();assert.equal(c.run('SYNC._inflight'),true);
  put.resolve(reply({ok:true,rev:13,appliedCount:1,rejected:[]}));await saving;assert.equal(await refreshing,true);assert.equal(c.run('DB.db.visits[0].notes'),'Synthetic just-saved note');
 });
 await check('held work blocks office decisions without changing the outbox or issuing network requests',async()=>{
  const c=hosted();c.run(`DB.db.visits[0].notes='Synthetic already held';SYNC.holdWork();`);const before=c.ctx.localStorage.getItem('carelink.sync.outbox');
  const r=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-held-preflight')`);
  assert.equal(r.ok,false);assert.equal(c.requests.length,0);assert.equal(c.ctx.localStorage.getItem('carelink.sync.outbox'),before);assert.equal(c.run('SYNC._clinicalBusy'),false);
 });
 await check('unreadable legacy work and failed retention block office decisions and admin refresh',async()=>{
  for(const mode of ['malformed','denied','failed-retention']){
   const c=hosted(),storage=c.ctx.localStorage,raw='{synthetic malformed box';
   if(mode==='malformed')storage.setItem('carelink.sync.outbox',raw);
   if(mode==='denied'){const get=storage.getItem;storage.getItem=(key)=>{if(key==='carelink.sync.outbox')throw Error('synthetic read denied');return get(key);};}
   if(mode==='failed-retention')c.run('SYNC._outboxStorageFailed=true');
   const r=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-unreadable-preflight')`);
   assert.equal(r.ok,false);assert.match(r.msg,/unconfirmed|cannot be checked/);assert.equal(c.requests.length,0);assert.equal(c.run('SYNC._clinicalBusy'),false);
   c.run(`SYNC.pullFull=async()=>{__refreshCalls++;return true};`);c.ctx.__refreshCalls=0;
   await c.run(`ENTRY_ADMIN.refreshAfterWrite({rev:13})`);assert.equal(c.ctx.__refreshCalls,0);
   if(mode==='malformed')assert.equal(storage.getItem('carelink.sync.outbox'),raw);
  }
 });
 await check('a legacy read failure during preflight stops the subsequent office command',async()=>{
  const c=hosted(),put=deferred();c.run(`DB.db.visits[0].notes='Synthetic pending work';APPX.dirty=true;`);
  c.ctx.__transport=(url,opts)=>{c.requests.push({url,opts});return put.promise;};
  const result=c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-read-failure-during')`);
  assert.equal(c.requests.length,1);const storage=c.ctx.localStorage,get=storage.getItem;
  storage.getItem=(key)=>{if(key==='carelink.sync.outbox')throw Error('synthetic denied');return get(key);};
  put.resolve(reply({ok:true,rev:13,rejected:[]}));
  const r=await result;assert.equal(r.ok,false);assert.equal(c.requests.length,1);assert.equal(c.run('SYNC._clinicalBusy'),false);
 });
 await check('response-loss retry uses the same request ID; receipt-only replay does not skip the missing decision',async()=>{
  const c=hosted();let attempts=0;c.ctx.__transport=async(url,opts)=>{
   c.requests.push({url,opts});if(url==='api/care/command'){attempts++;if(attempts===1)throw Error('Synthetic response loss after commit');return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});}
   return reply({ok:true,rev:13,patches:[{c:'patients',id:'synthetic-p1',set:{status:'active',careCycleId:'synthetic-committed-cycle'}},{c:'careCycles',id:'synthetic-committed-cycle',set:{patientId:'synthetic-p1',status:'active'}}]});
  };
  assert.equal((await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-response-loss')`)).ok,false);
  assert.equal(c.run('DB.db.patients[0].status'),'approved_enrolment');
  const again=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-response-loss')`);assert.equal(again.duplicate,true);assert.equal(c.run('SYNC.rev'),12);
  assert.equal(JSON.parse(c.requests[0].opts.body).requestId,JSON.parse(c.requests[1].opts.body).requestId);
  await c.run('SYNC.tick()');assert.equal(c.requests[2].url,'api/state?since=12');assert.equal(c.run('DB.db.patients[0].careCycleId'),'synthetic-committed-cycle');assert.equal(c.run('SYNC.rev'),13);
 });
 await check('clinical uncertainty blocks new actions and retries the exact original serialized request',async()=>{
  const c=hosted();let attempt=0;
  c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});if(++attempt===1)throw Error('Synthetic lost response');
   if(attempt===2)return reply({ok:false,code:'clinical_version_conflict'},409);
   return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});};
  const first=await c.run(`CARE_REVIEW.command('monday_draw',{patientId:'synthetic-p1',week:'2026-11-23'},'synthetic-draw-id')`);
  assert.equal(first.code,'clinical_unconfirmed');assert.equal(c.run('CARE_REVIEW.clinicalPending()'),true);
  assert.equal(c.run('SYNC.transitionWorkAtRisk()'),true);assert.match(c.run('CARE_REVIEW.clinicalRetryNotice()'),/care-retry-command/);
  assert.equal((await c.run(`CARE_REVIEW.command('monday_draw',{patientId:'synthetic-p1',week:'2026-11-30'},'other-id')`)).code,'clinical_pending');
  assert.equal((await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'other-id')`)).code,'clinical_pending');assert.equal(c.requests.length,1);
  assert.equal((await c.run('CARE_REVIEW.retryClinical()')).code,'clinical_unconfirmed');
  const r=await c.run('CARE_REVIEW.retryClinical()');assert.equal(r.duplicate,true);assert.equal(c.run('SYNC.pendingRemote'),true);
  assert.equal(c.requests[0].opts.body,c.requests[1].opts.body);assert.equal(c.requests[1].opts.body,c.requests[2].opts.body);
  assert.equal(c.run('CARE_REVIEW.clinicalPending()'),false);
 });
 await check('clinical malformed success retains the slot; definitive first refusal releases it',async()=>{
  const c=hosted();let attempt=0;c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});
   if(++attempt===1)return reply({ok:false,code:'clinical_scope_denied'},403);
   if(attempt===2)return reply({ok:true,rev:13});return reply({ok:true,rev:13,patches:[]});};
  assert.equal((await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-first')`)).code,'clinical_scope_denied');
  assert.equal(c.run('CARE_REVIEW.clinicalPending()'),false);
  assert.equal((await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-second')`)).code,'command_response_incomplete');
  assert.equal(c.run('CARE_REVIEW.clinicalPending()'),true);assert.equal((await c.run('CARE_REVIEW.retryClinical()')).ok,true);
  assert.equal(c.requests[1].opts.body,c.requests[2].opts.body);
 });
 await check('pending clinical request cannot cross a session, scope or offline preview boundary',async()=>{
  const c=hosted();c.run(`AUTH.session={id:'original'};globalThis.__clinicalOriginal=AUTH.session;`);
  c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});throw Error('Synthetic loss');};
  await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-private')`);
  c.run(`AUTH.session={id:'replacement'};`);assert.equal(c.run('CARE_REVIEW.clinicalCanRetry()'),false);
  assert.equal((await c.run('CARE_REVIEW.retryClinical()')).ok,false);
  c.run(`AUTH.session=__clinicalOriginal;AUTH.user.countyId='homabay';`);assert.equal(c.run('CARE_REVIEW.clinicalCanRetry()'),false);
  c.run(`SYNC.storeToken(null);DB.db.meta.label='synthetic';DB.db.patients=[];`);
  assert.equal((await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'another')`)).code,'clinical_pending');
  assert.equal((await c.run(`CARE_REVIEW.localCommand(AUTH.user,'enrol_fresh',{patientId:'synthetic-p1'})`)).code,'clinical_pending');
  assert.equal(c.requests.length,1);
 });
 await check('clinical payload is snapshotted before asynchronous preflight',async()=>{
  const c=hosted(),put=deferred(),post=deferred();
  c.run(`DB.db.visits.push({id:'synthetic-dirty-clinical'});APPX.dirty=true;globalThis.__clinicalPayload={patientId:'synthetic-p1',note:'Synthetic initial'};`);
  c.ctx.__transport=(url,opts)=>{c.requests.push({url,opts});return opts?.method==='PUT'?put.promise:post.promise;};
  const action=c.run(`CARE_REVIEW.command('enrol_fresh',__clinicalPayload,'synthetic-captured')`);
  c.run(`__clinicalPayload.note='Synthetic changed';`);put.resolve(reply({ok:true,rev:13,rejected:[]}));await microtasks();
  assert.equal(JSON.parse(c.requests[1].opts.body).payload.note,'Synthetic initial');post.reject(Error('Synthetic lost'));await action;
  assert.equal((await c.run(`CARE_REVIEW.command('enrol_fresh',__clinicalPayload,'new')`)).code,'clinical_pending');
 });
 await check('intervening revisions are polled rather than skipped after a successful command',async()=>{
  const c=hosted();c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});return url==='api/care/command'?reply({ok:true,rev:14,patches:[{c:'patients',id:'synthetic-p1',set:{status:'active'}}]}):reply({ok:true,rev:14,patches:[{c:'patients',id:'synthetic-p2',set:{notes:'Synthetic other device decision'}},{c:'patients',id:'synthetic-p1',set:{status:'active'}}]});};
  await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-revision-gap')`);assert.equal(c.run('SYNC.rev'),12);
  await c.run('SYNC.tick()');assert.equal(c.requests[1].url,'api/state?since=12');assert.equal(c.run('DB.db.patients[1].notes'),'Synthetic other device decision');
 });
 await check('devotion lost response retains an exact request across new clicks and later refusals',async()=>{
  const c=hosted();let attempt=0;c.ctx.__transport=async(url,opts)=>{
   c.requests.push({url,opts});attempt++;
   if(attempt===1)throw Error('Synthetic response lost');
   if(attempt===2)return reply({ok:false,code:'devotion_conflict',error:'Synthetic conflict'},409);
   return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});
  };
  const first=await c.run(`CARE_REVIEW.command('share',{countyId:'kisumu',date:'2026-11-23',version:1},'synthetic-first-id','devotion')`);
  assert.equal(first.code,'devotion_unconfirmed');assert.equal(c.run('CARE_REVIEW.devotionPending()'),true);
  const different=await c.run(`CARE_REVIEW.command('share',{countyId:'kisumu',date:'2026-11-23',version:2},'synthetic-new-id','devotion')`);
  assert.equal(different.code,'devotion_pending');assert.equal(c.requests.length,1);
  const another=await c.run(`CARE_REVIEW.command('generate',{countyId:'kisumu',year:2026},'synthetic-new-id','devotion')`);
  assert.equal(another.code,'devotion_pending');assert.equal(c.requests.length,1);
  const refused=await c.run(`CARE_REVIEW.command('share',{countyId:'kisumu',date:'2026-11-23',version:1},'synthetic-new-id','devotion')`);
  assert.equal(refused.code,'devotion_unconfirmed');assert.equal(c.run('CARE_REVIEW.devotionPending()'),true);
  const last=await c.run('CARE_REVIEW.retryDevotion()');assert.equal(last.duplicate,true);assert.match(last.msg,/Refresh/);
  assert.equal(c.run('CARE_REVIEW.devotionPending()'),false);assert.equal(c.run('SYNC.pendingRemote'),true);
  assert.equal(c.requests.length,3);assert.equal(c.requests[0].opts.body,c.requests[1].opts.body);assert.equal(c.requests[1].opts.body,c.requests[2].opts.body);
  assert.equal(JSON.parse(c.requests[2].opts.body).requestId,'synthetic-first-id');
 });
 await check('Share click retry reuses the original ID and a receipt-only replay asks for refresh',async()=>{
  const c=hosted();let attempt=0;
  c.run(`globalThis.__toasts=[];toast=(...args)=>__toasts.push(args);render=()=>{};`);
  c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});if(++attempt===1)throw Error('Synthetic lost share');
   return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});};
  await c.run(`ACTIONS['devotion-share']({county:'kisumu',date:'2026-11-23',version:'1'})`);
  assert.equal(c.run('__toasts[0][0]'),'Share not confirmed');
  assert.match(c.run('MONDAY_PROC.devotionRetryNotice()'),/data-act="devotion-retry"/);
  await c.run(`ACTIONS['devotion-share']({county:'kisumu',date:'2026-11-23',version:'1'})`);
  assert.equal(c.requests[0].opts.body,c.requests[1].opts.body);assert.equal(c.run('__toasts[1][0]'),'Earlier action recognized');
  assert.match(c.run('__toasts[1][1]'),/Refresh/);assert.equal(c.run('CARE_REVIEW.devotionPending()'),false);
 });
 await check('definitive initial devotion refusal releases the slot, while malformed success retains it',async()=>{
  const c=hosted();let attempt=0;c.ctx.__transport=async(url,opts)=>{
   c.requests.push({url,opts});attempt++;
   if(attempt===1)return reply({ok:false,code:'devotion_policy_denied',error:'Synthetic refusal'},400);
   if(attempt===2)return reply({ok:true,rev:13});
   return reply({ok:true,rev:13,patches:[]});
  };
  const first=await c.run(`CARE_REVIEW.command('save',{countyId:'kisumu',date:'2026-11-23',version:0},'synthetic-refusal-id','devotion')`);
  assert.equal(first.code,'devotion_policy_denied');assert.equal(c.run('CARE_REVIEW.devotionPending()'),false);
  const next=await c.run(`CARE_REVIEW.command('save',{countyId:'kisumu',date:'2026-11-23',version:0},'synthetic-malformed-id','devotion')`);
  assert.equal(next.code,'command_response_incomplete');assert.equal(c.run('CARE_REVIEW.devotionPending()'),true);
  assert.equal((await c.run(`CARE_REVIEW.command('save',{countyId:'kisumu',date:'2026-11-23',version:0,reference:'changed'},'synthetic-altered-id','devotion')`)).code,'devotion_pending');
  assert.equal(c.requests.length,2);assert.equal((await c.run('CARE_REVIEW.retryDevotion()')).ok,true);
  assert.equal(c.requests[1].opts.body,c.requests[2].opts.body);assert.equal(c.run('CARE_REVIEW.devotionPending()'),false);
 });
 await check('unrecognized HTTP refusals remain uncertain rather than proving no commit',async()=>{
  const c=hosted();c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});return reply({ok:false,code:'http_400',error:'Synthetic gateway refusal'},400);};
  const result=await c.run(`CARE_REVIEW.command('share',{countyId:'kisumu',date:'2026-11-23',version:1},'synthetic-proxy-id','devotion')`);
  assert.equal(result.code,'devotion_unconfirmed');assert.equal(c.run('CARE_REVIEW.devotionPending()'),true);
  const again=await c.run(`CARE_REVIEW.command('generate',{countyId:'kisumu',year:2026},'synthetic-other','devotion')`);
  assert.equal(again.code,'devotion_pending');assert.equal(c.requests.length,1);
 });
 await check('pending devotion payload is isolated from switched sessions and changed scopes',async()=>{
  const c=hosted();c.run(`AUTH.session={id:'original'};globalThis.__originalSession=AUTH.session;`);
  c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});throw Error('Synthetic lost response');};
  await c.run(`CARE_REVIEW.command('monday_minutes',{countyId:'kisumu',week:'2026-11-23',version:0,customNotes:'Synthetic private'},'synthetic-private-id','devotion')`);
  c.run(`AUTH.session={id:'replacement'};`);assert.equal(c.run('CARE_REVIEW.devotionCanRetry()'),false);
  assert.equal((await c.run('CARE_REVIEW.retryDevotion()')).ok,false);
  assert.equal((await c.run(`CARE_REVIEW.command('monday_minutes',{countyId:'kisumu',week:'2026-11-23',version:0,customNotes:'Synthetic private'},'synthetic-new-session','devotion')`)).code,'devotion_pending');
  assert.equal(c.requests.length,1);
  c.run(`AUTH.session=__originalSession;AUTH.user.countyId='homabay';`);assert.equal(c.run('CARE_REVIEW.devotionCanRetry()'),false);
  c.run(`SYNC.storeToken(null);DB.db.meta.synthetic=true;DB.db.meta.label='synthetic';DB.db.patients=[];`);
  assert.equal((await c.run(`CARE_REVIEW.command('monday_minutes',{countyId:'kisumu',week:'2026-11-23',version:0},'synthetic-offline','devotion')`)).code,'devotion_pending');
  assert.equal(c.requests.length,1);
 });
 await check('devotion payload is captured before an asynchronous preflight',async()=>{
  const c=hosted(),put=deferred(),post=deferred();
  c.run(`DB.db.visits.push({id:'synthetic-dirty-devotion'});APPX.dirty=true;globalThis.__devotionPayload={countyId:'kisumu',week:'2026-11-23',version:0,customNotes:'Synthetic first'};`);
  c.ctx.__transport=(url,opts)=>{c.requests.push({url,opts});return opts?.method==='PUT'?put.promise:post.promise;};
  const action=c.run(`CARE_REVIEW.command('monday_minutes',__devotionPayload,'synthetic-captured-devotion','devotion')`);
  c.run(`__devotionPayload.customNotes='Synthetic changed while preflight was pending';`);put.resolve(reply({ok:true,rev:13,rejected:[]}));await microtasks();
  assert.equal(c.requests.length,2);assert.equal(JSON.parse(c.requests[1].opts.body).payload.customNotes,'Synthetic first');
  post.reject(Error('Synthetic lost response'));assert.equal((await action).code,'devotion_unconfirmed');
  assert.equal((await c.run(`CARE_REVIEW.command('monday_minutes',__devotionPayload,'another-id','devotion')`)).code,'devotion_pending');assert.equal(c.requests.length,2);
 });
 await check('an incomplete or malformed success response never mutates state or reports confirmation',async()=>{
  const bodies=[{}, {ok:false,rev:13,patches:[]},{ok:true,rev:13}, {ok:true,rev:0,patches:[]},
   {ok:true,rev:13,duplicate:true,patches:[]},
   {ok:true,rev:13,patches:[{c:'patients',id:'synthetic-p1',set:{status:'active'}},{c:'patients',id:'bad',del:true}]},
   {ok:true,rev:13,patches:[{c:'patients',id:'synthetic-p1',set:{status:'active'}},{c:'patients',id:'synthetic-p1',set:{status:'discharged'}}]},
   {ok:true,rev:13,patches:[{c:'__proto__',id:'bad',set:{polluted:true}}]}];
  for(const body of bodies){
   const c=hosted();c.ctx.__transport=async()=>reply(body);const before=c.run('JSON.stringify(DB.db)'),shadow=c.run('JSON.stringify(SYNC._shadow)');
   const result=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-bad-response')`);
   assert.equal(result.ok,false);assert.equal(result.code,'command_response_incomplete');assert.match(result.msg,/may already have been applied/);
   assert.equal(c.run('JSON.stringify(DB.db)'),before);assert.equal(c.run('JSON.stringify(SYNC._shadow)'),shadow);assert.equal(c.run('SYNC.rev'),12);
  }
 });
 await check('a session change during preflight prevents the clinical action being sent',async()=>{
  const c=hosted(),put=deferred();
  c.run(`DB.db.visits.push({id:'synthetic-preflight'});APPX.dirty=true;`);
  c.ctx.__transport=(url,opts)=>{c.requests.push({url,opts});return put.promise;};
  const command=c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-preflight-switch')`);
  c.run(`SYNC.storeToken('new-session');AUTH.user={id:'new-user',username:'new.user'};AUTH.session={};`);
  put.resolve(reply({ok:true,rev:13,rejected:[]}));const result=await command;
  assert.equal(result.ok,false);assert.equal(result.code,'session_changed');assert.equal(c.requests.length,1);
  assert.equal(c.requests[0].url,'api/state');assert.equal(c.run('SYNC._clinicalBusy'),false);
 });
 for(const kind of ['clinical','devotion'])for(const failure of [false,true]){
  await check(`${kind} ${failure?'failed':'successful'} response after session switch never updates the new workspace`,async()=>{
   const c=hosted(),post=deferred();c.ctx.__transport=(url,opts)=>{c.requests.push({url,opts});return post.promise;};
   c.run(`AUTH.session={id:'old-session'};globalThis.__persistCount=0;DB.persistState=()=>{__persistCount++;};`);
   const command=c.run(`CARE_REVIEW.command('synthetic_action',{patientId:'synthetic-p1'},'synthetic-command-switch',${JSON.stringify(kind)})`);await microtasks();
   assert.equal(c.requests.length,1);
   c.run(`SYNC.storeToken('new-token');AUTH.user={id:'new-user',username:'new.user'};AUTH.session={id:'new-session'};
     DB.db=DB.blank();DB.db.patients=[{id:'new-patient',notes:'Synthetic new workspace'}];SYNC.rev=21;SYNC.rebase();APPX.dirty=false;`);
   const before=c.run('JSON.stringify(DB.db)'),shadow=c.run('JSON.stringify(SYNC._shadow)');
   if(failure)post.reject(Error('Synthetic response loss'));else post.resolve(reply({ok:true,rev:13,patches:[{c:'patients',id:'synthetic-p1',set:{status:'active'}}]}));
   const result=await command;
   assert.equal(result.ok,false);assert.equal(result.code,'session_changed');assert.match(result.msg,/may have completed/);
   assert.equal(c.run('JSON.stringify(DB.db)'),before);assert.equal(c.run('JSON.stringify(SYNC._shadow)'),shadow);
   assert.equal(c.run('SYNC.rev'),21);assert.equal(c.run('__persistCount'),0);
   assert.equal(c.run('SYNC._transitionWorkPending'),true);assert.equal(c.run('SYNC._clinicalBusy'),false);
  });
 }
 await check('a replacement session for the same account cannot consume an earlier command response',async()=>{
  const c=hosted(),post=deferred();c.ctx.__transport=()=>post.promise;
  c.run(`AUTH.session={id:'first'};`);const action=c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-same-account')`);await microtasks();
  c.run(`AUTH.session={id:'second'};`);post.resolve(reply({ok:true,rev:13,patches:[{c:'patients',id:'synthetic-p1',set:{status:'active'}}]}));
  const result=await action;assert.equal(result.code,'session_changed');assert.equal(c.run(`DB.db.patients[0].status`),'approved_enrolment');
  assert.equal(c.run('SYNC.rev'),12);assert.equal(c.run('SYNC._transitionWorkPending'),true);
 });
 await check('delta patch and partial transports preserve unrelated edits and local deletions in touched collections',async()=>{
  const c=hosted();c.run(`DB.db.visits.push({id:'synthetic-v2',notes:'Synthetic newly typed visit'});DB.db.visits[0].notes='Synthetic local edited note';
    SYNC.applyPatchList([{c:'visits',id:'synthetic-v1',set:{weight:42}},{c:'patients',id:'synthetic-p2',set:{notes:null}}]);`);
  assert.equal(c.run('DB.db.visits[0].notes'),'Synthetic local edited note');assert.equal(c.run('DB.db.visits[0].weight'),42);assert.equal(c.run('SYNC.patches().length'),2);
  c.run(`DB.db.visits=DB.db.visits.filter(v=>v.id!=='synthetic-v1');SYNC.applyDelta({collections:{visits:[{id:'synthetic-v1',weight:43}]}});`);
  assert.equal(c.run(`DB.db.visits.some(v=>v.id==='synthetic-v1')`),false);assert.equal(c.run(`SYNC.patches().some(p=>p.id==='synthetic-v1'&&p.del)`),true);assert.equal(c.run(`SYNC.patches().some(p=>p.id==='synthetic-v2')`),true);
 });
 await check('clinical-owned records and cycle-rollover fields always remain server authoritative',async()=>{
  const c=hosted();c.run(`DB.db.careReviews=[{id:'synthetic-review',status:'draft',version:1}];DB.db.patients[0].clinical={chiefComplaints:'Synthetic old cycle complaint'};SYNC.rebase();
    DB.db.careReviews[0].status='forged-authorized';DB.db.patients[0].clinical={chiefComplaints:'Synthetic stale-cycle edit'};
    SYNC.applyCommandPatches([{c:'careReviews',id:'synthetic-review',set:{status:'submitted',version:2}},
      {c:'patients',id:'synthetic-p1',set:{careCycleId:'synthetic-next-cycle',clinical:{chiefComplaints:'Synthetic actual new-cycle complaint'}}}]);`);
  assert.equal(c.run('DB.db.careReviews[0].status'),'submitted');assert.equal(c.run('DB.db.patients[0].clinical.chiefComplaints'),'Synthetic actual new-cycle complaint');assert.equal(c.run('SYNC.patches().length'),0);
 });
 await check('new held work is bound to an immutable account identity',async()=>{
  const c=hosted();let calls=0;
  c.run(`DB.db.visits[0].notes='Synthetic identity-bound held edit';APPX.dirty=true;SYNC._unknownPushOutcome=true;SYNC.holdWork();`);
  assert.equal(c.run(`SYNC.loadOutbox().userId`),'synthetic-mcm','a newly held box records the authenticated account id');
  c.ctx.__transport=async()=>{calls++;return receiptReply('api/state/receipt?opId=op-12-0-0011223344556677',{known:true,applied:1,rejected:0});};
  c.run(`SYNC._json=(url,opts)=>__transport(url,opts);AUTH.user={id:'synthetic-reassigned-account',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',areaIds:[]};`);
  assert.equal(await c.run('SYNC.attemptOutbox()'),false,'a reused username cannot consume another account’s held work');
  assert.equal(calls,0,'a differently identified account does not probe receipt identifiers');
  assert.equal(c.run(`Store.get('carelink.sync.outbox')!==null`),true,'the identity-bound held box remains intact');

  /* The same identity rule must govern a later hold as well as receipt lookup.
     Give the new account the exact prior diff so the old name-only check would
     otherwise accept it as a safe replacement. */
  const replacement=hosted();
  replacement.run(`DB.db.visits[0].notes='Synthetic matching retained edit';APPX.dirty=true;
    Store.set('carelink.sync.outbox',JSON.stringify({patches:SYNC.patches(),username:'mcm.kisumu',userId:'synthetic-prior-account',opIds:['op-12-0-0011223344556677'],unknownOutcome:true}));
    AUTH.user={id:'synthetic-reassigned-account',username:'mcm.kisumu',roleId:'mcm',countyId:'kisumu',areaIds:[]};`);
  const priorBytes=replacement.ctx.localStorage.getItem('carelink.sync.outbox');
  assert.equal(replacement.run('SYNC.holdWork()'),1,'a different account detects the existing held box');
  assert.equal(replacement.ctx.localStorage.getItem('carelink.sync.outbox'),priorBytes,'a reused username cannot replace another account’s matching held work');
  assert.equal(replacement.run('SYNC._outboxBlocked'),true,'the replacement attempt stays visibly blocked');

  const malformed=hosted();let malformedCalls=0;
  malformed.ctx.__transport=async()=>{malformedCalls++;return receiptReply('api/state/receipt?opId=op-12-0-0011223344556677',{known:true,applied:1,rejected:0});};
  malformed.run(`SYNC._json=(url,opts)=>__transport(url,opts);Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-malformed-owner',set:{id:'synthetic-malformed-owner'}}],username:'mcm.kisumu',userId:'',opIds:['op-12-0-0011223344556677'],unknownOutcome:true}));`);
  assert.equal(await malformed.run('SYNC.attemptOutbox()'),false,'a malformed immutable binding does not fall back to its mutable username');
  assert.equal(malformedCalls,0,'a malformed bound box spends no receipt request');
  assert.equal(malformed.run(`Store.get('carelink.sync.outbox')!==null`),true,'the malformed bound box is retained for review');
 });
 await check('held work is confirmed or escalated, never resent',async()=>{
  /* A box whose chunks all have server receipts is a duplicate of work already
     applied. It can be cleared on that evidence alone - and clearing it matters,
     because leaving it blocks later edits from being retained. */
  const c=hosted(),seen=[];
  c.ctx.__transport=async(url,opts)=>{seen.push({url,method:opts&&opts.method});return receiptReply(url,{known:true,applied:1,rejected:0});};
  c.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
  c.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-one',set:{id:'synthetic-held-one'}}],username:'mcm.kisumu',opIds:['op-12-0-aabbccddeeff0011'],unknownOutcome:true}));`);
  assert.equal(await c.run('SYNC.attemptOutbox()'),true,"a confirmed box is cleared");
  assert.equal(c.run(`Store.get('carelink.sync.outbox')===null`),true,'the confirmed duplicate is removed');
  assert.ok(seen.length>0 && seen.every(r=>r.method!=='PUT'||r.method===undefined),'confirmation never writes');
  assert.equal(seen.some(r=>r.method==='PUT'),false,'a confirmed box is not resent');

  /* The receipt endpoint must echo the requested identifier. A complete receipt
     for a different operation cannot establish this legacy box as a duplicate. */
  const mismatched=hosted();let mismatchedCalls=0;
  mismatched.ctx.__transport=async(url)=>{mismatchedCalls++;return receiptReply(url,{opId:'op-12-0-differentreceipt',known:true,applied:1,rejected:0});};
  mismatched.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
  mismatched.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-mismatched-receipt',set:{id:'synthetic-held-mismatched-receipt'}}],username:'mcm.kisumu',opIds:['op-12-0-0011223344556677'],unknownOutcome:true}));`);
  assert.equal(await mismatched.run('SYNC.attemptOutbox()'),false,'a mismatched receipt ID cannot clear held work');
  assert.equal(mismatchedCalls,1,'the mismatched receipt is observed but not trusted');
  assert.equal(mismatched.run(`Store.get('carelink.sync.outbox')!==null`),true,'a mismatched receipt leaves the exact held box in place');
  assert.match(mismatched.run('SYNC.message'),/could not be checked/);

  /* One unconfirmed chunk is enough to keep the whole box: a partial clear would
     drop work that may never have landed. The two IDs must describe the natural
     1,200-row chunk split; a malformed ID list is not evidence for a clear. */
  const c2=hosted();
  c2.ctx.__transport=async(url)=>receiptReply(url,url.includes('aaaa')
    ? {known:true,applied:1200,rejected:0}
    : {known:false});
  c2.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
  c2.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:Array.from({length:1201},(_,i)=>({c:'visits',id:'synthetic-held-two-'+i,set:{id:'synthetic-held-two-'+i}})),username:'mcm.kisumu',opIds:['op-12-0-aaaaaaaaaaaa','op-12-0-bbbbbbbbbbbb'],unknownOutcome:true}));`);
  assert.equal(await c2.run('SYNC.attemptOutbox()'),false,'a partly confirmed box is kept');
  assert.equal(c2.run(`Store.get('carelink.sync.outbox')!==null`),true,'the unconfirmed chunk is not discarded');
  assert.match(c2.run('SYNC.message'),/unconfirmed/);

  const malformedIds=hosted();let malformedIdCalls=0;
  malformedIds.ctx.__transport=async()=>{malformedIdCalls++;return reply({ok:true,known:true,applied:1,rejected:0});};
  malformedIds.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
  malformedIds.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-invalid-id',set:{id:'synthetic-held-invalid-id'}}],username:'mcm.kisumu',opIds:['op-12-0-1020304050607080','not a valid operation id'],unknownOutcome:true}));`);
  assert.equal(await malformedIds.run('SYNC.attemptOutbox()'),false,'a malformed operation-ID list cannot prove a box complete');
  assert.equal(malformedIdCalls,0,'an invalid operation-ID list is retained without receipt probing');
  assert.equal(malformedIds.run(`Store.get('carelink.sync.outbox')!==null`),true,'a malformed operation-ID list is not discarded');

  /* A receipt proves arrival, not full acceptance. A rejected/partial chunk
     must be kept because this compact ledger intentionally stores no per-row
     receipt data with which the client could safely remove just one patch. */
  const partial=hosted();let partialCalls=0;
  partial.ctx.__transport=async(url)=>{partialCalls++;return receiptReply(url,{known:true,applied:0,rejected:1});};
  partial.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
  partial.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-partial',set:{id:'synthetic-held-partial'}}],username:'mcm.kisumu',opIds:['op-12-0-445566778899aabb'],unknownOutcome:true}));`);
  assert.equal(await partial.run('SYNC.attemptOutbox()'),false,'a receipt with rejected work is retained for review');
  assert.equal(partialCalls,1,'a rejected receipt is checked once and never replayed');
  assert.equal(partial.run(`Store.get('carelink.sync.outbox')!==null`),true,'a known partial outcome is not discarded');
  assert.match(partial.run('SYNC.message'),/incomplete or refused patch accounting/);

  /* Treat a structurally contradictory receipt as incomplete too. This isolates
     the zero-refusal requirement from the applied-count requirement, and avoids
     blessing a malformed/tampered ledger row that claims a full apply as well
     as a rejection. */
  const rejectedComplete=hosted();
  rejectedComplete.ctx.__transport=async(url)=>receiptReply(url,{known:true,applied:1,rejected:1});
  rejectedComplete.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
  rejectedComplete.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-rejected-complete',set:{id:'synthetic-held-rejected-complete'}}],username:'mcm.kisumu',opIds:['op-12-0-112233445566aabb'],unknownOutcome:true}));`);
  assert.equal(await rejectedComplete.run('SYNC.attemptOutbox()'),false,'a receipt with any rejection cannot clear a complete-looking chunk');
  assert.equal(rejectedComplete.run(`Store.get('carelink.sync.outbox')!==null`),true,'a contradictory receipt remains held');

  /* Confirmation requests await network responses. If another tab replaced the
     shared legacy key during that wait, do not remove the replacement just
     because the earlier bytes had a complete receipt. */
  const changed=hosted();
  const replacement=JSON.stringify({patches:[{c:'visits',id:'synthetic-newer-held',set:{id:'synthetic-newer-held'}}],username:'mcm.kisumu',opIds:['op-12-0-778899aabbccddee'],unknownOutcome:true});
  changed.ctx.__transport=async(url)=>{changed.ctx.localStorage.setItem('carelink.sync.outbox',replacement);return receiptReply(url,{known:true,applied:1,rejected:0});};
  changed.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
  changed.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-before-race',set:{id:'synthetic-held-before-race'}}],username:'mcm.kisumu',opIds:['op-12-0-66778899aabbccdd'],unknownOutcome:true}));`);
  assert.equal(await changed.run('SYNC.attemptOutbox()'),false,'a replacement during receipt checks is retained');
  assert.equal(changed.run(`Store.get('carelink.sync.outbox')`),replacement,'receipt confirmation does not delete a changed legacy box');
  assert.match(changed.run('SYNC.message'),/changed or could not be reread/);

  /* Store.del is legacy best-effort code that returns no result. A swallowed
     removal failure must not be reported as a cleared duplicate. */
  const removal=hosted();
  removal.ctx.__transport=async(url)=>receiptReply(url,{known:true,applied:1,rejected:0});
  removal.run(`SYNC._json=(url,opts)=>__transport(url,opts); Store.del=()=>{};`);
  removal.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-removal',set:{id:'synthetic-held-removal'}}],username:'mcm.kisumu',opIds:['op-12-0-8899aabbccddeeff'],unknownOutcome:true}));`);
  assert.equal(await removal.run('SYNC.attemptOutbox()'),false,'an unverifiable browser deletion is not called confirmed');
  assert.equal(removal.run(`Store.get('carelink.sync.outbox')!==null`),true,'a failed removal retains the duplicate copy');
  assert.match(removal.run('SYNC.message'),/could not be confirmed removed/);

  /* Unknown is never treated as confirmed: an unreachable server, a malformed
     answer and a box with no identifiers all leave the box alone. */
  for(const [label,transport,box] of [
    ['offline',async()=>{throw new Error('offline');},{patches:[{c:'visits',id:'synthetic-held-three',set:{id:'synthetic-held-three'}}],username:'mcm.kisumu',opIds:['op-12-0-1122334455667788'],unknownOutcome:true}],
    ['malformed answer',async()=>reply({ok:true}),{patches:[{c:'visits',id:'synthetic-held-four',set:{id:'synthetic-held-four'}}],username:'mcm.kisumu',opIds:['op-12-0-2233445566778899'],unknownOutcome:true}],
    ['legacy box with no identifiers',async()=>reply({ok:true,known:true}),{patches:[{c:'visits',id:'synthetic-held-five',set:{id:'synthetic-held-five'}}],username:'mcm.kisumu'}],
  ]){
    const cx=hosted();
    cx.ctx.__transport=transport;
    cx.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
    cx.run(`Store.set('carelink.sync.outbox',${JSON.stringify(JSON.stringify(box))});`);
    assert.equal(await cx.run('SYNC.attemptOutbox()'),false,`${label} does not confirm held work`);
    assert.equal(cx.run(`Store.get('carelink.sync.outbox')!==null`),true,`${label} keeps the held work`);
  }

  /* Work held after a *definite* refusal is known not to have landed, so there
     is nothing to confirm and no request should be spent asking - especially
     when the refusal was a quota, where the request itself is the harm. */
  const definite=hosted();let definiteCalls=0;
  definite.ctx.__transport=async()=>{definiteCalls++;return reply({ok:true,known:true});};
  definite.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
  definite.run(`Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-six',set:{id:'synthetic-held-six'}}],username:'mcm.kisumu',opIds:['op-12-0-3344556677889900'],unknownOutcome:false}));`);
  assert.equal(await definite.run('SYNC.attemptOutbox()'),false);
  assert.equal(definiteCalls,0,'a definite refusal is not worth a confirmation request');
  assert.equal(definite.run(`Store.get('carelink.sync.outbox')!==null`),true,'the refused work is still kept');
 });
 console.log(`Clinical sync: ${checks} policy groups passed`);
})().catch(e=>{console.error(e);process.exitCode=1;});
