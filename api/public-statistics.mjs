/* ============================================================================
   public-statistics.mjs — what a public figure may say, and what it may not.

   Three rules, in this order:

   1. Primary suppression. A count of people below the floor (default 5) is never
      published, however it is labelled.

   2. Complementary suppression (differencing resistance). Suppressing a small
      cell is useless if the same page publishes the total it belongs to: anyone
      can subtract. A partition that must hide a cell is therefore withheld in
      full unless at least two of its cells are hidden and the total is not
      published beside it. A released cell plus a released total for the same
      cells is refused for the same reason.

   3. Named review. Nothing is publishable until a named reviewer released that
      figure with a date and a stated basis — and a release cannot make a
      suppressed cell publishable. Whether anything is released at all is the
      Foundation's decision; this file only makes a release safe once given.

   No patient identifiers are read at all: only counts, grouped.
   ============================================================================ */

export const SUPPRESSION_FLOOR = 5;

const okCount = (n) => Number.isSafeInteger(n) && n >= 0;

/* The floor is a privacy guarantee, so a stored setting may raise it but never
   lower it. Before this guard, `settings.publicStatistics.floor` was trusted as
   written: a floor of 0, -1 or the string "0" disabled suppression entirely and
   a released figure published a count of three people. A configuration value is
   not a licence to disclose — the floor is a minimum, not a preference.

   Anything unusable falls back to the constant and says so, rather than
   silently publishing under a weaker rule. */
export function resolveFloor(raw) {
  const n = Number(raw);
  if (raw === null || raw === undefined || raw === '' || !Number.isFinite(n)) {
    return { floor: SUPPRESSION_FLOOR, rejected: false, raw: raw === undefined ? null : raw };
  }
  if (n < SUPPRESSION_FLOOR) {
    return { floor: SUPPRESSION_FLOOR, rejected: true, raw };
  }
  /* A fractional floor would make "below the floor" depend on rounding. */
  return { floor: Math.floor(n), rejected: false, raw };
}

export function suppressCell(n, floor = SUPPRESSION_FLOOR) {
  if (!okCount(n)) return { value: null, suppressed: true, reason: 'This figure could not be counted, so it is not published.' };
  if (n > 0 && n < floor) {
    return { value: null, suppressed: true,
      reason: `A figure backed by fewer than ${floor} people is withheld so that no individual can be identified.` };
  }
  return { value: n, suppressed: false, reason: '' };
}

/* A partition is a set of cells that add up to the total for the same people.
   If any cell is suppressed the partition is withheld in full, because a total
   minus the published cells would hand back the hidden one. */
export function complementarySuppression(cells, { floor = SUPPRESSION_FLOOR } = {}) {
  const rows = cells.map((c) => {
    const s = suppressCell(Number(c.value), floor);
    return { ...c, ...s };
  });
  const hidden = rows.filter((r) => r.suppressed);
  if (!hidden.length) return { cells: rows, withheld: false, hidden: 0,
    note: `Every cell is ${floor} people or more.` };
  const withheld = hidden.length < 2;
  return {
    cells: rows.map((r) => withheld && !r.suppressed
      ? { ...r, value: null, suppressed: true,
          reason: 'Withheld together with a smaller cell in the same breakdown, so the withheld figure cannot be calculated by subtraction.' }
      : r),
    withheld,
    hidden: Math.max(hidden.length, withheld ? rows.length : hidden.length),
    note: withheld
      ? 'A breakdown that hides one cell is withheld in full; the hidden figure must not be recoverable by subtracting what is shown.'
      : 'At least two cells are hidden, so no published figure can be subtracted to recover a hidden one.',
  };
}

/* Period-over-period differences are not published at all: a difference of two
   released counts can isolate a handful of people even when both totals are
   large enough to publish on their own. */
export const TIME_SERIES_DELTAS_PUBLISHED = false;

function countWhere(rows, pred) {
  let n = 0;
  for (const row of rows) if (pred(row)) n++;
  return n;
}

