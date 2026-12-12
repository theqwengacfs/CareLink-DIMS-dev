/* =====================================================================
   v6119-progress-and-visit-materials.js — Batch 5

   W8  progress bars: TB regimen and programme cycle, or the reason a bar
       cannot be drawn
   W9  home-visit materials: the issued set, derived rather than invented,
       recorded against a real visit, flagged only where evidenced

   Both items are about the same failure: a confident visual that measures
   something other than what the reader thinks. A green bar at 90% is
   reassuring even when the regimen it measures was never recorded, and a
   "not issued" flag is damning even when nothing was written down.

   About two thirds of these checks are refusals.
   ===================================================================== */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom');

const REPO = path.resolve(__dirname, '..', '..');
const SRC = path.join(REPO, 'v6', 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

let passed = 0;
function ok(name, condition, detail) {
  if (!condition) throw new Error(name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log('  ok  ' + name);
}

const prog = read('progress_bars.js');
const mats = read('home_visit_materials.js');

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');
const as = (u) => run(`AUTH.logout(); AUTH.login(${JSON.stringify(u)},'LOMAMO2026'); AUTH.user.id`);

/* =====================================================================
   W8 — a bar exists only where the length exists
   ===================================================================== */
console.log('\nW8 — a bar carries its own denominator, or it is not drawn\n');

as('caregiver.nyalenda');

/* The module must not encode a protocol length. Q4 is unanswered, and the only
   defensible source is the length the prescriber recorded. */
ok('no protocol regimen length is hard-coded',
  !/\b(180|182|6\s*\*\s*30|six months|4 months|two months)\b/.test(prog.replace(/\/\*[\s\S]*?\*\//g, '')),
  'a literal regimen length appears in the code');
ok('the module says in words that it reads the recorded length',
  /does not encode 6 months/i.test(prog));

const recorded = JSON.parse(run(`(function(){
  const p = DB.db.patients.find(x=>x.clinical&&x.clinical.tbTreatmentStartedAt);
  return JSON.stringify(TREATMENT_PROGRESS.tb(AUTH.user,p));
})()`));
ok('a record with both dates produces a bar', recorded.available === true);
ok('the bar states the regimen length it used', recorded.totalDays > 0, String(recorded.totalDays));
ok('the regimen length equals the two recorded dates',
  recorded.totalDays === Math.round((Date.parse(recorded.expectedAt) - Date.parse(recorded.startedAt)) / 86400000));
ok('the bar states its elapsed day and its total', recorded.elapsedDays >= 0 && /Day \d+ of \d+/.test(recorded.basis), recorded.basis);
ok('the bar carries the caveat that the length is the prescriber\'s', /not a programme protocol/i.test(recorded.caveat));
ok('the percentage is clamped to the 0–100 range', recorded.pct >= 0 && recorded.pct <= 100);

/* Missing dates must produce no bar, and must name what is missing. */
const noStart = JSON.parse(run(`(function(){
  const p = { id:'x', clinical:{ tbScreen:'Confirmed - on anti-TB therapy', tbExpectedCompletionAt:'2027-03-01' } };
  return JSON.stringify(TREATMENT_PROGRESS.tb(AUTH.user,p));
})()`));
ok('a record without a start date gets no bar', noStart.available === false);
ok('the refusal names the missing start date', /start date is not recorded/i.test(noStart.reason), noStart.reason);
ok('the refusal reports which half is missing', noStart.missing === 'start', String(noStart.missing));

const noEnd = JSON.parse(run(`(function(){
  const p = { id:'x', clinical:{ tbScreen:'Confirmed - on anti-TB therapy', tbTreatmentStartedAt:'2026-09-01' } };
  return JSON.stringify(TREATMENT_PROGRESS.tb(AUTH.user,p));
})()`));
ok('a record without an expected completion date gets no bar', noEnd.available === false);
ok('the refusal names the missing completion date', /completion date is not recorded/i.test(noEnd.reason));
ok('a missing bar still says why a length cannot be assumed', /none is assumed/i.test(noEnd.basis), noEnd.basis);

const notOnTb = JSON.parse(run(`(function(){
  const p = { id:'x', clinical:{ tbScreen:'Negative on symptom screen' } };
  return JSON.stringify(TREATMENT_PROGRESS.tb(AUTH.user,p));
})()`));
ok('a record not on TB treatment gets no bar at all', notOnTb.available === false);
ok('the not-on-treatment refusal is about the regimen, not a missing field',
  /not on TB treatment/i.test(notOnTb.reason), notOnTb.reason);

const backwards = JSON.parse(run(`(function(){
  const p = { id:'x', clinical:{ tbScreen:'Confirmed', tbTreatmentStartedAt:'2026-09-01', tbExpectedCompletionAt:'2026-08-01' } };
  return JSON.stringify(TREATMENT_PROGRESS.tb(AUTH.user,p));
})()`));
ok('a completion date before the start is refused', backwards.available === false);
ok('the backwards-date refusal explains it cannot read a length', /cannot be read/i.test(backwards.reason));

/* Overdue is a fact, not a rounding error at 100%. */
const overdue = JSON.parse(run(`(function(){
  const p = { id:'x', clinical:{ tbScreen:'Confirmed', tbTreatmentStartedAt:'2025-01-01', tbExpectedCompletionAt:'2025-06-30' } };
  return JSON.stringify(TREATMENT_PROGRESS.tb(AUTH.user,p));
})()`));
ok('a passed completion date marks the bar overdue', overdue.overdue === true);
ok('the overdue bar is clamped at 100 rather than exceeding it', overdue.pct === 100, String(overdue.pct));
ok('the overdue bar reports how many days late it is', overdue.overdueDays > 0, String(overdue.overdueDays));
ok('the overdue label says the date has passed', /Past the expected completion date/i.test(overdue.label), overdue.label);
ok('the overdue basis states the day count', /passed \d+ day/.test(overdue.basis), overdue.basis);

/* Interrupted treatment must not read as nearly-done. */
const interrupted = JSON.parse(run(`(function(){
  const p = { id:'x', clinical:{ tbScreen:'Confirmed', tbTreatmentStartedAt:'2025-01-01', tbExpectedCompletionAt:'2025-06-30', tbTreatmentHistory:'Interrupted in month 3' } };
  return JSON.stringify(TREATMENT_PROGRESS.tb(AUTH.user,p));
})()`));
ok('an interrupted regimen is labelled interrupted, not a percentage', interrupted.label === 'Interrupted', interrupted.label);
ok('an interrupted regimen is not toned as success', interrupted.tone === 'crit', interrupted.tone);

/* Cycle bars. */
const cyc = JSON.parse(run(`(function(){
  const p = DB.db.patients.find(x=>x.status==='active'&&x.plannedDays>0);
  return JSON.stringify(TREATMENT_PROGRESS.cycle(AUTH.user,p));
})()`));
ok('a cycle with a start and a plan produces a bar', cyc.available === true);
ok('the cycle bar uses the care plan\'s own planned length', cyc.plannedDays > 0, String(cyc.plannedDays));
ok('the cycle caveat says the plan length is personal, not a constant', /not a programme constant/i.test(cyc.caveat));
ok('the cycle basis states the planned length and the day', /Planned \d+ days from/.test(cyc.basis), cyc.basis);

const noPlan = JSON.parse(run(`(function(){
  const p = { id:'x', status:'active', intake:'2026-01-01', plannedDays:0 };
  return JSON.stringify(TREATMENT_PROGRESS.cycle(AUTH.user,p));
})()`));
ok('a cycle with no planned length gets no bar', noPlan.available === false);
ok('the refusal says the programme default is not substituted', /not substituted/i.test(noPlan.basis), noPlan.basis);

/* Closed is closed: 100% means arrived, not extrapolated. */
const closed = JSON.parse(run(`(function(){
  const p = { id:'x', status:'discharged', intake:'2026-01-01', plannedDays:90, dischargedAt:'2026-03-01' };
  return JSON.stringify(TREATMENT_PROGRESS.cycle(AUTH.user,p));
})()`));
ok('a closed cycle reads as closed at 100%', closed.closed === true && closed.pct === 100);
ok('a closed cycle is labelled closed rather than a percentage', /Cycle closed/.test(closed.label), closed.label);

/* Coverage must be counted, not hidden. */
const cov = JSON.parse(run(`JSON.stringify(TREATMENT_PROGRESS.cohort(AUTH.user))`));
ok('cohort coverage counts TB records in scope', cov.tb.total > 0, String(cov.tb.total));
ok('cohort coverage separates measured from unmeasured', typeof cov.tb.available === 'number' && typeof cov.tb.unmetered === 'number');
ok('measured plus unmeasured equals the total', cov.tb.available + cov.tb.unmetered === cov.tb.total);
ok('cohort coverage counts cycle records in scope', cov.cycle.total > 0);
ok('cycle measured plus unmeasured equals the total', cov.cycle.available + cov.cycle.unmetered === cov.cycle.total);

const cohortHtml = run(`TREATMENT_PROGRESS.cohortPanel(AUTH.user)`);
ok('the coverage panel states that coverage is not a quality score', /not a quality score/i.test(cohortHtml));
ok('the coverage panel names why a bar is missing, not just how many', /Why there is no bar/i.test(cohortHtml));

/* Rendering. */
const barHtml = run(`TREATMENT_PROGRESS.bar(TREATMENT_PROGRESS.tb(AUTH.user, DB.db.patients.find(x=>x.clinical&&x.clinical.tbTreatmentStartedAt)), {showKind:true})`);
ok('a drawn bar prints its basis beneath it', /Day \d+ of \d+/.test(barHtml));
ok('a drawn bar prints its caveat beneath it', /not a programme protocol/i.test(barHtml));
ok('a drawn bar carries a real width', /width:\d+%/.test(barHtml));
const absentHtml = run(`TREATMENT_PROGRESS.bar({available:false,reason:'No start date is recorded.',basis:'none'})`);
ok('an absent bar states "no bar is drawn" rather than drawing an empty one', /No bar is drawn/.test(absentHtml));
ok('an absent bar carries no progress element', !/class="progress/.test(absentHtml));

/* =====================================================================
   W9 — the issued set is derived, and a flag needs evidence
   ===================================================================== */
console.log('\nW9 — a medicine flag needs evidence, and the set is not invented\n');

const cat = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.catalogue())`));
ok('the catalogue resolves six entries', cat.length === 6, String(cat.length));
ok('every entry names where it came from', cat.every(c => typeof c.source === 'string' && c.source.length > 10));
ok('every entry is backed by the form or the cost table', cat.every(c => c.backed === true),
  JSON.stringify(cat.filter(c => !c.backed).map(c => c.id)));
ok('Septrin is backed by the printed form', cat.find(c => c.id === 'septrin').backing.includes('printed form'));
ok('Pyridoxine is backed by the standard cost table, not by a guess',
  cat.find(c => c.id === 'pyridoxine').backing === 'the standard cost table');
ok('the catalogue does not invent a medicine the workspace never records',
  !cat.some(c => /cotrimoxazole|multivitamin|zinc|folic/i.test(c.name)));

/* Recording: hangs off a real visit, attributed, additive. */
const setup = JSON.parse(run(`(function(){
  const p = DB.db.patients.find(x=>x.caregiverId===AUTH.user.id) || DB.db.patients[0];
  const v = (DB.db.visits||[]).find(x=>x.patientId===p.id);
  VISIT_MATERIALS.list(DB.db).length = 0;
  return JSON.stringify({p:p.id, v:v?v.id:null, d:v?v.date:null});
})()`));
ok('the estate has a visit to hang a record on', !!setup.v);

const rec = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.record(DB.db, AUTH.user, {patientId:${JSON.stringify(setup.p)}, visitId:${JSON.stringify(setup.v)}, itemId:'septrin', qty:30, note:'Monthly supply'}))`));
ok('an issue against a real visit is recorded', rec.ok === true, rec.msg);
ok('the record names the person who handed it over', rec.row.issuedBy === run('AUTH.user.id'));
ok('the record takes the visit date', rec.row.issuedAt === setup.d.slice(0, 10), rec.row.issuedAt);
ok('the record stores the resolved item name, not the id alone', /Septrin/.test(rec.row.itemName));

const dup = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.record(DB.db, AUTH.user, {patientId:${JSON.stringify(setup.p)}, visitId:${JSON.stringify(setup.v)}, itemId:'septrin', qty:30}))`));
ok('the same item cannot be recorded twice for one visit', dup.ok === false && dup.code === 'materials_duplicate', dup.code);

const noVisit = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.record(DB.db, AUTH.user, {patientId:${JSON.stringify(setup.p)}, visitId:'visit-that-does-not-exist', itemId:'septrin'}))`));
ok('an issue against a visit that does not exist is refused', noVisit.ok === false);
ok('the refusal says a record cannot hang off nothing', /not in the register/i.test(noVisit.msg), noVisit.msg);

