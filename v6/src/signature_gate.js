/* ============================================================
   signature_gate.js — W15 · an unsigned assessment is a draft
   (batch 6, v6.11.16). Prompts 21 ≡ 23.

   The prompt asks that an assessment not enter the pipeline until it is signed,
   with 21 adding "AI recognition". The gate is the part worth building; the
   recognition claim is the part worth refusing.

   **Why 21's recognition is not built.** `ink.js` already holds the position
   this module inherits: a typed name is recorded as a typed name and never
   presented as a signature. Claiming to *recognise* a signature would go
   further in the wrong direction — it would assert that the mark belongs to a
   named person, which this software cannot know, cannot verify, and could not
   defend if it were wrong. So the gate records how the mark was made, by whom,
   and when, and says plainly that it has not been compared with anything.

   **The gate itself.** An assessment record is a draft until a signature record
   exists for it. What that means in practice:

     * `state()` returns one of `signed`, `draft`, `unsignable` — three states,
       not two, because "nobody has signed yet" and "this cannot be signed as it
       stands" are different facts and the second one needs action.
     * an unsigned record **cannot** be marked deliberated. `deliberable()`
       is the only question the Monday pipeline is allowed to ask, and it
       returns false with the reason.
     * a typed name is accepted as *evidence that a paper form was signed*, and
       is labelled exactly that way everywhere. It is never called a signature.
     * a signature on a record belonging to another patient is refused, because
       the most likely way a wrong signature reaches a record is a mistake, not
       an attack.
     * nothing here sets `verified`. Verification is a separate named act.

   **What is deliberately absent:** no image comparison, no handwriting
   analysis, no confidence percentage, no "likely valid" state. A confidence
   score on a signature is worse than no check at all: it invites someone to
   override a refusal on the strength of a number that was never evidence.
   ============================================================ */

