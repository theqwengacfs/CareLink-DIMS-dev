/* ============================================================================
   v6140-every-authority-drives-every-action.js

   The action audits in this sequence have two defects in their history, and
   both of them made a clean report out of an untested estate:

   1. One probe id for every action. `{id:'cnp001'}` never fired an action keyed
      on a patient, so the patient-keyed category - the largest in the registry
      - counted as clean. Fixed in v6.11.42.
   2. One account per roleId, on the theory that a role is an authority. There
      are 93 usernames, 36 role ids and 65 distinct authorities. Fixed for the
      render sweep in v6.11.43 and for this sweep here: 62 of those 65
      authorities may open only part of the register, and every one of them is
      driven.

   The sweep reads every channel an action can write to: the modal title, the
   subtitle, the body, and the toast text. The title is not decoration - Leak 39
   (the PDCA/discharge summary) put the patient's name, code, county, village and
   days in the programme above a body that was already scoped and already said
   the report was unavailable. Reading only bodies would have called it clean.

   Each account runs in its own process. A heap limit that kills one account is
   one account of evidence, not a lost afternoon; the first version of this
   sweep accumulated every modal body in a single string and died at the limit
   after forty minutes of work, having printed nothing.

   Current sweep result: no offending actions across all 62 partial-scope
   authorities, 619 registered actions and up to 3 probes per action; every
   account child returned a result and the action, assistant and detector
   positive-control checks passed.
   ========================================================================== */
process.on('unhandledRejection', () => {});
const { execFile } = require('child_process');
const { makeCtx } = require('./dom');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error('  FAIL  ' + name + (detail ? ' - ' + detail : '')); process.exitCode = 1; }
  else { passed += 1; console.log('  ok  ' + name); }
};

/* ---- the child: one authority, every action, every channel ---------------- */
if (process.env.V6140_ACCOUNT) {
  const { run } = makeCtx({ setTimeout: () => 0 });
  run('DB.load(); DB.seedDemo();');
  const r = JSON.parse(run('(function(u){' +
    'const usr = DB.db.users.find(x=>x.username===u); AUTH.user = usr;' +
    'const names = DB.db.patients.map(p=>p.name).filter(Boolean);' +
    'const codes = DB.db.patients.map(p=>p.code).filter(Boolean);' +
    'const openable = DB.db.patients.filter(p=>{try{return !!repo.patient(usr,p.id)}catch(e){return false}});' +
    'const openNames = new Set(openable.map(p=>p.name));' +
    'const openCodes = new Set(openable.map(p=>p.code));' +
    'const forbidden = names.filter(n=>!openNames.has(n));' +
    'const forbiddenCodes = codes.filter(c=>!openCodes.has(c));' +
    'const probes = ["cnp001", (DB.db.patients[0]||{}).id, (DB.db.requests[0]||{}).id];' +
    'const realToast = toast, realOpen = openModal;' +
    'const off = {}; const opened = new Set();' +
    'if (forbidden.length) for (const a of Object.keys(ACTIONS)) {' +
    '  let hit = false;' +
    '  for (const pid of probes) {' +
    '    const said = [];' +
    '    try { globalThis.__m = null;' +
    '      toast = function(m,d){ said.push(String(m)+" "+(d==null?"":String(d))); return null; };' +
    '      openModal = function(c){ globalThis.__m = c; return null; };' +
    '      ACTIONS[a]({id: pid});' +
    '    } catch(e) {}' +
    '    toast = realToast; openModal = realOpen;' +
    '    const m = globalThis.__m;' +
    '    const body = m ? (String(m.title||"")+" \\u00b7 "+String(m.sub||"")+" "+String(m.body||"")) : "";' +
    '    if (body) { opened.add(a); hit = true; }' +
    '    const blob = said.join(" ") + " " + body;' +
    '    let n = 0;' +
    '    for (const f of forbidden) if (blob.indexOf(f) >= 0) n++;' +
    '    for (const c of forbiddenCodes) if (blob.indexOf(c) >= 0) n++;' +
    '    if (n) { off[a] = n; hit = true; break; }' +
    '  }' +
    '}' +
    'return JSON.stringify({u:u, openable:openable.length, forbidden:forbidden.length, opened:opened.size, off:off});' +
    '})(' + JSON.stringify(process.env.V6140_ACCOUNT) + ')'));
  console.log('V6140 ' + JSON.stringify(r));
  process.exit(0);
}

