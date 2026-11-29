/* Synthetic-only tests for an isolated prototype. This is not production
   authentication, an offline grant, an outbox migration or device acceptance. */
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {indexedDB} from 'fake-indexeddb';
import {openExperimentalStore,createVault,unlockVault,saveVault} from '../experimental/encrypted-queue-store.mjs';
const db=await openExperimentalStore(indexedDB,'synthetic-encrypted-queue-test');
const identity={installationId:'synthetic-installation-a',accountId:'synthetic-account-a',deviceId:'synthetic-device-a'};
const password='Synthetic passphrase 2029!';
const payload={operations:[{id:'synthetic-operation-one',status:'pending',body:'synthetic confidential example'}]};
const row=async id=>new Promise((resolve,reject)=>{const tx=db.transaction('vaults','readonly');const q=tx.objectStore('vaults').get(id);let r;q.onsuccess=()=>{r=q.result;};tx.oncomplete=()=>resolve(r);tx.onabort=()=>reject(tx.error);});
const put=async record=>new Promise((resolve,reject)=>{const tx=db.transaction('vaults','readwrite');tx.objectStore('vaults').put(record);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
const fail=async(p,code)=>assert.rejects(p,error=>error.code===code,code);
const created=await createVault(db,webcrypto,identity,password,payload);
assert.match(created.id,/^[A-Za-z0-9_-]{22}$/);
let stored=await row(created.id);
for(const privateText of [identity.installationId,identity.accountId,identity.deviceId,password,payload.operations[0].body,'synthetic-operation-one'])
 assert.equal(JSON.stringify(stored).includes(privateText),false,'the encrypted record must not contain the synthetic plaintext');
assert.equal(stored.version,1);assert.equal(stored.iterations,600000);
await fail(unlockVault(db,webcrypto,created.id,identity,'Synthetic wrong password!'),'unlock_failed');
for(const key of ['installationId','accountId','deviceId'])
 await fail(unlockVault(db,webcrypto,created.id,{...identity,[key]:'synthetic-other'},password),'unlock_failed');
await fail(unlockVault(db,webcrypto,'syntheticmissing0000000',identity,password),'vault_missing');
let h=await unlockVault(db,webcrypto,created.id,identity,password);
assert.deepEqual(h.payload,payload);assert.equal(h.version,1);
assert.ok(Object.isFrozen(h)&&Object.isFrozen(h.payload)&&Object.isFrozen(h.payload.operations[0]));
assert.equal(Object.hasOwn(h,'key'),false,'derived keys are not exposed to caller handles');
const stale=await unlockVault(db,webcrypto,created.id,identity,password);
h=await saveVault(db,webcrypto,h,{operations:[...h.payload.operations,{id:'synthetic-second',status:'unknown'}]});
assert.equal(h.version,2);
await fail(saveVault(db,webcrypto,stale,{operations:[]}),'vault_conflict');
assert.equal((await unlockVault(db,webcrypto,created.id,identity,password)).payload.operations.length,2,'stale save cannot overwrite the winner');
// Two connections with concurrently prepared writes from the same version have one winner.
const otherTab=await openExperimentalStore(indexedDB,'synthetic-encrypted-queue-test');
const left=await unlockVault(db,webcrypto,created.id,identity,password),right=await unlockVault(otherTab,webcrypto,created.id,identity,password);
const race=await Promise.allSettled([saveVault(db,webcrypto,left,{operations:[{id:'synthetic-left'}]}),saveVault(otherTab,webcrypto,right,{operations:[{id:'synthetic-right'}]})]);
assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
assert.equal(race.find(x=>x.status==='rejected').reason.code,'vault_conflict');
let current=await unlockVault(db,webcrypto,created.id,identity,password);
assert.equal(current.version,3);assert.equal(current.payload.operations.length,1);
// An aborted transaction cannot return success or change the stored ciphertext.
const beforeAbort=await row(created.id);
const abortedDb={transaction(...args){const tx=db.transaction(...args);queueMicrotask(()=>tx.abort());return tx;}};
await fail(saveVault(abortedDb,webcrypto,current,{operations:[{id:'synthetic-aborted'}]}),'storage_unavailable');
assert.deepEqual(await row(created.id),beforeAbort);
await fail(saveVault(db,webcrypto,current,{operations:[undefined]}),'payload_invalid');
await fail(saveVault(db,webcrypto,current,{operations:[{value:NaN}]}),'payload_invalid');
await fail(saveVault(db,webcrypto,current,{operations:[{value:-0}]}),'payload_invalid');
const sparse=[];sparse.length=1;await fail(saveVault(db,webcrypto,current,{operations:sparse}),'payload_invalid');
const cycle={};cycle.self=cycle;await fail(saveVault(db,webcrypto,current,{operations:[cycle]}),'payload_invalid');
const getter={};Object.defineProperty(getter,'value',{enumerable:true,get(){throw Error('must not run');}});
await fail(saveVault(db,webcrypto,current,{operations:[getter]}),'payload_invalid');
await fail(saveVault(db,webcrypto,current,{operations:[],data:'x'.repeat(1024*1024)}),'payload_too_large');
assert.deepEqual(await row(created.id),beforeAbort,'invalid and oversized inputs do not alter the committed record');
// Edits made while crypto is pending cannot change the snapshot being saved.
let release;const gate=new Promise(resolve=>{release=resolve;});
const delayed={getRandomValues:webcrypto.getRandomValues.bind(webcrypto),subtle:{encrypt:async(...args)=>{await gate;return webcrypto.subtle.encrypt(...args);}}};
const editing={operations:[{id:'synthetic-before'}]};
const saving=saveVault(db,delayed,current,editing);editing.operations[0].id='synthetic-after';release();
const saved=await saving;assert.equal(saved.payload.operations[0].id,'synthetic-before');
assert.equal((await unlockVault(db,webcrypto,created.id,identity,password)).payload.operations[0].id,'synthetic-before');
// Integrity failures are refused, never reset, overwritten, or logged as data.
const good=await row(created.id);
const changedWithoutVersion={...good,ciphertext:(good.ciphertext[0]==='A'?'B':'A')+good.ciphertext.slice(1)};
await put(changedWithoutVersion);await fail(saveVault(db,webcrypto,saved,{operations:[]}),'vault_conflict');
assert.deepEqual(await row(created.id),changedWithoutVersion,'a same-version envelope change cannot be overwritten');await put(good);
const other=await createVault(db,webcrypto,{...identity,accountId:'synthetic-account-b'},password,{operations:[{id:'synthetic-other-queue'}]});
assert.notEqual(other.id,created.id);assert.deepEqual(await row(created.id),good);
await fail(unlockVault(db,webcrypto,other.id,identity,password),'unlock_failed');
const copiedId='AAAAAAAAAAAAAAAAAAAAAA';await put({...good,id:copiedId});
await fail(unlockVault(db,webcrypto,copiedId,identity,password),'unlock_failed');
for(const field of ['ciphertext','iv','salt']){
 const damaged={...good,[field]:(good[field][0]==='A'?'B':'A')+good[field].slice(1)};
 await put(damaged);await fail(unlockVault(db,webcrypto,created.id,identity,password),'unlock_failed');assert.deepEqual(await row(created.id),damaged);await put(good);
}
for(const changed of [{version:good.version+1},{iterations:1},{format:'unsupported'}]){
 const damaged={...good,...changed};await put(damaged);await fail(unlockVault(db,webcrypto,created.id,identity,password),'unlock_failed');assert.deepEqual(await row(created.id),damaged);await put(good);
}
assert.equal((await unlockVault(db,webcrypto,created.id,identity,password)).version,4,'reload opens the last committed version');
await fail(createVault(db,webcrypto,identity,'short',payload),'password_invalid');
await fail(createVault(db,webcrypto,{...identity,deviceId:''},password,payload),'identity_required');
await fail(saveVault(db,webcrypto,{id:created.id,version:4},payload),'invalid_handle');
otherTab.close();db.close();
console.log('Experimental encrypted queue storage: encryption, identity binding, integrity, concurrent CAS and abort tests passed (synthetic, not production).');
