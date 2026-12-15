/* ============================================================
   care6_flows.js - LOMAMO C-DIMS v6 Clinical, Governance,
   Demo-Switch & Role-Contextual Workspace Extensions
   ============================================================ */

/* ------------------------------------------------------------
   1. PAT_DISCHARGE - Patient Programme Discharge Summary &
      Structured Discharge Referral Option
   ------------------------------------------------------------ */
/* Local bridge helpers mapping cleanly onto CareLink v6 core.js / ui.js APIs */
const _c6Iso = d => dateOnly(d || new Date());
const _c6AddDays = (d, n) => new Date(new Date(d || new Date()).getTime() + n * DAY);
const _c6Age = (dob, age) => (age !== undefined && age !== null)
  ? age
  : (dob ? Math.max(0, Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * DAY))) : '-');
const _c6Modal = (title, body, width) => openModal({ title, body, wide: width === 'w-lg' });
const _c6Audit = (action, entityId, detail) => {
  if(typeof AUDIT !== 'undefined' && AUDIT.append){
    AUDIT.append({ actor: (AUTH.user && AUTH.user.id) || 'system', action, entity: 'workflow', entityId: String(entityId||'system'), detail: String(detail||'') });
  }
};
const _c6Notify = (userId, title, body, kind) => {
  if(userId && typeof notify === 'function') notify(userId, title, body || '', kind || 'info');
};
const _c6UnreadCount = (user) => {
  if(!user || !DB.db) return 0;
  return (DB.db.messages || []).filter(m => Array.isArray(m.to) && m.to.includes(user.id) && !(m.readBy || []).includes(user.id)).length;
};

