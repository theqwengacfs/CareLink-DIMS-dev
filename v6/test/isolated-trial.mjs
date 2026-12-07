import {isSnapshotRead} from './kv-primary-read.cjs';
import {dispatchWithDeviceCookie} from './device-cookies.cjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {indexedDB} from 'fake-indexeddb';
import {openExperimentalStore,createVault,unlockVault} from '../experimental/encrypted-queue-store.mjs';
import {emptyExperimentalJournal,appendExperimentalOperation,markExperimentalAttempt,recordExperimentalMockReceipt,appendExperimentalTrialRecord,markExperimentalBatchAttempt,buildExperimentalTrialBatch,recordExperimentalBatchMockReceipts} from '../experimental/operation-journal.mjs';
import {sendSyntheticDeviceTrialBatch} from '../experimental/device-trial-transport.mjs';

// No network or production KV: all commands are intercepted by this fixture.
const kv = new Map();
let failCas=false,competeCas=false,loseCasResponse=false;
const answer=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
globalThis.fetch=async(input,init={})=>{
  const url=new URL(String(input));
  assert.equal(url.origin,'https://trial-store.test','trial must not fall back to the normal KV variables');
  assert.equal(init.headers?.Authorization,'Bearer isolated-fixture-token');
  if(url.pathname.startsWith('/del/')) {kv.delete(decodeURIComponent(url.pathname.slice(5)));return answer({result:1});}
  const [op,...a]=JSON.parse(init.body);
  if(op==='EXISTS') return answer({result:kv.has(a[0])?1:0});
  if(op==='GET') return answer({result:kv.get(a[0])??null});
  if(op==='SET') {if(a.includes('NX')&&kv.has(a[0])) return answer({result:null});kv.set(a[0],String(a[1]));return answer({result:'OK'});}
  if(op==='EVAL'){
    const [script,count,key,...args]=a;assert.equal(Number(count),1);
    if(isSnapshotRead(script)){
      assert.equal(key,'carelink_trial_cloud_v1');
      const value=kv.get(key);
      if(value==null)return answer({result:['missing',null]});
      const digest=crypto.createHash('sha1').update(value).digest('hex');
      return answer({result:[digest,digest===args[0]?null:value]});
    }
    if(script==="return redis.call('GET', KEYS[1])")return answer({result:kv.get(key)??null});
    if(script.includes('redis.sha1hex')){
      if(failCas)return answer({error:'Synthetic quota exceeded'},429);
      if(competeCas){competeCas=false;kv.set(key,kv.get(key)+' ');}
      const old=kv.get(key),digest=old===undefined?'missing':crypto.createHash('sha1').update(old).digest('hex');
      if(digest!==args[0])return answer({result:old===args[1]?2:0});
      kv.set(key,args[1]);
      if(loseCasResponse){loseCasResponse=false;return answer({error:'Synthetic quota exceeded after commit'},429);}
      return answer({result:1});
    }
    if(kv.get(key)!==String(args[0]))return answer({result:0});
    if(script.includes('DEL')){kv.delete(key);return answer({result:1});}
    if(script.includes('EXPIRE'))return answer({result:1});
  }
  throw Error('Unexpected mock KV command '+op);
};
process.env.CARELINK_TRIAL_MODE='isolated-v1';
process.env.CARELINK_TRIAL_HOST='trial.example.test';
process.env.CARELINK_TRIAL_SETUP_SECRET='fixture-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
process.env.CARELINK_TRIAL_KV_REST_API_URL='https://trial-store.test';
process.env.CARELINK_TRIAL_KV_REST_API_TOKEN='isolated-fixture-token';
process.env.KV_REST_API_URL='https://production-never.test';
process.env.KV_REST_API_TOKEN='production-fixture-token';
process.env.CARELINK_TRIAL_MODE='typo';
const {default:invalidHandler}=await import('../../api/index.js?invalid-trial-config');
let invalidStatus=0,invalidBody='';
await invalidHandler({url:'/api/health',method:'GET',headers:{host:'trial.example.test'}},{set statusCode(v){invalidStatus=v},get statusCode(){return invalidStatus},setHeader(){},end(v){invalidBody=v}});
assert.equal(invalidStatus,503);assert.equal(JSON.parse(invalidBody).code,'trial_mode_invalid');assert.equal(kv.size,0);
process.env.CARELINK_TRIAL_MODE='isolated-v1';
const {default:handler,__resetCloudCachesForTests}=await import('../../api/index.js');
function browser(host='trial.example.test'){
  const jar={cookie:''};
  return {jar,async call(route,{method='GET',body={},token='',headers={}}={}){
    const req={url:'/api/'+route,method,headers:{host,...(token?{'x-carelink-session':token}:{}),...headers},body,on(){}};
    let status=0,raw='';const responseHeaders={};
    const res={set statusCode(v){status=v},get statusCode(){return status},setHeader(k,v){responseHeaders[k.toLowerCase()]=v},end(v){raw=v||''}};
    await dispatchWithDeviceCookie(handler,req,res,jar);
    return {status,body:raw?JSON.parse(raw):{},headers:responseHeaders};
  }};
}
const initHeaders={'x-carelink-trial-setup-secret':process.env.CARELINK_TRIAL_SETUP_SECRET};
const chief=browser(),staff=browser(),stranger=browser();
let r=await browser('care-link-dims-dev-three.vercel.app').call('health');
assert.equal(r.body.code,'trial_host_invalid');
process.env.CARELINK_TRIAL_HOST='care-link-dims-dev-three.vercel.app';
r=await browser('care-link-dims-dev-three.vercel.app').call('health');assert.equal(r.body.code,'trial_host_invalid','even an explicitly configured official host is forbidden');
process.env.CARELINK_TRIAL_HOST='trial.example.test';
const token=process.env.CARELINK_TRIAL_KV_REST_API_TOKEN;
delete process.env.CARELINK_TRIAL_KV_REST_API_TOKEN;
r=await chief.call('health');assert.equal(r.body.code,'kv_required','normal KV configuration is not a trial fallback');
process.env.CARELINK_TRIAL_KV_REST_API_TOKEN=token;
const secret=process.env.CARELINK_TRIAL_SETUP_SECRET;process.env.CARELINK_TRIAL_SETUP_SECRET='short';
r=await chief.call('health');assert.equal(r.body.code,'trial_setup_secret_required');process.env.CARELINK_TRIAL_SETUP_SECRET=secret;
kv.set('carelink_cloud_v66','protected live fixture');
r=await chief.call('trial/initialize',{method:'POST',headers:initHeaders});
assert.equal(r.body.code,'trial_live_store_detected');
assert.equal(kv.get('carelink_cloud_v66'),'protected live fixture');assert.equal(kv.size,1);
kv.delete('carelink_cloud_v66');
assert.equal((await chief.call('trial/initialize',{method:'POST'})).body.code,'trial_setup_denied');
assert.equal((await chief.call('setup',{method:'POST'})).body.code,'trial_setup_locked');
assert.equal((await chief.call('setup/reset-first-run',{method:'POST'})).body.code,'trial_setup_locked');
assert.equal((await chief.call('setup/activate-global',{method:'POST'})).body.code,'trial_setup_locked');
r=await chief.call('health');assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.trialMode,true);assert.equal(r.body.setup,false);
console.log('Trial isolation, host and unauthorized setup checks passed; generating full synthetic reference...');
r=await chief.call('trial/initialize',{method:'POST',headers:initHeaders});
assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal(r.body.counts.patients,4000);assert.equal(r.body.quality.passed,true);assert.ok(r.body.issued.length>=20);
assert.equal(r.body.issued.filter(u=>u.roleId==='chief').length,1);
assert.ok(!kv.has('carelink_cloud_v66'));assert.ok(kv.has('carelink_trial_cloud_v1'));
const issued=r.body.issued, admin=issued.find(u=>u.roleId==='chief');
const account=issued.find(u=>u.roleId==='mcm'&&u.countyId==='kisumu');assert.ok(account);
const snapshot=kv.get('carelink_trial_cloud_v1');
assert.equal((await chief.call('trial/initialize',{method:'POST',headers:initHeaders})).body.code,'trial_already_initialized');
assert.equal(kv.get('carelink_trial_cloud_v1'),snapshot,'initialization never replaces an existing trial');
__resetCloudCachesForTests();
r=await chief.call('auth/login',{method:'POST',body:{username:admin.username,password:admin.password}});assert.equal(r.status,200,JSON.stringify(r.body));const chiefToken=r.body.token;
assert.equal((await stranger.call('state',{token:chiefToken})).status,401,'session stays bound to its approved browser');
r=await chief.call('admin/staff-accounts',{token:chiefToken});assert.equal(r.status,200);
assert.ok(r.body.rows.every(row=>/^Synthetic (Staff|trial seat)/.test(row.name)), 'trial credential console never exposes real roster names');
assert.ok(r.body.rows.some(row=>row.username==='mcm.homabay' && !row.unconfirmed),'synthetic placeholder seats do not imply a real appointment');
r=await chief.call('admin/staff-accounts/mailbox',{method:'POST',token:chiefToken,body:{password:admin.password}});assert.equal(r.body.code,'trial_mailbox_disabled');
r=await chief.call('admin/staff-accounts/export',{method:'POST',token:chiefToken,body:{password:admin.password,confirm:'ISSUE TEMPORARY PASSWORDS',usernames:['nurse.homabay']}});
assert.equal(r.status,200,JSON.stringify(r.body));assert.match(r.body.rows[0].name,/^Synthetic trial seat/);assert.ok(r.body.rows[0].temporaryPassword);
r=await chief.call('state/collection?name=users',{token:chiefToken});assert.equal(r.status,200);
assert.ok(r.body.records.find(u=>u.username==='nurse.homabay').synthetic,'reissuing does not mark trial staff as real');
r=await staff.call('auth/login',{method:'POST',body:{username:account.username,password:account.password,loginAttemptId:'trial-fixture-attempt'}});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.mustChange,true);const staffToken=r.body.token;
assert.equal((await staff.call('state',{token:staffToken})).body.code,'password_change_required');
r=await staff.call('auth/change-password',{method:'POST',token:staffToken,body:{current:account.password,password:'Trial#Private2028!'}});assert.equal(r.status,200,JSON.stringify(r.body));
r=await staff.call('state/collection?name=patients&limit=1',{token:staffToken});assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal(r.body.total,4000,'lead Kisumu MCM has its established two-county scope');