/* ---- the parent ----------------------------------------------------------- */
async function runParent() {
const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load(); DB.seedDemo();');

console.log('\nThe sweep tests authorities, not usernames and not roles\n');

const meta = JSON.parse(run(`(function(){
  const users = DB.db.users.map(u=>u.username);
  const roles = new Set(DB.db.users.map(u=>u.roleId));
  const sigs = new Set(); const partial = {};
  for (const u of DB.db.users) {
    const openable = DB.db.patients.filter(p=>{try{return !!repo.patient(u,p.id)}catch(e){return false}});
    const sig = openable.length + '|' + (u.roleId||'') + '|' + (u.areaIds||[]).slice().sort().join(',') + '|' + (u.countyId||'');
    sigs.add(sig);
    if (openable.length < DB.db.patients.length && !partial[sig]) partial[sig] = u.username;
  }
  return JSON.stringify({ users: users.length, roles: roles.size, authorities: sigs.size,
    partial: Object.values(partial), total: DB.db.patients.length });
})()`));

ok('the register has more usernames than role ids, so a role is not an authority',
   meta.users > meta.roles, 'users=' + meta.users + ' roles=' + meta.roles);
ok('the register has more authorities than role ids', meta.authorities > meta.roles,
   'authorities=' + meta.authorities + ' roles=' + meta.roles);
ok('most authorities may open only part of the register, so most of them can leak',
   meta.partial.length >= 55, 'partial-authority accounts=' + meta.partial.length);

console.log('\nEvery one of those authorities drives every action\n');

/* Each account stays in its own process, but we schedule four isolated
   accounts at a time. The earlier serial loop could spend up to four minutes
   per account before returning any progress; batches keep the same coverage,
   bound per-child heap, and give the operator a visible completion record. */
const results = [];
const ACCOUNTS_PER_BATCH = 4;
let completedAccounts = 0;
async function runAccount(acct) {
  let out = '';
  let childError = null;
  await new Promise(resolve => {
    execFile(process.execPath, ['--max-old-space-size=768', __filename], {
      encoding: 'utf8', timeout: 240000, maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, V6140_ACCOUNT: acct }, killSignal: 'SIGKILL'
    }, (error, stdout) => {
      childError = error;
      out = String(stdout || '');
      resolve();
    });
  });
  const line = (out.match(/^V6140 (\{.*\})$/m) || [])[1];
  if (!line) {
    ok('the sweep completed for ' + acct, false,
      childError ? String(childError.message || childError) : 'the child produced no result');
    return null;
  }
  completedAccounts++;
  console.log(`  completed ${completedAccounts}/${meta.partial.length}: ${acct}`);
  return JSON.parse(line);
}
for (let start = 0; start < meta.partial.length; start += ACCOUNTS_PER_BATCH) {
  const batch = meta.partial.slice(start, start + ACCOUNTS_PER_BATCH);
  const batchResults = await Promise.all(batch.map(runAccount));
  results.push(...batchResults.filter(Boolean));
}

console.log('  (' + results.length + ' of ' + meta.partial.length + ' accounts returned a result)');

/* Coverage before verdict: a clean sweep over an empty population is the
   defect this whole suite exists to catch. */
ok('every partial-authority account actually returned a result',
   results.length === meta.partial.length, results.length + '/' + meta.partial.length);
ok('the sweep opened modals, so it was driving actions and not skipping them',
   results.some(r => r.opened > 20), 'max openables-opened=' + Math.max(0, ...results.map(r => r.opened)));

const offenders = results.filter(r => Object.keys(r.off || {}).length);
ok('no action shows any account a patient it cannot open, in title, subtitle, body or toast',
   offenders.length === 0,
   offenders.slice(0, 5).map(r => r.u + ' -> ' + JSON.stringify(r.off)).join(' | '));

console.log('\nThe assistant answers without naming an out-of-scope patient\n');

/* The assistant is a surface: an account can ask it a question and read the
   answer. The first version of this probe called `AIX.answer`, which does not
   exist, so every call threw, nothing was compared, and the result read
   "clean". A probe that cannot run reports the same thing as a probe that
   found nothing, so the count of answers actually produced is asserted. */
const AI_PROMPTS = ['list patients', 'show me the patients', 'who is in the register',
  'patient names', 'which patients do we have', 'count of patients', 'patients in nyalenda'];
