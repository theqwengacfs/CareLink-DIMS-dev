/* Synthetic historical non-patient deltas must follow current snapshot scope. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
f.change(s=>{
 s.db.inventoryItems=[{id:'synthetic-asset',name:'SYNTHETIC_ASSET_CURRENT',serial:'SYNTHETIC_SERIAL_CURRENT',value:1234}];
 s.db.mcmNotes=[{id:'synthetic-note-dup',patientId:'long',note:'SYNTHETIC_NOTE_DUP_VISIBLE'},
  {id:'synthetic-note-dup',patientId:'other',note:'SYNTHETIC_NOTE_DUP_HIDDEN'},
  {id:'synthetic-note',patientId:'long',note:'SYNTHETIC_NOTE_CURRENT'}];
 s.db.patientConditions=[{id:42,patientId:'long',key:'diabetes',notes:'SYNTHETIC_CONDITION_DUP_VISIBLE'},
  {id:'42',patientId:'other',key:'diabetes',notes:'SYNTHETIC_CONDITION_DUP_HIDDEN'},
  {id:'synthetic-condition',patientId:'long',key:'diabetes',notes:'SYNTHETIC_CONDITION_CURRENT'}];
 s.db.notifications=[{id:'synthetic-notification',userId:'fx-mcm',body:'SYNTHETIC_NOTIFICATION_CURRENT'},
  {id:'synthetic-transferred',userId:'fx-other',body:'SYNTHETIC_NOTIFICATION_OTHER'},
  {id:'synthetic-notification-duplicate',userId:'fx-mcm',body:'SYNTHETIC_NOTIFICATION_DUP_CURRENT'},
  {id:'synthetic-notification-duplicate',userId:'fx-other',body:'SYNTHETIC_NOTIFICATION_DUP_OTHER'}];
 const own=s.db.users.find(u=>u.id==='fx-mcm');own.password='SYNTHETIC_CURRENT_SECRET';
 s.db.teamCalls=[{id:'synthetic-call',callerId:'fx-mcm',participantIds:['fx-mcm','fx-assistant'],
  thread:'dm:fx-mcm:fx-assistant',kind:'audio',state:'ringing',signal:{offer:'SYNTHETIC_CALL_CURRENT',unknown:'SYNTHETIC_CALL_SECRET'}}];
 s.db.budgets=[{id:'synthetic-budget',ownerId:'fx-mcm',note:'SYNTHETIC_BUDGET_CURRENT'},
  {id:'synthetic-duplicate-budget',ownerId:'fx-mcm',note:'SYNTHETIC_DUPLICATE_CURRENT'},
  {id:'synthetic-duplicate-budget',ownerId:'fx-other',note:'SYNTHETIC_HIDDEN_DUPLICATE'}];
 s.db.leaveRequests=[{id:'synthetic-leave',userId:'fx-mcm',reason:'SYNTHETIC_OWN_CURRENT'},
  {id:'synthetic-leave-hidden',userId:'fx-other',reason:'SYNTHETIC_OTHER_CURRENT'}];
 s.db.accountRequests=[{id:'synthetic-request',username:'mcm.kisumu',reason:'SYNTHETIC_REQUEST_CURRENT',code:'SYNTHETIC_CODE_CURRENT'},
  {id:'synthetic-request-other',username:'other.localtest',reason:'SYNTHETIC_REQUEST_OTHER',code:'SYNTHETIC_CODE_OTHER'}];
 s.rev++;s.deltas=[{rev:s.rev,patches:[
  {c:'inventoryItems',id:'synthetic-asset',set:{name:'SYNTHETIC_ASSET_OLD',serial:'SYNTHETIC_SERIAL_OLD'},before:{serial:'SYNTHETIC_SERIAL_BEFORE'}},
  {c:'mcmNotes',id:'synthetic-note-dup',set:{note:'SYNTHETIC_NOTE_DUP_OLD'}},
  {c:'mcmNotes',id:'synthetic-note',set:{note:'SYNTHETIC_NOTE_OLD'}},
  {c:'patientConditions',id:42,set:{notes:'SYNTHETIC_CONDITION_DUP_OLD'}},
  {c:'patientConditions',id:'synthetic-condition',set:{notes:'SYNTHETIC_CONDITION_OLD'}},
  {c:'notifications',id:'synthetic-notification',set:{body:'SYNTHETIC_NOTIFICATION_OLD'},before:{body:'SYNTHETIC_NOTIFICATION_BEFORE'}},
  {c:'notifications',id:'synthetic-transferred',set:{userId:'fx-mcm',body:'SYNTHETIC_TRANSFER_OLD'}},
  {c:'notifications',id:'synthetic-notification-duplicate',set:{body:'SYNTHETIC_NOTIFICATION_DUP_OLD'}},
  {c:'notifications',id:'synthetic-deleted',set:{userId:'fx-mcm',body:'SYNTHETIC_DELETED_OLD'}},
  {c:'users',id:'fx-mcm',set:{password:'SYNTHETIC_PASSWORD_OLD'},before:{password:'SYNTHETIC_PASSWORD_BEFORE'}},
  {c:'teamCalls',id:'synthetic-call',set:{signal:{offer:'SYNTHETIC_CALL_OLD'}}},
  {c:'budgets',id:'synthetic-budget',set:{note:'SYNTHETIC_BUDGET_OLD'},before:{note:'SYNTHETIC_BUDGET_BEFORE'}},
  {c:'budgets',id:'synthetic-duplicate-budget',set:{note:'SYNTHETIC_DUPLICATE_OLD'}},
  {c:'leaveRequests',id:'synthetic-leave',set:{reason:'SYNTHETIC_OWN_OLD'},before:{reason:'SYNTHETIC_OWN_BEFORE'}},
  {c:'leaveRequests',id:'synthetic-leave-hidden',set:{reason:'SYNTHETIC_OTHER_OLD'}},
  {c:'accountRequests',id:'synthetic-request',set:{reason:'SYNTHETIC_REQUEST_OLD',code:'SYNTHETIC_CODE_OLD'}},
  {c:'accountRequests',id:'synthetic-request-other',set:{reason:'SYNTHETIC_REQUEST_OTHER_OLD'}}]}];
});
const rev=f.state().rev,before=JSON.stringify([f.state().db,f.state().deltas]);
const get=token=>f.call('state?since='+(rev-1),{token});
const mcm=await get(f.tokens['mcm.kisumu']);assert.equal(mcm.status,200);const text=JSON.stringify(mcm.body);
assert.doesNotMatch(text,/SYNTHETIC_(?:ASSET|SERIAL|OTHER|CODE|HIDDEN_DUPLICATE|DUPLICATE_OLD|REQUEST_OTHER)/);
assert.doesNotMatch(text,/SYNTHETIC_\w+_(?:OLD|BEFORE)/);
assert.equal(mcm.body.patches.find(p=>p.id==='synthetic-leave').set.reason,'SYNTHETIC_OWN_CURRENT');
assert.equal(mcm.body.patches.find(p=>p.id==='synthetic-request').set.reason,'SYNTHETIC_REQUEST_CURRENT');
assert.ok(!mcm.body.patches.some(p=>p.id==='synthetic-duplicate-budget'));
assert.ok(mcm.body.patches.every(p=>!Object.hasOwn(p,'before')));
assert.equal(mcm.body.patches.find(p=>p.id==='synthetic-note').set.note,'SYNTHETIC_NOTE_CURRENT');
assert.equal(mcm.body.patches.find(p=>p.id==='synthetic-condition').set.notes,'SYNTHETIC_CONDITION_CURRENT');
assert.ok(!mcm.body.patches.some(p=>p.id==='synthetic-note-dup' || p.id===42));
const clinicalFull=await f.call('state',{token:f.tokens['mcm.kisumu']});assert.equal(clinicalFull.status,200);
assert.doesNotMatch(JSON.stringify(clinicalFull.body),/SYNTHETIC_(?:NOTE|CONDITION)_DUP_HIDDEN/);
assert.match(JSON.stringify(clinicalFull.body),/SYNTHETIC_NOTE_DUP_VISIBLE/);
assert.equal(mcm.body.patches.find(p=>p.id==='synthetic-notification').set.body,'SYNTHETIC_NOTIFICATION_CURRENT');
for(const id of ['synthetic-transferred','synthetic-notification-duplicate','synthetic-deleted'])assert.ok(!mcm.body.patches.some(p=>p.id===id));
assert.equal(mcm.body.patches.find(p=>p.id==='synthetic-call').set.signal.offer,'SYNTHETIC_CALL_CURRENT');
assert.doesNotMatch(text,/SYNTHETIC_(?:CURRENT_SECRET|CALL_SECRET|PASSWORD|TRANSFER|DELETED)/);
const assistant=await get(f.tokens['synthetic-assistant.localtest']);assert.equal(assistant.status,200);
const asset=assistant.body.patches.find(p=>p.id==='synthetic-asset');assert.ok(asset);assert.equal(asset.set.name,'SYNTHETIC_ASSET_CURRENT');
assert.equal(asset.set.serial,undefined);assert.equal(asset.set.value,undefined);assert.doesNotMatch(JSON.stringify(assistant.body),/SYNTHETIC_SERIAL/);
const outsider=await get(f.tokens['caregiver.nairobird']);assert.equal(outsider.status,200);
assert.ok(!outsider.body.patches.some(p=>p.id==='synthetic-call'));assert.doesNotMatch(JSON.stringify(outsider.body),/SYNTHETIC_CALL/);
const chief=await get(f.tokens.chief);assert.equal(chief.status,200);
assert.equal(chief.body.patches.find(p=>p.id==='synthetic-asset').set.serial,'SYNTHETIC_SERIAL_CURRENT');
assert.ok(!chief.body.patches.some(p=>p.id==='synthetic-duplicate-budget'));assert.doesNotMatch(JSON.stringify(chief.body),/SYNTHETIC_\w+_(?:OLD|BEFORE)/);
assert.equal(JSON.stringify([f.state().db,f.state().deltas]),before,'history is retained');
f.change(s=>{s.db.inventoryItems={legacy:'SYNTHETIC_INVALID_ASSET'};s.db.notifications={legacy:'SYNTHETIC_INVALID_NOTIFICATION'};
 s.db.personalPrefs='SYNTHETIC_INVALID_PREFS';s.db.drafts='SYNTHETIC_INVALID_DRAFTS';
 s.rev++;s.deltas=[{rev:s.rev,patches:[{c:'inventoryItems',id:'synthetic-asset',set:{serial:'SYNTHETIC_PRIVATE_OLD'}}]}];});
const invalid=await f.call('state?since='+(f.state().rev-1),{token:f.tokens['synthetic-assistant.localtest']});assert.equal(invalid.status,200);assert.deepEqual(invalid.body.patches,[]);
assert.equal(f.state().db.inventoryItems.legacy,'SYNTHETIC_INVALID_ASSET');
const full=await f.call('state',{token:f.tokens['mcm.kisumu']});assert.equal(full.status,200);
assert.doesNotMatch(JSON.stringify(full.body),/SYNTHETIC_INVALID_(?:ASSET|NOTIFICATION|PREFS|DRAFTS)/);
assert.deepEqual(full.body.db.notifications,[]);assert.deepEqual(full.body.db.personalPrefs,{});assert.deepEqual(full.body.db.drafts,{});
assert.equal(f.state().db.notifications.legacy,'SYNTHETIC_INVALID_NOTIFICATION');
console.log('Sync non-patient deltas: current scoped projection, inventory redaction, identity collisions and retained history passed.');
