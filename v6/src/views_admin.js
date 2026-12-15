/* ============================================================
   views_admin.js - Media & governance, people, fleet,
   assurance, system administration, leadership.
   ============================================================ */

/* ---------------- Media ---------------- */
function renderMedia(user){
  const docs = repo.documents(user);
  const groups = {
    storytelling: docs.filter(d=>d.classification==='story_material'),
    clinical: docs.filter(d=>d.classification==='clinical'),
    identification: docs.filter(d=>d.classification==='identification'),
    internal: docs.filter(d=>['internal_photo','hospital'].includes(d.classification))
  };
  const tile = d => {
    const p = DB.db.patients.find(x=>x.id===d.patientId);
    const consentOk = p && p.consent.status==='granted';
    return `<div class="card"><div class="card-b">
      <div class="spread" style="align-items:flex-start">
        <div class="row" style="gap:10px">
          <div style="width:44px;height:44px;border-radius:11px;background:var(--surface-2);display:grid;place-items:center;color:var(--muted)">${ic(d.classification==='story_material'?'image':'doc',20)}</div>
          <div><div class="bold small">${esc(titleCase(d.kind))}</div><div class="xs muted">${esc(p?.name||'Unlinked')} · ${esc(p?areaName(p.areaId):'')}</div></div>
        </div>
        ${d.restricted?badge('Restricted','b-dark'):badge(titleCase(d.classification),'b-neutral')}
      </div>
      <div class="divider" style="margin:12px 0"></div>
      <div class="row" style="justify-content:space-between;font-size:11.5px">
        <span class="muted">Consent</span>${badge(p?titleCase(p.consent.status):'-',consentOk?'b-ok':'b-crit')}
      </div>
      <div class="row" style="justify-content:space-between;font-size:11.5px;margin-top:6px">
        <span class="muted">Publication</span>${badge(titleCase(d.publication),d.publication==='approved'?'b-ok':d.publication==='rejected'?'b-crit':'b-neutral')}
      </div>
      <div class="row" style="margin-top:12px">${RBAC.has(user,'media.publish')?`<button class="btn btn-xs btn-ghost" data-act="review-media" data-id="${d.id}">Review</button>`:''}
      <button class="btn btn-xs btn-ghost" data-act="view-doc" data-id="${d.id}">Open</button></div>
    </div></div>`;
  };
  return pageHead('Media library','Every asset carries a classification, a consent status and a publication state.',
    `<button class="btn btn-sm btn-ghost" data-act="go" data-v="publish">${ic('send',14)} Publication queue</button>`)
  + `<div class="grid g4" style="margin-bottom:18px">
      ${kpi('Total assets', num(docs.length),'In your governance scope','','image')}
      ${kpi('Storytelling material', num(groups.storytelling.length),'Requires scoped consent','warn','book')}
      ${kpi('Approved', num(docs.filter(d=>d.publication==='approved').length),'Cleared for use','ok','check')}
      ${kpi('Restricted', num(docs.filter(d=>d.restricted).length),'Clinical / identification','crit','lock')}
    </div>
    <div class="grid g3">${docs.slice(0,18).map(tile).join('')||emptyState('No media assets','Uploaded patient documents and photographs appear here with their consent state.','image')}</div>`;
}

function renderConsent(user){
  const ps = repo.patientList(user);
  const groups = ['granted','pending','withdrawn','not_requested'].map(s=>({label:titleCase(s),value:ps.filter(p=>p.consent?.status===s).length,color:s==='granted'?'#0F7B4F':s==='pending'?'#D28A00':s==='withdrawn'?'#B00020':'#8A94A2'}));
  return pageHead('Consent register','5-Layer Granular Consent (Care · Care Data · Capture · Public Story · External/Donor Sharing) under DPA 2019 §30, Health Act §11 & Children Act §27. Care eligibility is never tied to publicity.',
    `<button class="btn btn-sm btn-ghost" data-act="go" data-v="policy" data-tab="dpa">${ic('shield',14)} 22-Point Checklist &amp; DPA-2019</button>`)
  + `<div class="grid g2" style="margin-bottom:16px">
      ${card('Consent status', `<div class="donut-wrap">${donut(groups)}${legend(groups)}</div>`)}
      ${card('5-Layer Consent & Identification Scopes', `<div class="dl">
        <dt>Internal care use only</dt><dd>${ps.filter(p=>p.consent?.scope==='internal').length}</dd>
        <dt>Storytelling (Name/Face/Channel scoped)</dt><dd>${ps.filter(p=>p.consent?.scope==='storytelling').length}</dd>
        <dt>Donor reporting (Aggregate / De-identified)</dt><dd>${ps.filter(p=>p.consent?.scope==='donor_report').length}</dd>
        <dt>Blocked from publication</dt><dd>${ps.filter(p=>p.consent?.status!=='granted').length}</dd>
      </div><div class="divider"></div>${note('HIV/TB diagnosis, clinic/CCC names and children’s faces/schools are withheld by default unless separately & explicitly consented and safeguarding-cleared.')}`)}
    </div>`
  + card('Patient consent records', table([
      {label:'Patient',render:p=>`<div class="cellname">${esc(p.name)}<span class="sm">${esc(areaName(p.areaId))}</span></div>`},
      {label:'Status',render:p=>badge(titleCase(p.consent?.status||'not requested'),p.consent?.status==='granted'?'b-ok':p.consent?.status==='withdrawn'?'b-crit':'b-warn')},
      {label:'Scope',render:p=>badge(titleCase(p.consent?.scope||'-'),'b-neutral')},
      {label:'Recorded',render:p=>fmtDate(p.consent?.date)},
      {label:'Assets',cls:'num',render:p=>DB.db.documents.filter(d=>d.patientId===p.id).length},
      {label:'',cls:'act',render:p=>`<button class="btn btn-xs btn-ghost" data-act="edit-consent" data-id="${p.id}">Update</button>`}
    ], ps.slice(0,40)),
    {foot:`<span>${ic('shield',13)} Consent changes are audited and cannot be back-dated silently.</span>`});
}

function renderPublish(user){
  const docs = repo.documents(user).filter(d=>['story_material','internal_photo'].includes(d.classification));
  const queue = docs.filter(d=>d.publication==='pending_review');
  return pageHead('Publication queue','10-Stage Ethical Storytelling Gate & 22-Point Compulsory Pre-Publication Checklist (Part VII) — separated from Confidential Patient Repository.',
    `<button class="btn btn-sm btn-ghost" data-act="go" data-v="policy" data-tab="dpa">${ic('check',14)} View 22-Point Checklist</button>`)
  + `<div class="alert warn" style="margin-bottom:16px">${ic('shield',18)}<div><b>Mandatory 22-Point Pre-Publication &amp; Multi-Actor Gate (Stages 6–8)</b>
      <span class="small">Evaluates live 5-layer consent, Caregiver/PO factual verification, Privacy Lead stigma/child-safeguarding check, and Manager sign-off. Cannot be bypassed by any single user.</span></div></div>`
  + card('Awaiting publication decision', queue.length? `<div class="col" style="gap:12px">${queue.map(d=>{
      const p = DB.db.patients.find(x=>x.id===d.patientId);
      const gate = GOV.canPublish(d);
      return `<div class="alert ${gate.ok?'ok':'crit'}" style="align-items:center">
        <div style="flex:1"><b>${esc(titleCase(d.kind))} - ${esc(p?.name||'Unlinked')}</b>
          <span class="small">Consent: ${esc(p?titleCase(p.consent.status):'none')} · Scope: ${esc(p?titleCase(p.consent.scope):'-')}</span>
          ${!gate.ok?`<div class="small" style="margin-top:4px"><b>Blocked:</b> ${esc(gate.reason)}</div>`:''}
        </div>
        <button class="btn btn-xs ${gate.ok?'btn-primary':'btn-ghost'}" data-act="approve-publish" data-id="${d.id}" ${gate.ok?'':'disabled'}>${gate.ok?'Approve publication':'Blocked'}</button>
        <button class="btn btn-xs btn-ghost" data-act="reject-publish" data-id="${d.id}">Decline</button>
      </div>`;
    }).join('')}</div>` : emptyState('Queue clear', 'No storytelling assets are awaiting a publication decision.','check'))
  + card('Publication history', table([
      {label:'Asset',render:d=>esc(titleCase(d.kind))},
      {label:'Patient',render:d=>esc(DB.db.patients.find(p=>p.id===d.patientId)?.name||'-')},
      {label:'Decision',render:d=>badge(titleCase(d.publication),d.publication==='approved'?'b-ok':'b-neutral')},
      {label:'Uploaded',render:d=>fmtDate(d.uploadedAt)}
    ], docs.filter(d=>d.publication!=='pending_review')));
}

function renderPolicy(user){
  if(typeof CARELINK_GOVERNANCE !== 'undefined' && CARELINK_GOVERNANCE.renderGovernancePolicyCenter){
    return CARELINK_GOVERNANCE.renderGovernancePolicyCenter(user, APPX.params || {});
  }
  const kb = DB.db.kbDocs;
  return pageHead('Policy & knowledge base','Adopted institutional governance & Kenya Data Protection Act (2019) safeguards.')
  + card('Mandatory governance rules', `<div class="col" style="gap:10px">${GOV.MANDATORY.map(g=>`<div class="row" style="gap:10px;align-items:flex-start;padding:9px 0;border-bottom:1px solid var(--line-2)">
      <span style="color:var(--ok);flex:0 0 18px;margin-top:1px">${ic('lock',16)}</span>
      <div><div class="small">${esc(g.rule)}</div><div class="xs muted" style="margin-top:2px">Rule ${g.id.toUpperCase()} · enforced in the application layer</div></div></div>`).join('')}</div>`,
    {sub:'These rules cannot be waived through ordinary administration.'})
  + `<div class="grid g2" style="margin-top:16px">
      ${card('Knowledge base', table([
        {label:'Document',render:d=>`<div class="cellname">${esc(d.title)}<span class="sm">${esc(d.type)} · ${esc(d.version)}</span></div>`},
        {label:'Classification',render:d=>badge(d.classification,'b-neutral','nodot')},
        {label:'Owner',render:d=>`<span class="small">${esc(d.owner)}</span>`},
        {label:'Indexed',render:d=>d.indexed?badge('Yes','b-ok'):badge('No','b-warn')}
      ], kb), {sub:''+kb.length+' documents available to the local assistant'})}
      ${card('Policy status', `<dl class="dl">
        <dt>Patient Confidentiality &amp; Ethical Storytelling</dt><dd>${badge('ADOPTED v3.2 · ENFORCED','b-ok')}</dd>
        <dt>Kenya Data Protection Act (2019)</dt><dd>${badge('§44–46 Sensitive HIV/Health Safeguard','b-info')}</dd>
        <dt>Owner</dt><dd>Media &amp; Information Governance</dd>
        <dt>Enforcement</dt><dd>Rule engine (g1-g8) + RBAC isolation</dd>
      </dl>`)}
    </div>`;
}

