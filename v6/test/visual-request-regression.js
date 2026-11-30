/* Synthetic-only visual and navigation contract checks; browser rendering is separate. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {makeCtx}=require('./dom');
const {run,ctx}=makeCtx();
run('DB.load();DB.seedDemo(); AUTH.user=DB.db.users.find(u=>u.roleId==="countyadmin" && u.countyId);');
assert.ok(run('Boolean(AUTH.user)'),'county admin fixture');
const cards=run('countyAdminHome(AUTH.user,repo.stats(AUTH.user)).join("")');
assert.match(cards,/finance-position-summary/);assert.match(cards,/Available balance/);
assert.match(cards,/Budget for this period/);assert.match(cards,/Not verified/);
assert.match(cards,/Recorded paid by category/);assert.doesNotMatch(cards,/Evidence complete/);
assert.match(cards,/legacy calculation combines stored budget periods and versions/);
assert.doesNotMatch(cards,/Remaining available|Monthly budget/);
// Two distinct periods plus a second version expose the legacy aggregation
// problem; the home card must not relabel that sum as this month's balance.
run(`DB.db.budgets.push({id:'synthetic-old-budget',countyId:AUTH.user.countyId,line:BUDGET_CATEGORIES[0].id,period:'2020-01',version:1,amount:987654321},
 {id:'synthetic-version-budget',countyId:AUTH.user.countyId,line:BUDGET_CATEGORIES[0].id,period:'2020-01',version:2,amount:876543210});`);
const mixedCards=run('countyAdminHome(AUTH.user,repo.stats(AUTH.user)).join("")');
assert.match(mixedCards,/Not verified/);assert.doesNotMatch(mixedCards,/987,654,321|876,543,210|1,864,197,531/);
run("globalThis.financeUser=DB.db.users.find(u=>u.roleId==='finance');");
const financeHome=run('financeHome(financeUser).join("")');assert.match(financeHome,/Available balance/);assert.match(financeHome,/Not verified/);
assert.doesNotMatch(financeHome,/Budget this month|Remaining available/);
const financeView=run('renderFinance(financeUser,{})');assert.match(financeView,/Budget sums combine stored periods and versions/);
assert.match(financeView,/Available balance/);assert.match(financeView,/Not verified/);
const financialReport=run("buildReportDoc('expenditure',{},financeUser)");
assert.match(financialReport,/UNVERIFIED LEGACY ESTIMATES/);assert.match(financialReport,/Difference, not balance/);
const nav=run('NAVP.html(AUTH.user,()=>false)');
assert.match(nav,/np-brand-id/);assert.doesNotMatch(nav,/<button class="np-x"/);
assert.match(nav,/data-act="workspace-tips"/);
assert.match(run('workspaceGuide(AUTH.user,"home")'),/Secure offline clinical storage and recovery are not established/);
run('globalThis.guideChief=DB.db.users.find(u=>u.roleId==="chief")');
assert.doesNotMatch(run('workspaceGuide(guideChief,"forms")'),/Blank sheets are templates/, 'a forged view does not show a restricted page guide');
assert.match(run('workspaceGuide(AUTH.user,"reports")'),/current data/);
const css=fs.readFileSync('v6/src/console_head7.css','utf8');
assert.match(css,/\.app\.shell\.np-rail \.npane \.np-brand :is\(\.np-brand-top,\.np-id,\.np-account-name\)\s*\{\s*display:none/);
assert.match(css,/\.modal\.document-preview \.print-area\s*\{\s*position:static/);
const app=fs.readFileSync('v6/src/app.js','utf8');
assert.match(app,/class="np-scrim" data-act="nav-close" aria-label="Close navigation"/);
assert.match(app,/e\.key==='Escape' && APPX\.navOpen/);
let root=null;ctx.document.getElementById=id=>id==='printRoot'?root:null;
ctx.document.body.appendChild=n=>{if(n.id==='printRoot')root=n;};
run('openModal=opts=>globalThis.previewOptions=opts');
for(const kind of JSON.parse(run('JSON.stringify(Object.keys(FORM_KINDS))'))){
  run(`ACTIONS['preview-blank-form']({kind:${JSON.stringify(kind)}})`);
  assert.equal(run('previewOptions.documentPreview'),true,kind);
  assert.match(run('previewOptions.body'),/Blank template/);
  assert.match(run('previewOptions.footer'),/do-print/);
}
let liveEl={className:'',title:'',innerHTML:'',attrs:{},setAttribute(k,v){this.attrs[k]=v;}};ctx.document.querySelector=s=>s==='[data-live]'?liveEl:null;
run('LIVE.unconfirmedWork=()=>false; LIVE.state="live"; LIVE.paint()');
assert.match(liveEl.className,/broadcast/);assert.match(liveEl.innerHTML,/>Live</);
run('LIVE.state="connecting"; LIVE.paint()');assert.match(liveEl.className,/\bok\b/);assert.match(liveEl.innerHTML,/Connecting/);
run('LIVE.state="waiting"; LIVE.paint()');assert.match(liveEl.className,/warn/);assert.match(liveEl.innerHTML,/Reconnecting/);
run('LIVE.unconfirmedWork=()=>true; LIVE.state="live"; LIVE.paint()');
assert.match(liveEl.className,/warn/);assert.match(liveEl.innerHTML,/Work unconfirmed/);
run('LIVE.unconfirmedWork=()=>false; LIVE.state="unknown"; LIVE.paint()');assert.match(liveEl.innerHTML,/unavailable/);
console.log('Visual contracts: full document preview, folded identity, finance summary and labelled live/connecting/reconnecting/unconfirmed states passed.');
