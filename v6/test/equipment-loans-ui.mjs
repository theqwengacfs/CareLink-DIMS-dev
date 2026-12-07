/* Synthetic end-to-end UI + hosted handler test, no real accounts or assets. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const require=createRequire(import.meta.url),{makeCtx}=require('./dom');
const f=await clinicalFixture();
// The new form type must not restore a different asset's old generic draft,
// nor silently discard a filled form when a person cancels.
const modal=makeCtx();
modal.run(`DB.db=DB.blank();AUTH.user={id:'synthetic'};globalThis.__draftLoads=0;loadDraft=()=>{__draftLoads++;return {assetId:'stale'};};
 EQUIPMENT_LOANS_UI.modal('Synthetic test','equipment-loans-request','<input name="assetId">');`);
assert.equal(modal.run('__draftLoads'),0);
assert.equal(modal.run('modalStack[modalStack.length-1].__allowDraft'),false);
assert.doesNotMatch(modal.run('modalStack[modalStack.length-1].innerHTML'),/Save draft|Saved draft restored/);
assert.match(modal.run('modalStack[modalStack.length-1].innerHTML'),/type="submit" form="loan-form-equipment-loans-request-\d+"/,'the modal footer must submit its associated form');
modal.run(`modalDirty=()=>true; window.confirm=()=>false;closeModal();`);
assert.equal(modal.run('modalStack.length'),1,'cancel refusal must keep the form open');
modal.run(`window.confirm=()=>true;closeModal();`);
assert.equal(modal.run('modalStack.length'),0,'confirmed cancel may dismiss the form');
modal.run(`EQUIPMENT_LOANS_UI.modal('First','equipment-loans-transition','');`);
const firstForm=modal.run('modalStack[modalStack.length-1].innerHTML').match(/id="(loan-form-[^"]+)"/)[1];
modal.run(`EQUIPMENT_LOANS_UI.modal('Second','equipment-loans-transition','');`);
const secondForm=modal.run('modalStack[modalStack.length-1].innerHTML').match(/id="(loan-form-[^"]+)"/)[1];
assert.notEqual(firstForm,secondForm,'a closing sheet cannot capture the next form submission');
const race=makeCtx();race.run(`DB.db=DB.blank();AUTH.user={id:'synthetic',username:'synthetic',roleId:'mcm',countyId:'kisumu'};SYNC.sessionToken='synthetic-token';toast=()=>{};
 EQUIPMENT_LOANS_UI.modal('Original','equipment-loans-transition','');
 EQUIPMENT_LOANS_UI.send=()=>{EQUIPMENT_LOANS_UI.current().pending={command:'synthetic'};return new Promise(r=>globalThis.__resolveLoan=r);};`);
const delayed=race.run(`equipmentLoanSubmit('approve',{})`);
race.run(`openModal({title:'New unsent work',body:'Keep this form'});__resolveLoan();`);await delayed;
assert.match(race.run('modalStack[modalStack.length-1].innerHTML'),/Keep this form/,'late response must not dismiss a later form');
// Incomplete or mismatched acknowledgements and session/CAS errors must leave
// the exact in-page command available for retry, never claim it was saved.
const ack=makeCtx({crypto:crypto.webcrypto});ack.run(`DB.db=DB.blank();AUTH.user={id:'ack-user',username:'ack-user',roleId:'caregiver',countyId:'kisumu'};SYNC.sessionToken='synthetic-token';APPX.view='equipmentloans';render=()=>{};
 globalThis.__responses=[];globalThis.__requests=[];SYNC._json=async(url,opts)=>{if(opts.method==='GET')return {ok:true,body:{assets:[],loans:[],approverCounties:[]}};__requests.push(opts.body);return __responses.shift();};`);
ack.ctx.__responses.push({ok:false,status:401,body:{code:'sign_in_required'}});
await ack.run(`EQUIPMENT_LOANS_UI.send('request',{assetId:'synthetic-asset',quantity:1,purpose:'Synthetic',dueDate:'2099-01-01'})`);
const heldAck=JSON.parse(ack.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)'));
ack.run(`globalThis.__modal=null;openModal=o=>__modal=o;EQUIPMENT_LOANS_UI.current().pending.payload.purpose='<img src=x onerror=alert(1)>';ACTIONS['equipment-loans-review']();`);
assert.doesNotMatch(ack.run('__modal.body'),/<img src=x/);assert.match(ack.run('__modal.body'),/&lt;img/);
ack.run(`EQUIPMENT_LOANS_UI.current().pending.payload.purpose='Synthetic';`);
for(const response of [
 {ok:false,status:409,body:{code:'state_conflict'}},
 {ok:true,status:200,body:{ok:true}},
 {ok:true,status:200,body:{ok:true,requestId:'different-request',duplicate:true,refreshRequired:true}},
 {ok:true,status:200,body:{ok:true,requestId:heldAck.requestId,duplicate:true}},
 {ok:true,status:200,body:{ok:true,requestId:heldAck.requestId,duplicate:false,record:{},rev:1}}
]){ack.ctx.__responses.push(response);await ack.run('EQUIPMENT_LOANS_UI.retry()');assert.equal(ack.run('EQUIPMENT_LOANS_UI.current().pending.requestId'),heldAck.requestId);}
ack.ctx.__responses.push({ok:true,status:200,body:{ok:true,requestId:heldAck.requestId,duplicate:true,refreshRequired:true}});
await ack.run('EQUIPMENT_LOANS_UI.retry()');assert.equal(ack.run('EQUIPMENT_LOANS_UI.current().pending'),null);
assert.ok(ack.ctx.__requests.every(x=>x===ack.ctx.__requests[0]),'retries must use the identical request');
ack.ctx.__responses.push({ok:false,status:409,body:{code:'state_conflict'}});
await ack.run(`EQUIPMENT_LOANS_UI.send('request',{assetId:'synthetic-asset',quantity:1,purpose:'Synthetic conflict',dueDate:'2099-01-01'})`);
assert.ok(ack.run('EQUIPMENT_LOANS_UI.current().pending'),'a first-attempt CAS conflict is retained for exact retry');
// Exercise the ordinary default-enabled synthetic development endpoint.
delete process.env.CARELINK_EQUIPMENT_LOANS_MODE;
const c=makeCtx({crypto:crypto.webcrypto});
c.ctx.__api=async(url,opts)=>{
 const r=await f.call(url.replace(/^api\//,''),{method:opts.method||'GET',token:c.run('SYNC.sessionToken'),body:opts.body?JSON.parse(opts.body):{}});
 return {ok:r.status>=200&&r.status<300,status:r.status,body:r.body};
};
c.run(`DB.db=DB.blank();DB.db.users=[];APPX.view='equipmentloans';render=()=>{};SYNC._json=(url,opts)=>__api(url,opts);`);
function role(username){
 const account=username==='chief'?{id:'chief-synthetic',username:'chief.admin',roleId:'chief',countyId:'kisumu',name:'Synthetic chief'}:f.accounts.find(x=>x.username===username);
 // The server's chief ID is installation-derived, not the fixture label.
 if(username==='chief') account.id=f.state().creds['chief.admin'].id;
 c.ctx.__user=account;c.ctx.__token=f.tokens[username];
 c.run('AUTH.user=__user;SYNC.sessionToken=__token;');
}
role('chief');await c.run('EQUIPMENT_LOANS_UI.load()');
assert.match(c.run('renderEquipmentLoans(AUTH.user)'),/Manage custodians/);
await c.run(`EQUIPMENT_LOANS_UI.send('appoint',{countyId:'kisumu',userId:'fx-assistant',confirmCustodian:true})`);
assert.equal(c.run('EQUIPMENT_LOANS_UI.current().pending'),null);
role('synthetic-assistant.localtest');await c.run('EQUIPMENT_LOANS_UI.load()');
assert.match(c.run('renderEquipmentLoans(AUTH.user)'),/Register counted item/);
await c.run(`EQUIPMENT_LOANS_UI.send('register',{countyId:'kisumu',name:'Synthetic charger',count:1,confirmPhysicalCount:true})`);
await c.run('EQUIPMENT_LOANS_UI.load()');assert.match(c.run('renderEquipmentLoans(AUTH.user)'),/Synthetic charger/);
c.run(`EQUIPMENT_LOANS_UI.current().data.assets[0].name='<img src=x onerror=alert(1)>';`);
assert.doesNotMatch(c.run('renderEquipmentLoans(AUTH.user)'),/<img src=x onerror/,'asset text must be escaped');
await c.run('EQUIPMENT_LOANS_UI.load()');
const asset=f.state().equipmentLoanLedger.assets[0].id;
role('caregiver.nairobird');await c.run('EQUIPMENT_LOANS_UI.load()');
assert.match(c.run('renderEquipmentLoans(AUTH.user)'),/Request/);
c.ctx.__asset=asset;
const request=`{assetId:__asset,quantity:1,purpose:'Synthetic use',dueDate:'2099-01-01'}`;
f.loseNextCommitResponse();
await c.run(`EQUIPMENT_LOANS_UI.send('request',${request})`);
assert.match(c.run('EQUIPMENT_LOANS_UI.current().message'),/unconfirmed/);
const pending=c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)');
assert.equal(c.run('EQUIPMENT_LOANS_UI.pendingFor(AUTH.user)'),true);
assert.equal(c.run('EQUIPMENT_LOANS_UI.hasPending()'),true);
assert.match(c.run("workspaceHeroBanner('home',AUTH.user,{})"),/Equipment action unconfirmed/);
c.run(`globalThis.__review=null;globalThis.__originalOpenModal=openModal;openModal=o=>{__review=o;};ACTIONS['equipment-loans-review']();`);
assert.match(c.run('__review.body'),/Synthetic use/);assert.match(c.run('__review.sub'),/unconfirmed/);assert.equal(c.run('__review.allowDraft'),false);assert.doesNotMatch(c.run('__review.footer'),/discard/i);
// The same principal can still review its own pending input after a role
// change, but a different signed-in account cannot view or acquire it.
c.run(`AUTH.user={...AUTH.user,roleId:'board.member'};__review=null;ACTIONS['equipment-loans-review']();`);
assert.match(c.run('__review.body'),/Synthetic use/);assert.doesNotMatch(c.run("workspaceHeroBanner('home',AUTH.user,{})"),/data-v="equipmentloans"/);
role('synthetic-finance.localtest');c.run(`__review=null;ACTIONS['equipment-loans-review']()`);assert.equal(c.run('__review'),null);
assert.doesNotMatch(c.run("workspaceHeroBanner('home',AUTH.user,{})"),/Equipment action unconfirmed/);
role('caregiver.nairobird');assert.equal(c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)'),pending);c.run('openModal=__originalOpenModal');
c.run(`globalThis.__logoutAttempts=0;SYNC.logout=async()=>{__logoutAttempts++;return true};toast=()=>{};`);
await c.run('ACTIONS.logout()');assert.equal(c.run('__logoutAttempts'),0,'unconfirmed equipment commands block voluntary sign-out');
assert.equal(c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)'),pending);
const count=f.state().equipmentLoanLedger.loans.length;assert.equal(count,1);
await c.run(`EQUIPMENT_LOANS_UI.send('request',${request})`);
assert.equal(c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)'),pending,'a second action is blocked');
await c.run('EQUIPMENT_LOANS_UI.retry()');
assert.equal(c.run('EQUIPMENT_LOANS_UI.current().pending'),null);
assert.equal(c.run('EQUIPMENT_LOANS_UI.hasPending()'),false);
assert.match(c.run('EQUIPMENT_LOANS_UI.current().message'),/recognized/);
assert.equal(f.state().equipmentLoanLedger.loans.length,count,'retry must not duplicate a committed loan');
await c.run('EQUIPMENT_LOANS_UI.load()');assert.match(c.run('renderEquipmentLoans(AUTH.user)'),/Synthetic use/);
role('synthetic-assistant.localtest');await c.run('EQUIPMENT_LOANS_UI.load()');
let loan=f.state().equipmentLoanLedger.loans[0];c.ctx.__id=loan.id;
assert.match(c.run('renderEquipmentLoans(AUTH.user)'),/Approve/);
for(const cmd of ['approve','issue','return']){
 loan=f.state().equipmentLoanLedger.loans[0];c.ctx.__version=loan.version;c.ctx.__cmd=cmd;
 await c.run(`EQUIPMENT_LOANS_UI.send(__cmd,{loanId:__id,version:__version})`);
 assert.equal(c.run('EQUIPMENT_LOANS_UI.current().pending'),null,cmd);
 await c.run('EQUIPMENT_LOANS_UI.load()');
}
assert.equal(f.state().equipmentLoanLedger.loans[0].status,'returned');
// Unknown results must not be cleared by a later permission refusal.
role('caregiver.nairobird');
c.run(`SYNC._json=async()=>({ok:false,status:503,body:{error:'synthetic uncertain'}});`);
await c.run(`EQUIPMENT_LOANS_UI.send('request',${request})`);
const uncertain=c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)');
c.run(`SYNC._json=async()=>({ok:false,status:403,body:{error:'synthetic revoked'}});`);
await c.run('EQUIPMENT_LOANS_UI.retry()');
assert.equal(c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)'),uncertain);
assert.match(c.run('EQUIPMENT_LOANS_UI.current().message'),/unconfirmed/);
// A different account is not trapped by the retained action, but the page
// still warns on unload so the original account's pending work is not hidden.
role('synthetic-finance.localtest');
assert.equal(c.run('pendingSharedCommandsForCurrentAccount()'),false);
assert.equal(c.run('EQUIPMENT_LOANS_UI.hasPending()'),true);
// A fresh account has no pending operation; missing secure randomness cannot
// dismiss its entered form or trigger a network request.
c.ctx.crypto=null;
c.run(`globalThis.__closed=0;globalThis.__toasts=[];closeModal=()=>{__closed++};toast=(...a)=>__toasts.push(a);`);
await c.run(`FORMS['equipment-loans-request']({get:k=>({assetId:__asset,quantity:'1',purpose:'Synthetic',dueDate:'2099-01-01'})[k]})`);
assert.equal(c.run('__closed'),0);assert.match(c.run('__toasts[0][1]'),/secure request identifier/i);
c.ctx.crypto=crypto.webcrypto;
// A late response after account change cannot reveal a previous account's data.
role('caregiver.nairobird');c.run(`SYNC._json=async()=>{await new Promise(r=>globalThis.__resolve=r);return {ok:true,status:200,body:{assets:[{name:'Synthetic old private data'}],loans:[],approverCounties:[]}};};`);
const loading=c.run('EQUIPMENT_LOANS_UI.load()');
role('synthetic-finance.localtest');c.run('__resolve()');await loading;
assert.doesNotMatch(c.run('renderEquipmentLoans(AUTH.user)'),/Synthetic old private data/);
role('caregiver.nairobird');
assert.equal(c.run('EQUIPMENT_LOANS_UI.current().data'),null,'late data is not cached for a switched account');
// Changing county within the same session must also invalidate in-flight data.
c.run(`AUTH.user={...AUTH.user,countyId:'kisumu'};EQUIPMENT_LOANS_UI.current().data=null;`);
const changingScope=c.run('EQUIPMENT_LOANS_UI.load()');
c.run(`AUTH.user={...AUTH.user,countyId:'homabay'};__resolve()`);await changingScope;
assert.equal(c.run('EQUIPMENT_LOANS_UI.current().data'),null,'old-scope responses cannot populate the current county');
console.log('Equipment loan UI: synthetic authenticated appointment, count, request, response-loss retry, approval, issue, return and account isolation passed.');
