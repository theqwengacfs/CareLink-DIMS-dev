/* ============================================================
   delegation.js — a handover is a dated, bounded grant of authority.

   What was wrong before: a handover was a packet of booleans
   (`supervisorApproved: true`, `status: 'active_reliever'`) written by whoever
   created it, with no date, no named approver, no end that anyone enforced, no
   way to revoke it, and no statement of what was actually handed over. In this
   file a delegation is an explicit grant:

     duties   an allowlist of what the reliever may do, not "the console"
     areas    exactly the ministry areas whose records are handed over
     window   from/to dates, no more than 60 days, inside the absent person's
              own approved leave
     approval a named supervisor, with a date, who is neither the absent person
              nor the reliever; a second decision is refused
     accept   the reliever accepts the duties, with a date
     revoke   a decision with a date and a reason, effective immediately
     history  append-only, oldest first

   Only an approved-and-accepted delegation inside its window grants anything.
   A legacy `handoverPackets` row is a record of what was written down; it is
   not authority, and nothing here reads one as if it were.
   ============================================================ */
const DELEGATION = (() => {
  const DUTIES = {
    'patients.view': 'See the patients in the handed-over areas',
    'visits.record': 'Record home visits in the handed-over areas',
    'support.issue': 'Record support issued in the handed-over areas',
    'reports.view': 'Read the departmental reports they already hold',
    'care.command': 'Use the clinical commands their own role holds',
  };
  const MAX_DAYS = 60;
  const STATUSES = ['draft', 'approved', 'active', 'expired', 'revoked', 'declined'];
  const day = (v) => {
    const s = String(v || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const d = new Date(s + 'T00:00:00Z');
    return Number.isNaN(d.getTime()) ? null : s;
  };
  const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
  /* The civil date in Nairobi, not the UTC date. Slicing a UTC instant ended a
     delegation at 03:00 EAT the following morning instead of midnight, so a
     reliever kept three extra hours of patient access on every handover, and
     the same defect opened the start a day early.

     This file loads BEFORE core.js, so dateOnly() does not exist yet when the
     closure is created. A `typeof dateOnly === 'function'` test here would be
     false forever and would silently restore the UTC slice — the exact silent
     fallback this change exists to remove. The resolution is therefore done at
     call time, against the required timezone, and with no UTC fallback. */
  const NAIROBI_OFFSET_MINUTES = 180; /* EAT is UTC+3 all year; Kenya has no DST */
  const civilDate = (instant) => {
    const d = new Date(instant);
    if (Number.isNaN(d.getTime())) return '';
    const shifted = new Date(d.getTime() + NAIROBI_OFFSET_MINUTES * 60000);
    return shifted.toISOString().slice(0, 10);
  };
  const today = (now) => civilDate(now || new Date().toISOString());
  const store = (db) => {
    if (!Array.isArray(db.delegations)) db.delegations = [];
    return db.delegations;
  };
  const find = (db, id) => store(db).find((d) => d && d.id === id) || null;
  /* One rule for comparing names, used everywhere a name is compared.
     String(undefined).toLowerCase() is the literal "undefined", so a record
     with an unset field matched an account whose username really is
     "undefined". Measured twice: such an account was shown both seeded
     handovers, and it could revoke a record whose supervisorUsername was
     missing. A comparison only means anything when both sides are names. */
  const sameName = (a, b) => {
    const clean = (v) => (v == null ? '' : String(v).trim().toLowerCase());
    const left = clean(a), right = clean(b);
    return Boolean(left) && left === right;
  };
  const byUsername = (db, username) =>
    (db.users || []).find((u) => u && String(u.username).toLowerCase() === String(username || '').toLowerCase()) || null;
  /* The approved leave that belongs to a person, as merged civil-date ranges.
     A leave row names an employee; a delegation names a user, and the only link
     between them is employees[].userId. Both sides are 'YYYY-MM-DD' strings, so
     the comparison is lexical and cannot drift with a timezone. Contiguous
     approved periods are merged, because applying for two back-to-back blocks
     is not a reason to lose the handover. */
  const addDay = (dayStr) => new Date(new Date(dayStr + 'T00:00:00Z').getTime() + 86400000)
    .toISOString().slice(0, 10);
  const approvedLeave = (db, user) => {
    const ids = new Set((db.employees || [])
      .filter((e) => e && e.userId && String(e.userId) === String(user.id)).map((e) => e.id));
    const rows = (Array.isArray(db.leaveRequests) ? db.leaveRequests : [])
      .filter((l) => l && l.status === 'approved' && ids.has(l.employeeId))
      .map((l) => ({ from: day(l.from), to: day(l.to) }))
      .filter((l) => l.from && l.to)
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
    const merged = [];
    for (const r of rows) {
      const last = merged[merged.length - 1];
      if (last && r.from <= addDay(last.to)) last.to = r.to > last.to ? r.to : last.to;
      else merged.push({ ...r });
    }
    return merged;
  };

  const note = (rec, action, by, at, extra = {}) => {
    rec.history = Array.isArray(rec.history) ? rec.history : [];
    rec.history.push({ action, at: at || new Date().toISOString(), by: by && by.username ? by.username : String(by || ''),
      byName: (by && by.name) || '', note: String(extra.note || '').slice(0, 400) });
    return rec;
  };

  /* The status is computed from the record and the clock, so a delegation that
     expired overnight is expired without anybody having to sweep the store. */
  function status(rec, now) {
    if (!rec) return 'missing';
    if (rec.revokedAt) return 'revoked';
    if (!rec.approval || !rec.approval.at) return 'draft';
    if (!rec.acceptance || !rec.acceptance.at) return 'awaiting_reliever';
    const d = today(now);
    if (d < rec.from) return 'approved';
    if (d > rec.to) return 'expired';
    return 'active';
  }

  function create(db, actor, input = {}, now) {
    if (!actor || !actor.id) return { ok: false, msg: 'A delegation needs an author.' };
    const absent = byUsername(db, input.absentUsername);
    const reliever = byUsername(db, input.relieverUsername);
    if (!absent) return { ok: false, msg: 'The person going on leave was not found.' };
    if (!reliever) return { ok: false, msg: 'The reliever was not found.' };
    /* A handover needs approved leave, and leave is held against an employee
       record. Without the employees[].userId link the refusal used to read "no
       approved leave covers these dates", which is true but sends a person to
       look for leave they may already have applied for. The two are different
       problems and are now distinguished. */
    const linkedEmployee = (Array.isArray(db.employees) ? db.employees : [])
      .some((e) => e && String(e.userId || '') === String(absent.id));
    if (!linkedEmployee)
      return { ok: false, msg: `${absent.name || absent.username} has no staff record linked to this login, so leave cannot be checked. An HR officer must link the account to the employee record first.` };
    if (absent.id === reliever.id) return { ok: false, msg: 'A person cannot relieve themselves.' };
    const from = day(input.from), to = day(input.to);
    if (!from || !to) return { ok: false, msg: 'Give the first and last day of the handover.' };
    if (to < from) return { ok: false, msg: 'The handover ends before it starts.' };
    if (daysBetween(from, to) + 1 > MAX_DAYS) return { ok: false, msg: `A handover may not run longer than ${MAX_DAYS} days; re-issue it.` };
    /* The window has to sit inside the absent person's own approved leave.
       This file's header has claimed that since the rewrite, but nothing
       enforced it: a handover could run its full ${MAX_DAYS} days for somebody
       who was not on leave at all. The handover is the only thing that widens
       patient visibility beyond a person's own role, so the widest grant in
       the system was being issued without the HR decision meant to justify it. */
    const leave = approvedLeave(db, absent);
    if (!leave.length)
      return { ok: false, msg: `No approved leave covers ${from} to ${to} for ${absent.name || absent.username}. A handover needs approved leave behind it.` };
    const inside = leave.some((l) => l.from <= from && to <= l.to);
    if (!inside) {
      const spans = leave.map((l) => `${l.from} to ${l.to}`).join('; ');
      return { ok: false, msg: `A handover must sit inside the absent person's own approved leave. Approved leave covers ${spans}.` };
    }
    const duties = Array.isArray(input.duties) ? [...new Set(input.duties.filter((d) => DUTIES[d]))] : [];
    if (!duties.length) return { ok: false, msg: 'Choose at least one duty that is being handed over.' };
    const areas = Array.isArray(input.areas) ? [...new Set(input.areas.filter(Boolean))] : [];
    if (!areas.length) return { ok: false, msg: 'A handover must name the ministry areas whose records are handed over.' };
    /* The delegator may only hand over areas that are actually the absent
       person's, so a handover cannot be used to widen somebody's reach. */
    const absentAreas = new Set(absent.areaIds || []);
    const outside = areas.filter((a) => !absentAreas.has(a));
    if (outside.length) return { ok: false, msg: `Only the absent person's own areas can be handed over (not ${outside.join(', ')}).` };
    const supervisor = input.supervisorUsername ? byUsername(db, input.supervisorUsername) : null;
    if (!supervisor) return { ok: false, msg: 'Name the supervisor who must approve this handover.' };
    if (supervisor.id === absent.id) return { ok: false, msg: 'The person going on leave cannot approve their own handover.' };
    if (supervisor.id === reliever.id) return { ok: false, msg: 'The reliever cannot approve the handover they would receive.' };
    const rec = {
      id: input.id || `DEL-${Date.now().toString(36).toUpperCase()}`,
      absentUsername: absent.username, absentName: absent.name || '',
      relieverUsername: reliever.username, relieverName: reliever.name || '',
      supervisorUsername: supervisor.username, supervisorName: supervisor.name || '',
      from, to, duties, areas,
      note: String(input.note || '').slice(0, 400),
      createdAt: new Date(now || Date.now()).toISOString(),
      createdBy: actor.username || actor.id,
      approval: null, acceptance: null, revokedAt: null, revocation: null,
      history: [],
    };
    note(rec, 'created', actor, rec.createdAt, { note: `${from} to ${to}; ${duties.length} duty(ies) in ${areas.length} area(s)` });
    store(db).unshift(rec);
    return { ok: true, rec };
  }

  const mayApprove = (actor) => Boolean(actor && (actor.roleId === 'hr' || actor.roleId === 'chief' ||
    (typeof RBAC !== 'undefined' && RBAC.has(actor, 'hr.leave.approve'))));

  function approve(db, actor, id, opts = {}) {
    const rec = find(db, id);
    if (!rec) return { ok: false, msg: 'That delegation was not found.' };
    /* A retained legacy row is history. It was written by the old packet model,
       which had no dates, duties or areas, so approving it would manufacture
       authority out of a row that never described any. */
    if (!wellFormed(rec))
      return { ok: false, msg: 'This retained record is not a dated delegation and cannot be approved; record a new handover.' };
    if (status(rec, opts.now) !== 'draft') return { ok: false, msg: 'Only a delegation awaiting approval can be approved.' };
    if (!actor) return { ok: false, msg: 'Approval needs a named approver.' };
    if (sameName(actor.username, rec.absentUsername))
      return { ok: false, msg: 'The person going on leave cannot approve their own handover.' };
    if (sameName(actor.username, rec.relieverUsername))
      return { ok: false, msg: 'The reliever cannot approve the handover they would receive.' };
    const named = sameName(actor.username, rec.supervisorUsername);
    if (!named && !mayApprove(actor)) return { ok: false, msg: 'Only the named supervisor or an HR approver may approve this handover.' };
    rec.approval = { at: new Date(opts.at || Date.now()).toISOString(), by: actor.username,
      byName: actor.name || '', roleId: actor.roleId || '', note: String(opts.note || '').slice(0, 400) };
    note(rec, 'approved', actor, rec.approval.at, { note: rec.approval.note });
    return { ok: true, rec };
  }

  function accept(db, actor, id, opts = {}) {
    const rec = find(db, id);
    if (!rec) return { ok: false, msg: 'That delegation was not found.' };
    if (!rec.approval || !rec.approval.at) return { ok: false, msg: 'The handover must be approved before the reliever accepts it.' };
    if (rec.revokedAt) return { ok: false, msg: 'This handover has been revoked.' };
    if (!actor || !sameName(actor.username, rec.relieverUsername))
      return { ok: false, msg: 'Only the named reliever can accept this handover.' };
    if (rec.acceptance && rec.acceptance.at) return { ok: false, msg: 'The handover has already been accepted; the first date stands.' };
    rec.acceptance = { at: new Date(opts.at || Date.now()).toISOString(), by: actor.username, byName: actor.name || '' };
    note(rec, 'accepted', actor, rec.acceptance.at, { note: opts.note });
    return { ok: true, rec };
  }

  function revoke(db, actor, id, opts = {}) {
    const rec = find(db, id);
    if (!rec) return { ok: false, msg: 'That delegation was not found.' };
    /* A retained entry from the old model has no approval, acceptance or history
       to revoke, and it grants nothing to revoke. It stays as history. */
    if (!rec.createdAt || !Array.isArray(rec.history))
      return { ok: false, msg: 'This retained entry is not a dated delegation and grants nothing; it is kept as history.' };
    if (rec.revokedAt) return { ok: false, msg: 'This handover was already revoked; the first revocation stands.' };
    const named = actor && (sameName(actor.username, rec.supervisorUsername) ||
      (typeof RBAC !== 'undefined' && (RBAC.has(actor, 'hr.leave.approve') || RBAC.has(actor, 'org.manage'))));
    if (!named) return { ok: false, msg: 'Only the named supervisor, an HR approver or an organisation administrator may revoke this handover.' };
    const reason = String(opts.reason || '').trim();
    if (!reason) return { ok: false, msg: 'Give a reason for revoking the handover; it is part of the record.' };
    rec.revokedAt = new Date(opts.at || Date.now()).toISOString();
    rec.revocation = { at: rec.revokedAt, by: actor.username, byName: actor.name || '', reason: reason.slice(0, 400) };
    note(rec, 'revoked', actor, rec.revokedAt, { note: reason });
    return { ok: true, rec };
  }

  /* What the person at this keyboard may do because somebody handed it to them,
     right now. Nothing else. */
  /* A record is well formed only if it carries the dates, duties and areas this
     file says a delegation is. Without that test, `d.duties.includes` throws on
     a bare `{id, from, to}` row, and more importantly a row missing its bounds
     can compare as active: `d > undefined` is false, so a window with no end
     reads as still running. Measured on the two retained rows in this
     workspace, which carry only id/from/to and stamping an approval on one was
     enough to make it compute as active. A malformed record is not a delegation
     and grants nothing. */
  const wellFormed = (d) => Boolean(d &&
    typeof d.absentUsername === 'string' && typeof d.relieverUsername === 'string' &&
    day(d.from) && day(d.to) && Array.isArray(d.duties) && Array.isArray(d.areas));
  function activeFor(db, user, now) {
    if (!db || !user || !user.username) return [];
    const uname = String(user.username).toLowerCase();
    return store(db).filter((d) => wellFormed(d) &&
      sameName(d.relieverUsername, user.username) && status(d, now) === 'active');
  }

  function grantFor(db, user, need, ctx = {}, now) {
    if (!user) return null;
    for (const d of activeFor(db, user, now)) {
      if (need && !d.duties.includes(need)) continue;
      if (ctx.areaId && !d.areas.includes(ctx.areaId)) continue;
      return d;
    }
    return null;
  }

  /* Record-level visibility for a delegated area. It is deliberately narrow:
     the person must already hold patient.list in their own role, the delegation
     must be active today, and the patient must be inside a handed-over area. */
  function patientInScope(db, user, patient, now) {
    if (!db || !user || !patient || !patient.areaId) return false;
    if (typeof RBAC !== 'undefined' && !RBAC.has(user, 'patient.list')) return false;
    return Boolean(grantFor(db, user, 'patients.view', { areaId: patient.areaId }, now));
  }

  function banner(db, user, now) {
    if (!db || !user) return null;
    const active = activeFor(db, user, now);
    if (!active.length) return null;
    const d = active[0];
    return {
      id: d.id,
      coveringFor: d.absentName || d.absentUsername,
      from: d.from, to: d.to,
      areas: d.areas.slice(), duties: d.duties.slice(),
      supervisor: d.supervisorName || d.supervisorUsername,
      text: `You are covering for ${d.absentName || d.absentUsername} until ${d.to}: ${d.duties.length} duty(ies) in ${d.areas.length} area(s). This access ends on that date and can be revoked before it.`,
    };
  }

  /* Every delegation this person can act on or must decide, for the view. */
  function list(db, user, now) {
    if (!db || !user) return [];
    const uname = String(user.username || '').trim().toLowerCase();
    if (!uname) return [];
    /* A retained legacy row may carry none of the three names, and
       String(undefined).toLowerCase() is the literal "undefined". Comparing
       that against a username means an account actually called "undefined"
       matches every such row - measured: it was shown both seeded handovers.
       The comparison is therefore made only against names the row really has. */
    return store(db).filter((d) => d && (sameName(d.absentUsername, uname) ||
      sameName(d.relieverUsername, uname) ||
      sameName(d.supervisorUsername, uname))).map((d) => ({ ...d, computedStatus: status(d, now) }));
  }

  /* ---- compatibility with the earlier, paused capability model ----------
     The old console offered "delegate these capabilities"; a capability is a
     role-level power and delegating one is an escalation, so that door stays
     shut. These keep the old call sites honest rather than silently granting. */
  const issuedBy = (user) => store(DB.db).filter((d) => d && sameName(d.absentUsername, user && user.username));
  const forUser = (user) => store(DB.db).filter((d) => d && sameName(d.relieverUsername, user && user.username));
  const issue = () => ({ ok: false, msg: 'Capabilities are not delegated. A handover grants named duties in named areas for a dated window; create one from Delegation & Role Handover.' });
  const revokeLegacy = (user, id, note = '') => {
    const rec = find(DB.db, id);
    if (!rec || !rec.createdAt || !rec.history) return { ok: false, msg: 'This retained entry is not a dated delegation and cannot be revoked here; it grants nothing.' };
    return revoke(DB.db, user, id, { reason: note || 'Revoked' });
  };
  /* ---- the printable signed handover -----------------------------------
     A handover is the one clinical authority document that leaves the screen:
     the person going on leave and the reliever both initial a paper copy, and
     that copy is what a supervisor is shown months later if access is
     questioned. So the printable form has to state what was actually granted,
     who decided it, and whether it was in force on the day it was printed -
     and it must refuse to print for somebody with no authority to see it.

     The rule is the same one FORMS.printable() applies to a paper form: the
     document is produced under the reader's own authority. `stamp` is the
     instant the document is printed, not the instant it was created, because a
     reprint of an expired handover must say expired. */
  const PRINT_ROLES = new Set(['chief', 'hr', 'coordinator', 'countyadmin', 'mcm', 'assistant', 'admin', 'director']);
  function printAuthority(db, user) {
    if (!user) return 'Sign in to print a handover.';
    const mine = list(db, user, new Date().toISOString());
    if (mine.length) return '';
    if (PRINT_ROLES.has(String(user.roleId || ''))) return '';
    if (typeof RBAC !== 'undefined' && RBAC.has(user, 'hr.leave.approve')) return '';
    return 'You may print only a handover you are part of, or one you supervise.';
  }

  /* The signer of a decision, or an explicit statement that there is none.
     Never a blank: a printed form with an empty approver line invites somebody
     to fill it in later and call the result signed. */
  const signerOf = (rec) => {
    if (rec && rec.approval && rec.approval.at)
      return { at: String(rec.approval.at).slice(0, 10), by: rec.approval.byName || rec.approval.by || '(not recorded)' };
    return { at: null, by: null };
  };

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function printable(db, user, id, opts = {}) {
    const refusal = printAuthority(db, user);
    if (refusal) return { ok: false, reason: refusal, html: '' };
    const rec = find(db, id);
    if (!rec) return { ok: false, reason: 'That handover does not exist.', html: '' };
    if (!wellFormed(rec)) return { ok: false, reason: 'This retained record is not a dated delegation, so there is nothing to sign.', html: '' };

    const stamp = opts.at || new Date().toISOString();
    const state = status(rec, stamp);
    const approval = signerOf(rec);
    const acceptance = rec.acceptance && rec.acceptance.at
      ? { at: String(rec.acceptance.at).slice(0, 10), by: rec.acceptance.byName || rec.acceptance.by }
      : { at: null, by: null };
    const duties = (rec.duties || []).map((d) => `<li>${esc(DUTIES[d] || d)} <span class="code">${esc(d)}</span></li>`).join('');
    const areas = (rec.areas || []).map((a) => `<li>${esc(a)}</li>`).join('');
    const history = (rec.history || []).map((h) => `<tr><td>${esc(String(h.at).slice(0, 16).replace('T', ' '))}</td>` +
      `<td>${esc(h.action)}</td><td>${esc(h.byName || h.by)}</td><td>${esc(h.note || '')}</td></tr>`).join('');
    /* A status that grants access and a status that does not must not look the
       same on paper. Only 'active' and 'approved' are stated without a warning;
       everything else carries one in the heading band. */
    /* Only 'active' grants. 'approved' is a real status in the lifecycle, but it
       means approved-and-not-yet-accepted, and printing the bare word on a
       signature sheet reads as though the transfer is live. The word is kept
       because it is the record's true state, and the sentence beside it says
       what the word does not. */
    const STATE_IN_WORDS = {
      active: 'in force',
      approved: 'approved but not yet accepted by the reliever, so it is not in force',
      awaiting_reliever: 'approved but not yet accepted by the reliever, so it is not in force',
      expired: 'past its end date and no longer in force',
      revoked: 'revoked',
      draft: 'still a draft: no supervisor has approved it, so it grants nothing',
      missing: 'not found',
    };
    const warning = state === 'active' ? ''
      : `<p class="warn"><strong>This handover was ${esc(state)} when printed${stamp.slice(0, 10) ? ` on ${esc(String(stamp).slice(0, 10))}` : ''} \u2014 ${esc(STATE_IN_WORDS[state] || 'it grants nothing in this state')}.</strong> ` +
        `${state === 'revoked' && rec.revocation ? `Revoked by ${esc(rec.revocation.byName || rec.revocation.by)}: ${esc(rec.revocation.reason)}` : ''}</p>`;

    /* The sheet is opened in a blank window, so it cannot borrow the app's
       stylesheet: without its own it prints as unformatted text, and a signature
       sheet that prints as unformatted text is a signature sheet somebody signs
       without reading the status line. It carries its own page setup instead. */
    const css = `
@page { size: A4; margin: 18mm 16mm; }
body { font-family: "Helvetica Neue", Arial, sans-serif; font-size: 10.5pt; color: #14181d; line-height: 1.45; }
h1 { font-size: 17pt; margin: 0 0 2mm; letter-spacing: .01em; }
h2 { font-size: 11pt; margin: 6mm 0 2mm; padding-bottom: 1mm; border-bottom: 1px solid #c8cdd3; }
p { margin: 0 0 2mm; }
.sub { color: #5a646f; font-size: 9.5pt; }
.warn { border: 1.5px solid #a8442a; background: #fdf3f0; padding: 3mm; margin: 3mm 0; }
table.grid { width: 100%; border-collapse: collapse; margin: 1mm 0 3mm; }
table.grid th, table.grid td { border: 1px solid #c8cdd3; padding: 1.8mm 2.2mm; text-align: left; vertical-align: top; }
table.grid th { background: #f1f3f5; font-weight: 600; width: 22%; }
table.sigs td.line { height: 11mm; border-bottom: 1px solid #14181d; }
ul { margin: 0 0 3mm; padding-left: 5mm; }
.foot { margin-top: 8mm; padding-top: 2mm; border-top: 1px solid #c8cdd3; color: #5a646f; font-size: 9pt; }
@media print { body { font-size: 10.5pt; } h2 { break-after: avoid; } table.grid { break-inside: avoid; } }
`;
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Handover of duties · ${esc(rec.id)}</title>
<style>${css}</style></head>
<body><div class="handover-doc" data-handover="${esc(rec.id)}" data-status="${esc(state)}">
  <h1>Handover of duties</h1>
  <p class="sub">LOMAMO Foundation Kenya · ${esc(rec.countyName || '')} · ${esc(rec.id)}</p>
  ${warning}
  <table class="grid">
    <tr><th>Person going on leave</th><td>${esc(rec.absentName || rec.absentUsername)}</td>
        <th>Reliever</th><td>${esc(rec.relieverName || rec.relieverUsername)}</td></tr>
    <tr><th>From</th><td>${esc(rec.from)}</td><th>To</th><td>${esc(rec.to)}</td></tr>
    <tr><th>Supervisor named</th><td>${esc(rec.supervisorName || rec.supervisorUsername)}</td>
        <th>Status when printed</th><td>${esc(state)}</td></tr>
    <tr><th>Approved</th><td>${approval.by ? `${esc(approval.by)}, ${esc(approval.at)}` : '<em>no approval recorded</em>'}</td>
        <th>Accepted by reliever</th><td>${acceptance.by ? `${esc(acceptance.by)}, ${esc(acceptance.at)}` : '<em>not accepted</em>'}</td></tr>
  </table>
  <h2>Duties handed over</h2><ul class="duties">${duties || '<li><em>none recorded</em></li>'}</ul>
  <h2>Records in these areas</h2><ul class="areas">${areas || '<li><em>none recorded</em></li>'}</ul>
  ${rec.note ? `<h2>Note</h2><p>${esc(rec.note)}</p>` : ''}
  <h2>History</h2>
  <table class="grid"><tr><th>At</th><th>Action</th><th>By</th><th>Note</th></tr>${history || '<tr><td colspan="4"><em>none recorded</em></td></tr>'}</table>
  <h2>Signatures</h2>
  <table class="grid sigs">
    <tr><th>Person going on leave</th><td class="line"></td><th>Date</th><td class="line"></td></tr>
    <tr><th>Reliever</th><td class="line"></td><th>Date</th><td class="line"></td></tr>
    <tr><th>Supervisor</th><td class="line"></td><th>Date</th><td class="line"></td></tr>
  </table>
  <p class="foot">Printed ${esc(String(stamp).slice(0, 16).replace('T', ' '))} by ${esc(user.name || user.username)}. ` +
      `The signatures above are written on paper; this document records the authority granted, not a captured signature.</p>
</div></body></html>`;
    /* The caller can say, in one line, that the copy it just made does not
       grant what the record's dates suggest. */
    const warn = state === 'active' ? ''
      : `This handover was ${state} when printed, so this copy is history, not authority.`;
    return { ok: true, html, rec, state, warn, reason: '' };
  }

  /* Expiry needs no sweep: status() is computed from today. Kept for callers. */
  const sweep = () => 0;

  return { DUTIES, STATUSES, MAX_DAYS, create, approve, accept, revoke, status, activeFor, grantFor,
    patientInScope, banner, list, find, store, issuedBy, forUser, issue, revokeLegacy, sweep,
    printable, printAuthority };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DELEGATION;
