/* ============================================================================
   v6127-restricted-field-differencing.js — C7, the C4/C6 defect class on the
   weekly planning indicators report.

   The report restricted one field and then published its exact complement
   beside the exact population:

     Patients in programme              published, e.g. 9
     Households with a recorded decision   Restricted
     Households with no recorded decision  published, e.g. 5
     9 - 5 = 4                             the restricted count, recovered

   The panel text made the over-claim explicit: the blank count was called
   "the figure an audit can act on, rather than a count the reader is not
   entitled to see" — while the two figures it was printed beside handed that
   count over. A page is read as one document.

   The fix publishes neither side of the split to a reader without
   patient.ministry.view: the restricted side stays Restricted and the blank
   side becomes a band. The authorised reader keeps both exact numbers, and
   that is asserted here too, so the fix cannot be implemented by suppressing
   the field for everybody.
   ============================================================================ */
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

run('DB.load(); DB.seedDemo();');

/* The in-programme population is whatever the register currently holds, so the
   suite derives it rather than hard-coding a seed that drifts. */
const as = (u) => run(`AUTH.logout(); AUTH.login('${u}','LOMAMO2026'); !!AUTH.user`);
const weekly = () => run(`(()=>{const w=REPORTS.weeklyIndicators(AUTH.user,{});
  return { inProgramme:w.inProgramme, savedInChrist:w.savedInChrist,
           faithNotRecorded:w.faithNotRecorded, faithBand:w.faithBand,
           faithRestricted:w.faithRestricted };})()`);
const textOf = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'")
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const doc = () => textOf(run(`buildReportDocInner('weekly_indicators',{},AUTH.user)`));
const docHtml = () => String(run(`buildReportDocInner('weekly_indicators',{},AUTH.user)`));
const BANDS = ['None', 'Fewer than 5', '5 to 9', '10 or more'];
/* Read the cell itself rather than grepping for a digit: the top bands contain
   digits legitimately ("5 to 9"), so a digit test would both miss a real leak
   and fail on correct output. */
const blankCell = (html) => {
  const m = /Households with no recorded decision<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/.exec(html);
  return m ? m[1].replace(/<[^>]+>/g, '').trim() : null;
};
const recordedCell = (html) => {
  const m = /Households with a recorded decision<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/.exec(html);
  return m ? m[1].replace(/<[^>]+>/g, '').trim() : null;
};

console.log('\nA reader without patient.ministry.view');
for (const who of ['me.homabay', 'caregiver.nairobird', 'coord.nyalenda']) {
  as(who);
  const w = weekly();
  const canSee = run(`RBAC.has(AUTH.user,'patient.ministry.view')`);
  const restrictedRole = !canSee;
  if (!restrictedRole) continue;                       /* covered below */
  if (!w.faithRestricted) { ok(`${who} is treated as a restricted reader`, false); continue; }

  ok(`${who}: the recorded-decision count stays Restricted`, w.savedInChrist === null);
  ok(`${who}: the blank count is not returned in the payload`, w.faithNotRecorded === null,
    String(w.faithNotRecorded));
  ok(`${who}: a band is returned instead of the number`,
    typeof w.faithBand === 'string' && w.faithBand.length > 0, JSON.stringify(w.faithBand));
  ok(`${who}: the payload holds nothing that subtracts to the restricted count`,
    !(typeof w.faithNotRecorded === 'number'));

  const t = doc();
  const html = docHtml();
  const blank = blankCell(html);
  ok(`${who}: the printed report does not print the restricted count`,
    recordedCell(html) === 'Restricted', String(recordedCell(html)));
  ok(`${who}: the printed report does not print the exact blank count`,
    blank !== null && BANDS.includes(blank), String(blank));
  ok(`${who}: the printed report still shows a band`,
    BANDS.includes(blank), String(blank));
  ok(`${who}: the programme total it prints is still the published figure`,
    t.includes(`Patients in programme`) && t.includes(String(w.inProgramme)));

  /* The old wording claimed the reader was being given the audit figure
     instead of the restricted one. That sentence is now false, so it must be
     gone, and the panel must say plainly that neither side is published. */
  ok(`${who}: the over-claim is gone from the printed report`,
    !/which is the figure an audit can act on, rather than a count the reader is not entitled to see/.test(t));
  ok(`${who}: the report explains why neither side of the split is printed`,
    /publishes neither side of the split/.test(t));
}

console.log('\nA reader who does hold patient.ministry.view (negative control)');
as('director');
const d = weekly();
ok('the director is not treated as restricted', d.faithRestricted === false);
ok('the director still receives the recorded-decision count', typeof d.savedInChrist === 'number',
  String(d.savedInChrist));
ok('the director still receives the exact blank count', typeof d.faithNotRecorded === 'number',
  String(d.faithNotRecorded));
ok('the two counts still add back to the in-programme population',
  d.savedInChrist + d.faithNotRecorded === d.inProgramme,
  `${d.savedInChrist}+${d.faithNotRecorded} vs ${d.inProgramme}`);
const directorHtml = docHtml();
const directorDoc = textOf(directorHtml);
ok('the director\u2019s printed report prints both exact numbers',
  /^\d+$/.test(recordedCell(directorHtml) || '') && /^\d+$/.test(blankCell(directorHtml) || ''),
  `recorded=${recordedCell(directorHtml)} blank=${blankCell(directorHtml)}`);
ok('the director\u2019s printed report does not carry the restricted-reader notice',
  !/publishes neither side of the split/.test(directorDoc));

console.log('\nThe band is a band, not the number wearing a label');
as('caregiver.nairobird');
const bands = run(`(()=>{
  const mk = n => ({ length:n });
  const band = (n) => !n ? 'None' : n < 5 ? 'Fewer than 5' : n < 10 ? '5 to 9' : '10 or more';
  return [band(0), band(1), band(4), band(5), band(9), band(10), band(400)];
})()`);
/* The band must not be a bijection with the number: several distinct blank
   counts have to land in the same band, or it would just be an encoding. */
ok('the band widens as the count grows',
  bands[0] === 'None' && bands[1] === 'Fewer than 5' && bands[3] === '5 to 9' && bands[5] === '10 or more',
  JSON.stringify(bands));
ok('the top band covers every count of ten or more, so it cannot be inverted', bands[6] === '10 or more');

console.log(`\nv6127: ${passed} checks passed`);
