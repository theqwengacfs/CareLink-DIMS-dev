/* ============================================================
   reports.js - Reporting engine
   Every figure is calculated from scoped data, carries a period,
   an indicator definition and an integrity block. Generated
   reports are versioned and archived; regeneration never
   overwrites an issued report.
   ============================================================ */

const PERIOD = {
  day:d=>{ const s=new Date(d); s.setHours(0,0,0,0); return {start:s,end:new Date(s.getTime()+DAY-1)}; },
  week:(d=new Date())=>{ /* Rolling period retained for existing non-planning reports. */
    const e=new Date(d); e.setHours(23,59,59,999);
    const s=new Date(e.getTime()-6*DAY); s.setHours(0,0,0,0);
    return {start:s,end:e,label:'7 days to '+fmtDate(e)};
  },
  workWeek:(d=new Date())=>{
    const civil=CARE_RULES.programDate(d);
    if(!civil) throw new Error('A valid planning date is required.');
    const dow=new Date(civil+'T00:00:00Z').getUTCDay();
    const monday=CARE_RULES.addDays(civil,-((dow+6)%7));
    const friday=CARE_RULES.addDays(monday,4);
    const fmt=s=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(new Date(s+'T00:00:00Z'));
    // Provisional convention, chosen to match the supplied November 2026
    // example: week 1 starts one Monday before the week containing January 1.
    // All extra segments are labelled week 52 with their own dates. Archive
    // keys remain the existing unique ISO keys, never rewritten retroactively.
    const firstMonday=y=>{const jan=`${y}-01-01`;const dow=new Date(jan+'T00:00:00Z').getUTCDay();return CARE_RULES.addDays(jan,-7-((dow+6)%7));};
    let year=Number(monday.slice(0,4));
    if(monday>=firstMonday(year+1))year++;else if(monday<firstMonday(year))year--;
    const ordinal=1+Math.round((Date.parse(monday+'T00:00:00Z')-Date.parse(firstMonday(year)+'T00:00:00Z'))/(7*86400000));
    const week=Math.min(52,ordinal), extra=ordinal>52;
    return {start:new Date(monday+'T00:00:00+03:00'),end:new Date(friday+'T23:59:59.999+03:00'),
      civilStart:monday,civilEnd:friday,planningYear:year,planningWeek:week,extraSegment:extra,
      label:`Week ${week} of ${year} (provisional)${extra?' · additional week 52 segment':''} · Monday ${fmt(monday)} – Friday ${fmt(friday)} · Africa/Nairobi`};
  },
  lastCompletedWorkWeek:(d=new Date())=>{
    const civil=CARE_RULES.programDate(d);
    if(!civil) throw new Error('A valid planning date is required.');
    const day=new Date(civil+'T00:00:00Z').getUTCDay();
    return PERIOD.workWeek(day>=1 && day<=5 ? CARE_RULES.addDays(civil,-7) : civil);
  },
  month:(d=new Date())=>{ const s=new Date(d.getFullYear(),d.getMonth(),1); const e=new Date(d.getFullYear(),d.getMonth()+1,0,23,59,59);
    return {start:s,end:e,label:s.toLocaleDateString('en-GB',{month:'long',year:'numeric'})}; },
  quarter:(d=new Date())=>{ const q=Math.floor(d.getMonth()/3); const s=new Date(d.getFullYear(),q*3,1); const e=new Date(d.getFullYear(),q*3+3,0,23,59,59);
    return {start:s,end:e,label:'Q'+(q+1)+' '+d.getFullYear()}; },
  year:(d=new Date())=>({ start:new Date(d.getFullYear(),0,1), end:new Date(d.getFullYear(),11,31,23,59,59), label:String(d.getFullYear()) }),
  h1:(d=new Date())=>({ start:new Date(d.getFullYear(),0,1), end:new Date(d.getFullYear(),5,30,23,59,59), label:'Jan-Jun '+d.getFullYear() })
};

function inRange(v, r){ if(!v) return false; const d=new Date(v); return d>=r.start && d<=r.end; }

function nextMonday0800(from=new Date()){
  const d=new Date(from); d.setHours(8,0,0,0);
  const dow=d.getDay(); // 0 Sun, 1 Mon
  let add=(1-dow+7)%7; if(add===0 && from>=d) add=7; if(add===0 && from<d) add=0;
  if(add===0) return d;
  const r=new Date(d.getTime()+add*DAY); return r;
}

