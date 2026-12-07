const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='mcm');
 SYNC.storeToken('synthetic-session');DB.db.meta.careRecordWritesPaused=true;
 globalThis.__old=JSON.stringify([DB.db.careLogs,DB.db.careIncidents]);
 globalThis.__toasts=[];toast=(...a)=>__toasts.push(a);globalThis.__modal=0;openModal=()=>__modal++;`);
for(const expr of [
 `CARE.addLog(AUTH.user,{residentId:'synthetic',shift:'Morning',note:'SYNTHETIC'})`,
 `CARE.addIncident(AUTH.user,{residentId:'synthetic',type:'Fall',severity:'high',actions:'SYNTHETIC actions'})`,
 `CARE.closeIncident(AUTH.user,'synthetic','SYNTHETIC resolution')`
]) assert.equal(run(`(${expr}).ok`),false,expr);
run(`openCareLog('synthetic');openCareIncident('synthetic');openCareIncidentClose('synthetic')`);
assert.equal(run('__modal'),0);assert.equal(run('__toasts.length'),3);
assert.equal(run('JSON.stringify([DB.db.careLogs,DB.db.careIncidents])'),run('__old'));
for(const expr of ['renderCare(AUTH.user)','renderCareIncidents(AUTH.user)']){
 const html=run(expr);assert.match(html,/paused/i);assert.match(html,/incomplete|withheld/i);
 assert.doesNotMatch(html,/data-act="care-(?:log|incident|incident-close)"/);
 assert.doesNotMatch(html,/Reading this register is recorded|Reading or writing an entry is auditable/);
}
console.log('Resident care UI: paused online actions preserve records and explain incomplete scoped views.');
