/* ============================================================================
   v6121-donor-gate.js — the donor report may not say more than the code does.

   The defect this closes was not a missing feature. The donor summary stated
   "No patient is identifiable in this document" while publishing raw counts,
   and a reader scoped to one ministry area received a single small cell that
   described a small, identifiable community.

   So the checks below are mostly about what must NOT appear: a number under the
   threshold, a total beside a withdrawn breakdown, support quantities attributed
   to too few people, and a classification claiming approval the gate did not
   give. A planted-disclosure control proves the assertions can fail.
   ============================================================================ */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src');
const gateSrc = fs.readFileSync(path.join(SRC, 'donor_gate.js'), 'utf8');
const viewsSrc = fs.readFileSync(path.join(SRC, 'views_ops.js'), 'utf8');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

/* The gate is plain script (no exports), so it is evaluated once and its
   functions are read back out of the context — the same way the bundle uses it. */
const ctx = {};
vm.createContext(ctx);
vm.runInContext(gateSrc, ctx);

const { donorSuppress, donorPartition, donorReach, donorStandalone, donorSupportPublishable, donorClassification } = ctx;

console.log('\nDonor gate: small-cell suppression and differencing resistance');

/* ---- primary suppression ------------------------------------------------ */
const four = donorSuppress(4);
ok('a cell of 4 people is withheld', four.suppressed === true && four.value === null);
ok('and it says why, naming the threshold', /fewer than 5 people/.test(four.reason));
ok('a cell of exactly 5 is published', donorSuppress(5).suppressed === false && donorSuppress(5).value === 5);
ok('a cell of 286 is published', donorSuppress(286).value === 286);
ok('zero is published as zero, because nobody is disclosed', donorSuppress(0).suppressed === false && donorSuppress(0).value === 0);
ok('a figure that cannot be counted is withheld, not shown as zero',
  donorSuppress(NaN).suppressed === true && donorSuppress(NaN).value === null);
ok('a negative figure is withheld', donorSuppress(-3).suppressed === true);

/* ---- complementary suppression ----------------------------------------- */
const oneSmall = donorPartition([
  { label: 'Ministry Area One', value: 286 },
  { label: 'Ministry Area Two', value: 3 },
]);
ok('a breakdown containing a small cell is withdrawn in full',
  oneSmall.withdrawn === true && oneSmall.cells.every(c => c.suppressed === true));
ok('and the total beside it is not publishable', oneSmall.totalPublishable === false);
ok('the visible cell is withheld with a subtraction explanation',
  /subtraction/.test(oneSmall.cells.find(c => c.label === 'Ministry Area One').reason));
ok('the withheld breakdown explains itself', /withheld in full/.test(oneSmall.note));

const twoSmall = donorPartition([
  { label: 'A', value: 7 }, { label: 'B', value: 3 }, { label: 'C', value: 4 },
]);
ok('two hidden cells do not force withdrawal', twoSmall.withdrawn === false);
ok('but the total is still not published beside a hidden cell', twoSmall.totalPublishable === false);
ok('the published cell keeps its value', twoSmall.cells.find(c => c.label === 'A').value === 7);

const allBig = donorPartition([{ label: 'A', value: 40 }, { label: 'B', value: 60 }]);
ok('a fully published breakdown allows its total', allBig.totalPublishable === true && allBig.withdrawn === false);

/* ---- the five reach figures are one partition --------------------------- */
const smallScope = donorReach({ total: 286, active: 284, discharged: 1, withdrawn: 1 });
ok('a scope with one patient discharged does not publish the discharge figure',
  smallScope.cells.find(c => c.key === 'discharged').suppressed === true);
ok('and the programme total is withheld with it', smallScope.totalPublishable === false);
ok('but a state that is countable is still published, because the total is not',
  smallScope.cells.find(c => c.key === 'active').value === 284 &&
  smallScope.cells.find(c => c.key === 'active').suppressed === false);

const bigScope = donorReach({ total: 286, active: 200, discharged: 80, withdrawn: 6 });
ok('a scope with every state above the threshold publishes the total',
  bigScope.totalPublishable === true && bigScope.total === 286);
ok('and each state keeps its own value',
  bigScope.cells.find(c => c.key === 'discharged').value === 80);

