/* Tracker item 6 asks for defined metrics and a benchmark of authorised
   workloads on target devices. This is the part that can be measured here: the
   cost of each scatter from the register that the screens actually pay, against
   a stated ceiling on this machine with the synthetic 4,000-patient estate.

   It is deliberately not a claim about a real device. A Samsung Tab A11+ is
   slower than the machine that runs this, and a real register has real text in
   it. What the budgets catch is the class of fault that made patientFigures
   433 ms while stats took 60 ms: work that quietly recomputes the whole register
   once per row, or once per count, and would be invisible on 40 records.

   Every budget is stated as a ceiling with the measured value printed beside it,
   so a regression reads as a number, not as a slow page nobody reports.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeCtx } = require('./dom.js');

const { run } = makeCtx();
run('DB.load(false)');
run("AUTH.user = (DB.db.users||[]).filter(function(u){ return u && u.username === 'mcm.kisumu'; })[0]");
run('APPX.params = {}');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

/* Median of three, so a single unlucky garbage collection does not decide a
   budget. The first call runs once untimed to warm any lazily-built caches. */
const measure = (label, expr) => {
  try { run(expr); } catch (_e) { /* warm-up errors are reported by the timed call */ }
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const t = process.hrtime.bigint();
    run(expr);
    samples.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  samples.sort((a, b) => a - b);
  return { label, ms: samples[1], samples };
};

/* ---- the register is big enough for the benchmark to mean something ---- */

const size = run(`JSON.stringify({
  patients:(DB.db.patients||[]).length,
  visits:(DB.db.visits||[]).length,
  users:(DB.db.users||[]).length
})`);
const n = JSON.parse(size);
ok(n.patients >= 1000, 'the benchmark runs against a register of real size', size);
ok(n.visits >= 1000, 'and a visit history of real size', size);

/* ---- the budgets ------------------------------------------------------- */

/* Each entry is [label, expression, ceiling ms, why this ceiling]. The ceilings
   are roughly 3x the measured value on this machine: loose enough not to fail on
   a slow CI box, tight enough that an accidental O(n^2) - which on 4,000 rows is
   tens of seconds, not milliseconds - cannot pass. */
const BUDGETS = [
  ['scoped patient list', 'repo.patientList(AUTH.user).length', 600,
    'the register read every screen starts from'],
  ['register statistics', 'repo.stats(AUTH.user)', 400,
    'five counts over the same list'],
  ['Patient Figures report', 'REPORTS.patientFigures(AUTH.user,{}).active.length', 2000,
    'cycles are rebuilt per patient; measured at ~430 ms'],
  ['executive report', 'REPORTS.executive(AUTH.user).counties.length', 900,
    'per-county aggregation'],
  ['data-quality sweep', 'REPORTS.dataQuality(AUTH.user).length', 600,
    'rule sweep over the register'],
  ['attention page', 'renderAttention(AUTH.user).length', 1500,
    'four blocks of tables'],
  ['patient register with a search term', "renderPatients(AUTH.user,'q=Ki').length", 2500,
    'filtered render of the largest screen'],
  ['assistant caseload answer', "AI.answer(AUTH.user,'how many patients do we have').text.length", 3000,
    'the answer a person waits for'],
  ['data-quality page render', 'renderDataQuality(AUTH.user).length', 1500,
    'the rule sweep as a person sees it'],
  ['visit planner render', 'renderVisitPlanner(AUTH.user).length', 1500,
    'route ordering over the register'],
];

const results = BUDGETS.map(([label, expr, ceiling, why]) => {
  const r = measure(label, expr);
  return { ...r, ceiling, why };
});

for (const r of results) {
  ok(r.ms <= r.ceiling,
    `${r.label} stays under ${r.ceiling} ms`,
    `${r.ms.toFixed(1)} ms measured (${r.why})`);
  console.log(`  ${r.label.padEnd(38)} ${r.ms.toFixed(1).padStart(7)} ms  / ${r.ceiling} ms`);
}

/* ---- the same page, for the role that actually has field days ---------- */

/* The planner is a field worker's page. The MCM sees it nearly empty because
   almost none of the 48,785 visits are in their scope, so timing it as the MCM
   measured the shell and missed the sweep - the per-visit lookup that made this
   page 2.6 s only runs for somebody with a field record. This case exists because
   the first version of this suite passed while the page was still slow. */
const fieldWorker = run("(DB.db.users||[]).filter(function(u){ return u && u.username === 'caregiver.ombeyi'; })[0] || null");
ok(fieldWorker && fieldWorker.id, 'a field worker with recorded visits is available');
run("AUTH.user = (DB.db.users||[]).filter(function(u){ return u && u.username === 'caregiver.ombeyi'; })[0]");
const fwDays = run('PLAN6.fieldDays(AUTH.user).length');
ok(fwDays >= 3, 'and their record is long enough for the learner to propose', `${fwDays} field days`);

