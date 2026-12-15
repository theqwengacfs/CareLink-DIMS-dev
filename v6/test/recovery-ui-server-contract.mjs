/* The recovery screens use only the shared service contract: they fetch the
   server queue, submit opaque references, require reauthentication, and show a
   reset code only from the successful one-time issuance response. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {makeCtx}=require('./dom');
const {run,runAsyncPromised}=makeCtx();
const reference='REC-'+'A'.repeat(24);
const countyReference='REC-'+'B'.repeat(24);
const foreignReference='REC-'+'C'.repeat(24);
const password='Synthetic#Recovery2036!Private';

run(`
  DB.load(); DB.seedDemo();
  globalThis.__chief=(DB.db.users||[]).find(user=>user.roleId==='chief');
  globalThis.__assistant=(DB.db.users||[]).find(user=>user.roleId==='program.assistant');
  globalThis.__programAdmin=(DB.db.users||[]).find(user=>user.roleId==='program.admin');
  globalThis.__county=(DB.db.users||[]).find(user=>user.roleId==='countyadmin'&&String(user.countyId||'').toLowerCase()==='kisumu');
  if(!__chief||!__assistant||!__programAdmin||!__county) throw new Error('Expected synthetic recovery authority accounts in the demo fixture');
  globalThis.__queueRows=[
    {reference:'${reference}',username:'caregiver.nyalenda',countyId:'kisumu',status:'voting',approvedCount:0,approvedOffices:[],requiredApprovals:4},
    {reference:'${countyReference}',username:'caregiver.nairobird',countyId:'kisumu',status:'approved_for_issuance',approvedCount:4,approvedOffices:['director','chief','program.admin','program.assistant'],requiredApprovals:4},
    {reference:'${foreignReference}',username:'caregiver.ahero',countyId:'homabay',status:'approved_for_issuance',approvedCount:4,approvedOffices:['director','chief','program.admin','program.assistant'],requiredApprovals:4}
  ];
  globalThis.__calls=[]; globalThis.__pullCount=0; globalThis.__modals=[]; globalThis.__toasts=[]; globalThis.__closed=0; globalThis.__renderCount=0;
  SYNC.available=()=>true; SYNC.sessionToken='synthetic-session';
  SYNC.pullFull=async()=>{__pullCount++;return true};
  SYNC._json=async(route,opts={})=>{
    let body={};try{body=opts.body?JSON.parse(opts.body):{}}catch(_e){}
    __calls.push({route,method:opts.method||'GET',body});
    if(route==='api/credentials/recovery-queue')
      return {ok:true,body:{requests:JSON.parse(JSON.stringify(__queueRows)),requiredApprovals:4}};
    if(route==='api/credentials/recovery-vote'){
      __queueRows=__queueRows.map(row=>row.reference===body.reference?{...row,status:'awaiting_chief_confirmation',approvedCount:4,approvedOffices:['director','chief','program.admin','program.assistant']}:row);
      return {ok:true,body:{rev:7,reference:body.reference,status:'awaiting_chief_confirmation',approvedCount:4,requiredApprovals:4}};
    }
    if(route==='api/credentials/recovery-confirm'){
      __queueRows=__queueRows.map(row=>row.reference===body.reference?{...row,status:'approved_for_issuance'}:row);
      return {ok:true,body:{rev:8,reference:body.reference,status:'approved_for_issuance',approvedCount:4}};
    }
    if(route==='api/credentials/emergency'){
      __queueRows=__queueRows.map(row=>row.reference===body.reference?{...row,status:'code_issued'}:row);
      const code=body.reference==='${reference}'?'EMG-ABCDEFGHJKLMNPQR':'EMG-STUVWXYZ23456789';
      return {ok:true,body:{rev:9,reference:body.reference,username:body.reference==='${reference}'?'caregiver.nyalenda':'caregiver.nairobird',code,expiresAt:'2036-01-02T03:04:05.000Z'}};
    }
    return {ok:false,status:404,body:{error:'unexpected synthetic route'}};
  };
  globalThis.openModal=config=>{__modals.push(config)};
  globalThis.closeModal=()=>{__closed++};
  globalThis.toast=(...args)=>{__toasts.push(args)};
  globalThis.render=()=>{__renderCount++};
  globalThis.__saveCount=0; DB.save=()=>{__saveCount++};
  DB.db.recoveryRequests=[{id:'${countyReference}',reference:'${countyReference}',username:'caregiver.nairobird',countyId:'kisumu',status:'approved_for_issuance',submittedAt:new Date().toISOString()}];
  registerCountyUrgentActions();
`);

const navRoles=JSON.parse(run(`JSON.stringify(['director','chief','program.admin','program.assistant'].map(roleId=>{
  const user=(DB.db.users||[]).find(row=>row.roleId===roleId);
  return {roleId,visible:navModel(user).some(group=>group.items.some(item=>item.id==='governance'))};
}))`));
assert.ok(navRoles.every(row=>row.visible),`all four recovery offices can navigate to the shared queue: ${JSON.stringify(navRoles)}`);
const routeRoles=JSON.parse(run(`JSON.stringify(['director','chief','program.admin','program.assistant'].map(roleId=>{
  const user=(DB.db.users||[]).find(row=>row.roleId===roleId);
  return {roleId,allowed:contentFor('governance',{},user).includes('Shared Password Recovery Queue')};
}))`));
assert.ok(routeRoles.every(row=>row.allowed),`the governance route guard admits all four offices: ${JSON.stringify(routeRoles)}`);

run(`AUTH.user=__chief;APPX.view='governance';GOV6.sharedRecovery={requests:[],loaded:false,loading:false,error:'',updatedAt:'',forActor:''};renderGovernanceHub(__chief);`);
await runAsyncPromised(`GOV6._sharedQueueTask?.promise||Promise.resolve()`);
let hub=run(`renderGovernanceHub(__chief)`);
assert.match(hub,/caregiver\.nyalenda/,'the governance view renders the server-owned queue');
assert.ok(JSON.parse(run(`JSON.stringify(__calls)`)).some(call=>call.route==='api/credentials/recovery-queue'&&call.method==='GET'),
  'opening governance automatically loads the shared queue');

await runAsyncPromised(`AUTH.user=__assistant;ACTIONS['gov-shared-vote']({id:'${reference}',decision:'approve'})`);
const voteCall=JSON.parse(run(`JSON.stringify(__calls)`)).find(call=>call.route==='api/credentials/recovery-vote');
assert.equal(voteCall.method,'POST');
assert.deepEqual(voteCall.body,{reference,decision:'approve'});
assert.ok(JSON.parse(run(`JSON.stringify(__calls)`)).filter(call=>call.route==='api/credentials/recovery-queue').length>=2,
  'a completed vote refreshes the shared queue');

run(`AUTH.user=__chief;ACTIONS['gov-shared-confirm-modal']({id:'${reference}'})`);
let modal=run(`__modals[__modals.length-1]`);
assert.match(modal.body,/data-form="gov-shared-confirm"/);
assert.match(modal.body,new RegExp(reference));
await runAsyncPromised(`FORMS['gov-shared-confirm']({get:key=>({reference:'${reference}',password:${JSON.stringify(password)}}[key]||'')})`);
const confirmCall=JSON.parse(run(`JSON.stringify(__calls)`)).find(call=>call.route==='api/credentials/recovery-confirm');
assert.deepEqual(confirmCall.body,{reference,password},'Chief confirmation carries the request reference and re-entered private password');
assert.equal(run(`__queueRows.find(row=>row.reference==='${reference}').status`),'approved_for_issuance');

run(`AUTH.user=__programAdmin;APPX.view='governance';GOV6.sharedRecovery={requests:[],loaded:false,loading:false,error:'',updatedAt:'',forActor:''};renderGovernanceHub(__programAdmin);`);
await runAsyncPromised(`GOV6._sharedQueueTask?.promise||Promise.resolve()`);
hub=run(`renderGovernanceHub(__programAdmin)`);
assert.match(hub,new RegExp(`gov-shared-issue-modal" data-id="${reference}"`),
  'an issuer can open a request in their own county');
assert.doesNotMatch(hub,new RegExp(`gov-shared-issue-modal" data-id="${foreignReference}"`),
  'the UI does not offer an issuer a request from another county');
run(`ACTIONS['gov-shared-issue-modal']({id:'${reference}'})`);
modal=run(`__modals[__modals.length-1]`);
assert.match(modal.body,/data-form="gov-shared-issue"/);
await runAsyncPromised(`FORMS['gov-shared-issue']({get:key=>({reference:'${reference}',password:${JSON.stringify(password)}}[key]||'')})`);
const governanceIssue=JSON.parse(run(`JSON.stringify(__calls)`)).find(call=>call.route==='api/credentials/emergency'&&call.body.reference===reference);
assert.ok(governanceIssue,`governance issuance must call the shared emergency route: ${JSON.stringify(JSON.parse(run(`JSON.stringify(__calls)`)))}`);
assert.deepEqual(governanceIssue.body,{reference,password},'governance issuance submits only the opaque reference and reauthentication password');
assert.match(run(`__modals[__modals.length-1].body`),/EMG-ABCDEFGHJKLMNPQR/,
  'the code is shown only from the successful one-time service response');

await runAsyncPromised(`AUTH.user=__county;ACTIONS['county-resolve-rec']({id:'${countyReference}'})`);
modal=run(`__modals[__modals.length-1]`);
assert.match(modal.body,/data-form="county-recovery-issue"/,
  'the county users screen opens its server-backed issuance form only for an approved request');
await runAsyncPromised(`FORMS['county-recovery-issue']({get:key=>({reference:'${countyReference}',password:${JSON.stringify(password)}}[key]||'')})`);
const countyIssue=JSON.parse(run(`JSON.stringify(__calls)`)).find(call=>call.route==='api/credentials/emergency'&&call.body.reference===countyReference);
assert.deepEqual(countyIssue.body,{reference:countyReference,password},'the county form uses the same server-only issuance contract');
assert.match(run(`__modals[__modals.length-1].body`),/EMG-STUVWXYZ23456789/);
assert.ok(run('__pullCount')>=4,'successful votes, confirmation and issuance refresh the authoritative client projection');
assert.equal(run('__saveCount'),0,'the recovery UI never writes a local approval or credential');

/* A successful HTTP response belongs only to the issuer session that made the
   request. If the user switches accounts while the response is in flight, the
   one-time code must be discarded rather than shown in the replacement UI. */
