/* Authenticated SOAP development command against an isolated mock primary.
   All records, accounts and content are synthetic; no live data is used. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
const {__resetCloudCachesForTests}=await import('../../api/index.js');
const mcm='mcm.kisumu',homa='synthetic-homa-mcm.localtest',cg='caregiver.nairobird';
let counter=0;
const fields={patientId:'long',subjective:'Synthetic subjective observation',objective:'Synthetic objective observation',assessment:'Synthetic assessment',plan:'Synthetic plan'};
const send=(user,payload=fields,id='synthetic-soap-'+(++counter),headers={})=>f.call('care/soap',{method:'POST',token:f.tokens[user],body:{requestId:id,payload},headers});
const state=()=>f.state();
assert.equal((await f.call('care/soap',{method:'POST',body:{payload:fields,requestId:'synthetic-no-session'}})).status,401);
assert.equal((await send(mcm)).body.code,'soap_not_ready','development feature must be off by default');
process.env.CARELINK_SOAP_MODE='experimental-v1';
try{
 const clean=JSON.stringify(state());
 assert.equal((await send(mcm,fields,'synthetic-bad-origin',{'origin':'https://different.example'})).status,403);
 assert.equal((await send(cg)).body.code,'soap_scope_denied');
 assert.equal((await send(homa)).body.code,'soap_scope_denied');
 for(const invalid of [{...fields,plan:''},{...fields,assessment:'x'.repeat(4001)}, {...fields,signature:'forged'}, {...fields,patientId:' long'}, {...fields,patientId:'other'}]){
  const res=await send(mcm,invalid);assert.ok(res.status>=400,JSON.stringify(res.body));
 }
 assert.equal(JSON.stringify(state()),clean,'refusals do not mutate storage');
 const first=await send(mcm,fields,'synthetic-soap-first-01');assert.equal(first.status,200,JSON.stringify(first.body));
 const note=first.body.record;assert.equal(note.patientId,'long');assert.equal(note.authorId,'fx-mcm');
 for(const key of ['subjective','objective','assessment','plan'])assert.equal(note[key],fields[key]);
 assert.ok(!('signature' in note) && !('date' in note) && !('weightKg' in note),'the server does not invent a signature, encounter date or measurement');
 assert.ok(!Number.isNaN(Date.parse(note.recordedAt)));
 assert.equal(state().soapCommandReceipts.length,1);assert.ok(!JSON.stringify(state().db.audit).includes(fields.subjective),'audit must not contain note text');
 assert.equal((await send(mcm,fields,'synthetic-soap-first-01')).body.duplicate,true);
 // Retention is bounded without evicting a receipt. Build structurally complete
 // synthetic note/receipt pairs so the boundary is exercised through the handler.
 const receiptCapacityOriginal={notes:structuredClone(state().db.mcmNotes),receipts:structuredClone(state().soapCommandReceipts)};
 const receiptCapacityDigest=crypto.createHash('sha256').update(JSON.stringify(fields)).digest('hex');
 const retainedRows=Array.from({length:4999},(_,i)=>{
  const id=`synthetic-soap-retained-${String(i).padStart(5,'0')}`;
  return {note:{id:`${id}-note`,...fields,authorId:'fx-mcm',recordedAt:'2029-01-01T00:00:00.000Z',source:'authenticated-soap-command-v1'},
   receipt:{id,actor:'fx-mcm',patientId:'long',noteId:`${id}-note`,digest:receiptCapacityDigest,recordedAt:'2029-01-01T00:00:00.000Z'}};
 });
 const retainedTargetId='synthetic-soap-retained-target',retainedTargetNote={id:'synthetic-soap-retained-target-note',...fields,authorId:'fx-mcm',recordedAt:'2029-01-01T00:00:00.000Z',source:'authenticated-soap-command-v1'};
 const retainedTargetReceipt={id:retainedTargetId,actor:'fx-mcm',patientId:'long',noteId:retainedTargetNote.id,digest:receiptCapacityDigest,recordedAt:'2029-01-01T00:00:00.000Z'};
 f.change(s=>{s.db.mcmNotes=[...retainedRows.map(row=>row.note),retainedTargetNote];s.soapCommandReceipts=[...retainedRows.map(row=>row.receipt),retainedTargetReceipt];});
 const receiptCapacityState=JSON.stringify([state().db.mcmNotes,state().soapCommandReceipts,state().audit,state().rev]);
 const retainedRetry=await send(mcm,fields,retainedTargetId);assert.equal(retainedRetry.status,200);assert.equal(retainedRetry.body.duplicate,true,'an exact retry remains available at receipt capacity');
 const retainedBlocked=await send(mcm,fields,'synthetic-soap-retained-new');assert.equal(retainedBlocked.status,503);assert.equal(retainedBlocked.body.code,'soap_receipt_retention_capacity');
 assert.equal(JSON.stringify([state().db.mcmNotes,state().soapCommandReceipts,state().audit,state().rev]),receiptCapacityState,'receipt capacity cannot save or discard SOAP history');
 f.change(s=>{s.db.mcmNotes=receiptCapacityOriginal.notes;s.soapCommandReceipts=receiptCapacityOriginal.receipts;});
 assert.equal(state().db.mcmNotes.length,1);
 f.change(s=>{s.db.mcmNotes.find(n=>n.id===note.id).plan='SYNTHETIC-TAMPER';});
 assert.equal((await send(mcm,fields,'synthetic-soap-first-01')).body.code,'soap_storage_invalid','a receipt cannot confirm a mismatched stored note');
 f.change(s=>{s.db.mcmNotes.find(n=>n.id===note.id).plan=fields.plan;});
 const changed=await send(mcm,{...fields,plan:'Synthetic altered plan'},'synthetic-soap-first-01');assert.equal(changed.body.code,'soap_request_id_conflict');
 const hfields={...fields,patientId:'homa'},sharedId='synthetic-soap-homa-01';
 assert.equal((await send(mcm,hfields,sharedId)).status,200);
 assert.equal((await send(homa,hfields,sharedId)).body.code,'soap_request_id_conflict','another clinician cannot replay another actor’s receipt');
 const full=await f.call('state',{token:f.tokens[cg]});assert.ok(!JSON.stringify(full.body).includes(fields.subjective));
 assert.equal(full.body.db.soapCommandReceipts,undefined);
 const forge=await f.call('state',{method:'PUT',token:f.tokens[mcm],body:{patches:[{c:'soapCommandReceipts',id:'synthetic-forged',set:{digest:'fake'}},{c:'mcmNotes',id:note.id,set:{plan:'Synthetic forged'}}]}});
 assert.equal(forge.body.rejected.length,2);assert.equal(forge.body.rejected[0].reason,'server_owned_security');
 assert.equal(state().db.mcmNotes.find(n=>n.id===note.id).plan,fields.plan);
 const beforeOutage=JSON.stringify(state().db.mcmNotes);
 f.setWriteFailure(true);const failed=await send(mcm,fields,'synthetic-soap-outage-01');f.setWriteFailure(false);
 assert.equal(failed.status,503);assert.equal(JSON.stringify(state().db.mcmNotes),beforeOutage);
 assert.equal((await send(mcm,fields,'synthetic-soap-outage-01')).status,200);
 const beforeLoss=state().db.mcmNotes.length;
 f.loseNextCommitResponse();assert.equal((await send(mcm,fields,'synthetic-soap-lost-001')).status,503);
 assert.equal(state().db.mcmNotes.length,beforeLoss+1,'the lost response committed exactly once');
 const replay=await send(mcm,fields,'synthetic-soap-lost-001');assert.equal(replay.body.duplicate,true);assert.equal(replay.body.record,undefined);
 assert.equal(state().db.mcmNotes.length,beforeLoss+1);
 f.onCommit(()=>f.change(s=>{s.db.meta.syntheticConcurrentChange='kept';}));
 const collision=await send(mcm,fields,'synthetic-soap-cas-0001');assert.equal(collision.status,409);
 assert.equal(state().db.meta.syntheticConcurrentChange,'kept');assert.ok(!state().soapCommandReceipts.some(r=>r.id==='synthetic-soap-cas-0001'));
 assert.equal((await send(mcm,fields,'synthetic-soap-cas-0001')).status,200);
 const priorCount=state().db.mcmNotes.length;
 const pair=await Promise.all([send(mcm,fields,'synthetic-soap-parallel-01'),send(mcm,fields,'synthetic-soap-parallel-01')]);
 assert.ok(pair.some(r=>r.status===200));assert.ok(pair.every(r=>r.status===200||r.status===409));
 assert.equal(state().db.mcmNotes.length,priorCount+1,'simultaneous retries commit one note');
 assert.equal((await send(mcm,fields,'synthetic-soap-parallel-01')).body.duplicate,true);
 // A degraded sharded manifest must not recover an old snapshot with its note
 // reconstructed from a delta but the matching idempotency receipt missing.
 const previous=state();
 const newerResult=await send(mcm,fields,'synthetic-soap-sharded-01');assert.equal(newerResult.status,200);
 const newer=state(),root=f.kv.get('carelink_cloud_v66');
 const digest=crypto.createHash('sha256').update(JSON.stringify([newer.db.mcmNotes,newer.soapCommandReceipts])).digest('hex');
 const oldShard=zlib.gzipSync(Buffer.from(JSON.stringify(previous))).toString('base64');
 f.kv.set('synthetic-soap-previous-shard',oldShard);
 const broken=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:newer.rev,saved:newer.saved,shardCount:1,shardKeys:['synthetic-soap-missing-shard'],shardDigests:['bad'],prevShardKeys:['synthetic-soap-previous-shard'],
   head:{rev:newer.rev,soapRecoveryDigest:digest,deltas:[{rev:newer.rev,patches:[{c:'mcmNotes',id:newerResult.body.record.id,set:newerResult.body.record}]}]}});
 f.kv.set('carelink_cloud_v66',broken);__resetCloudCachesForTests();
 try{
  const recovery=await f.call('state',{token:f.tokens[mcm]});assert.equal(recovery.status,503,'missing receipts must not be replaced with an older shard');
  assert.equal(f.kv.get('carelink_cloud_v66'),broken,'failed reconstruction leaves the manifest unchanged');
 }finally{f.kv.set('carelink_cloud_v66',root);__resetCloudCachesForTests();}
 f.change(s=>{s.db.users.find(u=>u.username===mcm).permOverrides={deny:['clinical.mcm']};});
 assert.equal((await send(mcm,fields,'synthetic-soap-first-01')).body.code,'soap_scope_denied','receipt replay rechecks current clinical access');
 f.change(s=>{delete s.db.users.find(u=>u.username===mcm).permOverrides;s.db.patients.find(p=>p.id==='long').countyId='other';});
 assert.equal((await send(mcm,fields,'synthetic-soap-first-01')).body.code,'soap_scope_denied','receipt replay rechecks current patient scope');
 f.change(s=>{s.db.patients.find(p=>p.id==='long').countyId='kisumu';s.db.patients.push({...s.db.patients.find(p=>p.id==='long'),countyId:'other'});});
 assert.equal((await send(mcm,fields)).body.code,'soap_scope_denied','ambiguous patient identity cannot authorize a new note');
 f.change(s=>{s.db.patients.pop();s.db.mcmNotes={legacy:'SYNTHETIC-MALFORMED-NOTES'};});
 assert.equal((await send(mcm,fields)).body.code,'soap_storage_invalid');
 assert.equal(state().db.mcmNotes.legacy,'SYNTHETIC-MALFORMED-NOTES');
 f.change(s=>{s.db.mcmNotes=[];s.soapCommandReceipts={legacy:'SYNTHETIC-MALFORMED-RECEIPTS'};});
 assert.equal((await send(mcm,fields)).body.code,'soap_storage_invalid');
 assert.equal(state().soapCommandReceipts.legacy,'SYNTHETIC-MALFORMED-RECEIPTS');
 console.log('SOAP API: default-off authenticated synthetic create, scope, receipt retention, exact retry, CAS, failure and preservation checks passed.');
}finally{delete process.env.CARELINK_SOAP_MODE;}
