/* Real handler, mock KV and synthetic records only. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
import {clinicalSourceReview} from '../../api/clinical-source-review.mjs';
const f=await clinicalFixture(),mcm=f.tokens['mcm.kisumu'],caregiver=f.tokens['caregiver.nairobird'];
f.change(s=>{
 s.db.mcmNotes=Array.from({length:51},(_,i)=>({id:'synthetic-note-'+i,patientId:'long',authorId:'synthetic-author',date:'synthetic-date',source:'legacy',subjective:'SYNTHETIC_SECRET_NOTE'}));
 s.db.mcmNotes.push({id:'synthetic-note-0',patientId:'long',assessment:'SYNTHETIC_OTHER_CONTENT'},
   {id:'synthetic-secret-other',patientId:'other',assessment:'SYNTHETIC_OTHER_PATIENT'});
 s.db.visits.push({id:'synthetic-visit',patientId:'long',notes:'SYNTHETIC_VISIT_CONTENT',by:'synthetic-author'});
});
// HMAC is session-specific and sensitive to visible content, not unrelated
// patients; this is a consistency check, not an independent signature.
const scoped={patients:[{id:'p',name:'SYNTHETIC'}],visits:[{id:'one',patientId:'p',notes:'SYNTHETIC_FIRST'},{id:'hidden',patientId:'other',notes:'SYNTHETIC_HIDDEN'}]};
const marker=token=>clinicalSourceReview(scoped,'p','visits',0,null,7,null,token).reviewVersion;
const a=marker('synthetic-session-a');assert.notEqual(a,marker('synthetic-session-b'));
scoped.visits[1].notes='SYNTHETIC_HIDDEN_CHANGED';assert.equal(a,marker('synthetic-session-a'));
scoped.visits[0].notes='SYNTHETIC_SECOND';assert.notEqual(a,marker('synthetic-session-a'));
const before=f.state(), send=(body,token=mcm)=>f.call('care/source-review',{method:'POST',token,body});
const query={patientId:'long',collection:'mcmNotes',offset:0,expectedRev:null};
let r=await send(query);assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal(r.body.total,52);assert.equal(r.body.records.length,50);assert.equal(r.body.nextOffset,50);assert.equal(r.body.done,false);
assert.equal(r.body.records[0].duplicateId,true);assert.equal(r.body.records[0].authorFieldPresent,true);assert.equal(r.body.records[0].sourceFieldPresent,true);
assert(!JSON.stringify(r.body).includes('SYNTHETIC_SECRET_NOTE'));assert(!JSON.stringify(r.body).includes('synthetic-secret-other'));
const rev=r.body.rev,version=r.body.reviewVersion;assert.match(version,/^[a-f0-9]{64}$/);
r=await send({...query,offset:50,expectedRev:rev,expectedVersion:version});assert.equal(r.status,200);assert.equal(r.body.reviewVersion,version);assert.equal(r.body.done,true);assert.equal(r.body.records.length,2);
assert.equal(r.body.records[1].authorFieldPresent,false);assert.equal(r.body.records[1].duplicateId,true);
// Changes that do not advance the global revision cannot silently mix pages.
const auditCount=f.state().sourceReviewAccess.length;
f.change(s=>{s.db.mcmNotes.unshift({id:'synthetic-new',patientId:'long'});});
r=await send({...query,offset:50,expectedRev:rev,expectedVersion:version});assert.equal(r.status,409);assert.equal(r.body.code,'review_changed');assert.equal(f.state().sourceReviewAccess.length,auditCount);
f.change(s=>{s.db.mcmNotes.shift();});
f.change(s=>{s.db.mcmNotes.splice(1,50);});
r=await send({...query,offset:50,expectedRev:rev,expectedVersion:version});assert.equal(r.status,409);assert.equal(r.body.code,'review_changed');
f.change(s=>{s.db.mcmNotes=before.db.mcmNotes;});
assert.equal((await send({...query,offset:50,expectedRev:rev,expectedVersion:'bad'})).status,400);
assert.deepEqual(f.state().db.mcmNotes,before.db.mcmNotes,'review never mutates source records');
assert.equal(f.state().sourceReviewAccess.length,2);assert(!JSON.stringify(f.state().db.audit).includes('SYNTHETIC_SECRET_NOTE'));assert(!JSON.stringify(f.state().db.audit).includes('long'));
const snapshot=await f.call('state',{token:mcm});assert.equal(snapshot.body.db.sourceReviewAccess,undefined);
const forge=await f.call('state',{method:'PUT',token:mcm,body:{patches:[{c:'sourceReviewAccess',id:'synthetic-forge',set:{actorId:'synthetic'}}]}});
assert.equal(forge.body.rejected[0].reason,'server_owned_security');
// A degraded sharded root must not reconstruct a prior snapshot without the
// access events. It must leave both the root and old shard untouched.
const current=f.state(),root=f.kv.get('carelink_cloud_v66');
const accessDigest=crypto.createHash('sha256').update(JSON.stringify(current.sourceReviewAccess)).digest('hex');
const priorShard=zlib.gzipSync(Buffer.from(JSON.stringify(before))).toString('base64');
f.kv.set('synthetic-source-review-prior',priorShard);
const broken=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:current.rev,saved:current.saved,shardCount:1,shardKeys:['synthetic-source-review-missing'],shardDigests:['bad'],prevShardKeys:['synthetic-source-review-prior'],head:{rev:current.rev,sourceReviewAccessDigest:accessDigest,deltas:[]}});
const {__resetCloudCachesForTests}=await import('../../api/index.js');f.kv.set('carelink_cloud_v66',broken);__resetCloudCachesForTests();
try{assert.equal((await send(query)).status,503);assert.equal(f.kv.get('carelink_cloud_v66'),broken);}finally{f.kv.set('carelink_cloud_v66',root);__resetCloudCachesForTests();}
assert.equal((await send(query,caregiver)).status,404);assert.equal((await send({...query,patientId:'other'})).status,404);
assert.equal((await f.call('care/source-review',{method:'POST',body:query})).status,401);
assert.equal((await send({...query,collection:'users'})).status,400);
assert.equal((await send({...query,offset:1,expectedRev:rev})).body.code,'review_changed');
f.change(s=>{s.db.users.find(u=>u.id==='fx-mcm').permOverrides={deny:['clinical.mcm']};});
assert.equal((await send(query)).status,404,'explicit clinical deny must block review');
f.change(s=>{delete s.db.users.find(u=>u.id==='fx-mcm').permOverrides;s.db.patients.push({...s.db.patients.find(p=>p.id==='long'),countyId:'other'});});
assert.equal((await send(query)).status,404,'ambiguous patient IDs cannot grant access');
f.change(s=>{s.db.patients.pop();s.db.mcmNotes={legacy:'SYNTHETIC_INVALID'};});
assert.equal((await send(query)).body.code,'review_storage_invalid');assert.equal(f.state().db.mcmNotes.legacy,'SYNTHETIC_INVALID');
f.change(s=>{s.db.mcmNotes=[];s.sourceReviewAccess={legacy:'SYNTHETIC_INVALID_AUDIT'};});
assert.equal((await send(query)).body.code,'review_audit_unavailable');assert.equal(f.state().sourceReviewAccess.legacy,'SYNTHETIC_INVALID_AUDIT');
f.change(s=>{s.sourceReviewAccess=[];});
f.setWriteFailure(true);r=await send(query);f.setWriteFailure(false);assert.notEqual(r.status,200,'a failed audit write must not return a review');assert.equal(f.state().sourceReviewAccess.length,0);
f.onCommit(()=>f.change(s=>{s.db.meta.syntheticConcurrent='preserved';}));
r=await send(query);assert.equal(r.status,409,'a conflicting audit write must not return a review');
assert.equal(f.state().sourceReviewAccess.length,0);assert.equal(f.state().db.meta.syntheticConcurrent,'preserved');
console.log('Clinical source inventory API: scoped pagination, privacy, provenance field flags, audit failure and retained records passed.');
