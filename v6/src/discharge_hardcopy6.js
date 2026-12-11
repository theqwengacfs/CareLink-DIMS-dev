/* ============================================================
   discharge_hardcopy6.js - CareLink v6.3 Hard-Copy Assessment &
   Discharge Intake Desk + Multi-Page Signed Scan Archive +
   Returning-Patient Discharge Advisory Watchlist
   ============================================================ */

const DISCHARGE_HARDCOPY = {
  ADVISORY_CATEGORIES: [
    'Chain smoking / chronic alcohol misuse against medical advice',
    'Repeated ARV / TB / clinical regimen non-adherence',
    'Diversion or sale of LOMAMO foodbag / medical supplies',
    'Concealed dual-enrolment in parallel assistance programme',
    'Hostile or unsafe household conduct toward visiting caregivers',
    'Voluntary withdrawal against clinical & caregiver advice'
  ],

  ensureStore(){
    if(!DB.db) return;
    DB.db.hardcopyBatches = DB.db.hardcopyBatches || [];
    if(DB.db.meta?.synthetic===true&&(DB.db.patients||[]).every(p=>p.demo===true)&&!DB.db._hcSeeded63){
      DB.db._hcSeeded63 = true;
      const pts = DB.db.patients || [];
      const firstDisch = pts.find(p=>p.status==='discharged') || pts[0];
      const secondPt = pts.find(p=>p.status==='active') || pts[1];
      if(firstDisch && !firstDisch.dischargeAdvisory){
        firstDisch.dischargeAdvisory = {
          flagged: true,
          severity: 'watch',
          category: 'Repeated ARV / TB / clinical regimen non-adherence',
          note: 'Caregiver & Coordinator advisory: missed 3 scheduled pill-count checks prior to cycle close. Require joint Coordinator + MCM counselling agreement before any future re-intake.',
          recordedByName: 'Ministry Area Care Team',
          recordedAt: '2026-09-18T10:00:00Z',
          areaId: firstDisch.areaId,
          countyId: firstDisch.countyId
        };
        firstDisch.dischargeProtocol = Object.assign({}, firstDisch.dischargeProtocol||{}, {
          shaActive: 'Yes',
          shaLastPaymentDate: '2026-09-10',
          believer: 'Yes',
          convertedDuringLomamo: 'Yes',
          completedCycle: 'Yes',
          repeatPatient: 'No',
          daysInProgram: PAT.days(firstDisch),
          orphansPrevented: Number(firstDisch.childrenCount ?? 3),
          otherProgramsDetail: 'None',
          physicalSignatures: 'Patient + Visiting Caregivers (2) + Area Coordinator signed on hard copy',
          enteredByName: 'County Admin Assistant'
        });
      }
      if(secondPt){
        DB.db.hardcopyBatches.push({
          id: 'hcb-demo-1',
          kind: 'patient_assessment',
          formCode: 'LMMK 001',
          patientId: secondPt.id,
          patientName: secondPt.name,
          patientCode: secondPt.code,
          countyId: secondPt.countyId || 'kisumu',
          areaId: secondPt.areaId || 'nyalenda',
          expectedPages: 4,
          uploadedPages: [
            { page:1, label:'Page 1 — Intake, Demographics, Anthropometrics & Family', sigCheck:'Verified', fileName:'LMMK001_p1_scan.png' },
            { page:2, label:'Page 2 — Treatment, HIV/TB & Hospitalisation History', sigCheck:'Verified', fileName:'LMMK001_p2_scan.png' },
            { page:3, label:'Page 3 — Wound Care, Food Bag, SHA/NHIF & Spiritual Health', sigCheck:'Verified', fileName:'LMMK001_p3_scan.png' },
            { page:4, label:'Page 4 — Policy Explanation, Photo Consent & Physical Signatures', sigCheck:'Patient + 2 Visiting Staff Signed', fileName:'LMMK001_p4_signatures.png' }
          ],
          patientSigned: true,
          visitingStaff1: 'Visiting Caregiver 1 (Signed)',
          visitingStaff2: 'Visiting Caregiver 2 (Signed)',
          enteredByName: 'Kisumu County Admin Assistant',
          enteredAt: '2026-10-04',
          status: 'verified_published',
          propagatedAreas: [areaName(secondPt.areaId || 'nyalenda'), 'Medical Case Management', 'Master Register']
        });
      }
      if(firstDisch){
        DB.db.hardcopyBatches.push({
          id: 'hcb-demo-2',
          kind: 'discharge',
          formCode: 'DISCHARGE',
          patientId: firstDisch.id,
          patientName: firstDisch.name,
          patientCode: firstDisch.code,
          countyId: firstDisch.countyId || 'kisumu',
          areaId: firstDisch.areaId || 'nyalenda',
          expectedPages: 2,
          uploadedPages: [
            { page:1, label:'Page 1 — Discharge Summary, SHA Last Payment, Spiritual Growth & Orphans Prevented', sigCheck:'Verified', fileName:'Discharge_p1_scan.png' },
            { page:2, label:'Page 2 — Patient, Caregiver & Coordinator Physical Signatures + Advisory', sigCheck:'Patient + Caregiver + Coordinator Signed', fileName:'Discharge_p2_signatures.png' }
          ],
          patientSigned: true,
          visitingStaff1: 'Supporting Caregiver (Signed)',
          visitingStaff2: 'Ministry Area Coordinator (Signed)',
          enteredByName: 'Kisumu County Admin Assistant',
          enteredAt: '2026-09-19',
          status: 'verified_published',
          propagatedAreas: [areaName(firstDisch.areaId || 'nyalenda'), 'Medical Case Management', 'Returning-Patient Watchlist']
        });
      }
    }
  },

  watchlistBannerFor(matches, user){
    const flagged=(matches||[]).filter(p=>p.dischargeAdvisory && p.dischargeAdvisory.flagged);
    /* An advisory is the most sensitive name on any screen: it asserts that a
       prior concern is recorded about a person. It may name the patient only
       where the reader could open the record - the caller was passing matches
       from a search that already scoped them, and the name was printed without
       asking the identity question at all. Leak 22. */
    return flagged.map(p=>`<div class="alert warn" role="status"><div><b>Prior advisory recorded · ${(typeof donorMayNamePatient==='function'&&donorMayNamePatient(user,p))?`${esc(p.name)} (${esc(p.code)})`:'A patient you cannot open (identity withheld)'}</b><span class="small">The retained entry has not been verified. Consult an authorized clinician using an approved private process; do not infer eligibility or automatic notification from this flag.</span></div></div>`).join('');
  },

  watchlistSummaryCard(user){
    this.ensureStore();
    if(!RBAC.has(user,'patient.list')) return '';
    const ps=repo.patientList(user).filter(p=>p.dischargeAdvisory && p.dischargeAdvisory.flagged);
    return card('Retained discharge advisory references',
      `<p class="small">These flags are unverified. Advisory creation and messaging are paused pending a reviewed, private and authorized process. Existing entries are preserved.</p>`+
      table([
        {label:'Patient',render:p=>(typeof donorMayNamePatient==='function'&&donorMayNamePatient(user,p))
          ?`${esc(p.name)} · ${esc(p.code)}`
          :'<span class="muted">Not named to this account</span>'},
        {label:'Recorded flag',render:()=> 'Unverified — seek authorized review'}
      ],ps,{emptyMsg:'No visible advisory references.'}));
  },

  batchVisible(user,b){
    if(!user || !b || !RBAC.can(user,'hardcopy.intake',{countyId:b.countyId,areaId:b.areaId}).ok) return false;
    const p=(DB.db.patients||[]).find(x=>x.id===b.patientId);
    return !!p && RBAC.patientVisible(user,p) && p.countyId===b.countyId;
  },

  renderHardcopyDesk(user, params={}){
    if(!RBAC.can(user,'hardcopy.intake',{}).ok) return deniedPanel('hardcopy.intake');
    this.ensureStore();
    const batches=(DB.db.hardcopyBatches||[]).filter(b=>this.batchVisible(user,b));
    return pageHead('Hard-copy record references','Retained legacy metadata; not a signed scan archive.',
      `<button class="btn btn-sm btn-ghost" data-act="hc-intake-modal">${ic('clipboard',15)} Physical source guidance</button>`)
      + `<div class="alert warn" role="alert"><div><b>Source verification required</b><span class="small">The entries below contain labels and filenames, not verified file bytes. They do not prove upload, signatures, consent, completeness or propagation. Retain and review the actual paper source. Secure document storage and patient-level authorization remain unavailable.</span></div></div>`
      + card('Retained packet metadata · unverified',table([
        {label:'Reference',render:b=>esc(b.id||'Not recorded')},
        {label:'Patient',render:b=>`${esc(b.patientName||'Not recorded')} · ${esc(b.patientCode||'')}`},
        {label:'Kind',render:b=>esc(b.kind||'Not recorded')},
        {label:'Page references',render:b=>`${(b.uploadedPages||[]).length} recorded labels`},
        {label:'',cls:'act',render:b=>`<button class="btn btn-xs btn-ghost" data-act="hc-view-scans" data-id="${esc(b.id)}">Inspect metadata</button>`}
      ],batches,{emptyMsg:'No visible linked packet metadata.'}),{sub:'Entries with missing or out-of-scope patient links are not shown here; records are not deleted.'})
      + this.watchlistSummaryCard(user);
  }

};

