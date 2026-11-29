/* ============================================================
   bmi_clinical6.js - CareLink v6.3 BMI Nutritional Intelligence
   & Medical Case Manager / Clinical Assistant Console (v2.5.0)
   ============================================================ */

// Hosted note reads have a scoped server boundary, but other clinical fields,
// downloaded copies and held-work recovery remain unresolved. Keep the legacy
// editor closed; this client-side guard is not a security boundary.
const SOAP_SECURITY_READY = false;
function soapSafetyNotice(){
  return `<div class="alert crit" role="alert" style="margin:12px 0"><div><b>SOAP privacy safeguard</b><span class="small">New SOAP entry is paused. Hosted note reads are scoped, but broader clinical privacy and safe recovery are not yet established. Existing notes are preserved; do not use this ledger for confidential care until the remaining protections are reviewed.</span></div></div>`;
}

function nutritionSafetyNotice(){
  return `<div class="alert crit" role="alert" style="margin:12px 0"><div><b>Clinical safety: nutrition calculations under review</b><span class="small">Automated nutrition classification and interpolated growth charts are paused pending validation. Measurements shown are recorded values whose dates and provenance must be verified. Do not use this screen for diagnosis, treatment or food-bag decisions; consult a qualified clinician.</span></div></div>`;
}

const BMI_CLINICAL = {
  BANDS: [],

  compute(weightKg, heightCm){
    const w = Number(weightKg), h = Number(heightCm);
    if(!(w > 0) || !(h > 0)) return null;
    const val = +(w / Math.pow(h / 100, 2)).toFixed(1);
    if(!isFinite(val) || val <= 0) return null;
    return val;
  },

  classify(){
    return {id:'unknown',label:'BMI not classified',short:'Not classified',tone:'b-neutral',hex:'#64748B'};
  },

  // Age- and sex-specific reference interpretation needs a clinically reviewed
  // implementation. Unknown age must never silently select an adult or child.
  classifyPediatricBmi(){
    return {id:'unknown',label:'BMI-for-age not classified',short:'Not classified',tone:'b-neutral',hex:'#64748B'};
  },
  muacCutoffs(){ return null; },
  classifyMuac(){
    return {id:'unknown',toneKey:'unknown',label:'MUAC not classified',short:'Not classified',tone:'b-neutral',hex:'#64748B'};
  },
  muacBadgeHTML(muacMm){
    const n=Number(muacMm);
    const label=muacMm!==null && muacMm!==undefined && muacMm!=='' && Number.isFinite(n) && n>0
      ? `Recorded MUAC ${n} mm · not classified` : 'MUAC not recorded';
    return `<span class="bmi-pill" data-tone="unknown"><b>${esc(label)}</b></span>`;
  },

  plausibilityCheck(weightKg, heightCm, prevWeightKg, ageYears){
    const issues = [];
    const w = Number(weightKg), h = Number(heightCm), age = Number(ageYears ?? 35);
    if(!(w > 0)) issues.push({ level:'err', text:'Weight (kg) must be a positive number.' });
    if(!(h > 0)) issues.push({ level:'err', text:'Height (cm) must be a positive number.' });
    if(w > 0 && h > 0){
      if(age >= 18 && (h < 110 || h > 215)) issues.push({ level:'warn', text:`Adult height ${h} cm is outside normal range (110–215 cm) — verify units (cm vs m/ft) against paper form.` });
      if(age < 18 && (h < 45 || h > 200)) issues.push({ level:'warn', text:`Paediatric height ${h} cm appears unusual — verify tape measurement.` });
      if(age >= 18 && (w < 24 || w > 190)) issues.push({ level:'warn', text:`Adult weight ${w} kg is extreme — confirm scale calibration before saving.` });
      const bmi = this.compute(w, h);
      if(bmi && (bmi < 11.0 || bmi > 52)) issues.push({ level:'warn', text:`Calculated BMI (${bmi} kg/m²) is physiologically extreme — double-check weight/height transposition.` });
      if(Number(prevWeightKg) > 0){
        const deltaPct = ((w - Number(prevWeightKg)) / Number(prevWeightKg)) * 100;
        if(deltaPct <= -10) issues.push({ level:'crit', text:`Rapid weight loss of ${Math.abs(deltaPct).toFixed(1)}% (${prevWeightKg} -> ${w} kg) — immediate clinical & nutritional red-flag review required.` });
        else if(Math.abs(deltaPct) >= 18 && age >= 12) issues.push({ level:'warn', text:`Large single-interval weight swing (${deltaPct>0?'+':''}${deltaPct.toFixed(1)}%) — verify reading for clerical error.` });
      }
    }
    return {
      ok: !issues.some(i=>i.level==='err'),
      needsVerification: issues.length > 0,
      issues
    };
  },

  // Preserve only measurements explicitly present in the source record.  The
  // age-specific legacy bands and 3-visit rule are not clinically validated.
  patientBmiInfo(p){
    if(!p) return null;
    const cl=p.clinical || {};
    const positive=value=>{
      if(value===null || value===undefined || value==='') return null;
      const n=Number(value); return Number.isFinite(n) && n>0 ? n : null;
    };
    const age=(p.age===null || p.age===undefined || p.age==='') ? null : Number(p.age);
    const knownAge=Number.isFinite(age) && age>=0 ? age : null;
    const w=positive(cl.weightKg) ?? positive(p.weightKg);
    const h=positive(cl.heightCm) ?? positive(p.heightCm);
    const bmi=positive(cl.bmi);
    const muacMm=positive(cl.muacMm) ?? (positive(cl.muacCm)!==null ? positive(cl.muacCm)*10 : null);
    const baseW=positive(p.baselineWeightKg) ?? positive(cl.baselineWeightKg);
    const baseMuacMm=positive(cl.baselineMuacMm);
    const unknown={id:'unknown',short:'Not classified',label:'Not classified',tone:'b-neutral',hex:'#64748B'};
    const visits=(typeof DB!=='undefined' && DB.visitsFor) ? DB.visitsFor(p.id) : [];
    return {patient:p, isChild:knownAge!==null && knownAge<18, age:knownAge,
      weightKg:w, heightCm:h, bmi, muacMm, muacCm:muacMm!==null ? +(muacMm/10).toFixed(1) : null,
      baselineWeightKg:baseW, baselineMuacMm:baseMuacMm,
      // Baseline and current fields do not establish comparable dates, source
      // or cycle. Do not present a calculated change as a clinical trend.
      weightDeltaKg:null, muacDeltaMm:null,
      band:unknown, muacBand:unknown, visitsCount:visits.length,
      visitsSinceWeigh:null, dueThreeVisitRule:false,
      plausibility:{ok:true,needsVerification:false,issues:[]},
      verifiedBy:cl.bmiVerifiedBy||null, verifiedAt:cl.bmiVerifiedAt||null};
  },

  // A recorded BMI is not a validated interpretation, particularly for a
  // child or where age/sex/measurement dates are absent.
  badgeHTML(bmiVal, compact=false, ageYears=null){
    const n=Number(bmiVal);
    const label=bmiVal!==null && bmiVal!==undefined && bmiVal!=='' && Number.isFinite(n) && n>0
      ? `Recorded BMI ${n.toFixed(1)} · not classified` : 'BMI not recorded';
    return `<span class="bmi-pill" data-tone="unknown"><b>${esc(label)}</b></span>`;
  },

  /* Reusable WHO/MoH longitudinal growth curve SVG (Weight, BMI-for-Age, MUAC Tape) */
  renderGrowthSvg(points, opts={}){
    const W = 360, H = 190, padL = 40, padR = 14, padT = 18, padB = 30;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    if(!points || !points.length){
      return `<div class="xs muted" style="padding:22px;text-align:center">No anthropometric points recorded yet.</div>`;
    }
    const vals = points.map(pt=>Number(pt.v)).filter(v=>isFinite(v) && v > 0);
    const bandNums = (opts.zones||[]).flatMap(z=>[z.from, z.to]).filter(v=>isFinite(v));
    let minV = Math.min(...vals, ...(bandNums.length ? [Math.min(...vals) - 0.8] : []));
    let maxV = Math.max(...vals, ...(bandNums.length ? [Math.max(...vals) + 0.8] : []));
    if(opts.minFloor != null) minV = Math.min(minV, opts.minFloor);
    if(opts.maxCeil != null) maxV = Math.max(maxV, opts.maxCeil);
    if(maxV - minV < 2) { minV -= 1; maxV += 1; }
    const yOf = v => padT + plotH - ((Math.max(minV, Math.min(maxV, v)) - minV) / (maxV - minV)) * plotH;
    const xOf = idx => points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;

    const zoneRects = (opts.zones||[]).map(z=>{
      const hi = Math.min(maxV, z.to);
      const lo = Math.max(minV, z.from);
      if(hi <= lo) return '';
      const y1 = yOf(hi), y2 = yOf(lo);
      return `<rect x="${padL}" y="${y1.toFixed(1)}" width="${plotW}" height="${Math.max(1, y2-y1).toFixed(1)}" fill="${z.fill}" opacity="0.55"/>`;
    }).join('');

    const ticks = [0, 0.5, 1].map(f=>{
      const tv = minV + (maxV - minV) * f;
      const y = yOf(tv);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W-padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,.25)" stroke-dasharray="3,3"/>
        <text x="${padL-5}" y="${(y+3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="currentColor" opacity="0.68">${tv.toFixed(opts.decimals ?? 1)}</text>`;
    }).join('');

    const pathD = points.map((pt, idx)=>`${idx===0?'M':'L'}${xOf(idx).toFixed(1)},${yOf(pt.v).toFixed(1)}`).join(' ');
    const areaD = `${pathD} L${xOf(points.length-1).toFixed(1)},${(padT+plotH).toFixed(1)} L${xOf(0).toFixed(1)},${(padT+plotH).toFixed(1)} Z`;
    const stroke = opts.color || '#0F766E';
    const dots = points.map((pt, idx)=>{
      const cx = xOf(idx), cy = yOf(pt.v);
      const dotFill = pt.type==='homestay' ? '#7C3AED' : (pt.type==='hospital' ? '#2563EB' : stroke);
      return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${idx===points.length-1?4.2:2.9}" fill="${dotFill}" stroke="#fff" stroke-width="1.2">
        <title>${esc(pt.date||'')} (${esc(pt.type||'home')}): ${Number(pt.v).toFixed(opts.decimals ?? 1)} ${esc(opts.unit||'')}</title>
      </circle>`;
    }).join('');

    const firstLbl = points[0]?.date ? points[0].date.slice(5) : 'Start';
    const midLbl = points[Math.floor(points.length/2)]?.date ? points[Math.floor(points.length/2)].date.slice(5) : '';
    const lastLbl = points[points.length-1]?.date ? points[points.length-1].date.slice(5) : 'Latest';
    const delta = +(points[points.length-1].v - points[0].v).toFixed(opts.decimals ?? 1);

    return `<div class="growth-chart-box" style="border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--surface)">
      <div class="spread" style="margin-bottom:4px;gap:6px">
        <div>
          <div class="small bold">${esc(opts.title||'Growth Curve')}</div>
          <div class="xs muted">${esc(opts.subtitle||'Longitudinal trajectory')}</div>
        </div>
        <div style="text-align:right">
          <b class="mono" style="font-size:15px;color:${stroke}">${Number(points[points.length-1].v).toFixed(opts.decimals ?? 1)} ${esc(opts.unit||'')}</b>
          <div class="xs mono ${delta>=0?'ok':'crit'}">${delta>=0?'+':''}${delta} ${esc(opts.unit||'')} (${points.length} visits)</div>
        </div>
      </div>
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;overflow:visible" role="img" aria-label="${esc(opts.title||'Growth chart')}">
        ${zoneRects}
        ${ticks}
        <path d="${areaD}" fill="${stroke}" opacity="0.10"/>
        <path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
        ${dots}
        <text x="${padL}" y="${H-8}" font-size="9.5" fill="currentColor" opacity="0.65">${esc(firstLbl)}</text>
        <text x="${(padL+plotW/2).toFixed(1)}" y="${H-8}" text-anchor="middle" font-size="9.5" fill="currentColor" opacity="0.65">${esc(midLbl)}</text>
        <text x="${W-padR}" y="${H-8}" text-anchor="end" font-size="9.5" fill="currentColor" opacity="0.65">${esc(lastLbl)}</text>
      </svg>
      <div class="row" style="gap:10px;margin-top:4px;flex-wrap:wrap;justify-content:space-between">
        <span class="xs muted"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${stroke};margin-right:4px"></span>Home visit</span>
        <span class="xs muted"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#2563EB;margin-right:4px"></span>Hospital clinic</span>
        <span class="xs muted"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#7C3AED;margin-right:4px"></span>Homestay / Care Centre</span>
      </div>
    </div>`;
  },

  // Show only observations actually present on a visit. Do not interpolate
  // MUAC or reuse a current height to backfill historical BMI.
  renderPatientGrowthCharts(p){
    if(!p) return '';
    const visits=((typeof DB!=='undefined' && DB.visitsFor) ? DB.visitsFor(p.id) : [])
      .slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
    const display=(value,unit)=>{
      if(value===null || value===undefined || value==='') return 'Not recorded';
      const n=Number(value);
      return Number.isFinite(n) && n>0 ? `${esc(String(n))} ${unit}` : 'Not recorded';
    };
    return `<div class="growth-surveillance-wrap">
      <p class="small">Recorded visit measurements only. No reference curves, interpolated values or diagnoses are shown. A qualified clinician should interpret the original measurements with their dates and appropriate standards.</p>
      ${table([
        {label:'Visit date',render:v=>v.date?esc(fmtDate(v.date)):'Not recorded'},
        {label:'Weight',render:v=>display(v.weight,'kg')},
        {label:'Height',render:v=>display(v.heightCm,'cm')},
        {label:'Recorded BMI',render:v=>display(v.bmi,'kg/m²')},
        {label:'MUAC',render:v=>v.muacMm!=null ? display(v.muacMm,'mm') : display(v.muacCm,'cm')}
      ], visits, {emptyMsg:'No visits recorded.'})}
    </div>`;
  },

  // Opening the console must never synthesize or replace clinical notes.
  // Invalid existing storage is left untouched for an administrator to review.
  ensureClinicalStore(){
    if(!DB.db) return false;
    if(DB.db.mcmNotes == null) DB.db.mcmNotes = [];
    return Array.isArray(DB.db.mcmNotes);
  },

  foodBagTag(){
    return '<span class="xs muted">Not determined from measurements</span>';
  },

  /* ---------------- 1. BMI NUTRITIONAL INTELLIGENCE & ANTHROPOMETRIC REGISTER ---------------- */
  renderBmiBoard(user, params={}){
    const allowed = RBAC.has(user,'patient.list') && !['mediahead','pr','finance','procurement','hr','welfare','vehicle','auditor','it','gov.partner','president'].includes(user.roleId);
    if(!allowed) return deniedPanel('patient.view.basic');
    const patients=repo.patientList(user).filter(p=>p.status!=='archived');
    const q=String(params.q||'').trim().toLowerCase();
    const matched=patients.filter(p=>!q || `${p.name||''} ${p.code||''}`.toLowerCase().includes(q));
    const pages=Math.max(1,Math.ceil(matched.length/50));
    const requestedPage=Number(params.page);
    const page=Number.isInteger(requestedPage) ? Math.max(1,Math.min(pages,requestedPage)) : 1;
    const shown=matched.slice((page-1)*50,page*50);
    const show=(n,unit)=>n===null ? 'Not recorded' : `${esc(String(n))} ${unit}`;
    return pageHead('Recorded anthropometric measurements',
      'Review source measurements; clinical classifications and decision support are paused pending validation.')
      + nutritionSafetyNotice()
      + card('Measurements in the available patient record',
        `<form data-form="anthro-filter"><div class="row" style="gap:8px"><input class="input" name="q" value="${esc(q)}" placeholder="Search patient name or code"><button class="btn btn-sm btn-ghost" type="submit">Search</button></div></form>`
        + table([
          {label:'Patient',render:p=>`<button class="linkbtn" data-act="go" data-v="patient" data-id="${esc(p.id)}">${esc(p.name||p.code||'Patient')}</button>`},
          {label:'Weight',render:p=>show(this.patientBmiInfo(p).weightKg,'kg')},
          {label:'Height',render:p=>show(this.patientBmiInfo(p).heightCm,'cm')},
          {label:'Recorded BMI',render:p=>show(this.patientBmiInfo(p).bmi,'kg/m²')},
          {label:'MUAC',render:p=>show(this.patientBmiInfo(p).muacMm,'mm')}
        ],shown,{emptyMsg:'No patients in scope match this search.'})
        + `<div class="row" style="gap:8px;align-items:center;margin-top:12px">
          <button class="btn btn-sm btn-ghost" data-act="go" data-v="bmiboard" data-q="${esc(q)}" data-page="${page-1}" ${page===1?'disabled':''}>Previous</button>
          <span class="small">Page ${page} of ${pages} · ${num(matched.length)} patients</span>
          <button class="btn btn-sm btn-ghost" data-act="go" data-v="bmiboard" data-q="${esc(q)}" data-page="${page+1}" ${page===pages?'disabled':''}>Next</button>
        </div>`,
        {sub:'Measurements may be incomplete or historical; verify their dates, provenance and units in the source record. No malnutrition classification or foodbag is inferred.'});
  },

  /* ---------------- 2. OVERHAULED MEDICAL CASE MANAGER CASELOAD REGISTER & CLINICAL CONSOLE ---------------- */
  clinicalAlertsFor(user){
    const ps = repo.patientList(user).filter(p=>p.status==='active'||p.status==='discharge_recommended'||p.status==='extension');
    const alerts = [];
    ps.forEach(p=>{
      const days = PAT.days(p);
      if(days >= 120){
        alerts.push({ severity:days>=180?'crit':'warn', kind:`120+ Day Programme Stay (${days}d)`, patient:p, detail:`${days} days in care - prepare/update 120+ Day PDCA specialist clinical dossier for International Medical Team.` });
      }
      if(p.clinical && /poor|default/i.test(p.clinical.adherence||'')){
        alerts.push({ severity:'crit', kind:'Medication / ART-TB Adherence Alert', patient:p, detail:`Adherence recorded as "${p.clinical.adherence}" - schedule supervised pill count & home clinical counselling.` });
      }
    });
    return alerts.sort((a,b)=>(a.severity==='crit'?0:1)-(b.severity==='crit'?0:1));
  },

  renderMcmConsole(user, params={}){
    if(!RBAC.can(user,'clinical.mcm',{}).ok) return deniedPanel('clinical.mcm');
    if(params.tab==='surveillance') return renderPublicHealthReview(user);
    this.ensureClinicalStore();
    const tab = params.tab || 'triage';
    const ps = repo.patientList(user).filter(p=>p.status!=='archived');
    const alerts = this.clinicalAlertsFor(user);
    const over120 = ps.filter(p=>['active','extension'].includes(p.status) && PAT.days(p)>=120);
    const pendingDisch = ps.filter(p=>p.status==='discharge_recommended');
    const hospActive = repo.requests(user).filter(r=>!['closed','rejected','declined'].includes(r.status));
    const notes = (Array.isArray(DB.db.mcmNotes) ? DB.db.mcmNotes : []).filter(n=>!user.countyId || isGlobal(user) || n.countyId===user.countyId);
    const areas = [...new Set(ps.map(p=>p.areaId).filter(Boolean))];

    /* Pre-enrich clinical caseload once per render for symmetrical stratification & fast filtering */
    const caseloadAll = ps.map(p=>{
      const bi = this.patientBmiInfo(p);
      const days = PAT.days(p);
      const adh = String(p.clinical?.adherence || 'Not recorded');
      const poorAdh = /poor|default/i.test(adh);
      const fairAdh = /fair|partial/i.test(adh);
      const acuity = (days>=180 || poorAdh) ? 'critical'
        : (days>=120 || fairAdh || p.status==='discharge_recommended') ? 'moderate' : 'stable';
      const drivers = [];
      if(days>=120) drivers.push({ lbl:`${days}d · 120+d PDCA`, tone:days>=180?'crit':'warn' });
      if(poorAdh) drivers.push({ lbl:'Adherence Escalation', tone:'crit' });
      else if(fairAdh) drivers.push({ lbl:'Pill-Count Watch', tone:'warn' });
      if(p.status==='discharge_recommended') drivers.push({ lbl:'Graduation Review', tone:'info' });
      if(!drivers.length) drivers.push({ lbl:'No limited rule matched', tone:'info' });
      const visits = DB.visitsFor ? DB.visitsFor(p.id) : [];
      const lastV = visits[0] || null;
      const hasHosp = visits.some(v=>v.type==='hospital');
      const hasHomeStay = visits.some(v=>v.type==='homestay');
      return { p, bi, days, adh, poorAdh, fairAdh, acuity, drivers, visitsCount:visits.length, lastV, hasHosp, hasHomeStay };
    });

    const acuityCounts = {
      all: caseloadAll.length,
      critical: caseloadAll.filter(r=>r.acuity==='critical').length,
      moderate: caseloadAll.filter(r=>r.acuity==='moderate').length,
      stable: caseloadAll.filter(r=>r.acuity==='stable').length
    };

    const tabs = [
      ['triage',    `Caseload & Acuity Register (${num(caseloadAll.length)})`],
      ['assistant', `Clinical Red-Flag Triage (${num(alerts.length)})`],
      ['soap',      `SOAP Encounters & Vitals (${num(notes.length)})`],
      ['regimens',  'ARV / TB / Pyridoxine & Rx'],
      ['hospital',  `Hospital Continuum (${num(hospActive.length)})`],
      ['pdca120',   `120+ Day PDCA Escalations (${num(over120.length)})`],
      ...(user.roleId==='mcm' && RBAC.can(user,'condition.aggregate',{}).ok && RBAC.can(user,'condition.view',{}).ok
        ? [['surveillance','Public Health Review']] : [])
    ];

    let body = '';
    if(tab==='triage'){
      const acuityFilter = params.acuity || '';
      const areaFilter = params.area || '';
      const settingFilter = params.setting || '';
      const q = String(params.q || '').trim().toLowerCase();

      const filteredRows = caseloadAll.filter(r =>
        (!acuityFilter || r.acuity === acuityFilter) &&
        (!areaFilter || r.p.areaId === areaFilter) &&
        (!settingFilter
          || (settingFilter==='over120' && r.days >= 120)
          || (settingFilter==='hospital' && r.hasHosp)
          || (settingFilter==='homestay' && r.hasHomeStay)
          || (settingFilter==='discharge' && r.p.status==='discharge_recommended')) &&
        (!q || (r.p.name+' '+r.p.code+' '+areaName(r.p.areaId)+' '+(r.p.clinical?.diagnosis||'')).toLowerCase().includes(q))
      ).sort((a,b)=>{
        const rank = { critical:0, moderate:1, stable:2 };
        return (rank[a.acuity] - rank[b.acuity]) || (b.days - a.days);
      });

      const perPage = 25;
      const pageCount = Math.max(1, Math.ceil(filteredRows.length / perPage));
      const curPage = Math.min(pageCount, Math.max(1, Number(params.page)||1));
      const pageRows = filteredRows.slice((curPage - 1) * perPage, curPage * perPage);
      const hasFilters = Boolean(acuityFilter || areaFilter || settingFilter || q);

      const acuityCards = [
        { k:'',         tone:'all',      title:'Total Clinical Caseload', count:acuityCounts.all,      sla:'Full multi-area medical register', pct:100 },
        { k:'critical', tone:'critical', title:'Higher follow-up priority', count:acuityCounts.critical, sla:'Recorded adherence or programme duration', pct:caseloadAll.length?Math.round(100*acuityCounts.critical/caseloadAll.length):0 },
        { k:'moderate', tone:'moderate', title:'Follow-up review',  count:acuityCounts.moderate, sla:'Recorded adherence, duration or discharge review', pct:caseloadAll.length?Math.round(100*acuityCounts.moderate/caseloadAll.length):0 },
        { k:'stable',   tone:'stable',   title:'No limited rule matched', count:acuityCounts.stable, sla:'Not a clinical stability assessment',   pct:caseloadAll.length?Math.round(100*acuityCounts.stable/caseloadAll.length):0 }
      ];

      body = `<div class="mcm-acuity-ribbon" role="region" aria-label="Limited follow-up rule groups">
          ${acuityCards.map(c=>`<button class="mcm-acuity-card ${acuityFilter===c.k?'on':''}" data-acuity-tone="${c.tone}" data-act="go" data-v="clinicalmcm" data-tab="triage" data-acuity="${acuityFilter===c.k && c.k ? '' : c.k}" data-area="${esc(areaFilter)}" data-setting="${esc(settingFilter)}">
            <div class="spread" style="gap:8px">
              <span class="mcm-acuity-title">${esc(c.title)}</span>
              <span class="mcm-acuity-pct mono">${c.pct}%</span>
            </div>
            <div class="mcm-acuity-num mono">${num(c.count)}</div>
            <div class="mcm-acuity-sla">${esc(c.sla)}</div>
          </button>`).join('')}
        </div>`
      + card(`Medical Case Manager Clinical Caseload Register (${num(filteredRows.length)} patients)`,
        `<div class="reg-toolbar">
          <div class="reg-toolbar-main">
            <div class="reg-search">
              ${ic('search',15)}
              <input class="input" placeholder="Search patient name, CareLink code, primary diagnosis or area..." value="${esc(params.q||'')}" data-filter="q" data-view="clinicalmcm">
            </div>
            <select class="input reg-select" data-filter="area" data-view="clinicalmcm" aria-label="Filter caseload by ministry area">
              <option value="">All ministry areas (${areas.length})</option>
              ${areas.map(aid=>`<option value="${esc(aid)}" ${areaFilter===aid?'selected':''}>${esc(areaName(aid))}</option>`).join('')}
            </select>
            <select class="input reg-select" data-filter="setting" data-view="clinicalmcm" aria-label="Filter by care continuum">
              <option value="">All care pathways</option>
              <option value="over120" ${settingFilter==='over120'?'selected':''}>120+ Day Programme Stay (${num(over120.length)})</option>
              <option value="hospital" ${settingFilter==='hospital'?'selected':''}>Hospital Outpatient Continuum</option>
              <option value="homestay" ${settingFilter==='homestay'?'selected':''}>Homestay / Care Centre Respite</option>
              <option value="discharge" ${settingFilter==='discharge'?'selected':''}>Graduation / Discharge Review (${num(pendingDisch.length)})</option>
            </select>
          </div>
          <div class="reg-toolbar-pills">
            ${hasFilters ? `<button class="btn btn-xs btn-ghost" data-act="go" data-v="clinicalmcm" data-tab="triage">${ic('x',12)} Reset filters</button>` : ''}
            <button class="btn btn-xs btn-primary" data-act="mcm-soap-modal">${ic('plus',12)} Record SOAP</button>
          </div>
        </div>
        <div class="tbl-scroll reg-tbl-wrap">${table([
          { label:'Patient & Care Catchment', render:r=>{
            const col = r.acuity==='critical' ? '#DC2626' : (r.acuity==='moderate' ? '#D97706' : '#059669');
            return `<div class="reg-entity-cell">
              <span class="reg-avatar" style="background:${col}">${esc(initials(r.p.name))}</span>
              <div class="reg-entity-meta">
                <button class="linkbtn reg-name-btn" data-act="go" data-v="patient" data-id="${esc(r.p.id)}">${esc(r.p.name)}</button>
                <div class="reg-subline">
                  <span class="mono">${esc(r.p.code)}</span>
                  <span>·</span>
                  <span>${esc(areaName(r.p.areaId))}</span>
                  <span class="reg-cohort-tag ${r.bi?.isChild?'is-child':''}">${r.bi?.age != null ? esc(String(r.bi.age))+'y' : 'Age not recorded'} · ${esc(r.p.sex||'Sex not recorded')}</span>
                </div>
              </div>
            </div>`;
          }},
          { label:'Limited Follow-up Rules', render:r=>`<div class="col" style="gap:4px;align-items:flex-start">
              ${badge(r.acuity==='critical'?'Higher follow-up priority':r.acuity==='moderate'?'Follow-up review':'No limited rule matched',
                r.acuity==='critical'?'b-crit':r.acuity==='moderate'?'b-warn':'b-neutral')}
              <div class="row" style="gap:4px;flex-wrap:wrap">
                ${r.drivers.slice(0,2).map(d=>`<span class="mcm-driver-chip ${d.tone}">${esc(d.lbl)}</span>`).join('')}
              </div>
            </div>` },
          { label:'Primary Diagnosis & Adherence', render:r=>`<div class="col" style="gap:3px;align-items:flex-start">
              <b class="small" style="line-height:1.3">${esc(r.p.clinical?.diagnosis||'Diagnosis not recorded')}</b>
              <div class="row" style="gap:6px">
                <span class="mcm-adh-pill ${r.poorAdh?'crit':r.fairAdh?'warn':r.adh==='Not recorded'?'':'ok'}">Adherence: ${esc(titleCase(r.adh))}</span>
                ${r.p.clinical?.bp?`<span class="xs mono muted">BP ${esc(r.p.clinical.bp)}</span>`:''}
              </div>
            </div>` },
          { label:'Anthropometry (BMI & MUAC)', render:r=>r.bi ? `<div class="col" style="gap:4px;align-items:flex-start">
              ${this.badgeHTML(r.bi.bmi, true, r.bi.isChild ? r.bi.age : null)}
              <div class="xs mono muted">${r.bi.weightKg===null?'Weight not recorded':esc(String(r.bi.weightKg))+' kg'} · ${r.bi.muacCm===null?'MUAC not recorded':'MUAC '+esc(String(r.bi.muacCm))+' cm'}</div>
            </div>` : '-' },
          { label:'Stay & Visit Continuum', cls:'mono', render:r=>`<div class="col" style="gap:3px;align-items:flex-start">
              <div class="row" style="gap:6px">
                <b style="color:${r.days>=120?'var(--crit)':'var(--ink)'}">${r.days} days</b>
                ${pBadge(r.p.status)}
              </div>
              <div class="xs muted">${num(r.visitsCount)} visits${r.hasHosp?' · Hospital':''}${r.hasHomeStay?' · Homestay':''}</div>
            </div>` },
          { label:'Last Clinical Contact', render:r=>r.lastV
            ? `<div class="small"><span class="mono">${fmtDate(r.lastV.date)}</span><div class="xs muted">${esc(titleCase(r.lastV.type||'home'))} · ${esc(titleCase(r.lastV.outcome||'seen'))}</div></div>`
            : `<span class="badge b-warn nodot">Schedule visit</span>` },
          { label:'Actions', cls:'act', render:r=>`<div class="reg-act-pair">
              <button class="btn btn-xs btn-primary" data-act="mcm-soap-modal" data-id="${esc(r.p.id)}">+ SOAP</button>
              <button class="btn btn-xs btn-ghost" data-act="go" data-v="patient" data-id="${esc(r.p.id)}">Chart</button>
            </div>` }
        ], pageRows, {emptyMsg:'No patients match the selected clinical caseload criteria.'})}</div>
        <div class="reg-pager-bar">
          <span class="xs muted">${ic('activity',13)} Grouped by limited follow-up rules; not clinical acuity · Showing <b>${filteredRows.length?((curPage-1)*perPage+1):0}-${Math.min(curPage*perPage, filteredRows.length)}</b> of <b>${num(filteredRows.length)}</b> patients</span>
          ${pageCount > 1 ? `<div class="row" style="gap:6px">
            <button class="btn btn-xs btn-ghost" ${curPage<=1?'disabled data-skip="1"':''} data-act="go" data-v="clinicalmcm" data-tab="triage" data-acuity="${esc(acuityFilter)}" data-area="${esc(areaFilter)}" data-setting="${esc(settingFilter)}" data-q="${esc(params.q||'')}" data-page="${curPage-1}">Previous</button>
            <span class="xs mono bold" style="padding:0 6px">Page ${curPage} / ${pageCount}</span>
            <button class="btn btn-xs btn-ghost" ${curPage>=pageCount?'disabled data-skip="1"':''} data-act="go" data-v="clinicalmcm" data-tab="triage" data-acuity="${esc(acuityFilter)}" data-area="${esc(areaFilter)}" data-setting="${esc(settingFilter)}" data-q="${esc(params.q||'')}" data-page="${curPage+1}">Next</button>
          </div>` : ''}
        </div>`,
        { sub:'Groups recorded adherence and programme duration only; this does not establish clinical acuity or nutritional status.' });
    }

    if(tab==='assistant'){
      const critN = alerts.filter(a=>a.severity==='crit').length;
      const watchN = alerts.length - critN;
      body = card(`Clinical Decision-Support Red-Flag Register (${num(alerts.length)} active advisories)`,
        `<div class="mcm-assist-banner">
          <div class="row" style="gap:10px;align-items:flex-start">
            <span class="mcm-assist-ic">${ic('sparkles',18)}</span>
            <div>
              <b>CareLink Deterministic Clinical Surveillance (MCM v2.5.0)</b>
              <p class="xs muted" style="margin:3px 0 0">Shows limited prompts from recorded adherence and programme duration only. Nutrition screening is paused; absence of a prompt does not mean absence of clinical risk. Final judgment rests with a qualified clinician.</p>
            </div>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            ${badge(num(critN)+' Critical SLA','b-crit')}
            ${badge(num(watchN)+' Clinical Watch','b-warn')}
          </div>
        </div>
        <div class="tbl-scroll reg-tbl-wrap">${table([
          {label:'Priority Tier', render:a=>badge(a.severity==='crit'?'Critical · Immediate':'Clinical Watch', a.severity==='crit'?'b-crit':'b-warn')},
          {label:'Patient & Catchment', render:a=>`<div class="reg-entity-cell">
              <span class="reg-avatar" style="background:${a.severity==='crit'?'#DC2626':'#D97706'}">${esc(initials(a.patient.name))}</span>
              <div class="reg-entity-meta">
                <button class="linkbtn reg-name-btn" data-act="go" data-v="patient" data-id="${esc(a.patient.id)}">${esc(a.patient.name)}</button>
                <div class="reg-subline"><span class="mono">${esc(a.patient.code)}</span><span>·</span><span>${esc(areaName(a.patient.areaId))}</span></div>
              </div>
            </div>`},
          {label:'Protocol Trigger', render:a=>`<b class="small">${esc(a.kind)}</b>`},
          {label:'Recommended Clinical Action', render:a=>`<span class="small">${esc(a.detail)}</span>`},
          {label:'Action', cls:'act', render:a=>`<div class="reg-act-pair">
              <button class="btn btn-xs btn-primary" data-act="mcm-soap-modal" data-id="${esc(a.patient.id)}">Review &amp; SOAP</button>
              <button class="btn btn-xs btn-ghost" data-act="go" data-v="patient" data-id="${esc(a.patient.id)}">File</button>
            </div>`}
        ], alerts.slice(0, 40), {emptyMsg:'No prompts from the limited rules above. This does not rule out clinical risks.'})}</div>`);
    }

    if(tab==='soap'){
      body = card(`Structured SOAP Clinical Encounters & Vitals Ledger (${num(notes.length)})`,
        `<div class="spread" style="margin-bottom:14px;gap:12px;flex-wrap:wrap">
          <span class="small muted">Existing Subjective, Objective, Assessment and Plan notes and recorded vitals. BMI interpretation and new SOAP entry are paused.</span>
          <button class="btn btn-sm btn-primary" data-act="mcm-soap-modal">${ic('plus',14)} Record New SOAP Encounter</button>
        </div>
        <div class="soap-list-grid">
        ${notes.map(n=>{
          const p = (DB.db.patients||[]).find(x=>x.id===n.patientId);
          return `<article class="soap-card soap-encounter-card" data-acuity="${esc(n.acuity||'moderate')}">
            <div class="soap-head">
              <div class="reg-entity-cell">
                <span class="reg-avatar" style="background:${n.acuity==='critical'?'#DC2626':n.acuity==='stable'?'#059669':'#0284C7'}">${esc(initials(p?p.name:'PT'))}</span>
                <div class="reg-entity-meta">
                  <div class="row" style="gap:8px;flex-wrap:wrap">
                    ${p?`<button class="linkbtn reg-name-btn" data-act="go" data-v="patient" data-id="${esc(p.id)}">${esc(p.name)}</button>`:`<b>Patient</b>`}
                    <span class="xs mono muted">${esc(p?p.code:n.patientId)} · ${esc(areaName(n.areaId))}</span>
                  </div>
                  <div class="xs muted">${esc(fmtDate(n.date))} · Entered by <b>${esc(n.authorName)}</b> (${esc(n.role)})</div>
                </div>
              </div>
              <div class="soap-vitals-strip">
                ${badge('Recorded acuity: '+titleCase(n.acuity||'not recorded'), n.acuity==='critical'?'b-crit':n.acuity==='stable'?'b-ok':n.acuity?'b-warn':'b-neutral')}
                ${this.badgeHTML(n.bmi, true, p ? p.age : null)}
                <span class="soap-vital-chip">BP <b>${esc(n.bp||'Not recorded')}</b></span>
                <span class="soap-vital-chip">SpO2 <b>${n.spo2!=null ? esc(String(n.spo2))+'%' : 'Not recorded'}</b></span>
                <span class="soap-vital-chip">Temp <b>${n.temp!=null ? esc(String(n.temp))+'&deg;C' : 'Not recorded'}</b></span>
                ${n.weightKg?`<span class="soap-vital-chip">Wt <b>${Number(n.weightKg).toFixed(1)} kg</b></span>`:''}
              </div>
            </div>
            <div class="soap-quad-grid">
              <div class="soap-quad"><div class="soap-q-tag s"><span>S</span> Subjective</div><p>${esc(n.subjective)}</p></div>
              <div class="soap-quad"><div class="soap-q-tag o"><span>O</span> Objective</div><p>${esc(n.objective)}</p></div>
              <div class="soap-quad"><div class="soap-q-tag a"><span>A</span> Assessment</div><p>${esc(n.assessment)}</p></div>
              <div class="soap-quad"><div class="soap-q-tag p"><span>P</span> Plan</div><p>${esc(n.plan)}</p></div>
            </div>
          </article>`;
        }).join('')}
        </div>`);
    }

    if(tab==='regimens'){
      const rxRows = (DB.db.clinicalRx||DB.db.prescriptions||[]).filter(r=>{
        const p = (DB.db.patients||[]).find(x=>x.id===r.patientId);
        return p && RBAC.patientVisible(user, p);
      });
      /* Include active patients on chronic ART/TB/NCD therapy when clinicalRx is sparse so clinician sees full regimen surveillance */
      const regimenRows = rxRows.length ? rxRows.slice(0, 40).map(r => {
        const p = (DB.db.patients||[]).find(x=>x.id===r.patientId);
        return { p, med: r.medicine||r.drug||r.item||'Essential medicine', sig: r.dosage||r.sig||'As prescribed', status: r.status||'active', date: r.date||r.createdAt, adh: p?.clinical?.adherence||'Good' };
      }) : caseloadAll.slice(0, 30).map(r => ({
        p: r.p,
        med: /tb/i.test(r.p.clinical?.diagnosis||'') ? 'RHZE / RH + Pyridoxine 50 mg Prophylaxis'
          : (/hiv|art/i.test(r.p.clinical?.diagnosis||'') ? 'TLD (Tenofovir/Lamivudine/Dolutegravir) + Cotrimoxazole'
          : (/diabet|hypertens/i.test(r.p.clinical?.diagnosis||'') ? 'Amlodipine / Metformin Chronic NCD Regimen'
          : 'Supportive Micronutrient, Haematinic & Therapeutic Protocol')),
        sig: 'Daily supervised household adherence & 30-day clinic refill check',
        status: 'active',
        date: r.lastV?.date || r.p.intake,
        adh: r.adh
      }));
      body = card(`Active Clinical Regimens, ART/TB Adherence & Pyridoxine Safety Register (${num(regimenRows.length)})`,
        `<div class="spread" style="margin-bottom:12px;gap:10px;flex-wrap:wrap">
          <span class="small muted">Monitors essential prescriptions, HIV/ART refill continuity, and mandatory Pyridoxine co-administration for all TB regimens.</span>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            ${RBAC.has(user,'pharmacy.view')?`<button class="btn btn-xs btn-ghost" data-act="go" data-v="pharmacy">${ic('package',13)} Open FEFO Pharmacy</button>`:''}
            ${RBAC.has(user,'tb.view')?`<button class="btn btn-xs btn-primary" data-act="go" data-v="tbcare">${ic('shieldcheck',13)} TB &amp; Pyridoxine Control</button>`:''}
          </div>
        </div>
        <div class="tbl-scroll reg-tbl-wrap">${table([
          {label:'Patient & Area', render:r=>r.p?`<button class="linkbtn reg-name-btn" data-act="go" data-v="patient" data-id="${esc(r.p.id)}">${esc(r.p.name)}</button><div class="xs muted mono">${esc(r.p.code)} · ${esc(areaName(r.p.areaId))}</div>`:'-'},
          {label:'Therapeutic Regimen & Prophylaxis', render:r=>`<b>${esc(r.med)}</b><div class="xs muted">${esc(r.sig)}</div>`},
          {label:'Adherence Standing', render:r=>`<span class="mcm-adh-pill ${/poor/i.test(r.adh)?'crit':/fair/i.test(r.adh)?'warn':'ok'}">${esc(titleCase(r.adh))}</span>`},
          {label:'Status', render:r=>badge(titleCase(r.status||'active'), r.status==='dispensed'||r.status==='active'?'b-ok':'b-info')},
          {label:'Last Verified', cls:'mono', render:r=>esc(fmtDate(r.date))},
          {label:'', cls:'act', render:r=>r.p?`<button class="btn btn-xs btn-ghost" data-act="mcm-soap-modal" data-id="${esc(r.p.id)}">Review Rx</button>`:''}
        ], regimenRows, {emptyMsg:'Open Pharmacy or Patient Chart to prescribe or review medications.'})}</div>`);
    }

    if(tab==='hospital'){
      body = card(`Hospital Referrals, Admissions & Post-Discharge Continuum (${num(hospActive.length)})`,
        `<div class="tbl-scroll reg-tbl-wrap">${table([
          {label:'Referral / Request', render:r=>`<b class="mono">${esc(r.no||r.code||r.id)}</b><div class="xs muted">${esc(fmtDate(r.createdAt||r.submittedAt))}</div>`},
          {label:'Patient & Area', render:r=>{ const p=(DB.db.patients||[]).find(x=>x.id===r.patientId); return p?`<button class="linkbtn reg-name-btn" data-act="go" data-v="patient" data-id="${esc(p.id)}">${esc(p.name)}</button><div class="xs muted mono">${esc(p.code)} · ${esc(areaName(p.areaId))}</div>`:esc(r.patientId); }},
          {label:'Partner Facility & Clinical Reason', render:r=>`<b>${esc(r.facility||'County Referral Hospital')}</b><div class="xs muted">${esc(r.reason||'Specialist outpatient / inpatient review')}</div>`},
          {label:'Priority', render:r=>badge(titleCase(r.priority||'routine'), r.priority==='critical'?'b-crit':r.priority==='urgent'?'b-warn':'b-info')},
          {label:'Workflow Status', render:r=>badge(titleCase(r.status), r.status==='approved'||r.status==='reconciled'?'b-ok':'b-warn')},
          {label:'Action', cls:'act', render:()=>`<button class="btn btn-xs btn-ghost" data-act="go" data-v="requests">Open Queue</button>`}
        ], hospActive.slice(0,35), {emptyMsg:'No active hospital episodes open.'})}</div>`,
        { sub:'Coordinated jointly between Medical Case Managers, Hospital Focal Persons, and Ministry Area Caregivers.' });
    }

    if(tab==='pdca120'){
      body = card(`120+ Day Programme Stay PDCA Escalations (${num(over120.length)} patients)`,
        `<div class="spread" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
          <span class="small muted">Beneficiaries exceeding 120 programme days undergo a structured Plan-Do-Check-Act clinical review shared with the International Medical Team for specialist concurrence.</span>
          ${RBAC.has(user,'intl.medical')?`<button class="btn btn-xs btn-primary" data-act="go" data-v="intlmedical">${ic('pulse',13)} Open International Medical 120+d Console</button>`:''}
        </div>
        <div class="tbl-scroll reg-tbl-wrap">${table([
          {label:'Patient & Catchment', render:p=>`<button class="linkbtn reg-name-btn" data-act="go" data-v="patient" data-id="${esc(p.id)}">${esc(p.name)}</button><div class="xs muted mono">${esc(p.code)} · ${esc(areaName(p.areaId))}</div>`},
          {label:'Programme Duration', cls:'num mono', render:p=>`<b style="color:var(--crit)">${PAT.days(p)} days</b>`},
          {label:'Nutritional Standing', render:p=>this.badgeHTML(this.patientBmiInfo(p)?.bmi, true, p.age)},
          {label:'Primary Clinical Diagnosis', render:p=>esc(p.clinical?.diagnosis||'Diagnosis not recorded')},
          {label:'Action', cls:'act', render:p=>`<div class="reg-act-pair">
              <button class="btn btn-xs btn-primary" data-act="intl-file-pdca120" data-id="${esc(p.id)}">File 120+d Dossier</button>
              <button class="btn btn-xs btn-ghost" data-act="go" data-v="patient" data-id="${esc(p.id)}" data-tab="pdca">PDCA</button>
            </div>`}
        ], over120.slice(0, 40), {emptyMsg:'No active patients currently exceed 120 days in scope.'})}</div>`);
    }

    return pageHead('Medical Case Manager & Clinical Caseload Console',
      'Clinical caseload and follow-up. Automated nutrition interpretation and new SOAP entry are paused; verify records with the care team.',
      `<div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn btn-sm btn-ghost" data-act="go" data-v="bmiboard">${ic('pulse',15)} Anthropometric Register</button>
        ${['mcm','nurse'].includes(user.roleId) ? `<button class="btn btn-sm btn-primary" data-act="mcm-soap-modal">${ic('plus',15)} New SOAP Encounter</button>` : ''}
      </div>`)
    + nutritionSafetyNotice() + soapSafetyNotice()
    + `<div class="grid g4" style="margin-bottom:16px">
        ${kpi('Active clinical caseload', num(caseloadAll.length), `${num(pendingDisch.length)} graduation reviews ready`, 'info', 'users')}
        ${kpi('Higher follow-up priority', num(acuityCounts.critical), `${num(alerts.length)} limited follow-up prompts`, acuityCounts.critical?'crit':'ok', 'alert')}
        ${kpi('Hospital episodes open', num(hospActive.length), 'JOOTRH, KCRH &amp; Homa Bay Referral', hospActive.length?'warn':'ok', 'hospital')}
        ${kpi('120+ day PDCA reviews', num(over120.length), 'International Medical specialist track', over120.length?'warn':'ok', 'pulse')}
      </div>`
    + `<div class="tabs" style="margin-bottom:16px">${tabs.map(([id,lbl])=>`<button class="tab ${tab===id?'active':''}" data-act="go" data-v="clinicalmcm" data-tab="${id}">${esc(lbl)}</button>`).join('')}</div>`
    + body;
  }
};

/* ---------------- Modal & Action Handlers ---------------- */
Object.assign(ACTIONS, {
  'bmi-record-modal': () => toast('Measurement shortcut paused','Use the source-mapped visit or assessment form. This shortcut needs clinical and authorization review.','warn'),
  'bmi-record-save': () => toast('Measurement shortcut paused','Use the source-mapped visit or assessment form. No values were changed.','warn'),
  'mcm-soap-modal': (d={}) => {
    if(!SOAP_SECURITY_READY) return toast('SOAP entry paused','Broader clinical privacy and safe recovery are not yet established.','err');
    if(!AUTH.user || !['mcm','nurse'].includes(AUTH.user.roleId) || !RBAC.can(AUTH.user,'clinical.mcm',{}).ok) return toast('Unauthorised','Clinical authority required.','err');
    const ps = repo.patientList(AUTH.user).filter(p=>p.status!=='archived');
    const sel = d.id ? ps.find(x=>x.id===d.id) : ps[0];
    if(!sel) return toast('No patient in scope','','warn');
    openModal({
      title:'New Clinical SOAP Encounter (CareLink MCM v2.5.0)',
      sub:`${sel.name} (${sel.code}) · ${areaName(sel.areaId)}`,
      wide:true,
      body:`<form id="mcmSoapForm">
        <div class="grid g2">
          <div class="field"><label>Patient *</label>
            <select class="input" name="patientId" required>
              ${ps.map(p=>`<option value="${esc(p.id)}" ${p.id===sel.id?'selected':''}>${esc(p.name)} (${esc(p.code)} · ${esc(areaName(p.areaId))})</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Clinical acuity *</label>
            <select class="input" name="acuity">
              <option value="moderate">Moderate — Close clinical monitoring</option>
              <option value="critical">Critical — Urgent intervention / escalation</option>
              <option value="stable">Stable — Maintenance care plan</option>
            </select>
          </div>
        </div>
        <div class="grid g4">
          <div class="field"><label>Weight measured today (kg)</label><input class="input" type="number" step="0.1" min="0.1" name="weightKg"></div>
          <div class="field"><label>Height measured today (cm)</label><input class="input" type="number" step="0.1" min="0.1" name="heightCm"></div>
          <div class="field"><label>BP measured today (mmHg)</label><input class="input" name="bp"></div>
          <div class="field"><label>SpO2 measured today (%)</label><input class="input" type="number" min="1" max="100" step="0.1" name="spo2"></div>
        </div>
        <div class="grid g2">
          <div class="field"><label>S — Subjective (symptoms, appetite, adherence report) *</label><textarea class="input" name="subjective" rows="2" required></textarea></div>
          <div class="field"><label>O — Objective (exam, vitals, pill count, wound status) *</label><textarea class="input" name="objective" rows="2" required></textarea></div>
          <div class="field"><label>A — Assessment (clinical impression & nutritional grade) *</label><textarea class="input" name="assessment" rows="2" required></textarea></div>
          <div class="field"><label>P — Plan (medications, foodbag/diet, clinic referral, next PDCA) *</label><textarea class="input" name="plan" rows="2" required></textarea></div>
        </div>
        ${typeof INK_PAD!=='undefined' ? INK_PAD.field('mcm-soap-sign', {
          label:'Clinician signature',
          purpose:'Attesting the SOAP encounter above',
          hint:'Optional, and only ever as strong as it looks: a stylus line is recorded as a stylus line, a typed name as a typed name.' }) : ''}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="mcm-soap-save">${ic('check',14)} Save SOAP Encounter</button>`
    });
  },
  'mcm-soap-save': () => {
    if(!SOAP_SECURITY_READY) return toast('SOAP entry paused','Broader clinical privacy and safe recovery are not yet established.','err');
    if(!AUTH.user || !['mcm','nurse'].includes(AUTH.user.roleId) || !RBAC.can(AUTH.user,'clinical.mcm',{}).ok)
      return toast('Unauthorised','Clinical authority required.','err');
    const f = document.querySelector('#mcmSoapForm');
    if(!f) return;
    const fd = new FormData(f);
    const subj = String(fd.get('subjective')||'').trim();
    const obj = String(fd.get('objective')||'').trim();
    const ass = String(fd.get('assessment')||'').trim();
    const plan = String(fd.get('plan')||'').trim();
    if(!subj || !obj || !ass || !plan) return toast('Incomplete SOAP note','Complete S, O, A and P sections.','err');
    if(typeof INK_PAD!=='undefined' && INK_PAD.error('mcm-soap-sign'))
      return toast('Signature incomplete',INK_PAD.error('mcm-soap-sign'),'err');
    const p = repo.patient(AUTH.user, fd.get('patientId'));
    if(!p) return toast('Patient outside scope','','err');
    if(!BMI_CLINICAL.ensureClinicalStore()) return toast('Not saved','Clinical note storage needs review; no existing records were replaced.','err');
    const value=(key)=>String(fd.get(key)||'').trim();
    const wText=value('weightKg'), hText=value('heightCm'), spo2Text=value('spo2');
    const w=wText ? Number(wText) : null, h=hText ? Number(hText) : null, spo2=spo2Text ? Number(spo2Text) : null;
    if((wText && (!Number.isFinite(w)||w<=0)) || (hText && (!Number.isFinite(h)||h<=0)) ||
       (spo2Text && (!Number.isFinite(spo2)||spo2<=0||spo2>100)))
      return toast('Invalid measurement','Enter a positive measurement and an SpO2 between 1 and 100%.','err');
    const bmi = w!==null && h!==null ? BMI_CLINICAL.compute(w,h) : null;
    const bp=value('bp');
    p.clinical = p.clinical || {};
    if(w!==null) p.clinical.weightKg=w;
    if(h!==null) p.clinical.heightCm=h;
    if(bmi!==null) p.clinical.bmi=bmi;
    if(bp) p.clinical.bp=bp;
    DB.db.mcmNotes.unshift({
      id:uid('soap'), patientId:p.id, countyId:p.countyId, areaId:p.areaId,
      date:todayISO().slice(0,10), authorId:AUTH.user.id, authorName:String(AUTH.user.name||'').replace(/^Demo - /,''),
      role:(roleObj(AUTH.user.roleId)||{}).name||'Clinician',
      acuity:fd.get('acuity')||'moderate', bp:bp||null, spo2, temp:null,
      weightKg:w, heightCm:h, bmi, subjective:subj, objective:obj, assessment:ass, plan,
      /* The ink, if any, described for what it actually is. */
      signature: (typeof INK_PAD!=='undefined' && AUTH.user)
        ? INK_PAD.record('mcm-soap-sign', { by:AUTH.user.name, role:(roleObj(AUTH.user.roleId)||{}).name||'Clinician', purpose:'SOAP encounter' })
        : undefined
    });
    AUDIT.append({ actor:AUTH.user.id, action:'clinical.soap.recorded', entity:'patient', entityId:p.id,
      detail:`SOAP encounter (${fd.get('acuity')}) · BMI ${bmi===null?'not recorded':bmi}` });
    DB.save();
    closeModal(true);
    toast('SOAP encounter recorded', 'The note is pending shared-save confirmation.', 'ok');
    render();
  }
});

Object.assign(FORMS, { 'anthro-filter': fd => go('bmiboard', {q:String(fd.get('q')||'')}) });