const unaccounted = donorReach({ total: 500, active: 200, discharged: 80, withdrawn: 6 });
/* Regression: an array (or any non-count) must not be coerced into a number.
   Number([]) is 0 and Number([x]) is NaN; both silently misreported figures. */
const coerced = donorReach({ total: 10, active: [1,2,3], discharged: 2, withdrawn: 1 });
ok('an array passed where a count belongs is withheld, not coerced',
  coerced.cells.find(c => c.key === 'active').suppressed === true);
const uncounted = donorReach({ total: 286, active: 200, discharged: 80, withdrawn: 6 });
ok('a fully countable, fully accounted register publishes its total', uncounted.totalPublishable === true);
const smallDemo = donorReach({ total: 50, active: 40, discharged: 8, withdrawn: 2 });
ok('a small state hides only itself and the total, not the whole programme position',
  smallDemo.cells.find(c => c.key === 'active').value === 40 &&
  smallDemo.cells.find(c => c.key === 'discharged').value === 8 &&
  smallDemo.totalPublishable === false);
const unrecorded = donorReach({ total: 286, active: 200, discharged: 80 });
ok('a state the register does not record is withheld as uncountable',
  unrecorded.cells.find(c => c.key === 'withdrawn').suppressed === true &&
  /could not be counted/.test(unrecorded.cells.find(c => c.key === 'withdrawn').reason));
ok('a total the states do not account for is withheld, not asserted',
  unaccounted.totalPublishable === false);
ok('and the reason says the status is unrecorded', /not recorded/.test(unaccounted.totalReason));

/* ---- support quantities ------------------------------------------------- */
ok('support quantities are withheld when too few people received them',
  donorSupportPublishable(2).publishable === false);
ok('support quantities are published when at least five people received them',
  donorSupportPublishable(5).publishable === true);
ok('a suppressed support block gives a reason that names no one',
  /identifying them/.test(donorSupportPublishable(2).reason));

/* ---- classification tells the truth ------------------------------------ */
ok('a withholding document is not labelled plainly approved',
  donorClassification(true) === 'Donor-facing (small-group figures withheld)');
ok('the classification is derived, never hard-coded by the view',
  !/classification:'Donor-facing \(approved\)'/.test(viewsSrc));

/* ---- the view actually uses the gate ----------------------------------- */
ok('the donor view calls the reach gate with explicit counts', /donorReach\(\{ total:f\.patients\.length/.test(viewsSrc));
ok('the ministry-area breakdown goes through the gate', /donorPartition\(areaCells\)/.test(viewsSrc));
ok('the support block goes through the gate', /donorSupportPublishable\(recipients\)/.test(viewsSrc));
ok('the claim of non-identifiability was replaced by what the code does',
  !/No patient is identifiable in this document/.test(viewsSrc) &&
  /withheld in full so that no hidden figure can be recovered/.test(viewsSrc));
ok('the page states the threshold rather than implying one', /DONOR_FLOOR/.test(viewsSrc));

/* ---- the gate is registered in both builders --------------------------- */
for (const [label, file, needle] of [
  ['sync-lovable', path.join(__dirname, '..', '..', 'tools', 'sync-lovable.mjs'), "'donor_gate.js'"],
  ['v6/build.py', path.join(__dirname, '..', '..', 'v6', 'build.py'), '"donor_gate.js"'],
]) {
  ok(`${label} ships the gate in the bundle`, fs.readFileSync(file, 'utf8').includes(needle));
}

/* ---- negative control: a planted disclosure must be caught -------------- */
/* Re-evaluate a tampered copy that publishes the small cell anyway and confirm
   the assertions above would fail against it. This proves the checks are real. */
const tampered = gateSrc.replace(
  'if(n > 0 && n < floor){',
  'if(false && n > 0 && n < floor){'
);
const tctx = {}; vm.createContext(tctx); vm.runInContext(tampered, tctx);
const leak = tctx.donorSuppress(3);
ok('negative control: a gate that stops suppressing is detected',
  leak.suppressed === false && leak.value === 3,
  'the control failed to reproduce the leak, so the assertions above prove nothing');

if (process.exitCode) {
  console.error(`\ndonnor gate: FAILED after ${passed} passing checks\n`);
} else {
  console.log(`\ndonnor gate: ${passed} checks passed\n`);
}
