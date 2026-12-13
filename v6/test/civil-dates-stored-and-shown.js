/* ============================================================================
   civil-dates-stored-and-shown.js

   A civil date is a day on a Kenyan calendar. A UTC instant is not.

   `new Date().toISOString().slice(0,10)` looks like "today" and is not: between
   midnight and 03:00 EAT, Nairobi is already on the next day while UTC is still
   on the previous one. For the 01:30 EAT entry on 15 March 2026 the slice
   returns 2026-03-14. Measured, not reasoned about:

       instant            2026-03-14T22:30:00.000Z
       toISOString slice  2026-03-14
       dateOnly()         2026-03-15

   Earlier batches fixed three instances of this (delegation window, field roster
   week, handover packet dates) and pinned them. They did not sweep for the rest,
   so the same defect survived in the places nobody had looked:

     * v6/src/workplace.js stored `added`, `date` and `lastCount` on inventory
       items - five writes, including a stock-count date that a reconciliation
       compares against.
     * v6/src/workplace.js defaulted a `type="date"` input to the UTC day, so the
       value a person then edited was already a day old.
     * v6/src/hub6.js stored `completeDate`.
     * v6/src/app.js labelled an exported report "Current data at <date>".

   `dateOnly()` already existed in core.js and was already correct. The defect
   was never the helper; it was that twenty call sites went around it.

   What this suite pins:
     * the helper still returns the Nairobi day, including the 00:00-03:00 window
       that made this a defect in the first place;
     * no source file derives a civil date by slicing a UTC instant into a field
       that is stored, compares a date, or labels a document. Filenames are
       deliberately still allowed to use the UTC day - a file named for the day
       the export was produced is not a clinical record - and the check says so
       rather than pretending the distinction does not exist.
   ============================================================================ */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const require2 = createRequire(__filename);
const { makeCtx } = require2('./dom');

const root = path.join(__dirname, '..', 'src');
let passed = 0, failed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { failed += 1; console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

console.log('\nThe helper returns the Kenyan civil day, not the UTC one\n');

{
  const { run } = makeCtx();
  /* 01:30 EAT on 15 March 2026, and 02:59 EAT - the whole dangerous window. */
  const cases = [
    ['2026-03-14T22:30:00.000Z', '2026-03-15', '01:30 EAT'],
    ['2026-03-14T23:59:00.000Z', '2026-03-15', '02:59 EAT'],
    ['2026-03-14T21:00:00.000Z', '2026-03-15', '00:00 EAT exactly'],
    ['2026-03-15T06:00:00.000Z', '2026-03-15', '09:00 EAT, no boundary'],
    ['2026-03-15T20:59:00.000Z', '2026-03-15', '23:59 EAT, still the 15th'],
    ['2026-03-15T21:00:00.000Z', '2026-03-16', '00:00 EAT, next day'],
  ];
  for (const [instant, expected, label] of cases) {
    const got = run(`dateOnly(${JSON.stringify(instant)})`);
    ok(`dateOnly is correct at ${label}`, got === expected, `got ${got}, expected ${expected}`);
  }

  /* A bare civil date is already a day and must pass through untouched. */
  ok('a bare YYYY-MM-DD passes through unchanged', run(`dateOnly('2026-03-15')`) === '2026-03-15');
  ok('an empty value stays empty rather than becoming today', run(`dateOnly('')`) === '');

  /* The blind spot that let a regression through.

     This suite originally tested only dateOnly(<explicit instant>) and never
     dateOnly(), because the helper looked obviously correct. It was not: a bare
     call returned the empty string, so `dateOnly()` written where "today" was
     meant stored a blank date and nothing threw. Twelve call sites were in that
     state - six pre-existing and six introduced by the commit that was supposed
     to fix this very defect.

     A no-argument call now means the current Kenyan day, and that is asserted
     here so the reading cannot drift back. */
  const bare = run('dateOnly()');
  ok('a no-argument call returns today, not an empty string', /^\d{4}-\d{2}-\d{2}$/.test(bare),
    `dateOnly() returned ${JSON.stringify(bare)}`);
  ok('a no-argument call agrees with todayISO()', bare === run('dateOnly(todayISO())'),
    `dateOnly()=${bare} dateOnly(todayISO())=${run('dateOnly(todayISO())')}`);
  ok('a null value stays empty rather than becoming today', run('dateOnly(null)') === '');
  ok('unparseable input returns empty rather than an invalid date',
    run(`dateOnly('not-a-date')`) === '', run(`dateOnly('not-a-date')`));
}

console.log('\nNo source derives a stored or displayed civil date from a UTC slice\n');

{
  /* The distinction that matters. A filename may carry the UTC day: it names the
     file, not the care. A stored field, a comparison or a document label may not.
     So the scan looks at what the slice is assigned to or embedded in, not merely
     that the slice exists. */
  const FILE_NAME_CONTEXT = /download|downloadText|filename|name\s*=|\.csv'|\.json'|\.xlsx|\.docx/;
  const files = fs.readdirSync(root).filter(f => f.endsWith('.js'));
  const offenders = [];

  for (const file of files) {
    if (file === 'sync.js') continue; /* outside the build; asserted separately */
    const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/new Date\(\)\.toISOString\(\)\.(slice|substr|substring)\(0,\s*10\)/.test(line)) return;
      /* A template literal that builds a download name is allowed. */
      if (FILE_NAME_CONTEXT.test(line)) return;
      offenders.push(`${file}:${i + 1}  ${line.trim().slice(0, 110)}`);
    });
  }

  ok('no stored or displayed date comes from a UTC slice', offenders.length === 0,
    offenders.join('\n        '));

  /* And say how many were deliberately exempted, so the exemption is visible
     rather than a silent pass. */
  let allowed = 0;
  for (const file of files) {
    if (file === 'sync.js') continue;
    for (const line of fs.readFileSync(path.join(root, file), 'utf8').split('\n')) {
      if (/new Date\(\)\.toISOString\(\)\.(slice|substr|substring)\(0,\s*10\)/.test(line) && FILE_NAME_CONTEXT.test(line)) allowed += 1;
    }
  }
  console.log(`      (${allowed} filename uses deliberately permitted: a file named for the day it was produced is not a clinical record)`);
}

