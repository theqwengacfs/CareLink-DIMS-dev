/* Synthetic local-marker recovery. No payload is persisted by this journal. */
const assert=require('node:assert/strict');const {webcrypto}=require('node:crypto');const {makeCtx}=require('./dom');
(async()=>{
 const {run,ctx}=makeCtx({crypto:webcrypto,TextEncoder});
 run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.username==='kisumu.admin');AUTH.online=true;SYNC.sessionToken='synthetic-token';APPX.view='sharedreports';render=()=>{};globalThis.closed=0;closeAllModals=()=>closed++;
 globalThis.rows=new Map();globalThis.failAdd=false;globalThis.failGet=false;globalThis.failRemove=false;globalThis.sent=[];globalThis.reply=[];
 SHARED_REPORTS.journal={get:async a=>{if(failGet)throw Error('storage');return rows.get(a)||null;},add:async row=>{if(failAdd||rows.has(row.account))throw Error('storage');rows.set(row.account,row);},remove:async row=>{if(failRemove)throw Error('storage');if(rows.get(row.account)?.requestId!==row.requestId)return false;rows.delete(row.account);return true;}};
 SYNC._json=async (url,opts)=>{sent.push({url,body:opts?.body});const r=reply.shift();if(r==='lost')throw Error('lost');return r;};`);
 run('failAdd=true');await run("SHARED_REPORTS.send('report.save',{title:'Synthetic secret',body:'Synthetic body'})");
 assert.equal(run('sent.length'),0);assert.equal(run('closed'),0);assert.equal(run('SHARED_REPORTS.current().pending'),null);assert.match(run('SHARED_REPORTS.current().message'),/storage/i);
 run('failAdd=false');ctx.reply.push('lost');await run("SHARED_REPORTS.send('report.save',{title:'Synthetic secret',body:'Synthetic body'})");
 assert.equal(run('sent.length'),1);assert.equal(run('rows.size'),1);assert.doesNotMatch(run('JSON.stringify([...rows.values()])'),/Synthetic secret|Synthetic body/);
 // Field reconstruction follows the exact shape and key order originally sent.
 for(const [command,fields,expected] of [
  ['report.save',{title:'T',body:'B',recipientId:''},{title:'T',body:'B',recipientId:''}],
  ['report.save',{id:'report-id',version:'2',title:'T',body:'B',recipientId:'recipient'},{id:'report-id',version:2,title:'T',body:'B',recipientId:'recipient'}],
  ['report.publish',{id:'report-id',version:'2'},{id:'report-id',version:2}],
  ['welfare.record',{ownerId:'owner',type:'Contribution',amount:'1.50',currency:'KES',reference:'Source'},{ownerId:'owner',type:'Contribution',amount:'1.50',currency:'KES',reference:'Source'}],
  ['supply.order',{patientId:'patient',item:'Item',reference:'Source',unit:'units',quantity:'3',confirmSynthetic:'on'},{patientId:'patient',item:'Item',reference:'Source',unit:'units',quantity:3,confirmSynthetic:true}],
  ['supply.record',{id:'order',version:'4',quantity:'2',note:'Note',confirmSynthetic:'on'},{id:'order',version:4,quantity:2,note:'Note',confirmSynthetic:true}]
 ]){
  const got=run(`JSON.stringify(SHARED_REPORTS.recoveryPayload(${JSON.stringify(command)},{get:n=>(${JSON.stringify(fields)})[n]??null}))`);
  assert.equal(got,JSON.stringify(expected));assert.ok(run(`SHARED_REPORTS.recoveryFields(${JSON.stringify(command)}).length`));
 }
 assert.throws(()=>run(`SHARED_REPORTS.recoveryPayload('report.save',{get:n=>({id:'report-id',version:''})[n]??''})`),/both/);
 assert.throws(()=>run(`SHARED_REPORTS.recoveryPayload('supply.record',{get:n=>({quantity:'NaN',version:'1'})[n]??''})`),/whole number/);
 const requestId=run('SHARED_REPORTS.current().pending.requestId');
 run(`globalThis.originalUser=AUTH.user;AUTH.user=DB.db.users.find(u=>u.username==='mcm.kisumu');SYNC.sessionToken='other-account-token';`);
 ctx.reply.push({ok:true,body:{reports:[],welfare:[],supply:[]}});await run('SHARED_REPORTS.load()');assert.equal(run('SHARED_REPORTS.current().pending'),null,'another account does not inherit the marker');
 run(`AUTH.user=originalUser;SYNC.sessionToken='synthetic-token';`);assert.equal(run('SHARED_REPORTS.current().pending.requestId'),requestId);
 // Simulate a new page with the same browser storage and account.
 run('SHARED_REPORTS.states.clear()');ctx.reply.push({ok:true,body:{reports:[],welfare:[],supply:[]}});await run('SHARED_REPORTS.load()');
 assert.equal(run('SHARED_REPORTS.current().pending.requestId'),requestId);assert.equal(run('SHARED_REPORTS.current().pending.recovered'),true);
 assert.doesNotMatch(run('SHARED_REPORTS.render(AUTH.user)'),/Retry same action/);
 const before=run('sent.length');await run('SHARED_REPORTS.retry()');assert.equal(run('sent.length'),before,'lost content cannot be silently retried');
 ctx.reply.push({ok:true,body:{ok:true,found:false}});assert.match(await run(`SHARED_REPORTS.checkReceipt(${JSON.stringify(requestId)})`),/does not prove/i);assert.equal(run('rows.size'),1);
 const beforeReentry=run('sent.length');
 assert.match(await run(`SHARED_REPORTS.reenter('not json')`),/JSON object/);
 assert.match(await run(`SHARED_REPORTS.reenter('{"title":"Synthetic secret","body":"Changed"}')`),/do not match/i);
 assert.match(await run(`SHARED_REPORTS.reenter('{"body":"Synthetic body","title":"Synthetic secret"}')`),/do not match/i,'field order must match the original serialization');
 assert.equal(run('sent.length'),beforeReentry);assert.equal(run('SHARED_REPORTS.current().pending.recovered'),true);
 run(`globalThis.realFingerprint=SHARED_REPORTS.fingerprint;SHARED_REPORTS.fingerprint=async()=>{SYNC.sessionToken='reentry-switch';return SHARED_REPORTS.current().marker.fingerprint;};`);
 await run(`SHARED_REPORTS.reenter('{"title":"Synthetic secret","body":"Synthetic body"}')`);assert.equal(run('sent.length'),beforeReentry,'a session change while verifying never sends');
 run(`SYNC.sessionToken='synthetic-token';SHARED_REPORTS.fingerprint=realFingerprint;`);
 ctx.reply.push('lost');await run(`SHARED_REPORTS.reenter('{"title":"Synthetic secret","body":"Synthetic body"}')`);
 assert.equal(run('sent.length'),beforeReentry+1);assert.equal(JSON.parse(ctx.sent.at(-1).body).requestId,requestId,'exact content uses the original request ID');assert.equal(run('rows.size'),1);
 ctx.reply.push({ok:false,status:409,body:{code:'state_conflict'}});await run('SHARED_REPORTS.retry()');assert.equal(run('SHARED_REPORTS.current().refused'),false,'a later refusal cannot prove the original attempt failed');assert.equal(run('rows.size'),1);
 run('SHARED_REPORTS.states.clear()');ctx.reply.push({ok:true,body:{reports:[],welfare:[],supply:[]}});await run('SHARED_REPORTS.load()');
 ctx.reply.push({ok:true,body:{ok:true,requestId,outcome:'cancelled',command:'team.cancelled'}},{ok:true,body:{reports:[],welfare:[],supply:[]}});
 assert.match(await run(`SHARED_REPORTS.cancelRequest(${JSON.stringify(requestId)})`),/confirmed cancellation/i);assert.equal(run('rows.size'),0);assert.equal(run('SHARED_REPORTS.current().pending'),null);
 // An existing marker in another tab cannot be overwritten by a new action.
 run(`rows.set(SHARED_REPORTS.account(),{account:SHARED_REPORTS.account(),requestId:'synthetic-existing-0001',command:'welfare.record'});`);
 const count=run('sent.length');await run("SHARED_REPORTS.send('report.save',{title:'Another'})");
 assert.equal(run('sent.length'),count);assert.equal(run('SHARED_REPORTS.current().pending.requestId'),'synthetic-existing-0001');assert.equal(run('closed'),2);
 // Corrupt local markers remain untouched and block loading/sending.
 run(`SHARED_REPORTS.states.clear();rows.set(SHARED_REPORTS.account(),{account:SHARED_REPORTS.account(),requestId:'bad',command:'report.save'});`);
 await run('SHARED_REPORTS.load()');assert.equal(run('SHARED_REPORTS.current().data'),null);assert.match(run('SHARED_REPORTS.current().message'),/needs review/i);assert.equal(run('rows.size'),1);
 // A marker write that completes after a session switch must not send.
 run(`SHARED_REPORTS.states.clear();rows.clear();SHARED_REPORTS.journal.add=async row=>{rows.set(row.account,row);SYNC.sessionToken='different-session';};`);
 const count2=run('sent.length');await run("SHARED_REPORTS.send('report.save',{title:'Changed session'})");assert.equal(run('sent.length'),count2);assert.equal(run('rows.size'),1);
 // Confirmed server responses never discard a marker when removal fails.
 run(`SHARED_REPORTS.states.clear();SHARED_REPORTS.journal.add=async row=>rows.set(row.account,row);failRemove=true;`);
 ctx.reply.push({ok:true,body:{reports:[],welfare:[],supply:[]}});await run('SHARED_REPORTS.load()');const recovered=run('SHARED_REPORTS.current().pending.requestId');
 ctx.reply.push({ok:true,body:{ok:true,found:true,requestId:recovered,command:'report.save'}});
 assert.match(await run(`SHARED_REPORTS.checkReceipt(${JSON.stringify(recovered)})`),/unconfirmed/i);assert.equal(run('rows.size'),1);assert.equal(run('SHARED_REPORTS.current().pending.requestId'),recovered);
 // If another tab resolved the old action and started a new one, the old
 // confirmation must not delete the newer marker.
 run(`failRemove=false;rows.set(SHARED_REPORTS.account(),{account:SHARED_REPORTS.account(),requestId:'synthetic-newer-request-01',command:'welfare.record'});`);
 ctx.reply.push({ok:true,body:{ok:true,found:true,requestId:recovered,command:'report.save'}},{ok:true,body:{reports:[],welfare:[],supply:[]}});
 assert.match(await run(`SHARED_REPORTS.checkReceipt(${JSON.stringify(recovered)})`),/server confirmed/i);
 assert.equal(run('SHARED_REPORTS.current().pending.requestId'),'synthetic-newer-request-01');assert.equal(run('[...rows.values()][0].requestId'),'synthetic-newer-request-01');
 console.log('Shared recovery marker: storage failures, reload, account/session switch, tab collision and lossless marker cleanup passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
