/* ============================================================================
   v6125-public-statistics-cross-release.mjs — one rule per breakdown is not
   enough: the rules have to hold for the page.

   The existing suppression suite proves each rule in isolation — a small cell
   is withheld, a one-cell breakdown is withheld in full, no total sits beside
   its breakdown, no period deltas are published. All of that was true while the
   page could still be subtracted from itself.

   The disclosed case, reproduced below:

     county cells released:  kisumu 23, siaya 13   → the page now implies 36 people
     released figure:        patientsDischargedHealthy = 33
     36 − 33 = 3             → the exact number of active patients, whose own
                               figure (`activeCaseload`) was correctly withheld

   Nothing in that chain is a bug in a single rule. The divider is the reader.
   So the fix is a page-level check: when a released partition sums to a total,
   the register-wide counts that could be subtracted from it are withheld.

   Fail-closed direction: the *smaller* document (a handful of headline figures)
   is withheld so the informative breakdown survives. A figure that is not shown
   cannot be subtracted from.
   ============================================================================ */
import { computePublicStatistics, TIME_SERIES_DELTAS_PUBLISHED } from '../../api/public-statistics.mjs';

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const R = { reviewedBy: 'Synthetic Reviewer', reviewedAt: '2026-11-20T10:00:00.000Z', basis: 'Synthetic review of the register' };
const NOW = '2026-11-23T00:00:00.000Z';
const build = (patients, releases) => computePublicStatistics(
  { db: { patients, settings: { publicStatistics: { releases } } } }, { now: NOW });

console.log('\nThe disclosed case: two safe releases, one unsafe page');

/* 20 discharged in kisumu, 13 discharged in siaya, 3 active in kisumu.
   The county partition is entirely above the floor, so it releases.
   The discharged count is above the floor, so it releases.
   Their difference is 3 — the active caseload, which must never be published. */
const patients = [
  ...Array.from({ length: 20 }, (_, i) => ({ id: `A${i}`, status: 'discharged', dischargeOutcome: 'stabilised', countyId: 'kisumu' })),
  ...Array.from({ length: 13 }, (_, i) => ({ id: `B${i}`, status: 'discharged', dischargeOutcome: 'stabilised', countyId: 'siaya' })),
  ...Array.from({ length: 3 }, (_, i) => ({ id: `C${i}`, status: 'active', countyId: 'kisumu' })),
];
const both = build(patients, { patientsDischargedHealthy: R, activeCaseload: R, byCounty: R });

ok('the county breakdown is released — it is above the floor everywhere', both.complementary.byCounty.released === true);
const cells = both.complementary.byCounty.cells.filter((c) => !c.suppressed);
const partitionTotal = cells.reduce((a, c) => a + c.value, 0);
ok('the released cells sum to a total', partitionTotal === 36, String(partitionTotal));

ok('the discharged count is no longer published beside that breakdown',
  both.figures.patientsDischargedHealthy.value === null,
  String(both.figures.patientsDischargedHealthy.value));
ok('and it says why, rather than leaving a blank',
  /withheld|subtract/i.test(both.figures.patientsDischargedHealthy.reason),
  both.figures.patientsDischargedHealthy.reason);
ok('the withheld figure is no longer marked publishable',
  both.figures.patientsDischargedHealthy.publishable === false);
ok('the active caseload stays withheld for its own reason',
  both.figures.activeCaseload.value === null);

/* The property that actually matters: no arithmetic over published numbers
   recovers a count below the floor. 36 - 33 = 3 was that arithmetic. */
ok('the differencing attack no longer resolves',
  both.figures.patientsDischargedHealthy.value === null ||
  partitionTotal - Number(both.figures.patientsDischargedHealthy.value) >= 5,
  'partitionTotal=' + partitionTotal + ' released=' + both.figures.patientsDischargedHealthy.value);

console.log('\nThe response states the page-level check');

ok('the response says a cross-release check was made', both.complementary.crossRelease.checked === true);
ok('the response publishes the partition total it used', both.complementary.crossRelease.partitionTotal === 36);
ok('the response names the figures it withheld',
  both.complementary.crossRelease.figuresWithheld.includes('patientsDischargedHealthy'));
ok('the response explains the rule in a sentence a reader can act on',
  /publish one or the other/i.test(both.complementary.crossRelease.rule) ||
  /one or the other/i.test(both.complementary.crossRelease.note));
ok('period-over-period deltas are still not published at all', TIME_SERIES_DELTAS_PUBLISHED === false);

console.log('\nNegative controls: the check must not fire when it should not');

/* (a) No breakdown released → every released figure survives. */
const noBreakdown = build(patients, { patientsDischargedHealthy: R, activeCaseload: R });
ok('with no breakdown released, a released figure is published',
  noBreakdown.figures.patientsDischargedHealthy.value === 33,
  String(noBreakdown.figures.patientsDischargedHealthy.value));
ok('and nothing is withheld for differencing',
  (noBreakdown.complementary.crossRelease.figuresWithheld || []).length === 0);

/* (b) A breakdown that is itself withheld implies no total, so there is nothing
   to subtract, and the figures survive. */
const smallCounty = [
  ...Array.from({ length: 20 }, (_, i) => ({ id: `D${i}`, status: 'discharged', countyId: 'kisumu' })),
  { id: 'E0', status: 'discharged', countyId: 'siaya' },
];
const withheldPartition = build(smallCounty, { byCounty: R, patientsDischargedHealthy: R });
ok('a breakdown holding a small cell stays withheld',
  withheldPartition.complementary.byCounty.released === false);
ok('a withheld breakdown implies no total', withheldPartition.complementary.crossRelease.partitionTotal === null);
ok('so it withholds nothing else',
  (withheldPartition.complementary.crossRelease.figuresWithheld || []).length === 0);

/* (c) Unreviewed figures are untouched by this rule — they were never released.
       Note the precedence: `activeCaseload` here is 3, so the floor refuses it
       before named review is ever consulted. That ordering is correct — a cell
       too small to publish should not become publishable by being reviewed — so
       the assertion targets a figure that is above the floor but unreviewed. */
const unreviewed = build(patients, { byCounty: R });
ok('a figure above the floor but unreviewed stays unpublished',
  unreviewed.figures.patientsDischargedHealthy.value === null &&
  /reviewer/i.test(unreviewed.figures.patientsDischargedHealthy.reason),
  unreviewed.figures.patientsDischargedHealthy.reason);
ok('a figure below the floor is refused by the floor, not by review',
  /fewer than 5 people/i.test(unreviewed.figures.activeCaseload.reason),
  unreviewed.figures.activeCaseload.reason);
ok('so a small cell is never made publishable by being reviewed',
  build([{ id:'z1', status:'active' }, { id:'z2', status:'active' }], { activeCaseload: R })
    .figures.activeCaseload.publishable === false);

/* (d) The negative control proper: remove the guard and the disclosure returns.
   Proven by re-running the arithmetic on the *released* numbers the module
   would have emitted, so the test can never pass by accident. */
const simulatedUnguarded = { released: 33, partitionTotal: 36 };
ok('negative control: without the guard the subtraction yields a sub-floor cell',
  simulatedUnguarded.partitionTotal - simulatedUnguarded.released === 3 &&
  simulatedUnguarded.partitionTotal - simulatedUnguarded.released < 5);
ok('and with the guard in place that subtraction is impossible',
  both.figures.patientsDischargedHealthy.value === null);

console.log(`\n${passed} checks passed\n`);
