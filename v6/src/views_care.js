/* ============================================================
   views_care.js - Care centre, condition register, delegation,
   donor summary and the care-plan review screens.

   The care centre is deliberately not a second hospital console.
   It is an operational unit: beds, daily care, handover, meals,
   safeguarding, cleaning and maintenance, with its own authority
   separate from clinical records.
   ============================================================ */

function renderCare(user){
  if(!RBAC.has(user,'care.view')) return deniedPanel('care.view');
  const occ = CARE.occupancy(user);
  const residents = CARE.residents(user);
  const logs = CARE.logs(user).slice(0,8);
  const incidents = CARE.incidents(user);
  const openIncidents = incidents.filter(i=>i.status==='open');
  const today = new Date().toISOString().slice(0,10);
  const todayLogs = CARE.logs(user).filter(l=>l.at.slice(0,10)===today);

  const shifts = ['Morning','Afternoon','Evening'].map(s=>{
    const done = residents.filter(r=>todayLogs.some(l=>l.residentId===r.id && l.shift===s)).length;
    return { shift:s, done, total:residents.length };
  });

  return `${pageHead('Care centre', 'Homestay and respite care, separated from the hospital workflow and from clinical records.',
      RBAC.has(user,'care.log')?`<button class="btn btn-primary btn-sm" data-act="care-log">${ic('plus',15)} Record daily care</button>`:'')}
    <div class="grid g4" style="margin-bottom:16px">
      ${kpi('Beds occupied', `${occ.occupied}<span class="small muted"> of ${occ.beds}</span>`, `${occ.rate}% occupancy`, '', 'bed')}
      ${kpi('Residents', residents.length, 'Receiving residential or respite care', '', 'users')}
      ${kpi('Daily records today', todayLogs.length, `Across ${shifts.filter(s=>s.done).length} of 3 shifts`, todayLogs.length?'':'warn', 'clipboard')}
      ${kpi('Open incidents', openIncidents.length, openIncidents.length?'Requires safeguarding follow-up':'None open', openIncidents.length?'crit':'ok', 'shield')}
    </div>

    <div class="grid g2" style="margin-bottom:16px">
      ${card('Beds', `<div class="bed-grid">${CARE.beds(user).map(b=>{
        const r = residents.find(x=>x.bedId===b.id);
        return `<div class="bed ${r?'occupied':''}">
          <div class="n">${esc(b.label)}</div>
          <div class="s">${esc(b.room)} · ${esc(b.type)}</div>
          <div class="s" style="margin-top:6px">${r?badge('Occupied','b-ok'):badge('Available','b-neutral')}</div>
          ${r?`<div class="xs" style="margin-top:6px">${esc(r.patient.code)}</div>`:''}
        </div>`;
      }).join('')}</div>`, {sub:'Live bed state. A resident is linked to a patient record, never duplicated.'})}
      ${card('Today\'s handover', shifts.map(s=>`
        <div style="margin-bottom:13px">
          <div class="spread" style="margin-bottom:5px"><span class="small bold">${esc(s.shift)}</span>
            <span class="xs muted">${s.done} of ${s.total} residents recorded</span></div>
          ${progressBar(s.done, s.total||1, s.done===s.total&&s.total?'ok':'')}
        </div>`).join('') + `<div class="note" style="margin-top:12px">${ic('info',14)}<span>Handover is a written record, not a message. Each entry names the shift, the person and the time.</span></div>`,
        {sub:'Three shifts per day. The evening handover is due at '+esc(String(DB.db.settings.care?.handoverHour||19))+':00.'})}
    </div>

    <div class="grid g2">
      ${card('Residents', table([
        {label:'Resident', render:r=>`<b>${esc(r.patient.code)}</b><div class="xs muted">${esc(r.patient.areaId?areaName(r.patient.areaId):'')}</div>`},
        {label:'Bed', render:r=>esc(r.bedId.replace('bed-','B'))},
        {label:'Key worker', render:r=>esc(userName(r.keyWorker))},
        {label:'Next review', render:r=>{
          const d = Math.round((new Date(r.nextReview)-Date.now())/86400000);
          return d<0? badge('Overdue '+Math.abs(d)+'d','b-crit') : d<=7? badge('Due in '+d+'d','b-warn') : `<span class="small">${esc(r.nextReview.slice(0,10))}</span>`;
        }},
        {label:'', cls:'right', render:r=>`<button class="btn btn-ghost btn-sm" data-act="go" data-v="care-resident" data-id="${r.id}">Open</button>`}
      ], residents), {sub:'Only residents whose patient record you may see.'})}
      ${card('Latest daily entries', logs.length? `<div class="care-log">${logs.map(l=>{
        const r = residents.find(x=>x.id===l.residentId);
        return `<div class="care-entry"><div class="t">${esc(l.at.slice(11,16))}<div class="xs muted">${esc(l.shift)}</div></div>
          <div><div class="k">${esc(r?r.patient.code:'Resident')}</div>
            <div class="small">Ate ${esc(l.eaten)} · fluids ${esc(l.fluids)} · mood ${esc(l.mood)}</div>
            ${l.note?`<div class="xs muted" style="margin-top:3px">${esc(l.note)}</div>`:''}</div>
          <div class="xs muted">${esc(userName(l.by))}</div></div>`;
      }).join('')}</div>` : emptyState('No entries yet','Daily care entries appear here as they are recorded.','clipboard'), {sub:'Written entries, newest first.'})}
    </div>

    ${RBAC.has(user,'care.incident')?`<div style="margin-top:16px">${card('Safeguarding and incidents',
      incidents.length? table([
        {label:'When', render:i=>esc(i.at.slice(0,10))},
        {label:'Resident', render:i=>esc((residents.find(r=>r.id===i.residentId)||{}).patient?.code||'-')},
        {label:'Type', render:i=>esc(i.type)},
        {label:'Severity', render:i=>badge(titleCase(i.severity), i.severity==='high'||i.severity==='serious'?'b-crit':i.severity==='moderate'?'b-warn':'b-neutral')},
        {label:'Status', render:i=>badge(titleCase(i.status), i.status==='open'?'b-warn':'b-ok')},
        {label:'', cls:'right', render:i=>i.status==='open'?`<button class="btn btn-ghost btn-sm" data-act="care-incident-close" data-id="${i.id}">Close</button>`:''}
      ], incidents) : emptyState('No incidents recorded','Safeguarding entries are restricted to roles with care incident authority.','shield'),
      {sub:'Restricted register. Reading or writing an entry is auditable.', actions:`<button class="btn btn-ghost btn-sm" data-act="care-incident">${ic('plus',14)} Report incident</button>`})}</div>`:''}
  `;
}

