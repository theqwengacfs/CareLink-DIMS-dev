/* ============================================================================
   episodes.js — a hospital episode is a dated record, not a form category.

   The problem this answers: the workspace had "inpatient" and "outpatient"
   form types, and the hospital desk used to print them as if they were current
   admission status. A form says what someone wrote on a day; it does not say
   whether the patient is in a bed now. This register holds an episode: admitted
   on a date, at a named facility, by a named officer; discharged on a date with
   an outcome, or cancelled because the record was made in error. The current
   status is derived from those dates and nothing else.

   Reading is scoped by `RBAC.patientVisible`. Recording is deliberately narrow:
   admitting needs `care.manage` and discharging needs
   `patient.discharge.approve`, which in this build only the MCM seats hold.

   Limits, stated rather than implied: this is a CareLink record, not the
   facility's. It does not read the hospital's system, cannot prove a patient is
   physically in a bed, and an absence of an episode means the status is
   unknown — never "outpatient".
   ============================================================================ */
const EPISODES = (() => {
  const COLLECTION = 'hospitalEpisodes';
  const OUTCOMES = ['recovered', 'referred', 'absconded', 'died', 'other'];
  const OUTCOME_LABEL = { recovered:'Recovered', referred:'Referred on', absconded:'Left against advice', died:'Died', other:'Other outcome' };
  const MAX_EPISODE_DAYS = 400;

  const list = (db) => (db && Array.isArray(db[COLLECTION]) ? db[COLLECTION] : (db ? (db[COLLECTION] = []) : []));
  const clean = (s) => String(s == null ? '' : s).trim();
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(clean(s).slice(0, 10)) && !isNaN(new Date(clean(s).slice(0, 10) + 'T00:00:00Z'));
  const today = (options) => clean(options.now || new Date().toISOString()).slice(0, 10);
  const days = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
  const fail = (msg, code = 'episode_denied') => ({ ok: false, msg, code });

  const forPatient = (db, patientId) => list(db).filter((e) => e && e.patientId === patientId);
  const open = (db, patientId) => forPatient(db, patientId).find((e) => e.status === 'inpatient') || null;
  /* The most recent episode is the one admitted latest; two episodes opened on
     the same date are ordered by when each was recorded, so the answer does not
     depend on an identifier. */
  const latest = (db, patientId) => forPatient(db, patientId)
    .map((e, i) => ({ e, i }))
    .sort((a, b) =>
      String(b.e.admittedAt).localeCompare(String(a.e.admittedAt)) ||
      String(b.e.recordedAt || '').localeCompare(String(a.e.recordedAt || '')) ||
      b.i - a.i)[0]?.e || null;

  /* inpatient | outpatient | deceased | unknown — derived, never stored. */
  function categorize(db, patientId) {
    const patient = (db.patients || []).find((p) => p.id === patientId);
    if (!patient) return { status: 'unknown', episode: null, reason: 'That patient is not in the register.' };
    const current = open(db, patientId);
    if (current) return { status: 'inpatient', episode: current, reason: `Admitted ${current.admittedAt} at ${current.facility}.` };
    const last = latest(db, patientId);
    if (!last) return {
      status: 'unknown', episode: null,
      reason: 'No admission episode has been recorded here. A form type or a referral category is not current admission status; check the facility record.',
    };
    if (last.status === 'discharged' && last.dischargeOutcome === 'died')
      return { status: 'deceased', episode: last, reason: `The last episode ended in death on ${last.dischargedAt}.` };
    return { status: 'outpatient', episode: last, reason: last.status === 'cancelled'
      ? `The only episode was cancelled on ${last.cancelledAt}: ${last.cancelReason}.`
      : `The last episode was closed on ${last.dischargedAt} (${OUTCOME_LABEL[last.dischargeOutcome] || last.dischargeOutcome}).` };
  }

  /* The one rule the rest of the application should ask before treating someone
     as an inpatient. Refusal is the default. */
  function inpatientOnly(db, patientId) {
    const c = categorize(db, patientId);
    if (c.status === 'inpatient') return { allowed: true, episode: c.episode, reason: c.reason };
    return { allowed: false, episode: c.episode, status: c.status,
      reason: c.status === 'unknown'
        ? 'Inpatient-only support is not issued: current admission status is unknown for this patient.'
        : `Inpatient-only support is not issued: this patient is recorded as ${c.status}.` };
  }

  function patch(rec) {
    return { c: COLLECTION, id: rec.id, set: JSON.parse(JSON.stringify(rec)) };
  }

  function admit(db, user, payload = {}, options = {}) {
    const now = clean(options.now || new Date().toISOString());
    const patientId = clean(payload.patientId);
    const patient = (db.patients || []).find((p) => p.id === patientId);
    if (!patient) return fail('That patient is not in the register.', 'episode_patient_missing');
    if (!RBAC.can(user, 'care.manage', { patientId }).ok) return fail('Only an officer with clinical command authority can record an admission.', 'episode_admission_authority');
    if (!RBAC.patientVisible(user, patient)) return fail('That patient is outside your scope.', 'episode_scope_denied', 403);
    const current = open(db, patientId);
    if (current) return fail(`This patient is already recorded as an inpatient since ${current.admittedAt} at ${current.facility}.`, 'episode_already_inpatient');
    const facility = clean(payload.facility), ward = clean(payload.ward);
    if (facility.length < 3) return fail('Name the facility the patient was admitted to.');
    if (facility.length > 160 || ward.length > 80) return fail('That facility or ward name is too long.');
    const admittedAt = clean(payload.admittedAt).slice(0, 10) || today(options);
    if (!isDate(admittedAt)) return fail('Enter the admission date as a real date.');
    if (admittedAt > today(options)) return fail('An admission cannot be dated in the future.');
    if (days(admittedAt, today(options)) > MAX_EPISODE_DAYS)
      return fail(`An episode older than ${MAX_EPISODE_DAYS} days cannot be opened here; use the historical record instead.`);
    const rec = {
      id: `epi-${patientId}-${admittedAt}-${Math.random().toString(36).slice(2, 8)}`,
      patientId, countyId: patient.countyId || user.countyId || '', areaId: patient.areaId || '',
      facility, ward,
      admittedAt, admittedBy: user.id, admittedByName: clean(user.name) || user.username || user.id,
      recordedAt: now,
      status: 'inpatient',
      dischargedAt: null, dischargedBy: null, dischargeOutcome: null,
      cancelledAt: null, cancelReason: null,
      history: [{ event: 'admitted', at: now, by: user.id, byName: clean(user.name) || user.id, detail: `${facility}${ward ? ' · ' + ward : ''}` }],
      version: 1,
    };
    list(db).push(rec);
    return { ok: true, rec, event: 'episode.admitted', patches: [patch(rec)] };
  }

  function discharge(db, user, payload = {}, options = {}) {
    const now = clean(options.now || new Date().toISOString());
    const rec = list(db).find((e) => e && e.id === clean(payload.id)) || null;
    if (!rec) return fail('That episode was not found.', 'episode_missing');
    const patient = (db.patients || []).find((p) => p.id === rec.patientId);
    if (!patient || !RBAC.patientVisible(user, patient)) return fail('That episode is outside your scope.', 'episode_scope_denied', 403);
    if (!RBAC.can(user, 'patient.discharge.approve', { patientId: rec.patientId }).ok)
      return fail('Only an officer with discharge authority can close an episode.', 'episode_discharge_authority');
    if (rec.status !== 'inpatient') return fail(`That episode is already ${rec.status === 'cancelled' ? 'cancelled' : 'closed'}; a first discharge is not reopened here.`, 'episode_not_open');
    const dischargedAt = clean(payload.dischargedAt).slice(0, 10) || today(options);
    if (!isDate(dischargedAt)) return fail('Enter the discharge date as a real date.');
    if (dischargedAt > today(options)) return fail('A discharge cannot be dated in the future.');
    if (dischargedAt < rec.admittedAt) return fail('A discharge cannot predate the admission.');
    const outcome = clean(payload.outcome);
    if (!OUTCOMES.includes(outcome)) return fail('Choose how the episode ended.');
    const note = clean(payload.note);
    if (note.length > 1000) return fail('That note is too long.');
    if (outcome === 'other' && note.length < 3) return fail('Describe the other outcome.');
    rec.status = 'discharged';
    rec.dischargedAt = dischargedAt; rec.dischargedBy = user.id;
    rec.dischargedByName = clean(user.name) || user.id;
    rec.dischargeOutcome = outcome; rec.dischargeNote = note; rec.dischargeRecordedAt = now;
    rec.history = [...(rec.history || []), { event: 'discharged', at: now, by: user.id, byName: clean(user.name) || user.id, detail: `${dischargedAt} · ${OUTCOME_LABEL[outcome]}` }];
    rec.version = (rec.version || 1) + 1;
    return { ok: true, rec, event: 'episode.discharged', patches: [patch(rec)] };
  }

  function cancel(db, user, payload = {}, options = {}) {
    const now = clean(options.now || new Date().toISOString());
    const rec = list(db).find((e) => e && e.id === clean(payload.id)) || null;
    if (!rec) return fail('That episode was not found.', 'episode_missing');
    const patient = (db.patients || []).find((p) => p.id === rec.patientId);
    if (!patient || !RBAC.patientVisible(user, patient)) return fail('That episode is outside your scope.', 'episode_scope_denied', 403);
    if (!RBAC.can(user, 'care.manage', { patientId: rec.patientId }).ok)
      return fail('Only an officer with clinical command authority can cancel an episode.', 'episode_cancel_authority');
    if (rec.status !== 'inpatient') return fail('Only an open episode can be cancelled; a closed episode stays as history.', 'episode_not_open');
    const reason = clean(payload.reason);
    if (reason.length < 5) return fail('Say why this admission record was made in error.');
    rec.status = 'cancelled';
    rec.cancelledAt = now; rec.cancelledBy = user.id; rec.cancelledByName = clean(user.name) || user.id;
    rec.cancelReason = reason;
    rec.history = [...(rec.history || []), { event: 'cancelled', at: now, by: user.id, byName: clean(user.name) || user.id, detail: reason }];
    rec.version = (rec.version || 1) + 1;
    return { ok: true, rec, event: 'episode.cancelled', patches: [patch(rec)] };
  }

  function command(db, user, name, payload = {}, options = {}) {
    if (!user || !user.id) return fail('A signed-in account is required.', 'episode_staff_required', 403);
    if (name === 'admit') return admit(db, user, payload, options);
    if (name === 'discharge') return discharge(db, user, payload, options);
    if (name === 'cancel') return cancel(db, user, payload, options);
    return fail('Unknown episode command.', 'episode_command_unknown');
  }

  /* What the hospital desk may say: only episodes the reader can see. Patients
     with no episode at all are counted separately and named as unknown. */
  function desk(db, user) {
    const patients = (db.patients || []).filter((p) => RBAC.patientVisible(user, p));
    const episodes = list(db).filter((e) => patients.some((p) => p.id === e.patientId));
    const inpatients = episodes.filter((e) => e.status === 'inpatient');
    const unknown = patients.filter((p) => !episodes.some((e) => e.patientId === p.id));
    return {
      visiblePatients: patients.length,
      inpatients: inpatients.map((e) => ({
        id: e.id, patientId: e.patientId, facility: e.facility, ward: e.ward,
        admittedAt: e.admittedAt, admittedByName: e.admittedByName,
      })),
      inpatientCount: inpatients.length,
      unknownCount: unknown.length,
      note: 'Counts are of episodes recorded in CareLink that you can see. They are not a ward census, and a patient with no episode may be in a bed — the facility record is the authority.',
    };
  }

  /* The desk answers "who is recorded as being in a bed now". This answers the
     next question - what happened to that admission, who recorded it and who
     ended it - which the patient card could only answer one patient at a time.
     A cancelled admission stays visibly cancelled: it is never shown as a
     discharge, because "we opened this by mistake" and "the patient left" are
     different facts. Reading stays on `RBAC.patientVisible`. */
  function ledger(db, user, opts = {}) {
    const limit = Math.max(1, Math.min(Number(opts.limit) || 25, 200));
    const now = clean(opts.now || new Date().toISOString()).slice(0, 10);
    const patients = (db.patients || []).filter((p) => p && RBAC.patientVisible(user, p));
    const byId = new Map(patients.map((p) => [String(p.id), p]));
    const rows = list(db)
      .filter((e) => e && byId.has(String(e.patientId)))
      .map((e) => {
        const patient = byId.get(String(e.patientId));
        const open_ = e.status === 'inpatient';
        const endAt = e.status === 'discharged' ? e.dischargedAt : (e.status === 'cancelled' ? e.cancelledAt : null);
        const spanTo = endAt ? clean(endAt).slice(0, 10) : now;
        return {
          id: e.id, patientId: e.patientId,
          patientName: clean(patient.name) || patient.id,
          patientCode: clean(patient.code),
          facility: clean(e.facility), ward: clean(e.ward),
          status: e.status, open: open_,
          admittedAt: clean(e.admittedAt).slice(0, 10),
          admittedByName: clean(e.admittedByName) || clean(e.admittedBy),
          admittedBy: e.admittedBy || null,
          recordedAt: e.recordedAt || null,
          dischargedAt: e.dischargedAt ? clean(e.dischargedAt).slice(0, 10) : null,
          dischargedByName: clean(e.dischargedByName),
          outcome: e.dischargeOutcome || null,
          outcomeLabel: e.dischargeOutcome ? (OUTCOME_LABEL[e.dischargeOutcome] || e.dischargeOutcome) : null,
          cancelledAt: e.cancelledAt ? clean(e.cancelledAt).slice(0, 10) : null,
          cancelledByName: clean(e.cancelledByName),
          cancelReason: clean(e.cancelReason),
          days: isDate(e.admittedAt) && isDate(spanTo) ? Math.max(0, days(clean(e.admittedAt).slice(0, 10), spanTo)) : null,
          version: e.version || 1,
        };
      })
      .sort((a, b) => String(b.admittedAt).localeCompare(String(a.admittedAt)) ||
        String(b.recordedAt || '').localeCompare(String(a.recordedAt || '')));
    const counted = (status) => rows.filter((r) => r.status === status).length;
    const withEpisode = new Set(rows.map((r) => String(r.patientId)));
    return {
      rows: rows.slice(0, limit), shown: Math.min(limit, rows.length), total: rows.length, limit,
      counts: {
        episodes: rows.length, open: counted('inpatient'), discharged: counted('discharged'),
        cancelled: counted('cancelled'), patientsWithoutEpisode: patients.length - withEpisode.size,
      },
      now,
      note: 'This is CareLink’s record of admissions, discharges and cancelled admissions — not the facility’s. A cancelled admission is shown as cancelled, not as a discharge; a patient absent from this list may still be in a bed.',
    };
  }

  return { COLLECTION, OUTCOMES, OUTCOME_LABEL, categorize, inpatientOnly, command, admit, discharge, cancel, desk, ledger, open, latest, forPatient, list };
})();

