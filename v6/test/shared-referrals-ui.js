/* Signed-in referral entry uses the current facility-grant console. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');
const {run}=makeCtx();
run(`DB.load();DB.seedDemo();globalThis.mcm=DB.db.users.find(u=>u.username==='mcm.kisumu');globalThis.ccc=DB.db.users.find(u=>u.roleId==='ccc.clinician');globalThis.fieldUser=DB.db.users.find(u=>u.roleId==='caregiver');globalThis.finance=DB.db.users.find(u=>u.roleId==='finance');`);
for(const name of ['mcm','ccc','fieldUser']){
 assert.equal(run(`navModel(${name}).some(g=>g.items.some(i=>i.id==='sharedreferrals'))`),false,'there is no duplicate older referral console');
 assert.equal(run(`navModel(${name}).some(g=>g.items.some(i=>i.id==='cccdesk'))`),true,'the facility-grant referral console remains available');
}
run(`AUTH.user=mcm;globalThis.visited='';go=v=>visited=v;ACTIONS['shared-referrals-open']()`);assert.equal(run('visited'),'cccdesk');
run(`AUTH.user=finance;visited='';ACTIONS['shared-referrals-open']()`);assert.equal(run('visited'),'');
run(`location.hash='#/sharedreferrals';parseHash();`);assert.equal(run('APPX.view'),'cccdesk','old links must resolve to the facility-grant console');
run(`globalThis.expectedUser=null;HOSTED_REFERRALS.page=u=>{expectedUser=u;return 'facility-grant-console'};`);
assert.equal(run('HANDOVER_PARTNERS.renderCccDesk(mcm)'),'facility-grant-console');assert.equal(run('expectedUser.id'),run('mcm.id'));
console.log('Shared referral entry: one current console, role navigation and old-link redirect passed.');