const fwPlanner = measure('visit planner, field worker', 'renderVisitPlanner(AUTH.user).length');
ok(fwPlanner.ms <= 1500,
  'the planner draws in under 1.5 s for a field worker',
  `${fwPlanner.ms.toFixed(1)} ms with ${fwDays} field days`);
console.log(`  ${'visit planner, field worker'.padEnd(38)} ${fwPlanner.ms.toFixed(1).padStart(7)} ms  / 1500 ms`);

/* ---- the work the planner does, counted rather than timed ------------- */

/* A budget in milliseconds cannot tell a quadratic scan from a slow machine, and
   this fault hid behind exactly that: the per-visit lookup made a field worker's
   planner touch 2,217,386 patient records, and it still finished inside a 1.5 s
   budget on a quiet machine. Counting the reads decides the question on the data
   instead of the clock, so it fails the same way on any hardware.

   A correct sweep touches each patient once to build its index and cheaply per
   stop afterwards. The ceiling allows a generous multiple of the register so that
   ordinary changes do not trip it, while a per-stop scan of the whole register -
   which is what "inside the map" means - cannot possibly pass. */
const reg = run('(DB.db.patients||[]).length');
const counted = JSON.parse(run(`JSON.stringify((function(){
  var u = AUTH.user;
  var real = DB.db.patients, reads = 0;
  DB.db.patients = new Proxy(real, { get: function(t, k){
    if(typeof k === 'string' && /^[0-9]+$/.test(k)) reads++;
    return t[k];
  }});
  var stops = 0;
  try {
    var days = PLAN6.fieldDays(u);
    stops = days.reduce(function(n, d){ return n + d.stops.length; }, 0);
  } finally { DB.db.patients = real; }
  return { reads: reads, stops: stops, register: real.length };
})())`));

ok(counted.stops > 0, 'the counted sweep actually walked field days', `${counted.stops} stops`);
ok(counted.reads <= counted.register * 3,
  'the planner reads the register about once, not once per stop',
  `${counted.reads.toLocaleString()} patient reads for ${counted.stops} stops across ${counted.register} patients ` +
  `(${(counted.reads / counted.stops).toFixed(1)} per stop; a per-stop scan would be ${counted.stops * counted.register})`);
console.log(`  ${'planner patient reads'.padEnd(38)} ${String(counted.reads).padStart(7)}    / ${counted.register * 3} reads`);

/* ---- nothing may be quadratic in the register ------------------------- */

/* A page that costs the same whether it sees 2 patients or 2,000 is doing
   per-row work over the whole register. That is the shape of the fault this
   checks for, and it is detectable without knowing the machine. */
const scaling = run(`(function(){
  var u = AUTH.user;
  var full = (DB.db.patients||[]).slice();
  function timeIt(fn){ var t=Date.now(); fn(); return Date.now()-t; }
  var big = timeIt(function(){ REPORTS.patientFigures(u,{}); });
  /* a register cut to its first 300 records, same scoping */
  DB.db.patients = full.slice(0, 300);
  var small = timeIt(function(){ REPORTS.patientFigures(u,{}); });
  DB.db.patients = full;
  return { big:big, small:small, restored:(DB.db.patients||[]).length===full.length };
})()`);

ok(scaling.restored, 'the register is restored after the scaling probe');
/* A linear report on 4,000 vs 300 records differs by roughly 13x. Allow a wide
   margin but catch a factor that is far larger than the data ratio. */
const ratio = scaling.small > 0 ? scaling.big / scaling.small : 0;
ok(ratio < 30,
  'the report does not grow faster than the register it reads',
  `${scaling.big} ms on ${n.patients} vs ${scaling.small} ms on 300 (ratio ${ratio.toFixed(1)}, data ratio ${(n.patients / 300).toFixed(1)})`);

/* ---- and the whole first paint is bounded ----------------------------- */

/* What a person actually waits for when they open the workspace: load, sign in
   and draw the home screen. Measured end to end because a fast page made of slow
   parts is not fast. */
/* A signed-in home screen, warmed once so the timing is the draw and not the
   one-off setup of the shell. */
run("APPX.screen='app'; APPX.view='home'; APPX.params={}; APPX.navOpen=true; render();");
/* render() writes into the shell rather than returning markup, so the length is
   read back off the element it draws into. */
const firstPaint = (() => {
  run("document.querySelector('#root').innerHTML=''");
  const t = process.hrtime.bigint();
  run('render()');
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  const length = run("document.querySelector('#root').innerHTML.length");
  return { ms, length };
})();
ok(firstPaint.ms <= 5000,
  'drawing the signed-in workspace stays under 5 s',
  `${firstPaint.ms.toFixed(1)} ms`);
ok(firstPaint.length > 1000,
  'and it actually drew a workspace rather than failing quietly',
  `${firstPaint.length} chars`);

console.log(`\n${checks - failed}/${checks} performance checks passed`);
process.exit(failed ? 1 : 0);