const REPORTS = {
  /* A missing, impossible or future cycle date is unknown, not zero days.
     This calculation is descriptive only; it is not a clinical decision. */
  programmeDays(p,at=new Date().toISOString()){
    const start=CARE_RULES.cycleStart(p), end=CARE_RULES.programDate(at);
    if(!['active','extension','discharge_recommended','discharged'].includes(p?.status)||!start||!end||start>end)return null;
    if(p.status==='discharged'){
      const discharge=CARE_RULES.programDate(p.dischargedAt||p.discharge);
      if(!discharge||discharge<start)return null;
    }
    return CARE_RULES.days(p,at);
  },
  /* ---------- A. Patient-Days ---------- */
  patientDays(user, f={}){
    const ps = repo.patientList(user, f).filter(p=>['active','extension','discharge_recommended','discharged'].includes(p.status) || !p.status);
    const cutoff = f.cutoff? new Date(f.cutoff): new Date();
    const cutoffDay=CARE_RULES.programDate(cutoff);
    const rows = ps.map(p=>{
      const days = this.programmeDays(p,cutoff.toISOString());
      const lastVisit = DB.visitsFor(p.id).find(v=>CARE_RULES.programDate(v.date)&&CARE_RULES.programDate(v.date)<=cutoffDay&&CARE_RULES.recordCycle(v,p,DB.db)===CARE_RULES.cycleId(p));
      const openPdca = CARE_RULES.openReviewCount(p,DB.db);
      const milestone = days===null?null:days>=180?180:days>=120?120:days>=100?100:days>=60?60:0;
      return { p, days, milestone, lastVisit, openPdca,
        readiness: days===null?'Dates need verification':'Duration indicator only; clinical review determines next steps',
        owner: p.caregiverId };
    }).sort((a,b)=>a.days===null?(b.days===null?0:1):b.days===null?-1:b.days-a.days);
    const buckets = { m60:rows.filter(r=>r.days!==null&&r.days>=60).length, m100:rows.filter(r=>r.days!==null&&r.days>=100).length,
                      m120:rows.filter(r=>r.days!==null&&r.days>=120).length, m180:rows.filter(r=>r.days!==null&&r.days>=180).length,
                      unknown:rows.filter(r=>r.days===null).length };
    if(f.milestone) return {...{rows:rows.filter(r=>r.days!==null&&r.days>=+f.milestone), buckets}, period:{start:cutoff,end:cutoff}};
    return { rows, buckets, cutoff, period:{start:cutoff, end:cutoff} };
  },

  /* ---------- B/C/D. Patient Figures ---------- */
  patientFigures(user, f={}){
    /* Which counties this report may count. This has to resolve the same way the
       register does. It used the role's scope alone, which disagreed with
       RBAC.patientVisible in exactly one place that matters: the lead MCM holds
       a deliberate two-county clinical reach (leadMcmClinicalCounty, and
       repo.scope already honours it), but her role scope still says 'county'. So
       the report counted 1,678 Kisumu patients while the register she was
       reading listed 3,363 across both counties, and the assistant printed both
       numbers in one sentence and blamed the gap on "a date outside the period".
       A person reconciling those two figures has been told, wrongly, that her
       own data is inconsistent. */
    const leadMcmTwoCounty = (() => {
      try { return typeof leadMcmClinicalCounty==='function'
        && COUNTIES.every(c => !leadMcmClinicalCounty(user, c.id)); } catch (_e) { return false; }
    })();
    const countyId = (f.countyId && f.countyId!=='all') ? f.countyId
      : ((roleObj(user.roleId)?.scope?.geo==='global'||roleObj(user.roleId)?.scope?.crossCounty
          || (typeof isGlobal==='function'&&isGlobal(user))
          || (typeof leadMcmClinicalCounty==='function' && COUNTIES.some(c=>leadMcmClinicalCounty(user,c.id))))
        ? null : user.countyId);
    const period = f.period || PERIOD.week(new Date());
    const cutoff = period.end;
    const all = repo.patientList(user, {countyId: countyId||undefined});
    const idset = new Set(all.map(p=>p.id));
    // Count support-cycle events, not the latest mutable patient status. A
    // repeat enrollment must not erase last year's discharge / caseload or
    // count a paper verification as a separate office enrollment.
    const recordedCycles=new Map();
    for(const c of DB.db.careCycles||[]){if(!recordedCycles.has(c.patientId))recordedCycles.set(c.patientId,[]);recordedCycles.get(c.patientId).push(c);}
    /* A record that has not been enrolled is not a support cycle. The
       demonstration register writes an enrolment date onto every record it
       creates, including the assessment pipeline, so a cycle start taken from
       that field alone pulls people who have not been enrolled into the active
       caseload. Eighteen of them were being counted as active beneficiaries,
       which inflated the county figure and made it disagree with the register
       by exactly the number of people still being assessed. */
    const notYetEnrolled = p => CARE_STATUS.pipeline(p&&p.status);
    const cycles=all.flatMap(p=>{
      const rows=[...(recordedCycles.get(p.id)||[])];
      if(!notYetEnrolled(p)&&CARE_RULES.supported(p)&&CARE_RULES.cycleStart(p)&&!rows.some(c=>c.id===CARE_RULES.cycleId(p)))rows.push({id:CARE_RULES.cycleId(p),startedAt:CARE_RULES.cycleStart(p),dischargedAt:p.dischargedAt||p.discharge||'',legacy:true});
      return rows.filter(c=>CARE_RULES.programDate(c.startedAt)).map(c=>({...p,
        household:c.snapshot?.household||p.household,master:c.snapshot?.master||p.master,
        careCycleId:c.id,cycleStartedAt:CARE_RULES.programDate(c.startedAt),enrolDate:CARE_RULES.programDate(c.startedAt),
        discharge:CARE_RULES.programDate(c.dischargedAt),cohortSource:c}));
    });
    const dayIn=(value,range)=>{const d=CARE_RULES.programDate(value);return !!d&&d>=CARE_RULES.programDate(range.start)&&d<=CARE_RULES.programDate(range.end);};
    const activeAt = d => {const day=CARE_RULES.programDate(d);return cycles.filter(p=>p.cycleStartedAt<=day&&(!p.discharge||p.discharge>day));};
    const active = activeAt(cutoff);
    const opening = activeAt(CARE_RULES.addDays(CARE_RULES.programDate(period.start),-1));
    const enrolledPeriod = cycles.filter(p=>dayIn(p.enrolDate,period));
    const dischargedPeriod = cycles.filter(p=>dayIn(p.discharge,period));
    const firstCycles=new Map(),patientsById=new Map(all.map(p=>[p.id,p]));
    for(const c of cycles)if(!firstCycles.has(c.id)||c.cycleStartedAt<firstCycles.get(c.id).cycleStartedAt)firstCycles.set(c.id,c);
    const newAssessed = all.filter(p=>{
      const first=firstCycles.get(p.id);
      return dayIn(first?.cohortSource.snapshot?.assessmentDate||first?.cycleStartedAt||p.assessmentDate||p.intake,period);
    }).concat((DB.db.careReferrals||[]).filter(r=>idset.has(r.patientId)&&dayIn(r.evaluatedAt,period)).map(r=>({...patientsById.get(r.patientId),assessmentId:r.id,assessmentDate:r.evaluatedAt})));
    const approved = all.filter(p=>dayIn(p.verifiedAt, period));
    const dischargedWeek = cycles.filter(p=>dayIn(p.discharge,period));
    // Month-to-date ends at this report's cut-off, not the end of the month.
    const cutoffCivil = CARE_RULES.programDate(cutoff);
    const monthStart = cutoffCivil.slice(0,7)+'-01';
    const dischargedMonth = cycles.filter(p=>p.discharge && p.discharge>=monthStart && p.discharge<=cutoffCivil);
    const notFound = DB.db.visits.filter(v=>idset.has(v.patientId) && v.outcome==='not_found' && inRange(v.date, period));
    const openConcerns = DB.db.concerns.filter(c=>idset.has(c.patientId)&&c.status==='open');
    const cutoffDay=CARE_RULES.programDate(cutoff);
    const overdue = active.filter(p=>{
      const lv = DB.visitsFor(p.id).find(v=>CARE_RULES.programDate(v.date)&&CARE_RULES.programDate(v.date)<=cutoffDay&&CARE_RULES.recordCycle(v,p,DB.db)===CARE_RULES.cycleId(p));
      return !lv || daysBetween(lv.date,cutoff)>21;
    });
    const followup = new Set([...openConcerns.map(c=>c.patientId), ...overdue.map(p=>p.id)]);
    const support = {};
    SUPPORT_ITEMS.forEach(i=>support[i]=0);
    DB.db.supportIssues.filter(s=>idset.has(s.patientId)&&inRange(s.date,period)).forEach(s=>{ support[s.item]=(support[s.item]||0)+1; });
    const hosp = DB.db.requests.filter(r=>idset.has(r.patientId)&&(!countyId||r.countyId===countyId));
    const childSupportCoverage=[...new Map(active.map(p=>[p.id,p])).values()].reduce((a,p)=>{
      const raw=p.household?.orphansSupported;
      if((typeof raw!=='number' && typeof raw!=='string') || String(raw).trim()==='') { a.unknown++; return a; }
      const n=Number(raw);
      if(!Number.isSafeInteger(n)||n<0||!Number.isSafeInteger(a.total+n)){a.unknown++;return a;}
      a.total+=n;a.recorded++;return a;
    },{total:0,recorded:0,unknown:0});
    const orphans=childSupportCoverage.total;

    const areas = countyId
      ? (COUNTIES.find(c=>c.id===countyId)?.areas)||[]
      : COUNTIES.flatMap(c=>c.areas.map(a=>({...a,countyId:c.id})));
    const byArea = areas.map(a=>{
      const ps = all.filter(p=>p.areaId===a.id);
      const act = active.filter(p=>p.areaId===a.id);
      /* Same small-number rule as the weekly and executive reports: an area
         row must not print a count that describes the people in it. */
      const cells = {
        active: donorSuppress(act.length),
        newEnrol: donorSuppress(enrolledPeriod.filter(p=>p.areaId===a.id).length),
        discharged: donorSuppress(dischargedPeriod.filter(p=>p.areaId===a.id).length),
        followup: donorSuppress([...followup].filter(id=>ps.some(p=>p.id===id)).length),
        requests: donorSuppress(DB.db.requests.filter(r=>r.areaId===a.id).length),
      };
      const val = (c) => (c.suppressed ? null : c.value);
      return { area:a, active:val(cells.active), newEnrol:val(cells.newEnrol),
        discharged:val(cells.discharged),
        followup:val(cells.followup),
        requests:val(cells.requests), cells,
        withheld: Object.entries(cells).filter(([,c])=>c.suppressed).map(([k])=>k) };
    });

    const closingCalc = opening.length + enrolledPeriod.length - dischargedPeriod.length;

    /* The area rows partition the programme totals. If a row withholds a
       number, publishing the total beside it hands it straight back by
       subtraction: 1574 in scope minus 1573 visible rows is the one person the
       rule just hid. Where that is true the matching total is withheld too,
       and the report says which figures this affects rather than printing a
       blank the reader will read as zero. */
    const areaCells = byArea.reduce((acc, a) => { (a.withheld||[]).forEach(k => { acc[k] = true; }); return acc; }, {});

    return {
      countyId, period, cutoff, active, opening, enrolledPeriod, dischargedPeriod, newAssessed, approved,
      dischargedWeek, dischargedMonth, notFound, followup:[...followup], overdue, openConcerns,
      support, hosp, orphans, childSupportCoverage, byArea, closingCalc, areaCells,
      totalWithheld: {
        active: !!areaCells.active,
        newEnrol: !!areaCells.newEnrol,
        discharged: !!areaCells.discharged,
        followup: !!areaCells.followup,
        requests: !!areaCells.requests
      },
      indicators: INDICATORS
    };
  },

  /* ---------- E. Targets ---------- */
  targetsFor(countyId, indicator, periodKey){
    const rows = DB.db.targets.filter(t=>t.countyId===countyId && t.indicator===indicator && (t.period===periodKey||t.period==='2026-H1'));
    const latest = rows.sort((a,b)=>b.version-a.version||new Date(b.setAt)-new Date(a.setAt));
    return latest[0]||null;
  },

  /* ---------- F. Expenditure ---------- */
  expenditure(user, f={}){
    const role = roleObj(user.roleId)||{scope:{}};
    const countyId = f.countyId && f.countyId!=='all' ? f.countyId
      : ((role.scope||{}).geo==='global'||(role.scope||{}).crossCounty ? null : user.countyId);
    const period = f.period || PERIOD.month(new Date());
    const tx = repo.transactions(user).filter(t=>inRange(t.date,period) && (!countyId||t.countyId===countyId));
    const budgets = repo.budget(user, countyId||undefined);

    const rows = BUDGET_CATEGORIES.map(cat=>{
      const budget = budgets.filter(b=>b.line===cat.id).reduce((n,b)=>n+b.amount,0);
      const cTx = tx.filter(t=>t.budgetLine===cat.id);
      const paid = cTx.filter(t=>['paid','reconciled'].includes(t.status)).reduce((n,t)=>n+t.amount,0);
      const reconciled = cTx.filter(t=>t.status==='reconciled').reduce((n,t)=>n+t.amount,0);
      const committed = cTx.filter(t=>t.status==='committed').reduce((n,t)=>n+t.amount,0);
      const missingReceipt = cTx.filter(t=>!t.receipt).length;
      return { cat, budget, paid, reconciled, committed, remaining: budget-paid-committed,
        usedPct: budget? Math.round(((paid+committed)/budget)*100):0,
        count: cTx.length, missingReceipt };
    });
    const tot = rows.reduce((a,r)=>({budget:a.budget+r.budget,paid:a.paid+r.paid,reconciled:a.reconciled+r.reconciled,
      committed:a.committed+r.committed,remaining:a.remaining+r.remaining}),{budget:0,paid:0,reconciled:0,committed:0,remaining:0});
    const daysElapsed = Math.max(1,new Date().getDate());
    const daysInMonth = new Date(period.end.getFullYear(), period.end.getMonth()+1,0).getDate();
    const projected = Math.round((tot.paid+tot.committed)/daysElapsed*daysInMonth);
    const flags = [];
    tx.forEach(t=>{
      if(!t.receipt) flags.push({level:'warn', text:`Missing receipt - ${t.no} (${money(t.amount)}, ${t.payee})`});
      if(!t.requestId && t.status!=='reconciled') flags.push({level:'info', text:`Payment without linked hospital request - ${t.no}`});
      if(t.amount>20000) flags.push({level:'crit', text:`Amount above routine limit - ${t.no}: ${money(t.amount)}`});
    });
    const refs={}; tx.forEach(t=>{ if(t.ref){ (refs[t.ref]=refs[t.ref]||[]).push(t.no); } });
    Object.entries(refs).forEach(([ref,nos])=>{ if(nos.length>1) flags.push({level:'crit', text:`Duplicate transaction reference ${ref} used by ${nos.join(', ')}`}); });

    return { countyId, period, rows, tot, projected, flags, tx, daysElapsed, daysInMonth };
  },

  /* ---------- G. Master Referral Document ---------- */
  masterReferral(user, f={}){
    if(!RBAC.can(user,'report.referral').ok) return null;
    const all = repo.patientList(user, {countyId: f.countyId&&f.countyId!=='all'? f.countyId: undefined});
    const rows = all.filter(p=>p.referralEntityId).map(p=>{
      const e = DB.db.referralEntities.find(x=>x.id===p.referralEntityId)||{name:'Unregistered', status:'pending', type:'-'};
      return { p, entity:e, recognised: e.status==='verified' };
    });
    const entities = DB.db.referralEntities.map(e=>({ e, count: rows.filter(r=>r.entity.id===e.id).length }));
    return { rows, entities, unverified: rows.filter(r=>!r.recognised) };
  },

  /* ---------- G2. Weekly planning indicators ----------
     The CareLink Usage Trial Report (§7) asks for one weekly page a Monday
     planning meeting can read: patients in programme, discharges, children
     rescued, the deceased, orphaned children, food bags by type and by bag
     number, recorded decisions, patients not found at home, inpatient and
     outpatient activity, mattress/blanket/Bible/hygiene/net issues, and weights.
     Source records and their provenance are not automatically verified; a
     request or bag label alone is not proof of an episode or an issue. */
  weeklyIndicators(user, f={}){
    const period = f.period || (f.date ? PERIOD.workWeek(f.date) : PERIOD.lastCompletedWorkWeek());
    const within = value => {
      if(!period.civilStart || !period.civilEnd) return inRange(value,period);
      const day=CARE_RULES.programDate(value);
      return !!day && day>=period.civilStart && day<=period.civilEnd;
    };
    const role = roleObj(user.roleId) || { scope:{} };
    const scope = role.scope || {};
    const global = scope.geo === 'global' || !!scope.crossCounty;
    const countyId = global ? (f.countyId && f.countyId !== 'all' ? f.countyId : null)
                            : (f.countyId && f.countyId !== 'all' ? f.countyId : (user.countyId || null));
    const all = repo.patientList(user, { countyId: countyId || undefined });
    const idset = new Set(all.map(p=>p.id));
    const visitIn = v => v && within(v.date);

    const inProgrammeStatus = ['active','extension','discharge_recommended'];
    const inProgramme = all.filter(p=>inProgrammeStatus.includes(p.status));
    const dischargedInPeriod = all.filter(p=>p.status==='discharged' && within(p.discharge||p.dischargedAt));
    const deceased = all.filter(p=>p.status==='deceased' || (p.master && p.master.deceasedMonth));

    /* Legacy labels are reported as unverified source fields, not outcomes or
       proof of causation. Unknown, malformed and negative values are counted
       separately rather than silently converted to a recorded zero. */
    const caring = [...inProgramme, ...dischargedInPeriod];
    const fieldTotal = get => caring.reduce((a,p)=>{
      const raw=get(p);
      if((typeof raw!=='number' && typeof raw!=='string') || String(raw).trim()==='') { a.unknown++; return a; }
      const n=Number(raw);
      if(!Number.isSafeInteger(n)||n<0 || !Number.isSafeInteger(a.total+n)){ a.unknown++; return a; }
      a.total+=n;a.recorded++;return a;
    },{total:0,recorded:0,unknown:0});
    const childClaims=fieldTotal(p=>{
      const master=p.master?.orphansPrevented;
      return master==null||master===''?p.household?.orphansPrevented:master;
    });
    const orphanEvents=fieldTotal(p=>p.master?.becameOrphans);
    const supportClaims=fieldTotal(p=>p.household?.orphansSupported);
    const childrenRescued=childClaims.total, becameOrphans=orphanEvents.total, orphanedChildren=supportClaims.total;

    /* ---- visits in the period ---- */
    const visitsInPeriod = (DB.db.visits||[]).filter(v=>idset.has(v.patientId) && visitIn(v));
    const weightsTaken = visitsInPeriod.filter(v=>Number(v.weight)>0).length;
    const notFoundAtHome = visitsInPeriod.filter(v=>v.outcome==='not_found').length;
    const visitsSeen = visitsInPeriod.filter(v=>v.outcome==='seen').length;

    /* ---- food bag labels on visit records ----
       A legacy label is not proof of a physical issue, household type, recipe,
       current weekly alternation or budget reconciliation. */
    const byCode = { BG1:0, BG2:0, SPB:0 };
    visitsInPeriod.forEach(v=>{ if(v.foodBag && byCode[v.foodBag]!==undefined) byCode[v.foodBag]++; });
    const supportToday = { Foodbag:0, Bible:0, 'Mosquito net':0, Mattress:0, Blanket:0, 'Special bag':0, 'Hygiene kit':0 };
    (DB.db.supportIssues||[]).filter(s=>idset.has(s.patientId) && within(s.date))
      .forEach(s=>{ if(supportToday[s.item]!==undefined) supportToday[s.item]++; });
    const assignedInRegister = all.reduce((n,p)=>{ const b=(p.master||{}).bags||{}; return n + Number(b.BG1||0)+Number(b.BG2||0)+Number(b.SPB||0); }, 0);
    const foodBags = {
      byType: { normal: null, family: null, couple: null, special: null },
      byBag1: byCode.BG1, byBag2: byCode.BG2, special: byCode.SPB,
      total: null,
      hygienePacks: supportToday['Hygiene kit'],
      assignedInRegister,
      coupleNote: 'Visit bag labels do not establish household type, actual issuance or a reconciled total. Review the source records.',
      source: 'Unverified legacy bag labels (BG1, BG2, SPB) on visit records in this period'
    };

    /* ---- recorded decisions ----
       A decision is a record a person wrote. Only the ministry and leadership
       roles that hold patient.ministry.view may read the count.
       The blank count is NOT handed to everyone else as an audit figure: it was
       published beside the programme total, so anyone who could read both could
       subtract and recover the restricted count exactly (the C4/C6 defect class,
       on a different report). A reader without the capability gets a band, which
       tells them the field is sparse or complete without naming the number. */
    const maySeeFaith = RBAC.has(user,'patient.ministry.view');
    const recordedFaith = inProgramme.filter(p=>String(p.faithRecord||'').toLowerCase()==='reported').length;
    const faithNotRecorded = inProgramme.length - recordedFaith;
    /* The band states its own reason where it is printed: a reader who sees
       "Fewer than 5" with no explanation supplies their own, usually "none".
       The explanation travels as text rather than markup because the cell
       escapes what it is given - a span here would print as source. */
    const faithBand = !faithNotRecorded ? 'None'
      : faithNotRecorded < 5 ? 'Fewer than 5'
      : faithNotRecorded < 10 ? '5 to 9' : '10 or more';
    const faithBandReason = faithNotRecorded > 0 && faithNotRecorded < 5
      ? 'Counts of one to four people are withheld as a band, not a number. A withheld figure is not zero.' : '';

    /* ---- hospital activity in the period ---- */
    const hosp = (DB.db.requests||[]).filter(r=>idset.has(r.patientId) && (!countyId || r.countyId===countyId));
    const hospInPeriod = hosp.filter(r=>within(r.submittedAt||r.createdAt) || within(r.serviceCompletedAt));
    // A request label, completion or clinical report is not a verified
    // admission/discharge episode or a confirmed outpatient encounter.
    const inpatient = null;
    const outpatient = null;

    /* ---- ministry areas, split into villages and slums ----
       The classification is the register's own `cls` attribute on each area
       (urban is the slum-based category); an area's category can be changed in
       Org Config without touching a report. */
    const scopedAreaIds = (scope.geo === 'areas' && Array.isArray(user.areaIds) && user.areaIds.length)
      ? new Set(user.areaIds) : null;
    let areas = countyId ? ((COUNTIES.find(c=>c.id===countyId)||{}).areas||[])
      : COUNTIES.flatMap(c=>c.areas.map(a=>({...a, countyId:c.id})));
    if(scopedAreaIds) areas = areas.filter(a=>scopedAreaIds.has(a.id));
    const byArea = areas.map(a=>{
      const ps = all.filter(p=>p.areaId===a.id);
      const act = inProgramme.filter(p=>p.areaId===a.id);
      const vs = visitsInPeriod.filter(v=>v.areaId===a.id);
      /* Small-cell suppression on the Monday leadership page. The area table
         printed raw counts, so an area holding one patient printed "1" beside
         neighbours holding hundreds — an identifiable person in a document a
         planning meeting reads. Every count here goes through the shared gate,
         and the withheld ones carry a band with their reason rather than a
         blank that reads as zero. */
      const cells = {
        patients: donorSuppress(ps.length),
        inProgramme: donorSuppress(act.length),
        discharged: donorSuppress(ps.filter(p=>p.status==='discharged' && within(p.discharge||p.dischargedAt)).length),
        visits: donorSuppress(vs.length),
        notFound: donorSuppress(vs.filter(v=>v.outcome==='not_found').length),
        weights: donorSuppress(vs.filter(v=>Number(v.weight)>0).length),
      };
      const val = (c) => (c.suppressed ? null : c.value);
      return { area:a, countyId:a.countyId || countyId, kind: a.cls==='urban' ? 'slum' : 'village',
        patients: val(cells.patients), inProgramme: val(cells.inProgramme),
        discharged: val(cells.discharged),
        visits: val(cells.visits), notFound: val(cells.notFound),
        weights: val(cells.weights),
        cells,
        withheld: Object.entries(cells).filter(([,c])=>c.suppressed).map(([k])=>k) };
    });
    const byKind = { village:{ label:'Village-based', total:0, areas:0 }, slum:{ label:'Slum-based (urban)', total:0, areas:0 } };
    byArea.forEach(a=>{ byKind[a.kind].total += (a.patients||0); if((a.withheld||[]).includes('patients')) byKind[a.kind].withheld = true; byKind[a.kind].areas++; });
    /* The area rows partition the programme figure: if any row withholds its
       patient count, the published total minus the visible rows is that count.
       Withhold the total and say so. */
    const programmeWithheld = byArea.some(a=>(a.withheld||[]).includes('patients'));

    /* The recorded-decision count and the blank count are the two halves of the
       in-programme population: printed exactly, either one is the other
       subtracted from it. An authorised reader keeps both and loses the
       population figure - which no band can replace, because the halves are a
       partition and a band would be arithmetic they could undo. A reader
       without the capability is already given neither half (see faithBand). */
    const faithSplitPublished = maySeeFaith;

    return {
      period, countyId,
      scope:{ countyId: countyId || 'all', areas: byArea.length, global },
      basis: 'Based on available register records; sources and operational figures require verification. Unavailable figures are not zero.',
      inProgramme: (programmeWithheld || faithSplitPublished) ? null : inProgramme.length,
      inProgrammeWithheld: programmeWithheld || faithSplitPublished,
      inProgrammeReason: programmeWithheld
        ? 'Withheld because a ministry area in this report shows its patient count as a band. The area rows partition this figure, so publishing it would let the hidden area count be recovered by subtraction. It is not zero.'
        : faithSplitPublished
          ? 'Withheld because the recorded-decision count and the blank count are both printed below, and they add up to this figure. Publishing the population beside both halves would not add a single figure to the page, but the rule does not depend on which side a reader starts from.'
          : '',
      dischargedInPeriod: dischargedInPeriod.length,
      childrenRescued, becameOrphans, orphanedChildren,
      childFieldCoverage:{childrenRescued:childClaims,becameOrphans:orphanEvents,orphanedChildren:supportClaims},
      deceased: deceased.length,
      foodBags,
      savedInChrist: maySeeFaith ? recordedFaith : null,
      faithNotRecorded: maySeeFaith ? faithNotRecorded : null,
      faithBand,
      faithBandReason,
      faithRestricted: !maySeeFaith,
      notFoundAtHome, visitsSeen, visitsRecorded: visitsInPeriod.length,
      inpatient, outpatient, hospitalRequests: hospInPeriod.length,
      mattresses: supportToday['Mattress'], blankets: supportToday['Blanket'],
      bibles: supportToday['Bible'], hygienePackages: supportToday['Hygiene kit'],
      mosquitoNets: supportToday['Mosquito net'],
      foodbags: supportToday['Foodbag'], specialBags: supportToday['Special bag'],
      weightsTaken,
      byArea, byKind,
      /* True only when the area rows themselves forced the programme figure to
         be withheld; the printer must not claim a band was the cause when it
         was the two published halves. */
      programmeWithheldByAreas: programmeWithheld
    };
  },

  /* ---------- H. Data quality ---------- */
  dataQuality(user){
    const ps = repo.patientList(user);
    const issues = [];
    const seen = {};
    /* The register may be enumerated by an account that cannot identify it, and
       this report is built from the enumeration list. It printed a CareLink code
       on every finding, so a finance officer received thirty-six codes - one per
       patient - while every screen in the estate withheld the same names. A
       quality finding only names a record the reader can act on. Leak 41b. */
    const label = p => donorMayNamePatient(user, p) ? p.code : 'A record outside your authority';
    ps.forEach(p=>{
      if(!p.phone) issues.push({level:'warn', text:`${label(p)} - no contact number`});
      if(!p.intake) issues.push({level:'crit', text:`${label(p)} - missing intake date`});
      if(p.intake && p.discharge && new Date(p.discharge)<new Date(p.intake)) issues.push({level:'crit', text:`${label(p)} - discharge precedes intake`});
      if(p.docsVerified!==true) issues.push({level:'info', text:`${label(p)} - no recorded source-document verification attestation`});
      if(p.ccc){ if(seen[p.ccc]) issues.push({level:'crit', text:`Duplicate CCC number ${p.ccc} - ${seen[p.ccc]} and ${label(p)}`}); else seen[p.ccc]=label(p); }
    });
    DB.db.requests.filter(r=>ps.some(p=>p.id===r.patientId))
      .forEach(r=>{ if(['completed','reconciled'].includes(r.status) && !r.clinicalReport) issues.push({level:'warn', text:`${r.no} - service recorded without clinical report`}); });
    /* Financial findings are only produced for roles that may see financial records,
       and only for the county they are entitled to inspect. */
    if(RBAC.has(user,'finance.view')||RBAC.has(user,'audit.view')){
      const role=roleObj(user.roleId)||{scope:{}}; const global=(role.scope||{}).geo==='global'||(role.scope||{}).crossCounty;
      DB.db.transactions.filter(t=>global||t.countyId===user.countyId)
        .forEach(t=>{ if(t.receipt!==true) issues.push({level:'warn', text:`${t.no||t.id} - no recorded receipt attestation; evidence requires independent review`}); });
    }
    return issues;
  },

  /* ---------- Executive ---------- */
  executive(user){
    const counties = COUNTIES.map(c=>{
      const st = { county:c, patients:0, active:0, discharged:0, requests:0, spend:0, budget:0 };
      try{
        const ps = repo.patientList(user,{countyId:c.id});
        /* Every count on this row goes through the same gate as the donor report
           and the public pages. Before this, a county office holding a single
           patient printed "1" beside a large neighbouring district — a count of
           one person, in a leadership report, with no suppression note anywhere
           in the document. Suppression that exists on three surfaces and not on
           the fourth is not a policy; it is a habit.

           "Active" comes from CARE_STATUS.inCare, the single definition every
           other surface uses. Main replaced a hard-coded ['active','extension']
           list here because it had drifted; the merge keeps that definition and
           keeps the gate around it, because the two changes answer different
           questions - which patients count as in care, and whether a number that
           low may be printed at all. */
        const gate = (n) => donorSuppress(Number(n));
        const cell = (n) => { const g = gate(n); st.suppressed = st.suppressed || g.suppressed; g.suppressed ? st.anySuppressed = true : null; return g; };
        const patientsCell = cell(ps.length);
        const activeCell = cell(ps.filter(p=>CARE_STATUS.inCare(p.status)).length);
        const dischargedCell = cell(ps.filter(p=>p.status==='discharged').length);
        const requestsCell = cell(DB.db.requests.filter(r=>r.countyId===c.id).length);
        st.patients=patientsCell.value; st.active=activeCell.value;
        st.discharged=dischargedCell.value; st.requests=requestsCell.value;
        st.cells = {
          patients: patientsCell, active: activeCell,
          discharged: dischargedCell, requests: requestsCell,
        };
        st.withheld = Object.entries(st.cells).filter(([,v])=>v.suppressed).map(([k])=>k);
        /* The spend figure is restricted to finance.view. It used to be
           computed for everyone and merely not printed, so the number was in
           the returned object for any reader who could open the report: the
           check sat in the interface, not in the data layer. It is now only
           ever computed for a reader who may read it. */
        if(RBAC.has(user,'finance.view')){ st.spend = DB.db.transactions.filter(t=>t.countyId===c.id&&['paid','reconciled'].includes(t.status)).reduce((n,t)=>n+t.amount,0); }
        else { st.spend = null; st.spendReadable = false; }
        st.budget = DB.db.budgets.filter(b=>b.countyId===c.id).reduce((n,b)=>n+b.amount,0);
      }catch(e){}
      return st;
    });
    return { counties, quality:this.dataQuality(user) };
  },

  /* ---------- Monday scheduler ---------- */
  mondayStatus(){
    const s = DB.db.settings.mondayReport;
    const last = s.lastRun? new Date(s.lastRun):null;
    return { enabled:s.enabled, lastRun:last, nextRun:nextMonday0800(new Date()), label:'Monday 08:00 EAT' };
  },
  mondayTick(){
    if(this.archivePaused())return null;
    // A hosted browser is an admitted user's scoped client, not a global
    // service account or scheduler. It may not fabricate a Chief/system run
    // or dirty Chief-owned settings on an ordinary caregiver session.
    if(typeof SYNC!=='undefined'&&(SYNC.sessionToken||SYNC.available()))return null;
    const s = DB.db.settings.mondayReport;
    if(!s.enabled) return null;
    const now = new Date();
    const lastMon0800 = (()=>{ const d=new Date(now); d.setHours(8,0,0,0); const dow=d.getDay();
      const back=(dow+6)%7; /* days since Monday */ d.setDate(d.getDate()-back); return d; })();
    const last = s.lastRun? new Date(s.lastRun):null;
    if(now>=lastMon0800 && (!last || last<lastMon0800)){
      const run=[];
      COUNTIES.forEach(c=>{
        ['patient_figures','patient_days','expenditure'].forEach(t=>{
          run.push(this.generate(t,{countyId:c.id,scheduled:true},{id:'system',name:'Scheduled automation',roleId:'chief'}));
        });
      });
      s.lastRun = todayISO();
      AUDIT.append({actor:'system',action:'report.scheduled',entity:'report',entityId:'monday',detail:`Monday 08:00 EAT report set generated (${run.length} reports)`});
      DB.save();
      return run;
    }
    return null;
  },

  /* ---------- Generation & archive ---------- */
  /* The list a report centre offers, with the capability each type needs. The
     archive and the report centre read the same map, so a report that can be
     generated can also be found again. */
  types(){
    return [
      { type:'weekly_indicators', title:REPORT_TITLES.weekly_indicators, caps:['report.patient_figures','report.patient_days','report.departmental','report.executive'], icon:'activity', desc:'The Monday planning page: patients in programme, bags by code, support issued, weights taken and ministry areas split into villages and slums.' },
      { type:'patient_figures', title:REPORT_TITLES.patient_figures, caps:['report.patient_figures'], icon:'file', desc:'Twenty defined indicators, caseload calculation, ministry-area breakdown and targets.' },
      { type:'patient_days', title:REPORT_TITLES.patient_days, caps:['report.patient_days'], icon:'clock', desc:'Days in programme with 60/100/120/180-day milestones and discharge readiness.' },
      { type:'expenditure', title:REPORT_TITLES.expenditure, caps:['report.expenditure'], icon:'wallet', desc:'Budget, committed, paid, reconciled and remaining - with evidence exceptions.' },
      { type:'referral', title:REPORT_TITLES.referral, caps:['report.referral'], icon:'link', desc:'Patients referred by recognised facilities, matched against the verified register.' },
      { type:'executive', title:REPORT_TITLES.executive, caps:['report.executive'], icon:'chart', desc:'County comparison, caseload, requests and data-integrity position.' },
      { type:'home_visits', title:REPORT_TITLES.home_visits, caps:['patient.list','visit.view'], icon:'activity', desc:'Visit outcomes, failed visits and caregiver activity for the week.' },
      { type:'hospital_ops', title:REPORT_TITLES.hospital_ops, caps:['hosp.request.review','hosp.visit.record','hosp.receipt.review'], icon:'hospital', desc:'Referral pipeline, transport facilitation and reconciliation position.' },
      { type:'quality', title:REPORT_TITLES.quality, caps:['audit.view'], icon:'alert', desc:'Duplicate identifiers, invalid dates, missing evidence and reconciliation gaps.' },
      { type:'donor', title:REPORT_TITLES.donor, caps:['report.patient_figures','report.executive'], icon:'heart', desc:'Aggregate programme reach, support delivered and resources, with no identifying detail.' },
      { type:'condition_summary', title:REPORT_TITLES.condition_summary, caps:['condition.aggregate','condition.sensitive'], icon:'clipboard', desc:'Recorded conditions by classification, with small-group suppression applied.' }
    ];
  },
  archivePaused(){
    return !!(DB.db?.meta?.reportArchiveUnavailable || (typeof SYNC!=='undefined' && (SYNC.sessionToken || SYNC.available())));
  },
  /* True when the report's sources hold nothing at all for this scope. It is the
     difference between "a measured zero" and "a form with nothing behind it",
     and the printed document says which one it is. */
  blankSource(user, countyId){
    try{
      const inScope = (row) => countyId==='all' || !countyId || !row.countyId || row.countyId===countyId;
      const patients = repo.patientList(user).filter(inScope);
      const visits = (DB.db.visits||[]).filter(inScope);
      const transactions = (DB.db.transactions||[]).filter(inScope);
      const requests = (DB.db.requests||[]).filter(inScope);
      return patients.length===0 && visits.length===0 && transactions.length===0 && requests.length===0;
    }catch(_e){ return false; }
  },
  generate(type, params, user){
    if(this.archivePaused())return null;
    if(type==='weekly_indicators'){
      const period=params.date ? PERIOD.workWeek(params.date) : PERIOD.lastCompletedWorkWeek();
      params=Object.assign({},params,{date:period.civilStart});
    }
    const existing = DB.db.reports.filter(r=>r.type===type && r.periodKey===periodKeyFor(type,params) && r.countyId===(params.countyId||'all'));
    const version = existing.length+1;
    const rec = {
      id:uid('r'), type, title:REPORT_TITLES[type]||titleCase(type),
      countyId: params.countyId||'all', periodKey: periodKeyFor(type,params),
      params, generatedAt: todayISO(), generatedBy: user.id, generatedByName: user.name||'Scheduled automation', generatedProvenance:reportProvenance(user),
      version, scheduled: !!params.scheduled, classification:'Internal organisational', checksum:null
    };
    rec.checksum = fnv1a(rec.id+rec.type+rec.periodKey+rec.generatedAt+version);
    /* The document itself is preserved at the moment it is issued, with a
       content hash over exactly the printed HTML. Re-issuing makes a new version
       and leaves this one untouched, so an archived report can be re-read as the
       document that was signed off rather than reconstructed from whatever the
       register says today. If the document is too large to keep, that is stated
       on the record rather than discovered later. */
    const blank = this.blankSource(user, rec.countyId);
    rec.blank = blank;
    try{
      const html = typeof buildReportDoc === 'function'
        ? buildReportDoc(type, {...params, countyId: rec.countyId}, user) : '';
      if(html && /class="report-doc"/.test(html)){
        if(html.length <= 512*1024){
          rec.snapshot = { html, bytes: html.length, sha256: sha256Hex(html), at: rec.generatedAt,
            version, generatedBy: rec.generatedBy, blank };
        } else {
          rec.snapshotUnavailable = 'The report document is larger than the 512 KB preserved-copy limit; no snapshot was stored.';
        }
      } else {
        rec.snapshotUnavailable = 'No printable document could be built for this report, so no snapshot was stored.';
      }
    }catch(e){
      rec.snapshotUnavailable = 'The report document could not be built at generation time, so no snapshot was stored.';
    }
    /* ---- certification: what stood when this document was issued ----

       Tracker item 1 asks to "complete global quality/export certification
       rules". What was missing was not a rule but the certification itself: a
       report could be generated and exported while a BLOCKING data-quality
       finding stood against records inside its own scope, and nothing on the
       document said so. Blocking findings already refused to be waived
       ("Blocking findings are corrected in the record, not waived"), so the
       repository had already decided they are not advisory; they simply never
       reached the export.

       This records the position rather than inventing a gate. The finding set is
       computed from the same scan the data-quality page shows, restricted to the
       report's own county, and frozen onto the report with the version it
       describes. A report carrying blocks is marked uncertified and says why, in
       the document and on the record.

       What is NOT decided here, because only the Foundation can decide it: whether
       any particular report type may be issued at all while a block stands, and
       which authority may certify an exception. Those are policy questions of the
       same kind as item 17's approved role list. Until they are answered, the
       document states its own status honestly and no report is silently
       presented as certified. */
    rec.certification = this.certification(user, rec);
    DB.db.reports.unshift(rec);
    if(!params.scheduled) AUDIT.append({actor:user.id,action:'report.generated',entity:'report',entityId:rec.id,
      detail:`${rec.title} · ${rec.periodKey} · v${version} · ${rec.certification.status}`});
    DB.save();
    return rec;
  },
  /* The quality position of a report's own scope, at the moment it is issued.

     Same scanner as the data-quality page (DQ6), so a finding cannot be blocking
     there and invisible here. Returns a plain record with no clinical text: the
     rule names and counts are enough to say what stood, and a report is not the
     place to copy patient findings into. */
  certification(user, rec){
    const scope = { countyId: rec.countyId && rec.countyId !== 'all' ? rec.countyId : null };
    let findings = [];
    try {
      findings = (typeof DQ6 !== 'undefined' && DQ6.scan) ? DQ6.scan(user) : [];
    } catch(_e) {
      return { status:'uncertified', checkedAt: todayISO(), reason:'The quality scan could not be run, so this report is not certified.',
        blocking:0, rules:[], countyId: rec.countyId };
    }
    const inScope = scope.countyId
      ? findings.filter(f => {
          const p = (DB.db.patients||[]).find(x => x && x.id === f.entityId);
          return !p || p.countyId === scope.countyId;
        })
      : findings;
    const blocks = inScope.filter(f => f && f.level === 'block');
    const rules = [...new Set(blocks.map(f => f.rule))].sort();
    return {
      status: blocks.length ? 'uncertified' : 'certified',
      checkedAt: todayISO(),
      countyId: rec.countyId,
      blocking: blocks.length,
      rules,
      reason: blocks.length
        ? `${blocks.length} blocking data-quality finding${blocks.length===1?'':'s'} stood in this report's scope when it was issued (${rules.join(', ')}). Blocking findings are corrected in the record, not certified around.`
        : 'No blocking data-quality finding stood in this report\u2019s scope when it was issued.',
    };
  },
  /* The preserved copy, only if it still matches the hash recorded with it. */
  preserved(rec){
    if(!rec || !rec.snapshot || typeof rec.snapshot.html!=='string' || typeof rec.snapshot.sha256!=='string')
      return { ok:false, code:'report_snapshot_absent', reason: rec && rec.snapshotUnavailable ? rec.snapshotUnavailable : 'No preserved copy is stored for this report.' };
    const digest = sha256Hex(rec.snapshot.html);
    if(digest !== rec.snapshot.sha256)
      return { ok:false, code:'report_snapshot_integrity_failed', reason:'The preserved copy no longer matches its recorded content hash.' };
    return { ok:true, html: rec.snapshot.html, sha256: digest, bytes: rec.snapshot.bytes||rec.snapshot.html.length,
      at: rec.snapshot.at, version: rec.snapshot.version, blank: !!rec.snapshot.blank };
  },
  archive(user, filter={}){
    if(this.archivePaused())return [];
    /* One source of truth for which capability a report needs. */
    const capByType = {};
    this.types().forEach(t=>{ capByType[t.type] = t.caps; });
    let rows = DB.db.reports.filter(r=>{
      const need = capByType[r.type]||['report.departmental'];
      return need.some(c=>RBAC.has(user,c));
    });
    const role=roleObj(user.roleId)||{scope:{}};
    if((role.scope||{}).geo!=='global'&&!(role.scope||{}).crossCounty) rows=rows.filter(r=>r.countyId==='all'||r.countyId===user.countyId);
    if(filter.type) rows=rows.filter(r=>r.type===filter.type);
    return rows;
  }
};

