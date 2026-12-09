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
assert.match(modal.run('modalStack[modalStack.length-1].innerHTML'),/type="submit" form="loan-form-equipment-loans-request"/,'the modal footer must submit its associated form');
modal.run(`modalDirty=()=>true; window.confirm=()=>false;closeModal();`);
assert.equal(modal.run('modalStack.length'),1,'cancel refusal must keep the form open');
modal.run(`window.confirm=()=>true;closeModal();`);
assert.equal(modal.run('modalStack.length'),0,'confirmed cancel may dismiss the form');
process.env.CARELINK_EQUIPMENT_LOANS_MODE='experimental-v1';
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
const count=f.state().equipmentLoanLedger.loans.length;assert.equal(count,1);
await c.run(`EQUIPMENT_LOANS_UI.send('request',${request})`);
assert.equal(c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)'),pending,'a second action is blocked');
await c.run('EQUIPMENT_LOANS_UI.retry()');
assert.equal(c.run('EQUIPMENT_LOANS_UI.current().pending'),null);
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
// A fresh account has no pending operation; missing secure randomness cannot
// dismiss its entered form or trigger a network request.
role('synthetic-finance.localtest');c.ctx.crypto=null;
c.run(`globalThis.__closed=0;globalThis.__toasts=[];closeModal=()=>{__closed++};toast=(...a)=>__toasts.push(a);`);
await c.run(`FORMS['equipment-loans-request']({get:k=>({assetId:__asset,quantity:'1',purpose:'Synthetic',dueDate:'2099-01-01'})[k]},{dataset:{},elements:[],closest:()=>null})`);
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