/* ---------------- People ---------------- */
function renderStaff(user){
  const emps = repo.employees(user);
  return pageHead('Staff register','No fabricated identities. Authorised HR personnel enter and validate real staff information.',
    RBAC.has(user,'hr.manage')?`<button class="btn btn-sm btn-primary" data-act="add-staff">${ic('plus',15)} Add staff</button>`:'')
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Staff records', num(emps.length),'Active employees','','idcard')}
      ${kpi('Departments', num(new Set(emps.map(e=>e.dept)).size),'Represented','','building')}
      ${kpi('Permanent', num(emps.filter(e=>e.contract==='permanent').length),'Contract type','','check')}
      ${kpi('Leave pending', num(DB.db.leaveRequests.filter(l=>l.status==='pending').length),'Awaiting decision','','calendar')}
    </div>`
  + card('Staff', table([
      {label:'Employee',render:e=>`<div class="row" style="gap:9px">${avatarFor(e.name,deptObj(e.dept)?.accent)}<div class="cellname">${esc(e.name)}<span class="sm">${esc(e.role)}</span></div></div>`},
      {label:'Department',render:e=>esc(deptName(e.dept))},
      {label:'County',render:e=>esc(countyName(e.county))},
      {label:'Contract',render:e=>badge(titleCase(e.contract),'b-neutral')},
      {label:'Annual leave',cls:'num',render:e=>`${e.annualEntitlement} d`},
      {label:'Status',render:e=>badge(titleCase(e.status),'b-ok')},
      {label:'',cls:'act',render:e=>RBAC.has(user,'hr.manage')?`<button class="btn btn-xs btn-ghost" data-act="edit-staff" data-id="${e.id}">Edit</button>`:''}
    ], emps),
    {foot:`<span>${ic('lock',13)} HR records are restricted to authorised HR personnel. Clinical data is never exposed to HR because it manages employee records.</span>`});
}

/* The leave view now lives in leave.js, where the coverage rules are
   computed rather than restated. Do not add a second renderLeave here. */

/* ---------------- Monthly work plans ----------------
   Every member of staff submits a plan for the month ahead, by the last day of
   the current month. A supervisor approves it or returns it with a reason. A
   returned plan is revised in place and the version number rises, so the
   agreed plan and every revision of it remain visible. */
const WORKPLAN = {
  period(){ const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'); },
  nextPeriod(){ const d=new Date(); d.setMonth(d.getMonth()+1); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'); },
  label(p){ const [y,m]=p.split('-'); return new Date(+y,+m-1,1).toLocaleString('en-GB',{month:'long',year:'numeric'}); },
  dueDate(p){ const [y,m]=p.split('-'); return new Date(+y,+m,0); },       /* last day of the month */
  daysLeft(p){ return Math.ceil((this.dueDate(p)-new Date())/86400000); },
  mine(user,p){ return (DB.db.workPlans||[]).find(w=>w.userId===user.id&&w.period===p)||null; },
  visible(user){
    const all = DB.db.workPlans||[];
    if(RBAC.has(user,'hr.view')) return all;
    return all.filter(w=>w.userId===user.id || w.supervisorId===user.id);
  }
};

function renderWorkPlans(user){
  const period = WORKPLAN.period();
  const next = WORKPLAN.nextPeriod();
  const mineNext = WORKPLAN.mine(user, next);
  const mineCur = WORKPLAN.mine(user, period);
  const mine = mineNext || mineCur;
  const rows = WORKPLAN.visible(user);
  const left = WORKPLAN.daysLeft(period);
  const team = rows.filter(w=>w.period===next);
  const pending = team.filter(w=>w.status==='submitted');
  const approvedCount = rows.filter(w=>w.status==='approved').length;
  const canApprove = RBAC.has(user,'hr.view') || rows.some(w=>w.supervisorId===user.id);
  const activeStage = !mine ? 1 : mine.status==='draft' ? 1 : mine.status==='returned' ? 2 : mine.status==='submitted' ? 3 : mine.status==='approved' ? 4 : 1;
  const stages = [
    { n:1, title:'1. Draft Objectives', sub:'Write 2–4 measurable targets & field priorities', icon:'file' },
    { n:2, title:'2. Submit Before Month-End', sub:`Due ${WORKPLAN.dueDate(period).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'})}`, icon:'send' },
    { n:3, title:'3. Supervisor Decision', sub:'Line supervisor approves or returns with notes', icon:'shieldcheck' },
    { n:4, title:'4. Active Execution & Review', sub:'Evaluated against agreed targets at month close', icon:'target' }
  ];
  return pageHead('Monthly work plans',
    'One structured work plan per staff member per month, submitted before month-end and tracked from draft through supervisor sign-off and month-end evaluation.',
    `<div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn btn-sm btn-ghost" data-act="workplan-edit" data-period="${period}">${ic('calendar',14)} ${mineCur?'View/Edit':'Draft'} ${esc(WORKPLAN.label(period))}</button>
      <button class="btn btn-sm btn-primary" data-act="workplan-edit" data-period="${next}">${ic(mineNext?'file':'plus',15)} ${mineNext?'Edit':'Prepare'} ${esc(WORKPLAN.label(next))} plan</button>
    </div>`)
  + `<div class="wp-hero-card">
      <div class="wp-hero-top">
        <div>
          <div class="wp-kicker">CARELINK MONTHLY ACCOUNTABILITY CYCLE · ${esc(WORKPLAN.label(next).toUpperCase())}</div>
          <h3>${mine ? `${esc(WORKPLAN.label(mine.period))} Work Plan — ${esc(titleCase(mine.status))} (v${mine.version})` : `Prepare Your ${esc(WORKPLAN.label(next))} Work Plan`}</h3>
          <div class="small muted">${mine ? `${mine.objectives.length} agreed objective(s) · Supervisor: ${esc(userName(mine.supervisorId||'')||'Department Lead')}` : `Submit 2–4 measurable objectives before ${fmtDate(WORKPLAN.dueDate(period))} so your supervisor can review before the 1st.`}</div>
        </div>
        <div class="wp-deadline-pill ${left<0?'late':left<5?'soon':'ok'}">
          ${ic('clock',15)}
          <span>${left>=0? `${left} day${left===1?'':'s'} until ${WORKPLAN.dueDate(period).toLocaleDateString('en-GB',{day:'2-digit',month:'short'})} cut-off` : `${Math.abs(left)} day${Math.abs(left)===1?'':'s'} past cut-off`}</span>
        </div>
      </div>
      <div class="wp-stepper">
        ${stages.map(s=>`<div class="wp-step ${activeStage>s.n?'done':activeStage===s.n?'active':''}">
          <div class="wp-step-ic">${activeStage>s.n?ic('check',15):ic(s.icon,15)}</div>
          <div class="wp-step-txt"><b>${esc(s.title)}</b><span>${esc(s.sub)}</span></div>
        </div>`).join('')}
      </div>
      ${mine && (mine.objectives||[]).length ? `<div class="wp-my-objs">
        ${mine.objectives.slice(0,4).map((o,idx)=>`<div class="wp-obj-chip">
          <span class="wp-obj-num">#${idx+1}</span>
          <div><b>${esc(o.title||o.text||o.objective||'Objective '+(idx+1))}</b>
            <div class="xs muted">${esc(o.measure||o.metric||'Target')}: <b>${esc(o.target||'Agreed deliverable')}</b></div>
          </div>
        </div>`).join('')}
      </div>` : ''}
    </div>`
  + `<div class="grid g4" style="margin:16px 0">
      ${kpi('My '+WORKPLAN.label(next)+' plan', mineNext? titleCase(mineNext.status) : 'Not started',
        mineNext? `Version ${mineNext.version} · ${mineNext.objectives.length} objectives` : 'Due '+fmtDate(WORKPLAN.dueDate(period)),
        mineNext? (mineNext.status==='approved'?'ok':mineNext.status==='returned'?'crit':'warn') : (left<5?'warn':''), 'calendar')}
      ${kpi('Submission cut-off', WORKPLAN.dueDate(period).toLocaleDateString('en-GB',{day:'2-digit',month:'short'}),
        left>=0? `${left} day${left===1?'':'s'} remaining` : `${Math.abs(left)} day${Math.abs(left)===1?'':'s'} overdue`, left<0?'crit':left<5?'warn':'ok','clock')}
      ${kpi('Approved in view', `${num(approvedCount)} / ${num(rows.length)}`, `${num(team.length)} filed for ${WORKPLAN.label(next)}`, 'ok', 'users')}
      ${kpi('Awaiting my decision', num(pending.length), pending.length?'Supervisor review required':'Queue clear', pending.length?'warn':'ok','check')}
    </div>`
  + `<div class="grid g2">
      ${card('Work plans in your scope', table([
        {label:'Staff member',render:w=>`<div class="cellname">${esc(userName(w.userId))}<span class="sm">${esc(roleObj(DB.db.users.find(u=>u.id===w.userId)?.roleId)?.name||'')}</span></div>`},
        {label:'Period & version',render:w=>`<b>${esc(WORKPLAN.label(w.period))}</b><div class="xs muted mono">Version v${w.version}${w.late?' · late':''}</div>`},
        {label:'Objectives',render:w=>`<span class="badge b-info nodot">${(w.objectives||[]).length} target${(w.objectives||[]).length===1?'':'s'}</span>`},
        {label:'Status',render:w=>badge(titleCase(w.status), w.status==='approved'?'b-ok':w.status==='returned'?'b-crit':w.status==='submitted'?'b-warn':'b-neutral')},
        {label:'Actions',cls:'act',render:w=>`<div class="row" style="gap:5px;flex-wrap:wrap;justify-content:flex-end">
          <button class="btn btn-xs btn-ghost" data-act="workplan-view" data-id="${w.id}">${ic('eye',12)} Open</button>
          ${w.userId===user.id && w.status!=='approved'?`<button class="btn btn-xs btn-ghost" data-act="workplan-edit" data-period="${esc(w.period)}">Edit</button>`:''}
          ${w.status==='submitted'&&canApprove&&w.userId!==user.id?`<button class="btn btn-xs btn-primary" data-act="workplan-approve" data-id="${w.id}">Approve</button>
            <button class="btn btn-xs btn-ghost" data-act="workplan-return" data-id="${w.id}">Return</button>`:''}
        </div>`}
      ], rows, {empty:emptyState('No plans yet','Click Prepare above to draft your monthly objectives and targets.','file')}),
        {sub:'Shows your own monthly plans plus direct reports you supervise (HR views organisation-wide).'})}
      ${card('Governance rules & monthly cadence', `<div class="wp-rules-list">
        ${[['1. Measurable monthly deliverables','Every staff member sets 2 to 4 concrete objectives with a verifiable measure and numeric/date target aligned to department KPIs.'],
           ['2. Month-end submission gate','Plans for the upcoming month are due by the last calendar day of the current month; late submissions remain permitted but carry an automatic late flag.'],
           ['3. Explicit supervisor sign-off','Your line supervisor (Coordinator, MCM, County Admin, or Department Head) approves or returns with written revision notes — silence never equals approval.'],
           ['4. Versioned audit history','Returned plans increment their version (v2, v3…) while preserving every earlier draft in the immutable audit log.'],
           ['5. Linked to Monday meetings & evaluation','Approved monthly targets anchor Monday Management Meeting updates and end-of-month recognition scoring.']
        ].map(([t,d])=>`<div class="wp-rule-item"><div class="wp-rule-dot">${ic('check',13)}</div><div><b>${esc(t)}</b><div class="xs muted" style="margin-top:2px">${esc(d)}</div></div></div>`).join('')}
      </div>`)}
    </div>`;
}

