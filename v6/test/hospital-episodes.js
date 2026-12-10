/* Admission status must come from a dated episode, not from a form type.
   These checks drive the real register, the real patient card and the real
   hospital desk on synthetic records. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
const { run, nodes } = makeCtx();

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};

run('DB.load();DB.seedDemo();DB.db.hospitalEpisodes=[];');
const NOW = '2026-11-23T09:00:00.000Z';
const patientId = run(`repo.patientList(DB.db.users.find(u=>u.username==='mcm.kisumu'))[0].id`);
const as = (username) => run(`AUTH.user=DB.db.users.find(u=>u.username===${JSON.stringify(username)});`);
const cmd = (name, payload) => run(`EPISODES.command(DB.db,AUTH.user,${JSON.stringify(name)},${JSON.stringify(payload)},{now:${JSON.stringify(NOW)}})`);
const status = () => run(`EPISODES.categorize(DB.db,${JSON.stringify(patientId)}).status`);

ok('a patient with no episode has an unknown admission status, not "outpatient"', status() === 'unknown');
ok('and the reason says so plainly',
  /not current admission status/i.test(run(`EPISODES.categorize(DB.db,${JSON.stringify(patientId)}).reason`)));

/* ---- who may record --------------------------------------------------- */
as('caregiver.nyalenda');
let r = cmd('admit', { patientId, facility: 'JOOTRH', admittedAt: '2026-11-20' });
ok('a caregiver cannot record an admission', r.ok === false && /clinical command authority/i.test(r.msg));

as('mcm.kisumu');
r = cmd('admit', { patientId, facility: 'JOOTRH', admittedAt: '2026-11-20' });
ok('an officer with clinical command authority records the admission', r.ok === true);
ok('the episode is open, dated, named and located',
  r.rec.status === 'inpatient' && r.rec.admittedAt === '2026-11-20' &&
  r.rec.facility === 'JOOTRH' && r.rec.admittedBy === run('AUTH.user.id'));
ok('and its history starts with the admission',
  r.rec.history.length === 1 && r.rec.history[0].event === 'admitted');
ok('the patient is now categorised as an inpatient', status() === 'inpatient');
ok('inpatient-only support is allowed only now',
  run(`EPISODES.inpatientOnly(DB.db,${JSON.stringify(patientId)}).allowed`) === true);

r = cmd('admit', { patientId, facility: 'JOOTRH', admittedAt: '2026-11-21' });
ok('a second open admission for the same patient is refused',
  r.ok === false && /already recorded as an inpatient/i.test(r.msg));
r = cmd('admit', { patientId: 'no-such-patient', facility: 'JOOTRH' });
ok('an unknown patient is refused', r.ok === false && /not in the register/i.test(r.msg));

/* ---- scope and dates -------------------------------------------------- */
as('mcm.homabay');
r = cmd('admit', { patientId, facility: 'Homa Bay Teaching', admittedAt: '2026-11-20' });
ok('a patient outside the officer\u2019s scope cannot be admitted', r.ok === false && /outside your scope/i.test(r.msg));

as('mcm.kisumu');
const other = run(`repo.patientList(AUTH.user).find(p=>p.id!==${JSON.stringify(patientId)}).id`);
r = cmd('admit', { patientId: other, facility: 'X' });
ok('a facility that is not named properly is refused', r.ok === false && /Name the facility/i.test(r.msg));
r = cmd('admit', { patientId: other, facility: 'JOOTRH', admittedAt: '2026-12-01' });
ok('an admission dated in the future is refused', r.ok === false && /future/i.test(r.msg));
r = cmd('admit', { patientId: other, facility: 'JOOTRH', admittedAt: '2024-01-01' });
ok('an episode older than the register window is refused', r.ok === false && /cannot be opened here/i.test(r.msg));

