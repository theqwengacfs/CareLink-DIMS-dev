/* Synthetic protocol checks only. A mock receipt is not a server receipt. */
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {indexedDB} from 'fake-indexeddb';
import {openExperimentalStore,createVault,unlockVault,saveVault} from '../experimental/encrypted-queue-store.mjs';
import {emptyExperimentalJournal,appendExperimentalOperation,markExperimentalAttempt,recordExperimentalMockReceipt} from '../experimental/operation-journal.mjs';
const db=await openExperimentalStore(indexedDB,'synthetic-operation-journal');
const tab=await openExperimentalStore(indexedDB,'synthetic-operation-journal');
const owner={installationId:'test-install',accountId:'test-user',deviceId:'test-device'};
const pass='Only a synthetic password!';
const fail=(p,code)=>assert.rejects(p,e=>e.code===code,code);
const vault=await createVault(db,webcrypto,owner,pass,emptyExperimentalJournal());
let h=await unlockVault(db,webcrypto,vault.id,owner,pass);
const stale=await unlockVault(tab,webcrypto,vault.id,owner,pass);
let first=await appendExperimentalOperation(db,webcrypto,h,'synthetic.edit',{text:'synthetic original'});
h=first.handle;
assert.match(first.id,/^[0-9a-f]{32}$/);
assert.equal(h.payload.operations[0].state,'pending');
await fail(appendExperimentalOperation(tab,webcrypto,stale,'synthetic.edit',{text:'other'}),'vault_conflict');
assert.equal((await unlockVault(db,webcrypto,vault.id,owner,pass)).payload.operations.length,1);
// Mark unknown and commit BEFORE a caller may dispatch. Reload after either a
// crash-before-send or lost response is conservatively the same state.
h=await markExperimentalAttempt(db,webcrypto,h,first.id);
let reload=await unlockVault(db,webcrypto,vault.id,owner,pass);
assert.equal(reload.payload.operations[0].state,'unknown');
assert.equal(reload.payload.operations[0].id,first.id);
const op=reload.payload.operations[0];
await fail(markExperimentalAttempt(db,webcrypto,reload,first.id),'invalid_transition');
await fail(recordExperimentalMockReceipt(db,webcrypto,reload,{id:first.id,digest:'f'.repeat(64),outcome:'accepted'}),'receipt_mismatch');
await fail(recordExperimentalMockReceipt(db,webcrypto,reload,{id:'f'.repeat(32),digest:op.digest,outcome:'accepted'}),'operation_missing');
await fail(recordExperimentalMockReceipt(db,webcrypto,reload,{id:first.id,digest:op.digest,outcome:'accepted',extra:true}),'invalid_receipt');
await fail(recordExperimentalMockReceipt(db,webcrypto,reload,{id:first.id,digest:op.digest,outcome:'maybe'}),'invalid_receipt');
assert.equal((await unlockVault(db,webcrypto,vault.id,owner,pass)).payload.operations[0].state,'unknown');
// The mock acknowledgement keeps the entire payload; it does not clear a box.
h=await recordExperimentalMockReceipt(db,webcrypto,reload,{id:first.id,digest:op.digest,outcome:'accepted'});
assert.equal(h.payload.operations[0].state,'accepted');
assert.equal(h.payload.operations[0].body.text,'synthetic original');
await fail(recordExperimentalMockReceipt(db,webcrypto,h,{id:first.id,digest:op.digest,outcome:'accepted'}),'invalid_transition');
for(const outcome of ['refused','conflict']){
 const next=await appendExperimentalOperation(db,webcrypto,h,'synthetic.edit',{outcome});
 h=await markExperimentalAttempt(db,webcrypto,next.handle,next.id);
 const added=h.payload.operations.find(o=>o.id===next.id);
 h=await recordExperimentalMockReceipt(db,webcrypto,h,{id:next.id,digest:added.digest,outcome});
 assert.equal(h.payload.operations.find(o=>o.id===next.id).state,outcome);
}
assert.deepEqual(h.payload.operations.map(o=>o.state),['accepted','refused','conflict']);
// Caller mutation while hashing cannot alter the operation that is persisted.
let release;const gate=new Promise(r=>{release=r;});
const delayed={getRandomValues:webcrypto.getRandomValues.bind(webcrypto),subtle:{digest:async(...args)=>{await gate;return webcrypto.subtle.digest(...args);},encrypt:webcrypto.subtle.encrypt.bind(webcrypto.subtle)}};
const data={text:'before'};const pending=appendExperimentalOperation(db,delayed,h,'synthetic.edit',data);data.text='after';release();
const fourth=await pending;h=fourth.handle;
assert.equal(h.payload.operations.find(o=>o.id===fourth.id).body.text,'before');
// A storage abort cannot mark an operation as sent or report success.
const aborted={transaction(...args){const tx=db.transaction(...args);queueMicrotask(()=>tx.abort());return tx;}};
await fail(markExperimentalAttempt(aborted,webcrypto,h,fourth.id),'storage_unavailable');
assert.equal((await unlockVault(db,webcrypto,vault.id,owner,pass)).payload.operations.find(o=>o.id===fourth.id).state,'pending');
await fail(appendExperimentalOperation(db,webcrypto,h,'bad kind',{}),'invalid_operation');
await fail(appendExperimentalOperation(db,webcrypto,h,'synthetic.edit',{value:undefined}),'payload_invalid');
h=await markExperimentalAttempt(db,webcrypto,h,fourth.id);
const savedFourth=h.payload.operations.find(o=>o.id===fourth.id);
let releaseReceipt;const receiptGate=new Promise(r=>{releaseReceipt=r;});
const delayedReceipt={getRandomValues:webcrypto.getRandomValues.bind(webcrypto),subtle:{digest:async(...args)=>{await receiptGate;return webcrypto.subtle.digest(...args);},encrypt:webcrypto.subtle.encrypt.bind(webcrypto.subtle)}};
const receipt={id:fourth.id,digest:savedFourth.digest,outcome:'accepted'};
const recording=recordExperimentalMockReceipt(db,delayedReceipt,h,receipt);receipt.outcome='refused';releaseReceipt();
h=await recording;assert.equal(h.payload.operations.find(o=>o.id===fourth.id).state,'accepted');
const fifth=await appendExperimentalOperation(db,webcrypto,h,'synthetic.edit',{text:'valid'});
const altered=structuredClone(fifth.handle.payload);altered.operations.find(o=>o.id===fifth.id).body.text='modified';
const tampered=await saveVault(db,webcrypto,fifth.handle,altered);
await fail(markExperimentalAttempt(db,webcrypto,tampered,fifth.id),'payload_mismatch');
await fail(unlockVault(db,webcrypto,vault.id,{...owner,accountId:'other'},pass),'unlock_failed');
await fail(appendExperimentalOperation(db,webcrypto,{payload:emptyExperimentalJournal(),id:vault.id,version:1},'synthetic.edit',{}),'invalid_handle');
tab.close();db.close();
console.log('Experimental operation journal: synthetic persistence, crash, CAS, mock receipt and integrity checks passed; not production.');
