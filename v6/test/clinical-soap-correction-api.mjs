/* Default-off synthetic SOAP correction through the actual handler and mock
   CAS primary. Never uses real accounts, clinical data or a live provider. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),mcm='mcm.kisumu',other='synthetic-homa-mcm.localtest',caregiver='caregiver.nairobird';
const {__resetCloudCachesForTests}=await import('../../api/index.js');
const rootFields={patientId:'homa',subjective:'Synthetic original subjective',objective:'Synthetic original objective',assessment:'Synthetic original assessment',plan:'Synthetic original plan'};
const call=(route,user,payload,id)=>f.call(route,{method:'POST',token:f.tokens[user],body:{payload,requestId:id}});
const create=(user,payload,id)=>call('care/soap',user,payload,id);
const correct=(user,payload,id)=>call('care/soap/correct',user,payload,id);
const snap=()=>JSON.stringify(f.state());
assert.equal((await correct(mcm,{},'synthetic-disabled-0001')).body.code,'soap_not_ready');
assert.equal((await f.call('care/soap/correct',{method:'POST',body:{}})).status,401);
process.env.CARELINK_SOAP_MODE='experimental-v1';
try{
 const made=await create(mcm,rootFields,'synthetic-correction-root');assert.equal(made.status,200,JSON.stringify(made.body));
 const root=made.body.record,rootBefore=JSON.stringify(root);
 const payload={patientId:'homa',noteId:root.id,expectedVersion:1,subjective:'Synthetic corrected subjective',objective:'Synthetic corrected objective',assessment:'Synthetic corrected assessment',plan:'Synthetic corrected plan',reason:'Synthetic correction rationale'};
 let unchanged=snap();
 for(const invalid of [{...payload,reason:''},{...payload,expectedVersion:0},{...payload,expectedVersion:1.5},{...payload,signature:'forged'},{...payload,patientId:' homa'},{...payload,subjective:'x'.repeat(4001)}]){
  const r=await correct(mcm,invalid,'synthetic-invalid-input');assert.equal(r.body.code,'soap_fields_invalid',JSON.stringify(r.body));
 }
 assert.equal((await correct(caregiver,payload,'synthetic-denied-caregiver')).body.code,'soap_scope_denied');
 assert.equal((await correct(other,payload,'synthetic-denied-author')).body.code,'soap_note_unavailable','a scoped but different author cannot revise the original');
 assert.equal((await correct(mcm,{...payload,patientId:'other'},'synthetic-denied-patient')).body.code,'soap_scope_denied');
 assert.equal((await correct(mcm,{...payload,noteId:'synthetic-missing'},'synthetic-missing-note')).body.code,'soap_note_unavailable');
 assert.equal(snap(),unchanged,'refusals preserve all records');
 f.change(s=>{s.db.mcmNotes.push({...rootFields,id:'synthetic-legacy-note',authorId:'fx-mcm',source:'legacy'});});
 assert.equal((await correct(mcm,{...payload,noteId:'synthetic-legacy-note'},'synthetic-legacy-correct')).body.code,'soap_note_unavailable');
 assert.ok(f.state().db.mcmNotes.some(n=>n.id==='synthetic-legacy-note'),'legacy note is preserved rather than upgraded');
 const first=await correct(mcm,payload,'synthetic-correction-0001');assert.equal(first.status,200,JSON.stringify(first.body));
 const revision=first.body.record;
 assert.equal(revision.version,2);assert.equal(revision.rootNoteId,root.id);assert.equal(revision.previousNoteId,root.id);
 assert.equal(revision.reason,payload.reason);assert.equal(revision.authorId,'fx-mcm');
 assert.equal(JSON.stringify(f.state().db.mcmNotes.find(n=>n.id===root.id)),rootBefore,'the original is not overwritten');
 assert.ok(!JSON.stringify(f.state().audit).includes(payload.reason),'audit metadata contains no clinical rationale');
 let retry=await correct(mcm,payload,'synthetic-correction-0001');assert.equal(retry.status,200);assert.equal(retry.body.duplicate,true);assert.equal(retry.body.record,undefined);
 // The shared receipt journal pauses new corrections at capacity rather than
 // dropping an acknowledgement that a lost-response retry still needs.
 const receiptCapacityOriginal={notes:structuredClone(f.state().db.mcmNotes),receipts:structuredClone(f.state().soapCommandReceipts)};
 const receiptCapacityDigest=crypto.createHash('sha256').update(JSON.stringify(rootFields)).digest('hex');
 const receiptCapacityRows=Array.from({length:5000-receiptCapacityOriginal.receipts.length},(_,i)=>{
  const id=`synthetic-correction-retained-${String(i).padStart(5,'0')}`;
  return {note:{id:`${id}-note`,...rootFields,authorId:'fx-mcm',recordedAt:'2029-01-01T00:00:00.000Z',source:'authenticated-soap-command-v1'},
   receipt:{id,actor:'fx-mcm',patientId:'homa',noteId:`${id}-note`,digest:receiptCapacityDigest,recordedAt:'2029-01-01T00:00:00.000Z'}};
 });
 f.change(s=>{s.db.mcmNotes=[...receiptCapacityOriginal.notes,...receiptCapacityRows.map(row=>row.note)];s.soapCommandReceipts=[...receiptCapacityOriginal.receipts,...receiptCapacityRows.map(row=>row.receipt)];});
 assert.equal(f.state().soapCommandReceipts.length,5000);
 const receiptCapacityState=snap();
 retry=await correct(mcm,payload,'synthetic-correction-0001');assert.equal(retry.status,200);assert.equal(retry.body.duplicate,true,'an exact correction retry remains available at receipt capacity');
 const receiptBlocked=await correct(mcm,{...payload,expectedVersion:2,reason:'Synthetic receipt-capacity correction'},'synthetic-correction-retained-new');
 assert.equal(receiptBlocked.status,503);assert.equal(receiptBlocked.body.code,'soap_receipt_retention_capacity');
 assert.equal(snap(),receiptCapacityState,'receipt capacity cannot save or discard SOAP correction history');
 f.change(s=>{s.db.mcmNotes=receiptCapacityOriginal.notes;s.soapCommandReceipts=receiptCapacityOriginal.receipts;});
 assert.equal((await correct(mcm,{...payload,reason:'Synthetic different reason'},'synthetic-correction-0001')).body.code,'soap_request_id_conflict');
 assert.equal((await correct(mcm,{...payload,expectedVersion:1},'synthetic-stale-version-01')).body.code,'soap_version_conflict');
 assert.equal((await create(mcm,rootFields,'synthetic-correction-0001')).body.code,'soap_request_id_conflict','request IDs cannot be reused between create and correct');
 assert.equal((await correct(mcm,payload,'synthetic-correction-root')).body.code,'soap_request_id_conflict');
 const next={...payload,expectedVersion:2,plan:'Synthetic corrected plan version three',reason:'Synthetic follow-up correction'};
 const beforeLoss=f.state().db.mcmNotes.length;f.loseNextCommitResponse();
 assert.equal((await correct(mcm,next,'synthetic-correction-lost')).status,503);
 assert.equal(f.state().db.mcmNotes.length,beforeLoss+1);
 retry=await correct(mcm,next,'synthetic-correction-lost');assert.equal(retry.body.duplicate,true);assert.equal(f.state().db.mcmNotes.length,beforeLoss+1);
 const version3=f.state().db.mcmNotes.find(n=>n.version===3 && n.rootNoteId===root.id);
 assert.equal(version3.previousNoteId,revision.id);
 assert.equal((await correct(mcm,payload,'synthetic-correction-0001')).body.duplicate,true,'original receipt remains retryable after later corrections');
 const version4={...payload,expectedVersion:3,reason:'Synthetic third correction'};
 unchanged=JSON.stringify(f.state().db.mcmNotes);f.setWriteFailure(true);
 assert.equal((await correct(mcm,version4,'synthetic-correction-outage')).status,503);f.setWriteFailure(false);
 assert.equal(JSON.stringify(f.state().db.mcmNotes),unchanged);
 f.onCommit(()=>f.change(s=>{s.db.meta.syntheticCollision='retained';}));
 assert.equal((await correct(mcm,version4,'synthetic-correction-race')).status,409);
 assert.ok(!f.state().soapCommandReceipts.some(r=>r.id==='synthetic-correction-race'));
 const race=await Promise.all([correct(mcm,version4,'synthetic-correction-race'),correct(mcm,version4,'synthetic-correction-race')]);
 assert.ok(race.some(r=>r.status===200));assert.ok(race.every(r=>r.status===200 || r.status===409));
 assert.equal(f.state().db.mcmNotes.filter(n=>n.rootNoteId===root.id && n.version===4).length,1);
 assert.equal((await correct(mcm,version4,'synthetic-correction-race')).body.duplicate,true);
 const fifth={...payload,expectedVersion:4,reason:'Synthetic fourth correction'};
 const heldAudit=f.state().audit,heldDbAudit=f.state().db.audit;
 for(const key of ['audit','db.audit']){
  f.change(s=>{const filled=Array.from({length:5000},(_,i)=>({seq:i+1,detail:'Synthetic retained audit'}));if(key==='audit')s.audit=filled;else s.db.audit=filled;});
  const beforeFull=snap();
  assert.equal((await correct(mcm,fifth,'synthetic-audit-capacity')).body.code,'soap_audit_capacity');
  assert.equal((await create(mcm,rootFields,'synthetic-create-capacity')).body.code,'soap_audit_capacity');
  assert.equal((await correct(mcm,payload,'synthetic-correction-0001')).body.duplicate,true,'authorized retry does not append audit at capacity');
  assert.equal(snap(),beforeFull,'capacity refusal and retry must not truncate old audit history');
  f.change(s=>{s.audit=heldAudit;s.db.audit=heldDbAudit;});
 }
 f.change(s=>{s.db.mcmNotes.find(n=>n.id===revision.id).plan='SYNTHETIC-TAMPER';});
 const tampered=snap();assert.equal((await correct(mcm,fifth,'synthetic-correction-tamper')).body.code,'soap_storage_invalid');assert.equal(snap(),tampered);
 f.change(s=>{s.db.mcmNotes.find(n=>n.id===revision.id).plan=payload.plan;});
 f.change(s=>{s.db.mcmNotes.find(n=>n.id===root.id).plan='SYNTHETIC-ROOT-TAMPER';});
 assert.equal((await correct(mcm,fifth,'synthetic-root-tamper')).body.code,'soap_storage_invalid','the retained original must match its creation receipt');
 f.change(s=>{s.db.mcmNotes.find(n=>n.id===root.id).plan=rootFields.plan;});
 f.change(s=>{s.db.mcmNotes.find(n=>n.id===revision.id).previousNoteId='synthetic-missing';});
 assert.equal((await correct(mcm,fifth,'synthetic-correction-broken')).body.code,'soap_storage_invalid');
 f.change(s=>{s.db.mcmNotes.find(n=>n.id===revision.id).previousNoteId=root.id;});
 let removed;
 f.change(s=>{const pos=s.db.mcmNotes.findIndex(n=>n.rootNoteId===root.id && n.version===4);removed={pos,note:s.db.mcmNotes.splice(pos,1)[0]};});
 const missingCorrection=snap();
 assert.equal((await correct(mcm,{...payload,expectedVersion:3},'synthetic-missing-correction')).body.code,'soap_storage_invalid','an orphan receipt must prevent an alternative history');
 assert.equal(snap(),missingCorrection);
 f.change(s=>{s.db.mcmNotes.splice(removed.pos,0,removed.note);});
 f.change(s=>{s.db.users.find(u=>u.username===mcm).permOverrides={deny:['clinical.mcm']};});
 assert.equal((await correct(mcm,payload,'synthetic-correction-0001')).body.code,'soap_scope_denied','retry rechecks present access');
 f.change(s=>{delete s.db.users.find(u=>u.username===mcm).permOverrides;s.db.patients.find(p=>p.id==='homa').countyId='other';});
 assert.equal((await correct(mcm,payload,'synthetic-correction-0001')).body.code,'soap_scope_denied','retry rechecks current patient scope');
 f.change(s=>{s.db.patients.find(p=>p.id==='homa').countyId='homabay';s.creds[mcm].active=false;});
 assert.equal((await correct(mcm,payload,'synthetic-correction-0001')).status,401,'revoked accounts cannot recover prior receipts');
 f.change(s=>{s.creds[mcm].active=true;});
 const reader=await f.call('state',{token:f.tokens[caregiver]});
 assert.ok(!JSON.stringify(reader.body).includes('Synthetic corrected subjective'));
 const clinician=await f.call('state',{token:f.tokens[mcm]});
 assert.ok(clinician.body.db.mcmNotes.some(n=>n.id===revision.id),'authorized scoped reader can receive correction history');
 const generic=await f.call('state',{method:'PUT',token:f.tokens[mcm],body:{patches:[{c:'mcmNotes',id:revision.id,set:{plan:'Synthetic forged correction'}}]}});
 assert.equal(generic.body.rejected[0].reason,'clinical_command_required');
 assert.equal(f.state().db.mcmNotes.find(n=>n.id===revision.id).plan,payload.plan);
 const concurrentRoot=await create(mcm,rootFields,'synthetic-concurrent-root');assert.equal(concurrentRoot.status,200);
 const concurrentPayload={...payload,noteId:concurrentRoot.body.record.id};
 const concurrent=await Promise.all([correct(mcm,concurrentPayload,'synthetic-concurrent-first'),correct(mcm,{...concurrentPayload,reason:'Synthetic other concurrent change'},'synthetic-concurrent-second')]);
 assert.equal(concurrent.filter(r=>r.status===200).length,1);assert.equal(concurrent.filter(r=>r.status===409).length,1);
 assert.equal(f.state().db.mcmNotes.filter(n=>n.rootNoteId===concurrentRoot.body.record.id).length,1,'competing edits do not create two version-two records');
 const reordered={plan:'Synthetic reordered plan',assessment:'Synthetic reordered assessment',objective:'Synthetic reordered objective',subjective:'Synthetic reordered subjective',patientId:'homa'};
 const reorderedRoot=await create(mcm,reordered,'synthetic-reordered-root');assert.equal(reorderedRoot.status,200);
 const reorderedCorrection={...payload,noteId:reorderedRoot.body.record.id};
 const previous=f.state();
 const reorderedRev=await correct(mcm,reorderedCorrection,'synthetic-reordered-correct');
 assert.equal(reorderedRev.status,200,'create-v1 accepts any original field order');
 // A stale shard plus correction delta cannot recover without its matching
 // receipt. It must leave both the broken manifest and previous shard intact.
 const newer=f.state(),liveRoot=f.kv.get('carelink_cloud_v66');
 const digest=crypto.createHash('sha256').update(JSON.stringify([newer.db.mcmNotes,newer.soapCommandReceipts])).digest('hex');
 f.kv.set('synthetic-correction-old-shard',zlib.gzipSync(Buffer.from(JSON.stringify(previous))).toString('base64'));
 const broken=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:newer.rev,saved:newer.saved,shardCount:1,shardKeys:['synthetic-correction-missing-shard'],shardDigests:['bad'],prevShardKeys:['synthetic-correction-old-shard'],
  head:{rev:newer.rev,soapRecoveryDigest:digest,deltas:[{rev:newer.rev,patches:[{c:'mcmNotes',id:reorderedRev.body.record.id,set:reorderedRev.body.record}]}]}});
 f.kv.set('carelink_cloud_v66',broken);__resetCloudCachesForTests();
 try{assert.equal((await f.call('state',{token:f.tokens[mcm]})).status,503);assert.equal(f.kv.get('carelink_cloud_v66'),broken);}
 finally{f.kv.set('carelink_cloud_v66',liveRoot);__resetCloudCachesForTests();}
 console.log('SOAP correction API: default-off, immutable revisions, receipt retention, author/scope, version CAS, lost response, tampering and preservation passed (synthetic only).');
}finally{delete process.env.CARELINK_SOAP_MODE;}
