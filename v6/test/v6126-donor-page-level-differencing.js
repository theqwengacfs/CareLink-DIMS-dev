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

/* A count of 42, matched as a number and not as a fragment of one.

   \b42\b is not that test. The printable donor report contains the finance line
   "Paid and reconciled KES 42,186", and a comma is a word boundary, so the plain
   regex reported the register total as published when what it had found was a
   shilling figure. The same false positive, from the same cause, was hit on the
   public portal in the batch before this one: a space is a boundary too, and
   staff names swallowed patient names. Both were found by looking at what
   matched rather than at the check that fired.

   This matches 42 only when it is not part of a longer number, with or without
   thousands separators, and not a percentage or a decimal. */
const countOf = (text, n) => new RegExp(
  `(?<![\\d.,])${n}(?![\\d.,]*\\d)(?![.,]\\d)(?!\\s?%)`
).test(text);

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
  !countOf(screen, 42), 'a bare 42 appeared on the donor screen');

/* THIS ASSERTION HAS BEEN REWRITTEN TWICE, AND BOTH REWRITES ARE KEPT HERE
   because the reasons compound and the second one is not obvious.

   First rewrite - the instrument was wrong. A bare \b42\b is not a test for a
   count of 42. The printable donor report contains the finance line "Paid and
   reconciled KES 42,186", and a comma is a word boundary, so the regex reported
   the register total as published when what it had found was a shilling figure.
   Main fixed this with countOf() below, which matches 42 only when it is not
   part of a longer number, with or without thousands separators, and not a
   percentage or a decimal. That fix is adopted here unchanged; duplicating it
   with a second, weaker stripper would leave two ways to read the same number.

   Second rewrite - the scope was too narrow. "Care plans on file 42" was a
   standalone measure that happened to equal the register total. Printing it
   beside the WITHHELD programme total hands the reader back the exact number the
   document declined to publish, and the area breakdown beside it is then
   recoverable by subtraction. donorStandalone() now refuses any standalone
   figure equal to the register total, and the assertion below asks the question
   of EVERY measure in the document rather than of the row somebody happened to
   notice. A check naming one row cannot see the row added tomorrow.

   The register total is read from the fixture, not written as a literal. It was
   the literal 42 when this test was written; a check tied to a fixture constant
   means something different the moment the fixture changes, and this one spent
   months failing for a reason nobody could name. */
const registerTotal = Number(run('DB.db.patients.length'));
ok('the register total is known and above the reporting floor',
  registerTotal >= 5, 'register total=' + registerTotal);
ok('the printable report publishes no count equal to the register total',
  !countOf(withoutTimestamps(doc), registerTotal),
  'the register total (' + registerTotal + ') appears as a count in the printable donor report');

const standaloneLeaks = (withoutTimestamps(doc)
  .match(new RegExp('[A-Z][A-Za-z ,\\-]{3,60}?\\s+' + registerTotal + '(?![\\d,]*\\d)', 'g')) || [])
  .filter(t => !/Period|Report|Version|page/i.test(t));
ok('no standalone measure hands the register total back',
  standaloneLeaks.length === 0,
  'measure(s) printing the total: ' + standaloneLeaks.slice(0, 3).join(' | '));

/* The check must be able to fail. A negative control stops a future edit from
   quietly turning the two assertions above into tautologies. */
ok('negative control: a count of the register total in a measure is still detected',
  new RegExp('[A-Z][A-Za-z ,\\-]{3,60}?\\s+' + registerTotal + '(?![\\d,]*\\d)')
    .test('Care plans on file ' + registerTotal));
ok('negative control: a shilling figure is not mistaken for a count of people',
  !countOf('Paid and reconciled KES 42,186', 42) && !countOf('KES 142,186', 42));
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
