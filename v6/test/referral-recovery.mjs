/* Synthetic IndexedDB and transport tests; no hosted data. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto,createHash} from 'node:crypto';
import {indexedDB} from 'fake-indexeddb';
const context={indexedDB,crypto:webcrypto,TextEncoder,Uint8Array,module:{exports:{}}};context.globalThis=context;
vm.runInNewContext(fs.readFileSync(new URL('../src/referral_recovery.js',import.meta.url),'utf8'),context);
const R=context.module.exports,store=R.browserStore(),saved=new Map();let online=true,same=true,posts=0,loseReply=false;
const digest=r=>createHash('sha256').update(JSON.stringify([r.requestId,r.command,r.payload])).digest('hex');
const opts=account=>({store,crypto:webcrypto,account,sameSession:()=>same,
 post:async request=>{posts++;if(!online)throw Error('offline');saved.set(request.requestId,{command:request.command,fingerprint:digest(request)});
  if(loseReply)throw Error('lost response');return {ok:true,body:{ok:true,id:'synthetic',rev:1,requestId:request.requestId}};},
 receipt:async row=>{const prior=saved.get(row.requestId),found=!!prior&&prior.command===row.command&&prior.fingerprint===row.fingerprint;
  return {ok:true,body:{ok:true,protocol:'referral-recovery-v2',requestId:row.requestId,command:row.command,found,...(found?{matches:true}:{})}};}});
const payload={patientId:'synthetic-patient',facility:'Synthetic facility',notes:'Synthetic private detail'};
let recovery=R.create(opts('synthetic-user-a'));
loseReply=true;assert.equal((await recovery.send('referral.submit',payload)).code,'unconfirmed');
const marker=await store.get('synthetic-user-a');assert.ok(marker.requestId);assert.equal(marker.version,'referral-recovery-v2');
assert.doesNotMatch(JSON.stringify(marker),/synthetic-patient|Synthetic facility|Synthetic private detail/);
assert.equal(await store.get('synthetic-user-b'),null,'another account cannot see this account marker');
// A new instance simulates page reload: only an exact, bound confirmation
// removes the marker, without transmitting the action or patient details.
recovery=R.create(opts('synthetic-user-a'));loseReply=false;let beforePosts=posts;
assert.equal((await recovery.check()).found,true);assert.equal(posts,beforePosts);assert.equal(await store.get('synthetic-user-a'),null);
// Even if the original post definitely failed in this simulated transport,
// the persisted marker cannot independently prove that to the next page.
online=false;assert.equal((await recovery.send('referral.submit',payload)).code,'unconfirmed');
const pending=await store.get('synthetic-user-a');assert.equal((await recovery.check()).pending,true);
recovery=R.create(opts('synthetic-user-a'));online=true;beforePosts=posts;
assert.equal((await recovery.send('referral.submit',{...payload,notes:'changed'})).code,'different_action');
assert.equal((await recovery.send('referral.submit',payload)).code,'unconfirmed');assert.equal(posts,beforePosts,'no action replay after a missing receipt');
assert.equal((await recovery.cancelPending()).code,'review_required');
assert.equal((await store.get('synthetic-user-a')).requestId,pending.requestId,'missing receipt or cancellation preserves the marker');
// A commit followed by a complete server restore has the same missing-receipt
// answer. It must not create a second action or claim cancellation.
loseReply=true;const restored=R.create(opts('synthetic-restore'));
assert.equal((await restored.send('referral.submit',payload)).code,'unconfirmed');
const restoredMarker=await restored.pending();assert.ok(saved.has(restoredMarker.requestId));saved.delete(restoredMarker.requestId);loseReply=false;
beforePosts=posts;assert.equal((await restored.check()).pending,true);
assert.equal((await restored.cancelPending()).code,'review_required');
assert.equal((await restored.send('referral.submit',payload)).code,'unconfirmed');assert.equal(posts,beforePosts);
assert.equal((await restored.pending()).requestId,restoredMarker.requestId);
// A changed session never sends a request or clears its marker.
const changed=R.create(opts('synthetic-changed-session'));online=false;await changed.send('desk.permit',{id:'synthetic-desk'});
beforePosts=posts;same=false;assert.equal((await changed.send('desk.permit',{id:'synthetic-desk'})).code,'session_changed');
assert.equal((await changed.check()).code,'session_changed');assert.equal(posts,beforePosts);assert.ok(await changed.pending());same=true;online=true;
// Storage failure happens before network transmission.
const noStore=R.create({...opts('synthetic-user-c'),store:{get:async()=>null,add:async()=>{throw Error('quota');}}});
beforePosts=posts;await assert.rejects(()=>noStore.send('desk.permit',{id:'synthetic-desk'}));assert.equal(posts,beforePosts);
// Incomplete, mismatched or legacy acknowledgements cannot delete markers.
const badAck=R.create({...opts('synthetic-user-d'),post:async()=>({ok:true,body:{ok:true}})});
assert.equal((await badAck.send('desk.permit',{id:'synthetic-desk'})).code,'unconfirmed');const badMarker=await badAck.pending();
for(const body of [
 {ok:true,found:true,requestId:badMarker.requestId,command:'desk.permit'},
 {ok:true,protocol:'referral-recovery-v2',found:true,matches:true,requestId:'different-id',command:'desk.permit'},
 {ok:true,protocol:'referral-recovery-v2',found:true,requestId:badMarker.requestId,command:'desk.permit'},
 {ok:true,protocol:'referral-recovery-v2',found:true,matches:true,requestId:badMarker.requestId,command:'referral.cancelled'}
]){
 const malformed=R.create({...opts('synthetic-user-d'),receipt:async()=>({ok:true,body})});
 assert.equal((await malformed.check()).ok,false);assert.ok(await store.get('synthetic-user-d'));
}
// A fingerprint mismatch cannot confirm different content under the same ID.
saved.set(badMarker.requestId,{command:badMarker.command,fingerprint:'0'.repeat(64)});
assert.equal((await R.create(opts('synthetic-user-d')).check()).pending,true);assert.ok(await store.get('synthetic-user-d'));
// A marker replaced while confirmation is in flight must not be removed.
const changedStore=R.browserStore();let row={account:'synthetic-change',requestId:'synthetic-change-id',command:'desk.permit',fingerprint:'a'.repeat(64)};
const mockStore={get:async()=>structuredClone(row),add:async()=>{},remove:async original=>{
 if(JSON.stringify(original)!==JSON.stringify(row))return false;row=null;return true;}};
const mutation=R.create({...opts('synthetic-change'),store:mockStore,receipt:async r=>{
 row={...row,fingerprint:'b'.repeat(64)};return {ok:true,body:{ok:true,protocol:'referral-recovery-v2',requestId:r.requestId,command:r.command,found:true,matches:true}};}});
assert.equal((await mutation.check()).code,'marker_changed');assert.equal(row.fingerprint,'b'.repeat(64));void changedStore;
// Competing tabs share the atomic marker: exactly one may POST. The other
// remains pending until an exact confirmation arrives.
let release;const gate=new Promise(resolve=>{release=resolve;}),seen=[];
const tabOpts={...opts('synthetic-user-tabs'),post:async request=>{seen.push(request.requestId);await gate;return {ok:true,body:{ok:true,id:'synthetic',rev:1,requestId:request.requestId}};}};
const one=R.create(tabOpts),two=R.create(tabOpts),first=one.send('desk.permit',{id:'synthetic-desk'});
while(seen.length===0)await new Promise(resolve=>setTimeout(resolve,1));
const second=await two.send('desk.permit',{id:'synthetic-desk'});assert.equal(second.code,'unconfirmed');assert.equal(seen.length,1);
release();assert.equal((await first).ok,true);assert.equal(await one.pending(),null);
console.log('Referral recovery: exact receipt, restored/missing receipt, no replay or cancellation, identity/session, atomic tabs and storage failures passed.');
