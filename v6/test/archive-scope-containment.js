/* Synthetic direct-handler checks; no file content or real records used. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');const {run}=makeCtx();
run(`DB.load();DB.seedDemo();globalThis.captures=[];toast=(...a)=>captures.push(a);openModal=x=>captures.push(x);
 AUTH.user=DB.db.users.find(u=>u.roleId==='assistant'&&u.countyId==='kisumu');
 globalThis.inPatient=DB.db.patients.find(p=>p.countyId==='kisumu'&&RBAC.patientVisible(AUTH.user,p));
 globalThis.outPatient=DB.db.patients.find(p=>p.countyId==='homabay');
 DB.db._hcSeeded63=true; DB.db.hardcopyBatches=[{id:'in',patientId:inPatient.id,countyId:inPatient.countyId,patientName:'Visible synthetic',uploadedPages:[{page:1,fileName:'<script>bad</script>'}]},
 {id:'out',patientId:outPatient.id,countyId:outPatient.countyId,patientName:'Hidden synthetic',uploadedPages:[]},
 {id:'orphan',patientId:'missing',countyId:'kisumu',patientName:'Orphan synthetic',uploadedPages:[]}];`);
const before=run('JSON.stringify(DB.db.hardcopyBatches)');const html=run('DISCHARGE_HARDCOPY.renderHardcopyDesk(AUTH.user)');
assert.match(html,/Source verification required/);assert.match(html,/Visible synthetic/);assert.doesNotMatch(html,/Hidden synthetic|Orphan synthetic|100% multi-page/);
run(`ACTIONS['hc-view-scans']({id:'out'});`);assert.equal(run('captures.at(-1)[0]'),'Not available');
run(`ACTIONS['hc-view-scans']({id:'orphan'});`);assert.equal(run('captures.at(-1)[0]'),'Not available');
run(`ACTIONS['hc-view-scans']({id:'in'});`);assert.match(run('captures.at(-1).body'),/&lt;script&gt;bad/);assert.doesNotMatch(run('captures.at(-1).body'),/<script>bad/);
assert.equal(run('JSON.stringify(DB.db.hardcopyBatches)'),before);
console.log('archive-scope-containment: metadata only; stale out-of-scope and orphan actions blocked without record changes');
// Review dialog must not run a potentially cross-scope or unvalidated benchmark.
run(`DB.db.pdcas=[{id:'review-test'}];PDCAX.canReviewDiscussion=()=>true;PDCA_REVIEW.train=()=>{throw Error('Unreviewed pattern must not run')};captures=[];ACTIONS['pdca-review-comment']({id:'review-test'});`);
assert.match(run('captures.at(-1).body'),/Pattern review unavailable/);

run(`inPatient.dischargeAdvisory={flagged:true,category:'private synthetic category',note:'private synthetic note'};globalThis.__patientBefore=JSON.stringify(inPatient);globalThis.__notificationsBefore=JSON.stringify(DB.db.notifications||[]);captures=[];`);
const banner=run('DISCHARGE_HARDCOPY.watchlistBannerFor([inPatient])');
assert.match(banner,/has not been verified/);assert.doesNotMatch(banner,/private synthetic note|Automatic alert routed/);
for(const act of ['watch-notify-team','watch-add-modal','watch-add-save']) run(`ACTIONS[${JSON.stringify(act)}]({id:inPatient.id})`);
assert.equal(run('JSON.stringify(inPatient)'),run('__patientBefore'));assert.equal(run('JSON.stringify(DB.db.notifications||[])'),run('__notificationsBefore'));
