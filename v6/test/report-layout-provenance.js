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
// Archive records are metadata, not immutable report snapshots. A missing or
// unauthorised id must not turn into a generic preview or CSV export.
run(`globalThis.__chief=DB.db.users.find(u=>u.roleId==='chief');globalThis.__reporter=DB.db.users.find(u=>RBAC.has(u,'report.patient_figures'));globalThis.__report=REPORTS.generate('patient_figures',{countyId:__reporter.countyId},__reporter);`);
assert.match(run(`renderReportView(__reporter,{id:__report.id})`),/Live reconstruction/);
assert.match(run(`renderArchive(__reporter)`),/not a preserved historical snapshot/);
assert.match(run(`renderReportView(__reporter,{id:'missing-synthetic-report'})`),/Report unavailable/);
assert.match(run(`renderReportView(__chief,{type:'patient_figures'})`),/Report unavailable/);
assert.equal(run(`DOCEXPORT.report(__chief,{type:'patient_figures',countyId:'all'}).ok`),false);
assert.equal(run(`reportCountyForUser({roleId:'mcm',countyId:'kisumu'},'homa-bay')`),'kisumu');
console.log('Report layout/provenance: balanced spreads, all source fields, escaped user/department, PDCA graphics, attribution and honest scoped archive previews passed.');
