/* Synthetic duplicate-identity and clinical-link regression; never use real data. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(), user='caregiver.nairobird', token=f.tokens[user];
const write=patches=>f.call('state',{method:'PUT',token,body:{patches}});
f.change(s=>{
 s.db.visits.push({id:'synthetic-visit',patientId:'long',notes:'SYNTHETIC_CURRENT_VISIT'},
  {id:'synthetic-collision',patientId:'long',notes:'SYNTHETIC_FIRST_COLLISION'},
  {id:'synthetic-collision',patientId:'other',notes:'SYNTHETIC_OTHER_COLLISION'});
 s.db.formRecords=[{id:'synthetic-form',patientId:'long',status:'draft',notes:'SYNTHETIC_FORM'}];
 s.db.encounters=[{id:'synthetic-encounter',patientId:'long',notes:'SYNTHETIC_ENCOUNTER'}];
 s.db.omahaPlans=[{id:'synthetic-plan',patientId:'long',notes:'SYNTHETIC_PLAN'}];
});
const names=['visits','formRecords','encounters','omahaPlans'];
const ids=['synthetic-visit','synthetic-form','synthetic-encounter','synthetic-plan'];
let before=JSON.stringify(names.map(n=>f.state().db[n]));
let r=await write(names.flatMap((c,i)=>[
 {c,id:ids[i],set:{patientId:'short',notes:'SYNTHETIC_WRONG_PATIENT'}},
 {c,id:ids[i],set:{id:'synthetic-replaced-id',notes:'SYNTHETIC_WRONG_ID'}}]));
assert.equal(r.status,200);assert.equal(r.body.rejected.length,8);
assert.ok(r.body.rejected.every(x=>x.reason==='clinical_identity_review_required'));
assert.equal(JSON.stringify(names.map(n=>f.state().db[n])),before,'rejected changes cannot alter original clinical rows');
r=await write(names.map((c,i)=>({c,id:ids[i],del:true})));
assert.equal(r.body.rejected.length,4);assert.ok(r.body.rejected.every(x=>x.reason==='clinical_history_retained'));
assert.equal(JSON.stringify(names.map(n=>f.state().db[n])),before,'ordinary sync cannot delete clinical source history');
r=await write([{c:'visits',id:'synthetic-collision',set:{notes:'SYNTHETIC_COLLISION_WRITE'}}]);
assert.equal(r.body.rejected[0].reason,'clinical_scope_denied');
r=await write([{c:'visits',id:'synthetic-visit',set:{notes:'SYNTHETIC_ALLOWED_EDIT'}}]);
assert.equal(r.body.rejected.length,0,'ordinary in-scope edit still works');
assert.equal(f.state().db.visits.find(x=>x.id==='synthetic-visit').notes,'SYNTHETIC_ALLOWED_EDIT');
const concurrentBefore=JSON.stringify(f.state().db.visits.find(x=>x.id==='synthetic-visit'));
r=await write([{c:'visits',id:'synthetic-visit',set:{notes:'SYNTHETIC_STALE_WRITE',date:'2099-01-01'},
 before:{notes:'SYNTHETIC_CURRENT_VISIT',date:null}}]);
assert.equal(r.body.rejected[0].reason,'clinical_stale_conflict');
assert.equal(JSON.stringify(f.state().db.visits.find(x=>x.id==='synthetic-visit')),concurrentBefore,'stale mixed row must not partially apply');
assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_(STALE_WRITE|CURRENT_VISIT|ALLOWED_EDIT)/);
r=await write([{c:'visits',id:'synthetic-visit',set:{notes:'SYNTHETIC_ALLOWED_EDIT'},before:{notes:'SYNTHETIC_CURRENT_VISIT'}}]);
assert.equal(r.body.rejected.length,0,'already-current target does not create a false conflict');
r=await write([{c:'visits',id:'synthetic-visit',set:{date:'2099-01-01'},before:{date:null}}]);
assert.equal(r.body.rejected.length,0,'an independent field update remains possible');
// An old delta may predate a transfer, correction or redaction; its before and
// set contents must never be replayed merely because today's record is visible.
f.change(s=>{s.rev++;s.deltas=[{rev:s.rev,patches:[
 {c:'visits',id:'synthetic-visit',set:{notes:'SYNTHETIC_OLD_PRIVATE',removedField:'SYNTHETIC_OLD_REMOVED'},before:{notes:'SYNTHETIC_BEFORE_PRIVATE'}},
 {c:'patients',id:'long',set:{name:'SYNTHETIC_OLD_NAME'},before:{clinical:'SYNTHETIC_OLD_CLINICAL'}}]}];});
r=await f.call('state?since='+(f.state().rev-1),{token});assert.equal(r.status,200);
assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_(OLD|BEFORE)_(PRIVATE|REMOVED|NAME|CLINICAL)/);
const visitDelta=r.body.patches.find(p=>p.c==='visits');
assert.equal(visitDelta.set.notes,'SYNTHETIC_ALLOWED_EDIT');assert.equal(visitDelta.set.removedField,null);assert.equal(visitDelta.before,undefined);
const patientDelta=r.body.patches.find(p=>p.c==='patients');assert.equal(patientDelta.set.name,'Synthetic clinical case long');assert.equal(patientDelta.before,undefined);
// The same privacy rule applies to other patient-linked records, a newly
// authorized international dossier, scoped finance and meeting deltas.
f.change(s=>{
 s.db.support=[{id:'synthetic-support',patientId:'long',notes:'SYNTHETIC_CURRENT_SUPPORT'}];
 s.db.requests=[{id:'synthetic-request',patientId:'long',notes:'SYNTHETIC_CURRENT_REQUEST'}];
 s.db.pdcas=[{id:'synthetic-pdca',patientId:'long',notes:'SYNTHETIC_CURRENT_PDCA'}];
 s.db.careReviews=[{id:'synthetic-review',patientId:'long',notes:'SYNTHETIC_CURRENT_REVIEW'}];
 s.db.calendarEvents=[
  {id:'synthetic-meeting',kind:'meeting',patientId:'long',visibleTo:['fx-caregiver'],title:'SYNTHETIC_CURRENT_MEETING'},
  {id:'synthetic-revoked',kind:'meeting',patientId:'long',visibleTo:['fx-mcm'],title:'SYNTHETIC_REVOKED_MEETING'},
  {id:'synthetic-ambiguous-event',kind:'meeting',patientId:'long',visibleTo:['fx-caregiver']},
  {id:'synthetic-ambiguous-event',kind:'meeting',patientId:'other',visibleTo:['fx-caregiver']}];
 s.db.careReviewRevisions=[{id:'synthetic-revision',event:'authorized',reviewId:'synthetic-review',patientId:'long',cycleId:'synthetic-cycle',by:'fx-mcm',fields:{notes:'SYNTHETIC_CURRENT_DOSSIER'}}];
 s.db.intlPdcaDossiers=[{id:'synthetic-dossier',reviewId:'synthetic-review',patientId:'long',cycleId:'synthetic-cycle',authorizedBy:'fx-mcm',authorizedRevisionId:'synthetic-revision',sharedAt:'synthetic',fields:{notes:'SYNTHETIC_CURRENT_DOSSIER'}}];
 s.db.transactions=[{id:'synthetic-transaction',patientId:'long',countyId:'kisumu',amount:42,note:'SYNTHETIC_CURRENT_FINANCE_NOTE'}];
 s.rev++;s.deltas=[{rev:s.rev,patches:[
  ...[['support','synthetic-support'],['requests','synthetic-request'],['pdcas','synthetic-pdca'],['careReviews','synthetic-review']].map(([c,id])=>({c,id,set:{notes:'SYNTHETIC_OLD_LINKED',removed:'SYNTHETIC_OLD_REMOVED'},before:{notes:'SYNTHETIC_BEFORE_LINKED'}})),
  {c:'intlPdcaDossiers',id:'synthetic-dossier',set:{fields:{notes:'SYNTHETIC_OLD_DOSSIER'}},before:{fields:{notes:'SYNTHETIC_BEFORE_DOSSIER'}}},
  {c:'calendarEvents',id:'synthetic-meeting',set:{title:'SYNTHETIC_OLD_MEETING'},before:{title:'SYNTHETIC_BEFORE_MEETING'}},
  {c:'calendarEvents',id:'synthetic-revoked',set:{title:'SYNTHETIC_OLD_REVOKED'},before:{visibleTo:['fx-caregiver'],title:'SYNTHETIC_BEFORE_REVOKED'}},
  {c:'calendarEvents',id:'synthetic-ambiguous-event',set:{title:'SYNTHETIC_OLD_AMBIGUOUS'}},
  {c:'transactions',id:'synthetic-transaction',set:{amount:3,note:'SYNTHETIC_OLD_FINANCE_NOTE'},before:{amount:2,description:'SYNTHETIC_BEFORE_FINANCE'}}
 ]}];
});
const clinicalSaved=JSON.stringify(f.state().deltas),historicalSince=f.state().rev-1;
r=await f.call('state?since='+historicalSince,{token});assert.equal(r.status,200);
assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_(OLD|BEFORE)_/);
for(const c of ['support','requests','pdcas','careReviews']){
 const p=r.body.patches.find(x=>x.c===c);assert.ok(p,c);assert.match(p.set.notes,/SYNTHETIC_CURRENT_/);assert.equal(p.set.removed,null);assert.equal(p.before,undefined);
}
assert.equal(r.body.patches.find(x=>x.id==='synthetic-dossier').set.fields.notes,'SYNTHETIC_CURRENT_DOSSIER');
assert.equal(r.body.patches.find(x=>x.id==='synthetic-meeting').set.title,'SYNTHETIC_CURRENT_MEETING');
assert.deepEqual(r.body.patches.find(x=>x.id==='synthetic-revoked'),{c:'calendarEvents',id:'synthetic-revoked',del:true});
assert.ok(!r.body.patches.some(x=>x.id==='synthetic-ambiguous-event'));
r=await f.call('state?since='+historicalSince,{token:f.tokens['synthetic-finance.localtest']});assert.equal(r.status,200);
assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_(OLD|BEFORE|CURRENT_FINANCE_NOTE)_?/);
const finance=r.body.patches.find(x=>x.id==='synthetic-transaction');assert.equal(finance.set.amount,42);assert.equal(finance.set.note,undefined);assert.equal(finance.before,undefined);
assert.equal(JSON.stringify(f.state().deltas),clinicalSaved,'reads preserve historical records');
// A cached older compressed pack must not resurrect a subsequently redacted
// visit when neither the patient scope nor SOAP/condition fields changed.
const oldPack=await f.call('state?fast=1',{token});assert.equal(oldPack.status,200);
const changed=f.state();changed.db.visits.find(x=>x.id==='synthetic-visit').notes='SYNTHETIC_REDACTED_VISIT';
changed.rev++;changed.saved='synthetic-next-revision';f.kv.set('carelink_cloud_v66',JSON.stringify(changed));
const afterPack=await f.call('state?fast=1&targetRev='+oldPack.body.rev,{token});assert.equal(afterPack.status,200);
assert.equal(afterPack.body.rev,changed.rev,'an older target is not returned after a revision moves');
let pack=afterPack.body.part0;for(let i=1;i<afterPack.body.totalParts;i++)pack+=(await f.call('state?fast=1&targetRev='+afterPack.body.rev+'&part='+i,{token})).body.data;
const packedDb=JSON.parse(zlib.gunzipSync(Buffer.from(pack,'base64'))).db;
assert.equal(packedDb.visits.find(x=>x.id==='synthetic-visit').notes,'SYNTHETIC_REDACTED_VISIT');
assert.doesNotMatch(JSON.stringify(packedDb),/SYNTHETIC_ALLOWED_EDIT/);

// A duplicate patient identity in another county makes all linked records
// ambiguous, not only SOAP notes and conditions.
f.change(s=>{
 s.db.patients.push({...s.db.patients.find(p=>p.id==='long'),countyId:'other',name:'SYNTHETIC_DUPLICATE_PATIENT'});
 s.rev++;s.deltas=[{rev:s.rev,patches:[{c:'visits',id:'synthetic-visit',set:{patientId:'long',notes:'SYNTHETIC_DELTA_PRIVATE'}},
  {c:'patients',id:'long',set:{name:'SYNTHETIC_DUPLICATE_PATIENT'}}]}];
});
const base=f.state().rev-1;
for(const route of ['state','state/collection?name=patients','state/collection?name=visits','state?since='+base,'state?fast=1']){
 r=await f.call(route,{token});assert.equal(r.status,200,route);
 let body=r.body;
 if(route==='state?fast=1'){
  let data=body.part0;for(let i=1;i<body.totalParts;i++)data+=(await f.call('state?fast=1&targetRev='+body.rev+'&part='+i,{token})).body.data;
  body=JSON.parse(zlib.gunzipSync(Buffer.from(data,'base64')));
 }
 assert.doesNotMatch(JSON.stringify(body),/SYNTHETIC_(DUPLICATE_PATIENT|ALLOWED_EDIT|REDACTED_VISIT|DELTA_PRIVATE|FORM|ENCOUNTER|PLAN)/,route);
}
before=JSON.stringify([f.state().db.patients,f.state().db.visits]);
r=await write([{c:'patients',id:'long',set:{name:'SYNTHETIC_FORGED_PATIENT'}},
 {c:'visits',id:'synthetic-visit',set:{notes:'SYNTHETIC_FORGED_VISIT'}}]);
assert.equal(r.body.rejected.length,2);assert.equal(JSON.stringify([f.state().db.patients,f.state().db.visits]),before);
r=await f.command(user,'create_review',{patientId:'long',fields:f.fields,evaluatedAt:new Date().toISOString()});
assert.ok(r.status>=400,'ambiguous patient cannot be used in a clinical command');
assert.equal(JSON.stringify([f.state().db.patients,f.state().db.visits]),before);

// Malformed old values are retained, not serialized unscoped or replaced by a
// new empty array simply because the next client sends a patch.
f.change(s=>{s.db.patients.pop();s.db.visits={legacy:'SYNTHETIC_MALFORMED_VISIT_SECRET'};
 s.db.workspaceDrafts={legacy:'SYNTHETIC_MALFORMED_DRAFT_SECRET'};});
r=await f.call('state',{token});assert.equal(r.status,200);
assert.deepEqual(r.body.db.visits,[]);assert.deepEqual(r.body.db.workspaceDrafts,[]);
assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_MALFORMED_(VISIT|DRAFT)_SECRET/);
r=await write([{c:'visits',id:'synthetic-new',set:{patientId:'short',notes:'Synthetic edit'}},
 {c:'workspaceDrafts',id:'synthetic-draft',set:{ownerId:'fx-caregiver'}}]);
assert.deepEqual(r.body.rejected.map(x=>x.reason),['clinical_storage_invalid','clinical_storage_invalid']);
assert.equal(f.state().db.visits.legacy,'SYNTHETIC_MALFORMED_VISIT_SECRET');
assert.equal(f.state().db.workspaceDrafts.legacy,'SYNTHETIC_MALFORMED_DRAFT_SECRET');
f.change(s=>{s.db.patients={legacy:'SYNTHETIC_MALFORMED_PATIENT_SECRET'};});
r=await f.call('state',{token});assert.deepEqual(r.body.db.patients,[]);assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_MALFORMED_PATIENT_SECRET/);
r=await write([{c:'patients',id:'synthetic-patient',set:{countyId:'kisumu',areaId:'nairobird',status:'form_submitted'}}]);
assert.equal(r.body.rejected[0].reason,'clinical_storage_invalid');
assert.equal(f.state().db.patients.legacy,'SYNTHETIC_MALFORMED_PATIENT_SECRET');
console.log('Clinical identity boundary: ambiguous patient/row IDs withheld or refused across snapshots and deltas; clinical relinking and malformed writes refused; stored records preserved.');
