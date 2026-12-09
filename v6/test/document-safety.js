/* Synthetic-only document UI and receipt checks; no real file service. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run}=makeCtx();
(async()=>{
 run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='caregiver');
  globalThis.documentNotices=[];globalThis.requestCount=0;
  toast=(...args)=>documentNotices.push(args);openModal=(value)=>documentNotices.push(value);
  fetch=async()=>{requestCount++;throw Error('Unexpected file request')};
 `);
 assert.equal(run('FILEVAULT.available()'),false);
 const before=run('DB.db.documents.length');
 await run(`FORMS.upload(new FormData())`);
 assert.equal(run('DB.db.documents.length'),before,'unavailable upload must not create metadata');
 run(`ACTIONS['upload-doc']({patient:'synthetic'})`);
 assert.match(run('documentNotices.at(-1).body'),/does not enforce document-level permissions or scan uploads/);
 const result=await run(`FILEVAULT.store({size:4,arrayBuffer:async()=>new ArrayBuffer(4)},{})`);
 assert.equal(result.ok,false);
 const beforeAudit=run('DB.db.audit.length');
 run(`repo.documents=()=>[{id:'synthetic-doc',fileId:'synthetic-file',fileStored:true,kind:'clinical',classification:'clinical',patientId:'synthetic-patient'}]`);
 await run(`ACTIONS['open-stored-file']({id:'synthetic-file'})`);
 assert.equal(run('DB.db.audit.length'),beforeAudit,'failed access must not be logged as a successful open');
 run(`ACTIONS['view-doc']({id:'out-of-scope'})`);
 assert.equal(run('documentNotices.at(-1)[0]'),'Not available');
 run(`ACTIONS['view-doc']({id:'synthetic-doc'})`);
 assert.match(run('documentNotices.at(-1).body'),/Legacy file reference/);
 assert.match(run('documentNotices.at(-1).body'),/retention is not verified or enforced/i);
 assert.doesNotMatch(run('documentNotices.at(-1).body'),/Kept for seven years|File held by the shared online service/);
 assert.equal(run(`RETENTION.every(r=>/not verified or enforced/.test(r.note))`),true,'no legacy label claims an established retention policy');
 assert.equal(run('requestCount'),0);
 run(`location.protocol='https:';SYNC.sessionToken='synthetic-session';bytesToBase64=()=> 'AAAAAA==';
  FILEVAULT.digest=async()=> 'a'.repeat(64);
  globalThis.mockFile={name:'synthetic.pdf',type:'application/pdf',size:4,arrayBuffer:async()=>new ArrayBuffer(4)};
  fetch=async()=>({ok:true,json:async()=>({ok:true,id:'synthetic-file',bytes:4,sha256:'b'.repeat(64)})});`);
 const badReceipt=await run('FILEVAULT.store(mockFile)');
 assert.equal(badReceipt.ok,false);assert.match(badReceipt.msg,/outcome is unknown/);
 run(`fetch=async()=>({ok:true,json:async()=>({ok:true,id:'synthetic-file',bytes:4,sha256:'a'.repeat(64)})});`);
 const goodReceipt=await run('FILEVAULT.store(mockFile)');assert.equal(goodReceipt.ok,true);
 // File preparation yields to the event loop. A switch there must not send the
 // original person's file under the replacement person's token.
 run(`globalThis.__docUser=AUTH.user;globalThis.__fileCalls=0;
  FILEVAULT.read=()=>new Promise(resolve=>{globalThis.__finishFileRead=resolve;});
  fetch=async()=>{__fileCalls++;throw Error('must not upload');};`);
 const preparing=run('FILEVAULT.store(mockFile)');
 run(`AUTH.user={id:'synthetic-other',username:'synthetic.other'};SYNC.sessionToken='other-token';
  __finishFileRead({ok:true,bytes:new Uint8Array(4),name:'synthetic.pdf',mime:'application/pdf'});`);
 const unsent=await preparing;assert.equal(unsent.ok,false);assert.match(unsent.msg,/before the file was sent/i);assert.equal(run('__fileCalls'),0);
 // If the session changes after the upload was sent, its response cannot be
 // credited to the new account or used to create local document metadata.
 run(`AUTH.user=__docUser;SYNC.sessionToken='synthetic-session';
  FILEVAULT.read=async()=>({ok:true,bytes:new Uint8Array(4),name:'synthetic.pdf',mime:'application/pdf'});
  fetch=()=>new Promise(resolve=>{globalThis.__finishUpload=resolve;});`);
 const sending=run('FILEVAULT.store(mockFile)');
 for(let i=0;i<10&&!run(`typeof __finishUpload==='function'`);i++)await Promise.resolve();
 assert.equal(run(`typeof __finishUpload`),'function');
 run(`AUTH.user={id:'synthetic-other',username:'synthetic.other'};SYNC.sessionToken='other-token';
  __finishUpload({ok:true,json:async()=>({ok:true,id:'synthetic-file',bytes:4,sha256:'a'.repeat(64)})});`);
 const uncertain=await sending;assert.equal(uncertain.ok,false);assert.match(uncertain.msg,/outcome is unconfirmed/i);
 console.log('Document safety passed: legacy warnings, scoped metadata, session races, confirmed receipts and no fake records.');
})().catch(e=>{console.error(e);process.exitCode=1});