const PAT_DISCHARGE = {
  PATHWAYS: [
    { id:'graduated', label:'Graduated - Clinically & Household Stable' },
    { id:'referred_facility', label:'Discharged with Continuing Facility Referral' },
    { id:'referred_community', label:'Discharged to Community Health Unit / Partner Follow-Up' },
    { id:'transferred', label:'Relocated / Transferred with Full Clinical Handover' }
  ],
  DEST_TYPES: [
    'County / National Referral Hospital',
    'Sub-County or Faith-Based Hospital',
    'Primary Health Facility / Dispensary',
    'Physiotherapy & Rehabilitation Centre',
    'Community Health Unit (CHU / CHV)',
    'Partner OVC / Social Protection Programme'
  ],
  CLINICS: [
    'MOPC (Medical Outpatient Clinic)',
    'GOPC (Gynaecology Outpatient Clinic)',
    'SOPC (Surgical Outpatient Clinic)',
    'POPC (Paediatric Outpatient Clinic)',
    'Physiotherapy & Occupational Therapy',
    'Comprehensive Care / TB Clinic (CCC)',
    'Oncology / Palliative Review Clinic',
    'Nutrition & Maternal Child Health Clinic',
    'Community Household Wellness Follow-Up'
  ],

  referralFieldsHTML(p){
    const r = (p && p.dischargeReferral) || {};
    return `
      <div class="divider"></div>
      <div class="alert a-info" style="margin-bottom:10px">
        ${ic('send',16)}
        <div><b>Discharge Pathway & Continuing Care Referral Option</b>
          <div class="xs">Select whether this patient graduates independently or requires a structured clinical / partner referral upon discharge.</div>
        </div>
      </div>
      <div class="form-row">
        <div class="fg"><label>Discharge pathway</label>
          <select name="dischargePathway">
            <option value="">Not recorded / select after assessment</option>
            ${PAT_DISCHARGE.PATHWAYS.map(x=>`<option value="${x.id}" ${r.pathway===x.id?'selected':''}>${esc(x.label)}</option>`).join('')}
          </select>
        </div>
        <div class="fg"><label>Include formal continuing-care referral?</label>
          <select name="referralRequired">
            <option value="">Not recorded / select after assessment</option>
            <option value="yes" ${r.required===true?'selected':''}>Yes - Issue discharge referral handover</option>
            <option value="no" ${r.required===false?'selected':''}>No - Self-care graduation without external referral</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="fg"><label>Referral destination category</label>
          <select name="referralDestType">
            <option value="">Not recorded / select after assessment</option>
            ${PAT_DISCHARGE.DEST_TYPES.map(t=>`<option value="${esc(t)}" ${r.destType===t?'selected':''}>${esc(t)}</option>`).join('')}
          </select>
        </div>
        <div class="fg"><label>Target outpatient / review clinic</label>
          <select name="referralClinic">
            <option value="">Not recorded / select after assessment</option>
            ${PAT_DISCHARGE.CLINICS.map(c=>`<option value="${esc(c)}" ${r.clinic===c?'selected':''}>${esc(c)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="fg"><label>Receiving hospital, facility or partner organisation</label>
          <input name="receivingFacility" value="${esc(r.facility||'')}" placeholder="e.g. JOOTRH MOPC, Homa Bay County Referral Hospital">
        </div>
        <div class="fg"><label>Scheduled review / handover date</label>
          <input type="date" name="referralDate" value="${esc(r.appointmentDate||'')}">
        </div>
      </div>
      <div class="form-row">
        <div class="fg"><label>Receiving clinician / focal contact</label>
          <input name="receivingContact" value="${esc(r.receivingContact||'')}" placeholder="Department focal person or phone">
        </div>
        <div class="fg"><label>Continuing care & handover instructions</label>
          <input name="referralInstructions" value="${esc(r.instructions||'')}" placeholder="Clinical summary & follow-up instructions">
        </div>
      </div>

      <div class="divider"></div>
      <div class="alert a-ok" style="margin-bottom:10px">
        ${ic('clipboard',16)}
        <div><b>LOMAMO Discharge Protocol · SHA (formerly NHIF), Spiritual Growth & Household Impact</b>
          <div class="xs">Transcribe recorded facts from the physical form. Signatures and source references do not assert that a scan has been stored.</div>
        </div>
      </div>
      <div class="form-row">
        <div class="fg"><label>SHA / SHIF (formerly NHIF) active?</label>
          <select name="shaActive">
            <option value="">Not recorded / select after assessment</option>
            <option value="Yes" ${(p&&p.dischargeProtocol?.shaActive)==='Yes'?'selected':''}>Yes - Active SHA / NHIF cover</option>
            <option value="No" ${(p&&p.dischargeProtocol?.shaActive)==='No'?'selected':''}>No - Not currently active</option>
          </select>
        </div>
        <div class="fg"><label>SHA / NHIF last payment date</label>
          <input type="date" name="shaLastPaymentDate" value="${esc((p&&p.dischargeProtocol?.shaLastPaymentDate)||'')}">
        </div>
      </div>
      <div class="form-row">
        <div class="fg"><label>Spiritual growth: Believer?</label>
          <select name="believer">
            <option value="">Not recorded / select after assessment</option>
            <option value="Yes" ${(p&&p.dischargeProtocol?.believer)==='Yes'?'selected':''}>Yes</option>
            <option value="No" ${(p&&p.dischargeProtocol?.believer)==='No'?'selected':''}>No</option>
          </select>
        </div>
        <div class="fg"><label>Converted during LOMAMO care?</label>
          <select name="convertedDuringLomamo">
            <option value="">Not recorded / select after assessment</option>
            <option value="No" ${(p&&p.dischargeProtocol?.convertedDuringLomamo)==='No'?'selected':''}>No (Already believer / unchanged)</option>
            <option value="Yes" ${(p&&p.dischargeProtocol?.convertedDuringLomamo)==='Yes'?'selected':''}>Yes - Converted during LOMAMO</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="fg"><label>Repeat patient? / Completed full cycle?</label>
          <select name="completedCycle">
            <option value="">Not recorded / select after assessment</option>
            <option value="Yes" ${(p&&p.dischargeProtocol?.completedCycle)==='Yes'?'selected':''}>Completed full programme cycle</option>
            <option value="No" ${(p&&p.dischargeProtocol?.completedCycle)==='No'?'selected':''}>Early / non-completion discharge</option>
          </select>
        </div>
        <div class="fg"><label>Number of orphans prevented (children in home)</label>
          <input type="number" min="0" max="25" name="orphansPrevented" value="${esc(String(p?.dischargeProtocol?.orphansPrevented??''))}">
        </div>
      </div>
      <div class="form-row">
        <div class="fg"><label>Other assistance programmes at discharge</label>
          <input name="otherProgramsDetail" value="${esc((p&&p.dischargeProtocol?.otherProgramsDetail)||'')}" placeholder="If yes, programme name & duration (or None)">
        </div>
        <div class="fg"><label>Physical form signatures (Patient · Caregiver · Coordinator)</label>
          <input name="physicalSignatures" value="${esc((p&&p.dischargeProtocol?.physicalSignatures)||'')}" placeholder="e.g. Patient + Caregiver + Coordinator signed">
        </div>
      </div>

      <div class="divider"></div>
      <div class="advisory-watch-box">
        <div class="spread" style="margin-bottom:8px;flex-wrap:wrap;gap:8px">
          <div class="row" style="gap:8px">
            <span class="advisory-shield">${ic('alert',16)}</span>
            <div>
              <b style="font-size:13px">Caregiver Discharge Advisory & Returning-Patient Watchlist</b>
              <div class="xs muted">Flag policy violations, chain smoking / alcohol misuse, supply diversion, or clinical non-adherence. Automatically alerts caregivers & coordinators if this patient ever returns.</div>
            </div>
          </div>
        </div>
        <div class="form-row">
          <div class="fg"><label>Returning-patient watchlist status</label>
            <select name="advisoryFlagged">
            <option value="">Not recorded / select after assessment</option>
              <option value="no" ${p&&p.dischargeAdvisory?.flagged===false?'selected':''}>Clear - Standard graduation (no watchlist alert)</option>
              <option value="watch" ${(p&&p.dischargeAdvisory&&p.dischargeAdvisory.flagged&&p.dischargeAdvisory.severity!=='high')?'selected':''}>Caregiver Advisory Watch - Review history before re-intake</option>
              <option value="high" ${(p&&p.dischargeAdvisory&&p.dischargeAdvisory.severity==='high')?'selected':''}>High Policy / Conduct Alert - Mandatory Coordinator & MCM clearance if returning</option>
            </select>
          </div>
          <div class="fg"><label>Primary advisory reason (if flagged)</label>
            <select name="advisoryCategory">
              ${['None','Chain smoking / chronic alcohol misuse against medical advice','Repeated ARV / TB / clinical regimen non-adherence','Diversion or sale of LOMAMO foodbag / medical supplies','Concealed dual-enrolment or policy breach','Hostile / unsafe household conduct toward visiting caregivers','Voluntary withdrawal against clinical advice'].map(cat=>`<option value="${esc(cat)}" ${(p&&p.dischargeAdvisory?.category)===cat?'selected':''}>${esc(cat)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="fg"><label>Caregiver & Coordinator confidential advisory note for future returning-patient checks</label>
          <textarea name="advisoryNote" rows="2" placeholder="Document objective facts observed during home visits so future intake teams & coordinators are immediately briefed if this patient re-applies...">${esc((p&&p.dischargeAdvisory?.note)||'')}</textarea>
        </div>
      </div>`;
  },

  captureReferralFromForm(p, fd, actor){
    if(!p || !fd) return null;
    const get = k => fd.get ? fd.get(k) : fd[k];
    const pathway = get('dischargePathway');
    const reqVal = get('referralRequired');
    const advFlag = get('advisoryFlagged');
    if(advFlag && advFlag !== 'no'){
      p.dischargeAdvisory = {
        flagged: true,
        severity: advFlag === 'high' ? 'high' : 'watch',
        category: String(get('advisoryCategory') || 'Caregiver discharge advisory').trim(),
        note: String(get('advisoryNote') || 'Review prior discharge file with Coordinator and MCM before any re-enrolment.').trim(),
        recordedBy: actor ? actor.id : 'u-sys',
        recordedByName: actor ? actor.name : 'Care Team',
        recordedAt: new Date().toISOString(),
        areaId: p.areaId,
        countyId: p.countyId
      };
    } else if(advFlag === 'no'){
      p.dischargeAdvisory = { flagged:false, clearedAt:new Date().toISOString() };
    }
    if(['shaActive','believer','orphansPrevented','physicalSignatures'].some(k=>get(k)!=null&&get(k)!=='')){
      p.dischargeProtocol = Object.assign({}, p.dischargeProtocol || {}, {
        shaActive: get('shaActive') || '',
        shaLastPaymentDate: get('shaLastPaymentDate') || '',
        believer: get('believer') || '',
        convertedDuringLomamo: get('convertedDuringLomamo') || '',
        completedCycle: get('completedCycle') || '',
        repeatPatient: p.assessmentKind==='repeat'?'Yes':p.assessmentKind==='new'?'No':'',
        daysInProgram: PAT.days(p),
        orphansPrevented: get('orphansPrevented')!==''&&get('orphansPrevented')!=null?Number(get('orphansPrevented')):null,
        otherProgramsDetail: String(get('otherProgramsDetail') || '').trim(),
        physicalSignatures: String(get('physicalSignatures') || '').trim(),
        updatedBy: actor ? actor.id : 'u-sys',
        updatedAt: new Date().toISOString()
      });
    }
    if(!pathway && !reqVal) return p.dischargeReferral || null;
    const ref = {
      pathway: pathway || '',
      required: reqVal==='yes'?true:reqVal==='no'?false:null,
      destType: get('referralDestType') || '',
      clinic: get('referralClinic') || '',
      facility: (get('receivingFacility') || '').trim(),
      appointmentDate: get('referralDate') || '',
      receivingContact: (get('receivingContact') || '').trim(),
      instructions: (get('referralInstructions') || '').trim(),
      recommendedBy: actor ? actor.id : 'u-sys',
      recommendedAt: new Date().toISOString()
    };
    p.dischargeReferral = ref;
    return ref;
  },

  summary(patientId, dbOpt){
    const store = dbOpt || DB.db;
    const p = (store.patients||[]).find(x=>x.id===patientId);
    if(!p) return null;
    const currentCycle=r=>r.patientId===p.id&&CARE_RULES.recordCycle(r,p,store)===CARE_RULES.cycleId(p);
    const visits = (store.visits||[]).filter(currentCycle).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const pdcas = (store.pdcas||[]).filter(currentCycle).sort((a,b)=>(a.dueDay||0)-(b.dueDay||0));
    const reqs = (store.requests||[]).filter(currentCycle).sort((a,b)=>String(a.createdAt||a.submittedAt||'').localeCompare(String(b.createdAt||b.submittedAt||'')));
    const stays = (store.homestays||store.careResidents||[]).filter(currentCycle);
    const support = [...(store.support||[]),...(store.supportIssues||[])].filter(currentCycle);
    const txSupport = (store.transactions||[]).filter(currentCycle);
    const rx = (store.clinicalRx||[]).filter(currentCycle);
    const omaha = (store.omahaPlans||[]).filter(currentCycle);
    const conds = (store.patientConditions||[]).filter(currentCycle);
    const forms = (store.formRecords||[]).filter(currentCycle);
    const supportTotal = support.reduce((acc,s)=>acc + (Number(s.amount)||0), 0);
    const hospTotal = reqs.reduce((acc,r)=>acc + (Number(r.finalCost != null ? r.finalCost : r.estimatedCost)||0), 0)
      || txSupport.reduce((acc,t)=>acc + (Number(t.amount)||0), 0);
    const stayDays = stays.reduce((acc,h)=>{
      const a = new Date(h.admittedAt||new Date()), b = h.dischargedAt? new Date(h.dischargedAt) : new Date();
      return acc + Math.max(1, Math.round((b - a)/86400000));
    }, 0);
    const followUps = [];
    reqs.forEach(r=>{
      (r.followUps||[]).forEach(f=>followUps.push(Object.assign({ reqCode:r.code||r.no||r.id, facility:r.facility||r.hospital }, f)));
    });
    const baseWt = p.baselineWeightKg ?? p.clinical?.baselineWeightKg ?? null;
    const curWt = p.clinical?.weightKg ?? null;
    const wtDelta = baseWt!=null&&curWt!=null?+(Number(curWt)-Number(baseWt)).toFixed(1):null;
    const cgUser = (store.users||[]).find(u=>u.id===p.caregiverId);
    return {
      patient: p,
      stayDaysInProg: PAT.days(p),
      enrolmentDate: p.enrolledAt || p.intake,
      dischargeDate: p.dischargedAt || p.discharge || '',
      caregiver: cgUser ? cgUser.name : userName(p.caregiverId),
      county: countyName(p.countyId),
      area: areaName(p.areaId),
      baselineWeightKg: baseWt,
      currentWeightKg: curWt,
      weightDeltaKg: wtDelta,
      visits, pdcas, reqs, stays, stayDays, support, supportTotal, hospTotal,
      grandServiceValue: supportTotal + hospTotal,
      rx, omaha, conds, forms, followUps,
      referral: p.dischargeReferral || {required:null,pathway:'',facility:'',clinic:'',appointmentDate:'',receivingContact:'',instructions:''}
    };
  },

  openModal(patientId, user, opts={}){
    const s = PAT_DISCHARGE.summary(patientId);
    if(!s) return toast('Patient not found','Unable to open PDCA / Discharge summary.','err');
    /* The BODY of this modal was scoped through CARE_REVIEW.patientSheet, which
       answers "not available in this account scope" - and the TITLE above it
       named the patient, the CareLink code, the county, the village and the
       number of days in the programme. A refusal is not a suppression if its
       heading identifies the person being refused. Leak 39, found by widening
       the modal audit from the body to the title and sub: an audit that reads
       one channel reports on one channel. */
    const actor = user || AUTH.user;
    if(!donorMayNamePatient(actor, s.patient)){
      AUDIT.deny(actor, 'patient.discharge.summary', { patientId }, 'patient outside scope');
      return toast('Access denied','This patient is outside the records your account may open.','err');
    }
    const normOpts = typeof opts === 'string' ? { mode: opts } : (opts || {});
    const reqMode = (normOpts.mode && normOpts.mode !== 'auto') ? normOpts.mode : null;
    const mode = reqMode || (s.patient.status==='discharged' || s.patient.status==='discharge_recommended' ? 'discharge' : (s.stayDaysInProg>=120 ? '120day' : 'discharge'));
    const titlePrefix = mode==='120day' ? 'Official Patient PDCA 120-Day Report' : 'Official Patient PDCA & Discharge Summary';
    openModal({
      title: titlePrefix + ' · ' + s.patient.name,
      sub: s.patient.code + ' · ' + s.county + ' · ' + s.area + ' · ' + s.stayDaysInProg + ' days in programme',
      wide: true,
      body: PAT_DISCHARGE.renderSheet(patientId, user || AUTH.user, { mode, subview: normOpts.subview || 'official' }),
      footer: `<button class="btn btn-ghost" data-act="close-modal">Close</button>
        <button class="btn btn-ghost" data-act="export-pdca-word" data-id="${esc(patientId)}" data-mode="${esc(mode)}">${ic('file',14)} Download Word (.docx)</button>
        <button class="btn btn-ghost" data-act="export-pdca-json" data-id="${esc(patientId)}" data-mode="${esc(mode)}">${ic('download',14)} Merge Fields (.json)</button>
        <button class="btn btn-primary" data-act="print-discharge-summary" data-id="${esc(patientId)}" data-mode="${esc(mode)}">${ic('download',14)} Print / Save Official PDF</button>`
    });
  },

  stampOnDischarge(p, actor, dbOpt){
    if(!p) return null;
    if(SYNC.sessionToken || !CARE_REVIEW.synthetic())return p.dischargeSummary||null;
    const s = PAT_DISCHARGE.summary(p.id, dbOpt);
    if(!s) return null;
    p.dischargeSummary = {
      generatedAt: new Date().toISOString(),
      approvedBy: actor ? actor.id : 'u-sys',
      approvedByName: actor ? actor.name : 'Medical Case Management',
      stayDays: s.stayDaysInProg,
      homeVisitsCount: s.visits.length,
      pdcaReviewsCount: s.pdcas.length,
      prescriptionsCount: s.rx.length,
      hospitalVisitsCount: s.reqs.length,
      homestayDays: s.stayDays,
      directSupportKes: s.supportTotal,
      hospitalSupportKes: s.hospTotal,
      totalProgrammeSupportKes: s.grandServiceValue,
      weightChangeKg: s.weightDeltaKg,
      pathway: s.referral.pathway,
      referral: s.referral
    };
    return p.dischargeSummary;
  },

  /* The supplied three-page template is filled only by an actual evaluation.
     Compatibility entrypoints deliberately delegate to the revisioned model;
     generating a document can never fabricate clinical or household findings. */
  compileOfficialPdcaData(patientOrId,userOrOpts={},modeArg){return CARE_REVIEW.data(patientOrId,userOrOpts,modeArg);},
  renderOfficialTemplateHTML(dataOrPatient,optsOrUser={},modeArg){
    const d=dataOrPatient?.careTemplate?dataOrPatient:this.compileOfficialPdcaData(dataOrPatient,optsOrUser,modeArg);
    return CARE_REVIEW.template(d);
  },
  exportWord(patientId,userOrMode,modeArg){return CARE_REVIEW.output(this.compileOfficialPdcaData(patientId,userOrMode||{},modeArg),'docx');},
  exportMergeJson(patientId,userOrMode,modeArg){return CARE_REVIEW.output(this.compileOfficialPdcaData(patientId,userOrMode||{},modeArg),'json');},
  renderSheet(patientId,user,opts={}){return CARE_REVIEW.patientSheet(patientId,user,opts);}

};

/* ------------------------------------------------------------
   2. HOSP_FOLLOWUP - Post-Hospital Service & Reconciliation
      Caregiver Follow-Up Action + Hospital Dept Feedback Loop
   ------------------------------------------------------------ */
const HOSP_FOLLOWUP = {
  CLINICS: [
    { id:'MOPC', label:'MOPC - Medical Outpatient Clinic Review' },
    { id:'GOPC', label:'GOPC - Gynaecology Outpatient Clinic Review' },
    { id:'SOPC', label:'SOPC - Surgical Outpatient Clinic Review' },
    { id:'POPC', label:'POPC - Paediatric Outpatient Clinic Review' },
    { id:'Physiotherapy', label:'Physiotherapy & Rehabilitation Clinic' },
    { id:'Specialist', label:'Specialist Review (CCC / TB / Oncology / Renal / Eye)' },
    { id:'Facility_Referral', label:'Inter-Facility Referral to Another Hospital' },
    { id:'Home_Recovery', label:'Home Medication Adherence & Recovery Only' }
  ],

  canRecord(user){
    return !!(user && ['caregiver','chw','nurse','mcm','depthead','liaison','countyadmin','chief'].includes(user.roleId));
  },

  canAck(user){
    return !!(user && ['liaison','mcm','depthead','nurse','countyadmin','chief'].includes(user.roleId));
  },

  openModal(reqId, user){
    const r = (DB.db.requests||[]).find(x=>x.id===reqId);
    if(!r) return toast('Hospital request not found.','','err');
    /* `canRecord` exists four methods above and was never consulted here. The
       form printed the patient's name above a set of clinical follow-up fields
       for any caller, including accounts that cannot open the record. Leak 36. */
    if(!this.canRecord(user||AUTH.user)) return toast('Access denied','Your role does not record post-visit follow-up.','err');
    const p = DB.db.patients.find(x=>x.id===r.patientId);
    if(p && !donorMayNamePatient(user||AUTH.user,p)) return toast('Access denied','This request relates to a patient outside your authority.','err');
    const existing = r.postFollowUp || {};
    _c6Modal('Post-Hospital Visit Caregiver Follow-Up & Hospital Feedback',
      `<form data-form="hosp-followup" data-id="${r.id}">
        ${alertBox('info', `${r.code||r.no||r.id} · ${p?p.name:r.patientId} (${r.facility})`,
          `<span class="small">Record post-reconciliation outpatient review clinics (MOPC, GOPC, SOPC, Physiotherapy), inter-facility referral, and direct caregiver feedback to the Hospital Department.</span>`)}
        <div class="form-row" style="margin-top:12px">
          <div class="fg"><label>Required follow-up clinic / action *</label>
            <select name="clinic" required>
              ${HOSP_FOLLOWUP.CLINICS.map(c=>`<option value="${c.id}" ${existing.clinic===c.id?'selected':''}>${esc(c.label)}</option>`).join('')}
            </select>
          </div>
          <div class="fg"><label>Target hospital / referral facility *</label>
            <input name="targetFacility" required value="${esc(existing.targetFacility||r.facility||'JOOTRH Outpatient Wing')}" placeholder="Same hospital or referred hospital name">
          </div>
        </div>
        <div class="form-row">
          <div class="fg"><label>Next clinic / review appointment date *</label>
            <input type="date" name="reviewDate" required value="${esc(existing.reviewDate||_c6Iso(_c6AddDays(new Date(),14)))}">
          </div>
          <div class="fg"><label>Patient recovery status at home *</label>
            <select name="recoveryStatus">
              ${['Improving steadily at home','Stable - awaiting specialist review','Needs physiotherapy / mobility support','Requires priority referral to higher facility','Medication side-effects / close watch'].map(s=>`<option ${existing.recoveryStatus===s?'selected':''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="fg"><label>Caregiver feedback & clinical handover note to Hospital Department *</label>
          <textarea name="feedbackToHospital" rows="3" required placeholder="Share discharge instructions received, clinic booking card details, physiotherapy schedule, or hospital service feedback for the Hospital Focal Desk...">${esc(existing.feedbackToHospital||'')}</textarea>
        </div>
        <div class="form-row">
          <div class="fg"><label>Auto-create next clinic visit transport request?</label>
            <select name="queueNextVisit">
              <option value="no">No - Track appointment & caregiver follow-up only</option>
              <option value="yes">Yes - Open a linked follow-up hospital visit request now</option>
            </select>
          </div>
          <div class="fg"><label>Caregiver home check scheduled date</label>
            <input type="date" name="homeCheckDate" value="${esc(existing.homeCheckDate||_c6Iso(_c6AddDays(new Date(),3)))}">
          </div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${ic('send',14)} Save Follow-Up & Send Feedback to Hospital Dept</button>
        </div>
      </form>`, 'w-lg');
  },

  submit(fd, reqId, user){
    const r = (DB.db.requests||[]).find(x=>x.id===reqId);
    if(!r) return { ok:false, msg:'Hospital request not found.' };
    const p = DB.db.patients.find(x=>x.id===r.patientId);
    const reqRef = r.code || r.no || r.id;
    const clinicId = fd.get('clinic') || 'MOPC';
    const clinicObj = HOSP_FOLLOWUP.CLINICS.find(c=>c.id===clinicId) || HOSP_FOLLOWUP.CLINICS[0];
    const entry = {
      id: uid('hfu'),
      clinic: clinicId,
      clinicLabel: clinicObj.label,
      targetFacility: (fd.get('targetFacility')||'').trim() || r.facility,
      reviewDate: fd.get('reviewDate') || _c6Iso(_c6AddDays(new Date(),14)),
      recoveryStatus: fd.get('recoveryStatus') || 'Improving steadily at home',
      feedbackToHospital: (fd.get('feedbackToHospital')||'').trim(),
      homeCheckDate: fd.get('homeCheckDate') || _c6Iso(_c6AddDays(new Date(),3)),
      submittedBy: user.id,
      submittedByName: user.name,
      submittedRole: roleObj(user.roleId)?.name || user.roleId,
      submittedAt: new Date().toISOString(),
      hospitalAck: false
    };
    if(!entry.feedbackToHospital) return { ok:false, msg:'Please enter caregiver feedback for the Hospital Department.' };
    r.followUps = r.followUps || [];
    r.followUps.push(entry);
    r.postFollowUp = entry;
    r.history = r.history || [];
    r.history.push({ to:'followup_logged', by:user.id, at:entry.submittedAt, note:`Post-visit follow-up: ${clinicId} at ${entry.targetFacility} on ${entry.reviewDate}. Feedback: ${entry.feedbackToHospital}` });

    /* Log a linked home-check visit note so patient timeline reflects it immediately */
    if(p){
      DB.db.visits.push({
        id: uid('vis'),
        patientId: p.id,
        date: _c6Iso(new Date()),
        by: user.id,
        caregiverId: user.id,
        type: 'Post-hospital follow-up',
        outcome: 'seen',
        summary: `Post-hospital review scheduled (${clinicId} at ${entry.targetFacility} on ${entry.reviewDate}). ${entry.recoveryStatus}.`,
        notes: `Post-hospital review scheduled (${clinicId} at ${entry.targetFacility} on ${entry.reviewDate}). ${entry.recoveryStatus}.`,
        nextAction: `${clinicId} clinic review on ${entry.reviewDate}; Hospital Department notified.`,
        nextDue: entry.reviewDate
      });
    }

    /* Optional linked next clinic visit hospital request */
    let spawnedCode = '';
    if(fd.get('queueNextVisit') === 'yes' && p){
      spawnedCode = 'HR-2026-' + String((DB.db.requests.length||100) + 101).padStart(4,'0');
      DB.db.requests.push({
        id: uid('req'),
        no: spawnedCode,
        code: spawnedCode,
        patientId: p.id,
        countyId: p.countyId,
        areaId: p.areaId,
        requestedBy: user.id,
        caregiverId: user.id,
        submittedAt: new Date().toISOString(),
        createdAt: _c6Iso(new Date()),
        preferredDate: entry.reviewDate,
        priority: clinicId === 'Facility_Referral' ? 'urgent' : 'routine',
        facility: entry.targetFacility,
        hospital: entry.targetFacility,
        reason: `${clinicObj.label} follow-up from ${reqRef}: ${entry.feedbackToHospital}`,
        transport: { required:true, fare:800, persons:1, journey:'Home <-> '+entry.targetFacility, escort:false, approved:false },
        estimatedCost: 2200,
        status: 'submitted',
        parentRequestId: r.id,
        history: [{ to:'submitted', by:user.id, at:new Date().toISOString(), note:`Auto-queued follow-up clinic request from ${reqRef} (${clinicId}).` }]
      });
    }

    /* Live notification to Hospital Focal Desk & Medical Case Management */
    DB.db.users.filter(u=>u.active && ['liaison','mcm','depthead'].includes(u.roleId) && (!u.countyId || !r.countyId || u.countyId===r.countyId)).forEach(u=>{
      _c6Notify(u.id, `Post-visit feedback (${reqRef} -> ${clinicId})`, `${p?p.name:r.patientId} due ${entry.reviewDate} at ${entry.targetFacility}.`, 'info');
    });
    _c6Audit('request.followup', r.id, `${clinicId} follow-up & hospital feedback submitted for ${reqRef}${spawnedCode?' (queued '+spawnedCode+')':''}`);
    DB.save();
    return { ok:true, entry, spawnedCode };
  },

  acknowledge(reqId, user){
    const r = (DB.db.requests||[]).find(x=>x.id===reqId);
    if(!r || !r.postFollowUp) return { ok:false, msg:'No post-visit follow-up found on this request.' };
    const reqRef = r.code || r.no || r.id;
    r.postFollowUp.hospitalAck = true;
    r.postFollowUp.ackBy = user.id;
    r.postFollowUp.ackByName = user.name;
    r.postFollowUp.ackAt = new Date().toISOString();
    (r.followUps||[]).forEach(f=>{ f.hospitalAck = true; f.ackByName = user.name; f.ackAt = r.postFollowUp.ackAt; });
    if(r.postFollowUp.submittedBy && r.postFollowUp.submittedBy !== user.id){
      _c6Notify(r.postFollowUp.submittedBy, 'Hospital Department acknowledged feedback', `${user.name} acknowledged ${r.postFollowUp.clinic} follow-up on ${reqRef}.`, 'info');
    }
    _c6Audit('request.followup.ack', r.id, `Hospital Department acknowledged ${r.postFollowUp.clinic} feedback on ${reqRef}`);
    DB.save();
    return { ok:true };
  }
};

/* ------------------------------------------------------------
   3. DUALCHECK - Admin & International Data Single-Operator Seat
      Lock + Complex Compare, Contrast & Two-Account Cross-Check
   ------------------------------------------------------------ */
const DUALCHECK = {
  ADMIN_ROLES: ['chief','countyadmin'],
  INTL_ROLES: ['intldata'],

  sideOf(user){
    if(!user) return null;
    if(DUALCHECK.INTL_ROLES.includes(user.roleId) || (user.username && user.username.startsWith('intl.'))) return 'intl';
    if(DUALCHECK.ADMIN_ROLES.includes(user.roleId)) return 'admin';
    return null;
  },

  canAccess(user){
    return !!(user && (DUALCHECK.sideOf(user) || ['auditor','director','president','me'].includes(user.roleId)));
  },

  ensureStore(dbOpt){
    const store = dbOpt || DB.db;
    if(!store) return null;
    store.coWorkState = store.coWorkState || {
      mode: 'solo', // 'solo' | 'concurrent'
      holderSide: 'admin',
      holderUserId: 'u-kisumu-admin',
      holderName: 'Daniel Ouma Ochieng',
      holderRole: 'County / Programme Administrator',
      claimedAt: new Date(Date.now() - 25*60000).toISOString(),
      concurrentUsers: []
    };
    if(!Array.isArray(store.coWorkBatches) || !store.coWorkBatches.length){
      store.coWorkBatches = [
        {
          id: 'cw-101',
          code: 'CW-2026-01',
          domain: 'KHIS Quarterly Indicator & Caseload Reconciliation (Kisumu & Homa Bay)',
          recordRef: 'Q4-2026 Master Register Sync',
          createdAt: new Date(Date.now() - 3*3600000).toISOString(),
          status: 'pending_crosscheck',
          adminActor: 'Daniel Ouma Ochieng (Administration)',
          intlActor: 'Clara Wanjiku Mwangi (International Data)',
          fields: [
            { key:'Active beneficiary count', baseline:'2,998', adminVal:'2,999', intlVal:'2,999', chosen:'admin', note:'Matched exactly after late Nyalenda intake verification' },
            { key:'Extended stay cases (>180 days)', baseline:'144', adminVal:'150', intlVal:'148', chosen:'admin', note:'2 Homa Bay oncology extensions signed by MCM today' },
            { key:'Post-hospital MOPC/GOPC follow-up rate', baseline:'91.4%', adminVal:'96.2%', intlVal:'95.8%', chosen:'admin', note:'Includes 4 JOOTRH physiotherapy feedbacks reconciled this morning' },
            { key:'Direct household support disbursed (KES)', baseline:'KES 4,812,500', adminVal:'KES 4,894,500', intlVal:'KES 4,894,500', chosen:'intl', note:'Verified against signed Finance monthly cut-off ledger' }
          ],
          verifiedAdmin: { by:'u-admin-ksm', name:'Daniel Ouma Ochieng', at:new Date(Date.now() - 95*60000).toISOString() },
          verifiedIntl: null
        },
        {
          id: 'cw-102',
          code: 'CW-2026-02',
          domain: 'Donor & Partner Referral Outcome Audit Sheet',
          recordRef: 'DISCH-REF-OCT-2026',
          createdAt: new Date(Date.now() - 26*3600000).toISOString(),
          status: 'committed',
          adminActor: 'Grace Chebet Kiprop (Chief System Admin)',
          intlActor: 'Clara Wanjiku Mwangi (International Data)',
          fields: [
            { key:'Graduated beneficiaries (YTD)', baseline:'331', adminVal:'334', intlVal:'334', chosen:'admin', note:'All 334 discharge summaries populated & verified' },
            { key:'Continuing care facility referrals', baseline:'118', adminVal:'124', intlVal:'124', chosen:'intl', note:'6 new MOPC/Physiotherapy referrals confirmed' }
          ],
          verifiedAdmin: { by:'u-chief', name:'Grace Chebet Kiprop', at:new Date(Date.now() - 24*3600000).toISOString() },
          verifiedIntl: { by:'u-intl-1', name:'Clara Wanjiku Mwangi', at:new Date(Date.now() - 22*3600000).toISOString() },
          committedAt: new Date(Date.now() - 22*3600000).toISOString()
        }
      ];
    }
    return store.coWorkState;
  },

  bannerHTML(user){
    const side = DUALCHECK.sideOf(user);
    if(!side) return '';
    const st = DUALCHECK.ensureStore();
    const pending = (DB.db.coWorkBatches||[]).filter(b=>b.status!=='committed').length;
    const sideLabel = side==='admin' ? 'Administration Office' : 'International Data Office';
    const otherSideLabel = side==='admin' ? 'International Data Office' : 'Administration Office';

    if(st.mode === 'concurrent'){
      return `<div class="coedit-bar concurrent no-print">
        <div>
          <div class="xs" style="text-transform:uppercase;letter-spacing:.09em;color:#FDE047;font-weight:800">Local Co-Work Preference · Shared Approval Not Verified</div>
          <div class="small" style="margin-top:2px">Comparison records show ${pending} pending batch(es). Shared edits are not automatically routed for two-account approval, and the service does not verify these signatures.</div>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-xs coedit-btn-primary" data-act="go" data-v="dualcheck">${ic('shield',13)} Compare &amp; Cross-Check (${pending})</button>
          <button class="btn btn-xs coedit-btn-secondary" data-act="coedit-solo">Return to Single-Operator Lock</button>
        </div>
      </div>`;
    }

    if(st.holderSide && st.holderSide !== side){
      return `<div class="coedit-bar blocked no-print">
        <div>
          <div class="xs" style="text-transform:uppercase;letter-spacing:.09em;color:#FDA4AF;font-weight:800">Local solo preference · ${esc(otherSideLabel)}</div>
          <div class="small" style="margin-top:2px"><b>${esc(st.holderName)}</b> is shown in this local preference. It is not a shared exclusive lease or verified two-account control.</div>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-xs coedit-btn-primary" data-act="coedit-claim">${ic('key',13)} Take Solo Seat</button>
          <button class="btn btn-xs coedit-btn-secondary" data-act="coedit-concurrent">Work Simultaneously (Compare &amp; Contrast)</button>
        </div>
      </div>`;
    }

    return `<div class="coedit-bar no-print">
      <div>
        <div class="xs" style="text-transform:uppercase;letter-spacing:.09em;color:#7DD3FC;font-weight:800">Local solo preference · ${esc(sideLabel)}</div>
        <div class="small" style="margin-top:2px">Local operator: <b>${esc(user.name)}</b>. This preference does not lock out the counterpart office (${esc(otherSideLabel)}).${pending?` <b>${pending} batch(es)</b> awaiting two-account cross-check.`:''}</div>
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn btn-xs coedit-btn-primary" data-act="go" data-v="dualcheck">${ic('check',13)} Co-Work &amp; Cross-Check (${pending})</button>
        <button class="btn btn-xs coedit-btn-secondary" data-act="coedit-concurrent">Enable Dual Mode</button>
      </div>
    </div>`;
  },

  claimSolo(user){
    const st = DUALCHECK.ensureStore();
    const side = DUALCHECK.sideOf(user) || 'admin';
    st.mode = 'solo';
    st.holderSide = side;
    st.holderUserId = user.id;
    st.holderName = user.name;
    st.holderRole = roleObj(user.roleId)?.name || user.roleId;
    st.claimedAt = new Date().toISOString();
    _c6Audit('cowork.solo', user.id, `Exclusive single-operator seat claimed by ${user.name} (${side})`);
    DB.save();
  },

  enableConcurrent(user){
    const st = DUALCHECK.ensureStore();
    st.mode = 'concurrent';
    st.concurrentSince = new Date().toISOString();
    _c6Audit('cowork.concurrent', user.id, `Simultaneous Admin + International Data Compare & Contrast mode activated by ${user.name}`);
    DB.save();
  },

  pickResolution(batchId, fieldIdx, choice, user){
    DUALCHECK.ensureStore();
    const b = DB.db.coWorkBatches.find(x=>x.id===batchId);
    if(!b || !b.fields[fieldIdx]) return;
    b.fields[fieldIdx].chosen = choice;
    /* Changing resolution resets signatures if previously signed so both re-verify exact values */
    b.verifiedAdmin = null;
    b.verifiedIntl = null;
    b.status = 'pending_crosscheck';
    _c6Audit('cowork.resolve', b.id, `${user.name} selected ${choice.toUpperCase()} value on "${b.fields[fieldIdx].key}"`);
    DB.save();
  },

  signBatch(batchId, side, user){
    if(typeof SYNC!=='undefined' && SYNC.sessionToken)
      return {ok:false,msg:'Shared two-person approval is paused until the service can verify both signatures. Existing entries are retained.'};
    DUALCHECK.ensureStore();
    const b = DB.db.coWorkBatches.find(x=>x.id===batchId);
    if(!b) return { ok:false, msg:'Comparison batch not found.' };
    const userSide = DUALCHECK.sideOf(user);
    if(userSide !== side){
      return { ok:false, needSwitch:true, msg:`Only an authorised ${side==='admin'?'Administration':'International Data'} account can sign this verification box.` };
    }
    const stamp = { by:user.id, name:user.name, at:new Date().toISOString() };
    if(side === 'admin') b.verifiedAdmin = stamp;
    else b.verifiedIntl = stamp;
    _c6Audit('cowork.verify', b.id, `${user.name} (${side.toUpperCase()}) cross-checked & signed ${b.code}`);
    DB.save();
    return { ok:true, bothReady: !!(b.verifiedAdmin && b.verifiedIntl) };
  },

  commitBatch(batchId, user){
    if(typeof SYNC!=='undefined' && SYNC.sessionToken)
      return {ok:false,msg:'Shared two-person commit is paused until the service can verify both signatures. Existing entries are retained.'};
    DUALCHECK.ensureStore();
    const b = DB.db.coWorkBatches.find(x=>x.id===batchId);
    if(!b) return { ok:false, msg:'Batch not found.' };
    if(!b.verifiedAdmin || !b.verifiedIntl){
      return { ok:false, msg:'Both Administration AND International Data accounts must cross-check and sign (2/2) before committing.' };
    }
    b.status = 'committed';
    b.committedAt = new Date().toISOString();
    b.committedBy = user.name;
    _c6Audit('cowork.commit', b.id, `Dual-verified batch ${b.code} committed after 2/2 Admin + International Data cross-check`);
    DB.save();
    return { ok:true };
  },

  openNewBatchModal(user){
    _c6Modal('New Admin vs International Data Compare & Contrast Batch',
      `<form data-form="dualcheck-new">
        ${alertBox('info','Simultaneous Co-Work Comparison Sheet',
          '<span class="small">Record overlapping figures or edits prepared by Administration and International Data so both offices contrast every variance side-by-side and cross-check before commit.</span>')}
        <div class="form-row" style="margin-top:12px">
          <div class="fg"><label>Dataset / Sheet title *</label>
            <input name="domain" required value="Monthly County Caseload & Referral Indicator Sheet" placeholder="e.g. KHIS Monthly Summary / Donor Caseload Reconciliation">
          </div>
          <div class="fg"><label>Reference code *</label>
            <input name="recordRef" required value="SYNC-${_c6Iso(new Date())}">
          </div>
        </div>
        <div class="form-row">
          <div class="fg"><label>Metric / Field 1 name *</label><input name="f1Key" required value="Active caseload verified"></div>
          <div class="fg"><label>Admin value *</label><input name="f1Admin" required value="2,999"></div>
          <div class="fg"><label>International Data value *</label><input name="f1Intl" required value="2,997"></div>
        </div>
        <div class="form-row">
          <div class="fg"><label>Metric / Field 2 name *</label><input name="f2Key" required value="Discharge referrals completed"></div>
          <div class="fg"><label>Admin value *</label><input name="f2Admin" required value="126"></div>
          <div class="fg"><label>International Data value *</label><input name="f2Intl" required value="124"></div>
        </div>
        <div class="fg"><label>Comparison context / variance notes</label>
          <input name="note" value="Two late Friday facility referral updates contrasted between County Admin register and International Data extract.">
        </div>
        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${ic('plus',14)} Open Side-by-Side Cross-Check Batch</button>
        </div>
      </form>`, 'w-lg');
  },

  submitNewBatch(fd, user){
    const st = DUALCHECK.ensureStore();
    st.mode = 'concurrent';
    const code = 'CW-2026-0' + ((DB.db.coWorkBatches.length||2) + 1);
    const note = (fd.get('note')||'').trim() || 'Side-by-side variance check';
    const b = {
      id: uid('cw'),
      code,
      domain: (fd.get('domain')||'').trim(),
      recordRef: (fd.get('recordRef')||'').trim(),
      createdAt: new Date().toISOString(),
      status: 'pending_crosscheck',
      adminActor: 'Administration Desk',
      intlActor: 'International Data Desk',
      fields: [
        { key:fd.get('f1Key'), baseline:fd.get('f1Intl'), adminVal:fd.get('f1Admin'), intlVal:fd.get('f1Intl'), chosen:'admin', note },
        { key:fd.get('f2Key'), baseline:fd.get('f2Intl'), adminVal:fd.get('f2Admin'), intlVal:fd.get('f2Intl'), chosen:'admin', note }
      ],
      verifiedAdmin: null,
      verifiedIntl: null
    };
    DB.db.coWorkBatches.unshift(b);
    _c6Audit('cowork.batch.create', b.id, `Created Admin vs International Data comparison batch ${b.code}`);
    DB.save();
    return { ok:true, batch:b };
  }
};

function renderDualCheck(user){
  if(!DUALCHECK.canAccess(user)) return deniedPanel(user, 'system.config');
  const st = DUALCHECK.ensureStore();
  const batches = DB.db.coWorkBatches || [];
  const pending = batches.filter(b=>b.status!=='committed');
  const variances = batches.reduce((acc,b)=>acc + b.fields.filter(f=>String(f.adminVal)!==String(f.intlVal)).length, 0);
  const mySide = DUALCHECK.sideOf(user);

  const counterpartUser = mySide === 'admin'
    ? (DB.db.users.find(u=>u.active && DUALCHECK.sideOf(u)==='intl') || DB.db.users.find(u=>u.username==='auditor'))
    : (DB.db.users.find(u=>u.active && u.username==='kisumu.admin') || DB.db.users.find(u=>u.username==='county.kisumu') || DB.db.users.find(u=>u.username==='chief.admin'));

  return `
    ${pageHead('Admin & International Data Exclusivity Lock & Cross-Check',
      'Compare Administration and International Data entries and record their claimed cross-checks.',
      `<button class="btn btn-sm btn-ghost" data-act="${st.mode==='concurrent'?'coedit-solo':'coedit-concurrent'}">${ic('key',14)} ${st.mode==='concurrent'?'Restore Solo Lock':'Activate Simultaneous Mode'}</button>
       <button class="btn btn-sm btn-primary" data-act="open-dualcheck-new">${ic('plus',14)} New Compare & Contrast Sheet</button>`)}
    ${alertBox('warn','Cross-check signatures are not independently verified',
      'These entries and signatures are supplied by clients. The shared service does not yet verify two independent approvals of the same values; do not treat this screen as proof of an enforced two-person control.')}

    <div class="grid g4" style="margin-bottom:16px">
      ${kpi('Local preference', st.mode==='concurrent'?'Comparison':'Solo', 'Not a shared lock', 'warn', 'key')}
      ${kpi('Awaiting cross-check', num(pending.length), 'Requires Admin + Intl Data sign-off', pending.length?'warn':'ok', 'alert')}
      ${kpi('Contrasted variances', num(variances), 'Side-by-side field diffs detected', 'info', 'layers')}
      ${kpi('Claimed committed', num(batches.length - pending.length), 'Historical claims are not verified', 'warn', 'check')}
    </div>

    ${batches.map(b=>{
      const ready = !!(b.verifiedAdmin && b.verifiedIntl);
      const isCommitted = b.status === 'committed';
      return card(`${b.code} · ${b.domain}`, `
        <div class="spread small" style="margin-bottom:10px">
          <span>Reference: <b class="mono">${esc(b.recordRef)}</b> · Admin: <b>${esc(b.adminActor)}</b> · International Data: <b>${esc(b.intlActor)}</b></span>
          ${isCommitted ? badge('Claimed committed - unverified','b-warn') : ready ? badge('Claimed signatures - unverified','b-warn') : badge('Awaiting claimed signatures','b-warn')}
        </div>
        ${table([
          { label:'Field / Indicator', render:f=>`<b>${esc(f.key)}</b><div class="xs muted">${esc(f.note||'')}</div>` },
          { label:'Prior Baseline', cls:'mono muted', render:f=>esc(f.baseline) },
          { label:'Admin Account Entry', cls:'mono', render:f=>`<span style="font-weight:700">${esc(f.adminVal)}</span> ${f.chosen==='admin'?badge('Selected','b-info','nodot'):''}` },
          { label:'International Data Entry', cls:'mono', render:f=>`<span style="font-weight:700">${esc(f.intlVal)}</span> ${f.chosen==='intl'?badge('Selected','b-ok','nodot'):''}` },
          { label:'Contrast Status', render:f=>String(f.adminVal)===String(f.intlVal) ? badge('Exact match','b-ok') : badge('Variance - Contrast required','b-warn') },
          { label:'Resolution Pick', render:(f,idx)=>isCommitted
              ? `<span class="xs bold">${f.chosen==='admin'?'Admin value':'International Data value'}: ${esc(f.chosen==='admin'?f.adminVal:f.intlVal)}</span>`
              : `<div class="row" style="gap:5px">
                  <button class="btn btn-xs ${f.chosen==='admin'?'btn-primary':'btn-ghost'}" data-act="dualcheck-pick" data-id="${b.id}" data-idx="${idx}" data-choice="admin">Use Admin</button>
                  <button class="btn btn-xs ${f.chosen==='intl'?'btn-primary':'btn-ghost'}" data-act="dualcheck-pick" data-id="${b.id}" data-idx="${idx}" data-choice="intl">Use Intl Data</button>
                </div>` }
        ], b.fields)}

        <div class="grid g2" style="gap:12px;margin-top:14px">
          <div style="padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2)">
            <div class="spread">
              <b>1. Administration Account Verification</b>
              ${b.verifiedAdmin ? badge('Signed','b-ok') : badge('Pending','b-warn')}
            </div>
            <div class="xs muted" style="margin-top:4px">${b.verifiedAdmin ? `Verified by <b>${esc(b.verifiedAdmin.name)}</b> on ${fmtDateTime(b.verifiedAdmin.at)}` : 'Requires review and verification by an authorised Administration account.'}</div>
            ${!isCommitted && !b.verifiedAdmin ? `<div style="margin-top:8px">
              ${mySide==='admin'
                ? `<button class="btn btn-xs btn-primary" data-act="dualcheck-sign" data-id="${b.id}" data-side="admin">${ic('check',12)} Sign as Administration (${esc(user.name)})</button>`
                : (counterpartUser ? `<button class="btn btn-xs btn-ghost" data-act="prompt-switch-account" data-u="${esc(counterpartUser.username)}" data-v="dualcheck" data-asset="${esc(b.code+' Administration Cross-Check Sheet')}">Switch to ${esc(counterpartUser.name)} to Verify</button>` : '')}
            </div>` : ''}
          </div>

          <div style="padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2)">
            <div class="spread">
              <b>2. International Data Account Verification</b>
              ${b.verifiedIntl ? badge('Signed','b-ok') : badge('Pending','b-warn')}
            </div>
            <div class="xs muted" style="margin-top:4px">${b.verifiedIntl ? `Verified by <b>${esc(b.verifiedIntl.name)}</b> on ${fmtDateTime(b.verifiedIntl.at)}` : 'Requires independent cross-check by an authorised International Data account.'}</div>
            ${!isCommitted && !b.verifiedIntl ? `<div style="margin-top:8px">
              ${mySide==='intl'
                ? `<button class="btn btn-xs btn-primary" data-act="dualcheck-sign" data-id="${b.id}" data-side="intl">${ic('check',12)} Sign as International Data (${esc(user.name)})</button>`
                : (counterpartUser ? `<button class="btn btn-xs btn-ghost" data-act="prompt-switch-account" data-u="${esc(counterpartUser.username)}" data-v="dualcheck" data-asset="${esc(b.code+' International Data Cross-Check Sheet')}">Switch to ${esc(counterpartUser.name)} to Verify</button>` : '')}
            </div>` : ''}
          </div>
        </div>

        ${!isCommitted ? `<div class="spread" style="margin-top:12px;padding-top:10px;border-top:1px solid var(--line-2)">
          <span class="xs muted">Client workflow requests both signatures. The shared service does not independently verify them.</span>
          <button class="btn btn-sm ${ready?'btn-primary':'btn-ghost'}" data-act="dualcheck-commit" data-id="${b.id}">${ic('lock',14)} Commit 2/2 Cross-Checked Master State</button>
        </div>` : ''}
      `);
    }).join('')}`;
}

/* ------------------------------------------------------------
   4. DEMO_SWITCH - Authorised-Account Switch Prompt & Banner
   ------------------------------------------------------------ */
const DEMO_SWITCH = {
  activeNotice: null,

  findBestUserForCap(cap){
    const users = (DB.db && DB.db.users || []).filter(u=>u.active);
    const preferred = ['mcm.kisumu','nurse.kisumu','focal.kisumu','liaison.kisumu','finance.kisumu','procurement','media.head','hr.officer','auditor','me.kisumu','me.officer','intl.data','kisumu.admin','chief.admin','director','country.dir'];
    for(const uname of preferred){
      const u = users.find(x=>x.username===uname);
      if(u && (!cap || RBAC.has(u, cap))) return u;
    }
    return users.find(u=>!cap || RBAC.has(u, cap)) || null;
  },

  openPrompt(username, targetView, assetName){
    const users = (DB.db.users||[]).filter(u=>u.active!==false);
    const stem = String(username||'').split('.')[0];
    const target = users.find(u=>u.username===username)
      || (stem ? users.find(u=>u.username.startsWith(stem)) : null);
    if(!target) return toast('Authorised demo account not found.','','err');
    const role = roleObj(target.roleId);
    const dept = role ? deptObj(role.dept) : null;
    const scope = (target.areaIds && target.areaIds.length)
      ? `${countyName(target.countyId)} · ${target.areaIds.map(areaName).join(', ')}`
      : (target.areaId ? `${countyName(target.countyId)} · ${areaName(target.areaId)}` : (target.countyId ? countyName(target.countyId) : 'All Counties · Organisation-Wide'));
    const pageTitle = assetName || (typeof VIEW_TITLES!=='undefined' && VIEW_TITLES[targetView]) || targetView || 'Authorised Workspace';
    _c6Modal('Switch to Authorised Account View',
      `<div>
        ${alertBox('info', `Viewing "${pageTitle}" as an Authorised Account`,
          `<span class="small">This page, sheet or asset belongs to a specific departmental role. Confirm below to switch your demo session and view it directly under the authorised account's exact permissions and workspace context.</span>`)}
        <div style="margin-top:14px;padding:14px 16px;border-radius:12px;background:var(--surface-2);border:1px solid var(--line)">
          <div class="xs muted" style="text-transform:uppercase;letter-spacing:.08em">Target Authorised Account</div>
          <div style="font-size:17px;font-weight:800;margin-top:3px">${esc(target.name)} <span class="xs mono muted">(@${esc(target.username)})</span></div>
          <div class="small" style="margin-top:4px">Role: <b>${esc(role?role.name:target.roleId)}</b> · Department: <b>${esc(dept?dept.name:'Operations')}</b></div>
          <div class="small" style="margin-top:2px">Authorised scope: <b>${esc(scope)}</b></div>
          <div class="small" style="margin-top:6px;padding-top:6px;border-top:1px solid var(--line-2)">Target page / sheet / asset: <b>${esc(pageTitle)}</b></div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" data-act="close-modal">Stay in Current Account (${esc(AUTH.user?AUTH.user.name:'Current')})</button>
          <button type="button" class="btn btn-primary" data-act="confirm-switch-account" data-u="${esc(target.username)}" data-v="${esc(targetView||'home')}" data-asset="${esc(pageTitle)}">${ic('key',14)} Switch & View as ${esc(target.name)}</button>
        </div>
      </div>`, 'w-md');
  },

  bannerHTML(){
    const n = DEMO_SWITCH.activeNotice;
    if(!n || !AUTH.user || AUTH.user.username !== n.username) return '';
    return `<div class="demo-view-bar no-print" role="region" aria-label="Switched account notice">
      <div class="small demo-view-copy">
        <span class="demo-view-ic">${ic('eye',15)}</span>
        <span>Now viewing <b>${esc(n.asset)}</b> as authorised account <b>${esc(n.name)}</b> (${esc(n.role)} · ${esc(n.scope)}).
        ${n.prevUsername && n.prevUsername !== n.username ? `<span class="xs demo-view-from"> Switched from @${esc(n.prevUsername)}.</span>` : ''}</span>
      </div>
      <div class="row demo-view-actions" style="gap:8px;flex-wrap:wrap">
        ${n.prevUsername && n.prevUsername !== n.username ? `<button class="btn btn-xs demo-bar-btn demo-bar-btn-primary" data-act="prompt-switch-account" data-u="${esc(n.prevUsername)}" data-v="home" data-asset="Previous Console Home">${ic('back',13)} Return to @${esc(n.prevUsername)}</button>` : ''}
        <button class="btn btn-xs demo-bar-btn demo-bar-btn-dismiss" data-act="dismiss-switch-banner">${ic('x',12)} Dismiss</button>
      </div>
    </div>`;
  }
};

/* ------------------------------------------------------------
   5. ROLE_CTX - Role-Contextual Navigation Labels, Hero Right
      Quick Tabs, Contextual Subpage Headers & Role Settings
   ------------------------------------------------------------ */
/* The one place a role-preference key is declared as connected.

   Everything not listed here is stored and shown, but is marked "not yet
   applied" on the settings card, because no code consults it. Move a key into
   this object only when the code that draws the promised thing has been changed
   to read the person's stored value - and a suite that renders each role's card
   will fail if the two ever disagree. */
const ROLE_PREF_WIRED = {
  focusDigest: true,
  critBannerFirst: true,
};

const ROLE_CTX = {
  groupLabel(user, groupLabel){
    if(!user) return groupLabel;
    const r = user.roleId;
    if(BOARD_ROLE_IDS.includes(r))return ({Overview:'Oversight workspace',Leadership:'Board & international oversight'})[groupLabel]||'Oversight account';
    if(groupLabel==='Partner & referral'&&['assistant','liaison','nurse'].includes(r))return 'Clinical referral reporting';
    const role = roleObj(r) || {};
    const cLabel = user.countyId ? countyName(user.countyId).replace(/\s+County Office$/i,'') : 'National';
    const byRole = {
      director: {
        'Overview':'Country Director Command',
        'Leadership':'National Executive Governance',
        'Reporting':'Board & Strategic Reporting',
        'Finance & procurement':'National Budget & Statutory',
        'Partner & referral':'Government & MoH Partnerships',
        'Patients & field':'Programme Caseload Oversight',
        'People':'Executive HR & Delegation',
        'System':'Executive Credential Governance',
        'Assurance':'Institutional Risk & Assurance',
        'Hospital operations':'Emergency Referral Escalations',
        'Clinical & pharmacy':'Specialist 120d PDCA Oversight',
        'Department life':'Executive Recognition & Culture'
      },
      president: {
        'Overview':'Presidential Governance',
        'Leadership':'Foundation Strategy & Board',
        'Reporting':'Global Impact & Donor Briefs',
        'Partner & referral':'Government & Strategic Partners',
        'Finance & procurement':'Stewardship & Budget Summary',
        'Hospital operations':'Executive Referral Oversight',
        'People':'Leadership Authority',
        'Assurance':'Institutional Governance Audit',
        'System':'Presidential Preferences & Governance',
        'Department life':'Foundation Culture & Honours'
      },
      'program.admin': {
        'Overview':'Chief Programme Command',
        'Leadership':'Cross-County Programme Direction',
        'Reporting':'Programme Performance Reports',
        'Patients & field':'Cross-County Caseload Watch',
        'Ministry & teams':'County Ministry Area Teams',
        'Hospital operations':'Programme Hospital Escalations',
        'Care centre':'Programme Respite Oversight',
        'Partner & referral':'MoH & Facility Partnerships',
        'Finance & procurement':'Programme Budget & Statutory',
        'People':'Programme Staffing & Coverage',
        'Assurance':'Programme Quality & Indicators',
        'System':'Account Approvals & Governance',
        'Department life':'Programme Culture & Evaluation'
      },
      'program.assistant': {
        'Overview':'Programme Secretary Desk',
        'Leadership':'Executive Sitting & Briefs',
        'Reporting':'Monday Packs & Programme Reports',
        'Finance & procurement':'Programme Office Operations',
        'Patients & field':'Programme Beneficiary Overview',
        'Ministry & teams':'Area Team Coordination',
        'People':'Leave & Coverage Coordination',
        'System':'Programme Credential & Recovery Desk',
        'Department life':'Programme Office Directory',
        'Hospital operations':'Programme Hospital & Clinic Dates'
      },
      chief: {
        'Overview':'CareLink OS Control',
        'System':'Platform Engineering & Security',
        'Assurance':'Audit Chain, Security & KHIS',
        'Reporting':'Platform & Statutory Reports',
        'Finance & procurement':'Statutory Compliance Ledger',
        'Patients & field':'Master Registry Index',
        'People':'Platform Delegation & Authority',
        'Department life':'Online Presence & Custody',
        'Hospital operations':'Platform Hospital Liaison Oversight',
        'Clinical & pharmacy':'Clinical Review Queue Oversight'
      },
      it: {
        'Overview':'ICT & Technical Desk',
        'System':'Infrastructure, Cloud & Backups',
        'Assurance':'Security Self-Test & APIs',
        'Reporting':'Technical Operations Reports',
        'Department life':'ICT Asset & Online Status'
      },
      caregiver: {
        'Overview':'My Field Care Desk',
        'Patients & field':'My Assigned Households',
        'Partner & referral':'Approved Household Referrals',
        'Ministry & teams':'My Ministry Area Team',
        'Hospital operations':'Hospital Escorts & Clinics',
        'Care centre':'Homestay & Respite Handover',
        'Clinical & pharmacy':'Household Care Plans',
        'Reporting':'My Field Visit Summary',
        'Department life':'My Coins & Field Weather'
      },
      chw: {
        'Overview':'My CHV Community Desk',
        'Patients & field':'My Community Households',
        'Partner & referral':'Approved Community Referrals',
        'Ministry & teams':'Area Outreach Team',
        'Hospital operations':'Clinic Escort Requests',
        'Care centre':'Respite & Care Handover',
        'Clinical & pharmacy':'Community Care Plans',
        'Reporting':'Community Activity Summary',
        'Department life':'CHV Coins & Field Weather'
      },
      coordinator: {
        'Overview':`${cLabel} Area Coordination`,
        'Patients & field':'Area Households & Visits',
        'Partner & referral':'Approved Area Referrals',
        'Ministry & teams':'Area Caregivers & Visit Days',
        'Hospital operations':'Area Hospital Referrals',
        'Care centre':'Care Centre Placements',
        'Clinical & pharmacy':'Area Care Plans',
        'Reporting':'Area Performance & Targets',
        'System':'Area Desk Preferences',
        'Department life':'Area Team Recognition'
      },
      mcm: {
        'Overview':'Case Management Desk',
        'Patients & field':`${cLabel} Clinical Caseload`,
        'Clinical & pharmacy':'Acuity, SOAP, Rx & 120d PDCA',
        'Hospital operations':'Hospital Approvals & Recon',
        'Care centre':'Clinical Respite & Safeguarding',
        'Reporting':'Clinical & Referral Reports',
        'Media & governance':'Beneficiary Story Consent',
        'Ministry & teams':'Field-Clinical Team Sync',
        'Partner & referral':'Hospital CCC Referrals',
        'Assurance':'Clinical Data Completeness',
        'System':'Clinical Preferences',
        'Department life':'Clinical Library & Interns'
      },
      depthead: {
        'Overview':'Clinical Department Desk',
        'Patients & field':'Department Clinical Caseload',
        'Clinical & pharmacy':'Clinical Oversight & Pharmacy',
        'Hospital operations':'Hospital Referral Approvals',
        'Care centre':'Care Centre & Safeguarding',
        'Reporting':'Department Clinical Reports',
        'Ministry & teams':'Clinical & Field Teams',
        'People':'Clinical Staffing & Coverage',
        'Assurance':'Clinical Quality Assurance',
        'System':'Department Settings',
        'Department life':'Clinical Library & Evaluation'
      },
      nurse: {
        'Overview':'Nursing & Triage Desk',
        'Patients & field':'Triage & Ward Caseload',
        'Clinical & pharmacy':'Dispensing, TB & Care Plans',
        'Hospital operations':'Hospital Referrals & Escorts',
        'Care centre':'Ward Occupancy & Safeguarding',
        'Reporting':'Nursing & Ward Summary',
        'Ministry & teams':'Caregiver Triage Sync',
        'Department life':'Clinical Library & Safety'
      },
      liaison: {
        'Overview':'Hospital Focal Desk',
        'Hospital operations':'Facility Queue, Visits & Recon',
        'Patients & field':'Hospitalised Beneficiaries',
        'Clinical & pharmacy':'Inpatient Clinical & Rx Notes',
        'Ministry & teams':'Field Escort Coordination',
        'Care centre':'Post-Discharge Respite',
        'Reporting':'Hospital Referral Reports',
        'Department life':'Hospital Desk Tools'
      },
      countyadmin: {
        'Overview':`${cLabel} County Office Desk`,
        'Patients & field':`${cLabel} Intake & Beneficiary Ops`,
        'Ministry & teams':`${cLabel} Ministry Area Teams`,
        'Finance & procurement':`${cLabel} County Finance & OpEx`,
        'Hospital operations':`${cLabel} Hospital Reconciliations`,
        'People':`${cLabel} County Staff & Coverage`,
        'Reporting':`${cLabel} County Management Reports`,
        'System':`${cLabel} Staff Accounts & Urgent Desk`,
        'Fleet & transport':`${cLabel} County Vehicles & Trips`,
        'Assurance':`${cLabel} County Audit & Quality`,
        'Partner & referral':`${cLabel} MoH County Partnership`,
        'Care centre':`${cLabel} Care Centre Oversight`,
        'Department life':`${cLabel} Office Assets & Presence`
      },
      assistant: {
        'Overview':`${cLabel} Admin & Secretary Desk`,
        'Patients & field':'Hard-Copy Intake & Pipeline',
        'Clinical & pharmacy':'Scanned Clinical Paper Filing',
        'Finance & procurement':'Office Petty Cash & PAYG',
        'Hospital operations':'Clinic Receipt Filing',
        'Care centre':'Care Centre Intake Filing',
        'Assurance':'Document Completeness Check',
        'System':'County Desk Preferences',
        'Reporting':'Monday Minutes & Office Reports',
        'Department life':'Office Equipment & Directory'
      },
      finance: {
        'Overview':`${cLabel} Finance Control Desk`,
        'Finance & procurement':'Ledger, Budgets & Statutory',
        'Reporting':'Financial & Variance Reports',
        'Hospital operations':'Hospital Bills & Receipt Recon',
        'Department life':'Finance Office Tools'
      },
      procurement: {
        'Overview':'Supply Chain & Procurement',
        'Finance & procurement':'Purchase Orders & Foodbags',
        'Reporting':'Supply & Expenditure Reports',
        'Hospital operations':'Urgent Medical Procurement',
        'Department life':'122-Item Asset Custody'
      },
      hr: {
        'Overview':'Human Capital Desk',
        'People':'Staff Roster, Leave & Handovers',
        'Reporting':'HR & Workforce Reports',
        'System':'Staff Account Provisioning',
        'Department life':'Evaluations, Interns & OHS'
      },
      welfare: {
        'Overview':'Staff Welfare Desk',
        'People':'Wellbeing, Leave & Support',
        'Reporting':'Staff Welfare Summary',
        'Department life':'OHS Safety & Recognition'
      },
      mediahead: {
        'Overview':'Media & Ethics Studio',
        'Media & governance':'Storytelling, Consent & Policy',
        'Reporting':'Donor & Impact Publications',
        'Department life':'Media Library & Gear Custody',
        'Hospital operations':'Partner Clinic Story Releases'
      },
      pr: {
        'Overview':'Public Relations Desk',
        'Media & governance':'Partner Comms & Consent',
        'Reporting':'Partner & Donor Briefings',
        'Department life':'Communications Library'
      },
      auditor: {
        'Overview':'Independent Audit Desk',
        'Assurance':'Audit Trail, Controls & Findings',
        'Reporting':'Assurance & Variance Reports',
        'Finance & procurement':'Audited Ledger & Vouchers',
        'Hospital operations':'Hospital Receipt Audit',
        'Clinical & pharmacy':'Clinical Record Compliance',
        'People':'HR & Delegation Compliance',
        'System':'Audit Governance Settings',
        'Department life':'Assurance Reference'
      },
      me: {
        'Overview':`${cLabel} M&E Verification Desk`,
        'Reporting':'Indicator Reports & Pivot Maps',
        'Assurance':'Data Quality & KHIS Staging',
        'Patients & field':`${cLabel} Cohort & PDCA Metrics`,
        'Clinical & pharmacy':'Clinical & Growth Indicators',
        'Hospital operations':'Referral Outcome Metrics',
        'Finance & procurement':'Cost-Effectiveness Metrics',
        'Partner & referral':'MoH & Partner Indicators',
        'Ministry & teams':'Area Coverage Metrics',
        'System':'M&E Indicator Settings',
        'Department life':'M&E Reference Library'
      },
      intldata: {
        'Overview':'International Data Desk',
        'Leadership':'Executive Analytics Briefs',
        'Assurance':'Global QA, Co-Work & KHIS',
        'Reporting':'Cross-County Analytics & Reports',
        'Clinical & pharmacy':'120d PDCA Outcome Metrics',
        'Patients & field':`${DEMO_REGISTER.patients.toLocaleString('en-GB')}-Beneficiary Cohort Index`,
        'Ministry & teams':'Cross-County Area Metrics',
        'Partner & referral':'Global Partner Indicators',
        'Finance & procurement':'Unit-Cost & Steward Metrics',
        'Hospital operations':'Cross-County Clinic Attendance',
        'System':'Master Sync & Data Governance',
        'Department life':'Data Governance Reference'
      },
      'intl.medical': {
        'Overview':'International Medical Desk',
        'Clinical & pharmacy':'120+ Day Specialist Reviews',
        'Patients & field':'Extended-Stay Clinical Cohort',
        'Ministry & teams':'Clinical-Field Case Sync',
        'Reporting':'Clinical Outcome Reports',
        'Department life':'Clinical Reference Library',
        'Hospital operations':'International Clinic Reviews & TCA'
      },
      vehicle: {
        'Overview':'Fleet & Escort Dispatch',
        'Fleet & transport':'Vehicles, Escorts & Fuel Logs',
        'Finance & procurement':'Fuel & Maintenance Imprest',
        'Reporting':'Fleet Mileage & Trip Reports',
        'Department life':'Fleet Safety & Weather'
      },
      homestay: {
        'Overview':'Homestay & Care Centre Desk',
        'Care centre':'Beds, Meals & Safeguarding',
        'Patients & field':'Resident Beneficiaries',
        'Hospital operations':'Resident Clinic Escorts',
        'Reporting':'Occupancy & Care Summary',
        'Department life':'Care Centre Safety & Weather',
        'Clinical & pharmacy':'Homestay Clinical Review Queue'
      },
      'ccc.clinician': {
        'Overview':'CCC / PSC Partner Desk',
        'Partner & referral':'Facility Referrals & PMI Check',
        'Hospital operations':'Shared Referral Follow-Up',
        'Ministry & teams':'LOMAMO Liaison Contacts',
        'Reporting':'Master Referral Feedback'
      },
      'gov.partner': {
        'Overview':'MoH County Partnership',
        'Partner & referral':'Aggregate Health Partnership',
        'Ministry & teams':'County Sub-Area Coverage',
        'Reporting':'DPA-Redacted County Briefs'
      }
    };
    if(byRole[r] && byRole[r][groupLabel]) return byRole[r][groupLabel];
    const rolePrefix = (role.name||'Role').replace(/\s*[\/&]+\s*/g, ' ').replace(/\s+Console$/i, '').trim().split(/\s+/).slice(0,2).join(' ');
    if(groupLabel === 'Overview') return `${rolePrefix} Workspace`;
    return `${rolePrefix} · ${groupLabel}`;
  },

  navLabel(user, id, fallback){
    if(!user) return fallback;
    if(BOARD_ROLE_IDS.includes(user.roleId))return ({home:'Oversight home',boardworkspace:'Board & International Oversight',settings:'My oversight account'})[id]||fallback;
    if(id==='masterreferrals')return 'Master Referral reports';
    const r = user.roleId;
    const role = roleObj(r) || {};
    const cShort = user.countyId ? countyName(user.countyId) : 'Global';
    const map = {
      caregiver: {
        home:'My Caregiver Home', smartflow:'Field Care Smart Workflow', monday:`${cShort} Monday Case Review`,
        attention:'Household Red Flags', drafts:'My Field Visit Drafts', patients:'My Assigned Households',
        visits:'Home Visits & Follow-Ups', bmiboard:'Household BMI & Child MUAC', schedule:'My Weekly Visit Route',
        visitplan:'Smart Visit Route Learner', requests:'Hospital Escorts & Clinics', forms:'Field Care Forms (LMMK)',
        pdca:'30-Day & 120-Day PDCA', households:'Households & Care Chains', programdays:'Household Programme Days',
        teams:'My Area Team & Visit Days', care:'Homestay Bed & Handover', careplans:'Beneficiary Care Plans',
        reports:'My Area Visit Summary', recognition:'My C-DIMS Coins', weather:'Field Weather Board',
        repeat:'Returning Beneficiary Check', cccdesk:'Approved Household Referrals', calendar:'My Visit & Clinic Calendar',
        messages:'Area Team & Nurse Inbox', settings:'My Tablet & Field Preferences', leave:'My Leave & Reliever Plan',
        handover:'Household Reliever Handover', workplans:'My Monthly Field Plan'
      },
      chw: {
        home:'CHV Community Home', smartflow:'CHV Household Smart Workflow', monday:`${cShort} Monday Field Sync`,
        patients:'My Community Households', visits:'Household Wellness Visits', drafts:'My Community Drafts',
        cccdesk:'Approved Community Referrals', calendar:'Community Visit Calendar', messages:'Coordinator & Nurse Inbox', settings:'My CHV Preferences',
        leave:'My Availability & Leave'
      },
      coordinator: {
        home:`${cShort} Area Coordinator Home`, smartflow:'Area Coordination Smart QA', monday:`${cShort} Monday Area Agenda`,
        attention:'Area Household Escalations', patients:'Ministry Area Caseload', visits:'Area Caregiver Visits',
        bmiboard:'Area BMI & Nutrition Watch', pdca:'Area PDCA & Graduation Queue', teams:'Area Caregiver Teams & Days', cccdesk:'Approved Area Referrals',
        drafts:'Area Coordination Drafts', calendar:'Area Visit & Sitting Calendar', messages:'Caregiver & County Inbox',
        settings:'Coordinator Console Settings'
      },
      nurse: {
        home:'Nursing & Triage Home', smartflow:'Nursing Triage Smart QA', monday:`${cShort} Clinical Monday Brief`,
        patients:'Clinical Patient Caseload', bmiboard:'Clinical BMI & SAM Triage', pharmacy:'Medicine Stock & FEFO',
        tbcare:'TB Dispensing Control', careplans:'Omaha Holistic Care Plans', requests:'Hospital Referrals & Reviews',
        forms:'Clinical Assessment Forms', pdca:'Clinical PDCA & Discharges', drafts:'Clinical Triage Drafts',
        calendar:'Clinic & Ward Schedule', messages:'Clinical & Caregiver Inbox', settings:'Nursing & Ward Preferences'
      },
      mcm: {
        home:'Case Management Home', smartflow:'MCM Clinical & 120d Smart QA', monday:`${cShort} Monday Case Escalations`,
        clinicalmcm:'MCM Acuity & SOAP Console', intlmedical:'120+ Day PDCA Specialist Queue',
        patients:`${cShort} Clinical Register`, bmiboard:'County BMI & Malnutrition Watch', pdca:'PDCA 120-Day & Discharges',
        requests:'Hospital Approvals & Referrals', referral:'Master Referral Document', conditions:'Clinical Condition Register',
        drafts:'Case Management Drafts', calendar:'Clinical Review Calendar', messages:'Clinical & Hospital Inbox',
        settings:'Case Management Preferences'
      },
      depthead: {
        home:'Clinical Department Home', smartflow:'Department Clinical Smart QA', monday:`${cShort} Monday Dept Brief`,
        clinicalmcm:'Department Case Oversight', patients:'Department Clinical Register', pdca:'PDCA & Discharge Approvals',
        requests:'Hospital Referral Oversight', drafts:'Department Clinical Drafts', settings:'Clinical Dept Settings'
      },
      liaison: {
        home:'Hospital Focal Desk Home', smartflow:'Hospital Escort Smart Workflow', monday:'Hospital Department Update',
        liaison:'JOOTRH & Facility Queue', requests:'Hospital Visits & Clinic Feedback', recon:'Hospital Receipt Reconciliation',
        patients:'Hospitalised Beneficiaries', drafts:'Hospital Liaison Drafts', calendar:'Outpatient Clinic Bookings',
        messages:'Caregiver & MCM Liaison Inbox', settings:'Hospital Desk Preferences'
      },
      assistant: {
        home:`${cShort} Admin & Secretary Home`, smartflow:'Intake Scan & Secretary QA',
        monday:`${cShort} Monday Secretary & Minutes`, hardcopy:'Hard-Copy Intake & Scans',
        pipeline:'Physical Assessment Pipeline', adminops:'Daily Office Petty Cash & Ops',
        drafts:'Minutes & Intake Drafts', calendar:`${cShort} Office & Sitting Calendar`,
        messages:`${cShort} Office Coordination Inbox`, settings:'Admin Secretary Preferences'
      },
      'program.assistant': {
        home:'Programme Assistant Home', smartflow:'Programme & Secretary Smart QA',
        monday:'Monday Master Secretary Desk', adminops:'Programme Operations & Statutory',
        reports:'Programme & County Reports', drafts:'Programme Secretary Drafts', settings:'Programme Assistant Settings'
      },
      countyadmin: {
        home:`${cShort} County Admin Home`, smartflow:`${cShort} County Operations QA`,
        monday:`${cShort} Monday Management Chair`, adminops:'Daily PAYG, 9th Statutory & OpEx',
        hardcopy:'Hard-Copy Scans Verification', finance:`${cShort} County Expenditure`,
        users:`${cShort} Urgent Sign-In & Staff Desk`, reports:`${cShort} County Reports`,
        drafts:`${cShort} Admin Drafts`, calendar:`${cShort} County Operations Calendar`, settings:`${cShort} County Office Settings`
      },
      finance: {
        home:`${cShort} Finance Control Home`, smartflow:'Voucher, eTIMS & Statutory QA',
        monday:`${cShort} Monday Budget Brief`, adminops:'PAYG, Weekly Suppliers & 9th Statutory',
        finance:'Expenditure & Ledger Control', costing:'Cost per Patient Analytics', budget:'Departmental Budget Lines',
        foodbudget:'Projected Food & Hygiene Budget', reports:'Financial & Variance Reports',
        drafts:'Voucher & Ledger Drafts', calendar:'Statutory & Cut-Off Calendar', settings:'Finance Control Preferences'
      },
      procurement: {
        home:'Procurement & Supply Home', smartflow:'4-Tier Quotes, GRN & Foodbag QA',
        monday:'Monday Foodbag & Supply Count', procurement:'Purchase Orders & 4-Tier Quotes',
        foodbudget:'Weekly Foodbag & Hygiene Calculator', inventory:'122-Item Equipment Register',
        drafts:'Requisition & PO Drafts', calendar:'Supplier Delivery & Cheque Calendar', settings:'Procurement Preferences'
      },
      mediahead: {
        home:'Media & Ethics Studio Home', smartflow:'Consent & Zero-PII Story QA',
        monday:'Monday Impact & Comms Brief', media:'Verified Media Library', studio:'Ethical Storytelling Studio',
        consent:'Signed Consent Register', publish:'Dignity Publication Queue', donor:'Partner & Donor Impact Brief',
        inventory:'Media & Office Equipment Custody', drafts:'Story & Publication Drafts', settings:'Media & Consent Settings'
      },
      pr: {
        home:'Public Relations Home', smartflow:'Partner Comms & Ethics QA', monday:'Monday Communications Brief',
        pr:'Partner & Public Relations Desk', donor:'Donor Impact Summary', drafts:'PR & Partner Drafts', settings:'PR Workspace Settings'
      },
      hr: {
        home:'Human Resources Home', smartflow:'Leave Coverage & Handover QA', monday:'Monday Attendance & Relievers',
        staff:'Staff register · HR Roster', leave:'Staff Leave & Off-Days', handover:'Signed Role Handover & Takeover',
        workplans:'Monthly Staff Work Plans', evaluation:'Staff Performance Evaluation', drafts:'HR & Policy Drafts',
        calendar:'Leave & Roster Calendar', settings:'HR Governance Settings'
      },
      welfare: {
        home:'Staff Welfare Home', smartflow:'Staff Wellbeing & Support QA', welfare:'Staff Welfare & Support Register',
        leave:'Staff Leave & Coverage', drafts:'Welfare Support Drafts', settings:'Welfare Desk Settings'
      },
      vehicle: {
        home:'Fleet & Dispatch Home', smartflow:'Trip Log, Fuel & Escort QA', monday:'Monday Weekly Route & Dispatch',
        vehicles:'Foundation Vehicle Register', trips:'Hospital Escorts, Trips & Fuel', calendar:'Vehicle Dispatch Schedule',
        drafts:'Trip & Maintenance Drafts', settings:'Fleet Dispatch Settings'
      },
      auditor: {
        home:'Internal Audit & Assurance Home', smartflow:'Independent Audit & Variance QA',
        audit:'Audit Findings & Exceptions', history:'Immutable Audit Trail', accessaudit:'Role & Authority Matrix Audit',
        quality:'Beneficiary & Voucher QA', finance:'Audited Expenditure Ledger', drafts:'Audit Working Notes',
        settings:'Assurance Console Settings'
      },
      me: {
        home:`${cShort} M&E Analytics Home`, smartflow:'Indicator & 100% Completeness QA',
        monday:`${cShort} Monday Indicator Brief`, reports:'M&E Indicator Reports', targets:'Versioned Targets & Baselines',
        quality:'Data Completeness Verification', analytics:'Pivot Tables & Area Maps', interop:'KHIS / DHIS2 Staging',
        drafts:'M&E Verification Drafts', settings:'M&E Console Preferences'
      },
      intldata: {
        home:'International Data Home', smartflow:'Cross-County Co-Work & Indicator QA',
        dualcheck:'Admin / Intl 2/2 Co-Work Lock', analytics:'Cross-County Indicators', interop:'KHIS & Partner Exports',
        quality:`Global ${DEMO_REGISTER.patients.toLocaleString('en-GB')}-Record QA Audit`, drafts:'International Data Drafts', settings:'International Data Preferences'
      },
      'intl.medical': {
        home:'International Medical Home', smartflow:'120+ Day PDCA Specialist QA',
        intlmedical:'120+ Day PDCA Specialist Dossiers', clinicalmcm:'Cross-County Clinical Oversight',
        bmiboard:'Global Anthropometry & SAM Watch', pdca:'Official C-DIMS PDCA Reports', settings:'Specialist Review Settings'
      },
      director: {
        home:'Country Director Command Home', smartflow:'Executive Approvals & National QA',
        monday:'National & County Monday Synthesis', executive:'National Executive Summary', compare:'Kisumu vs Homa Bay Comparison',
        execconsole:'Executive Sitting Console', adminops:'Statutory, OpEx & Societies Compliance',
        reports:'Executive Report Centre', archive:'Official Report Archive', targets:'National Targets & Baselines',
        conditions:'National Morbidity Summary', donor:'Strategic Donor & Partner Brief', analytics:'National Analytics & Maps',
        finance:'National Expenditure Oversight', costing:'Cost per Beneficiary Analysis', foodbudget:'National Food & Hygiene Budget',
        govdashboard:'MoH & County Gov Partnership', patients:'National Beneficiary Register', bmiboard:'National Nutrition & SAM Overview',
        pdca:'120-Day & Discharge PDCA Oversight', programdays:'Programme Duration Watch', intlmedical:'120+ Day Specialist Escalations',
        urgent:'Emergency Cases vs Budget', staff:'Senior Staff Roster', leave:'Executive Leave Approvals',
        handover:'Executive Authority Handover', workplans:'Departmental Work Plans', delegation:'Time-Bound Authority Delegation',
        audit:'Audit Findings & Risk', accessaudit:'Role & Authority Matrix Audit', quality:'National Data Completeness',
        indicators:'Strategic Programme Indicators', dualcheck:'Executive Co-Work Oversight', messages:'Executive & County Leadership Inbox',
        calendar:'National Governance Calendar', recognition:'Foundation C-DIMS Coins', evaluation:'Executive Staff Evaluation',
        drafts:'Executive Decision Drafts', settings:'Country Director Settings'
      },
      president: {
        home:'Presidential Governance Home', smartflow:'Institutional Covenant & Board QA',
        executive:'Foundation Impact & Stewardship', compare:'County Strategic Comparison', execconsole:'Executive Board Console',
        donor:'Global Donor & Partner Brief', settings:'Presidential Console Settings'
      },
      'program.admin': {
        home:'Chief Programme Admin Home', smartflow:'Cross-County Programme & QA Hub',
        monday:'Cross-County Monday Directives', executive:'Programme Executive Summary', compare:'County Programme Comparison',
        adminops:'Programme Statutory & OpEx Control', users:'Staff Account Approvals', settings:'Programme Admin Settings'
      },
      chief: {
        home:'CareLink OS Control Home', smartflow:'System Architecture & Security QA',
        devconsole:'Dev Console & Version Control', dualcheck:'Admin / Intl Co-Work Lock',
        users:'Accounts, Provisioning & Urgent Desk', roles:'Custom Roles & Capabilities',
        governance:'DPA Credentials & Recovery', settings:'Host, Security & Theme Defaults',
        patients:'Beneficiary Metadata Index'
      },
      'ccc.clinician': {
        home:'CCC Partner Desk Home', smartflow:'CCC Referral & Linkage QA',
        cccdesk:'CCC / PSC Referral Desk', pmi:'Patient Master Index (PMI)',
        drafts:'Referral Feedback Drafts', settings:'Facility Desk Preferences'
      },
      'gov.partner': {
        home:'MoH County Partnership Home', smartflow:'County Partnership Overview',
        govdesk:'Aggregate County Health Desk', reports:'DPA-Redacted County Reports',
        settings:'Partner Display Preferences'
      },
      me: {
        home:`${cShort} M&E Verification Home`, smartflow:'Indicator & KHIS Verification QA',
        drafts:'M&E Verification Drafts', settings:'M&E Desk Preferences'
      },
      vehicle: {
        home:'Fleet & Dispatch Home', smartflow:'Escort & Trip Log QA',
        fleet:'Vehicles, Trips & Fuel Register', drafts:'Dispatch Log Drafts',
        settings:'Fleet Desk Preferences'
      }
    };
    /* The TCA date is the same fact in every console, so it carries the same
       name in every console rather than a role-specific one. */
    if(id === 'appointments') return 'Clinic Appointments (TCA)';
    if(id === 'reviewqueue') return 'Clinical Review Queue (oldest first)';
    if(map[r] && map[r][id]) return map[r][id];
    /* Dynamic customization for any custom user-defined role! */
    const customPrefix = (role.name || r || 'Role').replace(/\s*[\/&]+\s*/g, ' ').replace(/\s+Console$/i,'').trim().split(/\s+/).slice(0,2).join(' ');
    if(id === 'home') return `${customPrefix} Home`;
    if(id === 'smartflow') return `${customPrefix} Smart Workflow`;
    if(id === 'monday') return `${cShort} Monday Meeting`;
    if(id === 'drafts') return `${customPrefix} Drafts`;
    if(id === 'settings') return `${customPrefix} Preferences`;
    return fallback;
  },

  /* Which preferences are actually consulted.

     A key appears here only when the code that draws the thing the switch
     promises reads the person's stored value. Everything else is still recorded
     and still shown, but the row says "not yet applied" rather than pretending. */
  heroQuickTabs(user){
    /* focusDigest: "Show Daily Priority Summary Strip - display live counts for
       your department right inside your greeting banner". This function is that
       strip, so the switch can honour it exactly: off means no strip, and the
       person is told so rather than being left wondering where it went. */
    const pref = (DB.db.personalPrefs && DB.db.personalPrefs[user.id]) || {};
    if (pref.focusDigest === false) return [];
    const ps = repo.patientList(user);
    const openConcerns = (DB.db.concerns||[]).filter(c=>c.status==='open' && ps.some(p=>p.id===c.patientId)).length;
    const activeReqs = repo.requests(user).filter(r=>!['closed','rejected','declined'].includes(r.status)).length;
    const followUpsDue = repo.requests(user).filter(r=>['reconciled','completed','closed'].includes(r.status) && !r.postFollowUp).length;
    const unread = _c6UnreadCount(user);
    const dqCount = RBAC.has(user,'patient.list') ? REPORTS.dataQuality(user).length : 0;
    const canQuality = RBAC.has(user,'dq.manage')||RBAC.has(user,'audit.view')||RBAC.has(user,'indicator.manage');
    const hasReports = RBAC.has(user,'report.patient_days')||RBAC.has(user,'report.patient_figures')||RBAC.has(user,'report.expenditure')||RBAC.has(user,'report.executive')||RBAC.has(user,'report.departmental');

    const canMsg = RBAC.has(user,'message.use') && !((roleObj(user.roleId)||{}).scope||{}).readOnly;
    const msgTab = canMsg ? { label:'Messages', count:unread, v:'messages', icon:'mail' } : { label:'Calendar', count:(DB.db.calendarEvents||[]).length, v:'calendar', icon:'calendar' };

    const r = user.roleId;
    if(['president','director'].includes(r)){
      return [
        { label:'Executive Reports', count:8, v:'reports', icon:'file' },
        ...(RBAC.has(user,'patient.list') ? [{ label:'Open Concerns', count:openConcerns, v:'attention', icon:'alert', alert:openConcerns>0 }] : [{ label:'County Compare', count:2, v:'compare', icon:'columns' }]),
        { label:'Hospital Flow', count:activeReqs, v:'executive', icon:'hospital' },
        ...(canQuality && RBAC.has(user,'patient.list') ? [{ label:'Data Quality', count:dqCount, v:'quality', icon:'shield', alert:dqCount>0 }] : []),
        msgTab
      ];
    }
    if(['caregiver','chw'].includes(r)){
      return [
        { label:'Open Concerns', count:openConcerns, v:'attention', icon:'alert', alert:openConcerns>0 },
        { label:'Clinic Follow-Ups', count:followUpsDue, v:RBAC.has(user,'hosp.request.create')?'requests':'visits', icon:'hospital', alert:followUpsDue>0 },
        ...(typeof CLINIC_APPT!=='undefined' && CLINIC_APPT.upcoming(user,{withinDays:21}).length
          ? [{ label:'Clinic Dates (TCA)', count:CLINIC_APPT.upcoming(user,{withinDays:21}).length, v:'appointments', icon:'calendar', alert:CLINIC_APPT.upcoming(user,{withinDays:3}).length>0 }]
          : []),
        { label:'My Home Visits', count:ps.length, v:'visits', icon:'home' },
        { label:'30-Day Reviews', count:PDCAX.due(user,{days:14}).length, v:'pdca', icon:'repeat' },
        msgTab
      ];
    }
    if(['nurse','mcm','depthead'].includes(r)){
      const pendingDisch = ps.filter(p=>p.status==='discharge_recommended').length;
      return [
        { label:'Clinical Concerns', count:openConcerns, v:'attention', icon:'alert', alert:openConcerns>0 },
        { label:'Discharge & Referrals', count:pendingDisch, v:'pdca', icon:'send', alert:pendingDisch>0 },
        { label:'Hospital & MOPC/GOPC', count:activeReqs, v:RBAC.has(user,'hosp.request.create')||RBAC.has(user,'hosp.request.review')?'requests':'patients', icon:'hospital' },
        { label:'Clinic Dates (TCA)', count:(typeof CLINIC_APPT!=='undefined'?CLINIC_APPT.upcoming(user,{withinDays:21}).length:0), v:'appointments', icon:'calendar' },
        ...(typeof REVIEW_QUEUE!=='undefined' && REVIEW_QUEUE.build(user).queued
          ? [{ label:'Review Queue', count:REVIEW_QUEUE.build(user).queued, v:'reviewqueue', icon:'clipboard', alert:REVIEW_QUEUE.build(user).oldestAge>=3 }]
          : []),
        { label:'Clinical Reports', count:6, v:hasReports?'reports':'careplans', icon:'file' },
        msgTab
      ];
    }
    if(r === 'liaison'){
      const unacked = repo.requests(user).filter(x=>x.postFollowUp && !x.postFollowUp.hospitalAck).length;
      return [
        { label:'Caregiver Feedback', count:unacked, v:'liaison', icon:'send', alert:unacked>0 },
        { label:'Active Hospital Queue', count:activeReqs, v:'liaison', icon:'hospital' },
        { label:'Reconciled Visits', count:repo.requests(user).filter(x=>x.status==='reconciled').length, v:'requests', icon:'check' },
        msgTab
      ];
    }
    if(['chief','countyadmin','intldata'].includes(r)){
      const pendingCW = (DUALCHECK.ensureStore(), (DB.db.coWorkBatches||[]).filter(b=>b.status!=='committed').length);
      return [
        { label:'Co-Work Cross-Check', count:pendingCW, v:'dualcheck', icon:'shield', alert:pendingCW>0 },
        { label:'Reports & Exports', count:7, v:'reports', icon:'file' },
        { label:'Data Quality', count:dqCount, v:'quality', icon:'alert', alert:dqCount>0 },
        msgTab
      ];
    }
    return [
      { label:'Department Reports', count:hasReports?6:2, v:hasReports?'reports':'calendar', icon:'file' },
      { label:'Priority Items', count:openConcerns || activeReqs, v:RBAC.has(user,'patient.list')?'attention':'calendar', icon:'alert', alert:(openConcerns||activeReqs)>0 },
      { label:'Schedule', count:(DB.db.calendarEvents||[]).length, v:'calendar', icon:'calendar' },
      msgTab
    ];
  },

  roleBarConfig(user){
    const r = user.roleId;
    const isKsmHQ = user.countyId === 'kisumu' || isGlobal(user);
    if (r === 'chief') {
      return {
        tabs: [
          { v: 'home', l: 'System Home', ic: 'home' },
          { v: 'devconsole', l: 'Development Console', ic: 'flow' },
          { v: 'users', l: 'Users & Silent Override', ic: 'userplus' },
          { v: 'adminops', l: 'Admin Ops & 9th Statutory', ic: 'calendar' },
          { v: 'history', l: 'Audit Trail', ic: 'history' },
          { v: 'mastermap', l: 'Master Mapping', ic: 'columns' }
        ],
        cta: { act: 'go', v: 'devconsole', l: 'Open Dev Console & SMS Pack', ic: 'key' }
      };
    }
    if (r === 'it') {
      return {
        tabs: [
          { v: 'home', l: 'ICT Home', ic: 'home' },
          { v: 'devconsole', l: 'Development Console', ic: 'flow' },
          { v: 'health', l: 'System Health', ic: 'pulse' },
          { v: 'backup', l: 'Backup & Restore', ic: 'database' },
          { v: 'security', l: 'Security Self-Test', ic: 'lock' }
        ],
        cta: { act: 'go', v: 'devconsole', l: 'Cloud DB & AI Status', ic: 'database' }
      };
    }
    if (['countyadmin', 'program.admin', 'program.assistant', 'assistant'].includes(r)) {
      return {
        tabs: [
          { v: 'home', l: isKsmHQ ? 'Kisumu HQ Console' : 'Homa Bay Console', ic: 'home' },
          { v: 'adminops', l: 'Daily PAYG · 9th Statutory · OpEx', ic: 'calendar' },
          { v: 'hardcopy', l: 'Hard-Copy Intake & Scans', ic: 'upload' },
          { v: 'finance', l: 'Expenditure & Budgets', ic: 'wallet' },
          { v: 'monday', l: 'Monday Meeting', ic: 'users' },
          { v: 'reports', l: isKsmHQ ? 'Kenya & County Reports' : 'County Reports', ic: 'file' }
        ],
        cta: { act: 'go', v: 'adminops', l: isKsmHQ ? 'Admin Ops & Kenya Reports' : 'Daily PAYG & Statutory', ic: 'wallet' }
      };
    }
    if (['president', 'director'].includes(r)) {
      return {
        tabs: [
          { v: 'home', l: 'Executive Home', ic: 'home' },
          { v: 'executive', l: 'Executive Summary', ic: 'chart' },
          { v: 'compare', l: 'Kisumu vs Homa Bay', ic: 'columns' },
          { v: 'adminops', l: 'Statutory, OpEx & Societies', ic: 'calendar' },
          { v: 'costing', l: 'Cost per Patient', ic: 'receipt' },
          { v: 'reports', l: 'Report Centre', ic: 'file' }
        ],
        cta: { act: 'go', v: 'executive', l: 'National Oversight', ic: 'chart' }
      };
    }
    if (['finance', 'procurement'].includes(r)) {
      return {
        tabs: [
          { v: 'home', l: 'Finance Home', ic: 'home' },
          { v: 'adminops', l: 'Daily PAYG · Weekly Suppliers · 9th Statutory', ic: 'calendar' },
          { v: 'finance', l: 'Expenditure Ledger', ic: 'wallet' },
          { v: 'costing', l: 'Cost per Patient', ic: 'receipt' },
          { v: 'foodbudget', l: 'Projected Food Budget', ic: 'clipboard' },
          { v: 'procurement', l: 'Procurement', ic: 'package' }
        ],
        cta: { act: 'go', v: 'adminops', l: 'Record PAYG / Supplier / Statutory', ic: 'plus' }
      };
    }
    if (['mcm', 'nurse', 'depthead', 'clinician'].includes(r)) {
      return {
        tabs: [
          { v: 'home', l: 'Clinical Home', ic: 'home' },
          ...(RBAC.has(user, 'clinical.mcm') ? [{ v: 'clinicalmcm', l: 'Case Manager Console', ic: 'activity' }] : []),
          { v: 'patients', l: 'Clinical Caseload', ic: 'users' },
          { v: 'bmiboard', l: 'BMI Watchlist', ic: 'pulse' },
          { v: 'pdca', l: '30-Day PDCA', ic: 'repeat' },
          { v: 'requests', l: 'Hospital Referrals', ic: 'hospital' }
        ],
        cta: { act: 'go', v: RBAC.has(user, 'clinical.mcm') ? 'clinicalmcm' : 'patients', l: 'Clinical Triage', ic: 'activity' }
      };
    }
    if (['caregiver', 'chw', 'coordinator'].includes(r)) {
      return {
        tabs: [
          { v: 'home', l: 'Field Home', ic: 'home' },
          { v: 'patients', l: 'My Households', ic: 'users' },
          { v: 'visits', l: 'Home Visits', ic: 'clipboard' },
          { v: 'pdca', l: '30-Day Reviews', ic: 'repeat' },
          { v: 'schedule', l: 'Visit Schedule', ic: 'calendar' },
          ...(RBAC.has(user, 'hosp.request.create') ? [{ v: 'requests', l: 'Hospital Escorts', ic: 'hospital' }] : [])
        ],
        cta: { act: 'go', v: 'visits', l: 'Log Home Visit', ic: 'plus' }
      };
    }
    if (['mediahead', 'media', 'pr'].includes(r)) {
      /* Strictly non-clinical: zero patient register or returning-patient checker links */
      return {
        tabs: [
          { v: 'home', l: 'Media & Ethics Home', ic: 'home' },
          ...(RBAC.has(user, 'media.view') ? [{ v: 'media', l: 'Media Library', ic: 'image' }, { v: 'studio', l: 'Media Studio', ic: 'send' }] : []),
          ...(RBAC.has(user, 'media.consent.manage') ? [{ v: 'consent', l: 'Consent Register', ic: 'shield' }] : []),
          ...(RBAC.has(user, 'pr.view') ? [{ v: 'pr', l: 'Public Relations', ic: 'send' }] : []),
          { v: 'donor', l: 'Donor Summary', ic: 'heart' }
        ],
        cta: { act: 'go', v: RBAC.has(user, 'media.view') ? 'studio' : 'pr', l: 'Ethical Storytelling Desk', ic: 'image' }
      };
    }
    if (r === 'hr') {
      return {
        tabs: [
          { v: 'home', l: 'HR Home', ic: 'home' },
          { v: 'staff', l: 'Staff Register', ic: 'idcard' },
          { v: 'leave', l: 'Leave & Off-Days', ic: 'calendar' },
          { v: 'handover', l: 'Delegation & Handover', ic: 'key' },
          { v: 'workplans', l: 'Monthly Work Plans', ic: 'clipboard' }
        ],
        cta: { act: 'go', v: 'leave', l: 'Manage Staff Leave', ic: 'calendar' }
      };
    }
    /* Fallback: derive up to 5 permitted pages from navModel */
    const allowed = (typeof navModel === 'function' ? navModel(user).flatMap(g => g.items) : []).slice(0, 5);
    return {
      tabs: allowed.map(i => ({ v: i.id, l: i.label, ic: i.icon || 'file' })),
      cta: allowed[1] ? { act: 'go', v: allowed[1].id, l: allowed[1].label, ic: allowed[1].icon || 'chevron' } : null
    };
  },

  /* opts.omitTabs: the console banner above already carries the role tab row,
     on every signed-in page. Repeating it here produced two identical strips -
     six chips in the banner and seven in this one - which on a phone read as a
     duplicated tab bar and doubled the height before any content. The strip
     still owns what is genuinely per-page: the identity badges, the operator
     line and the pack/CTA buttons. */
  contextStrip(user, view, opts){
    if(!user || view==='dualcheck') return '';
    const omitTabs = !!(opts && opts.omitTabs);
    const role = roleObj(user.roleId) || {};
    const dept = role.dept ? deptObj(role.dept) : null;
    const deptKey = role.dept || 'admin';
    const scope = (user.areaIds && user.areaIds.length)
      ? `${countyName(user.countyId)} · ${user.areaIds.map(areaName).join(', ')}`
      : (user.areaId ? `${countyName(user.countyId)} · ${areaName(user.areaId)}` : (user.countyId ? countyName(user.countyId) : 'All Counties · Organisation-Wide'));
    const customLabel = ROLE_CTX.navLabel(user, view, (typeof VIEW_TITLES!=='undefined' && VIEW_TITLES[view]) || view);
    const deptTitle = dept ? dept.name : 'Operations';
    const roleTitle = role.name || user.roleId;
    const cleanRoleBadge = roleTitle.startsWith(deptTitle) ? roleTitle.slice(deptTitle.length).trim().replace(/^[-·]\s*/,'') || 'Department Lead' : roleTitle;
    const roleVarianceMeta = {
      exec:     { icon:'chart',     mode:'Executive Governance Lens' },
      admin:    { icon:'layers',    mode:'County & Head Office Administration' },
      medical:  { icon:'activity',  mode:'Clinical & Case Management Authority' },
      ministry: { icon:'heart',     mode:'Field Ministry & Household Care' },
      media:    { icon:'image',     mode:'Ethical Storytelling & Asset Custody' },
      finance:  { icon:'wallet',    mode:'Financial Control, PAYG & Statutory Desk' },
      procure:  { icon:'package',   mode:'Weekly Supplier & Foodbag Supply Chain' },
      me:       { icon:'chart',     mode:'M&E Indicators & Data Verification' },
      audit:    { icon:'shieldcheck',mode:'Independent Assurance & Audit Trail' },
      hr:       { icon:'idcard',    mode:'Human Capital, Leave & Policy Governance' },
      welfare:  { icon:'heart',     mode:'Staff Welfare & Mutual Support' },
      vehicle:  { icon:'car',       mode:'Fleet Dispatch & Field Logistics' },
      pr:       { icon:'send',      mode:'Public Relations & Partner Communications' },
      hospital: { icon:'hospital',  mode:'Hospital Desk & CCC Facility Continuum' },
      pharmacy: { icon:'package',   mode:'FEFO Pharmacy & TB Dispensing Control' },
      it:       { icon:'settings',  mode:'CareLink OS Engineering & Cloud Systems' },
      intldata: { icon:'pulse',     mode:'International Clinical & Data Oversight' },
      homestay: { icon:'bed',       mode:'Short-Stay Recovery & Respite Care' }
    }[deptKey] || { icon:'shield', mode:'Role-Scoped Workspace' };
    const cleanUser = user.name.replace(/^Demo - /,'');
    const countyPrimary = user.countyId ? `${countyName(user.countyId)} County` : 'All Counties · Global';
    const areaDetail = (user.areaIds && user.areaIds.length)
      ? user.areaIds.map(areaName).join(', ')
      : (user.areaId ? areaName(user.areaId) : (user.countyId==='kisumu' ? 'Head Office & Kisumu Areas' : (user.countyId==='homabay' ? 'Homa Bay Sub-Office' : 'Foundation-Wide Authority')));
    const barCfg = ROLE_CTX.roleBarConfig(user);
    /* Always ensure Smart Workflow tab is reachable right in the dominant banner tabs */
    const rawTabs = Array.isArray(barCfg.tabs) ? [...barCfg.tabs] : [];
    if(!rawTabs.some(t => t.v === 'smartflow')){
      rawTabs.splice(1, 0, { v:'smartflow', l: ROLE_CTX.navLabel(user, 'smartflow', 'Smart Workflow'), ic:'sparkles' });
    }
    const tabsHTML = (rawTabs.length && !omitTabs)
      ? `<div class="ctx-role-tabs" role="navigation" aria-label="Role contextual workspace tabs">
          ${rawTabs.map(t => `<button type="button" class="ctx-rtab ${view === t.v ? 'on' : ''}" data-act="go" data-v="${esc(t.v)}">${ic(t.ic || 'file', 14)}<span>${esc(t.l)}</span></button>`).join('')}
        </div>`
      : '';
    return `<div class="ctx-strip no-print" data-dept="${esc(deptKey)}" data-role="${esc(user.roleId)}">
      <div class="ctx-strip-top">
        <div class="ctx-strip-left">
          <div class="ctx-strip-emblem" aria-hidden="true">${ic(roleVarianceMeta.icon,20)}</div>
          <div class="ctx-strip-copy">
            <div class="ctx-strip-kicker">
              <span class="ctx-os-pill ctx-os-badge">CARELINK OS</span>
              <span class="ctx-role-chip">${esc(roleTitle)}</span>
              <span class="ctx-county-chip">${ic('building',11)} ${esc(countyPrimary)}</span>
            </div>
            <div class="ctx-strip-title">${esc(customLabel)}</div>
            <div class="ctx-strip-sub">Operator: <b>${esc(cleanUser)}</b> &middot; ${esc(deptTitle)} &middot; <span>${esc(areaDetail)}</span></div>
          </div>
        </div>
        <div class="ctx-strip-right">
          ${role.external ? `<span class="ctx-partner-pill">Partner Console</span>` : `<span class="ctx-scope-pill" title="${esc(scope)}">${ic('shield',12)} ${esc(roleVarianceMeta.mode)}</span>`}
          <button type="button" class="btn btn-xs ctx-pack-btn" data-act="wtheme-open-packs" title="Install Font Styles, Themes & Visual Packs">${ic('palette',12)} <span>Fonts &amp; Themes</span></button>
          ${barCfg.cta && view !== barCfg.cta.v ? `<button type="button" class="btn btn-xs ctx-cta-btn" data-act="${esc(barCfg.cta.act)}" data-v="${esc(barCfg.cta.v)}">${ic(barCfg.cta.ic || 'chevron', 12)} <span>${esc(barCfg.cta.l)}</span></button>` : ''}
        </div>
      </div>
      ${tabsHTML}
    </div>`;
  },

  roleSpecificSettingsHTML(user){
    const p = (DB.db.personalPrefs && DB.db.personalPrefs[user.id]) || {};
    const r = user.roleId;
    const role = roleObj(r);
    /* Every switch on this screen records a preference and nothing else.

       Each one was rendered as "Enabled" with a specific promise next to it -
       "Block publication if beneficiary consent has expired or lacks guardian
       co-signature for minors" (media, pr), "Highlight disbursements and hospital
       reconciliations awaiting supporting voucher numbers" (finance,
       procurement), "Auto-Compile Full Discharge Summary on Approval" (nurse,
       mcm, depthead). None of the eighteen keys is read anywhere outside this
       file: the button flips a value in personalPrefs that no code consults. So
       a media officer was shown a consent gate switched on, and could publish
       without one.

       Wiring eighteen behaviours is a design decision for each one, and several
       would change clinical or financial behaviour that is currently deliberate.
       What is not a design decision is telling someone a safeguard is on when it
       is not. Until each switch is wired, the row says so, the toggle is not
       presented as an active control, and the card carries a banner. The stored
       preference is preserved, so wiring a key later keeps the choices people
       have already made. */
    const UNWIRED = key => (typeof ROLE_PREF_WIRED === 'undefined' || !ROLE_PREF_WIRED[key]);
    const toggleRow = (key, title, desc, defOn)=>{
      const on = p[key] !== undefined ? !!p[key] : !!defOn;
      const live = !UNWIRED(key);
      return `<div class="spread" style="padding:11px 0;border-bottom:1px solid var(--line-2)">
        <div style="max-width:520px"><div class="small bold">${esc(title)}${live?'':' <span class="badge b-warn">not yet applied</span>'}</div><div class="xs muted">${esc(desc)}</div>${live?'':'<div class="xs muted">This setting is recorded but does not yet change what the system does.</div>'}</div>
        <button type="button" class="btn btn-xs ${on?'btn-primary':'btn-ghost'}" data-act="role-pref-toggle" data-key="${esc(key)}"${live?'':' aria-describedby="pref-warn-'+esc(key)+'"'}>${on?'Enabled':'Disabled'}</button>
      </div>`;
    };
    /* Said once, at the top of the card, not only beside each switch. */
    const unwiredBanner = (n) => n ? `<div class="alert warn" style="margin-bottom:10px"><div><b>These preferences are not yet applied</b>
      <span class="small">All ${n} settings on this card are saved against your account but do not yet change what the system does. Do not rely on them as safeguards. The clinical, finance and consent rules that do run are enforced regardless of these switches.</span></div></div>` : '';

    if(['caregiver','chw'].includes(r)){
      return card(`Field Caregiver & Tablet Operational Settings (${role?role.name:r})`, `
        ${note(`Configured specifically for grassroots home visits in ${user.areaId?areaName(user.areaId):countyName(user.countyId)}. System-level server controls are hidden from field tablets.`)}
        ${unwiredBanner(4)}
        <div style="margin-top:10px">
          ${toggleRow('fieldAutoDraft','Automatic Offline Form Draft Protection','Keep unsent LMMK paper form entries and visit notes saved locally if cellular coverage drops in the field.', true)}
          ${toggleRow('clinicFollowupAlert','Post-Hospital Clinic Review Reminders (MOPC / GOPC / SOPC / Physio)','Highlight reconciled hospital visits that still need caregiver outpatient clinic scheduling or feedback.', true)}
          ${toggleRow('sunlightReadability','Outdoor Sunlight High-Clarity Labels','Boost badge contrast during daytime walking home visits.', false)}
          ${toggleRow('weatherRouteWarn','Rain & Muddy-Route Morning Advisory','Show rainfall alerts before scheduling distant household visits.', true)}
        </div>`);
    }
    if(['nurse','mcm','depthead'].includes(r)){
      return card(`Clinical Case Management & Ward Settings (${role?role.name:r})`, `
        ${note('Tailored to clinical triage, 30-day PDCA reviews, FEFO medicine safety, and hospital discharge referrals.')}
        ${unwiredBanner(4)}
        <div style="margin-top:10px">
          ${toggleRow('critBannerFirst','Pin Critical Clinical Concerns & Escalations First','Sort acute clinical red flags and overdue hospital reviews to the top of your caseload.', true)}
          ${toggleRow('pdcaLeadWarn','7-Day Advance Alert on 30-Day PDCA & 180-Day Stay Thresholds','Warn before a patient crosses their monthly review or 180-day extension ceiling.', true)}
          ${toggleRow('fefoStrictWarn','FEFO Batch Expiry 60-Day Guardrail','Highlight pharmacy batches expiring within 60 days during prescription review.', true)}
          ${toggleRow('autoDischargePack','Auto-Compile Full Discharge Summary on Approval','Generate the printable Patient Programme Discharge Summary and Referral Handover sheet upon discharge.', true)}
        </div>`);
    }
    if(r === 'liaison'){
      return card('Hospital Coordination & Focal Desk Settings', `
        ${note('Tailored to JOOTRH and county hospital admissions, cost reconciliation, and caregiver clinic feedback.')}
        ${unwiredBanner(4)}
        <div style="margin-top:10px">
          ${toggleRow('feedbackInstantAlert','Live Caregiver Clinic Feedback Alerts (MOPC / GOPC / SOPC / Physio)','Surface unacknowledged caregiver post-visit clinic reports at the top of the Hospital Desk.', true)}
          ${toggleRow('varianceHighlight','Highlight Estimate vs Final Bill Variances (>15%)','Flag hospital invoices requiring voucher attachment verification before closure.', true)}
        </div>`);
    }
    if(['mediahead','pr'].includes(r)){
      return card(`Ethical Storytelling, Consent & Public Portal Settings (${role?role.name:r})`, `
        ${note('Tailored exclusively to media governance, dignity review, and verified consent checks. Clinical charts remain inaccessible.')}
        ${unwiredBanner(4)}
        <div style="margin-top:10px">
          ${toggleRow('strictConsentGate','Mandatory Signed Consent Verification Gate','Block publication if beneficiary consent has expired or lacks guardian co-signature for minors.', true)}
          ${toggleRow('anonymiseDefault','Default First-Name / Pseudonym Protection on Drafts','Mask household village landmarks on draft stories until Media Head clearance.', true)}
        </div>`);
    }
    if(['finance','procurement'].includes(r)){
      return card(`Finance, Budget & Supply Chain Controls (${role?role.name:r})`, `
        ${note('Tailored to monthly county cut-offs, hospital bill reconciliation, purchase orders, and asset custody.')}
        ${unwiredBanner(4)}
        <div style="margin-top:10px">
          ${toggleRow('receiptEnforce','Strict Receipt & Voucher Reference Check','Highlight disbursements and hospital reconciliations awaiting supporting voucher numbers.', true)}
          ${toggleRow('cutoffCountdown','Monthly Finance Cut-Off Banner','Show countdown reminder 5 days before monthly county ledger lock.', true)}
        </div>`);
    }
    if(['intldata','me','auditor'].includes(r)){
      return card(`Analytics, KHIS Interop & Cross-Check Settings (${role?role.name:r})`, `
        ${note('Tailored to indicator validation, KHIS staging, and two-account verification with Administration.')}
        ${unwiredBanner(4)}
        <div style="margin-top:10px">
          ${toggleRow('coworkAutoAlert','Admin / International Data Simultaneous Edit Alerts','Prompt immediately whenever a counterpart account opens concurrent edits requiring 2/2 cross-check.', true)}
          ${toggleRow('khisZeroCheck','KHIS Zero-vs-Blank Completeness Check','Flag missing ministry-area cells before generating quarterly DHIS2 / KHIS export drafts.', true)}
        </div>`);
    }
    return card(`Role Workspace Preferences (${role?role.name:r})`, `
      ${note('Preferences below apply only to your departmental workspace and never alter clinical or financial records of other departments.')}
        ${unwiredBanner(4)}
      <div style="margin-top:10px">
        ${toggleRow('focusDigest','Show Daily Priority Summary Strip','Display live counts for your department right inside your greeting banner.', true)}
        ${toggleRow('coworkLockGuard','Single-Operator Seat Protection','Prevent accidental simultaneous overwrites on shared administrative registers.', true)}
      </div>`);
  }
};
