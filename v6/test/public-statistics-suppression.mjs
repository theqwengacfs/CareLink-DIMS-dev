/* Small-cell suppression is only worth anything if the withheld figure cannot be
   recovered by subtracting what is shown. These checks drive the real rule
   engine and the real public endpoint, on synthetic counts only. */
import assert from 'node:assert/strict';
const { makeKv, installKvFetch, makeBrowser, loadHandler } = await import('./api-host-harness.cjs');
const { suppressCell, complementarySuppression, computePublicStatistics, SUPPRESSION_FLOOR } =
  await import('../../api/public-statistics.mjs');

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};

/* ---- primary suppression ------------------------------------------------- */
ok('the floor is five people', SUPPRESSION_FLOOR === 5);
ok('a count of four people is suppressed', suppressCell(4).value === null && suppressCell(4).suppressed === true);
ok('a count of five people is publishable', suppressCell(5).value === 5 && suppressCell(5).suppressed === false);
ok('a zero is a counted zero, not a small cell', suppressCell(0).value === 0 && suppressCell(0).suppressed === false);
ok('an uncountable value is withheld rather than guessed',
  suppressCell(NaN).value === null && suppressCell(NaN).suppressed === true);

/* ---- differencing resistance -------------------------------------------- */
const twoCells = complementarySuppression([{ id: 'large', value: 100 }, { id: 'small', value: 3 }]);
ok('a breakdown holding one small cell is withheld in full',
  twoCells.withheld === true && twoCells.cells.every((c) => c.value === null),
  JSON.stringify(twoCells.cells.map((c) => c.value)));
ok('so the large cell cannot be subtracted from a total to recover the small one',
  /subtract/i.test(twoCells.note) && twoCells.hidden >= 2);
const allLarge = complementarySuppression([{ id: 'a', value: 12 }, { id: 'b', value: 7 }]);
ok('a breakdown where every cell is above the floor is published',
  allLarge.withheld === false && allLarge.cells.map((c) => c.value).join(',') === '12,7');
const twoSmall = complementarySuppression([{ id: 'a', value: 4 }, { id: 'b', value: 2 }, { id: 'c', value: 90 }]);
ok('two small cells hide each other, and only they are hidden',
  twoSmall.withheld === false && twoSmall.cells.find((c) => c.id === 'c').value === 90 &&
  twoSmall.cells.filter((c) => c.suppressed).length === 2);
const allSmall = complementarySuppression([{ id: 'a', value: 1 }, { id: 'b', value: 2 }]);
ok('a breakdown of only small cells shows nothing at all',
  allSmall.cells.every((c) => c.value === null) && allSmall.hidden >= 2);

/* ---- named review, at the engine level ---------------------------------- */
const db = {
  patients: [
    ...Array.from({ length: 9 }, (_, i) => ({ id: `SYNTHETIC-PRIVATE-${i}`, name: 'Synthetic private patient', status: 'active', countyId: 'kisumu', areaId: 'nyalenda', departmentId: 'clinical' })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `SYNTHETIC-DISCHARGED-${i}`, name: 'Synthetic private patient', status: 'discharged', dischargeOutcome: 'stabilised', countyId: 'kisumu', areaId: 'nyalenda' })),
  ],
  visits: Array.from({ length: 8 }, (_, i) => ({ id: `SYNTHETIC-VISIT-${i}`, patientId: `SYNTHETIC-PRIVATE-${i}`, date: `${new Date().toISOString().slice(0, 4)}-03-0${(i % 9) + 1}` })),
  users: [{ id: 'SYNTHETIC-USER-1', departmentId: 'clinical' }],
};
const noReview = computePublicStatistics({ db: { ...db, settings: {} } }, { now: '2026-11-23T00:00:00.000Z' });
ok('with no named review nothing is published, whatever the counts are',
  noReview.source === 'withheld' && Object.values(noReview.figures).every((f) => f.value === null && f.publishable === false));
ok('the response states the floor and that complementary suppression is applied',
  noReview.suppressionFloor === 5 && noReview.complementary.applied === true);
ok('period-over-period differences are not published',
  noReview.complementary.timeSeriesDeltasPublished === false);

const released = computePublicStatistics({
  db: { ...db, settings: { publicStatistics: { releases: {
    activeCaseload: { reviewedBy: 'Synthetic Reviewer', reviewedAt: '2026-11-20T10:00:00.000Z', basis: 'Synthetic review of the register' },
  } } } },
}, { now: '2026-11-23T00:00:00.000Z' });
ok('a released figure above the floor is published with its reviewer, date and basis',
  released.figures.activeCaseload.value === 9 && released.figures.activeCaseload.publishable === true &&
  released.figures.activeCaseload.reviewedBy === 'Synthetic Reviewer' &&
  released.figures.activeCaseload.reviewedAt.startsWith('2026-11-20') &&
  released.figures.activeCaseload.basis === 'Synthetic review of the register');
ok('the unreleased figures stay unpublished in the same response',
  released.figures.homeVisitsThisYear.value === null && released.figures.homeVisitsThisYear.reviewedBy === null);

const smallRelease = computePublicStatistics({
  db: { ...db, settings: { publicStatistics: { releases: {
    patientsDischargedHealthy: { reviewedBy: 'Synthetic Reviewer', reviewedAt: '2026-11-20T10:00:00.000Z' },
  } } } },
});
ok('a review cannot make a small cell publishable',
  smallRelease.figures.patientsDischargedHealthy.value === null &&
  smallRelease.figures.patientsDischargedHealthy.suppressed === true &&
  smallRelease.figures.patientsDischargedHealthy.reviewedBy === 'Synthetic Reviewer' &&
  smallRelease.figures.patientsDischargedHealthy.publishable === false);

