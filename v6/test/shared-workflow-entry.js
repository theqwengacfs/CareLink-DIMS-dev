/* Active accounts must not be populated with fabricated co-work batches. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');const {run}=makeCtx();
run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.username==='kisumu.admin');AUTH.online=true;SYNC.sessionToken='synthetic-session';delete DB.db.coWorkState;delete DB.db.coWorkBatches;DUALCHECK.ensureStore();`);
assert.equal(run('DB.db.coWorkBatches.length'),0);assert.equal(run('DUALCHECK.ensureStore().holderUserId'),null);
run(`DB.db.coWorkBatches=[{id:'retained',status:'pending_crosscheck'}];DB.db.coWorkState={mode:'solo',holderUserId:'retained-holder'};DUALCHECK.ensureStore();`);
assert.equal(run('DB.db.coWorkBatches[0].id'),'retained');assert.equal(run('DB.db.coWorkState.holderUserId'),'retained-holder');
// Navigation activation is shared by ordinary navigation, hash changes and
// session resume. It must not issue denied/passive reads or disturb a pending
// request merely because the user returns to its view.
run(`AUTH.user=DB.db.users.find(u=>u.roleId==='mcm');AUTH.online=true;AUTH.mustChange=false;AUTH.locked=()=>false;APPX.screen='app';SYNC.sessionToken='synthetic-session';
 globalThis.sharedLoads=0;globalThis.loanLoads=0;SHARED_REPORTS.load=()=>sharedLoads++;EQUIPMENT_LOANS_UI.load=()=>loanLoads++;`);
for(const view of ['sharedreports','sharedwelfare','pharmacy'])run(`activateSharedView(${JSON.stringify(view)})`);
assert.equal(run('sharedLoads'),3);
run(`activateSharedView('equipmentloans')`);assert.equal(run('loanLoads'),1);
run(`SHARED_REPORTS.current().pending={command:'report.save',requestId:'keep'};activateSharedView('sharedreports');activateSharedView('pharmacy');`);
assert.equal(run('sharedLoads'),3);assert.equal(run('SHARED_REPORTS.current().pending.requestId'),'keep');
run(`SHARED_REPORTS.current().pending=null;EQUIPMENT_LOANS_UI.current().pending={command:'request',requestId:'keep-loan'};activateSharedView('equipmentloans')`);
assert.equal(run('loanLoads'),1);assert.equal(run('EQUIPMENT_LOANS_UI.current().pending.requestId'),'keep-loan');
run(`EQUIPMENT_LOANS_UI.current().pending=null;SHARED_REPORTS.current().busy=true;activateSharedView('sharedreports');SHARED_REPORTS.current().busy=false;EQUIPMENT_LOANS_UI.current().busy=true;activateSharedView('equipmentloans');EQUIPMENT_LOANS_UI.current().busy=false;activateSharedView('home');AUTH.online=false;activateSharedView('sharedreports');AUTH.online=true;AUTH.mustChange=true;activateSharedView('sharedreports');AUTH.mustChange=false;AUTH.locked=()=>true;activateSharedView('sharedreports');AUTH.locked=()=>false;APPX.screen='login';activateSharedView('sharedreports');APPX.screen='app';SYNC.sessionToken='';activateSharedView('sharedreports');`);
assert.equal(run('sharedLoads'),3,'busy, unrelated, offline, locked, password-change, login and missing-token states cannot load');assert.equal(run('loanLoads'),1,'busy equipment view cannot start another read');
run(`SYNC.sessionToken='other-token';AUTH.user=DB.db.users.find(u=>u.roleId==='finance');activateSharedView('sharedreferrals');activateSharedView('pharmacy');`);
assert.equal(run('sharedLoads'),3,'denied referral and pharmacy routes do not initiate passive reads');
console.log('Shared sign-in and navigation: retained co-work state, scoped activation and pending-action protection passed.');
