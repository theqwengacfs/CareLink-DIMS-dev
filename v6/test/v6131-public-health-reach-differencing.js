/* ============================================================================
   v6131-public-health-reach-differencing.js — the page must not be subtractable
   from itself.

   The screen is LOMAMO Public Health — Internal Review. It shows three
   condition categories, each independently suppressed below five patients, and
   it carried a warning that suppression "does not guarantee confidentiality".

   That warning was true and useless. The categories are not a partition (a
   patient may hold TB and malaria), but the *number of patients in scope* is a
   figure a reader can subtract from. A lead-scoped clinician with 40 patients
   and categories of 12 and 13 learns that at least 15 carry neither condition —
   a figure nobody released, produced by two correctly suppressed cells.

   This is the same defect the donor report and the public-statistics page were
   each fixed for. This surface had the warning but not the rule, so it is fixed
   the same way: the reach total is withheld when two or more categories are
   shown as a number.

   Deliberately NOT over-suppressed: one numeric category beside bands and zeros
   discloses nothing, because a band cannot be subtracted from. The suite pins
   both directions so a later "tighten the privacy rules" change cannot silently
   turn the review screen into an empty page.
   ========================================================================== */
const path = require('node:path');
const { makeCtx } = require('./dom');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');
run(`AUTH.logout(); AUTH.login('mcm.kisumu','LOMAMO2026');`);

/* Build a register of 60 scoped patients and give `counts` patients a condition,
   so each case is stated in the test rather than inherited from seed data. */
function seed(tb, malaria, diarrhoea) {
  run(`(function(){
    DB.db.patientConditions = [];
    const __pts = (DB.db.patients || []).slice(0, 60);
    __pts.forEach((p, i) => {
      if (i < ${tb}) DB.db.patientConditions.push({ id: 'g-tb-' + i, patientId: p.id, key: 'tb' });
      else if (i < ${tb} + ${malaria}) DB.db.patientConditions.push({ id: 'g-ma-' + i, patientId: p.id, key: 'malaria' });
      else if (i < ${tb} + ${malaria} + ${diarrhoea}) DB.db.patientConditions.push({ id: 'g-di-' + i, patientId: p.id, key: 'diarrhoea' });
    });
  })();`);
  return JSON.parse(run('JSON.stringify(COND.surveillanceSnapshot(AUTH.user))'));
}

console.log('\nThe snapshot reports whether it withheld the reach figure\n');

let s = seed(12, 15, 13);
ok('the snapshot carries a differencing record', s.differencing && s.differencing.checked === true);
ok('three numeric categories are counted', s.differencing.numericCategories === 3, String(s.differencing.numericCategories));
ok('the reach figure is withheld beside three published categories', s.reach.publishable === false);
ok('the withheld reach carries no hidden value',
  s.reach.value === null, JSON.stringify(s.reach.value));
ok('the reason names the recovery-by-arithmetic as the danger', /calculate how many/i.test(s.reach.reason), s.reach.reason);
ok('the reason says the register size can be released separately with a basis',
  /stated basis|separately/i.test(s.reach.reason));

console.log('\nThe page states the withholding rather than leaving it to inference\n');

const page = (snap) => run('renderPublicHealthReview(AUTH.user)').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
let html = page(s);
ok('the rendered page names the figure as withheld', /Patients in scope: withheld/.test(html), html.slice(0, 120));
ok('the rendered page no longer claims only that suppression is imperfect alone',
  /cannot be subtracted to reveal/i.test(html));
ok('the page keeps its statutory-report warning', /Not a statutory report/.test(html));
ok('the page keeps the network-verification caveat', /not verified net distribution/.test(html));

console.log('\nTwo categories are enough to subtract, so two is enough to withhold\n');

s = seed(12, 15, 0);
ok('two numeric categories are counted', s.differencing.numericCategories === 2);
ok('the reach figure is withheld beside two published categories', s.reach.publishable === false);
ok('the withheld reach is null', s.reach.value === null);

console.log('\nOne category discloses nothing extra, so the total survives\n');