/* ---- discharge -------------------------------------------------------- */
r = cmd('discharge', { id: run(`EPISODES.open(DB.db,${JSON.stringify(patientId)}).id`), outcome: 'recovered', dischargedAt: '2026-11-19' });
ok('a discharge before the admission is refused', r.ok === false && /cannot predate/i.test(r.msg));
r = cmd('discharge', { id: run(`EPISODES.open(DB.db,${JSON.stringify(patientId)}).id`), outcome: 'recovered', dischargedAt: '2026-12-01' });
ok('a discharge dated in the future is refused', r.ok === false && /future/i.test(r.msg));
r = cmd('discharge', { id: run(`EPISODES.open(DB.db,${JSON.stringify(patientId)}).id`), dischargedAt: '2026-11-22' });
ok('a discharge without an outcome is refused', r.ok === false && /how the episode ended/i.test(r.msg));
r = cmd('discharge', { id: run(`EPISODES.open(DB.db,${JSON.stringify(patientId)}).id`), outcome: 'recovered', dischargedAt: '2026-11-22' });
ok('the discharge closes the episode with a date and outcome',
  r.ok === true && r.rec.status === 'discharged' && r.rec.dischargedAt === '2026-11-22' && r.rec.dischargeOutcome === 'recovered');
ok('the history keeps both events in order',
  r.rec.history.map((h) => h.event).join(',') === 'admitted,discharged');
ok('a closed episode leaves the patient recorded as not an inpatient here', status() === 'outpatient');
ok('inpatient-only support is then refused with a reason',
  run(`EPISODES.inpatientOnly(DB.db,${JSON.stringify(patientId)}).allowed`) === false &&
  /recorded as outpatient/i.test(run(`EPISODES.inpatientOnly(DB.db,${JSON.stringify(patientId)}).reason`)));
r = cmd('discharge', { id: run(`EPISODES.latest(DB.db,${JSON.stringify(patientId)}).id`), outcome: 'recovered', dischargedAt: '2026-11-23' });
ok('a second discharge of the same episode is refused', r.ok === false && /already closed/i.test(r.msg));

as('caregiver.nyalenda');
r = cmd('discharge', { id: run(`EPISODES.latest(DB.db,${JSON.stringify(patientId)}).id`), outcome: 'referred', dischargedAt: '2026-11-23' });
ok('a caregiver cannot close an episode', r.ok === false);

/* ---- cancelling a mistaken admission ---------------------------------- */
as('mcm.kisumu');
r = cmd('admit', { patientId, facility: 'JOOTRH', ward: 'Ward 4', admittedAt: '2026-11-22' });
ok('a new episode can be opened after the previous one closed', r.ok === true);
const secondId = r.rec.id;
r = cmd('cancel', { id: secondId, reason: 'no' });
ok('cancelling needs a stated reason', r.ok === false && /made in error/i.test(r.msg));
r = cmd('cancel', { id: secondId, reason: 'Recorded against the wrong patient.' });
ok('a mistaken admission is cancelled and kept as history',
  r.ok === true && r.rec.status === 'cancelled' && r.rec.history.some((h) => h.event === 'cancelled'));
ok('a cancelled episode does not count as an inpatient', status() === 'outpatient');
ok('and a cancelled episode cannot be cancelled twice',
  cmd('cancel', { id: secondId, reason: 'Again.' }).ok === false);

/* ---- death closes the episode differently ----------------------------- */
r = cmd('admit', { patientId, facility: 'JOOTRH', admittedAt: '2026-11-22' });
const thirdId = r.rec.id;
r = cmd('discharge', { id: thirdId, outcome: 'died', dischargedAt: '2026-11-23' });
ok('a death is recorded as the episode outcome', r.ok === true && status() === 'deceased');
ok('and inpatient-only support is refused for a deceased patient',
  run(`EPISODES.inpatientOnly(DB.db,${JSON.stringify(patientId)}).allowed`) === false);

/* ---- the desk and the patient card ------------------------------------ */
const deskUser = run(`DB.db.users.find(u=>u.username==='mcm.kisumu')`);
const desk = run(`EPISODES.desk(DB.db,${'DB.db.users.find(u=>u.username===\'mcm.kisumu\')'})`);
ok('the desk counts only episodes the reader can see',
  desk.inpatientCount === 0 && desk.visiblePatients > 0);
