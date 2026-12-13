/* v4.1 acceptance: care centre, conditions, delegation, care-plan reviews,
   settings workspace, landing/sign-in separation, donor summary. */
const {makeCtx}=require('./dom');
const {run}=makeCtx();
run('DB.load(); DB.seedDemo();');
const log=[]; let fails=0;
const ok=(name,cond,detail='')=>{ log.push([cond?'PASS':'FAIL',name,detail]); if(!cond) fails++; };
const as=u=>run(`AUTH.logout(); AUTH.login('${u}','LOMAMO2026')`);
const T=c=>run(c);

/* ---------------- 1. Landing and sign-in are separate screens ---------------- */
as('caregiver.nyalenda'); run('AUTH.logout()');
ok('Default screen is the public landing page', T(`APPX.screen==='landing'`));
const landing = T(`renderLanding()`);
ok('Landing carries the Foundation identity', /One Foundation/.test(landing) && /One Operating System/.test(landing));
ok('Landing carries the tagline', /Serving our Neighbours in Love/.test(landing));
ok('Landing has a single primary action', (landing.match(/data-act="goto-login"/g)||[]).length===1);
ok('Landing exposes no patient data', !/DEMO Patient|LOM-/.test(landing));
run(`ACTIONS['goto-login']()`);
ok('Proceeding opens the sign-in screen', T(`APPX.screen==='login'`));
const login = T(`renderLogin()`);
ok('Sign-in offers a route back to the landing page', /data-act="goto-landing"/.test(login));
ok('Sign-in carries no console data', !/DEMO Patient|LOM-/.test(login));

/* ---------------- 2. Enrolment requires an initial care plan ---------------- */
/* Enrolment is a county MCM office decision; administration cannot take it, and
   without the office confirmation the MCM's own decision is refused too. This
   section used to enrol as kisumu.admin and required only that a plan be present,
   which is no longer what the workflow asks. The care-plan requirement is still
   the subject of the test, so every refusal here is driven past the authority
   checks with the MCM account and the office confirmation the form carries. */
as('mcm.kisumu');
const pid = T(`repo.patientList(AUTH.user,{status:'approved_enrolment'})[0]?.id`);
if(pid){
  as('kisumu.admin');
  const asAdmin = T(`CARE_REVIEW.localCommand(AUTH.user,'enrol_fresh',{patientId:'${pid}',officeConfirmed:true,reason:'Admin attempt',needs:'n',expectedDays:75,rationale:'r',objectives:'o',interventions:'i'})`);
  as('mcm.kisumu');
  const noPlan = T(`CARE_REVIEW.localCommand(AUTH.user,'enrol_fresh',{patientId:'${pid}',officeConfirmed:true,reason:'Office decision recorded'})`);
  ok('Administration cannot enrol a patient', asAdmin.ok===false && asAdmin.code==='mcm_office_required', asAdmin.msg||'');
  ok('Enrolment refused without a care plan', noPlan.ok===false && /needs|objective|intervention|rationale|duration/i.test(noPlan.msg||''), noPlan.msg||'');
  const withPlan = T(`CARE_REVIEW.localCommand(AUTH.user,'enrol_fresh',{patientId:'${pid}',officeConfirmed:true,reason:'Office decision recorded',needs:'Nutrition support',expectedDays:75,rationale:'Household capacity and clinical advice',objectives:'Stable weight',interventions:'Fortnightly visit',responsible:'u-cg-nyal'})`);
  ok('Enrolment accepted with a care plan', withPlan.ok===true, withPlan.msg||'');
  ok('Care plan stored on the patient', !!T(`DB.db.patients.find(p=>p.id==='${pid}').carePlan`));
  ok('Expected duration recorded', T(`DB.db.patients.find(p=>p.id==='${pid}').carePlan.expectedDays`)===75);
} else {
  ok('A patient awaited enrolment for the test', false, 'no fixture');
}

/* ---------------- 3. Delegation is refused; handovers replace it ---------- */
/* Capability delegation was withdrawn. A handover grants named duties over
   named ministry areas for a dated window, and nothing can hand somebody an
   arbitrary capability. This section used to assert that issuing a capability
   delegation worked; it now asserts the refusal and that the handover boundary
   holds - the duties are a closed list, and the areas can only be ones the
   absent person actually holds. */
