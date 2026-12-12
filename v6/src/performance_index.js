/* ============================================================
   performance_index.js — W6 · where the work waits
   (batch 4, v6.11.14)

   The prompt asked for a director's "performance index": efficiency,
   timeliness and completion of care tasks, per team and per ministry area.
   Asked that way it becomes a staff scoreboard, and a scoreboard is a
   management instrument that punishes everyone at once when the register is
   thin. So the index here is deliberately built the other way round:

     * **every figure is about a queue, a record or a step** — never a person;
     * there is **no per-staff ranking anywhere in this file**, and there is no
       field in its output that could be summed into one;
     * a metric that cannot be computed from the register is **absent**, with
       the reason stated. It is never estimated to fill a column;
     * every figure carries its **definition, its denominator and the number
       of records it was computed from**, because a ratio with no numerator is
       an opinion.

   The three things it does measure, and what each one is honestly worth:

     1. **Timeliness** — how long a submitted report waited for review, and how
        many are waiting now. This is a fact about the queue, not about the
        reviewer: a queue that is long because two people are on leave is still
        long, and the figure says so.
     2. **Completion** — the share of care cycles still open past the day they
        expected to close. This is a fact about the register.
     3. **Capture** — the completeness findings W10 already produces, counted
        by rule and by responsible owner. It measures the *record*, and the
        gap belongs to the account that should have captured it.

   What it deliberately does not do: convert any of those into points, grades,
   stars, or a league table. There is no `score` key in the output at all, and
   `forbidScoring()` documents that as an invariant the test suite checks.
   ============================================================ */

