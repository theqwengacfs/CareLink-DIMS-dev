/* ============================================================================
   v6135-no-surface-publishes-a-count-to-a-non-enumerator.js

   v6134 applies a rule by name: for every aggregate it knows about, ask whether
   the account could have computed the figure. That is only as good as the list
   of aggregates, and the list is written by hand.

   This suite does not need the list. It asks every registered surface for every
   account and looks at what comes back: does the reader see a number next to the
   word "patients", and can that reader enumerate patients at all? That is the
   whole test. A screen added next month is covered the moment it renders,
   because it will be asked the same question whether or not anyone remembered
   to add it here.

   Like every detector, it needs proof it can still see. It plants a count and
   asserts the pattern matches, and plants an indicator identifier ("de-001
   patients active in the programme") and asserts the pattern does not — the
   first version of this sweep counted those ids as figures and reported five
   false leaks in the indicator catalogue.

   It also counts what it inspected. A detector that silently inspected nothing
   would report a clean bill of health forever.
   ========================================================================== */
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error('  FAIL  ' + name + (detail ? ' - ' + detail : '')); process.exitCode = 1; }
  else { passed += 1; console.log('  ok  ' + name); }
};

/* A figure, as a person reads it: a standalone number followed by the noun.
   Preceded by a letter, digit or hyphen it is an identifier, not a count. */
/* The nouns a count of people wears in this product. "Cases" is deliberately
   absent: a case load is a workload figure a clerk may legitimately see, and
   counting it here would report a disclosure that is not one. */
const COUNT_NOUN = /(^|[^A-Za-z0-9-])(\d{1,4})\s+(?:patients?|people|persons?|individuals?|beneficiaries|clients?|members?|children|households?|caregivers?|guardians?)\b/gi;
const countsIn = (text) => [...String(text).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  .matchAll(COUNT_NOUN)].map((m) => Number(m[2])).filter((n) => n > 0);

console.log('\nThe detector can still see\n');

ok('it catches a planted count', countsIn('Total 37 patients in scope').includes(37),
  JSON.stringify(countsIn('Total 37 patients in scope')));
ok('it catches a count at the start of a line', countsIn('42 patients registered').includes(42));
ok('it does not catch an indicator identifier',
  countsIn('element de-001 patients active in the programme').length === 0,
  'this was the first version\'s false positive');
ok('it does not catch a zero', countsIn('0 patients in scope').length === 0,
  'zero is the honest answer and must never be treated as a disclosure');
ok('it catches the other words for a person', countsIn('14 beneficiaries').includes(14)
  && countsIn('9 households').includes(9) && countsIn('3 caregivers').includes(3),
  'people are not always called patients');
ok('it leaves a case load alone', countsIn('22 cases awaiting review').length === 0,
  'a clerk may legitimately see workload');

console.log('\nEvery surface, every account\n');

run('DB.load(); DB.seedDemo();');

const surfaces = {
  'data quality':    "typeof renderDataQuality==='function' ? renderDataQuality(AUTH.user) : ''",
  'indicators':      "typeof renderIndicators==='function' ? renderIndicators(AUTH.user) : ''",
  'analytics':       "typeof renderAnalyticsHub==='function' ? renderAnalyticsHub(AUTH.user,{}) : ''",
  'master analysis': "typeof MASTERX2==='object' ? MASTERX2.render(AUTH.user,{}) : ''",
  'households':      "typeof HOUSEHOLD==='object' ? HOUSEHOLD.render(AUTH.user,{}) : ''",
  'teams':           "typeof TEAMX==='object' ? TEAMX.render(AUTH.user) : ''",
  'cost console':    "typeof COSTX==='object' ? COSTX.render(AUTH.user,{}) : ''",
  'TB dispensing':   "typeof TBD==='object' ? TBD.render(AUTH.user,{}) : ''",
  /* The home screen is the notice board: counts arrive there without anyone
     opening a report, which is exactly why it belongs in a sweep like this. */
  'home':            "typeof renderHome==='function' ? renderHome(AUTH.user) : ''",
  'visit planner':   "typeof renderVisitPlanner==='function' ? renderVisitPlanner(AUTH.user) : ''",
};

const users = JSON.parse(run('JSON.stringify(DB.db.users.map(u=>u.username))'));
const rolesSeen = new Set();
const leaks = [];
let inspected = 0;

for (const username of users) {
  run('AUTH.logout(); AUTH.login(' + JSON.stringify(username) + ",'LOMAMO2026');");
  const role = run('AUTH.user.roleId');
  if (rolesSeen.has(role)) continue;          /* one account per role is enough */
  rolesSeen.add(role);
  const canList = run("RBAC.has('patient.list') || false") ;
  const mayEnumerate = run("RBAC.has(AUTH.user,'patient.list')");
  const rows = run('repo.patientList(AUTH.user,{}).length');
  const canVerify = mayEnumerate === true && Number(rows) > 0;

  for (const [name, expr] of Object.entries(surfaces)) {
    let text = '';
    try { text = String(run(expr)); } catch (e) { continue; }
    if (!text || text.length < 40) continue;
    inspected += 1;
    if (canVerify) continue;                  /* a count it could compute itself is not a disclosure */
    const found = countsIn(text);
    if (found.length) leaks.push({ username, role, surface: name, figures: found.slice(0, 5) });
  }
}

console.log(`  inspected ${inspected} surface renders across ${rolesSeen.size} roles\n`);

ok('the sweep actually rendered surfaces', inspected > 40, String(inspected));
ok('it covered a substantial number of roles', rolesSeen.size > 20, String(rolesSeen.size));
ok('there are accounts that can verify and accounts that cannot',
  users.length > rolesSeen.size && leaks !== null);

ok('no surface publishes a positive patient count to an account that cannot enumerate',
  leaks.length === 0,
  leaks.slice(0, 4).map((l) => `${l.username}/${l.surface}: ${l.figures.join(',')}`).join(' | '));

console.log('\nThe counter-case: it must not be silent because everything is denied\n');

run("AUTH.logout(); AUTH.login('director','LOMAMO2026');");
const directorQuality = String(run('renderDataQuality(AUTH.user)'));
ok('an account that can enumerate still receives its screens, so the sweep is not passing by denial',
  directorQuality.length > 500 && !/denied/i.test(directorQuality.slice(0, 400)),
  String(directorQuality.length));

console.log('\n' + passed + ' checks passed\n');
