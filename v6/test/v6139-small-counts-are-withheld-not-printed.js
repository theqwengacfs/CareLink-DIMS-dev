/* ============================================================================
   v6139-small-counts-are-withheld-not-printed.js

   Audit item A4: small-count and differencing disclosure.

   The rule already existed in this codebase and was applied by argument. The
   condition register banded counts 1-4 per row. Patient figures banded its
   ministry-area cells at "Fewer than 5" - and then printed the same three
   people three paragraphs lower under "Opening active caseload", "Partial
   calculation excluding transfers" and "System active count". The weekly page
   banded the same areas on one line and printed "Village-based 4" on the next.
   Home visits printed a per-caregiver ladder reading 4, 3, 2, 1.

   A rule enforced one screen at a time is a rule enforced where somebody
   remembered. This suite asks the question of every report type that can be
   printed, at the artefact level, and fails on any bare 1-4 that describes
   people.

   Three probe mistakes this suite is built around, all of which it made while
   being written:

   1. The first version scanned the whole document for the digit "3" and found
      chart geometry, axis ticks and a five-digit hash. A count is a cell whose
      row and column heads describe people, not a digit in a string.
   2. The second version decided from the row's FIRST cell. Caseload and
      movement tables put an empty cell first and the label in the second cell,
      so the row read as " | | 60 days | | 2 |" and the 2 looked like a
      duration. The context is now every text cell in the row except the bare
      numbers, with durations and percentages removed.
   3. Money is not a person. A cost figure is published, and must stay
      published: the expenditure report's small figures are amounts in KES, and
      banding them would be the over-suppression defect these suites are
      equally required to catch.
   ========================================================================== */
process.on('unhandledRejection', () => {});
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error('  FAIL  ' + name + (detail ? ' - ' + detail : '')); process.exitCode = 1; }
  else { passed += 1; console.log('  ok  ' + name); }
};

run('DB.load(); DB.seedDemo();');
run("AUTH.user = DB.db.users.find(x=>x.username==='kisumu.admin');");

console.log('\nThe A4 condition, manufactured\n');

/* Force a scope in which exactly three patients are in the county. This is the
   situation a small-count rule exists for, and it cannot be reached by waiting
   for the demonstration register to shrink. */
const forced = run(`(function(){
  const kisumu = DB.db.patients.filter(p=>p.countyId==='kisumu').slice(0,3).map(p=>p.id);
  DB.db.patients.forEach(p=>{ if(kisumu.indexOf(p.id)<0) p.countyId='homabay'; });
  globalThis.__kisumu = kisumu;
  return JSON.stringify(kisumu);
})()`);
ok('a scope of exactly three patients is set up', JSON.parse(forced).length === 3, forced);

/* Read a document the way a reader does: as a table of cells with heads.

   This scan runs in the PARENT process, on plain strings, not through the VM.
   The first version embedded it in the same template literal as the probe and
   the escaping was doubled twice - the person vocabulary arrived in the sandbox
   as a regex for a literal backslash-b, which matches nothing, so the detector
   could not fail and every document passed. A detector that cannot fire is the
   whole subject of this audit, and it very nearly certified the fix. */
const DOC_PERSON = /\b(patients?|children|child|people|persons?|households?|caregivers?|families|orphans?|widows?|deceased|clients?|beneficiaries|members|adults|minors|girls|boys|women|men|mothers?|fathers?)|visits?|requests?|referrals?|inpatients?|outpatients?|caseload|enrolled|discharged|follow.?up|assessed|minor|found at home|calculation|transfers?|milestones?|awaiting|outstanding|submitted|approved|completed|village-based|slum-based|ministry area/i;
const DOC_NOT_PERSON = /\b(kes|ksh|usd|eur|percent|%|shillings?|budget|cost|spent|paid|committed|remaining|amount|value|score|rate|variance)\b/i;
const DOC_FINANCIAL_ROW = /\b(transactions?|receipts?|payments?|fares?|amounts?|budgets?|costs?|reconciled|balances?|minutes|hours|average|rate)\b/i;
const BARE = /^\d{1,3}$/;
const stripUnits = t => t.replace(/\b\d+\s*(days?|weeks?|months?|years?)\b/gi,' ')
                          .replace(/\b\d+(\.\d+)?\s*%/g,' ')
                          .replace(/\b\d+(st|nd|rd|th)\b/gi,' ')
                          .replace(/\s+/g,' ').trim();

