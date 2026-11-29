/* Synthetic hosted fixture and fake KV only; no live credentials or records. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),root='carelink_cloud_v66';
const {__resetCloudCachesForTests:reset}=await import('../../api/index.js');
const original=f.kv.get(root),config=()=>f.call('admin/system-config',{method:'POST',token:f.tokens.chief,body:{}});
const rows=()=>Array.from({length:5000},(_,i)=>({hash:`synthetic-hash-${i}`,seq:i+1,action:'synthetic.audit'}));
try{
 // No generic command or client audit submission may silently evict older
 // entries just because the old ring is full.
 for(const which of ['server','database']){
  f.kv.set(root,original);reset();
  f.change(s=>{if(which==='server')s.audit=rows();else s.db.audit=rows();});
  const before=f.kv.get(root),r=await config();
  assert.equal(r.status,503);assert.equal(r.body.code,'audit_retention_unavailable');
  assert.equal(f.kv.get(root),before,'audit capacity must refuse the whole write');
 }
 f.kv.set(root,original);reset();f.change(s=>{s.db.audit=rows();});
 const beforeClient=f.kv.get(root),attempt=await f.call('state',{method:'PUT',token:f.tokens.chief,
  body:{patches:[{c:'audit',id:'synthetic-client-audit',set:{hash:'synthetic-incoming',seq:5001}}]}});
 assert.equal(attempt.status,503);assert.equal(attempt.body.code,'audit_retention_unavailable');assert.equal(f.kv.get(root),beforeClient);

 // Create a genuine compressed head and then a valid one-part shard manifest.
 // More than 100 head-only audit additions must remain in the manifest and
 // then survive a subsequent full-state commit.
 f.kv.set(root,original);reset();f.change(s=>{s.db.meta.syntheticPadding='x'.repeat(140000);});
 assert.equal((await config()).status,200);const envelope=JSON.parse(f.kv.get(root));
 assert.equal(envelope.format,'carelink-cloud-gzip-v1');
 const shard='synthetic-audit-retention-shard',part=envelope.data;f.kv.set(shard,part);
 const manifest={format:'carelink-cloud-gzip-sharded-v1',rev:envelope.rev,saved:envelope.saved,shardCount:1,shardKeys:[shard],
  shardDigests:[crypto.createHash('sha256').update(part).digest('hex')],head:envelope.head};
 f.kv.set(root,JSON.stringify(manifest));reset();
 const baseline=manifest.head.audit.length;
 for(let i=0;i<110;i++){
  const r=await f.call('auth/login',{method:'POST',body:{username:`synthetic-invalid-${i}`,password:'incorrect'}});
  assert.equal(r.status,401,JSON.stringify(r.body));
 }
 const updated=JSON.parse(f.kv.get(root)),headAudit=updated.head.audit;
 assert.equal(headAudit.length,baseline+110,'head-only writes must not discard earlier unmerged audit events');
 assert.equal(new Set(headAudit.map(x=>x.hash)).size,headAudit.length,'a head append must not double-insert into aliased arrays');
 const first=headAudit.find(x=>x.actor==='synthetic-invalid-0');assert.ok(first);
 assert.ok(headAudit.some(x=>x.actor==='synthetic-invalid-109'));
 assert.equal((await config()).status,200);
 const committed=f.state();assert.ok(committed.audit.some(x=>x.hash===first.hash));
 assert.ok(headAudit.every(x=>committed.audit.some(y=>y.hash===x.hash)),'full snapshot includes all retained head events');

 // Head overlay may put the merged audit over capacity. It must not trim old
 // entries and a later write must not promote a truncated snapshot.
 const merged=structuredClone(committed);merged.audit=rows();merged.db.audit=rows();
 const extra={hash:'synthetic-head-only-extra',seq:5001,action:'synthetic.head'};
 const compressed=zlib.gzipSync(Buffer.from(JSON.stringify(merged))).toString('base64');
 const over=JSON.stringify({format:'carelink-cloud-gzip-v1',rev:merged.rev,saved:merged.saved,
  head:{...envelope.head,rev:merged.rev,audit:[extra]},data:compressed});
 f.kv.set(root,over);reset();
 assert.equal((await f.call('state',{token:f.tokens.chief})).status,200,'read can retain the merged history without saving');
 const blocked=await config();assert.equal(blocked.status,503);assert.equal(blocked.body.code,'audit_retention_unavailable');
 assert.equal(f.kv.get(root),over,'an over-capacity merge must not rewrite the original snapshot');

 // A corrupted head is never reinterpreted as an empty audit by login or a
 // cached full-state read; neither path may overwrite the root.
 for(const format of ['carelink-cloud-gzip-v1','carelink-cloud-gzip-sharded-v1']){
  const corrupt=format==='carelink-cloud-gzip-v1'?{...envelope,head:{...envelope.head,audit:{broken:true}}}
   :{...manifest,head:{...manifest.head,audit:{broken:true}}};
  const raw=JSON.stringify(corrupt);f.kv.set(root,raw);reset();
  const login=await f.call('auth/login',{method:'POST',body:{username:'synthetic-invalid',password:'incorrect'}});
  assert.equal(login.status,503);assert.equal(login.body.code,'kv_audit_invalid');assert.equal(f.kv.get(root),raw);
  const read=await f.call('state',{token:f.tokens.chief});assert.equal(read.status,503);assert.equal(read.body.code,'kv_audit_invalid');assert.equal(f.kv.get(root),raw);
 }
 // Reused or absent hashes do not make distinct retained rows equivalent.
 const conflict=structuredClone(committed),a={hash:'synthetic-same',action:'synthetic-a'},b={hash:'synthetic-same',action:'synthetic-b'},c={action:'synthetic-no-hash'};
 conflict.audit.push(a);conflict.db.audit.push(a);
 const conflictRaw=JSON.stringify({format:'carelink-cloud-gzip-v1',rev:conflict.rev,saved:conflict.saved,
  head:{...envelope.head,rev:conflict.rev,audit:[b,c]},data:zlib.gzipSync(Buffer.from(JSON.stringify(conflict))).toString('base64')});
 f.kv.set(root,conflictRaw);reset();assert.equal((await config()).status,200);
 const conflictSaved=f.state();for(const x of [a,b,c])assert.ok(conflictSaved.audit.some(y=>JSON.stringify(y)===JSON.stringify(x)));

 // Prior shards match common collection digests but lack unrelated data. The
 // whole-snapshot digest prevents silently replacing the current generation.
 const current=structuredClone(committed),prior=structuredClone(current);current.db.syntheticUntracked=[{id:'synthetic-current'}];prior.db.syntheticUntracked=[];
 const curRaw=JSON.stringify(current),priorRaw=JSON.stringify(prior),currentPart=zlib.gzipSync(Buffer.from(curRaw)).toString('base64'),priorPart=zlib.gzipSync(Buffer.from(priorRaw)).toString('base64');
 const curKey='synthetic-current-part',priorKey='synthetic-prior-part';f.kv.set(curKey,'synthetic-corrupt');f.kv.set(priorKey,priorPart);
 const degraded=JSON.stringify({...manifest,rev:current.rev,saved:current.saved,shardKeys:[curKey],shardDigests:[crypto.createHash('sha256').update(currentPart).digest('hex')],
  snapshotDigest:crypto.createHash('sha256').update(curRaw).digest('hex'),prevShardKeys:[priorKey],head:{...envelope.head,rev:current.rev}});
 f.kv.set(root,degraded);reset();const failed=await f.call('state',{token:f.tokens.chief});assert.equal(failed.status,503);assert.equal(f.kv.get(root),degraded);
 const legacy=JSON.parse(degraded);delete legacy.snapshotDigest;const legacyRaw=JSON.stringify(legacy);f.kv.set(root,legacyRaw);reset();
 assert.equal((await f.call('state',{token:f.tokens.chief})).status,503);assert.equal(f.kv.get(root),legacyRaw);
 // An intact current snapshot with stale per-shard metadata can only be
 // reconstructed when its exact whole snapshot fingerprint matches.
 f.kv.set(curKey,currentPart);f.kv.set(root,JSON.stringify({...JSON.parse(degraded),shardDigests:['0'.repeat(64)]}));reset();
 assert.equal((await f.call('state',{token:f.tokens.chief})).status,200);assert.ok(f.state().db.syntheticUntracked.some(x=>x.id==='synthetic-current'));

 // Concurrent exact-root CAS prevents a stale audit writer from overwriting a
 // winner even if both roots use the same public revision.
 f.kv.set(root,original);reset();const winner=JSON.parse(original);winner.audit.push({hash:'synthetic-concurrent',action:'synthetic-winner'});
 const winnerRaw=JSON.stringify(winner);f.onCommit(()=>f.kv.set(root,winnerRaw));const race=await config();
 assert.equal(race.status,409);assert.equal(race.body.code,'state_conflict');assert.equal(f.kv.get(root),winnerRaw);
}finally{f.kv.set(root,original);reset();}
console.log('Audit retention: full and client audit capacity, head-only additions, alias isolation and over-capacity merge preservation passed.');