function renderWelfare(user){
  if(!RBAC.has(user,'welfare.view')) return deniedPanel('welfare.view');
  // Do not show locally cached rows or imply that withheld data is zero.
  return pageHead('Staff welfare','The legacy welfare register is unavailable pending privacy and policy review.')
    + `<div class="card"><div class="card-b"><div class="alert warn">${ic('lock',16)}<div><b>Welfare records unavailable</b><span class="small">Existing records are retained; this screen cannot establish contributions, balances or disbursements. Use the authorised welfare process. This pause does not remove earlier copies or provide contributor self-access.</span></div></div></div></div>`;
}

/* ---------------- Fleet ---------------- */
function renderVehicles(user){
  const vs = repo.vehicles(user);
  return pageHead('Vehicle register','')
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Vehicles', num(vs.length),'Across counties','','car')}
      ${kpi('Active', num(vs.filter(v=>v.status==='active').length),'Available','ok','check')}
      ${kpi('In maintenance', num(vs.filter(v=>v.status==='maintenance').length),'Unavailable','warn','settings')}
      ${kpi('Insurance expiring', num(vs.filter(v=>daysBetween(new Date(),v.insuranceExpiry)<60).length),'Within 60 days','warn','alert')}
    </div>`
  + card('Register', table([
      {label:'Vehicle',render:v=>`<div class="cellname">${esc(v.reg)}<span class="sm">${esc(v.model)}</span></div>`},
      {label:'County',render:v=>esc(countyName(v.countyId))},
      {label:'Status',render:v=>badge(titleCase(v.status),v.status==='active'?'b-ok':'b-warn')},
      {label:'Insurance',render:v=>fmtDate(v.insuranceExpiry)},
      {label:'Inspection',render:v=>fmtDate(v.inspection)},
      {label:'Odometer',cls:'num',render:v=>num(v.odometer)+' km'},
      {label:'Next service',cls:'num',render:v=>num(v.nextService)+' km'},
      {label:'Driver',render:v=>`<span class="small">${esc(v.driver)}</span>`}
    ], vs));
}
function renderTrips(user){
  const ts = repo.trips(user);
  return pageHead('Trips & fuel','Transport records link to authorised requests without exposing unrelated patient information.',
    RBAC.has(user,'trip.log')?`<button class="btn btn-sm btn-primary" data-act="log-trip">${ic('plus',15)} Log trip</button>`:'')
  + card('Trip log', table([
      {label:'Date',render:t=>fmtDate(t.date)},
      {label:'Vehicle',render:t=>esc(DB.db.vehicles.find(v=>v.id===t.vehicleId)?.reg||'-')},
      {label:'Purpose',render:t=>`<div class="cellname">${esc(t.purpose)}${t.requestId?`<span class="sm">Linked to request ${esc(t.requestId)}</span>`:''}</div>`},
      {label:'Driver',render:t=>esc(t.driver)},
      {label:'Distance',cls:'num',render:t=>num(t.km)+' km'},
      {label:'Fuel',cls:'num',render:t=>money(t.fuel)},
      {label:'Cost / km',cls:'num',render:t=>t.km?money(Math.round(t.fuel/t.km)):'-'}
    ], ts), {foot:'<span>Unusual fuel consumption and scheduling conflicts are flagged by the fleet console.</span>'});
}

/* ---------------- Assurance ---------------- */
function renderAudit(user){
  const q = REPORTS.dataQuality(user);
  const integrity = AUDIT.verify();
  const denials = DB.db.audit.filter(a=>a.action==='access.denied');
  return pageHead('Audit findings','Read-only inspection of data integrity, compliance and reconciliation.',
    `<button class="btn btn-sm btn-ghost" data-act="export-audit">${ic('download',14)} Export findings</button>`)
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Findings', num(q.length),'Scoped to your authority','warn','shieldcheck')}
      ${kpi('Critical', num(q.filter(i=>i.level==='crit').length),'Require correction','crit','alert')}
      ${kpi('Denied access events', integrity.unavailable?'Unavailable':num(denials.length),integrity.unavailable?'Shared history withheld':'Authorisation enforcement','info','lock')}
      ${kpi('Chain integrity', integrity.unavailable?'Unavailable':integrity.ok?'Intact':'Broken',
        integrity.unavailable?'Shared history withheld'
          :`${integrity.verified!=null?integrity.verified:integrity.entries} of ${integrity.entries} recomputed`
            +(integrity.serverSealed?` · ${integrity.serverSealed} sealed by source`:'')
            +(integrity.v1Entries?` · ${integrity.v1Entries} pre-v2 seal`:''),
        integrity.unavailable?'warn':integrity.ok?'ok':'crit','history')}
    </div>`
  + `<div class="grid g2">
      ${card('Findings register', table([
        {label:'Severity',render:i=>badge(titleCase(i.level),i.level==='crit'?'b-crit':i.level==='warn'?'b-warn':'b-info')},
        {label:'Finding',render:i=>esc(i.text)},
        {label:'Route',render:i=>badge('Responsible department','b-neutral','nodot')}
      ], q.slice(0,20), {empty:emptyState('No findings','No discrepancies detected.','check')}),
        {foot:'<span>Auditors cannot alter the records they audit. Corrections follow the departmental correction workflow.</span>'})}
      ${card('Access denials (most recent)', integrity.unavailable
        ? note('Shared audit history is withheld pending privacy review. This does not mean there were no denials.')
        : table([
        {label:'Time',render:a=>fmtDateTime(a.ts)},
        {label:'Actor',render:a=>`<span class="small">${esc(userName(a.actor).replace(/^Demo - /,''))}</span>`},
        {label:'Attempted',render:a=>badge(a.entityId,'b-neutral','nodot')},
        {label:'Reason',render:a=>`<span class="xs muted">${esc(a.reason||'')}</span>`}
      ], denials.slice(-10).reverse(), {empty:emptyState('No denials','No authorisation denials recorded.','check')}))}
    </div>`;
}

function renderHistory(user){
  if(AUDIT.verify().unavailable) return pageHead('Audit trail','Shared audit history is withheld pending privacy review.')+
    note('The shared history and its integrity cannot be inspected here. Withheld does not mean that there are no entries.');
  /* The same event can arrive twice: once as the row the browser reported and
     once as the stamped copy the server stored. The attributable copy is the
     one shown, so a reader does not see one event as two. */
  const raw = repo.auditLog(user);
  const attributed = new Set(raw.filter(a=>a && a.source).map(a=>`${a.seq}|${a.hash}`));
  const seen = new Set();
  const rows = raw.filter(a=>{
    if(!a) return false;
    /* Only a row with both chain fields identifies one event; a malformed
       legacy row without them is shown as its own entry, never collapsed. */
    if(a.seq===undefined || a.hash===undefined) return true;
    const pair = `${a.seq}|${a.hash}`;
    if(seen.has(pair)) return false;
    if(!a.source && attributed.has(pair)) return false;
    seen.add(pair); return true;
  });
  /* Only a named person can be "named by the reporter": rows that say
     'system' or 'anonymous' are not a person being misattributed. */
  const namedPerson = (a) => Boolean(a.actor && a.actor!==a.submittedBy &&
    (DB.db.users||[]).some(u=>u && (u.id===a.actor || u.username===a.actor)));
  const count = (kind) => rows.filter(a=>a.source===kind).length;
  const legacy = rows.filter(a=>!a.source).length;
  const origin = (a)=> a.source==='server'
    ? badge('Recorded by the server','b-ok','nodot')
    : a.source==='client'
      ? `<span class="small">${esc(userName(a.submittedBy||'unknown').replace(/^Demo - /,''))}<br><span class="xs muted">self-reported</span></span>`
      : `<span class="xs muted">origin not recorded</span>`;
  return pageHead('Audit trail','Append-only and hash-chained. No role may edit or delete an entry. An actor named in a self-reported row is that reporter\'s claim, not the server\'s finding.',
    `<button class="btn btn-sm btn-ghost" data-act="verify-chain">${ic('lock',14)} Verify chain</button>`)
  + card('', table([
      {label:'Seq',cls:'num',render:a=>`<span class="mono xs">${a.seq}</span>`},
      {label:'Time',render:a=>`<span class="small">${fmtDateTime(a.ts)}</span>`},
      {label:'Actor',render:a=>`<span class="small">${esc(userName(a.actor).replace(/^Demo - /,''))}${a.source==='client'&&namedPerson(a)?'<br><span class="xs muted">named by the reporter</span>':''}</span>`},
      {label:'Origin',render:origin},
      {label:'Action',render:a=>badge(a.action,a.action.includes('denied')||a.action.includes('failed')?'b-crit':a.action.includes('auth')?'b-info':'b-neutral','nodot')},
      {label:'Entity',render:a=>`<span class="mono xs">${esc(a.entity)}${a.entityId!=='-'?':'+esc(a.entityId):''}</span>`},
      {label:'Detail',render:a=>`<span class="small muted">${esc(a.detail)}</span>`},
      {label:'Hash',render:a=>`<span class="mono xs muted">${esc(a.hash)}</span>`}
    ], rows.slice(0,80)),
    {foot:`<span>${ic('lock',13)} ${rows.length} entries · ${count('server')} recorded by the server · ${count('client')} self-reported by the session that submitted them · ${legacy} without an origin (written before entries were stamped). Each hash covers the previous entry, so tampering breaks the chain.</span>`});
}