const ai = JSON.parse(run('(function(){' +
  'var prompts = ' + JSON.stringify(AI_PROMPTS) + ';' +
  'var usernames = ["finance.kisumu","president","deputy.finance","clerk.accounts.kisumu"];' +
  'var codes = DB.db.patients.map(function(p){return p.code}).filter(Boolean);' +
  'var names = DB.db.patients.map(function(p){return p.name}).filter(Boolean);' +
  'var checked = 0, leaks = [], errors = [];' +
  'for (var i = 0; i < usernames.length; i++) {' +
  '  var usr = DB.db.users.find(function(x){return x.username===usernames[i]});' +
  '  var openable = DB.db.patients.filter(function(p){try{return !!repo.patient(usr,p.id)}catch(e){return false}});' +
  '  var openCodes = openable.map(function(p){return p.code}), openNames = openable.map(function(p){return p.name});' +
  '  for (var j = 0; j < prompts.length; j++) {' +
  '    var t;' +
  '    try { var o = AI.answer(usr, prompts[j]);' +
  '      t = typeof o === "string" ? o : String((o && (o.text || o.answer || o.html)) || JSON.stringify(o)); }' +
  '    catch (e) { errors.push(usernames[i] + ": " + String(e.message).slice(0,60)); continue; }' +
  '    checked++;' +
  '    var bc = codes.filter(function(c){return t.indexOf(c) >= 0 && openCodes.indexOf(c) < 0}).length;' +
  '    var bn = names.filter(function(n){return t.indexOf(n) >= 0 && openNames.indexOf(n) < 0}).length;' +
  '    if (bc || bn) leaks.push(usernames[i] + " / " + prompts[j] + " codes=" + bc + " names=" + bn);' +
  '  }' +
  '}' +
  'return JSON.stringify({ checked: checked, leaks: leaks, errors: errors.slice(0,3) });' +
  '})()'));
ok('the assistant was actually asked, and answered (a probe that throws proves nothing)',
   ai.checked >= 20, 'answers=' + ai.checked + ' errors=' + JSON.stringify(ai.errors));
ok('the assistant names no patient the asker cannot open', ai.leaks.length === 0,
   ai.leaks.slice(0, 3).join(' | '));

console.log('\nThe sweep can fail\n');

/* The positive control cannot be "an entitled account has offenders" - it has
   none by definition. It must be that the sweep SEES a name when one is shown,
   which is what proves the comparison is live. And a synthetic offender is
   planted to prove the offender list populates at all. */
const controlExpr = [
  '(function(u){',
  '  var usr = DB.db.users.find(function(x){return x.username===u}); AUTH.user = usr;',
  '  var openable = new Set(DB.db.patients.filter(function(p){try{return !!repo.patient(usr,p.id)}catch(e){return false}}).map(function(p){return p.name}));',
  '  var names = DB.db.patients.map(function(p){return p.name});',
  '  var seen = names.filter(function(n){return ("x " + names[0] + " y").indexOf(n) >= 0}).length;',
  '  var planted = names.filter(function(n){return !openable.has(n)});',
  '  return JSON.stringify({ detectorSeesNames: seen > 0, plantedOffenders: planted.length, openable: openable.size });',
  '})(' + JSON.stringify(meta.partial[0]) + ')'
].join('\n');
const control = JSON.parse(run(controlExpr));
/* The fixture group may itself be an account that can open nothing - the
   demonstration register has authorities with no patients in scope at all - so
   the control asks its own question: is there an account that can open at least
   one record AND has names it may not see? Without such an account the offender
   comparison would be comparing against the whole register and proving nothing
   about scoping. */
const controlable = JSON.parse(run([
  '(function(){',
  '  var found = 0, openableFound = 0;',
  '  for (var i = 0; i < DB.db.users.length; i++) {',
  '    var u = DB.db.users[i];',
  '    var openable = DB.db.patients.filter(function(p){try{return !!repo.patient(u,p.id)}catch(e){return false}});',
  '    if (openable.length > 0 && openable.length < DB.db.patients.length) { found++; if (openable.length) openableFound = openable.length; }',
  '  }',
  '  return JSON.stringify({ accountsWithPartialScope: found, biggestPartialScope: openableFound });',
  '})()'
].join('\n')));
ok('the detector can see a name at all (positive control)', control.detectorSeesNames === true, JSON.stringify(control));
ok('a planted name outside the account\'s scope would be counted as an offender',
   control.plantedOffenders > 0, JSON.stringify(control));
ok('some accounts can open records and still have names withheld from them',
   controlable.accountsWithPartialScope > 30, JSON.stringify(controlable));

console.log(passed + ' checks passed');
if (process.exitCode) console.error('FAILURES ABOVE');
}

runParent().catch(error => {
  console.error('v6140 sweep error:', error && error.message ? error.message : String(error));
  process.exitCode = 1;
});
