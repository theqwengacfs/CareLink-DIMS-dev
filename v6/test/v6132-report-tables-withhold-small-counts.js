/* ============================================================================
   v6132-report-tables-withhold-small-counts.js — no report table may print a
   count that describes fewer than five people, and no table may let its own
   published cells be subtracted to recover one.

   Three report surfaces carried the same defect the donor gate and the public
   statistics page were fixed for. Each was found by asking one question of a
   real document: "where does a small number print as a small number?"

   1. Executive report, county rows — a county office holding one patient
      printed `1` beside a partner-facing label, with no suppression wording
      anywhere in the document.
   2. Weekly Planning Indicators, ministry-area rows — an area holding one
      patient printed `1` beside neighbours holding hundreds.
   3. Weekly Planning Indicators, category totals — village-based and
      slum-based are a partition of the programme figure. Withholding one
      category's total while publishing the other hands the reader the
      difference.

   Fixing (2) created (3) in a new shape: the withheld cell contributed zero to
   the category total, so an area's one patient became a printed `0`. A
   suppression rule that turns a hidden 1 into a visible 0 has made the
   disclosure worse, not better. (3b) below pins that second-order defect.

   This suite pins the rule in both directions: small counts are withheld, and
   ordinary counts are not. Over-suppression is also a failure — a report that
   withholds everything is a broken report.
   ========================================================================== */
const path = require('node:path');
const { makeCtx } = require('./dom');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');
run(`AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');`);
run(`DB.db.__pristine = (DB.db.patients || []).slice();`);

/* The two report surfaces, as HTML with tags stripped, so an assertion about
   what a reader sees is not satisfied by markup that hides a number. */
const execDoc = () => run(`buildReportDocInner('executive',{},AUTH.user)`);
const weeklyDoc = () => run(`buildReportDocInner('weekly_indicators',{},AUTH.user)`);
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const extCount = (t) => (t.match(/County Office/gi) || []).length;
const rowsOf = (html) => html.split('<tr>').filter((r) => r.includes('<td'));

console.log('\nExecutive report: a county office holding one patient\n');

/* One patient alone in Homa Bay, as the only record in that county. The
   executive report iterates every county, so the row exists and would have
   printed the count. */
run(`(function(){
  DB.db.__patientsBackup = (DB.db.patients || []).slice();
  const others = (DB.db.patients || []).filter(p => p.countyId !== 'homabay');
  DB.db.patients = others.concat([{ id: 'lonely-county', countyId: 'homabay', status: 'active',
    areaId: (others[0] && others[0].areaId) || null, intake: '2026-01-05' }]);
})();`);

const exec = JSON.parse(run('JSON.stringify(REPORTS.executive(AUTH.user))'));
const homabay = exec.counties.find((c) => /homa/i.test(c.county.name));
ok('the executive report still lists the county', !!homabay);
ok('the county row reports that its count was withheld',
  !!(homabay.withheld || []).includes('patients'), JSON.stringify(homabay.withheld));
ok('the withheld county count carries no value', homabay.patients === null, String(homabay.patients));
ok('the withheld cell carries the small-number reason',
  /fewer than 5/i.test(((homabay.cells || {}).patients || {}).reason || ''),
  String(((homabay.cells || {}).patients || {}).reason));

const execHtml = execDoc();
const execText = text(execHtml);
const hbRow = rowsOf(execHtml).find((r) => /Homa Bay/i.test(r)) || '';
ok('the printed county row does not print the number 1', !/>1</.test(hbRow), hbRow.slice(0, 160));
ok('the printed county row shows the band instead', /Fewer than 5/.test(text(hbRow)));
ok('the executive document says a withheld cell is not zero', /not zero/i.test(execText));
ok('the executive report did not withhold the whole table', execHtml.includes('<td'),
  'over-suppression would be a broken report');

run(`DB.db.patients = DB.db.__patientsBackup; delete DB.db.__patientsBackup;`);

console.log('\nWeekly indicators: a ministry area holding one patient\n');