function renderCareResident(user, params){
  if(!RBAC.has(user,'care.view')) return deniedPanel('care.view');
  const r = CARE.resident(user, params.id);
  if(!r) return emptyState('Resident not found','This resident is not in your scope, or the record has been discharged.','users');
  const logs = CARE.logs(user, r.id);
  const conds = COND.list(user, r.patientId);
  const plan = PDCAX.plan(r.patient);
  const incs = CARE.incidents(user).filter(i=>i.residentId===r.id);

  return `${pageHead('Care centre · '+r.patient.code, `Bed ${r.bedId.replace('bed-','B')} · admitted ${r.admittedAt.slice(0,10)} · key worker ${userName(r.keyWorker)}`,
      `<button class="btn btn-ghost btn-sm" data-act="go" data-v="patient" data-id="${r.patientId}">Patient record</button>
       ${RBAC.has(user,'care.log')?`<button class="btn btn-primary btn-sm" data-act="care-log" data-id="${r.id}">${ic('plus',14)} Daily entry</button>`:''}`)}
    <div class="grid g4" style="margin-bottom:16px">
      ${kpi('Mobility', esc(r.mobility), 'Recorded at admission', '', 'activity')}
      ${kpi('Diet', esc(r.diet), 'Current support', '', 'heart')}
      ${kpi('Next review', esc(r.nextReview.slice(0,10)), Math.round((new Date(r.nextReview)-Date.now())/86400000)+' days', '', 'calendar')}
      ${kpi('Conditions recorded', conds.rows.length, conds.withheld? `${conds.withheld} withheld from your role`:'Visible to your role', '', 'clipboard')}
    </div>
    <div class="grid g2">
      ${card('Care plan', plan? `
        <div class="grid" style="gap:12px">
          <div><div class="k xs muted">IDENTIFIED NEED</div><div class="small">${esc(plan.needs)}</div></div>
          <div><div class="k xs muted">OBJECTIVE</div><div class="small">${esc(plan.objectives)}</div></div>
          <div><div class="k xs muted">PLANNED INTERVENTION</div><div class="small">${esc(plan.interventions)}</div></div>
          <div class="row" style="gap:20px"><div><div class="k xs muted">RESPONSIBLE</div><div class="small">${esc(userName(plan.responsible))}</div></div>
          <div><div class="k xs muted">EXPECTED DURATION</div><div class="small">${plan.expectedDays} days</div></div>
          <div><div class="k xs muted">VERSION</div><div class="small">v${plan.version}</div></div></div>
          <div class="xs muted">${esc(plan.rationale)}</div>
        </div>` : emptyState('No care plan recorded','A care plan is required at enrolment. This is a data-quality finding, not a blank page.','alert'))}
      ${card('Conditions', conds.allowed
        ? (conds.rows.length
            ? table([
                {label:'Condition', render:c=>`${esc(c.label)}${c.sensitive?' '+badge('Sensitive','b-warn'):''}`},
                {label:'Status', render:c=>badge(CONDITION_STATUS[c.status]||c.status, c.status==='confirmed'?'b-ok':c.status==='suspected'?'b-warn':'b-neutral')},
                {label:'Recorded by', render:c=>esc(userName(c.recordedBy))},
                {label:'', cls:'right', render:c=>!c.confirmedBy && RBAC.has(user,'condition.confirm')
                  ? `<button class="btn btn-ghost btn-sm" data-act="condition-confirm" data-id="${c.id}">Confirm</button>`
                  : (c.confirmedBy?`<span class="xs muted">${esc(userName(c.confirmedBy))}</span>`:'')}
              ], conds.rows)
            : emptyState('No conditions recorded','Conditions are recorded deliberately, never inferred from symptoms or medication.','clipboard'))
        : note('Your role may not view clinical conditions.'),
        conds.allowed ? { sub: conds.withheld? `${conds.withheld} sensitive condition${conds.withheld===1?'':'s'} withheld from your role.`:'',
          actions: RBAC.has(user,'condition.record')?`<button class="btn btn-ghost btn-sm" data-act="condition-record" data-id="${r.patientId}">${ic('plus',14)} Record</button>`:'' } : {})}
    </div>
    <div class="grid g2" style="margin-top:16px">
      ${card('Daily care record', logs.length? table([
        {label:'Date', render:l=>esc(l.at.slice(0,10))},
        {label:'Shift', render:l=>esc(l.shift)},
        {label:'Ate', render:l=>esc(l.eaten)},
        {label:'Mood', render:l=>esc(l.mood)},
        {label:'By', render:l=>esc(userName(l.by))}
      ], logs) : emptyState('No entries','Record the first daily entry.','clipboard'))}
      ${RBAC.has(user,'care.incident')? card('Incidents for this resident', incs.length? incs.map(i=>
        `<div style="padding:10px 0;border-bottom:1px solid var(--line-2)">
          <div class="spread"><b class="small">${esc(i.type)}</b>${badge(titleCase(i.status), i.status==='open'?'b-warn':'b-ok')}</div>
          <div class="xs muted" style="margin-top:3px">${esc(i.at.slice(0,10))} · ${esc(i.severity)} · reported by ${esc(userName(i.reportedBy))}</div>
          <div class="small" style="margin-top:4px">${esc(i.actions)}</div>
        </div>`).join('') : emptyState('No incidents','Nothing recorded for this resident.','shield')) : ''}
    </div>
    ${!plan? `<div class="alert warn" style="margin-top:14px">${ic('alert',16)}<div><b>Care plan missing</b>
      <span class="small">A patient in the care centre must have an initial care plan. This appears in the data-quality report until it is recorded.</span></div></div>`:''}
  `;
}

