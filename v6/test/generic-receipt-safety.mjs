/* Synthetic generic receipt tests: no live KV, users or patient data. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),user='caregiver.nairobird',token=f.tokens[user];
const put=(body,t=token)=>f.call('state',{method:'PUT',token:t,body});
const patches=[{c:'scheduleDrafts',id:'synthetic-receipt-own',set:{id:'synthetic-receipt-own',userId:'fx-caregiver',note:'SYNTHETIC_PRIVATE'}},
 {c:'budgets',id:'synthetic-receipt-denied',set:{note:'SYNTHETIC_DENIED_PRIVATE'}}];
const body={opId:'synthetic-receipt-safety-001',baseRev:f.state().rev,patches};
f.loseNextCommitResponse();
assert.equal((await put(body)).status,503,'a lost response is not a confirmed result');
const committed=f.state();assert.equal(committed.db.scheduleDrafts.filter(x=>x.id==='synthetic-receipt-own').length,1);
let r=await put(body);assert.equal(r.status,200);assert.equal(r.body.duplicate,true);
assert.deepEqual(r.body.results,[{index:0,status:'processed'},{index:1,status:'rejected',reason:'collection_authority_required'}]);
assert.deepEqual(r.body.rejected,[{index:1,reason:'collection_authority_required'}]);
assert.deepEqual(r.body.transformed,[]);assert.deepEqual(r.body.patches,[]);
assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_PRIVATE|SYNTHETIC_DENIED_PRIVATE/);
assert.equal(f.state().rev,committed.rev,'retry did not apply the write again');
assert.equal((await put({...body,patches:[...patches,{c:'budgets',id:'changed',set:{}}]})).body.code,'request_id_conflict');
assert.equal((await put({...body,baseRev:body.baseRev-1})).body.code,'request_id_conflict','base revision is bound to the operation');
assert.equal((await put({...body,baseRev:'invalid'})).body.code,'revision_invalid');
assert.equal((await put(body,f.tokens['kisumu.admin'])).body.code,'request_id_conflict');
assert.equal((await put({...body,receipt:{id:'synthetic-opt-in-0001'}})).body.code,'receipt_protocol_conflict');
f.change(s=>{s.db.users.push({...s.db.users.find(u=>u.id==='fx-caregiver'),username:'synthetic-collision.localtest'});});
assert.equal((await put(body)).body.code,'state_write_receipt_scope_denied','ambiguous accounts cannot confirm receipts');
assert.equal((await put({opId:'synthetic-ambiguous-0001',patches})).body.code,'state_write_receipt_scope_denied','ambiguous accounts cannot create receipts');
f.change(s=>{s.db.users.pop();});
const receipts=structuredClone(f.state().db.stateWriteReceipts);
f.change(s=>{s.db.stateWriteReceipts[0].commitRev=s.rev+1;});
assert.equal((await put(body)).body.code,'state_write_receipts_invalid','a future receipt cannot acknowledge a rolled-back root');
assert.equal((await put({opId:'synthetic-after-rollback-0001',patches})).body.code,'state_write_receipts_invalid',
 'a future receipt also pauses unrelated new writes until the root is reviewed');
f.change(s=>{s.db.stateWriteReceipts=structuredClone(receipts);});
// An older shard generation must not be promoted over a root with a newer
// generic receipt, even if the retained snapshot itself is internally intact.
const root=f.kv.get('carelink_cloud_v66'),current=f.state(),prior=structuredClone(current);
delete prior.db.stateWriteReceipts;
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
f.kv.set('synthetic-old-generic-shard',zlib.gzipSync(Buffer.from(JSON.stringify(prior))).toString('base64'));
const broken=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:current.rev,saved:current.saved,shardCount:1,
 shardKeys:['synthetic-missing-generic-shard'],shardDigests:['bad'],prevShardKeys:['synthetic-old-generic-shard'],
 snapshotDigest:sha(JSON.stringify(prior)),head:{rev:current.rev,stateWriteReceiptsDigest:sha(JSON.stringify([current.db.stateWriteReceipts])),deltas:[]}});
const {__resetCloudCachesForTests}=await import('../../api/index.js');
f.kv.set('carelink_cloud_v66',broken);__resetCloudCachesForTests();
try { assert.equal((await put(body)).status,503);assert.equal(f.kv.get('carelink_cloud_v66'),broken); }
finally {f.kv.set('carelink_cloud_v66',root);__resetCloudCachesForTests();}
// Pre-integration receipts carry counts but not enough information to claim
// indexed outcomes. Their exact retries are refused without applying again.
const oldPatches=[{c:'scheduleDrafts',id:'synthetic-old',set:{userId:'fx-caregiver'}}];
const oldId='synthetic-old-receipt-0001';
f.change(s=>{s.db.stateWriteReceipts.push({id:oldId,actor:'fx-caregiver',digest:crypto.createHash('sha256').update(JSON.stringify(oldPatches)).digest('hex'),commitRev:s.rev,at:'synthetic',applied:1,rejected:0});});
const oldBefore=JSON.stringify(f.state().db.stateWriteReceipts);
r=await put({opId:oldId,patches:oldPatches});assert.equal(r.status,409);assert.equal(r.body.code,'legacy_receipt_review_required');
assert.equal(JSON.stringify(f.state().db.stateWriteReceipts),oldBefore);assert.ok(!f.state().db.scheduleDrafts.some(x=>x.id==='synthetic-old'));
// Corruption in one indexed outcome pauses both retry and unrelated new
// writes, so no one silently proceeds as though the damaged ledger was sound.
f.change(s=>{s.db.stateWriteReceipts=structuredClone(receipts);s.db.stateWriteReceipts[0].results[0].status='processed-incorrect';});
const corruptIndexed=JSON.stringify(f.state().db.stateWriteReceipts);
r=await put(body);assert.equal(r.body.code,'state_write_receipts_invalid');
r=await put({opId:'synthetic-after-damage-0001',patches});assert.equal(r.body.code,'state_write_receipts_invalid');
assert.equal(JSON.stringify(f.state().db.stateWriteReceipts),corruptIndexed);
// Wrong-type, malformed-row and duplicate-ID stores are never overwritten.
for(const bad of [{legacy:'SYNTHETIC_UNREADABLE'},[null],[receipts[0],receipts[0]]]){
 f.change(s=>{s.db.stateWriteReceipts=structuredClone(bad);});const saved=JSON.stringify(f.state().db.stateWriteReceipts);
 r=await put({opId:'synthetic-receipt-bad-0001',patches});assert.equal(r.status,503);assert.equal(r.body.code,'state_write_receipts_invalid');
 assert.equal(JSON.stringify(f.state().db.stateWriteReceipts),saved);
}
// A full ledger is not pruned, and a known exact retry remains available.
f.change(s=>{s.db.stateWriteReceipts=Array.from({length:5000},(_,i)=>({...structuredClone(receipts[0]),id:i===0?body.opId:'synthetic-fill-'+String(i).padStart(8,'0')}));});
const full=JSON.stringify(f.state().db.stateWriteReceipts);
r=await put({opId:'synthetic-receipt-fresh-001',patches});assert.equal(r.status,503);assert.equal(r.body.code,'state_write_receipts_full');
assert.equal(JSON.stringify(f.state().db.stateWriteReceipts),full);
assert.equal((await put(body)).body.duplicate,true);
console.log('Generic receipts: indexed replay, partial results, conflict, legacy review, corruption preservation and capacity passed.');
