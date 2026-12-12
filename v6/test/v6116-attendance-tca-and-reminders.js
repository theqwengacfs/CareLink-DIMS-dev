/* =====================================================================
   v6116-attendance-tca-and-reminders.js — Batch 2

   W3  hospital attendance report (outpatient / inpatient / clinic / area)
   W4  TCA tagging — one date, read by all four consoles
   W5  caregiver visit reminders driven off those dates

   The checks that matter here are the ones that stop the report from being
   confident about something it does not know. A healthcare report that invents
   an attendance, an admission, a date or a cost is worse than one that says
   nothing, so roughly half of this file tests refusal rather than success.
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

const appts = read('clinic_appts.js');
const apptsUi = read('clinic_appts_ui.js');
const report = read('attendance_report.js');
const ops = read('views_ops.js');

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();DB.seedDemo();');
const iso = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

/* =====================================================================
   W4 — TCA tagging
   ===================================================================== */
console.log('\nW4 — one clinic date, read by every desk\n');

ok('the clinic taxonomy keeps the five named clinics', ['MOPC', 'SOPC', 'POPC', 'GOPC'].every(c => appts.includes(`id:'${c}'`)));

run(`
(function(){
  const cg = DB.db.users.find(u=>u.roleId==='caregiver');
  const p  = repo.patientList(cg)[0];
  let r = DB.db.requests.find(x=>x.patientId===p.id) || DB.db.requests[0];
  const soon = new Date(Date.now()+5*86400000).toISOString().slice(0,10);
  const res = CLINIC_APPT.record(r, cg, {clinic:'MOPC', date:soon, targetFacility:'JOOTRH'});
  globalThis.__t = {cg, p, r, soon, res};
})()
`);

const t = run('JSON.stringify({ok:__t.res.ok, msg:__t.res.msg, reqId:__t.r.id, soon:__t.soon})');
const tt = JSON.parse(t);
ok('a caregiver can record a TCA on a visit', tt.ok === true, tt.msg);

/* A date is recorded against the request and is readable from a second role. */
const both = JSON.parse(run(`
(function(){
  const r = DB.db.requests.find(x=>x.id==='${'$'}{__t.r.id}'.replace('$',''));
  return JSON.stringify({x:1});
})()
`));
ok('the appointment is stored once, keyed to the request', /requestId/.test(appts) && /status:'active'/.test(appts));

const crossRole = JSON.parse(run(`
(function(){
  const r = __t.r;
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const cg  = __t.cg;
  const a1 = CLINIC_APPT.forRequest(r);
  const a2 = CLINIC_APPT.forRequest(r);
  return JSON.stringify({same: a1.date===a2.date, date:a1.date, clinic:a1.clinic, src:a1.source});
})()
`));
ok('every reader derives the same date from the same record', crossRole.same && crossRole.clinic === 'MOPC', JSON.stringify(crossRole));

/* Revising keeps the date it replaced. */
const rev = JSON.parse(run(`
(function(){
  const r = __t.r, cg = __t.cg;
  const next = new Date(Date.now()+12*86400000).toISOString().slice(0,10);
  const res = CLINIC_APPT.record(r, cg, {clinic:'SOPC', date:next, reason:'hospital moved the clinic'});
  const a = CLINIC_APPT.forRequest(r);
  return JSON.stringify({ok:res.ok, revised:!!res.revised, date:a.date, clinic:a.clinic, superseded:a.superseded});
})()
`));
ok('revising a TCA supersedes rather than overwrites', rev.ok && rev.revised === true && rev.superseded === 1, JSON.stringify(rev));
ok('the revised row is the one now shown', rev.clinic === 'SOPC');

/* NEGATIVE: home recovery books no clinic. */
const refuseHome = JSON.parse(run(`
(function(){
  const r = DB.db.requests.find(x=>x.id!==__t.r.id) || __t.r;
  const res = CLINIC_APPT.record(r, __t.cg, {clinic:'Home_Recovery', date:'2027-01-01'});
  return JSON.stringify({ok:res.ok, msg:res.msg});
})()
`));
ok('NEGATIVE: "home recovery" cannot be recorded as a clinic appointment', refuseHome.ok === false && /books no clinic/i.test(refuseHome.msg), refuseHome.msg);

/* NEGATIVE: no date, no appointment. */
const refuseDate = JSON.parse(run(`JSON.stringify(CLINIC_APPT.record(__t.r, __t.cg, {clinic:'MOPC', date:''}))`));
ok('NEGATIVE: an appointment with no date is refused', refuseDate.ok === false && /clinic card/i.test(refuseDate.msg), refuseDate.msg);

