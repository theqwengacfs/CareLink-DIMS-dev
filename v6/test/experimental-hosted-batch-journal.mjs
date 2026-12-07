/* Synthetic tests: fake IndexedDB, fixture KV and injected transport only.
   This does not authenticate a production transport or authorize real data. */
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {indexedDB} from 'fake-indexeddb';
import {clinicalFixture} from './clinical-api-fixture.mjs';
import {openExperimentalStore,createVault,unlockVault} from '../experimental/encrypted-queue-store.mjs';
import {emptySyntheticHostedJournal,appendSyntheticHostedBatch,sendSyntheticHostedBatch} from '../experimental/hosted-batch-journal.mjs';
const f=await clinicalFixture(),token=f.tokens['caregiver.nairobird'];
const db=await openExperimentalStore(indexedDB,'synthetic-hosted-batch'),otherDb=await openExperimentalStore(indexedDB,'synthetic-hosted-batch');
const owner={installationId:'synthetic-install',accountId:'synthetic-caregiver',deviceId:'synthetic-browser'},password='Synthetic secure test passphrase!';
const vault=await createVault(db,webcrypto,owner,password,emptySyntheticHostedJournal());
const unlock=()=>unlockVault(db,webcrypto,vault.id,owner,password);
let h=await unlock(),sends=0;
const api=async wire=>{sends++;return f.call(wire.route,{method:wire.method,body:wire.body,token});};
const patches=[{c:'visits',id:'synthetic-hosted-journal',set:{patientId:'long',notes:'SYNTHETIC-PRIVATE-CONTENT'}},
 {c:'dqIssues',id:'synthetic-rejected',set:{status:'waived'}}];
