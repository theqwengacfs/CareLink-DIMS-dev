/* Real hosted handler with an isolated synthetic KV fixture; never live data. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),owner=f.tokens['caregiver.nairobird'],other=f.tokens['mcm.kisumu'];
const id=n=>n.toString(16).padStart(32,'0');
const body=(n,patches)=>({receipt:{version:'v1',id:id(n)},baseRev:f.state().rev,patches});
const send=(input,token=owner,extra={})=>f.call('state',{method:'PUT',token,body:input,...extra});
const batch=body(1,[{c:'visits',id:'synthetic-receipt-visit',set:{patientId:'long',notes:'SYNTHETIC_RECEIPT_PRIVATE'}},
 {c:'dqIssues',id:'synthetic-rejected',set:{status:'waived'}},null]);
f.loseNextCommitResponse();let r=await send(batch);assert.equal(r.status,503,'lost acknowledgement remains uncertain');
let stored=f.state();assert.equal(stored.db.visits.filter(x=>x.id==='synthetic-receipt-visit').length,1);
assert.equal(stored.syncWriteReceipts.receipts.length,1);const commitRev=stored.rev;
assert.doesNotMatch(JSON.stringify(stored.syncWriteReceipts),/SYNTHETIC_RECEIPT_PRIVATE|synthetic-receipt-visit/);
assert.deepEqual(stored.syncWriteReceipts.receipts[0].results,[{index:0,status:'processed'},
 {index:1,status:'rejected',reason:'quality_command_required'},{index:2,status:'rejected',reason:'invalid_patch'}]);
f.change(s=>{s.db.visits.find(x=>x.id==='synthetic-receipt-visit').notes='SYNTHETIC_LATER_EDIT';s.rev++;});
const changedRev=f.state().rev;
r=await send(batch);assert.equal(r.status,200);assert.equal(r.body.duplicate,true);assert.equal(r.body.receipt.commitRev,commitRev);
assert.deepEqual(r.body.receipt.results,stored.syncWriteReceipts.receipts[0].results);
assert.equal(f.state().rev,changedRev);assert.equal(f.state().db.visits.find(x=>x.id==='synthetic-receipt-visit').notes,'SYNTHETIC_LATER_EDIT');
assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_/);
const lookup=async(token,receiptId,extra={})=>f.call('state/receipt',{method:'POST',token,body:{id:receiptId},...extra});
r=await lookup(owner,id(1));assert.equal(r.status,200);assert.equal(r.body.receipt.commitRev,commitRev);assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_/);
const matched=async(input,token=owner,route='state/receipt')=>f.call(route,{method:'POST',token,body:input});
const matching={id:id(1),baseRev:batch.baseRev,patches:batch.patches};
r=await matched(matching);assert.equal(r.status,200);assert.equal(r.body.receipt.commitRev,commitRev);assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_/);
const mismatch={...matching,patches:[{...batch.patches[0],set:{...batch.patches[0].set,notes:'SYNTHETIC_DIFFERENT'}},...batch.patches.slice(1)]};
const unavailable=await lookup(other,id(1)),missing=await lookup(other,id(999));assert.equal(unavailable.status,404);assert.deepEqual(unavailable.body,missing.body);
r=await matched(mismatch);assert.equal(r.status,404);assert.deepEqual(r.body,missing.body);
assert.equal((await matched({...matching,baseRev:batch.baseRev+1})).status,404);
r=await matched(mismatch,owner,'state/receipt/cancel');assert.equal(r.status,409);assert.equal(r.body.code,'sync_receipt_conflict');assert.equal(f.state().rev,changedRev);
r=await matched(matching,owner,'state/receipt/cancel');assert.equal(r.status,200);assert.equal(r.body.cancelled,false);assert.equal(r.body.receipt.commitRev,commitRev);
assert.equal((await matched({...matching,patches:[]})).status,400);assert.equal((await matched({...matching,extra:'bad'})).status,400);
assert.equal((await matched({...matching,patches:[{big:'x'.repeat(513*1024)}]})).status,413);
assert.deepEqual((await matched(matching,other)).body,missing.body);
assert.equal((await lookup('',id(1))).status,401);assert.equal((await lookup(owner,id(1),{deviceJar:{cookie:''}})).status,401);
// A second independently approved device for the same account is not the
// original device. Populate a synthetic authenticated session directly.
const proof='Z'.repeat(43),deviceId=crypto.createHash('sha256').update(proof).digest('hex');
const secondToken='synthetic-second-device-token',secondJar={cookie:'carelink_device_v1='+proof};
f.change(s=>{s.devices[deviceId]={id:deviceId,status:'approved'};s.sessions[secondToken]={username:'caregiver.nairobird',userId:'fx-caregiver',
 roleId:'caregiver',deviceId,sessionEpoch:s.creds['caregiver.nairobird'].sessionEpoch,lastSeen:new Date().toISOString()};});
const second=await lookup(secondToken,id(1),{deviceJar:secondJar});assert.equal(second.status,404);assert.deepEqual(second.body,missing.body);
assert.equal((await send(batch,secondToken,{deviceJar:secondJar})).body.code,'sync_receipt_conflict');
f.change(s=>{delete s.sessions[secondToken];delete s.devices[deviceId];});
r=await send({...batch,patches:[{...batch.patches[0],set:{...batch.patches[0].set,notes:'SYNTHETIC_DIFFERENT'}}]});assert.equal(r.status,409);assert.equal(r.body.code,'sync_receipt_conflict');
r=await send(batch,other);assert.equal(r.status,409);assert.equal(r.body.code,'sync_receipt_conflict');
r=await send(batch,owner,{deviceJar:{cookie:''}});assert.equal(r.status,401);
assert.equal(f.state().rev,changedRev);
const later=body(2,[{c:'visits',id:'synthetic-next',set:{patientId:'long',notes:'SYNTHETIC_NEXT'}}]);
f.setWriteFailure(true);r=await send(later);f.setWriteFailure(false);assert.equal(r.status,503);
assert.equal(f.state().syncWriteReceipts.receipts.length,1);assert.ok(!f.state().db.visits.some(x=>x.id==='synthetic-next'));
r=await send(later);assert.equal(r.status,200);assert.equal(r.body.duplicate,false);assert.deepEqual(r.body.receipt.results,[{index:0,status:'processed'}]);
const concurrent=body(3,[{c:'visits',id:'synthetic-concurrent',set:{patientId:'long',notes:'SYNTHETIC_CONCURRENT'}}]);
f.onCommit(()=>f.change(s=>{s.db.meta.syntheticConcurrent='preserved';}));
r=await send(concurrent);assert.equal(r.status,409);assert.equal(f.state().db.meta.syntheticConcurrent,'preserved');
assert.ok(!f.state().db.visits.some(x=>x.id==='synthetic-concurrent'));assert.equal(f.state().syncWriteReceipts.receipts.length,2);
r=await send(concurrent);assert.equal(r.status,200);assert.equal(f.state().syncWriteReceipts.receipts.length,3);
// Generic clients cannot forge, replace or delete the server-only ledger.
r=await f.call('state',{method:'PUT',token:owner,body:{patches:[{c:'syncWriteReceipts',id:'x',set:{format:'fake'}}]}});
assert.equal(r.body.rejected[0].reason,'server_owned_security');assert.equal(f.state().syncWriteReceipts.receipts.length,3);
const before=JSON.stringify(f.state().syncWriteReceipts);
f.change(s=>{s.syncWriteReceipts.receipts.push({...s.syncWriteReceipts.receipts[0]});});
const corrupt=JSON.stringify(f.state().syncWriteReceipts),newBatch=body(4,[{c:'visits',id:'synthetic-invalid',set:{patientId:'long'}}]);
r=await send(newBatch);assert.equal(r.status,503);assert.equal(r.body.code,'sync_receipt_storage_invalid');
assert.equal(JSON.stringify(f.state().syncWriteReceipts),corrupt);assert.ok(!f.state().db.visits.some(x=>x.id==='synthetic-invalid'));
f.change(s=>{s.syncWriteReceipts=JSON.parse(before);});
for(const invalid of [{...newBatch,receipt:{version:'v1',id:'weak'}},{...newBatch,baseRev:-1},
 {...newBatch,patches:[]},{...newBatch,patches:Array(101).fill({c:'visits'})}]){
 r=await send(invalid);assert.equal(r.status,400);assert.equal(r.body.code,'sync_receipt_invalid');
}
const leak=await f.call('state',{token:owner});assert.equal(leak.status,200);assert.equal(leak.body.db.syncWriteReceipts,undefined);
// A degraded sharded root must never promote a prior generation missing later
// outcomes; it must preserve the root and require recovery instead.
const root=f.kv.get('carelink_cloud_v66'),current=f.state();
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
f.kv.set('synthetic-prior-sync-shard',zlib.gzipSync(Buffer.from(JSON.stringify(stored))).toString('base64'));
const broken=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:current.rev,saved:current.saved,shardCount:1,
 shardKeys:['synthetic-missing-sync-shard'],shardDigests:['bad'],prevShardKeys:['synthetic-prior-sync-shard'],
 snapshotDigest:sha(JSON.stringify(current)),head:{rev:current.rev,syncWriteReceiptsDigest:sha(JSON.stringify(current.syncWriteReceipts)),deltas:[]}});
const {__resetCloudCachesForTests}=await import('../../api/index.js');f.kv.set('carelink_cloud_v66',broken);__resetCloudCachesForTests();
try{assert.equal((await lookup(owner,id(1))).status,503);assert.equal(f.kv.get('carelink_cloud_v66'),broken);}
finally{f.kv.set('carelink_cloud_v66',root);__resetCloudCachesForTests();}
f.change(s=>{s.db.users.push({...s.db.users.find(u=>u.id==='fx-caregiver'),username:'synthetic-collision.localtest'});});
assert.equal((await lookup(owner,id(1))).status,403,'ambiguous account ID cannot receive receipt');
assert.equal((await send(batch)).status,403);f.change(s=>{s.db.users.pop();});
f.change(s=>{s.creds['caregiver.nairobird'].revokedAt='synthetic-revocation';});
assert.equal((await lookup(owner,id(1))).status,401);assert.equal((await send(batch)).status,401);
assert.equal(f.state().syncWriteReceipts.receipts.length,3);
console.log('Opt-in hosted sync batch receipts: atomic loss/retry, actor/device binding, partial outcomes, conflicts and corruption preservation passed.');
