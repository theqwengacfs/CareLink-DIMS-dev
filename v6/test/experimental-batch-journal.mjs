/* Synthetic-only integration of the experimental client state machine with
   the trial server policy. No HTTP authentication or live data. */
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {indexedDB} from 'fake-indexeddb';
import {openExperimentalStore,createVault,unlockVault} from '../experimental/encrypted-queue-store.mjs';
import {emptyExperimentalJournal,appendExperimentalTrialRecord,markExperimentalBatchAttempt,buildExperimentalTrialBatch,recordExperimentalBatchMockReceipts} from '../experimental/operation-journal.mjs';
import {runTrialBatch} from '../../api/sync-batch-trial.mjs';
const db=await openExperimentalStore(indexedDB,'synthetic-batch-journal');
const second=await openExperimentalStore(indexedDB,'synthetic-batch-journal');
const owner={installationId:'synthetic-install',accountId:'synthetic-account',deviceId:'synthetic-device'};
const password='Synthetic queue passphrase!';
const fail=(p,code)=>assert.rejects(p,e=>e.code===code,code);
const record=n=>n.toString(16).padStart(32,'0');
const v=await createVault(db,webcrypto,owner,password,emptyExperimentalJournal());
let h=await unlockVault(db,webcrypto,v.id,owner,password),ids=[];
for(const body of [{value:true,expectedVersion:0,recordId:record(1)},{value:false,expectedVersion:0,recordId:record(1)},{value:true,expectedVersion:0,recordId:record(2)}]){
 const r=await appendExperimentalTrialRecord(db,webcrypto,h,body);h=r.handle;ids.push(r.id);
}
await fail(buildExperimentalTrialBatch(webcrypto,h,ids),'invalid_transition');
const stale=await unlockVault(second,webcrypto,v.id,owner,password);
h=await markExperimentalBatchAttempt(db,webcrypto,h,ids);
await fail(markExperimentalBatchAttempt(second,webcrypto,stale,ids),'vault_conflict');
let request=await buildExperimentalTrialBatch(webcrypto,h,ids);
let server=runTrialBatch(undefined,'synthetic-account',request,1);
assert.equal(server.ok,true);assert.deepEqual(server.receipts.map(r=>r.outcome),['applied','conflict','applied']);
assert.deepEqual(server.receipts.map(r=>r.digest),h.payload.operations.map(o=>o.digest),'client and server use the same canonical bytes');
// Neither an incomplete nor a mismatched receipt may acknowledge any operation.
await fail(recordExperimentalBatchMockReceipts(db,webcrypto,h,ids,server.receipts.slice(0,2)),'invalid_receipt');
await fail(recordExperimentalBatchMockReceipts(db,webcrypto,h,ids,server.receipts.map((r,i)=>i===1?{...r,digest:'0'.repeat(64)}:r)),'receipt_mismatch');
assert.deepEqual((await unlockVault(db,webcrypto,v.id,owner,password)).payload.operations.map(o=>o.state),['unknown','unknown','unknown']);
// Crash after server commit, before receipt persistence: retry returns the same
// per-operation results, without repeating accepted operations.
h=await unlockVault(db,webcrypto,v.id,owner,password);
const retry=runTrialBatch(server.ledger,'synthetic-account',await buildExperimentalTrialBatch(webcrypto,h,ids),2);
assert.equal(retry.changed,false);assert.deepEqual(retry.receipts,server.receipts);
const aborted={transaction(...args){const tx=db.transaction(...args);queueMicrotask(()=>tx.abort());return tx;}};
await fail(recordExperimentalBatchMockReceipts(aborted,webcrypto,h,ids,retry.receipts),'storage_unavailable');
assert.deepEqual((await unlockVault(db,webcrypto,v.id,owner,password)).payload.operations.map(o=>o.state),['unknown','unknown','unknown']);
h=await recordExperimentalBatchMockReceipts(db,webcrypto,h,ids,retry.receipts);
assert.deepEqual(h.payload.operations.map(o=>o.state),['accepted','conflict','accepted']);
await fail(recordExperimentalBatchMockReceipts(db,webcrypto,h,ids,retry.receipts),'invalid_transition');
// Twenty-one independent operations require two chunks. A committed first chunk
// is retained while the second is pending/unknown; retry never repeats chunk one.
const more=[];
for(let i=0;i<21;i++){
 const added=await appendExperimentalTrialRecord(db,webcrypto,h,{recordId:record(100+i),expectedVersion:0,value:true});h=added.handle;more.push(added.id);
}
await fail(markExperimentalBatchAttempt(db,webcrypto,h,more),'invalid_batch');
h=await markExperimentalBatchAttempt(db,webcrypto,h,more.slice(0,20));
const chunk1=runTrialBatch(server.ledger,'synthetic-account',await buildExperimentalTrialBatch(webcrypto,h,more.slice(0,20)),2);
assert.equal(chunk1.receipts.length,20);assert.ok(chunk1.receipts.every(r=>r.outcome==='applied'));
h=await recordExperimentalBatchMockReceipts(db,webcrypto,h,more.slice(0,20),chunk1.receipts);
assert.equal(h.payload.operations.find(o=>o.id===more[20]).state,'pending');
h=await markExperimentalBatchAttempt(db,webcrypto,h,[more[20]]);
const chunk2=runTrialBatch(chunk1.ledger,'synthetic-account',await buildExperimentalTrialBatch(webcrypto,h,[more[20]]),3);
assert.equal(chunk2.receipts[0].outcome,'applied');
h=await unlockVault(db,webcrypto,v.id,owner,password);
const chunk2Retry=runTrialBatch(chunk2.ledger,'synthetic-account',await buildExperimentalTrialBatch(webcrypto,h,[more[20]]),4);
assert.equal(chunk2Retry.changed,false);
h=await recordExperimentalBatchMockReceipts(db,webcrypto,h,[more[20]],chunk2Retry.receipts);
assert.equal(h.payload.operations.filter(o=>o.state==='accepted').length,23);
assert.equal(h.payload.operations.filter(o=>o.state==='conflict').length,1);
second.close();db.close();
console.log('Experimental batch journal: atomic unknown state, partial conflicts, strict receipts and interrupted chunks passed (synthetic only).');