ok('and counts patients with no episode as unknown rather than outpatient',
  desk.unknownCount >= 1);
ok('the desk says it is not a ward census', /not a ward census/i.test(desk.note));

const card = run(`EPISODES_UI.patientCard(${'DB.db.users.find(u=>u.username===\'mcm.kisumu\')'},repo.patient(DB.db.users.find(u=>u.username==='mcm.kisumu'),${JSON.stringify(patientId)}))`);
ok('the patient card states the derived status', /Deceased/.test(card));
ok('the patient card says the register is not the facility record',
  /not the facility/.test(card));
ok('the card offers no admission button while an episode could still be open',
  !/Record admission/.test(card));

const unknownPatient = run(`repo.patientList(DB.db.users.find(u=>u.username==='mcm.kisumu')).find(p=>!EPISODES.forPatient(DB.db,p.id).length).id`);
const unknownCard = run(`EPISODES_UI.patientCard(DB.db.users.find(u=>u.username==='mcm.kisumu'),repo.patient(DB.db.users.find(u=>u.username==='mcm.kisumu'),${JSON.stringify(unknownPatient)}))`);
ok('a patient with no episode shows an unknown status and the honest reason',
  /Admission status unknown/.test(unknownCard) && /form type or a referral category is not current admission status/i.test(unknownCard));
ok('and the officer who may admit is offered the admission action', /Record admission/.test(unknownCard));
const caregiverCard = run(`(()=>{const u=DB.db.users.find(x=>x.username==='caregiver.nyalenda');
  const p=repo.patientList(u).find(x=>!EPISODES.forPatient(DB.db,x.id).length);
  return p?EPISODES_UI.patientCard(u,p):'';})()`);
ok('a caregiver sees the same status and no admission action', /Admission status unknown/.test(caregiverCard) && !/Record admission/.test(caregiverCard));

const ops = run(`contentFor('liaison',{},DB.db.users.find(u=>u.username==='liaison.kisumu'))`);
ok('the hospital desk page carries the episode summary', /Admission episodes recorded in CareLink/.test(ops));
ok('and still says form types are not admission status', /Form types are not admission status/i.test(ops));

/* ---- the actions ------------------------------------------------------ */
run(`globalThis.__fields={};globalThis.__origQS=document.querySelector.bind(document);
  document.querySelector=(sel)=>{ if(sel==='#root') return __origQS(sel);
    if(!__fields[sel]) __fields[sel]={value:'',innerHTML:'',dataset:{},children:[],style:{setProperty(){}},
      classList:{add(){},remove(){},contains(){return false}},appendChild(){},remove(){},focus(){},click(){},
      addEventListener(){},setAttribute(){},getAttribute(){return null},querySelector(){return null},querySelectorAll(){return[]}};
    return __fields[sel]; };`);
const modalText = () => nodes.map((n) => String(n.innerHTML || '')).join('\n');

as('mcm.kisumu');
run(`ACTIONS['episode-admit-open']({patient:${JSON.stringify(unknownPatient)}})`);
ok('the admission action opens a dated form', /Record admission/.test(modalText()));
run(`document.querySelector('#epiPatient').value=${JSON.stringify(unknownPatient)};
  document.querySelector('#epiFacility').value='JOOTRH';
  document.querySelector('#epiWard').value='Ward 2';
  document.querySelector('#epiAdmittedAt').value='2026-11-22';`);
const auditBefore = run('(DB.db.audit||[]).length');
run(`ACTIONS['episode-admit-save']()`);
ok('the action records the episode through the register',
  run(`EPISODES.open(DB.db,${JSON.stringify(unknownPatient)}).facility`) === 'JOOTRH');
ok('and the admission is audited', run('(DB.db.audit||[]).length') === auditBefore + 1 &&
  /episode\.admitted/.test(run('JSON.stringify(DB.db.audit.slice(-1))')));

