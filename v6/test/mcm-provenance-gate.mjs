/* Who may prepare a 120+ day report, and what counts as foundation support.

   `mcmPrepares()` decides whether a report belongs to the Medical Case Manager
   or to the ordinary caregiver/coordinator. It requires a supported admission
   at or past 120 days, and a supported admission means an MCM-CONFIRMED record:
   `foundationSupported`, `confirmedBy`, `confirmedAt` and an `admittedAt` date.

   None of those four was tested as a boundary. I removed the confirmedBy /
   confirmedAt pair and every clinical suite stayed green, while an ordinary
   unconfirmed inpatient form began counting as foundation support - which hands
   the report that policy reserves for the MCM to the caregiver who filed the
   form. That is the whole point of the confirmation step: an inpatient form on
   its own proves a ward stay, not that the Foundation funded it.

   Each field is now removed one at a time, so a future edit that drops one of
   them fails here rather than opening the gate.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..', '..');

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const ctx = { console, Date, Math, JSON, Number, String, Array, Map, Object, Set, isNaN, parseFloat };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'v6', 'src', 'care_rules.js'), 'utf8')
  + ';globalThis.R = CARE_RULES;', ctx, { filename: 'care_rules.js' });
const R = ctx.R;

/* cycleStart() reads cycleStartedAt -> enrolledAt -> enrolDate -> intake. My
   first fixture used `intakeDate`, which none of those match, so days() returned
   0 for every date and the 120-day boundary silently tested nothing. Using the
   field the function actually reads. */
const patient = { id: 'synthetic-patient', enrolledAt: '2025-01-01', status: 'active' };
const confirmed = {
  patientId: 'synthetic-patient', admittedAt: '2026-01-05',
  foundationSupported: true, confirmedBy: 'u-mcm', confirmedAt: '2026-01-06',
};
const counts = (rec) => R.supportedAdmission(patient, { programAdmissions: [rec] });

/* --- the positive case must hold, or the negatives prove nothing --------- */
ok('an MCM-confirmed, foundation-funded admission counts as support', counts(confirmed) === true);

/* --- each required field, removed on its own ----------------------------- */
const without = (field) => { const r = { ...confirmed }; delete r[field]; return r; };
ok('an admission with no MCM confirmer does not count', counts(without('confirmedBy')) === false,
  'an ordinary inpatient form would become foundation support');
ok('an admission with no confirmation time does not count', counts(without('confirmedAt')) === false);
ok('an admission with no admission date does not count', counts(without('admittedAt')) === false);
ok('an admission not marked foundation-funded does not count', counts(without('foundationSupported')) === false);

/* --- shapes that look like proof and are not ---------------------------- */
ok('a client-side hospitalisation checkbox does not count',
  counts({ patientId: 'synthetic-patient', admission: true, foundationSupported: true }) === false);
ok('an inpatient encounter marked supported does not count as provenance',
  counts({ patientId: 'synthetic-patient', foundationSupported: true, programSupported: true }) === false);
ok('an admission belonging to another patient does not count',
  counts({ ...confirmed, patientId: 'another-patient' }) === false);
ok('an empty admission list counts as no support', R.supportedAdmission(patient, { programAdmissions: [] }) === false);

/* --- and what the gate is for ------------------------------------------- */
/* mcmPrepares() is what hands a 120+ day report to the MCM rather than to the
   caregiver. An unconfirmed admission must not summon the MCM either, because
   the report is not the MCM's to prepare on that evidence. */
const atDay130 = { evaluatedAt: '2025-05-11' };   /* 130 days after enrolment */
const early = { evaluatedAt: '2025-02-01' };      /* 31 days after enrolment */

/* mcmPrepares takes (p, rec, db, now) - the fourth argument is the clock, and
   omitting it left `now` undefined so reportDays fell back to a different date
   and the boundary tested nothing. Passing it explicitly is the difference
   between testing the rule and testing the clock. */
const mcm = (rec, at) => R.mcmPrepares(patient, { evaluatedAt: at }, { programAdmissions: rec ? [rec] : [] }, at);

ok('a confirmed admission at 130 days is MCM work', mcm(confirmed, '2025-05-11') === true);
ok('an UNCONFIRMED admission at 130 days is not MCM work, so the caregiver gate still applies',
  mcm(without('confirmedBy'), '2025-05-11') === false,
  'this is the boundary that was untested');
ok('an admission with no confirmation time is not MCM work either',
  mcm(without('confirmedAt'), '2025-05-11') === false);
ok('a confirmed admission before 120 days is not MCM work yet',
  mcm(confirmed, '2025-02-01') === false);
ok('no admission at all at 130 days is not MCM work', mcm(null, '2025-05-11') === false);
ok('the boundary is exactly 120 days: 119 is not MCM work',
  mcm(confirmed, '2025-04-30') === false, `days=${R.days(patient, '2025-04-30')}`);
ok('and 120 days is',
  mcm(confirmed, '2025-05-01') === true, `days=${R.days(patient, '2025-05-01')}`);

console.log(`\n${passed} MCM provenance checks passed\n`);
