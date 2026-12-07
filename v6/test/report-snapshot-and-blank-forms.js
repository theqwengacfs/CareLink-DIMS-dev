/* A report is evidence of what was issued, and an empty report form is not a
   measured zero. This file asserts both, on the real report engine and the real
   printed document. */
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
run(`globalThis.__chief = DB.db.users.find(u => u.roleId === 'chief');
     globalThis.__reporter = DB.db.users.find(u => u.roleId === 'countyadmin' && u.countyId === 'kisumu');`);

/* ---- the content hash itself -------------------------------------------- */
ok('the content hash is SHA-256, not a checksum standing in for one',
  run('sha256Hex("abc")') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
ok('and it hashes the empty string the way SHA-256 does',
  run('sha256Hex("")') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');

/* ---- an issued report is preserved -------------------------------------- */
run(`globalThis.__issued = REPORTS.generate('patient_figures', {countyId:'kisumu'}, __reporter);`);
ok('issuing a report stores a preserved copy of the document', Boolean(run('__issued.snapshot && __issued.snapshot.html')));
ok('with its version and the content hash of that exact document',
  run('__issued.snapshot.version') === run('__issued.version') &&
  /^[a-f0-9]{64}$/.test(run('__issued.snapshot.sha256')) &&
  run('__issued.snapshot.sha256') === run('sha256Hex(__issued.snapshot.html)'));
ok('the record states whether the register behind it was empty', run('__issued.blank') === false);
ok('the preserved copy verifies', run('REPORTS.preserved(__issued).ok') === true);
ok('the preserved document is the same document that was built for printing',
  /data-report-blank="false"/.test(run('REPORTS.preserved(__issued).html')) &&
  !/data-blank-form="true"/.test(run('REPORTS.preserved(__issued).html')));

const firstDigest = run('__issued.snapshot.sha256');
const firstHtml = run('__issued.snapshot.html');
run(`globalThis.__reissued = REPORTS.generate('patient_figures', {countyId:'kisumu'}, __reporter);`);
ok('re-issuing the same report makes a new version', run('__reissued.version') === run('__issued.version') + 1);
ok('and does not touch the earlier preserved copy',
  run('REPORTS.preserved(__issued).ok') === true && run('__issued.snapshot.sha256') === firstDigest &&
  run('__issued.snapshot.html') === firstHtml);

/* ---- the archived view shows the preserved document --------------------- */
const preservedView = run(`renderReportView(__reporter, {id: __issued.id})`);
ok('the archived report is shown as the document that was issued',
  /data-preserved="true"/.test(preservedView) && /Preserved report/.test(preservedView));
ok('with its version and content hash on the page',
  new RegExp('v' + run('__issued.version') + '\\b').test(preservedView) && preservedView.includes(firstDigest.slice(0, 16)));
ok('and it is not described as a live reconstruction', !/Live reconstruction/.test(preservedView));

/* ---- an altered preserved copy is refused, not presented ---------------- */
run(`__issued.snapshot.html = __issued.snapshot.html.replace('</body>', '<p>SYNTHETIC-TAMPER-MARKER</p></body>') + '<p>SYNTHETIC-TAMPER-MARKER</p>';`);
const tampered = run('REPORTS.preserved(__issued)');
ok('an altered preserved copy fails its own hash',
  tampered.ok === false && tampered.code === 'report_snapshot_integrity_failed', tampered.code);
const tamperedView = run(`renderReportView(__reporter, {id: __issued.id})`);
ok('the archived view does not serve the altered copy as preserved',
  /data-preserved="false"/.test(tamperedView) && !tamperedView.includes('SYNTHETIC-TAMPER-MARKER'));
ok('and says plainly that what is shown is a live reconstruction, and why',
  /Live reconstruction/.test(tamperedView) && /report_snapshot_integrity_failed/.test(tamperedView));
ok('a report with no preserved copy says so rather than implying one',
  run(`REPORTS.preserved({id:'r-none', type:'patient_figures'}).code`) === 'report_snapshot_absent');

/* ---- the blank/empty-form sweep ----------------------------------------- */
const savedDb = run('JSON.stringify(DB.db)');
run(`Object.assign(DB.db, { patients:[], visits:[], pdcas:[], careCycles:[], careReviews:[], careReviewRevisions:[],
  requests:[], transactions:[], documents:[], support:[], supportIssues:[], concerns:[], encounters:[],
  referralEntities:[], careReferrals:[], careEvidence:[], employees:[], inventoryItems:[], budgets:[],
  targets:[], leaveRequests:[], stockLots:[], stockMoves:[], programAdmissions:[], intlPdcaDossiers:[] });`);

const types = run('REPORTS.types().map(t => t.type)');
/* Each document is built for an account that actually holds the capability the
   report centre requires, so the sweep measures the empty form rather than an
   authorisation refusal. */
const sweep = types.map((type) => {
  const html = run(`(() => {
    const def = REPORTS.types().find(t => t.type === ${JSON.stringify(type)});
    const who = DB.db.users.find(u => u.status === 'active' && def.caps.some(c => RBAC.has(u, c)));
    return who ? buildReportDoc(def.type, {countyId:'all'}, who) : '';
  })()`);
  return { type, html };
});
ok('every report type builds a document on an empty register, for an account that may read it',
  sweep.length === types.length && sweep.every((r) => r.html.length > 100),
  sweep.filter((r) => r.html.length <= 100).map((r) => r.type).join(', '));
ok('every one of them is marked as a blank form',
  sweep.every((r) => /data-report-blank="true"/.test(r.html) && /data-blank-form="true"/.test(r.html)),
  sweep.filter((r) => !/data-blank-form="true"/.test(r.html)).map((r) => r.type).join(', '));
ok('and every one says in words that the figures are an empty form, not a measured zero',
  sweep.every((r) => /Blank form — no records in this period/.test(r.html) &&
    /must not be read as results/.test(r.html)));
ok('no blank form prints a placeholder instead of a value',
  sweep.every((r) => !/NaN|undefined|\[object Object\]|>null</.test(r.html)),
  sweep.filter((r) => /NaN|undefined|\[object Object\]|>null</.test(r.html)).map((r) => r.type).join(', '));
ok('a blank form does not claim a record it does not have',
  sweep.every((r) => !/data-preserved="true"/.test(r.html)));

run(`globalThis.__blankIssue = REPORTS.generate('expenditure', {countyId:'all'},
  DB.db.users.find(u => u.status === 'active' && RBAC.has(u, 'report.expenditure')))`);
ok('generating on an empty register marks the issued report blank', run('__blankIssue.blank') === true);
ok('and the preserved document carries the blank-form notice',
  run('REPORTS.preserved(__blankIssue).ok') === true &&
  /data-blank-form="true"/.test(run('REPORTS.preserved(__blankIssue).html')));

/* ---- restore, and check the control ------------------------------------- */
run(`DB.db = JSON.parse(${JSON.stringify(savedDb)});`);
const withData = run(`buildReportDoc('patient_figures', {countyId:'kisumu'}, __reporter)`);
ok('the same report is not marked blank when the register does hold records',
  /data-report-blank="false"/.test(withData) && !/data-blank-form="true"/.test(withData));

console.log(`report-snapshot-and-blank-forms: ${passed} checks passed`);
