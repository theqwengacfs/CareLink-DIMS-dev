/* Synthetic private review of current scoped source records only. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),mcm=f.tokens['mcm.kisumu'],caregiver=f.tokens['caregiver.nairobird'];
f.change(s=>{
 s.db.patients.find(p=>p.id==='long').heightCm=165;
 s.db.mcmNotes=[{id:'soap-one',patientId:'long',subjective:'SYNTHETIC_SOAP_PRIVATE'},
  {id:'soap-duplicate',patientId:'long',subjective:'SYNTHETIC_DUPLICATE'},
  {id:'soap-duplicate',patientId:'other',subjective:'SYNTHETIC_DUPLICATE_OTHER'}];
 s.db.visits=[{id:'visit-one',patientId:'long',notes:'SYNTHETIC_VISIT_PRIVATE',weightKg:56}];
 s.db.formRecords=[{id:'form-one',patientId:'long',measurement:'SYNTHETIC_FORM'}];
 s.db.calendarEvents=[{id:'meeting-one',patientId:'long',kind:'meeting',visibleTo:['fx-mcm'],title:'SYNTHETIC_MEETING'},
  {id:'meeting-private',patientId:'long',kind:'meeting',visibleTo:['fx-caregiver'],title:'SYNTHETIC_HIDDEN_MEETING'}];
 s.db.workspaceDrafts=[{id:'draft-own',patientId:'long',ownerId:'fx-mcm',text:'SYNTHETIC_OWN_DRAFT'},
  {id:'draft-other',patientId:'long',ownerId:'fx-caregiver',text:'SYNTHETIC_OTHER_DRAFT'}];
});
const sourceBefore=JSON.stringify(['patients','mcmNotes','visits','formRecords','calendarEvents','workspaceDrafts'].map(k=>f.state().db[k]));
const rev=f.state().rev;
const query=(collection,recordId,patientId='long',expectedRev=rev)=>({patientId,collection,recordId,expectedRev});
const open=(body,token=mcm)=>f.call('care/source-record',{method:'POST',token,body});
const list=(collection)=>f.call('care/source-review',{method:'POST',token:mcm,body:{patientId:'long',collection,offset:0,expectedRev:null}});
for(const [collection,id,needle] of [['patients','long','165'],['mcmNotes','soap-one','SYNTHETIC_SOAP_PRIVATE'],
 ['visits','visit-one','SYNTHETIC_VISIT_PRIVATE'],['formRecords','form-one','SYNTHETIC_FORM'],
 ['calendarEvents','meeting-one','SYNTHETIC_MEETING'],['workspaceDrafts','draft-own','SYNTHETIC_OWN_DRAFT']]){
 const r=await open(query(collection,id));assert.equal(r.status,200,collection);assert.equal(r.body.record.id,id);assert.ok(JSON.stringify(r.body.record).includes(needle));
 assert.equal(r.headers['cache-control'],'no-store, max-age=0');
}
assert.equal(f.state().sourceReviewAccess.length,6);
assert.ok(f.state().sourceReviewAccess.every(e=>e.kind==='content' && e.actorId==='fx-mcm' && e.patientId==='long'));
assert.doesNotMatch(JSON.stringify([f.state().sourceReviewAccess,f.state().db.audit]),/SYNTHETIC_(SOAP_PRIVATE|VISIT_PRIVATE|FORM|MEETING|OWN_DRAFT)/);
assert.equal(JSON.stringify(['patients','mcmNotes','visits','formRecords','calendarEvents','workspaceDrafts'].map(k=>f.state().db[k])),sourceBefore);
// A current inventory binds the next opening to the visible source content
// and patient, even when a writer changes them without advancing revision.
let inventory=await list('visits');assert.equal(inventory.status,200);let version=inventory.body.reviewVersion;
const versioned={...query('visits','visit-one'),expectedVersion:version,reviewCollection:'visits'};
let bound=await open(versioned);assert.equal(bound.status,200);assert.equal(bound.body.reviewVersion,version);
let count=f.state().sourceReviewAccess.length;
f.change(s=>{s.db.visits[0].notes='SYNTHETIC_CHANGED';});
bound=await open(versioned);assert.equal(bound.status,409);assert.equal(bound.body.code,'review_changed');assert.equal(f.state().sourceReviewAccess.length,count);assert.doesNotMatch(JSON.stringify(bound.body),/SYNTHETIC_CHANGED/);
f.change(s=>{s.db.visits[0].notes='SYNTHETIC_VISIT_PRIVATE';s.db.patients.find(p=>p.id==='long').heightCm=166;});
bound=await open({...versioned,collection:'patients',recordId:'long'});assert.equal(bound.status,409);assert.equal(bound.body.code,'review_changed');
f.change(s=>{s.db.patients.find(p=>p.id==='long').heightCm=165;});
bound=await open({...versioned,collection:'patients',recordId:'long'});assert.equal(bound.status,200);assert.equal(bound.body.reviewVersion,version);
assert.equal((await open({...versioned,reviewCollection:'mcmNotes'})).status,400);
assert.equal((await open({...versioned,expectedVersion:'bad'})).status,400);
assert.equal((await open({...versioned,reviewCollection:'users'})).status,400);
for(const [collection,visible,hidden] of [['calendarEvents','meeting-one','meeting-private'],['workspaceDrafts','draft-own','draft-other']]){
 const r=await list(collection);assert.equal(r.status,200);assert.ok(r.body.records.some(x=>x.id===visible));assert.ok(!r.body.records.some(x=>x.id===hidden));
 assert.equal((await open(query(collection,hidden))).status,404);
}
for(const request of [query('mcmNotes','soap-duplicate'),query('visits','visit-one','other'),query('patients','other'),query('visits','absent')]){
 const r=await open(request);assert.equal(r.status,404);assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_/);
}
assert.equal((await open(query('mcmNotes','soap-one'),caregiver)).status,404);
assert.equal((await f.call('care/source-record',{method:'POST',body:query('mcmNotes','soap-one')})).status,401);
assert.equal((await open(query('users','soap-one'))).status,400);
assert.equal((await open(query('visits','<script>'))).status,400);
assert.equal((await open(query('visits','visit-one','long',rev-1))).body.code,'review_changed');
f.change(s=>{s.creds['mcm.kisumu'].active=false;});
assert.equal((await open(query('visits','visit-one'))).status,401,'revoked credentials cannot open source content');
f.change(s=>{s.creds['mcm.kisumu'].active=true;});
f.change(s=>{s.db.users.find(u=>u.id==='fx-mcm').permOverrides={deny:['clinical.mcm']};});
assert.equal((await open(query('visits','visit-one'))).status,404);
f.change(s=>{delete s.db.users.find(u=>u.id==='fx-mcm').permOverrides;s.db.patients.push({...s.db.patients.find(p=>p.id==='long'),countyId:'other'});});
assert.equal((await open(query('visits','visit-one'))).status,404);
f.change(s=>{s.db.patients.pop();s.db.visits[0].notes='x'.repeat(132000);});
assert.equal((await open(query('visits','visit-one'))).body.code,'review_record_too_large');
f.change(s=>{s.db.visits[0].notes='SYNTHETIC_VISIT_PRIVATE';s.sourceReviewAccess={legacy:'SYNTHETIC_HISTORY'};});
assert.equal((await open(query('visits','visit-one'))).body.code,'review_audit_unavailable');assert.equal(f.state().sourceReviewAccess.legacy,'SYNTHETIC_HISTORY');
f.change(s=>{s.sourceReviewAccess=[];});
f.setWriteFailure(true);let r=await open(query('visits','visit-one'));f.setWriteFailure(false);
assert.notEqual(r.status,200);assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_VISIT_PRIVATE/);assert.equal(f.state().sourceReviewAccess.length,0);
f.onCommit(()=>f.change(s=>{s.db.meta.syntheticConcurrent='retained';}));
r=await open(query('visits','visit-one'));assert.equal(r.status,409);assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_VISIT_PRIVATE/);assert.equal(f.state().sourceReviewAccess.length,0);
assert.equal(f.state().db.meta.syntheticConcurrent,'retained');
console.log('Clinical source-record API: scoped private current content, exact identity, denials, bounded results and audit-before-release passed.');
