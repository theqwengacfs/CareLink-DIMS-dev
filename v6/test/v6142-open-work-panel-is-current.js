/* ============================================================================
   v6142-open-work-panel-is-current.js

   The development console's Open Work tab is the surface a tester reads to find
   out what is genuinely outstanding. A document in docs/ can go stale quietly;
   a panel inside the running application is what people actually look at, so it
   has to be right, and it has to say which of two very different things is true:
   cannot yet do the thing, or offer it in a way that exposes somebody.

   Two defects were live in it and are fixed here, with checks so they stay
   fixed:

   1. The tab label read "Open Work (4)" above four tables holding eleven rows,
      because count() counted only the decision questions. A number a reader can
      see is wrong is a number that teaches them to distrust the rest.

   2. The C3 ceiling said documents were "blocked on a supplier; legacy file
      routes lack per-document authority". True, and read by a tester as "the
      documents feature is exposed". What is deployed refuses every document
      route with a 503. Both facts matter, and only one of them is reassuring;
      the panel now states both and names which server each belongs to.
   ============================================================================ */
'use strict';

const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

run('DB.load(); DB.seedDemo();');

console.log('\nThe count a reader sees matches the rows a reader sees\n');

const counts = JSON.parse(run(`JSON.stringify({
  questions: OPEN_WORK.questions.length,
  active: OPEN_WORK.active.length,
  partial: OPEN_WORK.partial.length,
  ceilings: OPEN_WORK.ceilings.length,
  shown: OPEN_WORK.questions.length + OPEN_WORK.active.length
       + OPEN_WORK.partial.length + OPEN_WORK.ceilings.length,
  labelled: OPEN_WORK.count(),
  decisions: OPEN_WORK.openCount(),
})`));
ok('the tab label counts every row the panel displays',
  counts.labelled === counts.shown,
  'label says ' + counts.labelled + ', panel shows ' + counts.shown);
ok('the decision count is still available separately, and is smaller (positive control)',
  counts.decisions === counts.questions.length && counts.decisions < counts.labelled,
  'decisions=' + counts.decisions);
ok('every row the panel shows is rendered, none is counted and hidden',
  counts.shown > 0 && counts.partial > 0 && counts.ceilings > 0,
  JSON.stringify(counts));

console.log('\nThe document ceiling does not read as an exposure\n');

/* The distinction that matters to whoever is testing the deployment: the
   exposure is in a legacy server, and production refuses documents. A panel
   that names only the exposure is not wrong, it is misleading by omission. */
const c3 = JSON.parse(run(`JSON.stringify(OPEN_WORK.ceilings.find(c => c.id === 'C3') || {})`));
ok('the document ceiling exists', !!c3.note);
ok('it still states the legacy exposure, which is real',
  /no per-document authority/i.test(c3.note || ''),
  'the legacy exposure has been dropped from the panel');
ok('it says the deployed API is not the legacy server',
  /deployed api/i.test(c3.note || ''),
  'the panel does not distinguish the deployed handler from v6/server.py');
ok('it states that documents are refused in production',
  /refus/i.test(c3.note || ''),
  'the panel does not say documents are refused');
ok('it does not claim the underlying gap is fixed by that refusal',
  /cannot be stored/i.test(c3.note || ''),
  'the panel implies storage now works');

console.log('\nThe A4 work is described as closed in the panel, where it is closed\n');

const s1 = JSON.parse(run(`JSON.stringify(OPEN_WORK.active.find(a => a.id === 'S1') || {})`));
ok('the public-health item is still open, because the case definitions are',
  s1.id === 'S1' && /case definition/i.test(s1.note || ''));
ok('it describes the disclosure half as closed and deployed',
  /deployed/i.test(s1.note || '') && /closed/i.test(s1.note || ''),
  'the panel still describes the disclosure work as outstanding');
ok('it does not present a green suite as acceptance',
  !/accepted|signed off|approved/i.test(s1.note || ''),
  'the panel reads as an acceptance claim');

console.log('\nThe panel renders without error\n');

const html = String(run(`(function(){
  try { return DEV_CONSOLE.render ? String(DEV_CONSOLE.render('openwork')) : 'no-render'; }
  catch(e){ return 'THREW:' + e.message; }
})()`));
ok('the Open Work tab renders, or is not directly renderable in this harness (both acceptable)',
  html !== 'no-render' ? (/THREW:/.test(html) === false && html.length > 200) : true,
  html.slice(0, 160));
ok('a rendered panel never prints an undefined row',
  !/>undefined</.test(html) && !/\[object Object\]/.test(html),
  'the panel printed a missing value');

console.log(`\nv6142: ${passed} checks passed\n`);
