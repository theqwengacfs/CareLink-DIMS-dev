/* Normal application shared-report client, with synthetic server replies. */
const assert=require('node:assert/strict');const {webcrypto}=require('node:crypto');const {makeCtx}=require('./dom');
(async()=>{
 const {run,ctx}=makeCtx({crypto:webcrypto,TextEncoder});
 run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.username==='kisumu.admin');AUTH.online=true;SYNC.sessionToken='synthetic-token';APPX.view='sharedreports';globalThis.calls=[];globalThis.responses=[];render=()=>{};closeAllModals=()=>{};globalThis.markers=new Map();SHARED_REPORTS.journal={get:async a=>markers.get(a)||null,add:async row=>{if(markers.has(row.account))throw Error('exists');markers.set(row.account,row);},remove:async row=>{if(markers.get(row.account)?.requestId!==row.requestId)return false;markers.delete(row.account);return true;}};SYNC._json=async (url,opts)=>{calls.push({url,body:opts?.body});const r=responses.shift();if(r==='lost')throw Error('lost');return r;};`);
 const data={ok:true,body:{reports:[],desks:[],referrals:[],welfare:[],supply:[],people:[{id:'recipient',name:'Synthetic recipient',username:'synthetic'}]}};
 ctx.responses.push(data);await run('SHARED_REPORTS.load()');assert.match(run('SHARED_REPORTS.render(AUTH.user)'),/New report/);
 // Printed output uses the captured publication, not the later mutable draft.
 run(`globalThis.__savedAuthor=AUTH.user;globalThis.__publication={id:'synthetic-publication',ownerId:AUTH.user.id,recipientId:'recipient',title:'Snapshot <img>',body:'Original <script>\u005cnSecond line',version:1,publishedAt:'2030-01-01T12:00:00Z'};
 SHARED_REPORTS.current().data.reports=[{id:'synthetic-report',ownerId:AUTH.user.id,recipientId:'recipient',title:'Later draft',body:'Changed draft',version:2,publications:[__publication]}];globalThis.__snapshotModal=null;globalThis.__printed=null;openModal=o=>__snapshotModal=o;printDoc=(title,html)=>__printed={title,html};
 ACTIONS['shared-report-snapshot']({id:'synthetic-publication'});ACTIONS['shared-report-print']({id:'synthetic-publication'});`);
 assert.match(run('__snapshotModal.footer'),/shared-report-print/);assert.match(run('__printed.html'),/Original &lt;script&gt;/);assert.match(run('__printed.html'),/Second line/);assert.doesNotMatch(run('__printed.html'),/Changed draft|<script>|<img>/);assert.match(run('__printed.html'),/synthetic-publication/);assert.match(run('__printed.html'),/does not authenticate/);
 run(`AUTH.user={...__savedAuthor,id:'other-synthetic'};SHARED_REPORTS.current().data={reports:[{publications:[__publication]}],people:[]};__printed=null;ACTIONS['shared-report-print']({id:'synthetic-publication'});`);assert.equal(run('__printed'),null,'a different account cannot print the snapshot');
 run(`AUTH.user=__savedAuthor;SHARED_REPORTS.current().data.reports[0].publications.push(__publication);__printed=null;ACTIONS['shared-report-print']({id:'synthetic-publication'});`);assert.equal(run('__printed'),null,'ambiguous snapshot identifiers must not print');
 run(`SHARED_REPORTS.current().data.reports=[];`);
 ctx.responses.push('lost');await run("SHARED_REPORTS.send('report.save',{title:'Example',body:'Synthetic content',recipientId:'recipient'})");
 const first=JSON.parse(ctx.calls[1].body);assert.ok(first.requestId);assert.match(run('SHARED_REPORTS.render(AUTH.user)'),/unconfirmed/i);
 // A generic, stale or incomplete success must not clear this exact request.
 for(const body of [{ok:true},{ok:true,requestId:'different-request',duplicate:true,refreshRequired:true},{ok:true,requestId:first.requestId,duplicate:true},{ok:true,requestId:first.requestId,duplicate:false,id:'synthetic',rev:0}]){
  ctx.responses.push({ok:true,status:200,body});await run('SHARED_REPORTS.retry()');assert.equal(run('SHARED_REPORTS.current().pending.requestId'),first.requestId);
 }
 ctx.responses.push({ok:true,body:{ok:true,requestId:first.requestId,duplicate:true,refreshRequired:true}},data);await run('SHARED_REPORTS.retry()');assert.equal(ctx.calls[ctx.calls.length-2].body,ctx.calls[1].body);assert.equal(run('SHARED_REPORTS.current().pending'),null);
 ctx.responses.push({ok:false,status:400,body:{code:'fields_required',error:'Check fields'}});await run("SHARED_REPORTS.send('report.save',{title:'Example',body:'Retain this text'})");
 assert.equal(run('SHARED_REPORTS.current().refused'),true);assert.equal(run('SHARED_REPORTS.current().pending.payload.body'),'Retain this text');
 run(`globalThis.savedModal=null;openModal=o=>savedModal=o;ACTIONS['shared-reports-review']()`);assert.match(run('savedModal.body'),/Retain this text/);
 await run("ACTIONS['shared-reports-discard-refused']()");assert.equal(run('SHARED_REPORTS.current().pending'),null);
 ctx.responses.push('lost');await run("SHARED_REPORTS.send('report.save',{title:'Again',body:'Keep me'})");
 // Voluntary sign-out and direct account switching must not strand this
 // memory-only request. Neither guard may discard or resend it.
 const held=run('JSON.stringify(SHARED_REPORTS.current().pending)');
 run(`globalThis.__logoutCalls=0;globalThis.__notices=[];SYNC.logout=async()=>{__logoutCalls++;return true};toast=(...a)=>__notices.push(a);`);
 await run('ACTIONS.logout()');assert.equal(run('__logoutCalls'),0);assert.match(run('__notices[0][0]'),/paused/i);
 run('SYNC.available=()=>true');await run(`ACCOUNT_SWITCHER.executeLiveSwitch({get:k=>k==='username'?'other':'synthetic-password'})`);
 assert.equal(run('__logoutCalls'),0);assert.match(run('__notices[1][0]'),/paused/i);
 assert.equal(run('JSON.stringify(SHARED_REPORTS.current().pending)'),held);
 run("SYNC.sessionToken='new-token';SHARED_REPORTS.current()");assert.equal(run('SHARED_REPORTS.current().pending.payload.body'),'Keep me');assert.equal(run('SHARED_REPORTS.current().data'),null);
 run("AUTH.user=DB.db.users.find(u=>u.username==='mcm.kisumu');SYNC.sessionToken='other-token'");assert.equal(run('SHARED_REPORTS.current().pending'),null);assert.equal(run('SHARED_REPORTS.current().data'),null);
 console.log('Shared report UI: normal account, exact retry, refused-content review and session isolation passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