const SIGNATURE_GATE = (() => {
  const COLLECTION = 'assessmentSignatures';
  const list = db => (db && Array.isArray(db[COLLECTION]) ? db[COLLECTION] : (db ? (db[COLLECTION] = []) : []));
  const clean = v => String(v == null ? '' : v).trim();
  const fail = (msg, code = 'signature_denied', status = 400) => ({ ok: false, msg, code, status });

  /* The states, stated once so the UI and the pipeline cannot drift apart. */
  const STATES = {
    signed: { id: 'signed', label: 'Signed', deliberable: true },
    draft: { id: 'draft', label: 'Draft — not signed', deliberable: false },
    unsignable: { id: 'unsignable', label: 'Cannot be signed as it stands', deliberable: false }
  };

  /* --- the signature record ---------------------------------------------
     `record` is what `ink.js` produces: it already carries `method`,
     `verification:'unverified'`, the point count and the capture time. This
     module does not reshape it into something more confident. */
  function store(db, user, payload = {}) {
    const recordId = clean(payload.recordId);
    const patientId = clean(payload.patientId);
    const sig = payload.signature || null;
    if (!recordId) return fail('Choose the assessment record being signed.', 'signature_record');
    if (!patientId) return fail('A signature has to name the patient it belongs to.', 'signature_patient');
    if (!sig || typeof sig !== 'object') return fail('No mark was captured. An untouched pad is not a signature.', 'signature_empty');
    /* ink.js returns null for an untouched pad; accept that refusal rather than
       inventing an empty record that would later read as "signed". */
    if (!sig.method || sig.method === 'none')
      return fail('No mark was captured. An untouched pad is not a signature.', 'signature_empty');
    if (sig.captureError) return fail(sig.captureError, 'signature_capture');

    /* A signature applied to another patient's record is refused. This is the
       mistake that actually happens: two records open, the wrong tab signed. */
    const form = (db.formRecords || []).find(r => r && r.id === recordId);
    if (form && form.patientId && form.patientId !== patientId)
      return fail('That assessment belongs to a different patient. Nothing was recorded.', 'signature_patient_mismatch', 409);

    const rows = list(db);
    const existing = rows.find(r => r.recordId === recordId);
    if (existing) {
      /* Re-signing is a new record that names the one it replaces, never an
         overwrite: the earlier mark stays visible. */
      if (existing.method === sig.method && existing.capturedAt === sig.capturedAt)
        return fail('This assessment already carries that exact mark.', 'signature_duplicate', 409);
    }

    const role = (typeof roleObj === 'function' ? (roleObj(user.roleId) || {}) : {});
    const row = {
      id: 'sig-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      recordId, patientId,
      /* Copied verbatim from the ink record: method, label, verification. */
      method: sig.method,
      methodLabel: sig.label || sig.method,
      typed: sig.method === 'typed',
      points: Number(sig.points) || 0,
      verification: 'unverified',
      capturedAt: sig.capturedAt || new Date().toISOString(),
      capturedBy: sig.capturedBy || user.id,
      signerRole: sig.role || role.consoleTitle || user.roleId || '',
      purpose: clean(sig.purpose || payload.purpose).slice(0, 200),
      ink: sig.ink || null,
      recordedBy: user.id,
      recordedAt: new Date().toISOString(),
      replaces: existing ? existing.id : null,
      /* Stated on every record so nothing downstream can mistake it. */
      comparedWith: null,
      recognition: 'not attempted — this software does not compare a mark with a reference'
    };
    rows.push(row);
    if (typeof AUDIT !== 'undefined' && AUDIT.append)
      AUDIT.append({ actor: user.id, action: 'assessment.signed', entity: 'assessment_signature', entityId: row.id,
        detail: `${row.methodLabel} on assessment ${recordId}${existing ? ' (replaces ' + existing.id + ')' : ''}` });
    if (typeof DB !== 'undefined' && DB.save) DB.save();
    return { ok: true, signature: row };
  }

  /* --- reading ----------------------------------------------------------- */
  function latest(db, recordId) {
    const rows = list(db).filter(r => r.recordId === recordId)
      .sort((a, b) => String(a.recordedAt).localeCompare(String(b.recordedAt)));
    return rows.length ? rows[rows.length - 1] : null;
  }
  function history(db, recordId) { return list(db).filter(r => r.recordId === recordId); }

  /* The three-state answer. `unsignable` is returned with the reason, because a
     record that cannot be signed is a task for someone, not a blank. */
  function state(db, recordId) {
    const form = (db.formRecords || []).find(r => r && r.id === recordId);
    const sig = latest(db, recordId);
    if (sig) {
      return {
        id: 'signed', label: STATES.signed.label, deliberable: true,
        signature: sig, typed: sig.typed,
        /* The distinction that must never be lost: a typed name evidences a
           paper signature, it is not one. */
        note: sig.typed
          ? 'A typed name is on this record. That evidences that a paper form was signed; it is not itself a signature.'
          : `${sig.methodLabel} recorded ${String(sig.capturedAt).slice(0, 10)}, not independently verified.`
      };
    }
    if (!form) {
      return { id: 'unsignable', label: STATES.unsignable.label, deliberable: false, reason: 'No assessment record exists with that identifier, so there is nothing to sign.', note: '' };
    }
    if (!form.patientId) {
      return { id: 'unsignable', label: STATES.unsignable.label, deliberable: false, reason: 'The assessment is not attached to a patient, so a signature on it could not be attributed or checked.', note: '' };
    }
    return {
      id: 'draft', label: STATES.draft.label, deliberable: false,
      reason: 'No signature has been captured for this assessment.',
      note: 'A draft is not deliberated. That is not a judgement about the work — it is the rule that keeps an unsigned form out of a decision.'
    };
  }

  /* The only question the Monday pipeline may ask. It returns a boolean and,
     where false, the sentence to show. Nothing may bypass it: there is no
     `force` argument, deliberately. */
  function deliberable(db, recordId) {
    const s = state(db, recordId);
    return s.deliberable
      ? { ok: true, state: s }
      : { ok: false, state: s, msg: s.reason || 'This assessment is not signed, so it is not deliberated.' };
  }

  /* --- presentation ------------------------------------------------------ */
  function badgeFor(db, recordId) {
    const s = state(db, recordId);
    if (s.id === 'signed') return badge(s.typed ? 'Typed name on file' : 'Signed', 'b-ok', 'nodot');
    if (s.id === 'unsignable') return badge('Cannot be signed', 'b-crit', 'nodot');
    return badge('Draft — unsigned', 'b-warn', 'nodot');
  }

  /* The panel shown with an assessment: what the ink says, and what it cannot
     say. The second half is the part that stops a reader over-trusting the
     first. */
  function panel(db, user, recordId) {
    const s = state(db, recordId);
    const h = s.id === 'signed' && s.signature ? history(db, recordId) : [];
    const head = s.id === 'signed'
      ? `<div class="alert ok" style="margin-bottom:12px">${ic('check', 16)}<div>
          <b>This assessment is signed</b>
          <span class="small">${esc(s.note)}</span>
        </div></div>`
      : s.id === 'unsignable'
        ? `<div class="alert crit" style="margin-bottom:12px">${ic('alert', 16)}<div>
          <b>This assessment cannot be signed as it stands</b>
          <span class="small">${esc(s.reason)}</span>
        </div></div>`
        : `<div class="alert warn" style="margin-bottom:12px">${ic('alert', 16)}<div>
          <b>Draft — the assessment is not signed</b>
          <span class="small">${esc(s.note)} An unsigned assessment is not deliberated and is not counted as complete.</span>
        </div></div>`;

    const cap = s.id === 'signed' && s.signature
      ? `<div class="grid g3" style="margin-bottom:10px">
          <div class="kpi"><div class="lb">How the mark was made</div><div class="vl" style="font-size:14px;font-weight:700">${esc(s.signature.methodLabel)}</div><div class="dt">${s.signature.points ? s.signature.points + ' pen points' : 'no stroke data'}</div></div>
          <div class="kpi"><div class="lb">Captured</div><div class="vl" style="font-size:14px;font-weight:700">${esc(fmtDate(s.signature.capturedAt))}</div><div class="dt">by ${esc(String(userName(s.signature.capturedBy)).replace(/^Demo - /, ''))}</div></div>
          <div class="kpi"><div class="lb">Checked against anything</div><div class="vl" style="font-size:14px;font-weight:700">No</div><div class="dt">${esc(s.signature.recognition)}</div></div>
        </div>`
      : '';

    const hist = h.length > 1
      ? `<details style="margin-top:8px"><summary class="xs" style="cursor:pointer;color:#475569">${h.length} marks on this record, newest last</summary>
          ${table([
            { label: 'Mark', render: r => `<span class="small">${esc(r.methodLabel)}</span>` },
            { label: 'Recorded', render: r => `<span class="xs">${esc(fmtDate(r.recordedAt))}</span>` },
            { label: 'Replaces', render: r => r.replaces ? `<span class="xs mono">${esc(r.replaces)}</span>` : `<span class="xs muted">first</span>` }
          ], h, { compact: true })}</details>`
      : '';

    return card('Signature', head + cap + hist +
      `<div class="note"><div><b class="small">What this record does not claim</b>
        <span class="xs" style="display:block;margin-top:3px">The mark is stored as it was made, attributed to the account that captured it. It has not been compared with any reference, no handwriting analysis has been run, and no confidence score exists. Verification, where it happens, is a separate named act by a second person — not something this panel infers.</span>
      </div></div>`, {
      sub: 'Determines whether an assessment may be deliberated',
      tight: true
    });
  }

  function reset(db) { if (db) db[COLLECTION] = []; return true; }

  return { COLLECTION, STATES, store, latest, history, state, deliberable, badgeFor, panel, reset };
})();