const raceCode='EMG-ABCDEFGH23456789';
run(`__modals=[];__calls=[];AUTH.user=__programAdmin;SYNC.sessionToken='program-admin-before-switch';
  globalThis.__resolveGovernanceIssue=null;
  SYNC._json=(route,opts={})=>{
    let body={};try{body=opts.body?JSON.parse(opts.body):{}}catch(_e){}
    __calls.push({route,method:opts.method||'GET',body});
    if(route==='api/credentials/emergency')return new Promise(resolve=>{__resolveGovernanceIssue=resolve});
    return Promise.resolve({ok:false,status:404,body:{error:'unexpected synthetic route'}});
  };`);
const governanceIssueRace=runAsyncPromised(`FORMS['gov-shared-issue']({get:key=>({reference:'${reference}',password:${JSON.stringify(password)}}[key]||'')})`);
run(`AUTH.user=__assistant;SYNC.sessionToken='program-assistant-after-switch';
  __resolveGovernanceIssue({ok:true,body:{rev:10,reference:'${reference}',username:'caregiver.nyalenda',code:'${raceCode}',expiresAt:'2036-01-02T03:04:05.000Z'}});`);
await governanceIssueRace;
assert.equal(run('__modals.length'),0,'a switched session receives no one-time-code modal');
assert.doesNotMatch(JSON.stringify(run('__toasts')),new RegExp(`caregiver\\.nyalenda|${raceCode}`),
  'the replacement session receives no target identity or code');

