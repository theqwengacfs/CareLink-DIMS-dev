/* Scoped synthetic verification of retained sync work. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
f.change(s=>{s.db.visits.push({id:'synthetic-scope-visit',patientId:'long',notes:'Synthetic matching note',optionalField:null},
 {id:'synthetic-hidden-visit',patientId:'homa',notes:'Synthetic private note'});});
const rev=f.state().rev, token=f.tokens['caregiver.nairobird'];
const patches=[{c:'visits',id:'synthetic-scope-visit',set:{notes:'Synthetic matching note'}},
 {c:'visits',id:'synthetic-scope-visit',set:{notes:'Synthetic different note'}},
 {c:'visits',id:'synthetic-hidden-visit',set:{notes:'Synthetic private note'}},
 {c:'visits',id:'synthetic-absent',set:{notes:'Synthetic private note'}},
 {c:'visits',id:'synthetic-scope-visit',del:true},
 {c:'users',id:'fx-caregiver',set:{name:'Synthetic fixture caregiver'}},
 {c:'visits',id:'synthetic-scope-visit',set:{}},
 {c:'visits',id:'synthetic-scope-visit',set:{optionalField:null}},
 {c:'visits',id:'synthetic-scope-visit',set:{missingField:null}},
 {c:'visits',id:'synthetic-scope-visit',set:{notes:'Synthetic matching note',missingField:null}}];
const r=await f.call('state/verify-held',{method:'POST',token,body:{patches}});
assert.equal(r.status,200);assert.deepEqual(r.body.results,['matches_shared','needs_review','needs_review','needs_review','needs_review','needs_review','needs_review','needs_review','needs_review','needs_review']);
assert.equal(r.body.rev,rev);assert.equal(f.state().rev,rev,'verification must not write shared records');
assert(!JSON.stringify(r.body).includes('Synthetic private note'));
assert.equal((await f.call('state/verify-held',{method:'POST',body:{patches}})).status,401);
assert.equal((await f.call('state/verify-held',{method:'POST',token,body:{patches:Array(101).fill(patches[0])}})).status,400);
// A second row may be invisible, so check uniqueness in retained state as
// well as in the scoped projection. All ambiguous/missing cases look alike.
f.change(s=>{
 s.db.visits.push({id:'synthetic-scope-visit',patientId:'homa',notes:'SYNTHETIC_HIDDEN_COLLISION'},
  {id:'synthetic-visible-dup',patientId:'long',notes:'SYNTHETIC_MATCH'},
  {id:'synthetic-visible-dup',patientId:'long',notes:'SYNTHETIC_OTHER'},
  {id:'123',patientId:'long',notes:'SYNTHETIC_NUMERIC_COLLISION'},
  {id:123,patientId:'homa',notes:'SYNTHETIC_HIDDEN_NUMERIC'});
});
const saved=JSON.stringify(f.state().db.visits),batch=[
 {c:'visits',id:'synthetic-scope-visit',set:{notes:'Synthetic matching note'}},
 {c:'visits',id:'synthetic-visible-dup',set:{notes:'SYNTHETIC_MATCH'}},
 {c:'visits',id:'123',set:{notes:'SYNTHETIC_NUMERIC_COLLISION'}},
 {c:'visits',id:'not-present',set:{notes:'SYNTHETIC_MATCH'}},
 {c:'visits',id:'synthetic-hidden-visit',set:{notes:'Synthetic private note'}}];
const ambiguous=await f.call('state/verify-held',{method:'POST',token,body:{patches:batch}});
assert.equal(ambiguous.status,200);assert.deepEqual(ambiguous.body.results,Array(batch.length).fill('needs_review'));
assert.doesNotMatch(JSON.stringify(ambiguous.body),/SYNTHETIC_|Synthetic private note/);
assert.equal(JSON.stringify(f.state().db.visits),saved,'comparison never alters source data');
f.change(s=>{s.db.visits={legacy:'SYNTHETIC_MALFORMED'};});
const malformed=await f.call('state/verify-held',{method:'POST',token,body:{patches:[patches[0]]}});
assert.equal(malformed.status,200);assert.deepEqual(malformed.body.results,['needs_review']);assert.equal(f.state().db.visits.legacy,'SYNTHETIC_MALFORMED');
console.log('Held-work API: scoped exact comparison, ambiguous-ID refusal, no cross-scope existence oracle, no delete approval, no shared writes.');
