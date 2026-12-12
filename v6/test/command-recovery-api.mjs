/* Confirmation-only clinical/staff recovery, authenticated synthetic KV fixture.
   No live provider, accounts or clinical data are used. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const f=await clinicalFixture(),root='carelink_cloud_v66';
const {__resetCloudCachesForTests}=await import('../../api/index.js');
const monday=(()=>{const day=new Date(f.today+'T00:00:00Z').getUTCDay();
 return new Date(Date.parse(f.today+'T00:00:00Z')-((day+6)%7)*86400000).toISOString().slice(0,10);})();
const jobs=[
 {label:'clinical',user:'caregiver.nairobird',other:'mcm.kisumu',collection:'careCommandReceipts',route:'care',
  command:'create_review',payload:{patientId:'short',evaluatedAt:new Date().toISOString(),fields:f.fields},
  requestId:'synthetic-clinical-recovery-one',rows:'careReviews'},
 {label:'devotion',user:'synthetic-assistant.localtest',other:'mcm.kisumu',collection:'devotionCommandReceipts',route:'devotions',
  command:'monday_minutes',payload:{countyId:'kisumu',week:monday,version:0,secretaryName:'Synthetic secretary',attendanceSummary:'Synthetic attendance',keyResolutions:'Synthetic resolution'},
  requestId:'synthetic-devotion-recovery-one',rows:'mondaySittingMinutes'}
];
for(const job of jobs){
 const body={command:job.command,payload:job.payload,requestId:job.requestId};
 const post=(suffix,overrides={},user=job.user)=>f.call(`${job.route}/${suffix}`,{method:'POST',token:f.tokens[user],body:{...body,...overrides}});
 const checkNoWrite=async(expected,suffix='receipt',overrides={},user=job.user)=>{
  const before=f.kv.get(root),r=await post(suffix,overrides,user);
  assert.equal(r.status,expected.status,`${job.label}: ${JSON.stringify(r.body)}`);
  if(expected.code)assert.equal(r.body.code,expected.code,job.label);
  assert.equal(f.kv.get(root),before,`${job.label} ${suffix}: no storage rewrite`);
  return r;
 };
 const unauthorizedBefore=f.kv.get(root);
 assert.equal((await f.call(`${job.route}/receipt`,{method:'POST',body})).status,401);
 assert.equal(f.kv.get(root),unauthorizedBefore);
 for(const route of ['command','receipt']){
  await checkNoWrite({status:400,code:'request_id_required'},route,{requestId:'x'.repeat(101)});
  await checkNoWrite({status:400,code:'request_id_required'},route,{requestId:123456789012});
 }
 const preCommit=f.state();
 f.loseNextCommitResponse();
 const lost=await post('command');assert.equal(lost.status,503,`${job.label}: lost commit response`);
 const committed=f.state(),committedRoot=f.kv.get(root);
 assert.equal(committed.rev,preCommit.rev+1);
 assert.equal((committed.db[job.rows]||[]).length,(preCommit.db[job.rows]||[]).length+1);
 const receipt=committed.db[job.collection].find(r=>r.id===job.requestId);
 assert.equal(receipt.actor,committed.creds[job.user].id);
 assert.equal(receipt.actorBinding,'user-id-and-username-v1');assert.equal(receipt.actorUsername,job.user);
 const ack=await checkNoWrite({status:200});
 assert.equal(ack.body.ok,true);assert.equal(ack.body.requestId,job.requestId);assert.equal(ack.body.duplicate,true);
 assert.equal(ack.body.refreshRequired,true);assert.deepEqual(ack.body.patches,[]);
 for(const route of ['receipt','command']){
  await checkNoWrite({status:409,code:'request_id_conflict'},route,{payload:{...job.payload,syntheticAltered:true}});
  await checkNoWrite({status:409,code:'request_id_conflict'},route,{command:'synthetic_other_action'});
  await checkNoWrite({status:409,code:'request_id_conflict'},route,{},job.other);
 }
 // Missing receipts include eviction and full snapshot rollback. Neither is a
 // license to execute the command, even when the revision returns to its base.
 f.change(s=>{s.db[job.collection]=s.db[job.collection].filter(r=>r.id!==job.requestId);});
 await checkNoWrite({status:409,code:'receipt_unavailable'});
 assert.equal((f.state().db[job.rows]||[]).length,(committed.db[job.rows]||[]).length);
 f.kv.set(root,JSON.stringify(preCommit));__resetCloudCachesForTests();
 assert.equal(f.state().rev,preCommit.rev);
 await checkNoWrite({status:409,code:'receipt_unavailable'});
 assert.equal((f.state().db[job.rows]||[]).length,(preCommit.db[job.rows]||[]).length);
 f.kv.set(root,committedRoot);__resetCloudCachesForTests();
 // Untyped historical receipts are retained, but cannot prove a matching actor.
 f.change(s=>{const r=s.db[job.collection].find(x=>x.id===job.requestId);delete r.actorBinding;delete r.actorUsername;});
 for(const route of ['command','receipt'])await checkNoWrite({status:409,code:'request_id_conflict'},route);
 f.kv.set(root,committedRoot);__resetCloudCachesForTests();
 // Same ID or same username alone is insufficient, even for a typed receipt.
 for(const mutation of [r=>{r.actor='synthetic-recreated-id';},r=>{r.actorUsername='synthetic.recreated';}]){
  f.change(s=>mutation(s.db[job.collection].find(x=>x.id===job.requestId)));
  await checkNoWrite({status:409,code:'request_id_conflict'});
  f.kv.set(root,committedRoot);__resetCloudCachesForTests();
 }
 const malformed=[
  r=>{delete r.actorUsername;},r=>{r.actorBinding='unknown-version';},
  r=>{r.actorUsername='Synthetic.MixedCase';},r=>{r.actorUsername=' synthetic.whitespace ';}
 ];
 for(const mutate of malformed){
  f.change(s=>mutate(s.db[job.collection].find(x=>x.id===job.requestId)));
  const code=job.route==='care'?'clinical_receipts_invalid':'devotion_storage_invalid';
  for(const route of ['command','receipt'])await checkNoWrite({status:503,code},route);
  f.kv.set(root,committedRoot);__resetCloudCachesForTests();
 }
 f.change(s=>{const rows=s.db[job.collection],r=rows.find(x=>x.id===job.requestId);rows.push(structuredClone(r));});
 for(const route of ['command','receipt'])await checkNoWrite({status:503,code:job.route==='care'?'clinical_receipts_invalid':'devotion_storage_invalid'},route);
 f.kv.set(root,committedRoot);__resetCloudCachesForTests();
 // An account recreated with a new credential ID cannot use an old session.
 f.change(s=>{s.creds[job.user].id='synthetic-replacement-id';s.db.users.find(u=>u.username===job.user).id='synthetic-replacement-id';});
 await checkNoWrite({status:401});
 f.kv.set(root,committedRoot);__resetCloudCachesForTests();
 // Even the original actor must still have the current patient/county scope.
 f.change(s=>{
  const user=s.db.users.find(u=>u.username===job.user);
  if(job.route==='care')user.areaIds=[];else user.countyId='homabay';
 });
 await checkNoWrite({status:403,code:job.route==='care'?'clinical_scope_denied':'devotion_scope_denied'});
 f.kv.set(root,committedRoot);__resetCloudCachesForTests();
 if(job.route==='care'){
  f.change(s=>s.db.patients.push({...s.db.patients.find(p=>p.id==='short'),countyId:'other'}));
  await checkNoWrite({status:403,code:'clinical_scope_denied'});
  f.kv.set(root,committedRoot);__resetCloudCachesForTests();
 }
 console.log(`  ok  ${job.label}: lost response, typed receipt, no-write confirmation, restore, identity, scope and malformed storage`);
}
console.log('Clinical and devotion confirmation-only API recovery passed.');
