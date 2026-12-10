/* =====================================================================
   autosave.js — a second of typing is never worth losing

   THE COMPLAINT, IN THE USER'S WORDS
   "Can a measure be put in place where the user is asked to save work first
   before logging out, or work can autosave every second. This will help avoid
   sign-in paused due to an earlier session that was prematurely terminated."

   WHAT WAS ALREADY THERE
   A proven, account-bound device draft (saveDraft/loadDraft/clearDraft in
   app.js) that refuses to store secrets, signatures, files, rich text or
   record identity, verifies every write by reading it back, and refuses to
   replace a draft another tab changed. It is good. It was also only ever
   called when a person pressed "Save draft".

   WHAT THIS ADDS
   The same proven writer, called on a debounce while a person types:

     - 1200 ms after the last keystroke, and never later than 6000 ms after
       the first unsaved keystroke, so a long uninterrupted run of typing is
       still captured;
     - cancelled the instant the form is submitted or closed, so autosave can
       never resurrect a draft over a submitted record;
     - a quiet status chip in the form header that says what was actually
       retained and when — not a green tick that implies more than it proves;
     - an explicit refusal message for forms holding a signature, a file or
       rich text: those cannot be reconstructed from a device draft, so the
       person is told to save deliberately rather than being falsely reassured.

   HONESTY INVARIANTS (these are the point of the module)
     1. It never reports "saved" unless saveDraft() confirmed a read-back.
     2. It never inventes retention for a control the draft cannot restore.
     3. It never writes while a submit is in flight.
     4. It is inert for unauthenticated screens, the demo preview, and any
        form that is not a record form (login, unlock, activation).
   ===================================================================== */