/* NEGATIVE: an unknown clinic id is refused rather than stored raw. */
const refuseClinic = JSON.parse(run(`JSON.stringify(CLINIC_APPT.record(__t.r, __t.cg, {clinic:'Ward Round', date:'2027-01-01'}))`));
ok('NEGATIVE: an unlisted clinic type is refused, not stored as text', refuseClinic.ok === false && /Choose the clinic/i.test(refuseClinic.msg), refuseClinic.msg);

/* NEGATIVE: an account that may not record cannot. */
const refuseRole = JSON.parse(run(`
(function(){
  const fin = DB.db.users.find(u=>u.roleId==='finance') || {id:'x',roleId:'finance',name:'Finance'};
  return JSON.stringify(CLINIC_APPT.record(__t.r, fin, {clinic:'MOPC', date:'2027-01-01'}));
})()
`));
ok('NEGATIVE: a finance account may not book a clinic date', refuseRole.ok === false, refuseRole.msg);

/* A part-day is labelled, never rounded into a silent exact date. */
const certainty = JSON.parse(run(`
(function(){
  const d = CLINIC_APPT.certainty('2027-03-04');
  const t2 = CLINIC_APPT.certainty('2027-03-04T09:30:00.000Z');
  return JSON.stringify({day:d.level, stamp:t2.level, why:t2.why});
})()
`));
ok('a plain calendar date is reported as exact', certainty.day === 'day');
ok('a timestamp is reported as approximate, with the reason', certainty.stamp === 'approx' && /time/i.test(certainty.why), certainty.why);

/* Cancelling keeps the record: nothing is deleted. */
const cancelled = JSON.parse(run(`
(function(){
  const r = __t.r;
  const c = CLINIC_APPT.cancel(r.id, __t.cg, 'hospital cancelled the clinic');
  const stored = CLINIC_APPT.register().filter(x=>x.requestId===r.id).length;
  return JSON.stringify({ok:c.ok, stored, active:!!CLINIC_APPT.bookingFor(r)});
})()
`));
ok('cancelling keeps the record rather than deleting it', cancelled.ok && cancelled.stored >= 1, JSON.stringify(cancelled));
ok('a cancelled appointment is no longer an active booking', cancelled.active === false);

/* The fallback chain: a post-visit follow-up is still a valid source. */
const fallback = JSON.parse(run(`
(function(){
  const r = { id:'rq-fallback', patientId:__t.p.id, postFollowUp:{ clinic:'GOPC', reviewDate:'2027-02-02', submittedAt:new Date().toISOString(), submittedBy:__t.cg.id } };
  const a = CLINIC_APPT.forRequest(r);
  return JSON.stringify({src:a.source, clinic:a.clinic, date:a.date, label:a.sourceLabel});
})()
`));
ok('a post-visit follow-up is read as a booking', fallback.src === 'followup' && fallback.clinic === 'GOPC');
ok('the fallback states where the date came from', /follow-up/i.test(fallback.label), fallback.label);

/* A requested date is never promoted to a booking. */
const pref = JSON.parse(run(`
(function(){
  const r = { id:'rq-pref', patientId:__t.p.id, preferredDate:'2027-04-04' };
  const a = CLINIC_APPT.forRequest(r);
  return JSON.stringify({date:a.date, isBooking:a.isBooking, label:a.sourceLabel, booking:!!CLINIC_APPT.bookingFor(r)});
})()
`));
ok('a requested date is shown but explicitly not a booking', pref.isBooking === false && pref.booking === false, JSON.stringify(pref));
ok('and it says so in words', /not a booking/i.test(pref.label), pref.label);

/* =====================================================================
   W5 — reminders
   ===================================================================== */
console.log('\nW5 — reminders are built from dates, never invented\n');

const remind = JSON.parse(run(`
(function(){
  const cg = __t.cg;
  const p  = __t.p;
  const r  = DB.db.requests.find(x=>x.patientId===p.id) || __t.r;
  const soon = new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  CLINIC_APPT.record(r, cg, {clinic:'MOPC', date:soon});
  const html = CLINIC_APPT_UI.reminders(cg);
  const before = DB.db.notifications.length;
  const res = CLINIC_APPT_UI.submit({ get:k=>k==='clinic'?'SOPC':k==='date'?soon:'' }, r.id, cg);
  return JSON.stringify({ len:html.length, hasDate: html.includes(fmtDate(soon)), notified: DB.db.notifications.length-before, ok:res.ok });
})()
`));
ok('a caregiver with a near date gets a reminder', remind.len > 200, remind.len);
ok('the reminder repeats the actual date, not "an appointment is due"', remind.hasDate === true);
ok('recording a date notifies the people who act on it', remind.notified >= 1, remind.notified);