// Exercise referral commands against the real server handler and mocked KV.
// This is an isolated synthetic trial, not a hosted application or account test.
process.env.CARELINK_WORKSPACE_FLOWS_TRIAL='experimental-v1';
const referralAdminAccount=issued.find(u=>u.roleId==='countyadmin'&&u.countyId==='kisumu');
const referralCccAccount=issued.find(u=>u.roleId==='ccc.clinician'&&u.countyId==='kisumu');
assert.ok(referralAdminAccount&&referralCccAccount,'synthetic referral seats must be available');
async function signedTrialSeat(seat){
 const b=browser();let login=await b.call('auth/login',{method:'POST',body:{username:seat.username,password:seat.password}});
 assert.equal(login.status,200,JSON.stringify(login.body));const t=login.body.token;
 if(login.body.mustChange){const changed=await b.call('auth/change-password',{method:'POST',token:t,body:{current:seat.password,password:'Synthetic#Private2041!'+seat.roleId}});assert.equal(changed.status,200,JSON.stringify(changed.body));}
 return {b,t};
}
const referralAdmin=await signedTrialSeat(referralAdminAccount),referralCcc=await signedTrialSeat(referralCccAccount);
const workflow=(browserClient,token,command,payload,requestId)=>browserClient.call('workspace-flows',{method:'POST',token,body:{command,payload,requestId}});
const decoded=()=>{const raw=JSON.parse(kv.get('carelink_trial_cloud_v1'));return raw.format==='carelink-cloud-gzip-v1'?JSON.parse(zlib.gunzipSync(Buffer.from(raw.data,'base64'))):raw;};
const beforeFlow=decoded(),accountsBefore=JSON.stringify([beforeFlow.creds,beforeFlow.db.users]);
const deskId=beforeFlow.db.users.find(u=>u.username===referralCccAccount.username)?.id;assert.ok(deskId);
const testPatient=beforeFlow.db.patients.find(p=>p.countyId==='kisumu'&&p.areaId&&p.id);assert.ok(testPatient);
const facility=beforeFlow.db.referralEntities.find(f=>f.county==='Kisumu'&&f.status==='verified'&&f.active===true);assert.ok(facility);
assert.equal((await workflow(referralAdmin.b,referralAdmin.t,'desk.authorize',{id:deskId,facilityId:facility.id},'synthetic-auth-001')).body.code,'desk_order');
r=await workflow(staff,staffToken,'desk.permit',{id:deskId,facilityId:facility.id},'synthetic-permit-001');assert.equal(r.status,200,JSON.stringify(r.body));
r=await workflow(referralAdmin.b,referralAdmin.t,'desk.authorize',{id:deskId,facilityId:facility.id},'synthetic-auth-002');assert.equal(r.status,200,JSON.stringify(r.body));
r=await referralCcc.b.call('workspace-flows/patients?q='+encodeURIComponent(testPatient.id),{token:referralCcc.t});
assert.equal(r.status,200,JSON.stringify(r.body));assert.ok(r.body.patients.some(p=>p.id===testPatient.id));
const referralPayload={patientId:testPatient.id,facilityId:facility.id,notes:'Synthetic referral'};
const cancel=await referralCcc.b.call('workspace-flows/cancel',{method:'POST',token:referralCcc.t,body:{requestId:'synthetic-cancel-001'}});
assert.deepEqual(cancel.body,{ok:true,requestId:'synthetic-cancel-001',outcome:'cancelled',command:'referral.cancelled'});
assert.equal((await workflow(referralCcc.b,referralCcc.t,'referral.submit',referralPayload,'synthetic-cancel-001')).body.code,'request_id_reused');
loseCasResponse=true;
let lostCancel=await referralCcc.b.call('workspace-flows/cancel',{method:'POST',token:referralCcc.t,body:{requestId:'synthetic-cancel-002'}});assert.equal(lostCancel.status,503);
let cancelledReceipt=await referralCcc.b.call('workspace-flows/receipt?requestId=synthetic-cancel-002',{token:referralCcc.t});
assert.equal(cancelledReceipt.body.command,'referral.cancelled');
lostCancel=await referralCcc.b.call('workspace-flows/cancel',{method:'POST',token:referralCcc.t,body:{requestId:'synthetic-cancel-002'}});assert.equal(lostCancel.body.outcome,'cancelled');
assert.equal((await workflow(referralCcc.b,referralCcc.t,'referral.submit',referralPayload,'synthetic-cancel-002')).body.code,'request_id_reused');
loseCasResponse=true;
r=await workflow(referralCcc.b,referralCcc.t,'referral.submit',referralPayload,'synthetic-referral-001');assert.equal(r.status,503);
let receipt=await referralCcc.b.call('workspace-flows/receipt?requestId=synthetic-referral-001',{token:referralCcc.t});
assert.equal(receipt.status,200);assert.deepEqual(receipt.body,{ok:true,found:true,requestId:'synthetic-referral-001',command:'referral.submit'});
receipt=await referralAdmin.b.call('workspace-flows/receipt?requestId=synthetic-referral-001',{token:referralAdmin.t});assert.deepEqual(receipt.body,{ok:true,found:false});
const afterLost=kv.get('carelink_trial_cloud_v1');
r=await workflow(referralCcc.b,referralCcc.t,'referral.submit',referralPayload,'synthetic-referral-001');assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.duplicate,true);
assert.equal(kv.get('carelink_trial_cloud_v1'),afterLost,'an exact retry after a lost acknowledgement must not create another referral');
const flowState=decoded();assert.equal(flowState.workspaceFlowLedger.referrals.length,1);assert.equal(JSON.stringify([flowState.creds,flowState.db.users]),accountsBefore,'referral commands must not replace accounts or credentials');
const referralId=flowState.workspaceFlowLedger.referrals[0].id;
assert.equal((await workflow(referralAdmin.b,referralAdmin.t,'referral.approve',{id:referralId},'synthetic-approve-001')).status,403);
r=await workflow(staff,staffToken,'referral.approve',{id:referralId},'synthetic-approve-002');assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal(decoded().workspaceFlowLedger.referrals[0].status,'approved');
assert.equal((await stranger.call('workspace-flows/patients?q=synthetic')).status,401);
delete process.env.CARELINK_WORKSPACE_FLOWS_TRIAL;
const homaAccount=issued.find(u=>u.roleId==='caregiver'&&u.countyId==='homabay');assert.ok(homaAccount);
const other=browser();
r=await other.call('auth/login',{method:'POST',body:{username:homaAccount.username,password:homaAccount.password,loginAttemptId:'trial-second-attempt'}});assert.equal(r.status,200);const otherToken=r.body.token;
r=await other.call('auth/change-password',{method:'POST',token:otherToken,body:{current:homaAccount.password,password:'Trial#Second2028!'}});assert.equal(r.status,200);
r=await other.call('state/collection?name=patients&limit=1',{token:otherToken});assert.equal(r.status,200);assert.ok(r.body.total>0&&r.body.total<4000,'caregiver must not read outside the assigned area');
const patient=r.body.records[0];assert.equal(patient.countyId,'homabay');
r=await other.call('state',{method:'PUT',token:otherToken,body:{patches:[{c:'patients',id:patient.id,set:{trialNote:'Synthetic shared-edit test'},before:{trialNote:patient.trialNote??null}}]}});
assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.rejected.length,0,JSON.stringify(r.body.rejected));
r=await staff.call('state/collection?name=patients',{token:staffToken});assert.equal(r.status,200);
assert.equal(r.body.records.find(p=>p.id===patient.id)?.trialNote,'Synthetic shared-edit test','second account sees the shared saved update');
// Narrow server receipt protocol: synthetic boolean only, no production route
// or real queue integration. This exercises actual authenticated handler + CAS.
const operation=(client,token,body)=>client.call('sync-trial/operation',{method:'POST',token,body});
const firstOp={requestId:'a'.repeat(32),expectedVersion:0,value:true};
assert.equal((await operation(staff,staffToken,firstOp)).status,404,'trial receipt experiment is off by default');
const batchOperation=(client,token,body)=>client.call('sync-trial/batch',{method:'POST',token,body});
const deviceBatch=(client,token,body)=>client.call('sync-trial/device-batch',{method:'POST',token,body});
assert.equal((await batchOperation(staff,staffToken,{operations:[]})).status,404,'trial batch is off by default');
assert.equal((await deviceBatch(staff,staffToken,{operations:[]})).status,404,'device-bound trial is off by default');
process.env.CARELINK_SYNC_RECEIPT_TRIAL='experimental-v1';
assert.equal((await operation(stranger,'',firstOp)).status,401);
assert.equal((await operation(stranger,staffToken,firstOp)).status,401,'receipt endpoint respects device/session binding');
assert.equal((await operation(staff,staffToken,{...firstOp,clinical:'not allowed'})).status,400);
const first=await operation(staff,staffToken,firstOp);
assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.duplicate,false);
assert.equal(first.body.receipt.id,firstOp.requestId);assert.match(first.body.receipt.digest,/^[0-9a-f]{64}$/);assert.equal(first.body.receipt.resultVersion,1);
const afterFirst=kv.get('carelink_trial_cloud_v1');
const retry=await operation(staff,staffToken,firstOp); // Simulates losing the first response.
assert.equal(retry.status,200);assert.equal(retry.body.duplicate,true);assert.deepEqual(retry.body.receipt,first.body.receipt);
assert.equal(kv.get('carelink_trial_cloud_v1'),afterFirst,'receipt replay does not cause another commit');
assert.equal((await operation(staff,staffToken,{...firstOp,value:false})).body.code,'request_id_conflict');
assert.equal((await operation(other,otherToken,firstOp)).body.code,'request_id_conflict','another account cannot use the ID to read a receipt');
assert.equal((await operation(staff,staffToken,{requestId:'b'.repeat(32),expectedVersion:0,value:false})).body.code,'version_conflict');
let second={requestId:'b'.repeat(32),expectedVersion:1,value:false};
failCas=true;const beforeFailure=kv.get('carelink_trial_cloud_v1');
assert.equal((await operation(staff,staffToken,second)).status,503);failCas=false;
assert.equal(kv.get('carelink_trial_cloud_v1'),beforeFailure,'failed CAS commits neither data nor receipt');
competeCas=true;
assert.equal((await operation(staff,staffToken,second)).body.code,'state_conflict','competing primary snapshot refuses the whole commit');
const savedSecond=await operation(staff,staffToken,second);assert.equal(savedSecond.status,200,JSON.stringify(savedSecond.body));assert.equal(savedSecond.body.receipt.resultVersion,2);
const lateRetry=await operation(staff,staffToken,firstOp);assert.deepEqual(lateRetry.body.receipt,first.body.receipt,'a later change does not alter the first durable receipt');
const third={requestId:'c'.repeat(32),expectedVersion:2,value:true};
loseCasResponse=true;
assert.equal((await operation(staff,staffToken,third)).status,503,'an unacknowledged provider response is not a success');
const afterUnknown=kv.get('carelink_trial_cloud_v1');
const recovered=await operation(staff,staffToken,third);
assert.equal(recovered.status,200,JSON.stringify(recovered.body));assert.equal(recovered.body.duplicate,true);
assert.equal(recovered.body.receipt.resultVersion,3);
assert.equal(kv.get('carelink_trial_cloud_v1'),afterUnknown,'a committed write with a lost provider response is not applied twice');
// End-to-end synthetic exercise only: persist a trial operation and its
// unknown state before sending; lose the response, reload, then compare the
// server receipt against the exact trial payload before recording a mock result.
const vaultDb=await openExperimentalStore(indexedDB,'synthetic-trial-receipt-journal');
const identity={installationId:'synthetic-trial',accountId:'synthetic-other-account',deviceId:'synthetic-device'};
const phrase='Synthetic trial vault phrase!';
const created=await createVault(vaultDb,crypto.webcrypto,identity,phrase,emptyExperimentalJournal());
let journal=await unlockVault(vaultDb,crypto.webcrypto,created.id,identity,phrase);
const queued=await appendExperimentalOperation(vaultDb,crypto.webcrypto,journal,'trial.boolean',{expectedVersion:0,value:true});
journal=await markExperimentalAttempt(vaultDb,crypto.webcrypto,queued.handle,queued.id);
let item=journal.payload.operations[0];assert.equal(item.state,'unknown');
const request={requestId:item.id,...item.body};
assert.equal((await operation(other,otherToken,request)).status,200); // response deliberately dropped by the test
journal=await unlockVault(vaultDb,crypto.webcrypto,created.id,identity,phrase);item=journal.payload.operations[0];
assert.equal(item.state,'unknown');
const response=await operation(other,otherToken,request);assert.equal(response.body.duplicate,true);
const expectedDigest=crypto.createHash('sha256').update(JSON.stringify({version:1,...item.body})).digest('hex');
assert.equal(response.body.receipt.id,item.id);assert.equal(response.body.receipt.digest,expectedDigest);
journal=await recordExperimentalMockReceipt(vaultDb,crypto.webcrypto,journal,{id:item.id,digest:item.digest,outcome:'accepted'});
assert.equal(journal.payload.operations[0].state,'accepted');assert.deepEqual(journal.payload.operations[0].body,{expectedVersion:0,value:true});
// The expanded synthetic batch path commits per-operation outcomes in one CAS.
// Its shared digest is identical to the encrypted journal's canonical digest.
const batchIds=[];
for(const body of [{recordId:'d'.repeat(32),expectedVersion:0,value:true},{recordId:'d'.repeat(32),expectedVersion:0,value:false},{recordId:'e'.repeat(32),expectedVersion:0,value:true}]){
 const added=await appendExperimentalTrialRecord(vaultDb,crypto.webcrypto,journal,body);journal=added.handle;batchIds.push(added.id);
}
journal=await markExperimentalBatchAttempt(vaultDb,crypto.webcrypto,journal,batchIds);
const batchRequest=await buildExperimentalTrialBatch(crypto.webcrypto,journal,batchIds);
assert.equal((await batchOperation(stranger,otherToken,batchRequest)).status,401);
assert.equal((await batchOperation(other,otherToken,{operations:[]})).status,400);
loseCasResponse=true;
assert.equal((await batchOperation(other,otherToken,batchRequest)).status,503,'post-commit transport failure remains unknown');
const committedBatch=kv.get('carelink_trial_cloud_v1');
journal=await unlockVault(vaultDb,crypto.webcrypto,created.id,identity,phrase);
const batchRetry=await batchOperation(other,otherToken,await buildExperimentalTrialBatch(crypto.webcrypto,journal,batchIds));
assert.equal(batchRetry.status,200,JSON.stringify(batchRetry.body));assert.equal(batchRetry.body.duplicate,true);
assert.deepEqual(batchRetry.body.receipts.map(x=>x.outcome),['applied','conflict','applied']);
assert.equal(kv.get('carelink_trial_cloud_v1'),committedBatch,'retry returns receipts without applying any operation again');
assert.equal((await batchOperation(staff,staffToken,batchRequest)).body.code,'request_id_conflict','other accounts cannot replay a receipt');
await assert.rejects(recordExperimentalBatchMockReceipts(vaultDb,crypto.webcrypto,journal,batchIds,batchRetry.body.receipts.slice(0,2)),e=>e.code==='invalid_receipt');
assert.ok(journal.payload.operations.filter(x=>batchIds.includes(x.id)).every(x=>x.state==='unknown'));
journal=await recordExperimentalBatchMockReceipts(vaultDb,crypto.webcrypto,journal,batchIds,batchRetry.body.receipts);
assert.deepEqual(journal.payload.operations.filter(x=>batchIds.includes(x.id)).map(x=>x.state),['accepted','conflict','accepted']);
const batchFail={operations:[{id:'f'.repeat(32),recordId:'f'.repeat(32),expectedVersion:0,value:true}]};
failCas=true;const beforeBatchFailure=kv.get('carelink_trial_cloud_v1');
assert.equal((await batchOperation(other,otherToken,batchFail)).status,503);failCas=false;
assert.equal(kv.get('carelink_trial_cloud_v1'),beforeBatchFailure);
competeCas=true;assert.equal((await batchOperation(other,otherToken,batchFail)).body.code,'state_conflict');
assert.equal((await batchOperation(other,otherToken,batchFail)).status,200);
vaultDb.close();
const rogue=await other.call('state',{method:'PUT',token:otherToken,body:{patches:[{c:'syncReceiptTrial',id:'forged',set:{value:true}}]}});
assert.equal(rogue.body.rejected[0].reason,'server_owned_security');
const rogueBatch=await other.call('state',{method:'PUT',token:otherToken,body:{patches:[{c:'syncBatchTrial',id:'forged',set:{value:true}}]}});
assert.equal(rogueBatch.body.rejected[0].reason,'server_owned_security');
const scoped=await other.call('state',{token:otherToken});assert.equal(scoped.body.db.syncReceiptTrial,undefined,'the root trial ledger is not exposed in a normal snapshot');
assert.equal(scoped.body.db.syncBatchTrial,undefined,'batch receipts are not exposed through a generic snapshot');
assert.equal(JSON.stringify(scoped.body.db).includes(firstOp.requestId),false,'receipt IDs are not copied into the generic snapshot');