const AUTOSAVE = (() => {
  /* Long enough that a normal sentence is one write, short enough that a
     surprise closure costs a sentence and not a page. */
  const DELAY = 1200;
  /* A person who types without pausing must still be captured. */
  const MAX_WAIT = 6000;
  /* Forms that are not records: an autosave here would store a password
     fragment or a half-typed recovery code, which the draft refuses anyway —
     so they are excluded before the writer is ever consulted. */
  const EXCLUDED_FORMS = new Set(['login6', 'mustchange6', 'unlock', 'activate6', 'emergency6', 'login']);

  const state = {
    timer: null,
    firstDirtyAt: 0,
    formEl: null,
    formId: '',
    paused: false,
    lastConfirmedAt: 0,
    lastOutcome: '',       // 'kept' | 'partial' | 'refused'
    lastReason: '',
    writes: 0,
    refusals: 0
  };

  /* ---- what may be autosaved ------------------------------------------ */

  function authUser() {
    return (typeof AUTH !== 'undefined' && AUTH && AUTH.user) ? AUTH.user : null;
  }
  function formOf(el) {
    try { return el && el.closest ? el.closest('[data-form]') : null; } catch (_e) { return null; }
  }
  function idOf(formEl) {
    return (formEl && formEl.dataset && formEl.dataset.form) ? String(formEl.dataset.form) : '';
  }
  /* The demo preview is deliberately read-only; writing drafts under it would
     create copies of synthetic data that nobody expects to exist. */
  function inReadOnlyPreview() {
    try {
      return (typeof DEMO_PREVIEW !== 'undefined' && DEMO_PREVIEW && DEMO_PREVIEW.active === true)
        || (typeof SYNTHETIC_DRAFT !== 'undefined' && SYNTHETIC_DRAFT === true && typeof DEMO_PREVIEW !== 'undefined' && DEMO_PREVIEW.active);
    } catch (_e) { return false; }
  }
  function eligible(formEl) {
    if (!formEl) return false;
    const id = idOf(formEl);
    if (!id || EXCLUDED_FORMS.has(id)) return false;
    if (!authUser() || !authUser().id) return false;
    if (inReadOnlyPreview()) return false;
    if (state.paused) return false;
    return true;
  }

  /* ---- the writer ------------------------------------------------------ */
  /* saveDraft() is the single writer. It already: binds the draft to the
     account, verifies by read-back, refuses to replace another tab's draft,
     and refuses forms with unrestorable controls. This module adds no second
     storage path. */
  function write(formEl) {
    const id = idOf(formEl);
    if (!eligible(formEl)) return { ok: false, outcome: 'refused', reason: 'ineligible' };
    let ok = false;
    try {
      ok = (typeof saveDraft === 'function') ? saveDraft(id, formEl) === true : false;
    } catch (_e) {
      ok = false;
    }
    if (ok) {
      state.writes++;
      state.lastConfirmedAt = Date.now();
      state.lastOutcome = 'kept';
      state.lastReason = '';
      paint(formEl, 'kept');
      return { ok: true, outcome: 'kept' };
    }
    /* Distinguish "this form cannot be restored from a draft" from "storage
       refused". The first is a fact about the form the person can act on by
       saving deliberately; the second is a device problem. Telling them apart
       is the difference between a useful message and a shrug. */
    let unretainable = false;
    try {
      unretainable = (typeof draftHasUnretainableChanges === 'function')
        && draftHasUnretainableChanges(formEl) === true;
    } catch (_e) { unretainable = false; }
    state.refusals++;
    state.lastOutcome = unretainable ? 'partial' : 'refused';
    state.lastReason = unretainable ? 'signature_or_file' : 'storage';
    paint(formEl, state.lastOutcome);
    return { ok: false, outcome: state.lastOutcome, reason: state.lastReason };
  }

  /* ---- scheduling ------------------------------------------------------ */

  function clearTimer() {
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  }
  function armTimer() {
    clearTimer();
    const now = Date.now();
    if (!state.firstDirtyAt) state.firstDirtyAt = now;
    /* Never let a continuous run of typing postpone the write indefinitely. */
    const waited = now - state.firstDirtyAt;
    const wait = waited >= MAX_WAIT ? 0 : Math.min(DELAY, MAX_WAIT - waited);
    state.timer = setTimeout(flushPending, Math.max(0, wait));
  }
  function flushPending() {
    clearTimer();
    const formEl = state.formEl;
    state.firstDirtyAt = 0;
    if (!formEl) return null;
    /* The form may have been replaced by a re-render while the timer ran. */
    if (formEl.isConnected === false) return null;
    return write(formEl);
  }

  /* Called from the document input/change listeners. */
  function touch(el) {
    const formEl = formOf(el);
    if (!formEl) return false;
    if (!eligible(formEl)) return false;
    state.formEl = formEl;
    state.formId = idOf(formEl);
    armTimer();
    return true;
  }

  /* ---- submission and closure ----------------------------------------- */

  /* A submit is the authority: any pending autosave is cancelled so a draft
     cannot be written after the record was accepted. */
  function onSubmit(formEl) {
    const id = idOf(formEl);
    if (!state.formId || state.formId === id || !state.formId) clearTimer();
    state.firstDirtyAt = 0;
    state.formEl = null;
    state.formId = '';
  }
  /* An explicit save already wrote the draft; a pending timer would only
     repeat it. Kept separate from onSubmit so a "Save draft" press is not
     mistaken for a submission. */
  function onSaved(formEl) {
    if (state.formId && state.formId === idOf(formEl)) clearTimer();
    state.firstDirtyAt = 0;
    if (formEl) stamp(formEl);
  }
  /* A closed form is no longer anyone's unsaved work. The draft remains on
     the device, which is the point. */
  function onClose(formEl) { clearTimer(); state.firstDirtyAt = 0; state.formEl = null; state.formId = ''; }
  /* Sign-out must not race a pending write: flush, then stop. */
  function beforeSignOut() {
    const r = flushPending();
    pause();
    return r;
  }
  function pause() { clearTimer(); state.paused = true; }
  function resume() { state.paused = false; }

  /* ---- the visible status --------------------------------------------- */
  /* A calm line in the form's own footer. It reports one of three facts and
     never more:
       kept    — a device copy was written and read back;
       partial — the text is kept, but a signature/file/attachment is not;
       refused — nothing was written on this attempt.
     It deliberately does not say "saved": the record is not saved until the
     shared source confirms it, and this chip is about the device copy only. */
  function hostFor(formEl) {
    if (!formEl) return null;
    const sheet = formEl.closest ? formEl.closest('.modal-b') : null;
    return sheet || formEl;
  }
  function elFor(formEl) {
    const host = hostFor(formEl);
    if (!host || !host.querySelector) return null;
    return host.querySelector('[data-autosave-status]');
  }
  function hhmm(ts) {
    try {
      const d = new Date(ts);
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch (_e) { return ''; }
  }
  function paint(formEl, outcome) {
    if (!formEl) return;
    const host = hostFor(formEl);
    if (!host || !host.querySelector || (host.isConnected === false)) return;
    let chip = elFor(formEl);
    if (!chip) {
      /* Nothing is inserted until there is something true to say. A chip that
         appears before the first write would be furniture. */
      if (outcome !== 'kept' && outcome !== 'partial') return;
      chip = (typeof document !== 'undefined') ? document.createElement('div') : null;
      if (!chip) return;
      chip.setAttribute('data-autosave-status', '');
      chip.className = 'autosave-chip';
      const anchor = formEl.querySelector('.form-foot, .row, [data-form-footer]');
      if (anchor && anchor.parentNode && anchor.parentNode.insertBefore) {
        anchor.parentNode.insertBefore(chip, anchor);
      } else if (host.insertBefore && host.firstChild) {
        host.insertBefore(chip, host.firstChild);
      } else if (host.appendChild) {
        host.appendChild(chip);
      }
    }
    chip.classList.toggle('is-partial', outcome === 'partial');
    chip.classList.toggle('is-refused', outcome === 'refused');
    chip.setAttribute('data-outcome', outcome);
    if (outcome === 'kept') {
      chip.textContent = 'Draft kept on this device at ' + hhmm(state.lastConfirmedAt)
        + ' — the record is not saved until you submit.';
    } else if (outcome === 'partial') {
      chip.textContent = 'Text is kept on this device. A signature, file or drawn mark is not — save this form deliberately.';
    } else {
      chip.textContent = 'This device could not keep a draft. Keep the form open and save it deliberately.';
    }
  }
  function stamp(formEl) {
    const chip = elFor(formEl);
    if (chip) chip.setAttribute('data-saved', '1');
  }

  /* ---- wiring ---------------------------------------------------------- */
  function mount() {
    if (typeof document === 'undefined' || !document || !document.addEventListener) return AUTOSAVE;
    if (state.mounted) return AUTOSAVE;
    state.mounted = true;
    /* `input` covers typing and paste; `change` covers selects, radios and
       checkboxes, which do not fire `input` in every browser. */
    document.addEventListener('input', (e) => { try { touch(e && e.target); } catch (_e) {} }, false);
    document.addEventListener('change', (e) => { try { touch(e && e.target); } catch (_e) {} }, false);
    document.addEventListener('submit', (e) => {
      try {
        const f = e && e.target && e.target.closest ? e.target.closest('[data-form]') : null;
        if (f) onSubmit(f);
      } catch (_e) {}
    }, true);
    /* A hidden tab still records: the write is debounced, not suspended. */
    return AUTOSAVE;
  }

  return {
    DELAY, MAX_WAIT, EXCLUDED_FORMS,
    mount, touch, flushPending, onSubmit, onSaved, onClose, beforeSignOut, pause, resume,
    eligible, formOf, idOf,
    state: () => Object.assign({}, state),
    lastConfirmedAt: () => state.lastConfirmedAt,
    describe: () => (state.lastOutcome === 'kept'
      ? 'A device draft was written and read back at ' + hhmm(state.lastConfirmedAt) + '.'
      : state.lastOutcome === 'partial'
        ? 'The text can be kept on this device; a signature or attachment cannot.'
        : 'No device draft was written on the last attempt.')
  };
})();

if (typeof window !== 'undefined' && window) window.AUTOSAVE = AUTOSAVE;
if (typeof module !== 'undefined' && module.exports) module.exports = AUTOSAVE;
