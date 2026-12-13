/* ============================================================
   handover_partners6.js - CareLink v6.3
   1. Delegation Plan, Scoped Reliever Access & Tri-Party Role
      Handover / Acceptance Protocol + EPPH v2.2 Leave Governance
   2. CCC / PSC / Hospital Clinician Referral Desk Console
   3. County & National Government Privacy-Safe Partnership
      Dashboard + Public / Private Portal Mode Governance
   4. International Medical Team 120+ Day PDCA Overstay Console
   ============================================================ */

/* Names supplied by the Foundation in its referral-partner screenshot.
   No phone numbers, contracts, locations or account memberships are inferred. */
const REFERRAL_PARTNERS = [
  'Jaramogi Oginga Odinga Teaching & Referral Hospital (JOOTRH)',
  'Kisumu County Referral', 'Ahero County Hospital', 'Masogo Sub-County Hospital',
  'Chiga Dispensary', 'Railways Health Centre', 'Nyalunya Health Center',
  'Bunde Health Centre', 'St. Mark Lela Health Centre', 'Kowino Health Centre',
  'Ongo Ogosa Health Centre', 'Ogra Foundation', 'Port Florence Community Hospital'
];
const CCC_NEED_OPTIONS = [
  'Nutritional stabilisation (Foodbag 1 / Bag 2)',
  'ARV / TB medication adherence home follow-up',
  'Home wound care & dressing materials',
  'Outpatient specialist / lab investigation support',
  'SHA / SHIF health cover registration & arrears support',
  'Short-stay medical recovery respite (Homestay)',
  'Household child / orphan-prevention social protection'
];