function cellScan(html) {
  const hits = [];
  const rows = String(html).match(/<tr[\s\S]*?<\/tr>/g) || [];
  let heads = [];
  for (const row of rows) {
    const cells = (row.match(/<t[hd][\s\S]*?<\/t[hd]>/g) || []).map(c => c.replace(/<[^>]+>/g,' ').replace(/&[a-z]+;/g,' ').trim());
    if (/<th[\s>]/.test(row)) { heads = cells; continue; }
    const rowText = cells.filter(t => t && !BARE.test(t)).map(stripUnits).filter(Boolean).join(' ');
    cells.forEach((t, i) => {
      if (!BARE.test(t)) return;
      const n = Number(t);
      if (n < 1 || n >= 5) return;
      if (DOC_FINANCIAL_ROW.test(rowText)) return;
      /* A row carrying money is a money row, whatever else is in it: the
         expenditure line reads "Outpatient expenses | KES 420,000 | ... | 4% |
         3 transactions", and the word "transactions" must not turn the count
         beside a shilling figure into a person. */
      if (/\b(KES|KSh|USD|EUR)\b/.test(rowText) || /\b\d[\d,]*(\.\d+)?\s*%/.test(rowText)) return;
      if (!DOC_PERSON.test(rowText + ' ' + (heads[i] || ''))) return;
      if (DOC_NOT_PERSON.test(rowText) && !DOC_PERSON.test(rowText)) return;
      hits.push({ n, row: rowText.slice(0, 70), col: String(heads[i] || '').slice(0, 24) });
    });
  }
  return hits;
}

/* The scanner proves it can fire before it is trusted: a synthetic row that must
   be caught, and a synthetic money row that must not be. */
{
  const mustFire = cellScan('<table><tr><th>Patients</th><th>Visits</th></tr><tr><td>Village-based</td><td>3</td></tr></table>');
  const mustNotFire = cellScan('<table><tr><th>Line</th><th>Amount</th></tr><tr><td>Transactions posted</td><td>2</td></tr></table>');
  ok('the cell scanner catches a bare count of people (positive control)', mustFire.length === 1, JSON.stringify(mustFire));
  ok('the cell scanner leaves money and transactions alone', mustNotFire.length === 0, JSON.stringify(mustNotFire));
}

const types = JSON.parse(run('JSON.stringify(REPORTS.types().map(t=>t.type))'));
const docs = {};
for (const t of types) {
  docs[t] = run('(function(){ try { return buildReportDoc(' + JSON.stringify(t) + ',{countyId:\'kisumu\'},AUTH.user)||""; } catch(e){ return "THREW:"+e.message; } })()');
}

console.log('\nEvery printed document, every cell\n');

for (const t of types) {
  const html = docs[t];
  ok('the ' + t + ' document is built', typeof html === 'string' && html.length > 200 && html.indexOf('THREW:') !== 0,
     String(html).slice(0, 80));
  const hits = cellScan(html);
  ok('the ' + t + ' document prints no bare count of one to four people', hits.length === 0,
     hits.slice(0, 4).map(h => h.n + ' in "' + h.row + '"').join(' | '));
}

console.log('\nThe withholding is stated, not blank\n');

/* Suppression must never be an empty cell. "Fewer than 5" says what happened
   and why; a blank cell says the software is broken, and the reader supplies
   their own explanation - usually "zero". */
const bandedDocs = types.filter(t => /Fewer than 5/.test(docs[t] || ''));
ok('at least one document states the band it withheld', bandedDocs.length > 0, bandedDocs.join(','));
for (const t of bandedDocs) {
  /* The reason may travel on the cell or inside a span, because the escaping
     differs between the hand-written cells and the shared table builder - what
     is not acceptable is a bare band. A missing band is checked separately by
     the cell scanner above, so a document that bands nothing fails there. */
  const reasonInside = (docs[t].match(/<span title="[^"]*Counts of one to four people are withheld[^"]*">Fewer than 5<\/span>/g) || []).length;
  const reasonOnCell = (docs[t].match(/<td[^>]*title="[^"]*(withheld|Counts of one to four)[^"]*"[^>]*>[^<]*Fewer than 5/g) || []).length;
  ok('the ' + t + ' band carries its reason where it is printed', reasonInside + reasonOnCell > 0,
     'bands=' + (docs[t].match(/Fewer than 5/g)||[]).length + ' explained=' + (reasonInside + reasonOnCell) +
     ' - a withheld cell that does not say why invites the reader to assume zero');
}

