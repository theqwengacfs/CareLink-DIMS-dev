/* ============================================================================
   v6134-aggregates-cannot-exceed-what-the-reader-can-verify.js

   A general rule, replacing the surface-by-surface reasoning that A4 had been
   running on.

   Every suppression decision so far was argued one screen at a time: is this
   table's floor low enough, does this pivot need a band, does this ledger need a
   name. Each argument was sound and each was local, so nothing stopped the next
   aggregate from publishing a figure that its reader could not have arrived at
   themselves.

   The rule that actually holds is this: an aggregate may only be published to a
   reader who could compute it themselves. If you can list the patients, a count
   of them tells you nothing you did not already have - suppress it and the
   screen is lying about its own arithmetic. If you cannot list them, any figure
   you did not have before is a disclosure, however small it looks.

   This suite applies that rule to every aggregate surface and every account in
   the register at once, so a new surface joins the audit by existing. It also
   pins the two cases that were argued and settled in v6.11.25, so the reason
   they were left alone is executable and not just a comment:

     - the analytics pivot needs no band, because everyone who reaches it either
       can enumerate what it counts or gets an empty grid;
     - the cost ledger does need one, because its readers include accounts that
       hold cost.ledger and no patient.list, and it was handing them names.
   ========================================================================== */
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error('  FAIL  ' + name + (detail ? ' - ' + detail : '')); process.exitCode = 1; }
  else { passed += 1; console.log('  ok  ' + name); }
};

run('DB.load(); DB.seedDemo();');

const users = JSON.parse(run('JSON.stringify(DB.db.users.map(u=>u.username))'));
const denyRe = /denied|do not have|not permitted|no access|restricted/i;

/* One call per account, so the enumeration cost is paid once. */
function scan(u) {
  run('AUTH.logout(); AUTH.login(' + JSON.stringify(u) + ",'LOMAMO2026');");
  const env = JSON.parse(run(`(() => {
    const user = AUTH.user;
    const out = { account: user.username, role: user.roleId };
    out.hasList = RBAC.has(user, 'patient.list');
    out.rows = repo.patientList(user, {}).length;
    let pivot = { rows:0, grand:0, named:[] };
    try { const r = PIVOT6.compute(user, {});
      pivot.rows = (r.rows || []).length; pivot.grand = Number(r.grandTotal) || 0; }
    catch (e) { pivot = { rows:0, grand:0, named:[], threw:true }; }
    out.pivot = pivot;
    let cost = { rows:0, named:0, total:0 };
    try { const s = COSTX.summary(user, {});
      cost.rows = s.perPatient.length; cost.total = Number(s.total) || 0;
      /* Judge the output, not the flag. Before the fix there is no 'named'
         property at all, and undefined !== true would let a reverted build
         pass every check below. What must be absent is the identifier. */
      cost.byId = new Map((DB.db.patients || []).map(p => [p.id, p]));
      cost.realNames = s.perPatient.filter(x => {
        const p = cost.byId.get(x.patientId) || {};
        return p.name && String(x.name || '').includes(p.name);
      }).length;
      cost.realCodes = s.perPatient.filter(x => {
        const p = cost.byId.get(x.patientId) || {};
        return p.code && String(x.code || '') === p.code;
      }).length; }
    catch (e) { cost = { rows:0, total:0, realNames:0, realCodes:0, threw:true }; }
    out.cost = cost;
    let quality = '';
    try { quality = String(renderDataQuality(user)); } catch (e) { quality = '__ERR__'; }
    out.qualityRows = (DB.db.patients || []).filter(p => quality.includes(p.name)).length;
    out.qualityDenied = ${denyRe}.test(quality.slice(0, 1400));
    let master = '';
    try { master = String(MASTERX2.render(user, {})); } catch (e) { master = '__ERR__'; }
    out.masterNames = (DB.db.patients || []).filter(p => master.includes(p.name)).length;
    out.masterDenied = ${denyRe}.test(master.slice(0, 1400));
    return JSON.stringify(out);
  })()`));
  return env;
}

const scans = users.map(scan);

/* An account that cannot enumerate the register - no patient.list, or a list
   that comes back empty - must not be handed a positive figure about it. */
const cannotVerify = scans.filter((s) => !s.hasList || s.rows === 0);