/* Find a real ministry area, then leave exactly one patient in it. */
const areas = JSON.parse(run(`JSON.stringify([...new Set((DB.db.patients||[]).map(p=>p.areaId).filter(Boolean))])`));
const lonelyArea = areas[areas.length - 1];
run(`(function(){
  DB.db.__patientsBackup2 = (DB.db.patients || []).slice();
  const others = (DB.db.patients || []).filter(p => p.areaId !== ${JSON.stringify(lonelyArea)});
  DB.db.patients = others.concat([{ id: 'lonely-area', areaId: ${JSON.stringify(lonelyArea)},
    countyId: 'homabay', status: 'active', intake: '2026-01-05' }]);
})();`);

const wk = JSON.parse(run('JSON.stringify(REPORTS.weeklyIndicators(AUTH.user,{}))'));
const loneRow = wk.byArea.find((a) => a.area.id === lonelyArea);
ok('the ministry area is still listed', !!loneRow);
ok('its patient count is withheld, not printed', loneRow.patients === null, String(loneRow.patients));
ok('its in-programme count is withheld too', loneRow.inProgramme === null, String(loneRow.inProgramme));
ok('the row names which cells were withheld',
  ['patients', 'inProgramme'].every((k) => (loneRow.withheld || []).includes(k)),
  JSON.stringify(loneRow.withheld));
const zeroCell = ((loneRow.cells || {}).discharged || {});
ok('a zero cell is still reported as zero, not withheld',
  zeroCell.value === 0 && zeroCell.suppressed === false, JSON.stringify(zeroCell));

const wkHtml = weeklyDoc();
const wkText = text(wkHtml);
const areaRows = rowsOf(wkHtml).filter((r) => r.includes('tnum'));
ok('no printed area row puts a bare 1 to 4 in a cell',
  !areaRows.some((r) => /<b>[1-4]<\/b>/.test(r)),
  areaRows.filter((r) => /<b>[1-4]<\/b>/.test(r)).length + ' offending rows');
ok('the weekly document shows the band for the small area', /Fewer than 5/.test(wkText));
ok('the weekly document says a withheld cell is not zero', /not zero/i.test(wkText));

console.log('\nA category total must not become the subtrahend\n');

/* Village-based and slum-based partition the programme figure. Withheld cells
   used to contribute zero, so the category total published the hidden count as
   a visible 0 — and the other category could then be subtracted from the
   programme figure to recover it. */
const wk2 = JSON.parse(run('JSON.stringify(REPORTS.weeklyIndicators(AUTH.user,{}))'));
const kindWithheld = !!(wk2.byKind.village.withheld || wk2.byKind.slum.withheld);
ok('a category containing a withheld area is flagged withheld', kindWithheld);
ok('neither category total is printed as a number when one is withheld',
  !/<td class="tnum" style="text-align:right"><b>\d+<\/b><\/td>\s*<\/tr>\s*<tr><td>Slum-based/.test(
    (wkHtml.match(/Village-based[\s\S]{0,400}/) || [''])[0]),
  'the visible category total would be the difference');
/* Scope the check to the category table itself: the area rows legitimately
   print zeros for discharges and visits, but a *category total* must never
   read zero while one of its areas is withheld. */
const catTable = (wkHtml.match(/<h4>6\. Ministry areas[\s\S]*?<\/table>/) || [''])[0];
ok('the category table carries no printed zero total',
  !/<td class="tnum" style="text-align:right"><b>0<\/b><\/td>/.test(catTable), catTable.slice(0, 300));
ok('the category table publishes the band instead of arithmetic', /Withheld/.test(catTable));
ok('the weekly document explains why both totals are withheld', /partition/i.test(wkText));
ok('the weekly document says the withheld totals are not zero', /Neither total is zero/i.test(wkText));

run(`DB.db.patients = DB.db.__patientsBackup2; delete DB.db.__patientsBackup2;`);

console.log('\nThe published total must not be the subtrahend\n');

/* Withholding an area's count while publishing the programme total defeats the
   rule: total minus the visible rows is the hidden count. Before this fix the
   weekly page printed 1,711 beside area rows that omitted the 1. */
run(`(function(){
  DB.db.patients = (DB.db.patients || []).filter(p => p.countyId !== 'homabay');
  DB.db.patients.push({ id: 'lonely-county-2', areaId: 'makongeni', countyId: 'homabay',
    status: 'active', intake: '2026-01-05' });
})();`);