const REPORT_TITLES = {
  patient_days:'Patient-Days Report',
  patient_figures:'Patient Figures Report',
  expenditure:'Weekly / Monthly Expenditure Report',
  referral:'Master Referral Document',
  executive:'Executive Performance Summary',
  quality:'Data Quality & Integrity Report',
  home_visits:'Home Visit Report',
  hospital_ops:'Hospital Operations Report',
  donor:'Donor Programme Summary',
  condition_summary:'Condition Summary',
  weekly_indicators:'Weekly Planning Indicators'
};

/* Every issued report carries the period it actually covers. A weekly report
   that is filed under a bare month cannot be told apart from the previous
   week's issue, so the week is named by its ISO year and week number (2026-W47)
   and a month report by its month (2026-11). A generation date that differs
   from the issue date is therefore visible on the archive, not hidden in it. */
function periodKeyFor(type, p){
  const when = (p && (p.periodEnd || p.date)) ? new Date(p.periodEnd || p.date) : new Date();
  const monthKey = d => new Date(d).toISOString().slice(0,7);
  const weekKey = d => {
    const date = new Date(d);
    const iso = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    iso.setUTCDate(iso.getUTCDate() + 4 - (iso.getUTCDay() || 7));
    const yearStart = new Date(Date.UTC(iso.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((iso - yearStart) / 86400000) + 1) / 7);
    return `${iso.getUTCFullYear()}-W${String(week).padStart(2,'0')}`;
  };
  if(type==='weekly_indicators'){
    // Archive keys remain ISO-based until the organisation defines its custom
    // 52-week boundary rule. Preserve existing keys; never relabel history.
    const period=p&&p.date ? PERIOD.workWeek(p.date) : PERIOD.lastCompletedWorkWeek(when);
    return weekKey(new Date(period.civilStart+'T12:00:00Z'));
  }
  if(type==='patient_figures' || type==='patient_days' || type==='home_visits') return weekKey(when);
  if(type==='expenditure') return monthKey(when);
  if(type==='referral') return 'registry-'+monthKey(when);
  if(type==='executive' || type==='donor') return 'Q'+(Math.floor(new Date(when).getUTCMonth()/3)+1)+'-'+new Date(when).getUTCFullYear();
  return monthKey(when);
}

