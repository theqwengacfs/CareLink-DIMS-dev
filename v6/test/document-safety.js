/* Synthetic-only document UI and receipt checks; no real file service. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run,ctx}=makeCtx();
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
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
 // A changed principal may not cause an old file to be sent under the new token.
 let pending=deferred();ctx.__wait=pending.promise;
 run(`globalThis.originalUser=AUTH.user;globalThis.oldFile=mockFile;mockFile={...mockFile,arrayBuffer:()=>__wait};requestCount=0;fetch=async()=>{requestCount++;};`);
 let action=run('FILEVAULT.store(mockFile)');
 run(`AUTH.user={id:'synthetic-other',username:'other'};SYNC.sessionToken='other-token';`);pending.resolve(new ArrayBuffer(4));
 let result2=await action;assert.equal(result2.ok,false);assert.match(result2.msg,/before the file was sent/);assert.equal(run('requestCount'),0);
 // A same-token replacement session is also distinct, even with the same ID.
 pending=deferred();ctx.__wait=pending.promise;
 run(`AUTH.user=originalUser;SYNC.sessionToken='synthetic-session';mockFile=oldFile;FILEVAULT.digest=()=>__wait;`);
 action=run('FILEVAULT.store(mockFile)');await tick();
 run(`AUTH.user={...originalUser};`);pending.resolve('a'.repeat(64));
 result2=await action;assert.equal(result2.ok,false);assert.equal(run('requestCount'),0);
 // A sent request may have committed; a stale response cannot confirm it or
 // return a file identifier to a different account.
 pending=deferred();ctx.__wait=pending.promise;
 run(`AUTH.user=originalUser;SYNC.sessionToken='synthetic-session';FILEVAULT.digest=async()=> 'a'.repeat(64);fetch=async(_url,opts)=>{globalThis.sentToken=opts.headers['X-CareLink-Session'];return __wait;};`);
 action=run('FILEVAULT.store(mockFile)');await tick();
 run(`AUTH.user={id:'synthetic-other',username:'other'};SYNC.sessionToken='other-token';`);
 pending.resolve({ok:true,json:async()=>({ok:true,id:'synthetic-file',bytes:4,sha256:'a'.repeat(64)})});
 result2=await action;assert.equal(run('sentToken'),'synthetic-session');assert.equal(result2.ok,false);assert.match(result2.msg,/outcome is unknown/);assert.equal(result2.id,undefined);
 // A delayed download or list response must not open or expose prior-account data.
 pending=deferred();ctx.__wait=pending.promise;
 run(`AUTH.user=originalUser;SYNC.sessionToken='synthetic-session';globalThis.openedFiles=0;URL.createObjectURL=()=>{openedFiles++;return 'blob:synthetic';};
  globalThis.mockHeaders={get:k=>k==='content-length'?'4':k==='x-carelink-sha256'?'a'.repeat(64):null};fetch=async()=>({ok:true,headers:mockHeaders,blob:()=>__wait});`);
 action=run("FILEVAULT.open('synthetic-file')");await tick();run(`AUTH.user={...originalUser};`);pending.resolve({});
 result2=await action;assert.equal(result2.ok,false);assert.equal(run('openedFiles'),0);
 // Refuse missing/malformed headers, mismatched bytes/digest, unavailable
 // hashing and oversized declared responses; never make a blob URL for them.
 run(`AUTH.user=originalUser;SYNC.sessionToken='synthetic-session';globalThis.fileBlob={size:4,arrayBuffer:async()=>new ArrayBuffer(4)};
  globalThis.lengthValue='4';globalThis.digestValue='a'.repeat(64);globalThis.hashValue='a'.repeat(64);
  FILEVAULT.digest=async()=>hashValue;fetch=async()=>({ok:true,headers:{get:k=>k==='content-length'?lengthValue:digestValue},blob:async()=>fileBlob});`);
 result2=await run("FILEVAULT.open('synthetic-file')");assert.equal(result2.ok,true);assert.equal(run('openedFiles'),1);
 for(const expr of [`lengthValue=null`,`lengthValue='41943041'`,`lengthValue='04'`,`lengthValue='5'`,`digestValue=null`,`digestValue='b'.repeat(64)`,`hashValue=null`]){
  run(`lengthValue='4';digestValue='a'.repeat(64);hashValue='a'.repeat(64);${expr};`);
  result2=await run("FILEVAULT.open('synthetic-file')");assert.equal(result2.ok,false,expr);assert.equal(run('openedFiles'),1,expr);
 }
 run(`lengthValue='4';digestValue='a'.repeat(64);hashValue='a'.repeat(64);fileBlob={size:4,arrayBuffer:async()=>new ArrayBuffer(3)};`);
 result2=await run("FILEVAULT.open('synthetic-file')");assert.equal(result2.ok,false);assert.equal(run('openedFiles'),1);
 pending=deferred();ctx.__wait=pending.promise;
 run(`fileBlob={size:4,arrayBuffer:async()=>new ArrayBuffer(4)};FILEVAULT.digest=()=>__wait;`);
 action=run("FILEVAULT.open('synthetic-file')");await tick();run(`AUTH.user={...originalUser};`);pending.resolve('a'.repeat(64));
 result2=await action;assert.equal(result2.ok,false);assert.equal(run('openedFiles'),1);
 pending=deferred();ctx.__wait=pending.promise;
 run(`AUTH.user=originalUser;SYNC.sessionToken='synthetic-session';fetch=async()=>({ok:true,json:()=>__wait});`);
 action=run('FILEVAULT.list()');await tick();run(`AUTH.user={id:'synthetic-other',username:'other'};SYNC.sessionToken='other-token';`);pending.resolve({files:[{name:'synthetic-private'}]});
 assert.equal((await action).length,0);
 // Callers also guard against a response crossing a session boundary, even
 // when the helper is substituted by another implementation.
 pending=deferred();ctx.__wait=pending.promise;
 run(`AUTH.user=originalUser;SYNC.sessionToken='synthetic-session';repo.patientList=()=>[{id:'synthetic-patient',consent:{status:'pending'}}];RBAC.has=()=>true;FILEVAULT.store=()=>__wait;
   globalThis.formFields={patientId:'synthetic-patient',kind:'clinical',classification:'clinical',file:oldFile};globalThis.docForm={get:k=>formFields[k]};`);
 const beforeDocs=run('DB.db.documents.length'),beforeAudit2=run('DB.db.audit.length');
 action=run('FORMS.upload(docForm)');run(`AUTH.user={id:'synthetic-other',username:'other'};SYNC.sessionToken='other-token';`);
 pending.resolve({ok:true,id:'synthetic-file',name:'synthetic.pdf',bytes:4,sha256:'a'.repeat(64),retention:'clinical'});await action;
 assert.equal(run('DB.db.documents.length'),beforeDocs);assert.equal(run('DB.db.audit.length'),beforeAudit2);
 pending=deferred();ctx.__wait=pending.promise;
 run(`AUTH.user=originalUser;SYNC.sessionToken='synthetic-session';FILEVAULT.open=()=>__wait;`);
 action=run(`ACTIONS['open-stored-file']({id:'synthetic-file'})`);run(`AUTH.user={id:'synthetic-other',username:'other'};SYNC.sessionToken='other-token';`);
 pending.resolve({ok:true});await action;assert.equal(run('DB.db.audit.length'),beforeAudit2);
 // Exercise the actual browser digest method, not only the mocked digest.
 const {webcrypto,createHash}=require('node:crypto');const real=makeCtx({crypto:webcrypto,Blob});
 real.ctx.syntheticBytes=new Uint8Array([1,2,3,4]);real.ctx.syntheticDigest=createHash('sha256').update(real.ctx.syntheticBytes).digest('hex');
 real.run(`location.protocol='https:';AUTH.user={id:'synthetic-user',username:'synthetic'};SYNC.sessionToken='synthetic-session';
  globalThis.openCount=0;URL.createObjectURL=()=>{openCount++;return 'blob:synthetic';};
  fetch=async()=>({ok:true,headers:{get:k=>k==='content-length'?'4':syntheticDigest},blob:async()=>new Blob([syntheticBytes])});`);
 assert.equal((await real.run("FILEVAULT.open('synthetic-file')")).ok,true);assert.equal(real.run('openCount'),1);
 real.run(`syntheticBytes[0]=9;`);assert.equal((await real.run("FILEVAULT.open('synthetic-file')")).ok,false);assert.equal(real.run('openCount'),1);
 console.log('Document safety passed: legacy warnings, scoped metadata, no false access audit, upload/download consistency checks and session-change containment.');
})().catch(e=>{console.error(e);process.exitCode=1});