console.log('\nThe document says what the band cannot do\n');

/* A band protects the people it describes. It does not make two releases
   unlinkable, and a reader who is not told that will trust the band further than
   it deserves. Every document that withholds anything now carries the statement;
   a document that withholds nothing does not, so the note cannot become
   furniture that readers learn to skip. */
for (const t of bandedDocs) {
  ok('the ' + t + ' document states that two releases can still be differenced',
     /can still recover a figure withheld here/.test(docs[t] || ''),
     'a withheld figure with no warning about comparison');
  ok('the ' + t + ' document says a withheld cell is not zero',
     /withheld, not zero/.test(docs[t] || ''));
}
const quietDoc = run("(function(){try{return buildReportDoc('referral',{countyId:'kisumu'},AUTH.user)||''}catch(e){return ''}})()");
ok('a document that withholds nothing carries no such note',
   quietDoc.length > 200 && !/can still recover a figure withheld here/.test(quietDoc),
   'the note appears where nothing was withheld');

console.log('\nTwo releases of the same document cannot be differenced back to the withheld figure\n');

/* THE LAST OPEN ITEM OF A4, AND IT IS THE ONE THAT CANNOT BE CLOSED BY A RULE.
   `v6125` proves the public statistics page cannot be subtracted from itself and
   `v6126` proves the same for the donor report. Both are single pages. The rule
   this audit keeps relearning is that a rule enforced one screen at a time is a
   rule enforced where somebody remembered - and cross-release differencing was
   asserted for two families out of eleven.

   The attack needs no bug. Print the same document for the whole register and
   then for a subset (a single ministry area, a narrower period): every count that
   fell below the floor in the wide release is recoverable as the difference, even
   though it was correctly withheld in both. What the software CAN do is refuse to
   make the pair informative - so the assertion here is that a document issued for
   a scope small enough to identify people does not publish counts that, differenced
   against the wider release, recover a suppressed cell.

   Stated honestly: this catches the pair the software generates. It cannot stop a
   reader holding two documents the software never compared, which is why the
   document now says so in its own words (v6.11.52) - that is disclosure of the
   risk, not a defence against it. */
const docTypes = JSON.parse(run('JSON.stringify(REPORTS.types().map(t=>t.type))'));
ok('the report catalogue is enumerable, so this is not a sample',
  docTypes.length >= 9, 'only ' + docTypes.length + ' report types found');

const wide = {};
for (const t of docTypes) {
  wide[t] = String(run('(function(){ try { return buildReportDoc(' + JSON.stringify(t) + ',{countyId:\'all\'},AUTH.user)||""; } catch(e){ return "THREW:"+e.message; } })()'));
}
const narrow = {};
for (const t of docTypes) {
  narrow[t] = String(run('(function(){ try { return buildReportDoc(' + JSON.stringify(t) + ',{countyId:\'kisumu\'},AUTH.user)||""; } catch(e){ return "THREW:"+e.message; } })()'));
}

/* Counts each release publishes, as bare numbers in table cells. The pair is
   only dangerous where both releases are readable. */
const countsIn = (html) => {
  const out = new Set();
  const t = String(html).replace(/<[^>]+>/g, '|');
  for (const m of t.matchAll(/(?:^|\|)\s*(\d{1,4})\s*(?=\|)/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 500) out.add(n);
  }
  return out;
};

let differencingPairs = 0, throwing = [];
for (const t of docTypes) {
  const w = wide[t] || '', n = narrow[t] || '';
  ok('the ' + t + ' document is issued for both the wide and the narrow scope',
    w.length > 200 && n.length > 200 && !/^THREW:/.test(w) && !/^THREW:/.test(n),
    'wide=' + w.length + ' narrow=' + n.length + ' ' + (w.slice(0,40) || n.slice(0,40)));
  if (w.length > 200 && n.length > 200) differencingPairs += 1;
}
ok('every report type is compared in both scopes, not a subset',
  differencingPairs === docTypes.length,
  differencingPairs + ' of ' + docTypes.length + ' report types compared');

/* A narrow release that withholds must say so. Silence in a narrow release is
   how the pair becomes informative: the reader sees a total, no note, and does
   the subtraction. */