function renderSecurity(user){
  const last = DB.db.securityTests[0];
  return pageHead('Security self-test','Exercises the authorisation matrix the way an attacker or curious user would.',
    `<button class="btn btn-sm btn-primary" data-act="run-security-test">${ic('play',14)} Run test</button>`)
  + (last? `<div class="grid g3" style="margin-bottom:16px">
      ${kpi('Passed', `${last.passed}/${last.total-(last.skipped||0)}`, (last.skipped? last.skipped+' skipped (no fixture) · ':'')+(last.passed===(last.total-(last.skipped||0))?'All controls effective':'Review failures'), last.passed===(last.total-(last.skipped||0))?'ok':'crit','shieldcheck')}
      ${kpi('Run at', fmtDate(last.at), fmtDateTime(last.at),'','clock')}
      ${kpi('Run by', esc(userName(last.by).replace(/^Demo - /,'')),'','','idcard')}
    </div>
    <div class="grid g3">
      ${last.tests.map(t=>`<div class="card"><div class="card-b">
        <div class="row" style="gap:9px;align-items:flex-start">
          <div style="color:${t.skipped?'var(--muted-2)':t.pass?'var(--ok)':'var(--crit)'};flex:0 0 20px;margin-top:1px">${ic(t.skipped?'info':t.pass?'check':'x',18)}</div>
          <div><div class="small bold">${esc(t.name)}</div>
          <div class="xs muted" style="margin-top:3px">${t.skipped?'Skipped - fixture not present in this installation':'Expected: '+(t.pass?'denied':'permitted')+' → '+(t.pass?'correct':'FAILED')}</div></div>
        </div></div></div>`).join('')}
    </div>` : card('No test run yet', emptyState('Run the self-test','The test attempts cross-county reads, cross-department access, self-approval and privilege escalation.','lock',
      `<button class="btn btn-sm btn-primary" data-act="run-security-test">Run now</button>`)))
  + `<div style="margin-top:16px">${card('Controls tested', `<div class="col" style="gap:8px">${GOV.MANDATORY.map(g=>`<div class="small row" style="gap:9px;align-items:flex-start"><span style="color:var(--ok);flex:0 0 16px">${ic('check',15)}</span>${esc(g.rule)}</div>`).join('')}</div>`)}</div>`;
}

/* ---------------- County-Routed Urgent Account & Password Recovery Queue ---------------- */
function countyRecoveryIssuerKey(user){
  return user?JSON.stringify([String(user.id||user.username||''),String(user.username||''),String(user.roleId||''),String(user.countyId||'').toLowerCase()]):'';
}
const COUNTY_URGENT_QUEUE = {
  itemsFor(user){
    if(!user || !DB.db) return { acct:[], rec:[] };
    const isChiefOrDir = ['chief','director','program.admin'].includes(user.roleId);
    const isCountyAdmin = user.roleId==='countyadmin';
    if(!isChiefOrDir && !isCountyAdmin) return { acct:[], rec:[] };
    const matchCounty = x => {
      if(isChiefOrDir) return true;
      const target = x.assignedCountyId || x.countyId || 'kisumu';
      return target === user.countyId;
    };
    const acct = (DB.db.accountRequests||[]).filter(a=>['open','pending','submitted','under_review'].includes(a.status) && matchCounty(a));
    const rec = (DB.db.recoveryRequests||[]).filter(r=>['open','pending','voting','awaiting_chief_confirmation','approved_for_issuance'].includes(r.status) && matchCounty(r));
    return { acct, rec };
  },

  bannerHTML(user, view){
    if(view==='users') return '';
    const { acct, rec } = this.itemsFor(user);
    const total = acct.length + rec.length;
    if(!total) return '';
    const scopeLbl = user.roleId==='countyadmin' ? `${countyName(user.countyId)} County Office` : 'Cross-County Sign-In Desk';
    return `<div class="alert crit" style="margin-bottom:12px;align-items:center">${ic('alert',17)}
      <div style="flex:1">
        <b>Urgent Action Required · ${esc(scopeLbl)}:</b>
        <span class="small"> ${acct.length} Sign-In Account Request${acct.length===1?'':'s'} and ${rec.length} Password Recovery Request${rec.length===1?'':'s'} routed from the CareLink Sign-In page await your action.</span>
      </div>
      <button class="btn btn-xs btn-primary" data-act="go" data-v="users">${ic('key',12)} Act Now (${total})</button>
    </div>`;
  }
};