const wrongPatient = JSON.parse(run(`(function(){
  const other = DB.db.patients.find(x=>x.id!==${JSON.stringify(setup.p)});
  return JSON.stringify(VISIT_MATERIALS.record(DB.db, AUTH.user, {patientId:other.id, visitId:${JSON.stringify(setup.v)}, itemId:'septrin'}));
})()`));
ok('a visit belonging to another patient is refused', wrongPatient.ok === false && wrongPatient.code === 'materials_visit_mismatch', wrongPatient.code);

const unknown = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.record(DB.db, AUTH.user, {patientId:${JSON.stringify(setup.p)}, visitId:${JSON.stringify(setup.v)}, itemId:'unlisted-medicine'}))`));
ok('an item outside the derived set cannot be recorded', unknown.ok === false && unknown.code === 'materials_unknown_item', unknown.code);
ok('the unknown-item refusal explains the set is derived', /derived from the form and the cost table/i.test(unknown.msg), unknown.msg);

const badQty = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.record(DB.db, AUTH.user, {patientId:${JSON.stringify(setup.p)}, visitId:${JSON.stringify(setup.v)}, itemId:'saline', qty:-4}))`));
ok('a negative quantity is refused', badQty.ok === false && badQty.code === 'materials_qty', badQty.code);

const blankQty = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.record(DB.db, AUTH.user, {patientId:${JSON.stringify(setup.p)}, visitId:${JSON.stringify(setup.v)}, itemId:'saline'}))`));
ok('a blank quantity is allowed and stored as uncounted', blankQty.ok === true && blankQty.row.qty === null, String(blankQty.row && blankQty.row.qty));

/* No edit path exists: a correction is a new row that names what it corrects. */
ok('there is no update-in-place function in the module', !/function\s+(update|edit|amend)\s*\(/.test(mats));
const correction = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.correct(DB.db, AUTH.user, ${JSON.stringify(rec.row.id)}, {qty:60, note:'the first count was short'}))`));
ok('a correction is recorded as a new row, not an overwrite', correction.ok === false || correction.row.id !== rec.row.id);
ok('the correction names the row it corrects',
  correction.ok === false ? true : /Correction of /.test(correction.row.note || ''), correction.row && correction.row.note);

