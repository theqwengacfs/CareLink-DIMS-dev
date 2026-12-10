/* Synthetic-only checks; these are UI containment, not clinical or privacy certification. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run}=makeCtx({navigator:{geolocation:{getCurrentPosition(){throw Error('Location must not be requested');}},userAgent:'synthetic'}});
(async()=>{
 run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='mcm');
   globalThis.saves=0;globalThis.audits=0;globalThis.msg='';
   DB.save=()=>saves++;AUDIT.append=()=>audits++;toast=(title,body)=>msg=title+' '+body;
   DB.db.presence[AUTH.user.id]={at:new Date().toISOString(),state:'online',lat:12.34567,lon:34.56789};`);
 const before=run('JSON.stringify(DB.db.presence)');
 const result=await run('PRESENCE.locate()');
 assert.equal(result.ok,false);assert.match(result.error,/paused/i);
 run('PRESENCE.mark(AUTH.user,{lat:1,lon:2});');
 await run("ACTIONS['presence-share']()");
 assert.equal(run('JSON.stringify(DB.db.presence)'),before,'no old coordinates removed or new ones stored');
 assert.equal(run('saves'),0);assert.equal(run('audits'),0);assert.match(run('msg'),/paused/i);
 const presence=run('renderPresence(AUTH.user)');
 assert.match(presence,/Location sharing unavailable/);assert.doesNotMatch(presence,/12\.345|34\.568|data-act="presence-share"/);
 const requests=run('renderRequests(AUTH.user,{})');
 assert.match(requests,/Legacy workflow requires review/);assert.match(requests,/do not delay urgent care/i);
 const pharmacy=run('renderPharmacy(AUTH.user)');
 assert.match(pharmacy,/requires review/);assert.match(pharmacy,/original|authorised prescription/i);
 const printed=run(`prescriptionDoc({patientId:'synthetic',patientName:'Synthetic',countyId:'kisumu',no:'SYN-1',prescribedAt:'2026-11-01',prescribedBy:AUTH.user.id,reason:'Synthetic',lines:[]})`);
 assert.match(printed,/not independent verification/);assert.doesNotMatch(printed,/This prescription is valid/);
 const tb=run('TBCARE.render(AUTH.user,{})');
 assert.match(tb,/not clinical advice/i);assert.match(tb,/actual prescription/i);
 console.log('Location, hospital and pharmacy UI: synthetic pause, retained legacy data and warnings passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
