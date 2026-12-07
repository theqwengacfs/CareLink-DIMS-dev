/* Synthetic account ambiguity and wildcard-denial checks, no live data. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),token=f.tokens['mcm.kisumu'];
f.change(s=>{
 s.db.mcmNotes=[{id:'synthetic-note',patientId:'long',subjective:'SYNTHETIC_PRIVATE_NOTE'}];
 s.db.patientConditions=[{id:'synthetic-condition',patientId:'long',key:'diabetes',notes:'SYNTHETIC_PRIVATE_CONDITION'}];
 s.db.careResidents=[{id:'synthetic-resident',patientId:'long'}];
 s.db.careLogs=[{id:'synthetic-log',residentId:'synthetic-resident',note:'SYNTHETIC_PRIVATE_LOG'}];
 s.db.careIncidents=[{id:'synthetic-incident',residentId:'synthetic-resident',actions:'SYNTHETIC_PRIVATE_INCIDENT'}];
 s.rev++;s.deltas=[{rev:s.rev,patches:[
  {c:'mcmNotes',id:'synthetic-note',set:{subjective:'SYNTHETIC_PRIVATE_OLD'}},
  {c:'patientConditions',id:'synthetic-condition',set:{notes:'SYNTHETIC_PRIVATE_OLD'}},
  {c:'careLogs',id:'synthetic-log',set:{note:'SYNTHETIC_PRIVATE_OLD'}},
  {c:'careIncidents',id:'synthetic-incident',set:{actions:'SYNTHETIC_PRIVATE_OLD'}}]}];
});
const since=f.state().rev-1;
const commandId='synthetic-authority-retry',commandPayload={patientId:'fresh',...f.plan};
const initialCommand=await f.command('mcm.kisumu','enrol_fresh',commandPayload,commandId);
assert.equal(initialCommand.status,200,JSON.stringify(initialCommand.body));
const saved=JSON.stringify(['mcmNotes','patientConditions','careLogs','careIncidents'].map(k=>f.state().db[k]));
const read=route=>f.call(route,{token});
let r=await read('state');assert.equal(r.status,200);
for(const suffix of ['NOTE','CONDITION','LOG','INCIDENT'])assert.match(JSON.stringify(r.body),new RegExp('SYNTHETIC_PRIVATE_'+suffix));
async function verifyWithheld(label){
 for(const route of ['state','state/collection?name=mcmNotes','state/collection?name=patientConditions',
  'state/collection?name=careLogs','state/collection?name=careIncidents','state?since='+since]){
  const response=await read(route);assert.equal(response.status,200,label+' '+route);
  assert.doesNotMatch(JSON.stringify(response.body),/SYNTHETIC_PRIVATE_/,label+' '+route);
 }
 const fast=await read('state?fast=1');assert.equal(fast.status,200);let parts=fast.body.part0;
 for(let i=1;i<fast.body.totalParts;i++)parts+=(await read('state?fast=1&targetRev='+fast.body.rev+'&part='+i)).body.data;
 assert.doesNotMatch(JSON.stringify(JSON.parse(zlib.gunzipSync(Buffer.from(parts,'base64')))),/SYNTHETIC_PRIVATE_/,label+' fast');
 const inventory=await f.call('care/source-review',{method:'POST',token,body:{patientId:'long',collection:'mcmNotes',offset:0,expectedRev:null}});
 assert.equal(inventory.status,404,label+' source inventory');
 const content=await f.call('care/source-record',{method:'POST',token,body:{patientId:'long',collection:'mcmNotes',recordId:'synthetic-note',expectedRev:f.state().rev}});
 assert.equal(content.status,404,label+' source record');
 const beforeCommand=JSON.stringify(f.state());
 for(const requestId of [commandId,'synthetic-authority-new']){
  const command=await f.command('mcm.kisumu','enrol_fresh',commandPayload,requestId);
  assert.equal(command.status,403,label+' clinical command');assert.equal(command.body.code,'clinical_authority_denied');
 }
 assert.equal(JSON.stringify(f.state()),beforeCommand,label+' command denial is non-mutating');
 assert.equal(JSON.stringify(['mcmNotes','patientConditions','careLogs','careIncidents'].map(k=>f.state().db[k])),saved);
}
// Wildcard deny takes precedence even over contradictory specific grants.
f.change(s=>{s.db.users.find(u=>u.id==='fx-mcm').permOverrides={deny:['*'],grant:['clinical.mcm','condition.*','care.*']};});
await verifyWithheld('wildcard deny');
r=await f.call('state',{method:'PUT',token,body:{patches:[{c:'patientConditions',id:'synthetic-condition',set:{notes:'SYNTHETIC_PRIVATE_REWRITE'}}]}});
assert.equal(r.body.rejected[0].reason,'condition_write_restricted');
assert.equal(f.state().db.patientConditions[0].notes,'SYNTHETIC_PRIVATE_CONDITION');
f.change(s=>{delete s.db.users.find(u=>u.id==='fx-mcm').permOverrides;});
for(const denied of [['clinical.*'],'malformed', ['clinical.mcm',42]]){
 f.change(s=>{s.db.users.find(u=>u.id==='fx-mcm').permOverrides={deny:denied};});
 const before=JSON.stringify(f.state());
 for(const requestId of [commandId,'synthetic-authority-invalid']){
  const command=await f.command('mcm.kisumu','enrol_fresh',commandPayload,requestId);
  assert.equal(command.status,403);assert.equal(command.body.code,'clinical_authority_denied');
 }
 assert.equal(JSON.stringify(f.state()),before,'invalid or clinical wildcard restriction never changes stored state');
}
f.change(s=>{delete s.db.users.find(u=>u.id==='fx-mcm').permOverrides;});
// Non-active or unreadable account states and malformed override entries are
// not permissions, even when the surrounding session is still accepted.
for(const [label,mutation] of [
 ['suspended account',u=>{u.status='suspended';}],
 ['locked account',u=>{u.status='locked';}],
 ['unknown account status',u=>{u.status='synthetic-unknown';}],
 ['malformed account activity',u=>{u.active='true';}],
 ['malformed denial entry',u=>{u.permOverrides={deny:[42]};}],
 ['malformed grant entry',u=>{u.permOverrides={grant:['condition.*',{}]};}],
 ['malformed grant list',u=>{u.permOverrides={grant:'condition.*'};}]
]){
 const original=f.state().db.users.find(u=>u.id==='fx-mcm');
 f.change(s=>mutation(s.db.users.find(u=>u.id==='fx-mcm')));
 await verifyWithheld(label);
 f.change(s=>{const i=s.db.users.findIndex(u=>u.id==='fx-mcm');s.db.users[i]=original;});
}
// A second hidden account sharing an ID cannot make the first match the actor.
f.change(s=>{s.db.users.push({id:'fx-mcm',username:'synthetic-duplicate.localtest',roleId:'mcm',countyId:'other',status:'active',active:true});});
await verifyWithheld('duplicate account ID');f.change(s=>{s.db.users.pop();});
// A duplicate username, even with another ID, cannot supply permission grants.
f.change(s=>{s.db.users.push({id:'synthetic-other-id',username:'mcm.kisumu',roleId:'mcm',countyId:'other',status:'active',active:true});});
await verifyWithheld('duplicate username');f.change(s=>{s.db.users.pop();});
r=await read('state');assert.match(JSON.stringify(r.body),/SYNTHETIC_PRIVATE_NOTE/);
console.log('Clinical sensitive reads: wildcard denials, duplicate account IDs/usernames and retained source records passed.');