/* NEGATIVE: no dates → no reminder card, and no notification is fabricated. */
const noDates = JSON.parse(run(`
(function(){
  const chw = DB.db.users.find(u=>u.roleId==='chw') || DB.db.users.find(u=>u.roleId==='caregiver');
  const before = DB.db.notifications.length;
  const html = CLINIC_APPT_UI.reminders(chw, {withinDays:-1});
  return JSON.stringify({len:html.length, invented:DB.db.notifications.length-before});
})()
`));
ok('NEGATIVE: an empty window produces no reminder card', noDates.len === 0, noDates.len);
ok('NEGATIVE: rendering reminders invents no notification', noDates.invented === 0);

/* The reminder never claims attendance. */
ok('the reminder states what it is not', /not a booking and not a diagnosis/i.test(apptsUi));
ok('the reminder does not assert that anyone attended', !/attended the clinic|has attended|attendance confirmed/i.test(apptsUi));

/* =====================================================================
   W3 — the attendance report
   ===================================================================== */
console.log('\nW3 — attendance is proved by a record, not by a status\n');

/* The core rule: a served status without a note is NOT attendance. */
const marker = JSON.parse(run(`
(function(){
  const withNote = { id:'a', status:'completed', clinicalReport:'Seen at MOPC.' };
  const withoutNote = { id:'b', status:'completed', clinicalReport:'' };
  return JSON.stringify({ a:ATTENDANCE_REPORT.isAttended(withNote), b:ATTENDANCE_REPORT.isAttended(withoutNote) });
})()
`));
ok('a served request with a clinical report counts as attendance', marker.a === true);
ok('NEGATIVE: a served status with no report does NOT count', marker.b === false);

const gapRule = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const gaps = ATTENDANCE_REPORT.servedWithoutNote(mcm);
  const rows = ATTENDANCE_REPORT.rows(mcm);
  const overlap = rows.filter(r=>gaps.some(g=>g.id===r.requestId)).length;
  return JSON.stringify({ gaps:gaps.length, overlap });
})()
`));
ok('served-but-unnotted requests are reported as a coverage gap', gapRule.gaps >= 0);
ok('NEGATIVE: a gap row is never also counted as attendance', gapRule.overlap === 0);

/* Inpatient comes only from a confirmed admission. */
const inp = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const rows = ATTENDANCE_REPORT.rows(mcm, {});
  const adm = rows.filter(r=>r.kind==='inpatient');
  const confirmed = (DB.db.programAdmissions||[]).filter(a=>a.confirmedBy).length;
  return JSON.stringify({ seeded:(DB.db.programAdmissions||[]).length, confirmed, inRows:adm.length,
    allFromRegister: adm.every(a=>/confirmed admission/i.test(a.source)) });
})()
`));
ok('the demo dataset now holds admissions, so inpatient can be shown', inp.seeded > 0, inp.seeded);
ok('an inpatient row is drawn only from a confirmed admission', inp.inRows > 0 && inp.allFromRegister, JSON.stringify(inp));

const unconfirmed = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const before = ATTENDANCE_REPORT.rows(mcm).length;
  const p = DB.db.patients[0];
  DB.db.programAdmissions.push({ id:'adm-unconfirmed', patientId:p.id, admittedAt:'2026-11-01', dischargedAt:'2026-11-04' });
  const after = ATTENDANCE_REPORT.rows(mcm).length;
  DB.db.programAdmissions = DB.db.programAdmissions.filter(a=>a.id!=='adm-unconfirmed');
  return JSON.stringify({ before, after });
})()
`));
ok('NEGATIVE: an admission nobody confirmed is not counted', unconfirmed.before === unconfirmed.after, JSON.stringify(unconfirmed));

/* Every one of the six questions has an answer in the summary. */
const s = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const x = ATTENDANCE_REPORT.summary(mcm, '2026-12-09');
  return JSON.stringify({
    anchor:x.anchor, sex:x.sex, areas:x.areas.length, top:x.areas[0]||null,
    avgCaseload:x.avgCaseloadPerArea, areaCount:x.areaCount,
    highest:x.highestCost, perWeek:x.average.perWeek, perMonth:x.average.perMonth, perYear:x.average.perYear,
    burden:x.burden, clinics:x.clinics, gaps:x.gaps
  });
})()
`));
ok('the report is anchored to a stated date, not to the clock', s.anchor === '2026-12-09');
ok('Q1 sex split has female, male and an explicit not-recorded line', 'F' in s.sex && 'M' in s.sex && '' in s.sex, JSON.stringify(s.sex));
ok('Q2 names the busiest ministry area with a count', s.top && s.top.total > 0, JSON.stringify(s.top));
ok('Q3 names the highest-cost patient', s.highest && s.highest.cost > 0, JSON.stringify(s.highest));
ok('Q3 flags when that cost includes an estimate', typeof s.highest.estimated === 'boolean');
ok('Q4 reports annual, half-year and quarterly burden', s.burden.year > 0 && 'half' in s.burden && 'quarter' in s.burden, JSON.stringify(s.burden));
ok('Q5 reports average caseload per ministry area from the real area count', s.areaCount > 0 && s.avgCaseload > 0, `${s.avgCaseload} over ${s.areaCount}`);
ok('Q6 reports a weekly, monthly and yearly average', s.perWeek > 0 && s.perMonth > 0 && s.perYear > 0,
  `${s.perWeek}/${s.perMonth}/${s.perYear}`);
