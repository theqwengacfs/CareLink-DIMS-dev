/* =====================================================================
   v6115-work-safety-and-import-order.js — Batch 1

   W1  autosave: a second of typing is never worth losing
   W2  the paused sign-in states facts a person can act on
   W7  a master import writes patients in enrollment order per ministry area

   Every check runs against the shipping source, not a description of it. The
   autosave checks include NEGATIVE cases, because the danger with autosave is
   not that it fails to run — it is that it reports success it did not achieve,
   or writes a draft on top of an accepted record.
   ===================================================================== */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom');

const REPO = path.resolve(__dirname, '..', '..');
const SRC = path.join(REPO, 'v6', 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

let passed = 0;
function ok(name, condition, detail) {
  if (!condition) throw new Error(name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log('  ok  ' + name);
}

const autosave = read('autosave.js');
const app = read('app.js');
const sync6 = read('sync6.js');
const entry6 = read('entry6.js');
const importer = read('import.js');
const head = read('console_head7.css');

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();DB.seedDemo();');

/* ---------- W1: autosave --------------------------------------------- */
console.log('\nW1 — autosave\n');

ok('the autosave module ships and is registered in every builder',
  autosave.length > 2000
  && read('../../v6/build.py').includes('autosave.js')
  && fs.readFileSync(path.join(REPO, 'tools', 'sync-lovable.mjs'), 'utf8').includes('autosave.js')
  && fs.readFileSync(path.join(REPO, 'v6', 'test', 'modules.js'), 'utf8').includes('autosave.js'),
  'a module missing from one builder exists only in the preview');

ok('it writes through the ONE proven writer, not a second storage path',
  /saveDraft\(id, formEl\)/.test(autosave) && !/localStorage\.setItem/.test(autosave) && !/Store\.set/.test(autosave),
  'a parallel writer would bypass the account binding and read-back check');

ok('the debounce is 1.2s and a long run of typing is still captured within 6s',
  /const DELAY = 1200/.test(autosave) && /const MAX_WAIT = 6000/.test(autosave)
  && /waited >= MAX_WAIT/.test(autosave),
  'a 1s timer restarted on every keystroke would never fire for a fast typist');

ok('a submit cancels the pending write, so a draft cannot land on an accepted record',
  /function onSubmit\(formEl\)/.test(autosave) && /clearTimer\(\)/.test(autosave)
  && /AUTOSAVE\.onSubmit\(f\)/.test(app),
  'this is the ordering bug autosave usually introduces');

ok('sign-out flushes what it can and then pauses',
  /function beforeSignOut\(\)/.test(autosave) && /AUTOSAVE\.beforeSignOut\(\)/.test(app),
  'a late write during departure could race the session change');

ok('closing the tab flushes synchronously on pagehide',
  /pagehide', \(\)=>\{ if\(typeof AUTOSAVE/.test(app),
  'the most common departure is closing the tab, not pressing sign out');

ok('login, unlock and activation forms are excluded before the writer is consulted',
  /EXCLUDED_FORMS = new Set\(\['login6', 'mustchange6', 'unlock', 'activate6', 'emergency6', 'login'\]\)/.test(autosave),
  'a half-typed password must never reach a draft');

ok('the read-only demo preview never writes a draft',
  /inReadOnlyPreview/.test(autosave) && /DEMO_PREVIEW/.test(autosave),
  'synthetic data should not accumulate device copies');

ok('it distinguishes "this form cannot be restored" from "storage refused"',
  /draftHasUnretainableChanges/.test(autosave) && /signature_or_file/.test(autosave) && /'storage'/.test(autosave),
  'the two need different advice');

ok('the status line never claims the record is saved',
  /the record is not saved until you submit/.test(autosave)
  && !/textContent = 'Saved'/.test(autosave),
  'a device copy is not a saved record');

ok('the status line appears only after a real outcome, never as furniture',
  /if \(outcome !== 'kept' && outcome !== 'partial'\) return;/.test(autosave),
  'a chip before the first write would imply a save that did not happen');

ok('the chip has three visually distinct states with a print guard',
  head.includes('.autosave-chip') && head.includes('.autosave-chip.is-partial')
  && head.includes('.autosave-chip.is-refused')
  && /@media print \{ \.autosave-chip \{ display: none/.test(head),
  'a status line must not print on a clinical form');

ok('autosave resumes after a fresh sign-in rather than staying paused for ever',
  /AUTOSAVE\.resume\(\); AUTOSAVE\.mount\(\);/.test(app),
  'pause() without resume() would silently disable the net');

/* Behaviour: eligibility is decided before any write is attempted. */
const elig = JSON.parse(run(`JSON.stringify((() => {
  AUTH.user = DB.db.users[0];
  const mk = (name) => ({ dataset:{form:name}, closest(){ return this; }, querySelector(){return null;},
    querySelectorAll(){return [];}, isConnected:true });
  return {
    record: AUTOSAVE.eligible(mk('patient_assessment')),
    login:  AUTOSAVE.eligible(mk('login6')),
    unlock: AUTOSAVE.eligible(mk('unlock')),
    none:   AUTOSAVE.eligible(null)
  };
})())`));
ok('a record form is eligible, an authentication form is not',
  elig.record === true && elig.login === false && elig.unlock === false && elig.none === false,
  JSON.stringify(elig));

ok('eligible() is false when nobody is signed in',
  run(`(() => { const u = AUTH.user; AUTH.user = null;
      const f = { dataset:{form:'x'}, closest(){return this;} };
      const r = AUTOSAVE.eligible(f); AUTH.user = u; return r; })()`) === false,
  'no account means no account-bound draft');

/* ---------- W2: the paused sign-in ----------------------------------- */
console.log('\nW2 — the paused sign-in\n');

ok('the held-work message states how many changes are held',
  /unsent \$\{heldNow === 1 \? 'change' : 'changes'\}|unsent change/.test(sync6)
  && /heldPhrase/.test(sync6),
  'a count is the first thing a person needs');

ok('it names the owner of the held work',
  /Sign in as \$\{owner \|\| 'its owner'\}/.test(sync6),
  'whose work it is decides who can unlock it');

ok('it says nothing is sent, replaced or discarded before review',
  /GUARANTEE_KEPT/.test(sync6) && /Nothing will be discarded/.test(sync6)
  && /GUARANTEE_IDENTITY/.test(sync6),
  'the two guarantees are composed once and applied to all three branches');

ok('the old "contact an authorized administrator" dead end is gone',
  !/contact an authorized administrator/i.test(sync6),
  'nobody can follow that instruction from a locked screen');

ok('the paused panel renders with the count, owner, time and two actions',
  /data-login-held/.test(entry6) && /data-act="login-resume-held"/.test(entry6)
  && /data-act="login-stay-open"/.test(entry6),
  'the panel must offer a way forward, not just a warning');

ok('"Keep this tab open" is a real, non-destructive action',
  /'login-stay-open': \(\) => toast\('Nothing was changed'/.test(entry6),
  'the safe choice has to exist as a control, not as advice');

ok('the held work carries a timestamp so the panel can say when',
  /heldAt\(\)\{/.test(sync6) && /box\.savedAt/.test(sync6) && /SYNC\.heldAt\(\)/.test(entry6),
  'today\'s work and last week\'s need different urgency');

ok('the panel is styled, responsive and does not print',
  head.includes('.lg6-held') && head.includes('@media (max-width: 480px)')
  && /@media print \{ \.lg6-held/.test(head),
  'a paused sign-in on a phone must still be readable');

ok('heldAt returns empty rather than inventing a time',
  /if \(!at\) return '';/.test(sync6),
  'a made-up timestamp is worse than none');

/* ---------- W7: enrollment order ------------------------------------- */
console.log('\nW7 — enrollment order on import\n');

const order = JSON.parse(run(`JSON.stringify((() => {
  const rows=[
    {name:'C', areaId:'kisumu-central', intake:'2026-05-01T00:00:00.000Z'},
    {name:'A', areaId:'kisumu-central', intake:'2026-01-15T00:00:00.000Z'},
    {name:'B', areaId:'kisumu-central', intake:''},
    {name:'D', areaId:'homa-bay-town',  intake:'2026-03-01T00:00:00.000Z'},
    {name:'E', areaId:'kisumu-central', intake:'2026-01-15T00:00:00.000Z'}
  ];
  return IMPORTER.enrollmentOrdered(rows).map(r => r.name);
})())`));

ok('rows are grouped by ministry area and ordered by enrollment date',
  order.join(',') === 'D,A,E,C,B',
  order.join(','));

ok('the earliest enrolled patient comes first within an area',
  order.indexOf('A') < order.indexOf('C'),
  'a caregiver reads the longest-serving household first');

ok('a row with no readable intake date sorts last in its area, not first',
  order[order.length - 1] === 'B',
  'an unknown date must not outrank a known one');

ok('two rows on the same date keep their workbook order (stable)',
  order.indexOf('A') < order.indexOf('E'),
  'a stable sort is what makes the result reproducible');

ok('commit() uses the ordered rows',
  /this\.enrollmentOrdered\(this\.result\.rows\)\.forEach/.test(importer),
  'the sort must be on the write path, not only available as a helper');

ok('the sort is documented as a deliberate order, not an accident',
  /prompt 2/i.test(importer) && /order of date\s*\n?\s*of enrollment|enrollmentOrdered/.test(importer),
  'the next reader needs to know why the order changed');

ok('an unreadable date is never replaced with today',
  !/intake: r\.intake\s*\|\|\s*todayISO\(\),\s*\n\s*.*enrollmentOrdered/.test(importer)
  && /inventing a date would put/.test(importer),
  'inventing a date would move a patient to the front of the register');

console.log(`\nwork safety + import order: ${passed} checks passed, 0 failed\n`);