const openId = run(`EPISODES.open(DB.db,${JSON.stringify(unknownPatient)}).id`);
run(`ACTIONS['episode-discharge-open']({id:${JSON.stringify(openId)},patient:${JSON.stringify(unknownPatient)}})`);
ok('the discharge action opens its form', /Record discharge/.test(modalText()));
run(`document.querySelector('#epiId').value=${JSON.stringify(openId)};
  document.querySelector('#epiDischargedAt').value='2026-11-23';
  document.querySelector('#epiOutcome').value='referred';
  document.querySelector('#epiNote').value='Referred to KCRH.';`);
run(`ACTIONS['episode-discharge-save']()`);
ok('the action closes the episode with its outcome',
  run(`EPISODES.latest(DB.db,${JSON.stringify(unknownPatient)}).status`) === 'discharged' &&
  run(`EPISODES.latest(DB.db,${JSON.stringify(unknownPatient)}).dischargeOutcome`) === 'referred');
ok('and the discharge is audited', /episode\.discharged/.test(run('JSON.stringify(DB.db.audit.slice(-1))')));

/* ---- the admission ledger --------------------------------------------- */
/* The desk says who is recorded as admitted now. The ledger is the record of
   what happened to each admission, who ended it and how - including the
   admissions that were cancelled because they were made in error, which must
   never read as discharges. */
run(`DB.load();DB.seedDemo();DB.db.hospitalEpisodes=[];`);
as('mcm.kisumu');
const ledgerUser = 'DB.db.users.find(u=>u.username===\'mcm.kisumu\')';
const inScope = run(`repo.patientList(${ledgerUser}).map(p=>p.id)`);
/* The demo register may hold no third-county patient, so one is added: an
   episode for a patient this officer cannot see is the case that proves the
   ledger filters by patient visibility rather than by the episode's own fields. */
run(`DB.db.patients.push({id:'syn-outside-patient',name:'Synthetic Outside Patient',code:'SYN-OUT',
  countyId:'other',areaId:'elsewhere',status:'active',demo:true});`);
const outsideId = 'syn-outside-patient';
ok('the synthetic outside patient is not in this officer\u2019s scope',
  run(`RBAC.patientVisible(${ledgerUser.replace('\'mcm.kisumu\'','\'mcm.kisumu\'')},DB.db.patients.find(p=>p.id==='syn-outside-patient'))`) === false);
const ledgerA = inScope[0], ledgerB = inScope[1];
const nowCmd = (name, payload) => run(`EPISODES.command(DB.db,AUTH.user,${JSON.stringify(name)},${JSON.stringify(payload)},{now:${JSON.stringify(NOW)}})`);
nowCmd('admit', { patientId: ledgerA, facility: 'JOOTRH', admittedAt: '2026-11-10' });
let closedId = run(`EPISODES.open(DB.db,${JSON.stringify(ledgerA)}).id`);
nowCmd('discharge', { id: closedId, outcome: 'recovered', dischargedAt: '2026-11-14' });
nowCmd('admit', { patientId: ledgerA, facility: 'JOOTRH', admittedAt: '2026-11-20' });
nowCmd('admit', { patientId: ledgerB, facility: 'Homa Bay County Referral', admittedAt: '2026-11-18' });
const cancelledId = run(`EPISODES.open(DB.db,${JSON.stringify(ledgerB)}).id`);
nowCmd('cancel', { id: cancelledId, reason: 'Duplicate record for the same admission.' });
run(`DB.db.hospitalEpisodes.push({id:'epi-synthetic-outside',patientId:${JSON.stringify(outsideId)},countyId:'other',areaId:'elsewhere',
  facility:'Elsewhere Hospital',admittedAt:'2026-11-19',status:'inpatient',admittedBy:'u-outside',admittedByName:'Synthetic outsider',
  recordedAt:${JSON.stringify(NOW)},history:[],version:1});`);