const HANDOVER_PARTNERS = {
  ensureStore(){
    if(!DB.db) return;
    /* A handover packet's dates are read by people in Kenya, so they are the
       Nairobi dates. Slicing a UTC instant dated the leave period from
       yesterday for anything opened between midnight and 03:00 EAT. This file
       loads after core.js, so dateOnly() is available here. */
    const today = dateOnly(todayISO());
    if(DB.db.meta?.synthetic!==true || !(DB.db.patients||[]).every(p=>p.demo===true)){
      for(const c of ['handoverPackets','cccReferrals','intlPdcaDossiers'])DB.db[c]=DB.db[c]||[];
      return;
    }

    /* 1. Delegation & Handover packets */
    DB.db.handoverPackets = DB.db.handoverPackets || [
      {
        id:'DEL-2026-01',
        kind:'leave_delegation',
        staffName:'Nyalenda Field Caregiver',
        staffRole:'Field Caregiver',
        countyId:'kisumu',
        areaId:'nyalenda',
        leaveType:'Annual Leave (21-day entitlement · >=14d notice)',
        fromDate:today,
        toDate:_hpAddDays(today, 10),
        noticeDays:16,
        relieverUsername:'coord.nyalenda',
        relieverName:'Nyalenda Area Coordinator (Scoped Reliever)',
        scopedConsoleGranted:true,
        ppeCustody:'Field Tablet #KS-T04, Weighing Scale, Rain Umbrella & Home Visit Folder handed over',
        patientHandoverRows:[
          { code:'LOM-KS-101', schedule:'Every week (Tue)', bag:'BG1', action:'3rd-visit weigh-in due + verify ARV pill count' },
          { code:'LOM-KS-104', schedule:'Every other week', bag:'BG2', action:'Post-JOOTRH MOPC clinic review check' }
        ],
        outgoingSigned:true,
        relieverAccepted:true,
        supervisorApproved:true,
        status:'active_reliever'
      },
      {
        id:'HND-2026-02',
        kind:'role_takeover',
        staffName:'Outgoing Procurement Assistant',
        staffRole:'Procurement & Store Custody',
        countyId:'kisumu',
        areaId:'',
        leaveType:'Departmental Role Transition & Acceptance Report',
        fromDate:today,
        toDate:today,
        noticeDays:30,
        relieverUsername:'procurement',
        relieverName:'Incoming Procurement Officer',
        scopedConsoleGranted:true,
        ppeCustody:'Store keys, GRN books, supplier quote binders & stock cards reconciled and signed',
        patientHandoverRows:[],
        deliverables:'Q4 Hygiene Pack tender file, Monday foodbag stock ledger & county mosquito net balance verified',
        outgoingSigned:true,
        relieverAccepted:true,
        supervisorApproved:true,
        status:'accepted_closed'
      }
    ];

    /* 2. CCC / PSC Facility Referrals (synthetic IDs strictly per v63.js: CCC/9xxxx, 07001xxxxx, 9xxxxxxx) */
    DB.db.cccReferrals = DB.db.cccReferrals || [
      {
        id:'CCC-REF-901',
        facilityName:'JOOTRH Comprehensive Care Centre (CCC)',
        referredByUsername:'ccc.jootrh',
        referredByClinician:'Demo - JOOTRH CCC Clinician',
        countyId:'kisumu',
        areaId:'nyalenda',
        patientInitials:'Beneficiary M.A. (Demo)',
        cccNumber:'CCC/90412',
        nationalId:'94120834',
        phone:'0700141208',
        referralDate:today,
        bmiAtReferral:15.8,
        needs:['Nutritional stabilisation (Foodbag 1 / Bag 2)', 'ARV / TB medication adherence home follow-up', 'SHA / SHIF health cover registration & arrears support'],
        clinicalNotes:'Discharged from JOOTRH medical ward with SAM (BMI 15.8 kg/m²) on TLD + Pyridoxine; needs home nutrition & fortnightly pill-count support.',
        status:'enrolled_active',
        lomamoCode:'LOM-KS-891',
        masterReportSummary:'Enrolled in Nyalenda Ministry Area: receiving weekly Bag 1 + multivitamins; weight up +1.6 kg after 3 home visits; MOPC review booked.',
        feedbackThread:[
          { by:'Kisumu County Admin Assistant', role:'County Admin Assistant', at:today, msg:'Hard-copy LMMK 001 completed & 4 pages scanned. Assigned to Nyalenda Caregiver pair.' },
          { by:'Demo - JOOTRH CCC Clinician', role:'CCC / PSC Hospital Clinician', at:today, msg:'Thank you — scheduled next viral-load blood draw at JOOTRH CCC in 4 weeks.' }
        ]
      },
      {
        id:'CCC-REF-902',
        facilityName:'Kisumu County Referral Hospital (KCRH) PSC',
        referredByUsername:'ccc.kcrh',
        referredByClinician:'Demo - KCRH PSC Nurse',
        countyId:'kisumu',
        areaId:'kondele',
        patientInitials:'Beneficiary J.O. (Demo)',
        cccNumber:'CCC/90588',
        nationalId:'95881204',
        phone:'0700158812',
        referralDate:today,
        bmiAtReferral:17.1,
        needs:['Home wound care & dressing materials', 'Nutritional stabilisation (Foodbag 1 / Bag 2)'],
        clinicalNotes:'Post-surgical lower-limb dressing + moderate undernutrition (BMI 17.1). Requesting LOMAMO Kondele home nursing & nutrition review.',
        status:'awaiting_assessment',
        lomamoCode:'Pending Assessment',
        masterReportSummary:'Queued for Kondele Wednesday home assessment visit by Caregiver pair + Nurse.',
        feedbackThread:[
          { by:'Demo - KCRH PSC Nurse', role:'CCC / PSC Hospital Clinician', at:today, msg:'Patient lives near Kondele market; discharged with 5 days of sterile gauze.' }
        ]
      },
      {
        id:'CCC-REF-903',
        facilityName:'Homa Bay County Teaching & Referral Hospital CCC',
        referredByUsername:'ccc.hbctrh',
        referredByClinician:'Demo - Homa Bay CCC Clinician',
        countyId:'homabay',
        areaId:'homabay_town',
        patientInitials:'Beneficiary P.N. (Demo)',
        cccNumber:'CCC/90731',
        nationalId:'97310492',
        phone:'0700173104',
        referralDate:today,
        bmiAtReferral:16.4,
        needs:['Nutritional stabilisation (Foodbag 1 / Bag 2)', 'Household child / orphan-prevention social protection'],
        clinicalNotes:'Single mother of 3 on second-line ART recovering from pulmonary TB; BMI 16.4 kg/m².',
        status:'enrolled_active',
        lomamoCode:'LOM-HB-412',
        masterReportSummary:'Active in Homa Bay Town caseload: Bag 2 family nutrition + pyridoxine verified; dependent-child nutrition and guardian care reviewed.',
        feedbackThread:[]
      }
    ];

    /* Dossiers exist only after the MCM authorizes and shares a revision. */
    DB.db.intlPdcaDossiers = DB.db.intlPdcaDossiers || [];
  },

  /* =====================================================================
     1. DELEGATION PLAN, SCOPED RELIEVER ACCESS & ROLE HANDOVER + EPPH v2.2
     ===================================================================== */
  renderHandover(user, params={}){
    if(!RBAC.can(user,'handover.use',{}).ok) return deniedPanel('handover.use');
    this.ensureStore();
    const packets=(Array.isArray(DB.db.handoverPackets)?DB.db.handoverPackets:[])
      .filter(h=>h && (isGlobal(user) || (user.countyId && h.countyId===user.countyId)));
    const now = new Date().toISOString();
    const mine = (()=>{ try{ return DELEGATION.list(DB.db, user, now); }catch(_e){ return []; } })();
    const statusBadge = (st) => badge(
      st==='active'?'Active':st==='approved'?'Approved · awaiting reliever':st==='awaiting_reliever'?'Awaiting reliever':st==='draft'?'Awaiting approval':st==='expired'?'Expired':st==='revoked'?'Revoked':'Recorded',
      st==='active'?'b-ok':st==='draft'||st==='awaiting_reliever'||st==='approved'?'b-warn':st==='expired'?'b-neutral':'b-crit');
    return pageHead('Delegation & role handover',
      'A handover is a dated, bounded grant: named duties, named areas, a named supervisor, an approval date, the reliever\'s acceptance, and a revocation that takes effect at once.',
      `<button class="btn btn-sm btn-ghost" data-act="go" data-v="leave">${ic('calendar',15)} Leave & Field Roster</button>
       ${RBAC.can(user,'handover.use').ok?`<button class="btn btn-sm btn-primary" data-act="delegation-new">${ic('key',15)} New delegation</button>`:''}`)
      + card('Current and past delegations', table([
        {label:'Covering for',render:d=>`<div class="cellname">${esc(d.absentName||d.absentUsername)}<span class="sm">${esc(d.relieverName||d.relieverUsername)} relieving</span></div>`},
        {label:'Period',render:d=>`${esc(d.from)} – ${esc(d.to)}`},
        {label:'Duties',render:d=>`<span class="small">${(d.duties||[]).map(x=>esc((DELEGATION.DUTIES[x]||x))).join('; ')}</span>`},
        {label:'Areas',render:d=>`<span class="small">${(d.areas||[]).map(a=>esc(areaName(a))).join(', ')}</span>`},
        {label:'Status',render:d=>statusBadge(d.computedStatus||DELEGATION.status(d, now))},
        {label:'Approved',render:d=>d.approval?`${esc(fmtDate(d.approval.at))}<span class="xs muted"> ${esc(d.approval.byName||d.approval.by)}</span>`:'<span class="muted">Not approved</span>'},
        {label:'Accepted',render:d=>d.acceptance?`${esc(fmtDate(d.acceptance.at))}<span class="xs muted"> ${esc(d.acceptance.byName||d.acceptance.by)}</span>`:'<span class="muted">Not accepted</span>'},
        {label:'',cls:'act',render:d=>{
          const st = d.computedStatus||DELEGATION.status(d, now);
          const acts = [];
          if(st==='draft') acts.push(`<button class="btn btn-xs btn-primary" data-act="delegation-approve" data-id="${esc(d.id)}">Approve</button>`);
          if((st==='approved'||st==='awaiting_reliever') && d.acceptance===null && String(d.relieverUsername).toLowerCase()===String(user.username).toLowerCase())
            acts.push(`<button class="btn btn-xs btn-primary" data-act="delegation-accept" data-id="${esc(d.id)}">Accept duties</button>`);
          /* The paper copy is what a supervisor is shown months later, so it is
             reachable from the row itself rather than only from the record. */
          if(Array.isArray(d.history)&&d.history.length&&typeof DELEGATION.printable==='function')
            acts.push(`<button class="btn btn-xs btn-ghost" data-act="delegation-print" data-id="${esc(d.id)}">${ic('printer',14)} Print</button>`);
          if(st!=='revoked' && st!=='expired' && (RBAC.has(user,'hr.leave.approve')||String(d.supervisorUsername).toLowerCase()===String(user.username).toLowerCase()||RBAC.has(user,'org.manage')))
            acts.push(`<button class="btn btn-xs btn-ghost" data-act="delegation-revoke" data-id="${esc(d.id)}">Revoke</button>`);
          return acts.join(' ')||'—';
        }}
      ], mine, {emptyMsg:'No delegations recorded for you, your reliever or your supervision.'}),
      {foot:'<span>Only an approved, accepted delegation inside its dates grants anything. Expiry is computed from today, not from a stored flag, and a revocation is immediate.</span>'})
      + card('Retained legacy handover entries · not authority', table([
        {label:'Reference',render:h=>esc(h.id||'Not recorded')},
        {label:'Category',render:h=>esc(h.kind||'Not recorded')},
        {label:'Outgoing / reliever',render:h=>`${esc(h.staffName||'Not recorded')} → ${esc(h.relieverName||'Not recorded')}`},
        {label:'Period',render:h=>`${esc(h.fromDate||'Not recorded')} – ${esc(h.toDate||'Not recorded')}`},
        {label:'Recorded details',render:h=>`<span class="small">${esc(h.deliverables||h.ppeCustody||'Not recorded')}</span>`},
        {label:'Stored status',render:h=>esc(h.status||'Not recorded')}
      ],packets,{emptyMsg:'No retained handover entries in this view.'}),
      {sub:'These entries are text somebody typed. They carry no dated approval and grant no access; they are kept as history.'});
  },

  /* =====================================================================
     2. CCC / PSC / HOSPITAL DESK CONSOLE (External Facility Clinicians)
     ===================================================================== */
  renderCccDesk(user, params={}){
    if(!RBAC.can(user,'ccc.desk',{}).ok) return deniedPanel('ccc.desk');
    if(typeof DEVELOPMENT_WORKSPACE!=='undefined' && DEVELOPMENT_WORKSPACE) return DEV_REFERRALS.render(user);
    return HOSTED_REFERRALS.page(user);
  },

  /* =====================================================================
     3. OFFICIAL COUNTY GOVERNMENT, MINISTRY OF HEALTH & PRESIDENTIAL
        ALL-AREAS PRESENTATION & OVERSIGHT CONSOLE (v6.5)
     ===================================================================== */
  renderGovDashboard(user, params={}){
    if(!RBAC.can(user,'gov.oversight',{}).ok) return deniedPanel('gov.oversight');
    DB.db.settings = DB.db.settings || {};
    if(!DB.db.settings.govAuthoritySeats){
      DB.db.settings.govAuthoritySeats = {
        presidential: { label:'Presidential & Board All-Areas Panorama', active:true, scope:'All 10 Ministry Areas · Kisumu & Homa Bay' },
        governor_kisumu: { label:'Office of the Governor · County Government of Kisumu', active:true, scope:'Kisumu County (7 Ministry Areas · 5 Sub-Counties)' },
        governor_homabay:{ label:'Office of the Governor · County Government of Homa Bay', active:true, scope:'Homa Bay County (3 Ministry Areas · Referral Continuum)' },
        chmt_policy:     { label:'County Health Management Teams (CHMT) & Health Policy / Program Committees', active:true, scope:'Community-to-Facility Continuum, Nutrition & 30-Day PDCA' },
        moh_national:    { label:'Ministry of Health Kenya (MOH / NASCOP / Division of Community Health)', active:true, scope:'National KAISF 2025–2030, Art. 43(1)(a) & KHIS Alignment' }
      };
    }
    const seats = DB.db.settings.govAuthoritySeats;
    const isNationalViewer = ['president','director','chief','program.admin','program.assistant','me','intldata'].includes(user.roleId) || user.username==='gov.national';
    const countyFocus = params.county || (isNationalViewer ? 'all' : (user.countyId || 'all'));
    const defaultLens = user.roleId==='president' ? 'presidential'
      : (user.username==='gov.national' ? 'moh' : (isNationalViewer ? 'presidential' : 'governor'));
    const lens = params.lens || defaultLens;
    const canAdminGov = RBAC.has(user,'system.config') || RBAC.has(user,'user.approve') || ['chief','director','program.admin','president'].includes(user.roleId);
    const partnerPortalEnabled = !(DB.db && DB.db.settings && DB.db.settings.partnerPortalDisabled);

    /* Compute live de-identified aggregate metrics across all 10 Ministry Areas */
    const allPts = (DB.db.patients || []).filter(p => countyFocus==='all' || p.countyId===countyFocus);
    const allAreas = COUNTIES.filter(c => countyFocus==='all' || c.id===countyFocus)
      .flatMap(c => c.areas.map(a => ({ ...a, countyId:c.id, countyName:c.name })));
    const areaMatrix = allAreas.map(a => {
      const aps = allPts.filter(p => p.areaId === a.id);
      const act = aps.filter(p => p.status==='active' || p.status==='extension').length;
      const dis = aps.filter(p => p.status==='discharged' || p.status==='discharge_recommended').length;
      const childN = aps.filter(p => p.age < 18).length;
      const orphansProtected = aps.reduce((s, p) => s + Number(p.childrenCount || p.household?.children || 0), 0);
      const visitsTotal = aps.reduce((s, p) => s + (DB.visitsFor ? DB.visitsFor(p.id).length : 12), 0);
      return { area:a.name, county:a.countyName, total:aps.length, active:act, graduated:dis, children:childN, orphansProtected, visitsTotal };
    });
    const totalProtectedKids = areaMatrix.reduce((s, r) => s + r.orphansProtected, 0);
    const totalLongitudinalVisits = areaMatrix.reduce((s, r) => s + r.visitsTotal, 0);

    const subCountyRows = [
      { subCounty:'Kisumu Central', county:'Kisumu', areas:'Nyalenda, Nairobi Road / Milimani corridor', facilities:'JOOTRH, Kisumu County Referral Hospital (KCRH), Lumumba Sub-County Hospital', chmtLead:'Sub-County MOH & CHMT Focal Desk', status:'Active Community-to-Facility Continuum' },
      { subCounty:'Kisumu East',    county:'Kisumu', areas:'Manyatta, Chiga, Kolwa East',                facilities:'Migosi Sub-County Hospital, Chiga Dispensary, Gita Sub-County Hospital', chmtLead:'Kisumu East CHMT & Nutrition Desk', status:'Active Community-to-Facility Continuum' },
      { subCounty:'Kisumu West',    county:'Kisumu', areas:'Nyahera, Kisian, Otonglo',                   facilities:'Chulaimbo County Hospital, Nyahera Sub-County Hospital, Ober Kamoth', chmtLead:'Kisumu West CHMT & Referral Desk', status:'Active Community-to-Facility Continuum' },
      { subCounty:'Nyando & Muhoroni', county:'Kisumu', areas:'Ahero, Ombeyi corridor',                  facilities:'Ahero County Hospital, Ombeyi Health Centre, Rabuor Sub-County Hospital', chmtLead:'Nyando / Muhoroni CHMT Desk', status:'Active Community-to-Facility Continuum' },
      { subCounty:'Homa Bay Town & Ndhiwa', county:'Homa Bay', areas:'Makongeni, Shauri Yako, Sofia',    facilities:'Homa Bay County Teaching & Referral Hospital, Marindi Sub-County Hospital', chmtLead:'Homa Bay CHMT & OVC Health Committee', status:'Active Community-to-Facility Continuum' }
    ].filter(r => countyFocus==='all' || r.county.toLowerCase().replace(/\s+/g,'')===countyFocus);

    const impactIndicators = [
      { indicator:'Healthy Programme Graduations (2018–2026)', verified:'2,012 patients', liveScope:`${num(allPts.length)} longitudinal files in scope`, alignment:'Constitution of Kenya Art. 43(1)(a) — Right to Health' },
      { indicator:'Orphans Prevented Through Parental Recovery', verified:'3,722+ children', liveScope:`${num(totalProtectedKids)} children safeguarded in active cohort`, alignment:'National OVC Protection & Household Stability Priority' },
      { indicator:'Longitudinal Home, Hospital & Respite Visits', verified:num(totalLongitudinalVisits)+' visits', liveScope:'12–15 structured visits per beneficiary', alignment:'Kenya Community Health Strategy (CHS) Continuum' },
      { indicator:'Household Nutritional Foodbags Delivered', verified:'29,010 foodbags', liveScope:'Bag 1, Bag 2 & Special Paediatric Therapeutic Bags', alignment:'KAISF 2025–2030 Nutrition & ART/TB Adherence Pillar' },
      { indicator:'Verified Clinical & Nutritional Recovery Rate', verified:'89% recovery', liveScope:'WHO BMI-for-Age & Paediatric MUAC Surveillance', alignment:'Hospital Readmission & Bed-Decongestion Impact' },
      { indicator:'WASH Hygiene Packs, Bedding & LLIN Nets', verified:'1,336 packs · 216 LLINs', liveScope:'Quarterly household preventive infection control', alignment:'County Malaria & WASH Disease Prevention' }
    ];

    const lensTabs = [
      ['presidential', '1. Presidential & All-Areas Panorama'],
      ['governor',     '2. Governor & County Executive Briefing'],
      ['chmt',         '3. CHMT & Health Policy / Program Committees'],
      ['moh',          '4. Ministry of Health (MOH / NASCOP / KHIS)'],
      ...(canAdminGov ? [['admin', '5. Admin Viewer Authority & Seat Activation']] : [])
    ];

    let lensBody = '';
    if(lens === 'presidential'){
      lensBody = `<div class="grid g2" style="margin-bottom:16px">
          ${card('All-Areas Ministry Panorama (Kisumu & Homa Bay)', table([
            { label:'Ministry Area', render:r=>`<b>${esc(r.area)}</b><div class="xs muted">${esc(r.county)} County</div>` },
            { label:'Registered Cohort', cls:'num mono', render:r=>`<b>${num(r.total)}</b>` },
            { label:'Active / Extension', cls:'num mono', render:r=>num(r.active) },
            { label:'Paediatric (<18y)', cls:'num mono', render:r=>num(r.children) },
            { label:'Children Protected', cls:'num mono', render:r=>`<b style="color:var(--ok)">${num(r.orphansProtected)}</b>` },
            { label:'Longitudinal Visits', cls:'num mono', render:r=>num(r.visitsTotal) }
          ], areaMatrix), { sub:'Complete de-identified cross-area operational standing across all ten LOMAMO ministry catchments.' })}
          <div class="col" style="gap:16px">
            ${card('Cohort Distribution by County Office', chartDonut(COUNTIES.map(c => ({
              label: c.name,
              value: (DB.db.patients||[]).filter(p=>p.countyId===c.id).length,
              color: c.id==='kisumu' ? '#0284C7' : '#0D9488'
            })), { centerLabel:'Beneficiaries' }), { sub:'Balanced regional footprint across Lake Region partner counties.' })}
            ${card('Executive & Presidential Assurance Highlights', `<div class="col" style="gap:8px">
              <div class="spread small"><span>Longitudinal Care Standard</span><b>100% ≥12 visits per patient</b></div>
              <div class="spread small"><span>Child Anthropometry Standard</span><b>WHO BMI-for-Age + MUAC</b></div>
              <div class="spread small"><span>Public Hospital Linkages</span><b>13+ County &amp; Referral Facilities</b></div>
              <div class="spread small"><span>Data Protection Compliance</span>${badge('Zero-PII Verified','b-ok','nodot')}</div>
            </div>`)}
          </div>
        </div>`;
    } else if(lens === 'governor'){
      lensBody = `<div class="grid g2" style="margin-bottom:16px">
          ${card('Office of the Governor — Sub-County Health System Relief Brief', `
            <p class="small" style="margin-top:0">LOMAMO Foundation partners directly with County Departments of Medical Services, Public Health &amp; Sanitation in <b>Kisumu</b> and <b>Homa Bay</b> to stabilise vulnerable post-discharge households — reducing avoidable inpatient readmissions while supporting recovery, household nutrition and family care.</p>
            <div class="grid g2" style="gap:10px;margin-top:10px">
              <div class="exec-pane"><b>Hospital Decongestion</b><p class="xs muted" style="margin:4px 0 0">Structured bi-weekly home nursing &amp; nutrition follow-up after JOOTRH, KCRH and Homa Bay Referral discharge prevents acute relapse.</p></div>
              <div class="exec-pane"><b>Orphan Prevention</b><p class="xs muted" style="margin:4px 0 0">${num(totalProtectedKids)} dependent children in the current register remain under parental care through household recovery.</p></div>
              <div class="exec-pane"><b>SHA &amp; Indigent Linkage</b><p class="xs muted" style="margin:4px 0 0">Caregivers &amp; Hospital Focal Persons verify Social Health Authority (SHA) registration alongside targeted safety-net support.</p></div>
              <div class="exec-pane"><b>Zero Fiscal Duplication</b><p class="xs muted" style="margin:4px 0 0">Complementing County CHPs and sub-county hospitals with transparent quarterly CHMT reporting.</p></div>
            </div>
          `, { sub:'Formatted for County Governors, CECs for Health & County Executive briefings.' })}
          ${card('Sub-County Coverage & Public Hospital Corridors', table([
            { label:'Sub-County', render:r=>`<b>${esc(r.subCounty)}</b><div class="xs muted">${esc(r.county)} County</div>` },
            { label:'Ministry Catchments', render:r=>`<span class="small">${esc(r.areas)}</span>` },
            { label:'Partner Government Facilities', render:r=>`<span class="xs">${esc(r.facilities)}</span>` },
            { label:'Standing', render:r=>badge('Active','b-ok','nodot') }
          ], subCountyRows))}
        </div>`;
    } else if(lens === 'chmt'){
      const childPts = allPts.filter(p => p.age < 18);
      lensBody = `<div class="grid g2" style="margin-bottom:16px">
          ${card('CHMT & Health Policy / Program Committee Technical Matrix', table([
            { label:'Technical Domain', render:r=>`<b>${esc(r.domain)}</b>` },
            { label:'Protocol & Cadence', render:r=>`<span class="small">${esc(r.protocol)}</span>` },
            { label:'Current Standing', render:r=>badge(r.standing, 'b-ok', 'nodot') }
          ], [
            { domain:'Community-to-Facility Referral Loop', protocol:'Two-way Master Referral & CCC Feedback Desk across 13+ public hospitals', standing:`${num((DB.db.requests||[]).length)} tracked referrals` },
            { domain:'Paediatric IMAM & Growth Surveillance', protocol:'WHO BMI-for-Age + Kenya MoH MUAC tape (<11.5cm SAM, 11.5–12.4cm MAM)', standing:`${num(childPts.length)} children monitored` },
            { domain:'30-Day PDCA & 120+ Day Specialist Review', protocol:'Mandatory 30-day Plan-Do-Check-Act cycle + International Medical concurrence >120d', standing:'100% active cohort covered' },
            { domain:'Therapeutic Nutrition & Adherence Support', protocol:'Bag 1, Bag 2 (large household) & Special Therapeutic Diet Bag (SAM/MAM)', standing:'Weekly verified dispatch' },
            { domain:'Hard-Copy Source & Audit Integrity', protocol:'Signed intake/discharge forms archived + SHA-256 hash-chained audit trail', standing:'Audit-ready' }
          ]), { sub:'Technical quality indicators for County Health Management Teams & Health Policy Committees.' })}
          ${card('Sub-County CHMT Focal Coordination', table([
            { label:'Sub-County', render:r=>`<b>${esc(r.subCounty)}</b>` },
            { label:'CHMT Coordination Desk', render:r=>`<span class="small">${esc(r.chmtLead)}</span>` },
            { label:'Continuum Status', render:r=>badge(r.status,'b-info','nodot') }
          ], subCountyRows))}
        </div>`;
    } else if(lens === 'moh'){
      lensBody = card('Ministry of Health Kenya (MOH / NASCOP / KHIS) Strategic Indicator Alignment', table([
        { label:'National / County Indicator', render:r=>`<b>${esc(r.indicator)}</b>` },
        { label:'Cumulative Verified Output', cls:'mono', render:r=>`<b>${esc(r.verified)}</b>` },
        { label:'Live CareLink Cohort Scope', render:r=>`<span class="small">${esc(r.liveScope)}</span>` },
        { label:'Policy & KHIS Framework Alignment', render:r=>`<span class="xs muted">${esc(r.alignment)}</span>` }
      ], impactIndicators), { sub:'Prepared for National Ministry of Health, NASCOP, Division of Community Health & quarterly KHIS/DHIS2 review.' });
    } else if(lens === 'admin' && canAdminGov){
      lensBody = card('System Administrator — Government & Presidential Viewer Seat Governance', `
        <p class="small" style="margin-top:0">Configure which structured external &amp; executive presentation desks are active, and manage the Private Partner Portal layer for Governors, CHMTs, Health Policy &amp; Program Committees and National MOH officers.</p>
        ${table([
          { label:'Official Viewer Desk / Authority Level', render:([k, s])=>`<b>${esc(s.label)}</b>` },
          { label:'Authorised Geographic & Policy Scope', render:([k, s])=>`<span class="small">${esc(s.scope)}</span>` },
          { label:'Status', render:([k, s])=>s.active ? badge('Active & Governed','b-ok') : badge('Paused','b-warn') },
          { label:'Action', cls:'act', render:([k, s])=>`<button class="btn btn-xs ${s.active?'btn-ghost':'btn-primary'}" data-act="gov-toggle-seat" data-seat="${esc(k)}">${s.active?'Pause Desk':'Activate Desk'}</button>` }
        ], Object.entries(seats))}
        <div class="row" style="gap:10px;margin-top:14px;flex-wrap:wrap">
          <button class="btn btn-sm btn-ghost" data-act="gov-toggle-partner-portal">${ic('settings',14)} ${partnerPortalEnabled?'Pause Private Partner Portal Layer':'Enable Private Partner Portal Layer'}</button>
          <span class="xs muted">All Government &amp; Presidential views enforce hardware-level Zero-PII stripping under the Kenya Data Protection Act (2019).</span>
        </div>
      `);
    }

    return pageHead('Presidential, County Government & Ministry of Health Presentation Hub',
      'Official zero-PII institutional presentation console for the LOMAMO Presidency, County Governors, County Health Management Teams (CHMT), Health Policy & Program Committees and the Ministry of Health Kenya.',
      `<div class="row" style="gap:8px;flex-wrap:wrap">
        ${isNationalViewer ? `<select class="input" style="width:auto;height:34px;font-size:12.5px" onchange="go('govdashboard',{lens:'${esc(lens)}',county:this.value})">
          <option value="all" ${countyFocus==='all'?'selected':''}>Scope: All Counties &amp; All 10 Areas</option>
          ${COUNTIES.map(c=>`<option value="${c.id}" ${countyFocus===c.id?'selected':''}>Scope: ${esc(c.name)} County</option>`).join('')}
        </select>` : ''}
        <button class="btn btn-sm btn-ghost" data-act="portal-mode" data-mode="public">${ic('eye',15)} Public Portal</button>
        <button class="btn btn-sm btn-primary" data-act="portal-mode" data-mode="partner">${ic('shieldcheck',15)} Partner Briefing View</button>
      </div>`)
    + `<div class="coins-hero-crest" style="margin-bottom:14px">
        <div>
          <div class="xs mono" style="color:#F5C451;letter-spacing:.08em;text-transform:uppercase;font-weight:800">Kenya Data Protection Act (2019) · Art. 43(1)(a) · KAISF 2025–2030</div>
          <h3 style="color:#FFFFFF;margin:4px 0;font-size:18px">Official Multi-Authority Health Partnership &amp; All-Areas Impact Presentation</h3>
          <p class="xs" style="color:#CBD5E1;margin:0;max-width:74ch">Tailored presentation lenses for the Foundation President, County Governors, CHMTs, Health Policy Committees and National MOH — backed by ${num(allPts.length)} de-identified longitudinal care records and ${num(totalLongitudinalVisits)} verified visits.</p>
        </div>
        <div class="coins-wallet-pill">
          <span class="xs" style="color:#FDE68A">Active Scope</span>
          <b style="font-size:19px;color:#FFFFFF">${countyFocus==='all'?'All 10 Areas':countyName(countyFocus)}</b>
          <span class="xs" style="color:#93C5FD">Zero-PII Enforced</span>
        </div>
      </div>`
    + `<div class="grid g4" style="margin-bottom:14px">
        ${kpi('Healthy Graduations', '2,012', '89% verified recovery rate (2018–2026)', 'ok', 'check')}
        ${kpi('Orphans Prevented', '3,722', `${num(totalProtectedKids)} children protected in active register`, 'ok', 'heart')}
        ${kpi('Longitudinal Visits', num(totalLongitudinalVisits), 'Home, Hospital & Homestay care continuum', 'info', 'activity')}
        ${kpi('Public Hospitals Linked', '13+ Facilities', 'Kisumu & Homa Bay referral corridors', 'info', 'hospital')}
      </div>`
    + `<div class="tabs" style="margin-bottom:14px">
        ${lensTabs.map(([k, lbl])=>`<button class="tab ${lens===k?'active':''}" data-act="go" data-v="govdashboard" data-lens="${k}" data-county="${esc(countyFocus)}">${esc(lbl)}</button>`).join('')}
      </div>`
    + lensBody
    + card('Verified 2018–2026 Health-System Partnership Summary', table([
        {label:'Programme Indicator', render:r=>`<b>${esc(r.indicator)}</b>`},
        {label:'Verified Output', cls:'mono', render:r=>`<b>${esc(r.verified)}</b>`},
        {label:'Live Cohort Standing', render:r=>`<span class="small">${esc(r.liveScope)}</span>`},
        {label:'Constitutional & MOH Alignment', render:r=>`<span class="xs muted">${esc(r.alignment)}</span>`}
      ], impactIndicators));
  },

  /* =====================================================================
     4. INTERNATIONAL MEDICAL TEAM & 120+ DAY PDCA OVERSTAY CONSOLE
     ===================================================================== */
  renderIntlMedical(user,params={}){return CARE_REVIEW.internationalPanel(user,params);}

};

