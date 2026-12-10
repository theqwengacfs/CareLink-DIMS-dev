/* ============================================================
   progress_bars.js — W8 · how far along, and how that is known
   (batch 5, v6.11.15). Prompt 20.

   Two progress bars were asked for: TB treatment against regimen length, and
   the program cycle against the PDCA cycle. Both look like a percentage. The
   work was deciding which percentage is *entitled to exist*, because a progress
   bar is the most confident thing on a page — a filled green line reads as
   success even when it is measuring the wrong thing.

   So:

     * a TB bar is drawn only where the register holds **both** a start date and
       an expected completion date. Those two dates are the regimen, recorded by
       the clinician who prescribed it. Q4 (official regimen lengths) is still
       unanswered, so this module **does not encode 6 months, 4 months or any
       other protocol length** — it reads the length the clinician recorded.
       That is not a workaround; it is the only defensible source until the
       programme states one.
     * a cycle bar is drawn only where the register holds an opening date and a
       planned length. The length is the care plan's own `plannedDays` — an
       estimate the case manager wrote and signed, not a policy constant.
     * where the expected date has passed and the record is still open, the bar
       is **overdue** and says by how much. It is never quietly capped at 100%
       as though finishing were the same as arriving.
     * a treatment that was **interrupted** is marked interrupted, not
       "almost complete". The distinction between "nearly done" and "stopped"
       is the whole clinical point.

   And the bar never stands alone: every one carries its basis in words beneath
   it, because a bar without a denominator is decoration.
   ============================================================ */