run(`__modals=[];AUTH.user=__county;SYNC.sessionToken='county-before-queue-switch';
  globalThis.__resolveCountyQueue=null;
  SYNC._json=(route,opts={})=>route==='api/credentials/recovery-queue'
    ?new Promise(resolve=>{__resolveCountyQueue=resolve})
    :Promise.resolve({ok:false,status:404,body:{error:'unexpected synthetic route'}});`);
const countyQueueRace=runAsyncPromised(`ACTIONS['county-resolve-rec']({id:'${countyReference}'})`);
run(`AUTH.user=__assistant;SYNC.sessionToken='assistant-after-queue-switch';
  __resolveCountyQueue({ok:true,body:{requests:[{reference:'${countyReference}',username:'caregiver.nairobird',countyId:'kisumu',status:'approved_for_issuance',approvedCount:4,requiredApprovals:4}]}});`);
await countyQueueRace;
assert.equal(run('__modals.length'),0,'a county queue response cannot open a target-specific modal after an account switch');
assert.doesNotMatch(JSON.stringify(run('__toasts')),/caregiver\.nairobird/,
  'a switched account does not receive another request\'s username');

run(`__modals=[];AUTH.user=__county;SYNC.sessionToken='county-issuer-before-switch';
  SYNC._json=(route,opts={})=>{
    let body={};try{body=opts.body?JSON.parse(opts.body):{}}catch(_e){}
    __calls.push({route,method:opts.method||'GET',body});
    if(route==='api/credentials/recovery-queue')return Promise.resolve({ok:true,body:{requests:[{reference:'${countyReference}',username:'caregiver.nairobird',countyId:'kisumu',status:'approved_for_issuance',approvedCount:4,requiredApprovals:4}]}});
    if(route==='api/credentials/emergency')return new Promise(resolve=>{globalThis.__resolveCountyIssue=resolve});
    return Promise.resolve({ok:false,status:404,body:{error:'unexpected synthetic route'}});
  };`);
await runAsyncPromised(`ACTIONS['county-resolve-rec']({id:'${countyReference}'})`);
const countyIssueRace=runAsyncPromised(`FORMS['county-recovery-issue']({get:key=>({reference:'${countyReference}',password:${JSON.stringify(password)}}[key]||'')})`);
run(`AUTH.user=__assistant;SYNC.sessionToken='assistant-after-county-issue-switch';
  __resolveCountyIssue({ok:true,body:{rev:11,reference:'${countyReference}',username:'caregiver.nairobird',code:'${raceCode}',expiresAt:'2036-01-02T03:04:05.000Z'}});`);
await countyIssueRace;
assert.equal(run('__modals.length'),1,'the switched county session does not replace the prior form with a code modal');
assert.match(run('__modals[0].body'),/data-form="county-recovery-issue"/);
assert.doesNotMatch(run('__modals[0].body'),new RegExp(raceCode),
  'the county issuance response is withheld after an account switch');
assert.equal(run('__saveCount'),0,'session-switch refusals never create local recovery records');

console.log('recovery-ui-server-contract: automatic queue loading, office vote, Chief confirmation, county-scoped issuance, projection refresh, and session-bound code disclosure passed');
