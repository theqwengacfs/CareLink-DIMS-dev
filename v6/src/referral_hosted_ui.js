/* Hosted referral console. The server remains authoritative. This UI does
   not use development workspace arrays or generic client-side DB saves. */
const HOSTED_REFERRALS = (()=>{
  const stores=new Map(), journalStore=REFERRAL_RECOVERY.browserStore();
  let activeKey=null,watchingSession=false;
  const key=u=>u&&JSON.stringify([u.id,u.username]);
  const scope=u=>u&&SYNC.userScope(u);
  function hasUnconfirmed(){
    // A persisted referral marker belongs to the account, not to the referral
    // desk view. Do not claim a clean session until its IndexedDB check has
    // completed; a failed check is not evidence that there was no marker.
    let currentState=null;
    if(watchingSession && AUTH.online && AUTH.user && SYNC.sessionToken){
      currentState=current();
      if(currentState?.recoveryState==='unchecked')void inspectPending();
    }
    return Boolean((currentState && currentState.recoveryState!=='ready') ||
      Array.from(stores.values()).some(s=>s.busy || s.pending || s.memory));
  }
  function current(){
    const u=AUTH.user,k=key(u);
    if(activeKey&&activeKey!==k&&stores.has(activeKey)){const previous=stores.get(activeKey);previous.data=null;previous.patients=[];}
    activeKey=k;if(!k)return null;
    if(!stores.has(k))stores.set(k,{data:null,pending:null,pendingForm:null,busy:false,message:'',patients:[],query:'',next:null,memory:null,token:null,scope:null,user:null,session:null,acting:null,online:null,opening:null,scopeUnverified:null,recoveryState:'unchecked',recoveryVersion:0,recoveryPromise:null});
    const s=stores.get(k),read=SYNC.readContext(),token=SYNC.sessionToken,sc=scope(u),session=AUTH.session;
    if(s.token!==token||s.scope!==sc||s.user!==u||s.session!==session||s.acting!==read.acting||s.online!==read.online||s.opening!==read.opening||s.scopeUnverified!==read.scopeUnverified){
      // An unreadable marker can leave the only copy of an attempted payload
      // in this page. Never erase that uncertain memory on a session change.
      s.data=null;s.patients=[];s.token=token;s.scope=sc;s.user=u;s.session=session;s.acting=read.acting;s.online=read.online;s.opening=read.opening;s.scopeUnverified=read.scopeUnverified;
      s.recoveryVersion++;s.recoveryState='unchecked';s.recoveryPromise=null;
    }
    return s;
  }
  function context(){
    const u=AUTH.user,s=current(),token=SYNC.sessionToken,account=key(u),read=SYNC.readContext();
    if(!s||!token||!account)return null;
    const sameSession=()=>key(AUTH.user)===account&&SYNC.sameReadContext(read);
    const recovery=REFERRAL_RECOVERY.create({store:journalStore,crypto:globalThis.crypto,account,sameSession,
      post:body=>SYNC._json('api/workspace-flows',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
      receipt:body=>SYNC._json('api/workspace-flows/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
    return {s,sameSession,recovery};
  }
  function recoveryStatus(){
    const s=AUTH.online && AUTH.user && SYNC.sessionToken ? current() : null;
    return s?{state:s.recoveryState,pending:Boolean(s.pending||s.memory),busy:Boolean(s.busy),message:s.message}:null;
  }
  function inspectPending(){
    const c=context();if(!c)return Promise.resolve(false);const s=c.s,version=s.recoveryVersion;
    if(s.recoveryPromise)return s.recoveryPromise;
    // The action itself owns the marker while it runs. Its completion will
    // read the marker again; do not overwrite that result with a stale read.
    if(s.busy)return Promise.resolve(false);
    s.recoveryState='checking';
    // Defer the callback so even a synchronous storage failure cannot run
    // the finally block before `task` has been assigned to the store.
    const task=Promise.resolve().then(async()=>{
      try{
        const row=await c.recovery.pending();
        if(!c.sameSession()||s.recoveryVersion!==version)return false;
        if(s.busy){s.recoveryState='unchecked';return false;}
        s.pending=row;s.recoveryState='ready';return true;
      }catch(_e){
        if(c.sameSession()&&s.recoveryVersion===version){s.recoveryState='unavailable';s.message='Referral recovery storage could not be checked. Keep browser data and retry the check.';}
        return false;
      }finally{
        if(s.recoveryVersion===version && s.recoveryPromise===task){
          s.recoveryPromise=null;
          if(!c.sameSession())s.recoveryState='unchecked';
          if(c.sameSession())try{SYNC.bump();}catch(_e){}
        }
      }
    });
    s.recoveryPromise=task;return task;
  }
  function watchSession(){watchingSession=true;return inspectPending();}
  function redraw(c){
    if(!c?.sameSession()||APPX.view!=='cccdesk')return;
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()){SYNC.pendingRemote=true;return;}
    render();
  }
  async function load(){
    const c=context();if(!c||c.s.busy)return;const s=c.s;s.busy=true;s.message='Checking the online referral desk…';redraw(c);
    let markerRead=false;
    try{
      const row=await c.recovery.pending();if(!c.sameSession())return;
      s.pending=row;markerRead=true;s.recoveryState='ready';
      const r=await SYNC._json('api/workspace-flows',{method:'GET'});if(!c.sameSession())return;
      if(!r.ok||r.body?.ok!==true||!Array.isArray(r.body.desks)||!Array.isArray(r.body.referrals)||!Array.isArray(r.body.facilities)){s.data=null;s.message='The hosted referral workflow is not available. No referral was sent.';return;}
      s.data=r.body;s.message='Referral desk loaded from the server.';
    }catch(_e){if(c.sameSession()){if(!markerRead)s.recoveryState='unavailable';s.data=null;s.message='Unable to check referral access or recovery storage. No referral was sent.';}}
    finally{s.busy=false;redraw(c);if(c.sameSession())try{SYNC.bump();}catch(_e){}}
  }
  async function send(command,payload,form=null){
    const c=context();if(!c||c.s.busy||!c.s.data)return;const s=c.s;
    if(SYNC._scopeRefreshRequired){
      s.message='Refresh the current account scope before starting another referral action. Keep unfinished entries.';redraw(c);
      return {ok:false,code:'scope_unverified'};
    }
    // Never replace the only in-page copy of an uncertain action merely
    // because an evicted or temporarily inaccessible marker now reads empty.
    if(s.pending||s.memory||s.recoveryState!=='ready'){
      s.message='An earlier referral action or recovery check is unconfirmed. Check its receipt and keep this page and browser data; do not send another action.';
      redraw(c);try{SYNC.bump();}catch(_e){}
      return {ok:false,code:'recovery_pending'};
    }
    s.busy=true;
    const previousMemory=s.memory,previousForm=s.pendingForm;
    if(form && !s.pendingForm && !s.pending)s.pendingForm=form;
    s.memory={command,payload:JSON.parse(JSON.stringify(payload))};s.message='Submitting…';redraw(c);
    let confirmed=false;
    try{
      const result=await c.recovery.send(command,payload);if(!c.sameSession())return;
      const row=await c.recovery.pending();if(!c.sameSession())return;
      s.pending=row;s.recoveryState='ready';
      if(result.ok){confirmed=true;s.pendingForm=null;s.memory=null;s.message=result.duplicate?'The server confirmed the earlier action.':'The server confirmed the action.';}
      else if(result.code==='different_action'){s.pendingForm=previousForm;s.memory=previousMemory;s.message='A different action is still unconfirmed. Check its original receipt; do not start another action.';}
      else {
        if(result.code==='unconfirmed' && form && !s.pendingForm)s.pendingForm=form;
        s.message='The action is unconfirmed. Check its original receipt; a missing receipt does not prove it was not saved. Do not send it again.';
      }
      return result;
    }catch(_e){if(c.sameSession()){s.recoveryState='unavailable';s.message='Recovery storage failed. An action may have been sent; keep this page open and arrange authorized review.';}return {ok:false,code:'storage_error'};}
    finally{
      s.busy=false;redraw(c);if(c.sameSession())try{SYNC.bump();}catch(_e){}
      if(confirmed&&c.sameSession()){
        const message=s.message;
        await load();
        if(c.sameSession()){s.message=s.data?`${message} Referral desk refreshed.`:`${message} Refresh is unavailable.`;redraw(c);}
      }
    }
  }
  async function check(){
    const c=context();if(!c||c.s.busy)return;const s=c.s;s.busy=true;redraw(c);let confirmed=false;
    try{const r=await c.recovery.check();if(!c.sameSession())return;const row=await c.recovery.pending();
      if(!c.sameSession())return;
      s.pending=row;s.recoveryState='ready';
      if(r.ok&&r.found){
        if(s.pendingForm?.isConnected!==false && s.pendingForm?.dataset)s.pendingForm.dataset.actionConfirmed='true';
        confirmed=true;s.pendingForm=null;s.memory=null;s.message='The server confirmed the earlier action.';
      }
      else if(r.ok&&r.pending)s.message='No matching receipt is available. The action may already have been saved; keep this page and browser data and arrange authorized review. Do not resend it.';
      else if(r.ok)s.message='No pending action is recorded on this browser.';
      else s.message='The action remains unconfirmed. Do not submit a different request.';
    }catch(_e){if(c.sameSession()){s.recoveryState='unavailable';s.message='The action remains unconfirmed. Recovery storage could not be checked.';}}
    finally{
      s.busy=false;redraw(c);if(c.sameSession())try{SYNC.bump();}catch(_e){}
      if(confirmed&&c.sameSession()){
        const message=s.message;await load();
        if(c.sameSession()){s.message=s.data?`${message} Referral desk refreshed.`:`${message} Refresh is unavailable.`;redraw(c);}
      }
    }
  }
  async function cancelPending(){
    const c=context();if(!c||c.s.busy)return;const s=c.s;s.busy=true;redraw(c);
    try{const r=await c.recovery.cancelPending();if(!c.sameSession())return;const row=await c.recovery.pending();if(!c.sameSession())return;
      s.pending=row;s.recoveryState='ready';
      if(r.ok)s.message='No pending action is recorded on this browser.';
      else s.message='Cancellation cannot establish whether the action was saved before a restore. Keep the marker and arrange authorized review.';
    }catch(_e){if(c.sameSession()){s.recoveryState='unavailable';s.message='Cancellation is unconfirmed. Keep the recovery marker and check again.';}}
    finally{s.busy=false;redraw(c);if(c.sameSession())try{SYNC.bump();}catch(_e){}}
  }
  async function search(query,offset=0){
    const c=context();if(!c||c.s.busy||!c.s.data)return;const s=c.s;s.busy=true;
    try{const r=await SYNC._json('api/workspace-flows/patients?q='+encodeURIComponent(query)+'&offset='+offset,{method:'GET'});if(!c.sameSession())return;
      if(!r.ok||r.body?.ok!==true||!Array.isArray(r.body.patients)){s.message=r.body?.error||'Patient search is unavailable.';return;}
      s.patients=r.body.patients;s.query=query;s.next=r.body.nextOffset;s.message='Search results loaded.';
    }catch(_e){if(c.sameSession())s.message='Patient search failed.';}finally{s.busy=false;redraw(c);}
  }
  function modal(title,form,body){openModal({title,allowDraft:false,body:`<form id="hosted-${form}" data-form="${form}">${body}</form>`,footer:`<button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button><button type="submit" form="hosted-${form}" class="btn btn-primary">Continue</button>`});}
  function page(user){
    const s=current(),refresh=`<button type="button" class="btn btn-sm btn-ghost" data-act="hosted-referrals-load" ${s?.busy?'disabled':''}>Check online referral desk</button>`;
    const notice=s?.pending||s?.memory?`<div class="alert warn">An action is unconfirmed. Check its original receipt. A missing receipt does not prove it was never saved; do not send it again. Keep this page and browser data and arrange authorized review. The browser marker contains a fingerprint, not the action details. <button type="button" class="btn btn-xs btn-primary" data-act="hosted-referrals-check" ${s.busy?'disabled':''}>Check receipt</button></div>`:'';
    if(!s?.data)return pageHead('CCC / PSC & Hospital Clinician Referral Desk','Connect to the online referral desk to check your access.',refresh)+notice+card('Online referral desk',`<p>Select “Check online referral desk” to load the current permissions and referrals. Existing records are retained.</p>${s?.message?`<p role="status">${esc(s.message)}</p>`:''}`);
    const desks=s.data.desks.map(d=>`<tr><td>${esc(d.name||d.id)}</td><td>${esc(d.facilityName||'Not assigned')}</td><td>${d.permittedBy?'Permitted':'Awaiting permission'}</td><td>${d.authorizedBy?(d.currentlyAuthorized?'Authorised':'Suspended — review grant'):'Awaiting authorisation'}</td><td>${user.roleId==='mcm'&&!d.permittedBy?`<button type="button" data-act="hosted-desk-permit" data-id="${esc(d.id)}">Choose facility and permit</button>`:user.roleId==='countyadmin'&&d.permittedBy&&!d.authorizedBy?`<button type="button" data-act="hosted-desk-authorize" data-id="${esc(d.id)}">Review authorisation</button>`:''}${(['mcm','countyadmin'].includes(user.roleId)&&(user.roleId==='mcm'?d.permittedBy:d.authorizedBy))?` <button type="button" data-act="hosted-desk-command" data-command="desk.revoke" data-id="${esc(d.id)}">Revoke</button>`:''}</td></tr>`).join('');
    const rows=s.data.referrals.map(r=>{
      const canFeedback=['mcm','ccc.clinician'].includes(user.roleId);
      const feedback=Array.isArray(r.feedback)?r.feedback.map(f=>`<li><b>${esc(f.roleId||'Staff')}</b> · ${esc(f.at)}: ${esc(f.text)}</li>`).join(''):'';
      return `<tr><td>${esc(r.patientId)}</td><td>${esc(r.facility)}</td><td>${esc(r.status)}</td><td>${esc(r.notes||'')}${feedback?`<ul>${feedback}</ul>`:''}</td><td>${user.roleId==='mcm'&&r.status==='submitted'?`<button type="button" data-act="hosted-referral-approve" data-id="${esc(r.id)}">Approve</button>`:''}${canFeedback?` <button type="button" data-act="hosted-referral-feedback" data-id="${esc(r.id)}">Add feedback</button>`:''}</td></tr>`;
    }).join('');
    const patients=s.patients.map(p=>`<tr><td>${esc(p.name||'')}</td><td>${esc(p.code||p.id)}</td><td>${esc(p.areaId||'')}</td><td>${user.roleId==='ccc.clinician'?`<button type="button" data-act="hosted-referral-new" data-id="${esc(p.id)}">Select</button>`:''}</td></tr>`).join('');
    const searchForm=['ccc.clinician','mcm'].includes(user.roleId)?card('Find patient',`<form data-form="hosted-referral-search"><label>Find patient by name, code or ID <input class="input" name="query" minlength="3" maxlength="100" required></label><button type="submit">Search</button></form><table><tbody>${patients}</tbody></table>${s.next!==null?'<button type="button" data-act="hosted-referrals-next">Next results</button>':''}`):'';
    const noDesks=['mcm','countyadmin','ccc.clinician'].includes(user.roleId)&&!s.data.desks.length?'<p>No confirmed active clinician accounts are available in your scope. An administrator must establish the appropriate account before a desk can be granted.</p>':'';
    const awaiting=Array.isArray(s.data.awaitingClinicians)?s.data.awaitingClinicians:[];
    const awaitingNotice=awaiting.length?`<p>Seats awaiting account confirmation or activation (not granted referral access):</p><ul>${awaiting.map(a=>`<li>${esc(a.name||a.id)} · ${esc(a.countyId)} · ${esc(a.status)}</li>`).join('')}</ul>`:'';
    const noFacilities=user.roleId==='mcm'&&!s.data.facilities.length?'<p>No active verified facilities are available in your scope. Review the existing facility directory before granting a desk.</p>':'';
    const noReferrals=!s.data.referrals.length?'<p>No referrals are available to this account in the new online workflow.</p>':'';
    const legacy=Array.isArray(s.data.legacyReferrals)?s.data.legacyReferrals:[];
    const legacyRows=legacy.map(r=>{
      const needs=Array.isArray(r.needs)?r.needs.map(n=>`<li>${esc(n)}</li>`).join(''):'';
      const feedback=Array.isArray(r.feedbackThread)?r.feedbackThread.map(f=>`<li>${esc(f.by||'Staff')} · ${esc(f.role||'')} · ${esc(f.at||'')}: ${esc(f.msg||'')}</li>`).join(''):'';
      return `<tr><td>${esc(r.patientId)}</td><td>${esc(r.facilityName||'Not recorded')}</td><td>${esc(r.referralDate||'Not recorded')}</td><td>${esc(r.status||'Not recorded')}</td><td>${esc(r.clinicalNotes||'')}<br>${esc(r.masterReportSummary||'')}<details><summary>Recorded legacy details</summary><p>Initials: ${esc(r.patientInitials||'Not recorded')} · CCC number: ${esc(r.cccNumber||'Not recorded')} · National ID: ${esc(r.nationalId||'Not recorded')} · Phone: ${esc(r.phone||'Not recorded')} · BMI: ${esc(r.bmiAtReferral??'Not recorded')}</p><p>Referred by: ${esc(r.referredByClinician||'Not recorded')} (${esc(r.referredByUsername||'No username')}) · Programme code: ${esc(r.lomamoCode||'Not recorded')}</p>${needs?`<p>Recorded needs</p><ul>${needs}</ul>`:''}${feedback?`<p>Recorded feedback</p><ul>${feedback}</ul>`:''}</details></td><td>${r.reviewedLink?`<button type="button" data-act="hosted-legacy-unlink" data-id="${esc(r.id)}">Remove reviewed link</button>`:''}</td></tr>`;
    }).join('');
    const candidates=Array.isArray(s.data.legacyCandidates)?s.data.legacyCandidates:[];
    const candidateRows=candidates.map(r=>`<tr><td>${esc(r.id)}</td><td>${esc(r.patientInitials||'Not recorded')}</td><td>${esc(r.facilityName||'Not recorded')}</td><td>${esc(r.areaId)}</td><td><details><summary>Recorded referral details</summary><p>CCC number: ${esc(r.cccNumber||'Not recorded')} · National ID: ${esc(r.nationalId||'Not recorded')} · Phone: ${esc(r.phone||'Not recorded')} · Programme code: ${esc(r.lomamoCode||'Not recorded')} · BMI: ${esc(r.bmiAtReferral??'Not recorded')}</p><p>Date: ${esc(r.referralDate||'Not recorded')} · Status: ${esc(r.status||'Not recorded')} · Referred by: ${esc(r.referredByClinician||'Not recorded')} (${esc(r.referredByUsername||'No username')})</p><p>${esc(r.clinicalNotes||'')}</p><p>${esc(r.masterReportSummary||'')}</p>${Array.isArray(r.needs)?`<ul>${r.needs.map(n=>`<li>${esc(n)}</li>`).join('')}</ul>`:''}${Array.isArray(r.feedbackThread)?`<ul>${r.feedbackThread.map(f=>`<li>${esc(f.by||'Staff')} · ${esc(f.role||'')} · ${esc(f.at||'')}: ${esc(f.msg||'')}</li>`).join('')}</ul>`:''}</details><button type="button" data-act="hosted-legacy-link" data-id="${esc(r.id)}">Review patient link</button></td></tr>`).join('');
    const stale=Array.isArray(s.data.legacyStaleLinks)?s.data.legacyStaleLinks:[];
    const staleRows=stale.map(r=>`<li>${esc(r.id)} · source or patient changed <button type="button" data-act="hosted-legacy-unlink" data-id="${esc(r.id)}">Remove reviewed link</button></li>`).join('');
    const legacyCard=user.roleId==='mcm'?card('Retained referrals · read only',`<p>Only records with an unambiguous patient and matching current county and area appear here. They have not been converted into new workflow approvals. ${Number.isSafeInteger(s.data.legacyNeedsReview)&&s.data.legacyNeedsReview>0?`${num(s.data.legacyNeedsReview)} record(s) need patient-link review.`:''}</p>${legacy.length?`<table><thead><tr><th>Patient</th><th>Facility</th><th>Date</th><th>Stored status</th><th>Recorded notes and summary</th><th>Link</th></tr></thead><tbody>${legacyRows}</tbody></table>`:'<p>No linked retained referrals are available in this view.</p>'}${candidates.length?`<p>Search for the patient below, then review the matching county and area before linking. This does not approve the referral.</p><table><thead><tr><th>Reference</th><th>Recorded initials</th><th>Facility</th><th>Area</th><th>Review</th></tr></thead><tbody>${candidateRows}</tbody></table>`:''}${staleRows?`<p>Reviewed links needing attention:</p><ul>${staleRows}</ul>`:''}`):'';
    return pageHead('CCC / PSC referral workflow','MCM permission, county authorisation and MCM review.',refresh)+notice+(s.message?`<p role="status">${esc(s.message)}</p>`:'')+card('Desk authorisation',`<p class="small">Directory status does not itself confirm a facility agreement. Grants must be explicitly reviewed.</p>${noDesks}${awaitingNotice}${noFacilities}<table><thead><tr><th>Clinician</th><th>Facility</th><th>MCM</th><th>County administrator</th><th>Action</th></tr></thead><tbody>${desks}</tbody></table>`)+card('Referrals',`${noReferrals}<table><thead><tr><th>Patient</th><th>Facility</th><th>Status</th><th>Notes and feedback</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table>`)+legacyCard+searchForm;
  }
  return {current,load,send,check,cancelPending,search,modal,page,hasUnconfirmed,watchSession,inspectPending,recoveryStatus};
})();
Object.assign(ACTIONS,{
  'hosted-referrals-load':()=>HOSTED_REFERRALS.load(),
  'hosted-referrals-check':()=>HOSTED_REFERRALS.check(),
  'sync-check-referral-recovery':async()=>{
    const context=SYNC.readContext();await HOSTED_REFERRALS.check();
    if(!SYNC.sameReadContext(context))return;
    const status=HOSTED_REFERRALS.recoveryStatus();
    toast('Referral recovery',status?.message||'The recovery check is unavailable.',status?.state==='ready'&&!status.pending?'ok':'warn');
    SYNC.bump();
  },
  'hosted-referrals-cancel':()=>HOSTED_REFERRALS.cancelPending(),
  // Old cached controls may still invoke this action; it only checks a receipt.
  'hosted-referrals-retry':()=>HOSTED_REFERRALS.check(),
  'hosted-referrals-next':()=>{const s=HOSTED_REFERRALS.current();if(s&&s.next!==null)return HOSTED_REFERRALS.search(s.query,s.next);},
  'hosted-desk-command':d=>{if(d.command==='desk.revoke')return HOSTED_REFERRALS.send(d.command,{id:String(d.id||'')});},
  'hosted-desk-permit':d=>{
    const s=HOSTED_REFERRALS.current(),desk=s?.data?.desks.find(x=>x.id===d.id);
    if(AUTH.user?.roleId!=='mcm'||!desk||desk.permittedBy)return;
    const facilities=s.data.facilities.filter(f=>f.countyId===desk.countyId);
    HOSTED_REFERRALS.modal('Permit referral desk','hosted-desk-permit',`<p>Choose the clinician's facility. Directory status alone does not establish an agreement.</p><input type="hidden" name="id" value="${esc(desk.id)}"><label>Facility <select class="input" name="facilityId" required><option value="">Choose a facility</option>${facilities.map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select></label><label><input type="checkbox" name="confirm" required> I have reviewed this facility and clinician association.</label>`);
  },
  'hosted-desk-authorize':d=>{
    const desk=HOSTED_REFERRALS.current()?.data?.desks.find(x=>x.id===d.id);
    if(AUTH.user?.roleId!=='countyadmin'||!desk?.permittedBy||desk.authorizedBy||!desk.facilityId)return;
    HOSTED_REFERRALS.modal('Authorise referral desk','hosted-desk-authorize',`<p>Review the MCM permission for ${esc(desk.name||desk.id)} at ${esc(desk.facilityName||'unknown facility')}.</p><input type="hidden" name="id" value="${esc(desk.id)}"><input type="hidden" name="facilityId" value="${esc(desk.facilityId)}"><label><input type="checkbox" name="confirm" required> I authorise this desk for the named facility.</label>`);
  },
  'hosted-referral-approve':d=>HOSTED_REFERRALS.send('referral.approve',{id:String(d.id||'')}),
  'hosted-legacy-link':d=>{
    const s=HOSTED_REFERRALS.current(),r=s?.data?.legacyCandidates?.find(x=>x.id===d.id);
    if(AUTH.user?.roleId!=='mcm'||!r)return;
    const patients=s.patients.filter(p=>p.countyId===r.countyId&&p.areaId===r.areaId);
    if(!patients.length)return toast('Search required','Search for the patient in the recorded county and area before reviewing this link.','warn');
    HOSTED_REFERRALS.modal('Review retained referral link','hosted-legacy-link',`<p>Reference ${esc(r.id)} · ${esc(r.patientInitials||'Initials not recorded')} · ${esc(r.facilityName||'Facility not recorded')} · ${esc(r.areaId)}</p><p>Linking does not approve the referral or change the original record.</p><input type="hidden" name="id" value="${esc(r.id)}"><input type="hidden" name="countyId" value="${esc(r.countyId)}"><input type="hidden" name="areaId" value="${esc(r.areaId)}"><input type="hidden" name="patientInitials" value="${esc(r.patientInitials)}"><input type="hidden" name="facilityName" value="${esc(r.facilityName)}"><input type="hidden" name="referralDate" value="${esc(r.referralDate)}"><input type="hidden" name="sourceDigest" value="${esc(r.sourceDigest)}"><label>Matching patient <select class="input" name="patientId" required><option value="">Choose patient</option>${patients.map(p=>`<option value="${esc(p.id)}">${esc(p.name||'')} · ${esc(p.code||p.id)}</option>`).join('')}</select></label><label><input type="checkbox" name="confirm" required> I reviewed the source and confirmed this exact patient.</label>`);
  },
  'hosted-legacy-unlink':d=>{
    const s=HOSTED_REFERRALS.current(),exists=s?.data?.legacyReferrals?.some(r=>r.id===d.id&&r.reviewedLink)||s?.data?.legacyStaleLinks?.some(r=>r.id===d.id);
    if(AUTH.user?.roleId!=='mcm'||!exists)return;
    HOSTED_REFERRALS.modal('Remove reviewed link','hosted-legacy-unlink',`<p>This removes the reviewed patient link for ${esc(d.id)} but does not delete or edit the retained referral.</p><input type="hidden" name="id" value="${esc(d.id)}"><label><input type="checkbox" name="confirm" required> I confirm removal of this reviewed link.</label>`);
  },
  'hosted-referral-feedback':d=>{
    const referral=HOSTED_REFERRALS.current()?.data?.referrals.find(r=>r.id===d.id);
    if(!referral||!['mcm','ccc.clinician'].includes(AUTH.user?.roleId))return;
    HOSTED_REFERRALS.modal('Referral feedback','hosted-referral-feedback',`<p>Referral for ${esc(referral.patientId)} at ${esc(referral.facility)}.</p><input type="hidden" name="id" value="${esc(referral.id)}"><label>Feedback <textarea class="input" name="text" maxlength="2000" required></textarea></label>`);
  },
  'hosted-referral-new':d=>{const s=HOSTED_REFERRALS.current(),p=s?.patients.find(x=>x.id===d.id),desk=s?.data?.desks.find(x=>x.id===AUTH.user?.id);if(!p||!desk?.facilityId)return;
    HOSTED_REFERRALS.modal('Submit referral','hosted-referral-submit',`<p>Patient: ${esc(p.name||p.id)}<br>Authorised facility: ${esc(desk.facilityName||'Unavailable')}</p><input type="hidden" name="patientId" value="${esc(p.id)}"><input type="hidden" name="facilityId" value="${esc(desk.facilityId)}"><label>Referral details <textarea class="input" name="notes" maxlength="5000" required></textarea></label>`);},
  'referral-seat-confirm':d=>openReferralSeatForm(d.id,false),
  'referral-seat-recover':d=>openReferralSeatForm(d.id,true)
});
function finishHostedReferralForm(submitted,result,title,success,unconfirmed){
  if(!submittedFormSameSession(submitted))return;
  if(!result?.ok)return toast('Action not confirmed',unconfirmed,'warn');
  if(!completeSubmittedForm(submitted))return;
  // The refreshed desk may have arrived while the submitted sheet was still
  // dirty, so redraw was deferred. Once that exact sheet is safely closed,
  // flush the deferred update only if no other unfinished form is present.
  if(typeof SYNC.flushPending==='function')SYNC.flushPending();
  toast(title,success,'ok');
}
async function hostedGrantSubmit(command,d,form){
  if(!form || !canSubmitUnconfirmedForm(form))return;
  if(d.get('confirm')!=='on')return toast('Review required','Confirm the named facility before continuing.','warn');
  const submitted=captureSubmittedForm(form);
  const result=await HOSTED_REFERRALS.send(command,{id:String(d.get('id')||''),facilityId:String(d.get('facilityId')||'')},form);
  finishHostedReferralForm(submitted,result,'Action confirmed','The server recorded the desk decision.','Check the receipt before attempting another decision.');
}
Object.assign(FORMS,{
  'hosted-desk-permit':(d,f)=>hostedGrantSubmit('desk.permit',d,f),
  'hosted-desk-authorize':(d,f)=>hostedGrantSubmit('desk.authorize',d,f),
  'hosted-referral-search':d=>HOSTED_REFERRALS.search(String(d.get('query')||'').trim()),
  'hosted-legacy-link':async (d,f)=>{
    if(!f || !canSubmitUnconfirmedForm(f))return;
    if(d.get('confirm')!=='on')return toast('Review required','Confirm the patient link before continuing.','warn');
    const submitted=captureSubmittedForm(f);
    const payload={id:String(d.get('id')||''),patientId:String(d.get('patientId')||''),countyId:String(d.get('countyId')||''),areaId:String(d.get('areaId')||''),patientInitials:String(d.get('patientInitials')||''),facilityName:String(d.get('facilityName')||''),referralDate:String(d.get('referralDate')||''),sourceDigest:String(d.get('sourceDigest')||''),confirm:true};
    const result=await HOSTED_REFERRALS.send('referral.legacy_link',payload,f);
    finishHostedReferralForm(submitted,result,'Link confirmed','The reviewed link was saved; the original record was not changed.','Check the receipt before attempting another action.');
  },
  'hosted-legacy-unlink':async (d,f)=>{
    if(!f || !canSubmitUnconfirmedForm(f))return;
    if(d.get('confirm')!=='on')return toast('Review required','Confirm removal before continuing.','warn');
    const submitted=captureSubmittedForm(f);
    const result=await HOSTED_REFERRALS.send('referral.legacy_unlink',{id:String(d.get('id')||''),confirm:true},f);
    finishHostedReferralForm(submitted,result,'Link removed','The retained referral was not changed.','Check the receipt before attempting another action.');
  },
  'hosted-referral-feedback':async (d,f)=>{
    if(!f || !canSubmitUnconfirmedForm(f))return;
    const submitted=captureSubmittedForm(f);
    const result=await HOSTED_REFERRALS.send('referral.feedback',{id:String(d.get('id')||''),text:String(d.get('text')||'')},f);
    finishHostedReferralForm(submitted,result,'Feedback confirmed','The server saved the feedback.','Keep the original details and check the receipt before submitting another request.');
  },
  'hosted-referral-submit':async (d,f)=>{
    if(!f || !canSubmitUnconfirmedForm(f))return;
    const submitted=captureSubmittedForm(f);
    const result=await HOSTED_REFERRALS.send('referral.submit',{patientId:String(d.get('patientId')||''),facilityId:String(d.get('facilityId')||''),notes:String(d.get('notes')||'')},f);
    finishHostedReferralForm(submitted,result,'Referral confirmed','The server saved this referral for MCM review.','Keep the original details and check the receipt before submitting another request.');
  }
});

/* A Chief may confirm only an existing placeholder seat. This does not create
   a facility grant, replace a credential or save a password in a draft. */
let referralSeatBusy=false;
function openReferralSeatForm(id,recover){
  const actor=AUTH.user,real=typeof SILENT_OVERRIDE!=='undefined'&&SILENT_OVERRIDE.realActor()?SILENT_OVERRIDE.realActor():actor;
  const user=(DB.db?.users||[]).find(u=>u.id===id);
  const seat=user&&(OFFICIAL_ROSTER||[]).find(r=>r.username===user.username&&r.roleId==='ccc.clinician'&&r.unconfirmed);
  if(!actor||actor.roleId!=='chief'||real?.id!==actor.id||!SYNC.sessionToken||!seat||(!recover&&(!user.unconfirmed||user.status!=='unconfirmed')))return;
  openModal({title:recover?'Recover clinician credential':'Confirm clinician seat',allowDraft:false,
    body:`<form id="referral-seat-form" data-form="referral-seat"><input type="hidden" name="username" value="${esc(seat.username)}"><input type="hidden" name="mode" value="${recover?'recover':'confirm'}"><p>Seat: ${esc(seat.name)} · ${esc(seat.countyId)}</p>${recover?'<p>Only an unused, unexpired initial credential may be recovered, within 24 hours of issuance and with the same Chief password. No password is reset.</p>':`<p>Confirm the actual clinician identity before issuing an initial credential. This does not grant a referral desk; the MCM and county administrator must separately authorize a facility.</p><label>Confirmed clinician name <input class="input" name="name" minlength="3" maxlength="120" required></label><label><input type="checkbox" name="confirm" required> I have verified the named clinician for this seat.</label>`}<label>Chief private password <input class="input" type="password" name="password" autocomplete="current-password" required></label></form>`,
    footer:'<button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button><button type="submit" form="referral-seat-form" class="btn btn-primary">Continue</button>'});
}
Object.assign(FORMS,{
  'referral-seat':async (d,f)=>{
    if(referralSeatBusy||AUTH.user?.roleId!=='chief'||!SYNC.sessionToken || f && !canSubmitUnconfirmedForm(f))return;
    const recover=d.get('mode')==='recover',username=String(d.get('username')||''),password=String(d.get('password')||'');
    if(!password||(!recover&&d.get('confirm')!=='on'))return toast('Confirmation required','Complete the attestation and password.','warn');
    const submitted=captureSubmittedForm(f);
    const payload=recover?{username,password}:{username,password,name:String(d.get('name')||''),confirm:'CONFIRM CLINICIAN'};
    referralSeatBusy=true;
    try{
      const r=await SYNC._json(`api/admin/referral-seat/${recover?'recover':'confirm'}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      if(!submittedFormSameSession(submitted))return;
      const row=r.body?.issued;
      if(!r.ok||r.body?.ok!==true||row?.username!==username||typeof row.tempPassword!=='string'||!row.tempPassword||typeof row.expiresAt!=='string'){
        toast('Credential not confirmed',r.status>=500?'The request may have completed. Use Recover initial credential before attempting anything else.':(r.body?.error||'No credential was released.'),'warn');return;
      }
      const unchanged=submittedFormUnchanged(submitted);
      if(unchanged)closeModal(true);
      else if(f?.dataset)f.dataset.actionConfirmed='true';
      openModal({title:'Initial clinician credential',allowDraft:false,stack:true,body:`${unchanged?'':'<p>The earlier request was confirmed. Another sheet or edited form was left open underneath; review it before making another request.</p>'}<p>Give this credential privately to the verified clinician. It expires at ${esc(row.expiresAt)} and must be replaced on first sign-in. No referral desk has been granted.</p><dl class="dl"><dt>Clinician</dt><dd>${esc(row.name)}</dd><dt>Username</dt><dd>${esc(row.username)}</dd><dt>Temporary password</dt><dd class="mono">${esc(row.tempPassword)}</dd></dl><p>Refresh the account directory after preserving any pending work.</p>`,footer:'<button type="button" class="btn btn-primary" data-act="close-modal">Done</button>'});
    }catch(_e){if(submittedFormSameSession(submitted))toast('Credential not confirmed','The request may have completed. Use Recover initial credential before attempting anything else.','warn');}
    finally{referralSeatBusy=false;}
  }
});