/* ---------------- System: users & roles ---------------- */
function renderUsers(user){
  const realActor = (typeof SILENT_OVERRIDE!=='undefined' && SILENT_OVERRIDE.realActor()) ? SILENT_OVERRIDE.realActor() : user;
  const canSilentOverride = (typeof SILENT_OVERRIDE!=='undefined') && SILENT_OVERRIDE.canOverride(realActor);
  const role = roleObj(user.roleId)||{scope:{}};
  const isGlobalScope = (role.scope||{}).geo==='global'||(role.scope||{}).crossCounty;
  const us = DB.db.users.filter(u=>isGlobalScope || u.countyId===user.countyId);
  const { acct: pending, rec: recoveries } = COUNTY_URGENT_QUEUE.itemsFor(user);
  const canActCounty = RBAC.has(user,'user.approve') || user.roleId==='countyadmin' || user.roleId==='chief';

  return pageHead('Users, organogram accounts & urgent county sign-in desk',
    'Organogram seats (including applicable Deputies, Secretaries & Clerks), first-login self-activation status, and County-routed urgent Sign-In requests.',
    `<div class="row" style="gap:8px;flex-wrap:wrap">
      ${realActor && realActor.roleId==='chief'?`<button class="btn btn-sm btn-primary" data-act="open-global-activate">${ic('shieldcheck',14)} ${typeof PROD_SETUP!=='undefined'&&PROD_SETUP.isGloballyActivated()?'WhatsApp Activation Sheet':'Activate System Globally'}</button>`:''}
      ${canSilentOverride?`<button class="btn btn-sm btn-ghost" data-act="go" data-v="devconsole" data-tab="provisioning">${ic('key',14)} Credential Vault</button>`:''}
      ${RBAC.has(user,'user.create')?`<button class="btn btn-sm btn-ghost" data-act="new-account">${ic('plus',15)} Request account</button>`:''}
    </div>`)
  + `<div class="grid g4" style="margin-bottom:14px">
      ${kpi('Organogram accounts', num(us.length), `${num(us.filter(u=>u.seatTier&&u.seatTier!=='staff').length)} Deputies / Secretaries / Clerks`, 'info', 'users')}
      ${kpi('Activated accounts', num(us.filter(u=>u.status==='active'&&!u.mustChange).length), `${num(us.filter(u=>u.mustChange||u.status==='pending_activation').length)} awaiting 1st-login change`, 'ok', 'check')}
      ${kpi('Urgent account requests', num(pending.length), user.roleId==='countyadmin'?`Routed to ${countyName(user.countyId)} Admin`:'Routed to County Office Admins', pending.length?'crit':'ok', 'userplus')}
      ${kpi('Recovery requests', num(recoveries.length), 'Four server-verified offices required before county code issuance', recoveries.length?'warn':'ok', 'key')}
    </div>`
  + ((pending.length || recoveries.length) ? `<div class="grid g2" style="margin-bottom:16px">
      ${card(`Urgent County Account Requests (${pending.length})`, table([
        {label:'Applicant & Role',render:a=>`<div class="cellname">${esc(a.name)}<span class="sm">${esc(a.jobTitle||a.roleId||'Staff')} · ${esc(a.contact||a.phone||'No phone')}</span></div>`},
        {label:'Routed County Admin',render:a=>`${badge(countyName(a.assignedCountyId||a.countyId||'kisumu'),'b-crit')}<div class="xs mono muted">${esc(a.assignedAdminUsername||(a.countyId==='homabay'?'homabay.admin':'kisumu.admin'))}</div>`},
        {label:'Reason',render:a=>`<span class="xs">${esc(a.reason||a.justification||'-')}</span>`},
        {label:'',cls:'act',render:a=>canActCounty?`<div class="row" style="gap:4px;justify-content:flex-end">
          <button class="btn btn-xs btn-primary" data-act="county-approve-req" data-id="${esc(a.id)}">Approve &amp; Issue</button>
          <button class="btn btn-xs btn-ghost" data-act="county-decline-req" data-id="${esc(a.id)}">Decline</button>
        </div>`:badge('Pending','b-warn')}
      ], pending, {empty:emptyState('No urgent account requests','Sign-In account requests for your county appear here immediately.','check')}),
        {sub:'Submitted from Sign-In -> routed directly to respective County Office Administrator.'})}
      ${card(`Urgent Password Recovery Requests (${recoveries.length})`, table([
        {label:'Staff Account',render:r=>`<div class="cellname mono">${esc(r.username||r.identifier)}<span class="sm">${esc(r.contact||'Sign-In recovery')} · ${fmtDateTime(r.at)}</span></div>`},
        {label:'Routed County Admin',render:r=>`${badge(countyName(r.assignedCountyId||r.countyId||'kisumu'),'b-crit')}<div class="xs mono muted">${esc(r.assignedAdminUsername||(r.countyId==='homabay'?'homabay.admin':'kisumu.admin'))}</div>`},
        {label:'Context',render:r=>`<span class="xs">${esc(r.reason||'Urgent password reset requested from Sign-In screen')}</span>`},
        {label:'Stage',render:r=>badge(String(r.status||'open').replace(/_/g,' '),r.status==='approved_for_issuance'?'b-ok':'b-warn',false)},
        {label:'',cls:'act',render:r=>canActCounty?`<button class="btn btn-xs ${r.status==='approved_for_issuance'&&['countyadmin','program.admin'].includes(user.roleId)&&String(r.countyId||'').toLowerCase()===String(user.countyId||'').toLowerCase()?'btn-primary':'btn-ghost'}" data-act="county-resolve-rec" data-id="${esc(r.reference||r.id)}">${r.status==='approved_for_issuance'&&['countyadmin','program.admin'].includes(user.roleId)&&String(r.countyId||'').toLowerCase()===String(user.countyId||'').toLowerCase()?'Issue one-time code':'View shared approvals'}</button>`:badge('Awaiting office votes','b-warn')}
      ], recoveries, {empty:emptyState('No urgent password recoveries','Server-verified Sign-In recovery requests for your county appear here.','check')}),
        {sub:'A county administrator may issue a reset code only after all four offices approve and the Chief reauthenticates.'})}
    </div>` : '')
  + card('Organogram Account Directory', table([
      {label:'User & Mock Email Alias',render:u=>`<div class="row" style="gap:9px">${avatarFor(u.name,roleObj(u.roleId)?.accent)}<div class="cellname">${esc(u.name)}${u.seatTier&&u.seatTier!=='staff'?' '+badge(titleCase(u.seatTier),'b-info','nodot'):''}<span class="sm mono">${esc(u.username)}${u.email?' · '+esc(u.email):''}</span></div></div>`},
      {label:'Role / Designation',render:u=>`${badge(roleObj(u.roleId)?.name||u.roleId,'b-neutral','nodot')}<div class="xs muted">${esc(u.jobTitle||'')}</div>`},
      {label:'Department',render:u=>`<span class="small">${esc(deptName(u.departmentId))}</span>`},
      {label:'County',render:u=>`<span class="small">${esc(u.countyId?countyName(u.countyId):'Head Office')}</span>`},
      {label:'Activation',render:u=>u.unconfirmed||u.status==='unconfirmed'?badge('Unconfirmed seat','b-warn'):u.status==='locked'?badge('Locked','b-crit'):(u.active===false||['inactive','revoked'].includes(u.status))?badge('Inactive','b-crit'):(u.mustChange||u.status==='pending_activation'?badge('Pending 1st Login','b-warn'):badge('Activated','b-ok'))},
      {label:'Last login',render:u=>u.lastLogin?`<span class="xs">${fmtDateTime(u.lastLogin)}</span>`:'<span class="xs muted">Awaiting sign-in</span>'},
      {label:'',cls:'act',render:u=>`<div class="row" style="gap:5px;justify-content:flex-end">
        ${canSilentOverride&&u.id!==realActor.id?`<button class="btn btn-xs btn-ghost" data-act="silent-override-start" data-id="${esc(u.id)}" title="Inspect workspace & left-panel navigation silently (logged to System Audit)">${ic('eye',12)} Silent Override</button>`:''}
        ${user.roleId==='chief'&&user.id===realActor?.id&&u.roleId==='ccc.clinician'&&(OFFICIAL_ROSTER||[]).some(r=>r.username===u.username&&r.roleId==='ccc.clinician'&&r.unconfirmed)?`${u.unconfirmed&&u.status==='unconfirmed'?`<button class="btn btn-xs btn-ghost" data-act="referral-seat-confirm" data-id="${esc(u.id)}">Confirm clinician</button>`:''}<button class="btn btn-xs btn-ghost" data-act="referral-seat-recover" data-id="${esc(u.id)}">Recover initial credential</button>`:''}
        ${RBAC.has(user,'user.manage')&&u.id!==user.id?`<button class="btn btn-xs btn-ghost" data-act="manage-user" data-id="${u.id}">Manage</button>`:''}
      </div>`}
    ], us),
    {foot:`<span>${ic('lock',13)} Personal passwords are stored as salted one-way hashes and are not disclosed to the Chief System Administrator. An unused initial clinician credential has an encrypted, time-limited recovery copy. Silent overrides are permanently audited.</span>`});
}

function renderRoles(user){
  /* The list the capability checks actually use, not whatever rows arrived in
     the shared state. A row that claims a compiled id is named below instead of
     being displayed as if it were the configuration in force. */
  const roles = RBAC.catalogue();
  const shadowed = RBAC.shadowedCatalogueRows();
  const groups = [...new Set(Object.values(CAPS).map(c=>c.g))];
  return pageHead('Roles & permissions','Backend-enforced capability templates with geographic, departmental and record-level scope.',
    `<button class="btn btn-sm btn-ghost" data-act="export-matrix">${ic('download',14)} Export matrix</button>`)
  + `<div class="alert neutral" style="margin-bottom:16px">${ic('info',18)}<div><b>Separation of duties</b>
      <span class="small">The Chief System Administrator configures the platform but does not hold clinical authority by default. Audit is read-only. The Media & Information Governance function cannot restore a database unilaterally.</span></div></div>`
  + (shadowed.length ? `<div class="alert warn" style="margin-bottom:16px" role="status">${ic('info',18)}<div><b>${shadowed.length} role row${shadowed.length===1?'':'s'} in the shared state ${shadowed.length===1?'was':'were'} ignored</b>
      <span class="small">A row claiming a compiled role id (${esc([...new Set(shadowed.map(r=>r.id))].join(', '))}) cannot change that role here: the compiled catalogue defines it, the server never reads these rows for authority, and the generic write path now refuses them. The matrix below is the catalogue every check in this application actually uses.</span></div></div>` : '')
  + card('Role matrix', `<div class="tbl-wrap"><table class="tbl" style="min-width:900px">
      <thead><tr><th style="width:220px">Role</th><th>Scope</th>${groups.map(g=>`<th class="center" style="font-size:9.5px">${esc(g)}</th>`).join('')}<th class="right">Caps</th></tr></thead>
      <tbody>${roles.map(r=>{
        const perms = RBAC.expandedPerms(r.id);
        return `<tr><td><div class="cellname" style="font-size:12.5px">${esc(r.name)}<span class="sm">${esc(deptName(r.dept))}</span></div></td>
          <td><span class="xs muted">${r.scope.geo==='global'?'Organisation':r.scope.geo==='county'?'County':'Areas'} · ${esc(r.scope.records)}${r.scope.readOnly?' · read-only':''}</span></td>
          ${groups.map(g=>{
            const inG = Object.entries(CAPS).filter(([k,v])=>v.g===g).map(([k])=>k);
            const held = inG.filter(k=>perms.includes(k)).length;
            return `<td class="center">${held? `<span class="badge b-neutral nodot" style="font-size:9.5px">${held}/${inG.length}</span>`:'<span class="muted xs">-</span>'}</td>`;
          }).join('')}
          <td class="right"><b>${perms.length}</b></td></tr>`;
      }).join('')}</tbody></table></div>`,
      {foot:`<span>Every capability is enforced in the data layer. Hiding a navigation item is a usability measure, never the security control.</span>`});
}

function renderOrg(user){
  return pageHead('Organisation configuration','Counties, ministry areas, classifications and departments - all editable without code changes.')
  + ORG_NOTES.map(n=>`<div style="margin-bottom:12px">${alertBox(n.level==='crit'?'crit':n.level==='warn'?'warn':'info',n.title,`<span class="small">${esc(n.body)}</span>`)}</div>`).join('')
  + `<div class="grid g2" style="margin-top:6px">
    ${COUNTIES.map(c=>card(c.name, `<div class="row" style="margin-bottom:12px"><span class="chip">${c.areas.length} ministry areas</span><span class="chip">Code ${esc(c.code)}</span></div>
      ${table([
        {label:'Ministry area',render:a=>`<div class="cellname">${esc(a.name)}<span class="sm">${esc(a.id)}</span></div>`},
        {label:'Classification',render:a=>badge(AREA_CLASS_LABEL[a.cls], a.cls==='urban'?'b-info':'b-ok','nodot')},
        {label:'Patients',cls:'num',render:a=>DB.db.patients.filter(p=>p.areaId===a.id).length},
        {label:'',cls:'act',render:a=>`<button class="btn btn-xs btn-ghost" data-act="edit-area" data-id="${a.id}">Edit</button>`}
      ], c.areas)}
      <div class="row" style="margin-top:12px"><button class="btn btn-sm btn-ghost btn-block" data-act="add-area" data-county="${c.id}">${ic('plus',14)} Add ministry area</button></div>`,
      {sub:esc(c.code)+' county office'})).join('')}
  </div>`
  + card('Departments', `<div class="grid g3">${DEPARTMENTS.map(d=>`<div class="row" style="gap:11px;padding:10px;border:1px solid var(--line);border-radius:10px">
      <span style="width:10px;height:34px;border-radius:4px;background:${d.accent}"></span>
      <div><div class="small bold">${esc(d.name)}</div><div class="xs muted">${esc(d.short)} · ${DB.db.users.filter(u=>u.departmentId===d.id).length} accounts</div></div></div>`).join('')}</div>`,
    {sub:'Departments define workspace identity and default data partitions.'});
}

