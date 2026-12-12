/* Synthetic equipment action recovery; never contact a hosted service. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {webcrypto} from 'node:crypto';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const require=createRequire(import.meta.url),{makeCtx}=require('./dom');
const f=await clinicalFixture();process.env.CARELINK_EQUIPMENT_LOANS_MODE='experimental-v1';
const post=(token,command,payload,requestId)=>f.call('equipment-loans',{method:'POST',token,body:{command,payload,requestId}});
let r=await post(f.tokens.chief,'appoint',{countyId:'kisumu',userId:'fx-assistant',confirmCustodian:true},'synthetic-equipment-appoint-01');
assert.equal(r.status,200,JSON.stringify(r.body));
r=await post(f.tokens['synthetic-assistant.localtest'],'register',{countyId:'kisumu',name:'Synthetic charger',count:2,confirmPhysicalCount:true},'synthetic-equipment-register-01');
assert.equal(r.status,200,JSON.stringify(r.body));const asset=r.body.record.id;
const name='caregiver.nairobird',token=f.tokens[name],c=makeCtx({crypto:webcrypto,
 location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},navigator:{onLine:true,userAgent:'synthetic'}});
c.ctx.__user=structuredClone(f.accounts.find(u=>u.username===name));c.ctx.__token=token;c.ctx.__asset=asset;
const requests=[];
c.ctx.__api=async(url,opts)=>{
 requests.push({url,body:opts.body&&JSON.parse(opts.body)});
 const out=await f.call(url.replace(/^api\//,''),{method:opts.method,token:c.run('SYNC.sessionToken'),body:opts.body?JSON.parse(opts.body):{}});
 return {ok:out.status>=200&&out.status<300,status:out.status,body:out.body};
};
c.run(`DB.db=DB.blank();AUTH.user=__user;AUTH.session={id:'synthetic-session'};AUTH.online=true;SYNC.sessionToken=__token;
 SYNC.state='connected';SYNC.rev=1;SYNC.rebase();APPX.dirty=false;APPX.view='equipmentloans';render=()=>{};
 SYNC._json=(url,opts)=>__api(url,opts);`);
const payload=`{assetId:__asset,quantity:1,purpose:'Synthetic work',dueDate:'2099-01-01'}`;
const baseline=f.state();f.loseNextCommitResponse();
await c.run(`EQUIPMENT_LOANS_UI.send('request',${payload})`);
assert.equal(f.state().equipmentLoanLedger.loans.length,1);
assert.equal(c.run('EQUIPMENT_LOANS_UI.hasUnconfirmed()'),true);
assert.equal((await c.run('SYNC.settleBeforeLeaving()')).reason,'external_action_unconfirmed','sign-out cannot claim a page-only action is saved');
assert.equal(c.run('SYNC.noOutstandingWork()'),false);
c.run('SYNC._scopeRefreshRequired=true');
const beforeBlocked=requests.length;
await c.run(`EQUIPMENT_LOANS_UI.send('request',${payload})`);
assert.equal(requests.length,beforeBlocked,'unverified scope blocks a new equipment action');
await c.run('EQUIPMENT_LOANS_UI.retry()');
assert.equal(requests.at(-2).url,'api/equipment-loans/receipt','an uncertain retry only checks the receipt, even while a scoped refresh is required');
assert.equal(c.run('EQUIPMENT_LOANS_UI.current().pending'),null);
assert.equal(c.run('SYNC._scopeRefreshRequired'),true,'a receipt does not attest the scoped workspace');
assert.equal(f.state().equipmentLoanLedger.loans.length,1,'receipt check cannot duplicate the committed action');
c.run('SYNC._scopeRefreshRequired=false');

// Restore the earlier state while retaining the page's unknown action. A
// missing receipt after restore is not permission to run the operation again.
f.change(s=>Object.assign(s,structuredClone(baseline)));f.loseNextCommitResponse();
await c.run(`EQUIPMENT_LOANS_UI.send('request',${payload})`);
assert.equal(f.state().equipmentLoanLedger.loans.length,1);
const retained=c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)');
f.change(s=>Object.assign(s,structuredClone(baseline)));
const before=f.kv.get('carelink_cloud_v66');
await c.run('EQUIPMENT_LOANS_UI.retry()');
assert.equal(requests.at(-1).url,'api/equipment-loans/receipt');
assert.equal(c.run('JSON.stringify(EQUIPMENT_LOANS_UI.current().pending)'),retained);
assert.equal(f.state().equipmentLoanLedger.loans.length,0,'missing receipt cannot trigger a new loan');
assert.equal(f.kv.get('carelink_cloud_v66'),before,'confirmation-only failure preserves storage');
assert.match(c.run('EQUIPMENT_LOANS_UI.current().message'),/unconfirmed/i);

// Switching the same account's scope, session, or token does not replay the
// old request in the new context, even if the visible inputs are identical.
const originalSession=c.run('AUTH.session'),originalUser=c.run('AUTH.user');
c.run('SYNC._scopeRefreshRequired=true');
for(const kind of ['scope','session','token','status','user-reference','acting','online','opening']){
 c.ctx.__kind=kind;c.ctx.__oldSession=originalSession;c.ctx.__oldUser=originalUser;
 c.run(`if(__kind==='scope')AUTH.user.countyId='homabay';
   if(__kind==='session')AUTH.session={id:'replacement'};
   if(__kind==='token')SYNC.sessionToken='replacement-token';
   if(__kind==='status')AUTH.user.status='inactive';
   if(__kind==='user-reference')AUTH.user={...AUTH.user};
   if(__kind==='acting')SYNC._acting={id:'different',username:'different'};
   if(__kind==='opening')SYNC._openingLoginToken='different-opening';
   if(__kind==='online')AUTH.online=false;`);
 const count=requests.length;await c.run('EQUIPMENT_LOANS_UI.retry()');
 assert.equal(requests.length,count,kind+' must not even ask to replay or confirm under the new context');
 c.run(`AUTH.user=__oldUser;AUTH.user.countyId='kisumu';AUTH.user.status='active';AUTH.session=__oldSession;SYNC.sessionToken=__token;SYNC._acting=null;SYNC._openingLoginToken=null;AUTH.online=true;`);
}
assert.equal(c.run('EQUIPMENT_LOANS_UI.hasUnconfirmed()'),true);
const login=await c.run(`SYNC.login('synthetic.other','synthetic-password','fixture')`);
assert.equal(login.code,'external_action_unconfirmed','another account cannot replace a page with an unknown equipment action');
// A success status without the exact operation ID and a complete response is
// not a receipt, and cannot clear the page-held command.
for(const kind of ['empty','wrong-id','missing-refresh','wrong-record-id']){
 const d=makeCtx({crypto:webcrypto});d.ctx.__kind=kind;
 d.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-user',username:'synthetic.user',roleId:'caregiver',countyId:'kisumu'};
   AUTH.session={};SYNC.sessionToken='synthetic-token';render=()=>{};
   SYNC._json=async(_url,opts)=>{const p=JSON.parse(opts.body),body=__kind==='empty'?{ok:true}:
     __kind==='wrong-id'?{ok:true,duplicate:true,refreshRequired:true,requestId:'different'}:
     __kind==='missing-refresh'?{ok:true,duplicate:true,requestId:p.requestId}:
     {ok:true,record:{id:'synthetic'},rev:3,requestId:'different'};
     return {ok:true,status:200,body};};`);
 await d.run(`EQUIPMENT_LOANS_UI.send('request',{assetId:'synthetic',quantity:1})`);
 assert.equal(d.run('EQUIPMENT_LOANS_UI.hasUnconfirmed()'),true,kind);
 assert.equal(d.run('EQUIPMENT_LOANS_UI.current().lastOutcome'),'unknown',kind);
}
// A generic intermediary 4xx is not a known, pre-commit application refusal.
{
 const d=makeCtx({crypto:webcrypto});d.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-user',username:'synthetic.user',roleId:'caregiver',countyId:'kisumu',status:'active'};
   AUTH.session={};SYNC.sessionToken='synthetic-token';render=()=>{};
   SYNC._json=async()=>({ok:false,status:400,body:{ok:false,code:'http_400'}});`);
 await d.run(`EQUIPMENT_LOANS_UI.send('request',{assetId:'synthetic',quantity:1})`);
 assert.equal(d.run('EQUIPMENT_LOANS_UI.current().lastOutcome'),'unknown');assert.equal(d.run('EQUIPMENT_LOANS_UI.hasUnconfirmed()'),true);
}
// Even an apparently complete reply must not be consumed by a same-principal
// replacement object or an in-place status change while it was in flight.
for(const change of ['replacement','status']){
 const d=makeCtx({crypto:webcrypto});d.ctx.__change=change;
 d.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-user',username:'synthetic.user',roleId:'caregiver',countyId:'kisumu',status:'active'};
   AUTH.session={};SYNC.sessionToken='synthetic-token';render=()=>{};globalThis.__answer=null;
   SYNC._json=(_url,opts)=>new Promise(resolve=>{const requestId=JSON.parse(opts.body).requestId;
     __answer=()=>resolve({ok:true,status:200,body:{ok:true,requestId,record:{id:'synthetic'},rev:2}});});`);
 const task=d.run(`EQUIPMENT_LOANS_UI.send('request',{assetId:'synthetic',quantity:1})`);
 d.run(`if(__change==='replacement')AUTH.user={...AUTH.user};else AUTH.user.status='inactive';__answer();`);
 await task;assert.equal(d.run('EQUIPMENT_LOANS_UI.hasUnconfirmed()'),true,change);
 assert.ok(d.run('EQUIPMENT_LOANS_UI.current().pending'),change+' keeps the request');
}
console.log('Equipment recovery: receipt-only confirmation, restored/missing receipt, strict acknowledgements, sign-out and scope/session isolation passed.');