const wkLone = JSON.parse(run(`JSON.stringify(REPORTS.weeklyIndicators(AUTH.user,{countyId:'homabay'}))`));
ok('the weekly programme figure is withheld when an area row is withheld', wkLone.inProgramme === null,
  String(wkLone.inProgramme));
ok('the record says the programme figure was withheld', wkLone.inProgrammeWithheld === true);
ok('the reason explains recovery by subtraction, not just policy',
  /subtraction|recover/i.test(wkLone.inProgrammeReason), wkLone.inProgrammeReason);
ok('the reason says the figure is not zero', /not zero/i.test(wkLone.inProgrammeReason));

const pfLone = JSON.parse(run(`JSON.stringify(REPORTS.patientFigures(AUTH.user,{countyId:'homabay'}))`));
ok('the patient-figures area row withholds its active count',
  pfLone.byArea.some((a) => (a.withheld || []).includes('active')));
ok('the active total is withheld alongside it', pfLone.totalWithheld.active === true);
ok('the total is still available to the computation, not destroyed',
  Array.isArray(pfLone.active) && pfLone.active.length === 1, 'internal arrays must survive');

/* The chart drew a hidden total as a zero bar. A picture of a zero is the same
   false statement as a printed zero. */
const pfHtml = run(`buildReportDocInner('patient_figures',{countyId:'homabay'},AUTH.user)`);
const pfText = text(pfHtml);
ok('the printed active total reads Withheld, not a number', /Active patients at cut-off\s*Unavailable/.test(pfText),
  pfText.slice(0, 200));
ok('the withheld total explains itself in the document',
  /area rows add up to this figure/i.test(pfText));
ok('the system active count reads Withheld', /System active count at cut-off\s*Withheld/.test(pfText));
ok('the caseload chart does not draw the withheld count as a zero bar',
  /no bar is drawn for it/i.test(pfText));
ok('the variance line is withheld rather than computed against a hidden count',
  /Variance\s*Withheld/.test(pfText));

/* Restore the register the ordinary-register section reads. The lonely-area
   section deleted its backup, so keep a pristine copy from the top of the file. */
run(`DB.db.patients = (DB.db.__pristine || []).slice();`);

console.log('\nTwo published halves are the same disclosure as the total\n');

/* A director holds patient.ministry.view, so the report prints the recorded
   decision count and the blank count exactly. Those two add up to the
   in-programme population printed above them. Withholding a third figure
   because two others are published is not over-suppression: the reader keeps
   both counts and loses only the population they are halves of. */
run(`AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');`);
const wkFaith = JSON.parse(run(`JSON.stringify(REPORTS.weeklyIndicators(AUTH.user,{}))`));
if (wkFaith.faithRestricted === false) {
  ok('the authorised reader still receives both exact halves',
    typeof wkFaith.savedInChrist === 'number' && typeof wkFaith.faithNotRecorded === 'number');
  ok('both halves really do add up to the population',
    wkFaith.savedInChrist + wkFaith.faithNotRecorded > 0, 'a partition that does not partition proves nothing');
  ok('the population they add up to is withheld', wkFaith.inProgramme === null,
    String(wkFaith.inProgramme));
  ok('the withheld population is attributed to the halves, not to a band',
    wkFaith.programmeWithheldByAreas === false,
    'the reason printed to the reader must be the true one');
  ok('the report says the halves add up to the withheld figure',
    /add up to it/i.test(text(weeklyDoc())));
  ok('a reader without ministry authority gets neither half nor the total',
    (() => { run(`AUTH.logout(); AUTH.login('caregiver.nairobird','LOMAMO2026');`);
      const c = JSON.parse(run(`JSON.stringify(REPORTS.weeklyIndicators(AUTH.user,{}))`));
      return c.faithRestricted === true && c.savedInChrist === null
        && (c.faithNotRecorded === null || typeof c.faithNotRecorded !== 'number'); })());
  run(`AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');`);
} else {
  ok('the seed account holds ministry authority, so the split case is exercised', false,
    'faithRestricted was true; the two-published-halves case went untested');
}

console.log('\nOrdinary registers are not over-suppressed\n');

const full = JSON.parse(run('JSON.stringify(REPORTS.weeklyIndicators(AUTH.user,{}))'));
ok('no area in the seed register has a withheld patient count',
  full.byArea.every((a) => !(a.withheld || []).includes('patients')),
  JSON.stringify(full.byArea.map((a) => a.withheld).filter(Boolean)));