function renderWorkflows(user){
  const machine = (kind)=>{
    const cfg = WORKFLOW[kind];
    return `<div class="card" style="margin-bottom:16px"><div class="card-h"><h3>${esc(cfg.label)}</h3><div class="r">${badge(cfg.states.length+' states','b-neutral','nodot')}</div></div>
      <div class="card-b">
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:14px">${cfg.states.map((s,i)=>`
          <span class="chip" style="background:${i===0?'var(--accent-soft)':'var(--surface-2)'};border-color:${i===0?'var(--accent)':'var(--line)'}">${esc(cfg.labels[s])}</span>
          ${i<cfg.states.length-1?'<span class="muted xs">→</span>':''}`).join('')}</div>
        ${table([
          {label:'Action',render:t=>`<b class="small">${esc(t.label)}</b>`},
          {label:'From',render:t=>`<span class="xs muted">${t.from.map(s=>esc(cfg.labels[s])).join(', ')}</span>`},
          {label:'To',render:t=>badge(cfg.labels[t.to],'b-neutral','nodot')},
          {label:'Required capability',render:t=>`<span class="mono xs">${esc(t.cap)}</span>`},
          {label:'Controls',render:t=>`${t.needsReason?badge('reason','b-warn','nodot'):''} ${t.needsEvidence?badge('evidence','b-crit','nodot'):''} ${t.guard?badge('guard','b-info','nodot'):''}`}
        ], cfg.transitions)}
      </div></div>`;
  };
  return pageHead('Workflow configuration','Every state transition is capability-checked, guarded and audited. Workflows are configuration, not hard-coded screens.')
  + machine('patient') + machine('request');
}

/* ---------------- System health ---------------- */
function renderHealth(user){
  const integrity = AUDIT.verify();
  const failLogins = DB.db.audit.filter(a=>a.action==='auth.failed').length;
  const denials = DB.db.audit.filter(a=>a.action==='access.denied').length;
  const health = [
    { l:'Database', v:DB.db.meta.label||'Operational', tone:'ok', d:`${num(DB.stats().records)} records · schema v${DB.db.meta.schema}` },
    { l:'Storage', v: (DB.stats().bytes/1024/1024).toFixed(2)+' MB', tone:'ok', d: Store.durable? 'Persistent local storage':'Session memory (preview sandbox)' },
    { l:'Audit chain', v: integrity.unavailable?'Unavailable':integrity.ok?'Intact':'Broken', tone: integrity.unavailable?'warn':integrity.ok?'ok':'crit', d:integrity.unavailable?'Shared history withheld':`${integrity.entries} entries verified` },
    { l:'Last backup', v: DB.db.settings.backup.lastBackup? fmtDate(DB.db.settings.backup.lastBackup):'Never', tone: DB.db.settings.backup.lastBackup?'ok':'warn', d: DB.db.settings.backup.schedule+' schedule' },
    { l:'Monday automation', v: DB.db.settings.mondayReport.enabled?'Armed':'Paused', tone: DB.db.settings.mondayReport.enabled?'ok':'warn', d: 'Next '+fmtDateTime(REPORTS.mondayStatus().nextRun) },
    { l:'Local AI model', v: DB.db.settings.ai.provider==='local'?'Ollama configured':'External (blocked)','tone':'info', d: DB.db.settings.ai.ollama },
    { l:'Authentication failures', v: integrity.unavailable?'Unavailable':String(failLogins), tone: integrity.unavailable?'warn':failLogins>5?'warn':'ok', d:integrity.unavailable?'Shared history withheld':'Recorded in the audit trail' },
    { l:'Access denials', v: integrity.unavailable?'Unavailable':String(denials), tone:'info', d:integrity.unavailable?'Shared history withheld':'Authorisation enforcement events' }
  ];
  return pageHead('System health','Diagnostics are restricted to system administration and audit.')
  + `<div class="grid g4" style="margin-bottom:18px">${health.map(h=>kpi(h.l,h.v,h.d,h.tone)).join('')}</div>`
  + `<div class="grid g2">
      ${card('Data profile', table([
        {label:'Entity',render:r=>esc(r[0])},
        {label:'Records',cls:'num',render:r=>num(r[1])}
      ], [['Patients',DB.db.patients.length],['Visits',DB.db.visits.length],['PDCA cycles',DB.db.pdcas.length],['Hospital requests',DB.db.requests.length],['Transactions',DB.db.transactions.length],['Documents',DB.db.documents.length],['Users',DB.db.users.length],['Audit entries',integrity.unavailable?'Unavailable':DB.db.audit.length],['Archived reports',DB.db.reports.length]]))}
      ${card('Integrity checks', `<div class="col" style="gap:11px">
        ${[['Audit hash chain',integrity.unavailable?null:integrity.ok],['No orphan patient references',DB.db.visits.every(v=>DB.db.patients.some(p=>p.id===v.patientId))],
           ['No duplicate patient codes',new Set(DB.db.patients.map(p=>p.code)).size===DB.db.patients.length],
           ['All users have a valid role',DB.db.users.every(u=>!!roleObj(u.roleId))],
           ['Transactions linked to requests',DB.db.transactions.filter(t=>t.requestId).length+'/'+DB.db.transactions.length]]
          .map(([l,ok])=>`<div class="row" style="justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--line-2)">
            <span class="small">${esc(l)}</span>${ok===null?badge('Unavailable','b-warn'):ok?badge('Pass','b-ok'):badge('Review','b-warn')}</div>`).join('')}
      </div>`, {foot:`<span>${ic('info',13)} Run the security self-test for authorisation controls.</span>`,
        actions:`<button class="btn btn-xs btn-ghost" data-act="run-security-test">Run test</button>`})}
    </div>`;
}