function releaseFor(releases, key) {
  const r = releases && releases[key];
  if (!r || typeof r !== 'object') return null;
  if (!r.reviewedBy || !r.reviewedAt) return null;
  return r;
}

function figure(key, label, value, { releases, floor, basis }) {
  const cell = suppressCell(value, floor);
  const release = releaseFor(releases, key);
  const reviewed = Boolean(release);
  const publishable = reviewed && !cell.suppressed;
  return {
    key, label,
    value: publishable ? cell.value : null,
    suppressed: cell.suppressed,
    reason: cell.suppressed ? cell.reason : (reviewed ? '' : 'No named reviewer has released this figure, so it is not published.'),
    reviewedBy: release ? String(release.reviewedBy).slice(0, 120) : null,
    reviewedAt: release ? String(release.reviewedAt).slice(0, 40) : null,
    basis: basis || (release && release.basis ? String(release.basis).slice(0, 240) : 'Counted from the operational register.'),
    publishable,
  };
}

/* The six figures the public page offers. Each one is computed from the register
   and then put through the rules above. */
export function computePublicStatistics(state, { now = new Date().toISOString() } = {}) {
  const db = (state && state.db) || {};
  const patients = Array.isArray(db.patients) ? db.patients.filter((p) => p && typeof p === 'object') : [];
  const floorSetting = resolveFloor(state?.db?.settings?.publicStatistics?.floor);
  const floor = floorSetting.floor;
  const releases = (state && state.db && state.db.settings && state.db.settings.publicStatistics &&
    state.db.settings.publicStatistics.releases) || {};
  const basisFor = (release) => (release && release.basis) || 'Counted from the operational register.';

  const active = countWhere(patients, (p) => p.status === 'active' || p.status === 'extension');
  const dischargedHealthy = countWhere(patients, (p) => p.status === 'discharged' &&
    (p.dischargeOutcome === 'stabilised' || p.dischargeOutcome === 'healthy' || p.outcome === 'healthy'));
  const visits = Array.isArray(db.visits) ? db.visits : [];
  const visitsThisYear = countWhere(visits, (v) => v && String(v.date || '').slice(0, 4) === now.slice(0, 4));
  const counties = new Set(patients.map((p) => p.countyId).filter(Boolean));
  const areas = new Set(patients.map((p) => p.areaId).filter(Boolean));
  const departments = new Set((Array.isArray(db.users) ? db.users : []).map((u) => u && u.departmentId).filter(Boolean));

  const values = {
    patientsDischargedHealthy: { label: 'Patients discharged healthy', value: dischargedHealthy },
    activeCaseload: { label: 'Active caseload', value: active },
    homeVisitsThisYear: { label: 'Home visits this year', value: visitsThisYear },
    countiesServed: { label: 'Counties served', value: counties.size },
    ministryAreasServed: { label: 'Ministry areas served', value: areas.size },
    departmentsOperating: { label: 'Departments operating', value: departments.size },
  };

  const figures = {};
  for (const [key, def] of Object.entries(values)) {
    const release = releaseFor(releases, key);
    figures[key] = figure(key, def.label, def.value, { releases, floor, basis: basisFor(release) });
  }

  /* Differencing resistance across the figures themselves: if a released county
     breakdown exists, the same release set must not also expose a total for the
     same people. The breakdown is returned only when its partitions survive the
     rules above, and it never returns a total beside it. */
  const countyRows = [...counties].sort().map((countyId) => ({
    countyId: countyId === '' ? 'not recorded' : String(countyId).slice(0, 60),
    value: countWhere(patients, (p) => p.countyId === countyId),
  }));
  const countyPartition = complementarySuppression(countyRows, { floor });
  const countyRelease = releaseFor(releases, 'byCounty');
  const byCounty = countyRelease && !countyPartition.withheld
    ? { released: true, reviewedBy: String(countyRelease.reviewedBy).slice(0, 120),
        reviewedAt: String(countyRelease.reviewedAt).slice(0, 40),
        cells: countyPartition.cells.map((c) => ({ countyId: c.countyId, value: c.value, suppressed: c.suppressed, reason: c.reason })),
        total: null, note: countyPartition.note }
    : { released: false, cells: [], total: null,
        note: countyRelease
          ? 'The county breakdown is withheld because it would expose a figure that is too small to publish.'
          : 'No named reviewer has released a county breakdown.' };

  /* Differencing *across* released figures, which the partition rules above do
     not see. Each rule so far protects one breakdown. This one protects the page:
     a released register-wide count and a released partition of the same people
     can be subtracted from one another even when both pass suppression on their
     own, and the difference is a cell that was correctly refused.

     A worked example, which the suite reproduces: a county breakdown of
     23 + 13 releases "36 people in total", and a released discharged-healthy
     count of 33 then hands back the 3 active patients whose own figure was
     withheld. Two safe rules produced one unsafe page.

     The partition is still published — it is the more informative document —
     and instead every register-wide count is withheld, with the reason stated.
     Withholding the smaller document is the narrower correction, and it fails
     closed: a figure that is not shown cannot be subtracted from. */
  const byCountyReleased = byCounty.released;
  const countyCellsReleased = byCountyReleased ? byCounty.cells.filter((c) => !c.suppressed) : [];
  /* The partition implies a total only when every county cell is shown; if any
     cell is hidden the reader cannot sum to a total, so nothing to subtract. */
  const countyTotal = countyCellsReleased.length && countyCellsReleased.length === byCounty.cells.length
    ? countyCellsReleased.reduce((a, c) => a + (Number(c.value) || 0), 0)
    : null;
  const crossRelease = { partitionTotal: countyTotal, figuresWithheld: [] };
  if (countyTotal !== null) {
    for (const key of Object.keys(figures)) {
      const f = figures[key];
      if (!f.publishable) continue;
      figures[key] = {
        ...f,
        value: null,
        publishable: false,
        withheldForDifferencing: true,
        reason: 'Withheld because a released breakdown of the same people, read beside this figure, would disclose a count that was itself withheld. Publish the breakdown or this figure, not both.',
      };
      crossRelease.figuresWithheld.push(key);
    }
  }

  const anyReleased = Object.values(figures).some((f) => f.publishable) || byCounty.released;
  const reviewed = Object.values(figures).some((f) => f.reviewedBy);

  return {
    ok: true,
    source: anyReleased ? 'register' : 'withheld',
    receivedReview: reviewed,
    registerSize: null,
    suppressionFloor: floor,
    complementary: {
      applied: true,
      rule: 'A breakdown that hides one cell is withheld in full, and a total is never published beside a breakdown of the same people.',
      timeSeriesDeltasPublished: TIME_SERIES_DELTAS_PUBLISHED,
      crossRelease: {
        checked: true,
        rule: 'A released register-wide count is withheld when a released breakdown of the same people would let it be subtracted to recover a withheld count.',
        partitionTotal: crossRelease.partitionTotal,
        figuresWithheld: crossRelease.figuresWithheld,
        note: crossRelease.partitionTotal === null
          ? 'No released breakdown sums to a total, so no register-wide figure can be recovered by subtraction.'
          : crossRelease.figuresWithheld.length
            ? 'A breakdown of the same people is released, so the register-wide figures that could be subtracted from it are withheld. Publish one or the other, not both.'
            : 'A breakdown of the same people is released and no register-wide figure was publishable beside it.',
      },
      byCounty,
    },
    generatedAt: now,
    floorPolicy: {
      applied: floor,
      minimum: SUPPRESSION_FLOOR,
      storedSettingRejected: floorSetting.rejected,
      note: floorSetting.rejected
        ? `The stored suppression floor (${JSON.stringify(floorSetting.raw)}) is below the minimum of ${SUPPRESSION_FLOOR} people and was refused. Suppression ran at ${SUPPRESSION_FLOOR}.`
        : `Suppression ran at ${floor} people; the minimum is ${SUPPRESSION_FLOOR}.`,
    },
    figures,
    note: anyReleased
      ? 'Only figures a named reviewer released are shown; small cells and any breakdown that would expose one are withheld.'
      : 'Public statistics are unavailable pending provenance, privacy and publication review.',
  };
}