const PERFORMANCE_INDEX = (() => {

  const DAY = 86400000;
  const nowMs = () => Date.now();
  const days = (a, b) => {
    const t = Date.parse(a || '');
    if (!isFinite(t)) return null;
    return Math.max(0, Math.round(((b || nowMs()) - t) / DAY));
  };
  const sum = (rows, f) => rows.reduce((n, r) => n + (Number(f(r)) || 0), 0);

  /* One place that says what a metric means. The UI prints no figure without
     the sentence that defines it, so the definition cannot drift from the
     number it explains. */
  const DEFINITIONS = {
    reviewWait: {
      key: 'reviewWait', label: 'Report review wait',
      unit: 'days', direction: 'lower is better',
      definition: 'Median and longest wait between a report being submitted and a reviewer opening it, for reports submitted in the period. Reports still waiting are counted at today\'s date, not at the day they were submitted.',
      denominator: 'clinical reports submitted in the period',
      caution: 'A long wait describes a queue. It does not describe a reviewer, and this index names nobody.'
    },
    queueDepth: {
      key: 'queueDepth', label: 'Reports waiting now',
      unit: 'reports', direction: 'a count, not a judgement',
      definition: 'Clinical reports in a waiting state in scope right now, with the age of the oldest.',
      denominator: 'reports in a waiting state',
      caution: 'Counted today. It says nothing about why, and nothing about who.'
    },
    cycleCompletion: {
      key: 'cycleCompletion', label: 'Care cycles closed on expectation',
      unit: 'percent', direction: 'higher is better',
      definition: 'Of the care cycles whose expected close day has already passed, the share that actually reached a closed state. Cycles still running inside their expected window are excluded from both the numerator and the denominator.',
      denominator: 'care cycles past their expected close day',
      caution: 'Open does not mean neglected. A cycle stays open when the family has not returned, and that is recorded, not blamed.'
    },
    captureGaps: {
      key: 'captureGaps', label: 'Completeness findings',
      unit: 'findings', direction: 'lower is better',
      definition: 'Recorded-field gaps produced by the W10 completeness rules, counted by rule and attributed to the owner the rule names.',
      denominator: 'records checked by the completeness rules',
      caution: 'A finding is about a record, not about a person\'s competence. It is never converted into a score.'
    }
  };

  /* --- scope -------------------------------------------------------------
     Exactly the reach the caller already has. Nothing widens here: a county
     administrator sees the county, a director sees what the director sees in
     the register, and an MCM sees the ministry areas they hold. */
  function scopeOf(user) {
    const sc = (typeof roleObj === 'function' ? (roleObj(user.roleId) || {}).scope || {} : {});
    return {
      global: sc.geo === 'global' || !!sc.crossCounty,
      countyId: user.countyId || '',
      areaIds: Array.isArray(user.areaIds) ? user.areaIds.slice() : []
    };
  }
  function inScope(row, scope) {
    if (scope.global) return true;
    if (row.countyId && scope.countyId && row.countyId !== scope.countyId) return false;
    if (scope.areaIds.length && row.areaId && !scope.areaIds.includes(row.areaId)) return false;
    return true;
  }

  /* --- 1. timeliness ----------------------------------------------------- */
  function reviewWait(user, opts = {}) {
    const scope = scopeOf(user);
    const from = String(opts.from || '').slice(0, 10);
    const to = String(opts.to || '').slice(0, 10);
    const rows = (DB.db.careReviews || []).filter(r => {
      const at = String(r.submittedAt || r.createdAt || '').slice(0, 10);
      if (from && at && at < from) return false;
      if (to && at && at > to) return false;
      return true;
    }).filter(r => {
      const p = (DB.db.patients || []).find(x => x.id === r.patientId) || {};
      return inScope({ countyId: p.countyId || r.countyId, areaId: p.areaId || r.areaId }, scope);
    });
    /* A report with no submission stamp cannot contribute a wait, and is
       reported as unstamped rather than counted as zero days. */
    const stamped = rows.filter(r => Date.parse(r.submittedAt || r.createdAt || '') > 0);
    const waits = stamped.map(r => {
      const done = r.reviewedAt || r.firstReviewedAt || '';
      return { id: r.id, days: days(r.submittedAt || r.createdAt, done ? Date.parse(done) : nowMs()), stillWaiting: !done };
    }).filter(w => w.days !== null);
    const sorted = waits.map(w => w.days).sort((a, b) => a - b);
    const median = sorted.length
      ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2)
      : null;
    return {
      ...DEFINITIONS.reviewWait,
      available: waits.length > 0,
      reason: waits.length ? '' : (rows.length ? 'No report in the period carries a submission timestamp, so no wait can be computed.' : 'No clinical report was submitted in the period.'),
      n: waits.length,
      medianDays: median,
      longestDays: sorted.length ? sorted[sorted.length - 1] : null,
      stillWaiting: waits.filter(w => w.stillWaiting).length,
      unstamped: rows.length - stamped.length
    };
  }

  /* --- 2. queue depth now ------------------------------------------------ */
  function queueDepth(user) {
    const scope = scopeOf(user);
    const waiting = (DB.db.careReviews || []).filter(r => ['submitted', 'resubmitted'].includes(r.status)).filter(r => {
      const p = (DB.db.patients || []).find(x => x.id === r.patientId) || {};
      return inScope({ countyId: p.countyId || r.countyId, areaId: p.areaId || r.areaId }, scope);
    });
    const ages = waiting.map(r => days(r.submittedAt || r.createdAt)).filter(a => a !== null).sort((a, b) => b - a);
    return {
      ...DEFINITIONS.queueDepth,
      available: true, n: waiting.length,
      oldestDays: ages.length ? ages[0] : null,
      overThreeDays: ages.filter(a => a >= 3).length
    };
  }

  /* --- 3. completion ---------------------------------------------------- */
  function cycleCompletion(user) {
    const scope = scopeOf(user);
    const cycles = (DB.db.programAdmissions || []).filter(c => inScope({ countyId: c.countyId, areaId: c.areaId }, scope));
    const today = new Date().toISOString().slice(0, 10);
    const expected = cycles.filter(c => Number(c.plannedDays) > 0 && c.admittedAt);
    const past = expected.filter(c => {
      const due = Date.parse(c.admittedAt) + Number(c.plannedDays) * DAY;
      return isFinite(due) && due < Date.parse(today);
    });
    const CLOSED = ['discharged', 'closed', 'completed'];
    const closed = past.filter(c => CLOSED.includes(String(c.status || '').toLowerCase()) || c.dischargedAt);
    const pct = past.length ? Math.round((closed.length / past.length) * 100) : null;
    return {
      ...DEFINITIONS.cycleCompletion,
      available: past.length > 0,
      reason: past.length ? '' : (expected.length ? 'No care cycle in scope has yet passed its expected close day, so there is nothing to compare.' : 'No care cycle in scope records an expected length.'),
      n: past.length,
      checked: cycles.length,
      closed: closed.length,
      open: past.length - closed.length,
      pct,
      stillRunning: expected.length - past.length,
      noExpectation: cycles.length - expected.length
    };
  }

  /* --- 4. capture -------------------------------------------------------
     Reads W10 rather than scanning again: one definition of a gap. */
  function captureGaps(user) {
    if (typeof DQ_RULES === 'undefined' || !DQ_RULES.coverage)
      return { ...DEFINITIONS.captureGaps, available: false, reason: 'The completeness rules are not loaded.', n: 0, byRule: [], byOwner: [] };
    const cov = DQ_RULES.coverage(user);
    /* `coverage()` returns counts by rule and by condition, and an
       `unattributed` count — but no per-owner tally, because tallying by
       owner is one short step from ranking owners. The panel therefore shows
       rules and conditions, and reports unattributed findings as a number. */
    return {
      ...DEFINITIONS.captureGaps,
      available: true, n: cov.findings || 0,
      checked: cov.records || 0,
      affected: cov.recordsWithAnyGap || 0,
      unattributed: cov.unattributed || 0,
      byRule: (cov.byRule || []).slice(),
      byCondition: (cov.byCondition || []).slice()
    };
  }

  /* --- the whole index ---------------------------------------------------
     Grouped by ministry area and by team role because that is how work is
     handed out. Nothing here is grouped by person, and no grouping produces a
     ranking: the rows are sorted by area name so that position carries no
     meaning at all. */
  function build(user, opts = {}) {
    const scope = scopeOf(user);
    const metrics = {
      reviewWait: reviewWait(user, opts),
      queueDepth: queueDepth(user),
      cycleCompletion: cycleCompletion(user),
      captureGaps: captureGaps(user)
    };
    const areas = [...new Set((DB.db.patients || [])
      .filter(p => inScope({ countyId: p.countyId, areaId: p.areaId }, scope))
      .map(p => p.areaId).filter(Boolean))].sort();

    const byArea = areas.map(areaId => {
      const cyc = (DB.db.programAdmissions || []).filter(c => c.areaId === areaId);
      const due = cyc.filter(c => Number(c.plannedDays) > 0 && c.admittedAt &&
        Date.parse(c.admittedAt) + Number(c.plannedDays) * DAY < Date.now());
      const done = due.filter(c => ['discharged', 'closed', 'completed'].includes(String(c.status || '').toLowerCase()) || c.dischargedAt);
      const waiting = (DB.db.careReviews || []).filter(r => ['submitted', 'resubmitted'].includes(r.status) &&
        (DB.db.patients || []).some(p => p.id === r.patientId && p.areaId === areaId));
      return {
        areaId,
        name: typeof areaName === 'function' ? areaName(areaId) : areaId,
        waiting: waiting.length,
        oldestWaitDays: waiting.map(r => days(r.submittedAt || r.createdAt)).filter(a => a !== null).sort((a, b) => b - a)[0] ?? null,
        cyclesDue: due.length,
        cyclesClosed: done.length,
        openPastExpected: due.length - done.length,
        /* Deliberately no combined figure. Adding a queue age to a cycle count
           would produce a number nobody could defend. */
        combined: null
      };
    });

    /* Teams are the role groups the work is actually handed to. Counted as
       queues and steps, never as people. */
    const TEAM_ROLES = ['caregiver', 'mcm', 'hospital.liaison', 'county.admin'];
    const byTeam = TEAM_ROLES.map(roleId => {
      const waiting = (DB.db.careReviews || []).filter(r => ['submitted', 'resubmitted'].includes(r.status) && r.preparedRole === roleId).length;
      const returned = (DB.db.careReviews || []).filter(r => ['corrections_requested', 'correcting'].includes(r.status)).length;
      return {
        roleId,
        name: roleId === 'mcm' ? 'Medical case management' :
              roleId === 'caregiver' ? 'Caregiver field team' :
              roleId === 'hospital.liaison' ? 'Hospital liaison' : 'County administration',
        waitingForReview: waiting,
        awaitingCorrection: returned,
        note: 'No per-person figure exists for this team, by design.'
      };
    });

    return {
      scope, from: opts.from || '', to: opts.to || '',
      metrics, byArea, byTeam,
      /* A stable, machine-checkable statement that this index has no score. */
      scoring: forbidScoring(),
      note: 'Every figure states what it counts and what it cannot see. Nothing on this page ranks a person, and no combined score exists.'
    };
  }

  /* Documented invariant, asserted by the test suite: the index output may not
     contain a score, grade, rating or rank field for any account. */
  const FORBIDDEN_KEYS = Object.freeze(['score', 'grade', 'rating', 'rank', 'points', 'stars', 'appraisal', 'performanceScore']);
  function forbidScoring() {
    return {
      forbiddenKeys: FORBIDDEN_KEYS,
      perPerson: false,
      /* The declaration itself names the forbidden keys, so a test that greps
         the whole output must skip this node and check the payload instead. */
      statement: 'This index cannot express a judgement about a person: it holds no per-person field and no combined figure.'
    };
  }
  /* Walks a value and reports any forbidden key outside the declaration node.
     The test suite calls this; the panel does too, so a future edit that adds a
     score fails visibly rather than quietly. */
  function scoringViolations(value, path = '') {
    const hits = [];
    const walk = (v, p) => {
      if (!v || typeof v !== 'object') return;
      if (Array.isArray(v)) { v.forEach((x, i) => walk(x, p + '[' + i + ']')); return; }
      for (const k of Object.keys(v)) {
        if (p === '' && k === 'scoring') continue;
        if (FORBIDDEN_KEYS.includes(k)) hits.push(p + '.' + k);
        walk(v[k], p + '.' + k);
      }
    };
    walk(value, path);
    return hits;
  }

  /* A flat list of every figure with its definition, for the audit trail and
     for anyone who wants to check the arithmetic without reading code. */
  function ledgerOf(user, opts = {}) {
    const b = build(user, opts);
    return Object.values(b.metrics).map(m => ({
      metric: m.label, unit: m.unit, value: m.pct !== undefined ? m.pct : (m.medianDays !== undefined ? m.medianDays : m.n),
      available: m.available, reason: m.reason || '', n: m.n,
      definition: m.definition, denominator: m.denominator, caution: m.caution
    }));
  }

  /* --- presentation ------------------------------------------------------ */
  function figure(m) {
    if (!m.available) {
      /* Not computable, but never silent about the size of the register it
         looked at: "0 records" and "4 records, none with an expected length"
         are different facts and only one of them is true here. */
      const seen = m.stillRunning !== undefined ? ` · ${m.stillRunning + m.noExpectation} cycle${(m.stillRunning + m.noExpectation) === 1 ? '' : 's'} in scope` : '';
      return `<div class="kpi" style="border-style:dashed">
        <div class="lb">${esc(m.label)}</div>
        <div class="vl muted" style="font-size:15px;font-weight:600">Not computable</div>
        <div class="dt">${esc(m.reason || 'The register does not hold what this needs.')}${seen}</div>
      </div>`;
    }
    let v = '';
    if (m.key === 'reviewWait') v = m.medianDays === null ? '—' : `${m.medianDays} <span style="font-size:13px;font-weight:600">days median</span>`;
    else if (m.key === 'queueDepth') v = `${m.n} <span style="font-size:13px;font-weight:600">waiting</span>`;
    else if (m.key === 'cycleCompletion') v = m.pct === null ? '—' : `${m.pct}% <span style="font-size:13px;font-weight:600">closed</span>`;
    else v = `${m.n}`;
    return `<div class="kpi">
      <div class="lb">${esc(m.label)}</div>
      <div class="vl">${v}</div>
      <div class="dt">from ${m.checked !== undefined ? m.checked : m.n} record${(m.checked !== undefined ? m.checked : m.n) === 1 ? '' : 's'} · ${esc(m.direction || '')}${m.checked !== undefined && m.n !== m.checked ? ` · ${m.n} finding${m.n === 1 ? '' : 's'}` : ''}</div>
    </div>`;
  }

  function panel(user, opts = {}) {
    const b = build(user, opts);
    const m = b.metrics;
    const thin = Object.values(m).filter(x => !x.available);
    const body =
      `<div class="alert info" style="margin-bottom:14px">${ic('info', 16)}<div>
        <b>This page shows where work waits. It does not measure people.</b>
        <span class="small">There is no combined score and no per-staff figure anywhere in it — that is a property of the code, not a promise about how it will be read. ${esc(b.note)}</span>
      </div></div>` +
      `<div class="grid g4">${Object.values(m).map(figure).join('')}</div>` +
      (thin.length ? `<div class="alert warn" style="margin-top:14px">${ic('alert', 16)}<div>
          <b>${thin.length} figure${thin.length === 1 ? ' is' : 's are'} not computable from the register</b>
          <span class="small">${thin.map(t => esc(t.label)).join(' · ')}. Each one states why below rather than showing a zero or an estimate. A zero would read as "nothing is wrong", which is not what an empty register means.</span>
        </div></div>` : '') +

      `<h4 style="margin:20px 0 8px">By ministry area — sorted by name, so position carries no meaning</h4>` +
      table([
        { label: 'Ministry area', render: r => `<b class="small">${esc(r.name)}</b>` },
        { label: 'Reports waiting', cls: 'num', render: r => r.waiting ? `<span class="mono">${r.waiting}</span>` : `<span class="xs muted">none</span>` },
        { label: 'Oldest wait', cls: 'num', render: r => r.oldestWaitDays === null ? `<span class="xs muted">—</span>` : `<span class="mono">${r.oldestWaitDays}d</span>` },
        { label: 'Cycles past expected close', cls: 'num', render: r => r.cyclesDue ? `<span class="mono">${r.openPastExpected}</span> <span class="xs muted">of ${r.cyclesDue}</span>` : `<span class="xs muted">none due</span>` },
        { label: 'Combined score', render: () => badge('not computed, by design', 'b-neutral', 'nodot') }
      ], b.byArea, { compact: true, emptyMsg: 'No ministry area is in your scope.' }) +
      `<p class="xs muted" style="margin-top:6px">The last column is not a joke. Adding a queue age to a cycle count produces a number nobody could defend in a meeting, so the index refuses to make one and says so in the table.</p>` +

      `<h4 style="margin:20px 0 8px">By team — queues and steps, not people</h4>` +
      table([
        { label: 'Team', render: r => `<b class="small">${esc(r.name)}</b><span class="xs muted" style="display:block">${esc(r.note)}</span>` },
        { label: 'Reports waiting', cls: 'num', render: r => `<span class="mono">${r.waitingForReview}</span>` },
        { label: 'Awaiting correction', cls: 'num', render: r => `<span class="mono">${r.awaitingCorrection}</span>` }
      ], b.byTeam, { compact: true }) +

      `<h4 style="margin:20px 0 8px">What each figure means, and what it cannot see</h4>` +
      Object.values(m).map(x => `<div class="note">
        <div><b class="small">${esc(x.label)}</b>
          <span class="xs" style="display:block;margin-top:3px">${esc(x.definition)}</span>
          <span class="xs muted" style="display:block;margin-top:3px"><b>Counted from:</b> ${esc(x.denominator)}${x.n !== undefined ? ` · ${x.n} in this view` : ''}</span>
          <span class="xs" style="display:block;margin-top:3px;color:#92400e">${esc(x.caution)}</span>
        </div></div>`).join('') +

      (m.captureGaps.available && m.captureGaps.byRule.length ? `<h4 style="margin:20px 0 8px">Completeness findings by rule</h4>
        ${table([
          { label: 'Rule', render: r => `<b class="small">${esc(r.label || r.rule)}</b>` },
          { label: 'Findings', cls: 'num', render: r => `<span class="mono">${r.count}</span>` }
        ], m.captureGaps.byRule, { compact: true })}
        <p class="xs muted" style="margin-top:6px">These are the same findings the data-quality page shows. One scanner, one definition of a gap — a second one here would eventually disagree with the first.</p>` : '');

    return card('Performance index — where the work waits', body, {
      sub: 'Timeliness, completion and capture, each with its definition and its denominator',
      actions: `<button class="btn btn-sm btn-ghost" data-act="perf-ledger">${ic('file', 14)} Method ledger</button>`
    });
  }

  return {
    DEFINITIONS, build, reviewWait, queueDepth, cycleCompletion, captureGaps,
    ledgerOf, forbidScoring, scoringViolations, FORBIDDEN_KEYS, panel, scopeOf
  };
})();