function renderBackup(user){
  if(DB.db.meta?.backupHistoryUnavailable) return pageHead('Backup, validation and restore',
    'Shared browser backup copies are withheld because they may contain unscoped historical data. Stored copies have not been deleted. Creating, downloading, validating and restoring hosted copies is paused pending a server-controlled backup service.', '')
    + card('Shared backup history unavailable', '<p class="small">No conclusion can be drawn here about whether recoverable backups exist. Previously downloaded copies and cached data are not revoked.</p>');
  const b = DB.db.settings.backup;
  const backups = DB.db.backups||[];
  const pending = DB.db.approvals.filter(a=>a.status==='pending' && a.type==='database restore');
  const canOperate = RBAC.has(user,'system.backup')||RBAC.has(user,'system.restore');
  return pageHead('Backup, validation and restore',
    'Five stages, each with a written result. A copy is never assumed sound because a file exists, and a restore never overwrites the live database without passing validation, verification and a second signature.',
    canOperate?`<button class="btn btn-sm btn-primary" data-act="create-backup">${ic('database',15)} Take a backup now</button>`:'')
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Backups held', num(backups.length),'Inside this installation','','database')}
      ${kpi('Last backup', b.lastBackup?fmtDate(b.lastBackup):'Never', b.lastVerified?'Validated '+fmtDate(b.lastVerified):'Not yet validated', b.lastBackup?'ok':'warn','clock')}
      ${kpi('Last restore', b.lastRestore?fmtDate(b.lastRestore):'None', b.lastRestore?'Records replaced from a verified copy':'No restore has been executed','','refresh')}
      ${kpi('Awaiting second signature', num(pending.length),'Database restore',''+(pending.length?'warn':'ok'),'lock')}
    </div>`
  + card('The pipeline', `<div class="pipeline">${BACKUP_STEPS.map((s,i)=>`
      <div class="pipe-step"><span class="pipe-n">${i+1}</span><div><b>${esc(s)}</b><span>${esc([
        'A copy of the records with an integrity digest',
        'Structure, schema, audit chain and referential integrity',
        'The exact changes needed to move the copy to this version',
        'A rehearsal in isolation, with counts compared',
        'Dual approval, then apply and keep what was replaced'
      ][i])}</span></div></div>`).join('<div class="pipe-line"></div>')}</div>`,
    {sub:'Stages cannot be skipped. Activate is refused until Validate and Verify have both passed.'})
  + (pending.length? card('Awaiting the second signature', table([
      {label:'Operation',render:a=>badge(a.type,'b-warn','nodot')},
      {label:'Backup',render:a=>`<span class="mono">${esc(a.context?.backupId||'-')}</span>`},
      {label:'Requested by',render:a=>esc(userName(a.requestedBy))},
      {label:'At',render:a=>fmtDateTime(a.requestedAt)},
      {label:'Signatures',render:a=>`${a.approvals.length} of ${a.required} <span class="xs muted">(${a.approvals.map(x=>userName(x.userId).replace(/^Demo - /,'')).join(', ')})</span>`},
      {label:'',cls:'act',render:a=>`<button class="btn btn-xs btn-primary" data-act="approve-op" data-id="${a.id}" ${a.requestedBy===user.id?'disabled':''}>Approve</button>`}
    ], pending), {sub:'The requester cannot sign twice, and the executing officer must be a different person again where policy requires it.'}) : '')
  + card('Stored copies', table([
      {label:'Backup',render:x=>`<div class="cellname">${esc(x.id)}<span class="sm">${esc(x.label||'Manual')} · ${x.createdBy?esc(userName(x.createdBy)):'system'}</span></div>`},
      {label:'Taken',render:x=>`<span class="small">${fmtDateTime(x.at)}</span>`},
      {label:'Records',cls:'num',render:x=>`<span class="small">${x.counts? num(x.counts.patients||0)+' patients<br>'+num(x.counts.visits||0)+' visits':'-'}</span>`},
      {label:'Integrity',render:x=>`<span class="mono xs" title="Integrity digest">${esc(x.digest||x.hash||'-')}</span><div class="xs muted">${x.bytes?(x.bytes/1024).toFixed(0)+' KB':''}</div>`},
      {label:'Stage',render:x=>{const st=BACKUP.stageOf(x);return `<span class="badge ${st.tone==='ok'?'b-ok':st.tone==='crit'?'b-crit':st.tone==='warn'?'b-warn':'b-neutral'}">${esc(st.label)}</span>`;}},
      {label:'',cls:'act',render:x=>`<div class="row" style="gap:4px;flex-wrap:nowrap">
        ${canOperate?`<button class="btn btn-xs btn-ghost" data-act="backup-validate" data-id="${x.id}">Validate</button>`:''}
        ${canOperate?`<button class="btn btn-xs btn-ghost" data-act="backup-plan" data-id="${x.id}">Migrate plan</button>`:''}
        ${canOperate?`<button class="btn btn-xs btn-ghost" data-act="backup-verify" data-id="${x.id}">Verify</button>`:''}
        ${canOperate?`<button class="btn btn-xs btn-ghost" data-act="backup-activate" data-id="${x.id}">Activate</button>`:''}
        ${x.activation?.executed?`<button class="btn btn-xs btn-ghost" data-act="backup-execute" data-id="${x.activation.approvalId}" data-b="${x.id}">Run restore</button>`:''}
        <button class="btn btn-xs btn-ghost" data-act="backup-report" data-id="${x.id}">Report</button>
        <button class="btn btn-xs btn-ghost" data-act="download-backup" data-id="${x.id}">Download</button></div>`}
    ], backups, {empty:emptyState('No backups yet','Take a backup before any migration, import or restore.','database')}),
    {foot:`<span>${ic('lock',13)} Copies are held inside this installation and are included in every later backup. Download one to an off-device location as part of the weekly routine.</span>`})
  + `<div class="grid g2" style="margin-top:16px">
      ${card('What a restore does and does not do', `<div class="col" style="gap:9px">
        <div class="row" style="gap:8px;align-items:flex-start"><span style="color:var(--ok);flex:0 0 16px">${ic('check',15)}</span><span class="small">Replaces patient, clinical, care, hospital, finance, HR, fleet, media and target records with the copy.</span></div>
        <div class="row" style="gap:8px;align-items:flex-start"><span style="color:var(--ok);flex:0 0 16px">${ic('check',15)}</span><span class="small">Keeps the audit trail, the approval log and the account register as they stand, so a restore cannot rewrite history or change who may sign in.</span></div>
        <div class="row" style="gap:8px;align-items:flex-start"><span style="color:var(--ok);flex:0 0 16px">${ic('check',15)}</span><span class="small">Takes an automatic pre-restore snapshot first. Nothing is deleted by being replaced.</span></div>
        <div class="row" style="gap:8px;align-items:flex-start"><span style="color:var(--warn);flex:0 0 16px">${ic('alert',15)}</span><span class="small">Does not restore accounts, passwords or role templates. Account recovery is a separate, individually audited operation.</span></div>
      </div>`)}
      ${card('Routine', `<div class="col" style="gap:10px">
        <div class="spread"><span class="small">Schedule</span><b>${esc(titleCase(b.schedule||'daily'))}</b></div>
        <div class="spread"><span class="small">Retention</span><b>${esc(b.retention||'30 copies')}</b></div>
        <div class="spread"><span class="small">Off-device copy</span><b>${b.offDeviceAt?fmtDate(b.offDeviceAt):'Not recorded'}</b></div>
        <div class="divider"></div>
        <p class="small muted" style="margin:0">A backup held only on the same computer is not a backup. Download the weekly copy to the encrypted USB volume kept by the County Office Administrator, or to the approved off-site location named in the data protection policy.</p>
      </div>`, {actions:`<button class="btn btn-xs btn-ghost" data-act="go" data-v="settings">Backup settings</button>`})}
    </div>`;
}

/* ---------------- Settings ---------------- */
/* Superseded by views_settings.js renderSettings (13 grouped sections).
   Retained, not routed, so the earlier page can be inspected during review. */
function renderSettingsLegacy(user){
  const s = DB.db.settings;
  return pageHead('Settings','System configuration. Changes are audited and versioned.')
  + `<div class="grid g2">
      ${card('Appearance & behaviour', `
        <div class="field"><label>Department accent</label>
          <select class="input" data-set="accentMode">
            <option value="department" ${s.accentMode==='department'?'selected':''}>Follow department identity</option>
            <option value="lomamo" ${s.accentMode==='lomamo'?'selected':''}>LOMAMO crimson throughout</option>
          </select><div class="hint">Status colours (clinical red, financial amber, success green) are never overridden by theming.</div></div>
        <div class="field"><label>Density</label>
          <select class="input" data-set="density"><option value="comfortable" ${s.density==='comfortable'?'selected':''}>Comfortable (tablet)</option><option value="compact" ${s.density==='compact'?'selected':''}>Compact (desktop)</option></select></div>
        <div class="field"><label class="switch"><input type="checkbox" data-set="animations" ${s.animations?'checked':''}><span class="track"></span> Interface animation</label></div>
        <div class="field"><label class="switch"><input type="checkbox" data-set="sounds" ${s.sounds?'checked':''}><span class="track"></span> Notification sounds</label>
          <div class="hint">Sounds are suppressed during clinical and reconciliation workflows.</div></div>`)}
      ${card('Reporting automation', `
        <div class="field"><label class="switch"><input type="checkbox" data-set="mondayEnabled" ${s.mondayReport.enabled?'checked':''}><span class="track"></span> Generate Monday 08:00 EAT management reports</label></div>
        <div class="field"><label>Next scheduled run</label><input class="input" value="${fmtDateTime(REPORTS.mondayStatus().nextRun)}" disabled></div>
        <div class="field"><label>Last run</label><input class="input" value="${s.mondayReport.lastRun?fmtDateTime(s.mondayReport.lastRun):'Never'}" disabled></div>
        <div class="field"><label>Reporting cut-off</label><input class="input" data-set="reportCutoff" value="${esc(s.reportCutoff)}"></div>
        <div class="row"><button class="btn btn-sm btn-ghost" data-act="monday-now">${ic('refresh',14)} Run scheduled set now</button></div>`)}
      ${card('Local AI assistant', `
        <div class="field"><label class="switch"><input type="checkbox" data-set="aiEnabled" ${s.ai.enabled?'checked':''}><span class="track"></span> Enable assistant</label></div>
        <div class="field"><label>Provider</label><select class="input" data-set="aiProvider">
          <option value="local" ${s.ai.provider==='local'?'selected':''}>Local only (Ollama)</option>
          <option value="disabled" ${s.ai.provider==='disabled'?'selected':''}>Disabled</option></select>
          <div class="hint">External cloud providers are intentionally not offered. Patient data must not leave the organisation's control.</div></div>
        <div class="field"><label>Ollama endpoint</label><input class="input" data-set="ollama" value="${esc(s.ai.ollama)}"></div>
        <div class="field"><label>Model</label><input class="input" data-set="aiModel" value="${esc(s.ai.model)}"></div>
        <div class="row"><button class="btn btn-sm btn-ghost" data-act="probe-ai">${ic('pulse',14)} Test local model</button></div>`)}
      ${card('Security', `
        <div class="field"><label>Minimum password length</label><input class="input" type="number" data-set="pwMin" value="${s.security.passwordMinLength}"></div>
        <div class="field"><label>Idle lock (minutes)</label><input class="input" type="number" data-set="idle" value="${s.idleMinutes}"></div>
        <div class="field"><label class="switch"><input type="checkbox" data-set="sessionLock" ${s.security.sessionLock?'checked':''}><span class="track"></span> Lock session after inactivity</label></div>
        <div class="field"><label>Failed logins before lockout</label><input class="input" type="number" data-set="loginAttempts" value="${s.security.loginAttempts}"></div>
        <div class="divider"></div>
        <button class="btn btn-sm btn-danger" data-act="change-password">${ic('lock',14)} Change my password</button>`)}
    </div>`;
}

/* ---------------- Leadership ---------------- */
function renderExecutive(user){
  const ex = REPORTS.executive(user);
  const figs = COUNTIES.map(c=>({label:c.code, value:(()=>{try{return REPORTS.patientFigures(user,{countyId:c.id}).active.length}catch(e){return 0}})()}));
  return pageHead('Executive summary','Organisation-wide position within your authorised visibility.',
    `<button class="btn btn-sm btn-primary" data-act="generate" data-type="executive">${ic('file',14)} Generate report</button>`)
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Active patients', num(ex.counties.reduce((n,c)=>n+c.active,0)),'Both county offices','','users')}
      ${kpi('Discharged', num(ex.counties.reduce((n,c)=>n+c.discharged,0)),'Cumulative','info','check')}
      ${kpi('Hospital requests', num(ex.counties.reduce((n,c)=>n+c.requests,0)),'All time','','hospital')}
      ${kpi('Critical data findings', num(ex.quality.filter(q=>q.level==='crit').length),'Require correction', ex.quality.filter(q=>q.level==='crit').length?'crit':'ok','alert')}
    </div>`
  + `<div class="grid g2" style="margin-bottom:16px">
      ${card('Active caseload by county', barChart(figs))}
      ${card('County comparison', table([
        {label:'County',render:c=>`<div class="cellname">${esc(c.county.name)}<span class="sm">${c.county.areas.length} areas</span></div>`},
        {label:'Active',cls:'num',render:c=>num(c.active)},
        {label:'Discharged',cls:'num',render:c=>num(c.discharged)},
        {label:'Requests',cls:'num',render:c=>num(c.requests)},
        {label:'Budget',cls:'num',render:c=>money(c.budget)}
      ], ex.counties))}
    </div>`
  + (typeof STRATEGIC_PLAN !== 'undefined' ? `<div style="margin-bottom:16px">${STRATEGIC_PLAN.renderScorecard(user)}</div>` : '')
  + card('Organisational Governance & Assurance Register', `<div class="col" style="gap:11px">
      ${alertBox('warn','Governance policies require verification','<span class="small">Policy references and client checks do not prove adoption or enforcement across every console, document route or publication channel. Confirm current policies and access controls before relying on them.</span>')}
      ${alertBox('warn','Sensitive health-data safeguards require review','<span class="small">Hosted sensitive-field isolation, historical snapshots and complete access auditing are not established. Small-cell suppression alone does not prevent inference or prove legal compliance.</span>')}
      ${alertBox('warn','Homa Bay expansion & hospital receipt reconciliation','<span class="small">Continue verifying Homa Bay rural outreach service-area mapping and hospital focal-person structured eTIMS/receipt closures each week.</span>')}
      ${alertBox('warn','Scope assurance remains incomplete','<span class="small">Synthetic tests cover selected routes only; they do not establish complete cross-county or cross-department isolation.</span>')}
    </div>`);
}
function renderCompare(user){
  const ex = REPORTS.executive(user);
  const rows = ['active','discharged','requests'].map(k=>({
    label:titleCase(k),
    values:ex.counties.map(c=>({county:c.county.code, value:c[k]}))
  }));
  return pageHead('County comparison','Aggregate comparison only. Clinical detail remains restricted.')
  + `<div class="grid g2">${ex.counties.map(c=>card(c.county.name, `
      <div class="dl">
        <dt>Active patients</dt><dd>${num(c.active)}</dd>
        <dt>Discharged</dt><dd>${num(c.discharged)}</dd>
        <dt>Hospital requests</dt><dd>${num(c.requests)}</dd>
        <dt>Ministry areas</dt><dd>${c.county.areas.length}</dd>
        <dt>Monthly budget</dt><dd>${money(c.budget)}</dd>
      </div>`, {sub:esc(c.county.code)+' county office'}))
    .join('')}</div>`;
}