Object.assign(ACTIONS, {
  // These legacy shortcuts overwrote advisory history and broadcast sensitive
  // details using an inferred audience. Preserve records; do not claim delivery.
  'watch-notify-team': () => toast('Notification paused','No message was sent. Use an approved private process.','warn'),
  'watch-add-modal': () => toast('Advisory changes paused','Existing entries are preserved for authorized review.','warn'),
  'watch-add-save': () => toast('Advisory changes paused','No advisory was saved or replaced.','warn'),

  'hc-intake-modal': (d={}) => {
    if(!RBAC.can(AUTH.user,'hardcopy.intake',{}).ok)return toast('Not authorized','Hard-copy source intake authority required.','err');
    openModal({title:'Physical source packet — no scan-storage claim',body:`<p>Keep the actual signed assessment / discharge packet. This hosted workflow records references to physical source documents; it cannot certify a scan was stored when there is no confirmed file upload.</p><p>Use the identity checker and standard assessment for fresh patients, or the existing patient’s repeat / returning assessment. Final enrollment is an explicit MCM office decision. Discharge uses the scoped recommendation and office approval, not this legacy scan shortcut.</p>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button><button class="btn btn-primary" data-act="go" data-v="repeat">Identity checker / existing history</button>`});
  },

  'hc-intake-save': () => {
    toast('No enrollment or scan verification performed',
      'This legacy scan-only form cannot enroll a patient or prove a stored signature. Use the identity-checked assessment and final MCM office decision; retain the actual signed source packet.', 'warn');
  },

  'hc-view-scans': (d={}) => {
    DISCHARGE_HARDCOPY.ensureStore();
    const b = (DB.db.hardcopyBatches||[]).find(x=>x.id===d.id);
    if(!DISCHARGE_HARDCOPY.batchVisible(AUTH.user,b)) return toast('Not available','Packet metadata is unavailable in your scope.','warn');
    openModal({
      title:`Unverified hard-copy metadata · ${b.patientName}`,
      sub:`${esc(b.formCode||'Not recorded')} · ${esc(areaName(b.areaId))} · Entered by ${esc(b.enteredByName||'Not recorded')} on ${esc(fmtDate(b.enteredAt))}`,
      wide:true,
      body:`<div class="grid g2" style="gap:12px">
        ${(b.uploadedPages||[]).map(pg=>`<div class="hc-scan-page">
          <div class="spread" style="margin-bottom:8px">
            <span class="badge b-ok">Page ${esc(pg.page)} of ${esc(b.expectedPages)}</span>
            <span class="xs mono muted">${esc(pg.fileName)}</span>
          </div>
          <div class="hc-scan-sheet">
            <div class="xs muted" style="text-transform:uppercase;letter-spacing:.08em">LOMAMO Foundation · Legacy scan metadata — not file bytes</div>
            <b style="display:block;margin:4px 0">${esc(pg.label)}</b>
            <div class="xs muted">Beneficiary: <b>${esc(b.patientName)} (${esc(b.patientCode||'')})</b> · Area: <b>${esc(areaName(b.areaId))}</b></div>
            <div class="hc-sig-box">
              <span>${ic('check',13)} Patient / Guardian Signature: <b>Unverified metadata — inspect the source</b></span>
              <span>${ic('check',13)} Recorded staff labels (unverified): <b>${esc(b.visitingStaff1||'Not recorded')} · ${esc(b.visitingStaff2||'Not recorded')}</b></span>
            </div>
          </div>
        </div>`).join('')}
      </div>`,
      footer:`<button class="btn btn-primary" data-act="close-modal">Close metadata viewer</button>`
    });
  }
});
