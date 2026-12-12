/* ============================================================
   monday_procurement6.js - CareLink v6.3
   1. Monday Management Meeting Workspace (County Admin Assistant
      agenda push, caregiver assessment & concern review, team notes)
   2. Financial & Procurement Policy + Projected Food & Hygiene
      Budget Engine (Bag 1 / Bag 2 / Inpatient / Quarterly Hygiene /
      4-Tier Approval Thresholds / Cheque Maturity & eTIMS)
   ============================================================ */

const MONDAY_PROC = {
  // Never populate meeting, requisition or patient figures with examples on
  // a live database. Retain every existing collection for provenance review.
  ensureStore(){
    if(!DB.db) return;
    for(const key of ['mondayAgendas','mondayNotes','mondayProposals','mondayMinutesTemplates','procRequisitions']){
      if(DB.db[key]==null) DB.db[key]=[];
    }
    for(const key of ['mondayMinutesLedger','mondayProcessedPlans','foodCalcState']){
      if(DB.db[key]==null) DB.db[key]={};
    }
  },

  /* Synthesize structured Master Agenda Pack for Admin Assistants (Monday Meeting Secretaries) */
  buildSecretaryMasterPack(countyId){
    this.ensureStore();
    const agenda = (DB.db.mondayAgendas||[]).find(a=>a.countyId===countyId) || {items:[],weekOf:'',chair:'Not recorded'};
    const proposals = (DB.db.mondayProposals||[]).filter(p=>p.countyId===countyId);
    const notes = (DB.db.mondayNotes||[]).filter(n=>n.countyId===countyId && n.visibility!=='private');
    const cPts = (DB.db.patients||[]).filter(p=>p.countyId===countyId && p.status==='active');
    const cConcerns = (DB.db.concerns||[]).filter(c=>c.status==='open' && cPts.some(p=>p.id===c.patientId));
    const over120 = cPts.filter(p=>PAT.days(p)>=120).length;
    // The legacy food calculator does not follow the requested recipes and
    // has no approved live weekly prices. Do not generate order directives.
    const foodCalc = null;

    const masterItems = [
      ...(agenda.items||[]).map((it, idx)=>({
        seq: idx + 1, source:'Standing Agenda', dept:'County Management', time:it.time,
        topic:it.topic, lead:it.owner, priority:'core', status:'confirmed'
      })),
      ...proposals.map((pr, idx)=>({
        seq: (agenda.items||[]).length + idx + 1,
        source: `${titleCase(pr.dept||'Department')} · ${pr.areaName||countyName(countyId)}`,
        dept: titleCase(pr.dept||'Operations'),
        time: `${pr.minutesEst||10} min`,
        topic: `${pr.title} — ${pr.rationale||''}`,
        lead: pr.proposedBy,
        priority: pr.priority || 'normal',
        status: pr.status || 'proposed',
        proposalId: pr.id
      }))
    ];
    return {
      countyId,
      countyLabel: countyName(countyId),
      weekOf: agenda.weekOf,
      chair: agenda.chair,
      secretary: `${countyName(countyId)} County Admin Assistant`,
      masterItems,
      proposalsCount: proposals.length,
      notesCount: notes.length,
      actions: notes.filter(n=>n.actionItem),
      openConcernsCount: cConcerns.length,
      over120Count: over120,
      foodCalc
    };
  },

  /* The legacy engine promoted proposals without recorded decisions and
     manufactured directives/minutes. Preserve prior data; do not run it until
     authorized decisions, versioned records and recovery are implemented. */
  runProcessingEngine(){ return null; },

  /* ---------------- 1. MONDAY MANAGEMENT MEETING MODULE ---------------- */
  /* Monday reviews use Africa/Nairobi calendar dates, never a rolling seven days. */
  reviewDate(value){
    if(!value) return '';
    const raw=String(value);
    if(/^\d{4}-\d{2}-\d{2}$/.test(raw)) return Number.isFinite(Date.parse(raw))&&new Date(raw).toISOString().slice(0,10)===raw?raw:'';
    const date=new Date(raw); if(!Number.isFinite(date.getTime())) return '';
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
    const pick=k=>parts.find(p=>p.type===k).value;
    return `${pick('year')}-${pick('month')}-${pick('day')}`;
  },
  reviewPeriod(week, now=new Date()){
    const shift=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
    let monday=this.reviewDate(week);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(week||''))||!monday||new Date(monday+'T00:00:00Z').getUTCDay()!==1){
      const today=this.reviewDate(now.toISOString());
      monday=shift(today,-((new Date(today+'T00:00:00Z').getUTCDay()+6)%7));
    }
    return {week:monday,start:shift(monday,-7),end:monday,last:shift(monday,-1),month:monday.slice(0,7),monthStart:monday.slice(0,7)+'-01',monthEnd:shift(monday,1),previous:shift(monday,-7),next:shift(monday,7)};
  },
  /* Split inclusive civil-date ranges at calendar month boundaries. Do not
     prorate an order: its actual purchase date determines its budget month. */
  calendarMonthSegments(start, end){
    start=this.reviewDate(start);end=this.reviewDate(end);
    if(!start||!end||end<start)return [];
    const segments=[];
    for(let day=start;day<=end;day=CARE_RULES.addDays(day,1)){
      const month=day.slice(0,7),last=segments[segments.length-1];
      if(last&&last.month===month)last.end=day;
      else segments.push({month,start:day,end:day});
    }
    return segments;
  },
  reviewAssessments(user, patients, period){
    const byId=new Map(patients.map(p=>[p.id,p])), out=[], seen=new Set();
    const add=(r, source, kind, date, summary, ref)=>{
      const p=byId.get(r.patientId); const day=this.reviewDate(date);
      if(!p||!day||day<period.start||day>=period.end) return;
      const key=source+':'+(r.id||p.id+':'+day);
      if(seen.has(key)) return; seen.add(key);
      const rawEntry = [r.enteredAt,r.createdAt,r.submittedAt].find(value=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/i.test(String(value||'')) && Number.isFinite(Date.parse(value)));
      const timestamp = rawEntry ? new Date(rawEntry).toISOString() : '';
      out.push({ref:ref||r.id||p.code,patientId:p.id,patientName:p.name,areaId:p.areaId||'',area:areaName(p.areaId),date:day,enteredAt:timestamp,summary,status:titleCase(r.status||'recorded'),source,kind,sourceId:r.id});
    };
    const forms=typeof FORMSX!=='undefined'?FORMSX.records(user):[];
    forms.filter(r=>['patient_assessment','minor_assessment'].includes(r.kind)&&['submitted','verified','approved','completed'].includes(r.status)).forEach(r=>
      add(r,'Assessment form',r.kind,r.data?.assessmentDate||r.visitDate, r.data?.chiefComplaints||r.data?.chiefComplaint||r.title, r.code));
    (DB.db.careReferrals||[]).forEach(r=>add(r,'Repeat / returning assessment',r.kind,r.evaluatedAt,r.newComplaints,r.id));
    (DB.db.hardcopyBatches||[]).filter(r=>['patient_assessment','minor_assessment'].includes(r.kind)&&!['draft','returned','rejected','void'].includes(r.status)).forEach(r=>{
      if(r.formRecordId&&forms.some(f=>f.id===r.formRecordId&&['submitted','verified','approved','completed'].includes(f.status)))return;
      add(r,'Hard-copy assessment',r.kind,r.assessmentDate||r.data?.assessmentDate||r.visitDate,
        `${r.formCode||r.kind} · ${(r.uploadedPages||[]).length} scanned pages recorded`,r.formCode);
    });
    // Legacy records without a linked assessment remain visible, but are explicitly labelled.
    patients.forEach(p=>{
      const date=this.reviewDate(p.assessmentDate||p.assessedAt||p.intake);
      if(out.some(r=>r.patientId===p.id&&r.date===date)) return;
      add({...p,patientId:p.id},'Patient register (legacy date)','legacy',date,p.clinical?.diagnosis||'Assessment / intake date on register',p.code);
    });
    return out.sort((a,b)=>{
      if(!a.enteredAt && b.enteredAt) return 1;
      if(a.enteredAt && !b.enteredAt) return -1;
      return String(a.enteredAt).localeCompare(String(b.enteredAt)) || String(a.sourceId||a.ref).localeCompare(String(b.sourceId||b.ref));
    });
  },
  /* A stable pseudo-random area order for the county and meeting date. The
     ordering is computed from the area identity, not array position, so scoped
     subsets and newly added areas cannot reshuffle the existing groups. It is
     not a persisted ballot or a claim of long-term assignment fairness. */
  assessmentGroups(rows, county, monday){
    const groups = new Map();
    for(const row of rows){
      const key = row.areaId || '__unassigned__';
      if(!groups.has(key)) groups.set(key,{id:key,name:row.areaId ? row.area : 'Area not recorded',rows:[]});
      groups.get(key).rows.push(row);
    }
    return [...groups.values()].sort((a,b)=>{
      const rank=id=>fnv1a(`${county}|${monday}|${id}`);
      return rank(a.id).localeCompare(rank(b.id)) || a.id.localeCompare(b.id);
    });
  },
  physicalAssessmentPanel(user,patients,county,period){
    const byId=new Map(patients.map(p=>[p.id,p]));
    const receipts=(DB.db.mondayAssessmentReceipts||[]).filter(r=>r.countyId===county&&r.week===period.week&&byId.has(r.patientId))
      .sort((a,b)=>(a.position||Infinity)-(b.position||Infinity)||String(a.receivedAt).localeCompare(String(b.receivedAt)));
    const secretary=user.roleId==='assistant'&&user.countyId===county;
    const drawn=receipts.some(r=>r.drawnAt), current=receipts.find(r=>r.status==='current');
    const attrs=r=>`data-id="${esc(r.id)}" data-patient="${esc(r.patientId)}" data-week="${esc(period.week)}" data-version="${r.version}"`;
    const controls=secretary?`<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">
      ${!drawn?`<button class="btn btn-sm btn-primary" data-act="monday-paper-open" data-county="${esc(county)}" data-week="${esc(period.week)}">Record paper received</button>`:''}
      ${!drawn&&receipts.length?`<button class="btn btn-sm btn-soft" data-act="monday-paper-draw" ${attrs(receipts[0])}>Draw area order &amp; start</button>`:''}
      ${current?`<button class="btn btn-sm btn-primary" data-act="monday-paper-advance" ${attrs(current)}>Mark current discussed &amp; advance</button>`:''}</div>`:'';
    return card('Confirmed physical submissions · secretary-guided discussion',CARE_REVIEW.clinicalRetryNotice()+controls+
      (receipts.length?table([
        {label:'Order / area',render:r=>`${r.position?`<b>${r.position}.</b> `:''}${esc(areaName(r.areaId)||'Area not recorded')}`},
        {label:'Beneficiary / caregiver',render:r=>{const p=byId.get(r.patientId);return `<button class="linkbtn cellname" data-act="go" data-v="patient" data-id="${esc(p.id)}">${esc(p.name)}</button><div class="xs muted">Caregiver: ${esc(userById(r.caregiverId)?.name||'Not recorded')}</div>`;}},
        {label:'Paper received',render:r=>esc(fmtDate(r.receivedDate))},
        {label:'System entry time',render:r=>r.enteredAt?esc(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',dateStyle:'medium',timeStyle:'short'}).format(new Date(r.enteredAt))):'Exact entry time not recorded'},
        {label:'Progress',render:r=>badge(titleCase(r.status||'received'),r.status==='discussed'?'b-ok':r.status==='current'?'b-warn':'b-info')}
      ],receipts):emptyState('No confirmed paper receipts','A submitted digital form is not proof of physical submission. The county assistant must record actual receipt.','clipboard')),
      {sub:`Paper received ${fmtDate(period.start)} – ${fmtDate(period.last)} for the ${fmtDate(period.week)} meeting. Only an assistant can confirm receipt, draw once and advance. After the draw, late receipts cannot be added to this order. Preserve the paper and arrange an authorized manual correction; an auditable late-receipt workflow is not yet available. Recorded entry times determine order within each drawn area; missing times follow. Visibility remains limited to your patient scope.`});
  },
  devotionRetryNotice(){
    if(!CARE_REVIEW.devotionPending())return '<p class="small">If a staff action is unconfirmed, keep this page open; its recovery details are not retained after reload.</p>';
    return `<div class="alert warn" role="status">An earlier staff action is unconfirmed. Keep this page open; do not start another action. ${CARE_REVIEW.devotionCanRetry()?'<button type="button" class="btn btn-xs btn-primary" data-act="devotion-retry">Check original receipt</button>':'Arrange authorized review; the original session is no longer active.'} A missing receipt does not prove the action was not saved.</div>`;
  },
  devotionPanel(user,county,period,year=Number(period.week.slice(0,4))){
    const roster=(DB.db.devotionRosters||[]).find(r=>r.countyId===county&&r.year===year);
    const secretary=user.roleId==='assistant'&&user.countyId===county;
    const intro=`<p class="small">Provisional roster and minutes template. The assistant generates a randomized, balanced weekday rotation from active county staff; the Country Director is reserved for provisional special days (Ash Wednesday, Good Friday, Easter Monday and Christmas Day when on a weekday). These observances and the official template await confirmation. Generated past assignments are planning entries, not proof that a devotion took place. Changes are recorded with a reason.</p><p class="small">Tuesday–Thursday: 08:30–09:00. Monday and Friday times are not specified. Leaders may prepare verse and prayer notes on Sunday or Monday and explicitly share them. External Bible links require internet, send the reference to the provider and are subject to its terms. Do not enter patient details in staff minutes.</p>`;
    if(!roster)return card(`Weekday devotions · ${year}`,intro+this.devotionRetryNotice()+(secretary?`<button class="btn btn-sm btn-primary" data-act="devotion-generate" data-county="${esc(county)}" data-year="${year}">Generate ${year} roster</button>`:'<p class="muted small">The county assistant has not generated this year’s roster.</p>'));
    const meetings=DB.db.devotionMeetings||[],last=CARE_RULES.addDays(period.week,5);
    const rows=roster.assignments.filter(a=>a.date>=period.week&&a.date<last);
    const person=id=>id?(userById(id)?.name||'Account not available'):'Unassigned — director not uniquely available';
    /* Seven translations, taken from the scripture registry rather than typed
       here, so the list cannot drift from what the Foundation actually asked for
       (KJV, NKJV, NIV, ESV, ASV, WEB, Swahili). The links open the licensed
       publisher's own page: this system shows the reference, not reproduced text,
       for every translation whose licence does not permit copying. */
    const links=ref=>{
      const list=(typeof SCRIPTURE!=='undefined')?SCRIPTURE.available(DB.db):[];
      const norm=(typeof SCRIPTURE!=='undefined')?(SCRIPTURE.parse(ref)||{}).reference||ref:ref;
      return list.map(t=>`<a href="https://www.biblegateway.com/passage/?search=${encodeURIComponent(norm)}&amp;version=${encodeURIComponent(t.short)}" target="_blank" rel="noopener noreferrer" title="${esc(t.note||'')}">${esc(t.short)}</a>`).join(' · ');
    };
    const renderDay=a=>{
      const m=meetings.find(r=>r.countyId===county&&r.date===a.date),isLeader=a.leaderId===user.id;
      const attrs=`data-county="${esc(county)}" data-date="${esc(a.date)}"`;
      return `<div class="monday-note-card"><div class="spread"><b>${esc(fmtDate(a.date))} · ${esc(a.time)}</b><span class="badge b-info nodot">${esc(a.special||'Weekday')}</span></div>
      <p class="small">Leader: <b>${esc(person(a.leaderId))}</b>${a.changedAt?' · assignment adjusted with recorded reason':''}</p>
      ${m?`<p class="small"><b>${m.status==='shared'?'Shared minutes':'Private preparation'}</b> · ${esc(m.reference||'Reference not recorded')}</p>
        ${m.reference?`<p class="small">Bible translations: ${links(m.reference)}</p>`:''}
        <p class="care-pre small">${esc(m.prayerNotes||'Prayer notes not recorded')}</p>
        ${m.discussion?`<p class="care-pre small"><b>Discussion:</b> ${esc(m.discussion)}</p>`:''}${m.actions?`<p class="care-pre small"><b>Actions:</b> ${esc(m.actions)}</p>`:''}
        <p class="small">Closing prayer: ${esc(m.closingId?person(m.closingId):'Not recorded')}</p>`:'<p class="small muted">No devotion minutes recorded.</p>'}
      <div class="row" style="gap:6px;flex-wrap:wrap">
        ${isLeader&&m?.status!=='shared'?`<button class="btn btn-xs btn-primary" data-act="devotion-prepare" ${attrs}>Prepare minutes</button>`:''}
        ${isLeader&&m&&m.status!=='shared'?`<button class="btn btn-xs btn-soft" data-act="devotion-share" ${attrs} data-version="${m.version}">Share minutes</button>`:''}
        ${(isLeader||secretary)?`<button class="btn btn-xs btn-ghost" data-act="devotion-closing" ${attrs}>Record closing prayer</button>`:''}
        ${secretary&&!m?`<button class="btn btn-xs btn-ghost" data-act="devotion-assign" ${attrs} data-version="${roster.version}">Adjust leader</button>`:''}</div></div>`;
    };
    const yearRows=roster.assignments.map(a=>`<tr><td>${esc(a.date)}</td><td>${esc(person(a.leaderId))}</td><td>${esc(a.special||'Weekday')}</td><td>${esc(a.time)}</td></tr>`).join('');
    return card(`Weekday devotions · ${year}`,intro+this.devotionRetryNotice()+`<p class="small">Week of ${esc(fmtDate(period.week))} · roster v${roster.version}</p>`+
      rows.map(renderDay).join('')+`<details><summary>View all ${roster.assignments.length} weekday assignments for ${year}</summary><div class="table-wrap"><table><thead><tr><th>Date</th><th>Leader</th><th>Observance</th><th>Time</th></tr></thead><tbody>${yearRows}</tbody></table></div></details>`);
  },
  reviewFinance(user, county, period){
    if(!RBAC.has(user,'finance.view')&&!RBAC.has(user,'finance.reconcile')&&!RBAC.has(user,'audit.view')) return null;
    const rows=repo.transactions(user).filter(t=>t.countyId===county);
    const paid=rows.filter(t=>['paid','reconciled'].includes(t.status)&&(!t.currency||t.currency==='KES')&&Number.isFinite(Number(t.amount)));
    const within=(t,start,end)=>{const d=this.reviewDate(t.date);return d&&d>=start&&d<end;};
    const weekly=paid.filter(t=>within(t,period.start,period.end));
    const monthly=paid.filter(t=>within(t,period.monthStart,period.monthEnd));
    const committed=rows.filter(t=>t.status==='committed'&&(!t.currency||t.currency==='KES')&&within(t,period.monthStart,period.monthEnd)&&Number.isFinite(Number(t.amount)));
    const versions=new Map();
    repo.budget(user,county).filter(b=>b.period===period.month&&(!b.currency||b.currency==='KES')&&(!b.effectiveFrom||this.reviewDate(b.effectiveFrom)&&this.reviewDate(b.effectiveFrom)<=period.week)&&!['draft','rejected','void'].includes(b.status)).forEach(b=>{
      const old=versions.get(b.line);
      if(!old||String(b.effectiveFrom||'')>String(old.effectiveFrom||'')||(String(b.effectiveFrom||'')===String(old.effectiveFrom||'')&&Number(b.version||0)>Number(old.version||0))) versions.set(b.line,b);
    });
    const sum=xs=>xs.reduce((n,t)=>n+Number(t.amount||0),0);
    const keys=[...new Set([...weekly,...monthly,...committed].map(t=>t.budgetLine||'unallocated').concat([...versions.keys()]))];
    const lines=keys.map(key=>({key,label:(typeof BUDGET_CATEGORIES!=='undefined'?BUDGET_CATEGORIES.find(c=>c.id===key)?.name:null)||key,
      week:sum(weekly.filter(t=>(t.budgetLine||'unallocated')===key)),month:sum(monthly.filter(t=>(t.budgetLine||'unallocated')===key)),committed:sum(committed.filter(t=>(t.budgetLine||'unallocated')===key)),budget:versions.has(key)&&Number.isFinite(Number(versions.get(key).amount))?Number(versions.get(key).amount):null}));
    const budget=lines.some(l=>l.budget!==null)?lines.reduce((n,l)=>n+(l.budget||0),0):null;
    const daily=Array.from({length:7},(_,i)=>{const date=new Date(Date.parse(period.start)+i*86400000).toISOString().slice(0,10);return {label:date.slice(5),value:sum(weekly.filter(t=>this.reviewDate(t.date)===date))};});
    const monthSegments=this.calendarMonthSegments(period.start,period.last).map(segment=>{
      const entries=weekly.filter(t=>{const d=this.reviewDate(t.date);return d>=segment.start&&d<=segment.end;});
      return {...segment,paid:sum(entries),food:sum(entries.filter(t=>costCategoryOf(t.category,t.budgetLine)==='foodbag'))};
    });
    return {weekly,monthly,lines,daily,monthSegments,budget,week:sum(weekly),month:sum(monthly),committed:sum(committed),missing:weekly.filter(t=>t.receipt!==true).length,excludedCurrency:rows.filter(t=>t.currency&&t.currency!=='KES'&&within(t,period.start,period.monthEnd)).length};
  },

  render(user, params={}){
    if(!RBAC.can(user,'monday.meeting',{}).ok) return deniedPanel('monday.meeting');
    this.ensureStore();
    const isMondayToday = new Date().getDay() === 1;
    const isSecretaryRole = ['assistant','program.assistant'].includes(user.roleId);
    const canManageAgenda = RBAC.has(user,'monday.manage') || isSecretaryRole || ['countyadmin','director','program.admin','chief'].includes(user.roleId);
    const selectedCounty = (isGlobal(user) && params.county) ? params.county : (user.countyId || 'kisumu');
    const defaultTab = isSecretaryRole ? 'secretary' : 'agenda';
    const tab = params.tab || defaultTab;

    const agenda = (DB.db.mondayAgendas||[]).find(a=>a.countyId===selectedCounty) || {items:[],weekOf:'',title:'No agenda recorded',pushedBy:'Not recorded',chair:'Not recorded',venue:'Not recorded',pushedLive:false};
    const isClosed = agenda.sittingStatus === 'closed_processed';
    const processedPlan = (DB.db.mondayProcessedPlans||{})[selectedCounty] || null;
    const secPack = this.buildSecretaryMasterPack(selectedCounty);

    const hasPatientScope = RBAC.has(user,'patient.list') && !['mediahead','pr','finance','procurement','hr','welfare','vehicle','auditor','it','gov.partner','president'].includes(user.roleId);
    const ps = hasPatientScope ? repo.patientList(user).filter(p=>p.countyId===selectedCounty) : [];
    const review = this.reviewPeriod(params.week);
    const recentAssessments = hasPatientScope ? this.reviewAssessments(user,ps,review) : [];
    const assessmentGaps = hasPatientScope ? (DB.db.hardcopyBatches||[]).filter(r=>ps.some(p=>p.id===r.patientId)&&['patient_assessment','minor_assessment'].includes(r.kind)&&!this.reviewDate(r.assessmentDate||r.data?.assessmentDate||r.visitDate)) : [];
    const patientIds = new Set(ps.map(p=>p.id));
    const openConcerns = hasPatientScope ? (DB.db.concerns||[]).filter(c=>{
      if(!patientIds.has(c.patientId)) return false;
      const day=this.reviewDate(c.opened||c.createdAt||c.date);
      return (day&&day>=review.start&&day<review.end)||(c.status==='open'&&(!day||day<review.end));
    }).sort((a,b)=>({critical:0,high:1,moderate:2}[a.severity]??3)-({critical:0,high:1,moderate:2}[b.severity]??3)) : [];
    const finance = this.reviewFinance(user,selectedCounty,review);

    const visibleNotes = (DB.db.mondayNotes||[]).filter(n=>
      n.countyId===selectedCounty && (n.visibility==='team' || n.authorId===user.id || canManageAgenda)
    );
    const proposals = (DB.db.mondayProposals||[]).filter(p=>p.countyId===selectedCounty);

    const countySwitcher = isGlobal(user) ? `<div class="row" style="gap:6px">
      ${COUNTIES.map(c=>`<button class="btn btn-xs ${selectedCounty===c.id?'btn-primary':'btn-ghost'}" data-act="go" data-v="monday" data-county="${c.id}" data-week="${review.week}" data-tab="${esc(tab)}">${esc(c.name)}</button>`).join('')}
    </div>` : '';

    const utilDrop = (typeof utilMenu==='function') ? utilMenu('Sitting Utilities', [
      { label:'Propose Team Agenda Item', icon:'plus', act:'monday-propose-modal', attrs:`data-county="${esc(selectedCounty)}" data-week="${review.week}"` },
      ...(canManageAgenda ? [
        { label:'Add Official Agenda Block', icon:'clipboard', act:'monday-agenda-modal', attrs:`data-county="${esc(selectedCounty)}" data-week="${review.week}"` },
        { label:`Broadcast Reminder to ${countyName(selectedCounty)}`, icon:'send', act:'monday-push-notify', attrs:`data-county="${esc(selectedCounty)}" data-week="${review.week}"` }
      ] : []),
      { divider:true },
      { label:'Print / Export Sitting Pack', icon:'download', act:'print' }
    ], { icon:'settings' }) : '';

    let body = '';
    if(tab==='agenda'){
      body = `<div class="grid g2">
        ${card(`${countyName(selectedCounty)} Official Sitting Agenda & Team Proposals`, `
          <div class="spread small" style="margin-bottom:10px;flex-wrap:wrap;gap:8px">
            <span>Secretary: <b>${esc(agenda.pushedBy)}</b> &middot; Chair: <b>${esc(agenda.chair)}</b></span>
            ${isClosed ? badge('Legacy processed status · review required','b-warn') : (agenda.pushedLive ? badge('Agenda marked live','b-info') : badge('Preparation Mode','b-warn'))}
          </div>
          <div class="xs muted" style="margin-bottom:12px">${ic('calendar',13)} Week of <b>${esc(fmtDate(agenda.weekOf))}</b> &middot; Venue: <b>${esc(agenda.venue)}</b></div>
          <ol class="monday-agenda-list">
            ${(agenda.items||[]).map((it,idx)=>`<li class="monday-agenda-item">
              <div class="mon-time mono">${esc(it.time)}</div>
              <div class="mon-topic">
                <b>${idx+1}. ${esc(it.topic)}</b>
                <div class="xs muted">Lead: ${esc(it.owner)}</div>
              </div>
            </li>`).join('')}
          </ol>
          <div class="divider"></div>
          <div class="spread" style="margin-bottom:8px;flex-wrap:wrap;gap:8px">
            <span class="xs bold muted" style="text-transform:uppercase;letter-spacing:.08em">Proposed by ${esc(countyName(selectedCounty))} Accounts &amp; Ministry Areas (${proposals.length})</span>
            <button class="btn btn-xs btn-primary" data-act="monday-propose-modal" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('plus',12)} Propose Agenda Item</button>
          </div>
          <div class="col" style="gap:8px">
            ${proposals.map(pr=>`<div class="monday-note-card">
              <div class="spread xs" style="gap:6px;flex-wrap:wrap">
                <span><b>${esc(pr.title)}</b></span>
                <div class="row" style="gap:6px">
                  ${badge(pr.areaName||countyName(selectedCounty),'b-neutral',false)}
                  ${badge(titleCase(pr.status||'proposed'), pr.status==='included'||pr.status==='processed'?'b-ok':'b-warn', false)}
                </div>
              </div>
              <div class="xs muted" style="margin-top:3px">${esc(pr.rationale||'')}</div>
              <div class="spread xs muted" style="margin-top:5px">
                <span>Proposed by: <b>${esc(pr.proposedBy)}</b> (${esc(pr.minutesEst||10)} min)</span>
                ${canManageAgenda && pr.status==='proposed' ? `<button class="btn btn-xs btn-ghost" data-act="monday-adopt-proposal" data-id="${esc(pr.id)}" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('check',11)} Adopt onto Agenda</button>` : ''}
              </div>
            </div>`).join('') || `<div class="xs muted">No additional team proposals submitted yet.</div>`}
          </div>
        `)}
        ${card('Write Meeting Notes & Assign Action Items', `
          <form id="mondayNoteForm" style="margin-bottom:14px">
            <input type="hidden" name="countyId" value="${esc(selectedCounty)}">
            <div class="field"><label>Meeting deliberation / departmental update *</label>
              <textarea class="input" name="text" rows="3" required placeholder="Record decisions, ministry area updates, hospital escort coordination or resource needs for ${esc(countyName(selectedCounty))}..."></textarea>
            </div>
            <div class="grid g2">
              <div class="field"><label>Action item to dispatch (optional)</label>
                <input class="input" name="actionItem" placeholder="e.g. Verify Nyalenda physical discharge scans">
              </div>
              <div class="field"><label>Action owner / department</label>
                <input class="input" name="actionOwner" value="${esc((roleObj(user.roleId)||{}).name||user.name.replace(/^Demo - /,''))}">
              </div>
            </div>
            <div class="grid g2">
              <div class="field"><label>Target completion date</label>
                <input class="input" type="date" name="actionDue" value="${esc(todayISO().slice(0,10))}">
              </div>
              <div class="field"><label>Note visibility</label>
                <select class="input" name="visibility">
                  <option value="team">Shared with ${esc(countyName(selectedCounty))} sitting &amp; AI processor</option>
                  <option value="private">Personal notebook (visible only to me)</option>
                </select>
              </div>
            </div>
            <button type="button" class="btn btn-sm btn-primary" data-act="monday-note-save">${ic('check',14)} Save Note &amp; Action Item</button>
          </form>
          <div class="divider"></div>
          <div class="xs bold muted" style="text-transform:uppercase;letter-spacing:.08em;margin-bottom:8px">Recorded Notes &amp; Action Items (${visibleNotes.length})</div>
          <div class="col" style="gap:8px;max-height:320px;overflow-y:auto">
            ${visibleNotes.map(n=>`<div class="monday-note-card">
              <div class="spread xs muted">
                <span><b>${esc(n.authorName)}</b> &middot; ${esc((n.createdAt||'').slice(0,10))}</span>
                ${badge(n.visibility==='private'?'Personal':'County Shared', n.visibility==='private'?'b-neutral':'b-info', false)}
              </div>
              <div class="small" style="margin-top:4px">${esc(n.text)}</div>
              ${n.actionItem?`<div class="spread xs" style="margin-top:6px;padding-top:5px;border-top:1px dashed var(--line);color:var(--accent-fg,var(--accent))">
                <span><b>Action:</b> ${esc(n.actionItem)} <i>(${esc(n.actionOwner||n.authorName)})</i></span>
                <button class="btn btn-xs ${n.status==='done'?'btn-ghost':'btn-soft'}" data-act="monday-toggle-action" data-id="${esc(n.id)}">${n.status==='done'?'Completed ✓':'Mark Done'}</button>
              </div>`:''}
            </div>`).join('') || `<div class="xs muted">No notes recorded for this Monday session yet.</div>`}
          </div>
        `)}
      </div>`;
    }

    if(tab==='secretary'){
      const minRec = (DB.db.mondaySittingMinutes||[]).find(m=>m.countyId===selectedCounty&&m.week===review.week) || {};
      const canSaveMinutes=user.roleId==='assistant'&&user.countyId===selectedCounty;
      body = `<div class="alert info" style="margin-bottom:14px">${ic('clipboard',16)}
        <div><b>Admin Assistant · Monday Management Meeting Secretary Desk (${esc(countyName(selectedCounty))})</b>
          <div class="xs">Minutes use a provisional template until the official format is supplied. The agenda below reflects the current sitting, not a historical snapshot. Earlier device-only ledger notes are not migrated or overwritten.</div>
        </div>
      </div>
      <div class="grid g2">
        ${card(`Processed Master Agenda Compilation (${secPack.masterItems.length} Items)`, `
          ${table([
            {label:'#', cls:'mono', render:r=>`<b>${r.seq}</b>`},
            {label:'Time / Est.', cls:'mono', render:r=>esc(r.time)},
            {label:'Master Agenda Topic & Source', render:r=>`<b>${esc(r.topic)}</b><div class="xs muted">${esc(r.source)} &middot; Lead: ${esc(r.lead)}</div>`},
            {label:'State', render:r=>badge(titleCase(r.status), r.status==='confirmed'||r.status==='included'||r.status==='processed'?'b-ok':'b-warn', false)}
          ], secPack.masterItems)}
        `, {sub:`Automatically structured across all ${countyName(selectedCounty)} departments & ministry areas.`})}
        ${card('Provisional Minutes Recording Desk', `
          ${this.devotionRetryNotice()}
          <form id="mondayMinutesForm">
            <input type="hidden" name="countyId" value="${esc(selectedCounty)}">
            <input type="hidden" name="week" value="${esc(review.week)}">
            <input type="hidden" name="version" value="${minRec.version||0}">
            <input type="hidden" name="requestId" value="${esc(CARE_REVIEW.token())}">
            <div class="field"><label>Recording Secretary (Admin Assistant)</label>
              <input class="input" name="secretaryName" value="${esc(minRec.secretaryName || user.name.replace(/^Demo - /,''))}" required>
            </div>
            <div class="field"><label>Attendance &amp; Apologies Roll</label>
              <input class="input" name="attendanceSummary" value="${esc(minRec.attendanceSummary || '')}" placeholder="Record actual attendance; no default is assumed">
            </div>
            <div class="field"><label>Structured Resolutions &amp; Departmental Directives</label>
              <textarea class="input" name="keyResolutions" rows="4" placeholder="Record actual numbered sitting resolutions; review before saving.">${esc(minRec.keyResolutions || '')}</textarea>
            </div>
            <div class="field"><label>Secretary’s Additional Verbatim Minutes &amp; Follow-Up Notes</label>
              <textarea class="input" name="customNotes" rows="3" placeholder="Capture verbatim discussion highlights, special approvals or next Monday carryover items...">${esc(minRec.customNotes || '')}</textarea>
            </div>
            <div class="spread" style="gap:8px;flex-wrap:wrap">
              <div class="row" style="gap:8px;flex-wrap:wrap">
                ${canSaveMinutes?`<button type="button" class="btn btn-sm btn-primary" data-act="monday-minutes-save">${ic('save',14)} Save Provisional Minutes</button>`:''}
                ${minRec.version?`<button type="button" class="btn btn-sm btn-ghost" data-act="monday-minutes-word" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('download',14)} Export Minutes (.docx)</button>`:''}
              </div>
              ${canSaveMinutes?`<button type="button" class="btn btn-xs btn-soft" data-act="monday-upload-minutes-tpl">${ic('upload',12)} Template notes (not imported)</button>`:''}
            </div>
          </form>
        `, {sub:`Meeting ${fmtDate(review.week)} · provisional format · revision ${minRec.version||0}. County assistant saves; scoped management may read. Template notes do not import or merge a file.`})}
      </div>`;
    }

    if(tab==='engine'){
      const legacyDirectives=Array.isArray(processedPlan?.directives)?processedPlan.directives:[];
      const legacyActions=Array.isArray(processedPlan?.actionItems)?processedPlan.actionItems:[];
      body = `<div class="alert warn" role="alert"><div><b>Legacy automatic processing paused</b><span class="small">The previous engine could turn proposals into processed decisions and generate directives without evidence of a meeting decision. Do not treat retained output as approved minutes, decisions or a dispatched plan. Review original records using the authorized process.</span></div></div>`
        + (processedPlan ? card('Retained legacy output · review required',
          `<p class="small">${esc(processedPlan.executiveSummary||'No summary recorded.')}</p>`
          + table([{label:'Department',render:d=>esc(d.deptLabel||d.dept||'Not recorded')},
            {label:'Legacy generated text',render:d=>esc(d.directive||'Not recorded')}],legacyDirectives,{emptyMsg:'No generated directives recorded.'})
          + `<h4>Retained action labels · unverified</h4>`
          + table([{label:'Reference',render:a=>esc(a.ref||'Not recorded')},
            {label:'Action',render:a=>esc(a.task||'Not recorded')},
            {label:'Owner',render:a=>esc(a.owner||'Not recorded')},
            {label:'Due',render:a=>esc(a.due||'Not recorded')},
            {label:'Stored status',render:a=>esc(a.status||'Not recorded')}],legacyActions,{emptyMsg:'No legacy action labels recorded.'}))
          : card('No retained processed plan','<p>No legacy output is recorded for this county. This does not establish that all departments submitted updates or that no decisions were made.</p>'));
    }

    if(tab==='departments'){
      body = MONDAY_UPDATES_UI.section(user,{countyId:selectedCounty,week:review.week});
    }

    if(tab==='devotions'){
      const years=[...new Set([review.week.slice(0,4),CARE_RULES.addDays(review.week,4).slice(0,4)])];
      body=DEVOTION_RULES.inCounty(user,selectedCounty)?years.map(y=>this.devotionPanel(user,selectedCounty,review,Number(y))).join(''):deniedPanel('monday.meeting');
    }
    if(tab==='assessments'){
      const groups=this.assessmentGroups(recentAssessments,selectedCounty,review.week);
      body = hasPatientScope
        ? this.physicalAssessmentPanel(user,ps,selectedCounty,review)+card(`Clinical-date reference: Previous Week's Assessments & New Intakes · ${countyName(selectedCounty)}`,
            groups.map((group,index)=>`<details class="monday-assessment-group" ${index===0?'open':''}>
              <summary><b>${index+1}. ${esc(group.name)}</b> <span class="badge b-info nodot">${group.rows.length} assessment${group.rows.length===1?'':'s'}</span></summary>
              ${table([
                {label:'Ref / Code', cls:'mono', render:r=>esc(r.ref)},
                {label:'Beneficiary', render:r=>`<button class="linkbtn cellname" data-act="go" data-v="patient" data-id="${esc(r.patientId)}">${esc(r.patientName)}</button>`},
                {label:'Assessment Date', render:r=>esc(fmtDate(r.date))},
                {label:'Entered (Nairobi)', render:r=>r.enteredAt?esc(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',dateStyle:'medium',timeStyle:'short'}).format(new Date(r.enteredAt))):'Exact entry time not recorded'},
                {label:'Clinical / Intake Summary', render:r=>`<span class="small">${esc(r.summary)}</span>`},
                {label:'Source', render:r=>esc(r.source)},
                {label:'Status', render:r=>badge(r.status,r.status==='Verified'?'b-ok':'b-info')}
              ],group.rows)}</details>`).join('') || emptyState('No recorded assessments','No recorded assessments for the previous Monday–Sunday in your scope.','clipboard'),
            {sub:`${fmtDate(review.start)} – ${fmtDate(review.last)} · Areas are shuffled consistently for this county and meeting date. Within each area, records with a precise entry timestamp are listed oldest first; records without one follow and are labelled. Draft forms excluded. ${assessmentGaps.length} hard-copy record(s) lack an actual assessment date and cannot be assigned to a week. Legacy register dates are labelled.`})
        : card('Role Confidentiality Boundary', emptyState('Patient-level assessments belong to Field & Clinical Consoles',
            'Your non-clinical department participates in the Monday county agenda, logistics, and action tracker without exposing individual clinical assessment charts.', 'shield'));
    }

    if(tab==='concerns'){
      body = hasPatientScope
        ? card(`Patient Concerns: Previous Week & Open Carryovers · ${countyName(selectedCounty)} (${openConcerns.length})`,
            table([
              {label:'Severity', render:c=>badge(titleCase(c.severity||'moderate'), c.severity==='critical'||c.severity==='high'?'b-crit':'b-warn')},
              {label:'Patient & Area', render:c=>{ const p=ps.find(x=>x.id===c.patientId); return p?`<button class="linkbtn cellname" data-act="go" data-v="patient" data-id="${esc(p.id)}">${esc(p.name)}</button><div class="xs muted mono">${esc(p.code)} &middot; ${esc(areaName(p.areaId))}</div>`:esc(c.patientId); }},
              {label:'Concern Raised by Caregiver', render:c=>`<b>${esc(c.title||c.category||'Household / Clinical Concern')}</b><div class="xs muted">${esc(c.detail||c.note||'')}</div>`},
              {label:'Opened / status', render:c=>`${this.reviewDate(c.opened||c.createdAt||c.date)?esc(fmtDate(this.reviewDate(c.opened||c.createdAt||c.date))):'Date not recorded'}<div class="xs muted">${esc(titleCase(c.status||'unknown'))} · ${this.reviewDate(c.opened||c.createdAt||c.date)>=review.start?'Raised in review week':'Carryover / undated'}</div>`},
              {label:'Monday Escalation', cls:'act', render:c=>`<div class="row" style="gap:6px;justify-content:flex-end">
                ${c.status==='open'?`<button class="btn btn-xs btn-soft" data-act="monday-escalate-concern" data-id="${esc(c.id)}" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('plus',11)} Add to current agenda</button>`:''}
                <button class="btn btn-xs btn-ghost" data-act="go" data-v="patient" data-id="${esc(c.patientId)}">Chart</button>
              </div>`}
            ], openConcerns, {emptyMsg:'No concerns raised in the review week or currently open carryovers in your scope.'}))
        : card('Role Confidentiality Boundary', emptyState('Patient clinical concerns are scoped to Caregivers, Coordinators & MCM',
            'Use the County Agenda & Notes tab to coordinate non-clinical departmental support for the week.', 'shield'));
    }

    if(tab==='expenditures'){
      body = !finance ? deniedPanel('finance.view') : `
        <div class="grid g4 monday-review-metrics">
          ${kpi('Previous week paid',money(finance.week),`${fmtDate(review.start)} – ${fmtDate(review.last)}`,'info','wallet')}
          ${kpi('Month-to-date paid',money(finance.month),`Through meeting Monday ${fmtDate(review.week)}`,'','calendar')}
          ${kpi('Monthly budget',finance.budget===null?'Not set':money(finance.budget),'Latest effective version per budget line','','layers')}
          ${kpi('Receipt attestations missing',num(finance.missing),'Paid entries without a recorded checkbox; evidence still needs review',finance.missing?'warn':'ok','file')}
        </div>
        <div class="grid g2 monday-review-charts">
          ${card('Daily paid expenditure · previous week',barChart(finance.daily,{fmt:v=>money(v)}))}
          ${card('Month-to-date paid by budget line',barChart(finance.lines.map(l=>({label:l.label,value:l.month})),{fmt:v=>money(v)}),{sub:'Paid actuals only; budgets and commitments are shown separately below.'})}
        </div>
        ${typeof budgetVsActualBoard==='function'&&finance.budget!==null?card('Monthly budget comparison',budgetVsActualBoard(finance.lines.filter(l=>l.budget!==null).map(l=>({label:l.label,budget:l.budget,spent:l.month,committed:l.committed})),{totalBudget:finance.budget,totalSpent:finance.month,showCommitted:true,periodLabel:review.month})):''}
        ${card('Previous week by calendar month',table([
          {label:'Budget month',render:r=>esc(r.month)},
          {label:'Dates in this week',render:r=>`${esc(fmtDate(r.start))} – ${esc(fmtDate(r.end))}`},
          {label:'Paid / reconciled',cls:'num',render:r=>money(r.paid)},
          {label:'Food & foodbags included',cls:'num',render:r=>money(r.food)}
        ],finance.monthSegments),{sub:'Each paid transaction is assigned to its actual Nairobi calendar date; food is included in the paid total. No weekly estimate is split or treated as a purchase automatically.'})}
        ${card('Budget and expenditure review · KES',table([
          {label:'Budget line',render:r=>esc(r.label)},
          {label:'Previous week paid',cls:'num',render:r=>money(r.week)},
          {label:'Month paid',cls:'num',render:r=>money(r.month)},
          {label:'Month committed',cls:'num',render:r=>money(r.committed)},
          {label:'Monthly budget',cls:'num',render:r=>r.budget===null?'Not set':money(r.budget)},
          {label:'Available after commitments',cls:'num',render:r=>r.budget===null?'Not set':money(r.budget-r.month-r.committed)}
        ],finance.lines,{emptyMsg:'No financial records or monthly budget lines in scope.'}),{sub:`Budget month ${review.month}. Annual and other-month budgets are not treated as monthly budgets. Paid/reconciled KES ledger entries only; requests and procurement estimates are not expenses. ${finance.excludedCurrency} other-currency entries excluded.`})}
        <details class="monday-review-ledger"><summary>Review previous-week transactions (${finance.weekly.length})</summary>
        ${table([
          {label:'Date',render:r=>esc(fmtDate(this.reviewDate(r.date)))},
          {label:'Reference',render:r=>esc(r.no||r.id)},
          {label:'Budget line',render:r=>esc(r.budgetLine||'Unallocated')},
          {label:'Amount (KES)',cls:'num',render:r=>money(r.amount)},
          {label:'Status',render:r=>esc(titleCase(r.status))},
          {label:'Receipt',render:r=>r.receipt?badge('Recorded','b-ok'):badge('Missing','b-warn')}
        ],finance.weekly)}
        </details>`;
    }

    return pageHead('Monday Management Meeting',
      `County coordination for ${countyName(selectedCounty)} — prepare agendas and record provisional minutes. Automatic processing is paused.`,
      `${countySwitcher}
       <button class="btn btn-sm btn-ghost" data-act="monday-propose-modal" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('plus',14)} Propose Agenda</button>
       ${utilDrop}`)
    + `<div class="alert warn" role="alert"><div><b>Departmental updates and meeting decisions are not verified here</b><span class="small">The automatic processor is paused. Record actual deliberations in provisional minutes; department submissions, decisions and dispatch require an authorized workflow. Retained legacy output is not proof of a decision.</span></div></div>`
    + `<div class="monday-banner ${isMondayToday?'is-monday':''}">
        <div class="row" style="gap:12px;flex-wrap:wrap">
          <div class="monday-cal-badge"><span>MON</span><b>${esc(agenda.weekOf.slice(8,10))}</b></div>
          <div>
            <div class="xs bold" style="text-transform:uppercase;letter-spacing:.09em">${isClosed?'LEGACY PROCESSED STATUS · REVIEW REQUIRED':'AGENDA PROPOSALS, NOTES & PREPARATION'}</div>
            <b style="font-size:15.5px">${esc(agenda.title)}</b>
            <div class="xs" style="opacity:.9">Office: <b>${esc(countyName(selectedCounty))}</b> &middot; Secretary: <b>${esc(agenda.pushedBy)}</b> &middot; ${secPack.masterItems.length} master agenda items &middot; ${proposals.length} team proposals</div>
          </div>
        </div>
        <span class="badge b-warn">${isClosed?'Legacy status · review required':'Preparation'}</span>
      </div>`
    + `<section class="monday-review-period" aria-label="Meeting review period">
        <div><span class="xs muted">PREVIOUS WEEK REVIEW</span><h3>${esc(fmtDate(review.start))} – ${esc(fmtDate(review.last))}</h3><p class="small muted">Monday–Sunday · Africa/Nairobi. Concerns include currently open carryovers; historical statuses are not reconstructed. Reporting dates do not change the county agenda or its sitting actions.</p></div>
        <form data-form="monday-review-period" class="row"><input type="hidden" name="county" value="${esc(selectedCounty)}"><input type="hidden" name="tab" value="${esc(tab)}"><div class="field"><label for="monday-review-week">Meeting Monday</label><input class="input" type="date" id="monday-review-week" name="week" value="${review.week}" required></div><button type="submit" class="btn btn-ghost">Review week</button></form>
      </section>`
    + `<div class="grid g4" style="margin:14px 0">
        ${kpi('Master agenda & proposals', `${(agenda.items||[]).length} + ${proposals.length}`, `${secPack.masterItems.length} compiled for Secretary`, 'info', 'clipboard')}
        ${kpi('Patient concerns & assessments', hasPatientScope?`${openConcerns.length} / ${recentAssessments.length}`:'Role-scoped', hasPatientScope?`${openConcerns.length} review concerns · ${recentAssessments.length} assessment events`:'Protected clinical boundary', openConcerns.length?'warn':'ok', 'alert')}
        ${kpi('Notes & action items', num(visibleNotes.length), `${visibleNotes.filter(n=>n.actionItem).length} tracked action item(s)`, 'ok', 'file')}
        ${kpi('Automatic processing', 'Paused', 'Decisions and departmental updates require review', 'warn', 'sparkles')}
      </div>`
    + `<div class="tabs">
        <button class="tab ${tab==='agenda'?'active':''}" data-act="go" data-v="monday" data-tab="agenda" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('clipboard',14)} Agenda, Proposals &amp; Notes</button>
        ${(canManageAgenda || isSecretaryRole || user.roleId==='mcm'&&user.countyId===selectedCounty) ? `<button class="tab ${tab==='secretary'?'active':''}" data-act="go" data-v="monday" data-tab="secretary" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('file',14)} Secretary &amp; Minutes Desk (${secPack.masterItems.length})</button>` : ''}
        <button class="tab ${tab==='departments'?'active':''}" data-act="go" data-v="monday" data-tab="departments" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('users',14)} Departmental Updates</button>
        <button class="tab ${tab==='engine'?'active':''}" data-act="go" data-v="monday" data-tab="engine" data-county="${esc(selectedCounty)}" data-week="${review.week}">${ic('sparkles',14)} Legacy processing review</button>
        ${DEVOTION_RULES.inCounty(user,selectedCounty)?`<button class="tab ${tab==='devotions'?'active':''}" data-act="go" data-v="monday" data-tab="devotions" data-county="${esc(selectedCounty)}" data-week="${review.week}">Devotions &amp; roster</button>`:''}
        ${hasPatientScope?`<button class="tab ${tab==='concerns'?'active':''}" data-act="go" data-v="monday" data-tab="concerns" data-county="${esc(selectedCounty)}" data-week="${review.week}">Patient Concerns (${openConcerns.length})</button>
        <button class="tab ${tab==='assessments'?'active':''}" data-act="go" data-v="monday" data-tab="assessments" data-county="${esc(selectedCounty)}" data-week="${review.week}">Patient Assessments (${recentAssessments.length})</button>`:''}
        ${finance?`<button class="tab ${tab==='expenditures'?'active':''}" data-act="go" data-v="monday" data-tab="expenditures" data-county="${esc(selectedCounty)}" data-week="${review.week}">Weekly Expenditures</button>`:''}
      </div>`
    + body;
  },

  /* ---------------- 2. PROJECTED FOOD & HYGIENE BUDGET + PROCUREMENT POLICY ---------------- */
  renderFoodBudget(user, params={}){
    if(!RBAC.has(user,'procurement.view') && !RBAC.has(user,'finance.view')) return deniedPanel('procurement.view');
    const global=isGlobal(user);
    const county=global && params.county ? params.county : user.countyId;
    const rows=(Array.isArray(DB.db.procRequisitions) ? DB.db.procRequisitions : [])
      .filter(r=>r && (global ? (!county || r.countyId===county) : county && r.countyId===county));
    return MONDAY_PROTOCOL_UI.render(user,params)
      + card('Retained requisitions · provenance review',
        `<p class="small">These are retained legacy records, not independently verified approvals or confirmed costs. Review their source before use.</p>`
        + table([
          {label:'Reference',render:r=>esc(r.id||'Not recorded')},
          {label:'County',render:r=>esc(countyName(r.countyId))},
          {label:'Date',render:r=>esc(r.date||'Not recorded')},
          {label:'Category',render:r=>esc(r.category||'Not recorded')},
          {label:'Stored amount (KES)',render:r=>r.amountKes==null?'Not recorded':esc(String(r.amountKes))},
          {label:'Stored status',render:r=>esc(r.status||'Not recorded')}
        ],rows,{emptyMsg:'No retained requisitions available in this scope.'}));
  }
};