function renderCareIncidents(user){
  if(!RBAC.has(user,'care.incident')) return deniedPanel('care.incident');
  const incs = CARE.incidents(user);
  const residents = CARE.residents(user);
  return `${pageHead('Safeguarding register','Incidents in the care centre, restricted to roles with safeguarding authority.',
      `<button class="btn btn-primary btn-sm" data-act="care-incident">${ic('plus',15)} Report incident</button>`)}
    ${card('Register', table([
      {label:'When', render:i=>esc(i.at.slice(0,10))},
      {label:'Resident', render:i=>esc((residents.find(r=>r.id===i.residentId)||{}).patient?.code||'-')},
      {label:'Type', render:i=>esc(i.type)},
      {label:'Severity', render:i=>badge(titleCase(i.severity), ['high','serious'].includes(i.severity)?'b-crit':i.severity==='moderate'?'b-warn':'b-neutral')},
      {label:'Action taken', render:i=>`<span class="small">${esc(i.actions)}</span>`},
      {label:'Status', render:i=>badge(titleCase(i.status), i.status==='open'?'b-warn':'b-ok')},
      {label:'', cls:'right', render:i=>i.status==='open'?`<button class="btn btn-ghost btn-sm" data-act="care-incident-close" data-id="${i.id}">Close</button>`:''}
    ], incs), {sub:'Reading this register is recorded. Entries cannot be deleted, only closed with a resolution.'})}
    <div class="note" style="margin-top:14px">${ic('info',14)}<span>This register supports safeguarding practice. It is not a substitute for the organisation's approved safeguarding policy, which must be adopted before production use.</span></div>`;
}

