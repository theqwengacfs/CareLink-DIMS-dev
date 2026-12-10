/* Synthetic indexed processing outcomes are not durable field-level receipts. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
const token=f.tokens['caregiver.nairobird'];
let result=await f.call('state',{method:'PUT',token,body:{patches:[
 {c:'visits',id:'synthetic-ack-v',set:{patientId:'long',notes:'Synthetic acknowledged note'}},
 {c:'dqIssues',id:'synthetic-denied',set:{status:'waived'}},
 null
]}});
assert.equal(result.status,200);
assert.deepEqual(result.body.results,[{index:0,status:'processed'},{index:1,status:'rejected',reason:'quality_command_required'},{index:2,status:'rejected',reason:'invalid_patch'}]);
assert.deepEqual(result.body.rejected.map(x=>x.index),[1,2]);
assert(!JSON.stringify(result.body).includes('Synthetic acknowledged note'));
result=await f.call('state',{method:'PUT',token,body:{patches:[{c:'visits',id:'synthetic-ack-v',set:{notes:'Synthetic second note'}}]}});
assert.deepEqual(result.body.results,[{index:0,status:'processed'}]);assert.deepEqual(result.body.rejected,[]);
console.log('Sync API indexed processing: accepted, refused and malformed inputs are distinguished without returning patient content; outcomes are not durable receipts.');
