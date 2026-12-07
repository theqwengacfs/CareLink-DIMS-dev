/* Isolated synthetic hosted fixture: cancellation fences do not erase work. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {clinicalFixture} from './clinical-api-fixture.mjs';
import {prepareSyncWriteReceipt,cancelSyncWriteReceipt} from '../../api/sync-write-receipts.mjs';
const f=await clinicalFixture(),owner=f.tokens['caregiver.nairobird'],other=f.tokens['mcm.kisumu'];
const id=n=>n.toString(16).padStart(32,'0');
const batch=n=>({receipt:{version:'v1',id:id(n)},baseRev:f.state().rev,patches:[
 {c:'visits',id:'synthetic-cancel-visit-'+n,set:{patientId:'long',notes:'SYNTHETIC_CANCEL_PRIVATE'}}]});
const send=(body,token=owner)=>f.call('state',{method:'PUT',token,body});
const cancel=(n,token=owner,extra={})=>f.call('state/receipt/cancel',{method:'POST',token,body:{id:id(n)},...extra});
const lookup=(n,token=owner)=>f.call('state/receipt',{method:'POST',token,body:{id:id(n)}});
const deviceId=crypto.createHash('sha256').update(f.jar.cookie.split('=')[1]).digest('hex');
let draft=batch(10),rev=f.state().rev;
let r=await cancel(10);assert.equal(r.status,200);assert.equal(r.body.cancelled,true);assert.equal(r.body.duplicate,false);
assert.equal(r.body.receipt.commitRev,rev+1);assert.equal(f.state().rev,rev+1);
assert.equal(f.state().syncWriteReceipts.receipts[0].cancelled,true);
assert.equal((await lookup(10)).body.receipt.cancelled,true);
r=await send(draft);assert.equal(r.status,409);assert.equal(r.body.code,'sync_receipt_cancelled');
assert.ok(!f.state().db.visits.some(x=>x.id==='synthetic-cancel-visit-10'));
rev=f.state().rev;r=await cancel(10);assert.equal(r.status,200);assert.equal(r.body.duplicate,true);assert.equal(f.state().rev,rev);
assert.equal((await lookup(10,other)).status,404);assert.equal((await cancel(10,other)).status,409);
assert.equal((await cancel(10,'')).status,401);
assert.equal((await cancel(10,owner,{deviceJar:{cookie:''}})).status,401);
assert.equal((await cancel(10,owner,{headers:{origin:'https://untrusted.test'}})).body.code,'origin_denied');
const proof='Y'.repeat(43),otherDevice=crypto.createHash('sha256').update(proof).digest('hex');
const otherJar={cookie:'carelink_device_v1='+proof},otherToken='synthetic-device-cancel-token';
f.change(s=>{s.devices[otherDevice]={id:otherDevice,status:'approved'};s.sessions[otherToken]={username:'caregiver.nairobird',userId:'fx-caregiver',
 roleId:'caregiver',deviceId:otherDevice,sessionEpoch:s.creds['caregiver.nairobird'].sessionEpoch,lastSeen:new Date().toISOString()};});
assert.equal((await cancel(10,otherToken,{deviceJar:otherJar})).body.code,'sync_receipt_conflict');
f.change(s=>{delete s.sessions[otherToken];delete s.devices[otherDevice];});
// A committed batch cannot be undone or misrepresented as cancelled.
draft=batch(11);r=await send(draft);assert.equal(r.status,200);rev=f.state().rev;
r=await cancel(11);assert.equal(r.status,200);assert.equal(r.body.cancelled,false);assert.equal(r.body.duplicate,true);
assert.deepEqual(r.body.receipt.results,[{index:0,status:'processed'}]);assert.equal(f.state().rev,rev);
assert.equal(f.state().db.visits.filter(x=>x.id==='synthetic-cancel-visit-11').length,1);
// Failure before commit cannot create a fence; lost response after commit is
// uncertain, but lookup and an exact cancel retry recover its recorded outcome.
f.setWriteFailure(true);r=await cancel(12);f.setWriteFailure(false);assert.equal(r.status,503);assert.equal((await lookup(12)).status,404);
r=await cancel(12);assert.equal(r.status,200);assert.equal(r.body.cancelled,true);
draft=batch(13);f.loseNextCommitResponse();r=await cancel(13);assert.equal(r.status,503);
assert.equal((await lookup(13)).body.receipt.cancelled,true);assert.equal((await cancel(13)).body.duplicate,true);
assert.equal((await send(draft)).body.code,'sync_receipt_cancelled');
// Simulate another CAS writer committing the batch before the fence's CAS.
// The stale fence loses; a retry observes the original committed outcome.
draft=batch(14);
f.onCommit(()=>f.change(s=>{
 const p=prepareSyncWriteReceipt(s.syncWriteReceipts,'fx-caregiver',deviceId,draft,s.rev);
 assert.equal(p.ok,true);const complete=p.finish([{index:0,status:'processed'}],0,s.rev+1);
 s.syncWriteReceipts=complete.ledger;s.db.visits.push({id:'synthetic-cancel-visit-14',patientId:'long',notes:'SYNTHETIC_CANCEL_PRIVATE'});
 s.rev++;s.deltas.push({rev:s.rev,patches:[]});
}));
r=await cancel(14);assert.equal(r.status,409);assert.equal(r.body.code,'state_conflict');
r=await cancel(14);assert.equal(r.status,200);assert.equal(r.body.cancelled,false);
assert.equal(f.state().db.visits.filter(x=>x.id==='synthetic-cancel-visit-14').length,1);
// Reverse the race: a fence wins the primary before a delayed batch CAS.
draft=batch(15);
f.onCommit(()=>f.change(s=>{
 const c=cancelSyncWriteReceipt(s.syncWriteReceipts,'fx-caregiver',deviceId,{id:id(15)},s.rev);
 assert.equal(c.ok,true);assert.equal(c.changed,true);s.syncWriteReceipts=c.ledger;s.rev=c.receipt.commitRev;
 s.deltas.push({rev:s.rev,patches:[]});
}));
r=await send(draft);assert.equal(r.status,409);assert.equal(r.body.code,'state_conflict');
r=await send(draft);assert.equal(r.status,409);assert.equal(r.body.code,'sync_receipt_cancelled');
assert.equal((await lookup(15)).body.receipt.cancelled,true);
assert.ok(!f.state().db.visits.some(x=>x.id==='synthetic-cancel-visit-15'));
// Corrupt retained history is neither replaced nor treated as an absent ID.
f.change(s=>{s.syncWriteReceipts.receipts.push({...s.syncWriteReceipts.receipts[0]});});
const retained=JSON.stringify(f.state().syncWriteReceipts);r=await cancel(16);assert.equal(r.status,503);
assert.equal(r.body.code,'sync_receipt_storage_invalid');assert.equal(JSON.stringify(f.state().syncWriteReceipts),retained);
f.change(s=>{s.syncWriteReceipts.receipts.pop();s.creds['caregiver.nairobird'].revokedAt='synthetic-revocation';});
assert.equal((await cancel(17)).status,401);assert.equal((await lookup(10)).status,401);
assert.ok(!f.state().syncWriteReceipts.receipts.some(x=>x.id===id(17)));
console.log('Sync receipt cancellation: durable fences, committed outcomes, response loss, both CAS races and corruption preservation passed.');