/* ---------------- CSV / download ---------------- */
function download(filename, content, mime='text/csv;charset=utf-8'){
  try{
    const blob = new Blob([content],{type:mime});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 4000);
    return true;
  }catch(e){ toast('Download blocked','The preview sandbox prevented the download. Open the file in a browser tab instead.','err'); return false; }
}
function toCSV(rows, cols){
  const head = cols.map(c=>`"${c.label}"`).join(',');
  const body = rows.map(r=>cols.map(c=>{ const v=typeof c.get==='function'?c.get(r):r[c.key];
    return `"${String(v??'').replace(/"/g,'""')}"`; }).join(',')).join('\n');
  return '\uFEFF'+head+'\n'+body;
}

/* Output provenance is distinct from clinical authorship or approval. */
function reportProvenance(user=AUTH.user){
  const role=user&&roleObj(user.roleId);
  const department=(typeof DEPARTMENTS!=='undefined'?DEPARTMENTS:[]).find(d=>d.id===(user?.departmentId||role?.dept));
  return {userId:user?.id||'',username:user?.username||'',name:user?.displayName||user?.name||'Not recorded',department:department?.name||'Department not recorded',at:new Date().toISOString()};
}
function reportProvenanceText(p=reportProvenance(),action='Generated'){
  return `${action} by: ${p.name}${p.username?' (@'+p.username+')':''} · Department: ${p.department} · ${fmtDateTime(p.at)}`;
}
function reportProvenanceHTML(p=reportProvenance(),action='Generated'){
  /* The visible time is Kenyan civil time; the exact instant stays in the
     machine-readable attribute so a copy can still be matched to a record. */
  return `<div class="report-provenance" data-report-provenance="${esc(action)}"><strong>${esc(action)} by:</strong> ${esc(p.name)}${p.username?' (@'+esc(p.username)+')':''}<br><strong>Department:</strong> ${esc(p.department)} · <time datetime="${esc(p.at)}">${esc(fmtDateTime(p.at))}</time></div>`;
}