const TREATMENT_PROGRESS = (() => {
  const DAY = 86400000;
  const iso = d => String(d || '').slice(0, 10);
  const parse = d => {
    const t = Date.parse(d || '');
    return isFinite(t) ? t : null;
  };
  const daysBetween = (a, b) => {
    const A = parse(a), B = parse(b);
    if (A === null || B === null) return null;
    return Math.round((B - A) / DAY);
  };
  const today = () => iso(new Date().toISOString());
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

  /* --- TB treatment ------------------------------------------------------
     Every figure comes from the two dates on the record. Where either is
     missing the answer is `available:false` with the reason, never a bar at an
     assumed regimen. */
  function tb(user, patient) {
    const c = (patient && patient.clinical) || {};
    const started = iso(c.tbTreatmentStartedAt || c.tbStarted);
    const expected = iso(c.tbExpectedCompletionAt || c.tbExpectedCompletion);
    const screened = String(c.tbScreen || '');
    const onTreatment = /on anti-tb|confirmed/i.test(screened) || !!started;

    if (!onTreatment)
      return { available: false, reason: 'This record is not on TB treatment, so there is no regimen to measure.', basis: '' };

    if (!started || !expected)
      return {
        available: false,
        /* Named so the reader knows what to record, not just that something is
           missing. */
        reason: !started && !expected ? 'Neither a treatment start date nor an expected completion date is recorded.'
          : !started ? 'The treatment start date is not recorded, only the expected completion date.'
            : 'The expected completion date is not recorded, only the start date.',
        missing: !started ? 'start' : 'completion',
        basis: 'A regimen length has to come from the record. The programme has not stated official regimen lengths, so none is assumed here.'
      };

    const totalDays = daysBetween(started, expected);
    if (totalDays === null || totalDays <= 0)
      return { available: false, reason: 'The recorded completion date is not after the start date, so the regimen length cannot be read.', basis: '' };

    const elapsed = Math.max(0, daysBetween(started, today()));
    const remaining = daysBetween(today(), expected);
    const pct = clamp(Math.round((elapsed / totalDays) * 100), 0, 100);
    const overdue = elapsed > totalDays;
    const overdueDays = overdue ? elapsed - totalDays : 0;
    const interrupted = /interrupt|stop|suspend|default/i.test(String(c.tbTreatmentHistory || c.tbStatus || ''));

    return {
      available: true,
      kind: String(c.tbType || 'TB'),
      startedAt: started,
      expectedAt: expected,
      totalDays,
      elapsedDays: elapsed,
      remainingDays: remaining,
      pct,
      overdue,
      overdueDays,
      interrupted,
      /* The percentages carry their own qualification so a template cannot
         print a bare number and lose the meaning. */
      label: interrupted ? 'Interrupted' : overdue ? 'Past the expected completion date' : `${pct}% of the recorded regimen`,
      tone: interrupted ? 'crit' : overdue ? 'warn' : pct >= 80 ? 'ok' : '',
      basis: `Regimen of ${totalDays} days recorded from ${started} to ${expected}. Day ${elapsed} of ${totalDays}.` +
        (overdue ? ` The expected completion date passed ${overdueDays} day${overdueDays === 1 ? '' : 's'} ago and the record is still open.` : ''),
      caveat: 'The length is what the prescriber recorded, not a programme protocol: official regimen lengths have not been stated, so none is assumed.'
    };
  }

  /* --- programme cycle --------------------------------------------------- */
  function cycle(user, patient) {
    const start = iso((patient && (patient.cycleStartedAt || patient.carePlanStartedAt)) || (patient && patient.intake));
    const planned = Number((patient && (patient.plannedDays || (patient.carePlan && patient.carePlan.expectedDays))) || 0);
    const status = String((patient && patient.status) || '');
    const closed = ['discharged'].includes(status);

    if (closed && !start)
      return { available: false, reason: 'This cycle has closed and no opening date is recorded, so the cycle length cannot be measured.', basis: '' };

    if (!start || !planned)
      return {
        available: false,
        reason: !start ? 'No cycle opening date is recorded.' : 'No planned cycle length is recorded on the care plan.',
        missing: !start ? 'start' : 'plan',
        basis: 'A cycle bar needs the care plan\'s own expected length. The programme default is not substituted for a plan that did not state one.'
      };

    const elapsed = Math.max(0, daysBetween(start, today()));
    const pct = clamp(Math.round((elapsed / planned) * 100), 0, 100);
    const overdue = elapsed > planned && !closed;
    const extension = status === 'extension';

    return {
      available: true,
      startedAt: start,
      plannedDays: planned,
      elapsedDays: elapsed,
      remainingDays: planned - elapsed,
      pct: closed ? 100 : pct,
      closed,
      overdue,
      overdueDays: overdue ? elapsed - planned : 0,
      extension,
      label: closed ? 'Cycle closed' : extension ? 'Extended beyond the plan' : overdue ? 'Past the planned length' : `${pct}% of the planned cycle`,
      tone: closed ? 'ok' : extension ? 'warn' : overdue ? 'warn' : pct >= 80 ? 'info' : '',
      basis: `Planned ${planned} days from ${start}. Day ${elapsed} of ${planned}.` +
        (overdue ? ` ${elapsed - planned} day${elapsed - planned === 1 ? '' : 's'} beyond the plan, and the cycle is still open.` : ''),
      caveat: 'The planned length is the care plan\'s own estimate for this person, not a programme constant.'
    };
  }

  /* --- aggregate ---------------------------------------------------------
     A count of bars in each state, so a manager can see how much of the cohort
     the bars actually describe. The `unmetered` figure is the important one:
     it is the number of people whose treatment cannot be measured, and
     pretending otherwise is how a dashboard starts lying. */
  function cohort(user) {
    const rows = (typeof repo !== 'undefined' && repo.patientList) ? repo.patientList(user) : [];
    const out = {
      tb: { total: 0, available: 0, overdue: 0, interrupted: 0, unmetered: 0, unmeteredReasons: {} },
      cycle: { total: 0, available: 0, overdue: 0, closed: 0, unmetered: 0, unmeteredReasons: {} }
    };
    const onTreatment = rows.filter(p => {
      const c = p.clinical || {};
      return /on anti-tb|confirmed/i.test(String(c.tbScreen || '')) || c.tbTreatmentStartedAt;
    });
    for (const p of onTreatment) {
      out.tb.total++;
      const r = tb(user, p);
      if (r.available) {
        out.tb.available++;
        if (r.overdue) out.tb.overdue++;
        if (r.interrupted) out.tb.interrupted++;
      } else {
        out.tb.unmetered++;
        const k = r.reason;
        out.tb.unmeteredReasons[k] = (out.tb.unmeteredReasons[k] || 0) + 1;
      }
    }
    const inCycle = rows.filter(p => ['active', 'extension', 'discharge_recommended', 'discharged'].includes(p.status));
    for (const p of inCycle) {
      out.cycle.total++;
      const r = cycle(user, p);
      if (r.available) {
        out.cycle.available++;
        if (r.overdue) out.cycle.overdue++;
        if (r.closed) out.cycle.closed++;
      } else {
        out.cycle.unmetered++;
        const k = r.reason;
        out.cycle.unmeteredReasons[k] = (out.cycle.unmeteredReasons[k] || 0) + 1;
      }
    }
    return out;
  }

  /* --- presentation ------------------------------------------------------
     One bar, always with its basis and its caveat. No percentage is ever
     rendered without the sentence that says what it is a percentage *of*. */
  function bar(r, opts = {}) {
    if (!r || !r.available) {
      return `<div class="prog-absent">
        <div class="xs muted"><b>No bar is drawn</b> — ${esc((r && r.reason) || 'the register does not hold what this needs.')}</div>
        ${r && r.basis ? `<div class="xs muted" style="margin-top:2px">${esc(r.basis)}</div>` : ''}
      </div>`;
    }
    const width = r.pct;
    return `<div class="prog">
      <div class="prog-head"><b class="small">${esc(r.label || '')}</b>${opts.showKind && r.kind ? `<span class="xs muted"> · ${esc(r.kind)}</span>` : ''}</div>
      <div class="progress ${r.tone || ''}"><i style="width:${width}%"></i></div>
      <div class="xs muted" style="margin-top:4px">${esc(r.basis)}</div>
      ${opts.showCaveat !== false ? `<div class="xs" style="margin-top:2px;color:#92400e">${esc(r.caveat || '')}</div>` : ''}
    </div>`;
  }

  /* The patient-record panel. Shows both bars, or says why one is absent. */
  function panel(user, patient) {
    if (!patient) return '';
    const t = tb(user, patient);
    const c = cycle(user, patient);
    if (!t.available && !c.available) return '';
    return card('Progress', `<div class="grid g2">
        <div>${bar(t, { showKind: true })}</div>
        <div>${bar(c)}</div>
      </div>`, {
      sub: 'Each bar states what it measures and where its length came from',
      tight: true
    });
  }

  /* The cohort view: what the bars cover, stated honestly. */
  function cohortPanel(user) {
    const k = cohort(user);
    const line = (label, o) => {
      const pctOf = o.total ? Math.round((o.available / o.total) * 100) : 0;
      return {
        label, total: o.total, measured: o.available, unmetered: o.unmetered,
        coverage: pctOf, overdue: o.overdue,
        reasons: Object.entries(o.unmeteredReasons || {}).sort((a, b) => b[1] - a[1])
      };
    };
    const rows = [line('TB treatment', k.tb), line('Programme cycle', k.cycle)];
    return card('Progress coverage — how much of the cohort these bars can actually describe', table([
      { label: 'Measure', render: r => `<b class="small">${esc(r.label)}</b>` },
      { label: 'In scope', cls: 'num', render: r => `<span class="mono">${r.total}</span>` },
      { label: 'Bar can be drawn', cls: 'num', render: r => `<span class="mono">${r.measured}</span> <span class="xs muted">${r.coverage}%</span>` },
      { label: 'No bar', cls: 'num', render: r => `<span class="mono">${r.unmetered}</span>` },
      { label: 'Past the recorded end', cls: 'num', render: r => r.overdue ? `<span class="mono" style="color:#991b1b">${r.overdue}</span>` : `<span class="xs muted">none</span>` },
      { label: 'Why there is no bar', render: r => r.reasons.length ? `<span class="xs">${r.reasons.map(([why, n]) => esc(why) + ' (' + n + ')').join('<br>')}</span>` : `<span class="xs muted">every record can be measured</span>` }
    ], rows, { compact: true }), {
      sub: 'A bar that cannot be drawn is a gap in the register, and is counted as one rather than hidden',
      foot: '<span class="xs">Coverage is not a quality score. It says how much of the cohort these bars describe, so a reader does not mistake a small measured group for the whole programme.</span>'
    });
  }

  return { tb, cycle, cohort, bar, panel, cohortPanel };
})();