const EPISODES_UI = {
  badge(status) {
    const map = { inpatient: ['Inpatient', 'b-warn'], outpatient: ['Not an inpatient here', 'b-neutral'], deceased: ['Deceased', 'b-neutral'], unknown: ['Admission status unknown', 'b-neutral'] };
    const [label, cls] = map[status] || ['Admission status unknown', 'b-neutral'];
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  },

  /* The hospital desk. Replaces the blanket "unavailable" warning with what is
     actually registered, and keeps saying what is not known. */
  desk(user) {
    const d = EPISODES.desk(DB.db, user);
    const rows = d.inpatients.map((e) => ({
      ...e,
      patientName: (repo.patientList(user).find((p) => p.id === e.patientId) || {}).name || e.patientId,
    }));
    return `<div class="alert info" role="status" style="margin-bottom:14px">${ic('info',15)}<div><b>Admission episodes recorded in CareLink: ${d.inpatientCount}</b>
        <span class="small"> ${d.unknownCount} visible ${d.unknownCount === 1 ? 'patient has' : 'patients have'} no episode recorded, so their current admission status is <b>unknown</b> — a submitted inpatient or outpatient form is a historical form type, not admission status. ${esc(d.note)}</span></div></div>
      ${d.inpatients.length ? table([
        { label: 'Patient', render: r => `<b>${esc(r.patientName)}</b>` },
        { label: 'Facility', render: r => `${esc(r.facility)}${r.ward ? ` <span class="xs muted">${esc(r.ward)}</span>` : ''}` },
        { label: 'Admitted', render: r => `<span class="small">${esc(r.admittedAt)}</span><div class="xs muted">recorded by ${esc(r.admittedByName)}</div>` },
        { label: 'Status', render: () => EPISODES_UI.badge('inpatient') },
      ], rows) : `<div class="xs muted" style="margin-bottom:12px">No open admission episode is recorded for the patients you can see.</div>`}`;
  },

  /* The admission ledger. Every episode the reader may see, newest first, with
     how each one ended and who ended it. */
  ledger(user) {
    const l = EPISODES.ledger(DB.db, user);
    if (!l.total) return card('Admission ledger',
      `<div class="xs muted">No admission episode is recorded for the patients you can see. That is not evidence that nobody is admitted — the facility record is the authority.</div>`);
    const end = (r) => r.status === 'discharged'
      ? `<b>${esc(r.outcomeLabel)}</b><div class="xs muted">${esc(r.dischargedAt)}${r.dischargedByName ? ` · recorded by ${esc(r.dischargedByName)}` : ''}</div>`
      : r.status === 'cancelled'
        ? `<b>Cancelled, not discharged</b><div class="xs muted">${esc(r.cancelledAt)}${r.cancelledByName ? ` · by ${esc(r.cancelledByName)}` : ''}${r.cancelReason ? ` · ${esc(r.cancelReason)}` : ''}</div>`
        : `<b>Still open</b><div class="xs muted">${r.days === null ? '' : `${r.days} day${r.days === 1 ? '' : 's'} to ${esc(l.now)}`}</div>`;
    return card('Admission ledger', table([
      { label: 'Patient', render: (r) => `<b>${esc(r.patientName)}</b>${r.patientCode ? `<div class="xs muted">${esc(r.patientCode)}</div>` : ''}` },
      { label: 'Facility', render: (r) => `${esc(r.facility)}${r.ward ? ` <span class="xs muted">${esc(r.ward)}</span>` : ''}` },
      { label: 'Admitted', render: (r) => `<span class="small">${esc(r.admittedAt)}</span><div class="xs muted">recorded by ${esc(r.admittedByName || 'not named')}</div>` },
      { label: 'Ended', render: end },
      { label: 'Status', render: (r) => EPISODES_UI.badge(r.status === 'inpatient' ? 'inpatient' : r.status === 'cancelled' ? 'outpatient' : (r.outcome === 'died' ? 'deceased' : 'outpatient')) },
    ], l.rows, { emptyMsg: 'No episodes.' }),
    { sub: `${l.shown === l.total ? `All ${l.total}` : `The ${l.shown} most recent of ${l.total}`} episode${l.total === 1 ? '' : 's'} in your scope · ${l.counts.open} open · ${l.counts.discharged} discharged · ${l.counts.cancelled} cancelled · ${l.counts.patientsWithoutEpisode} visible patient${l.counts.patientsWithoutEpisode === 1 ? '' : 's'} with no episode recorded. ${esc(l.note)}` });
  },

  /* The patient file: the current episode, or the honest statement that there
     is none. Never infers "outpatient" from a form. */
  patientCard(user, patient) {
    const c = EPISODES.categorize(DB.db, patient.id);
    const e = c.episode;
    const canAdmit = RBAC.can(user, 'care.manage', { patientId: patient.id }).ok;
    const canDischarge = RBAC.can(user, 'patient.discharge.approve', { patientId: patient.id }).ok;
    return `<div class="card"><div class="card-h"><h3>Hospital admission episode</h3>${EPISODES_UI.badge(c.status)}</div><div class="card-b">
      <div class="small">${esc(c.reason)}</div>
      ${e ? `<div class="xs muted" style="margin-top:6px">${esc(e.facility)}${e.ward ? ' · ' + esc(e.ward) : ''} · recorded by ${esc(e.admittedByName)}${e.status === 'discharged' ? ` · closed ${esc(e.dischargedAt)} (${esc(EPISODES.OUTCOME_LABEL[e.dischargeOutcome] || e.dischargeOutcome)})` : ''}</div>` : ''}
      <div class="xs muted" style="margin-top:6px">Inpatient-only support is issued only while an episode is open. This register is CareLink's record, not the facility's.</div>
      <div class="row" style="gap:6px;margin-top:8px">
        ${c.status === 'inpatient' && canDischarge ? `<button class="btn btn-xs btn-ghost" data-act="episode-discharge-open" data-id="${esc(e.id)}" data-patient="${esc(patient.id)}">Record discharge</button>` : ''}
        ${c.status !== 'inpatient' && c.status !== 'deceased' && canAdmit ? `<button class="btn btn-xs btn-soft" data-act="episode-admit-open" data-patient="${esc(patient.id)}">Record admission</button>` : ''}
      </div>
    </div></div>`;
  },
};

