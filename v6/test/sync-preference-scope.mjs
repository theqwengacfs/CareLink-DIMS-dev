/* Synthetic account isolation across historical preference deltas. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),cg=f.tokens['caregiver.nairobird'],mcm=f.tokens['mcm.kisumu'],chief=f.tokens.chief;
f.change(s=>{
 s.db.personalPrefs={'fx-caregiver':{theme:'SYNTHETIC_CG_CURRENT'},'fx-mcm':{theme:'SYNTHETIC_MCM_CURRENT'},
  'caregiver.nairobird':{theme:'SYNTHETIC_LEGACY_USERNAME'},'synthetic-malformed':{legacy:true}};
 s.rev++;s.deltas=[{rev:s.rev,patches:[
  {c:'personalPrefs',id:'fx-caregiver',set:{theme:'SYNTHETIC_CG_OLD'},before:{theme:'SYNTHETIC_CG_BEFORE'}},
  {c:'personalPrefs',id:'fx-mcm',set:{theme:'SYNTHETIC_MCM_OLD'},before:{theme:'SYNTHETIC_MCM_BEFORE'}},
  {c:'personalPrefs',id:'caregiver.nairobird',set:{theme:'SYNTHETIC_LEGACY_USERNAME'}},
  {c:'personalPrefs',id:'synthetic-missing',set:{theme:'SYNTHETIC_REMOVED'}}]}];
});
const rev=f.state().rev,original=JSON.stringify([f.state().db.personalPrefs,f.state().deltas]);
for(const [token,current,notAllowed] of [[cg,'SYNTHETIC_CG_CURRENT',/SYNTHETIC_MCM|SYNTHETIC_LEGACY|SYNTHETIC_REMOVED|SYNTHETIC_CG_OLD|SYNTHETIC_CG_BEFORE/],
 [mcm,'SYNTHETIC_MCM_CURRENT',/SYNTHETIC_CG|SYNTHETIC_LEGACY|SYNTHETIC_REMOVED|SYNTHETIC_MCM_OLD|SYNTHETIC_MCM_BEFORE/]]){
 const res=await f.call('state?since='+(rev-1),{token});assert.equal(res.status,200);
 assert.equal(res.body.patches.length,1);assert.equal(res.body.patches[0].set.theme,current);assert.equal(res.body.patches[0].before,undefined);
 assert.doesNotMatch(JSON.stringify(res.body),notAllowed);
}
const admin=await f.call('state?since='+(rev-1),{token:chief});assert.equal(admin.status,200);
assert.deepEqual(admin.body.patches,[]);assert.doesNotMatch(JSON.stringify(admin.body),/SYNTHETIC_/);
assert.equal(JSON.stringify([f.state().db.personalPrefs,f.state().deltas]),original);
f.change(s=>{s.db.personalPrefs['fx-caregiver']={legacy:'SYNTHETIC_CURRENT'};s.rev++;s.deltas=[{rev:s.rev,patches:[{c:'personalPrefs',id:'fx-caregiver',set:{theme:'SYNTHETIC_OLD'}}]}];});
const changed=await f.call('state?since='+(f.state().rev-1),{token:cg});assert.equal(changed.body.patches[0].set.legacy,'SYNTHETIC_CURRENT');assert.doesNotMatch(JSON.stringify(changed.body),/SYNTHETIC_OLD/);
f.change(s=>{s.db.personalPrefs['fx-caregiver']='SYNTHETIC_MALFORMED';s.rev++;s.deltas=[{rev:s.rev,patches:[{c:'personalPrefs',id:'fx-caregiver',set:{theme:'SYNTHETIC_OLD'}}]}];});
const malformed=await f.call('state?since='+(f.state().rev-1),{token:cg});assert.deepEqual(malformed.body.patches,[]);assert.equal(f.state().db.personalPrefs['fx-caregiver'],'SYNTHETIC_MALFORMED');
console.log('Sync preference scope: other accounts, historical values and malformed rows withheld from delta reads without changing storage.');
