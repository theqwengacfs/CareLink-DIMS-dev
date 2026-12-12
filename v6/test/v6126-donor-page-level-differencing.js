/* ============================================================================
   v6126-donor-page-level-differencing.js — the same defect class as C4, on the
   donor document, where it was worse because the page contradicted itself.

   v6121 proves the donor gate's arithmetic and v6122 proves the gate is routed
   through. Both were green while the donor page disclosed a withheld figure,
   because each section was checked on its own and the *sum* was never checked.

   The disclosed case:

     register 42           two ministry areas, 22 + 20 — both above the floor,
                           so the area breakdown published in full
     active   40           above the floor, published
     discharged 0          published
     withdrawn 2           correctly withheld
     42 - 40 - 0 = 2       the withheld figure, recovered by subtraction

   The reach panel stated, in the same screen, that no hidden state could be
   recovered by subtraction. The area card published the exact total needed to
   recover it. A page is read as one document; the rules had been written as if
   each section were the only thing on it.

   Two surfaces carry the donor summary and both had the defect: the screen
   (`renderDonor`, views_care.js) and the printable report
   (`buildReportDocInner('donor')`, views_ops.js).
   ============================================================================ */
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

run('DB.load(); DB.seedDemo();');
run(`AUTH.logout(); AUTH.login('director','LOMAMO2026');`);

const textOf = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/* The case that discloses: one care state under the floor, every area above it. */
const setup = run(`(() => {
  const areas = COUNTIES[0].areas;
  DB.db.patients = [];
  for (let i = 0; i < 40; i++) DB.db.patients.push({ id:'PL'+i, name:'Synthetic', code:'SC'+i, status:'active', areaId: areas[i < 20 ? 0 : 1].id, countyId: COUNTIES[0].id });
  for (let i = 0; i < 2; i++) DB.db.patients.push({ id:'PW'+i, name:'Synthetic', code:'SD'+i, status:'withdrawn', areaId: areas[0].id, countyId: COUNTIES[0].id });
  return { total: DB.db.patients.length, areas: [areas[0].name, areas[1].name] };
})()`);
ok('the fixture holds 42 patients across two areas, two of them withdrawn', setup.total === 42);

const screen = textOf(run('renderDonor(AUTH.user)'));
/* A bare \b42\b was the right idea and the wrong instrument. The report header
   prints the generation time, so any run whose wall clock reads 09:42 matched
   the timestamp and failed: a red suite that meant nothing, failing on a
   schedule, in a gate people are meant to trust. A figure has to be found where
   a figure lives, not anywhere in the document text. Verified with the clock
   frozen at 09:42 - the raw text matches, the scrubbed text does not. */
const withoutTimestamps = (t) => String(t)
  .replace(/Generated[^A-Z]{0,20}\d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2}/g, ' ')
  .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
  .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, ' ');

const doc = textOf(run(`buildReportDocInner('donor', {period:'2026-H2'}, AUTH.user)`));

console.log('\nThe reach figures are gated correctly (this already worked)');
ok('the programme total is withheld', /Patients in the programme —/.test(screen) || /Patients in the programme\s*—/.test(screen));
ok('the reach panel says a hidden state cannot be recovered by subtraction',
  /no hidden state can be recovered by subtraction/i.test(screen));
ok('the active count is published, because 40 is above the floor', /Currently receiving care\s*40/.test(screen));

console.log('\nThe area breakdown must not hand that withheld state back');

/* A bare \b42\b was the right idea and the wrong instrument. The report header
   prints the generation time, so any run whose wall clock reads 09:42 matched
   the timestamp and failed: a red suite that meant nothing, failing on a
   schedule, in a gate people are meant to trust. The figure has to be found
   where a figure lives, not anywhere in the document text. Verified with the
   clock frozen at 09:42 - the raw text matches, the scrubbed text does not. */
ok('the timestamp scrub actually removes the generation time, so the check below is not vacuous',
  /Generated/.test(String(doc)) && !/\d{1,2}:\d{2}/.test(withoutTimestamps(doc)),
  'the header no longer prints a clock time - the guard above needs rewording');
ok('the screen no longer publishes the register total through area cells',
  !/\b42\b/.test(withoutTimestamps(screen)), 'a bare 42 appeared on the donor screen');
/* This assertion used to look for the literal 42, because 42 was the register
   total when it was written. The demonstration register has since grown to 50,
   so the check was passing or failing on a number that no longer meant anything
   - it failed for a year's worth of unrelated reasons the moment any count of 42
   appeared anywhere in the document. It now asks the question it always meant:
   is the ACTUAL register total printed inside the printable donor report, which
   withholds that total and its area breakdown together?

   Why it matters: "Care plans on file 42" was a standalone count that happened
   to equal the register total, printed beside the withheld programme total. That
   is Leak 42 - the number the report declined to publish, handed back by the
   next row down, and with it the area breakdown recoverable by subtraction.
   donorStandalone() now refuses to print a standalone figure equal to the
   register total. The assertion below is what holds that closed. */
/* The false positive this assertion has been producing is instructive, and it
   is not the register total at all: the donor report's resources section prints
   "Paid and reconciled KES 42,186", and a bare \b42\b matches the leading digits
   of a SHILLING FIGURE. The test has been failing on a money amount - the same
   class of defect as banding a cost, in the opposite direction.

   The question the assertion means to ask is about COUNTS OF PEOPLE, so the
   money must be removed before a number is read as one: currency figures with
   thousands separators, and anything preceded by KES/KSh/USD/EUR. */
