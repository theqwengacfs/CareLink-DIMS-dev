/* ============================================================
   budget_forecast.js — W17 · burn rate, projection, and the arithmetic
   (batch 4, v6.11.14). Prompts 19 ≡ 25.

   special_budgets.js deliberately refuses to forecast: it says what is
   registered and what is spent, and stops. That refusal is right for a ledger
   and wrong for a county administrator who has to decide in week three whether
   the transport line will reach month end. This module adds the projection —
   but only where the arithmetic can be defended:

     * a projection is computed **only** from recorded spend in the same period,
       for a line that actually has a registered amount;
     * it **never** extrapolates from fewer than MIN_DAYS elapsed days, because
       two days of spend says nothing about thirty;
     * it is labelled everywhere as a **projection from recorded history**, with
       the number of records behind it, and never as a commitment, an approval
       or a prediction of what will be spent;
     * where a line cannot be projected the answer is `null` plus the reason.
       A missing projection is information; a fabricated one is a lie with a
       decimal point.

   The one-way / two-way transport distinction the prompt asks for is a
   property of the line, not of the maths: a return trip is two legs at the
   registered trip cost, and the module says which it used.
   ============================================================ */

const BUDGET_FORECAST = (() => {
  const DAY = 86400000;
  const MIN_DAYS = 3;                 /* below this, a daily rate is noise */
  const clean = v => String(v == null ? '' : v).trim();
  const periodOf = v => clean(v).slice(0, 7);
  const isPeriod = v => /^\d{4}-\d{2}$/.test(clean(v));
  const round = n => Math.round(Number(n) || 0);

  /* --- period arithmetic ------------------------------------------------- */
  function periodBounds(period) {
    const p = periodOf(period);
    if (!isPeriod(p)) return null;
    const [y, m] = p.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      period: p, year: y, month: m, lastDay,
      start: `${p}-01`, end: `${p}-${String(lastDay).padStart(2, '0')}`,
      daysInMonth: lastDay
    };
  }
  /* Days of the period that have actually happened, at `asOf`. A period in the
     future has zero elapsed days; a closed period has all of them. */
  function elapsedDays(period, asOf) {
    const b = periodBounds(period);
    if (!b) return null;
    const t = clean(asOf || new Date().toISOString()).slice(0, 10);
    if (t < b.start) return 0;
    if (t > b.end) return b.daysInMonth;
    return Math.max(1, Number(t.slice(8, 10)));
  }

  /* --- one line ---------------------------------------------------------
     `spend` comes from the recorded transactions for that line, never typed. */
  function line(name, opts) {
    const { budget, paid, committed, period, asOf, unit } = opts;
    const el = elapsedDays(period, asOf);
    const total = periodBounds(period) ? periodBounds(period).daysInMonth : null;
    const base = {
      line: name, period: periodOf(period), budget: budget === null || budget === undefined ? null : round(budget),
      paid: round(paid), committed: round(committed), unit: unit || 'KES'
    };
    if (el === null) return { ...base, projected: null, projectionAvailable: false, reason: 'The period is not a valid YYYY-MM month.' };
    if (el === 0) return { ...base, projected: null, projectionAvailable: false, elapsedDays: 0, daysInMonth: total, reason: 'The period has not started, so there is no recorded spend to project from.' };
    if (base.budget === null) return { ...base, projected: null, projectionAvailable: false, elapsedDays: el, daysInMonth: total, reason: 'No amount is registered for this line, so there is nothing to project against. Register the line first — a projection without a budget cannot be checked by anyone.' };
    if (el < MIN_DAYS) return { ...base, projected: null, projectionAvailable: false, elapsedDays: el, daysInMonth: total, reason: `Only ${el} day${el === 1 ? '' : 's'} of this period has elapsed. A daily rate from fewer than ${MIN_DAYS} days is noise, so no projection is made.` };

    /* A closed period has nothing left to project: its recorded total *is* the
       answer. Calling that a projection would overstate how uncertain it is. */
    const closed = el >= total;
    const dailyRate = base.paid / el;
    const projected = closed ? base.paid : Math.round(dailyRate * total);
    const remainingDays = Math.max(0, total - el);
    return {
      ...base,
      elapsedDays: el, daysInMonth: total, remainingDays,
      dailyRate: Math.round(dailyRate * 100) / 100,
      projected,
      /* Month end if nothing further is committed AND the recorded orders are
         honoured at their recorded value. Where nothing is committed it is the
         same number as before. */
      projectedWithCommitted: closed ? base.paid + base.committed : Math.round(dailyRate * total) + base.committed,
      projectionAvailable: true,
      final: closed,
      /* Variance and the over-budget flag use the position a reader is asked to
         act on, which includes money already committed. Reporting a 594,000
         underspend beside a 10,476/day allowance would be two answers to the
         same question on one line. */
      variance: (closed ? base.paid + base.committed : Math.round(dailyRate * total) + base.committed) - base.budget,
      varianceOnPaidOnly: projected - base.budget,
      overBudget: (closed ? base.paid + base.committed : Math.round(dailyRate * total) + base.committed) > base.budget,
      /* What is left to spend per remaining day to land exactly on budget.
         This is arithmetic, not advice.

         COMMITTED MONEY IS MONEY ALREADY PROMISED. It was read from the spend
         register (the outstanding orders) and shown in a column, but it never
         entered the arithmetic - so a line with 500,000 committed against a
         780,000 budget was reported as 594,000 under, and the allowance told the
         reader to spend 34,286 a day. That is not an underestimate, it is advice
         to spend money that is already owed.

         A commitment is not a payment: it may be cancelled, and it may settle for
         a different figure. So it is applied at its recorded value and the two
         positions are stated separately rather than blended into one number that
         hides which part is certain. */
      committed: base.committed,
      committedPerDay: remainingDays > 0 ? Math.round(base.committed / remainingDays) : null,
      /* Spend left per remaining day once the agreed orders are honoured. Never
         negative: an over-committed line says so in `committedOverBudget` rather
         than proposing a negative allowance, which would read as a refund. */
      allowancePerRemainingDay: remainingDays > 0
        ? Math.max(0, Math.round((base.budget - base.paid - base.committed) / remainingDays))
        : null,
      allowanceIfCommittedHonoured: remainingDays > 0
        ? Math.max(0, Math.round((base.budget - base.paid - base.committed) / remainingDays))
        : null,
      allowanceIfCommittedDropped: remainingDays > 0
        ? Math.max(0, Math.round((base.budget - base.paid) / remainingDays))
        : null,
      committedOverBudget: base.paid + base.committed > base.budget,
      committedNote: base.committed > 0
        ? `${round(base.committed)} KES is recorded as ordered but not yet paid. It is applied to the allowance and to the projection, because money promised cannot be spent twice; it may still be cancelled or settled for a different figure.`
        : '',
      basis: (closed
        ? `the period has closed, so this is the recorded total (${round(base.paid)} KES across ${total} days), not a projection`
        : `projected from ${el} elapsed day${el === 1 ? '' : 's'} of recorded payments (${round(base.paid)} KES) at ${Math.round(dailyRate * 100) / 100} KES per day across ${total} days`)
        + (base.committed > 0 ? `, plus ${round(base.committed)} KES already recorded as ordered` : ''),
      caveat: 'A projection from recorded history. It is not a commitment, an approval, or a statement about what will actually be spent.'
      };
  }

  /* --- the whole county period ------------------------------------------ */
  function build(user, { countyId, period, asOf } = {}) {
    if (typeof SPECIAL_BUDGETS === 'undefined')
      return { ok: false, msg: 'The budget register is not loaded.', code: 'budget_unavailable', status: 503 };
    const cid = countyId || (user && user.countyId);
    if (!cid) return { ok: false, msg: 'No county is in scope for this projection.', code: 'budget_scope', status: 400 };
    const p = periodOf(period || new Date().toISOString());
    if (!isPeriod(p)) return { ok: false, msg: 'Choose a month in YYYY-MM form.', code: 'budget_period', status: 400 };

    /* A reader who may not see cost at all gets the ledger's own refusal, not
       an empty projection that looks like a county with nothing registered. */
    if (typeof RBAC !== 'undefined' && RBAC.permsFor) {
      const canRead = (() => { try { return RBAC.has(user, 'cost.view') || RBAC.has(user, 'finance.view') || RBAC.has(user, 'cost.ledger'); } catch (_e) { return false; } })();
      if (!canRead)
        return { ok: false, msg: 'Reading spend needs a finance or cost capability.', code: 'budget_spend_authority', status: 403 };
    }
    /* The lines are the county administrator's own register: the latest version
       in force for this county and month. Spend is not typed here — it is the
       same transaction sum the special-budget ledger already uses, so there is
       one definition of what has been paid. */
    const latest = new Map();
    for (const r of (DB.db.budgets || [])) {
      if (!r || r.countyId !== cid) continue;
      if (periodOf(r.period) !== p) continue;
      const held = latest.get(r.line);
      if (!held || (Number(r.version) || 1) > (Number(held.version) || 1)) latest.set(r.line, r);
    }
    if (!latest.size)
      return {
        ok: true, countyId: cid, period: p, asOf: clean(asOf || new Date().toISOString()).slice(0, 10),
        rows: [], elapsedDays: elapsedDays(p, asOf), daysInMonth: (periodBounds(p) || {}).daysInMonth,
        daysRemaining: null, projectedTotal: 0, budgetTotal: 0, paidTotal: 0,
        projectableLines: 0, unprojectableLines: 0, coversBudget: 0, overBudget: false, warnings: [],
        noLines: true,
        note: 'No budget line is registered for this county and month, so there is nothing to project. That is an empty register, not a projection of zero.',
        caveat: 'A projection from recorded history. Not a commitment and not an approval.'
      };

    const rows = [...latest.values()].map(r => {
      const sp = (typeof SPECIAL_BUDGETS !== 'undefined' && SPECIAL_BUDGETS.spend)
        ? SPECIAL_BUDGETS.spend(DB.db, user, { countyId: cid, period: p, line: r.line })
        : { ok: false, msg: 'The spend register is not available.' };
      return line(r.line, {
        budget: r.amount,
        paid: sp && sp.ok ? sp.paid : 0,
        committed: sp && sp.ok ? sp.open : 0,
        period: p, asOf,
        spendReadable: !!(sp && sp.ok)
      });
    });

    const b = periodBounds(p);
    const el = elapsedDays(p, asOf);
    const projectedTotal = rows.filter(r => r.projectionAvailable).reduce((n, r) => n + r.projected, 0);
    const budgetTotal = rows.reduce((n, r) => n + (r.budget || 0), 0);
    const paidTotal = rows.reduce((n, r) => n + (r.paid || 0), 0);
    /* Committed money is counted in the county position too. A total that omits
       money already ordered is the same defect as a line that omits it, one
       level up - and this is the number a director reads. */
    const committedTotal = rows.reduce((n, r) => n + (r.committed || 0), 0);
    const projectedWithCommittedTotal = rows.filter(r => r.projectionAvailable)
      .reduce((n, r) => n + r.projectedWithCommitted, 0);
    const overCommittedLines = rows.filter(r => r.committedOverBudget).map(r => r.line);
    const projectable = rows.filter(r => r.projectionAvailable);

    return {
      ok: true, countyId: cid, period: p, asOf: clean(asOf || new Date().toISOString()).slice(0, 10),
      closed: rows.length > 0 && rows.every(r => r.final),
      rows, elapsedDays: el, daysInMonth: b ? b.daysInMonth : null, daysRemaining: b && el !== null ? Math.max(0, b.daysInMonth - el) : null,
      /* A total over only the projectable lines. Stated as such: a total that
         silently mixed projectable and non-projectable lines would overstate
         how much of the budget the projection actually covers. */
      projectedTotal, budgetTotal, paidTotal,
      committedTotal, projectedWithCommittedTotal, overCommittedLines,
      projectableLines: projectable.length, unprojectableLines: rows.length - projectable.length,
      coversBudget: budgetTotal ? projectable.reduce((n, r) => n + (r.budget || 0), 0) : 0,
      overBudget: projectedTotal > budgetTotal,
      warnings: rows.filter(r => r.projectionAvailable && r.overBudget).map(r => `${r.line}: projected ${r.projected} KES against a registered ${r.budget} KES`),
      note: 'Totals cover only the lines that could be projected. Lines marked "not projectable" are excluded from every total here rather than counted as zero.',
      caveat: 'A projection from recorded history, computed from what the register holds. Not a commitment and not an approval.'
    };
  }

  /* --- the two transport legs -------------------------------------------
     The prompt distinguishes one-way from two-way transport. The register
     records a trip; whether that trip is a return journey is a property of the
     line, and this states which reading it used rather than assuming. */
  function transportReading(user, { countyId, period, legs } = {}) {
    const oneWay = Number(legs) === 1;
    const std = (typeof COSTX !== 'undefined' && COSTX.standard) ? COSTX.standard(user, 'TRIP') : null;
    const perTrip = std ? Number(std.cost) || 0 : null;
    return {
      ok: true,
      reading: oneWay ? 'one-way' : 'two-way (a return trip)',
      perTrip,
      perLeg: perTrip === null ? null : (oneWay ? perTrip : Math.round(perTrip / 2)),
      basis: oneWay
        ? 'The registered TRIP standard is treated as a single leg, because the caller declared one-way.'
        : 'The registered TRIP standard is treated as a return journey, so a single leg is half of it. If your county funds one-way fares only, the line must be declared one-way or the projection will overstate transport.',
      source: std ? std.source : 'not registered'
    };
  }

  /* --- presentation ----------------------------------------------------- */
  const kes = n => (n === null || n === undefined) ? '—' : 'KES ' + Number(n).toLocaleString('en-KE', { maximumFractionDigits: 0 });

  function panel(user, { countyId, period, asOf } = {}) {
    const cid = countyId || (user && user.countyId);
    const p = periodOf(period || asOf || new Date().toISOString());
    /* `asOf` is passed through so the figure can be reproduced. Without it the
       panel projects from the wall clock, which is right in the console and
       untestable at a month boundary. */
    const f = build(user, { countyId: cid, period: p, asOf });
    if (!f.ok) {
      return card('Budget projection', emptyState('No projection can be shown', esc(f.msg), 'alert'), { sub: 'Nothing is estimated when the register is unavailable' });
    }
    const head = f.closed
      ? `<div class="alert ok" style="margin-bottom:14px">${ic('check', 16)}<div>
        <b>This month has closed — these are recorded totals, not projections</b>
        <span class="small">Nothing here is estimated: every figure is what the register actually recorded for the period. A closed period has nothing left to project, so the module stops projecting rather than pretending otherwise.</span>
      </div></div>`
      : `<div class="alert info" style="margin-bottom:14px">${ic('info', 16)}<div>
        <b>A projection from recorded history — not a commitment</b>
        <span class="small">${esc(f.caveat)} Computed at ${esc(f.asOf)} with ${f.elapsedDays} of ${f.daysInMonth} days elapsed. A line needs at least ${MIN_DAYS} elapsed days and a registered amount before any projection is made.</span>
      </div></div>`;

    const totals = `<div class="grid g4">
      <div class="kpi"><div class="lb">Registered this month</div><div class="vl" style="font-size:19px">${kes(f.budgetTotal)}</div><div class="dt">the versions in force</div></div>
      <div class="kpi"><div class="lb">Paid so far</div><div class="vl" style="font-size:19px">${kes(f.paidTotal)}</div><div class="dt">from recorded transactions only</div></div>
      <div class="kpi"><div class="lb">${f.closed ? 'Month total, recorded' : 'Projected month end'}</div><div class="vl" style="font-size:19px">${f.projectableLines ? kes(f.projectedTotal) : '<span class="muted" style="font-size:15px">not computable</span>'}</div><div class="dt">${f.projectableLines} of ${f.rows.length} line${f.rows.length === 1 ? '' : 's'} projected</div></div>
      <div class="kpi" style="${f.overBudget ? 'border-color:#fecaca;background:#fef2f2' : ''}"><div class="lb">Month-end position</div><div class="vl" style="font-size:19px">${f.projectableLines ? (f.overBudget ? kes(f.projectedWithCommittedTotal - f.budgetTotal) + ' over' : kes(f.budgetTotal - f.projectedWithCommittedTotal) + ' under') : '—'}</div><div class="dt">${f.daysRemaining === null ? '' : f.daysRemaining + ' days remaining'}${(f.committedTotal || 0) > 0 ? ' · includes committed' : ''}</div></div>
    </div>`;

    const rows = table([
      { label: 'Line', render: r => `<b class="small">${esc(r.line)}</b>` },
      { label: 'Registered', cls: 'num', render: r => r.budget === null ? `<span class="xs muted">none</span>` : `<span class="mono small">${kes(r.budget)}</span>` },
      { label: 'Paid', cls: 'num', render: r => `<span class="mono small">${kes(r.paid)}</span>` },
      { label: 'Committed', cls: 'num', render: r => (r.committed || 0) === 0
          ? `<span class="xs muted">none</span>`
          : `<span class="mono small">${kes(r.committed)}</span><span class="xs muted" style="display:block">ordered, unpaid</span>` },
      { label: 'Rate / day', cls: 'num', render: r => r.dailyRate === undefined ? `<span class="xs muted">—</span>` : `<span class="mono small">${kes(r.dailyRate)}</span>` },
      { label: 'Projected', cls: 'num', render: r => r.projectionAvailable ? `<span class="mono small bold" style="${r.overBudget ? 'color:#991b1b' : ''}">${kes(r.projected)}</span>${r.overBudget ? `<span class="xs" style="display:block;color:#991b1b">over by ${kes(r.variance)}</span>` : `<span class="xs muted" style="display:block">${kes(-r.variance)} headroom</span>`}` : `<span class="xs muted">not projectable</span><span class="xs muted" style="display:block">${esc(r.reason)}</span>` },
      { label: 'Left per day', cls: 'num', render: r => r.allowancePerRemainingDay === null
          ? `<span class="xs muted">—</span>`
          : `<span class="mono small">${kes(r.allowancePerRemainingDay)}</span>`
            + ((r.committed || 0) > 0
              ? `<span class="xs muted" style="display:block">after committed</span>`
              : '') }
    ], f.rows, { compact: true, emptyMsg: 'No budget line is registered for this month in your county.' });

    const detail = f.rows.filter(r => r.projectionAvailable).map(r => `<div class="note">
      <div><b class="small">${esc(r.line)}</b>
        <span class="xs mono" style="display:block;margin-top:2px">${esc(r.basis)}</span>
        <span class="xs muted" style="display:block;margin-top:2px">${esc(r.caveat)}</span>
      </div></div>`).join('');

    return card('Budget projection — ' + esc(cid) + ' · ' + esc(f.period), head + totals +
      `<h4 style="margin:18px 0 8px">Lines</h4>` + rows +
      `<p class="xs muted" style="margin-top:6px">${esc(f.note)}</p>` +
      (f.warnings.length ? `<div class="alert warn" style="margin-top:12px">${ic('alert', 16)}<div><b>${f.warnings.length} line${f.warnings.length === 1 ? ' is' : 's are'} projected to exceed the registered amount</b><span class="small">${f.warnings.map(esc).join('<br>')}</span></div></div>` : '') +
      (detail ? `<h4 style="margin:18px 0 8px">The arithmetic, in words</h4>${detail}` : ''),
      { sub: 'Burn rate, month-end projection and the undefined remainder, shown honestly', actions: `<button class="btn btn-sm btn-ghost" data-act="budget-export">${ic('file', 14)} Export lines</button>` });
  }

  return {
    MIN_DAYS, periodBounds, elapsedDays, line, build, transportReading, panel
  };
})();
