/* Synthetic regression: pre-enrolment records are still clinical history. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),cg=f.tokens['caregiver.nairobird'],mcm=f.tokens['mcm.kisumu'];
f.change(s=>{
 s.db.patients.push({id:'synthetic-draft',name:'Synthetic draft',nationalId:'SYNTHETIC-DRAFT-ID',countyId:'kisumu',areaId:'nairobird',caregiverId:'fx-caregiver',status:'assessment_initiated'},
  {id:'synthetic-malformed',name:'Synthetic malformed state',countyId:'kisumu',areaId:'nairobird',caregiverId:'fx-caregiver'},
  {id:'synthetic-collision',name:'Synthetic collision A',countyId:'kisumu',areaId:'nairobird'},
  {id:'synthetic-collision',name:'Synthetic collision B',countyId:'other',areaId:'elsewhere'});
 s.db.documents.push({id:'synthetic-linked-doc',patientId:'fresh',title:'Synthetic linked evidence'});
 s.db.visits.push({id:'synthetic-linked-visit',patientId:'fresh',notes:'Synthetic linked history'});
});
const before=JSON.stringify([f.state().db.patients,f.state().db.documents,f.state().db.visits]);
const patches=['fresh','synthetic-draft','synthetic-malformed','long','other','synthetic-collision','synthetic-missing'].map(id=>({c:'patients',id,del:true}));
const base=f.state().rev,body={opId:'synthetic-patient-delete-retention-0001',baseRev:base,patches};
let r=await f.call('state',{method:'PUT',token:cg,body});assert.equal(r.status,200);
assert.equal(r.body.rejected.length,patches.length);assert.ok(r.body.rejected.every(x=>x.reason==='clinical_history_retained'));
assert.ok(r.body.results.every(x=>x.status==='rejected'));assert.equal(JSON.stringify([f.state().db.patients,f.state().db.documents,f.state().db.visits]),before);
const rev=f.state().rev;r=await f.call('state',{method:'PUT',token:cg,body});assert.equal(r.body.duplicate,true);assert.equal(f.state().rev,rev);
assert.ok(r.body.results.every(x=>x.status==='rejected'));assert.equal(JSON.stringify([f.state().db.patients,f.state().db.documents,f.state().db.visits]),before);
r=await f.call('state',{method:'PUT',token:mcm,body:{patches:[{c:'patients',id:'fresh',del:true}]}});
assert.equal(r.body.rejected[0]?.reason,'clinical_history_retained','unreceipted legacy clients cannot delete either');
assert.equal(JSON.stringify([f.state().db.patients,f.state().db.documents,f.state().db.visits]),before);
r=await f.call('state',{method:'PUT',token:cg,body:{patches:[{c:'patients',id:'fresh',set:{notes:'Synthetic permitted non-lifecycle edit'}}]}});
assert.deepEqual(r.body.rejected,[]);assert.equal(f.state().db.patients.find(p=>p.id==='fresh').notes,'Synthetic permitted non-lifecycle edit');
assert.equal((await f.call('state',{method:'PUT',body:{patches:[{c:'patients',id:'fresh',del:true}]}})).status,401);
console.log('Patient retention: enrolled, pre-enrolment, malformed, out-of-scope, duplicate and missing IDs refuse generic deletion; exact receipts preserve refusal.');