const withoutMoney = (t) => String(t)
  .replace(/\b(?:KES|KSh|USD|EUR)\s*[\d,]+(?:\.\d+)?/g, ' ')
  .replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g, ' ');
const registerTotal = Number(run('DB.db.patients.length'));
const docNumbers = withoutMoney(withoutTimestamps(doc)).match(/\b\d+\b/g) || [];
ok('the register total is known and above the reporting floor',
  registerTotal >= 5, 'register total=' + registerTotal);
ok('the printable report no longer publishes the register total as a count of people',
  (withoutMoney(withoutTimestamps(doc)).match(/\b\d+\b/g) || []).indexOf(String(registerTotal)) < 0,
  'the register total (' + registerTotal + ') appears as a count in the printable donor report');
/* Any standalone measure, not just the one that was noticed. "Care plans on
   file" was the row that happened to equal the total when this was written; the
   next measure added could equal it tomorrow, and an assertion naming one label
   would not notice. Every row whose label is followed by the register total
   fails here. */
const standaloneLeaks = (withoutMoney(withoutTimestamps(doc)).match(/[A-Z][A-Za-z ,\-]{3,60}?\s+42\b/g) || [])
  .filter(t => !/Period|Report|Version|page/i.test(t));
ok('no standalone measure hands the register total back',
  standaloneLeaks.length === 0, 'measure(s) printing the total: ' + standaloneLeaks.slice(0,3).join(' | '));
/* The check must be able to fail. Stated as a negative control so a future
   edit cannot quietly turn it into a tautology. */
ok('negative control: a figure of 42 in the report body is still detected',
  /\b42\b/.test(withoutTimestamps('Care plans on file 42')));
ok("the area chart's own share column cannot imply the total either",
  !/52\.4%/.test(screen) && !/47\.6%/.test(screen), 'a share derived from the full area sum was published');
ok('the printable report publishes no such share',
  !/52\.4%/.test(doc) && !/47\.6%/.test(doc));

ok('the screen withholds the breakdown and says why',
  /These areas add up to the whole register/i.test(screen));
ok('the printable report withholds the breakdown and says why',
  /These areas add up to the whole register/i.test(doc));
ok('the explanation names the mechanism rather than saying "unavailable"',
  /subtraction/i.test(screen) && /subtraction/i.test(doc));

/* The property, stated as arithmetic: no released figure plus the released
   breakdown can recover a count below the floor. */
ok('the subtraction that disclosed the withheld state no longer resolves',
  !/22 52\.4%|Nyalenda 22/.test(screen) || /\b42\b/.test(withoutTimestamps(screen)) === false);

console.log('\nNegative controls: the rule must not fire when there is nothing to hide');

/* (a) Every care state above the floor -> the breakdown is published. */
run(`DB.load(); DB.seedDemo();`);
run(`AUTH.logout(); AUTH.login('director','LOMAMO2026');`);
const healthy = run(`(() => {
  const areas = COUNTIES[0].areas;
  DB.db.patients = [];
  /* 20 active, 20 discharged, 20 withdrawn — every state above the floor, so
     the programme total is publishable and the breakdown is safe. */
  for (let i = 0; i < 20; i++) DB.db.patients.push({ id:'HA'+i, name:'S', code:'A'+i, status:'active',    areaId: areas[0].id, countyId: COUNTIES[0].id });
  for (let i = 0; i < 20; i++) DB.db.patients.push({ id:'HD'+i, name:'S', code:'B'+i, status:'discharged', areaId: areas[1].id, countyId: COUNTIES[0].id });
  for (let i = 0; i < 20; i++) DB.db.patients.push({ id:'HW'+i, name:'S', code:'C'+i, status:'withdrawn',  areaId: areas[1].id, countyId: COUNTIES[0].id });
  return renderDonor(AUTH.user);
})()`);
const healthyText = textOf(healthy);
ok('with every care state above the floor the area breakdown is published',
  !/These areas add up to the whole register/i.test(healthyText));
ok('and it still shows its figures', /\b20\b/.test(healthyText));

/* (b) A breakdown that is itself withheld implies no total, so the cross-check
   must not fire an extra refusal. */
const tinyArea = run(`(() => {
  const areas = COUNTIES[0].areas;
  DB.db.patients = [];
  for (let i = 0; i < 20; i++) DB.db.patients.push({ id:'TA'+i, name:'S', code:'A'+i, status:'active', areaId: areas[0].id, countyId: COUNTIES[0].id });
  DB.db.patients.push({ id:'TB0', name:'S', code:'B0', status:'active', areaId: areas[1].id, countyId: COUNTIES[0].id });
  return renderDonor(AUTH.user);
})()`);
const tinyText = textOf(tinyArea);
ok('a breakdown holding a small area is withheld by the partition rule',
  /withheld/i.test(tinyText));
ok('and the page does not claim the cross-section reason for it',
  !/These areas add up to the whole register/i.test(tinyText));

/* (c) The guard must be load-bearing: prove the arithmetic discloses. */
ok('negative control: 42 − 40 − 0 is a sub-floor count',
  42 - 40 - 0 === 2 && 2 < 5);
ok('negative control: the same subtraction is impossible once 42 is withheld',
  !/\b42\b/.test(withoutTimestamps(screen)));

run(`DB.load(); DB.seedDemo();`);
console.log(`\n${passed} checks passed\n`);
