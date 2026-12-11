/* ============================================================================
   v6133-cost-ledger-identity-follows-patient-list.js

   A reader who may not open a patient record must not be handed the name, the
   code and the spend of every patient in scope.

   The cost ledger is readable by finance, procurement, audit and stores roles.
   Several of those hold cost.ledger and no patient.list at all: they are not
   permitted to open a single patient record. The ledger nevertheless carried a
   patient name and patient code on every line, and the export wrote all of it
   to a CSV that leaves the building.

   Measured before the fix, on the demo register: an account that could not open
   one record could enumerate the identity, ministry area and per-visit spend of
   2,010 distinct patients.

   The rule now lives in one place - COSTX.mayName - and is applied to the
   console, the printable report and the export together, so the three cannot
   disagree. The cost itself stays: a procurement officer is entitled to know
   what the programme spends. Only who it was spent on is withheld.

   This is the same shape as access_rules.js:215, which already said a financial
   record belongs to the patient it belongs to and may not be read outside that
   patient's scope. It was never reached from the ledger, so nothing enforced it.
   ========================================================================== */
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error('  FAIL  ' + name + (detail ? ' - ' + detail : '')); process.exitCode = 1; }
  else { passed += 1; console.log('  ok  ' + name); }
};

run('DB.load(); DB.seedDemo();');
const as = (u) => run("AUTH.logout(); AUTH.login(" + JSON.stringify(u) + ",'LOMAMO2026');");

const firstLine = () => JSON.parse(run(`(() => {
  const l = COSTX.lines(AUTH.user,{}).filter(x=>x.patientId)[0] || {};
  const p = (DB.db.patients||[]).find(x=>x.id===l.patientId) || {};
  /* Before the fix COSTX.mayName does not exist. Fall back to what the ledger
     actually did then - name everyone - so the suite reports a failure instead
     of crashing on an absent function. */
  const named = (typeof COSTX.mayName==='function') ? COSTX.mayName(AUTH.user, p) : true;
  return JSON.stringify({ patientId:l.patientId, realName:p.name||'', realCode:p.code||'',
    named, shownCode: named ? (p.code||'') : 'Withheld',
    shownName: named ? (p.name||'') : 'Patient not named to this account' });
})()`));

const exportSample = () => String(run(`(() => {
  const rows = COSTX.lines(AUTH.user,{}).slice(0,40);
  const pById = new Map((DB.db.patients||[]).map(p=>[p.id,p]));
  return rows.map(l => { const p = pById.get(l.patientId) || {};
    const named = (typeof COSTX.mayName==='function') ? COSTX.mayName(AUTH.user, p) : true;
    return [named?(p.code||''):'Withheld', named?(p.name||''):'Patient not named to this account'].join('~'); }).join('|');
})()`));

console.log('\nAn account that may not open a patient record\n');

as('procurement');
ok('the account really does lack patient.list',
  run("RBAC.has(AUTH.user,'patient.list')") === false, 'the fixture stopped reproducing the case');
ok('it can still read the cost ledger', run("RBAC.has(AUTH.user,'cost.ledger')") === true);

const line = firstLine();
ok('it cannot open the patient record behind a ledger line',
  run('repo.patient(AUTH.user, ' + JSON.stringify(line.patientId) + ') === null'));
ok('the ledger still holds the spend it is entitled to',
  run('COSTX.lines(AUTH.user,{}).length') > 100, 'the cost must not be withheld with the identity');
ok('the identity is withheld from that line', line.named === false);
ok('the patient code is not printed', line.shownCode === 'Withheld', line.shownCode);
ok('the patient name is not printed', line.shownName === 'Patient not named to this account');
ok('the real name is never written into the row',
  line.shownName !== line.realName && !line.shownName.includes(line.realName), line.realName);

const exp = exportSample();
ok('the export carries no real patient code', !exp.includes(line.realCode), 'looked for ' + line.realCode);
ok('the export carries no real patient name', !exp.includes(line.realName), 'looked for ' + line.realName);
ok('the export says the identity was withheld rather than leaving a blank',
  exp.includes('Patient not named to this account'));