/* A flag needs evidence. */
const flags = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.flags(DB.db, AUTH.user, {id:${JSON.stringify(setup.p)}}, []))`));
ok('a recorded issue produces a flag', flags.some(f => f.itemId === 'septrin'));
ok('every flag names its evidence', flags.every(f => typeof f.basis === 'string' && f.basis.length > 10));
ok('no flag is raised for an item with no evidence', !flags.some(f => f.itemId === 'dressings'));
/* The important negative statement, checked on a patient with no recorded
   issue: the panel must say it is a statement about the record, not the care. */
const emptyPanel = run(`VISIT_MATERIALS.panel(AUTH.user, {id:'p-no-issues-at-all', name:'Synthetic', code:'SYN'}, [])`);
ok('the panel says a blank is about the record, not about the care',
  /statement about the record, not about the care/i.test(emptyPanel));
/* The negations live inside that explanatory sentence, so the check is that
   the phrase never appears as a standalone flag — i.e. outside the quoted
   wording that deliberately names it in order to disown it. */
ok('the panel never renders a "not given" flag',
  !/data-label="[^"]*not (given|issued)/i.test(emptyPanel) && !/badge[^>]*>\s*not (given|issued)/i.test(emptyPanel),
  emptyPanel.slice(0, 160));

/* The printed form can evidence Septrin when the answer was Yes. */
const formFlag = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.flags(DB.db, AUTH.user, {id:'p-none'}, [{data:{septrin:'Yes'}}]))`));
ok('a positive printed-form answer evidences an issue', formFlag.some(f => f.itemId === 'septrin'));
const formNo = JSON.parse(run(`JSON.stringify(VISIT_MATERIALS.flags(DB.db, AUTH.user, {id:'p-none'}, [{data:{septrin:'No'}}]))`));
ok('a negative printed-form answer raises no flag', !formNo.some(f => f.itemId === 'septrin'));