as('kisumu.admin');
const dl = T(`DELEGATION.issue(AUTH.user,{delegateId:'u-ksm-assist',caps:['patient.enrol'],from:new Date().toISOString(),to:new Date(Date.now()+7*864e5).toISOString(),reason:'County travel'})`);
ok('A capability cannot be delegated', dl.ok===false && /not delegated/i.test(dl.msg||''), dl.msg||'');
as('kisumu.assistant');
ok('The would-be delegate gains nothing', T(`RBAC.has(AUTH.user,'patient.enrol')`)===false);
ok('No delegation is reported as active', T(`RBAC.activeDelegations(AUTH.user).length`)===0);
ok('The scope check still refuses the capability', T(`RBAC.can(AUTH.user,'patient.enrol',{countyId:'kisumu'}).ok`)===false);
as('kisumu.admin');
const noDuty = T(`DELEGATION.create(DB.db,AUTH.user,{absentUsername:'caregiver.nyalenda',relieverUsername:'caregiver.nyalenda'})`);
ok('A handover needs a different reliever', noDuty.ok===false, noDuty.msg||'');
/* THE FIXTURE CHANGED, deliberately, and the contract it asserts did not.
   v6.11.57 made create() refuse any handover whose window does not sit inside
   the absent person's own approved leave - the module had claimed that rule
   since its rewrite and never applied it. The absent person in this fixture has
   no leave at all, so create() now stops at the leave check and never reaches
   the area check this assertion is about, and the assertion failed on a message
   it was not written to read.

   The tempting repair was to relax the assertion to match whatever message came
   back. That would have deleted the only test that a handover cannot widen an
   area beyond the absent person's own - the contract is the point, the fixture
   is scaffolding. So the absent person is given approved leave covering the
   window, which is what a real handover now requires, and the assertion is
   left exactly as it was. */
const nyalendaEmployee = T(`(()=>{const u=DB.db.users.find(x=>x.username==='caregiver.nyalenda');
  const emp=(DB.db.employees||[]).find(e=>e&&String(e.userId)===String(u.id));
  if(emp) return emp.id;
  const id='emp-handover-fixture';
  (DB.db.employees=DB.db.employees||[]).push({id:id,name:u.name||'Caregiver',userId:u.id,demo:true});
  return id;})()`);
T(`(DB.db.leaveRequests=DB.db.leaveRequests||[]).push({id:'lv-handover-fixture',employeeId:${JSON.stringify(nyalendaEmployee)},
  type:'annual',from:${JSON.stringify(new Date().toISOString().slice(0,10))},
  to:${JSON.stringify(new Date(Date.now()+30*864e5).toISOString().slice(0,10))},
  days:30,status:'approved',reason:'Synthetic cover for the handover fixture',
  appliedAt:${JSON.stringify(new Date().toISOString().slice(0,10))},decidedBy:'u-hr',demo:true})`);
const outsideArea = T(`(()=>{const absent=DB.db.users.find(u=>u.username==='caregiver.nyalenda');
  const sup=DB.db.users.find(u=>u.username==='mcm.kisumu');
  const somewhereNotTheirs=(absent.areaIds||[]).includes('kisumu-central')?'homabay-central':'kisumu-central';
  return DELEGATION.create(DB.db,AUTH.user,{absentUsername:'caregiver.nyalenda',relieverUsername:'mcm.kisumu',
    supervisorUsername:'kisumu.admin',from:new Date().toISOString().slice(0,10),to:new Date(Date.now()+864e5).toISOString().slice(0,10),
    duties:['visits.record'],areas:[somewhereNotTheirs],supervisorUsername:'kisumu.admin'})})()`);
ok('A handover cannot widen an area beyond the absent person\'s own', outsideArea.ok===false, outsideArea.msg||'');
ok('And it says whose areas can be handed over', /own areas/i.test(outsideArea.msg||''), outsideArea.msg||'');

/* ---------------- 4. Conditions ---------------- */
as('caregiver.nyalenda');
const cgPatient = T(`repo.patientList(AUTH.user)[0].id`);
/* Sensitive conditions are a clinical record, not a field observation: a
   caregiver reports to the clinical team rather than writing a condition row,
   and cannot confirm a diagnosis either. The clinician still does both. */
