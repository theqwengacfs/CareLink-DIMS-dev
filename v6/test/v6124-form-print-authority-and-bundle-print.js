/* ============================================================================
   v6124-form-print-authority-and-bundle-print.js — printing is a read.

   Two defects closed by this suite, both about a printable document:

   **C5 — the `print-form` action had no authority check.** The record *page*
   refused an out-of-scope record (`renderFormRecord` calls `FORMSX.canSee`),
   but the action looked the record up by id and printed whatever it found. An
   id from a stale tab or a hand-edited call was therefore enough to render
   another patient's form into a printable document. Authority now lives in
   `FORMSX.printable()`, which the action calls before rendering anything.

   **B3 — the evidence bundle could not print the signed form at all.** It could
   say the form was present and hand the reader nothing they could file.
   `ASSESSMENT_BUNDLE.printableForm()` now returns the record and the ink state,
   re-checking authority itself, and the panel offers a control only when there
   is a form to print.

   The negative controls matter more than the positive ones here: a fix that
   routes printing through a check is only worth anything if the check is proven
   to refuse.
   ============================================================================ */
const { makeCtx } = require('./dom');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

/* `setTimeout: () => 0` keeps the settled-timer path deterministic, as the
   other bundle suites do. */
const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');
const as = u => run(`AUTH.logout(); AUTH.login('${u}','LOMAMO2026')`);

console.log('\nForm printing is authorised like a read (C5)');

as('mcm.kisumu');

/* ---- the record page's own authority is the one now used -------------- */
const canSeeIsTheGate = run(`typeof FORMSX.printable === 'function' && typeof FORMSX.printReason === 'function'`);
ok('FORMSX exposes a printable route and a reason for refusal', canSeeIsTheGate);

/* A record the reader can see prints; the gate agrees with canSee on it. */
const visible = run(`(() => {
  const rec = (DB.db.formRecords||[]).find(r => FORMSX.canSee(AUTH.user, r));
  if (!rec) return null;
  const gate = FORMSX.printable(AUTH.user, rec);
  return { id: rec.id, ok: gate.ok, reason: gate.reason, seen: FORMSX.canSee(AUTH.user, rec) };
})()`);
ok('a record the reader may see is printable', visible && visible.ok === true,
  visible ? visible.reason : 'no visible form record in the fixture');
ok('and the gate agrees with canSee rather than inventing a second rule',
  visible && visible.ok === visible.seen);

/* ---- the refusal path, which is the point ----------------------------- */
const refused = run(`(() => {
  const rec = (DB.db.formRecords||[])[0];
  if (!rec) return null;
  /* A reader with no clinical form capability at all. */
  const outsider = { id:'outsider', roleId:'volunteer', name:'Outsider', areaIds:[] };
  return { gate: FORMSX.printable(outsider, rec), reason: FORMSX.printReason(outsider, rec) };
})()`);
ok('a reader without the capability is refused the printable document', refused && refused.gate.ok === false);
ok('the refusal carries a sentence, not a bare false',
  refused && typeof refused.gate.reason === 'string' && refused.gate.reason.length > 20, refused && refused.gate.reason);
ok('a missing record is refused by name rather than throwing', (() => {
  try { return run(`FORMSX.printable(AUTH.user, null).ok`) === false; } catch (_e) { return false; }
})());
ok('the refusal never returns a record to print', refused && refused.gate.rec === null);

/* ---- the action itself must not print when refused -------------------- */
/* The action is the thing that used to be unchecked. Prove it now consults the
   gate by checking that its source contains the call and no bare printDoc on an
   unchecked lookup. Source assertions are deliberately narrow here: they guard
   against a future edit removing the check, which no runtime fixture can. */
const actionSrc = run(`String((typeof ACTIONS !== 'undefined' && ACTIONS['print-form']) || '')`);
ok('the print-form action exists', actionSrc.length > 0);
ok('the print-form action consults the authority gate', /FORMSX\.printable\(/.test(actionSrc));
ok('the print-form action refuses with a message instead of printing',
  /Not printed/.test(actionSrc) && /return/.test(actionSrc));
ok('the print-form action no longer prints an unchecked record',
  !/printDoc\([^)]*formDoc\(rec\)\)/.test(actionSrc.replace(/gate\.ok[^]*$/, '')));

console.log('\nThe evidence bundle can print the form it says is present (B3)');

