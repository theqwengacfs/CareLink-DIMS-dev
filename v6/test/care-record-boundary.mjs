/* Synthetic hosted resident-linked care records; no live data. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
f.change(s=>{
 s.db.careResidents=[{id:'resident-visible',patientId:'long'}, {id:'resident-other',patientId:'other'},
  {id:'resident-duplicate',patientId:'long'},{id:'resident-duplicate',patientId:'other'}];
 s.db.careLogs=[{id:'log-visible',residentId:'resident-visible',note:'SYNTHETIC_CURRENT_LOG'},
  {id:'log-other',residentId:'resident-other',note:'SYNTHETIC_HIDDEN_LOG'},
  {id:'log-ambiguous',residentId:'resident-duplicate',note:'SYNTHETIC_AMBIGUOUS_LOG'},
  {id:'log-duplicate',residentId:'resident-visible',note:'SYNTHETIC_DUPLICATE_LOG'},
  {id:'log-duplicate',residentId:'resident-other',note:'SYNTHETIC_DUPLICATE_OTHER'}];
 s.db.careIncidents=[{id:'incident-visible',residentId:'resident-visible',actions:'SYNTHETIC_CURRENT_INCIDENT'},
  {id:'incident-hidden',residentId:'resident-other',actions:'SYNTHETIC_HIDDEN_INCIDENT'}];
 s.rev++;s.deltas=[{rev:s.rev,patches:[
  {c:'careLogs',id:'log-visible',set:{note:'SYNTHETIC_OLD_LOG'},before:{note:'SYNTHETIC_BEFORE_LOG'}},
  {c:'careLogs',id:'log-other',set:{note:'SYNTHETIC_HIDDEN_LOG'}},
  {c:'careLogs',id:'log-duplicate',set:{note:'SYNTHETIC_DUPLICATE_LOG'}},
  {c:'careIncidents',id:'incident-visible',set:{actions:'SYNTHETIC_OLD_INCIDENT'},before:{actions:'SYNTHETIC_BEFORE_INCIDENT'}},
  {c:'careIncidents',id:'incident-hidden',set:{actions:'SYNTHETIC_HIDDEN_INCIDENT'}}]}];
});
const since=f.state().rev-1,preserved=JSON.stringify([f.state().db.careLogs,f.state().db.careIncidents,f.state().deltas]);
async function read(user,route){
 const res=await f.call(route,{token:f.tokens[user]});assert.equal(res.status,200,user+' '+route);
 if(route==='state?fast=1'){
  let parts=res.body.part0;for(let i=1;i<res.body.totalParts;i++)parts+=(await f.call('state?fast=1&targetRev='+res.body.rev+'&part='+i,{token:f.tokens[user]})).body.data;
  return JSON.parse(zlib.gunzipSync(Buffer.from(parts,'base64')));
 }
 return res.body;
}
for(const user of ['caregiver.nairobird','mcm.kisumu','synthetic-finance.localtest']){
 for(const route of ['state','state?fast=1','state/collection?name=careLogs','state/collection?name=careIncidents','state?since='+since]){
  const body=await read(user,route),text=JSON.stringify(body);
  assert.doesNotMatch(text,/SYNTHETIC_(HIDDEN|AMBIGUOUS|DUPLICATE|OLD|BEFORE)_/,user+' '+route);
  if(user!=='mcm.kisumu')assert.doesNotMatch(text,/SYNTHETIC_CURRENT_INCIDENT/,user+' '+route);
  if(user==='synthetic-finance.localtest')assert.doesNotMatch(text,/SYNTHETIC_CURRENT_(LOG|INCIDENT)/);
  if(user==='mcm.kisumu' && route==='state?since='+since){
   assert.equal(body.patches.find(p=>p.id==='log-visible').set.note,'SYNTHETIC_CURRENT_LOG');
   assert.equal(body.patches.find(p=>p.id==='incident-visible').set.actions,'SYNTHETIC_CURRENT_INCIDENT');
   assert.ok(body.patches.every(p=>!Object.hasOwn(p,'before')));
  }
 }
}
for(const user of ['caregiver.nairobird','mcm.kisumu','synthetic-finance.localtest','chief']){
 const r=await f.call('state',{method:'PUT',token:f.tokens[user],body:{patches:[
  {c:'careLogs',id:'new-log',set:{residentId:'resident-visible',note:'SYNTHETIC_NEW_LOG'}},
  {c:'careIncidents',id:'incident-visible',del:true}]}});
 assert.deepEqual(r.body.rejected.map(x=>x.reason),['care_record_command_required','care_record_command_required']);
 assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC_NEW_LOG/);
}
assert.equal(JSON.stringify([f.state().db.careLogs,f.state().db.careIncidents]),JSON.stringify(JSON.parse(preserved).slice(0,2)));
f.change(s=>{s.db.users.find(u=>u.username==='mcm.kisumu').permOverrides={deny:['care.incident']};});
for(const route of ['state','state/collection?name=careIncidents','state?since='+since]){
 const body=await read('mcm.kisumu',route);assert.doesNotMatch(JSON.stringify(body),/SYNTHETIC_CURRENT_INCIDENT/);
}
f.change(s=>{s.db.careResidents={legacy:'SYNTHETIC_MALFORMED_RESIDENT'};s.db.careLogs={legacy:'SYNTHETIC_MALFORMED_LOG'};});
const malformed=await read('mcm.kisumu','state');assert.deepEqual(malformed.db.careLogs,[]);assert.deepEqual(malformed.db.careIncidents,[]);
assert.doesNotMatch(JSON.stringify(malformed),/SYNTHETIC_MALFORMED_/);
assert.equal(f.state().db.careLogs.legacy,'SYNTHETIC_MALFORMED_LOG');
console.log('Resident-linked care: scoped current reads, historical redaction, collision/denial handling and paused generic writes preserve retained data.');
