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
assert.deepEqual(result.body.results,[{index:0,status:'processed'}]);assert.deepEqual(result.body.rejected,[]);assert.deepEqual(result.body.transformed,[]);
// An administrator's mixed profile update is processed after server-owned
// credential fields are removed. Never claim that every input value survived.
const admin=f.tokens.chief;
result=await f.call('state',{method:'PUT',token:admin,body:{patches:[
 {c:'users',id:'fx-caregiver',set:{name:'Synthetic confirmed profile',tempPassword:'SYNTHETIC_PASSWORD_MUST_NOT_RETURN'}}]}});
assert.equal(result.status,200);assert.deepEqual(result.body.results,[{index:0,status:'transformed',reason:'server_changed_value'}]);
assert.deepEqual(result.body.transformed,[{index:0,reason:'server_changed_value'}]);assert.deepEqual(result.body.rejected,[]);
assert.doesNotMatch(JSON.stringify(result.body),/SYNTHETIC_PASSWORD_MUST_NOT_RETURN|Synthetic confirmed profile/);
assert.equal(f.state().db.users.find(u=>u.id==='fx-caregiver').name,'Synthetic confirmed profile');
assert.equal(f.state().db.users.find(u=>u.id==='fx-caregiver').tempPassword,undefined);
// Two updates to the same field can both be processed but only the last
// equals final state. Neither is represented as a durable receipt.
result=await f.call('state',{method:'PUT',token:admin,body:{patches:[
 {c:'syntheticAckRows',id:'same-id',set:{value:'SYNTHETIC_FIRST'}},
 {c:'syntheticAckRows',id:'same-id',set:{value:'SYNTHETIC_SECOND'}}]}});
assert.deepEqual(result.body.results,[{index:0,status:'transformed',reason:'server_changed_value'},{index:1,status:'processed'}]);
assert.equal(f.state().db.syntheticAckRows[0].value,'SYNTHETIC_SECOND');assert.doesNotMatch(JSON.stringify(result.body),/SYNTHETIC_FIRST|SYNTHETIC_SECOND/);
// Invalid stored collection shape must not be reset to an empty list.
f.change(s=>{s.db.syntheticMalformed={legacy:'SYNTHETIC_STORED_VALUE'};});
result=await f.call('state',{method:'PUT',token:admin,body:{patches:[{c:'syntheticMalformed',id:'new',set:{value:'SYNTHETIC_NEW'}}]}});
assert.equal(result.body.rejected[0].reason,'stored_collection_invalid');assert.equal(f.state().db.syntheticMalformed.legacy,'SYNTHETIC_STORED_VALUE');
assert.doesNotMatch(JSON.stringify(result.body),/SYNTHETIC_(STORED_VALUE|NEW)/);
// Settings are sanitized, preferences are merged, and null on an existing
// generic row means deletion. Compare the final snapshot rather than the delta.
result=await f.call('state',{method:'PUT',token:admin,body:{patches:[
 {c:'settings',id:'settings',set:{value:{syntheticSetting:'SYNTHETIC_SETTING',system:{syntheticSecret:'SYNTHETIC_FILTERED'}}}},
 {c:'personalPrefs',id:'chief',set:{syntheticPref:'SYNTHETIC_PREF',syntheticNull:null}},
 {c:'syntheticAckRows',id:'same-id',set:{value:null}}
]}});
assert.equal(result.status,200);
assert.deepEqual(result.body.results,[{index:0,status:'transformed',reason:'server_changed_value'},{index:1,status:'processed'},{index:2,status:'processed'}]);
assert.equal(f.state().db.settings.syntheticSetting,'SYNTHETIC_SETTING');
assert.equal(f.state().db.personalPrefs.chief.syntheticNull,null);
assert.equal(Object.hasOwn(f.state().db.syntheticAckRows[0],'value'),false);
assert.doesNotMatch(JSON.stringify(result.body),/SYNTHETIC_(SETTING|FILTERED|PREF)/);
result=await f.call('state',{method:'PUT',token:admin,body:{patches:[
 {c:'syntheticAckRows',id:'same-id',del:true},
 {c:'syntheticAckRows',id:'same-id',set:{value:'SYNTHETIC_RECREATED'}}
]}});
assert.deepEqual(result.body.results,[{index:0,status:'transformed',reason:'server_changed_value'},{index:1,status:'processed'}]);
assert.doesNotMatch(JSON.stringify(result.body),/SYNTHETIC_RECREATED/);
console.log('Sync API indexed processing: refused and transformed results, settings, preferences, deletion, repeated IDs and preserved malformed collections; no durable receipt is claimed.');
