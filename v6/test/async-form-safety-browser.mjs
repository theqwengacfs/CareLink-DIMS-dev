/* Real Chromium, synthetic UI only: delayed replies must not discard edits. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const server=http.createServer((req,res)=>{
  if(req.url.startsWith('/api/')){res.writeHead(404,{'Content-Type':'application/json'});return res.end('{"ok":false}');}
  let target=new URL(req.url,'http://fixture').pathname.replace(/^\//,'');
  if(!target||target==='carelink-v6.html')target='public/carelink-v6.html';
  if(!fs.existsSync(path.join(root,target)))target='public/'+target;
  const file=path.resolve(root,target);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':'application/octet-stream');
  res.end(fs.readFileSync(file));
});
let browser;
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const u=route.request().url();return u.startsWith(base+'/')||u.startsWith('blob:')||u.startsWith('data:')?route.continue():route.abort();});
 await page.goto(base+'/carelink-v6.html');
 await page.waitForFunction(()=>typeof SYNC!=='undefined'&&typeof CARE_REVIEW!=='undefined');
 await page.evaluate(()=>{
   DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',name:'Synthetic',roleId:'caregiver',countyId:'kisumu',areaIds:['a'],status:'active'};
   AUTH.session={last:Date.now()};AUTH.online=true;SYNC.sessionToken='synthetic-token';SYNC.rev=10;SYNC.state='connected';
   SYNC.rebase();APPX.dirty=false;SYNC.stopPolling();SYNC.queue=()=>{};SYNC.push=async()=>{};SYNC.patches=()=>[];
   SYNC.unconfirmedOutbox=()=>false;SYNC.bump=()=>{};window.__renders=0;render=()=>{window.__renders++;};
 });
 const openCare=(extra='')=>page.evaluate(extra=>{
   closeAllModals(true);SYNC._clinicalBusy=false;SYNC._pulling=false;SYNC._ticking=false;SYNC.rev=10;
   const widget=extra==='ink'?INK_PAD.field('synthetic-async-pad',{name:'signature'}):extra;
   openModal({title:'Original clinical form',body:'<form id="careEditorForm"><input name="requestId" value="synthetic-request"><textarea name="notes">Original</textarea>'+widget+'</form>',footer:'<button data-act="close-modal">Cancel</button>'});
   window.__after=0;window.__resolve=null;window.__commandCalls=0;
   SYNC._json=(url,opts)=>url==='api/care/command' ? new Promise(resolve=>{window.__commandCalls++;window.__request=JSON.parse(opts.body);window.__resolve=resolve}) : Promise.resolve({ok:true,body:{ok:true}});
   window.__task=CARE_REVIEW.submitForm('careEditorForm','synthetic',d=>({notes:d.get('notes')}),()=>{window.__after++;});
 },extra);
 const finishCare=async()=>{
   await page.waitForFunction(()=>typeof window.__resolve==='function');
   await page.evaluate(async()=>{window.__resolve({ok:true,body:{ok:true,requestId:window.__request.requestId,rec:{id:'synthetic-result'},rev:11,patches:[],saved:'synthetic'}});await window.__task;});
 };
 // Edits made after submission are not covered by the old acknowledgement.
 await openCare();await page.waitForFunction(()=>typeof window.__resolve==='function');
 await page.locator('#careEditorForm [name="notes"]').fill('Newer clinical entry');await finishCare();
 assert.equal(await page.locator('#careEditorForm [name="notes"]').inputValue(),'Newer clinical entry');
 assert.equal(await page.evaluate(()=>modalStack.length),1);assert.equal(await page.evaluate(()=>window.__after),0);
 assert.equal(await page.locator('#careEditorForm').getAttribute('data-action-confirmed'),'true');
 await page.evaluate(()=>CARE_REVIEW.submitForm('careEditorForm','synthetic',d=>({notes:d.get('notes')})));
 assert.equal(await page.evaluate(()=>window.__commandCalls),1,'a retained confirmed form cannot create another action');
 // An unrelated stacked sheet is not the submitted form and must not close.
 await openCare();await page.waitForFunction(()=>typeof window.__resolve==='function');
 await page.evaluate(()=>openModal({title:'Replacement sheet',stack:true,body:'<form><textarea name="newer">Do not lose</textarea></form>'}));
 await finishCare();assert.equal(await page.evaluate(()=>modalStack.length),2);
 assert.equal(await page.locator('[aria-label="Replacement sheet"] textarea').inputValue(),'Do not lose');
 assert.equal(await page.evaluate(()=>window.__after),0);
 // An unchanged original still closes and runs its completion callback.
 await openCare();await finishCare();assert.equal(await page.evaluate(()=>modalStack.length),0);
 assert.equal(await page.evaluate(()=>window.__after),1);
 // Non-field state matters too: rich text, arbitrary canvas pixels and even a
 // still-in-progress stylus stroke are not covered by the earlier request.
 await openCare('<div id="rich-editor" contenteditable="true">Original rich text</div>');
 await page.waitForFunction(()=>typeof window.__resolve==='function');await page.locator('#rich-editor').fill('Newer rich text');
 assert.equal(await page.evaluate(()=>saveDraft('synthetic-rich',document.querySelector('#careEditorForm'))),false,'rich text cannot be represented as a device draft');
 await finishCare();assert.equal(await page.locator('#rich-editor').innerText(),'Newer rich text');assert.equal(await page.evaluate(()=>modalStack.length),1);
 await openCare('<canvas id="synthetic-other-canvas" width="40" height="40"></canvas>');
 await page.waitForFunction(()=>typeof window.__resolve==='function');
 await page.evaluate(()=>document.querySelector('#synthetic-other-canvas').getContext('2d').fillRect(1,1,12,12));
 await finishCare();assert.equal(await page.evaluate(()=>modalStack.length),1,'a changed canvas remains on the original sheet');
 await openCare('ink');await page.waitForFunction(()=>typeof window.__resolve==='function');
 await page.evaluate(()=>{const canvas=document.querySelector('#synthetic-async-pad');INK_PAD.down('synthetic-async-pad',{clientX:2,clientY:3,pointerId:7,pointerType:'pen'},canvas);});
 assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true,'a live unfinished stroke is pending work');
 assert.equal(await page.evaluate(()=>saveDraft('synthetic-ink',document.querySelector('#careEditorForm'))),false);
 await finishCare();assert.equal(await page.evaluate(()=>modalStack.length),1,'a live stroke must not be closed by an old reply');
 await page.evaluate(()=>{const canvas=document.querySelector('#synthetic-async-pad');INK_PAD.up('synthetic-async-pad',{clientX:12,clientY:13,pointerId:7},canvas);});

 // A different dirty inline form also prevents closing or redrawing after an
 // unrelated clinical acknowledgement.
 await page.evaluate(()=>{const f=document.createElement('form');f.id='synthetic-unrelated-inline';f.innerHTML='<textarea name="note"></textarea>';document.body.appendChild(f);f.querySelector('textarea').value='Unrelated work';});
 await openCare();await finishCare();
 assert.equal(await page.evaluate(()=>modalStack.length),1);assert.equal(await page.evaluate(()=>window.__after),0);
 assert.equal(await page.locator('#synthetic-unrelated-inline textarea').inputValue(),'Unrelated work');
 await page.evaluate(()=>document.querySelector('#synthetic-unrelated-inline').remove());
 // Unidentified forms can also be generated dynamically. Their entries must
 // receive the same protection even though the shipped literal forms have
 // identifiers. A submitted action is not permission to erase that work.
 await page.evaluate(()=>{const f=document.createElement('form');f.className='synthetic-anonymous-inline';f.innerHTML='<textarea name="note"></textarea>';document.body.appendChild(f);f.querySelector('textarea').value='Keep anonymous work';});
 assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true,'anonymous inline work counts');
 await openCare();await finishCare();
 assert.equal(await page.evaluate(()=>modalStack.length),1);assert.equal(await page.evaluate(()=>window.__after),0);
 assert.equal(await page.locator('.synthetic-anonymous-inline textarea').inputValue(),'Keep anonymous work');
 await page.evaluate(()=>document.querySelector('.synthetic-anonymous-inline').remove());

 // Inline Monday minutes can be redrawn only if their exact submitted values
 // are still present. An old reply must never consume newer notes.
 const startMinutes=()=>page.evaluate(()=>{
   closeAllModals(true);document.querySelector('#mondayMinutesForm')?.remove();SYNC.rev=10;window.__renders=0;window.__calls=[];
   const f=document.createElement('form');f.id='mondayMinutesForm';
   f.innerHTML='<input name="countyId" value="kisumu"><input name="week" value="2026-11-23"><input name="version" value="0"><input name="requestId" value="synthetic-inline-minutes"><input name="secretaryName" value="Synthetic"><textarea name="customNotes">Original</textarea>';
   document.body.appendChild(f);f.querySelector('textarea').value='Submitted minutes';
   SYNC._json=(url,opts)=>new Promise(resolve=>{window.__calls.push(url);window.__request=JSON.parse(opts.body);window.__resolve=resolve;});
   window.__resolve=null;window.__task=ACTIONS['monday-minutes-save']();
 });
 const finishCommand=async()=>{await page.waitForFunction(()=>typeof window.__resolve==='function');
   await page.evaluate(async()=>{window.__resolve({ok:true,body:{ok:true,requestId:window.__request.requestId,rec:{id:'synthetic-result'},rev:11,patches:[],saved:'synthetic'}});await window.__task;});};
 await startMinutes();await page.waitForFunction(()=>typeof window.__resolve==='function');
 await page.locator('#mondayMinutesForm textarea').fill('Newer minutes while saving');await finishCommand();
 assert.equal(await page.locator('#mondayMinutesForm textarea').inputValue(),'Newer minutes while saving');
 assert.equal(await page.evaluate(()=>window.__renders),0);assert.equal(await page.locator('#mondayMinutesForm').getAttribute('data-action-confirmed'),'true');
 await page.evaluate(()=>ACTIONS['monday-minutes-save']());assert.equal(await page.evaluate(()=>window.__calls.length),1);
 await startMinutes();await finishCommand();assert.equal(await page.evaluate(()=>window.__renders),1,'unchanged submitted inline minutes may refresh');
 await page.evaluate(()=>document.querySelector('#mondayMinutesForm').remove());

 // Devotion sheets and Monday physical-receipt forms follow the same rule.
 await page.evaluate(()=>{
   closeAllModals(true);SYNC.rev=10;window.__renders=0;
   openModal({title:'Synthetic devotion',body:'<form id="devotionForm"><input name="kind" value="save"><input name="countyId" value="kisumu"><input name="date" value="2026-11-23"><input name="version" value="0"><input name="requestId" value="synthetic-devotion-form"><textarea name="prayerNotes">Original</textarea></form>'});
   SYNC._json=(url,opts)=>new Promise(resolve=>{window.__request=JSON.parse(opts.body);window.__resolve=resolve;});
   window.__resolve=null;window.__task=ACTIONS['devotion-save']();
 });
 await page.waitForFunction(()=>typeof window.__resolve==='function');await page.locator('#devotionForm textarea').fill('Newer prayer notes');await finishCommand();
 assert.equal(await page.locator('#devotionForm textarea').inputValue(),'Newer prayer notes');assert.equal(await page.evaluate(()=>modalStack.length),1);
 assert.equal(await page.locator('#devotionForm').getAttribute('data-action-confirmed'),'true');
 await page.evaluate(()=>{
   closeAllModals(true);SYNC.rev=10;DB.db.formRecords=[{id:'synthetic-paper',patientId:'synthetic-p1'}];
   openModal({title:'Synthetic physical receipt',body:'<form id="mondayPaperForm"><input name="source" value="formRecords|synthetic-paper"><input name="week" value="2026-11-23"><input name="receivedDate" value="2026-11-22"><input name="requestId" value="synthetic-paper-receipt"><input type="checkbox" name="confirmed" checked></form>'});
   SYNC._json=(url,opts)=>new Promise(resolve=>{window.__request=JSON.parse(opts.body);window.__resolve=resolve;});
   window.__resolve=null;window.__task=ACTIONS['monday-paper-save']();
 });
 await page.waitForFunction(()=>typeof window.__resolve==='function');
 await page.evaluate(()=>openModal({title:'Newer paper sheet',stack:true,body:'<form><textarea>Keep paper note</textarea></form>'}));
 await finishCommand();assert.equal(await page.evaluate(()=>modalStack.length),2);
 assert.equal(await page.locator('[aria-label="Newer paper sheet"] textarea').inputValue(),'Keep paper note');
 assert.equal(await page.locator('#mondayPaperForm').getAttribute('data-action-confirmed'),'true');

 // The legacy workflow form also cannot close a changed sheet after an async
 // clinical enrolment response.
 await page.evaluate(()=>{
   closeAllModals(true);SYNC.rev=10;
   openModal({title:'Synthetic workflow',body:'<form id="wfForm"><input name="kind" value="patient"><input name="id" value="synthetic-p1"><input name="t" value="enrol"><input name="requestId" value="synthetic-workflow-form"><textarea name="reason">Original</textarea></form>'});
   SYNC._json=(url,opts)=>new Promise(resolve=>{window.__request=JSON.parse(opts.body);window.__resolve=resolve;});
   window.__resolve=null;window.__task=ACTIONS['submit-wf']();
 });
 await page.waitForFunction(()=>typeof window.__resolve==='function');await page.locator('#wfForm textarea').fill('Newer workflow reason');await finishCommand();
 assert.equal(await page.locator('#wfForm textarea').inputValue(),'Newer workflow reason');assert.equal(await page.evaluate(()=>modalStack.length),1);
 assert.equal(await page.locator('#wfForm').getAttribute('data-action-confirmed'),'true');

 // The UI completion guard must not skip referral facts that belong to a
 // successfully applied synchronous discharge recommendation. Another dirty
 // form prevents closing/redraw, but the original submitted values still apply.
 const recommended=await page.evaluate(async()=>{
   closeAllModals(true);const priorPatients=DB.db.patients,originalTransition=transition;
   DB.db.patients=[{id:'synthetic-discharge-patient',countyId:'kisumu',areaId:'a',status:'active'}];
   transition=(_kind,_id,_action,_user,_payload)=>{DB.db.patients[0].status='discharge_recommended';return {ok:true,msg:'Recorded'};};
   const other=document.createElement('form');other.id='other-discharge-work';other.innerHTML='<textarea name="other"></textarea>';document.body.append(other);other.querySelector('textarea').value='Keep unrelated work';
   openModal({title:'Discharge recommendation',body:'<form id="wfForm"><input name="kind" value="patient"><input name="id" value="synthetic-discharge-patient"><input name="t" value="recommend_discharge"><input name="reason" value="Recorded reason"><input name="dischargePathway" value="referred_facility"><input name="referralRequired" value="yes"><input name="receivingFacility" value="Synthetic receiving facility"></form>'});
   const before=window.__renders;await ACTIONS['submit-wf']();
   const result={record:structuredClone(DB.db.patients[0]),stack:modalStack.length,marker:document.querySelector('#wfForm')?.dataset.actionConfirmed,other:other.querySelector('textarea').value,renders:window.__renders-before};
   transition=originalTransition;other.remove();closeAllModals(true);DB.db.patients=priorPatients;return result;
 });
 assert.equal(recommended.record.status,'discharge_recommended');assert.equal(recommended.record.dischargeReferral.facility,'Synthetic receiving facility');
 assert.equal(recommended.record.dischargeReferral.required,true);assert.equal(recommended.stack,1);assert.equal(recommended.marker,'true');
 assert.equal(recommended.other,'Keep unrelated work');assert.equal(recommended.renders,0);
 // Synthetic-only discharge stamping is likewise part of the transition, not
 // permission to redraw over other work. The hosted stamp remains a no-op.
 const stamped=await page.evaluate(async()=>{
   closeAllModals(true);const priorPatients=DB.db.patients,priorToken=SYNC.sessionToken,originalTransition=transition,originalStamp=PAT_DISCHARGE.stampOnDischarge;
   DB.db.patients=[{id:'synthetic-discharge-patient',status:'discharge_recommended'}];SYNC.sessionToken='';
   transition=()=>{DB.db.patients[0].status='discharged';return {ok:true,msg:'Recorded'};};
   PAT_DISCHARGE.stampOnDischarge=p=>{p.dischargeSummary={synthetic:true};};
   const other=document.createElement('form');other.id='other-approval-work';other.innerHTML='<textarea></textarea>';document.body.append(other);other.querySelector('textarea').value='Keep another note';
   openModal({title:'Discharge approval',body:'<form id="wfForm"><input name="kind" value="patient"><input name="id" value="synthetic-discharge-patient"><input name="t" value="approve_discharge"></form>'});
   const before=window.__renders;await ACTIONS['submit-wf']();
   const result={record:structuredClone(DB.db.patients[0]),stack:modalStack.length,marker:document.querySelector('#wfForm')?.dataset.actionConfirmed,other:other.querySelector('textarea').value,renders:window.__renders-before};
   transition=originalTransition;PAT_DISCHARGE.stampOnDischarge=originalStamp;other.remove();closeAllModals(true);DB.db.patients=priorPatients;SYNC.sessionToken=priorToken;return result;
 });
 assert.deepEqual(stamped.record.dischargeSummary,{synthetic:true});assert.equal(stamped.stack,1);assert.equal(stamped.marker,'true');
 assert.equal(stamped.other,'Keep another note');assert.equal(stamped.renders,0);

 // Neither kind of duplicate acknowledgement proves that a local side effect
 // should run again, even when another dirty form prevents normal completion.
 for(const action of ['recommend_discharge','approve_discharge']){
   const duplicate=await page.evaluate(async action=>{
     closeAllModals(true);const prior={patients:DB.db.patients,transition,command:CARE_REVIEW.command,
       capture:PAT_DISCHARGE.captureReferralFromForm,stamp:PAT_DISCHARGE.stampOnDischarge,save:DB.save};
     DB.db.patients=[{id:'synthetic-discharge-duplicate',status:'discharge_recommended'}];
     let captured=0,stamped=0,saved=0;
     transition=()=>({ok:true,duplicate:true,msg:'Previously confirmed'});
     CARE_REVIEW.command=async()=>({ok:true,duplicate:true,msg:'Previously confirmed'});
     PAT_DISCHARGE.captureReferralFromForm=()=>{captured++;};PAT_DISCHARGE.stampOnDischarge=()=>{stamped++;};DB.save=()=>{saved++;};
     const other=document.createElement('form');other.className='duplicate-unrelated';other.innerHTML='<textarea></textarea>';document.body.append(other);other.querySelector('textarea').value='Keep unrelated duplicate work';
     openModal({title:'Duplicate discharge',body:`<form id="wfForm"><input name="kind" value="patient"><input name="id" value="synthetic-discharge-duplicate"><input name="t" value="${action}"><input name="requestId" value="synthetic-discharge-duplicate-id"></form>`});
     const before=__renders;await ACTIONS['submit-wf']();
     const result={captured,stamped,saved,renders:__renders-before,stack:modalStack.length,marker:document.querySelector('#wfForm')?.dataset.actionConfirmed,value:other.querySelector('textarea').value,record:structuredClone(DB.db.patients[0])};
     transition=prior.transition;CARE_REVIEW.command=prior.command;PAT_DISCHARGE.captureReferralFromForm=prior.capture;PAT_DISCHARGE.stampOnDischarge=prior.stamp;DB.save=prior.save;
     other.remove();closeAllModals(true);DB.db.patients=prior.patients;return result;
   },action);
   assert.equal(duplicate.captured,0,action);assert.equal(duplicate.stamped,0,action);assert.equal(duplicate.saved,0,action);
   assert.equal(duplicate.record.status,'discharge_recommended');assert.equal(duplicate.renders,0);assert.equal(duplicate.stack,1);
   assert.equal(duplicate.marker,'true');assert.equal(duplicate.value,'Keep unrelated duplicate work');
 }

 // A separate receipt check marks the original open form as already confirmed,
 // so it cannot be submitted a second time after a subsequent server restore.
 await page.evaluate(async()=>{
   closeAllModals(true);SYNC.rev=10;window.__calls=[];window.__renders=0;
   openModal({title:'Lost clinical response',body:'<form id="careEditorForm"><input name="requestId" value="synthetic-lost-form"><textarea name="notes">Original</textarea></form>'});
   SYNC._json=async(url,opts)=>{window.__calls.push(url);const b=JSON.parse(opts.body);
     if(url==='api/care/command')throw Error('Synthetic lost response');
     return {ok:true,body:{ok:true,requestId:b.requestId,duplicate:true,refreshRequired:true,rev:11,patches:[]}};};
   await CARE_REVIEW.submitForm('careEditorForm','synthetic',d=>({notes:d.get('notes')}));
 });
 await page.locator('#careEditorForm textarea').fill('Keep unsent newer edit');
 await page.evaluate(()=>ACTIONS['care-retry-command']());
 assert.deepEqual(await page.evaluate(()=>window.__calls),['api/care/command','api/care/receipt']);
 assert.equal(await page.locator('#careEditorForm').getAttribute('data-action-confirmed'),'true');
 assert.equal(await page.locator('#careEditorForm textarea').inputValue(),'Keep unsent newer edit');assert.equal(await page.evaluate(()=>window.__renders),0);
 await page.evaluate(()=>CARE_REVIEW.submitForm('careEditorForm','synthetic',d=>({notes:d.get('notes')})));
 assert.equal(await page.evaluate(()=>window.__calls.length),2);

 // The equipment form retains edits or unknown outcomes; a later confirmation
 // cannot close another sheet. The network itself is stubbed here; API receipt
 // semantics are tested independently in equipment-recovery-safety.mjs.
 await page.evaluate(()=>{
   closeAllModals(true);const s=EQUIPMENT_LOANS_UI.current();s.pending=null;s.busy=false;s.lastOutcome='';
   window.__originalEquipmentSend=EQUIPMENT_LOANS_UI.send;window.__equipmentCalls=0;
   EQUIPMENT_LOANS_UI.send=()=>{window.__equipmentCalls++;s.pending={synthetic:true};return new Promise(resolve=>{window.__loanAnswer=outcome=>{s.lastOutcome=outcome;if(outcome==='confirmed')s.pending=null;resolve();};});};
   EQUIPMENT_LOANS_UI.modal('Synthetic loan','equipment-loans-request','<input name="assetId" value="asset"><input name="quantity" value="1"><input name="dueDate" value="2099-01-01"><textarea name="purpose">Original</textarea>');
   const f=document.querySelector('form[data-form="equipment-loans-request"]');window.__task=FORMS['equipment-loans-request'](new FormData(f),f);
 });
 await page.locator('form[data-form="equipment-loans-request"] [name="purpose"]').fill('Newer equipment purpose');
 await page.evaluate(async()=>{window.__loanAnswer('confirmed');await window.__task;});
 assert.equal(await page.locator('form[data-form="equipment-loans-request"] [name="purpose"]').inputValue(),'Newer equipment purpose');
 assert.equal(await page.evaluate(()=>modalStack.length),1);
 await page.evaluate(()=>{const f=document.querySelector('form[data-form="equipment-loans-request"]');return FORMS['equipment-loans-request'](new FormData(f),f);});
 assert.equal(await page.evaluate(()=>window.__equipmentCalls),1);
 await page.evaluate(()=>{
   closeAllModals(true);const s=EQUIPMENT_LOANS_UI.current();s.pending=null;s.busy=false;
   EQUIPMENT_LOANS_UI.modal('Synthetic unknown loan','equipment-loans-request','<input name="assetId" value="asset"><input name="quantity" value="1"><input name="dueDate" value="2099-01-01"><textarea name="purpose">Still here</textarea>');
   const f=document.querySelector('form[data-form="equipment-loans-request"]');window.__task=FORMS['equipment-loans-request'](new FormData(f),f);
 });
 await page.evaluate(async()=>{window.__loanAnswer('unknown');await window.__task;});
 assert.equal(await page.locator('form[data-form="equipment-loans-request"] [name="purpose"]').inputValue(),'Still here');
 assert.equal(await page.evaluate(()=>modalStack.length),1);
 // The loan page's load/refresh must defer a shell redraw while a separate
 // inline form has edits, not only while its own modal is dirty.
 const deferredRedraw=await page.evaluate(async()=>{
   closeAllModals(true);const s=EQUIPMENT_LOANS_UI.current();s.pending=null;s.busy=false;s.lastOutcome='';
   const form=document.createElement('form');form.id='synthetic-inline-editor';form.dataset.form='synthetic-inline-editor';
   form.innerHTML='<textarea name="note"></textarea>';document.body.appendChild(form);form.querySelector('textarea').value='Keep inline work';
   APPX.view='equipmentloans';SYNC.pendingRemote=false;const before=__renders;
   SYNC._json=async()=>({ok:true,body:{ok:true,assets:[],loans:[],approverCounties:[]}});
   await EQUIPMENT_LOANS_UI.load();const result={before,after:__renders,pending:SYNC.pendingRemote,value:form.querySelector('textarea').value};form.remove();return result;
 });
 assert.equal(deferredRedraw.after,deferredRedraw.before);assert.equal(deferredRedraw.pending,true);assert.equal(deferredRedraw.value,'Keep inline work');

 // Referral replies are subject to the same form + full session/scope guard.
 await page.evaluate(()=>{
   closeAllModals(true);window.__originalReferralSend=HOSTED_REFERRALS.send;window.__referralCalls=0;
   HOSTED_REFERRALS.send=()=>{window.__referralCalls++;return new Promise(resolve=>{window.__referralAnswer=resolve});};
   HOSTED_REFERRALS.modal('Synthetic referral','hosted-referral-feedback','<input name="id" value="ref"><textarea name="text">Original</textarea>');
   const f=document.querySelector('form[data-form="hosted-referral-feedback"]');window.__task=FORMS['hosted-referral-feedback'](new FormData(f),f);
 });
 await page.locator('form[data-form="hosted-referral-feedback"] [name="text"]').fill('Newer referral feedback');
 await page.evaluate(async()=>{window.__referralAnswer({ok:true});await window.__task;});
 assert.equal(await page.locator('form[data-form="hosted-referral-feedback"] [name="text"]').inputValue(),'Newer referral feedback');
 assert.equal(await page.evaluate(()=>modalStack.length),1);
 await page.evaluate(()=>{const f=document.querySelector('form[data-form="hosted-referral-feedback"]');return FORMS['hosted-referral-feedback'](new FormData(f),f);});
 assert.equal(await page.evaluate(()=>window.__referralCalls),1);
 await page.evaluate(()=>{
   closeAllModals(true);HOSTED_REFERRALS.modal('Old scoped referral','hosted-referral-feedback','<input name="id" value="ref"><textarea name="text">Keep</textarea>');
   const f=document.querySelector('form[data-form="hosted-referral-feedback"]');window.__task=FORMS['hosted-referral-feedback'](new FormData(f),f);
   AUTH.user.areaIds=[];
 });
 await page.evaluate(async()=>{window.__referralAnswer({ok:true});await window.__task;});
 assert.equal(await page.evaluate(()=>modalStack.length),1);assert.equal(await page.locator('[aria-label="Old scoped referral"] textarea').inputValue(),'Keep');

 // Actual equipment recovery associates a later receipt with the original
 // form; the same still-open form must not mint a new request ID afterwards.
 await page.evaluate(async()=>{
   closeAllModals(true);AUTH.user.areaIds=['a'];APPX.view='equipmentloans';EQUIPMENT_LOANS_UI.send=window.__originalEquipmentSend;
   const s=EQUIPMENT_LOANS_UI.current();s.pending=null;s.pendingForm=null;s.busy=false;s.uncertain=false;s.lastOutcome='';window.__calls=[];
   EQUIPMENT_LOANS_UI.modal('Lost equipment response','equipment-loans-request','<input name="assetId" value="asset"><input name="quantity" value="1"><input name="dueDate" value="2099-01-01"><textarea name="purpose">Original</textarea>');
   SYNC._json=async(url,opts={})=>{window.__calls.push({url,method:opts.method});
     if(url==='api/equipment-loans'&&opts.method==='POST')return {ok:false,status:503,body:{ok:false}};
     if(url==='api/equipment-loans/receipt'){const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,requestId:b.requestId,duplicate:true,refreshRequired:true}};}
     return {ok:true,body:{ok:true,assets:[],loans:[],approverCounties:[]}};};
   const f=document.querySelector('form[data-form="equipment-loans-request"]');await FORMS['equipment-loans-request'](new FormData(f),f);
 });
 await page.locator('form[data-form="equipment-loans-request"] textarea').fill('Newer equipment entry');
 await page.evaluate(()=>EQUIPMENT_LOANS_UI.retry());
 assert.equal(await page.locator('form[data-form="equipment-loans-request"]').getAttribute('data-action-confirmed'),'true');
 await page.evaluate(()=>{const f=document.querySelector('form[data-form="equipment-loans-request"]');return FORMS['equipment-loans-request'](new FormData(f),f);});
 assert.equal(await page.evaluate(()=>window.__calls.filter(x=>x.method==='POST'&&x.url==='api/equipment-loans').length),1);
 assert.equal(await page.locator('form[data-form="equipment-loans-request"] textarea').inputValue(),'Newer equipment entry');

 // The IndexedDB-backed referral marker is likewise confirmation-only and
 // protects its still-open form after a separate receipt check.
 await page.evaluate(async()=>{
   closeAllModals(true);APPX.view='cccdesk';HOSTED_REFERRALS.send=window.__originalReferralSend;
   const s=HOSTED_REFERRALS.current();s.busy=false;s.pending=null;s.pendingForm=null;s.memory=null;
   await HOSTED_REFERRALS.watchSession();s.data={desks:[],referrals:[],facilities:[]};window.__calls=[];
   HOSTED_REFERRALS.modal('Lost referral response','hosted-referral-feedback','<input name="id" value="ref"><textarea name="text">Original</textarea>');
   SYNC._json=async(url,opts={})=>{window.__calls.push({url,method:opts.method});
     if(url==='api/workspace-flows'&&opts.method==='POST')return {ok:false,status:503,body:{ok:false}};
     if(url==='api/workspace-flows/confirm'){const b=JSON.parse(opts.body);return {ok:true,body:{ok:true,protocol:'referral-recovery-v2',requestId:b.requestId,command:b.command,found:true,matches:true}};}
     return {ok:true,body:{ok:true,desks:[],referrals:[],facilities:[]}};};
   const f=document.querySelector('form[data-form="hosted-referral-feedback"]');await FORMS['hosted-referral-feedback'](new FormData(f),f);
 });
 await page.locator('form[data-form="hosted-referral-feedback"] textarea').fill('Newer referral entry');
 await page.evaluate(()=>HOSTED_REFERRALS.check());
 assert.equal(await page.locator('form[data-form="hosted-referral-feedback"]').getAttribute('data-action-confirmed'),'true');
 await page.evaluate(()=>{const f=document.querySelector('form[data-form="hosted-referral-feedback"]');return FORMS['hosted-referral-feedback'](new FormData(f),f);});
 assert.equal(await page.evaluate(()=>window.__calls.filter(x=>x.method==='POST'&&x.url==='api/workspace-flows').length),1);
 assert.equal(await page.locator('form[data-form="hosted-referral-feedback"] textarea').inputValue(),'Newer referral entry');

 // A sensitive issued credential must be displayed without closing an
 // unrelated newer form. The new credential sheet is explicitly stacked.
 await page.evaluate(()=>{
   closeAllModals(true);AUTH.user={id:'synthetic-chief',username:'synthetic.chief',roleId:'chief',countyId:'kisumu',areaIds:[],status:'active'};
   AUTH.session={last:Date.now()};SYNC.sessionToken='chief-token';
   openModal({title:'Original credential request',allowDraft:false,body:'<form data-form="referral-seat"><input name="mode" value="confirm"><input name="username" value="synthetic.seat"><input name="name" value="Synthetic seat"><input name="password" type="password" value="Synthetic#Chief2030!"><input name="confirm" type="checkbox" checked></form>'});
   SYNC._json=()=>new Promise(resolve=>{window.__seatAnswer=resolve});
   const f=document.querySelector('form[data-form="referral-seat"]');window.__task=FORMS['referral-seat'](new FormData(f),f);
   openModal({title:'Newer unrelated form',stack:true,body:'<form><textarea name="unrelated">Preserve me</textarea></form>'});
 });
 await page.evaluate(async()=>{window.__seatAnswer({ok:true,status:200,body:{ok:true,issued:{username:'synthetic.seat',name:'Synthetic Seat',tempPassword:'Synthetic#Temp2035!',expiresAt:'2099-01-01'}}});await window.__task;});
 assert.equal(await page.evaluate(()=>modalStack.length),3);
 assert.equal(await page.locator('[aria-label="Newer unrelated form"] textarea').inputValue(),'Preserve me');
 assert.match(await page.locator('[aria-label="Initial clinician credential"]').innerText(),/Synthetic#Temp2035!/);

 // A delayed approval belongs to the session that submitted it. A later
 // successful result must not stamp or save a replacement account's patient,
 // close the old form, or redraw over work in any changed context.
 for(const change of ['account','session','token','role','area','legacy-area','status','online']){
   await page.evaluate(change=>{
     closeAllModals(true);AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'mcm',countyId:'kisumu',areaIds:['a'],status:'active'};
     AUTH.session={last:1234};AUTH.online=true;SYNC.sessionToken='synthetic-token';SYNC._acting=null;DB.db.patients=[{id:'synthetic-session-discharge',status:'discharge_recommended'}];
     window.__originalWfCommand=CARE_REVIEW.command;window.__originalWfStamp=PAT_DISCHARGE.stampOnDischarge;window.__originalWfSave=DB.save;
     window.__wfStampCount=0;window.__wfSaveCount=0;PAT_DISCHARGE.stampOnDischarge=()=>{window.__wfStampCount++;};DB.save=()=>{window.__wfSaveCount++;};
     CARE_REVIEW.command=()=>new Promise(resolve=>{window.__wfAnswer=resolve;});
     openModal({title:'Original discharge decision',body:'<form id="wfForm"><input name="kind" value="patient"><input name="id" value="synthetic-session-discharge"><input name="t" value="approve_discharge"><input name="requestId" value="synthetic-discharge-race"><textarea name="note">Original</textarea></form>'});
     window.__wfRenderBefore=__renders;window.__wfTask=ACTIONS['submit-wf']();
     if(change==='account')AUTH.user={id:'replacement',username:'synthetic.replacement',roleId:'mcm',countyId:'kisumu',areaIds:['a']};
     if(change==='session')AUTH.session={last:1234};
     if(change==='token')SYNC.sessionToken='replacement-token';
     if(change==='role')AUTH.user.roleId='finance';
     if(change==='area')AUTH.user.areaIds=[];
     if(change==='legacy-area')AUTH.user.areaId='b';
     if(change==='status')AUTH.user.status='inactive';
     if(change==='online')AUTH.online=false;
   },change);
   await page.evaluate(async()=>{window.__wfAnswer({ok:true,duplicate:false,msg:'Confirmed'});await window.__wfTask;});
   assert.equal(await page.evaluate(()=>window.__wfStampCount),0,change+' cannot stamp');
   assert.equal(await page.evaluate(()=>window.__wfSaveCount),0,change+' cannot save');
   assert.equal(await page.evaluate(()=>__renders-window.__wfRenderBefore),0,change+' cannot redraw');
   assert.equal(await page.evaluate(()=>modalStack.length),1,change+' cannot close');
   assert.equal(await page.locator('#wfForm textarea').inputValue(),'Original');
   assert.equal(await page.locator('#wfForm').getAttribute('data-action-confirmed'),null);
   await page.evaluate(()=>{CARE_REVIEW.command=window.__originalWfCommand;PAT_DISCHARGE.stampOnDischarge=window.__originalWfStamp;DB.save=window.__originalWfSave;});
 }
 // The legacy synchronous recommendation can also invoke callbacks during
 // transition; a synchronous replacement must not attach the old form's
 // referral facts to the new session either.
 for(const change of ['account','session','area']){
   const result=await page.evaluate(async change=>{
     closeAllModals(true);AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'mcm',countyId:'kisumu',areaIds:['a'],status:'active'};
     AUTH.session={last:1234};AUTH.online=true;SYNC.sessionToken='synthetic-token';
     DB.db.patients=[{id:'synthetic-session-discharge',status:'active'}];
     const oldTransition=transition,oldCapture=PAT_DISCHARGE.captureReferralFromForm,oldSave=DB.save;let captured=0,saved=0;
     PAT_DISCHARGE.captureReferralFromForm=()=>{captured++;};DB.save=()=>{saved++;};
     transition=()=>{if(change==='account')AUTH.user={id:'other',username:'synthetic.other',roleId:'mcm'};
       if(change==='session')AUTH.session={last:1234};if(change==='area')AUTH.user.areaIds=[];return {ok:true,msg:'Recorded'};};
     openModal({title:'Original recommendation',body:'<form id="wfForm"><input name="kind" value="patient"><input name="id" value="synthetic-session-discharge"><input name="t" value="recommend_discharge"><textarea>Original referral facts</textarea></form>'});
     const before=__renders;await ACTIONS['submit-wf']();
     const outcome={captured,saved,renders:__renders-before,stack:modalStack.length,marker:document.querySelector('#wfForm')?.dataset.actionConfirmed};
     transition=oldTransition;PAT_DISCHARGE.captureReferralFromForm=oldCapture;DB.save=oldSave;return outcome;
   },change);
   assert.deepEqual(result,{captured:0,saved:0,renders:0,stack:1,marker:undefined},change+' recommendation guard');
 }
 // Held-work buttons must not redraw, replace an edited form or expose a
 // delayed comparison from a different session. Exercise real modal stacking
 // and form controls while each response is outstanding.
 for(const action of ['sync-resend-held','sync-review-held','sync-review-apply','sync-review-confirm']) for(const mode of ['inline','stacked','session']){
   await page.evaluate(({action,mode})=>{
     closeAllModals(true);document.querySelector('#synthetic-held-inline')?.remove();
     AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver',countyId:'kisumu',areaIds:['a'],status:'active'};
     AUTH.session={last:1234};AUTH.online=true;SYNC.sessionToken='synthetic-token';SYNC._acting=null;
     const context=SYNC.readContext();window.__heldCalls=0;window.__heldRenderBefore=__renders;
     window.__heldOld={resend:SYNC.resendHeldWork,review:SYNC.reviewHeldWork,apply:SYNC.applyReviewedHeld,confirm:SYNC.confirmHeldMatches,retry:SYNC.retryNow};
     const delayed=result=>()=>new Promise(resolve=>{window.__heldAnswer=()=>resolve(result);});
     SYNC.resendHeldWork=delayed({ok:true,message:'Synthetic receipt confirmed'});
     SYNC.reviewHeldWork=delayed({ok:true,comparison:{context,results:['matches_shared'],patches:[{c:'visits',id:'synthetic',set:{notes:'Sensitive synthetic'}}],reviewable:[true],details:[],canAccept:false,canApply:false}});
     SYNC.applyReviewedHeld=delayed({ok:true,message:'Synthetic update confirmed'});
     SYNC.confirmHeldMatches=delayed({ok:true,message:'Synthetic comparison confirmed'});
     SYNC.retryNow=async()=>{window.__heldCalls++;};
     let body='<button data-act="'+action+'">Start</button>';
     if(action==='sync-review-apply')body+='<input id="sync-review-apply-confirm" type="checkbox" checked>';
     if(action==='sync-review-confirm')body+='<input id="sync-review-confirm" type="checkbox" checked>';
     openModal({title:'Original held-work panel',body});
     window.__heldTask=ACTIONS[action]();
     if(mode==='inline'){
       const f=document.createElement('form');f.id='synthetic-held-inline';f.innerHTML='<textarea></textarea>';document.body.appendChild(f);f.querySelector('textarea').value='Keep inline held work';
     }else if(mode==='stacked'){
       openModal({title:'Newer held-work sheet',stack:true,body:'<form><textarea>Default</textarea></form>'});
       document.querySelector('[aria-label="Newer held-work sheet"] textarea').value='Keep stacked held work';
     }else AUTH.session={last:1234};
   },{action,mode});
   await page.evaluate(async()=>{window.__heldAnswer();await window.__heldTask;});
   assert.equal(await page.evaluate(()=>__renders-window.__heldRenderBefore),0,action+' '+mode+' cannot redraw');
   if(mode==='inline')assert.equal(await page.locator('#synthetic-held-inline textarea').inputValue(),'Keep inline held work');
   if(mode==='stacked')assert.equal(await page.locator('[aria-label="Newer held-work sheet"] textarea').inputValue(),'Keep stacked held work');
   if(mode!=='inline'||action!=='sync-resend-held')assert.equal(await page.locator('[aria-label="Original held-work panel"]').count(),1,action+' '+mode+' keeps original panel');
   assert.equal(await page.locator('[aria-label="Compare held work"]').count(),0,action+' '+mode+' cannot open stale comparison');
   assert.equal(await page.evaluate(()=>window.__heldCalls),0,action+' '+mode+' cannot retry');
   await page.evaluate(()=>{const old=window.__heldOld;SYNC.resendHeldWork=old.resend;SYNC.reviewHeldWork=old.review;SYNC.applyReviewedHeld=old.apply;SYNC.confirmHeldMatches=old.confirm;SYNC.retryNow=old.retry;document.querySelector('#synthetic-held-inline')?.remove();});
 }
 assert.deepEqual(errors,[]);
 console.log('Async form safety browser: edited, stacked and anonymous forms, held-work UI, duplicate/session-changed discharge decisions, and delayed replies are retained safely.');
}finally{await browser?.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