/* ---- actions --------------------------------------------------------------
   Two modals, four actions. The register decides; these only collect the facts
   the register needs and show its refusal verbatim. */
if (typeof ACTIONS !== 'undefined') Object.assign(ACTIONS, {
  'episode-admit-open': (d = {}) => {
    const patientId = String(d.patient || '');
    const p = repo.patient(AUTH.user, patientId);
    if (!p) return toast('Not available', 'That patient is outside your scope.', 'err');
    openModal({
      title: `Record admission · ${p.name}`,
      sub: 'A dated episode, at a named facility, recorded by you. Inpatient-only support is issued only while this episode is open.',
      body: `<div id="episodeBox">
        <input type="hidden" id="epiPatient" value="${esc(patientId)}">
        <div class="field"><label>Facility *</label><input class="input" id="epiFacility" placeholder="The hospital or facility name"></div>
        <div class="field"><label>Ward (optional)</label><input class="input" id="epiWard"></div>
        <div class="field"><label>Admission date *</label><input class="input" type="date" id="epiAdmittedAt" value="${esc(todayISO().slice(0, 10))}"></div>
        <div class="xs muted">This is CareLink's record, not the facility's. It cannot prove the patient is in a bed.</div>
      </div>`,
      footer: `<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="episode-admit-save">Record admission</button>`,
    });
  },
  'episode-admit-save': () => {
    const patientId = String((document.querySelector('#epiPatient') || {}).value || '');
    const result = EPISODES.command(DB.db, AUTH.user, 'admit', {
      patientId,
      facility: String((document.querySelector('#epiFacility') || {}).value || ''),
      ward: String((document.querySelector('#epiWard') || {}).value || ''),
      admittedAt: String((document.querySelector('#epiAdmittedAt') || {}).value || ''),
    });
    if (!result.ok) return toast('Admission not recorded', result.msg, 'err');
    AUDIT.append({ actor: AUTH.user.id, action: 'episode.admitted', entity: 'hospitalEpisodes', entityId: result.rec.id,
      detail: `${result.rec.facility} · ${result.rec.admittedAt}` });
    DB.save(); closeModal(true); toast('Admission recorded', `${result.rec.facility}, from ${result.rec.admittedAt}.`, 'ok'); render();
  },
  'episode-discharge-open': (d = {}) => {
    const rec = EPISODES.list(DB.db).find((e) => e.id === String(d.id || ''));
    if (!rec) return toast('Not available', 'That episode was not found.', 'err');
    const p = repo.patient(AUTH.user, rec.patientId);
    if (!p) return toast('Not available', 'That episode is outside your scope.', 'err');
    openModal({
      title: `Record discharge · ${p.name}`,
      sub: 'The episode closes on a date with an outcome. A first discharge is not reopened; a mistake is corrected by a new episode.',
      body: `<div id="episodeBox">
        <input type="hidden" id="epiId" value="${esc(rec.id)}">
        <div class="field"><label>Discharge date *</label><input class="input" type="date" id="epiDischargedAt" value="${esc(todayISO().slice(0, 10))}"></div>
        <div class="field"><label>Outcome *</label><select class="input" id="epiOutcome">
          ${EPISODES.OUTCOMES.map((o) => `<option value="${o}">${esc(EPISODES.OUTCOME_LABEL[o])}</option>`).join('')}
        </select></div>
        <div class="field"><label>Note</label><textarea class="input" id="epiNote" rows="3"></textarea></div>
      </div>`,
      footer: `<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="episode-discharge-save">Record discharge</button>`,
    });
  },
  'episode-discharge-save': () => {
    const id = String((document.querySelector('#epiId') || {}).value || '');
    const result = EPISODES.command(DB.db, AUTH.user, 'discharge', {
      id,
      dischargedAt: String((document.querySelector('#epiDischargedAt') || {}).value || ''),
      outcome: String((document.querySelector('#epiOutcome') || {}).value || ''),
      note: String((document.querySelector('#epiNote') || {}).value || ''),
    });
    if (!result.ok) return toast('Discharge not recorded', result.msg, 'err');
    AUDIT.append({ actor: AUTH.user.id, action: 'episode.discharged', entity: 'hospitalEpisodes', entityId: result.rec.id,
      detail: `${result.rec.dischargedAt} · ${result.rec.dischargeOutcome}` });
    DB.save(); closeModal(true); toast('Discharge recorded', `Closed ${result.rec.dischargedAt}.`, 'ok'); render();
  },
});
