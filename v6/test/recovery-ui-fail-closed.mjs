/* Every browser-facing onboarding and county-recovery path must fail closed
   when the shared authority is unavailable or refuses the request. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {makeCtx}=require('./dom');
const {run}=makeCtx();

run(`
  DB.load(); DB.seedDemo();
  registerCountyUrgentActions();
  const __admin=(DB.db.users||[]).find(u=>u.roleId==='countyadmin');
  AUTH.user=__admin;
  DB.db.accountRequests=[{id:'synthetic-offline-account-request',name:'Synthetic Offline Applicant',roleId:'caregiver',countyId:__admin.countyId,status:'open'}];
  DB.db.recoveryRequests=[{id:'synthetic-offline-recovery-request',username:'caregiver.nyalenda',countyId:__admin.countyId,status:'open'}];
  DB.db.pendingActivations=[{id:'legacy-act',username:'caregiver.nyalenda',code:'ACT-LEGACY-LOCAL',used:false,expiresAt:'2099-01-01T00:00:00Z'}];
  DB.db.emergencyCodes=[{id:'legacy-emg',username:'caregiver.nyalenda',code:'EMG-LEGACY-LOCAL',used:false,expiresAt:'2099-01-01T00:00:00Z'}];
  globalThis.__saveCount=0; DB.save=()=>{__saveCount++};
  globalThis.__calls=[];
  SYNC.available=()=>false; SYNC.sessionToken=''; SYNC._json=async(route)=>{__calls.push(route);return {ok:false,body:{error:'synthetic refusal'}}};
`);
const snapshot=()=>run(`JSON.stringify({users:DB.db.users,accountRequests:DB.db.accountRequests,recoveryRequests:DB.db.recoveryRequests,
  pendingActivations:DB.db.pendingActivations,emergencyCodes:DB.db.emergencyCodes,creds:DB.creds})`);
const before=snapshot();

await run(`ACTIONS['county-approve-req']({id:'synthetic-offline-account-request'})`);
await run(`ACTIONS['county-resolve-rec']({id:'synthetic-offline-recovery-request'})`);
for(const [label,result] of [
  ['governance onboarding',await run(`GOV6.issueActivation(AUTH.user,'synthetic-offline-account-request','synthetic.offline','caregiver')`)],
  ['governance recovery',await run(`GOV6.issueEmergency(AUTH.user,'caregiver.nyalenda')`)],
  ['legacy master export',await run(`GOV6.generateMasterSheet(AUTH.user)`)],
]){
  assert.equal(result?.ok,false,`${label} is refused offline`);
  assert.match(String(result?.error||''),/disabled|unavailable|paused|server-owned/i,`${label} explains the fail-closed result`);
}
await run(`ACTIONS['gov-export-master']()`);
const strong='Ward#Orbit2027!Safe9';
await run(`FORMS.activate6({get:k=>({username:'caregiver.nyalenda',code:'ACT-LEGACY-LOCAL',password:${JSON.stringify(strong)},password2:${JSON.stringify(strong)}}[k]||'')})`);
await run(`FORMS.emergency6({get:k=>({username:'caregiver.nyalenda',code:'EMG-LEGACY-LOCAL',password:'Forged#Replacement2038!Safe'}[k]||'')})`);
await run(`FORMS.request6({get:k=>({name:'Synthetic Offline Request',phone:'0700000000',jobTitle:'Caregiver',countyId:'kisumu',departmentId:'ministry',justification:'synthetic'}[k]||'')})`);
await run(`FORMS.forgot6({get:k=>({username:'caregiver.nyalenda',countyId:'kisumu'}[k]||'')})`);
assert.equal(snapshot(),before,'offline attempts leave account, credentials, request queues and legacy codes unchanged');
assert.equal(run('__saveCount'),0,'no offline action saves a local credential change');
assert.deepEqual(JSON.parse(run('JSON.stringify(__calls)')),[],'no shared route is claimed when transport is unavailable');
assert.match(run('LOGIN6.error'),/not sent or saved locally|not sent or saved locally|not available|paused/i);

/* A reachable transport that refuses must also never trigger a browser fallback. */
run(`SYNC.available=()=>true;SYNC.sessionToken='synthetic-session';SYNC._json=async(route)=>{__calls.push(route);return {ok:false,status:409,body:{error:'synthetic server pause'}}};`);
const onlineBefore=snapshot();
const onlineIssue=await run(`GOV6.issueActivation(AUTH.user,'synthetic-offline-account-request','synthetic.offline','caregiver')`);
assert.equal(onlineIssue.ok,false);
await run(`ACTIONS['county-approve-req']({id:'synthetic-offline-account-request'})`);
await run(`ACTIONS['county-resolve-rec']({id:'synthetic-offline-recovery-request'})`);
await run(`FORMS.activate6({get:k=>({username:'caregiver.nyalenda',code:'ACT-LEGACY-LOCAL',password:${JSON.stringify(strong)},password2:${JSON.stringify(strong)}}[k]||'')})`);
assert.equal(snapshot(),onlineBefore,'a server refusal never falls back to local credentials or queue status');
assert.equal(run('__saveCount'),0);
assert.deepEqual(JSON.parse(run('JSON.stringify(__calls)')),
  ['api/credentials/activation','api/credentials/activation','api/credentials/emergency','api/public/activate']);

const countyUi=fs.readFileSync(new URL('../src/views_admin.js',import.meta.url),'utf8');
assert.doesNotMatch(countyUi,/24\s*h\s*EMG|24-hour Emergency Code|WhatsApp temporary password|issued urgent temporary reset/i);
assert.match(countyUi,/Shared password reset paused/);
assert.match(countyUi,/No local password, emergency code or shared reset is issued/);
const hub=fs.readFileSync(new URL('../src/hub6.js',import.meta.url),'utf8');
assert.doesNotMatch(hub,/DB\.db\.pendingActivations\s*=|DB\.db\.emergencyCodes\s*=|randomCode\(['"]ACT|randomCode\(['"]EMG/);
const entry=fs.readFileSync(new URL('../src/entry6.js',import.meta.url),'utf8');
assert.doesNotMatch(entry,/DB\.db\.pendingActivations|DB\.db\.emergencyCodes/);

console.log('recovery-ui-fail-closed: no offline/local account, password, activation proof or recovery proof issuance; stale county reset claims removed');
