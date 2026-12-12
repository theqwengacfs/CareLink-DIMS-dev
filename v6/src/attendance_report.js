/* ============================================================
   attendance_report.js — W3 · hospital attendance report
   (batch 2, v6.11.12)

   The request asked for attendance split into inpatient and outpatient, by
   clinic type (MOPC / SOPC / POPC / GOPC / other), by patient, by ministry area
   and by period — and answered six specific questions from it.

   The hard part is not the arithmetic. It is that this database holds far more
   evidence of *referral* than of *attendance*, and the two are easy to
   conflate. The team's own gate document is explicit: "A referral is not
   evidence of attendance, admission or completed treatment." So every number
   below is derived from a record that a named person wrote after the visit, and
   each figure carries the record it came from:

     outpatient attendance  a hospital request with a clinical report written
                            after the visit by the focal person or clinician.
                            NOT a status of approved/assigned, and NOT a date
                            that has merely passed.
     inpatient              a foundation-supported admission confirmed by the
                            medical case manager (`programAdmissions` with a
                            confirmer). Ward admissions outside that register
                            are not in this database and are reported as absent,
                            not as zero.
     cost                   the amount recorded against the attendance. Where it
                            is an estimate rather than a settled cost, it says so.

   Anything this module cannot evidence is shown as a coverage gap with the
   count, never filled with a plausible number.
   ============================================================ */