const adding=appendSyntheticHostedBatch(db,webcrypto,h,f.state().rev,patches);
patches[0].set.notes='SYNTHETIC-MUTATED-AFTER-START';
let added=await adding;h=added.handle;const firstId=added.id;
assert.equal(h.payload.batches[0].patches[0].set.notes,'SYNTHETIC-PRIVATE-CONTENT');
const stale=await unlockVault(otherDb,webcrypto,vault.id,owner,password);
f.loseNextCommitResponse();
let result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:firstId,mode:'begin',transport:async wire=>{
 assert.equal((await unlock()).payload.batches[0].state,'unknown','attempt is durable before send');
 return api(wire);
}});
assert.equal(result.status,'unknown');h=result.handle;
assert.equal(f.state().db.visits.filter(v=>v.id==='synthetic-hosted-journal').length,1);
await assert.rejects(sendSyntheticHostedBatch({db:otherDb,crypto:webcrypto,handle:stale,id:firstId,mode:'begin',transport:api}),e=>e.code==='vault_conflict');
assert.equal(sends,1,'stale handles never send');
h=await unlock();
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:firstId,mode:'retry',transport:async()=>({status:401,body:{ok:false}})});
assert.equal(result.status,'unknown');h=result.handle;
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:firstId,mode:'retry',transport:async wire=>{
 const response=await api(wire);response.body.receipt.results.pop();return response;
}});
assert.equal(result.status,'unknown');h=result.handle;assert.equal((await unlock()).payload.batches[0].state,'unknown');
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:firstId,mode:'retry',transport:api});
assert.equal(result.status,'mock-recorded');h=result.handle;
assert.deepEqual(h.payload.batches[0].receipt.results,[{index:0,status:'processed'},{index:1,status:'rejected',reason:'quality_command_required'}]);
assert.equal(h.payload.batches[0].patches[0].set.notes,'SYNTHETIC-PRIVATE-CONTENT','recording does not delete work');
assert.equal(f.state().syncWriteReceipts.receipts.filter(r=>r.id===firstId).length,1);
await assert.rejects(sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:firstId,mode:'retry',transport:api}),e=>e.code==='invalid_transition');
// Fence a pending ID, retain its original data, and reject a delayed write.
added=await appendSyntheticHostedBatch(db,webcrypto,h,f.state().rev,[{c:'visits',id:'synthetic-fenced',set:{patientId:'long'}}]);h=added.handle;
const fencedId=added.id,fencedBatch=h.payload.batches.find(b=>b.id===fencedId);
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:fencedId,mode:'cancel',transport:api});assert.equal(result.status,'mock-recorded');h=result.handle;
assert.equal(h.payload.batches.find(b=>b.id===fencedId).state,'cancelled');
let delayed=await f.call('state',{method:'PUT',token,body:{receipt:{version:'v1',id:fencedId},baseRev:fencedBatch.baseRev,patches:fencedBatch.patches}});
assert.equal(delayed.body.code,'sync_receipt_cancelled');assert.ok(!f.state().db.visits.some(v=>v.id==='synthetic-fenced'));
// Cancel after a response-loss commit reports the original committed result,
// not a cancellation. An interrupted local acknowledgement is still unknown.
added=await appendSyntheticHostedBatch(db,webcrypto,h,f.state().rev,[{c:'visits',id:'synthetic-committed',set:{patientId:'long'}}]);h=added.handle;const committedId=added.id;
f.loseNextCommitResponse();result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:committedId,mode:'begin',transport:api});assert.equal(result.status,'unknown');h=result.handle;
let failWrite=false;
const abortDb={transaction(...args){const tx=db.transaction(...args);if(failWrite && args[1]==='readwrite')queueMicrotask(()=>tx.abort());return tx;}};
result=await sendSyntheticHostedBatch({db:abortDb,crypto:webcrypto,handle:h,id:committedId,mode:'cancel',transport:async wire=>{const reply=await api(wire);failWrite=true;return reply;}});
assert.equal(result.status,'unknown');assert.equal(result.reason,'storage_unavailable');failWrite=false;
h=await unlock();assert.equal(h.payload.batches.find(b=>b.id===committedId).state,'unknown');
// Lookup is a read, not a retry or cancellation, and compares exact payload.
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:committedId,mode:'lookup',transport:api});assert.equal(result.status,'mock-recorded');h=result.handle;
assert.equal(h.payload.batches.find(b=>b.id===committedId).state,'recorded');assert.equal(f.state().db.visits.filter(v=>v.id==='synthetic-committed').length,1);
// Missing lookups remain unknown; cancellation is an explicit separate step.
added=await appendSyntheticHostedBatch(db,webcrypto,h,f.state().rev,[{c:'visits',id:'synthetic-unknown',set:{patientId:'long'}}]);h=added.handle;const absentId=added.id;
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:absentId,mode:'begin',transport:async()=>{throw new Error('synthetic disconnected');}});assert.equal(result.status,'unknown');h=result.handle;
let priorRev=f.state().rev;
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:absentId,mode:'lookup',transport:api});assert.equal(result.status,'unknown');h=result.handle;
assert.equal(f.state().rev,priorRev);assert.equal(h.payload.batches.find(b=>b.id===absentId).state,'unknown');
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:absentId,mode:'cancel',transport:api});assert.equal(result.status,'mock-recorded');h=result.handle;
assert.equal(h.payload.batches.find(b=>b.id===absentId).state,'cancelled');
// A future base cannot be written, but its independently fenced ID is still a
// valid cancellation; the cancellation revision need not exceed the base.
added=await appendSyntheticHostedBatch(db,webcrypto,h,f.state().rev+100,[{c:'visits',id:'synthetic-future',set:{patientId:'long'}}]);h=added.handle;const futureId=added.id;
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:futureId,mode:'cancel',transport:api});assert.equal(result.status,'mock-recorded');h=result.handle;
assert.equal(h.payload.batches.find(b=>b.id===futureId).state,'cancelled');
// Failed pre-send persistence never contacts a server, and an authenticated
// different principal cannot claim a committed ID or its receipt.
added=await appendSyntheticHostedBatch(db,webcrypto,h,f.state().rev,[{c:'visits',id:'synthetic-later',set:{patientId:'long'}}]);h=added.handle;const laterId=added.id;
const beforeSends=sends;failWrite=true;
await assert.rejects(sendSyntheticHostedBatch({db:abortDb,crypto:webcrypto,handle:h,id:laterId,mode:'begin',transport:api}),e=>e.code==='storage_unavailable');failWrite=false;
assert.equal(sends,beforeSends);assert.equal((await unlock()).payload.batches.find(b=>b.id===laterId).state,'pending');
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:laterId,mode:'begin',transport:api});assert.equal(result.status,'mock-recorded');h=result.handle;
const later=h.payload.batches.find(b=>b.id===laterId);
const stolen=await f.call('state',{method:'PUT',token:f.tokens['mcm.kisumu'],body:{receipt:{version:'v1',id:laterId},baseRev:later.baseRev,patches:later.patches}});
assert.equal(stolen.status,409);assert.equal(stolen.body.code,'sync_receipt_conflict');assert.doesNotMatch(JSON.stringify(stolen.body),/synthetic-later/);
// An injected response remains untrusted; reject malformed IDs and incomplete
// indexed results while keeping the exact request for a later authorized retry.
added=await appendSyntheticHostedBatch(db,webcrypto,h,f.state().rev,[{c:'visits',id:'synthetic-tamper',set:{patientId:'long'}}]);h=added.handle;const tamperId=added.id;
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:tamperId,mode:'begin',transport:async wire=>{
 const reply=await api(wire);reply.body.receipt.id='f'.repeat(32);return reply;
}});assert.equal(result.status,'unknown');h=result.handle;
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:tamperId,mode:'retry',transport:async wire=>{
 const reply=await api(wire);reply.body.receipt.results[0].index=1;return reply;
}});assert.equal(result.status,'unknown');h=result.handle;
result=await sendSyntheticHostedBatch({db,crypto:webcrypto,handle:h,id:tamperId,mode:'retry',transport:api});assert.equal(result.status,'mock-recorded');h=result.handle;
assert.equal(f.state().db.visits.filter(v=>v.id==='synthetic-tamper').length,1);
// Vault storage exposes ciphertext only; this test does not cover hostile JS.
const stored=await new Promise((resolve,reject)=>{const tx=db.transaction('vaults','readonly'),r=tx.objectStore('vaults').get(vault.id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
assert.doesNotMatch(JSON.stringify(stored),/SYNTHETIC-PRIVATE-CONTENT|synthetic-hosted-journal/);
await assert.rejects(appendSyntheticHostedBatch(db,webcrypto,h,-1,[]),e=>e.code==='invalid_batch');
db.close();otherDb.close();
console.log('Synthetic hosted batch journal: encrypted pre-send state, loss/retry, partial results, cancellation, stale handles and acknowledgement failure passed.');
