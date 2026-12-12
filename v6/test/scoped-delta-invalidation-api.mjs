/* Synthetic current-scope invalidation: hidden historical data stays hidden. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),name='caregiver.nairobird',token=f.tokens[name];
const setPatientArea=async area=>{
  const before=f.state().rev;
  f.change(s=>{
    s.db.patients.find(p=>p.id==='long').areaId=area;
    s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'patients',id:'long',set:{areaId:area},before:{areaId:'SYNTHETIC-OLD-AREA'}}]}];
  });
  const response=await f.call('state?since='+before,{token});assert.equal(response.status,200);
  assert.equal(response.body.requiresScopedRefresh,true,'a patient geography change requires a scoped replacement');
  return response.body;
};
const removed=await setPatientArea('manyatta');
assert.equal(removed.patches.some(p=>p.c==='patients'&&p.id==='long'),false,'out-of-scope patient details remain withheld');
assert.doesNotMatch(JSON.stringify(removed),/SYNTHETIC-OLD-AREA/);
const admitted=await setPatientArea('nairobird');
assert.equal(admitted.requiresScopedRefresh,true,'a newly visible partial patch is not treated as a complete record');
{
 const before=f.state().rev;f.change(s=>{s.db.patients.find(p=>p.id==='long').notes='Synthetic visible update';
   s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'patients',id:'long',set:{notes:'Synthetic visible update'}}]}];});
 const response=await f.call('state?since='+before,{token});assert.equal(response.status,200);
 assert.notEqual(response.body.requiresScopedRefresh,true,'an ordinary delivered field update need not reload everything');
 assert.equal(response.body.patches[0].set.notes,'Synthetic visible update');
}
{
 const before=f.state().rev;f.change(s=>{s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'visits',id:'synthetic-other',set:{patientId:'homa',notes:'SYNTHETIC-HIDDEN-VISIT'}}]}];});
 const response=await f.call('state?since='+before,{token});assert.equal(response.status,200);
 assert.equal(response.body.requiresScopedRefresh,true);assert.doesNotMatch(JSON.stringify(response.body),/SYNTHETIC-HIDDEN-VISIT|synthetic-other/);
}
// A wholly unrelated, globally withheld audit patch alone need not disclose
// its presence through this marker or force a large scoped download.
{
 const before=f.state().rev;f.change(s=>{s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'audit',id:'synthetic-audit',set:{detail:'SYNTHETIC-SECRET'}}]}];});
 const response=await f.call('state?since='+before,{token});assert.equal(response.status,200);
 assert.notEqual(response.body.requiresScopedRefresh,true);assert.doesNotMatch(JSON.stringify(response.body),/SYNTHETIC-SECRET/);
}
console.log('Scoped delta invalidation API: hidden and newly visible patient geography requires a fresh scope without exposing hidden values.');
