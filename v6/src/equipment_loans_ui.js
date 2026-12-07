/* Office equipment loans. The server owns this ledger; it is separate from
   generic sync and library loans. A failed/unknown command can be retried with
   the same request ID while this page remains open. */
const EQUIPMENT_LOANS_UI = (()=>{
  const roles=new Set(['chief','director','program.admin','program.assistant','countyadmin','assistant','caregiver','coordinator','chw','mcm','nurse','liaison','homestay','finance','procurement','hr','welfare','vehicle','depthead','me','mediahead','pr','it','auditor']);
  const stores=new Map();
  let activeKey=null,formSequence=0;
  const eligible=u=>!!u && roles.has(u.roleId) && ['kisumu','homabay'].includes(u.countyId);
  const principal=u=>u && `${u.id}|${u.username||''}`;
  const scopeOf=u=>u && JSON.stringify([u.roleId,u.countyId,u.areaIds||[],u.permOverrides||null]);
  const sameScope=(key,token,scope)=>principal(AUTH.user)===key && SYNC.sessionToken===token && scopeOf(AUTH.user)===scope;
  function current(){
    const u=AUTH.user, key=eligible(u)?principal(u):null;
    if(activeKey && activeKey!==key && stores.has(activeKey))stores.get(activeKey).data=null;
    activeKey=key;
    if(!key)return null;
    if(!stores.has(key))stores.set(key,{token:null,scope:null,data:null,pending:null,uncertain:false,busy:false,message:'',lastOutcome:''});
    const s=stores.get(key),token=SYNC.sessionToken;
    const scope=scopeOf(u);
    if(s.token!==token || s.scope!==scope){s.token=token;s.scope=scope;s.data=null;s.message=s.pending?'An earlier action remains unconfirmed. Retry the same action or review the ledger.':'';}
    return s;
  }
  function id(){
    const c=globalThis.crypto;
    if(!c || typeof c.getRandomValues!=='function')throw new Error('A secure request identifier is unavailable in this browser.');
    return Array.from(c.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  }
  function refreshView(key,token){
    if(principal(AUTH.user)===key && SYNC.sessionToken===token && APPX.view==='equipmentloans')render();
  }
  async function load(){
    const s=current(), key=principal(AUTH.user), token=SYNC.sessionToken, scope=scopeOf(AUTH.user);
    if(!s || s.busy)return;
    if(!token){s.data=null;s.message='Sign in online to load office equipment loans.';refreshView(key,token);return;}
    s.busy=true;s.message='Loading the latest loan ledger…';refreshView(key,token);
    try{
      const r=await SYNC._json('api/equipment-loans',{method:'GET'});
      if(!sameScope(key,token,scope))return;
      if(!r.ok || !r.body || !Array.isArray(r.body.assets) || !Array.isArray(r.body.loans) || !Array.isArray(r.body.approverCounties)){
        s.data=null;s.message=(r.body && r.body.error)||'Unable to load the equipment ledger.';return;
      }
      s.data=r.body;s.message='Loan ledger loaded from the server.';
    }catch(_e){if(sameScope(key,token,scope)){s.data=null;s.message='Could not load the online loan ledger.';}}
    finally{s.busy=false;refreshView(key,token);}
  }
  async function send(command,payload){
    const s=current();if(!s || s.busy || !SYNC.sessionToken)return;
    if(s.pending){s.message='An earlier action is unconfirmed. Retry that exact action before starting another.';refreshView(principal(AUTH.user),SYNC.sessionToken);return;}
    let requestId;try{requestId=id();}catch(e){s.message=e.message;refreshView(principal(AUTH.user),SYNC.sessionToken);return;}
    // Snapshot before sending so an exact retry cannot pick up changed inputs.
    s.pending={command,payload:JSON.parse(JSON.stringify(payload)),requestId};s.lastOutcome='';
    await retry();
  }
  async function retry(){
    const s=current(),key=principal(AUTH.user),token=SYNC.sessionToken,scope=scopeOf(AUTH.user);
    if(!s || !s.pending || s.busy || !token)return;
    const wasUncertain=s.uncertain;
    // A sign-out or account switch while the request is in flight must not
    // turn a potentially committed action into a fresh action later.
    s.uncertain=true;s.busy=true;s.message='Sending the action…';refreshView(key,token);
    try{
      const r=await SYNC._json('api/equipment-loans',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(s.pending)});
      if(!sameScope(key,token,scope))return;
      const record=r.body?.record, command=s.pending.command, payload=s.pending.payload;
      const recordMatches=record && typeof record==='object' && !Array.isArray(record) &&
        (['appoint','revoke'].includes(command) ? record.countyId===payload.countyId :
          typeof record.id==='string' && record.id.length>0 &&
          (command==='recount' ? record.id===payload.assetId :
           ['approve','decline','issue','return','cancel'].includes(command) ? record.id===payload.loanId : true));
      if(r.ok && r.body?.ok===true && r.body.requestId===s.pending.requestId &&
         ((r.body.duplicate===true && r.body.refreshRequired===true) ||
          (r.body.duplicate===false && recordMatches && Number.isSafeInteger(r.body.rev) && r.body.rev>0))){
        s.pending=null;s.uncertain=false;s.lastOutcome='confirmed';s.data=null;s.message=r.body.duplicate?'The server recognized the earlier action.':'The server confirmed the action.';
      }else if(!wasUncertain && r.status>=400 && r.status<500 && ![401,408,429].includes(r.status) && r.body?.code!=='state_conflict'){
        s.pending=null;s.uncertain=false;s.lastOutcome='refused';s.data=null;s.message=(r.body && r.body.error)||'The server refused the action. Refresh before trying again.';
      }else{
        s.uncertain=true;s.lastOutcome='unknown';s.data=null;s.message='The outcome is unconfirmed. Retry the same action or review the ledger; do not make a second request. Keep this page open.';
      }
    }catch(_e){
      s.uncertain=true;s.lastOutcome='unknown';
      if(sameScope(key,token,scope)){s.data=null;s.message='The outcome is unconfirmed. Retry the same action or review the ledger; do not make a second request. Keep this page open.';}
    }finally{s.busy=false;refreshView(key,token);}
    if(s.lastOutcome==='confirmed' && sameScope(key,token,scope)){
      const confirmed=s.message;
      await load();
      if(sameScope(key,token,scope)){
        s.message=s.data?`${confirmed} Loan ledger refreshed.`:`${confirmed} ${s.message}`;
        refreshView(key,token);
      }
    }
  }
  function renderPage(user){
    if(!eligible(user))return deniedPanel('office equipment loans');
    const s=current(), data=s.data, approver=!!(data && data.approverCounties.includes(user.countyId));
    const busy=s.busy||!!s.pending;
    const notice=`<div class="alert warn" role="status"><div><b>Synthetic development only</b><span class="small">Use synthetic information and example equipment only. This separate ledger does not verify real stock or physical custody and is not the equipment register or library. Do not include patient or confidential information in the purpose. Pending retries are held only in this open page; do not reload or close it while an outcome is unconfirmed.</span></div></div>`;
    const status=`${s.message?`<div class="alert ${s.pending?'warn':'info'}" role="status">${esc(s.message)}</div>`:''}${s.pending?`<button type="button" class="btn btn-sm btn-primary" data-act="equipment-loans-retry" ${s.busy?'disabled':''}>Retry the same action</button> <button type="button" class="btn btn-sm btn-ghost" data-act="equipment-loans-review">Review pending action</button>`:''}`;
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
    // Closing sheets remain in the DOM for an animation. Each form needs a
    // distinct ID so a new footer cannot submit a previous closing form.
    const formId=`loan-form-${form}-${++formSequence}`;
    openModal({title,allowDraft:false,body:`<form id="${formId}" data-form="${form}">${body}</form>`,footer:`<button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button><button type="submit" form="${formId}" class="btn btn-primary">Submit</button>`});
  }
  // Look up by identity even after a role/scope change; a changed permission
  // must not hide an unconfirmed command that is still held in this page.
  const pendingFor=u=>Boolean(u && stores.get(principal(u))?.pending);
  const hasPending=()=>[...stores.values()].some(s=>s.pending);
  function reviewPending(){
    // Review only the signed-in principal's own captured request, even if a
    // role or county change means it can no longer access the loan view.
    const u=AUTH.user, s=u && stores.get(principal(u));
    if(!s?.pending)return;
    openModal({title:'Pending equipment action',sub:'The outcome is unconfirmed. Keep this page open and retry the same action; do not create a second copy.',wide:true,allowDraft:false,
      body:`<p>This request is held only in this page. A refresh, crash or closing the page can lose it. If access has changed, contact an authorised administrator to reconcile the ledger.</p><p>Action: ${esc(s.pending.command)}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(s.pending.payload,null,2))}</pre>`,
      footer:'<button class="btn btn-ghost" data-act="close-modal">Close</button>'});
  }
  return {eligible,current,load,send,retry,renderPage,modal,pendingFor,hasPending,reviewPending};
})();
function renderEquipmentLoans(user){return EQUIPMENT_LOANS_UI.renderPage(user);}
Object.assign(ACTIONS,{
  'equipment-loans-refresh':()=>EQUIPMENT_LOANS_UI.load(),
  'equipment-loans-retry':()=>EQUIPMENT_LOANS_UI.retry(),
  'equipment-loans-review':()=>EQUIPMENT_LOANS_UI.reviewPending(),
  'equipment-loans-request':d=>{
    const s=EQUIPMENT_LOANS_UI.current(), a=s?.data?.assets.find(x=>x.id===d.id);
    if(!a || s.busy || s.pending || a.countyId!==AUTH.user.countyId || a.available<1)return;
    EQUIPMENT_LOANS_UI.modal('Request '+a.name,'equipment-loans-request',`<input type="hidden" name="assetId" value="${esc(a.id)}"><div class="field"><label>Quantity</label><input class="input" type="number" name="quantity" min="1" max="${Number(a.available)}" value="1" required></div><div class="field"><label>Return date</label><input class="input" type="date" name="dueDate" required></div><div class="field"><label>Purpose (no confidential information)</label><textarea class="input" name="purpose" maxlength="280" required></textarea></div>`);
  },
  'equipment-loans-register':()=>{
    const s=EQUIPMENT_LOANS_UI.current();if(!s?.data?.approverCounties.includes(AUTH.user.countyId)||s.busy||s.pending)return;
    EQUIPMENT_LOANS_UI.modal('Register synthetic equipment','equipment-loans-register',`<div class="field"><label>Example item name</label><input class="input" name="name" maxlength="120" required></div><div class="field"><label>Example opening count</label><input class="input" type="number" name="count" min="0" max="100000" required></div><label><input type="checkbox" name="confirm" required> I confirm this is a synthetic example count, not proof of physical inventory</label>`);
  },
  'equipment-loans-recount':d=>{
    const s=EQUIPMENT_LOANS_UI.current(),a=s?.data?.assets.find(x=>x.id===d.id);
    if(!a||!s.data.approverCounties.includes(AUTH.user.countyId)||a.countyId!==AUTH.user.countyId||s.busy||s.pending)return;
    EQUIPMENT_LOANS_UI.modal('Recount synthetic example '+a.name,'equipment-loans-recount',`<input type="hidden" name="assetId" value="${esc(a.id)}"><input type="hidden" name="version" value="${Number(a.version)}"><div class="field"><label>Example count</label><input class="input" type="number" name="count" min="0" max="100000" required></div><label><input type="checkbox" name="confirm" required> I confirm this is a synthetic example count, not proof of physical inventory</label>`);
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
function equipmentLoanSubmit(command,payload){
  const s=EQUIPMENT_LOANS_UI.current();
  if(!s || s.busy || s.pending || !SYNC.sessionToken){toast('Not sent','Sign in online and resolve any unconfirmed action first.','warn');return;}
  const userId=AUTH.user.id,token=SYNC.sessionToken,originModal=modalStack[modalStack.length-1];
  const task=EQUIPMENT_LOANS_UI.send(command,payload);
  if(!s.pending){toast('Not sent',s.message||'The request could not be prepared.','warn');return task;}
  return task.then(()=>{
    if(AUTH.user?.id!==userId || SYNC.sessionToken!==token)return;
    // A definite refusal leaves the form and its inputs open for correction.
    if(s.lastOutcome==='refused'){toast('Not saved',s.message,'warn');return;}
    // Unknown commands are kept in memory for an exact retry, not re-created.
    // A late response must not dismiss a different form the user opened.
    if(originModal && modalStack[modalStack.length-1]===originModal)closeModal(true);
  });
}
const equipmentLoanNumber=v=>String(v??'').trim()===''?NaN:Number(v);
Object.assign(FORMS,{
  'equipment-loans-request':d=>equipmentLoanSubmit('request',{assetId:String(d.get('assetId')||''),quantity:equipmentLoanNumber(d.get('quantity')),purpose:String(d.get('purpose')||''),dueDate:String(d.get('dueDate')||'')}),
  'equipment-loans-register':d=>equipmentLoanSubmit('register',{countyId:AUTH.user.countyId,name:String(d.get('name')||''),count:equipmentLoanNumber(d.get('count')),confirmPhysicalCount:d.get('confirm')==='on'}),
  'equipment-loans-recount':d=>equipmentLoanSubmit('recount',{assetId:String(d.get('assetId')||''),version:equipmentLoanNumber(d.get('version')),count:equipmentLoanNumber(d.get('count')),confirmPhysicalCount:d.get('confirm')==='on'}),
  'equipment-loans-appoint':d=>{const command=String(d.get('command')||'');if(!['appoint','revoke'].includes(command))return;return equipmentLoanSubmit(command,{userId:String(d.get('userId')||''),countyId:String(d.get('countyId')||''),...(command==='appoint'?{confirmCustodian:d.get('confirm')==='on'}:{})});},
  'equipment-loans-transition':d=>{const command=String(d.get('command')||'');if(!['approve','decline','issue','return','cancel'].includes(command))return;return equipmentLoanSubmit(command,{loanId:String(d.get('loanId')||''),version:equipmentLoanNumber(d.get('version'))});}
});
