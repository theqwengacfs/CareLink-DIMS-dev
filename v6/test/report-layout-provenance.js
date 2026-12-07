const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run}=makeCtx({setTimeout:()=>0});
run(`DB.load();DB.seedDemo();AUTH.user={id:'synthetic-exporter',username:'synthetic.exporter',name:'Synthetic <Exporter>',roleId:'mcm',countyId:'kisumu'};`);
const provenance=JSON.parse(run('JSON.stringify(reportProvenance())'));
assert.equal(provenance.department,'Medical & Clinical Services');
assert.equal(provenance.name,'Synthetic <Exporter>');
const stamp=run('reportProvenanceHTML()');assert(stamp.includes('Synthetic &lt;Exporter&gt;'));assert(!stamp.includes('<Exporter>'));
/* A printed document is filed by officers reading Kenyan civil time. The
   stored instant is absolute; only the rendering is localised. An earlier
   build printed the raw UTC ISO string, so a sheet produced at 02:30 EAT on
   4 December was stamped "3 Dec" - the wrong date on a clinical document. */
{
  const at='2026-12-03T23:30:00.000Z'; /* 02:30 EAT the next morning */
  const synthetic={name:'Synthetic Exporter',username:'synthetic.exporter',department:'Medical & Clinical Services',at};
  const text=run(`reportProvenanceText(${JSON.stringify(synthetic)})`);
  assert.match(text,/04 Dec 2026, 02:30/,'a printed stamp shows Kenyan civil time, not the UTC date');
  assert.doesNotMatch(text,/2026-12-03T23:30/,'a printed stamp is not a raw ISO instant');
  const html=run(`reportProvenanceHTML(${JSON.stringify(synthetic)})`);
  assert.match(html,/datetime="2026-12-03T23:30:00\.000Z"/,'the exact instant stays machine-readable');
  assert.match(html,/>04 Dec 2026, 02:30</,'the visible time is civil time');
  assert.match(html,/Synthetic Exporter/);
  /* Escaping must not have been lost to the formatting change. */
  const unsafe=run(`reportProvenanceHTML({name:'Synthetic <Exporter>',username:'x',department:'D',at:'${at}'})`);
  assert.ok(unsafe.includes('Synthetic &lt;Exporter&gt;')&&!unsafe.includes('<Exporter>'));
}
/* fmtDate is the app's universal renderer (184 call sites). Two separate ways
   it could name the wrong day:
   1. a real instant read on a device outside Nairobi - a laptop still on UTC
      showed 3 Dec for a record written at 02:30 EAT on 4 Dec;
   2. a bare YYYY-MM-DD, which is already a civil date and names a day rather
      than an instant - parsing it puts it at UTC midnight, so a device west
      of UTC read it back as the day before.
   Both are asserted here, and the stored-default helper is checked too: it
   feeds assessmentDate, reviewDate and effectiveFrom, so slicing a UTC
   instant stored YESTERDAY for anything entered between 00:00 and 03:00 EAT. */
{
  const at='2026-12-03T23:30:00.000Z'; /* 02:30 EAT on 4 December */
  assert.match(run(`fmtDate('${at}')`),/04 Dec 2026/,'an instant renders as Kenyan civil date');
  assert.match(run(`fmtDate('2026-12-04')`),/04 Dec 2026/,'a bare civil date is not shifted by the device timezone');
  assert.match(run(`fmtDate('2026-12-04',{month:'long'})`),/December/,'options still apply to a bare civil date');
  /* An instant keeps the default short month. Spreading a Date into the
     options object yields nothing, which silently dropped the default format
     and printed 04/12/2026 where every other date in the app reads 04 Dec. */
  assert.match(run(`fmtDate('${at}')`),/^04 Dec 2026$/,'an instant keeps the app-wide default format');
  assert.match(run(`fmtDate('${at}',{month:'long'})`),/^04 December 2026$/,'an option still overrides one field for an instant');
  assert.equal(run(`dateOnly('${at}')`),'2026-12-04','a stored default is the Nairobi civil date, not yesterday UTC');
  assert.equal(run(`dateOnly('2026-12-04')`),'2026-12-04','a civil date passes through unchanged');
  assert.equal(run(`dateOnly(dateOnly('${at}'))`),'2026-12-04','dateOnly is idempotent for round-tripping');
  assert.equal(run(`dateOnly('')`),'','an empty value stays empty rather than becoming 1970');
  assert.equal(run(`dateOnly('not-a-date')`),'','an unparseable value does not become 1970 either');
  assert.equal(run(`fmtDate('not-a-date')`),'-','an unparseable date renders a dash, not Invalid Date');
  assert.equal(run(`fmtDate(null)`),'-','a missing date renders a dash');
}
const shell=run(`reportShell({title:'Synthetic report',sub:'Synthetic',meta:[],body:'<p>Recorded result</p>'})`);
assert(shell.includes('Department:'));assert(shell.includes('Medical &amp; Clinical Services'));assert(shell.includes('synthetic.exporter'));
run(`globalThis.__layout={fields:Object.fromEntries(CARE_RULES.FIELDS.map(([k])=>[k,'Recorded '+k])),report:{id:'synthetic-report',version:1},patient_code:'SYN-1',report_title:'Synthetic PDCA',cycleId:'synthetic-cycle',status:'draft',mode:'120day'};`);
const html=run('CARE_REVIEW.template(__layout)');
assert.equal((html.match(/class="care-template-page"/g)||[]).length,2);
assert.equal((html.match(/class="care-template-columns"><div><\/div>/g)||[]).length,0);
for(const key of JSON.parse(run('JSON.stringify(CARE_RULES.FIELDS.map(([k])=>k))')))assert(html.includes('Recorded '+key),key);
assert.equal((html.match(/data-report-provenance="Generated"/g)||[]).length,2);
for(const label of ['01 PLAN','02 DO','03 CHECK','04 ACT'])assert(html.includes(label));
const word=Buffer.from(run('CARE_REVIEW.wordBytes(__layout)')).toString('utf8');
assert(word.includes('Department: Medical &amp; Clinical Services'));assert(word.includes('synthetic.exporter'));
const xlsx=Buffer.from(run(`XLSX.fromSheets([{name:'Results',rows:[['Result'],['Synthetic']]}],'Synthetic report')`)).toString('utf8');
assert(xlsx.includes('Report provenance'));assert(xlsx.includes('Medical &amp; Clinical Services'));assert(xlsx.includes('synthetic.exporter'));
// An issued report is now preserved with the printed document and its content
// hash, so opening it shows that document. A missing or unauthorised id must
// still not turn into a generic preview or CSV export.
run(`globalThis.__chief=DB.db.users.find(u=>u.roleId==='chief');globalThis.__reporter=DB.db.users.find(u=>RBAC.has(u,'report.patient_figures'));globalThis.__report=REPORTS.generate('patient_figures',{countyId:__reporter.countyId},__reporter);`);
assert.match(run(`renderReportView(__reporter,{id:__report.id})`),/Preserved report/);
assert.match(run(`renderReportView(__reporter,{id:__report.id})`),/content hash [a-f0-9]{16}… verified/);
assert.doesNotMatch(run(`renderReportView(__reporter,{id:__report.id})`),/Live reconstruction/);
assert.match(run(`renderArchive(__reporter)`),/preserved copy of the printed document/);
assert.match(run(`renderReportView(__reporter,{id:'missing-synthetic-report'})`),/Report unavailable/);
assert.match(run(`renderReportView(__chief,{type:'patient_figures'})`),/Report unavailable/);
assert.equal(run(`DOCEXPORT.report(__chief,{type:'patient_figures',countyId:'all'}).ok`),false);
assert.equal(run(`reportCountyForUser({roleId:'mcm',countyId:'kisumu'},'homa-bay')`),'kisumu');
console.log('Report layout/provenance: balanced spreads, all source fields, escaped user/department, PDCA graphics, attribution and honest scoped archive previews passed.');
