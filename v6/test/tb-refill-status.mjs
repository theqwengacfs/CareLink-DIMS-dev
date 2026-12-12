/* A TB course must not be interrupted, and the screen that decides who needs
   the next course is the one that keeps it that way.

   The band was wrong in the middle. A ten-day cover given nine days ago still
   had a day left — daysToExhaust was 0 — but the refill was reported as
   'overdue', with copy saying "the cover ran out on <a date still to come>".
   daysToExhaust is not rendered anywhere in the interface, so the status word
   was the only signal a person had. Keeping an accurate stock count meant a
   patient reading as needing tablets they still held, and the patient who had
   genuinely run out read exactly the same. On a course that must not be
   interrupted that is the worse way round to be wrong: the board becomes noise,
   and the row that matters stops standing out.

   Dispense dates are anchored to the Kenyan day (todayISO), not to wall-clock
   offsets, because the UTC day lags EAT by three hours and an N-days-ago
   fixture would silently straddle midnight and test the wrong band.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeCtx } = require('./dom.js');

const { run } = makeCtx();
run('DB.load(false)');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

/* ---- the protocol these boundaries belong to ---------------------------- */

const window = run('JSON.stringify(TB_PROTOCOL.refillWindow)');
ok(window === '[9,10]', 'the refill window is day 9 to day 10', window);
ok(run('TB_PROTOCOL.graceDays') === 3, 'the grace period is three days',
  String(run('TB_PROTOCOL.graceDays')));
ok(run(`(TB_PROTOCOL.supplies.filter(function(s){return s.id==='PYR10';})[0]||{}).days`) === 10,
  'a PYR10 course covers ten days');

run(`globalThis.__addDays = function(iso, n){
  return new Date(new Date(iso+'T00:00:00Z').getTime() + n*86400000).toISOString().slice(0,10);
};`);

const today = run('dateOnly(todayISO())');

/* ---- helper: run nextDue against a course given N days ago --------------- */

run(`globalThis.__nextDueFor = function(givenDaysAgo){
  var p = (DB.db.patients||[])[0];
  var given = __addDays(dateOnly(todayISO()), -givenDaysAgo);
  DB.db.tbDispenses = [{ id:'probe', patientId:p.id, dispensedAt:given,
                         coverDays:10, unitId:'PYR10' }];
  var nd = TBCARE.nextDue(p.id);
  return { given:given, status:nd.status, daysToExhaust:nd.daysToExhaust,
           due:nd.due, dueEnd:nd.dueEnd, exhaust:nd.exhaust,
           reason:String(nd.reason||'') };
};`);

/* ---- the seven boundary cases -------------------------------------------
   Window opens on day 9 and closes on day 10 of the course; cover runs to day
   11 (exhaust). Every row below is a different thing to say to a person.     */

const cases = [
  [0,  'covered',  'the day of dispensing is covered'],
  [7,  'covered',  'the day before the window opens is still covered'],
  [8,  'due-now',  'first day of the window, two days of cover left'],
  [9,  'due-now',  'last day of the window, one day of cover left'],
  [10, 'due-now',  "window closed today but the patient's dose for today remains"],
  [11, 'overdue',  'the cover ran out yesterday'],
  [13, 'overdue',  'the last day of the grace period'],
  [14, 'missed',   'the grace days are over'],
];

const rows = cases.map(([age]) => ({ age, ...run(`__nextDueFor(${age})`) }));

for (const [age, expected, why] of cases) {
  const row = rows.find((r) => r.age === age);
  ok(row && row.status === expected,
    `given ${age} day(s) ago: ${why}`,
    `got ${row && row.status}, cover to ${row && row.exhaust}`);
}

/* ---- the status word must agree with the arithmetic behind it -----------
   'overdue' and 'missed' both claim the cover has run out. If daysToExhaust is
   still zero or positive the claim is false, and since daysToExhaust is not
   shown anywhere this comparison is the only place the two are held together. */

const contradiction = rows.filter(
  (r) => (r.status === 'overdue' || r.status === 'missed') && r.daysToExhaust >= 0);
ok(contradiction.length === 0,
  'nothing is called overdue or missed while the patient still has cover',
  contradiction.map((r) => `${r.age}d ${r.status} with ${r.daysToExhaust} day(s) left`).join('; '));

const tooEarly = rows.filter((r) => r.status === 'covered' && r.age >= 8);
ok(tooEarly.length === 0,
  'a course inside or past the window is never called covered',
  tooEarly.map((r) => `${r.age}d`).join(', '));

/* ---- and the sentence must agree with the status ----------------------- */

/* Claiming the cover "ran out" on a date that has not arrived was the original
   fault. Nothing may assert a run-out date later than the Kenyan day. */
const futureRunOut = rows.filter((r) => {
  if (!/ran out|ended/.test(r.reason)) return false;
  const m = r.reason.match(/(\d{4}-\d{2}-\d{2})/);
  return !!m && m[1] > today;
});
ok(futureRunOut.length === 0,
  'no panel dates the cover running out in the future',
  futureRunOut.map((r) => `${r.age}d: ${r.reason.slice(0, 64)}`).join('; '));

/* While the window is open and cover remains, the copy must say so. */
const silentWhileCovered = rows.filter(
  (r) => r.status === 'due-now' && r.daysToExhaust >= 0
    && !/cover/i.test(r.reason));
ok(silentWhileCovered.length === 0,
  'an open window with cover left is described in terms of the cover it still has',
  silentWhileCovered.map((r) => `${r.age}d: ${r.reason.slice(0, 64)}`).join('; '));

/* Every row must carry a reason at all — a bare status is not an instruction. */
const silent = rows.filter((r) => String(r.reason).trim().length < 20);
ok(silent.length === 0, 'every state explains itself',
  silent.map((r) => `${r.age}d: "${r.reason}"`).join('; '));

/* ---- never dispensed is its own state ---------------------------------- */

/* "No course has ever been recorded" is not "a refill is overdue", and a course
   never started must not read as one that ran out. */
const never = run(`(function(){
  var p = (DB.db.patients||[])[0];
  DB.db.tbDispenses = [];
  var nd = TBCARE.nextDue(p.id);
  return { status:nd.status, due:nd.due, reason:String(nd.reason||'') };
})()`);

ok(never.status === 'never-dispensed',
  'a patient with no recorded course reads as never dispensed', never.status);
ok(/^\d{4}-\d{2}-\d{2}$/.test(String(never.due)),
  'and is given a due date rather than nothing', String(never.due));

console.log(`\n${checks - failed}/${checks} TB refill status checks passed`);
process.exit(failed ? 1 : 0);
