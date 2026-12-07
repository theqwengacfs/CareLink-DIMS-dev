/* Synthetic rollback/installation mismatch containment, not rollback detection. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),token=f.tokens['caregiver.nairobird'];
const initial=f.state(),rev=initial.rev,root=f.kv.get('carelink_cloud_v66');
assert.ok(Number.isSafeInteger(rev) && rev>0);
let r=await f.call('state?since='+rev,{token});assert.equal(r.status,200);assert.equal(r.body.unchanged,true);
r=await f.call('state?since='+(rev+1),{token});assert.equal(r.status,409);assert.equal(r.body.code,'revision_ahead');assert.notEqual(r.body.unchanged,true);
for(const since of ['-1','1.5','Infinity']){r=await f.call('state?since='+since,{token});assert.equal(r.status,400);assert.equal(r.body.code,'invalid_revision');}
const patches=[{c:'personalPrefs',id:'fx-caregiver',set:{synthetic:'held'}}];
for(const extra of [{},{receipt:{version:'v1',id:'abcdefabcdefabcdefabcdefabcdefab'}}]){
 r=await f.call('state',{method:'PUT',token,body:{baseRev:rev+1,patches,...extra}});
 assert.equal(r.status,409);assert.equal(r.body.code,'revision_ahead');
 assert.equal(f.kv.get('carelink_cloud_v66'),root,'future base never changes primary or creates a receipt');
}
r=await f.call('state',{method:'PUT',token,body:{baseRev:rev,patches}});
assert.equal(r.status,200);assert.equal(r.body.rev,rev+1);assert.deepEqual(r.body.rejected,[]);
r=await f.call('state',{method:'PUT',token,body:{baseRev:rev,patches:[{c:'personalPrefs',id:'fx-caregiver',set:{synthetic:'later'}}]}});
assert.equal(r.status,200,'ordinary older base remains supported and is not a rollback proof');
console.log('Sync revision boundary: future reads/writes pause without mutating work or receipts; current and older bases remain usable.');
