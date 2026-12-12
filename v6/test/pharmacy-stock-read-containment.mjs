/* Synthetic-only test for the named stock read transports, not a privacy certification. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const {makeCtx}=createRequire(import.meta.url)('./dom');
const keys=['stockLots','stockMoves','tbStockCounts','tbFindings'];
const f=await clinicalFixture();
f.change(s=>{for(const c of keys)s.db[c]=[{id:'synthetic-'+c,note:'SYNTHETIC-STOCK-PRIVATE'}];
 s.rev++;s.deltas=[{rev:s.rev,patches:keys.flatMap(c=>[{c,id:'synthetic-'+c,set:{note:'SYNTHETIC-STOCK-OLD'},before:{note:'SYNTHETIC-STOCK-BEFORE'}},{c,id:'deleted',del:true,before:{note:'SYNTHETIC-STOCK-DELETED'}}])}];});
const before=JSON.stringify(keys.map(c=>f.state().db[c]));const since=f.state().rev-1;const marker=/SYNTHETIC-STOCK-(PRIVATE|OLD|BEFORE|DELETED)/;
for(const user of ['chief','caregiver.nairobird','mcm.kisumu','kisumu.admin','synthetic-finance.localtest','synthetic-director.localtest']){
 const token=f.tokens[user];
 for(const route of ['state',...keys.map(c=>'state/collection?name='+c),'state?since='+since]){
  const r=await f.call(route,{token});assert.equal(r.status,200,user+' '+route);assert.doesNotMatch(JSON.stringify(r.body),marker);
  if(route==='state'){for(const c of keys)assert.deepEqual(r.body.db[c],[]);assert.equal(r.body.db.meta.pharmacyStockHistoryUnavailable,true);}
  if(route.includes('collection'))assert.deepEqual(r.body.records,[]);
  if(route.includes('since='))assert.ok((r.body.patches||[]).every(p=>!keys.includes(p.c)));
 }
 const pack=await f.call('state?fast=1',{token});assert.equal(pack.status,200);let data=pack.body.part0;
 for(let i=1;i<pack.body.totalParts;i++){const r=await f.call(`state?fast=1&targetRev=${pack.body.rev}&part=${i}`,{token});assert.equal(r.status,200);data+=r.body.data;}
 const db=JSON.parse(zlib.gunzipSync(Buffer.from(data,'base64'))).db;for(const c of keys)assert.deepEqual(db[c],[]);assert.doesNotMatch(JSON.stringify(db),marker);
}
await f.call('auth/logout',{method:'POST',token:f.tokens['caregiver.nairobird']});
const login=await f.call('auth/login',{method:'POST',body:{username:'caregiver.nairobird',password:f.passwords['caregiver.nairobird']}});assert.equal(login.status,200);assert.doesNotMatch(JSON.stringify(login.body),marker);
assert.equal(JSON.stringify(keys.map(c=>f.state().db[c])),before);
const {run}=makeCtx();run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='mcm');DB.db.clinicalRx=[];`);
const html=run(`contentFor('clinicalmcm',{tab:'regimens'},AUTH.user)`);
assert.match(html,/Medication regimen review unavailable/);assert.match(html,/Do not infer medicines/);assert.doesNotMatch(html,/RHZE|Cotrimoxazole|Daily supervised|Last Verified|mandatory Pyridoxine/i);
const assistant=run(`contentFor('clinicalmcm',{tab:'assistant'},AUTH.user)`);assert.match(assistant,/Automated clinical priority is paused/);assert.doesNotMatch(assistant,/Critical SLA|Recommended Clinical Action/);
run(`DB.db.requests.push({id:'synthetic-missing-details',patientId:DB.db.patients[0].id,countyId:AUTH.user.countyId,status:'submitted'});`);
const hospital=run(`contentFor('clinicalmcm',{tab:'hospital'},AUTH.user)`);assert.match(hospital,/Requests do not establish attendance/);assert.doesNotMatch(hospital,/Specialist outpatient \/ inpatient review|No active hospital episodes open/);
run(`AUTH.user=DB.db.users.find(u=>u.roleId==='finance');`);
const finance=await run(`AI.ask(AUTH.user,'How is the budget tracking?')`);assert.match(finance.text,/unavailable pending finance review/);assert.doesNotMatch(finance.text,/Projected month-end|% used|No evidence exceptions detected/);
const fallback=await run(`AI.ask(AUTH.user,'question with no matching answer')`);assert.doesNotMatch(fallback.text,/remaining in the current budget/);
console.log('Stock read, clinical and finance containment: synthetic transports and UI passed; records retained.');