const condByCg = T(`COND.record(AUTH.user,{patientId:'${cgPatient}',key:'tb',status:'suspected',note:'Reported at visit'})`);
ok('Caregiver cannot write a sensitive condition', condByCg.ok===false, condByCg.msg||'');
ok('And is told to refer rather than record', /refer to the clinical team/i.test(condByCg.msg||''), condByCg.msg||'');
as('mcm.kisumu');
const cond = T(`COND.record(AUTH.user,{patientId:'${cgPatient}',key:'tb',status:'suspected',note:'Reported at visit'})`);
ok('The clinician records the suspected condition', cond.ok===true, cond.msg||'');
const confirmByMcm = T(`COND.confirm(AUTH.user,'${cond.row?.id||'x'}')`);
ok('Clinician confirms the diagnosis', confirmByMcm.ok===true, confirmByMcm.msg||'');
const listMcm = T(`COND.list(AUTH.user,'${cgPatient}')`);
ok('Clinician sees sensitive conditions', listMcm.maySeeSensitive===true);
as('hr.officer');
ok('HR holds no condition capability', T(`RBAC.has(AUTH.user,'condition.view')`)===false);
ok('HR condition list is refused and empty', T(`COND.list(AUTH.user,'${cgPatient}').rows.length`)===0);
as('me.kisumu');
const agg = T(`COND.aggregate(AUTH.user,{countyId:'kisumu'})`);
ok('M&E receives aggregate condition counts', agg.allowed===true && agg.rows.length>0);
ok('Sensitive categories withheld from M&E', agg.maySeeSensitive===false);
ok('Small groups are suppressed rather than shown', agg.rows.every(r=>r.n===null||r.n>=5));
as('media.head');
ok('Media cannot aggregate conditions', T(`COND.aggregate(AUTH.user,{}).allowed`)===false);

/* ---------------- 5. Care centre ---------------- */
as('mcm.kisumu');
const occ = T(`CARE.occupancy(AUTH.user)`);
ok('Care centre occupancy is calculated from beds', occ.beds===12 && occ.occupied===7, JSON.stringify(occ));
ok('Residents are scoped to visible patients', T(`CARE.residents(AUTH.user).length`)===7);
const logAdd = T(`CARE.addLog(AUTH.user,{residentId:'res-1',shift:'Morning',eaten:'All',fluids:'Adequate',hygiene:'Assisted',mood:'Settled',note:'Test entry'})`);
ok('Daily care entry recorded', logAdd.ok===true, logAdd.msg||'');
const inc = T(`CARE.addIncident(AUTH.user,{residentId:'res-1',type:'Fall',severity:'low',actions:'Assessed by nurse, no injury'})`);
ok('Safeguarding incident recorded by an authorised role', inc.ok===true, inc.msg||'');
const close = T(`CARE.closeIncident(AUTH.user,'${inc.inc?.id||'x'}','Reviewed with the family and the policy applied')`);
ok('Incident closed with a written resolution', close.ok===true, close.msg||'');
as('hr.officer');
ok('HR sees occupancy but not residents (no patient scope)', T(`CARE.residents(AUTH.user).length`)===0);
ok('HR cannot read the safeguarding register', T(`CARE.incidents(AUTH.user).length`)===0);
as('caregiver.nyalenda');
ok('Caregiver without care.manage cannot close an incident', T(`CARE.closeIncident(AUTH.user,'${inc.inc?.id||'x'}','attempted closure by caregiver')`).ok===false);

/* ---------------- 6. Care-plan review cycle ---------------- */
as('mcm.kisumu');
const rp = T(`repo.patientList(AUTH.user,{status:'active'})[0]`);
const patient = T(`repo.patientList(AUTH.user,{status:'active'})[0].id`);
const sched = T(`PDCAX.schedule(repo.patientList(AUTH.user,{status:'active'})[0])`);
ok('Twelve reviews are scheduled', sched.length===12);
ok('Reviews fall every 30 days', T(`PDCAX.schedule(repo.patientList(AUTH.user,{status:'active'})[0])[1].day`)===60);
ok('A due date is calculated from the programme start', !!sched[0].due);
const target = sched.find(r=>r.status==='overdue') || sched.find(r=>r.status==='upcoming');
const before = target.due.getTime();
/* A typed note no longer completes a review. A PDCA is completed through the
   editable template and the county MCM review workflow, because a one-line note
   cannot carry the review it claims to record. The shortcut now refuses and
   says where to go, and it must leave the schedule exactly as it was. */
const completed = T(`PDCAX.complete(AUTH.user,'${patient}',${target.day},'Reviewed at home with the caregiver')`);
ok('A typed note cannot complete a PDCA review', completed.ok===false, completed.msg||'');
ok('And it points at the editable template and MCM review', /editable template/i.test(completed.msg||'') && /MCM review/i.test(completed.msg||''), completed.msg||'');
const after = T(`PDCAX.schedule(repo.patientList(AUTH.user,{status:'active'})[0]).find(r=>r.day===${target.day})`);
ok('The original due date is preserved', new Date(after.due).getTime()===before);
ok('The refused shortcut records no new completion', T(`(DB.db.pdcas||[]).filter(x=>x.kind==='review'&&x.patientId==='${patient}'&&x.dueDay===${target.day}&&x.completedAt).length`)===1);