const ATTENDANCE_REPORT = {
  /* Which requests count as an outpatient attendance, and why. */
  OUTPATIENT_MARKER: 'clinicalReport',

  isAttended(r){
    return !!(r && typeof r.clinicalReport==='string' && r.clinicalReport.trim().length>0);
  },

  /* Requests that reached a served state but carry no visit note. Reported as a
     coverage gap — a reader must be able to see how much is missing. */
  servedWithoutNote(user){
    return repo.requests(user).filter(r=>['completed','reconciled','closed'].includes(r.status) && !this.isAttended(r));
  },

  /* ---------- evidence rows ---------------------------------------- */
  /* One row per attended event in scope. `date` is the best recorded date of
     the visit itself, falling back to the request date only with a flag. */
  rows(user, opts={}){
    const from=opts.from?new Date(opts.from):null;
    const to=opts.to?new Date(opts.to):null;
    const inWindow=v=>{ if(!v) return true; const d=new Date(v); if(Number.isNaN(d.getTime())) return true;
      return (!from||d>=from)&&(!to||d<=to); };

    const out=[];
    for(const r of repo.requests(user)){
      if(!this.isAttended(r)) continue;
      const when=r.visitAt||r.completedAt||r.reconciledAt||r.preferredDate||r.createdAt||r.submittedAt;
      const p=(DB.db.patients||[]).find(x=>x.id===r.patientId);
      const appt=(typeof CLINIC_APPT!=='undefined') ? CLINIC_APPT.bookingFor(r) : null;
      const clinic=appt?appt.clinic:'';
      out.push({
        kind:'outpatient', requestId:r.id, patientId:r.patientId,
        patientName:p?p.name:'', sex:(p&&p.sex)||'', areaId:(p&&p.areaId)||r.areaId||'',
        countyId:r.countyId, date:this.civil(when), dateIsVisitDate:!!(r.visitAt||r.completedAt||r.reconciledAt),
        clinic, clinicLabel:clinic?(typeof CLINIC_APPT!=='undefined'?CLINIC_APPT.short(clinic):clinic):'Other / not recorded',
        facility:r.facility||r.hospital||'',
        cost:Number(r.finalCost!=null?r.finalCost:r.estimatedCost)||0,
        costIsFinal:r.finalCost!=null,
        source:'Hospital request with a clinical report'
      });
    }

    for(const a of (DB.db.programAdmissions||[])){
      if(!a || !a.confirmedBy || !a.admittedAt) continue;
      const p=(DB.db.patients||[]).find(x=>x.id===a.patientId);
      if(!p) continue;
      /* Scope: an admission is visible only where its patient is visible. */
      if(!repo.patientList(user).some(x=>x.id===p.id)) continue;
      if(!inWindow(a.admittedAt)) continue;
      const nights=a.dischargedAt?Math.max(0,Math.round((new Date(a.dischargedAt)-new Date(a.admittedAt))/86400000)):null;
      out.push({
        kind:'inpatient', requestId:'', patientId:a.patientId, patientName:p.name,
        sex:p.sex||'', areaId:p.areaId||'', countyId:p.countyId,
        date:this.civil(a.admittedAt), dateIsVisitDate:true,
        clinic:'', clinicLabel:'Admission (foundation-supported)',
        facility:a.facility||'', cost:Number(a.cost)||0, costIsFinal:false,
        nights, stillAdmitted:!a.dischargedAt,
        source:'Case-manager-confirmed admission'
      });
    }
    return out.filter(x=>inWindow(x.date));
  },

  civil(v){
    if(!v) return '';
    if(typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    const d=new Date(v); if(Number.isNaN(d.getTime())) return '';
    const p=n=>String(n).padStart(2,'0');
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
  },

  /* ---------- the six questions ------------------------------------ */
  /* `anchor` is any date; windows are computed around it so the report is
     reproducible in a test rather than drifting with the clock. */
  summary(user, anchor){
    const base=anchor?new Date(anchor):new Date();
    const year=base.getFullYear();
    const start=new Date(year,0,1), mid=new Date(year,5,30,23,59,59), end=new Date(year,11,31,23,59,59);
    const q=Math.floor(base.getMonth()/3);
    const qStart=new Date(year,q*3,1), qEnd=new Date(year,q*3+3,0,23,59,59);
    const h1=new Date(year,0,1), h1End=new Date(year,5,30,23,59,59);

    /* The rolling 12 months is the honest denominator for "average per week":
       dividing a half-year by 52 would understate every week. */
    const rollStart=new Date(base.getTime()-365*86400000);
    const rolling=this.rows(user,{from:rollStart,to:base});
    const yearRows=this.rows(user,{from:start,to:end});
    const qRows=this.rows(user,{from:qStart,to:qEnd});
    const h1Rows=this.rows(user,{from:h1,to:h1End});

    const out=yearRows.filter(x=>x.kind==='outpatient');
    const inp=yearRows.filter(x=>x.kind==='inpatient');

    /* Q1 — sex split. Unknown sex is its own line, never folded into a guess. */
    const sexOf=rows=>{
      const t={F:0,M:0,'':0};
      rows.forEach(x=>{ const s=String(x.sex||'').toUpperCase(); if(s==='F'||s==='M') t[s]++; else t['']++; });
      return t;
    };

    /* Q2 — busiest ministry area, on attended events, with the runner-up so a
       reader can see the margin rather than a bare superlative. */
    const byArea=new Map();
    for(const x of yearRows){
      const k=x.areaId||'(area not recorded)';
      const a=byArea.get(k)||{ areaId:k, total:0, outpatient:0, inpatient:0, patients:new Set(), cost:0 };
      a.total++; a[x.kind]++; a.patients.add(x.patientId); a.cost+=x.cost;
      byArea.set(k,a);
    }
    const areas=[...byArea.values()].map(a=>({ ...a, patients:a.patients.size }))
      .sort((p,q)=>q.total-p.total || q.patients-p.patients || String(p.areaId).localeCompare(String(q.areaId)));

    /* Q5 — average caseload per area. Denominator is the number of ministry
       areas that actually hold patients in scope, not a hard-coded ten, so the
       figure stays honest when an area is added or empty. */
    const inScope=repo.patientList(user);
    const areaSet=new Set(inScope.map(p=>p.areaId).filter(Boolean));
    const areaCount=areaSet.size||0;

    /* Q3 — highest-cost patient. Sums recorded cost only. `mixed` records
       whether any contributing figure was an estimate rather than settled. */
    const byPatient=new Map();
    for(const x of yearRows){
      const a=byPatient.get(x.patientId)||{ patientId:x.patientId, patientName:x.patientName, areaId:x.areaId,
        cost:0, events:0, estimated:false, inpatient:0 };
      a.cost+=x.cost; a.events++; a.inpatient+=(x.kind==='inpatient'?1:0);
      if(!x.costIsFinal && x.cost>0) a.estimated=true;
      byPatient.set(x.patientId,a);
    }
    const patients=[...byPatient.values()].sort((p,q)=>q.cost-p.cost || q.events-p.events);

    /* Q6 — weekly / monthly / yearly average, from the rolling 12 months. A
       partial week is not prorated: the divisor is the elapsed days / 7. */
    const elapsedDays=Math.max(1,Math.round((base-rollStart)/86400000));
    const avg={
      events:rolling.length,
      days:elapsedDays,
      perWeek:rolling.length/(elapsedDays/7),
      perMonth:rolling.length/(elapsedDays/30.44),
      perYear:rolling.length/(elapsedDays/365)
    };

    const eventCount=(rows,kind)=>rows.filter(x=>x.kind===kind).length;

    return {
      anchor:this.civil(base), year,
      quarters:[qStart,qEnd,`Q${q+1} ${year}`],
      sex:sexOf(yearRows),
      sexOutpatient:sexOf(out),
      areas, areaCount,
      avgCaseloadPerArea:areaCount?inScope.length/areaCount:0,
      patients,
      highestCost:patients[0]||null,
      average:avg,
      burden:{
        year:yearRows.length, yearOut:out.length, yearIn:inp.length,
        half:h1Rows.length, halfOut:eventCount(h1Rows,'outpatient'), halfIn:eventCount(h1Rows,'inpatient'),
        quarter:qRows.length, quarterOut:eventCount(qRows,'outpatient'), quarterIn:eventCount(qRows,'inpatient')
      },
      clinics:(()=>{
        const t=new Map();
        for(const x of out){ const k=x.clinicLabel||'Other / not recorded';
          t.set(k,(t.get(k)||0)+1); }
        if(typeof CLINIC_APPT!=='undefined'){
          CLINIC_APPT.OUTPATIENT.forEach(c=>{ const l=CLINIC_APPT.short(c); if(!t.has(l)) t.set(l,0); });
        }
        if(!t.has('Other / not recorded')) t.set('Other / not recorded',0);
        return [...t.entries()].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value);
      })(),
      gaps:{
        servedWithoutNote:this.servedWithoutNote(user).length,
        noSex:yearRows.filter(x=>!x.sex).length,
        noArea:yearRows.filter(x=>!x.areaId).length,
        noDate:yearRows.filter(x=>!x.dateIsVisitDate).length,
        estimateCost:(()=>{ const rows=out.filter(x=>!x.costIsFinal && x.cost>0); return {count:rows.length, amount:rows.reduce((n,x)=>n+x.cost,0)}; })()
      },
      total:yearRows.length
    };
  },

  /* ---------- rendering -------------------------------------------- */
  panel(user, anchor){
    const s=this.summary(user, anchor);
    const nm=v=>num(Math.round(v*10)/10);

    if(!s.total){
      return card('Hospital attendance',
        alertBox('info','No attendance is recorded for this year yet.',
          `<span class="small">This report counts a hospital visit only where someone wrote a clinical report after it. ${s.gaps.servedWithoutNote?num(s.gaps.servedWithoutNote)+' request(s) are marked served but carry no visit note — those are a coverage gap, not attendance.':'No request in your scope has reached that stage.'}</span>`),
        {sub:'Outpatient by clinic type, inpatient by confirmed admission'});
    }

    return card('Hospital attendance',
      `<div class="grid g4" style="margin-bottom:14px">
        ${kpi('Outpatient this year', num(s.burden.yearOut), 'visits with a clinical report', '', 'hospital')}
        ${kpi('Inpatient this year', num(s.burden.yearIn), 'confirmed admissions', s.burden.yearIn?'info':'','bed')}
        ${kpi('Busiest ministry area', s.areas[0]?esc(this.areaLabel(s.areas[0].areaId)):'—',
          s.areas[0]?`${num(s.areas[0].total)} visit${s.areas[0].total===1?'':'s'}`:'no visits recorded', '', 'map')}
        ${kpi('Average per week', nm(s.average.perWeek), 'rolling 12 months', '', 'activity')}
      </div>

      <h4 style="margin:18px 0 8px">Clinic type</h4>
      ${table([
        {label:'Clinic', render:c=>`<span class="small bold">${esc(c.label)}</span>`},
        {label:'Outpatient visits', render:c=>`<span class="mono">${num(c.value)}</span>`},
        {label:'Share', render:c=>`<div style="min-width:120px">${progressBar(c.value, Math.max(1,s.burden.yearOut), '')}</div>`}
      ], s.clinics, {emptyMsg:'No clinic type recorded on any outpatient visit.'})}
      <p class="xs muted" style="margin-top:6px">A visit whose clinic was not recorded sits in <b>Other / not recorded</b> rather than being assigned to the nearest guess. Inpatient admissions are not clinic visits and are counted separately.</p>

      <h4 style="margin:18px 0 8px">By ministry area</h4>
      ${table([
        {label:'Ministry area', render:a=>`<b class="small">${esc(this.areaLabel(a.areaId))}</b>
          <span class="xs muted" style="display:block">${num(a.patients)} patient${a.patients===1?'':'s'} with a visit</span>`},
        {label:'Outpatient', render:a=>`<span class="mono">${num(a.outpatient)}</span>`},
        {label:'Inpatient', render:a=>`<span class="mono">${num(a.inpatient)}</span>`},
        {label:'Total visits', render:a=>`<span class="mono bold">${num(a.total)}</span>`},
        {label:'Recorded cost', render:a=>`<span class="small mono">${a.cost?money(a.cost):'—'}</span>`}
      ], s.areas, {emptyMsg:'No area recorded a visit this year.'})}

      <h4 style="margin:18px 0 8px">Sex split</h4>
      ${table([
        {label:'Female', render:()=>`<span class="mono">${num(s.sex.F)}</span>`},
        {label:'Male', render:()=>`<span class="mono">${num(s.sex.M)}</span>`},
        {label:'Not recorded', render:()=>`<span class="mono">${num(s.sex[''])}</span>`}
      ], [{k:'all'}], {})}
      <p class="xs muted">“Not recorded” is shown rather than guessed from a name. ${s.gaps.noSex?num(s.gaps.noSex)+' attendance row(s) carry no sex.':'Every attendance row carries a sex.'}</p>

      <h4 style="margin:18px 0 8px">Burden by period</h4>
      ${table([
        {label:'Period', render:r=>`<span class="small bold">${esc(r.label)}</span>`},
        {label:'Outpatient', render:r=>`<span class="mono">${num(r.out)}</span>`},
        {label:'Inpatient', render:r=>`<span class="mono">${num(r.inp)}</span>`},
        {label:'Total', render:r=>`<span class="mono bold">${num(r.total)}</span>`}
      ], [
        {label:s.quarters[2], out:s.burden.quarterOut, inp:s.burden.quarterIn, total:s.burden.quarter},
        {label:'Jan – Jun '+s.year, out:s.burden.halfOut, inp:s.burden.halfIn, total:s.burden.half},
        {label:String(s.year), out:s.burden.yearOut, inp:s.burden.yearIn, total:s.burden.year}
      ], {})}

      <h4 style="margin:18px 0 8px">Average per period</h4>
      <p class="xs muted" style="margin-bottom:8px">From the ${num(s.average.events)} attended events in the rolling 12 months to ${fmtDate(s.anchor)}, over ${num(s.average.days)} elapsed days. A partial week is not rounded up to a whole one.</p>
      <div class="grid g3">
        ${kpi('Per week', nm(s.average.perWeek), 'attended events', '', 'calendar')}
        ${kpi('Per month', nm(s.average.perMonth), 'attended events', '', 'calendar')}
        ${kpi('Per year', nm(s.average.perYear), 'attended events', '', 'calendar')}
      </div>
      <div class="grid g2" style="margin-top:14px">
        ${kpi('Average caseload per ministry area', nm(s.avgCaseloadPerArea), `${num(s.areaCount)} area${s.areaCount===1?'':'s'} in scope`, '', 'users')}
        ${kpi('Highest recorded cost, one patient', s.highestCost?money(s.highestCost.cost):'—',
          s.highestCost?`${esc(s.highestCost.patientName||'')}${s.highestCost.estimated?' · includes estimates':''}`:'no cost recorded', s.highestCost&&s.highestCost.estimated?'warn':'', 'wallet')}
      </div>

      <h4 style="margin:18px 0 8px">Highest recorded cost by patient</h4>
      ${table([
        {label:'Patient', render:p=>`<b class="small">${esc(p.patientName||'—')}</b>
          <span class="xs muted" style="display:block">${esc(this.areaLabel(p.areaId))}</span>`},
        {label:'Recorded cost', render:p=>`<span class="mono">${money(p.cost)}</span>
          ${p.estimated?'<span class="xs" style="display:block">includes an estimate</span>':''}`},
        {label:'Attended events', render:p=>`<span class="mono">${num(p.events)}</span>`},
        {label:'Of which inpatient', render:p=>`<span class="mono">${num(p.inpatient)}</span>`}
      ], s.patients.slice(0,8), {emptyMsg:'No recorded cost against an attended visit this year.'})}

      ${this.gapsHTML(s)}`,
      { sub:'Outpatient = a hospital request with a clinical report written after the visit · Inpatient = an admission confirmed by the medical case manager' });
  },

  gapsHTML(s){
    const g=s.gaps;
    const items=[];
    if(g.servedWithoutNote) items.push(`${num(g.servedWithoutNote)} request${g.servedWithoutNote===1?' is':'s are'} marked served but carry no clinical report, so ${g.servedWithoutNote===1?'it is':'they are'} not counted as attendance.`);
    if(g.noDate) items.push(`${num(g.noDate)} attendance row${g.noDate===1?' has':'s have'} no visit date, so the date of the request was used and labelled as such.`);
    if(g.noArea) items.push(`${num(g.noArea)} row${g.noArea===1?' has':'s have'} no ministry area.`);
    if(g.estimateCost.count) items.push(`${num(g.estimateCost.count)} outpatient visit${g.estimateCost.count===1?'':'s'} carry an estimated cost totalling ${money(g.estimateCost.amount)}; no settled cost is recorded.`);
    items.push('Ward admissions outside the foundation-supported register are not held in this database, so the inpatient figure is a floor, not a total.');
    return `<div class="alert info" style="margin-top:16px">${ic('info',16)}<div>
      <b>What this report does not know</b>
      <span class="small">${items.map(t=>esc(t)).join(' ')}</span></div></div>`;
  },

  areaLabel(id){
    if(!id) return 'Not recorded';
    try{ return areaName(id)||id; }catch(e){ return id; }
  }
};

if(typeof globalThis!=='undefined' && typeof ATTENDANCE_REPORT!=='undefined') globalThis.ATTENDANCE_REPORT=ATTENDANCE_REPORT;