const ledger = run(`EPISODES.ledger(DB.db,${ledgerUser},{now:${JSON.stringify(NOW)}})`);
ok('the ledger lists every episode in the reader\u2019s scope', ledger.total === 3, String(ledger.total));
ok('it counts what is open, discharged and cancelled',
  ledger.counts.open === 1 && ledger.counts.discharged === 1 && ledger.counts.cancelled === 1,
  JSON.stringify(ledger.counts));
ok('newest admission first', ledger.rows[0].admittedAt === '2026-11-20', ledger.rows.map((r) => r.admittedAt).join(','));
ok('an episode recorded for a patient outside the officer\u2019s scope is not listed',
  !ledger.rows.some((r) => r.id === 'epi-synthetic-outside'));
const closedRow = ledger.rows.find((r) => r.status === 'discharged');
ok('a closed episode carries its outcome, its date and the officer who recorded it',
  closedRow.outcomeLabel === 'Recovered' && closedRow.dischargedAt === '2026-11-14' && Boolean(closedRow.dischargedByName));
ok('and the days it lasted are counted from the two dates', closedRow.days === 4, String(closedRow.days));
ok('an open episode is counted by its days so far, using the stated date',
  ledger.rows.find((r) => r.status === 'inpatient').days === 3);
const cancelledRow = ledger.rows.find((r) => r.status === 'cancelled');
ok('a cancelled admission keeps its reason and is not given an outcome',
  cancelledRow.status === 'cancelled' && /Duplicate record/.test(cancelledRow.cancelReason) &&
  cancelledRow.outcome === null && cancelledRow.outcomeLabel === null);
ok('the cancelled episode does not count as an inpatient', ledger.counts.open === 1);
ok('the ledger says what it is not', /not the facility/i.test(ledger.note) && /cancelled.*not.*discharge/i.test(ledger.note));
ok('it names the patients with no episode rather than calling them outpatients',
  ledger.counts.patientsWithoutEpisode === run(`repo.patientList(${ledgerUser}).length`) - 2,
  String(ledger.counts.patientsWithoutEpisode));

const limited = run(`EPISODES.ledger(DB.db,${ledgerUser},{now:${JSON.stringify(NOW)},limit:2})`);
ok('a limit shows the most recent and states the full total',
  limited.shown === 2 && limited.total === 3 && limited.rows.length === 2);

const ledgerCard = run(`EPISODES_UI.ledger(${ledgerUser})`);
ok('the ledger card is rendered from the same reader',
  /Admission ledger/.test(ledgerCard) && ledgerCard.includes(closedRow.admittedByName) &&
  /JOOTRH/.test(ledgerCard));
ok('a cancelled admission is labelled cancelled on the page, never discharged',
  /Cancelled, not discharged/.test(ledgerCard) && /Duplicate record for the same admission\./.test(ledgerCard));
ok('the card foots the counts and repeats that an absent patient may still be in a bed',
  /1 open/.test(ledgerCard) && /1 discharged/.test(ledgerCard) && /1 cancelled/.test(ledgerCard) &&
  /may still be in a bed/i.test(ledgerCard));
ok('the hospital desk page carries the ledger beside the open-episode summary',
  /Admission episodes recorded in CareLink/.test(run(`contentFor('liaison',{},DB.db.users.find(u=>u.username==='liaison.kisumu'))`)) &&
  /Admission ledger/.test(run(`contentFor('liaison',{},DB.db.users.find(u=>u.username==='liaison.kisumu'))`)));

/* A reader who cannot see the patient sees nothing about the episode. */
as('caregiver.nyalenda');
const caregiverLedger = run(`EPISODES.ledger(DB.db,AUTH.user,{now:${JSON.stringify(NOW)}})`);
ok('another role\u2019s ledger shows only the patients it may see',
  !caregiverLedger.rows.some((r) => r.id === 'epi-synthetic-outside'));