const long = T(`DB.db.patients.find(p=>p.status==='active'&&PDCAX.daysInProgramme(p)>190)`);
if(long){
  const needExt = T(`PDCAX.extensionRequired(DB.db.patients.find(p=>p.id==='${long.id}'))`);
  ok('Extended case is flagged for review', needExt===true);
  const shortNote = T(`PDCAX.recordExtension(AUTH.user,'${long.id}','too short')`);
  ok('Extension review refuses an empty justification', shortNote.ok===false);
  /* The extension is recorded in a full on-demand PDCA, not by this shortcut;
     a justification typed here is refused whatever its quality. */
  const good = T(`PDCAX.recordExtension(AUTH.user,'${long.id}','Continuing clinical and social needs documented at review, next review in 60 days.')`);
  ok('A justification typed here is still not the record', good.ok===false && /on-demand PDCA/i.test(good.msg||''), good.msg||'');
}

/* ---------------- 7. Settings workspace ---------------- */
as('caregiver.nyalenda');
const cgSections = T(`SETTINGS.sections(AUTH.user).map(s=>s.id)`);
ok('Caregiver sees only permitted settings sections', !cgSections.includes('organisation') && !cgSections.includes('programme'));
ok('Caregiver sees personal preferences', cgSections.includes('preferences'));
as('chief.admin');
const chiefSections = T(`SETTINGS.sections(AUTH.user).map(s=>s.id)`);
ok('Chief sees programme and security settings', chiefSections.includes('programme') && chiefSections.includes('security'));
run(`SETTINGS.set('programme.defaultDays',90)`);
ok('Programme setting persists', T(`DB.db.settings.programme.defaultDays`)===90);
run(`SETTINGS.set('programme.defaultDays',75)`);
run(`SETTINGS.pref('rows',100)`);
ok('Personal preference stored against the person', T(`DB.db.personalPrefs['u-chief'].rows`)===100);
as('caregiver.nyalenda');
ok('Another person does not inherit a personal preference', T(`(DB.db.personalPrefs['u-cg-nyal']||{}).rows`)===undefined);

/* ---------------- 8. Donor summary ---------------- */
as('director');
const donor = T(`renderDonor(AUTH.user)`);
ok('Donor summary renders', /Donor summary/.test(donor));
ok('Donor summary contains no patient names or codes', !/DEMO Patient|LOM-/.test(donor));
ok('Donor summary states its limitations', /not proof|not a claim|not\b/.test(donor));
as('hr.officer');
ok('HR cannot open the donor summary', /not authorised|Access|denied/i.test(T(`contentFor('donor',{},AUTH.user)`)));

/* ---------------- 9. Central database client states ---------------- */
ok('Sync is a real state machine', T(`typeof SYNC==='object' && typeof SYNC.start==='function' && typeof SYNC.decide==='function'`));
/* The device-only wording became "Offline/static mode", which says the same
   thing about where the records are and adds nothing about them being shared. */
const deviceChip = T(`(()=>{const s=SYNC.state; SYNC.state='device'; const c=SYNC.chip(); SYNC.state=s; return c})()`);
ok('Sync chip reports device-only state honestly',
  /Offline\/static mode/.test(deviceChip) && /local records only/.test(deviceChip) && !/synced|shared source/i.test(deviceChip),
  String(deviceChip).replace(/\s+/g,' ').slice(0,120));
run(`SYNC.state='connected'; SYNC.rev=42; SYNC.saved='2026-10-18T08:00:00+03:00'; SYNC.message='Saved'; AUTH.user=DB.db.users.find(u=>u.roleKey==='chief')||DB.db.users[0]`);
ok('Sync chip reports the central revision when connected', /Revision 42/.test(T(`SYNC.chip()`)));
/* The join decision table: every branch, no network needed. */
ok('Fresh device joins the central copy', T(`SYNC.decide({remoteRev:5,localHas:false,localRev:null,dirty:false})`)==='adopt');
ok('Empty server accepts this device copy', T(`SYNC.decide({remoteRev:0,localHas:true,localRev:null,dirty:false})`)==='push');
ok('Device in step needs no action', T(`SYNC.decide({remoteRev:5,localHas:true,localRev:5,dirty:false})`)==='in-step');
ok('Clean device adopts a newer central copy', T(`SYNC.decide({remoteRev:6,localHas:true,localRev:5,dirty:false})`)==='remote-moved');
ok('Dirty device replays its own changes on top of the newer central copy', T(`SYNC.decide({remoteRev:6,localHas:true,localRev:5,dirty:true})`)==='patch');
ok('Device with no revision adopts the central copy instead of merging blind', T(`SYNC.decide({remoteRev:3,localHas:true,localRev:null,dirty:false})`)==='adopt');

console.log(log.filter(l=>l[0]==='FAIL').map(l=>l.join(' | ')).join('\n'));
console.log(`\n${log.filter(l=>l[0]==='PASS').length}/${log.length} v4.1 assertions passed`);
if(fails){ process.exit(1); }