/* Same reader as the fixture's form records, so the bundle's own scoping is not
   what is being measured here. */
as('mcm.kisumu');
const bundlePrint = run(`(() => {
  const fr = (DB.db.formRecords||[]).find(r => r.patientId);
  const p = fr ? (DB.db.patients||[]).find(x => x.id === fr.patientId) : (DB.db.patients||[])[0];
  if (!p) return null;
  const r = ASSESSMENT_BUNDLE.printableForm(AUTH.user, p.id);
  return { ok: r.ok, reason: r.reason, signed: r.signed, ink: r.ink, hasRec: !!r.rec, recId: r.rec && r.rec.id };
})()`);
ok('printableForm answers for a patient in scope', bundlePrint !== null);
ok('it never prints for a patient outside scope', (() => {
  const r = run(`ASSESSMENT_BUNDLE.printableForm(AUTH.user, 'no-such-patient').ok`);
  return r === false;
})());
ok('an out-of-scope patient is refused with a reason', (() => {
  const reason = run(`ASSESSMENT_BUNDLE.printableForm(AUTH.user, 'no-such-patient').reason`);
  return typeof reason === 'string' && reason.length > 10;
})());

/* Whether or not that patient has a form, the module's answer must be honest:
   ok implies a record, and a record implies an ink state. */
ok('a successful answer always carries the record',
  !bundlePrint.ok || bundlePrint.hasRec === true);
ok('a successful answer always carries an ink state',
  !bundlePrint.ok || typeof bundlePrint.ink === 'string');
ok('only the signed state is described as signed',
  !bundlePrint.ok || bundlePrint.signed === (bundlePrint.ink === 'signed'));
ok('a patient with no form says so rather than printing nothing silently', (() => {
  const r = run(`(() => {
    const p = (DB.db.patients||[]).find(x => !(DB.db.formRecords||[]).some(f => f.patientId === x.id));
    return p ? ASSESSMENT_BUNDLE.printableForm(AUTH.user, p.id) : { ok: null, reason: 'no such patient in fixture' };
  })()`);
  return r.ok === false && /nothing to print|No assessment form/i.test(r.reason || '');
})());

/* ---- the panel offers the control, and labels it truthfully ----------- */
const panelPatient = run(`(() => { const fr=(DB.db.formRecords||[]).find(r=>r.patientId); return fr?fr.patientId:((DB.db.patients||[])[0]||{}).id; })()`);
const panelSrc = run(`String(ASSESSMENT_BUNDLE.panel(AUTH.user, ${JSON.stringify(panelPatient)}))`);
ok('the bundle panel is rendered', panelSrc.length > 100);
ok('the bundle still states it is not a backup', /not a backup/i.test(panelSrc));
/* The custody text is HTML-escaped in the panel, so compare against a decoded
   copy — matching raw would pass on the escape alone and prove nothing. */
const panelText = panelSrc.replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"');
/* The old limitation was unconditional: "serve a signed PDF into a shared
   deliberation — the PDF is produced ... on the reader's own authority". The
   new one is qualified by "on anyone else's behalf". Assert the qualification,
   rather than trying to match the heading above it. */
ok('the panel no longer claims it cannot serve a signed PDF at all',
  !/serve a signed PDF into a shared deliberation\s+(—|&#8212;|-)\s+the PDF is produced/i.test(panelText));
ok('the panel qualifies the remaining limit as "on anyone else\'s behalf"',
  /serve a signed PDF into a shared deliberation on anyone else's behalf/i.test(panelText));
ok('the panel says the printable document stays under the reader\'s own authority',
  /reader's own authority/i.test(panelText));

/* ---- the custody statement must match the code ------------------------ */
const custody = run('ASSESSMENT_BUNDLE.custody()');
ok('custody still refuses to claim object storage', custody.notAvailable.some(x => /object store|private bucket/i.test(x)));
ok('custody still refuses to claim malware scanning', custody.notAvailable.some(x => /scan/i.test(x)));
ok('custody no longer contradicts the printable route it now offers',
  !custody.notAvailable.some(x => /^serve a signed PDF into a shared deliberation$/.test(x)));
ok('custody says the printable document stays under the reader\'s own authority',
  custody.notAvailable.some(x => /reader's own authority/.test(x)));

console.log(`\n${passed} checks passed\n`);