console.log('\nThe inventory writes that were wrong now use the helper\n');

{
  const wp = fs.readFileSync(path.join(root, 'workplace.js'), 'utf8');
  ok('inventory `added` uses dateOnly()', /added:\s*dateOnly\(/.test(wp), 'still a UTC slice');
  ok('inventory `date` uses dateOnly()', /date:\s*dateOnly\(/.test(wp), 'still a UTC slice');
  ok('stock count `lastCount` uses dateOnly()', /lastCount\s*=\s*dateOnly\(/.test(wp), 'still a UTC slice');
  ok('the date input defaults to dateOnly()', /value="\$\{dateOnly\(/.test(wp), 'the input still defaults to the UTC day');

  const hub = fs.readFileSync(path.join(root, 'hub6.js'), 'utf8');
  ok('`completeDate` uses dateOnly()', /completeDate:\s*dateOnly\(/.test(hub), 'still a UTC slice');

  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  ok('the report "Current data at" basis uses dateOnly()',
    /Current data at '\+dateOnly\(/.test(app), 'the export still dates itself in UTC');
}

console.log('\nA loan is not overdue during its own due date\n');

{
  const { run } = makeCtx({ setTimeout: () => 0 });
  run('DB.load(); DB.seedDemo();');
  /* The original comparison was `new Date(r.to) < new Date()`. A bare civil date
     parses as UTC midnight, and "now" is later that same day, so every loan
     flagged itself overdue for the whole of its due date - the one day it is
     still allowed to be out. */
  const r = run(`
    (function(){
      const u = (DB.db.users||[]).find(x => x.roleId === 'caregiver');
      const today = dateOnly(todayISO());
      const base = new Date(today + 'T00:00:00Z').getTime();
      const mk = (id, to) => ({ id, itemId:'i', item:'M', owner:'Field Care',
        requestedBy:u.id, status:'approved', from:'2026-01-01', to });
      const y = new Date(base - 86400000).toISOString().slice(0,10);
      const t = new Date(base + 86400000).toISOString().slice(0,10);
      DB.db.borrowRequests = [mk('due-today', today), mk('due-yesterday', y), mk('due-tomorrow', t)];
      return { overdue: LIBRARY.overdue().map(x => x.id), today, y, t };
    })()`);
  ok('a loan due today is not overdue', !r.overdue.includes('due-today'), JSON.stringify(r.overdue));
  ok('a loan due yesterday is overdue', r.overdue.includes('due-yesterday'), JSON.stringify(r.overdue));
  ok('a loan due tomorrow is not overdue', !r.overdue.includes('due-tomorrow'), JSON.stringify(r.overdue));
}

console.log(`\n${passed}/${passed + failed} civil-date checks passed\n`);
process.exit(failed ? 1 : 0);