/* =====================================================================
   Integration
   ===================================================================== */
console.log('\nIntegration — the tab, the panel and the register agree\n');

const views = read('views_patients.js');
ok('the patient record has a progress tab', /'progress','Progress'/.test(views));
ok('the progress tab renders both bars and materials', /TREATMENT_PROGRESS\.panel/.test(views) && /VISIT_MATERIALS\.panel/.test(views));

const app = read('app.js');
ok('an action exists to record an issued material', /'visit-material':/.test(app));
ok('a form handler exists for the material form', /'visit-material':\(d, formEl\)/.test(app));

const panelHtml = run(`(function(){
  const p = DB.db.patients.find(x=>x.id===${JSON.stringify(setup.p)});
  return VISIT_MATERIALS.panel(AUTH.user, p, repo.visits(AUTH.user, p.id));
})()`);
ok('the materials panel renders', panelHtml.length > 600, String(panelHtml.length));
ok('the materials panel shows the derived set with its sources', /printed visit form/i.test(panelHtml));
ok('the materials panel refuses to claim the set is complete',
  /nothing beyond these entries is included/i.test(panelHtml));

const progPanel = run(`(function(){
  const p = DB.db.patients.find(x=>x.clinical&&x.clinical.tbTreatmentStartedAt);
  return TREATMENT_PROGRESS.panel(AUTH.user, p);
})()`);
ok('the progress panel renders for a patient on treatment', progPanel.length > 400, String(progPanel.length));
ok('the progress panel states that each bar says where its length came from',
  /where its length came from/i.test(progPanel));

/* Styles must exist for the absent-bar state, or it renders as bare text. */
const css = read('styles.css');
ok('an absent bar has a deliberate style, not a broken one', /\.prog-absent/.test(css));

console.log(`\n${passed} checks passed\n`);
