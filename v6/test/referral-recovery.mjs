import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {indexedDB} from 'fake-indexeddb';
const context={indexedDB,crypto:webcrypto,TextEncoder,Uint8Array,module:{exports:{}}};context.globalThis=context;
vm.runInNewContext(fs.readFileSync(new URL('../src/referral_recovery.js',import.meta.url),'utf8'),context);
const R=context.module.exports,store=R.browserStore(),saved=new Map();let online=true,same=true,posts=0,loseReply=false;
const opts=account=>({store,crypto:webcrypto,account,sameSession:()=>same,
 post:async request=>{posts++;if(!online)throw Error('offline');saved.set(request.requestId,request.command);if(loseReply)throw Error('lost response');return {ok:true,body:{ok:true,id:'synthetic',rev:1}};},
 receipt:async id=>({ok:true,body:saved.has(id)?{ok:true,found:true,requestId:id,command:saved.get(id)}:{ok:true,found:false}}),
 cancel:async id=>{const previous=saved.get(id);if(!previous)saved.set(id,'referral.cancelled');return {ok:true,body:{ok:true,requestId:id,outcome:previous&&previous!=='referral.cancelled'?'completed':'cancelled',command:previous||'referral.cancelled'}};}});
const payload={patientId:'synthetic-patient',facility:'Synthetic facility',notes:'Synthetic private detail'};
let recovery=R.create(opts('synthetic-user-a'));
loseReply=true;assert.equal((await recovery.send('referral.submit',payload)).code,'unconfirmed');
const marker=await store.get('synthetic-user-a');assert.ok(marker.requestId);assert.doesNotMatch(JSON.stringify(marker),/synthetic-patient|Synthetic facility|Synthetic private detail/);
assert.equal(await store.get('synthetic-user-b'),null,'another account cannot see this account marker');
// A new instance simulates page reload: server confirms without the payload.
recovery=R.create(opts('synthetic-user-a'));loseReply=false;
assert.equal((await recovery.check()).found,true);assert.equal(await store.get('synthetic-user-a'),null);
// When the first request never arrived, the exact original input can be
// re-entered after reload; changed content cannot replace the pending ID.
online=false;assert.equal((await recovery.send('referral.submit',payload)).code,'unconfirmed');
const pending=await store.get('synthetic-user-a');assert.equal((await recovery.check()).pending,true);
recovery=R.create(opts('synthetic-user-a'));online=true;
assert.equal((await recovery.send('referral.submit',{...payload,notes:'changed'})).code,'different_action');
assert.equal((await store.get('synthetic-user-a')).requestId,pending.requestId);
assert.equal((await recovery.send('referral.submit',payload)).ok,true);assert.ok(saved.has(pending.requestId));
// A changed session never sends a request or clears its marker.
online=false;await recovery.send('desk.permit',{id:'synthetic-desk'});const before=posts;same=false;
assert.equal((await recovery.send('desk.permit',{id:'synthetic-desk'})).code,'session_changed');assert.equal(posts,before);
assert.ok(await store.get('synthetic-user-a'));same=true;online=true;
assert.equal((await recovery.send('desk.permit',{id:'synthetic-desk'})).ok,true);
// Storage failure happens before network transmission.
const noStore=R.create({...opts('synthetic-user-c'),store:{get:async()=>null,add:async()=>{throw Error('quota');}}});
const prior=posts;await assert.rejects(()=>noStore.send('desk.permit',{id:'synthetic-desk'}));assert.equal(posts,prior);
// Incomplete acknowledgements must not delete durable markers.
const badAck=R.create({...opts('synthetic-user-d'),post:async()=>({ok:true,body:{ok:true}})});
assert.equal((await badAck.send('desk.permit',{id:'synthetic-desk'})).code,'unconfirmed');assert.ok(await store.get('synthetic-user-d'));
const malformedAck=R.create({...opts('synthetic-user-d'),post:async()=>({ok:true,body:{ok:true,id:'synthetic',rev:1,duplicate:'true'}})});
assert.equal((await malformedAck.send('desk.permit',{id:'synthetic-desk'})).code,'unconfirmed');assert.ok(await store.get('synthetic-user-d'));
assert.equal((await badAck.cancelPending()).outcome,'cancelled');assert.equal(await store.get('synthetic-user-d'),null);
// A lost cancellation response is recovered through the same receipt lookup.
const cancelLost=R.create({...opts('synthetic-user-e'),post:async()=>{throw Error('offline');},cancel:async id=>{saved.set(id,'referral.cancelled');throw Error('lost');}});
await cancelLost.send('desk.permit',{id:'synthetic-desk'});assert.equal((await cancelLost.cancelPending()).code,'unconfirmed');
assert.equal((await R.create(opts('synthetic-user-e')).check()).cancelled,true);
// Concurrent tabs that overlap while a marker exists must send the same ID.
let release;const gate=new Promise(resolve=>{release=resolve;}),seen=[];
const tabOpts={...opts('synthetic-user-tabs'),post:async request=>{seen.push(request.requestId);await gate;return {ok:true,body:{ok:true,id:'synthetic',rev:1}};}};
const one=R.create(tabOpts),two=R.create(tabOpts),first=one.send('desk.permit',{id:'synthetic-desk'});
while(seen.length===0)await new Promise(resolve=>setTimeout(resolve,1));
const second=two.send('desk.permit',{id:'synthetic-desk'});
while(seen.length<2)await new Promise(resolve=>setTimeout(resolve,1));
assert.equal(seen[0],seen[1]);release();await Promise.all([first,second]);
console.log('Referral recovery: lost response, reload, exact re-entry, account isolation, session switch and storage failure passed.');