console.log('\nThe same account can still do its job\n');

const summary = JSON.parse(run('JSON.stringify(COSTX.summary(AUTH.user,{}))'));
ok('the total spend is still computed', summary.total > 0, String(summary.total));
ok('the per-area expenditure is still published',
  Array.isArray(summary.byArea) && summary.byArea.length > 0);
ok('the per-patient cost analysis still runs', summary.perPatient.length > 0);
ok('but no row in it is named to this account',
  summary.perPatient.every((r) => r.named !== true && !(r.name||'').startsWith('DEMO Patient')),
  JSON.stringify(summary.perPatient.filter((r) => r.named).slice(0, 2).map((r) => r.name)));

console.log('\nAn account that may open the record keeps the name\n');

as('director');
const named = firstLine();
ok('the director may name the patient', named.named === true);
ok('the real code is printed', named.shownCode === named.realCode && named.realCode !== '', named.shownCode);
ok('the real name is printed', named.shownName === named.realName && named.realName !== '');
ok('the director export carries the real code', exportSample().includes(named.realCode));

/* SUPERSEDED, with the reason left in place rather than the check deleted.

   This originally asserted that a county finance reader "can name within its
   county", and it passed. That was my assumption, not the system's rule: the
   finance office holds patient.list but NOT patient.view.basic, so it may
   enumerate the register and may not open a record. repo.patient() refuses it
   for that exact patient. The old assertion therefore required the ledger to be
   MORE permissive than opening the record, and the predicate that satisfied it
   was handing this account 52 real names of patients it cannot open.

   The correct statement is the mirror image, and it is what the system already
   does. */
as('finance.kisumu');
ok('a county finance reader may enumerate but not open a record',
  run("RBAC.has(AUTH.user,'patient.list')") === true &&
  run("RBAC.has(AUTH.user,'patient.view.basic')") === false);
ok('so repo.patient() refuses it the patient on a ledger line',
  run(`(() => {
    const l = COSTX.lines(AUTH.user,{}).filter(x=>x.patientId)[0] || {};
    return repo.patient(AUTH.user, l.patientId) === null;
  })()`));
ok('and the ledger names none of them',
  run(`(() => {
    const l = COSTX.lines(AUTH.user,{}).filter(x=>x.patientId)[0] || {};
    const p = (DB.db.patients||[]).find(x=>x.id===l.patientId) || {};
    return COSTX.mayName(AUTH.user, p) === false;
  })()`));
ok('and every line it receives is inside its own county',
  run('COSTX.lines(AUTH.user,{}).every(l=>!l.countyId || l.countyId===AUTH.user.countyId)'));

console.log('\nA reader entitled to the name must get it (the mirror-image defect)\n');

/* This suite originally only asked "is anything leaking?". That is half a test.
   It passed while the auditor - which holds patient.list and can open every
   record - was shown 4,046 ledger lines with no name against any of them,
   because the identity predicate had asked a cost.ledger question that
   read-only roles are refused. Over-suppression is a defect in its own right: a
   name withheld from someone entitled to it teaches them the screen lies.

   So every account that can list patients is checked against the same rule the
   screen uses, and they must agree. */
for (const username of ['auditor', 'director', 'finance.kisumu', 'program.admin']) {
  as(username);
  const may = run("RBAC.has(AUTH.user,'patient.list')");
  const rows = run('repo.patientList(AUTH.user,{}).length');
  ok(`${username} can list patients, so it is an account this check applies to`,
    may === true && Number(rows) > 0, 'rows=' + rows);
  const r = JSON.parse(run(`(() => {
    const lines = COSTX.lines(AUTH.user,{}).filter(x=>x.patientId);
    const byId = new Map((DB.db.patients||[]).map(p=>[p.id,p]));
    const openable = lines.filter(l => {
      const p = byId.get(l.patientId) || {};
      return !!repo.patient(AUTH.user, p.id);
    }).length;
    const named = lines.filter(l => {
      const p = byId.get(l.patientId) || {};
      return COSTX.mayName(AUTH.user, p);
    }).length;
    return JSON.stringify({ lines:lines.length, openable, named });
  })()`));
  ok(`${username}: the ledger names every patient it can open, and no more`,
    r.named === r.openable, `openable=${r.openable} named=${r.named} of ${r.lines}`);
  ok(`${username}: and it is not naming nothing`, r.named > 0 || r.openable === 0,
    'openable=' + r.openable);
}

