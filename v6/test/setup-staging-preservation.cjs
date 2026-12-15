/* Commissioning must never cost retained data. These synthetic tests drive the
   real setup function and pin four things the older implementation did not do:

   - the live workspace and device storage are NOT rewritten before the request,
     so a refused, failed or unconfirmed attempt cannot destroy work that was
     already there (including another tab's write);
   - a browser with a session or held work is not commissioned underneath itself;
   - an unconfirmed outcome is fenced: retrying is refused and the setup screen
     says so, instead of offering a fresh-looking first run over a possibly
     commissioned installation;
   - there is no default commissioning password.

   The synthetic storage mutation stands in for another tab. This is not a real
   multi-tab browser test, not a server concurrency test, and not acceptance. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');

/* A refused setup must reject promptly. If a guard is removed the promise can
   simply never settle, and an unsettled promise makes Node exit 0 with no
   output - a silent pass. Both the per-call timeout and the watchdog make that
   outcome a failure instead. */
const watchdog=setTimeout(()=>{console.error('FAIL setup staging: exceeded 30s without finishing');process.exit(1);},30000);
const withTimeout=(promise,label)=>Promise.race([
  promise,
  new Promise((_,reject)=>setTimeout(()=>reject(new Error(`timed out waiting for ${label}`)),4000)),
]);
const rejects=(promise,re,label)=>withTimeout(assert.rejects(promise,re),label);
const opts="{orgNameVal:'Synthetic Org',seedMode:'empty',chiefUsername:'chief.admin',chiefPassword:'Synthetic#Setup2027'}";
function fixture({hosted=true}={}){
 const c=makeCtx({location:{protocol:'https:',origin:'https://synthetic.test',host:'synthetic.test',hash:''},
  setTimeout:fn=>{if(fn)fn();return 1;},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}}});
 c.run(`DB.db=DB.blank();DB.db.patients=[{id:'synthetic-before'}];
  localStorage.setItem(DB.KEY,JSON.stringify({retained:'SYNTHETIC_STORAGE'}));
  AUTH.user=null;AUTH.session=null;AUTH.online=false;AUTH.mustChange=false;APPX.dirty=false;
  SYNC.sessionToken=null;SYNC.available=()=>${hosted};SYNC.queue=()=>{};
  globalThis.__sent=0;SYNC._json=(url,options)=>{__sent++;globalThis.__request=options;return new Promise((resolve,reject)=>{globalThis.__resolve=resolve;globalThis.__reject=reject;});};`);
 return c;
}
(async()=>{
 /* 1. A session or held work blocks commissioning before anything is sent. */
 {
  for (const [name, setup] of [
   ['an active session', `AUTH.user={id:'synthetic'};AUTH.session={token:'synthetic'};AUTH.online=true;`],
   ['a dirty workspace', `APPX.dirty=true;`],
   ['pending local work', `SYNC.hasPendingLocal=()=>true;`],
  ]) {
   const c=fixture(); const before=c.run('JSON.stringify(DB.db)'), raw=c.run('localStorage.getItem(DB.KEY)');
   c.run(setup);
   await rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/paused while a session or pending work/i,`${name} did not block setup`);
   assert.equal(c.run('JSON.stringify(DB.db)'),before,name); assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw,name);
   assert.equal(c.run('__sent'),0,`${name}: a request was sent`);
  }
 }

 /* 2. No default credential: setup without a password refuses and sends nothing. */
 {
  const c=fixture();
  await rejects(c.run(`PROD_SETUP.completeFourStepHostSetup({orgNameVal:'Synthetic Org',seedMode:'empty'})`),/explicit Chief password is required/i,'the no-password attempt');
  assert.equal(c.run('__sent'),0);
  assert.equal(c.run('PROD_SETUP._setupUnconfirmed'),undefined);
 }

 /* 3. Staged, not destructive: the candidate is sent, the workspace is not touched. */
 {
  const c=fixture(); const before=c.run('JSON.stringify(DB.db)'), raw=c.run('localStorage.getItem(DB.KEY)');
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);
  assert.equal(c.run('__sent'),1);
  assert.equal(c.run('JSON.stringify(DB.db)'),before,'the live document changed before the request completed');
  assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw,'device storage was rewritten before the request completed');
  const body=JSON.parse(c.run('__request.body'));
  assert.deepEqual(body.db.patients,[],'the candidate must start from an empty register');
  assert.ok(body.db.users.length>0);
  assert.ok(body.db.users.every(u=>!Object.hasOwn(u,'hash')&&!Object.hasOwn(u,'salt')),'the candidate carried a client-side password hash');
  assert.equal(body.admin.password,'Synthetic#Setup2027','the explicit password was not what the server receives');
  /* A second attempt while one is in flight must not send a second request. */
  await rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/already pending/i,'setup refusal');
  assert.equal(c.run('__sent'),1);
  /* Another tab writes while this request is in flight; the reply is accepted. */
  c.run(`DB.db.patients.push({id:'synthetic-during'});APPX.dirty=true;localStorage.setItem(DB.KEY,JSON.stringify({retained:'SYNTHETIC_OTHER_TAB'}));globalThis.__health={setup:true,globallyActivated:false,rev:9};hostProbe=async()=>__health;__resolve({ok:true,body:{ok:true,rev:7}});`);
  await rejects(pending,/workspace changed/i,'the accepted-but-changed attempt');
  assert.deepEqual(JSON.parse(c.run('JSON.stringify(DB.db.patients.map(p=>p.id))')),['synthetic-before','synthetic-during'],'the in-flight edit was discarded');
  assert.equal(c.run('localStorage.getItem(DB.KEY)'),JSON.stringify({retained:'SYNTHETIC_OTHER_TAB'}),'the other tab\'s write was overwritten');
  assert.equal(c.run('APPX.dirty'),true);
  assert.equal(c.run('PROD_SETUP._setupUnconfirmed'),true);
  await rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/unconfirmed/i,'setup refusal');
  assert.equal(c.run('__sent'),1,'a retry was sent after an unconfirmed outcome');
  assert.match(c.run('renderOnboarding6()'),/Setup outcome unconfirmed/,'the setup screen did not disclose the unconfirmed outcome');
 }

 /* 4. A lost response is unconfirmed, not success and not a silent revert. */
 {
  const c=fixture(); const before=c.run('JSON.stringify(DB.db)'), raw=c.run('localStorage.getItem(DB.KEY)');
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);
  c.run(`__reject(new Error('synthetic lost response'));`);
  await rejects(pending,/outcome is unconfirmed/i,'the lost-response attempt');
  assert.equal(c.run('PROD_SETUP._setupUnconfirmed'),true);
  assert.equal(c.run('JSON.stringify(DB.db)'),before);
  assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw);
  assert.equal(c.run('AUTH.user'),null,'a session was fabricated or restored');
 }

 /* 5. Accepted but unverifiable: no completion claimed, and the page does not
       fall back to offering setup again. */
 {
  const c=fixture();
  c.run(`hostProbe=async()=>null;`);
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);
  c.run(`__resolve({ok:true,body:{ok:true,rev:7}});`);
  await rejects(pending,/could not verify it/i,'the unverifiable-success attempt');
  assert.equal(c.run('PROD_SETUP._setupUnconfirmed'),true);
  assert.equal(c.run('PROD_SETUP.isGloballyActivated()'),false);
  assert.equal(c.run('Boolean(APPX.host && APPX.host.setup)'),true,'the page was left looking like a fresh installation');
 }

 /* 6. Confirmed success: the shared source becomes the only authority. */
 {
  const c=fixture(); const before=c.run('JSON.stringify(DB.db)'), raw=c.run('localStorage.getItem(DB.KEY)');
  c.run(`hostProbe=async()=>({setup:true,globallyActivated:false,rev:9});`);
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);
  c.run(`__resolve({ok:true,body:{ok:true,rev:7}})`);
  const result=await pending;
  assert.equal(result.cloudVerified,true); assert.equal(result.rev,9); assert.equal(result.chiefEmail,'');
  assert.equal(c.run('JSON.stringify(DB.db)'),before,'a hosted setup installed its candidate into the live document');
  assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw,'a hosted setup rewrote device storage');
  assert.equal(c.run('APPX.host.rev'),9);
  assert.equal(c.run('AUTH.user'),null);
  assert.equal(c.run('APPX.dirty'),false);
 }

 /* 7. Device-only commissioning is closed: even a strong supplied password
       cannot create an administrator or rewrite the retained device document. */
 {
  const c=fixture({hosted:false}); const before=c.run('JSON.stringify(DB.db)'), raw=c.run('localStorage.getItem(DB.KEY)');
  await rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/requires the shared online service/i,'offline setup');
  assert.equal(c.run('__sent'),0,'offline setup sent a request');
  assert.equal(c.run('JSON.stringify(DB.db)'),before,'offline setup changed the live document');
  assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw,'offline setup rewrote device storage');
  assert.equal(c.run(`DB.db.users.some(u=>u.roleId==='chief')`),false,'offline setup created a Chief account');
  assert.equal(c.run('PROD_SETUP.isAwaitingGlobalActivation()'),false,'offline setup set an activation marker');
  assert.match(c.run('renderOnboarding6()'),/Shared Online Setup Required/,'the offline setup page did not explain the shared-service boundary');
 }
 {
  const c=fixture({hosted:false}); const before=c.run('JSON.stringify(DB.db)'), raw=c.run('localStorage.getItem(DB.KEY)');
  c.run(`SYNC.hasPendingLocal=()=>true;`);
  await rejects(c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/requires the shared online service/i,'offline setup with pending work');
  assert.equal(c.run('JSON.stringify(DB.db)'),before,'pending-work refusal replaced the retained document');
  assert.equal(c.run('localStorage.getItem(DB.KEY)'),raw,'pending-work refusal rewrote device storage');
  assert.equal(c.run(`DB.db.users.some(u=>u.roleId==='chief')`),false,'pending-work refusal created a Chief account');
 }

 /* 8. The unconfirmed fence is durable: a fresh page in the same browser is
       refused and shows the outcome, so a reload cannot re-offer first run. */
 {
  const store=new Map();
  /* A real browser can enumerate localStorage; a bare Map shim cannot, and a
     store that cannot be enumerated is treated as possibly holding a copy. */
  const shim={get length(){return store.size;},key:i=>Array.from(store.keys())[i]??null,
    getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
  const boot=`DB.db=DB.blank();DB.db.patients=[{id:'synthetic-before'}];
    AUTH.user=null;AUTH.session=null;AUTH.online=false;AUTH.mustChange=false;APPX.dirty=false;
    SYNC.sessionToken=null;SYNC.available=()=>true;SYNC.queue=()=>{};`;
  const make=()=>makeCtx({localStorage:shim,location:{protocol:'https:',origin:'https://synthetic.test',host:'synthetic.test',hash:''},
    setTimeout:fn=>{if(fn)fn();return 1;},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}}});
  const first=make();
  first.run(boot+`globalThis.__sent=0;SYNC._json=(u,o)=>{__sent++;return new Promise((res,rej)=>{globalThis.__reject=rej;});};`);
  const lost=first.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);
  first.run(`__reject(new Error('synthetic lost response'));`);
  await rejects(lost,/outcome is unconfirmed/i,'the lost-response attempt');
  assert.equal(store.has('carelink.setup.unconfirmed.v1'),true,'the unconfirmed outcome was not written to durable storage');
  assert.doesNotMatch(store.get('carelink.setup.unconfirmed.v1'),/Synthetic#Setup2027|chief\.admin/,'the stored record carries a credential or a username');

  const reloaded=make();
  reloaded.run(boot+`globalThis.__sent2=0;SYNC._json=()=>{__sent2++;return Promise.resolve({ok:true,body:{ok:true,rev:9}});};`);
  assert.equal(reloaded.run('Boolean(PROD_SETUP._setupUnconfirmed)'),false,'the reloaded page started with an in-page flag');
  assert.equal(reloaded.run('Boolean(PROD_SETUP.setupUnconfirmedRecord())'),true,'the reloaded page did not read the stored record');
  await rejects(reloaded.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`),/unconfirmed/i,'the reload refusal');
  assert.equal(reloaded.run('__sent2'),0,'a reloaded page sent a second setup request');
  assert.match(reloaded.run('renderOnboarding6()'),/Setup outcome unconfirmed/,'the reloaded setup screen did not disclose the unconfirmed outcome');
  assert.equal(reloaded.run('JSON.stringify(DB.db.patients.map(p=>p.id))'),'["synthetic-before"]','the reloaded page rewrote retained data');
 }
 /* 9. Only a confirmed commissioning clears the fence. */
 {
  const c=fixture(); const store=[];
  c.run(`hostProbe=async()=>({setup:true,globallyActivated:false,rev:9});`);
  const pending=c.run(`PROD_SETUP.completeFourStepHostSetup(${opts})`);
  c.run(`__resolve({ok:true,body:{ok:true,rev:7}})`);
  await pending;
  assert.equal(c.run('PROD_SETUP.setupUnconfirmedRecord()'),null,'a confirmed commissioning left the fence in place');
  assert.equal(c.run('localStorage.getItem(PROD_SETUP.setupUnconfirmedKey)'),null);
 }

 clearTimeout(watchdog);
 console.log('setup staging: candidates are staged, retained data survives, unconfirmed outcomes survive a reload');
})().catch(e=>{clearTimeout(watchdog);console.error(e);process.exit(1)});