// A second trial ledger binds each synthetic receipt to the server-derived
// approved browser as well as the account. No client-supplied device is used.
const deviceOp={operations:[{id:'1'.repeat(32),recordId:'2'.repeat(32),expectedVersion:0,value:true}]};
assert.equal((await deviceBatch(stranger,staffToken,deviceOp)).status,401);
assert.equal((await deviceBatch(staff,staffToken,{...deviceOp,deviceId:'forged'})).status,400);
loseCasResponse=true;
assert.equal((await deviceBatch(staff,staffToken,deviceOp)).status,503);
const committedDevice=kv.get('carelink_trial_cloud_v1');
const deviceReceipt=await deviceBatch(staff,staffToken,deviceOp);
assert.equal(deviceReceipt.status,200,JSON.stringify(deviceReceipt.body));assert.equal(deviceReceipt.body.duplicate,true);
assert.equal(kv.get('carelink_trial_cloud_v1'),committedDevice,'response-loss retry does not reapply the synthetic device operation');
assert.equal((await deviceBatch(other,otherToken,deviceOp)).body.code,'request_id_conflict');
// The synthetic-only transport coordinates encrypted persistence and the
// actual device-bound handler. It does not itself authenticate a response.
const transportDb=await openExperimentalStore(indexedDB,'synthetic-device-handler-journal');
const transportIdentity={installationId:'synthetic-trial',accountId:account.username,deviceId:'synthetic-original-browser'};
const transportVault=await createVault(transportDb,crypto.webcrypto,transportIdentity,phrase,emptyExperimentalJournal());
let transportHandle=await unlockVault(transportDb,crypto.webcrypto,transportVault.id,transportIdentity,phrase);
const queuedDevice=await appendExperimentalTrialRecord(transportDb,crypto.webcrypto,transportHandle,{recordId:'7'.repeat(32),expectedVersion:0,value:true});
transportHandle=queuedDevice.handle;loseCasResponse=true;
let transported=await sendSyntheticDeviceTrialBatch({db:transportDb,crypto:crypto.webcrypto,handle:transportHandle,ids:[queuedDevice.id],mode:'begin',transport:wire=>deviceBatch(staff,staffToken,wire)});
assert.equal(transported.status,'unknown');assert.equal(transported.reason,'unconfirmed_response');
const afterDeviceUnknown=kv.get('carelink_trial_cloud_v1');
transportHandle=await unlockVault(transportDb,crypto.webcrypto,transportVault.id,transportIdentity,phrase);
transported=await sendSyntheticDeviceTrialBatch({db:transportDb,crypto:crypto.webcrypto,handle:transportHandle,ids:[queuedDevice.id],mode:'retry',transport:wire=>deviceBatch(other,otherToken,wire)});
assert.equal(transported.status,'unknown','another account cannot turn an uncertain operation into a mock receipt');
transported=await sendSyntheticDeviceTrialBatch({db:transportDb,crypto:crypto.webcrypto,handle:transported.handle,ids:[queuedDevice.id],mode:'retry',transport:wire=>deviceBatch(staff,staffToken,wire)});
assert.equal(transported.status,'mock-recorded');assert.equal(transported.handle.payload.operations[0].state,'accepted');
assert.equal(kv.get('carelink_trial_cloud_v1'),afterDeviceUnknown,'original browser retry returns the receipt without repeating the write');
transportDb.close();
const deviceFail={operations:[{id:'5'.repeat(32),recordId:'6'.repeat(32),expectedVersion:0,value:true}]};
failCas=true;const beforeDeviceFailure=kv.get('carelink_trial_cloud_v1');
assert.equal((await deviceBatch(staff,staffToken,deviceFail)).status,503);failCas=false;
assert.equal(kv.get('carelink_trial_cloud_v1'),beforeDeviceFailure,'device batch failed CAS saves neither value nor receipt');
competeCas=true;
assert.equal((await deviceBatch(staff,staffToken,deviceFail)).body.code,'state_conflict');
assert.deepEqual(JSON.parse(kv.get('carelink_trial_cloud_v1')),JSON.parse(beforeDeviceFailure),'device batch CAS race saves neither value nor receipt');
const savedDeviceFail=await deviceBatch(staff,staffToken,deviceFail);
assert.equal(savedDeviceFail.status,200);assert.equal(savedDeviceFail.body.receipts[0].outcome,'applied');
const blockedDeviceLedger=await other.call('state',{method:'PUT',token:otherToken,body:{patches:[{c:'syncDeviceBatchTrial',id:'forged',set:{value:true}}]}});
assert.equal(blockedDeviceLedger.body.rejected[0].reason,'server_owned_security');
const scopedAgain=await other.call('state',{token:otherToken});assert.equal(scopedAgain.body.db.syncDeviceBatchTrial,undefined);
assert.equal((await staff.call('auth/logout',{method:'POST',token:staffToken})).status,200);
const staffDeviceB=browser();
r=await staffDeviceB.call('auth/login',{method:'POST',body:{username:account.username,password:'Trial#Private2028!',loginAttemptId:'synthetic-second-device'}});
assert.equal(r.status,200,JSON.stringify(r.body));const secondDeviceToken=r.body.token;
const crossDevice=await deviceBatch(staffDeviceB,secondDeviceToken,deviceOp);
assert.equal(crossDevice.status,409);assert.equal(crossDevice.body.code,'request_id_conflict');assert.equal(crossDevice.body.receipts,undefined);
const fromSecond={operations:[{id:'3'.repeat(32),recordId:'2'.repeat(32),expectedVersion:0,value:false},
 {id:'4'.repeat(32),recordId:'2'.repeat(32),expectedVersion:1,value:false}]};