function registerCountyUrgentActions(){
  if(typeof ACTIONS === 'undefined') return;
  Object.assign(ACTIONS, {
    'county-approve-req': async d => {
      const actor=AUTH.user;
      if(!actor || !(RBAC.has(actor,'user.approve') || actor.roleId==='countyadmin' || actor.roleId==='chief')) return toast('Unauthorised','','err');
      const req=(DB.db.accountRequests||[]).find(a=>a.id===d.id);
      if(!req) return;
      if(typeof SYNC==='undefined' || !SYNC.available || !SYNC.available())
        return toast('Shared approval unavailable','Reconnect to the shared service before approving this request. No local account, password, activation code or approval was created.','warn');
      if(!SYNC.sessionToken)
        return toast('Shared sign-in required','Sign in to the shared service before approving this request. No local account, password, activation code or approval was created.','err');
      let response;
      try{
        response=await SYNC._json('api/credentials/activation',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({requestId:String(req.id),roleId:req.roleId||'caregiver'})});
      }catch(_e){ response={ok:false,body:{error:'The shared service could not confirm this approval. No local account or code was created.'}}; }
      if(!response?.ok || !response.body?.code)
        return toast('Approval not confirmed',response?.body?.error||'The shared service did not issue an onboarding code. Nothing was marked approved.','err');
      try{ await SYNC.pullFull({minRev:Number(response.body.rev)||0}); }catch(_e){}
      openModal({title:'One-time account activation',sub:response.body.name||req.name,
        body:`<div class="alert ok">${ic('check',16)}<div><b>Shared account approved</b><span class="small">The code is shown once. The service stores only a one-way digest.</span></div></div>
          <dl class="dl" style="margin-top:12px"><dt>Username</dt><dd class="mono">${esc(response.body.username)}</dd><dt>Activation code</dt><dd class="mono" style="user-select:all">${esc(response.body.code)}</dd><dt>Expires</dt><dd>${esc(response.body.expiresAt)}</dd></dl>
          <div class="note" style="margin-top:12px">Deliver this code directly to the verified applicant. It can be used once to set a private password.</div>`,
        footer:`<button class="btn btn-primary" data-act="close-modal">Done</button>`});
      render();
    },
    'county-decline-req': d => {
      const actor = AUTH.user;
      if(!actor || !(RBAC.has(actor,'user.approve') || actor.roleId==='countyadmin' || actor.roleId==='chief')) return toast('Unauthorised','','err');
      const req = (DB.db.accountRequests||[]).find(a=>a.id===d.id);
      if(!req) return;
      req.status = 'rejected';
      req.reviewedBy = actor.id;
      req.reviewedAt = todayISO();
      AUDIT.append({ actor:actor.id, action:'account.request.county_declined', entity:'accountRequest', entityId:req.id, detail:`Declined ${req.name}` });
      DB.save();
      toast('Account request declined', `${req.name} marked as declined.`, 'info');
      render();
    },
    'county-resolve-rec': async d => {
      const actor=AUTH.user;
      if(!actor || !(RBAC.has(actor,'user.approve') || actor.roleId==='countyadmin' || actor.roleId==='chief')) return toast('Unauthorised','','err');
      const rec=(DB.db.recoveryRequests||[]).find(r=>String(r.reference||r.id)===String(d.id));
      if(!rec) return;
      if(typeof SYNC==='undefined'||!SYNC.available||!SYNC.available())
        return toast('Shared recovery unavailable','Reconnect to the online service. No local vote, queue status, password or recovery code was changed.','warn');
      if(!SYNC.sessionToken)
        return toast('Shared sign-in required','Sign in to the shared service. No local password or recovery code was changed.','warn');
      const actorKey=countyRecoveryIssuerKey(actor),issuerToken=SYNC.sessionToken;
      const sameIssuer=()=>Boolean(AUTH.user&&countyRecoveryIssuerKey(AUTH.user)===actorKey&&SYNC.sessionToken===issuerToken);
      let response;
      try{response=await SYNC._json('api/credentials/recovery-queue',{method:'GET'});}
      catch(_e){response={ok:false,body:{error:'The server-owned recovery queue could not be loaded.'}};}
      if(!sameIssuer()) return toast('Recovery queue not shown','The signed-in account changed while the shared queue was loading. Refresh it from the current session.','warn');
      if(!response?.ok||!Array.isArray(response.body?.requests))
        return toast('Recovery queue unavailable',response?.body?.error||'No recovery decision was made.','warn');
      const row=response.body.requests.find(item=>String(item.reference)===String(rec.reference||rec.id));
      if(!row) return toast('Request not available','The shared service could not verify this request for the current account.','warn');
      if(row.status==='code_issued')
        return toast('Code already issued','This one-time code cannot be retrieved or reissued. If it expires unused, submit a new recovery request.','info');
      if(row.status!=='approved_for_issuance')
        return toast('Awaiting shared approvals',`${row.approvedCount}/${row.requiredApprovals} office approvals · ${String(row.status).replace(/_/g,' ')}. No code was issued.`, 'info');
      if(!['countyadmin','program.admin'].includes(actor.roleId))
        return toast('County issuer required','The request is approved. A county-scoped issuer must reauthenticate to deliver the code.','info');
      if(String(actor.countyId||'').toLowerCase()!==String(row.countyId||'').toLowerCase())
        return toast('Different county issuer required',`This request belongs to ${countyName(row.countyId)} County. No code was issued.`, 'info');
      openModal({title:'Issue one-time county recovery code',sub:`${row.username} · ${countyName(row.countyId)}`,narrow:true,
        body:`<form data-form="county-recovery-issue" id="countyRecoveryIssue"><input type="hidden" name="reference" value="${esc(row.reference)}">
          <div class="alert info"><div><b>Chief-confirmed approval</b><span class="small">The server verified four distinct office votes. Your county and private password will be checked again.</span></div></div>
          <div class="field" style="margin-top:12px"><label>Re-enter your private password</label><input class="input" name="password" type="password" autocomplete="current-password" required maxlength="256"></div>
          <button class="btn btn-primary" type="submit">Issue one-time code</button></form>`,
        footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>`});
    }
  });
  if(typeof FORMS!=='undefined') Object.assign(FORMS, {
    'county-recovery-issue': async d => {
      const actor=AUTH.user, reference=String(d.get('reference')||''), password=String(d.get('password')||'');
      if(!actor||!['countyadmin','program.admin'].includes(actor.roleId)) return toast('Not authorised','Only a county-scoped issuer can deliver a reset code.','err');
      if(typeof SYNC==='undefined'||!SYNC.available||!SYNC.available()||!SYNC.sessionToken)
        return toast('Shared recovery unavailable','Reconnect and sign in. No password, code or queue status was changed.','warn');
      const actorKey=countyRecoveryIssuerKey(actor),issuerToken=SYNC.sessionToken;
      const sameIssuer=()=>Boolean(AUTH.user&&countyRecoveryIssuerKey(AUTH.user)===actorKey&&SYNC.sessionToken===issuerToken);
      let response,code='';
      try{response=await SYNC._json('api/credentials/emergency',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({reference,password})});}
      catch(_e){response={ok:false,body:{error:'The shared service could not confirm code issuance. No code was delivered.'}};}
      if(!sameIssuer()){
        if(response?.body&&Object.hasOwn(response.body,'code')) response.body.code='';
        return toast('Code withheld','The issuer session changed while recovery was being processed. Any one-time code returned by the service cannot be retrieved.','warn');
      }
      if(!response?.ok||!response.body?.code){
        if(response?.body&&Object.hasOwn(response.body,'code')) response.body.code='';
        return toast('Code not issued',response?.body?.error||'The shared service did not issue a code.','err');
      }
      code=String(response.body.code);
      const username=String(response.body.username||'').trim().toLowerCase(),expiresAt=String(response.body.expiresAt||'');
      if(!/^EMG-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/.test(code)||!username||username.length>160||
          String(response.body.reference||'').toUpperCase()!==reference.toUpperCase()||
          !Number.isFinite(Date.parse(expiresAt))||Date.parse(expiresAt)<=Date.now()){
        response.body.code='';code='';
        return toast('Code not issued','The shared service returned an incomplete code-issuance response. No code was displayed.','err');
      }
      response.body.code='';
      try{await SYNC.pullFull({minRev:Number(response.body.rev)||0});}catch(_e){}
      if(!sameIssuer()){
        code='';
        return toast('Code withheld','The issuer session changed after code issuance. The one-time code cannot be retrieved.','warn');
      }
      closeModal(true);
      const issuerCounty=String(actor.countyId||'');
      openModal({title:'One-time recovery code',sub:`${username} · ${countyName(issuerCounty)}`,narrow:true,
        body:`<div class="alert ok"><div><b>Shared reset authorised</b><span class="small">Deliver this code directly to the verified account holder. It is shown once and cannot be recovered again.</span></div></div>
          <dl class="dl" style="margin-top:12px"><dt>Username</dt><dd class="mono">${esc(username)}</dd><dt>Recovery code</dt><dd class="mono" style="user-select:all">${esc(code)}</dd><dt>Expires</dt><dd>${esc(expiresAt)}</dd></dl>
          <p class="xs muted">The server retains only a one-way digest. Redemption changes the password and invalidates previous sessions.</p>`,
        footer:`<button class="btn btn-primary" data-act="close-modal">Done</button>`});
      code='';
      render();
    }
  });
}
