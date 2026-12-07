/* Synthetic structured follow-up flags. No real clinical data. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),mcm=f.tokens['mcm.kisumu'],caregiver=f.tokens['caregiver.nairobird'];
f.change(s=>{s.db.visits=[{id:'synthetic-visit',patientId:'long',notes:'SYNTHETIC_PRIVATE_SOURCE'}];});
const original=JSON.stringify(f.state().db.visits),rev=f.state().rev;
const open=()=>f.call('care/source-record',{method:'POST',token:mcm,body:{patientId:'long',collection:'visits',recordId:'synthetic-visit',expectedRev:f.state().rev}});
const flag=(body,token=mcm)=>f.call('care/source-flag',{method:'POST',token,body});
let r=await open();assert.equal(r.status,200);const accessId=r.body.accessId;
assert.match(accessId,/^[a-f0-9-]{36}$/);assert.deepEqual(r.body.flags,[]);
const input={accessId,requestId:'0123456789abcdef0123456789abcdef',issue:'provenance_unclear'};
r=await flag(input,caregiver);assert.equal(r.status,404);assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_PRIVATE/);
assert.equal((await f.call('care/source-flag',{method:'POST',body:input})).status,401);
assert.equal((await flag({...input,issue:'<script>'})).status,400);
assert.equal((await flag({...input,extra:'untrusted'})).status,400);
r=await flag(input);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.duplicate,false);assert.equal(r.body.matchesCurrent,true);
assert.equal(f.state().sourceReviewFlags.length,1);assert.equal(JSON.stringify(f.state().db.visits),original);
assert.doesNotMatch(JSON.stringify([f.state().sourceReviewFlags,f.state().sourceReviewAccess,f.state().db.audit,r.body]),/SYNTHETIC_PRIVATE_SOURCE/);
r=await flag(input);assert.equal(r.status,200);assert.equal(r.body.duplicate,true);assert.equal(f.state().sourceReviewFlags.length,1);
assert.equal((await flag({...input,issue:'content_unclear'})).body.code,'review_flag_id_conflict');
// A second authorized reviewer cannot reuse the first reviewer's access event.
f.change(s=>{s.creds['synthetic-assistant.localtest'].roleId='nurse';s.db.users.find(u=>u.id==='fx-assistant').roleId='nurse';});
const nurse=f.tokens['synthetic-assistant.localtest'];
assert.equal((await flag(input,nurse)).status,404);
const nurseOpen=await f.call('care/source-record',{method:'POST',token:nurse,body:{patientId:'long',collection:'visits',recordId:'synthetic-visit',expectedRev:f.state().rev}});
assert.equal(nurseOpen.status,200);
assert.equal((await flag({...input,accessId:nurseOpen.body.accessId},nurse)).body.code,'review_flag_id_conflict');
r=await open();assert.equal(r.status,200);assert.equal(r.body.flags.length,1);assert.equal(r.body.flags[0].issue,'provenance_unclear');assert.equal(r.body.flags[0].matchesCurrent,true);
assert.equal(r.body.flags[0].actorId,'fx-mcm');assert.equal(r.body.flags[0].recordDigest,undefined);
const second=r.body.accessId;f.change(s=>{s.db.visits[0].notes='SYNTHETIC_REVISED_SOURCE';s.rev++;});
r=await flag({accessId:second,requestId:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',issue:'content_unclear'});assert.equal(r.body.code,'review_changed');
r=await flag(input);assert.equal(r.status,200);assert.equal(r.body.duplicate,true);assert.equal(r.body.matchesCurrent,false);
r=await open();assert.equal(r.body.flags[0].matchesCurrent,false);const third=r.body.accessId;
const beforeFailure=f.state().sourceReviewFlags.length;
f.setWriteFailure(true);r=await flag({accessId:third,requestId:'cccccccccccccccccccccccccccccccc',issue:'content_unclear'});f.setWriteFailure(false);
assert.notEqual(r.status,200);assert.equal(f.state().sourceReviewFlags.length,beforeFailure);
f.onCommit(()=>f.change(s=>{s.db.meta.syntheticConcurrent='retained';}));
r=await flag({accessId:third,requestId:'dddddddddddddddddddddddddddddddd',issue:'content_unclear'});assert.equal(r.status,409);assert.equal(f.state().sourceReviewFlags.length,beforeFailure);assert.equal(f.state().db.meta.syntheticConcurrent,'retained');
const lost={accessId:third,requestId:'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',issue:'content_unclear'};
f.loseNextCommitResponse();r=await flag(lost);assert.notEqual(r.status,200);assert.equal(f.state().sourceReviewFlags.length,beforeFailure+1);
r=await flag(lost);assert.equal(r.status,200);assert.equal(r.body.duplicate,true);assert.equal(f.state().sourceReviewFlags.length,beforeFailure+1);
const snapshot=await f.call('state',{token:mcm});assert.equal(snapshot.body.db.sourceReviewFlags,undefined);
const forged=await f.call('state',{method:'PUT',token:mcm,body:{patches:[{c:'sourceReviewFlags',id:'synthetic-forgery',set:{issue:'other_followup'}}]}});
assert.equal(forged.body.rejected[0].reason,'server_owned_security');
// A retained old shard with current access events but no flags must not be
// promoted as current: otherwise an acknowledged concern could disappear.
const saved=f.state(),root=f.kv.get('carelink_cloud_v66'),old={...saved};delete old.sourceReviewFlags;
f.kv.set('synthetic-old-flags-shard',zlib.gzipSync(Buffer.from(JSON.stringify(old))).toString('base64'));
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const broken=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:saved.rev,saved:saved.saved,shardCount:1,
 shardKeys:['synthetic-missing-flags-shard'],shardDigests:['bad'],prevShardKeys:['synthetic-old-flags-shard'],
 head:{rev:saved.rev,sourceReviewAccessDigest:hash(saved.sourceReviewAccess),sourceReviewFlagsDigest:hash([saved.sourceReviewAccess,saved.sourceReviewFlags]),deltas:[]}});
const {__resetCloudCachesForTests}=await import('../../api/index.js');f.kv.set('carelink_cloud_v66',broken);__resetCloudCachesForTests();
try{assert.equal((await open()).status,503);assert.equal(f.kv.get('carelink_cloud_v66'),broken);}finally{f.kv.set('carelink_cloud_v66',root);__resetCloudCachesForTests();}
f.change(s=>{s.db.users.find(u=>u.id==='fx-mcm').permOverrides={deny:['clinical.mcm']};});
assert.equal((await flag(lost)).status,404);assert.equal((await open()).status,404);
f.change(s=>{delete s.db.users.find(u=>u.id==='fx-mcm').permOverrides;s.sourceReviewFlags[0].recordDigest='bad';});
assert.equal((await open()).body.code,'review_flags_invalid');assert.equal((await flag(lost)).body.code,'review_flags_invalid');
assert.equal(f.state().sourceReviewFlags[0].recordDigest,'bad','malformed history is retained rather than repaired');
console.log('Clinical source flags: scoped access, exact retries, version changes, audit/CAS and retained history passed.');