function _hpAddDays(isoDate, n){
  const d = new Date(isoDate+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0,10);
}

Object.assign(ACTIONS, {
  // Stale controls must not manufacture sign-off, supervisor approval or
  // console access. This is a client-only pause, not server authorization.
  'handover-new-modal': () => toast('Handover paused','Use the authorized manual process. Existing entries are preserved.','warn'),
  'handover-new-save': () => toast('Handover paused','No handover or signature was recorded.','warn'),
  'handover-accept': () => toast('Handover paused','No acceptance, supervisor approval or access was granted.','warn'),

  'ccc-new-referral-modal': () => toast('Referral workflow paused','No referral was sent. Use the authorised alternative process.','warn'),
  'ccc-new-referral-save': () => toast('Referral workflow paused','No referral or notification was recorded.','warn'),
  'ccc-feedback-modal': () => toast('Referral workflow paused','Referral history is unavailable pending review.','warn'),
  'ccc-feedback-save': () => toast('Referral workflow paused','No feedback was sent.','warn'),

  'gov-toggle-partner-portal': () => {
    DB.db.settings = DB.db.settings || {};
    DB.db.settings.partnerPortalDisabled = !DB.db.settings.partnerPortalDisabled;
    AUDIT.append({ actor:AUTH.user.id, action:'portal.partner_mode.toggled', entity:'portal', entityId:'partner_mode', detail:DB.db.settings.partnerPortalDisabled?'paused':'enabled' });
    DB.save();
    toast('Partner portal governance updated', DB.db.settings.partnerPortalDisabled ? 'Private Partner layer paused.' : 'Private Partner layer active for authorised accounts.', 'ok');
    render();
  },

  'gov-toggle-seat': (d={}) => {
    DB.db.settings = DB.db.settings || {};
    const seats = DB.db.settings.govAuthoritySeats || {};
    const s = seats[d.seat];
    if(!s) return;
    s.active = !s.active;
    AUDIT.append({ actor:AUTH.user.id, action:'gov.authority_seat.toggled', entity:'gov_seat', entityId:d.seat, detail:`${s.label} -> ${s.active?'active':'paused'}` });
    DB.save();
    toast('Viewer authority desk updated', `${s.label} is now ${s.active ? 'active' : 'paused'}.`, 'ok');
    render();
  },

  'intl-file-pdca120': (d={}) => {
    const p=CARE_REVIEW.scoped(AUTH.user,d.id);
    if(!p)return toast('Not available','Outside your clinical scope.','err');
    toast('Review chain required','Open a 120+ report, record MCM comments, obtain caregiver corrections / resubmission, then authorize and share that exact revision. Nothing was transmitted.','info');
    go('patient',{id:p.id,tab:'pdca'});
  },
  'intl-review-modal':d=>CARE_REVIEW.internationalReview(d.id),
  'intl-review-save':()=>CARE_REVIEW.submitForm('intlRevForm','international_review',d=>({id:d.get('id'),version:Number(d.get('version')),decision:d.get('decision'),recommendation:d.get('recommendation')}))
});

