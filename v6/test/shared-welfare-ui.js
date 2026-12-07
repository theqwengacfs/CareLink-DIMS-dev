/* Normal application welfare views using synthetic data only. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');
const {run,ctx}=makeCtx();
run(`DB.load();DB.seedDemo();globalThis.officer=DB.db.users.find(u=>u.roleId==='welfare');globalThis.owner=DB.db.users.find(u=>u.roleId==='caregiver');globalThis.other=DB.db.users.find(u=>u.roleId==='coordinator');`);
assert.ok(run('officer&&owner&&other'));
for(const name of ['officer','owner','other'])assert.ok(run(`navModel(${name}).some(g=>g.items.some(i=>i.id==='sharedwelfare'))`));
run(`AUTH.user=officer;SYNC.sessionToken='officer-token';APPX.view='sharedwelfare';globalThis.sent=[];SHARED_REPORTS.send=(cmd,payload)=>sent.push({cmd,payload});globalThis.entry={id:'w1',ownerId:owner.id,type:'Example <script>x</script>',amountMinor:1229,currency:'KES',reference:'Synthetic reference',recordedAt:'2030-01-01'};
 SHARED_REPORTS.current().data={people:[{id:owner.id,name:owner.name,username:owner.username}],reports:[],desks:[],referrals:[],welfare:[entry]};globalThis.modal=null;openModal=o=>modal=o;`);
assert.match(run('SHARED_WELFARE.render(officer)'),/12.29 KES/);assert.match(run('SHARED_WELFARE.render(officer)'),/data-act="shared-welfare-create"/);assert.doesNotMatch(run('SHARED_WELFARE.render(officer)'),/<script>/);
run("ACTIONS['shared-welfare-create']()");assert.match(run('modal.body'),/sharedWelfareForm/);
run(`globalThis.form={reportValidity:()=>true};document.querySelector=sel=>sel==='#sharedWelfareForm'?form:null;globalThis.__form={ownerId:owner.id,type:'Synthetic contribution',amount:'12.29',currency:'KES',reference:'Synthetic source'};ACTIONS['shared-welfare-save']();`);
assert.equal(ctx.sent[0].cmd,'welfare.record');assert.equal(ctx.sent[0].payload.amount,'12.29');
run(`AUTH.user=owner;SYNC.sessionToken='owner-token';SHARED_REPORTS.current().data={people:[],reports:[],desks:[],referrals:[],welfare:[entry]};ACTIONS['shared-welfare-save']();`);
assert.equal(ctx.sent.length,1);assert.doesNotMatch(run('SHARED_WELFARE.render(owner)'),/shared-welfare-create/);
run(`AUTH.user=other;SYNC.sessionToken='other-token';SHARED_REPORTS.current().data={people:[],reports:[],desks:[],referrals:[],welfare:[]};`);
assert.doesNotMatch(run('SHARED_WELFARE.render(other)'),/Synthetic reference/);
console.log('Shared welfare UI: contributor and officer views, role actions and escaping passed.');