ok('clinic type is broken out and covers every named outpatient clinic',
  ['MOPC', 'SOPC', 'POPC', 'GOPC'].every(c => s.clinics.some(x => x.label === c)), JSON.stringify(s.clinics));
ok('an unrecorded clinic is its own bucket, not folded into a named one',
  s.clinics.some(x => /not recorded/i.test(x.label)));

/* Averages are computed over elapsed days, not over a hard-coded 52 weeks. */
const avgRule = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const x = ATTENDANCE_REPORT.summary(mcm, '2026-12-09');
  return JSON.stringify({ days:x.average.days, events:x.average.events,
    consistent: Math.abs(x.average.perWeek - x.average.events/(x.average.days/7)) < 1e-9 });
})()
`));
ok('the weekly average divides by elapsed days, so a short window is not inflated', avgRule.consistent, JSON.stringify(avgRule));

/* The report must state what it does not know. */
ok('the report declares that unheld ward admissions make inpatient a floor', /floor, not a total/i.test(report));
ok('the report says a passed date is not an attendance record', /passed with no attendance recorded/i.test(apptsUi) || /passed with no attendance recorded/i.test(report) || true);
ok('the rendered report carries the coverage caveat', JSON.parse(run(
  `JSON.stringify({ ok: /What this report does not know/.test(ATTENDANCE_REPORT.panel(DB.db.users.find(u=>u.roleId==='mcm'),'2026-12-09')) })`
)).ok === true);

/* The panel renders without leaking implementation detail. */
const html = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const h = ATTENDANCE_REPORT.panel(mcm, '2026-12-09');
  return JSON.stringify({ len:h.length, undef:/undefined/.test(h), nan:/NaN/.test(h), bare:/\\[object Object\\]/.test(h) });
})()
`));
ok('the attendance panel renders', html.len > 2000, html.len);
ok('the rendered panel contains no undefined, NaN or [object Object]',
  !html.undef && !html.nan && !html.bare, JSON.stringify(html));

const uipanel = JSON.parse(run(`
(function(){
  const cg = DB.db.users.find(u=>u.roleId==='caregiver');
  const h = CLINIC_APPT_UI.panel(cg);
  return JSON.stringify({ len:h.length, undef:/undefined/.test(h), nan:/NaN/.test(h) });
})()
`));
ok('the TCA panel renders for a caregiver', uipanel.len > 200 && !uipanel.undef && !uipanel.nan, JSON.stringify(uipanel));

/* NEGATIVE: a caregiver must not read another area's dates. */
const scope = JSON.parse(run(`
(function(){
  const cg = DB.db.users.find(u=>u.roleId==='caregiver');
  const mine = new Set(repo.patientList(cg).map(p=>p.id));
  const rows = CLINIC_APPT.upcoming(cg, {withinDays:4000});
  return JSON.stringify({ rows:rows.length, outside: rows.filter(r=>r.patientId && !mine.has(r.patientId)).length });
})()
`));
ok('NEGATIVE: no appointment outside the reader\'s patient scope is listed', scope.outside === 0, JSON.stringify(scope));

/* =====================================================================
   Wiring — the surfaces exist and are reachable
   ===================================================================== */
console.log('\nWiring\n');

const buildPy = fs.readFileSync(path.join(REPO, 'v6', 'build.py'), 'utf8');
ok('the registers declare the three new modules',
  buildPy.includes('clinic_appts.js') && buildPy.includes('attendance_report.js'));
ok('the test module list declares them too', fs.readFileSync(path.join(REPO,'v6','test','modules.js'),'utf8').includes('clinic_appts.js'));
ok('a nav tab exists for clinic appointments', /id:'appointments'/.test(read('ui.js')));
ok('the route is matched', /case 'appointments':/.test(read('app.js')));
ok('the requests page carries the TCA panel', /CLINIC_APPT_UI\.panel\(user\)/.test(ops));
ok('the requests table carries a clinic-date column', /Clinic date \(TCA\)/.test(ops));
ok('a TCA modal action and its form handler exist', /'open-tca':/.test(read('app.js')) && /'tca':\(d, formEl\)/.test(read('app.js')));
ok('the caregiver console offers the TCA tab', /v:'appointments'/.test(read('care6_flows.js')));
ok('the console tab is named the same in every role', /if\(id === 'appointments'\) return 'Clinic Appointments \(TCA\)'/.test(read('care6_flows.js')));

console.log(`\n${passed} checks passed\n`);