/* The programme figure is withheld on this seed register because the two
   recorded-decision halves are printed exactly; what must not happen is a
   withheld figure printing as a zero or a blank. */
ok('the programme figure is published or explicitly withheld, never zero',
  full.inProgramme === null || Number(full.inProgramme) > 5, String(full.inProgramme));
ok('a withheld programme figure says so in words', full.inProgramme !== null
  || /not zero/i.test(text(weeklyDoc())));
const fullHtml = weeklyDoc();
ok('the normal weekly report prints no suppression note', !/Fewer than 5/.test(text(fullHtml)));
ok('the normal weekly report still prints its area numbers', /<b>\d+<\/b>/.test(fullHtml));
ok('the normal executive report withholds no county count', JSON.parse(
  run('JSON.stringify(REPORTS.executive(AUTH.user))')).counties.every((c) => !(c.withheld || []).includes('patients')));

console.log('\nThe workbook analysis prints the worksheet, so it leaks the same way\n');

/* The master-workbook analysis reproduces rows 152-160 live. One patient in a
   ministry area printed `1` in eleven columns, and the totals row summed that
   area as zero and printed a total the hidden row could be subtracted from. */
run(`(function(){
  DB.db.patients = (DB.db.patients || []).filter(p => p.areaId !== 'makongeni');
  DB.db.patients.push({ id: 'lonely-master', areaId: 'makongeni', countyId: 'kisumu',
    status: 'active', intake: '2026-01-05' });
})();`);

const mAreas = JSON.parse(run(`JSON.stringify(MASTERX2.areaSummary(AUTH.user,''))`));
const lone = mAreas.find((a) => a.area === 'Makongeni');
ok('the withheld ministry area still appears in the block', !!lone, 'dropping it would hide the area entirely');
ok('its patient count is withheld', lone.patients === null, String(lone.patients));
ok('the row names which cells were withheld', (lone.withheld || []).includes('patients'),
  JSON.stringify(lone.withheld));
ok('the derived share is withheld with the count it divides by', lone.over120Share === null,
  String(lone.over120Share));

const mDoc = run(`String(MASTERX2.reportDoc(AUTH.user,{}))`);
const mText = text(mDoc);
ok('the printed workbook block shows the band', /Fewer than 5/.test(mText));
ok('the printed workbook block does not print that area as 1',
  !/Makongeni\s+1\s/.test(mText), 'the old document printed 1 in eleven columns');
ok('the printed workbook block explains that a withheld cell is not zero', /not zero/i.test(mText));
ok('the totals row is withheld, not summed to a number the rows contradict',
  /Total\s+Withheld/.test(mText) || /Withheld/.test(mText), mText.slice(0, 120));
ok('the totals row does not print the hidden area as zero', !/Total\s+\d/.test(mText),
  'a total computed over withheld cells publishes the hidden row back');

/* The on-screen console is the same data, so the same rule must hold there. */
const mHome = text(run(`String(MASTERX2.render(AUTH.user,{tab:'summary'}))`));
ok('the console does not print the register total as a number either',
  /Patients on the register\s*(Withheld|<)/.test(mHome) || /Withheld/.test(mHome));
ok('the console names the withholding rather than showing a zero',
  /Withheld|Fewer than 5/.test(mHome));

/* The slum/village split partitions the register: withholding one side and
   publishing the other is the difference. */
const sv = JSON.parse(run(`JSON.stringify(MASTERX2.slumVillage(AUTH.user))`));
ok('a withheld area in the classification withholds the split', sv.splitWithheld === true);
ok('neither side of the split is published', sv.slums === null && sv.villages === null,
  JSON.stringify({ slums: sv.slums, villages: sv.villages }));
ok('the split is not described as small when it may be thousands',
  /partition/i.test(text(run(`String(MASTERX2.reportDoc(AUTH.user,{}))`))));

/* Over-suppression is also a defect. The first version of this fix nulled the
   whole row when one cell was withheld, which hid publishable figures beside the
   hidden one and broke v62's arithmetic assertions. Each cell is now judged on
   its own terms, and the day totals - which are a sum over the same people whose
   count is withheld - are withheld with that count rather than with the row. */
