/* Synthetic authenticated tests; not a publishing, consent, retention or device-security certification. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();const owner='caregiver.nairobird',other='synthetic-assistant.localtest';
f.change(s=>{
 s.db.workspaceDrafts=[
  {id:'draft-one',ownerId:'fx-caregiver',kind:'report',summary:'SYNTHETIC-CURRENT-OWNER'},
  {id:'draft-other',ownerId:'fx-assistant',kind:'report',summary:'SYNTHETIC-OTHER-OWNER'},
  {id:'draft-out',ownerId:'fx-caregiver',patientId:'homa',summary:'SYNTHETIC-OUT-OF-SCOPE'},
  {id:'draft-zero',ownerId:'fx-caregiver',patientId:0,summary:'SYNTHETIC-OUT-ZERO'},
  {id:'draft-duplicate',ownerId:'fx-caregiver',summary:'SYNTHETIC-DUPLICATE-ONE'},
  {id:'draft-duplicate',ownerId:'fx-assistant',summary:'SYNTHETIC-DUPLICATE-TWO'}
 ];
 s.rev++;s.deltas=[{rev:s.rev,patches:[
  {c:'workspaceDrafts',id:'draft-one',set:{ownerId:'fx-assistant',summary:'SYNTHETIC-OLD-OWNER'},before:{summary:'SYNTHETIC-OLD-BEFORE'}},
  {c:'workspaceDrafts',id:'draft-other',set:{ownerId:'fx-caregiver',summary:'SYNTHETIC-OTHER-OLD'}},
  {c:'workspaceDrafts',id:'draft-duplicate',set:{ownerId:'fx-caregiver',summary:'SYNTHETIC-DUPLICATE-HISTORY'}},
  {c:'workspaceDrafts',id:'deleted-draft',set:{ownerId:'fx-caregiver',summary:'SYNTHETIC-DELETED'}}
 ]}];
});
const token=f.tokens[owner],since=f.state().rev-1;
for(const route of ['state','state/collection?name=workspaceDrafts','state?since='+since]){
 const r=await f.call(route,{token});assert.equal(r.status,200,route);
 assert.doesNotMatch(JSON.stringify(r.body),/SYNTHETIC-(OTHER|OUT|DUPLICATE|OLD|DELETED)/);
 assert.match(JSON.stringify(r.body),/SYNTHETIC-CURRENT-OWNER/);
}
const otherDelta=await f.call('state?since='+since,{token:f.tokens[other]});assert.equal(otherDelta.status,200);
assert.doesNotMatch(JSON.stringify(otherDelta.body),/SYNTHETIC-(CURRENT|OLD|DUPLICATE|OTHER-OLD)/);assert.match(JSON.stringify(otherDelta.body),/SYNTHETIC-OTHER-OWNER/);
const packed=async(route)=>{const r=await f.call(route,{token});assert.equal(r.status,200);let data=r.body.part0;for(let i=1;i<r.body.totalParts;i++){const p=await f.call(`state?fast=1&targetRev=${r.body.rev}&part=${i}`,{token});data+=p.body.data;}return {rev:r.body.rev,db:JSON.parse(zlib.gunzipSync(Buffer.from(data,'base64'))).db};};
const first=await packed('state?fast=1');assert.match(JSON.stringify(first.db.workspaceDrafts),/SYNTHETIC-CURRENT-OWNER/);
// Change the primary without clearing the API's fast-pack ring, as a second writer would.
const changed=f.state();changed.db.workspaceDrafts.find(x=>x.id==='draft-one').ownerId='fx-assistant';changed.rev++;changed.saved=new Date(Date.now()+1000).toISOString();f.kv.set('carelink_cloud_v66',JSON.stringify(changed));
const stale=await packed('state?fast=1&targetRev='+first.rev);assert.doesNotMatch(JSON.stringify(stale.db.workspaceDrafts),/SYNTHETIC-CURRENT-OWNER/);assert.equal(stale.rev,changed.rev);
const before=JSON.stringify(f.state().db.workspaceDrafts);
for(const patch of [
 {c:'workspaceDrafts',id:'draft-one',set:{ownerId:'fx-caregiver',summary:'forged'}},
 {c:'workspaceDrafts',id:'draft-other',del:true},
 {c:'workspaceDrafts',id:'draft-duplicate',set:{ownerId:'fx-caregiver',summary:'forged'}},
 {c:'workspaceDrafts',id:'new',set:{id:'different',ownerId:'fx-caregiver'}},
 {c:'workspaceDrafts',id:'draft-out',set:{patientId:null,ownerId:'fx-caregiver'}}
]){const r=await f.call('state',{method:'PUT',token,body:{patches:[patch]}});assert.equal(r.status,200);assert.equal(r.body.rejected[0].reason,'clinical_scope_denied');}
assert.equal(JSON.stringify(f.state().db.workspaceDrafts),before);
const allowed=await f.call('state',{method:'PUT',token,body:{patches:[{c:'workspaceDrafts',id:'new-own',set:{id:'new-own',ownerId:'fx-caregiver',kind:'report',summary:'SYNTHETIC-NEW-OWN'}}]}});
assert.equal(allowed.status,200);assert.deepEqual(allowed.body.rejected,[]);assert.ok(f.state().db.workspaceDrafts.some(r=>r.id==='new-own'));
const out=await f.call('auth/logout',{method:'POST',token});assert.equal(out.status,200);
const login=await f.call('auth/login',{method:'POST',body:{username:owner,password:f.passwords[owner]}});assert.equal(login.status,200);
assert.doesNotMatch(JSON.stringify(login.body),/SYNTHETIC-(OTHER|OUT|DUPLICATE|OLD|DELETED|CURRENT-OWNER)/);
console.log('Workspace draft privacy: synthetic owner, scope, duplicate, historical delta, stale fast-pack and forged-write checks passed.');
