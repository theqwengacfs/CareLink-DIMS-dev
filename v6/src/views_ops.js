/* ============================================================
   views_ops.js - Hospital operations, finance, report centre
   and branded report documents.
   ============================================================ */

/* ---------------- Hospital requests ---------------- */
function renderRequests(user, params){
  const rows = repo.requests(user);
  const f = params.status||'';
  const shown = f? rows.filter(r=>r.status===f): rows;
  const counts = { submitted:rows.filter(r=>r.status==='submitted').length, approved:rows.filter(r=>r.status==='approved').length,
    assigned:rows.filter(r=>r.status==='assigned').length, completed:rows.filter(r=>r.status==='completed').length,
    closed:rows.filter(r=>['reconciled','closed'].includes(r.status)).length };
  const dueFollowUps = rows.filter(r=>['reconciled','completed','closed'].includes(r.status) && !r.postFollowUp);
  const pendingHospAck = rows.filter(r=>r.postFollowUp && !r.postFollowUp.hospitalAck);
  const followUpStrip = (typeof HOSP_FOLLOWUP!=='undefined' && (dueFollowUps.length || pendingHospAck.length)) ? card(
    'Post-Hospital Visit Caregiver Follow-Up & Hospital Department Feedback',
    `<div class="grid g2" style="gap:12px;margin-bottom:${pendingHospAck.length?'12px':'0'}">
      <div class="alert ${dueFollowUps.length?'warn':'ok'}" style="margin:0">${ic('hospital',17)}<div>
        <b>Caregiver Post-Visit Clinic Follow-Up Queue (${dueFollowUps.length} awaiting schedule)</b>
        <span class="small">Record MOPC, GOPC, SOPC, POPC, Physiotherapy or onward Facility Referral instructions and send live feedback to the Hospital Department.</span>
      </div></div>
      <div class="alert ${pendingHospAck.length?'info':'ok'}" style="margin:0">${ic('send',17)}<div>
        <b>Hospital Department Feedback Inbox (${pendingHospAck.length} awaiting acknowledgement)</b>
        <span class="small">Caregiver post-visit clinic bookings and recovery reports awaiting Hospital Focal / Case Manager acknowledgement.</span>
      </div></div>
    </div>
    ${pendingHospAck.length ? table([
      {label:'Request & Clinic', render:r=>`<div class="cellname">${esc(r.no||r.code)} · ${badge(r.postFollowUp.clinic,'b-info','nodot')}<span class="sm">${esc(r.postFollowUp.targetFacility||r.facility)}</span></div>`},
      {label:'Patient', render:r=>{const p=DB.db.patients.find(x=>x.id===r.patientId);if(!p) return '-';return donorMayNamePatient(user,p)?`<b>${esc(p.name)}</b><span class="xs muted" style="display:block">${esc(areaName(p.areaId))}</span>`:`<span class="muted">Not named to this account</span><span class="xs muted" style="display:block">${esc(areaName(p.areaId))}</span>`;}},
      {label:'Next Review', render:r=>`<span class="small mono">${fmtDate(r.postFollowUp.reviewDate)}</span>`},
      {label:'Caregiver Feedback to Hospital Dept', render:r=>`<span class="small">${esc(r.postFollowUp.feedbackToHospital)}</span>`},
      {label:'Hospital Dept Status', cls:'act', render:r=>HOSP_FOLLOWUP.canAck(user)
        ? `<button class="btn btn-xs btn-primary" data-act="ack-hosp-followup" data-id="${r.id}">${ic('check',12)} Acknowledge</button>`
        : badge('Sent to Hospital Dept','b-warn')}
    ], pendingHospAck.slice(0,8)) : ''}`,
    {sub:'Bridges hospital service & financial reconciliation directly to MOPC / GOPC / SOPC / Physiotherapy / Facility Referral care.'}
  ) : '';

  return pageHead('Hospital requests','Review recorded requests and verify each step through the authorised process.',
    RBAC.has(user,'hosp.request.create')?`<button class="btn btn-sm btn-primary" data-act="new-request">${ic('plus',15)} New request</button>`:'')
  + `<div class="alert warn" style="margin-bottom:16px">${ic('alert',16)}<div><b>Legacy workflow requires review</b><span class="small">A request or status is not proof of treatment, prescription, transport, payment or verified evidence. Use the authorised clinical and finance processes; do not delay urgent care for this system.</span></div></div>`
  + `<div class="grid g5" style="margin-bottom:16px">
      ${kpi('Awaiting clinical review', num(counts.submitted),'Medical Case Manager','warn','hospital')}
      ${kpi('Approved', num(counts.approved),'Awaiting assignment','','check')}
      ${kpi('In progress', num(counts.assigned),'With hospital focal person','info','route')}
      ${kpi('Evidence pending', num(counts.completed),'Served, unreconciled',counts.completed?'warn':'ok','receipt')}
      ${kpi('Reconciled & closed', num(counts.closed),`${dueFollowUps.length} due clinic follow-up`,'ok','check')}
    </div>`
  + followUpStrip
  + (typeof CLINIC_APPT_UI!=='undefined' ? CLINIC_APPT_UI.panel(user) : '')
  + card('', `<div class="tabs" style="margin-bottom:14px">
      <button class="tab ${!f?'active':''}" data-act="req-filter" data-status="">All <span class="ct">${rows.length}</span></button>
      ${['submitted','approved','assigned','completed','reconciled','closed','rejected'].map(s=>`<button class="tab ${f===s?'active':''}" data-act="req-filter" data-status="${s}">${WORKFLOW.request.labels[s]} <span class="ct">${rows.filter(r=>r.status===s).length}</span></button>`).join('')}
    </div>
    ${PAGER.tabs([['','All']].concat(['submitted','approved','assigned','completed','reconciled','closed','rejected'].map(x=>[x,WORKFLOW.request.labels[x]])), f||'', 'req-filter', '', 'status')}
    ${table([
      {label:'Request',render:r=>{const _rp=DB.db.patients.find(x=>x.id===r.patientId);
        /* `reason` is free text and routinely names the patient: "DEMO Patient
           001 transport to JOOTRH, mother accompanying". Same class as the
           caregiver note body - a detector over recorded identifiers cannot see
           it. Leak 29. The request number is not identifying, so it stays. */
        const _mayId=donorMayNamePatient(user,_rp);
        return `<div class="cellname">${esc(r.no)}<span class="sm">${esc(_mayId?r.reason.slice(0,58):'Reason withheld with the patient’s identity')}</span></div>`;}},
      {label:'Patient',render:r=>{const p=DB.db.patients.find(x=>x.id===r.patientId);if(!p) return '-';return donorMayNamePatient(user,p)?`<span class="small">${esc(p.name)}</span><span class="xs muted" style="display:block">${esc(areaName(p.areaId))}</span>`:`<span class="small muted">Not named to this account</span><span class="xs muted" style="display:block">${esc(areaName(p.areaId))}</span>`;}},
      {label:'Facility & Follow-Up',render:r=>`<span class="small">${esc(r.facility)}</span>${r.postFollowUp?`<div style="margin-top:3px">${badge(r.postFollowUp.clinic+' · '+fmtDate(r.postFollowUp.reviewDate), r.postFollowUp.hospitalAck?'b-ok':'b-info','nodot')}</div>`:''}`},
      {label:'Priority',render:r=>badge(titleCase(r.priority),r.priority==='critical'?'b-crit':r.priority==='urgent'?'b-warn':'b-neutral')},
      {label:'Transport',render:r=>r.transport?.required?badge(money(r.transport.fare),'b-info','nodot'):'<span class="muted xs">-</span>'},
      {label:'Clinic date (TCA)',render:r=>{
        const a=(typeof CLINIC_APPT!=='undefined')?CLINIC_APPT.forRequest(r):null;
        if(!a) return `<span class="muted xs">none recorded</span>`;
        const d=CLINIC_APPT.daysFrom(a.date, todayISO());
        return `<span class="small mono">${fmtDate(a.date)}</span><span class="xs" style="display:block">${esc(CLINIC_APPT.short(a.clinic)||'clinic not stated')}${d!==null?` · ${d<0?Math.abs(d)+'d overdue':d===0?'today':'in '+d+'d'}`:''}</span>`;
      }},
      {label:'Status',render:r=>rBadge(r.status)},
      {label:'Submitted',render:r=>`<span class="small">${fmtDate(r.submittedAt)}</span>`},
      {label:'',cls:'act',render:r=>`<div class="row" style="gap:5px;justify-content:flex-end">
        ${typeof HOSP_FOLLOWUP!=='undefined' && HOSP_FOLLOWUP.canRecord(user) && ['completed','reconciled','closed'].includes(r.status)
          ? `<button class="btn btn-xs ${r.postFollowUp?'btn-ghost':'btn-primary'}" data-act="open-hosp-followup" data-id="${r.id}">${r.postFollowUp?'Follow-up ✓':'Follow-up'}</button>` : ''}
        <button class="btn btn-xs ${r.status==='submitted'&&RBAC.has(user,'hosp.request.review')?'btn-primary':'btn-ghost'}" data-act="open-request" data-id="${r.id}">Open</button>
      </div>`}
    ], shown.slice(0,60), {emptyMsg:'No requests in this state.', click:true, rowAttr:r=>`data-act="open-request" data-id="${r.id}"`})}`,
    {foot:`<span>${ic('info',13)} Medical approval ≠ transport approval ≠ financial authorisation ≠ payment ≠ reconciliation ≠ clinic follow-up.</span>`});
}

function renderLiaison(user){
  const mine = repo.requests(user);
  const active = mine.filter(r=>r.status==='assigned');
  const done = mine.filter(r=>r.status==='completed');
  const feedbackItems = mine.filter(r=>r.postFollowUp);
  const unacked = feedbackItems.filter(r=>!r.postFollowUp.hospitalAck);
  // A form describes a recorded encounter, not a confirmed current admission.
  // Restrict the panel to patients in this focal person's assignments and the
  // existing form visibility policy; never infer an outpatient from missing data.
  const assignedPatientIds=new Set(mine.map(r=>r.patientId).filter(Boolean));
  const forms=(typeof FORMSX!=='undefined' ? FORMSX.records(user) : [])
    .filter(r=>assignedPatientIds.has(r.patientId) && ['submitted','verified'].includes(r.status));
  const hospitalForms=kind=>forms.filter(r=>r.kind===kind);
  const formSection=(kind,title)=>card(title,table([
    {label:'Patient',render:r=>esc((DB.db.patients||[]).find(p=>p.id===r.patientId)?.name||'Patient not available')},
    {label:'Recorded visit date',render:r=>r.visitDate?esc(fmtDate(r.visitDate)):'Not recorded'},
    {label:'Form status',render:r=>esc(titleCase(r.status))},
    {label:'',cls:'act',render:r=>`<button class="btn btn-xs btn-ghost" data-act="open-form" data-id="${esc(r.id)}">Open form</button>`}
  ],hospitalForms(kind),{emptyMsg:'No accessible submitted or verified forms of this type.'}));
  return pageHead('Focal person assignments','Only assignments made to you are visible, plus live post-visit caregiver clinic feedback (MOPC, GOPC, SOPC, Physiotherapy, Facility Referral).',
    '')
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Active assignments', num(active.length),'Record service after the visit','','route')}
      ${kpi('Evidence to submit', num(done.length),'Receipts & clinical report',done.length?'warn':'ok','receipt')}
      ${kpi('Caregiver clinic feedback', num(unacked.length), `${feedbackItems.length} total MOPC/GOPC/Physio notes`, unacked.length?'info':'ok','send')}
      ${kpi('Completed', num(mine.filter(r=>['reconciled','closed'].includes(r.status)).length),'Reconciled or closed','ok','check')}
    </div>
    ${typeof EPISODES_UI!=='undefined' ? EPISODES_UI.desk(user) : ''}
    ${typeof EPISODES_UI!=='undefined' ? EPISODES_UI.ledger(user) : ''}
    <div class="alert warn" role="alert" style="margin-bottom:14px">${ic('info',15)}<div><b>Form types are not admission status</b><span class="small">Inpatient and outpatient sections below show submitted or verified forms for patients with assignments visible to you. They are historical form types: the same patient may appear in both. Inpatient-only support is issued only while an admission episode is open above; otherwise check the current facility record.</span></div></div>
    <div class="grid g2" style="margin-bottom:16px">
      ${formSection('hospital_inpatient','Recorded inpatient forms')}
      ${formSection('hospital_outpatient','Recorded outpatient forms')}
    </div>
    ${feedbackItems.length ? card('Caregiver Post-Visit Clinic & Referral Feedback Queue', table([
      {label:'Request', render:r=>`<div class="cellname">${esc(r.no||r.code)}<span class="sm">${esc(r.postFollowUp.targetFacility||r.facility)}</span></div>`},
      {label:'Patient', render:r=>{const p=DB.db.patients.find(x=>x.id===r.patientId);if(!p) return '-';return donorMayNamePatient(user,p)?esc(p.name):'<span class="muted">Not named to this account</span>';}},
      {label:'Clinic / Action', render:r=>badge(r.postFollowUp.clinic,'b-info','nodot')},
      {label:'Review Date', render:r=>fmtDate(r.postFollowUp.reviewDate)},
      {label:'Caregiver Feedback', render:r=>`<span class="small">${esc(r.postFollowUp.feedbackToHospital)}</span>`},
      {label:'Status', cls:'act', render:r=>r.postFollowUp.hospitalAck
        ? badge('Acknowledged','b-ok')
        : `<button class="btn btn-xs btn-primary" data-act="ack-hosp-followup" data-id="${r.id}">${ic('check',12)} Acknowledge</button>`}
    ], feedbackItems.slice(0,12)), {sub:'Direct feedback from field caregivers following hospital service and financial reconciliation.'}) : ''}
    <div class="grid g2">${active.concat(done).map(r=>{
      const p=DB.db.patients.find(x=>x.id===r.patientId);
      return `<div class="card"><div class="card-b">
        <div class="spread"><div><div class="bold">${esc(r.no)}</div><div class="xs muted">${esc(r.facility)}</div></div>${rBadge(r.status)}</div>
        <div class="divider"></div>
        <div class="dl"><dt>Patient</dt><dd>${esc(p?.name||'-')}</dd>
          <dt>Appointment</dt><dd>${fmtDate(r.preferredDate)}</dd>
          <dt>Transport</dt><dd>${r.transport?.required?money(r.transport.fare)+' · '+r.transport.persons+' person(s)':'Not requested'}</dd>
          <dt>Reason</dt><dd style="text-align:right;max-width:60%">${esc(r.reason)}</dd></div>
        <div class="row" style="margin-top:14px">${r.status==='assigned'?`<button class="btn btn-sm btn-primary btn-block" data-act="open-request" data-id="${r.id}">Record hospital service</button>`:`<button class="btn btn-sm btn-ghost btn-block" data-act="open-request" data-id="${r.id}">Open case</button>`}</div>
      </div></div>`;
    }).join('')||emptyState('No active assignments','Assignments appear here once the Medical Case Manager approves and assigns a request.','route')}</div>`;
}

function renderRecon(user){
  const tx = repo.transactions(user);
  const open = tx.filter(t=>t.status!=='reconciled');
  const e = REPORTS.expenditure(user,{});
  return pageHead('Receipt reconciliation','Every expenditure links to a patient, hospital request, county office and budget line.',
    `<button class="btn btn-sm btn-ghost" data-act="generate" data-type="expenditure">${ic('file',14)} Expenditure report</button>`)
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Transactions', num(tx.length), e.period.label,'','receipt')}
      ${kpi('Awaiting reconciliation', num(open.length),'Requires evidence review',open.length?'warn':'ok','clock')}
      ${kpi('Missing receipts', num(tx.filter(t=>!t.receipt).length),'Blocked from reconciliation',tx.filter(t=>!t.receipt).length?'crit':'ok','alert')}
      ${kpi('Reconciled value', money(tx.filter(t=>t.status==='reconciled').reduce((n,t)=>n+t.amount,0)),'Verified against evidence','ok','check')}
    </div>`
  + (e.flags.length? `<div style="margin-bottom:16px">${e.flags.slice(0,6).map(f=>`<div class="alert ${f.level==='crit'?'crit':'warn'}" style="margin-bottom:9px">${ic('alert',17)}<div><b>${esc(f.level==='crit'?'Exception':'Evidence gap')}</b><span class="small">${esc(f.text)}</span></div></div>`).join('')}</div>`:'')
  + card('Reconciliation queue', table([
      {label:'Transaction',render:t=>`<div class="cellname">${esc(t.no)}<span class="sm">${esc(t.payee)} · ref ${esc(t.ref||'-')}</span></div>`},
      {label:'Patient',render:t=>{const _p=DB.db.patients.find(p=>p.id===t.patientId);return esc(donorMayNamePatient(user,_p)?(_p.name||'-'):'Not named to this account');}},
      {label:'Category',render:t=>badge(titleCase(t.category),'b-neutral')},
      {label:'Amount',cls:'num',render:t=>money(t.amount)},
      {label:'Receipt',render:t=>t.receipt?badge('Attached','b-ok'):badge('Missing','b-crit')},
      {label:'Status',render:t=>badge(titleCase(t.status),t.status==='reconciled'?'b-ok':'b-warn')},
      {label:'',cls:'act',render:t=>t.status==='reconciled'?'':`<button class="btn btn-xs btn-primary" data-act="reconcile-tx" data-id="${t.id}">Reconcile</button>`}
    ], open, {empty:emptyState('Nothing to reconcile','All transactions in your scope are reconciled.','check')}),
    {foot:'<span>Pasted payment messages are not proof of payment. A structured record with a transaction reference is required.</span>'});
}