/* ---- the sheet gate ---------------------------------------------------- */
/* The LMMK 020 inpatient sheet is an inpatient-only record: it can be
   recorded as a draft, but it cannot be submitted or verified without an open
   episode. The server enforces the same rule (api/index.js
   inpatientEpisodeRefusal; v6/test/inpatient-issuance.mjs). */
run(`DB.load();DB.seedDemo();DB.db.hospitalEpisodes=[];`);
const sheetPatient = run(`repo.patientList(DB.db.users.find(u=>u.username==='caregiver.nyalenda'))[0].id`);
as('caregiver.nyalenda');
const sheetVisit = { visitDate: '2026-11-22', hospital: 'JOOTRH', reason: 'Synthetic admission reason', conditionToday: 'Synthetic hospital visit', atHome: 'No' };
let sheetRes = run(`FORMSX.saveDraft(AUTH.user,{kind:'hospital_inpatient',patientId:${JSON.stringify(sheetPatient)},data:${JSON.stringify(sheetVisit)}})`);
ok('an inpatient sheet can be recorded as a draft without an episode', sheetRes.ok === true, sheetRes.msg);
sheetRes = run(`FORMSX.submit(AUTH.user,{kind:'hospital_inpatient',id:${JSON.stringify(sheetRes.rec.id)},patientId:${JSON.stringify(sheetPatient)},data:${JSON.stringify(sheetVisit)}})`);
ok('but it cannot be submitted while admission status is unknown',
  sheetRes.ok === false && sheetRes.code === 'inpatient_episode_required', sheetRes.msg);
ok('and the refusal says to record the episode first',
  /Record the hospital admission episode/i.test(sheetRes.msg));
ok('the sheet is still only a draft', run(`DB.db.formRecords.filter(r=>r.kind==='hospital_inpatient'&&r.status!=='draft').length`) === 0);

as('mcm.kisumu');
run(`EPISODES.admit(DB.db,AUTH.user,{patientId:${JSON.stringify(sheetPatient)},facility:'JOOTRH',admittedAt:'2026-11-20'},{now:${JSON.stringify(NOW)}})`);
as('caregiver.nyalenda');
const draftId = run(`DB.db.formRecords.find(r=>r.kind==='hospital_inpatient'&&r.status==='draft').id`);
sheetRes = run(`FORMSX.submit(AUTH.user,{kind:'hospital_inpatient',id:${JSON.stringify(draftId)},patientId:${JSON.stringify(sheetPatient)},data:${JSON.stringify(sheetVisit)}})`);
ok('with an open episode the sheet submits', sheetRes.ok === true, sheetRes.msg);
ok('and the form is submitted while the episode, not the form, is the status',
  run(`DB.db.formRecords.find(r=>r.id===${JSON.stringify(draftId)}).status`) === 'submitted' &&
  run(`EPISODES.categorize(DB.db,${JSON.stringify(sheetPatient)}).status`) === 'inpatient' &&
  /^epi-/.test(run(`EPISODES.categorize(DB.db,${JSON.stringify(sheetPatient)}).episode.id`)));

run(`DB.db.hospitalEpisodes=[];`);
const verifyRes = run(`FORMSX.verify(AUTH.user,'${'synthetic-never'}')`);
ok('verifying an unknown form is still refused for another reason', verifyRes.ok === false);
run(`AUTH.user=DB.db.users.find(u=>u.username==='mcm.kisumu');DB.db.hospitalEpisodes=[];`);
const blockedVerify = run(`FORMSX.verify(AUTH.user,${JSON.stringify(draftId)})`);
ok('a submitted inpatient sheet cannot be verified without an episode',
  blockedVerify.ok === false && blockedVerify.code === 'inpatient_episode_required');
ok('the form workspace warns before the sheet is entered',
  /cannot be submitted or verified until this patient has an open hospital admission episode/i.test(
    run(`contentFor('forms',{},DB.db.users.find(u=>u.username==='caregiver.nyalenda'))`)));

console.log(`hospital-episodes: ${passed} checks passed`);
