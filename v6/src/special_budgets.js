/* ============================================================================
   special_budgets.js — special budget lines, the spend that belongs to them,
   what is evidenced, and where the month ends.

   The workspace already stored a `budgets` collection with a version label on
   each row. A label is not a history: the old rows were rewritten in place and
   nothing said which figure was in force, when a figure changed, or why. This
   module reads and writes budget lines so that:
   - a change never rewrites a figure: it appends a new version that names the
     one it replaced, the person, the date and the reason;
   - spend is not typed in: it is summed from transactions that already carry a
     county, a date, an amount and a budget line;
   - the evidence report lists the transactions that have no receipt or no
     payment reference, by department, without any patient detail;
   - the month-end view says what is committed and not yet paid, and how many
     days are left, and never forecasts a figure that was not registered.

   Limits: this is a client-side ledger over the workspace document, not a
   server-owned double-entry system. It cannot prove a payment happened, cannot
   stop an older client writing `budgets` directly, and its amounts are only as
   good as what was entered. Reconciliation here describes what is evidenced; it
   does not mark anything as audited or approved for spending.
   ============================================================================ */
const SPECIAL_BUDGETS = (() => {
  const COLLECTION = 'specialBudgetLines';
  const MAX_AMOUNT = 100000000;            /* one hundred million shillings: a sanity ceiling, not a policy */
  const OPEN_STATUSES = ['submitted', 'approved', 'committed', 'pending'];
  const EVIDENCE_CAPS = ['finance.report', 'cost.ledger'];

  const list = (db) => (db && Array.isArray(db[COLLECTION]) ? db[COLLECTION] : (db ? (db[COLLECTION] = []) : []));
  const clean = (s) => String(s == null ? '' : s).trim();
  const periodOf = (value) => clean(value).slice(0, 7);
  const isPeriod = (v) => /^\d{4}-\d{2}$/.test(clean(v));
  const fail = (msg, code = 'budget_denied', status = 400) => ({ ok: false, msg, code, status });
  const global = (u) => ['chief', 'president', 'director', 'program.admin'].includes(u && u.roleId);
  const inCounty = (u, countyId) => !!u && !!u.id && (u.countyId === countyId || global(u));
  const capsOf = (u) => {
    try { const p = RBAC.permsFor(u); return p instanceof Set ? p : new Set(Object.keys(p || {})); }
    catch (_e) { return new Set(); }
  };
  const can = (u, cap) => capsOf(u).has(cap);

  /* A department may read its own line; finance and chairs read the county. */
  function visible(user, rec) {
    if (!inCounty(user, rec.countyId)) return false;
    if (!rec.departmentId) return true;
    if (can(user, 'finance.budget.manage') || can(user, 'cost.ledger')) return true;
    return user.departmentId === rec.departmentId;
  }

  /* The line in force for a period: the highest version, never a rewritten one. */
  function current(db, { countyId, line, period }) {
    return list(db)
      .filter((r) => r && r.countyId === countyId && r.line === line && periodOf(r.period) === periodOf(period))
      .sort((a, b) => (b.version || 1) - (a.version || 1))[0] || null;
  }

  function versions(db, { countyId, line, period }) {
    return list(db)
      .filter((r) => r && r.countyId === countyId && r.line === line && periodOf(r.period) === periodOf(period))
      .sort((a, b) => (a.version || 1) - (b.version || 1));
  }

  function amend(db, user, payload = {}, options = {}) {
    const now = clean(options.now || new Date().toISOString());
    const countyId = clean(payload.countyId);
    const line = clean(payload.line);
    const period = periodOf(payload.period);
    const amount = Number(payload.amount);
    const reason = clean(payload.reason);
    if (!can(user, 'finance.budget.manage'))
      return fail('Only an officer with budget authority can set a special budget line.', 'budget_authority', 403);
    if (!inCounty(user, countyId)) return fail('That county is outside your scope.', 'budget_scope_denied', 403);
    if (!line) return fail('Name the budget line.');
    if (!isPeriod(period)) return fail('Choose the month this line covers.');
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_AMOUNT)
      return fail('Enter a whole-shilling amount between zero and the ledger ceiling.');
    const previous = current(db, { countyId, line, period });
    if (previous && amount === previous.amount)
      return { ok: true, rec: previous, duplicate: true, msg: 'That figure is already in force; no new version was written.' };
    if (previous && reason.length < 5)
      return fail('Changing a figure in force needs a reason, which is stored with the new version.');
    const rec = {
      id: `sbl-${countyId}-${line}-${period}-v${(previous ? (previous.version || 1) : 0) + 1}`,
      countyId, line, period,
      departmentId: clean(payload.departmentId) || (previous && previous.departmentId) || '',
      amount, currency: 'KES',
      version: (previous ? (previous.version || 1) : 0) + 1,
      supersedes: previous ? { id: previous.id, version: previous.version || 1, amount: previous.amount } : null,
      reason: reason || 'Initial figure for the month.',
      setBy: user.id, setByName: clean(user.name) || user.username || user.id,
      setAt: now,
      special: payload.special !== false,
    };
    list(db).push(rec);
    return { ok: true, rec, event: 'budget.line.versioned',
      patches: [{ c: COLLECTION, id: rec.id, set: JSON.parse(JSON.stringify(rec)) }] };
  }

  /* Spend is summed from the transactions already recorded; nothing is typed. */
  function spend(db, user, { countyId, period, line } = {}) {
    if (!inCounty(user, countyId)) return fail('That county is outside your scope.', 'budget_scope_denied', 403);
    if (!can(user, 'cost.view') && !can(user, 'finance.view'))
      return fail('Reading spend needs a finance or cost capability.', 'budget_spend_authority', 403);
    const p = periodOf(period);
    const rows = (db.transactions || []).filter((t) => t && t.countyId === countyId &&
      periodOf(t.date) === p && (!line || (t.budgetLine || t.category) === line));
    const sum = (rs) => rs.reduce((n, t) => n + (Number(t.amount) || 0), 0);
    const paid = rows.filter((t) => ['paid', 'reconciled'].includes(t.status));
    const open = rows.filter((t) => OPEN_STATUSES.includes(t.status) || !t.status);
    return {
      ok: true, countyId, period: p, line: line || '',
      count: rows.length, amount: sum(rows), paid: sum(paid), open: sum(open),
      missingReceipt: sum(rows.filter((t) => t.receipt !== true)),
      entries: rows,
    };
  }

  /* What the month's lines say against what the register records. Read-only. */
  function ledger(db, user, { countyId, period }) {
    if (!inCounty(user, countyId)) return fail('That county is outside your scope.', 'budget_scope_denied', 403);
    const p = periodOf(period);
    const lines = list(db).filter((r) => r && r.countyId === countyId && periodOf(r.period) === p)
      .filter((r) => visible(user, r));
    const latestByLine = new Map();
    for (const r of lines) {
      const key = r.line;
      const held = latestByLine.get(key);
      if (!held || (r.version || 1) > (held.version || 1)) latestByLine.set(key, r);
    }
    const rows = [...latestByLine.values()].map((r) => {
      const s = spend(db, user, { countyId, period: p, line: r.line });
      return {
        line: r.line, budget: r.amount, version: r.version, setBy: r.setByName, setAt: r.setAt,
        spend: s.ok ? s.amount : null, paid: s.ok ? s.paid : null,
        missingReceipt: s.ok ? s.missingReceipt : null,
        remaining: s.ok ? r.amount - s.paid : null,
        overBudget: s.ok ? s.paid > r.amount : false,
        spendReadable: s.ok, reason: s.ok ? '' : s.msg,
      };
    });
    return {
      ok: true, countyId, period: p, rows,
      totals: {
        budget: rows.reduce((n, r) => n + r.budget, 0),
        paid: rows.reduce((n, r) => n + (r.paid || 0), 0),
        remaining: rows.reduce((n, r) => n + (r.remaining || 0), 0),
      },
      overBudget: rows.filter((r) => r.overBudget).map((r) => r.line),
      note: 'Budget figures are the versions in force; spend is summed from recorded transactions. Neither proves a payment.',
    };
  }

  /* Evidence, not approval: which recorded payments have no receipt and no
     payment reference, by department, with no patient detail. */
  function evidenceAudit(db, user, { countyId, period } = {}) {
    if (!inCounty(user, countyId)) return fail('That county is outside your scope.', 'budget_scope_denied', 403);
    if (!EVIDENCE_CAPS.some((c) => can(user, c)))
      return fail('Reading the evidence audit needs a finance reporting capability.', 'budget_evidence_authority', 403);
    const p = periodOf(period);
    const rows = (db.transactions || []).filter((t) => t && t.countyId === countyId && periodOf(t.date) === p);
    const entries = rows.map((t) => ({
      id: t.id, no: t.no, date: clean(t.date).slice(0, 10), amount: Number(t.amount) || 0,
      currency: t.currency || 'KES', category: t.category || '', budgetLine: t.budgetLine || '',
      departmentId: t.departmentId || '', payee: t.payee || '', status: t.status || 'unrecorded',
      hasReceipt: t.receipt === true, hasPaymentReference: Boolean(clean(t.ref)),
    }));
    const missingReceipt = entries.filter((e) => !e.hasReceipt);
    const missingProof = entries.filter((e) => !e.hasPaymentReference);
    const byDepartment = {};
    for (const e of entries) {
      const key = e.departmentId || 'not recorded';
      byDepartment[key] = byDepartment[key] || { departmentId: key, count: 0, amount: 0, missingReceipt: 0, missingProof: 0 };
      const b = byDepartment[key];
      b.count++; b.amount += e.amount;
      if (!e.hasReceipt) b.missingReceipt++;
      if (!e.hasPaymentReference) b.missingProof++;
    }
    return {
      ok: true, countyId, period: p, entries,
      totals: {
        count: entries.length, amount: entries.reduce((n, e) => n + e.amount, 0),
        missingReceipt: missingReceipt.length, missingReceiptAmount: missingReceipt.reduce((n, e) => n + e.amount, 0),
        missingProof: missingProof.length, missingProofAmount: missingProof.reduce((n, e) => n + e.amount, 0),
      },
      byDepartment: Object.values(byDepartment),
      note: 'This lists what is missing from the record. It is not an audit opinion, an approval or evidence that money moved.',
    };
  }

  /* Where the month ends: committed and unpaid, days left, and no invented
     forecast — the only comparison is against the registered lines. */
  function monthEnd(db, user, { countyId, asOf } = {}) {
    if (!inCounty(user, countyId)) return fail('That county is outside your scope.', 'budget_scope_denied', 403);
    const today = clean(asOf || new Date().toISOString()).slice(0, 10);
    const p = periodOf(today);
    const [y, m] = p.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const daysRemaining = Math.max(0, lastDay - Number(today.slice(8, 10)));
    const rows = (db.transactions || []).filter((t) => t && t.countyId === countyId && periodOf(t.date) === p);
    const sum = (rs) => rs.reduce((n, t) => n + (Number(t.amount) || 0), 0);
    /* One list, not a second copy of it. These were two identical literals and
       nothing required them to stay identical: narrowing OPEN_STATUSES made the
       ledger's `open` and the month-end `committed` disagree about the same
       transactions, with no test to notice. */
    const committed = rows.filter((t) => OPEN_STATUSES.includes(t.status) || !t.status);
    const led = ledger(db, user, { countyId, period: p });
    return {
      ok: true, countyId, period: p, asOf: today, daysRemaining,
      committed: sum(committed), committedCount: committed.length,
      paid: sum(rows.filter((t) => ['paid', 'reconciled'].includes(t.status))),
      registeredBudget: led.ok ? led.totals.budget : null,
      overBudget: led.ok ? led.overBudget : [],
      note: 'Committed is what the register records as not yet paid. No forecast is estimated; compare against the registered lines only.',
    };
  }

  return { COLLECTION, MAX_AMOUNT, periodOf, isPeriod, amend, current, versions, spend, ledger, evidenceAudit, monthEnd, visible, list };
})();
