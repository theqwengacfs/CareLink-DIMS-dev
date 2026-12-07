/* Synthetic regression for paused shared-password entry and legacy credentials.
   The predicate is deliberately reopened in some tests to check the actual
   actions independently. This is not server authorization or device acceptance. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {webcrypto}=require('node:crypto');

function context(){
 const {run,ctx}=makeCtx({setTimeout:()=>0,crypto:webcrypto,TextEncoder,TextDecoder});
 run(`DB.load(); DB.db=DB.blank();
  DB.db.users=[{id:'synthetic-previous',username:'previous',roleId:'caregiver',status:'active'},
    {id:'synthetic-target',username:'target',roleId:'director',status:'active',hash:'SYNTHETIC',salt:'SYNTHETIC'}];
  globalThis.__calls={seed:0,login:0,online:0,probe:0,closed:0,toasts:[]};
  closeAllModals=()=>{__calls.closed++;};
  DB.seedSynthetic=()=>{__calls.seed++;return 1;};
  AUTH.login=()=>{__calls.login++;AUTH.user=DB.db.users[1];return {ok:true};};
  AUTH.loginOnline=async()=>{__calls.online++;AUTH.user=DB.db.users[1];return {ok:true};};
  SYNC.available=()=>false; SYNC._json=async()=>{__calls.probe++;return {ok:false};};
  PROD_SETUP.isGloballyActivated=()=>false; RBAC.has=()=>true;
  demoEntryBlocked=()=>false; commissionedEntryActive=()=>false;
  globalThis.toast=(title,body,tone)=>{__calls.toasts.push({title:String(title),body:String(body||''),tone:String(tone||'')});};
  render=()=>{}; SESSION.start=()=>{};`);
 return {run,ctx};
}
(async()=>{
 {
  const {run}=makeCtx();assert.equal(run('demoEntryBlocked()'),true,'normal gate must remain closed');
 }
 for(const [label,command,initialUser] of [
  ['offline device',"ACTIONS['login-offline-device-mode']()",false],
  ['quick login',"ACTIONS['quick-login']({u:'target'})",false],
  ['demo loading',"ACTIONS['load-demo']()",true],
  ['reference loading',"ACTIONS['load-reference']()",true],
  ['account-switch prompt',"ACTIONS['prompt-switch-account']({u:'target'})",true],
  ['account-switch confirmation',"ACTIONS['confirm-switch-account']({u:'target'})",true],
  ['alternate account switch',"ACCOUNT_SWITCHER.executeDemoSwitch({u:'target'})",true],
 ]){
  const {run}=context();
  run(`AUTH.user=${initialUser?'DB.db.users[0]':'null'}; AUTH.session=${initialUser?"{token:'SYNTHETIC_SESSION'}":'null'}; AUTH.online=false; APPX.dirty=true; APPX.screen='app'; LOGIN6.tab='request'; LOGIN6.busy=true; ONB.busy=true; SYNC.sessionToken='SYNTHETIC_TOKEN';`);
  const snapshot='JSON.stringify({db:DB.db,user:AUTH.user,session:AUTH.session,online:AUTH.online,token:SYNC.sessionToken,dirty:APPX.dirty,screen:APPX.screen,loginTab:LOGIN6.tab,loginBusy:LOGIN6.busy,setupBusy:ONB.busy})';
  const before=run(snapshot);
  await run(command);
  const after=run(snapshot);
  assert.equal(after,before,`${label}: source data and current identity must be preserved even if the shared gate is reopened`);
  assert.equal(run('__calls.seed+__calls.login+__calls.online+__calls.probe+__calls.closed'),0,`${label}: no seed, credential/network attempt or forced form closure`);
 }
 {
  const {run}=context();const before=run('JSON.stringify(DB.db)');
  await assert.rejects(run('activateFullDemoDataset()'),/demonstration data.*locked/i);
  assert.equal(run('__calls.seed+__calls.probe'),0);assert.equal(run('JSON.stringify(DB.db)'),before);
 }
 {
  const {run}=context();
  run(`DB.db.meta.demoSeeded=true;AUTH.user=DB.db.users[0];globalThis.__menu=null;openModal=opts=>{__menu=opts;};userMenu();`);
  assert.doesNotMatch(run('__menu.body'),/Instant 1-Click Role Switch|data-act="confirm-switch-account"/i);
  assert.doesNotMatch(run("deniedPanel('finance.view')"),/data-act="prompt-switch-account"|switch explicitly/i);
 }
 {
  const {run}=context();
  assert.equal((await run("OFFLINE_SIGNIN.remember({username:'synthetic'},'pw',{db:DB.db})")).ok,false);
  assert.equal((await run("OFFLINE_SIGNIN.attempt('synthetic','pw',{db:DB.db})")).ok,false);
  assert.equal(run("OFFLINE_SIGNIN.availability('synthetic',DB.db).ok"),false);
 }
 {
  const {run}=makeCtx({setTimeout:()=>0});
  assert.equal(run('typeof globalThis.crypto'),'undefined');
  await assert.rejects(run("OFFLINE_SIGNIN.derive('pw','00112233445566778899aabbccddeeff')"),/cannot create an offline credential securely/i);
 }
 console.log('Demo entry: shared-password actions and synthetic seeding remain paused independently of the central predicate; legacy offline sign-in stays disabled.');
})().catch(e=>{console.error(e);process.exitCode=1;});
