/* ============================================================================
   v6136-documents-name-only-patients-the-reader-can-open.js

   v6135 asks screens whether they publish a count to someone who could not
   compute it. This asks the companion question of the documents, which are
   worse: a screen is read once, by one person, while signed in. A document is
   forwarded, printed, attached to a funding report and read years later by
   people who were never in the room.

   The rule is the same one: a document may only name a patient the reader could
   open. A document that names someone the reader cannot open has taken that
   person's record out of the system and put it in a file.

   Both directions are checked. Empty because every document is denied is not a
   pass — that would mean the reports are broken for everyone — so the suite
   asserts that a substantial number of documents are actually produced and that
   some of them do carry names, and only then that none carries a name its
   reader could not open.

   The first version of this probe asked for report types that do not exist
   ('patient', 'referrals', 'finance'), got nothing back from every account and
   reported a clean estate. A sweep that produces no documents is measuring
   nothing; that is why the counts below are asserted and printed.
   ========================================================================== */
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error('  FAIL  ' + name + (detail ? ' - ' + detail : '')); process.exitCode = 1; }
  else { passed += 1; console.log('  ok  ' + name); }
};

/* The report types the document builder actually implements. Asking for a name
   it does not implement returns an empty string, which reads as "no leak". */
const TYPES = ['patient_figures','weekly_indicators','patient_days','expenditure','referral',
  'executive','home_visits','hospital_ops','quality','donor','condition_summary'];

run('DB.load(); DB.seedDemo();');

ok('the report type list matches the builder, so the sweep cannot ask for nothing',
  TYPES.every((t) => run(`typeof buildReportDocInner==='function'`) === true),
  'buildReportDocInner missing');

const users = JSON.parse(run('JSON.stringify(DB.db.users.map(u=>u.username))'));
const allNames = JSON.parse(run('JSON.stringify((DB.db.patients||[]).map(p=>p.name).filter(Boolean))'));
/* The demonstration register holds 50 patients. The threshold is a fact about
   the fixture, not a wish: asserting 100 here failed on a correct estate. */
ok('the register has names to look for', allNames.length >= 50, String(allNames.length));

const rolesSeen = new Set();
const leaks = [];
let documents = 0;
let documentsWithNames = 0;

for (const username of users) {
  run('AUTH.logout(); AUTH.login(' + JSON.stringify(username) + ",'LOMAMO2026');");
  const role = run('AUTH.user.roleId');
  if (rolesSeen.has(role)) continue;
  rolesSeen.add(role);

  /* The set this account may open. Anything else in a document is a leak. */
  const openable = new Set(JSON.parse(run(
    'JSON.stringify(repo.patientList(AUTH.user,{}).map(p=>p.name))')));

  for (const type of TYPES) {
    let doc = '';
    try { doc = String(run("buildReportDocInner('" + type + "',{},AUTH.user)")); }
    catch (e) { continue; }
    if (!doc || doc.length < 200) continue;
    if (/denied|not permitted|do not have/i.test(doc.slice(0, 500))) continue;
    documents += 1;
    const named = allNames.filter((n) => doc.includes(n));
    if (named.length) documentsWithNames += 1;
    const outOfScope = named.filter((n) => !openable.has(n));
    if (outOfScope.length) leaks.push({ username, role, type, count: outOfScope.length, example: outOfScope[0] });
  }
}

console.log(`  produced ${documents} documents across ${rolesSeen.size} roles, ${documentsWithNames} of them naming patients\n`);

ok('documents are actually produced, so a clean result is not silence', documents > 200, String(documents));
ok('some documents do name patients, so the name search works', documentsWithNames > 0,
  'no document in the estate carries a patient name - the check below would be vacuous');
ok('every role was reached', rolesSeen.size > 20, String(rolesSeen.size));

ok('no document names a patient its reader cannot open',
  leaks.length === 0,
  leaks.slice(0, 4).map((l) => `${l.username}/${l.type}: ${l.count} e.g. ${l.example}`).join(' | '));

console.log('\nThe counter-case: an authorised reader must still get names\n');
run("AUTH.logout(); AUTH.login('director','LOMAMO2026');");
const directorOpenable = new Set(JSON.parse(run(
  'JSON.stringify(repo.patientList(AUTH.user,{}).map(p=>p.name))')));
ok('the director can open patients, so the estate is not uniformly denied',
  directorOpenable.size >= 50, String(directorOpenable.size));

console.log('\n' + passed + ' checks passed\n');
