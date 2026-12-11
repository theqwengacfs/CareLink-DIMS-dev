/* ============================================================================
   v6137-search-confirms-nothing-out-of-scope.js

   Search is the surface where a system confirms a person exists without ever
   showing them. A reader who types a name and gets a hit has learnt that this
   person is in the register. That is a disclosure even when every field on the
   result is withheld, and it is the kind that answers the question an outsider
   is actually asking: "is she a patient here?"

   The rule: a search run by a reader may only confirm patients that reader
   could open. `repo.search` already filters through `RBAC.patientVisible`, so
   this suite's job is to hold that true as the surface changes - it searches
   every patient name as every role and asserts nothing outside the role's own
   list comes back.

   This probe was wrong twice before it was right, and both mistakes are why the
   counts below are printed rather than assumed:

   1. It called `repo.search` as if it returned an array and read `.length` off
      an object, so every search "found nothing" and the estate looked clean.
   2. It had no positive control, so it could not tell a clean estate from a
      broken probe. It now requires that searches do succeed for most accounts
      that hold patients - 21 of 36 roles here - before the zero means anything.
   ========================================================================== */
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error('  FAIL  ' + name + (detail ? ' - ' + detail : '')); process.exitCode = 1; }
  else { passed += 1; console.log('  ok  ' + name); }
};

run('DB.load(); DB.seedDemo();');

console.log('\nThe probe can see a working search\n');

run("AUTH.logout(); AUTH.login('coord.nyalenda','LOMAMO2026');");
const shape = run('JSON.stringify(Object.keys(repo.search(AUTH.user,"DEMO")))');
ok('repo.search returns a patient list, not a bare array - the shape this suite assumes',
  /"patients"/.test(String(shape)) && /"requests"/.test(String(shape)), String(shape));
const ownHit = run(`(function(){
  var list = repo.patientList(AUTH.user,{});
  if(!list.length) return 'no patients';
  var h = repo.search(AUTH.user, list[0].name) || {patients:[]};
  return (h.patients||[]).some(function(p){return p.id===list[0].id;}) ? 'hit' : 'miss';
})()`);
ok('a coordinator searching its own patient gets that patient back', ownHit === 'hit', String(ownHit));

console.log('\nEvery role, every patient name\n');

const users = JSON.parse(run('JSON.stringify(DB.db.users.map(u=>u.username))'));
const rolesSeen = new Set();
const outside = [];
let probed = 0;
let working = 0;

for (const username of users) {
  run('AUTH.logout(); AUTH.login(' + JSON.stringify(username) + ",'LOMAMO2026');");
  const role = run('AUTH.user.roleId');
  if (rolesSeen.has(role)) continue;
  rolesSeen.add(role);
  probed += 1;

  const r = JSON.parse(run(`(function(){
    var out = { hits: [], own: [] };
    try {
      (DB.db.patients||[]).slice(0,30).forEach(function(p){
        var h = repo.search(AUTH.user, p.name) || { patients: [] };
        if ((h.patients||[]).some(function(x){ return x.id === p.id; })) out.hits.push(p.id);
      });
      out.own = repo.patientList(AUTH.user,{}).map(function(p){ return p.id; });
    } catch(e){ out.err = String(e.message).slice(0,120); }
    return JSON.stringify(out);
  })()`));

  ok(`${username}: search does not throw`, !r.err, r.err);
  const own = new Set(r.own || []);
  if ((r.hits || []).length) working += 1;
  const bad = (r.hits || []).filter((id) => !own.has(id));
  if (bad.length) outside.push({ username, role, count: bad.length, example: bad[0] });
}

console.log(`  probed ${probed} roles; ${working} of them confirm patients they hold\n`);

ok('the probe ran across the whole role catalogue', probed > 30, String(probed));
ok('searches genuinely succeed for accounts that hold patients, so a zero here is not a broken probe',
  working > 15, String(working));
ok('no search confirms a patient its reader cannot open',
  outside.length === 0,
  outside.slice(0, 4).map((o) => `${o.username}: ${o.count} (e.g. ${o.example})`).join(' | '));

console.log('\nAn account with no patients in scope confirms nothing\n');

let emptyAccounts = 0;
for (const username of users) {
  run('AUTH.logout(); AUTH.login(' + JSON.stringify(username) + ",'LOMAMO2026');");
  const has = run('repo.patientList(AUTH.user,{}).length');
  if (Number(has) !== 0) continue;
  emptyAccounts += 1;
  const hits = run(`(function(){
    var n = 0;
    (DB.db.patients||[]).slice(0,10).forEach(function(p){
      var h = repo.search(AUTH.user, p.name) || { patients: [] };
      n += (h.patients||[]).length;
    });
    return n;
  })()`);
  ok(`${username} (no patients in scope) finds nothing`, Number(hits) === 0, 'hits=' + hits);
}
ok('there were such accounts to check', emptyAccounts > 0, String(emptyAccounts));

/* ---- identity, not only scope ---------------------------------------------
   Every check above asks whether a search reaches outside the reader's LIST.
   None asked whether the reader may be shown a name at all, and that is the
   gap Leak 27 walked through: the finance officer and the president both hold
   `patient.list`, so a search for "DEMO" returned five names and five CareLink
   codes - while neither could open a single one of those records. A list of
   records is not a list of people who may be identified. */
console.log('\nIdentity: a hit must be a record the reader could open\n');

for (const username of ['finance.kisumu', 'president', 'kisumu.admin']) {
  run('AUTH.logout(); AUTH.login(' + JSON.stringify(username) + ",'LOMAMO2026');");
  const listed = Number(run('repo.patientList(AUTH.user,{}).length'));
  const openable = Number(run("repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).length"));
  const hits = Number(run('repo.search(AUTH.user,"DEMO").patients.length'));
  if (openable === 0) {
    ok(`${username} may list ${listed} records and open none`, listed > 0, 'listed=' + listed);
    ok(`${username} therefore confirms nothing by name`, hits === 0, 'hits=' + hits);
  } else {
    ok(`${username} still finds the records it can open`, hits > 0, 'hits=' + hits);
  }
}

console.log('\n' + passed + ' checks passed\n');
