/* Synthetic regression for reconciled upstream #119; no live data. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(), caregiver=f.tokens['caregiver.nairobird'], mcm=f.tokens['mcm.kisumu'], admin=f.tokens['kisumu.admin'];
const call=(route,token=caregiver)=>f.call(route,{token});
const put=(patch,token=caregiver)=>f.call('state',{method:'PUT',token,body:{patches:[patch]}});
const at=f.state().rev;
f.change(s=>{s.db.documents=[{id:'doc-in',patientId:'long',title:'SYNTH_DOC_IN',publication:'approved'}, {id:'doc-out',patientId:'other',title:'SYNTH_DOC_OUT'}];
 s.db.announcements=[{id:'notice-in',body:'SYNTH_NOTICE_IN',audience:{audience:'county',countyId:'kisumu'}},
 {id:'notice-out',body:'SYNTH_NOTICE_OUT',audience:{audience:'county',countyId:'other'}},
 {id:'notice-unknown',body:'SYNTH_NOTICE_UNKNOWN',audience:{audience:'bogus'}},
 {id:'notice-legacy',body:'SYNTH_NOTICE_LEGACY'}];
 s.rev=at+1;s.deltas=[{rev:s.rev,patches:[{c:'documents',id:'doc-in',set:{title:'SYNTH_DOC_OLD'}},
 {c:'documents',id:'doc-out',set:{title:'SYNTH_DOC_OUT_OLD'}},{c:'announcements',id:'notice-in',set:{body:'SYNTH_NOTICE_OLD'}},
 {c:'announcements',id:'notice-out',set:{body:'SYNTH_NOTICE_OUT_OLD'}}]}];});
for(const [route,yes,no] of [ ['state','SYNTH_DOC_IN','SYNTH_DOC_OUT'],['state/collection?name=documents&limit=20','SYNTH_DOC_IN','SYNTH_DOC_OUT'],
 ['state?since='+at,'SYNTH_DOC_IN','SYNTH_DOC_OUT'],['state','SYNTH_NOTICE_IN','SYNTH_NOTICE_OUT'],
 ['state/collection?name=announcements&limit=20','SYNTH_NOTICE_IN','SYNTH_NOTICE_OUT'],['state?since='+at,'SYNTH_NOTICE_IN','SYNTH_NOTICE_OUT']]){
 const r=await call(route);assert.equal(r.status,200);const out=JSON.stringify(r.body);assert.match(out,new RegExp(yes),route);assert.doesNotMatch(out,new RegExp(no),route);
}
assert.match(JSON.stringify((await call('state',mcm)).body),/SYNTH_DOC_IN/,'clinical reader without upload capability can read scoped documents');
let r=await put({c:'documents',id:'doc-new',set:{id:'doc-new',patientId:'long',publication:'approved',publishedBy:'forged'}});
assert.equal(r.body.rejected[0]?.reason,'document_publication_workflow_paused');
r=await put({c:'documents',id:'doc-in',set:{publication:'rejected'}});assert.equal(r.body.rejected[0]?.reason,'document_publication_workflow_paused');
r=await put({c:'documents',id:'doc-new',set:{id:'doc-new',patientId:'long',publication:'pending_review'}});assert.deepEqual(r.body.rejected,[]);
f.change(s=>{s.db.users.find(u=>u.id==='fx-caregiver').permOverrides={deny:['media.upload']};});
r=await put({c:'documents',id:'doc-denied',set:{id:'doc-denied',patientId:'long'}});assert.equal(r.body.rejected[0]?.reason,'collection_authority_required');
f.change(s=>{delete s.db.users.find(u=>u.id==='fx-caregiver').permOverrides;const u=s.db.users.find(u=>u.id==='fx-caregiver');s.db.users.push({...u,username:'synthetic-collision.localtest'});});
for(const route of ['state','state/collection?name=announcements&limit=20','state?since='+at]){
 r=await call(route);assert.doesNotMatch(JSON.stringify(r.body),/SYNTH_NOTICE_IN/,'duplicate account is not a notice audience');
}
f.change(s=>{s.db.users.pop();});
const id='synthetic-partial-lookup-0001', base=f.state().rev;
r=await f.call('state',{method:'PUT',token:caregiver,body:{opId:id,baseRev:base,patches:[{c:'scheduleDrafts',id:'lookup-own',set:{userId:'fx-caregiver',note:'SYNTH_LOOKUP_SECRET'}},{c:'budgets',id:'lookup-denied',set:{note:'SYNTH_LOOKUP_DENIED'}}]}});
assert.equal(r.status,200);const before=JSON.stringify(f.state());
r=await call('state/receipt?opId='+id);assert.equal(r.body.known,true);assert.equal(r.body.reviewRequired,true);assert.deepEqual(r.body.results.map(x=>x.status),['processed','rejected']);assert.doesNotMatch(JSON.stringify(r.body),/SYNTH_LOOKUP/);assert.equal(JSON.stringify(f.state()),before);
const foreign=await call('state/receipt?opId='+id,admin),missing=await call('state/receipt?opId=synthetic-missing-lookup-0001',admin);assert.deepEqual(foreign.body,missing.body);
f.change(s=>{s.db.stateWriteReceipts[0].commitRev=s.rev+1;});r=await call('state/receipt?opId='+id);assert.equal(r.status,503);assert.equal(r.body.code,'state_write_receipts_invalid');
f.change(s=>{const u=s.db.users.find(u=>u.id==='fx-caregiver');s.db.users.push({...u,username:'synthetic-collision.localtest'});});r=await call('state/receipt?opId='+id);assert.equal(r.status,403);
// Auth-only saves on a sharded installation must keep the sign-out reason
// in the authoritative head, including after a cold-cache read.
const sharded=await clinicalFixture();const source=sharded.state(), part=zlib.gzipSync(Buffer.from(JSON.stringify(source))).toString('base64');
const head={...source,users:source.db.users,system:source.db.settings.system};delete head.db;
sharded.kv.set('synthetic-logout-shard',part);sharded.kv.set('carelink_cloud_v66',JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:source.rev,saved:source.saved,shardCount:1,shardKeys:['synthetic-logout-shard'],shardDigests:[crypto.createHash('sha256').update(part).digest('hex')],head}));
const {__resetCloudCachesForTests}=await import('../../api/index.js');__resetCloudCachesForTests();
const st=sharded.tokens['caregiver.nairobird'];assert.equal((await sharded.call('state',{token:st})).status,200);
assert.equal((await sharded.call('auth/logout',{method:'POST',token:st})).status,200);
assert.ok(Object.keys(JSON.parse(sharded.kv.get('carelink_cloud_v66')).head.selfSignedOutSessions).length>0);
__resetCloudCachesForTests();r=await sharded.call('session/whoami',{token:st});assert.equal(r.body.code,'session_signed_out');
console.log('Main #119 reconciliation: scoped nested audiences and documents, publication pause, actor-bound indexed receipt lookup and corruption checks passed.');
