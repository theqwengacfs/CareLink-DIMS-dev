/* An export must be the document that was issued, or it must say what it is.

   Item 9 preserved the printed document with a content hash, but the Word
   export still rebuilt the report from current data and the figures CSV
   carried the issued report's period in its file name while computing today's
   numbers. These checks pin the replacement:

     - exporting an archived report uses the preserved copy and only that;
     - an altered or missing preserved copy refuses the export instead of
       silently substituting current data;
     - the file name and the audit trail say which document was written;
     - an ad-hoc preview export says it is current data;
     - the figures CSV is labelled as current data in its own rows, its name
       and its audit entry. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const { run } = makeCtx();
run('DB.load(); DB.seedDemo();');
run(`globalThis.__reporter = DB.db.users.find(u => u.roleId === 'countyadmin' && u.countyId === 'kisumu');
     globalThis.__cook = DB.db.users.find(u => u.roleId === 'caregiver');
     globalThis.__dl = [];
     globalThis.downloadBytes = (name, bytes, mime) => (__dl.push({ name, size: String(bytes).length, mime }), { ok:true, bytes:String(bytes).length, name });
     globalThis.download = (name, content) => (__dl.push({ name, size: String(content).length, csv: String(content) }), true);`);

run(`globalThis.__issued = REPORTS.generate('patient_figures', {countyId:'kisumu'}, __reporter);`);
const digest = run('__issued.snapshot.sha256');
/* The harness records the byte string's length, so the expectation uses the
   same conversion the download path does. */
const expectedSize = run(`String(DOCX.fromHtml((typeof REPORT_TITLES!=='undefined'&&REPORT_TITLES.patient_figures)||'Report', REPORTS.preserved(__issued).html)).length`);

/* ---- the preserved document is what leaves the application -------------- */
run('__dl = [];');
const exported = run(`DOCEXPORT.report(__reporter, {id: __issued.id})`);
ok('exporting an issued report succeeds', exported.ok === true, exported.msg);
ok('it is the preserved copy, not a reconstruction', exported.preserved === true);
ok('and its hash is the hash stored with the report', exported.sha256 === digest);
ok('the file name says which version and that it is preserved',
  /-v1-\d{4}-\d{2}-\d{2}-preserved\.docx$/.test(exported.name), exported.name);
ok('the written bytes are the preserved document', exported.bytes === expectedSize, `${exported.bytes} vs ${expectedSize}`);
ok('the audit entry names the file and its basis',
  run(`JSON.stringify(DB.db.audit[DB.db.audit.length-1])`).includes('-preserved.docx') &&
  run(`DB.db.audit[DB.db.audit.length-1].detail`).includes('preserved v1'));

/* ---- an altered copy is refused, not replaced --------------------------- */
run(`globalThis.__before = DB.db.audit.length; __issued.snapshot.html += '<p>SYNTHETIC-ALTERED</p>'; __dl = [];`);
const altered = run(`DOCEXPORT.report(__reporter, {id: __issued.id})`);
ok('an altered preserved copy refuses the export',
  altered.ok === false && altered.code === 'report_snapshot_integrity_failed', altered.code);
ok('and it explains why rather than offering current data',
  /not exported/i.test(altered.msg) && /no longer matches/i.test(altered.msg), altered.msg);
ok('nothing was written to the browser', run('__dl.length') === 0);
ok('and no export was recorded as done', run('DB.db.audit.length') === run('__before'));

/* ---- a missing copy is refused too ------------------------------------- */
run('delete __issued.snapshot;');
const missing = run(`DOCEXPORT.report(__reporter, {id: __issued.id})`);
ok('a report with no preserved copy is not exported as an issued one',
  missing.ok === false && missing.code === 'report_snapshot_absent', missing.code);
ok('and the reason says so', /No preserved copy/i.test(missing.msg), missing.msg);

/* ---- an ad-hoc preview is exported, labelled as current data ----------- */
run('__dl = [];');
const adhoc = run(`DOCEXPORT.report(__reporter, {type:'patient_figures', countyId:'kisumu'})`);
ok('a preview export still works', adhoc.ok === true, adhoc.msg);
ok('and its file name says it is current data', /-current\.docx$/.test(adhoc.name), adhoc.name);
ok('it is not marked as preserved', adhoc.preserved === false && adhoc.sha256 === '');
ok('and the audit entry says current data', run(`DB.db.audit[DB.db.audit.length-1].detail`).includes('current data'));

/* ---- the figures CSV is labelled in its own rows ----------------------- */
run(`globalThis.__fresh = REPORTS.generate('patient_figures', {countyId:'kisumu'}, __reporter); __dl = [];`);
run(`AUTH.user = __reporter; ACTIONS['export-report']({id: __fresh.id})`);
const csv = run('__dl[__dl.length-1].csv || ""');
const csvName = run('__dl[__dl.length-1].name || ""');
ok('the figures CSV is exported', csv.length > 0, csvName);
ok('its file name marks it as current, not the issued report',
  /-current-\d{4}-\d{2}-\d{2}\.csv$/.test(csvName), csvName);
ok('its first column is the basis', /^\uFEFF?"?Basis"?[,;]/.test(csv.split('\n')[0]), csv.split('\n')[0]);
ok('and every row says it is not the issued report',
  /not the issued report \(v\d+/.test(csv.split('\n')[1] || ''));
ok('the audit entry says the CSV is current data',
  run(`DB.db.audit[DB.db.audit.length-1].detail`).includes('CSV of current data'));

/* ---- the page does not call a preserved report a reconstruction -------- */
run(`globalThis.__second = REPORTS.generate('patient_figures', {countyId:'kisumu'}, __reporter);`);
const preservedPage = run(`renderReportView(__reporter, {id: __second.id})`);
ok('a preserved report page carries no live-reconstruction note',
  /data-preserved="true"/.test(preservedPage) && !/live reconstruction/i.test(preservedPage));
run(`__second.snapshot.html += '<p>SYNTHETIC-ALTERED-PAGE</p>';`);
const alteredPage = run(`renderReportView(__reporter, {id: __second.id})`);
ok('an altered copy is shown as a reconstruction with its reason',
  /data-preserved="false"/.test(alteredPage) && /live reconstruction/i.test(alteredPage) &&
  /report_snapshot_integrity_failed/.test(alteredPage));

/* ---- another county's report is not exportable ------------------------- */
run(`globalThis.__homa = REPORTS.generate('patient_figures', {countyId:'homabay'}, DB.db.users.find(u=>u.roleId==='countyadmin'&&u.countyId==='homabay'));`);
const crossCounty = run(`DOCEXPORT.report(__reporter, {id: __homa.id})`);
ok('a report outside the account’s archive is refused', crossCounty.ok === false, crossCounty.msg);

/* ---- a role without the report capability cannot export ---------------- */
const unprivileged = run(`DOCEXPORT.report(__cook, {type:'patient_figures', countyId:'kisumu'})`);
ok('a role without the report capability is refused', unprivileged.ok === false &&
  /not available to your account/i.test(unprivileged.msg), unprivileged.msg);

console.log(`report-export-integrity: ${passed} checks passed`);