console.log('\nThe rule: an aggregate may not exceed what its reader can verify\n');

ok('the register has accounts on both sides of the line, so the check has something to compare',
  cannotVerify.length > 0 && scans.some((s) => s.hasList && s.rows > 0),
  cannotVerify.length + ' of ' + scans.length + ' cannot verify');
ok('a reader who can enumerate is common enough to be the normal case',
  scans.filter((s) => s.hasList && s.rows > 0).length > 20);
ok('several readers hold a report capability and still cannot enumerate',
  cannotVerify.some((s) => s.hasList && s.rows === 0),
  'a role with patient.list but no rows in scope is still a non-enumerator');

for (const s of cannotVerify) {
  const p = s.pivot || {};
  ok(`pivot publishes no count to ${s.account} (${s.role})`,
    (p.rows === 0 && !p.grand) , 'rows=' + p.rows + ' grand=' + p.grand);
}
for (const s of cannotVerify) {
  ok(`cost analysis prints no real patient name to ${s.account} (${s.role})`,
    (s.cost.realNames || 0) === 0, 'rows carrying a real name=' + s.cost.realNames);
}
for (const s of cannotVerify) {
  ok(`cost analysis prints no real patient code to ${s.account} (${s.role})`,
    (s.cost.realCodes || 0) === 0, 'rows carrying the real code=' + s.cost.realCodes);
}
for (const s of cannotVerify) {
  ok(`quality screen lists no patient to ${s.account} (${s.role})`,
    s.qualityDenied || s.qualityRows === 0, 'names=' + s.qualityRows);
}
for (const s of cannotVerify) {
  ok(`master analysis lists no patient to ${s.account} (${s.role})`,
    s.masterDenied || s.masterNames === 0, 'names=' + s.masterNames);
}

console.log('\nThe counter-case: suppression must not be ceremony\n');

/* If a reader can list the patients, withholding the count from them is not
   safety, it is a screen that contradicts its own data. */
const enumerators = scans.filter((s) => s.hasList && s.rows > 0);
ok('there are enumerators to check', enumerators.length > 20, String(enumerators.length));

const masterReachable = enumerators.filter((s) => !s.masterDenied);
ok('the master analysis is reachable by enumerators at all, so its gate is not a blanket denial',
  masterReachable.length > 0, String(masterReachable.length));
ok('every account that reaches the master analysis can enumerate the register it summarises',
  enumerators.length > 0 && scans.filter((s) => !s.masterDenied && !(s.hasList && s.rows > 0)).length === 0,
  JSON.stringify(scans.filter((s) => !s.masterDenied && !(s.hasList && s.rows > 0)).map((s) => s.account)));

const pivotProducers = enumerators.filter((s) => s.pivot.rows > 0);
ok('the pivot still produces a grid for readers who can verify it', pivotProducers.length > 0,
  String(pivotProducers.length));

console.log('\nThe two cases argued in v6.11.25 are pinned here\n');

/* The pivot was deliberately left unsuppressed. That decision is only sound
   while its audience is exactly the set of accounts that can enumerate. */
const pivotGridButCannotVerify = scans.filter((s) => s.pivot.rows > 0 && (!s.hasList || s.rows === 0));
ok('no account gets a pivot grid it could not have built from its own list',
  pivotGridButCannotVerify.length === 0,
  JSON.stringify(pivotGridButCannotVerify.map((s) => s.account)));

/* The cost ledger was suppressed for identity, not for counts: a reader who may
   not open a record still sees the spend, it simply no longer says who. */
const costOnly = scans.filter((s) => s.cost.rows > 0 && (!s.hasList || s.rows === 0));
ok('the cost analysis still reaches accounts that cannot enumerate', costOnly.length > 0,
  'this is why it needed a rule of its own');
ok('and every one of them gets spend without a name',
  costOnly.every((s) => s.cost.realNames === 0 && s.cost.realCodes === 0),
  JSON.stringify(costOnly.map((s) => s.account + ':' + s.cost.realNames + '/' + s.cost.realCodes)));
ok('while keeping a real total, so the fix did not blank the analysis',
  costOnly.every((s) => s.cost.total > 0), JSON.stringify(costOnly.map((s) => s.cost.total)));

console.log('\n' + passed + ' checks passed\n');
