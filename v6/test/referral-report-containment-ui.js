/* Synthetic stale-action and hosted report guard checks. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');const {run}=makeCtx();
run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='mcm');
 DB.db.cccReferrals=[{id:'synthetic-ref',clinicalNotes:'SYNTHETIC PRIVATE'}];
 DB.db.reports=[{id:'synthetic-report',type:'expenditure',title:'SYNTHETIC PRIVATE',countyId:'kisumu'}];
 DB.db.meta.reportArchiveUnavailable=true;globalThis.testToasts=[];toast=(...args)=>testToasts.push(args);`);
const before=run('JSON.stringify([DB.db.cccReferrals,DB.db.reports,DB.db.notifications,DB.db.settings])');
const html=run(`HANDOVER_PARTNERS.renderCccDesk(AUTH.user)`);assert.match(html,/Check online referral desk/);assert.doesNotMatch(html,/SYNTHETIC PRIVATE|ccc-new-referral-modal/);
for(const action of ['ccc-new-referral-modal','ccc-new-referral-save','ccc-feedback-modal','ccc-feedback-save','referral-report-print'])run(`ACTIONS[${JSON.stringify(action)}]({id:'synthetic-ref'})`);
run(`ACTIONS['coordination-open']({kind:'referral.report',id:'synthetic-ref'});ACTIONS.generate({type:'expenditure'});ACTIONS['monday-now']();`);
assert.equal(run(`REPORTS.generate('expenditure',{countyId:'kisumu'},AUTH.user)`),null);assert.equal(run('REPORTS.archive(AUTH.user).length'),0);
assert.match(run('renderArchive(AUTH.user)'),/paused pending privacy review/);
assert.equal(run('JSON.stringify([DB.db.cccReferrals,DB.db.reports,DB.db.notifications,DB.db.settings])'),before);
run(`DB.db.workspaceDrafts=[{id:'own',ownerId:AUTH.user.id,kind:'report',status:'draft',summary:'SYNTHETIC OWN'},
 {id:'other',ownerId:'synthetic-other',countyId:AUTH.user.countyId,dept:AUTH.user.departmentId,kind:'report',status:'draft',summary:'SYNTHETIC OTHER'}];`);
const drafts=run('JSON.stringify(WORKSPACE_DRAFTS.itemsFor(AUTH.user))');assert.match(drafts,/SYNTHETIC OWN/);assert.doesNotMatch(drafts,/SYNTHETIC OTHER/);
console.log('Referral/report UI: synthetic stale actions, owner-only drafts and hosted archive guards do not create, send, disclose or delete records.');
