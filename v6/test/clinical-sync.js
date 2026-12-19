/* Real browser modules with controlled promises/timers. Synthetic data only. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
let checks=0;
const reply=(body,status=200)=>({ok:status>=200&&status<300,status,body});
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
 /* The generic patch endpoint acknowledges each submitted index and its opId.
    Keep command mocks unchanged, while giving preflight writes real envelopes. */
 c.run(`SYNC._json=async(url,opts)=>{
   const r=await __transport(url,opts);
   if(url==='api/state' && opts?.method==='PUT' && r?.ok && r.body){
     const request=JSON.parse(opts.body),rows=request.patches,refused=(r.body.rejected||[]).map(x=>({ ...x,index:Number.isSafeInteger(x.index)?x.index:rows.findIndex(p=>p.c===x.c && p.id===x.id) }));
     const results=rows.map((_,index)=>{const row=refused.find(x=>x.index===index);return row?{index,status:'rejected',reason:row.reason}:{index,status:'processed'};});
     return {...r,body:{...r.body,opId:request.opId,rejected:refused,results}};
   }
   // Unless overridden explicitly, successful command mocks behave like the
   // current host by echoing the request ID and returning a record.
   if(/^api\\/(care|devotions)\\/(command|receipt)$/.test(url) && r?.ok && r.body){
     const request=JSON.parse(opts.body);
     return {...r,body:{requestId:request.requestId,rec:{id:'synthetic-mock-record'},...r.body}};
   }
   return r;
 };`);return c;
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
  assert.equal(c.run('AI.cfg().mode'),'local-companion');c.run(`AI.cfg().mode='offline';renderAIDock();`);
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
 await check('response-loss recovery uses the same request ID and a read-only receipt without skipping the missing decision',async()=>{
  const c=hosted();c.ctx.__transport=async(url,opts)=>{
   c.requests.push({url,opts});if(url==='api/care/command')throw Error('Synthetic response loss after commit');
   if(url==='api/care/receipt')return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});
   return reply({ok:true,rev:13,patches:[{c:'patients',id:'synthetic-p1',set:{status:'active',careCycleId:'synthetic-committed-cycle'}},{c:'careCycles',id:'synthetic-committed-cycle',set:{patientId:'synthetic-p1',status:'active'}}]});
  };
  assert.equal((await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-response-loss')`)).ok,false);
  assert.equal(c.run('DB.db.patients[0].status'),'approved_enrolment');
  const again=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'synthetic-response-loss')`);assert.equal(again.duplicate,true);assert.equal(c.run('SYNC.rev'),12);
  assert.equal(c.requests[1].url,'api/care/receipt');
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
  assert.deepEqual(c.requests.map(x=>x.url),['api/care/command','api/care/receipt','api/care/receipt']);
  assert.equal(c.run('CARE_REVIEW.clinicalPending()'),false);
 });
 await check('clinical malformed success retains the slot; definitive first refusal releases it',async()=>{
  const c=hosted();let attempt=0;c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});
   if(++attempt===1)return reply({ok:false,code:'clinical_scope_denied'},403);
   if(attempt===2)return reply({ok:true,rev:13});return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});};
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
  assert.deepEqual(c.requests.map(x=>x.url),['api/devotions/command','api/devotions/receipt','api/devotions/receipt']);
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
   return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});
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
 await check('secure command identifiers are generated before sending and fail closed without randomness',async()=>{
  const c=hosted();
  const ids=c.run(`Array.from({length:128},()=>CARE_REVIEW.token())`);
  assert.equal(new Set(ids).size,ids.length);assert(ids.every(id=>/^care-[a-f0-9]{32}$/.test(id)));
  c.ctx.crypto=null;
  const r=await c.run(`CARE_REVIEW.command('enrol_fresh',{patientId:'synthetic-p1'},'')`);
  assert.equal(r.code,'request_id_required');assert.equal(c.requests.length,0);assert.equal(c.run('CARE_REVIEW.clinicalPending()'),false);
 });
 for(const kind of ['clinical','devotion']){
  await check(`${kind} scope refresh blocks new actions but permits only an unchanged-context receipt`,async()=>{
   const c=hosted(),route=kind==='devotion'?'devotions':'care';
   c.run('SYNC._scopeRefreshRequired=true');
   const fresh=await c.run(`CARE_REVIEW.command('synthetic_action',{patientId:'synthetic-p1'},'synthetic-blocked-new',${JSON.stringify(kind)})`);
   assert.equal(fresh.code,'scope_unverified');assert.equal(c.requests.length,0);
   c.run('SYNC._scopeRefreshRequired=false');
   c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});
    if(url.endsWith('/command'))throw Error('Synthetic lost response');
    if(url.endsWith('/receipt'))return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});
    throw Error('No other request is allowed');};
   const first=await c.run(`CARE_REVIEW.command('synthetic_action',{patientId:'synthetic-p1'},'synthetic-unknown-scope',${JSON.stringify(kind)})`);
   assert.equal(first.ok,false);c.run('SYNC._scopeRefreshRequired=true');
   const blocked=await c.run(`CARE_REVIEW.command('other_action',{patientId:'synthetic-p1'},'synthetic-blocked-other',${JSON.stringify(kind)})`);
   assert.equal(blocked.ok,false);assert.equal(c.requests.length,1);
   const retry=kind==='devotion'?'retryDevotion':'retryClinical';
   assert.equal((await c.run(`CARE_REVIEW.${retry}()`)).ok,true);
   assert.deepEqual(c.requests.map(x=>x.url),[`api/${route}/command`,`api/${route}/receipt`]);
   assert.equal(c.run('SYNC._scopeRefreshRequired'),true,'a receipt does not claim that the workspace scope was refreshed');
   assert.equal(c.run('SYNC.state'),'error');assert.match(c.run('SYNC.message'),/scope still needs/i);
   // The exception is only for the refresh flag, never for another session,
   // user object or in-place role/area/status/acting/online change.
   for(const change of ['session','user-reference','role','area','status','acting','online','opening']){
    const d=hosted();d.run(`AUTH.session={id:'original'};AUTH.online=true;`);d.ctx.__change=change;
    d.ctx.__transport=async(url,opts)=>{d.requests.push({url,opts});throw Error('Synthetic lost response');};
    await d.run(`CARE_REVIEW.command('synthetic_action',{patientId:'synthetic-p1'},'synthetic-old-context',${JSON.stringify(kind)})`);
    d.run(`SYNC._scopeRefreshRequired=true;
      if(__change==='session')AUTH.session={id:'replacement'};
      if(__change==='user-reference')AUTH.user={...AUTH.user};
      if(__change==='role')AUTH.user.roleId='finance';
      if(__change==='area')AUTH.user.areaIds=['other'];
      if(__change==='status')AUTH.user.status='inactive';
      if(__change==='acting')SYNC._acting={id:'other',username:'synthetic.other'};
      if(__change==='online')AUTH.online=false;
      if(__change==='opening')SYNC._openingLoginToken='other-opening';`);
    assert.equal((await d.run(`CARE_REVIEW.${retry}()`)).ok,false,change+' cannot check under replacement context');
    assert.equal(d.requests.length,1,change+' cannot send or query a receipt');
   }
  });
  await check(`${kind} unknown actions check only receipts, even with held work or an old server`,async()=>{
   for(const bad of [
    {ok:true,rev:13,patches:[],requestId:undefined},
    {ok:true,rev:13,patches:[],requestId:'synthetic-wrong-ack'},
    {ok:true,rev:13,patches:[],rec:null},
    {ok:true,rev:12,patches:[]}
   ]){
    const c=hosted();let receiptCalls=0;
    c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});
     if(url.endsWith('/command'))return reply(bad);
     if(url.endsWith('/receipt')){
      if(++receiptCalls===1)return reply({ok:true,rev:13,patches:[]}); // not a receipt acknowledgement
      if(receiptCalls===2)return reply({ok:false,code:'http_404'},404); // old host
      return reply({ok:true,duplicate:true,refreshRequired:true,rev:13,patches:[]});
     }
     throw Error('Confirmation must not publish another pending write');
    };
    const pending=kind==='devotion'?'devotionPending':'clinicalPending',retry=kind==='devotion'?'retryDevotion':'retryClinical';
    const first=await c.run(`CARE_REVIEW.command('synthetic_action',{patientId:'synthetic-p1'},'synthetic-exact-ack',${JSON.stringify(kind)})`);
    assert.equal(first.code,'command_response_incomplete');assert.equal(c.run(`CARE_REVIEW.${pending}()`),true);
    c.run(`DB.db.visits[0].notes='Synthetic held while checking receipt';SYNC.holdWork();`);
    const held=c.ctx.localStorage.getItem('carelink.sync.outbox');
    assert.equal((await c.run(`CARE_REVIEW.${retry}()`)).code,'command_response_incomplete');
    assert.equal((await c.run(`CARE_REVIEW.${retry}()`)).code,kind==='devotion'?'devotion_unconfirmed':'clinical_unconfirmed');
    assert.equal(c.run(`CARE_REVIEW.${pending}()`),true);
    assert.equal((await c.run(`CARE_REVIEW.${retry}()`)).ok,true);
    assert.equal(c.run(`CARE_REVIEW.${pending}()`),false);
    assert.equal(c.ctx.localStorage.getItem('carelink.sync.outbox'),held);
    assert.equal(c.run('DB.db.visits[0].notes'),'Synthetic held while checking receipt');
    const route=kind==='devotion'?'devotions':'care';
    assert.deepEqual(c.requests.map(x=>x.url),[`api/${route}/command`,`api/${route}/receipt`,`api/${route}/receipt`,`api/${route}/receipt`]);
    assert(c.requests.every(x=>x.opts.body===c.requests[0].opts.body));
   }
  });
  await check(`${kind} identifier conflicts remain unresolved rather than clearing attempted work`,async()=>{
   const c=hosted();c.ctx.__transport=async(url,opts)=>{c.requests.push({url,opts});return reply({ok:false,code:'request_id_conflict'},409);};
   const result=await c.run(`CARE_REVIEW.command('synthetic_action',{patientId:'synthetic-p1'},'synthetic-conflicting-id',${JSON.stringify(kind)})`);
   assert.equal(result.code,kind==='devotion'?'devotion_unconfirmed':'clinical_unconfirmed');
   assert.equal(c.run(`CARE_REVIEW.${kind==='devotion'?'devotionPending':'clinicalPending'}()`),true);
   await c.run(`CARE_REVIEW.${kind==='devotion'?'retryDevotion':'retryClinical'}()`);
   assert.match(c.requests[1].url,/\/receipt$/);assert.equal(c.requests.length,2);
  });
 }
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
 await check('held work requires exact receipts or independently known-unsent work',async()=>{
  const c=hosted(),seen=[];
  c.ctx.__transport=async(url,opts)=>{const b=JSON.parse(opts.body);seen.push({url,method:opts.method});
    return reply({ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:1,rejected:0});};
  c.run(`SYNC._json=(url,opts)=>__transport(url,opts);
    Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-one',set:{id:'synthetic-held-one'}}],username:'mcm.kisumu',opIds:['op-12-0-aabbccddeeff0011'],unknownOutcome:true}));`);
  assert.equal(await c.run('SYNC.attemptOutbox()'),true,'an exact, completely accepted receipt clears the duplicate');
  assert.equal(c.run(`Store.get('carelink.sync.outbox')===null`),true);
  assert.equal(seen.some(r=>r.method==='PUT'),false,'a confirmed box is not resent');

  const c2=hosted(),sent2=[];
  c2.ctx.__transport=async(url,opts)=>{const b=JSON.parse(opts.body);sent2.push({url,method:opts.method});
    return reply({ok:true,known:false,opId:b.opId,unchangedSinceBase:true});};
  c2.run(`SYNC._json=(url,opts)=>__transport(url,opts);
    Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-held-two',set:{id:'synthetic-held-two'}}],rev:12,username:'mcm.kisumu',opIds:['op-12-0-aaaaaaaaaaaaaaaa'],unknownOutcome:true}));`);
  assert.equal(await c2.run('SYNC.attemptOutbox()'),false);
  assert.equal(c2.run(`Store.get('carelink.sync.outbox')!==null`),true);
  assert.equal(sent2.some(r=>r.method==='PUT'),false,'a missing receipt does not prove an attempted write was never applied');
  assert.match(c2.run('SYNC.message'),/cannot prove/i);

  for(const [label,transport,box] of [
    ['offline',async()=>{throw new Error('offline');},{patches:[{c:'visits',id:'synthetic-held-three',set:{id:'synthetic-held-three'}}],username:'mcm.kisumu',opIds:['op-12-0-1122334455667788'],unknownOutcome:true}],
    ['malformed answer',async()=>reply({ok:true}),{patches:[{c:'visits',id:'synthetic-held-four',set:{id:'synthetic-held-four'}}],username:'mcm.kisumu',opIds:['op-12-0-2233445566778899'],unknownOutcome:true}],
    ['legacy box with no identifiers',async()=>reply({ok:true,known:true}),{patches:[{c:'visits',id:'synthetic-held-five',set:{id:'synthetic-held-five'}}],username:'mcm.kisumu'}],
  ]){
    const cx=hosted();cx.ctx.__transport=transport;cx.run(`SYNC._json=(url,opts)=>__transport(url,opts);`);
    cx.run(`Store.set('carelink.sync.outbox',${JSON.stringify(JSON.stringify(box))});`);
    assert.equal(await cx.run('SYNC.attemptOutbox()'),false,`${label} does not confirm held work`);
    assert.equal(cx.run(`Store.get('carelink.sync.outbox')!==null`),true,`${label} keeps the held work`);
  }
  const refused=hosted(),refusedCalls=[];
  refused.ctx.__transport=async(...args)=>{refusedCalls.push(args);return reply({ok:true});};
  refused.run(`SYNC._json=(url,opts)=>__transport(url,opts);Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-refused',set:{id:'synthetic-refused'}}],username:'mcm.kisumu',opIds:['op-12-0-3344556677889900'],refused:true}));`);
  assert.equal(await refused.run('SYNC.attemptOutbox()'),false);assert.equal(refusedCalls.length,0,'content refusals are kept for correction');

  const unsent=hosted(),calls=[];
  unsent.ctx.__transport=async(url,opts)=>{const b=JSON.parse(opts.body);calls.push({url,body:b});
    if(url==='api/state/receipt')return reply({ok:true,known:false,opId:b.opId,unchangedSinceBase:true});
    return reply({ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))});};
  unsent.run(`SYNC._json=(url,opts)=>__transport(url,opts);Store.set('carelink.sync.outbox',JSON.stringify({patches:[{c:'visits',id:'synthetic-unsent',set:{id:'synthetic-unsent'}}],rev:12,username:'mcm.kisumu',ownerId:'synthetic-mcm',opIds:['op-12-0-3344556677889900'],definitelyUnsent:true}));`);
  assert.equal(await unsent.run('SYNC.attemptOutbox()'),true);
  assert.equal(calls.filter(r=>r.url==='api/state').length,1,'only independently known-unsent work is retried');
  assert.equal(calls[1].body.requireUnchangedRevision,12);
 });
 console.log(`Clinical sync: ${checks} policy groups passed`);
})().catch(e=>{console.error(e);process.exitCode=1;});
