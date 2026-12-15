/* Appointment records must reference a real in-scope hospital request and
   must not reveal clinical dates to unrelated readers. Client-supplied history
   remains unverified; these checks do not assert a correction ledger. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const source=readFileSync(new URL('../../api/index.js',import.meta.url),'utf8');
const client=readFileSync(new URL('../src/clinic_appts.js',import.meta.url),'utf8');
const serverRoles=source.match(/const CLINIC_APPOINTMENT_WRITERS = new Set\(\[([^\]]*)\]\)/);
const clientRoles=client.match(/if\(!user \|\| !\[([^\]]*)\]\.includes\(user.roleId\)\)/);
assert.ok(serverRoles && clientRoles,'server and client writer sets must be present');
const roles=s=>[...s.matchAll(/'([^']+)'/g)].map(m=>m[1]).sort();
assert.deepEqual(roles(serverRoles[1]),roles(clientRoles[1]),'server writer roles track the client record action');
const f=await clinicalFixture();
f.change(s=>{s.db.requests.push({id:'req-visible',patientId:'long',countyId:'kisumu'},
 {id:'req-other',patientId:'otherarea',countyId:'kisumu'}, {id:'req-hidden',patientId:'other',countyId:'other'});});
const put=(user,p)=>f.call('state',{method:'PUT',token:f.tokens[user],body:{patches:[p]}});
const reasons=r=>(r.body.rejected||[]).map(x=>x.reason);
const row=id=>(f.state().db.clinicAppointments||[]).find(x=>x.id===id);
const patch=(id,set)=>({c:'clinicAppointments',id,set});
const valid={requestId:'req-visible',patientId:'long',clinic:'MOPC',date:'2028-02-29',status:'active',history:[]};
let r=await put('caregiver.nairobird',patch('appt-1',valid));
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
assert.equal(row('appt-1').date,'2028-02-29');
for(const user of ['synthetic-finance.localtest','synthetic-director.localtest']) {
 r=await put(user,patch('forged',valid));
 assert.ok(reasons(r).includes('clinic_appointment_authority_required'),JSON.stringify(r.body));
}
for(const fields of [{patientId:'otherarea',requestId:'req-other'}, {patientId:'other',requestId:'req-hidden'}]) {
 r=await put('caregiver.nairobird',patch('out-of-scope',{...valid,...fields}));
 assert.ok(reasons(r).includes('clinical_scope_denied'),JSON.stringify(r.body));
}
for(const fields of [{patientId:'short'},{requestId:'req-other'},{id:'renamed'}]) {
 r=await put('caregiver.nairobird',patch('appt-1',fields));
 assert.ok(reasons(r).includes('clinic_appointment_rebind_denied'),JSON.stringify(r.body));
}
for(const fields of [{date:'2027-02-29'},{date:'2028-02-30'},{clinic:'Home_Recovery'},{status:'confirmed'}]) {
 r=await put('caregiver.nairobird',patch('appt-1',fields));
 assert.ok(reasons(r).includes('clinic_appointment_invalid'),JSON.stringify(r.body));
}
r=await put('caregiver.nairobird',patch('duplicate',valid));
assert.ok(reasons(r).includes('clinic_appointment_duplicate'),JSON.stringify(r.body));
r=await put('caregiver.nairobird',patch('mismatch',{...valid,requestId:'req-other'}));
assert.ok(reasons(r).includes('clinic_appointment_request_invalid'),JSON.stringify(r.body));
r=await put('caregiver.nairobird',{c:'clinicAppointments',id:'appt-1',del:true});
assert.ok(reasons(r).includes('clinic_appointment_delete_denied'),JSON.stringify(r.body));
r=await put('coord.nairobird',patch('appt-1',{date:'2028-03-01'}));
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
assert.equal(row('appt-1').date,'2028-03-01');
f.change(s=>{s.db.users.find(u=>u.username==='caregiver.nairobird').permOverrides={deny:['patient.list']};});
r=await put('caregiver.nairobird',patch('appt-1',{date:'2028-03-02'}));
assert.ok(reasons(r).includes('clinic_appointment_authority_required'),JSON.stringify(r.body));
f.change(s=>{delete s.db.users.find(u=>u.username==='caregiver.nairobird').permOverrides;
 s.db.clinicAppointments.push({id:'hidden',requestId:'req-other',patientId:'otherarea',clinic:'MOPC',date:'2028-03-03',status:'active',note:'SYNTHETIC-HIDDEN-APPOINTMENT'});});
for(const route of ['state','state?fast=1','state/collection?name=clinicAppointments']) {
 const read=await f.call(route,{token:f.tokens['caregiver.nairobird']});assert.equal(read.status,200);
 assert.doesNotMatch(JSON.stringify(read.body),/SYNTHETIC-HIDDEN-APPOINTMENT/);
 const finance=await f.call(route,{token:f.tokens['synthetic-finance.localtest']});
 assert.doesNotMatch(JSON.stringify(finance.body),/SYNTHETIC-HIDDEN-APPOINTMENT|req-visible/);
}
let before=f.state().rev;
f.change(s=>{s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'clinicAppointments',id:'hidden',set:{note:'SYNTHETIC-OLD-SECRET'}}]}];});
let delta=await f.call('state?since='+before,{token:f.tokens['caregiver.nairobird']});
assert.equal(delta.body.requiresScopedRefresh,true);
assert.doesNotMatch(JSON.stringify(delta.body),/SYNTHETIC-OLD-SECRET|SYNTHETIC-HIDDEN-APPOINTMENT/);
before=f.state().rev;
f.change(s=>{s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'clinicAppointments',id:'appt-1',set:{note:'SYNTHETIC-OLD-SECRET'},before:{note:'SYNTHETIC-OLD-SECRET'}}]}];});
delta=await f.call('state?since='+before,{token:f.tokens['caregiver.nairobird']});
assert.doesNotMatch(JSON.stringify(delta.body),/SYNTHETIC-OLD-SECRET/);
assert.equal(delta.body.patches.find(p=>p.c==='clinicAppointments').set.date,'2028-03-01');
before=f.state().rev;
f.change(s=>{s.db.clinicAppointments=s.db.clinicAppointments.filter(x=>x.id!=='appt-1');s.rev=before+1;
 s.deltas=[{rev:s.rev,patches:[{c:'clinicAppointments',id:'appt-1',del:true}]}];});
delta=await f.call('state?since='+before,{token:f.tokens['caregiver.nairobird']});
assert.equal(delta.body.requiresScopedRefresh,true,'removed visible appointments require a fresh scope');
f.change(s=>{s.db.requests.push({...s.db.requests.find(x=>x.id==='req-visible')});});
r=await put('caregiver.nairobird',patch('ambiguous-request',valid));
assert.ok(reasons(r).includes('clinic_appointment_request_invalid'),JSON.stringify(r.body));
f.change(s=>{s.db.requests=s.db.requests.filter((v,i,a)=>a.findIndex(x=>x.id===v.id)===i);
 s.db.patients.push({...s.db.patients.find(x=>x.id==='long')});});
r=await put('caregiver.nairobird',patch('ambiguous-patient',valid));
assert.ok(reasons(r).includes('clinical_scope_denied'),JSON.stringify(r.body));
f.change(s=>{s.db.clinicAppointments.push({id:'duplicate-id',...valid},{id:'duplicate-id',...valid});});
r=await put('caregiver.nairobird',patch('duplicate-id',{date:'2028-03-02'}));
assert.ok(reasons(r).includes('clinic_appointment_ambiguous'),JSON.stringify(r.body));
console.log('Clinic appointment scope and write authority: passed');