/* ---------------- Finance ---------------- */
function renderFinance(user, params){
  if(params && params.viewMode){ APPX.chartViewMode = params.viewMode; if(typeof COST_STATE!=='undefined') COST_STATE.viewMode = params.viewMode; }
  const tblMode = (typeof isChartTableMode==='function' && isChartTableMode());
  const e = REPORTS.expenditure(user,{ countyId: params.county });
  const activeRows = e.rows.filter(r=>r.budget>0 || r.paid>0 || r.committed>0);
  const colours = typeof chartColours==='function' ? chartColours(activeRows.length||6) : CHART_PALETTE;
  return pageHead('Expenditure & Financial Position', `${e.period.label} · ${countyName(e.countyId)||'All authorised counties'}`,
    `<div class="row" style="gap:8px;flex-wrap:wrap">
      ${roleObj(user.roleId)?.scope?.geo==='global'?`<select class="input" aria-label="County" style="width:auto" data-filter="county" data-view="finance">
        <option value="all">All counties</option>${COUNTIES.map(c=>`<option value="${c.id}" ${params.county===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select>`:''}
      <button class="btn btn-sm ${tblMode?'btn-primary':'btn-ghost'}" data-act="toggle-chart-table-mode">${ic('columns',14)} ${tblMode?'Charts & tables view':'View all as tables'}</button>
      ${RBAC.has(user,'admin.ops')?`<button class="btn btn-sm btn-ghost" data-act="go" data-v="adminops">${ic('calendar',14)} Admin Operations & 9th Statutory</button>`:''}
      <button class="btn btn-sm btn-ghost" data-act="export-finance">${ic('download',14)} CSV</button>
      <button class="btn btn-sm btn-primary" data-act="generate" data-type="expenditure">${ic('file',14)} Generate report</button>
    </div>`)
  + `<div class="alert warn" role="alert"><div><b>Unverified financial estimates</b><span class="small">The figures below are derived from legacy client records, not a server-owned approved ledger. Budget sums combine stored periods and versions; comparisons and projections do not represent a valid period budget or available balance. Category totals may omit unallocated transactions. Status and receipt fields do not verify payment or evidence. Do not rely on these figures for authorization, reconciliation or commitments.</span></div></div>`
  + `<div class="grid g5" style="margin-bottom:16px">
      ${kpi('Budget for period', 'Not verified', 'Stored periods and versions require review','warn','layers')}
      ${kpi('Committed', money(e.tot.committed),'Recorded, not verified','info','clock')}
      ${kpi('Paid', money(e.tot.paid),'Recorded, not verified','','wallet')}
      ${kpi('Reconciled', money(e.tot.reconciled),'Recorded status only; included in paid','info','check')}
      ${kpi('Available balance', 'Not verified', 'Do not use to authorize spending','warn','layers')}
    </div>`
  + (typeof budgetVsActualBoard==='function' ? `<div style="margin-bottom:16px">${card('Legacy expenditure comparison · unverified',
      budgetVsActualBoard(activeRows.map((r,i)=>({
        label:r.cat.name, sub:r.cat.group, budget:r.budget, spent:r.paid, committed:r.committed, color:colours[i%colours.length]
      })), { totalBudget:e.tot.budget, totalSpent:e.tot.paid, showCommitted:true, periodLabel:e.period.label }),
      {sub:'Client-derived categories and statuses require independent review.'})}</div>` : '')
  + `<div class="grid g2" style="margin-bottom:16px">
      ${card('Paid expenditure mix by category', chartDonut(
        activeRows.filter(r=>r.paid>0).map((r,i)=>({ label:r.cat.name.split(' (')[0], value:Math.round(r.paid), color:colours[i%colours.length] })),
        { title:'Paid expenditure by category', fmt:v=>money(v), centerLabel:'TOTAL PAID', centerValue:money(e.tot.paid) }
      ), {sub:'Clean symmetrical category share with full table view below.'})}
      ${card('Budget vs Paid & Committed', chartGrouped({
        labels:activeRows.slice(0,8).map(r=>r.cat.name.split(' (')[0].slice(0,15)),
        series:[
          { label:'Budget', values:activeRows.slice(0,8).map(r=>Math.round(r.budget)), color:CHART_PALETTE[0] },
          { label:'Paid', values:activeRows.slice(0,8).map(r=>Math.round(r.paid)), color:CHART_PALETTE[3] },
          { label:'Committed', values:activeRows.slice(0,8).map(r=>Math.round(r.committed)), color:CHART_PALETTE[1] }
        ],
        fmt:v=>money(v), title:'Budget vs paid and committed', labelHead:'Budget category', height:236
      }), {sub:'Recorded amounts compared with legacy budget entries; not verified.'})}
    </div>`
  + `<div class="grid g2" style="margin-bottom:16px">
      ${card('Budget utilisation by category', activeRows.filter(r=>r.budget).map(r=>`
        <div style="margin-bottom:12px">
          <div class="spread" style="margin-bottom:4px"><span class="small bold">${esc(r.cat.name)}</span>
            <span class="xs mono muted">${money(r.paid)} / ${money(r.budget)} (${r.usedPct}%)</span></div>
          <div class="progress ${r.usedPct>95?'crit':r.usedPct>80?'warn':'ok'}"><i style="width:${clamp(r.usedPct,0,100)}%"></i></div>
        </div>`).join('') || emptyState('No budget lines configured','Add versioned budget lines to track utilisation.','layers'),
        {sub:'Recorded amounts compared with the stored budget label; not verified'})}
      ${card('Month-end projection & Operational cadence', `<div class="dl">
          <dt>Days elapsed</dt><dd class="mono">${e.daysElapsed} of ${e.daysInMonth}</dd>
          <dt>Spend to date</dt><dd class="mono">${money(e.tot.paid+e.tot.committed)}</dd>
          <dt>Projected month-end</dt><dd class="mono"><b>${money(e.projected)}</b></dd>
          <dt>Variance vs budget</dt><dd class="mono">${money(e.tot.budget-e.projected)}</dd>
          <dt>Supporting evidence</dt><dd class="mono">${e.tx.filter(t=>t.receipt).length}/${e.tx.length} receipts</dd>
        </div>
        <div class="divider"></div>
        ${note('Daily PAYG patient expenses & daily staff transport, weekly supplier runs, 9th-of-month statutory remittances (SHIF, PAYE, KRA, NSSF), and monthly Operational Expenses are managed in County & Head Office Admin Operations.','info')}`)}
    </div>`
  + card('Category detail (symmetrical ledger)', `<div class="tbl-wrap"><table class="tbl align-sym">
      <thead><tr><th>Category</th><th class="num">Budget</th><th class="num">Committed</th><th class="num">Paid</th><th class="num">Reconciled</th><th class="num">Remaining</th><th class="num">Used</th><th class="num">Docs</th></tr></thead>
      <tbody>${e.rows.map(r=>`<tr>
        <td><div class="cellname">${esc(r.cat.name)}<span class="sm">${esc(r.cat.group)}</span></div></td>
        <td class="num mono">${money(r.budget)}</td>
        <td class="num mono">${money(r.committed)}</td>
        <td class="num mono">${money(r.paid)}</td>
        <td class="num mono">${money(r.reconciled)}</td>
        <td class="num mono"><b>${money(r.remaining)}</b></td>
        <td class="num mono">${r.usedPct}%</td>
        <td class="num">${r.missingReceipt?badge(r.missingReceipt+' missing','b-warn','nodot'):badge('OK','b-ok','nodot')}</td>
      </tr>`).join('')}</tbody>
      <tfoot><tr class="ct-total-row">
        <td><b>Total</b></td>
        <td class="num mono"><b>${money(e.tot.budget)}</b></td>
        <td class="num mono"><b>${money(e.tot.committed)}</b></td>
        <td class="num mono"><b>${money(e.tot.paid)}</b></td>
        <td class="num mono"><b>${money(e.tot.reconciled)}</b></td>
        <td class="num mono"><b>${money(e.tot.remaining)}</b></td>
        <td class="num mono"><b>${pct(e.tot.paid+e.tot.committed,e.tot.budget)}%</b></td>
        <td class="num"></td>
      </tr></tfoot>
    </table></div>`,
    {foot:`<span>${ic('shield',13)} County offices see only their own financial records; organisation-wide consolidation requires explicit authorisation.</span>`});
}
function renderBudget(user){
  const rows = repo.budget(user);   /* scoped: a county administrator sees only their own county */
  const e = REPORTS.expenditure(user, {});
  return pageHead('Budget lines & expenditure against budget','Legacy budget entries and client-derived comparisons; amounts and versions require independent review.',
    `<div class="row" style="gap:8px">${RBAC.has(user,'admin.ops')?`<button class="btn btn-sm btn-ghost" data-act="go" data-v="adminops" data-tab="annual">${ic('calendar',14)} Annual Budgeting & Societies</button>`:''}
    ${RBAC.has(user,'finance.budget.manage')?`<button class="btn btn-sm btn-primary" data-act="edit-budget">${ic('plus',15)} New budget version</button>`:''}</div>`)
  + `<div class="alert warn" role="alert"><div><b>Legacy budget figures are unverified</b><span class="small">These client-derived amounts are not a server-owned approved ledger or verified live spend. Versions, approvals, reconciliation and historical period integrity are not established. Do not use this view to authorize commitments.</span></div></div>`
  + (typeof budgetVsActualBoard==='function' ? `<div style="margin-bottom:16px">${card('Legacy budget comparison · unverified',
      budgetVsActualBoard(e.rows.filter(r=>r.budget>0||r.paid>0||r.committed>0).map(r=>({
        label:r.cat.name, sub:r.cat.group, budget:r.budget, spent:r.paid, committed:r.committed
      })), { totalBudget:e.tot.budget, totalSpent:e.tot.paid, showCommitted:true, periodLabel:e.period.label }))}</div>` : '')
  + card('Versioned budget register', table([
      {label:'County',render:b=>esc(countyName(b.countyId))},
      {label:'Category',render:b=>esc(BUDGET_CATEGORIES.find(c=>c.id===b.line)?.name||b.line)},
      {label:'Period',render:b=>esc(b.period)},
      {label:'Amount',cls:'num',render:b=>money(b.amount)},
      {label:'Version',cls:'num',render:b=>`v${b.version}`},
      {label:'Effective from',render:b=>fmtDate(b.effectiveFrom)},
      {label:'Set by',render:b=>`<span class="small">${esc(userName(b.setBy).replace(/^Demo - /,''))}</span>`}
    ], rows),
    {foot:'<span>Stored version labels and audit entries do not establish approval or immutable historical reporting.</span>'})
  + (typeof SPECIAL_BUDGETS!=='undefined' ? SPECIAL_BUDGETS_UI.section(user) : '')
  + (typeof BUDGET_FORECAST!=='undefined' ? `<div style="margin-top:16px">${BUDGET_FORECAST.panel(user, {countyId:user.countyId, period:todayISO().slice(0,7)})}</div>` : '');
}

const SPECIAL_BUDGETS_UI = {
  section(user){
    const countyId = user.countyId || 'kisumu';
    const period = todayISO().slice(0,7);
    const led = SPECIAL_BUDGETS.ledger(DB.db, user, {countyId, period});
    const ev = SPECIAL_BUDGETS.evidenceAudit(DB.db, user, {countyId, period});
    const end = SPECIAL_BUDGETS.monthEnd(DB.db, user, {countyId});
    const body = !led.ok ? `<div class="alert warn" role="alert"><div><b>Special budget ledger not available to you</b><span class="small">${esc(led.msg)}</span></div></div>`
      : `<div class="grid g3" style="margin-bottom:12px">
          ${kpi('Registered lines', num(led.rows.length), `KES ${num(led.totals.budget)} for ${period}`, '', 'chart')}
          ${kpi('Paid from the register', money(led.totals.paid), `${led.overBudget.length} line(s) over budget`, led.overBudget.length?'warn':'ok','receipt')}
          ${kpi('Days to month end', num(end.ok?end.daysRemaining:0), end.ok?`KES ${num(end.committed)} committed and unpaid`:'', (end.ok&&end.daysRemaining<=5)?'warn':'info','calendar')}
        </div>
        ${table([
          {label:'Line',render:r=>`<b>${esc((BUDGET_CATEGORIES.find(c=>c.id===r.line)||{}).name||r.line)}</b>`},
          {label:'Budget',cls:'num',render:r=>money(r.budget)},
          {label:'Version',cls:'num',render:r=>`v${r.version}`},
          {label:'Paid',cls:'num',render:r=>r.spendReadable?money(r.paid):'<span class="muted xs">not readable</span>'},
          {label:'Remaining',cls:'num',render:r=>r.spendReadable?money(r.remaining):'-'},
          {label:'Missing receipts',cls:'num',render:r=>r.spendReadable?num(r.missingReceipt):'-'},
        ], led.rows, {emptyMsg:'No special budget line is registered for this month.'})}
        ${ev.ok ? `<div class="alert ${ev.totals.missingReceipt||ev.totals.missingProof?'warn':'info'}" role="status" style="margin-top:12px"><div><b>Evidence in the record for ${period}</b>
          <span class="small">${num(ev.totals.count)} recorded entries · ${num(ev.totals.missingReceipt)} without a receipt (${money(ev.totals.missingReceiptAmount)}) · ${num(ev.totals.missingProof)} without a payment reference. ${esc(ev.note)}</span></div></div>`
          : `<div class="xs muted" style="margin-top:12px">${esc(ev.msg)}</div>`}
        <div class="xs muted" style="margin-top:8px">${esc(led.note)}</div>`;
    return `<div style="margin-top:16px">${card(`Special budget ledger · ${period}`, body)}</div>`;
  }
};
function renderProcurement(user){
  const suppliers = (typeof ADMIN_OPS!=='undefined') ? ADMIN_OPS.scopedList(user, 'adminOpsSuppliers') : [];
  const totalScheduled = suppliers.reduce((n,s)=>n+(Number(s.amount)||0),0);
  const paidSuppliers = suppliers.filter(s=>s.status==='paid');
  return pageHead('Procurement & Weekly Supplier Schedule',
    'Links approved Monday procurement needs, foodbag & medical requisitions, and weekly supplier settlement schedules.',
    `<div class="row" style="gap:8px;flex-wrap:wrap">
      ${RBAC.has(user,'monday.meeting')?`<button class="btn btn-sm btn-ghost" data-act="go" data-v="monday">${ic('users',14)} Monday Procurement</button>`:''}
      <button class="btn btn-sm btn-ghost" data-act="go" data-v="foodbudget">${ic('clipboard',14)} Projected Food Budget</button>
      ${RBAC.has(user,'admin.ops')?`<button class="btn btn-sm btn-primary" data-act="go" data-v="adminops" data-tab="daily_weekly">${ic('plus',14)} Weekly Supplier Payments</button>`:''}
    </div>`)
  + `<div class="grid g3" style="margin-bottom:16px">
      ${kpi('Weekly supplier batches', num(suppliers.length), 'Scoped to your county authority', 'info', 'package')}
      ${kpi('Total scheduled value', money(totalScheduled), 'Weekly supplier cycle', '', 'wallet')}
      ${kpi('Settled & receipted', num(paidSuppliers.length), money(paidSuppliers.reduce((n,s)=>n+(Number(s.amount)||0),0)), 'ok', 'check')}
    </div>`
  + card('Weekly Supplier & Procurement Register', suppliers.length ? table([
      {label:'Ref / Week', render:r=>`<div class="cellname">${esc(r.ref||r.id)}<span class="sm">${esc(r.weekLabel||fmtDate(r.date))}</span></div>`},
      {label:'County', render:r=>esc(countyName(r.countyId))},
      {label:'Supplier & Category', render:r=>`<b>${esc(r.supplier)}</b><div class="xs muted">${esc(r.category||'Foodbags & Supplies')}</div>`},
      {label:'Invoice Ref', render:r=>`<span class="mono xs">${esc(r.invoiceNo||'-')}</span>`},
      {label:'Amount', cls:'num', render:r=>`<b class="mono">${money(r.amount)}</b>`},
      {label:'Status', render:r=>badge(titleCase(r.status||'scheduled'), r.status==='paid'?'b-ok':'b-warn')}
    ], suppliers) : emptyState('Register ready','Procurement requests and weekly supplier payments appear here once scheduled in Admin Operations or Monday Meeting.','package'),
    {sub:'Supplier payments are settled weekly against verified invoices and linked budget lines.'});
}

/* ---------------- Report centre ---------------- */
function renderReports(user){
  /* The cards come from the reporting engine's own list, so a report cannot be
     generatable without also being listed, scoped and archivable. */
  const cards = REPORTS.types()
    .filter(c => c.caps.some(k => RBAC.has(user, k)))
    .map(c => ({ type:c.type, icon:c.icon, desc:c.desc, title:c.title }));
  const monday = REPORTS.mondayStatus();
  return pageHead('Report centre','Every report states its period, data source, version and limitations.',
    `<button class="btn btn-sm btn-ghost" data-act="go" data-v="archive">${ic('archive',14)} Archive</button>`)
  + (REPORTS.archivePaused()?`<div class="alert warn"><div><b>Report archive and publication paused</b><span>Legacy records are retained on the server but unavailable pending privacy review. Previews use current data; they are not private drafts or preserved snapshots.</span></div></div>`:'')
  + `<div class="card" style="margin-bottom:18px"><div class="card-b">${mondayCardBody(user)}</div></div>`
  + `<div class="grid g3">${cards.map(c=>`<div class="card"><div class="card-b">
      <div class="row" style="gap:11px;align-items:flex-start"><div style="width:40px;height:40px;border-radius:11px;background:var(--accent-soft);color:var(--accent-fg);display:grid;place-items:center">${ic(c.icon,19)}</div>
      <div><div class="bold" style="font-size:14.5px">${c.title}</div><div class="xs muted" style="margin-top:3px">${c.desc}</div></div></div>
      <div class="row" style="margin-top:16px">
        ${REPORTS.archivePaused()?'':`<button class="btn btn-sm btn-primary" data-act="generate" data-type="${c.type}">${ic('file',13)} Generate</button>`}
        <button class="btn btn-sm btn-ghost" data-act="preview-report" data-type="${c.type}">Preview</button>
      </div></div></div>`).join('')}</div>`
  + card('Recent generations', table([
      {label:'Report',render:r=>`<div class="cellname">${esc(r.title)}<span class="sm">${esc(r.periodKey)} · v${r.version}</span></div>`},
      {label:'Scope',render:r=>esc(r.countyId==='all'?'Organisation':countyName(r.countyId))},
      {label:'Generated',render:r=>fmtDateTime(r.generatedAt)},
      {label:'By',render:r=>`<span class="small">${esc(r.generatedByName)}</span>`},
      {label:'',cls:'act',render:r=>`<button class="btn btn-xs btn-ghost" data-act="view-report" data-id="${r.id}">Open</button>`}
    ], REPORTS.archive(user,{}).slice(0,8), {empty:REPORTS.archivePaused()?emptyState('Archive unavailable','Existing server records are retained; access is paused pending privacy review.','lock'):emptyState('No reports yet','Generate a report to retain its generation record. Reports reopen as the preserved document when one was stored.','file')}),
    {actions:`<button class="btn btn-xs btn-ghost" data-act="go" data-v="archive">View archive ${ic('chevron',12)}</button>`});
}

function renderArchive(user){
  const rows = REPORTS.archive(user,{});
  return pageHead('Report archive',REPORTS.archivePaused()?'Archive access and publication paused pending privacy review. Existing server records are retained.':'Reports issued from this build keep a preserved copy of the printed document, verified against a content hash when opened. A record without one is rebuilt from current data and says so.')
  + card('', table([
      {label:'Report',render:r=>`<div class="cellname">${esc(r.title)}<span class="sm">${esc(r.periodKey)} ${r.scheduled?'· scheduled':''}</span></div>`},
      {label:'Scope',render:r=>esc(r.countyId==='all'?'Organisation':countyName(r.countyId))},
      {label:'Version',render:r=>badge('v'+r.version,'b-neutral','nodot')},
      {label:'Generated',render:r=>fmtDateTime(r.generatedAt)},
      {label:'Preserved',render:r=>{
        const p = REPORTS.preserved(r);
        return p.ok ? badge('Hash verified','b-ok','nodot') : badge('Not stored','b-neutral','nodot');
      }},
      {label:'Checksum',render:r=>`<span class="mono xs muted">${esc(r.checksum)}</span>`},
      {label:'',cls:'act',render:r=>`<button class="btn btn-xs btn-ghost" data-act="view-report" data-id="${r.id}">Open</button>`}
    ], rows, {emptyMsg:REPORTS.archivePaused()?'Archive unavailable pending privacy review.':'No archived reports yet.'}),
    {foot:`<span>${ic('lock',13)} The checksum identifies the generation record; it does not verify a preserved report or its underlying data.</span>`});
}

function renderTargets(user){
  const rows = repo.targets(user);
  const levels = (typeof ACCESS!=='undefined')? ACCESS.targetLevels(user) : [];
  const reach = (typeof ACCESS!=='undefined')? ACCESS.reachOf(user) : 'county';
  const canSet = levels.length>0;
  /* Targets against what the register actually shows, for the indicators that
     can be measured from it. */
  const st = RBAC.has(user,'patient.list')? repo.stats(user) : null;
  const actual = { active_caseload: st? st.active : null, discharged_month: st? st.discharged : null };
  const measured = ['active_caseload','new_assessed','discharged_month','hosp_submitted']
    .map(k=>{
      const t = rows.filter(x=>x.indicator===k).sort((a,b)=>String(b.period).localeCompare(String(a.period)))[0];
      return { key:k, label:(INDICATORS[k]||{}).l||titleCase(k), target:t? Number(t.value) : null,
        actual: actual[k]!==undefined? actual[k] : null, period:t? t.period : '' };
    }).filter(m=>m.target!==null);

  return pageHead('Targets & baselines',
    `Targets are versioned and dated, and they are set only at the level an account owns. Your authority reaches <b>${esc(reach)}</b> level${levels.length?`; you may set <b>${esc(levels.map(titleCase).join(', '))}</b> targets`:'; you may read targets but not set them'}.`,
    canSet? `<button class="btn btn-sm btn-primary" data-act="set-target">${ic('plus',15)} Set target</button>`
          : `<span class="badge b-neutral nodot">Read only for this account</span>`)

  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Targets in scope', num(rows.length), `${num(new Set(rows.map(r=>r.indicator)).size)} indicators`, 'info', 'target')}
      ${kpi('Your authority', esc(titleCase(reach)), levels.length? 'May set '+esc(levels.map(titleCase).join(', ')) : 'Measurement only - may not set a target', levels.includes('national')?'ok':levels.length?'warn':'crit', 'shield')}
      ${kpi('Levels represented', num(new Set(rows.map(r=>r.level||'county')).size), 'Area, county and national', 'ok', 'layers')}
      ${kpi('Latest version', rows.length? 'v'+Math.max(...rows.map(r=>Number(r.version)||1)) : '-', 'A change never rewrites an earlier basis', 'ok', 'history')}
    </div>`

  + (canSet? '' : card('Why this account cannot set a target', alertBox('warn','Separation of duties',
      `<span class="small">Measurement and target setting are separate responsibilities. An M&amp;E or Data Officer reads targets, reports against them, and raises a data-quality exception when a figure cannot be met or cannot be trusted. The office that owns the level sets it: a Ministry Area Coordinator proposes an area target, the County Office Administrator sets county targets and baselines, and only the Director, the President or the Chief Program Administrator sets a national target. Every refusal is written to the audit trail with the rule that caused it.</span>`)))

  + (measured.length? `<div style="margin-bottom:16px">${card('Target against the register', chartGrouped({
      labels:measured.map(m=>String(m.label).slice(0,26)),
      series:[{label:'Target (latest version)', values:measured.map(m=>m.target), color:chartColours(2)[0]},
              {label:'In the register now', values:measured.map(m=>m.actual===null?0:m.actual), color:chartColours(2)[1]}],
      title:'Target against current register', labelHead:'Indicator',
      caption:'Where a measure cannot be read from the register by this account, the actual is shown as zero rather than guessed.'}),
      {sub:'Both series carry their own written table beneath the chart.'})}</div>`:'')

  + (typeof STRATEGIC_PLAN !== 'undefined' ? `<div style="margin-bottom:16px">${STRATEGIC_PLAN.renderScorecard(user, { compact: false })}</div>` : '')
  + card('Target register', table([
      {label:'Level',render:t=>badge(titleCase(t.level||'county'), (t.level||'county')==='national'?'b-accent':(t.level==='area'?'b-info':'b-neutral'))},
      {label:'County',render:t=>esc(countyName(t.countyId))},
      {label:'Ministry area',render:t=>t.areaId? esc(areaName(t.areaId)) : '<span class="xs muted">-</span>'},
      {label:'Indicator',render:t=>`<div class="cellname">${esc((INDICATORS[t.indicator]||{}).l||titleCase(t.indicator))}</div><div class="xs muted mono">${esc(t.indicator)}</div>`},
      {label:'Period',render:t=>`<span class="mono">${esc(t.period)}</span>`},
      {label:'Target',cls:'num',render:t=>`<b class="mono">${num(t.value)}</b>`},
      {label:'Version',cls:'num',render:t=>'v'+t.version},
      {label:'Basis / note',render:t=>`<span class="xs muted">${esc(t.note||'')}</span>`},
      {label:'Set',render:t=>`${fmtDate(t.setAt)}<span class="xs muted"> ${esc(String(userName(t.setBy)||'').replace(/^Demo - /,''))}</span>`}
    ], rows),
    {foot:`<span>The H1 baseline (315 discharges, Jan-Jun 2026) is taken from the reviewed Mid-Year Report. Levels are enforced in the gate: a target written outside an account's authority is refused and audited.</span>`})

  + `<div style="margin-top:16px">${card('Who sets what', `<div class="tbl-wrap"><table class="tbl align-sym">
      <thead><tr><th>Level</th><th>May set it</th><th>May read it</th><th>May not</th></tr></thead>
      <tbody>
        <tr><td><b>National</b></td><td>Director, President, Chief Program Administrator</td><td>Every account that holds a reporting capability</td><td>County Office Administrator, M&amp;E / Data Officer, Auditor</td></tr>
        <tr><td><b>County</b></td><td>County Office Administrator, Director, Chief Program Administrator</td><td>County and national accounts</td><td>M&amp;E / Data Officer, Ministry Area Coordinator, Finance</td></tr>
        <tr><td><b>Ministry area</b></td><td>Ministry Area Coordinator (proposal), County Office Administrator</td><td>Area, county and national accounts</td><td>Another area's coordinator</td></tr>
      </tbody></table></div>`,
      {foot:'<span>The full binding of every capability to a level, a department and a context is printed in the Access &amp; authority audit.</span>'})}</div>`;
}

/* ============================================================
   REPORT DOCUMENTS
   ============================================================ */
function reportShell({title, sub, meta, body, footerNote='', classification='Internal organisational'}){
  return `<div class="report-doc" id="reportDoc">
    <div class="rhead">
      ${window.LOGO?`<img src="${window.LOGO}" alt="LOMAMO Foundation logo">`:''}
      <div style="flex:1">
        <div class="xs bold" style="color:#C8102E;letter-spacing:.12em;text-transform:uppercase;margin-bottom:2px">LOMAMO CARELINK · C-DIMS</div>
        <div class="org">LOMAMO Foundation Kenya</div>
        <div class="tag">Love Matters Most · Serving our Neighbours in Love · Saving Lives, Preventing Orphans</div>
      </div>
      <div style="text-align:right">
        <span class="cls-tag">${esc(classification)}</span>
      </div>
    </div>
    <div class="rpt-trirule" aria-hidden="true"><i style="background:#162F59;flex:5"></i><i style="background:#1E6FA8;flex:2"></i><i style="background:#C8102E;flex:1.5"></i></div>
    <h2>${esc(title)}</h2>
    <div class="rsub">${sub}</div>
    ${reportProvenanceHTML()}
    <div class="meta-grid">${meta.map(m=>`<div><b>${esc(m.k)}</b>${esc(m.v)}</div>`).join('')}</div>
    <div class="rpt-body-flow">${body}</div>
    <div class="rfoot">
      <span>${esc(footerNote||'Generated by CareLink C-DIMS · LOMAMO Foundation Kenya')}</span>
      <span>CareLink C-DIMS v${APP.version} · Schema ${APP.schema}</span>
    </div>
  </div>`;
}

function reportCountyForUser(user, requested){
  const scope=roleObj(user.roleId)?.scope||{};
  if(scope.geo!=='global'&&!scope.crossCounty) return user.countyId;
  return requested&&requested!=='all'?requested:(scope.geo==='global'?'all':user.countyId);
}

/* Which reports are filed by work week and which by calendar month or quarter.
   A weekly report that still says "7 days to ..." cannot be reconciled against
   the 52-week planning year, so the weekly family is labelled in the same form
   the Monday meeting uses: week number, working year, and the Mon-Fri span. */
const WEEKLY_REPORT_TYPES = ['weekly_indicators','patient_figures','patient_days','home_visits'];
/* Expenditure is committed by calendar month, and the leadership summaries by
   quarter, so neither may borrow the weekly label. */
const MONTHLY_REPORT_TYPES = ['expenditure','referral','quality','hospital_ops','condition_summary'];
const QUARTERLY_REPORT_TYPES = ['executive','donor'];
function reportPeriodLabel(type){
  if(WEEKLY_REPORT_TYPES.includes(type)) return PERIOD.lastCompletedWorkWeek().label;
  if(QUARTERLY_REPORT_TYPES.includes(type)) return PERIOD.quarter().label;
  if(MONTHLY_REPORT_TYPES.includes(type)) return PERIOD.month().label;
  return PERIOD.week().label;
}

function buildReportDocInner(type, params, user){
  const countyId = reportCountyForUser(user,params.countyId);
  /* The department that owns the document, taken from the org chart rather than
     typed into each report, so a printed report always states who issued it. */
  const deptName = (()=>{
    try{
      const role = roleObj(user.roleId) || {};
      const dept = (typeof deptObj==='function' && deptObj(role.dept)) || null;
      return dept ? dept.name : '';
    }catch(e){ return ''; }
  })();
  const metaBase = (extra=[],actual={})=>[
    { k:'Reporting period', v: actual.period || extra.period || reportPeriodLabel(type) },
    { k:'Cut-off', v: actual.cutoff || fmtDate(new Date())+' 23:59 EAT' },
    { k:'County office', v: countyId==='all'?'All authorised counties':countyName(countyId) },
    { k:'Generated', v: fmtDateTime(new Date()) },
    { k:'Generated by', v: (user.name||'Scheduled automation') + (deptName? ' · '+deptName : '') },
    { k:'Data source', v:'LOMAMO C-DIMS operational database' },
    ...extra.filter(e=>!e.period)
  ];

  if(type==='patient_figures'){
    // The planning report is labelled Monday–Friday, so calculate from that
    // exact window rather than the engine's default rolling seven days.
    const f = REPORTS.patientFigures(user,{countyId,period:PERIOD.lastCompletedWorkWeek()});
    // The legacy target registry does not establish approved scope, period or
    // version, and weekly actuals cannot be compared to monthly targets.
    // Withhold comparisons rather than substitute one county's target.
    const rows = [
      ['Active patients at cut-off', f.totalWithheld.active ? null : f.active.length, 'active_caseload'],
      ['Initial and repeat assessment records (not unique patients)', f.totalWithheld.newEnrol ? null : f.newAssessed.length, 'new_assessed'],
      ['Approved for enrolment', f.approved.length, null],
      ['Enrolled this reporting week', f.totalWithheld.newEnrol ? null : f.enrolledPeriod.length, null],
      ['Discharged in report period', f.dischargedWeek.length, null],
      ['Discharged month to date', f.dischargedMonth.length, 'discharged_month'],
      ['Requiring follow-up', f.totalWithheld.followup ? null : f.followup.length, null],
      ['Not found at home (report period)', f.notFound.length, null],
      ['Inpatients', null, 'inpatient'],
      ['Outpatients (tracked)', null, 'outpatient'],
      ['Foodbag support records', f.support['Foodbag']||0, null],
      ['Bible support records', f.support['Bible']||0, null],
      ['Mosquito net support records', f.support['Mosquito net']||0, null],
      ['Mattress support records', f.support['Mattress']||0, null],
      ['Blanket support records', f.support['Blanket']||0, null],
      ['Special bag support records', f.support['Special bag']||0, null],
      ['Children recorded as supported in households (unverified)', f.childSupportCoverage.recorded?f.orphans:null, null],
      ['Hospital requests submitted', f.totalWithheld.requests ? null : f.hosp.filter(r=>inRange(r.submittedAt,f.period)).length, 'hosp_submitted'],
      ['Hospital requests approved', f.totalWithheld.requests ? null : f.hosp.filter(r=>r.decision&&inRange(r.decision.at,f.period)).length, 'hosp_approved'],
      ['Hospital requests completed', f.totalWithheld.requests ? null : f.hosp.filter(r=>r.serviceCompletedAt&&inRange(r.serviceCompletedAt,f.period)).length, 'hosp_completed'],
      ['Hospital requests outstanding', f.totalWithheld.requests ? null : f.hosp.filter(r=>!['closed','rejected'].includes(r.status)).length, null]
    ];
    const targetRows = ['active_caseload','new_assessed','discharged_month'].map(k=>{
      const actual = k==='active_caseload'? f.active.length : k==='new_assessed'? f.newAssessed.length : f.dischargedMonth.length;
      return `<tr><td>${INDICATORS[k].l}</td><td class="tnum">Unavailable</td><td class="tnum">${actual}</td>
        <td class="tnum">Unavailable</td><td class="tnum">Unavailable</td><td>Review required</td></tr>`;
    }).join('');

    const pfCell = (c) => (!c ? 'Unavailable' : c.suppressed ? 'Fewer than 5' : num(c.value));
    const pfReason = (c) => (c && c.suppressed)
      ? ' title="Counts of one to four people are withheld as a band, not a number. A withheld cell is not zero and must not be added up as one."' : '';
    const areaRows = f.byArea.map(a=>`<tr><td>${esc(a.area.name)}</td><td style="text-transform:capitalize">${esc(AREA_CLASS_LABEL[a.area.cls]||a.area.cls)}</td>
      <td class="tnum"${pfReason(a.cells&&a.cells.active)}>${pfCell(a.cells&&a.cells.active)}</td><td class="tnum"${pfReason(a.cells&&a.cells.newEnrol)}>${pfCell(a.cells&&a.cells.newEnrol)}</td><td class="tnum"${pfReason(a.cells&&a.cells.discharged)}>${pfCell(a.cells&&a.cells.discharged)}</td><td class="tnum"${pfReason(a.cells&&a.cells.followup)}>${pfCell(a.cells&&a.cells.followup)}</td><td class="tnum"${pfReason(a.cells&&a.cells.requests)}>${pfCell(a.cells&&a.cells.requests)}</td></tr>`).join('');
    const pfSuppressNote = (f.byArea||[]).some(a=>(a.withheld||[]).length)
      ? '<p style="font-size:11px;color:#5F6B7A">Cells showing “Fewer than 5” are withheld under the small-number rule: a count that low in one ministry area would describe the people in it. A withheld cell is not zero, and the column must not be added up as though it were.</p>' : '';

    const body = `
      <h4>1. Programme indicators</h4>
      <table><thead><tr><th>Indicator</th><th style="text-align:right">Value</th><th>Definition source</th></tr></thead><tbody>
        ${rows.map(r=>`<tr><td>${esc(r[0])}</td><td class="tnum" style="text-align:right"><b>${r[1]===null?'Unavailable':num(r[1])}</b></td><td style="font-size:10px;color:#5F6B7A">${r[0].startsWith('Children recorded')?esc(`${f.childSupportCoverage.recorded} valid values; ${f.childSupportCoverage.unknown} missing or invalid`):r[1]===null?(r[2]==='inpatient'||r[2]==='outpatient'?'Verified hospital episode data not available':'Withheld: a ministry area in this report shows fewer than five people, and the area rows add up to this figure. It is not zero.'):esc((INDICATORS[r[2]]||{}).src||'operational records')}</td></tr>`).join('')}
      </tbody></table>

      <h4>2. Caseload calculation</h4>
      <table><tbody>
        <tr><td>Opening active caseload (start of period)</td><td class="tnum" style="text-align:right">${num(f.opening.length)}</td></tr>
        <tr><td>Add: enrolments effective in period</td><td class="tnum" style="text-align:right">+${num(f.enrolledPeriod.length)}</td></tr>
        <tr><td>Less: discharges effective in period</td><td class="tnum" style="text-align:right">−${num(f.dischargedPeriod.length)}</td></tr>
        <tr><td>Transfers and other authorised status changes</td><td class="tnum" style="text-align:right">Unavailable</td></tr>
        <tr style="font-weight:700"><td>Partial calculation excluding transfers</td><td class="tnum" style="text-align:right">${num(f.closingCalc)}</td></tr>
        <tr><td>System active count at cut-off</td><td class="tnum" style="text-align:right">${f.totalWithheld.active?'Withheld':num(f.active.length)}</td></tr>
        <tr><td>Variance</td><td class="tnum" style="text-align:right">${f.totalWithheld.active?'Withheld':f.closingCalc-f.active.length}</td></tr>
      </tbody></table>
      <p style="font-size:11px;color:#5F6B7A">Transfers and other changes are not assessed. This partial calculation and its variance do not establish a reconciled closing caseload or explain a discrepancy; review the sources.</p>
      ${chartWaterfall([
        {label:'Opening caseload', value:f.opening.length, kind:'total'},
        {label:'Enrolments', value:f.enrolledPeriod.length, color:CHART_PALETTE[3]},
        {label:'Discharges', value:-f.dischargedPeriod.length, color:CHART_PALETTE[6]},
        {label:'Partial calculation', value:f.closingCalc, kind:'total'}
      ].concat(f.totalWithheld.active ? [] : [{label:'System count', value:f.active.length, kind:'total'}])
      , {title:'Caseload movement in the period', height:220,
        caption:'Partial calculation excludes unassessed transfers and other changes; it is not a reconciled balance.' + (f.totalWithheld.active ? ' The system active count is withheld, so no bar is drawn for it: a withheld figure is not zero.' : '')})}

      <h4>3. Ministry area breakdown</h4>
      <table><thead><tr><th>Ministry area</th><th>Classification</th><th style="text-align:right">Active</th><th style="text-align:right">New</th><th style="text-align:right">Discharged</th><th style="text-align:right">Follow-up</th><th style="text-align:right">Requests</th></tr></thead>
      <tbody>${areaRows}</tbody></table>
      ${pfSuppressNote}

      <h4>3b. Ministry area profile</h4>
      ${chartGrouped({
        labels:f.byArea.map(a=>a.area.name),
        series:[
          {label:'Active', values:f.byArea.map(a=>a.active), color:CHART_PALETTE[0]},
          {label:'New enrolments', values:f.byArea.map(a=>a.newEnrol), color:CHART_PALETTE[2]},
          {label:'Discharged', values:f.byArea.map(a=>a.discharged), color:CHART_PALETTE[4]},
          {label:'Hospital requests', values:f.byArea.map(a=>a.requests), color:CHART_PALETTE[5]}
        ],
        title:'Caseload by ministry area', labelHead:'Ministry area', height:230,
        caption:'Active caseload at cut-off and enrolments and discharges in the reporting period. Requests are current recorded totals, not period-limited.'})}

      <h4>4. Targets and variance</h4>
      <table><thead><tr><th>Indicator</th><th class="num">Target</th><th class="num">Actual</th><th class="num">Variance</th><th class="num">Achieved</th><th>Trajectory</th></tr></thead><tbody>${targetRows}</tbody></table>
      <p style="font-size:11px;color:#5F6B7A">Target comparisons are withheld: scope, reporting periods and target versions require review. Reopened reports use current data, not a preserved historical target snapshot.</p>
      <p style="font-size:11px;color:#5F6B7A">No target is set for comparison until scope, period and version are verified; the absence of a chart does not mean no target was recorded.</p>

      <h4>5. Notes and limitations</h4>
      <ul>
        <li>Open concerns, follow-up and outstanding requests reflect current records, not a reconstructed historical snapshot at the report cut-off.</li>
        <li>Inpatient and outpatient figures are unavailable until verified hospital episode data and definitions are in place. Recorded requests and forms do not establish current admission or discharge.</li>
        <li>Household child-support values are recorded counts, not independently verified orphan-prevention outcomes.</li>
        <li>Reported faith engagement is a restricted field and is excluded from this report.</li>
        <li>Support counts are recorded labels, not independently verified distributions; they may include duplicates and are not reconciled issuance totals.</li>
        <li>Where source documents remain unverified, figures are provisional and marked as such.</li>
      </ul>`;
    return reportShell({ title:'Patient Figures Report', sub:`${esc(f.period.label)} · ${countyId==='all'?'All authorised counties':countyName(countyId)}`,
      meta: metaBase([{k:'Report version',v:'Current preview'},{k:'Target version',v:'Unavailable pending review'}],{period:f.period.label,cutoff:f.period.end.toISOString()+' (UTC)'}),
      body, footerNote:'Indicator definitions are held in the DDMS indicator dictionary and are not editable by report authors.' });
  }

  /* ---- Weekly Planning Indicators ------------------------------------
     The one page a Monday planning meeting reads. Every figure is counted
     from a record; where the register cannot answer the question the row says
     so rather than showing a guessed number. */
  if(type==='weekly_indicators'){
    const w = REPORTS.weeklyIndicators(user,{countyId,date:params.date});
    const row = (label, value, note) => `<tr><td>${esc(label)}</td><td class="tnum" style="text-align:right"><b>${value===null?'<span style="font-weight:400">Unavailable</span>':num(value)}</b></td><td style="font-size:10px;color:#5F6B7A">${esc(note||'')}</td></tr>`;
    const childRow=(label,key,value)=>{const c=w.childFieldCoverage[key];return row(label,c.recorded?value:null,`Legacy field; unverified. ${c.recorded} records contain valid values; ${c.unknown} are missing or invalid.`);};
    /* A withheld cell prints a band with its reason. It is never a blank and
       never a zero: an area holding one patient used to print "1" beside
       neighbours holding hundreds. */
    const wReason = (c) => (c && c.suppressed)
      ? ' title="Counts of one to four people are withheld as a band, not a number. A withheld cell is not zero and must not be added up as one."' : '';
    const wcell = (c) => (!c ? 'Unavailable' : c.suppressed ? 'Fewer than 5'
      : `<b>${num(c.value)}</b>`);
    /* The two categories partition the programme figure, so publishing one and
       withholding the other hands the reader the difference. If either is
       withheld, neither total is printed. */
    const kindWithheld = !!(w.byKind.village.withheld || w.byKind.slum.withheld);
    const kindTotal = (k) => (kindWithheld ? 'Withheld'
      : `<b>${num(k.total)}</b>`);
    const areaRows = w.byArea.map(a=>`<tr><td>${esc(a.area.name)}</td><td style="text-transform:capitalize">${esc(AREA_CLASS_LABEL[a.area.cls]||a.area.cls)}</td>
      <td class="tnum"${wReason(a.cells&&a.cells.patients)}>${wcell(a.cells&&a.cells.patients)}</td><td class="tnum"${wReason(a.cells&&a.cells.inProgramme)}>${wcell(a.cells&&a.cells.inProgramme)}</td><td class="tnum"${wReason(a.cells&&a.cells.discharged)}>${wcell(a.cells&&a.cells.discharged)}</td>
      <td class="tnum"${wReason(a.cells&&a.cells.visits)}>${wcell(a.cells&&a.cells.visits)}</td><td class="tnum"${wReason(a.cells&&a.cells.weights)}>${wcell(a.cells&&a.cells.weights)}</td><td class="tnum"${wReason(a.cells&&a.cells.notFound)}>${wcell(a.cells&&a.cells.notFound)}</td></tr>`).join('');
    const areaSuppressNote = w.programmeWithheldByAreas
      ? '<p style="font-size:11px;color:#5F6B7A">The programme figure is withheld along with the ministry-area cells below: the area rows add up to it, so the published total minus the visible rows would recover an area count of fewer than five people. It is not zero.</p>'
      : w.inProgrammeWithheld
        ? '<p style="font-size:11px;color:#5F6B7A">The programme figure is withheld because the two recorded-decision counts below add up to it. Both halves are printed exactly, to a reader entitled to them; the population they are halves of is not, so neither half can be read as a remainder. It is not zero.</p>'
        : (w.byArea||[]).some(a=>(a.withheld||[]).length)
          ? '<p style="font-size:11px;color:#5F6B7A">Cells showing “Fewer than 5” are withheld under the small-number rule: a count that low in one ministry area would describe the people in it. A withheld cell is not zero, and the column must not be added up as though it were.</p>'
          : '';
    const body = `
      <h4>1. Programme position this week</h4>
      <table><thead><tr><th>Indicator</th><th style="text-align:right">Value</th><th>Basis</th></tr></thead><tbody>
        ${row('Patients in programme', w.inProgramme, w.inProgrammeReason || 'Active, extension and discharge-recommended cases')}
        ${row('Discharged this week', w.dischargedInPeriod, 'Discharge date inside the period')}
        ${childRow('Legacy recorded orphan-prevention field', 'childrenRescued', w.childrenRescued)}
        ${childRow('Legacy recorded orphanhood field', 'becameOrphans', w.becameOrphans)}
        ${childRow('Legacy recorded household child-support field', 'orphanedChildren', w.orphanedChildren)}
        ${row('Recorded deceased patients', w.deceased, 'Current register flag or legacy month; not necessarily deaths during this period')}
      </tbody></table>
      <p style="font-size:11px;color:#5F6B7A">These are incomplete, unverified legacy fields, not confirmed outcomes or evidence that an intervention prevented orphanhood. Household fields are not limited to this week.</p>

      <h4>2. Legacy food bag labels on visits</h4>
      <table><thead><tr><th>Code</th><th style="text-align:right">Visit records with label</th></tr></thead><tbody>
        <tr><td>BG1</td><td class="tnum" style="text-align:right"><b>${num(w.foodBags.byBag1)}</b></td></tr>
        <tr><td>BG2</td><td class="tnum" style="text-align:right"><b>${num(w.foodBags.byBag2)}</b></td></tr>
        <tr><td>SPB</td><td class="tnum" style="text-align:right"><b>${num(w.foodBags.special)}</b></td></tr>
        <tr><td>Verified issue total and household-type split</td><td class="tnum" style="text-align:right">Unavailable</td></tr>
      </tbody></table>
      <p style="font-size:11px;color:#5F6B7A">${esc(w.foodBags.coupleNote)} These labels may be duplicated or historical and must not be used as a procurement or reconciliation total.</p>

      <h4>3. Support records this week</h4>
      <table><thead><tr><th>Recorded item label</th><th style="text-align:right">Records</th></tr></thead><tbody>
        <tr><td>Mattresses</td><td class="tnum" style="text-align:right">${num(w.mattresses)}</td></tr>
        <tr><td>Blankets</td><td class="tnum" style="text-align:right">${num(w.blankets)}</td></tr>
        <tr><td>Bibles</td><td class="tnum" style="text-align:right">${num(w.bibles)}</td></tr>
        <tr><td>Hygiene packages</td><td class="tnum" style="text-align:right">${num(w.hygienePackages)}</td></tr>
        <tr><td>Mosquito nets</td><td class="tnum" style="text-align:right">${num(w.mosquitoNets)}</td></tr>
        <tr><td>Special bags</td><td class="tnum" style="text-align:right">${num(w.specialBags)}</td></tr>
      </tbody></table>
      <p style="font-size:11px;color:#5F6B7A">Recorded labels may include duplicates and do not independently verify physical issue or usage.</p>

      <h4>4. Home visits, weights and hospital activity</h4>
      <table><tbody>
        <tr><td>Visits recorded</td><td class="tnum" style="text-align:right">${num(w.visitsRecorded)}</td></tr>
        <tr><td>Patients seen at home</td><td class="tnum" style="text-align:right">${num(w.visitsSeen)}</td></tr>
        <tr><td>Patients not found at home</td><td class="tnum" style="text-align:right">${num(w.notFoundAtHome)}</td></tr>
        <tr><td>Visit records with weight (source unverified)</td><td class="tnum" style="text-align:right">${num(w.weightsTaken)}</td></tr>
        <tr><td>Hospital requests in the period</td><td class="tnum" style="text-align:right">${num(w.hospitalRequests)}</td></tr>
        <tr><td>Inpatient activity</td><td class="tnum" style="text-align:right">Unavailable</td></tr>
        <tr><td>Outpatient activity</td><td class="tnum" style="text-align:right">Unavailable</td></tr>
      </tbody></table>
      <p style="font-size:11px;color:#5F6B7A">Hospital activity figures require verified episode data; request labels and completion do not establish admission or outpatient status.</p>

      <h4>5. Recorded decisions</h4>
      <table><tbody>
        <tr><td>Households with a recorded decision</td><td class="tnum" style="text-align:right"><b>${w.savedInChrist===null?'Restricted':num(w.savedInChrist)}</b></td></tr>
        <tr><td>Households with no recorded decision</td><td class="tnum" style="text-align:right"${w.faithBandReason?` title="${esc(w.faithBandReason)}"`:''}>${w.faithRestricted?esc(w.faithBand||'Not published'):num(w.faithNotRecorded)}</td></tr>
      </tbody></table>
      <p style="font-size:11px;color:#5F6B7A">${w.faithRestricted
        ? 'The recorded-decision count is restricted to the ministry and leadership roles. This report therefore publishes neither side of the split: it prints the number of households in the programme and a band for the blank field, but never the exact blank count, because that count subtracted from the programme figure is the restricted figure. The blank records remain visible to an authorised reader in the console; they are not published here.'
        : 'A household is counted only where a person recorded the decision. A blank field is never counted as a decision, and the blank count is reported beside it.'}</p>

      <h4>6. Ministry areas, villages and slums</h4>
      <table><thead><tr><th>Category</th><th style="text-align:right">Areas</th><th style="text-align:right">Patients</th></tr></thead><tbody>
        <tr><td>Village-based</td><td class="tnum" style="text-align:right">${num(w.byKind.village.areas)}</td><td class="tnum" style="text-align:right">${kindTotal(w.byKind.village)}</td></tr>
        <tr><td>Slum-based (urban)</td><td class="tnum" style="text-align:right">${num(w.byKind.slum.areas)}</td><td class="tnum" style="text-align:right">${kindTotal(w.byKind.slum)}</td></tr>
      </tbody></table>
      ${kindWithheld
        ? '<p style="font-size:11px;color:#5F6B7A">Both category totals are withheld because one of the categories contains a withheld ministry area. The two categories partition the programme figure, so publishing the other total would let it be subtracted to recover the hidden number. Neither total is zero.</p>' : ''}
      <table style="font-size:10.5px;margin-top:8px"><thead><tr><th>Ministry area</th><th>Category</th><th style="text-align:right">Patients</th><th style="text-align:right">In programme</th><th style="text-align:right">Discharged</th><th style="text-align:right">Visits</th><th style="text-align:right">Weights</th><th style="text-align:right">Not found</th></tr></thead>
      <tbody>${areaRows||'<tr><td colspan="8">No ministry areas in scope</td></tr>'}</tbody></table>
      ${areaSuppressNote}
      <p style="font-size:11px;color:#5F6B7A">${esc(w.basis)}</p>`;
    return reportShell({ title:'Weekly Planning Indicators',
      sub:'Monday–Friday working week · dated activity comes from recorded events; standing totals use the current register. The 52-week numbering convention is provisional pending the official calendar.',
      meta: metaBase().map(m=>m.k==='Reporting period'?{...m,v:w.period.label}:m.k==='Cut-off'?{...m,k:'Working period ends',v:`${w.period.civilEnd} 23:59 EAT`}:m), body });
  }

  if(type==='patient_days'){
    const d = REPORTS.patientDays(user,{countyId});
    const rows = d.rows.slice(0,60).map(r=>`<tr>
      ${donorMayNamePatient(user,r.p)
        ? `<td>${esc(r.p.code)}</td><td>${esc(r.p.name)}</td>`
        : `<td class="muted">withheld</td><td class="muted">Not named to this account</td>`}<td>${esc(areaName(r.p.areaId))}</td>
      <td>${fmtDate(r.p.intake)}</td><td class="tnum"><b>${r.days===null?'Unavailable':r.days}</b></td>
      <td>${r.lastVisit?fmtDate(r.lastVisit.date):'-'}</td><td class="tnum">${r.openPdca}</td>
      <td>${esc(WORKFLOW.patient.labels[r.p.status]||r.p.status)}</td>
      <td style="font-size:10.5px">${esc(r.readiness)}</td><td style="font-size:10.5px">${esc(userName(r.owner).replace(/^Demo - /,''))}</td></tr>`).join('');
    const body = `
      <h4>Milestone summary</h4>
      <table><thead><tr><th>Recorded-day indicator</th><th style="text-align:right">Patients at or beyond</th><th>Interpretation</th></tr></thead><tbody>
        <tr><td>60 days</td><td class="tnum">${d.buckets.m60}</td><td>Duration indicator only</td></tr>
        <tr><td>100 days</td><td class="tnum">${d.buckets.m100}</td><td>Duration indicator only</td></tr>
        <tr><td>120 days</td><td class="tnum">${d.buckets.m120}</td><td>Duration indicator only</td></tr>
        <tr><td>180 days</td><td class="tnum">${d.buckets.m180}</td><td>Duration indicator only</td></tr>
      </tbody></table>
      <p style="font-size:11px;color:#5F6B7A">${d.buckets.unknown} records have missing, invalid or inconsistent dates and are excluded from these counts. These thresholds do not establish eligibility, discharge readiness or an approved exception policy.</p>
      ${chartBars({rows:[
          {label:'60 days', value:d.buckets.m60},
          {label:'100 days', value:d.buckets.m100},
          {label:'120 days', value:d.buckets.m120},
          {label:'180 days', value:d.buckets.m180}
        ], title:'Patients at or beyond each milestone', valueHead:'Patients', labelHead:'Milestone', height:210,
        caption:'Patients at or beyond each programme milestone at the cut-off date. Duration alone never discharges a patient.'})}
      <h4>Patient register (ordered by duration)</h4>
      <table style="font-size:10.5px"><thead><tr><th>Code</th><th>Patient</th><th>Area</th><th>Intake</th><th style="text-align:right">Days</th><th>Last visit</th><th style="text-align:right">PDCA</th><th>Status</th><th>Readiness</th><th>Owner</th></tr></thead>
      <tbody>${rows||'<tr><td colspan="10">No records</td></tr>'}</tbody></table>
      <p style="font-size:11px;color:#5F6B7A">Programme duration alone does not discharge a patient. A discharge requires a documented evaluation supporting evidence and approval by the authorised officer.</p>`;
    return reportShell({ title:'Patient-Days Report', sub:`Days in programme as at ${fmtDate(d.cutoff)}`, meta: metaBase([],{period:'Snapshot as at '+d.cutoff.toISOString(),cutoff:d.cutoff.toISOString()+' (UTC)'}), body,
      footerNote:'Days use the recorded cycle start to the cut-off or discharge date. Source dates and policy require review.' });
  }

  if(type==='expenditure'){
    const e = REPORTS.expenditure(user,{countyId});
    const rows = e.rows.map(r=>`<tr><td>${esc(r.cat.name)}</td><td class="tnum">${money(r.budget)}</td><td class="tnum">${money(r.committed)}</td>
      <td class="tnum">${money(r.paid)}</td><td class="tnum">${money(r.reconciled)}</td><td class="tnum">${money(r.remaining)}</td>
      <td class="tnum">${r.usedPct}%</td><td class="tnum">${r.missingReceipt||'-'}</td></tr>`).join('');
    const body = `
      <p style="font-weight:700">UNVERIFIED LEGACY ESTIMATES — Budget sums combine stored periods and versions and do not establish a period budget or available balance. Listed-category totals may omit unallocated transactions. Do not use this report to authorize spending, reconciliation or commitments; finance must review the source records.</p>
      <h4>Legacy comparison · not a verified budget position</h4>
      <table><thead><tr><th>Category</th><th style="text-align:right">Budget sum, all periods</th><th style="text-align:right">Committed</th><th style="text-align:right">Paid</th><th style="text-align:right">Reconciled</th><th style="text-align:right">Difference, not balance</th><th style="text-align:right">Calculated %</th><th style="text-align:right">Missing receipts</th></tr></thead>
      <tbody>${rows}
        <tr style="font-weight:700;border-top:2px solid #15171A"><td>Total</td><td class="tnum">${money(e.tot.budget)}</td><td class="tnum">${money(e.tot.committed)}</td>
        <td class="tnum">${money(e.tot.paid)}</td><td class="tnum">${money(e.tot.reconciled)}</td><td class="tnum">${money(e.tot.remaining)}</td><td class="tnum">${pct(e.tot.paid+e.tot.committed,e.tot.budget)}%</td><td></td></tr>
      </tbody></table>
      <h4>Budget movement</h4>
      ${chartWaterfall([
        {label:'Budget', value:e.tot.budget, kind:'total'},
        {label:'Committed', value:-e.tot.committed, color:CHART_PALETTE[1]},
        {label:'Paid', value:-e.tot.paid, color:CHART_PALETTE[6]},
        {label:'Remaining', value:e.tot.remaining, kind:'total'}
      ], {title:'Budget movement in the period', fmt:v=>money(Math.abs(v)), height:220,
        caption:'Legacy arithmetic only: the budget sum combines periods and versions, and the difference is not an available balance. Reconciled amounts are included in paid.'})}
      <h4>Where the money went</h4>
      ${chartDonut(e.rows.filter(r=>r.paid>0).map((r,i)=>({label:r.cat.name, value:Math.round(r.paid), color:CHART_PALETTE[i%CHART_PALETTE.length]})),
        {title:'Paid by budget category', fmt:v=>money(v), centerValue:money(e.tot.paid), centerLabel:'PAID', size:190})}
      ${chartGrouped({
        labels:e.rows.filter(r=>r.budget||r.paid).map(r=>String(r.cat.name).slice(0,16)),
        series:[{label:'Budget', values:e.rows.filter(r=>r.budget||r.paid).map(r=>Math.round(r.budget)), color:CHART_PALETTE[7]},
                {label:'Paid', values:e.rows.filter(r=>r.budget||r.paid).map(r=>Math.round(r.paid)), color:CHART_PALETTE[3]},
                {label:'Committed', values:e.rows.filter(r=>r.budget||r.paid).map(r=>Math.round(r.committed)), color:CHART_PALETTE[1]}],
        title:'Budget, paid and committed by category', fmt:v=>money(v), labelHead:'Category', height:230,
        caption:'Legacy comparison only; budget sums include stored periods and versions and are not verified for this period.'})}
      <h4>Projection</h4>
      <p style="font-size:12px">Legacy extrapolation: days elapsed ${e.daysElapsed} of ${e.daysInMonth}; projected recorded expenditure <b>${money(e.projected)}</b>. This is not a verified forecast or comparison against an approved budget.</p>
      <h4>Review flags</h4>
      ${e.flags.length? `<ul>${e.flags.slice(0,12).map(f=>`<li>${esc(f.text)}</li>`).join('')}</ul>`:'<p style="font-size:12px">No review flags detected; underlying records and evidence still require review.</p>'}
      <p style="font-size:11px;color:#5F6B7A">Reconciled amounts are included in paid. Medical approval of a request does not imply payment.</p>`;
    return reportShell({ title:'Expenditure Report', sub:`${e.period.label} · ${countyId==='all'?'All authorised counties':countyName(countyId)}`, meta: metaBase(), body,
      classification:'Restricted departmental' });
  }

  if(type==='referral'){
    const m = REPORTS.masterReferral(user,{countyId});
    if(!m) return `<div class="card"><div class="card-b">${emptyState('Not authorised','The Master Referral Document is restricted to the Medical Case Manager and explicitly authorised roles.','lock')}</div></div>`;
    const ent = m.entities.map(x=>`<tr><td>${esc(x.e.name)}</td><td>${esc(x.e.type)}</td><td>${esc(x.e.county)}</td>
      <td>${esc(titleCase(x.e.status))}</td><td class="tnum">${x.count}</td><td>${esc(x.e.added||'-')}</td></tr>`).join('');
    const rows = m.rows.slice(0,80).map(r=>`<tr><td>${esc(r.p.code)}</td><td>${esc(r.p.name)}</td><td>${esc(areaName(r.p.areaId))}</td>
      <td>${esc(countyName(r.p.countyId))}</td><td>${esc(r.entity.name)}</td><td>${esc(r.entity.type)}</td>
      <td>${r.recognised?'Verified':'<b>UNVERIFIED</b>'}</td><td>${fmtDate(r.p.intake)}</td><td>${esc(WORKFLOW.patient.labels[r.p.status]||r.p.status)}</td></tr>`).join('');
    const body=`
      <h4>Referral entity register</h4>
      <table><thead><tr><th>Entity</th><th>Type</th><th>County</th><th>Verification</th><th style="text-align:right">Patients</th><th>Added</th></tr></thead><tbody>${ent}</tbody></table>
      <h4>Patient referral register</h4>
      <table style="font-size:10.5px"><thead><tr><th>Code</th><th>Patient</th><th>Area</th><th>County</th><th>Referral entity</th><th>Type</th><th>Status</th><th>Assessment</th><th>Programme status</th></tr></thead>
      <tbody>${rows||'<tr><td colspan="9">No referrals recorded</td></tr>'}</tbody></table>
      <p style="font-size:11px;color:#5F6B7A">${m.unverified.length} referral(s) reference an entity that is not yet verified. These are flagged for clinical review and are not treated as recognised referral sources.</p>`;
    return reportShell({ title:'Master Referral Document', sub:'Patients referred by recognised hospitals, CCCs and patient support centres',
      meta: metaBase([{k:'Referral entities',v:String(m.entities.length)},{k:'Unverified referrals',v:String(m.unverified.length)}]), body,
      classification:'Confidential patient-related' });
  }

  if(type==='executive'){
    const ex = REPORTS.executive(user);
    /* A withheld cell prints its reason as a band, never a blank, a zero or the
       word null. A blank beside a number invites the reader to assume zero. */
    const cellText = (cell, format) => {
      if(!cell) return 'Unavailable';
      if(cell.value === 0) return '0';
      if(cell.suppressed) return 'Fewer than 5';
      return format ? format(cell.value) : String(cell.value);
    };
    /* The reason travels on the cell, not inside it: the value is escaped, so a
       span written into the value would print as source. */
    const cellReason = (cell) => (cell && cell.suppressed)
      ? ' title="Counts of one to four people are withheld as a band, not a number. A withheld cell is not zero and must not be added up as one."' : '';
    const suppressNote = ex.counties.some(c=>(c.withheld||[]).length)
      ? `<p style="font-size:11px;margin:6px 0 0">Cells showing “Fewer than 5” are withheld: a count below five people in a county office would describe individuals. Withheld figures are not zero and must not be added up as if they were.</p>`
      : '';
    const rows = ex.counties.map(c=>`<tr><td>${esc(c.county.name)}</td>
      <td class="tnum"${cellReason(c.cells&&c.cells.active)}>${esc(cellText(c.cells&&c.cells.active))}</td>
      <td class="tnum"${cellReason(c.cells&&c.cells.discharged)}>${esc(cellText(c.cells&&c.cells.discharged))}</td>
      <td class="tnum"${cellReason(c.cells&&c.cells.requests)}>${esc(cellText(c.cells&&c.cells.requests))}</td>
      <td class="tnum">${RBAC.has(user,'finance.view')?money(c.spend):'restricted'}</td><td class="tnum">${money(c.budget)}</td></tr>`).join('');
    const body=`
      <h4>County performance</h4>
      <table><thead><tr><th>County office</th><th style="text-align:right">Active</th><th style="text-align:right">Discharged</th><th style="text-align:right">Requests</th><th style="text-align:right">Spend (MTD)</th><th style="text-align:right">Monthly budget</th></tr></thead><tbody>${rows}</tbody></table>${suppressNote}
      <h4>Data-integrity position</h4>
      <p style="font-size:12px">${ex.quality.length} observations, of which ${ex.quality.filter(q=>q.level==='crit').length} are critical.</p>
      ${ex.quality.filter(q=>q.level==='crit').slice(0,8).map(q=>`<p style="font-size:11px;margin:2px 0">• ${esc(q.text)}</p>`).join('')||'<p style="font-size:12px">No critical findings.</p>'}
      <h4>Matters for leadership decision</h4>
      <ul>
        <li>Homa Bay ministry-area list requires verification against the current organogram before field import.</li>
        <li>Patient Information Confidentiality, Data Protection (Kenya DPA 2019) &amp; Ethical Storytelling Policy (v3.2) is adopted and technically enforced across all consoles; confidential source documents are blocked from publication.</li>
        <li>Hospital financial reconciliation depends on hospital focal persons submitting structured receipts; missing evidence is tracked per case.</li>
      </ul>`;
    return reportShell({ title:'Executive Performance Summary', sub:'Organisation-wide position for authorised leadership', meta: metaBase(), body,
      classification:'Internal organisational' });
  }

  if(type==='home_visits'){
    const ids = new Set(repo.patientList(user).map(p=>p.id));
    const vs = DB.db.visits.filter(v=>ids.has(v.patientId)).sort((a,b)=>new Date(b.date)-new Date(a.date));
    const period = PERIOD.lastCompletedWorkWeek();
    const week = vs.filter(v=>inRange(v.date,period));
    const seen = week.filter(v=>v.outcome==='seen').length;
    const nf = week.filter(v=>v.outcome==='not_found').length;
    const declined = week.filter(v=>v.outcome==='refused').length;
    const referred = week.filter(v=>v.outcome==='referred').length;
    const byCare = {};
    week.forEach(v=>{ byCare[v.caregiverId]=(byCare[v.caregiverId]||0)+1; });
    /* The visit log is a list of people, and it is inside a report a finance
       or leadership account may read on the strength of visit.view alone. The
       counts above it are aggregates and may be published; the rows may only
       name patients the reader can open. Leak 41. */
    const rows = week.slice(0,70).map(v=>{
      const p=DB.db.patients.find(x=>x.id===v.patientId)||{};
      const nameable = !!p.id && donorMayNamePatient(user, p);
      return `<tr><td>${esc(nameable?(p.code||'-'):'Withheld')}</td><td>${esc(nameable?(p.name||'-'):'Not named to this account')}</td><td>${esc(nameable?areaName(p.areaId):'-')}</td>
        <td>${fmtDate(v.date)}</td><td>${esc(titleCase(v.type))}</td><td>${esc(titleCase(v.outcome))}</td>
        <td class="tnum">${v.weight?v.weight+' kg':'-'}</td><td style="font-size:10.5px">${esc((v.notes||'').slice(0,90))}</td>
        <td style="font-size:10.5px">${esc(userName(v.caregiverId).replace(/^Demo - /,''))}</td></tr>`;
    }).join('');
    const body = `
      <h4>1. Visit activity (reporting work week)</h4>
      <table><thead><tr><th>Outcome</th><th style="text-align:right">Visits</th><th>Definition</th></tr></thead><tbody>
        <tr><td>Patient seen</td><td class="tnum">${seen}</td><td style="font-size:10.5px">A documented visit where the patient was present</td></tr>
        <tr><td>Not found at home</td><td class="tnum">${nf}</td><td style="font-size:10.5px">Documented attempt; the patient could not be located</td></tr>
        <tr><td>Declined visit</td><td class="tnum">${declined}</td><td style="font-size:10.5px">The patient or household declined</td></tr>
        <tr><td>Referred for clinical review</td><td class="tnum">${referred}</td><td style="font-size:10.5px">Escalated to an authorised clinician</td></tr>
        <tr style="font-weight:700"><td>Total documented visits</td><td class="tnum">${week.length}</td><td></td></tr>
      </tbody></table>
      <h4>2. Visits by caregiver</h4>
      <table><thead><tr><th>Caregiver</th><th style="text-align:right">Visits</th></tr></thead><tbody>
        ${Object.entries(byCare).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<tr><td>${esc(userName(k).replace(/^Demo - /,''))}</td><td class="tnum">${v}</td></tr>`).join('')||'<tr><td colspan="2">No visits recorded</td></tr>'}
      </tbody></table>
      <h4>3. Visit log (up to 70 records)</h4>
      <table style="font-size:10.5px"><thead><tr><th>Code</th><th>Patient</th><th>Area</th><th>Date</th><th>Type</th><th>Outcome</th><th style="text-align:right">Weight</th><th>Notes</th><th>Recorded by</th></tr></thead>
      <tbody>${rows||'<tr><td colspan="9">No visits</td></tr>'}</tbody></table>
      <p style="font-size:11px;color:#5F6B7A">A failed visit is recorded with an outcome. Silence is not evidence that a patient was visited.</p>`;
    return reportShell({ title:'Home Visit Report', sub:'Field activity for the reporting week', meta: metaBase([],{period:period.label,cutoff:period.end.toISOString()+' (UTC)'}), body });
  }

  if(type==='hospital_ops'){
    const rows = repo.requests(user);
    const open = rows.filter(r=>!['closed','rejected'].includes(r.status));
    const served = rows.filter(r=>r.serviceCompletedAt);
    const unreconciled = rows.filter(r=>r.status==='completed'||r.status==='reconciled');
    const tx = DB.db.transactions.filter(t=>rows.some(r=>r.id===t.requestId));
    const missingReceipt = tx.filter(t=>!t.receipt).length;
    const transport = rows.filter(r=>r.transport?.required);
    const transportValue = transport.reduce((n,r)=>n+(r.transport.fare||0),0);
    const byStatus = Object.entries(rows.reduce((a,r)=>{a[r.status]=(a[r.status]||0)+1;return a;},{})).sort((a,b)=>b[1]-a[1]);
    const decided = rows.filter(r=>r.decision?.at);
    const avgDecision = decided.length? Math.round(decided.reduce((n,r)=>n+(new Date(r.decision.at)-new Date(r.submittedAt))/DAY,0)/decided.length*10)/10 : null;
    const body = `
      <h4>1. Request pipeline</h4>
      <table><thead><tr><th>State</th><th style="text-align:right">Requests</th></tr></thead><tbody>
        ${byStatus.map(([k,v])=>`<tr><td>${esc(WORKFLOW.request.labels[k]||titleCase(k))}</td><td class="tnum">${v}</td></tr>`).join('')||'<tr><td colspan="2">No requests</td></tr>'}
        <tr style="font-weight:700"><td>Open (not closed or rejected)</td><td class="tnum">${open.length}</td></tr>
      </tbody></table>
      <h4>2. Transport facilitation</h4>
      <p style="font-size:12px">${transport.length} request(s) required transport, with estimated fares totalling <b>${money(transportValue)}</b>. 
      Transport authorisation is recorded separately from medical approval and from payment.</p>
      <h4>3. Evidence and reconciliation</h4>
      <table><tbody>
        <tr><td>Requests with service recorded</td><td class="tnum" style="text-align:right">${served.length}</td></tr>
        <tr><td>Requests awaiting financial reconciliation</td><td class="tnum" style="text-align:right">${rows.filter(r=>r.status==='completed').length}</td></tr>
        <tr><td>Transactions posted</td><td class="tnum" style="text-align:right">${tx.length}</td></tr>
        <tr><td>Transactions missing a receipt</td><td class="tnum" style="text-align:right">${missingReceipt}</td></tr>
        <tr><td>Average clinical decision time (days)</td><td class="tnum" style="text-align:right">${avgDecision===null?'-':avgDecision}</td></tr>
      </tbody></table>
      <p style="font-size:11px;color:#5F6B7A">A case may only be closed when the clinical report exists and no transaction remains unreconciled.</p>`;
    return reportShell({ title:'Hospital Operations Report', sub:'Referral, transport and reconciliation position',
      meta: metaBase([{k:'Requests in scope',v:String(rows.length)}]), body, classification:'Restricted departmental' });
  }

  if(type==='quality'){
    const q = REPORTS.dataQuality(user);
    const body = `<h4>Findings</h4>
      <table><thead><tr><th>Severity</th><th>Finding</th><th>Correction route</th></tr></thead><tbody>
      ${q.map(i=>`<tr><td>${esc(titleCase(i.level))}</td><td>${esc(i.text)}</td><td>${i.level==='crit'?'Responsible department':'Data officer'}</td></tr>`).join('')||'<tr><td colspan="3">No findings</td></tr>'}
      </tbody></table>
      <h4>Audit trail integrity</h4>
      <p style="font-size:12px">${(()=>{const v=AUDIT.verify(); return v.unavailable?'Shared audit history withheld; integrity not verified.':`${v.entries} entries · hash chain ${v.ok?'intact':'BROKEN at '+v.broken.join(', ')}`;})()}</p>`;
    return reportShell({ title:'Data Quality & Integrity Report', sub:'Validation, duplicate detection and reconciliation gaps', meta: metaBase(), body, classification:'Restricted departmental' });
  }

  if(type==='donor'){
    const f = donorFigures(user);
    const support = Object.values(f.support.reduce((a,s)=>{ (a[s.item]=a[s.item]||{item:s.item,qty:0}).qty+=s.qty; return a; },{}));
    /* Computed once and shared with section 2. A page-level rule has to be able
       to see the other sections, so the reach verdict cannot live inside the
       template that renders it. */
    const reach = donorReach({ total:f.patients.length, active:f.active.length, discharged:f.discharged.length, withdrawn:f.withdrawn.length });
    const body = `
      <h4>1. Programme reach</h4>
      ${(()=>{
        /* Small-cell suppression. Every patient-backed figure is either published
           above the threshold or withheld with its reason; the breakdown is
           withdrawn in full when one of its cells must be hidden, because the
           visible cells plus the total would hand back the hidden one. */
        const cellRow = (label, def, cell) => `<tr><td>${esc(label)}</td><td class="tnum">${cell.suppressed?`<span class="muted">— ${esc(cell.reason)}</span>`:esc(String(cell.value))}</td><td>${esc(def)}</td></tr>`;
        const totalRow = reach.totalPublishable
          ? `<tr><td><b>Patients in the programme</b></td><td class="tnum"><b>${esc(String(reach.total))}</b></td><td>Verified register at cut-off</td></tr>`
          : `<tr><td><b>Patients in the programme</b></td><td class="tnum"><span class="muted">— ${esc(reach.totalReason)}</span></td><td>Verified register at cut-off</td></tr>`;
        /* The register total travels with each standalone measure: a count that
           happens to equal it is that total, and this document withholds it. */
        const extras = [
          donorStandalone('Home visits recorded', f.visits.length, DONOR_FLOOR, reach.total),
          donorStandalone('Care plans on file', f.withPlan, DONOR_FLOOR, reach.total),
          donorStandalone('Referrals closed with a clinical report', f.closed.length, DONOR_FLOOR, reach.total),
        ];
        const extraRows = extras.map((c, k) => cellRow(c.label, ['All visits in the register','Initial plan recorded at enrolment','Status closed with evidence'][k], c)).join('');
        return `<table><thead><tr><th>Measure</th><th style="text-align:right">Value</th><th>Definition</th></tr></thead><tbody>
          ${totalRow}
          ${cellRow('Currently receiving care', 'Status active or extended', reach.cells.find(c=>c.key==='active'))}
          ${cellRow('Discharged through the programme', 'Documented discharge only', reach.cells.find(c=>c.key==='discharged'))}
          ${reach.cells.find(c=>c.key==='withdrawn') && reach.cells.find(c=>c.key==='withdrawn').suppressed ? '' : cellRow('Care withdrawn or ended', 'No longer in care', reach.cells.find(c=>c.key==='withdrawn'))}
          ${extraRows}
        </tbody></table>
        <p style="font-size:11px;color:#5F6B7A">${esc(reach.note)} A figure resting on fewer than ${DONOR_FLOOR} people is never shown.</p>`;
      })()}
      <h4>2. Reach by ministry area</h4>
      ${(()=>{
        const areaCells = f.counties.flatMap(c=>c.areas.map(a=>({label:a.name, value:f.patients.filter(p=>p.areaId===a.id).length})));
        const part = donorPartition(areaCells);
        if(!part.cells.length) return `<div class="empty small">No ministry areas are listed for this scope.</div>`;
        if(part.withdrawn || !part.totalPublishable){
          return `<div class="alert info" style="font-size:12px">${esc(part.note)} The breakdown is withheld rather than shown in part, because any small area could then be calculated from the figures beside it.</div>`;
        }
        /* Page-level differencing. Every ministry area sums to the whole
           register, so publishing them beside a care-state figure hands back
           the withheld state:

             register 42 (area cells 22 + 20), active 40, discharged 0
             -> 42 - 40 - 0 = 2, the withdrawn count the reach table withheld

           The reach table's own note claimed the hidden state could not be
           recovered by subtraction while this section published exactly the
           total needed to do it. When the care-state total is withheld, this
           breakdown must be withheld too — the two sections are one document
           and are read together. */
        const areaSum = part.cells.filter(r=>r.value>0).reduce((n,r)=>n+(Number(r.value)||0),0);
        if(!reach.totalPublishable && areaSum === Number(reach.total)){
          return `<div class="alert info" style="font-size:12px">These areas add up to the whole register, and the programme total is withheld above because one care state is too small to publish. Showing this breakdown would give that hidden figure back by subtraction, so it is withheld with the total it reproduces. The care states above are published on their own for that reason.</div>`;
        }
        return chartRows({rows:part.cells.filter(r=>r.value>0).map(r=>({label:r.label, value:r.value})),
          title:'Patients by ministry area', unit:'patients', labelHead:'Ministry area', valueHead:'Patients', empty:'No ministry area holds five or more patients in this scope.'});
      })()}
      <h4>3. Support delivered</h4>
      ${(()=>{
        const recipients = new Set(f.support.map(s=>s.patientId)).size;
        const gate = donorSupportPublishable(recipients);
        if(!gate.publishable){
          return `<div class="alert info" style="font-size:12px">${esc(gate.reason)}</div>`;
        }
        return `<table><thead><tr><th>Item</th><th style="text-align:right">Quantity</th></tr></thead><tbody>
          ${support.map(r=>`<tr><td>${esc(r.item)}</td><td class="tnum">${r.qty}</td></tr>`).join('')||'<tr><td colspan="2">No support recorded in this period</td></tr>'}
        </tbody></table>`;
      })()}
      <h4>4. Resources</h4>
      ${f.finance? `<table><tbody>
        <tr><td>Approved budget</td><td class="tnum" style="text-align:right">${money(f.finance.budget)}</td></tr>
        <tr><td>Paid and reconciled</td><td class="tnum" style="text-align:right">${money(f.finance.paid)}</td></tr>
        <tr><td>Remaining</td><td class="tnum" style="text-align:right">${money(f.finance.remaining)}</td></tr>
      </tbody></table>` : '<p style="font-size:12px">Financial figures are outside the authority of the role that generated this report and are therefore omitted, not estimated.</p>'}
      <h4>5. Limitations</h4>
      <p style="font-size:12px">These are counts of verified records, not proof that a service caused a health outcome. Where records are missing the corresponding figure is lower than the true position; the data-quality report names the gaps. Figures resting on fewer than ${DONOR_FLOOR} people are withheld, and a breakdown containing one is withheld in full so that no hidden figure can be recovered by subtraction.</p>`;
    return reportShell({ title:'Donor Programme Summary', sub:'Aggregate reach and resources, no identifying detail',
      meta: metaBase(), body, classification: donorClassification(true) });
  }

  if(type==='condition_summary'){
    const agg = COND.aggregate(user,{countyId});
    const body = `
      <h4>1. Recorded conditions</h4>
      <table><thead><tr><th>Condition</th><th>Classification</th><th>Sensitivity</th><th style="text-align:right">Patients</th></tr></thead><tbody>
        ${agg.rows.map(r=>`<tr><td>${esc(r.label)}</td><td>${esc((COND.def(r.key)||{}).cls||'-')}</td>
          <td>${r.sensitive?'Sensitive':'Standard'}</td>
          <td class="tnum"${r.n===null?' title="Counts of one to four people are withheld as a band, not a number. A withheld figure is not zero."':''}>${r.n===null?esc(r.band):r.n}</td></tr>`).join('')||'<tr><td colspan="4">No conditions recorded</td></tr>'}
      </tbody></table>
      <h4>2. Suppression statement</h4>
      <p style="font-size:12px">${agg.note||'No category fell below the reporting threshold of five patients.'}
      Counts are of patients, not episodes. Only conditions recorded by a clinician or a caregiver are counted; nothing is inferred.</p>`;
    return reportShell({ title:'Condition Summary', sub:'Structured conditions with small-group suppression',
      meta: metaBase(), body, classification:'Restricted departmental' });
  }

  return `<div class="card"><div class="card-b">${emptyState('Report not available','This report type is not configured for your role.','file')}</div></div>`;
}

/* Every printed report goes through here, so the blank-form notice cannot be
   omitted by one builder: a document whose sources hold nothing says so in one
   place, on the page, instead of leaving a reader to infer a measured zero from
   a column of noughts. */
/* ---------- A4 on printed documents -----------------------------------------
   The report documents are hand-written tables, and the small-number rule was
   applied by argument: patient_figures bands its ministry-area cells at
   "Fewer than 5" and then prints the same three people three paragraphs lower
   under "Opening active caseload", "Partial calculation" and "System active
   count". Gating one of two blocks that draw the same records is worse than
   gating neither, because the page looks audited.

   The rule is now applied to the finished document, to every table on it, on
   the way out. A cell is banded when its row and column heads describe people
   and its text is a bare 1-4; money, percentages, durations and bare year or
   month columns are left alone, because a cost is not a person. Each banded
   cell states what was withheld and why, in place.
   ---------------------------------------------------------------------------- */
const DOC_PERSON = /\b(patients?|children|child|people|persons?|households?|caregivers?|families|orphans?|widows?|deceased|clients?|beneficiaries|members|adults|minors|girls|boys|women|men|mothers?|fathers?|visits?|support records|requests?|referrals?|inpatients?|outpatients?|caseload|enrolled|discharged|follow.?up|assessed|found at home|calculation|transfers?|indicators?|milestones?|awaiting|outstanding|submitted|approved|completed|rejected|screened|counselled|tested|village-based|slum-based|ministry area)\b/i;
const DOC_NOT_PERSON = /\b(kes|ksh|usd|eur|percent|%|shillings?|budget|cost|spent|paid|committed|remaining|amount|value|score|rate|days?|weeks?|months?|years?|hours?|variance|column|cell)\b/i;
const DOC_BARE = /^(\d{1,3})$/;
const DOC_FINANCIAL_ROW = /\b(transactions?|receipts?|payments?|fares?|amounts?|budgets?|costs?|spent|paid|invoices?|vouchers?|reconciled|reconciliation (?:total|amount)|balances?|minutes|hours|days?|weeks?|months?|years?|average|rate)\b/i;
function bandSmallCountsInDoc(html){
  if(typeof html !== 'string' || html.indexOf('<table') < 0) return html;
  const tables = html.split(/(<table[\s\S]*?<\/table>)/g);
  return tables.map(chunk => {
    if(chunk.indexOf('<table') !== 0) return chunk;
    const rows = chunk.split(/(<tr[\s\S]*?<\/tr>)/g);
    let tableHeads = [];
    const out = rows.map(rowHtml => {
      if(rowHtml.indexOf('<tr') !== 0) return rowHtml;
      const cells = rowHtml.split(/(<t[hd][\s\S]*?<\/t[hd]>)/g);
      const texts = [];
      for(let i=0;i<cells.length;i++){
        if(cells[i].indexOf('<t')===0){
          const inner = cells[i].replace(/<[^>]+>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
          texts.push(inner);
        }
      }
      if(/<th[\s>]/.test(rowHtml)) { tableHeads = texts; return rowHtml; }   /* header row */
      let col = -1;
      return cells.map(c => {
        if(c.indexOf('<t')!==0) return c;
        col += 1;
        const inner = c.replace(/<[^>]+>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
        const m = DOC_BARE.exec(inner);
        if(!m) return c;
        const n = Number(m[1]);
        if(n < 1 || n >= 5) return c;
        /* The row's identifying text is not always its first cell: caseload and
           movement tables put an empty cell first and the label in the second
           cell. Read every text cell in the row except the ones that are
           themselves bare numbers, so the label is found wherever it sits. */
        /* A duration is a unit, not a subject: "60 days · 2" is two people at
           the sixty-day milestone, so the "days" must not be read as the row
           being about time. Durations and percentages are removed before the
           row is described, not after. */
        const stripUnits = t => t.replace(/\b\d+\s*(days?|weeks?|months?|years?)\b/gi,' ')
                                 .replace(/\b\d+(\.\d+)?\s*%/g,' ')
                                 .replace(/\b\d+(st|nd|rd|th)\b/gi,' ')
                                 .replace(/\s+/g,' ').trim();
        const rowText = texts.filter(t => t && !DOC_BARE.test(t)).map(stripUnits).filter(Boolean).join(' ')
          || stripUnits(texts[0]||'');
        const colHead = tableHeads[col] || '';
        const context = rowText + ' ' + colHead;
        /* A row that is explicitly about money, a document or a duration is
           never a person count, whatever the column above it is headed. "Requests
           awaiting reconciliation" and "Transactions posted" share a column, and
           only one of them counts people. */
        if(DOC_FINANCIAL_ROW.test(rowText)) return c;
        /* A row carrying money is a money row, whatever else it is headed: the
           expenditure line reads "Outpatient expenses | KES 420,000 | ... |
           4% | 3 transactions", and the word "transactions" in its last cell
           must not turn the count beside a shilling figure into a person. */
        if(/\b(KES|KSh|USD|EUR)\b/.test(rowText) || /\b\d[\d,]*(\.\d+)?\s*%/.test(rowText)) return c;
        if(!DOC_PERSON.test(context)) return c;
        if(DOC_NOT_PERSON.test(rowText) && !DOC_PERSON.test(rowText)) return c;
        return c.replace(/>[\s\S]*</, '><span title="Counts of one to four people are withheld as a band, not a number: beside a village, a caregiver or a condition, a figure that low describes the people in it.">Fewer than 5</span><');
      }).join('');
    }).join('');
    return out;
  }).join('');
}

/* The statement that belongs with any document that withheld something. It is
   added here, after the banding, and not in reportShell: the shell is handed an
   unbanded body, so a check for a band inside it can never fire - the same
   wrong-layer mistake this audit made twice before. A band protects the people
   it describes; it does not make two releases unlinkable, and a reader who is
   not told that will trust the band further than it deserves. */
const DIFFERENCING_NOTE = `<p class="rpt-differencing-note" style="font-size:10.5px;color:#5F6B7A;margin:10px 0 0;border-top:1px solid #E3E7EE;padding-top:8px">
  <b>About the withheld figures.</b> A cell reading “Fewer than 5” is <b>withheld, not zero</b>, and must not be added up as one.
  Withholding protects the people a small count describes; it does not make two releases unlinkable. Comparing this document
  with an earlier or later one — including one issued for a narrower period, a single ministry area or a subset of the register —
  can still recover a figure withheld here, by subtraction. That risk is stated rather than implied, and it is a reason to control
  who holds both documents, not a reason to trust the band alone.
</p>`;

function withDifferencingNote(html){
  if(!/Fewer than 5/.test(html)) return html;
  if(/rpt-differencing-note/.test(html)) return html;
  const at = html.lastIndexOf('<div class="rfoot">');
  if(at < 0) return html;
  return html.slice(0,at) + DIFFERENCING_NOTE + html.slice(at);
}

function buildReportDoc(type, params, user){
  const html = withDifferencingNote(bandSmallCountsInDoc(buildReportDocInner(type, params, user)));
  if(!/class="report-doc"/.test(html)) return html;
  let countyId = 'all';
  try{ countyId = reportCountyForUser(user, params && params.countyId); }catch(_e){}
  const blank = (()=>{ try{ return REPORTS.blankSource(user, countyId); }catch(_e){ return false; } })();
  /* The certification banner is printed on the document, not only stored beside
     it. A reader holding the page has no access to the record fields, and
     "certified" is exactly the claim a printed report makes by existing. */
  let cert = null;
  try{ cert = (typeof REPORTS!=='undefined' && REPORTS.certification)
    ? REPORTS.certification(user, { countyId }) : null; }catch(_e){ cert = null; }
  const certBanner = cert && cert.status !== 'certified'
    ? `<div class="alert crit" data-report-certification="uncertified" style="margin:10px 0">
        <b>Not certified — ${esc(String(cert.blocking))} blocking data-quality finding${cert.blocking===1?'':'s'} in this scope.</b>
        <span class="small">${esc(cert.reason)} The figures below are real, but this document is not certified until those records are corrected.</span></div>`
    : '';
  let marked = html.replace('<div class="report-doc" id="reportDoc">',
    `<div class="report-doc" id="reportDoc" data-report-blank="${blank?'true':'false'}" data-report-certification="${cert?esc(cert.status):'unchecked'}">`);
  if(certBanner) marked = marked.replace('<div class="rpt-body-flow">', certBanner + '<div class="rpt-body-flow">');
  if(!blank) return marked;
  return marked.replace('<div class="rpt-body-flow">',
    `<div class="alert warn" data-blank-form="true" style="margin:10px 0"><b>Blank form — no records in this period.</b>
      <span class="small">Nothing in the register, visits, requests or expenditure matches this report's period and scope. The figures below are the empty form, not a measured zero; they must not be read as results.</span></div><div class="rpt-body-flow">`);
}

function renderReportView(user, params){
  const rec = params.id ? REPORTS.archive(user,{}).find(r=>r.id===params.id) : null;
  if(params.id&&!rec) return emptyState('Report unavailable','This report cannot be found in your authorised archive.','lock');
  const type = rec? rec.type : params.type;
  const definition=REPORTS.types().find(t=>t.type===type);
  if(!definition||!definition.caps.some(cap=>RBAC.has(user,cap))) return emptyState('Report unavailable','This report is not available to your account.','lock');
  const countyId = reportCountyForUser(user,rec?rec.countyId:params.countyId);
  const tblMode = (typeof isChartTableMode==='function' && isChartTableMode());
  let html;
  /* True only when an archived report has no verified preserved copy, so the
     page is current data wearing a historical title. The note below is gated on
     this rather than on "is it archived", which is what made a verified
     preserved report carry a live-reconstruction warning. */
  let reconstruction = false;
  if(rec){
    /* An archived report is shown as the document that was issued, provided its
       content still matches the hash stored with it. A report whose preserved
       copy is missing or altered is labelled a live reconstruction, with the
       reason - it is never presented as the issued document. */
    const preserved = REPORTS.preserved(rec);
    if(preserved.ok){
      html = preserved.html.replace('<div class="report-doc" id="reportDoc"',
        `<div class="report-doc" id="reportDoc" data-preserved="true" data-sha256="${preserved.sha256}"`);
      html = html.replace('<div class="rpt-body-flow">',
        `<div class="alert info" data-preserved-note="true" style="margin:10px 0"><b>Preserved report</b>
          <span class="small">· generated ${fmtDateTime(rec.generatedAt)} · v${rec.version} · content hash ${esc(preserved.sha256.slice(0,16))}… verified. This is the document as issued, not a reconstruction.</span></div><div class="rpt-body-flow">`);
    }else{
      reconstruction = true;
      html = buildReportDoc(type,{...(rec?.params||params),countyId: countyId==='all'?'all':countyId}, user);
      html = html.replace('<div class="report-doc" id="reportDoc"',
        `<div class="report-doc" id="reportDoc" data-preserved="false"><p data-reconstruction-reason="${esc(preserved.code||'report_snapshot_absent')}"><strong>Live reconstruction:</strong> ${esc(preserved.reason||'no preserved copy is stored')} This is current data, not a preserved historical report.</p>`);
    }
  }else{
    html = buildReportDoc(type,{...(rec?.params||params),countyId: countyId==='all'?'all':countyId}, user);
  }
  const exportMenu = (typeof utilMenu==='function') ? utilMenu('Export & Print', [
    { label:'Print / Save PDF', icon:'download', act:'print' },
    { label:'Download Word (.docx)', icon:'file', act:'export-report-docx', attrs:`data-type="${esc(type||'')}" data-id="${esc(rec?.id||'')}" data-county-id="${esc(countyId||'')}" data-date="${esc(rec?.params?.date||params.date||'')}"` },
    ...(rec ? [{ label:type==='patient_figures'?'Download current area figures CSV':'Download generation metadata CSV', icon:'columns', act:'export-report', attrs:`data-id="${esc(rec.id)}"` }] : [])
  ], { icon:'download', primary:true }) : `<button class="btn btn-sm btn-primary" data-act="print">${ic('download',14)} Print / PDF</button>`;
  return `<div class="row no-print" style="margin-bottom:14px;justify-content:space-between;flex-wrap:wrap;gap:8px">
      <button class="btn btn-sm btn-ghost" data-act="go" data-v="reports">${ic('back',13)} Back to Report Centre</button>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${rec?`<span class="chip">${esc(rec.title)} · ${type==='weekly_indicators'?'provisional ISO key ':''}${esc(rec.periodKey)} · v${rec.version}</span>`:`<span class="chip">Live Report Preview</span>`}
        <button class="btn btn-sm ${tblMode?'btn-primary':'btn-ghost'}" data-act="toggle-chart-table-mode">${ic('columns',14)} ${tblMode?'Show Charts & Tables':'Tables Only'}</button>
        ${exportMenu}
      </div>
    </div>${reconstruction ? '<div class="note no-print" style="margin-bottom:12px">This is a live reconstruction using current data, not a preserved copy of the report at generation time.</div>' : ''}${html}`;
}


/* ------------------------------------------------------------
   Clinic appointments (TCA) — W4/W5
   One page, reached from the Hospital operations nav, that shows the same
   recorded dates to the administrator, the medical case manager, the hospital
   focal person and the caregiver. The dates themselves are derived by
   CLINIC_APPT; this function only frames them.
   ------------------------------------------------------------ */
function renderAppointments(user){
  if(typeof CLINIC_APPT_UI==='undefined') return deniedPanel('hosp.request.review');
  const recording = CLINIC_APPT_UI.canRecord(user);
  const pending = repo.requests(user).filter(r=>!['closed','rejected','declined'].includes(r.status) && !CLINIC_APPT.bookingFor(r));
  return pageHead('Clinic appointments (TCA)',
    'The date a patient was told to return, recorded once and read by every desk that needs it.',
    recording?`<button class="btn btn-sm btn-ghost" data-act="open-tca" data-id="${pending[0]?pending[0].id:''}" ${pending.length?'':'disabled'}>${ic('calendar',15)} Record a date</button>`:'')
  + `<div class="alert info" style="margin-bottom:16px">${ic('info',16)}<div>
      <b>A TCA is a date the patient was told, not a visit that happened</b>
      <span class="small">Appointments here come from a recorded hospital visit or a post-visit follow-up. Nothing is generated from a request, a status or a passing date. Reminders repeat the date and the clinic; they never assert attendance.</span>
    </div></div>`
  + (CLINIC_APPT_UI.reminders(user,{withinDays:21}) || '')
  + CLINIC_APPT_UI.panel(user)
  + card('Requests with no appointment date',
      table([
        {label:'Request', render:r=>`<div class="cellname">${esc(r.no||r.code)}<span class="sm">${esc((r.reason||'').slice(0,58))}</span></div>`},
        {label:'Patient', render:r=>{const p=DB.db.patients.find(x=>x.id===r.patientId);
          if(!p) return '—';
          return donorMayNamePatient(user,p)
            ?`<span class="small">${esc(p.name)}</span><span class="xs muted" style="display:block">${esc(areaName(p.areaId))}</span>`
            :`<span class="small muted">Not named to this account</span><span class="xs muted" style="display:block">${esc(areaName(p.areaId))}</span>`;}},
        {label:'Status', render:r=>rBadge(r.status)},
        {label:'', cls:'act', render:r=>recording?`<button class="btn btn-xs btn-primary" data-act="open-tca" data-id="${r.id}">${ic('calendar',12)} Record date</button>`:'<span class="xs muted">read only</span>'}
      ], pending.slice(0,10), {emptyMsg:'Every open request in your scope has an appointment date or needs none.'}),
      {sub:'Recorded at the visit or at post-visit follow-up. A request with no visit yet legitimately has no date.'});
}


/* ------------------------------------------------------------
   Clinical review queue — W13
   The page frames REVIEW_QUEUE; it does not re-order or re-decide anything.
   ------------------------------------------------------------ */
function renderReviewQueue(user){
  if(typeof REVIEW_QUEUE==='undefined') return deniedPanel('pdca.review');
  const q = REVIEW_QUEUE.build(user);
  return pageHead('Clinical review queue',
    'Reports are reviewed in the order they were submitted. Only the oldest is actionable, so no one waits longer because somebody else was easier to open.',
    `<button class="btn btn-sm btn-ghost" data-act="go" data-v="reports">${ic('file',14)} Report centre</button>`)
  + `<div class="alert info" style="margin-bottom:16px">${ic('info',16)}<div>
      <b>The queue is ordered by submission time, not by preference</b>
      <span class="small">Everything waiting is visible with its position and its age. A report behind the head can be opened only after the head is released with a recorded reason — a safety valve, not a shortcut. A safeguarding note is surfaced separately and never moves anyone up this queue.</span>
    </div></div>`
  + REVIEW_QUEUE.panel(user);
}

/* W6 — the director's index. Reads as a statement about queues, records and
   steps; there is no per-person figure in it by construction. */
function renderPerformanceIndex(user){
  if(typeof PERFORMANCE_INDEX==='undefined') return deniedPanel('report.executive');
  const mayView = RBAC.has(user,'report.executive') || RBAC.has(user,'report.departmental') || RBAC.has(user,'clinical.mcm') || RBAC.has(user,'cost.view');
  if(!mayView) return deniedPanel('report.executive');
  return pageHead('Performance index — where the work waits',
    'Timeliness, completion and capture, per ministry area and per team. Every figure carries its definition and its denominator; nothing here ranks a person.',
    `<button class="btn btn-sm btn-ghost" data-act="perf-ledger">${ic('file',14)} Method ledger</button>`)
    + PERFORMANCE_INDEX.panel(user)
    + (typeof TREATMENT_PROGRESS!=='undefined' ? `<div style="margin-top:16px">${TREATMENT_PROGRESS.cohortPanel(user)}</div>` : '');
}

/* W16 — the inbox as a mail handler. */
function renderMail(user){
  if(typeof MAIL==='undefined') return deniedPanel('message.use');
  return pageHead('Inbox',
    'Mail with To, CC and BCC handled separately, threads, and attachments by reference. A CC cannot read what a BCC was sent.',
    `<button class="btn btn-sm btn-primary" data-act="compose-message">${ic('plus',14)} Compose</button>`)
    + MAIL.panel(user);
}