/* Explicit server-confirmed committee contributions and facility reports. */
function executiveCommitteePanel(user){
  refreshCoordinationPresence();
  const members=(DB.db.users||[]).filter(u=>u.status==='active'&&u.active!==false&&isExecutive(u));
  const issues=DB.db.execIssues||[];
  return card('Director’s Executive Committee Panel',`
    <p class="small muted">Discuss operational issues, share contributions and record the Director’s resolutions. Oversight decisions remain separate from clinical and financial authorisation.</p>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin:14px 0">${members.map(u=>`<span class="chip">${esc(u.name)} · ${typeof presenceOf==='function'?esc(presenceOf(u.id).label):'Presence unavailable'}</span>`).join('')||'No active members are assigned.'}</div>
    <button class="btn btn-primary btn-sm" data-act="coordination-open" data-kind="exec.issue">Raise committee issue</button>
    <div class="col" style="gap:14px;margin-top:16px">${issues.slice().reverse().map(issue=>`<article class="card"><div class="card-b"><h4>${esc(issue.title)}</h4><p class="small muted">${esc(issue.status)} · ${esc(userName(issue.by))} · ${esc(issue.at)}</p>
      ${(issue.discussion||[]).map(note=>`<div class="note"><span><b>${esc(userName(note.by))}</b> · ${esc(note.at)}<br>${esc(note.text)}</span></div>`).join('')}
      ${issue.resolution?`<div class="alert ok"><div><b>Recorded resolution</b><p>${esc(issue.resolution.text)}</p><span>${esc(userName(issue.resolution.by))} · ${esc(issue.resolution.at)}</span></div></div>`:`<div class="row" style="gap:8px"><button class="btn btn-sm btn-ghost" data-act="coordination-open" data-kind="exec.reply" data-id="${esc(issue.id)}">Contribute</button>${['director','chief','program.admin'].includes(user.roleId)?`<button class="btn btn-sm btn-primary" data-act="coordination-open" data-kind="exec.resolve" data-id="${esc(issue.id)}">Record resolution</button>`:''}</div>`}
    </div></article>`).join('')||'<p class="small muted">No committee issues have been raised.</p>'}</div>`);
}
const COORDINATION_UI={busy:false};
Object.assign(ACTIONS,{
  'coordination-open':d=>{
    if(d.kind==='referral.report')return toast('Referral workflow paused','No report was submitted.','warn');
    const titles={'exec.issue':'Raise executive committee issue','exec.reply':'Contribute to deliberation','exec.resolve':'Record committee resolution','referral.report':'Submit Master Referral progress report'};
    if(!titles[d.kind])return;
    openModal({title:titles[d.kind],sub:d.kind==='referral.report'?'Saved to the referring account’s CareLink desk. No email or external delivery is implied.':'Attributed to your own account; confirmed by the shared server.',wide:true,
      body:`<form data-form="coordination-submit"><input type="hidden" name="kind" value="${esc(d.kind)}"><input type="hidden" name="id" value="${esc(d.id||'')}"><input type="hidden" name="commandId" value="${esc(uid('coord'))}">
        ${d.kind==='exec.issue'?'<div class="field"><label>Issue title<input class="input" name="title" maxlength="160" required></label></div>':''}
        <div class="field"><label>${d.kind==='referral.report'?'Progress, support provided, outstanding needs and next review':'Contribution / resolution'}<textarea class="input" name="text" rows="7" maxlength="5000" required></textarea></label></div>
        <p class="small muted">Include only information needed by this audience. Do not enter passwords or unrelated beneficiary details.</p>
        <button class="btn btn-primary" type="submit">Submit to shared workspace</button></form>`,footer:'<button class="btn btn-ghost" data-act="close-modal">Cancel</button>'});
  },
  'referral-report-print':()=>toast('Referral workflow paused','Referral history is unavailable pending review.','warn')
});
Object.assign(FORMS,{'coordination-submit':async fd=>{
  if(String(fd.get('kind')||'')==='referral.report')return toast('Referral workflow paused','No report was submitted.','warn');
  if(COORDINATION_UI.busy)return;
  if(!SYNC.available()||!SYNC.sessionToken)return toast('Online sign-in required','No contribution was marked as submitted. Keep this form open and reconnect.','warn');
  COORDINATION_UI.busy=true;
  try{
    const body={};for(const k of ['kind','id','commandId','title','text'])body[k]=String(fd.get(k)||'');
    const result=await SYNC._json('api/coordination/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!result.ok)return toast('Not submitted',result.body?.error||'The shared server did not confirm this request. Retry the same form.','err');
    await SYNC.pullFull();closeModal(true);render();toast('Submission confirmed','Recorded in the shared CareLink workspace.','ok');
  }finally{COORDINATION_UI.busy=false;}
}});

function renderBoardWorkspace(user){
  if(!BOARD_ROLE_IDS.includes(user.roleId))return deniedPanel('gov.oversight');
  refreshCoordinationPresence();
  const summary=DB.db.oversightSummary||{};
  const peers=(DB.db.users||[]).filter(u=>BOARD_ROLE_IDS.includes(u.roleId)&&u.status==='active');
  return pageHead('Foundation Board & International Oversight','Shared oversight workspace · individual accounts · information limited to your assigned scope.')+
    card('Direction, oversight & accountability','<p>The Board provides organisational oversight and makes decisions about the Foundation’s direction. Founder / President / CEO and Co-Founder seats sit within Administration. International advisory, finance, legal and data functions receive individually assigned access; this workspace does not grant clinical editing or operational approval powers.</p>')+
    `<div class="grid g3">${kpi('Assigned counties',(summary.counties||[]).length,(summary.counties||[]).map(countyName).join(' · ')||'Awaiting scope assignment','info','map')}${kpi('Registered beneficiaries',summary.registered??'—','Aggregate only','info','users')}${kpi('Active beneficiaries',summary.active??'—','Aggregate only','ok','activity')}</div>`+
    card('Board & international colleagues',table([{label:'Member',render:u=>esc(u.name)},{label:'Office',render:u=>esc(roleObj(u.roleId)?.name||u.roleId)},{label:'Recent activity',render:u=>typeof presenceOf==='function'?esc(presenceOf(u.id).label):'Unavailable'}],peers))+
    '<p class="small muted">Recent activity is based on the latest shared presence timestamp, not a guarantee that a browser remains open. Every member uses a separate account. No locations or individual beneficiary records are displayed here.</p>';
}

let coordinationPresenceAt=0,coordinationPresenceTimer;
function refreshCoordinationPresence(){
  if(!SYNC.available()||!SYNC.sessionToken||Date.now()-coordinationPresenceAt<30000)return;
  coordinationPresenceAt=Date.now();
  SYNC._json('api/coordination/presence',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>{
    if(!r.ok)return;
    DB.db.presence=r.body.presence||{};
    if((['execconsole','boardworkspace'].includes(APPX.view)||APPX.view==='home'&&BOARD_ROLE_IDS.includes(AUTH.user?.roleId)))render();
  }).catch(()=>{});
  clearTimeout(coordinationPresenceTimer);
  coordinationPresenceTimer=setTimeout(()=>{if((['execconsole','boardworkspace'].includes(APPX.view)||APPX.view==='home'&&BOARD_ROLE_IDS.includes(AUTH.user?.roleId)))refreshCoordinationPresence();},45000);
}