const resultSecond=await deviceBatch(staffDeviceB,secondDeviceToken,fromSecond);
assert.equal(resultSecond.status,200,JSON.stringify(resultSecond.body));
assert.deepEqual(resultSecond.body.receipts.map(x=>x.outcome),['conflict','applied'],'two devices share a version-checked account record');
const deviceProof=staffDeviceB.jar.cookie.split('=')[1];
const secondDeviceId=crypto.createHash('sha256').update(deviceProof).digest('hex');
r=await chief.call('admin/devices/decision',{method:'POST',token:chiefToken,body:{password:admin.password,deviceId:secondDeviceId,decision:'revoked'}});
assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal((await deviceBatch(staffDeviceB,secondDeviceToken,fromSecond)).status,401,'revocation blocks even an exact receipt retry');
r=await chief.call('admin/devices/decision',{method:'POST',token:chiefToken,body:{password:admin.password,deviceId:secondDeviceId,decision:'approved'}});
assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal((await deviceBatch(staffDeviceB,secondDeviceToken,fromSecond)).body.duplicate,true);
assert.equal((await staffDeviceB.call('auth/logout',{method:'POST',token:secondDeviceToken})).status,200);
r=await staff.call('auth/login',{method:'POST',body:{username:account.username,password:'Trial#Private2028!',loginAttemptId:'synthetic-return-first-device'}});
assert.equal(r.status,200,JSON.stringify(r.body));const restoredStaffToken=r.body.token;
const returned=await deviceBatch(staff,restoredStaffToken,deviceOp);
assert.equal(returned.status,200);assert.deepEqual(returned.body.receipts,deviceReceipt.body.receipts);
assert.equal((await deviceBatch(staff,restoredStaffToken,fromSecond)).body.code,'request_id_conflict');
// Retiring an account is rechecked before even a duplicate receipt is returned.
const raw=JSON.parse(kv.get('carelink_trial_cloud_v1'));
const trialState=raw.format==='carelink-cloud-gzip-v1'?JSON.parse(zlib.gunzipSync(Buffer.from(raw.data,'base64'))):raw;
trialState.creds[account.username].active=false;kv.set('carelink_trial_cloud_v1',JSON.stringify(trialState));__resetCloudCachesForTests();
assert.equal((await operation(staff,restoredStaffToken,firstOp)).status,401,'a revoked account cannot read an old receipt');
assert.equal((await batchOperation(staff,restoredStaffToken,batchRequest)).status,401,'a revoked account cannot retry a batch');
assert.equal((await deviceBatch(staff,restoredStaffToken,deviceOp)).status,401,'a revoked account cannot retry its device-bound receipt');
assert.ok([...kv.keys()].every(key=>key.startsWith('carelink_trial_')),'all writes stay in the trial namespace');
delete process.env.CARELINK_SYNC_RECEIPT_TRIAL;
console.log('Trial: isolated synthetic receipt, lost-response replay, CAS failure/conflict, revocation and namespace tests passed.');
