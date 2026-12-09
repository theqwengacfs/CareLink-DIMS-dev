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
const comparison=await f.call('state/verify-held',{method:'POST',token,body:{patches,includeReviewable:true,includeValues:true}});
assert.equal(comparison.body.reviewable[0],true);assert.equal(comparison.body.reviewable[2],false);
assert.equal(comparison.body.reviewable[3],false,'missing and out-of-scope records are indistinguishable');
assert.equal(comparison.body.details[2],null);assert.equal(comparison.body.details[3],null);
assert.deepEqual(comparison.body.details[1].fields,[{field:'notes',present:true,value:'Synthetic matching note'}]);
assert.equal(comparison.body.details[4],null,'delete values must not be approved for automatic reapplication');
assert(!JSON.stringify(comparison.body).includes('Synthetic private note'));
const controlId='synthetic-held-review-control-01';
let confirmed=await f.call('state/verify-held',{method:'POST',token,body:{patches:[patches[0]],confirm:true,expectedRev:rev,controlId}});
assert.equal(confirmed.status,200,JSON.stringify(confirmed.body));assert.equal(confirmed.body.duplicate,false);assert.equal(confirmed.body.controlId,controlId);
confirmed=await f.call('state/verify-held',{method:'POST',token,body:{patches:[patches[0]],confirm:true,expectedRev:rev,controlId}});
assert.equal(confirmed.status,200);assert.equal(confirmed.body.duplicate,true);assert.equal(confirmed.body.controlId,controlId);
assert.equal(f.state().audit.filter(a=>a.action==='sync.held_matches_reviewed'&&a.meta?.controlId===controlId).length,1);
assert.match(f.state().audit.find(a=>a.action==='sync.held_matches_reviewed').detail,/does not prove/i);
const bad=await f.call('state/verify-held',{method:'POST',token,body:{patches:[patches[1]],confirm:true,expectedRev:rev,controlId:'synthetic-held-review-control-02'}});
assert.equal(bad.status,409,'a mismatching record must not be accepted');
const stale=await f.call('state/verify-held',{method:'POST',token,body:{patches:[patches[0]],confirm:true,expectedRev:rev-1,controlId:'synthetic-held-review-control-03'}});
assert.equal(stale.status,409,'a stale comparison must be redone');
assert.equal(f.state().rev,rev,'comparisons and their audit do not change records or the data revision');
console.log('Held-work API: scoped comparison, bounded current values, out-of-scope privacy, audited idempotent acceptance and stale/mismatch refusal.');