function redrawAfterStaffCommand(exceptForm=null){
  if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending(exceptForm)){SYNC.pendingRemote=true;return;}
  render();
}
Object.assign(ACTIONS, {
  'devotion-retry':async()=>{
    const context=SYNC.readContext(),r=await CARE_REVIEW.retryDevotion();
    if(!SYNC.sameReadContext(context))return;
    if(!r.ok)return toast('Staff action unconfirmed',r.msg,'err');
    toast(r.duplicate?'Earlier action recognized':'Staff action confirmed',r.msg,r.duplicate?'warn':'ok');redrawAfterStaffCommand();
  },
  'devotion-generate': async d=>{
    const context=SYNC.readContext(),r=await CARE_REVIEW.command('generate',{countyId:d.county,year:Number(d.year)},CARE_REVIEW.token(),'devotion');
    if(!SYNC.sameReadContext(context))return;
    if(!r.ok)return toast('Roster not confirmed',r.msg,'err');
    toast(r.duplicate?'Earlier action recognized':'Roster generated',r.duplicate?r.msg:'The provisional rotation is saved.',r.duplicate?'warn':'ok');redrawAfterStaffCommand();
  },
  'devotion-prepare':d=>{
    const roster=(DB.db.devotionRosters||[]).find(r=>r.countyId===d.county&&r.year===Number(d.date.slice(0,4))),a=roster?.assignments.find(x=>x.date===d.date);
    const m=(DB.db.devotionMeetings||[]).find(r=>r.countyId===d.county&&r.date===d.date);
    if(!a||a.leaderId!==AUTH.user.id||m?.status==='shared')return;
    openModal({title:'Provisional devotion minutes · '+d.date,sub:'Prepare verse and prayer notes; save privately before choosing Share.',
      body:`<form id="devotionForm">${CARE_REVIEW.hidden('kind','save')}${CARE_REVIEW.hidden('countyId',d.county)}${CARE_REVIEW.hidden('date',d.date)}${CARE_REVIEW.hidden('version',m?.version||0)}${CARE_REVIEW.hidden('requestId',CARE_REVIEW.token())}
      ${field('Bible reference','reference','text',{value:m?.reference||'',required:true,placeholder:'Book chapter:verse, for example John 3:16'})}
      <div class="field"><label>Translation to read from</label><select class="input" name="translation">${(typeof SCRIPTURE!=='undefined'?SCRIPTURE.available(DB.db):[]).map(t=>`<option value="${esc(t.id)}" ${(m?.translation||'niv')===t.id?'selected':''}>${esc(t.name)} (${esc(t.short)})${t.showText?'':" — reference only"}</option>`).join('')}</select>
      <div class="hint">The seven translations the system offers. Where a publisher's licence does not allow copying, the reference opens at the publisher and the text is not stored here.</div></div>
      ${field('Prayer and verse notes','prayerNotes','textarea',{value:m?.prayerNotes||'',required:true})}
      ${m?.scripture?`<p class="small">Recorded as <b>${esc(m.scripture.reference||'')}</b> ${esc(m.scripture.translation||'')} · ${m.scripture.verification==='verified'?'checked against the printed text by '+esc(m.scripture.verifiedBy||'a reviewer'):'not yet checked against the printed text'}.</p>`:''}
      ${field('Discussion','discussion','textarea',{value:m?.discussion||''})}${field('Follow-up actions','actions','textarea',{value:m?.actions||''})}
      <p class="small">Do not include patient details. The provisional template is not the organization’s final approved format.</p></form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="devotion-save">Save private preparation</button>`});
  },
  'devotion-closing':d=>{
    const roster=(DB.db.devotionRosters||[]).find(r=>r.countyId===d.county&&r.year===Number(d.date.slice(0,4))),a=roster?.assignments.find(x=>x.date===d.date);
    const m=(DB.db.devotionMeetings||[]).find(r=>r.countyId===d.county&&r.date===d.date);
    if(!a||!(a.leaderId===AUTH.user.id||AUTH.user.roleId==='assistant'&&AUTH.user.countyId===d.county))return;
    const staff=(DB.db.users||[]).filter(u=>DEVOTION_RULES.active(u)&&(u.countyId===d.county||u.roleId==='director'));
    openModal({title:'Record closing prayer · '+d.date,body:`<form id="devotionForm">${CARE_REVIEW.hidden('kind','closing')}${CARE_REVIEW.hidden('countyId',d.county)}${CARE_REVIEW.hidden('date',d.date)}${CARE_REVIEW.hidden('version',m?.version||0)}${CARE_REVIEW.hidden('requestId',CARE_REVIEW.token())}
      <div class="field"><label>Person who led closing prayer *</label><select class="input" name="closingId" required><option value="">Select staff member</option>${staff.map(u=>`<option value="${esc(u.id)}" ${m?.closingId===u.id?'selected':''}>${esc(u.name)}</option>`).join('')}</select></div></form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="devotion-save">Save closing prayer</button>`});
  },
  'devotion-assign':d=>{
    const roster=(DB.db.devotionRosters||[]).find(r=>r.countyId===d.county&&r.year===Number(d.date.slice(0,4))),a=roster?.assignments.find(x=>x.date===d.date);
    if(!a||AUTH.user.roleId!=='assistant'||AUTH.user.countyId!==d.county)return;
    const staff=(DB.db.users||[]).filter(u=>DEVOTION_RULES.active(u)&&(u.countyId===d.county||u.roleId==='director')&&(!a.special||u.roleId==='director'));
    openModal({title:'Adjust devotion leader · '+d.date,sub:'Adjustments can affect rotation fairness. A reason is retained.',body:`<form id="devotionForm">${CARE_REVIEW.hidden('kind','assign')}${CARE_REVIEW.hidden('countyId',d.county)}${CARE_REVIEW.hidden('date',d.date)}${CARE_REVIEW.hidden('version',roster.version)}${CARE_REVIEW.hidden('requestId',CARE_REVIEW.token())}
      <div class="field"><label>Leader *</label><select class="input" name="leaderId" required><option value="">Select staff member</option>${staff.map(u=>`<option value="${esc(u.id)}" ${a.leaderId===u.id?'selected':''}>${esc(u.name)}</option>`).join('')}</select></div>${field('Reason','reason','text',{required:true})}</form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="devotion-save">Save assignment</button>`});
  },
  'devotion-save':async()=>{
    const form=document.querySelector('#devotionForm');if(!form||form.dataset?.saving||!canSubmitUnconfirmedForm(form)||form.reportValidity&&!form.reportValidity())return;
    const fd=new FormData(form),submitted=captureSubmittedForm(form),kind=String(fd.get('kind')||''),payload={countyId:String(fd.get('countyId')),date:String(fd.get('date')),version:Number(fd.get('version'))};
    if(kind==='save')payload.translation=String(fd.get('translation')||'niv');
    for(const key of kind==='save'?['reference','prayerNotes','discussion','actions']:kind==='assign'?['leaderId','reason']:['closingId'])payload[key]=String(fd.get(key)||'');
    if(form.dataset)form.dataset.saving='true';const r=await CARE_REVIEW.command(kind,payload,String(fd.get('requestId')),'devotion');if(form.dataset)delete form.dataset.saving;
    if(!submittedFormSameSession(submitted))return;
    if(!r.ok)return toast('Devotion not confirmed',r.msg,'err');
    if(!completeSubmittedForm(submitted))return;
    toast(r.duplicate?'Earlier action recognized':'Devotion saved',r.msg,r.duplicate?'warn':'ok');redrawAfterStaffCommand();
  },
  'devotion-share':async d=>{
    const context=SYNC.readContext(),r=await CARE_REVIEW.command('share',{countyId:d.county,date:d.date,version:Number(d.version)},CARE_REVIEW.token(),'devotion');
    if(!SYNC.sameReadContext(context))return;
    if(!r.ok)return toast('Share not confirmed',r.msg,'err');toast(r.duplicate?'Earlier action recognized':'Devotion shared',r.duplicate?r.msg:'Minutes are available to the scoped staff team.',r.duplicate?'warn':'ok');redrawAfterStaffCommand();
  },
  'monday-paper-open': d=>{
    if(AUTH.user.roleId!=='assistant'||AUTH.user.countyId!==d.county)return toast('Not permitted','The county assistant records physical receipt.','err');
    const patients=new Map(repo.patientList(AUTH.user).filter(p=>p.countyId===d.county).map(p=>[p.id,p]));
    const candidates=['formRecords','hardcopyBatches'].flatMap(type=>(DB.db[type]||[]).filter(r=>patients.has(r.patientId)&&['patient_assessment','minor_assessment'].includes(r.kind)&&
      (type==='formRecords'?['submitted','verified','approved','completed'].includes(r.status):!['draft','returned','rejected','void'].includes(r.status))).map(r=>({type,r,p:patients.get(r.patientId)})));
    const options=candidates.map(({type,r,p})=>`<option value="${esc(type+'|'+r.id)}">${esc(p.name)} · ${esc(p.code||p.id)} · ${esc(r.code||r.formCode||r.id)} (${type==='formRecords'?'form':'hard copy'})</option>`).join('');
    const period=MONDAY_PROC.reviewPeriod(d.week);
    openModal({title:'Record physical assessment received',sub:'Only confirm an actual paper handover; digital submission alone is not evidence.',wide:true,
      body:`<form id="mondayPaperForm">${CARE_REVIEW.hidden('week',period.week)}${CARE_REVIEW.hidden('requestId',CARE_REVIEW.token())}
      <div class="field"><label>Recorded assessment source *</label><select class="input" name="source" required><option value="">Choose a submitted assessment</option>${options}</select></div>
      <div class="field"><label>Actual date paper was received *</label><input class="input" type="date" name="receivedDate" min="${esc(period.start)}" max="${esc(period.last)}" required></div>
      <label><input type="checkbox" name="confirmed" required> I confirm the physical assessment was received by the county assistant.</label>
      <p class="small">Receipt is recorded by your account. A draw locks the list; an unsupported late receipt cannot be added to that drawn order.</p></form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="monday-paper-save">Confirm physical receipt</button>`});
  },
  'monday-paper-save': async()=>{
    const form=document.querySelector('#mondayPaperForm');if(!form||form.dataset?.saving||!canSubmitUnconfirmedForm(form)||form.reportValidity&&!form.reportValidity())return;
    const data=new FormData(form),submitted=captureSubmittedForm(form),[sourceType,sourceId]=String(data.get('source')||'').split('|');
    const source=(DB.db[sourceType]||[]).find(r=>r.id===sourceId);
    if(!source)return toast('Not saved','Assessment source is no longer available.','err');
    if(form.dataset)form.dataset.saving='true';
    const result=await CARE_REVIEW.command('monday_receipt',{patientId:source.patientId,sourceType,sourceId,week:String(data.get('week')),receivedDate:String(data.get('receivedDate')),physicalConfirmed:data.get('confirmed')==='on'},String(data.get('requestId')));
    if(form.dataset)delete form.dataset.saving;
    if(!submittedFormSameSession(submitted))return;
    if(!result.ok)return toast('Receipt not confirmed',result.msg,'err');
    if(!completeSubmittedForm(submitted))return;
    toast(result.duplicate?'Earlier action recognized':'Physical receipt recorded',result.msg,result.duplicate?'warn':'ok');redrawAfterStaffCommand();
  },
  'monday-paper-draw': async d=>{
    const context=SYNC.readContext(),result=await CARE_REVIEW.command('monday_draw',{patientId:d.patient,id:d.id,week:d.week},CARE_REVIEW.token());
    if(!SYNC.sameReadContext(context))return;
    if(!result.ok)return toast('Order not confirmed',result.msg,'err');
    toast(result.duplicate?'Earlier action recognized':'Area order drawn',result.duplicate?result.msg:'The secretary can now guide each presentation.',result.duplicate?'warn':'ok');redrawAfterStaffCommand();
  },
  'monday-paper-advance': async d=>{
    const context=SYNC.readContext(),result=await CARE_REVIEW.command('monday_advance',{patientId:d.patient,id:d.id,week:d.week,version:Number(d.version)},CARE_REVIEW.token());
    if(!SYNC.sameReadContext(context))return;
    if(!result.ok)return toast('Advance not confirmed',result.msg,'err');
    toast(result.duplicate?'Earlier action recognized':'Presentation recorded',result.duplicate?result.msg:'The next assessment is now current, if any.',result.duplicate?'warn':'ok');redrawAfterStaffCommand();
  },
  'monday-note-save': () => {
    const f = document.querySelector('#mondayNoteForm');
    if(!f) return;
    const fd = new FormData(f);
    const txt = String(fd.get('text')||'').trim();
    if(!txt) return toast('Enter a meeting note','','err');
    MONDAY_PROC.ensureStore();
    DB.db.mondayNotes.unshift({
      id: uid('mn'),
      countyId: fd.get('countyId') || AUTH.user.countyId || 'kisumu',
      weekOf: todayISO().slice(0,10),
      authorId: AUTH.user.id,
      authorName: AUTH.user.name.replace(/^Demo - /,''),
      dept: AUTH.user.departmentId || (roleObj(AUTH.user.roleId)||{}).dept || 'admin',
      visibility: fd.get('visibility') || 'team',
      text: txt,
      actionItem: String(fd.get('actionItem')||'').trim(),
      actionOwner: String(fd.get('actionOwner')||'').trim(),
      actionDue: String(fd.get('actionDue')||'').trim() || todayISO().slice(0,10),
      status: 'open',
      createdAt: new Date().toISOString()
    });
    AUDIT.append({ actor:AUTH.user.id, action:'monday.note.added', entity:'monday_meeting', entityId:fd.get('countyId')||'kisumu', detail:txt.slice(0,80) });
    DB.save();
    toast('Meeting note & action saved', 'Added to this week’s Monday Management Meeting & Secretary feed.', 'ok');
    render();
  },

  'monday-toggle-action': (d={}) => {
    MONDAY_PROC.ensureStore();
    const n = (DB.db.mondayNotes||[]).find(x=>x.id===d.id);
    if(!n) return;
    n.status = n.status==='done' ? 'open' : 'done';
    DB.save();
    render();
  },

  'monday-propose-modal': (d={}) => {
    const countyId = d.county || AUTH.user.countyId || 'kisumu';
    const countyAreas = ((COUNTIES.find(c=>c.id===countyId)||{}).areas)||[];
    const defaultArea = (AUTH.user.areaIds && AUTH.user.areaIds[0]) ? areaName(AUTH.user.areaIds[0]) : (countyAreas[0]?countyAreas[0].name:countyName(countyId));
    openModal({
      title:`Propose Agenda Item · ${countyName(countyId)} Monday Sitting`,
      sub:'A proposal is not a recorded decision. Automatic meeting processing is paused.',
      wide:false,
      body:`<form id="monProposeForm">
        <input type="hidden" name="countyId" value="${esc(countyId)}">
        <div class="field"><label>Proposed agenda topic *</label>
          <input class="input" name="title" required placeholder="e.g. Urgent bedside nutrition & MOPC follow-up coordination">
        </div>
        <div class="grid g3">
          <div class="field"><label>Ministry Area / Office</label>
            <select class="input" name="areaName">
              <option value="${esc(countyName(countyId)+' Office')}">${esc(countyName(countyId))} Office / Dept</option>
              ${countyAreas.map(a=>`<option value="${esc(a.name)}" ${a.name===defaultArea?'selected':''}>${esc(a.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Priority</label>
            <select class="input" name="priority"><option value="normal">Standard</option><option value="high">High / Urgent</option></select>
          </div>
          <div class="field"><label>Time (mins)</label>
            <input class="input" type="number" min="3" max="45" name="minutesEst" value="10">
          </div>
        </div>
        <div class="field"><label>Context &amp; expected decision *</label>
          <textarea class="input" name="rationale" rows="3" required placeholder="Summarise why this item requires team deliberation or resource coordination this week..."></textarea>
        </div>
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="monday-propose-save">${ic('send',14)} Submit Proposal to Secretary</button>`
    });
  },

  'monday-propose-save': () => {
    const f = document.querySelector('#monProposeForm');
    if(!f) return;
    const fd = new FormData(f);
    const title = String(fd.get('title')||'').trim();
    if(!title) return toast('Agenda title required','','err');
    MONDAY_PROC.ensureStore();
    const countyId = fd.get('countyId') || AUTH.user.countyId || 'kisumu';
    const role = roleObj(AUTH.user.roleId) || {};
    DB.db.mondayProposals.unshift({
      id: uid('mp'),
      countyId,
      weekOf: todayISO().slice(0,10),
      areaName: String(fd.get('areaName')||countyName(countyId)),
      dept: role.dept || AUTH.user.departmentId || 'ministry',
      proposedBy: `${AUTH.user.name.replace(/^Demo - /,'')} (${role.name||AUTH.user.roleId})`,
      roleName: role.name || AUTH.user.roleId,
      title,
      rationale: String(fd.get('rationale')||'').trim(),
      minutesEst: Number(fd.get('minutesEst')||10),
      priority: fd.get('priority') || 'normal',
      status: 'proposed',
      createdAt: new Date().toISOString()
    });
    AUDIT.append({ actor:AUTH.user.id, action:'monday.proposal.submitted', entity:'monday_meeting', entityId:countyId, detail:title });
    DB.save();
    closeModal(true);
    toast('Agenda proposal submitted', `Routed to the ${countyName(countyId)} Admin Assistant (Monday Meeting Secretary).`, 'ok');
    render();
  },

  'monday-adopt-proposal': (d={}) => {
    MONDAY_PROC.ensureStore();
    const pr = (DB.db.mondayProposals||[]).find(x=>x.id===d.id);
    if(!pr) return;
    pr.status = 'included';
    const ag = (DB.db.mondayAgendas||[]).find(a=>a.countyId===(d.county||pr.countyId));
    if(ag){
      ag.items.push({ time:`+${pr.minutesEst||10}m`, topic:`[${pr.areaName}] ${pr.title}`, owner:pr.proposedBy });
    }
    DB.save();
    toast('Adopted onto County Agenda', 'Proposal sequenced into the live sitting & Secretary master list.', 'ok');
    render();
  },

  'monday-escalate-concern': (d={}) => {
    if(!AUTH.user||!RBAC.can(AUTH.user,'monday.meeting',{}).ok||!RBAC.has(AUTH.user,'patient.list')||['mediahead','pr','finance','procurement','hr','welfare','vehicle','auditor','it','gov.partner','president'].includes(AUTH.user.roleId)) return toast('Not permitted','Only scoped clinical meeting participants may escalate a concern.','err');
    const c = (DB.db.concerns||[]).find(x=>x.id===d.id);
    const p = c ? repo.patientList(AUTH.user).find(x=>x.id===c.patientId) : null;
    if(!c||!p||c.status!=='open'||(d.county&&d.county!==p.countyId)) return toast('Not available','This open concern is not in your patient/county scope.','err');
    MONDAY_PROC.ensureStore();
    const countyId = p.countyId;
    const currentWeek = MONDAY_PROC.reviewPeriod().week;
    if(DB.db.mondayProposals.some(x=>x.concernId===c.id&&x.weekOf===currentWeek&&x.countyId===countyId)) return toast('Already on agenda','This concern already has a proposal for this week.','info');
    DB.db.mondayProposals.unshift({
      id: uid('mp'),
      countyId,
      weekOf: currentWeek,
      concernId: c.id,
      areaName: p ? areaName(p.areaId) : countyName(countyId),
      dept: 'ministry',
      proposedBy: AUTH.user.name.replace(/^Demo - /,''),
      roleName: (roleObj(AUTH.user.roleId)||{}).name || AUTH.user.roleId,
      title: 'Patient concern — restricted clinical review',
      rationale: 'Clinical team to review the concern in the authorised patient chart. Patient identity and clinical details are not copied into the shared agenda.',
      minutesEst: 8,
      priority: 'high',
      status: 'proposed',
      createdAt: new Date().toISOString()
    });
    DB.save();
    toast('Concern escalated to Monday Agenda', `Added to ${countyName(countyId)} proposals & Secretary pack.`, 'ok');
    go('monday', { tab:'agenda', county:countyId });
  },

  'monday-close-and-process': () => toast('Automatic processing paused','No proposals, minutes or plans were changed. Record actual decisions in provisional minutes using the authorized process.','warn'),
  'monday-reopen-sitting': () => toast('Legacy status preserved','Use the authorized process for corrections. No historical sitting status was changed.','warn'),

  'monday-minutes-save': async () => {
    const f=document.querySelector('#mondayMinutesForm');
    if(!f||f.dataset?.saving||!canSubmitUnconfirmedForm(f)||f.reportValidity&&!f.reportValidity())return;
    const fd=new FormData(f),submitted=captureSubmittedForm(f),payload={countyId:String(fd.get('countyId')),week:String(fd.get('week')),version:Number(fd.get('version'))};
    for(const key of ['secretaryName','attendanceSummary','keyResolutions','customNotes'])payload[key]=String(fd.get(key)||'');
    if(f.dataset)f.dataset.saving='true';
    const r=await CARE_REVIEW.command('monday_minutes',payload,String(fd.get('requestId')),'devotion');
    if(f.dataset)delete f.dataset.saving;
    if(!submittedFormSameSession(submitted))return;
    if(!r.ok)return toast('Minutes not confirmed',r.msg,'err');
    if(!completeSubmittedForm(submitted))return;
    toast(r.duplicate?'Earlier action recognized':'Provisional minutes saved',r.msg,r.duplicate?'warn':'ok');redrawAfterStaffCommand(f);
  },

  'monday-minutes-word': (d={}) => {
    const countyId = d.county || AUTH.user.countyId || 'kisumu';
    const week=String(d.week||''),min=(DB.db.mondaySittingMinutes||[]).find(m=>m.countyId===countyId&&m.week===week);
    if(!min||!DEVOTION_RULES.visible(AUTH.user,min,'mondaySittingMinutes'))return toast('Not available','No scoped saved minutes for this meeting.','err');
    const html=`${reportProvenanceHTML()}<p>PROVISIONAL MINUTES TEMPLATE · pending the organization's official format.</p>
      <p>Meeting Monday: ${esc(week)} · Recording secretary: ${esc(min.secretaryName)} · Revision ${min.version}</p>
      <h3>Attendance and apologies</h3><p>${esc(min.attendanceSummary||'Not recorded')}</p>
      <h3>Resolutions and directives</h3><p>${esc(min.keyResolutions||'Not recorded')}</p>
      <h3>Discussion and follow-up</h3><p>${esc(min.customNotes||'Not recorded')}</p>`;
    const name=`CareLink-Monday-Minutes-${countyId}-${week}.docx`;
    downloadBytes(name,DOCX.fromHtml(`${countyName(countyId)} Monday Management Meeting Minutes`,html),'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    toast('Provisional minutes downloaded',`Saved ${name}.`,'ok');
  },

  'monday-upload-minutes-tpl': () => {
    openModal({
      title:'Record template notes (not imported)',
      sub:'This records metadata only on the current device. It does not store, read, install or merge a template file. The provisional format remains in use.',
      wide:false,
      body:`<form id="monTplForm">
        <div class="field"><label>Template name *</label>
          <input class="input" name="name" value="Provisional template notes" required>
        </div>
        <div class="field"><label>Optional filename reference only (file contents are not uploaded)</label>
          <input class="input" type="file" id="monTplFile" accept=".docx,.doc,.md,.txt,.json">
        </div>
        <div class="field"><label>Template section headings / merge structure</label>
          <textarea class="input mono" name="structure" rows="4" placeholder="1. Opening Devotion & Roll Call\n2. Confirmation of Previous Monday Minutes\n3. Matters Arising & Ministry Area Updates\n4. Weekly Foodbag & Hospital Escort Plan\n5. Action Matrix & Closing Prayer"></textarea>
        </div>
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="monday-save-minutes-tpl">${ic('check',14)} Save Template Notes</button>`
    });
  },

  'monday-save-minutes-tpl': () => {
    const f = document.querySelector('#monTplForm');
    if(!f) return;
    const fd = new FormData(f);
    const fileInput = document.querySelector('#monTplFile');
    const fileObj = fileInput && fileInput.files && fileInput.files[0];
    MONDAY_PROC.ensureStore();
    DB.db.mondayMinutesTemplates.unshift({
      id: uid('mtpl'),
      name: String(fd.get('name')||'Custom Monday Minutes Template').trim(),
      fileName: fileObj ? fileObj.name : null,
      structure: String(fd.get('structure')||'').trim(),
      uploadedBy: AUTH.user.name.replace(/^Demo - /,''),
      uploadedAt: new Date().toISOString()
    });
    DB.save();
    closeModal(true);
    toast('Template notes recorded', 'Filename and notes only; no file was uploaded or applied. The minutes format remains provisional.', 'info');
    render();
  },

  'monday-agenda-modal': (d={}) => {
    if(!RBAC.has(AUTH.user,'monday.manage')) return toast('Unauthorised','County Admin Assistant / Management authority required.','err');
    const countyId = d.county || AUTH.user.countyId || 'kisumu';
    openModal({
      title:`Prepare & Push ${countyName(countyId)} Monday Agenda Item`,
      sub:'Pushes directly to every caregiver, coordinator, clinical and department console in this county.',
      wide:false,
      body:`<form id="monAgendaForm">
        <input type="hidden" name="countyId" value="${esc(countyId)}">
        <div class="grid g2">
          <div class="field"><label>Time slot *</label><input class="input" name="time" value="10:05 – 10:25" required></div>
          <div class="field"><label>Lead / Presenter *</label><input class="input" name="owner" value="${esc(AUTH.user.name.replace(/^Demo - /,''))}" required></div>
        </div>
        <div class="field"><label>County-specific agenda topic *</label>
          <textarea class="input" name="topic" rows="2" required placeholder="e.g. Verification of scanned discharge forms & Q4 hygiene pack distribution schedule..."></textarea>
        </div>
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="monday-agenda-save">${ic('send',14)} Push to County Agenda</button>`
    });
  },

  'monday-agenda-save': () => {
    const f = document.querySelector('#monAgendaForm');
    if(!f) return;
    const fd = new FormData(f);
    const topic = String(fd.get('topic')||'').trim();
    if(!topic) return toast('Agenda topic required','','err');
    MONDAY_PROC.ensureStore();
    const countyId = fd.get('countyId') || 'kisumu';
    let ag = DB.db.mondayAgendas.find(a=>a.countyId===countyId);
    if(!ag){
      ag = { id:uid('mon'), countyId, weekOf:todayISO().slice(0,10), title:`${countyName(countyId)} Monday Management Meeting`, items:[] };
      DB.db.mondayAgendas.push(ag);
    }
    ag.items.push({ time:String(fd.get('time')||'10:00'), topic, owner:String(fd.get('owner')||'County Admin Assistant') });
    ag.pushedBy = AUTH.user.name.replace(/^Demo - /,'');
    ag.pushedLive = true;
    AUDIT.append({ actor:AUTH.user.id, action:'monday.agenda.pushed', entity:'monday_meeting', entityId:countyId, detail:topic });
    DB.save();
    closeModal(true);
    toast('County agenda pushed live', `Published to all ${countyName(countyId)} accounts.`, 'ok');
    render();
  },

  'monday-push-notify': (d={}) => {
    const countyId = d.county || AUTH.user.countyId || 'kisumu';
    const recipients = (DB.db.users||[]).filter(u=>u.active && u.countyId===countyId);
    recipients.forEach(u=>notify(u.id, 'Monday Management Meeting Agenda Live', `${countyName(countyId)} Monday agenda pushed by ${AUTH.user.name.replace(/^Demo - /,'')}.`, 'info'));
    DB.save();
    toast('Agenda broadcast sent', `Notified ${recipients.length} ${countyName(countyId)} staff accounts.`, 'ok');
  },

  'foodcalc-save': () => toast('Legacy planning paused','The old calculator does not match the requested bag policy. No planning data was changed.','warn'),

  // Stale links must not manufacture approved requisitions with default
  // amounts, prechecked declarations or unverified policy tiers.
  'proc-req-modal': () => toast('Legacy requisition paused','Use the authorized manual process. Existing requisitions are preserved for review.','warn'),
  'proc-req-save': () => toast('Legacy requisition paused','No requisition or approval was created.','warn'),

  /* ---- departmental updates: one register, one chair decision, dated ---- */
  'monday-dept-open': d => {
    const county = String(d.county||AUTH.user.countyId||'kisumu');
    const week = MONDAY_UPDATES.weekOf(d.week);
    const dept = String(d.dept||'');
    const rec = MONDAY_UPDATES.find(DB.db,{countyId:county,week,departmentId:dept});
    const name = (DEPARTMENTS.find(x=>x.id===dept)||{}).name||dept;
    openModal({title:`${rec?'Correct':'Record'} departmental update · ${name}`,sub:'An update is a department’s report for this sitting. It is not an approval, and nothing here records attendance or figures.',
      body:`<div id="deptUpdateBox">
        <input type="hidden" id="deptUpdateCounty" value="${esc(county)}">
        <input type="hidden" id="deptUpdateWeek" value="${esc(week)}">
        <input type="hidden" id="deptUpdateDept" value="${esc(dept)}">
        <div class="field"><label>Departmental update *</label>
          <textarea class="input" id="deptUpdateText" rows="6" required placeholder="What this department reports to the sitting: work done, what is blocked, what it asks the meeting for.">${esc(rec?rec.summary:'')}</textarea></div>
        <div class="field"><label>${rec?'What changed, and why *':'Note for the register (optional)'}</label>
          <input class="input" id="deptUpdateNote" value="" placeholder="${rec?'A correction keeps the wording it replaced.':'Recorded with your name and the date.'}"></div>
        <div class="xs muted">Recorded against your account and today’s date. A correction never deletes the earlier text.</div>
      </div>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="monday-dept-submit">${rec?'Save correction':'Record update'}</button>`});
  },
  'monday-dept-submit': () => {
    const county=String((document.querySelector('#deptUpdateCounty')||{}).value||'').trim();
    const week=String((document.querySelector('#deptUpdateWeek')||{}).value||'').trim();
    const dept=String((document.querySelector('#deptUpdateDept')||{}).value||'').trim();
    const summary=String((document.querySelector('#deptUpdateText')||{}).value||'').trim();
    const note=String((document.querySelector('#deptUpdateNote')||{}).value||'').trim();
    const existing=MONDAY_UPDATES.find(DB.db,{countyId:county,week,departmentId:dept});
    const result=existing
      ? MONDAY_UPDATES.command(DB.db,AUTH.user,'correct',{countyId:county,week,departmentId:dept,summary,note:note||'Correction recorded'})
      : MONDAY_UPDATES.command(DB.db,AUTH.user,'submit',{countyId:county,week,departmentId:dept,summary});
    if(!result.ok)return toast('Update not recorded',result.msg,'err');
    AUDIT.append({actor:AUTH.user.id,action:existing?'monday.update.corrected':'monday.update.submitted',entity:'mondayDepartmentUpdates',entityId:result.rec.id,detail:`${dept} · ${week}`});
    DB.save();closeModal(true);toast(result.duplicate?'Earlier action recognized':'Update recorded',result.msg,result.duplicate?'warn':'ok');render();
  },
  'monday-dept-decide-open': d => {
    const county=String(d.county||AUTH.user.countyId||'kisumu');
    const week=MONDAY_UPDATES.weekOf(d.week);
    const dept=String(d.dept||'');
    const name=(DEPARTMENTS.find(x=>x.id===dept)||{}).name||dept;
    openModal({title:`Decide · ${name}`,sub:'Your name, role and today’s date are recorded with the decision. Holding is the only outcome a later decision can revisit.',
      body:`<div id="deptDecideBox">
        <input type="hidden" id="deptDecideCounty" value="${esc(county)}">
        <input type="hidden" id="deptDecideWeek" value="${esc(week)}">
        <input type="hidden" id="deptDecideDept" value="${esc(dept)}">
        <div class="field"><label>Decision *</label>
          <select class="input" id="deptDecideOutcome">
            <option value="accepted">Accepted</option>
            <option value="held">Held for change</option>
            <option value="not_accepted">Not accepted</option>
          </select></div>
        <div class="field"><label>Reason (required unless accepted) *</label>
          <textarea class="input" id="deptDecideReason" rows="3" placeholder="What the department has to answer or change."></textarea></div>
      </div>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="monday-dept-decide">Record decision</button>`});
  },
  'monday-dept-decide': () => {
    const county=String((document.querySelector('#deptDecideCounty')||{}).value||'').trim();
    const week=String((document.querySelector('#deptDecideWeek')||{}).value||'').trim();
    const dept=String((document.querySelector('#deptDecideDept')||{}).value||'').trim();
    const outcome=String((document.querySelector('#deptDecideOutcome')||{}).value||'').trim();
    const reason=String((document.querySelector('#deptDecideReason')||{}).value||'').trim();
    const result=MONDAY_UPDATES.command(DB.db,AUTH.user,'decide',{countyId:county,week,departmentId:dept,outcome,reason});
    if(!result.ok)return toast('Decision not recorded',result.msg,'err');
    AUDIT.append({actor:AUTH.user.id,action:'monday.update.decided',entity:'mondayDepartmentUpdates',entityId:result.rec.id,detail:`${dept} · ${outcome}`});
    DB.save();closeModal(true);toast(result.duplicate?'Earlier action recognized':'Decision recorded',result.msg,result.duplicate?'warn':'ok');render();
  }

});

Object.assign(FORMS, {
  'monday-review-period': d => {
    const week=String(d.get('week')||'');
    if(!MONDAY_PROC.reviewDate(week)||new Date(week+'T00:00:00Z').getUTCDay()!==1) return toast('Choose a Monday','The review covers the Monday–Sunday before that meeting.','warn');
    go('monday',{county:String(d.get('county')||''),tab:String(d.get('tab')||'agenda'),week});
  }
});
