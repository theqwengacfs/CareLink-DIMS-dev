/* ============================================================================
   v6122-donor-report-renders.js — the rendered page, not the module contract.

   v6121 proves the gate's arithmetic. This proves the two donor surfaces
   actually route through it: the screen view (`renderDonor` in views_care.js)
   and the printable report (`buildReportDocInner('donor')` in views_ops.js).

   The original defect was in the rendered page, so the assertions here are made
   against rendered HTML: no raw count under the threshold, no total published
   beside a withheld breakdown, and no standing claim of non-identifiability that
   the code has not enforced.
   ============================================================================ */
const { makeCtx } = require('./dom');
const { run } = makeCtx();

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

run('DB.load(); DB.seedDemo();');
const as = u => run(`AUTH.logout(); AUTH.login('${u}','LOMAMO2026')`);

console.log('\nDonor report: the rendered page cannot disclose a small group');

as('director');
ok('the director can open the donor summary', /Donor summary/.test(run('renderDonor(AUTH.user)')));

/* ---- the standing over-claim is gone from both surfaces ---------------- */
const screen = run('renderDonor(AUTH.user)');
const doc = run(`buildReportDocInner('donor', {period:'2026-H2'}, AUTH.user)`);
ok('the screen no longer claims "No patient is identifiable"',
  !/No patient is identifiable/.test(screen));
ok('the printable report no longer claims "No patient is identifiable"',
  !/No patient is identifiable/.test(doc));
ok('the screen states the threshold instead of implying it', /fewer than 5 people/.test(screen));
ok('the report states the threshold instead of implying it', /fewer than 5 people/.test(doc));

/* ---- reach tiles are gated -------------------------------------------- */
ok('the screen reach figures come from the gate', /Every figure is 5 people or more|withheld in full/.test(screen));
ok('the report reach table names the threshold rule', /resting on fewer than 5 people/i.test(doc));

/* ---- a deliberately small scope must disclose nothing ------------------ */
/* Point the director at a county, then shrink the visible register to a few
   people so at least one care state falls under the floor. The gate must then
   withhold the total and the breakdown rather than publish "2 of 3". */
run(`
  (() => {
    const before = DB.db.patients.length;
    /* keep the first three patients only, in whatever area they already sit */
    DB.db.patients = DB.db.patients.slice(0, 3);
    DB.db.patients[0].status = 'active';
    DB.db.patients[1].status = 'discharged';
    DB.db.patients[2].status = 'active';
    window.__donorShrinkBefore = before;
  })()
`);
const tiny = run('renderDonor(AUTH.user)');
const tinyDoc = run(`buildReportDocInner('donor', {period:'2026-H2'}, AUTH.user)`);

ok('with three patients the screen does not print the raw register count',
  !/>3</.test(tiny.replace(/\s/g, '')), 'a bare 3 appeared as a released figure');
ok('with three patients the screen withholds and explains', /withheld|Hidden because/.test(tiny));
ok('with three patients the screen does not print "3 of 3"', !/3 of 3/.test(tiny));
ok('with three patients the printable report withholds the total', /withheld|Hidden because/.test(tinyDoc));
ok('with three patients no care-state KPI shows a number under five',
  !/kpi[\s\S]{0,120}?<div class="v">[1-4]<\/div>/.test(tiny));
ok('with three patients the report prints no cell of one or two',
  !/>\s*[12]\s*</.test(tinyDoc));

/* ---- restore the register and confirm figures return ------------------ */
run(`DB.load(); DB.seedDemo();`);
as('director');
const restored = run('renderDonor(AUTH.user)');
ok('with the full register restored the programme position returns',
  /Verified register|Currently receiving care/.test(restored));
ok('and the gate states what it withheld rather than leaving a blank',
  /withheld|Every figure is 5 people or more/.test(restored));

/* ---- a one-area reader (the original reported case) ------------------- */
run(`
  (() => {
    const area = COUNTIES[0].areas[0].id;
    DB.db.patients.forEach(p => { p.areaId = area; });
  })()
`);
const oneArea = run('renderDonor(AUTH.user)');
ok('a reader scoped to one ministry area is not handed one small cell',
  /withheld in full|withdrawn|Hidden because/.test(oneArea) || !/Reach by ministry area[\s\S]{0,400}?chart-row/.test(oneArea));
ok('and that reader is told why, rather than shown a bare number',
  /withheld|Hidden because/.test(oneArea));

run(`DB.load(); DB.seedDemo();`);

if (process.exitCode) {
  console.error(`\ndonnor report render: FAILED after ${passed} passing checks\n`);
} else {
  console.log(`\ndonnor report render: ${passed} checks passed\n`);
}
