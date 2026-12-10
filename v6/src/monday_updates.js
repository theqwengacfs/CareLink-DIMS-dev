/* ============================================================================
   monday_updates.js — the departmental update register for the Monday
   Management Meeting.

   What this replaces: the meeting used to be "processed" by a client rule that
   turned undecided proposals into decisions and directives. That is paused, and
   in its place each department now records an update that a named officer
   submits, that a named chair accepts, holds or does not accept on a stated
   date, and that can be corrected without erasing what it said.

   What this deliberately does not do:
   - it does not record attendance, and nothing here can invent a figure;
   - it does not claim the meeting processed, dispatched or resolved anything —
     the only "assessment" it shows is the registered status of each department
     update;
   - it is not server authorization. The register lives in the workspace
     document like the rest of the Monday record, so the same server-side
     scoping limits apply, and an older client or a direct write can bypass
     these rules.

   Hospital/Clinical Services is not an ordinary department row: `medical`
   carries a dedicated update, and the page says so, because the hospital
   ministry report is the one the meeting cannot proceed without.
   ============================================================================ */
const MONDAY_UPDATES = (() => {
  const COLLECTION = 'mondayDepartmentUpdates';
  /* The clinical department records the dedicated hospital ministry update; the
     hospital coordination desk is required too, and both are called out. */
  const HOSPITAL_DEPTS = ['medical', 'hospital'];
  const HOSPITAL_DEPT = 'medical';
  const OUTCOMES = ['accepted', 'held', 'not_accepted'];
  const OUTCOME_LABEL = { accepted:'Accepted', held:'Held for change', not_accepted:'Not accepted' };
  const MIN_SUMMARY = 20, MAX_SUMMARY = 4000, MIN_REASON = 5;
  const CHAIRS = new Set(['chief','president','director','program.admin','countyadmin','mcm','assistant']);
  const GLOBAL = new Set(['chief','president','director','program.admin']);

  const list = (db) => (db && Array.isArray(db[COLLECTION]) ? db[COLLECTION] : (db ? (db[COLLECTION] = []) : []));
  const clean = (s) => String(s == null ? '' : s).trim();
  const pad = (n) => String(n).padStart(2, '0');

  /* The meeting Monday for any date; a Monday is its own week. */
  function weekOf(value) {
    const s = clean(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const d = new Date(s + 'T00:00:00Z');
    if (isNaN(d)) return '';
    const shift = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - shift);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  const isStaff = (u) => !!(u && u.id && u.status === 'active' && u.active !== false && !u.unconfirmed);
  const inCounty = (u, countyId) => isStaff(u) && (u.countyId === countyId || GLOBAL.has(u.roleId));
  const isChair = (u, countyId) => inCounty(u, countyId) && CHAIRS.has(u.roleId);
  const deptName = (id) => (typeof DEPARTMENTS !== 'undefined' ? (DEPARTMENTS.find((d) => d.id === id) || {}).name : '') || id;

  const find = (db, { countyId, week, departmentId }) =>
    (db[COLLECTION] || []).find((r) => r && r.countyId === countyId && r.week === week && r.departmentId === departmentId) || null;

  const fail = (msg, code = 'monday_update_denied') => ({ ok: false, msg, code });
  const ok = (rec, msg, duplicate = false) => ({ ok: true, rec, msg, duplicate });

  /* One submission per department per Monday. A second submission is an
     amendment: the earlier text is kept, so a corrected update never erases the
     wording a decision was taken on. */
  function submit(db, user, payload = {}, options = {}) {
    const countyId = clean(payload.countyId);
    const week = weekOf(payload.week);
    const departmentId = clean(payload.departmentId);
    const summary = clean(payload.summary);
    if (!inCounty(user, countyId)) return fail('This county is outside your staff scope.', 'monday_update_scope_denied');
    if (!week) return fail('Choose the meeting Monday this update belongs to.', 'monday_update_week_invalid');
    if (!(typeof DEPARTMENTS !== 'undefined' ? DEPARTMENTS.some((d) => d.id === departmentId) : false))
      return fail('Choose a registered department.', 'monday_update_department_invalid');
    const selfDept = clean(user.departmentId);
    if (departmentId !== selfDept && !isChair(user, countyId))
      return fail('You can submit an update for your own department only; a chair or the county office can record another department\u2019s update.', 'monday_update_not_your_department');
    if (summary.length < MIN_SUMMARY) return fail(`An update needs at least ${MIN_SUMMARY} characters so the meeting has something to decide on.`);
    if (summary.length > MAX_SUMMARY) return fail('That update is too long; split it and submit the rest separately.');

    const existing = find(db, { countyId, week, departmentId });
    const now = options.now || new Date().toISOString();
    const entry = { by:user.id, byName:clean(user.name) || user.username || user.id, at:now, note:clean(payload.note) || 'Resubmitted by the department' };
    if (existing) {
      const decided = existing.status && existing.status !== 'submitted';
      if (decided && !isChair(user, countyId))
        return fail('This update has already been decided. Ask the chair to correct it, so the change is recorded against the decision.', 'monday_update_decided');
      if (existing.summary === summary) return ok(existing, 'That is exactly the text already recorded; nothing was changed.', true);
      existing.corrections = [...(existing.corrections || []), { ...entry, previousSummary: existing.summary }];
      existing.summary = summary;
      existing.submittedBy = entry.by; existing.submittedByName = entry.byName;
      existing.submittedAt = now; existing.version = (existing.version || 1) + 1;
      existing.updatedAt = now; existing.updatedBy = entry.by;
      existing.amendedAfterDecision = Boolean(decided);
      return ok(existing, 'The corrected update is recorded, and the wording it replaced is kept.');
    }
    const rec = {
      id: `mdu-${countyId}-${week}-${departmentId}`,
      countyId, week, departmentId,
      hospital: HOSPITAL_DEPTS.includes(departmentId),
      summary,
      status: 'submitted',
      submittedBy: entry.by, submittedByName: entry.byName, submittedAt: now,
      decision: null, decisions: [], corrections: [],
      version: 1, createdAt: now, createdBy: entry.by, updatedAt: now, updatedBy: entry.by,
    };
    list(db).push(rec);
    return ok(rec, departmentId === HOSPITAL_DEPT
      ? 'The hospital and clinical update is recorded for this sitting.'
      : 'The departmental update is recorded for this sitting.');
  }

  /* A decision is the chair's, dated and named, with a reason whenever the
     update is not accepted. Holding is the only outcome that can be revisited
     by a later decision; the first acceptance or refusal stands. */
  function decide(db, user, payload = {}, options = {}) {
    const countyId = clean(payload.countyId);
    const week = weekOf(payload.week);
    const departmentId = clean(payload.departmentId);
    const outcome = clean(payload.outcome);
    const reason = clean(payload.reason);
    if (!isChair(user, countyId)) return fail('Only the meeting chair or the county office can decide a departmental update.', 'monday_update_chair_required');
    if (!OUTCOMES.includes(outcome)) return fail('Choose accepted, held or not accepted.', 'monday_update_outcome_invalid');
    if (outcome !== 'accepted' && reason.length < MIN_REASON)
      return fail('A held or refused update needs a stated reason, because the department has to be able to answer it.');
    const rec = find(db, { countyId, week, departmentId });
    if (!rec) return fail('No update has been submitted for that department this week.', 'monday_update_missing');
    if (rec.status === outcome) return ok(rec, `That update is already ${OUTCOME_LABEL[outcome].toLowerCase()}.`, true);
    if (rec.status !== 'submitted' && rec.status !== 'held')
      return fail('This update has already been decided; a first acceptance or refusal is not reopened here.', 'monday_update_already_decided');
    const now = options.now || new Date().toISOString();
    const decision = {
      outcome, at: now, by: user.id, byName: clean(user.name) || user.username || user.id,
      roleId: user.roleId, reason, version: rec.version || 1,
      supersedes: rec.decision ? { outcome: rec.decision.outcome, at: rec.decision.at, by: rec.decision.by } : null,
    };
    rec.decisions = [...(rec.decisions || []), decision];
    rec.status = outcome;
    rec.decision = { outcome, at: now, by: decision.by, byName: decision.byName, roleId: user.roleId, reason };
    rec.updatedAt = now; rec.updatedBy = user.id;
    return ok(rec, `${deptName(departmentId)} update ${OUTCOME_LABEL[outcome].toLowerCase()}.`);
  }

  /* Corrections carry a note and never delete the earlier text. */
  function correct(db, user, payload = {}, options = {}) {
    const countyId = clean(payload.countyId);
    const week = weekOf(payload.week);
    const departmentId = clean(payload.departmentId);
    const note = clean(payload.note);
    const summary = clean(payload.summary);
    if (!inCounty(user, countyId)) return fail('This county is outside your staff scope.', 'monday_update_scope_denied');
    const rec = find(db, { countyId, week, departmentId });
    if (!rec) return fail('No update has been submitted for that department this week.', 'monday_update_missing');
    const author = clean(rec.submittedBy) === clean(user.id);
    if (!author && !isChair(user, countyId))
      return fail('Only the officer who submitted this update, or the chair, can correct it.', 'monday_update_correction_denied');
    if (note.length < MIN_REASON) return fail('A correction needs a short note saying what changed and why.');
    if (!summary && !note) return fail('Nothing to correct.');
    const now = options.now || new Date().toISOString();
    const entry = { by: user.id, byName: clean(user.name) || user.username || user.id, at: now, note };
    if (summary) {
      if (summary.length < MIN_SUMMARY || summary.length > MAX_SUMMARY) return fail('The corrected text is outside the accepted length.');
      entry.previousSummary = rec.summary;
      rec.summary = summary;
    }
    rec.corrections = [...(rec.corrections || []), entry];
    rec.updatedAt = now; rec.updatedBy = user.id;
    rec.amendedAfterDecision = Boolean(rec.decision) || Boolean(rec.amendedAfterDecision);
    rec.version = (rec.version || 1) + 1;
    return ok(rec, 'The correction is recorded against this update; the earlier record is kept.');
  }

  function command(db, user, name, payload = {}, options = {}) {
    if (!isStaff(user)) return fail('A signed-in staff account is required.', 'monday_update_staff_required', 403);
    if (name === 'submit') return submit(db, user, payload, options);
    if (name === 'decide') return decide(db, user, payload, options);
    if (name === 'correct') return correct(db, user, payload, options);
    return fail('Unknown update command.', 'monday_update_command_unknown');
  }

  /* The register for one sitting: every department, whether it submitted, what
     was decided and when, and which departments are missing. The hospital row is
     called out separately. Counts are of registered rows only — nothing here
     counts attendees, patients or figures. */
  function sitting(db, { countyId, week } = {}) {
    const w = weekOf(week);
    const departments = (typeof DEPARTMENTS !== 'undefined' ? DEPARTMENTS : []).map((d) => {
      const rec = find(db, { countyId, week: w, departmentId: d.id });
      return {
        departmentId: d.id, name: d.name, hospital: HOSPITAL_DEPTS.includes(d.id),
        submitted: Boolean(rec), status: rec ? rec.status : 'missing',
        submittedBy: rec ? rec.submittedByName : '', submittedAt: rec ? rec.submittedAt : '',
        decidedBy: rec && rec.decision ? rec.decision.byName : '', decidedAt: rec && rec.decision ? rec.decision.at : '',
        decisionReason: rec && rec.decision ? rec.decision.reason : '',
        summary: rec ? rec.summary : '', corrections: rec ? (rec.corrections || []).length : 0,
        amendedAfterDecision: !!(rec && rec.amendedAfterDecision), version: rec ? rec.version : 0,
      };
    });
    const counts = { submitted: 0, accepted: 0, held: 0, not_accepted: 0, missing: 0 };
    for (const row of departments) counts[row.status] = (counts[row.status] || 0) + 1;
    const hospitalRows = departments.filter((d) => d.hospital);
    return {
      countyId, week: w, departments, counts,
      missing: departments.filter((d) => !d.submitted).map((d) => d.departmentId),
      hospitalMissing: hospitalRows.some((d) => !d.submitted),
      hospitalMissingNames: hospitalRows.filter((d) => !d.submitted).map((d) => d.name),
      /* The only indicator this register can honestly offer. */
      indicator: `${counts.accepted} accepted · ${counts.held} held · ${counts.not_accepted} not accepted · ${counts.missing} missing`,
      note: 'Counts are of registered departmental updates only. This is not attendance, not a resolution and not a claim that the meeting processed anything.',
    };
  }

  return { COLLECTION, HOSPITAL_DEPT, OUTCOMES, OUTCOME_LABEL, weekOf, command, submit, decide, correct, sitting, find, isChair, inCounty, list };
})();

const MONDAY_UPDATES_UI = {
  statusBadge(status) {
    const map = { submitted: ['Submitted', 'b-info'], accepted: ['Accepted', 'b-ok'], held: ['Held for change', 'b-warn'], not_accepted: ['Not accepted', 'b-err'], missing: ['Missing', 'b-neutral'] };
    const [label, cls] = map[status] || ['Unknown', 'b-neutral'];
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  },

  section(user, { countyId, week }) {
    const s = MONDAY_UPDATES.sitting(DB.db, { countyId, week });
    const chair = MONDAY_UPDATES.isChair(user, countyId);
    const ownDept = String(user.departmentId || '');
    const rows = s.departments.map((d) => ({
      ...d,
      actions: [
        (!d.submitted && (chair || d.departmentId === ownDept))
          ? `<button class="btn btn-xs btn-soft" data-act="monday-dept-open" data-county="${esc(countyId)}" data-week="${esc(s.week)}" data-dept="${esc(d.departmentId)}">Record update</button>` : '',
        (d.submitted && (chair || d.departmentId === ownDept))
          ? `<button class="btn btn-xs btn-ghost" data-act="monday-dept-open" data-county="${esc(countyId)}" data-week="${esc(s.week)}" data-dept="${esc(d.departmentId)}">Correct</button>` : '',
        (d.submitted && chair && (d.status === 'submitted' || d.status === 'held'))
          ? `<button class="btn btn-xs btn-ghost" data-act="monday-dept-decide-open" data-county="${esc(countyId)}" data-week="${esc(s.week)}" data-dept="${esc(d.departmentId)}">Decide</button>` : '',
      ].filter(Boolean).join(' '),
    }));
    return `<div class="alert info" style="margin-bottom:14px">${ic('clipboard',16)}
        <div><b>Departmental updates · ${esc(countyName(countyId))} · week of ${esc(s.week)}</b>
          <div class="xs">${esc(s.indicator)}. ${esc(s.note)}</div></div>
      </div>
      ${s.hospitalMissing ? `<div class="alert warn" style="margin-bottom:14px">${ic('alert',16)}<div><b>Hospital and clinical update is missing.</b>
        <div class="xs">Awaiting: ${esc(s.hospitalMissingNames.join(' and '))}. The clinical department records the dedicated hospital ministry update, and the sitting is not complete without it.</div></div></div>` : ''}
      ${table([
        { label: 'Department', render: r => `<b>${esc(r.name)}</b>${r.hospital ? ` <span class="badge b-warn">Dedicated hospital update</span>` : ''}${r.corrections ? `<div class="xs muted">${r.corrections} correction${r.corrections === 1 ? '' : 's'}${r.amendedAfterDecision ? ' · amended after decision' : ''}</div>` : ''}` },
        { label: 'State', render: r => MONDAY_UPDATES_UI.statusBadge(r.status) },
        { label: 'Submitted', render: r => r.submitted ? `<span class="small">${esc(r.submittedBy)}</span><div class="xs muted">${esc(String(r.submittedAt).slice(0, 16).replace('T', ' '))}</div>` : '<span class="xs muted">No update recorded</span>' },
        { label: 'Decision', render: r => r.decidedAt ? `<span class="small">${esc(MONDAY_UPDATES.OUTCOME_LABEL[r.status] || r.status)} · ${esc(r.decidedBy)}</span><div class="xs muted">${esc(String(r.decidedAt).slice(0, 10))}${r.decisionReason ? ' · ' + esc(r.decisionReason) : ''}</div>` : '<span class="xs muted">No decision recorded</span>' },
        { label: 'Update', render: r => r.summary ? `<div class="small">${esc(r.summary.length > 220 ? r.summary.slice(0, 220) + '…' : r.summary)}</div>` : '' },
        { label: 'Action', render: r => r.actions },
      ], rows)}
      <div class="xs muted" style="margin-top:8px">Submitting an update is not an approval. Only the chair accepts, holds or refuses one, and every decision keeps the name, role and date of the person who made it. Nothing on this page records attendance or claims the meeting resolved anything.</div>`;
  },
};