s = seed(0, 12, 0);
ok('one numeric category is counted', s.differencing.numericCategories === 1, String(s.differencing.numericCategories));
ok('the reach figure is published beside a single numeric category', s.reach.publishable === true);
ok('the published reach is the scoped patient count', Number(s.reach.value) > 0, String(s.reach.value));
html = page(s);
ok('the page shows the number rather than the word withheld', /Patients in scope: \d+/.test(html));

s = seed(0, 3, 0);
ok('a register with no numeric category publishes the reach figure', s.reach.publishable === true);
ok('the small category is still a band, not a number',
  s.rows.find((r) => r.key === 'malaria').display === 'Fewer than 5');

console.log('\nRestricted and zero categories cannot be subtracted from\n');

/* A restricted category carries no number and no band: nothing to subtract. */
run(`AUTH.user.permOverrides = { deny: ['condition.sensitive'] };`);
s = seed(12, 0, 0);
ok('a restricted category is not counted as numeric', s.differencing.numericCategories === 0, String(s.differencing.numericCategories));
ok('restricted TB still displays as Restricted', s.rows.find((r) => r.key === 'tb').display === 'Restricted');
ok('the reach figure survives when the only real category is restricted', s.reach.publishable === true);
run(`AUTH.user.permOverrides = null;`);

console.log('\nThe reach figure never becomes a second way to read a small group\n');

s = seed(0, 2, 0);
ok('with a single suppressed category, the number of patients in scope is published',
  s.reach.publishable === true,
  'a band cannot be subtracted from, so the register size discloses nothing about the group of two');
ok('but the category itself is still a band', s.rows.find((r) => r.key === 'malaria').display === 'Fewer than 5');

console.log('\nAuthority still gates the whole screen\n');

run(`AUTH.user = { id: 'probe-caregiver', roleId: 'caregiver', countyId: 'kisumu', areaIds: ['ombeyi'], status: 'active' };`);
ok('a caregiver gets no snapshot at all', run('COND.surveillanceSnapshot(AUTH.user).allowed') === false);
ok('and therefore no reach figure', run('JSON.stringify(COND.surveillanceSnapshot(AUTH.user))').indexOf('reach') === -1);

run(`AUTH.logout(); AUTH.login('mcm.kisumu','LOMAMO2026');`);
ok('restoring the clinical account still yields a permitted snapshot',
  run('COND.surveillanceSnapshot(AUTH.user).allowed') === true);

console.log('\nThe condition summary report applies the same rule\n');

/* COND.aggregate backs the printable condition summary. It returned the count of
   patients in scope beside its numeric category rows, which is the identical
   subtrahend: 40 in scope minus two published categories leaves how many carry
   neither, and that number was never released. */
run(`AUTH.logout(); AUTH.login('mcm.kisumu','LOMAMO2026');`);
s = seed(12, 15, 13);
const agg = JSON.parse(run('JSON.stringify(COND.aggregate(AUTH.user))'));
ok('the aggregate says whether its total may be published', typeof agg.totalPublishable === 'boolean');
ok('many numeric categories withhold the scoped total', agg.total === null, String(agg.total));
ok('the withheld total comes with a reason', /disclose how many/i.test(agg.totalReason), agg.totalReason);

s = seed(0, 12, 0);
const aggOne = JSON.parse(run('JSON.stringify(COND.aggregate(AUTH.user))'));
ok('a single numeric category keeps the total', aggOne.totalPublishable === true && aggOne.total > 0,
  JSON.stringify({ total: aggOne.total, publishable: aggOne.totalPublishable }));

/* The printable summary must not render a withheld total as a number at all. */
const summary = run(`buildReportDocInner('condition_summary',{countyId:'kisumu'},AUTH.user)`);
ok('the printable condition summary builds', typeof summary === 'string' && summary.length > 200);
ok('the printable condition summary never prints a withheld total as zero',
  !/Patients in scope[^<]*<b>0<\/b>/.test(summary));
ok('the printable condition summary carries the suppression statement',
  /Suppression statement/.test(summary));

console.log(`\n${passed} checks passed\n`);