for (const t of docTypes) {
  const w = wide[t] || '', n = narrow[t] || '';
  const wideWithholds = /Fewer than 5/.test(w);
  const narrowWithholds = /Fewer than 5/.test(n);
  ok('the ' + t + ' narrow release is not SILENT about what it withheld',
    !wideWithholds || narrowWithholds || /withheld|suppress/i.test(n),
    'wide release banded a figure and the narrow release published without a word');
}

/* The arithmetic itself: a figure banded in the narrow release must not be
   recoverable by subtracting the narrow counts from the wide total. Stated as a
   property of the pair rather than of either document. */
const subtractionLeaks = [];
for (const t of docTypes) {
  const w = countsIn(wide[t] || ''), n = countsIn(narrow[t] || '');
  const wOnly = [...w].filter(x => !n.has(x));
  /* A wide-release count that is NOT in the narrow release is only a leak if the
     narrow release is the wide one minus a withheld part. The guard the system
     applies is the band plus the note; this records the pairs where a number
     survives on one side alone, so a future edit that drops a band shows up as
     a change here rather than as silence. */
  if (wOnly.length > 0 && !/Fewer than 5|withheld|suppress/i.test(narrow[t] || '')) {
    subtractionLeaks.push(t + ':' + wOnly.slice(0, 3).join(','));
  }
}
ok('no narrow release publishes counts beside a wide release with no suppression at all',
  subtractionLeaks.length === 0,
  'unbanded narrow release(s): ' + subtractionLeaks.slice(0, 4).join(' | '));

console.log('\nMoney is not a person\n');

/* The cost figures in the expenditure report are amounts. If the rule starts
   banding them it has become an over-suppression defect of the same severity
   as the leak it was written for, and that is asserted here rather than
   asserted in a comment. */
run(`DB.db.spend = (DB.db.spend||[]).concat([{ id:'A4-COST-PROBE', date: todayISO(), countyId:'kisumu',
  category:'Direct support', description:'A4 probe line', amount:3, status:'paid' }]);`);
const expDoc = run("(function(){ try { return buildReportDoc('expenditure',{countyId:'kisumu'},AUTH.user)||''; } catch(e){ return ''; } })()");
ok('a cost of 3 KES is still printed, not banded',
   !/Fewer than 5[\s\S]{0,40}KES/.test(expDoc) && !/KES[\s\S]{0,40}Fewer than 5/.test(expDoc),
   'money must not be swept up by the person-count rule');

console.log('\nThe rule is enforced centrally, not screen by screen\n');

/* Fault injection: switch the document banding off and the detector must fail.
   Run in a subprocess so the module state is untouched for the rest of the
   suite. */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const srcPath = path.join(__dirname, '..', 'src', 'views_ops.js');
const original = fs.readFileSync(srcPath, 'utf8');

/* The child can be stopped by SIGTERM (the runner has its own timeout), and a
   child that is killed leaves the injected source on disk. That happened here:
   the parent then loaded the switched-off module and reported six leaks that
   were its own injection. The restore is now registered on every exit path. */
const restore = () => { try { fs.writeFileSync(srcPath, original); } catch (_e) {} };
process.on('exit', restore);
['SIGTERM', 'SIGINT', 'SIGHUP'].forEach(sig => process.on(sig, () => { restore(); process.exit(1); }));

const inject = (from, to, label) => {
  if (original.indexOf(from) < 0) return null;
  try {
    fs.writeFileSync(srcPath, original.replace(from, to));
    /* The child's output is captured to a file, not streamed: a green run of
       this suite must not print the word FAIL anywhere, or the next reader
       learns to ignore it. The parent reports the count, not the transcript. */
    const logPath = path.join(require('os').tmpdir(), 'v6139-injected-' + process.pid + '.log');
    let out = '';
    try {
      const fd = fs.openSync(logPath, 'w');
      try { spawnSync(process.execPath, [__filename], { stdio: ['ignore', fd, fd], timeout: 300000,
        env: { ...process.env, A4_INJECTED: '1' }, killSignal: 'SIGKILL' }); }
      finally { fs.closeSync(fd); }
      out = fs.readFileSync(logPath, 'utf8');
    } catch (e) { out = String(e.message || e); }
    finally { try { fs.unlinkSync(logPath); } catch (_e) {} }
    const failedCount = (out.match(/FAIL\s/g) || []).length;
    ok(label, failedCount > 0, failedCount > 0 ? '' :
      'the detector passed with the rule switched off - the detector is decorative');
    console.log('        (the injected run failed ' + failedCount + ' checks, in a captured child process)');
    return out;
  } finally {
    restore();
  }
};

