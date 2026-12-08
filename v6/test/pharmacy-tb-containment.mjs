/* Synthetic records only. This is a narrow pause, not a clinical or privacy certification. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const require=createRequire(import.meta.url);const {makeCtx}=require('./dom');
const keys=['clinicalRx','stockLots','stockMoves','tbRequests','tbDispenses','tbStockCounts','tbFindings'];
const f=await clinicalFixture();
f.change(s=>{for(const c of keys)s.db[c]=[{id:'synthetic-'+c,note:'synthetic retained'}];});
const before=JSON.stringify(keys.map(c=>f.state().db[c]));
for(const user of ['chief','caregiver.nairobird','mcm.kisumu','kisumu.admin','synthetic-finance.localtest']){
 for(const c of keys)for(const change of [{set:{id:'synthetic-'+c,note:'forged'}},{del:true}]){
  const r=await f.call('state',{method:'PUT',token:f.tokens[user],body:{patches:[{c,id:'synthetic-'+c,...change}]}});
  assert.equal(r.status,200);assert.equal(r.body.rejected[0].reason,'pharmacy_tb_workflow_paused');
 }
}
assert.equal(JSON.stringify(keys.map(c=>f.state().db[c])),before);
const {run}=makeCtx();run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='mcm');
 globalThis.messages=[];globalThis.saves=0;globalThis.audits=0;toast=(...args)=>messages.push(args.join(' '));DB.save=()=>saves++;AUDIT.append=()=>audits++;`);
const snapshot=run(`JSON.stringify([DB.db.clinicalRx,DB.db.stockLots,DB.db.stockMoves,DB.db.tbRequests,DB.db.tbDispenses,DB.db.tbStockCounts,DB.db.tbFindings,DB.db.notifications])`);
for(const expr of ["RX.prescribe(AUTH.user,{})","RX.dispense(AUTH.user,'x')","RX.cancel(AUTH.user,'x','x')","RX.receive(AUTH.user,{})","RX.adjust(AUTH.user,{})","TBCARE.request(AUTH.user,{})","TBCARE.review(AUTH.user,'x','approved',{})","TBCARE.dispense(AUTH.user,'x',{})","TBCARE.recordCount(AUTH.user,{})","TBCARE.confirmCount(AUTH.user,'x',{})"]){const result=run(expr);assert.equal(result.ok,false,expr);assert.match(result.msg,/paused/i);}
for(const name of ['receive-stock','submit-receive-stock','adjust-stock','submit-adjust-stock','new-prescription','submit-prescription','open-rx','dispense-rx','submit-dispense-note','cancel-rx','submit-cancel-rx','print-rx','download-stock-csv','download-stock-xlsx','tb-request-open','tb-request-submit','tb-review-open','tb-review-submit','tb-dispense-open','tb-dispense-submit','tb-count-open','tb-count-submit','tb-confirm-open','tb-confirm-submit']){
 run(`ACTIONS[${JSON.stringify(name)}]({id:'synthetic'})`);assert.match(run('messages[messages.length-1]'),/paused/i,name);
}
for(const expr of ['renderPharmacy(AUTH.user)','TBCARE.render(AUTH.user,{})','TBCARE.patientPanel(AUTH.user,DB.db.patients[0])']){
 const html=run(expr);assert.match(html,/unavailable|paused|review/i);assert.doesNotMatch(html,/data-act="(?:tb-request|tb-review|tb-dispense|tb-count|tb-confirm|new-prescription|receive-stock)/);
}
const clinical=run('patientClinical(AUTH.user,DB.db.patients[0])');assert.match(clinical,/Prescription history and actions are unavailable/);assert.doesNotMatch(clinical,/Nothing has been prescribed for this patient|data-act="new-prescription"/);
const answer=await run("AI.ask(AUTH.user,'Summarise pharmacy stock and expiry')");assert.match(answer.text,/unavailable/i);assert.doesNotMatch(answer.text,/Tracked batch|Batches at|Recorded prescriptions/);
assert.equal(run('saves'),0);assert.equal(run('audits'),0);
assert.equal(run(`JSON.stringify([DB.db.clinicalRx,DB.db.stockLots,DB.db.stockMoves,DB.db.tbRequests,DB.db.tbDispenses,DB.db.tbStockCounts,DB.db.tbFindings,DB.db.notifications])`),snapshot);
console.log('Pharmacy/TB containment: synthetic direct actions, generic writes and record preservation passed.');
