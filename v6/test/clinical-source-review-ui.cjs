/* Synthetic UI transport and session-boundary checks; no live requests. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run,ctx}=makeCtx();
const tick=()=>new Promise(r=>setImmediate(r));
(async()=>{
 run(`AUTH.user={id:'synthetic-mcm',username:'synthetic.mcm',roleId:'mcm',countyId:'kisumu',areaIds:[]};AUTH.session={id:'session'};SYNC.sessionToken='synthetic-token';SYNC.available=()=>true;
 CARE_REVIEW.scoped=(_u,id)=>id==='synthetic-patient'?{id,code:'SYNTHETIC'}:null;
 globalThis.reviewModal=null;globalThis.reviewToast=null;openModal=m=>{reviewModal=m};toast=(...a)=>{reviewToast=a};
 globalThis.reviewResponse={ok:true,collection:'mcmNotes',offset:0,nextOffset:50,total:51,done:false,rev:12,reviewVersion:'a'.repeat(64),records:Array.from({length:50},(_,i)=>({id:i?'synthetic-'+i:'synthetic-record',duplicateId:false,authorFieldPresent:true,dateFieldPresent:false,sourceFieldPresent:false}))};
 SYNC._json=async(_url,opts)=>{globalThis.sentReview=JSON.parse(opts.body);return {ok:true,body:reviewResponse}};`);
 await run(`ACTIONS['care-source-review']({patient:'synthetic-patient',collection:'mcmNotes'})`);
 assert.equal(run('sentReview.patientId'),'synthetic-patient');assert.equal(run('sentReview.offset'),0);
 assert.match(run('reviewModal.body'),/synthetic-record/);assert.match(run('reviewModal.body'),/not verified authorship/);assert.match(run('reviewModal.footer'),/data-offset="50"/);assert.match(run('reviewModal.footer'),/data-version="a{64}"/);
 assert.match(run('reviewModal.body'),/data-act="care-source-record"/);assert.match(run('reviewModal.body'),/data-record="synthetic-record"/);assert.match(run('reviewModal.body'),/data-rev="12"/);
 assert.match(run('reviewModal.body'),/data-version="a{64}" data-review-collection="mcmNotes"/);
 run(`reviewResponse.records[0].duplicateId=true;reviewModal=null;`);await run(`ACTIONS['care-source-review']({patient:'synthetic-patient',collection:'mcmNotes'})`);
 assert.doesNotMatch(run('reviewModal.body'),/data-record="synthetic-record"/);assert.match(run('reviewModal.body'),/duplicate identifier/);run(`reviewResponse.records[0].duplicateId=false;`);
 run(`reviewModal=null;reviewResponse.records[0].id='<script>';`);
 await run(`ACTIONS['care-source-review']({patient:'synthetic-patient',collection:'mcmNotes'})`);
 assert.equal(run('reviewModal'),null);assert.match(run('reviewToast[1]'),/incomplete/);
 run(`reviewResponse.records[0].id='synthetic-record';reviewModal=null;reviewToast=null;`);
 // Older hosts lacking the inventory fingerprint and same-revision drift must
 // not be accepted; a valid next page must echo both revision and fingerprint.
 run(`delete reviewResponse.reviewVersion;`);await run(`ACTIONS['care-source-review']({patient:'synthetic-patient',collection:'mcmNotes'})`);
 assert.equal(run('reviewModal'),null);assert.match(run('reviewToast[1]'),/incomplete/);
 run(`reviewResponse.reviewVersion='b'.repeat(64);reviewResponse.offset=50;reviewResponse.nextOffset=51;reviewResponse.total=51;reviewResponse.done=true;reviewResponse.records=[{id:'synthetic-next',duplicateId:false,authorFieldPresent:false,dateFieldPresent:false,sourceFieldPresent:false}];reviewToast=null;`);
 await run(`ACTIONS['care-source-review']({patient:'synthetic-patient',collection:'mcmNotes',offset:'50',rev:'12',version:'a'.repeat(64)})`);
 assert.equal(run('reviewModal'),null);assert.match(run('reviewToast[1]'),/incomplete/);
 run(`reviewResponse.reviewVersion='a'.repeat(64);`);
 await run(`ACTIONS['care-source-review']({patient:'synthetic-patient',collection:'mcmNotes',offset:'50',rev:'12',version:'a'.repeat(64)})`);
 assert.equal(run('sentReview.expectedVersion'),'a'.repeat(64));assert.match(run('reviewModal.body'),/synthetic-next/);
 run(`reviewModal=null;reviewResponse.offset=0;reviewResponse.nextOffset=1;reviewResponse.total=1;reviewResponse.done=true;`);
 let resolve;ctx.__wait=new Promise(r=>{resolve=r;});run(`SYNC._json=()=>__wait;`);
 const pending=run(`ACTIONS['care-source-review']({patient:'synthetic-patient',collection:'mcmNotes'})`);await tick();
 run(`AUTH.user={id:'synthetic-other',username:'synthetic.other',roleId:'mcm'};SYNC.sessionToken='other-token';`);
 resolve({ok:true,body:run('reviewResponse')});await pending;assert.equal(run('reviewModal'),null,'old response must not open in new account');
 run(`AUTH.user={id:'synthetic-mcm',username:'synthetic.mcm',roleId:'mcm'};SYNC.sessionToken='synthetic-token';reviewModal=null;`);
 ctx.__wait=new Promise(r=>{resolve=r;});const next=run(`ACTIONS['care-source-review']({patient:'synthetic-patient',collection:'mcmNotes'})`);await tick();
 run(`AUTH.user.roleId='caregiver'`);resolve({ok:true,body:run('reviewResponse')});await next;assert.equal(run('reviewModal'),null,'changed scope must not consume response');
 console.log('Clinical source inventory UI: scoped requests, safe rendering, page controls and session changes passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
