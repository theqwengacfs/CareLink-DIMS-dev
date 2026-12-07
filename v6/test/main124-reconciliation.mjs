/* Synthetic upstream metadata and delete-history reconciliation. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),token=f.tokens['caregiver.nairobird'];
const names=['sessions','revokedSessions','loginFailures','deltas','mergeJournal','presence','weatherCache','activations','emergencies','masterImports','selfSignedOutSessions'];
const base=f.state().rev;
f.change(s=>{
 for(const name of names)s.db[name]=[{id:'synthetic-meta',text:'SYNTH_META_'+name}];
 s.db.stateDeleteTombstones=[{c:'documents',id:'synthetic-doc',op:'synthetic-old-delete-id',actor:'fx-caregiver',at:'synthetic'}];
 s.db.documents=[{id:'synthetic-doc',patientId:'long',title:'SYNTH_RECREATED_DOC'}];
 s.deltas=[{rev:base+1,patches:[...names.map(c=>({c,id:'synthetic-meta',set:{text:'SYNTH_DELTA_'+c}})),
 {c:'stateDeleteTombstones',id:'synthetic-tombstone',set:{text:'SYNTH_TOMBSTONE_SECRET'}},
 {c:'stateWriteReceipts',id:'synthetic-receipt',set:{text:'SYNTH_RECEIPT_SECRET'}}]}];s.rev=base+1;
});
for(const route of ['state','state?fast=1','state?since='+base]){
 const r=await f.call(route,{token});assert.equal(r.status,200,route);assert.doesNotMatch(JSON.stringify(r.body),/SYNTH_META_|SYNTH_DELTA_|SYNTH_TOMBSTONE_SECRET|SYNTH_RECEIPT_SECRET|synthetic-old-delete-id/,route);
}
for(const name of [...names,'stateDeleteTombstones']){
 const r=await f.call('state/collection?name='+name,{token});
 assert.ok(r.status===404 || r.body.records?.length===0,name);
}
let i=0;
for(const name of names){
 for(const patch of [{c:name,id:'synthetic-forged',set:{text:'SYNTH_FORGED'}},{c:name,id:'synthetic-meta',del:true}]){
  const r=await f.call('state',{method:'PUT',token,body:{opId:'synthetic-meta-operation-'+String(++i).padStart(4,'0'),patches:[patch]}});
  assert.equal(r.body.rejected[0]?.reason,patch.del?'delete_history_review_required':'server_state_not_client_owned',name);
 }
}
let r=await f.call('state',{method:'PUT',token,body:{patches:[{c:'stateDeleteTombstones',id:'synthetic-forged',set:{op:'forged'}}]}});
assert.equal(r.body.rejected[0]?.reason,'server_owned_security');
for(const ledger of [[{c:'documents',id:'synthetic-doc',op:'synthetic-old-delete-id',actor:'fx-caregiver',at:'synthetic'}], [], {damaged:'SYNTH_PRESERVE'}]){
 f.change(s=>{s.db.stateDeleteTombstones=structuredClone(ledger);});const before=JSON.stringify(f.state().db.stateDeleteTombstones);
 for(const opId of ['synthetic-old-delete-id','synthetic-fresh-delete-id']){
  r=await f.call('state',{method:'PUT',token,body:{opId,patches:[{c:'documents',id:'synthetic-doc',del:true}]}});
  assert.equal(r.body.rejected[0]?.reason,'delete_history_review_required');
  assert.equal(f.state().db.documents.find(d=>d.id==='synthetic-doc')?.title,'SYNTH_RECREATED_DOC');
  assert.equal(JSON.stringify(f.state().db.stateDeleteTombstones),before);
 }
}
r=await f.call('state',{method:'PUT',token,body:{patches:[{c:'scheduleDrafts',id:'synthetic-after-pause',set:{userId:'fx-caregiver',note:'Synthetic ordinary edit'}}]}});
assert.deepEqual(r.body.rejected,[],'unrelated ordinary writes remain available');
// A newer root advertising a tombstone digest must not reconstruct from an old
// shard that omits that ledger. The broken root stays intact on refusal.
const root=f.kv.get('carelink_cloud_v66'),current=f.state(),prior=structuredClone(current);delete prior.db.stateDeleteTombstones;
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
f.kv.set('synthetic-124-old-shard',zlib.gzipSync(Buffer.from(JSON.stringify(prior))).toString('base64'));
const broken=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:current.rev,saved:current.saved,shardCount:1,shardKeys:['synthetic-124-missing'],shardDigests:['bad'],prevShardKeys:['synthetic-124-old-shard'],snapshotDigest:hash(JSON.stringify(prior)),head:{rev:current.rev,stateDeleteTombstonesDigest:hash(JSON.stringify([current.db.stateDeleteTombstones])),deltas:[]}});
const {__resetCloudCachesForTests}=await import('../../api/index.js');f.kv.set('carelink_cloud_v66',broken);__resetCloudCachesForTests();
try{r=await f.call('state',{token});assert.equal(r.status,503);assert.equal(f.kv.get('carelink_cloud_v66'),broken);}finally{f.kv.set('carelink_cloud_v66',root);__resetCloudCachesForTests();}
console.log('Main #124 reconciliation: server metadata containment, paused legacy delete history, retained malformed ledger and stale-shard refusal passed.');
