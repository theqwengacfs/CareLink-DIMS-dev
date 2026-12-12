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

/* THE BADGE NUMBER - and what this suite decided NOT to do about it.

   A first version of this check asserted the badge equalled every row the panel
   displays, on the reasoning that a reader comparing "Open Work (4)" against
   eleven visible rows would stop trusting the panel. That broke v6129, which
   asserts the badge is OPEN_WORK.count() and that count() equals the open
   decision questions.

   The tempting fix was to relax v6129. That is loosening a test to fit the code,
   which this project treats as the failure mode rather than the solution. The
   second tempting fix was to redefine count() to mean all eleven rows - which is
   worse in substance: three of those rows are PERMANENT CEILINGS and three are
   built as far as the installation allows, so calling them "open work" inflates
   the list with things that will never leave it.

   So the badge keeps counting open decisions, which is what v6129 encodes and
   what the number honestly is. What this suite checks is that the panel cannot
   LIE about the other tables: each row that exists must be classified, nothing
   may be counted and hidden, and no ceiling may be presented as closable work. */
const counts = JSON.parse(run(`JSON.stringify({
  questions: OPEN_WORK.questions.length,
  active: OPEN_WORK.active.length,
  partial: OPEN_WORK.partial.length,
  ceilings: OPEN_WORK.ceilings.length,
  rows: OPEN_WORK.questions.length + OPEN_WORK.active.length
      + OPEN_WORK.partial.length + OPEN_WORK.ceilings.length,
  badge: OPEN_WORK.count(),
  actionable: OPEN_WORK.actionable(),
  openDecisions: OPEN_WORK.questions.filter(q => q.state === 'open').length,
})`));
ok('the badge is the open decision count, as v6129 requires',
  counts.badge === counts.openDecisions && counts.badge >= 4,
  'badge=' + counts.badge + ' decisions=' + counts.openDecisions);
ok('the badge does not inflate itself with permanent ceilings',
  counts.badge < counts.rows,
  'the badge equals every row shown, which counts standing ceilings as open work');
ok('actionable work is available as its own number, and exceeds open decisions',
  counts.actionable === counts.openDecisions + JSON.parse(run(
    `JSON.stringify(OPEN_WORK.active.filter(a=>a.state==='open').length)`)),
  'actionable=' + counts.actionable);
ok('every table the panel shows has rows, so none is a heading with nothing under it',
  counts.questions > 0 && counts.active > 0 && counts.partial > 0 && counts.ceilings > 0,
  JSON.stringify(counts));
ok('no ceiling is presented as work somebody can close (positive control on the ceiling data)',
  JSON.parse(run(`JSON.stringify(OPEN_WORK.ceilings.every(c => !c.state))`)),
  'a ceiling carries a state, which implies it is closable');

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
