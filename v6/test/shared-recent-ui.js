/* Synthetic recent-receipt lookup: no payload or hosted data. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');
(async()=>{
 const {run,ctx}=makeCtx();
 run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.username==='kisumu.admin');AUTH.online=true;SYNC.sessionToken='synthetic-session';APPX.view='sharedreports';render=()=>{};
 globalThis.reply=null;globalThis.calls=[];SYNC._json=async url=>{calls.push(url);return reply;};
 SHARED_REPORTS.current().pending={requestId:'synthetic-held-request-001',command:'report.save',payload:{body:'Synthetic in-page content'}};`);
 ctx.reply={ok:true,body:{ok:true,requests:[{requestId:'synthetic-recent-0001',command:'report.save',at:'2030-01-01'}]}};
 let result=await run('SHARED_REPORTS.recentReceipts()');assert.equal(result.ok,true);assert.equal(result.requests[0].requestId,'synthetic-recent-0001');assert.equal(ctx.calls[0],'api/workspace-flows/team-recent');
 assert.equal(run('SHARED_REPORTS.current().pending.payload.body'),'Synthetic in-page content');
 const invalid=[
  {ok:true,requests:[{requestId:'bad',command:'report.save',at:'2030'}]},
  {ok:true,requests:[{requestId:'synthetic-recent-0001',command:'referral.submit',at:'2030'}]},
  {ok:true,requests:[{requestId:'synthetic-recent-0001',command:'report.save',at:'2030'},{requestId:'synthetic-recent-0001',command:'report.save',at:'2030'}]},
  {ok:true,requests:Array.from({length:26},(_,i)=>({requestId:'synthetic-number-'+String(i).padStart(3,'0'),command:'report.save',at:'2030'}))},
  {ok:true,requests:[{requestId:'synthetic-recent-0001',command:'report.save',at:null}]},
  {ok:true,requests:'not an array'}
 ];
 for(const body of invalid){ctx.reply={ok:true,body};result=await run('SHARED_REPORTS.recentReceipts()');assert.equal(result.ok,false,'malformed list is not displayed');assert.equal(run('SHARED_REPORTS.current().pending.requestId'),'synthetic-held-request-001');}
 ctx.reply={ok:false,body:{}};assert.match((await run('SHARED_REPORTS.recentReceipts()')).error,/could not be checked/i);
 run(`SYNC._json=async()=>{SYNC.sessionToken='different-session';return {ok:true,body:{ok:true,requests:[{requestId:'synthetic-recent-0001',command:'report.save',at:'2030'}]}};};`);
 assert.equal(await run('SHARED_REPORTS.recentReceipts()'),null);assert.equal(run('SHARED_REPORTS.current().pending.requestId'),'synthetic-held-request-001');
 // The UI escapes even an invalid-looking server timestamp and never inserts
 // recent items into the input until the user chooses an ID.
 run(`globalThis.box={textContent:'',innerHTML:''};globalThis.input={value:'original'};globalThis.selected={value:'synthetic-recent-0001'};globalThis.f={querySelector:q=>q==='#sharedRecentResults'?box:q==='#sharedRecentSelect'?selected:q==='[name="requestId"]'?input:null};document.querySelector=q=>q==='#sharedReceiptForm'?f:null;
 SYNC._json=async()=>({ok:true,body:{ok:true,requests:[{requestId:'synthetic-recent-0001',command:'report.save',at:'<img onerror=x>'}]}});`);
 await run("ACTIONS['shared-reports-recent']()");assert.match(run('box.innerHTML'),/&lt;img onerror=x&gt;/);assert.doesNotMatch(run('box.innerHTML'),/<img/);assert.equal(run('input.value'),'original');
 run("ACTIONS['shared-reports-recent-use']()");assert.equal(run('input.value'),'synthetic-recent-0001');
 run(`selected.value='bad';ACTIONS['shared-reports-recent-use']()`);assert.equal(run('input.value'),'synthetic-recent-0001');
 console.log('Recent shared receipts: scope guards, malformed lists, session changes, escaping and explicit selection passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