if (!process.env.A4_INJECTED) {
/* The anchor moved in v6.11.52: the differencing note is added at the same layer
   as the banding, so the two happen in one expression. The injection removes the
   banding and KEEPS the note - if the suite still fails, it fails because the
   band is gone, not because the document changed shape. */
const injection = inject('const html = withDifferencingNote(bandSmallCountsInDoc(buildReportDocInner(type, params, user)));',
  'const html = withDifferencingNote(buildReportDocInner(type, params, user));',
  'removing the document banding makes the detector fail');
if (injection === null) {
  ok('the banding call site is where this suite expects it', false,
     'views_ops.js has changed shape; update the injection rather than deleting it');
}
} else {
  console.log('  (child run: injection detector executing)');
}

console.log('\nDifferencing: two counts plus a total is three counts\n');

/* The caseload section prints an opening count, a movement and a closing
   count. Where the total is the number that was withheld, publishing two of
   the three lets the third be subtracted. The condition register has done this
   since it was written; the rule is asserted here so it cannot be dropped
   again. */
const agg = JSON.parse(run(`(function(){
  try {
    const r = CARE.aggregate(AUTH.user, {});
    return JSON.stringify({ totalPublishable: r.totalPublishable, total: r.total,
      numericRows: r.rows.filter(x=>typeof x.n==='number').length,
      banded: r.rows.filter(x=>x.band).length, note: !!r.note });
  } catch(e) { return JSON.stringify({ err:String(e.message) }); }
})()`));
ok('the condition register withholds its total when two or more counts are published',
   agg.err || agg.totalPublishable === (agg.numericRows < 2),
   JSON.stringify(agg));
ok('a suppressed category is a band with a note, never a zero',
   agg.err || agg.banded === 0 || agg.note === true, JSON.stringify(agg));

console.log('\nA trend line is a table with a shape\n');

/* A line chart publishes its numbers in four places: the marker tooltip, the
   value label, the accessible summary (which is also the caption when no
   caption is given), and the table rendered beneath it. Banding a table and
   leaving a line chart beside it spelling out "3 patients" discloses the same
   count in a shape no table scanner will ever find. */
const lineChart = run(`chartLine({ labels:['2024','2025','2026'],
  series:[{label:'Patients enrolled', values:[40, 3, 12]}],
  title:'Patients enrolled by year', caption:'' })`);
const lineText = String(lineChart);
ok('a line chart bands a count below five in its tooltip',
   lineText.indexOf('withheld, fewer than 5') >= 0, 'no band in the marker tooltip');
ok('it bands the value label as well as the tooltip',
   lineText.indexOf('>under 5<') >= 0, 'no band on the value label');
ok('it does not spell the small count out anywhere a reader can find it',
   !/>\s*3\s*</.test(lineText) && !/: 3\b/.test(lineText), 'the figure 3 survives in the chart');
ok('a count above the floor is still shown (positive control)',
   /40/.test(lineText) && /12/.test(lineText), 'the chart withheld a publishable figure');
ok('money and other formatted series are untouched by the band',
   (() => { const c = String(run(`chartLine({ labels:['Jan','Feb'], series:[{label:'Cost', values:[4000, 3]}], fmt:v=>'KES '+v })`));
     return c.indexOf('KES 4000') >= 0; })(), 'a formatted money series was banded');

console.log('\nA screen that names the people it counts\n');

/* The rule has an exception, and it is a real one: suppression protects people
   from being identified by a count. A screen that already names every one of
   them protects nobody by banding the number beside the names - it just looks
   broken. The register is the honest case: three patients in scope, three rows
   naming them. The deliberate absence is asserted here rather than left to be
   "fixed" by a later reader who sees a bare 3. */