/* ---- a breakdown is never published beside the total it belongs to ------ */
const splitDb = {
  ...db,
  patients: [
    ...Array.from({ length: 6 }, (_, i) => ({ id: `SYNTHETIC-KSM-${i}`, status: 'active', countyId: 'kisumu', areaId: 'nyalenda' })),
    ...Array.from({ length: 5 }, (_, i) => ({ id: `SYNTHETIC-HB-${i}`, status: 'active', countyId: 'homabay', areaId: 'makongeni' })),
  ],
};
const withBreakdown = computePublicStatistics({
  db: { ...splitDb, settings: { publicStatistics: { releases: { byCounty: { reviewedBy: 'Synthetic Reviewer', reviewedAt: '2026-11-20T10:00:00.000Z' } } } } },
});
ok('a reviewed county breakdown above the floor is published cell by cell',
  withBreakdown.complementary.byCounty.released === true &&
  withBreakdown.complementary.byCounty.cells.map((c) => `${c.countyId}:${c.value}`).join(',') === 'homabay:5,kisumu:6',
  JSON.stringify(withBreakdown.complementary.byCounty.cells));
ok('and its total is not published beside it',
  withBreakdown.complementary.byCounty.total === null);

const mixedDb = {
  ...db,
  patients: [
    ...Array.from({ length: 20 }, (_, i) => ({ id: `SYNTHETIC-KSM-${i}`, status: 'active', countyId: 'kisumu', areaId: 'nyalenda' })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `SYNTHETIC-SMALL-${i}`, status: 'active', countyId: 'homabay', areaId: 'makongeni' })),
  ],
};
const mixed = computePublicStatistics({
  db: { ...mixedDb, settings: { publicStatistics: { releases: { byCounty: { reviewedBy: 'Synthetic Reviewer', reviewedAt: '2026-11-20T10:00:00.000Z' } } } } },
});
ok('a breakdown that would expose a small county is withheld, and the page says why',
  mixed.complementary.byCounty.released === false && mixed.complementary.byCounty.cells.length === 0 &&
  /withheld because it would expose/i.test(mixed.complementary.byCounty.note));

/* ---- the endpoint -------------------------------------------------------- */
process.env.KV_REST_API_URL = 'https://kv-carelink.test';
process.env.KV_REST_API_TOKEN = 'statistics-suppression-token';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const kv = makeKv();
installKvFetch(kv);
const browser = makeBrowser(await loadHandler());

const anonymous = await browser.fetch('/api/public/statistics');
const anonymousBody = await anonymous.json();
ok('the endpoint answers without a session', anonymous.status === 200);
ok('and publishes nothing while no figure has been released',
  anonymousBody.source === 'withheld' && Object.values(anonymousBody.figures).every((f) => f.value === null));
ok('the payload never carries a patient identifier',
  !/SYNTHETIC-PRIVATE|Synthetic private patient/.test(JSON.stringify(anonymousBody)));

const seed = {
  meta: { schema: 6 },
  settings: { onboarded: true, publicStatistics: { releases: {
    activeCaseload: { reviewedBy: 'Synthetic Reviewer', reviewedAt: '2026-11-20T10:00:00.000Z', basis: 'Synthetic review' },
  } } },
  users: [{ id: 'SYNTHETIC-USER-1', departmentId: 'clinical' }],
  patients: [
    ...Array.from({ length: 9 }, (_, i) => ({ id: `SYNTHETIC-PRIVATE-${i}`, name: 'Synthetic private patient', status: 'active', countyId: 'kisumu' })),
    ...Array.from({ length: 4 }, (_, i) => ({ id: `SYNTHETIC-SMALL-${i}`, name: 'Synthetic private patient', status: 'discharged', dischargeOutcome: 'stabilised', countyId: 'kisumu' })),
  ],
  visits: [],
};
const setup = await browser.fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ admin: { username: 'chief.admin', password: 'Kx9!vQ2#mTz7Lp' }, db: seed }) });
ok('the synthetic installation is set up', setup.status === 200);
const reviewed = await (await browser.fetch('/api/public/statistics')).json();
ok('a released figure is served with its value, reviewer, date and basis',
  reviewed.figures.activeCaseload.value === 9 && reviewed.figures.activeCaseload.publishable === true &&
  reviewed.figures.activeCaseload.reviewedBy === 'Synthetic Reviewer' &&
  reviewed.figures.activeCaseload.basis === 'Synthetic review');
ok('a four-person figure in the same register stays withheld',
  reviewed.figures.patientsDischargedHealthy.value === null &&
  reviewed.figures.patientsDischargedHealthy.suppressed === true);
ok('the response states its floor, its complementary rule and that it is generated now',
  reviewed.suppressionFloor === 5 && reviewed.complementary.applied === true &&
  /withheld in full/i.test(reviewed.complementary.rule) && /^\d{4}-\d{2}-\d{2}T/.test(reviewed.generatedAt));
ok('no figure identifier, name or record is present in the released payload',
  !/SYNTHETIC-PRIVATE|SYNTHETIC-SMALL|Synthetic private patient/.test(JSON.stringify(reviewed)));

console.log(`public-statistics-suppression: ${passed} checks passed`);