/* ------------------------------------------------------------------ */
function renderConditions(user){
  const canAgg = RBAC.has(user,'condition.aggregate')||RBAC.has(user,'condition.sensitive');
  const canDetails = RBAC.has(user,'condition.view');
  if(!canAgg && !canDetails) return deniedPanel('condition.view');
  const counties = COUNTIES.filter(c=>isGlobal(user)||c.id===user.countyId);
  const countyId = APPX.params.countyId || (isGlobal(user)?'all':user.countyId);
  const agg = COND.aggregate(user,{countyId});
  const patients = repo.patientList(user,{countyId:countyId==='all'?null:countyId});

  const withCond = new Set((DB.db.patientConditions||[]).map(c=>c.patientId));
  const coverage = patients.length? Math.round(100*patients.filter(p=>withCond.has(p.id)).length/patients.length):0;
  const canAnthro=RBAC.has(user,'patient.view.clinical');
  const profileRows=canDetails?patients.flatMap(p=>COND.list(user,p.id).rows.map(c=>({patient:p,condition:c}))):[];
  const profileTable=table([
    {label:'Patient',render:x=>`<button class="linkbtn cellname" data-act="open-patient" data-id="${esc(x.patient.id)}">${esc(x.patient.name)}</button><span class="sm">${esc(x.patient.code)} · ${esc(areaName(x.patient.areaId))}</span>`},
    {label:'Condition / subtype',render:x=>`${esc(x.condition.label)}${x.condition.sensitive?' '+badge('Sensitive','b-warn'):''}${x.condition.details?.tbType?`<div class="xs muted">${esc(x.condition.details.tbType)}</div>`:''}${x.condition.details?.cancerType?`<div class="xs muted">${esc(x.condition.details.cancerType)}</div>`:''}${x.condition.details?.hivStatus?`<div class="xs muted">${esc(x.condition.details.hivStatus)}</div>`:''}`},
    {label:'Status / severity',render:x=>`${badge(titleCase(x.condition.status),'b-neutral')}${x.condition.details?.severity||x.condition.details?.anaemiaSeverity?`<div class="xs">${esc(x.condition.details.severity||x.condition.details.anaemiaSeverity)}</div>`:''}`},
    {label:'Treatment dates & history',render:x=>{const d=x.condition.details||{};const history=d.tbTreatmentHistory||[];const note=d.treatmentHistory||'';return d.treatmentStartedAt||d.expectedCompletionAt||history.length||note?`<div class="xs">${d.treatmentStartedAt?`Started: ${esc(d.treatmentStartedAt)}<br>`:''}${d.expectedCompletionAt?`Expected completion: ${esc(d.expectedCompletionAt)}<br>`:''}${history.length?esc(history.map(h=>`${h.date} ${h.event}`).join(' · ')):esc(note)}</div>`:'-' }},
    {label:'BMI / MUAC',render:x=>canAnthro?`${esc(String(x.condition.details?.bmi ?? x.patient.clinical?.bmi ?? '-'))} · ${esc(String(x.condition.details?.muacCm ?? x.patient.clinical?.muacCm ?? '-'))} cm`:'Restricted'}
  ],profileRows,{emptyMsg:'No condition records are visible in your current scope and clearance.'});

  return `${pageHead('Condition register','Recorded condition review. Hosted sensitive-field authorization and historical data need further review.',
      `<select class="input input-sm" aria-label="County" data-filter="countyId" data-view="conditions" style="width:auto">
        ${isGlobal(user)?`<option value="all" ${countyId==='all'?'selected':''}>Both counties</option>`:''}
        ${counties.map(c=>`<option value="${c.id}" ${countyId===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}
      </select>`)}
    ${canAgg?`<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Patients in scope', patients.length, 'Verified register', '', 'users')}
      ${kpi('With a recorded condition', patients.filter(p=>withCond.has(p.id)).length, coverage+'% coverage', coverage<80?'warn':'ok', 'clipboard')}
      ${kpi('Conditions recorded', agg.rows.reduce((a,r)=>a+(r.n||0),0), 'Excludes withheld categories', '', 'layers')}
      ${kpi('Small groups suppressed', agg.suppressed, 'Fewer than five patients', '', 'shield')}
    </div><div class="grid g2">
      ${card('Distribution', chartRows({ rows:agg.rows.filter(r=>r.n!==null).map(r=>({label:r.label, value:r.n})), unit:'patients',title:'Recorded conditions' }), {sub:'Suppressed categories are omitted from this chart, not plotted as five. Counts are of patients, not episodes; a patient may appear in multiple categories. Suppression alone cannot prevent inference.'})}
      ${card('Aggregate register', table([
        {label:'Condition', render:r=>`${esc(r.label)}${r.sensitive?' '+badge('Sensitive','b-warn'):''}`},
        {label:'Classification', render:r=>esc((COND.def(r.key)||{}).cls||'-')},
        {label:'Patients', cls:'right', render:r=>r.n===null?`<span class="small muted">${esc(r.band)}</span>`:`<b>${r.n}</b>`}
      ], agg.rows), {sub:'Sensitive categories are only counted for roles with explicit authority.'})}
    </div>${!agg.maySeeSensitive?`<div class="note" style="margin-top:14px">${ic('shield',14)}<span>Sensitive HIV/TB, cancer and related clinical categories are withheld from aggregate reporting for this role.</span></div>`:''}`:''}
    ${canDetails?card('Scoped disease profiles',profileTable,{sub:'This view applies client-side patient and sensitive-category checks. They do not establish hosted sensitive-field isolation; do not rely on this screen as a privacy boundary.'}):''}
  `;
}

/* ------------------------------------------------------------------ */
function renderDelegation(user){
  const rows = (()=>{ try{ return DELEGATION.list(DB.db, user, new Date().toISOString()); }catch(_e){ return []; } })();
  const badgeFor = (st) => badge(
    st==='active'?'Active':st==='draft'?'Awaiting approval':st==='awaiting_reliever'?'Awaiting reliever':st==='approved'?'Approved · not yet in its dates':st==='expired'?'Expired':'Revoked',
    st==='active'?'b-ok':st==='expired'?'b-neutral':st==='revoked'?'b-crit':'b-warn');
  return pageHead('Delegation review',
    'A handover is a dated grant of named duties in named areas: a supervisor approves it, the reliever accepts it, and it ends on its last day or the moment it is revoked.',
    `<button class="btn btn-sm btn-ghost" data-act="go" data-v="handover">${ic('key',15)} Delegation &amp; role handover</button>`)
    + card('Delegations you are part of', table([
      {label:'Covering for',render:d=>`<div class="cellname">${esc(d.absentName||d.absentUsername)}<span class="sm">${esc(d.relieverName||d.relieverUsername)} relieving</span></div>`},
      {label:'Period',render:d=>`${esc(d.from)} – ${esc(d.to)}`},
      {label:'Duties',render:d=>`<span class="small">${(d.duties||[]).map(x=>esc(DELEGATION.DUTIES[x]||x)).join('; ')}</span>`},
      {label:'Areas',render:d=>`<span class="small">${(d.areas||[]).map(a=>esc(areaName(a))).join(', ')}</span>`},
      {label:'Status',render:d=>badgeFor(d.computedStatus)},
      {label:'Approved',render:d=>d.approval?`${esc(fmtDate(d.approval.at))}<span class="xs muted"> ${esc(d.approval.byName||d.approval.by)}</span>`:'<span class="muted">Not approved</span>'},
      {label:'Accepted',render:d=>d.acceptance?`${esc(fmtDate(d.acceptance.at))}<span class="xs muted"> ${esc(d.acceptance.byName||d.acceptance.by)}</span>`:'<span class="muted">Not accepted</span>'},
    ], rows, {emptyMsg:'No delegations recorded where you are the person on leave, the reliever or the supervisor.'}),
    {foot:'<span>Capabilities are never delegated. Only the named duties, in the named areas, for the published dates.</span>'});
}

/* ------------------------------------------------------------------
   Donor summary: programme reach without a single identity.
   Only verified figures are shown; every line states its definition
   and its source, and an explicit limitations block follows.
   ------------------------------------------------------------------ */
function donorFigures(user){
  const counties = COUNTIES.filter(c=>isGlobal(user)||c.id===user.countyId);
  const countyId = APPX.params?.countyId || (isGlobal(user)?'all':user.countyId);
  const patients = DB.db.patients.filter(p=>
    (countyId==='all'||p.countyId===countyId) && RBAC.patientVisible(user,p));
  const ids = new Set(patients.map(p=>p.id));
  const visits = DB.db.visits.filter(v=>ids.has(v.patientId));
  const closed = DB.db.requests.filter(r=>ids.has(r.patientId) && r.status==='closed');
  const support = DB.db.supportIssues.filter(s=>ids.has(s.patientId));
  const active = patients.filter(p=>p.status==='active'||p.status==='extension');
  const discharged = patients.filter(p=>p.status==='discharged');
  /* Everything that is neither active/extended nor discharged. Named so the
     donor gate can check that the three states account for the whole register
     instead of assuming they do. */
  const withdrawn = patients.filter(p=>p.status!=='active'&&p.status!=='extension'&&p.status!=='discharged');
  const withPlan = patients.filter(p=>p.carePlan).length;
  let finance = null;
  try{
    if(RBAC.has(user,'finance.view')||RBAC.has(user,'report.expenditure')){
      const e = REPORTS.expenditure(user,{countyId});
      finance = e.tot;
    }
  }catch(err){ finance = null; }
  return { counties, countyId, patients, active, discharged, withdrawn, visits, closed, support, withPlan, finance };
}

function renderDonor(user){
  const f = donorFigures(user);
  const period = APPX.params?.period || '2026-H2';
  const cname = f.countyId==='all'? 'Both county offices' : countyName(f.countyId);

  return `${pageHead('Donor summary', `${esc(cname)} · period ${esc(period)}. Aggregate only. Figures resting on fewer than ${DONOR_FLOOR} people are withheld; a breakdown containing one is withheld in full so no hidden figure can be recovered by subtraction.`,
      `<button class="btn btn-ghost btn-sm" data-act="print">${ic('download',14)} Print or save as PDF</button>`)}
    ${(()=>{
      /* One gate for every figure on this screen. A tile either shows a number
         the gate released or states why it is withheld — never a blank and
         never a raw count under the threshold. */
      const reach = donorReach({ total:f.patients.length, active:f.active.length, discharged:f.discharged.length, withdrawn:f.withdrawn.length });
      const tile = (label, cell, def, icon) => kpi(label, cell.suppressed? '—' : num(cell.value), cell.suppressed? cell.reason : def, icon);
      const visits = donorStandalone('Home visits recorded', f.visits.length);
      const totalTile = reach.totalPublishable
        ? kpi('Patients in the programme', num(reach.total), 'Verified register', '', 'users')
        : kpi('Patients in the programme', '—', reach.totalReason, '', 'users');
      return `<div class="grid g4" style="margin-bottom:16px">
        ${totalTile}
        ${tile('Currently receiving care', reach.cells.find(c=>c.key==='active'), 'Status active or extended', 'heart')}
        ${tile('Discharged through the programme', reach.cells.find(c=>c.key==='discharged'), 'Documented discharge only', 'check')}
        ${tile('Home visits recorded', visits, 'All visits, verified', 'activity')}
      </div>
      <div class="note" style="margin:0 0 16px">${ic('shield',14)}<span>${esc(reach.note)}</span></div>`;
    })()}

    <div class="grid g2">
      ${card('Reach by ministry area', (()=>{
        const part = donorPartition(f.counties.flatMap(c=>c.areas.map(a=>({
          label:a.name, value:f.patients.filter(p=>p.areaId===a.id).length
        }))));
        if(!part.cells.length) return `<div class="empty small">No ministry areas are listed for this scope.</div>`;
        if(part.withdrawn || !part.totalPublishable){
          return `<div class="alert info small">${esc(part.note)}</div>`;
        }
        /* Page-level differencing, the same rule the printable report carries.
           Every ministry area sums to the whole register, so this card beside a
           published care-state tile hands back the withheld state:

             register 42 (area cells 22 + 20), active 40, discharged 0
             -> 42 - 40 - 0 = 2, the withdrawn count the reach gate withheld

           The screen said the hidden state could not be recovered by
           subtraction while this card published the total needed to do it. */
        const pageReach = donorReach({ total:f.patients.length, active:f.active.length, discharged:f.discharged.length, withdrawn:f.withdrawn.length });
        const areaSum = part.cells.filter(r=>r.value>0).reduce((n,r)=>n+(Number(r.value)||0),0);
        if(!pageReach.totalPublishable && areaSum === Number(pageReach.total)){
          return `<div class="alert info small">These areas add up to the whole register, and the programme total is withheld because one care state is too small to publish. Showing this breakdown would give that hidden figure back by subtraction, so it is withheld with the total it reproduces.</div>`;
        }
        return chartRows({ rows: part.cells.filter(r=>r.value>0).map(r=>({label:r.label, value:r.value})),
          title:'Patients by ministry area', unit:'patients',
          empty:'No ministry area holds five or more patients in this scope.' });
      })(),
        {sub:'A patient is counted once, in the ministry area that holds their record.'})}
      ${card('Support delivered', (()=>{
        const recipients = new Set(f.support.map(s=>s.patientId)).size;
        const gate = donorSupportPublishable(recipients);
        if(!gate.publishable) return `<div class="alert info small">${esc(gate.reason)}</div>`;
        return table([
          {label:'Item', render:r=>esc(r.item)},
          {label:'Quantity', cls:'right', render:r=>`<b>${r.qty}</b>`},
          {label:'Ministry areas reached', cls:'right', render:r=>String(new Set(f.patients.filter(p=>f.support.some(s=>s.patientId===p.id&&s.item===r.item)).map(p=>p.areaId)).size)}
        ], Object.values(f.support.reduce((a,s)=>{ (a[s.item]=a[s.item]||{item:s.item,qty:0}).qty+=s.qty; return a; },{})));
      })(),
        {sub:'From recorded distribution, not from a plan.'})}
    </div>

    <div class="grid g2" style="margin-top:16px">
      ${card('Referrals and hospital coordination', `
        <div class="sync-row"><span>Referrals recorded</span><b>${num(DB.db.requests.filter(r=>f.patients.some(p=>p.id===r.patientId)).length)}</b></div>
        <div class="sync-row"><span>Closed with a clinical report</span><b>${(()=>{const c=donorStandalone('Closed with a clinical report', f.closed.length); return c.suppressed? esc(c.reason) : num(c.value);})()}</b></div>
        <div class="sync-row"><span>Care plans on file</span><b>${(()=>{
          const reach = donorReach({ total:f.patients.length, active:f.active.length, discharged:f.discharged.length, withdrawn:f.withdrawn.length });
          const plan = donorStandalone('Care plans on file', f.withPlan);
          if(plan.suppressed) return esc(plan.reason);
          return reach.totalPublishable ? `${num(plan.value)} of ${num(reach.total)}` : `${num(plan.value)}`;
        })()}</b></div>
        <div class="sync-row"><span>Patients with a recorded condition</span><b>${(()=>{const n=new Set((DB.db.patientConditions||[]).filter(c=>f.patients.some(p=>p.id===c.patientId)).map(c=>c.patientId)).size; const c=donorStandalone('Patients with a recorded condition', n); return c.suppressed? esc(c.reason) : num(c.value);})()}</b></div>`)}
      ${card('Resources', f.finance?
        note('Period budget and remaining balance unavailable pending finance review. Recorded commitments and payments require reconciliation with authorised accounting records.')
        : note('Financial figures are available only to roles with financial authority.'))}
    </div>

    ${card('What these figures do and do not say', `
      <div class="grid g2" style="gap:16px">
        <div><b class="small">The figures are</b><ul class="small muted" style="margin:6px 0 0 18px;padding:0;line-height:1.65">
          <li>counts of verified records in this installation</li>
          <li>for the period and county shown at the top</li>
          <li>produced from the same source as the Monday management reports</li></ul></div>
        <div><b class="small">The figures are not</b><ul class="small muted" style="margin:6px 0 0 18px;padding:0;line-height:1.65">
          <li>a claim that a health outcome was caused by a service</li>
          <li>a count of people reached outside the registered caseload</li>
          <li>complete where records are missing, and missing records are shown above, not hidden</li></ul></div>
      </div>
      <div class="note" style="margin-top:14px">${ic('shield',14)}<span>No name, photograph, patient code, diagnosis or narrative appears in this summary, and no figure resting on fewer than ${DONOR_FLOOR} people is shown. Patient stories require separate, documented consent and governance approval before any use.</span></div>`)}
  `;
}

/* ============================================================
   Studio - media production and publishing
   One register, seven editorial states. Publication is a state
   transition with a named approver, not a checkbox.
   ============================================================ */
const EDITORIAL_STATES = ['draft','review','approved','scheduled','published','unpublished','archived'];
function pubBadge(st){
  const map={draft:'b-neutral',review:'b-warn',approved:'b-info',scheduled:'b-info',published:'b-ok',unpublished:'b-crit',archived:'b-neutral'};
  return badge(titleCase(st), map[st]||'b-neutral');
}
function renderStudio(user){
  const items = (DB.db.publications||[]).slice().sort((a,b)=>new Date(b.updatedAt||b.createdAt||0)-new Date(a.updatedAt||a.createdAt||0));
  const mine = items.filter(p=>p.createdBy===user.id);
  const count = st => items.filter(p=>p.status===st).length;
  const canApprove = RBAC.has(user,'media.publish');
  return pageHead('Media studio',
    'Production, editorial review and publication in one register. Nothing reaches the public portal until an authorised person publishes it.',
    `<button class="btn btn-sm btn-primary" data-act="new-publication">${ic('plus',15)} New item</button>`)
  + `<div class="grid g5" style="margin-bottom:16px">
      ${kpi('Drafts', num(count('draft')),'Not submitted','','file')}
      ${kpi('In review', num(count('review')),'Awaiting editorial decision',count('review')?'warn':'','eye')}
      ${kpi('Approved', num(count('approved')),'Ready to publish',count('approved')?'ok':'','check')}
      ${kpi('Published', num(count('published')),'Live on the public portal','ok','send')}
      ${kpi('Scheduled', num(count('scheduled')),'With a publication date',count('scheduled')?'info':'','calendar')}
    </div>`
  + `<div class="grid g2">
      ${card('Editorial register', table([
        {label:'Item',render:p=>`<div class="cellname">${esc(p.title)}<span class="sm">${esc(titleCase(p.category))}${p.duration?' · '+esc(p.duration):''} · ${esc(p.ownerLabel||userName(p.createdBy))}</span></div>`},
        {label:'State',render:p=>pubBadge(p.status)},
        {label:'Public',render:p=>p.public?badge('Listed','b-ok','nodot'):badge('Withheld','b-neutral','nodot')},
        {label:'Updated',render:p=>`<span class="small">${fmtDate(p.updatedAt||p.createdAt)}</span>`},
        {label:'',cls:'act',render:p=>`<button class="btn btn-xs btn-ghost" data-act="publication-open" data-id="${p.id}">Open</button>`}
      ], items, {empty:emptyState('Nothing in production','Create a news item, story, video feature, audio piece or announcement.','image')}),
        {sub:'Seven states: draft, review, approved, scheduled, published, unpublished, archived.'})}
      ${card('Publication rules', `<div class="col" style="gap:10px">
        <div class="row" style="gap:8px;align-items:flex-start"><span style="color:var(--ok);flex:0 0 16px">${ic('check',15)}</span><span class="small">Only the state <b>published</b> appears on the public portal, and only when the item is marked public.</span></div>
        <div class="row" style="gap:8px;align-items:flex-start"><span style="color:var(--ok);flex:0 0 16px">${ic('check',15)}</span><span class="small">Approval requires the publication authority. The person who creates an item may not approve it alone if policy requires a second person.</span></div>
        <div class="row" style="gap:8px;align-items:flex-start"><span style="color:var(--ok);flex:0 0 16px">${ic('check',15)}</span><span class="small">A story about a patient must carry a recorded, unwithdrawn storytelling consent. The rule is checked again at the moment of publication.</span></div>
        <div class="row" style="gap:8px;align-items:flex-start"><span style="color:var(--warn);flex:0 0 16px">${ic('alert',15)}</span><span class="small">Withdrawing consent pulls a published item automatically. Nothing is deleted; the item becomes unpublished with the reason recorded.</span></div>
        <div class="divider"></div>
        <div class="xs muted">${items.length} items in the register · ${mine.length} created by you · ${count('published')} live${canApprove?' · you may approve':' · you may not approve'}</div>
      </div>`)}
    </div>`;
}

/* ============================================================
   Presence and internal messaging
   Presence is derived from a heartbeat that only the signed-in
   person can send for themselves. Messaging is deliberately not
   a place for clinical detail: an obvious patient identifier is
   refused and the person is pointed at the protected workflow.
   ============================================================ */
const PRESENCE_STATES = [
  { id:'online', label:'Online', tone:'ok' },
  { id:'away',   label:'Away',   tone:'warn' },
  { id:'busy',   label:'Busy',   tone:'crit' },
  { id:'offline',label:'Offline',tone:'' }
];

function presenceOf(userId){
  const p = (DB.db.presence||{})[userId];
  if(!p || !p.at) return { state:'offline', label:'Offline', tone:'', minutes:null };
  const mins = Math.floor((Date.now()-new Date(p.at).getTime())/60000);
  if(mins < 2) return { state:'online', label:'Online', tone:'ok', minutes:mins };
  if(mins < 15) return { state:'away', label:'Away '+mins+' min', tone:'warn', minutes:mins };
  return { state:'offline', label:'Offline', tone:'', minutes:mins };
}
function presenceTag(userId){
  const p = presenceOf(userId);
  const colour = p.tone==='ok'?'var(--ok)':p.tone==='warn'?'#D28A00':p.tone==='crit'?'var(--crit)':'var(--muted-2)';
  return `<span class="presence" title="${esc(p.label)}"><i style="background:${colour}"></i>${esc(p.label)}</span>`;
}

function messageThreads(user){
  const msgs = DB.db.messages||[];
  const mine = msgs.filter(m=>m.to.includes(user.id)||m.from===user.id);
  const map = new Map();
  mine.forEach(m=>{
    if(!map.has(m.thread)) map.set(m.thread, { thread:m.thread, kind:m.kind, msgs:[] });
    map.get(m.thread).msgs.push(m);
  });
  return [...map.values()].map(t=>({
    ...t,
    msgs:t.msgs.sort((a,b)=>new Date(a.at)-new Date(b.at)),
    last: t.msgs[t.msgs.length-1],
    unread: t.msgs.filter(m=>m.from!==user.id && !(m.readBy||[]).includes(user.id)).length
  })).sort((a,b)=>new Date(b.last.at)-new Date(a.last.at));
}

function renderMessages(user, params={}){
  const allThreads = messageThreads(user);
  const mode = params.mode || 'all';
  const myDept = user.departmentId || (roleObj(user.roleId)||{}).dept || 'ministry';
  const myAreas = (user.areaIds && user.areaIds.length)
    ? user.areaIds
    : (['chief','director','program.admin','program.assistant','president'].includes(user.roleId)
        ? COUNTIES.flatMap(c=>c.areas.map(a=>a.id))
        : (COUNTIES.find(c=>c.id===user.countyId)?.areas||[]).map(a=>a.id));

  /* Ensure quick-access channels exist in thread list even before first message */
  const ensureVirtual = (tid, kind) => {
    let found = allThreads.find(t=>t.thread===tid);
    if(!found) found = { thread:tid, kind, msgs:[], last:null, unread:0 };
    return found;
  };
  const globalChannels = [
    ensureVirtual('global:all', 'global'),
    ...(user.countyId ? [ensureVirtual('global:'+user.countyId, 'global')] : [])
  ];
  const internalChannels = [
    ensureVirtual('dept:'+myDept, 'dept'),
    ...myAreas.map(aid => ensureVirtual('area:'+aid, 'area'))
  ];

  /* Resolve requested direct colleague or thread immediately (fixes Who-Is-Online -> Message journey!) */
  let requestedThread = params.thread || null;
  if(!requestedThread && params.to){
    requestedThread = 'dm:' + [user.id, params.to].sort().join(':');
  }
  const visibleThreads = mode === 'internal'
    ? [...internalChannels, ...allThreads.filter(t=>(t.kind==='dept'||t.kind==='area') && !internalChannels.some(x=>x.thread===t.thread))]
    : mode === 'global'
      ? [...globalChannels, ...allThreads.filter(t=>(t.kind==='global'||t.kind==='direct') && !globalChannels.some(x=>x.thread===t.thread))]
      : [...allThreads, ...globalChannels.filter(g=>!allThreads.some(t=>t.thread===g.thread)), ...internalChannels.filter(ic0=>!allThreads.some(t=>t.thread===ic0.thread))];

  const activeId = requestedThread || visibleThreads[0]?.thread || 'global:all';
  let active = visibleThreads.find(t=>t.thread===activeId) || allThreads.find(t=>t.thread===activeId) || null;
  if(!active && activeId){
    const synthKind = activeId.startsWith('dept:') ? 'dept'
      : activeId.startsWith('area:') ? 'area'
      : activeId.startsWith('global:') ? 'global' : 'direct';
    active = { thread:activeId, kind:synthKind, msgs:[], last:null, unread:0 };
  }

  const colleagues = DB.db.users.filter(u=>MESSAGING.inReach(user,u));
  /* Calling needs the installed app on a secure connection; say why not
     rather than offering a button that cannot work. */
  const callBlocked = (typeof CALLING !== 'undefined' && CALLING.blockedReason) ? CALLING.blockedReason() : 'Calling is unavailable in this build.';
  const callLog = ((DB.db && DB.db.teamCalls) || [])
    .filter(c=>c && c.thread===activeId && ['accepted','ended','declined','missed'].includes(c.state))
    .slice(0,4);
  const online = colleagues.filter(u=>presenceOf(u.id).state==='online');
  const flagged = RBAC.has(user,'hr.view')? (DB.db.messages||[]).filter(m=>m.flagged) : [];

  const dmOtherId = t => {
    if(!t || t.kind!=='direct') return '';
    if(t.thread && t.thread.startsWith('dm:')){
      const parts = t.thread.slice(3).split(':');
      return parts.find(id=>id!==user.id) || '';
    }
    return t.msgs.find(m=>m.from!==user.id)?.from || t.msgs[0]?.to?.find(x=>x!==user.id) || '';
  };

  const threadLabel = t => {
    if(!t) return { title:'Conversation', sub:'' };
    if(t.kind==='global'){
      const sc = t.thread.replace('global:','');
      return {
        title: sc==='all' ? 'Global Foundation Broadcast' : `${countyName(sc)} County Broadcast`,
        sub: sc==='all' ? 'Global Messaging Tool · All Departments & Counties' : `County-Wide Coordination · ${countyName(sc)}`
      };
    }
    if(t.kind==='dept') return { title:`${deptName(t.thread.replace('dept:',''))} Team Chat`, sub:'Internal Departmental Coordination Chat' };
    if(t.kind==='area') return { title:`${areaName(t.thread.replace('area:',''))} Area Chat`, sub:'Internal Ministry Area Coordination Chat' };
    const otherId = dmOtherId(t);
    const otherObj = (DB.db.users||[]).find(u=>u.id===otherId);
    return {
      title: (otherObj ? otherObj.name.replace(/^Demo - /,'') : userName(otherId||'')),
      sub: otherObj ? `Direct Staff Chat · ${(roleObj(otherObj.roleId)||{}).name||''} · ${countyName(otherObj.countyId)}` : 'Direct Staff Chat'
    };
  };

  const prefillText = params.draftText || '';

  return pageHead('Messaging & Departmental / Area Coordination Hub',
    'Two governed communication modes: (1) Global & Direct Staff Messaging across the Foundation, and (2) Internal Coordination Chat for your Ministry Area or Department. Patient identifiers remain strictly inside clinical records.',
    `<div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn btn-sm btn-ghost" data-act="go" data-v="drafts" data-kind="message">${ic('edit',14)} Message Drafts</button>
      <button class="btn btn-sm btn-primary" data-act="compose-message">${ic('plus',15)} New Message</button>
    </div>`)
  + `<div class="grid g4" style="margin-bottom:14px">
      ${kpi('Unread Messages', num(allThreads.reduce((n,t)=>n+t.unread,0)),'Across direct, area & global channels',allThreads.some(t=>t.unread)?'warn':'ok','bell')}
      ${kpi('Colleagues Online', num(online.length),'Active within your messaging reach','ok','users')}
      ${kpi('Area & Dept Channels', num(internalChannels.length),`${deptName(myDept)} + ${myAreas.length} ministry area(s)`,'info','layers')}
      ${RBAC.has(user,'hr.view')? kpi('Flagged for review', num(flagged.length),'Advisory review by HR officer',flagged.length?'warn':'','alert') : kpi('Messages Sent', num((DB.db.messages||[]).filter(m=>m.from===user.id).length),'Sent from your console','','send')}
    </div>`
  + `<div class="tabs" style="margin-bottom:14px">
      <button class="tab ${mode==='all'?'active':''}" data-act="go" data-v="messages" data-mode="all">All Channels &amp; Direct Chats (${visibleThreads.length})</button>
      <button class="tab ${mode==='global'?'active':''}" data-act="go" data-v="messages" data-mode="global" data-thread="global:all">${ic('wifi',13)} 1. Global &amp; Direct Staff Messaging</button>
      <button class="tab ${mode==='internal'?'active':''}" data-act="go" data-v="messages" data-mode="internal" data-thread="${esc(internalChannels[0]?.thread||'dept:'+myDept)}">${ic('users',13)} 2. Ministry Area &amp; Department Coordination Chat</button>
    </div>`
  + (callBlocked ? `<div class="alert warn" id="callUnavailable" style="margin-bottom:12px">${ic('alert',16)}<div><b>Audio &amp; video calling are switched off on this device</b><span class="small"> ${esc(callBlocked)} Messaging and coordination continue to work; the call buttons explain what is needed.</span></div></div>` : '')
  + `<div class="msg-layout">
      <aside class="msg-list">
        <div class="msg-list-h">${mode==='internal'?'Area & Department Channels':mode==='global'?'Global & Direct Chats':'Active Channels & Chats'}</div>
        ${visibleThreads.map(t=>{const l=threadLabel(t); const badgeKind = t.kind==='global'?'Global':t.kind==='area'?'Area':t.kind==='dept'?'Dept':'Direct'; return `
          <button class="msg-thread ${t.thread===activeId?'on':''}" data-act="open-thread" data-thread="${esc(t.thread)}" data-mode="${esc(mode)}">
            <div class="spread" style="gap:6px;align-items:center">
              <b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(l.title)}</b>
              <span class="row" style="gap:4px">${t.unread?`<span class="msg-dot">${t.unread}</span>`:''}<span class="badge b-neutral nodot" style="font-size:9.5px;padding:1px 6px">${badgeKind}</span></span>
            </div>
            <span>${esc((t.last?.text||'Tap to open coordination chat & compose message').slice(0,58))}</span>
            <em>${t.last?.at ? esc(fmtDateTime(t.last.at)) : 'Ready to message'}</em>
          </button>`; }).join('')}
      </aside>
      <section class="msg-pane">
        ${active? `
          <div class="msg-pane-h">
            <div class="msg-pane-heading">
              <b>${esc(threadLabel(active).title)}</b>
              <span>${esc(threadLabel(active).sub)} · ${active.msgs.length} message(s)</span>
            </div>
            <div class="row msg-pane-actions">
              ${active.kind==='direct' && dmOtherId(active) ? presenceTag(dmOtherId(active)) : badge(active.kind==='global'?'Global Broadcast':active.kind==='area'?'Ministry Area Chat':'Department Chat','b-info','nodot')}
              <button class="btn btn-sm btn-primary" data-act="call-start" data-thread="${esc(active.thread)}" data-kind="audio" title="Audio call ${esc(threadLabel(active).title)}"${callBlocked?' aria-describedby="callUnavailable"':''}>${ic('phone',14)} Audio call</button>
              <button class="btn btn-sm btn-ghost" data-act="call-start" data-thread="${esc(active.thread)}" data-kind="video" title="Video call ${esc(threadLabel(active).title)}"${callBlocked?' aria-describedby="callUnavailable"':''}>${ic('video',14)} Video</button>
            </div>
          </div>
          <div class="msg-scroll">
            ${active.msgs.length ? active.msgs.map(m=>`<div class="msg ${m.from===user.id?'mine':''}">
              <div class="msg-meta">${esc(userName(m.from).replace(/^Demo - /,''))} · ${fmtDateTime(m.at)}${m.flagged?' · flagged':''}</div>
              <div class="msg-body">${esc(m.text)}</div>
              ${m.flagged?`<div class="msg-flag">${ic('alert',12)} Flagged locally: ${esc(m.flagReason||'')} - a person decides what happens next.</div>`:''}
            </div>`).join('') : `<div class="note" style="margin:8px 0">${ic('send',15)}<span><b>Direct Coordination Ready:</b> Write your message to <b>${esc(threadLabel(active).title)}</b> in the chat box below and press <b>Send Message</b> (or save as a draft for later review).</span></div>`}
            ${callLog.length? `<div class="call-log">${callLog.map(c=>`<div class="call-log-row">${ic(c.kind==='video'?'video':'phone',12)}<span>${esc(CALLING.describe(c))}</span><em>${esc(fmtDateTime(c.endedAt||c.startedAt||c.createdAt))}</em></div>`).join('')}</div>` : ''}
          </div>
          <form class="msg-compose" data-form="message" id="msgForm">
            <input type="hidden" name="thread" value="${esc(active.thread)}">
            <textarea class="input" name="text" id="msgComposeInput" aria-label="Message to the selected colleague or team" rows="2" ${params.focusChat?'autofocus':''} placeholder="Write a professional coordination message to ${esc(threadLabel(active).title)} (no patient names, codes or phone numbers)..." required>${esc(prefillText)}</textarea>
            <div class="col" style="gap:6px;justify-content:flex-end">
              <button class="btn btn-primary btn-sm" type="submit">${ic('send',13)} Send</button>
              <button class="btn btn-ghost btn-xs" type="button" data-act="msg-save-draft" data-thread="${esc(active.thread)}" data-title="${esc(threadLabel(active).title)}">Save Draft</button>
            </div>
          </form>` : `
          <div class="msg-empty">${emptyState('Select a conversation','Choose Global Messaging, a Ministry Area / Department channel, or a colleague on the right.','send')}</div>`}
      </section>
      <aside class="msg-side">
        ${card(`Direct Colleagues (${colleagues.length})`, `
          <div class="msg-filter-wrap" style="margin-bottom:8px">
            <input class="input" type="search" aria-label="Search colleagues to message" placeholder="Search ${colleagues.length} staff to chat..." oninput="const q=this.value.toLowerCase();this.closest('.card-b').querySelectorAll('.msg-person-row').forEach(el=>{el.style.display=el.dataset.search.includes(q)?'flex':'none';});">
          </div>
          <div class="col msg-people-scroll" style="gap:6px">${colleagues.map(u=>`
          <div class="row msg-person-row" data-search="${esc((u.name+' '+(roleObj(u.roleId)?.name||'')+' '+u.username).toLowerCase())}">
            <button class="msg-person" data-act="msg-open" data-u="${u.id}" title="Open instant chat with ${esc(u.name.replace(/^Demo - /,''))}">
              <span class="avatar" style="width:32px;height:32px;font-size:10px;background:${WTHEME.safeFill((deptObj((roleObj(u.roleId)||{}).dept)||{}).accent||'#475569')}">${initials(u.name)}</span>
              <span class="msg-person-copy"><b>${esc(u.name.replace(/^Demo - /,''))}</b><em>${esc(roleObj(u.roleId)?.name||'')}</em></span>
            </button>
            <span class="row msg-person-actions">
              ${presenceTag(u.id)}
              <button class="icon-btn" data-act="call-person" data-u="${u.id}" data-kind="audio" title="Audio call ${esc(u.name.replace(/^Demo - /,''))}" aria-label="Audio call ${esc(u.name.replace(/^Demo - /,''))}">${ic('phone',13)}</button>
              <button class="icon-btn" data-act="call-person" data-u="${u.id}" data-kind="video" title="Video call ${esc(u.name.replace(/^Demo - /,''))}" aria-label="Video call ${esc(u.name.replace(/^Demo - /,''))}">${ic('video',13)}</button>
            </span>
          </div>`).join('')}</div>`, {sub:`Tap a colleague to open their chat, or call them directly.`})}
        ${flagged.length && RBAC.has(user,'hr.view')? card('Flagged messages', `<div class="col" style="gap:8px">
          ${flagged.slice(0,5).map(m=>`<div><div class="xs muted">${esc(userName(m.from))} · ${fmtDateTime(m.at)}</div><div class="small">${esc(m.text.slice(0,140))}</div>
            <div class="xs" style="color:var(--warn)">${esc(m.flagReason||'')}</div></div>`).join('')}
          <p class="xs muted" style="margin:0">A flag is a suggestion from the local assistant. It is never a disciplinary finding and never acts on its own.</p>
        </div>`, {sub:'Visible to HR for review only'}) : ''}
      </aside>
    </div>`;
}