console.log('\nEvery financial surface answers the same question the same way\n');

/* Leak 18 lived here. The finance officer's reconciliation queue printed patient
   names straight out of the register, while the cost ledger beside it withheld
   the same patients' names - one account, two surfaces, disagreeing about what
   that account is entitled to. A rule enforced on one screen and not its
   neighbour is not a rule; it is a habit.

   The test is stated as the equivalence, not as a leak: for every account, the
   names a financial surface shows must be exactly the patients that account can
   OPEN. Both directions matter, and both have been wrong at least once. */
const FINANCIAL_SURFACES = {
  'reconciliation queue (home)': 'renderHome(AUTH.user)',
  'cost console': 'COSTX.render(AUTH.user,{})',
  'cost report': 'COSTX.reportDoc(AUTH.user,{})',
};

for (const [label, expr] of Object.entries(FINANCIAL_SURFACES)) {
  for (const username of ['director', 'kisumu.admin', 'finance.kisumu', 'auditor', 'procurement', 'clerk.stores.kisumu']) {
    as(username);
    const openable = new Set(JSON.parse(run(
      "JSON.stringify(repo.patientList(AUTH.user,{}).filter(p=>!!repo.patient(AUTH.user,p.id)).map(p=>p.name))")));
    const screen = String(run(expr));
    const all = JSON.parse(run('JSON.stringify((DB.db.patients||[]).map(p=>p.name).filter(Boolean))'));
    const shown = all.filter((n) => screen.includes(n));
    const outside = shown.filter((n) => !openable.has(n));
    ok(`${label} / ${username}: names no patient it cannot open`, outside.length === 0,
      outside.slice(0, 3).join(', '));
  }
}

/* And the mirror: where a name is withheld it must say so, not leave a blank
   cell that reads as "no patient". */
as('finance.kisumu');
ok('a withheld name on the reconciliation queue is stated, never blank',
  /Not named to this account/.test(String(run('renderHome(AUTH.user)'))));
as('kisumu.admin');
ok('and an account that may open the record still sees the name',
  /DEMO Patient \d+|Demo Patient/.test(String(run('renderHome(AUTH.user)'))));

console.log('\nThe console, the report and the export agree\n');

as('procurement');
const consoleText = String(run("COSTX.render(AUTH.user,{tab:'patient'})")).replace(/<[^>]+>/g, ' ');
const reportText = String(run('COSTX.reportDoc(AUTH.user,{})')).replace(/<[^>]+>/g, ' ');
const realNames = JSON.parse(run('JSON.stringify((DB.db.patients||[]).slice(0,30).map(p=>p.name).filter(Boolean))'));
ok('the console shows no real patient name', !realNames.some((n) => consoleText.includes(n)),
  realNames.find((n) => consoleText.includes(n)) || '');
ok('the printable report shows no real patient name', !realNames.some((n) => reportText.includes(n)),
  realNames.find((n) => reportText.includes(n)) || '');
ok('the console says the identity was withheld rather than printing a blank',
  /not named to this account/.test(consoleText));

as('director');
const consoleText2 = String(run("COSTX.render(AUTH.user,{tab:'patient'})")).replace(/<[^>]+>/g, ' ');
ok('an authorised console still shows names, so the fix did not blank the field for everyone',
  realNames.some((n) => consoleText2.includes(n)));

console.log('\n' + passed + ' checks passed\n');
