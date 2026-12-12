/* Office equipment loans. The server owns this ledger; it is separate from
   generic sync and library loans. An unknown command is retained in this page;
   only a matching server receipt can confirm it, never a replay after loss. */
const EQUIPMENT_LOANS_UI = (()=>{
  const roles=new Set(['chief','director','program.admin','program.assistant','countyadmin','assistant','caregiver','coordinator','chw','mcm','nurse','liaison','homestay','finance','procurement','hr','welfare','vehicle','depthead','me','mediahead','pr','it','auditor']);
  const stores=new Map();
  let activeKey=null;
  const eligible=u=>!!u && roles.has(u.roleId) && ['kisumu','homabay'].includes(u.countyId);
  const principal=u=>u && JSON.stringify([u.id,u.username||'']);
  const scopeOf=u=>u && JSON.stringify([u.roleId,u.countyId,u.areaId,u.areaIds||[],u.permOverrides||null,u.status,u.active,u.unconfirmed,
    SYNC._acting?.id,SYNC._acting?.username,AUTH.online,SYNC._openingLoginToken||null,Boolean(SYNC._scopeRefreshRequired)]);
  const sameScope=(key,token,scope,session,user)=>principal(AUTH.user)===key && SYNC.sessionToken===token &&
    scopeOf(AUTH.user)===scope && AUTH.session===session && AUTH.user===user;
  // Only an already uncertain action can use the receipt-only exception when
  // the refresh flag changed; no different account, scope or session may do so.
  const receiptOwnerMatches=(owner,uncertain)=>Boolean(owner && (sameScope(owner.key,owner.token,owner.scope,owner.session,owner.user) ||
    (uncertain && SYNC._scopeRefreshRequired && SYNC.sameReceiptContext(owner.context))));
  const hasUnconfirmed=()=>Array.from(stores.values()).some(s=>s.busy || s.pending);
  function current(){
    const u=AUTH.user, key=eligible(u)?principal(u):null;
    if(activeKey && activeKey!==key && stores.has(activeKey))stores.get(activeKey).data=null;
    activeKey=key;
    if(!key)return null;
    if(!stores.has(key))stores.set(key,{token:null,scope:null,session:null,user:null,data:null,pending:null,pendingOwner:null,uncertain:false,busy:false,message:'',lastOutcome:''});
    const s=stores.get(key),token=SYNC.sessionToken,session=AUTH.session;
    const scope=scopeOf(u);
    if(s.token!==token || s.scope!==scope || s.session!==session || s.user!==u){
      s.token=token;s.scope=scope;s.session=session;s.user=u;s.data=null;
      s.message=s.pending?'An earlier action remains unconfirmed in its original session or scope. Keep this page open and arrange authorized review; it cannot be replayed here.':'';
    }
    return s;
  }
  function id(){
    const c=globalThis.crypto;
    if(!c || typeof c.getRandomValues!=='function')throw new Error('A secure request identifier is unavailable in this browser.');
    return Array.from(c.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  }
  function refreshView(key,token,scope=scopeOf(AUTH.user),session=AUTH.session,user=AUTH.user){
    if(!sameScope(key,token,scope,session,user) || APPX.view!=='equipmentloans')return;
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()){SYNC.pendingRemote=true;return;}
    render();
  }
  async function load(){
    const s=current(), key=principal(AUTH.user), token=SYNC.sessionToken, scope=scopeOf(AUTH.user), session=AUTH.session,user=AUTH.user;
    if(!s || s.busy)return;
    if(!token){s.data=null;s.message='Sign in online to load office equipment loans.';refreshView(key,token,scope,session,user);return;}
    s.busy=true;s.message='Loading the latest loan ledger…';refreshView(key,token,scope,session,user);
    try{
      const r=await SYNC._json('api/equipment-loans',{method:'GET'});
      if(!sameScope(key,token,scope,session,user))return;
      if(!r.ok || !r.body || !Array.isArray(r.body.assets) || !Array.isArray(r.body.loans) || !Array.isArray(r.body.approverCounties)){
        s.data=null;s.message=(r.body && r.body.error)||'Unable to load the equipment ledger.';return;
      }
      s.data=r.body;s.message='Loan ledger loaded from the server.';
    }catch(_e){if(sameScope(key,token,scope,session,user)){s.data=null;s.message='Could not load the online loan ledger.';}}
    finally{s.busy=false;refreshView(key,token,scope,session,user);}
  }
  async function send(command,payload){
    const s=current();if(!s || s.busy || !SYNC.sessionToken)return;
    if(SYNC._scopeRefreshRequired){s.message='Refresh the current account scope before starting another action. Keep unfinished entries.';refreshView(principal(AUTH.user),SYNC.sessionToken);return;}
    if(s.pending){s.message='An earlier action is unconfirmed. Retry that exact action before starting another.';refreshView(principal(AUTH.user),SYNC.sessionToken);return;}
    let requestId;try{requestId=id();}catch(e){s.message=e.message;refreshView(principal(AUTH.user),SYNC.sessionToken);return;}
    // Snapshot before sending so an exact retry cannot pick up changed inputs.
    // A potentially applied command may not be replayed in another session or scope.
    s.pending={command,payload:JSON.parse(JSON.stringify(payload)),requestId};
    s.pendingOwner={key:principal(AUTH.user),token:SYNC.sessionToken,scope:scopeOf(AUTH.user),session:AUTH.session,user:AUTH.user,context:SYNC.readContext()};s.lastOutcome='';
    try{SYNC.bump();}catch(_e){}
    await retry();
  }
  async function retry(){
    const s=current(),key=principal(AUTH.user),token=SYNC.sessionToken,scope=scopeOf(AUTH.user),session=AUTH.session,user=AUTH.user;
    if(!s || !s.pending || s.busy || !token)return;
    const owner=s.pendingOwner,wasUncertain=s.uncertain;
    if(!receiptOwnerMatches(owner,wasUncertain)){
      s.message='An earlier action remains unconfirmed in its original session or scope. Keep this page open and arrange authorized review; it cannot be replayed here.';
      refreshView(key,token,scope,session,user);return;
    }
    // A sign-out or account switch while the request is in flight must not
    // turn a potentially committed action into a fresh action later.
    s.uncertain=true;s.busy=true;s.message=wasUncertain?'Checking the original receipt…':'Sending the action…';refreshView(key,token,scope,session,user);
    try{
      // The separate read-only route is deliberate: an older server cannot
      // ignore a new flag and accidentally apply an ambiguous retry.
      const r=await SYNC._json(wasUncertain?'api/equipment-loans/receipt':'api/equipment-loans',
        {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(s.pending)});
      if(!sameScope(key,token,scope,session,user))return;
      const ack=r?.body;
      const confirmed=Boolean(r?.ok && ack?.ok===true && ack.requestId===s.pending.requestId && (
        (ack.duplicate===true && ack.refreshRequired===true) ||
        (!wasUncertain && (ack.duplicate===undefined || ack.duplicate===false) && ack.record &&
          typeof ack.record==='object' && !Array.isArray(ack.record) && Number.isSafeInteger(ack.rev) && ack.rev>0)));
      if(confirmed){
        if(wasUncertain && s.pendingForm?.isConnected!==false && s.pendingForm?.dataset)s.pendingForm.dataset.actionConfirmed='true';
        s.pendingForm=null;s.pending=null;s.pendingOwner=null;s.uncertain=false;s.lastOutcome='confirmed';s.data=null;s.message=ack.duplicate?'The server recognized the earlier action.':'The server confirmed the action.';
      }else if(!wasUncertain && Number.isInteger(r?.status) && r.status>=400 && r.status<500 && r.status!==408 && r.status!==429 &&
        ack?.ok===false && new Set(['staff_required','account_identity_required','request_id_required','unknown_command',
          'chief_required','custodian_required','asset_scope_denied','request_owner_required','request_id_conflict',
          'invalid_approver','confirmation_required','already_appointed','not_appointed','physical_count_required',
          'already_registered','inventory_item_missing','version_conflict','invalid_count','invalid_request','unavailable',
          'separation_required','invalid_transition']).has(ack.code)){
        s.pendingForm=null;s.pending=null;s.pendingOwner=null;s.uncertain=false;s.lastOutcome='refused';s.data=null;s.message=ack.error||'The server refused the action. Refresh before trying again.';
      }else{
        s.uncertain=true;s.lastOutcome='unknown';s.data=null;s.message='The outcome is unconfirmed. Check the original receipt or arrange authorized review; no automatic replay is safe. Keep this page open.';
      }
    }catch(_e){
      s.uncertain=true;s.lastOutcome='unknown';
      if(sameScope(key,token,scope,session,user)){s.data=null;s.message='The outcome is unconfirmed. Check the original receipt or arrange authorized review; no automatic replay is safe. Keep this page open.';}
    }finally{s.busy=false;refreshView(key,token,scope,session,user);if(sameScope(key,token,scope,session,user))try{SYNC.bump();}catch(_e){}}
    if(s.lastOutcome==='confirmed' && sameScope(key,token,scope,session,user)){
      const confirmed=s.message;
      await load();
      if(sameScope(key,token,scope,session,user)){
        s.message=s.data?`${confirmed} Loan ledger refreshed.`:`${confirmed} ${s.message}`;
        refreshView(key,token,scope,session,user);
      }
    }
  }
  function renderPage(user){
    if(!eligible(user))return deniedPanel('office equipment loans');
    const s=current(), data=s.data, approver=!!(data && data.approverCounties.includes(user.countyId));
    const busy=s.busy||!!s.pending;
    const notice=`<div class="alert info" role="status"><div><b>Online office equipment loans</b><span class="small">This is a separate ledger from the equipment register and library. An appointed custodian records the physical count. Do not include patient or confidential information in the purpose. Unconfirmed actions are held only in this open page; do not reload or close it while an outcome is unconfirmed. A missing receipt does not prove the action was not saved.</span></div></div>`;
    const owner=s.pendingOwner, canRetry=receiptOwnerMatches(owner,s.uncertain);
    const status=`${s.message?`<div class="alert ${s.pending?'warn':'info'}" role="status">${esc(s.message)}</div>`:''}${s.pending&&canRetry?`<button type="button" class="btn btn-sm btn-primary" data-act="equipment-loans-retry" ${s.busy?'disabled':''}>Check original receipt</button>`:''}`;
    const refresh=`<button type="button" class="btn btn-sm btn-ghost" data-act="equipment-loans-refresh" ${s.busy?'disabled':''}>${s.busy?'Working…':'Refresh loan ledger'}</button>`;
    if(!data)return pageHead('Office equipment loans','Request and track office items.',refresh)+notice+status;
    const items=data.assets.map(a=>`<tr><td>${esc(a.name)}</td><td>${esc(countyName(a.countyId))}</td><td>${num(a.count)}</td><td>${num(a.available)}</td><td>${a.countyId===user.countyId && a.available>0?`<button type="button" class="btn btn-xs btn-primary" data-act="equipment-loans-request" data-id="${esc(a.id)}" ${busy?'disabled':''}>Request</button>`:''} ${approver && a.countyId===user.countyId?`<button type="button" class="btn btn-xs btn-ghost" data-act="equipment-loans-recount" data-id="${esc(a.id)}" ${busy?'disabled':''}>Recount</button>`:''}</td></tr>`).join('');
    const loans=data.loans.map(l=>{
      const a=data.assets.find(x=>x.id===l.assetId), own=l.requestedBy===user.id, can=approver && l.countyId===user.countyId && !own;
      const buttons=[];
      if(own && ['requested','approved'].includes(l.status))buttons.push(['cancel','Cancel']);
      if(can && l.status==='requested')buttons.push(['approve','Approve'],['decline','Decline']);
      if(can && l.status==='approved')buttons.push(['issue','Record issue']);
      if(can && l.status==='issued')buttons.push(['return','Record return']);
      return `<tr><td>${esc(a?.name||'Item unavailable')}</td><td>${esc(userName(l.requestedBy))}</td><td>${num(l.quantity)}</td><td>${esc(l.status)}</td><td>${esc(l.dueDate)}</td><td>${esc(l.purpose)}</td><td>${buttons.map(([cmd,label])=>`<button type="button" class="btn btn-xs btn-ghost" data-act="equipment-loans-transition" data-cmd="${cmd}" data-id="${esc(l.id)}" ${busy?'disabled':''}>${label}</button>`).join(' ')}</td></tr>`;
    }).join('');
    const admin=user.roleId==='chief'?`<button class="btn btn-sm btn-ghost" type="button" data-act="equipment-loans-appoint" ${busy?'disabled':''}>Manage custodians</button>`:'';
    const register=approver?`<button class="btn btn-sm btn-primary" type="button" data-act="equipment-loans-register" ${busy?'disabled':''}>Register counted item</button>`:'';
    const custodians=(data.approvers||[]).filter(a=>a.active).map(a=>`${esc(userName(a.userId))} · ${esc(countyName(a.countyId))}`).join(', ');
    const custodianPanel=(user.roleId==='chief'||user.roleId==='countyadmin'||user.roleId==='mediahead'||approver)
      ? `<div class="note"><span><b>Appointed custodians visible to this account:</b> ${custodians||'None recorded.'}</span></div>` : '';
    return pageHead('Office equipment loans','Requests, approvals, issue and return.',refresh)+notice+status+`<div class="row" style="gap:8px;margin:12px 0">${admin}${register}</div>${custodianPanel}
      <section class="card"><div class="card-h"><h3>Counted items</h3></div><div class="card-b"><div style="overflow-x:auto"><table><thead><tr><th>Item</th><th>County</th><th>Count</th><th>Available</th><th>Action</th></tr></thead><tbody>${items||'<tr><td colspan="5">No counted items available.</td></tr>'}</tbody></table></div></div></section>
      <section class="card" style="margin-top:16px"><div class="card-h"><h3>Requests and loans</h3></div><div class="card-b"><div style="overflow-x:auto"><table><thead><tr><th>Item</th><th>Requester</th><th>Quantity</th><th>Status</th><th>Due date</th><th>Purpose</th><th>Action</th></tr></thead><tbody>${loans||'<tr><td colspan="7">No visible requests.</td></tr>'}</tbody></table></div></div></section>`;
  }
  function modal(title,form,body){
    openModal({title,allowDraft:false,body:`<form id="loan-form-${form}" data-form="${form}">${body}</form>`,footer:`<button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button><button type="submit" form="loan-form-${form}" class="btn btn-primary">Submit</button>`});
  }
  return {eligible,current,load,send,retry,renderPage,modal,hasUnconfirmed};
})();
function renderEquipmentLoans(user){return EQUIPMENT_LOANS_UI.renderPage(user);}
Object.assign(ACTIONS,{
  'equipment-loans-refresh':()=>EQUIPMENT_LOANS_UI.load(),
  'equipment-loans-retry':()=>EQUIPMENT_LOANS_UI.retry(),
  'equipment-loans-request':d=>{
    const s=EQUIPMENT_LOANS_UI.current(), a=s?.data?.assets.find(x=>x.id===d.id);
    if(!a || s.busy || s.pending || a.countyId!==AUTH.user.countyId || a.available<1)return;
    EQUIPMENT_LOANS_UI.modal('Request '+a.name,'equipment-loans-request',`<input type="hidden" name="assetId" value="${esc(a.id)}"><div class="field"><label>Quantity</label><input class="input" type="number" name="quantity" min="1" max="${Number(a.available)}" value="1" required></div><div class="field"><label>Return date</label><input class="input" type="date" name="dueDate" required></div><div class="field"><label>Purpose (no confidential information)</label><textarea class="input" name="purpose" maxlength="280" required></textarea></div>`);
  },
  'equipment-loans-register':()=>{
    const s=EQUIPMENT_LOANS_UI.current();if(!s?.data?.approverCounties.includes(AUTH.user.countyId)||s.busy||s.pending)return;
    EQUIPMENT_LOANS_UI.modal('Register counted equipment','equipment-loans-register',`<div class="field"><label>Item name</label><input class="input" name="name" maxlength="120" required></div><div class="field"><label>Physical opening count</label><input class="input" type="number" name="count" min="0" max="100000" required></div><label><input type="checkbox" name="confirm" required> I have physically counted these items</label>`);
  },
  'equipment-loans-recount':d=>{
    const s=EQUIPMENT_LOANS_UI.current(),a=s?.data?.assets.find(x=>x.id===d.id);
    if(!a||!s.data.approverCounties.includes(AUTH.user.countyId)||a.countyId!==AUTH.user.countyId||s.busy||s.pending)return;
    EQUIPMENT_LOANS_UI.modal('Recount '+a.name,'equipment-loans-recount',`<input type="hidden" name="assetId" value="${esc(a.id)}"><input type="hidden" name="version" value="${Number(a.version)}"><div class="field"><label>Physical count</label><input class="input" type="number" name="count" min="0" max="100000" required></div><label><input type="checkbox" name="confirm" required> I have physically counted these items</label>`);
  },
  'equipment-loans-appoint':()=>{
    const s=EQUIPMENT_LOANS_UI.current();if(AUTH.user?.roleId!=='chief'||!s?.data||s.busy||s.pending)return;
    const users=(DB.db.users||[]).filter(u=>u && ['kisumu','homabay'].includes(u.countyId) && u.status==='active' && u.active!==false);
    EQUIPMENT_LOANS_UI.modal('Manage equipment custodians','equipment-loans-appoint',`<div class="field"><label>Account</label><select class="input" name="userId" required><option value="">Choose an account</option>${users.map(u=>`<option value="${esc(u.id)}">${esc(u.name)} · ${esc(countyName(u.countyId))}</option>`).join('')}</select></div><div class="field"><label>County</label><select class="input" name="countyId"><option value="kisumu">Kisumu</option><option value="homabay">Homa Bay</option></select></div><div class="field"><label>Action</label><select class="input" name="command"><option value="appoint">Appoint</option><option value="revoke">Revoke</option></select></div><label><input type="checkbox" name="confirm" required> I confirm this custodian decision</label>`);
  },
  'equipment-loans-transition':d=>{
    const s=EQUIPMENT_LOANS_UI.current(),l=s?.data?.loans.find(x=>x.id===d.id);
    if(!l||s.busy||s.pending||!['approve','decline','issue','return','cancel'].includes(d.cmd))return;
    EQUIPMENT_LOANS_UI.modal('Confirm '+d.cmd,'equipment-loans-transition',`<p>Confirm this action for the selected equipment request. The server checks current authorization and record version.</p><input type="hidden" name="command" value="${esc(d.cmd)}"><input type="hidden" name="loanId" value="${esc(l.id)}"><input type="hidden" name="version" value="${Number(l.version)}">`);
  }
});
function equipmentLoanSubmit(command,payload,form){
  const s=EQUIPMENT_LOANS_UI.current();
  if(!form || !canSubmitUnconfirmedForm(form))return;
  if(!s || s.busy || s.pending || !SYNC.sessionToken){toast('Not sent','Sign in online and resolve any unconfirmed action first.','warn');return;}
  const submitted=captureSubmittedForm(form);
  const task=EQUIPMENT_LOANS_UI.send(command,payload);
  if(!s.pending){toast('Not sent',s.message||'The request could not be prepared.','warn');return task;}
  s.pendingForm=form;
  return task.then(()=>{
    if(!submittedFormSameSession(submitted))return;
    if(s.lastOutcome==='refused'){toast('Not saved',s.message,'warn');return;}
    if(s.lastOutcome!=='confirmed'){
      toast('Action not confirmed','Keep this page open and check the original receipt. Do not submit a new request.','warn');return;
    }
    completeSubmittedForm(submitted);
  });
}
const equipmentLoanNumber=v=>String(v??'').trim()===''?NaN:Number(v);
Object.assign(FORMS,{
  'equipment-loans-request':(d,f)=>equipmentLoanSubmit('request',{assetId:String(d.get('assetId')||''),quantity:equipmentLoanNumber(d.get('quantity')),purpose:String(d.get('purpose')||''),dueDate:String(d.get('dueDate')||'')},f),
  'equipment-loans-register':(d,f)=>equipmentLoanSubmit('register',{countyId:AUTH.user.countyId,name:String(d.get('name')||''),count:equipmentLoanNumber(d.get('count')),confirmPhysicalCount:d.get('confirm')==='on'},f),
  'equipment-loans-recount':(d,f)=>equipmentLoanSubmit('recount',{assetId:String(d.get('assetId')||''),version:equipmentLoanNumber(d.get('version')),count:equipmentLoanNumber(d.get('count')),confirmPhysicalCount:d.get('confirm')==='on'},f),
  'equipment-loans-appoint':(d,f)=>{const command=String(d.get('command')||'');if(!['appoint','revoke'].includes(command))return;return equipmentLoanSubmit(command,{userId:String(d.get('userId')||''),countyId:String(d.get('countyId')||''),...(command==='appoint'?{confirmCustodian:d.get('confirm')==='on'}:{})},f);},
  'equipment-loans-transition':(d,f)=>{const command=String(d.get('command')||'');if(!['approve','decline','issue','return','cancel'].includes(command))return;return equipmentLoanSubmit(command,{loanId:String(d.get('loanId')||''),version:equipmentLoanNumber(d.get('version'))},f);}
});