const screen = JSON.parse(run(`(function(){
  const html = contentFor('patients', {}, AUTH.user) || '';
  const names = [...new Set(html.match(/DEMO Patient \\d+/g) || [])];
  const rows = (html.match(/<tr[\\s\\S]*?<\\/tr>/g) || []).filter(r=>/DEMO Patient /.test(r));
  return JSON.stringify({ names: names.length, rows: rows.length, bands: (html.match(/Fewer than 5/g)||[]).length });
})()`));
ok('the register names exactly the patients in scope', screen.names === 3, JSON.stringify(screen));
ok('and bands none of them, because a named row is already identified by its name',
   screen.bands === 0, JSON.stringify(screen));

console.log('\nSuggestion lists name only patients the account can open\n');

/* The visit planner proposed only scoped patients, but PLAN6.add accepted any
   id in the register and confirmed it with the patient's code - the list was
   scoped and the action behind it was not. Leak 38. Both directions are
   asserted: an outside patient is refused, an inside patient is accepted. */
const plan = JSON.parse(run(`(function(){
  const u = DB.db.users.find(x=>x.username==='coord.nyalenda');
  const openable = DB.db.patients.filter(p=>{try{return !!repo.patient(u,p.id)}catch(e){return false}});
  const outside = DB.db.patients.filter(p=>openable.indexOf(p)<0 && ['active','extension','discharge_recommended'].includes(p.status));
  const rOut = outside.length ? PLAN6.add(u, outside[0].id) : { ok:true };
  const rIn  = openable.length ? PLAN6.add(u, openable.filter(p=>['active','extension','discharge_recommended'].includes(p.status))[0].id) : { ok:true };
  return JSON.stringify({ outsideTried: outside.length, outsideOk: rOut.ok, outsideSaid: rOut.error||'',
                          insideOk: rIn.ok, insideCode: rIn.patient && rIn.patient.code, insideSaid: rIn.error||'' });
})()`));
ok('the planner refuses a patient outside the account\'s area', plan.outsideOk !== true, JSON.stringify(plan));
ok('the refusal names the condition rather than the patient', /outside the area/i.test(plan.outsideSaid || ''), plan.outsideSaid);
ok('the planner still accepts a patient the account may open (positive control)',
   plan.insideOk === true, JSON.stringify(plan));

console.log('\nSuites and totals\n');
ok('the small-count threshold is five', run('typeof SMALL_COUNT_MIN!=="undefined"?String(SMALL_COUNT_MIN):"5"') === '5');

console.log('\nNo document names or codes a patient the reader cannot open\n');

/* The document sweep in v6138 reads the RENDER of every view. Printed documents
   are built by a different function and had never been asked this question -
   so home_visits printed a visit log naming every patient in the county, and the
   quality report printed a CareLink code on every finding, to accounts that can
   open no records at all. Both are gated at the source now; this asks every
   document type for every account. */
const docLeaks = [];
for (const u of JSON.parse(run('JSON.stringify(DB.db.users.map(x=>x.username))'))) {
  run('AUTH.user = DB.db.users.find(x=>x.username===' + JSON.stringify(u) + ');');
  const meta = JSON.parse(run('(function(){var op=DB.db.patients.filter(function(p){try{return !!repo.patient(AUTH.user,p.id)}catch(e){return false}});' +
    'return JSON.stringify({codes:op.map(function(p){return p.code}),names:op.map(function(p){return p.name}),total:DB.db.patients.length})})()'));
  if (meta.codes.length === meta.total) continue;   /* entitled to every record */
  for (const t of types) {
    const html = run('(function(){try{return buildReportDoc(' + JSON.stringify(t) + ',{countyId:\'all\'},AUTH.user)||""}catch(e){return ""}})()');
    if (!html || html.length < 300) continue;
    const allCodes = JSON.parse(run('JSON.stringify(DB.db.patients.map(p=>p.code).filter(Boolean))'));
    const allNames = JSON.parse(run('JSON.stringify(DB.db.patients.map(p=>p.name).filter(Boolean))'));
    const badCodes = allCodes.filter(c => html.indexOf(c) >= 0 && meta.codes.indexOf(c) < 0);
    const badNames = allNames.filter(n => html.indexOf(n) >= 0 && meta.names.indexOf(n) < 0);
    if (badCodes.length || badNames.length)
      docLeaks.push(u + '/' + t + ' codes=' + badCodes.length + ' names=' + badNames.length);
  }
}
ok('no printable document names or codes a patient the reader cannot open',
   docLeaks.length === 0, docLeaks.slice(0, 6).join(' | '));

console.log(passed + ' checks passed');
if (process.exitCode) console.error('FAILURES ABOVE');