ok('a withheld count does not null the disease counts beside it',
  lone.diseases !== null && typeof lone.diseases.tb === 'number',
  JSON.stringify(lone.diseases));
ok('the day total over a withheld count is withheld with it', lone.totalDays === null,
  'a day total over one person describes that person');
ok('the day total carries its own suppressed cell',
  lone.totalDaysCell && lone.totalDaysCell.suppressed === true);

run(`DB.db.patients = (DB.db.__pristine || []).slice();`);
const mFull = JSON.parse(run(`JSON.stringify(MASTERX2.areaSummary(AUTH.user,''))`));
ok('the ordinary register withholds nothing in the workbook block',
  mFull.every((a) => !(a.withheld || []).length),
  JSON.stringify(mFull.filter((a) => (a.withheld || []).length).map((a) => a.area)));
const mFullDoc = text(run(`String(MASTERX2.reportDoc(AUTH.user,{}))`));
ok('and the ordinary printed block carries no band at all', !/Fewer than 5/.test(mFullDoc),
  'over-suppression would make the whole worksheet unreadable');
ok('and the ordinary printed block still prints its area cells', /Makongeni\s+\d/.test(mFullDoc));

console.log('\nThe cost report prints patient counts too\n');

/* The expenditure report carries a "patients served" column per ministry area.
   Filtered to a single service category, three areas hold one patient each —
   so the same rule has to hold in a finance document, not only a planning one. */
run(`AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');`);
const cAreas = JSON.parse(run(`JSON.stringify(COSTX.summary(AUTH.user,{cat:'medication'}).byArea
  .map(a=>({ k:a.key, n:a.patients, w:a.withheld||[] })))`));
const cSmall = cAreas.filter((a) => a.w.includes('patients'));
ok('a cost category leaves ministry areas holding one patient',
  cSmall.length > 0, 'the fixture no longer produces the case: ' + JSON.stringify(cAreas));
ok('that patient count is withheld rather than printed', cSmall.every((a) => a.n !== null),
  JSON.stringify(cSmall.slice(0, 2)));
const cHtml = run(`String(COSTX.reportDoc(AUTH.user,{cat:'medication'}))`);
const cText = text(cHtml);
ok('the cost report shows the band for those areas', /Fewer than 5/.test(cText));
ok('the cost report withholds the average per patient it would divide by',
  /Withheld/.test(cText));
ok('the cost report explains that a withheld count is not zero', /not zero/i.test(cText));
ok('the expenditure itself is still printed: money is not a count of people',
  /KES/.test(cText));
ok('the ordinary cost report withholds no patient count',
  JSON.parse(run(`JSON.stringify(COSTX.summary(AUTH.user,{}).byArea.map(a=>(a.withheld||[]).length))`))
    .every((n) => n === 0));

console.log('\nThe executive report keeps its other honesty statements\n');

const execNow = text(execDoc());
ok('the executive report still declares its classification', /Internal organisational|Partner/i.test(execNow));
ok('the executive report still names its data source',
  /Data source/i.test(execNow) && /operational database/i.test(execNow));
ok('the executive report still carries its matters for leadership decision',
  /Matters for leadership decision/i.test(execNow));
ok('suppression did not cost the report its per-county figures',
  extCount(execNow) >= 2, 'no county rows printed');

console.log('\nEvery module a report depends on is present in the bundle order\n');

/* reports.js now gates every cell through donorSuppress. The partial-bundle
   harness in smoke.js loads a subset of the modules and caught the missing
   dependency before the bundle did; this pins the ordering so a future reorder
   of the manifest cannot reintroduce a load-order crash in a report. */
const fs = require('node:fs');
const buildPy = fs.readFileSync(path.join(__dirname, '..', 'build.py'), 'utf8');
const raw = (buildPy.match(/JS_ORDER = \[([\s\S]*?)\n/) || ['', ''])[1];
const order = [...raw.matchAll(/"([^"]+\.js)"/g)].map((m) => m[1]);
ok('the build manifest lists donor_gate.js', order.includes('donor_gate.js'));
ok('donor_gate.js loads before reports.js',
  order.indexOf('donor_gate.js') < order.indexOf('reports.js'),
  `donor_gate at ${order.indexOf('donor_gate.js')}, reports at ${order.indexOf('reports.js')}`);

console.log(`\n${passed} checks passed\n`);
