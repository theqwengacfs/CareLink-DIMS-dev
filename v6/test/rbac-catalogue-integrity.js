/* A role row arriving in the shared state must not redefine a compiled role.

   The client resolved a role from `DB.db.roles` before its compiled catalogue,
   so a forged row was a privilege escalation *drawn on other people's screens*:
   every console that received it would offer controls the account does not
   hold, and a row with an empty `perms` would hide controls it does hold. The
   server never read those rows for authority, so the client and the server
   disagreed - the one thing a permission model must not do.

   These checks seed the state directly, which is the position a client is in
   after a sync: whatever arrived is already in `DB.db`, including the rows a
   future or older server might still have stored. */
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
run(`globalThis.__caregiver = DB.db.users.find(u => u.roleId === 'caregiver');
     globalThis.__mcm = DB.db.users.find(u => u.roleId === 'mcm');
     globalThis.__chief = DB.db.users.find(u => u.roleId === 'chief');`);

const caregiverHas = (cap) => run(`RBAC.has(__caregiver, ${JSON.stringify(cap)})`);
ok('the caregiver holds an ordinary clinical capability to begin with',
  caregiverHas('patient.view.basic') === true);
ok('and does not hold financial authority',
  caregiverHas('finance.budget.manage') === false);

/* ---- a forged row cannot widen a compiled role --------------------------- */
run(`DB.db.roles = [{ id:'caregiver', name:'Caregiver', dept:'field', perms:['*'], scope:{ geo:'global', records:'all' } }];`);
ok('a forged catalogue row does not grant the wildcard',
  caregiverHas('finance.budget.manage') === false && caregiverHas('hr.manage') === false);
ok('and it does not widen the account\'s scope either',
  run(`RBAC.can(__caregiver, 'patient.view.basic', {countyId:'homabay'}).ok`) === false);
ok('final enrolment is still the MCM office even with a wildcard row',
  run(`RBAC.can(__caregiver, 'patient.enrol').ok`) === false);
ok('the compiled role is what the check names',
  run(`RBAC.can(__caregiver, 'finance.budget.manage').reason`).includes('Caregiver'));

/* ---- and it cannot narrow one either ------------------------------------ */
run(`DB.db.roles = [{ id:'caregiver', name:'Caregiver', dept:'field', perms:[], scope:{ geo:'area', records:'own' } }];`);
ok('an empty forged row does not strip a compiled capability',
  caregiverHas('patient.view.basic') === true);
run(`DB.db.roles = [{ id:'mcm', name:'MCM', dept:'medical', perms:[], scope:{ geo:'area', records:'own' } }];`);
ok('nor does it demote the MCM',
  run(`RBAC.has(__mcm, 'patient.enrol')`) === true);

/* ---- the state is still consulted for ids the catalogue does not define -- */
run(`DB.db.roles = [];
     DB.db.customRoles = [{ id:'synthetic-custom-role', name:'Synthetic Custom Role', perms:['library.read'], scope:{ geo:'area', records:'own' } }];`);
ok('an installation\'s own custom role still resolves',
  run(`(roleObj('synthetic-custom-role')||{}).name`) === 'Synthetic Custom Role');
ok('and its capabilities are usable by an account holding it',
  run(`RBAC.expandedPerms('synthetic-custom-role').includes('library.read')`) === true);
ok('a custom role does not grant what it does not name',
  run(`RBAC.expandedPerms('synthetic-custom-role').includes('finance.budget.manage')`) === false);

/* ---- the screen shows the catalogue the checks use ---------------------- */
run(`DB.db.roles = [{ id:'caregiver', name:'Forged Caregiver Template', dept:'field', perms:['*'], scope:{ geo:'global' } }];
     DB.db.customRoles = [{ id:'synthetic-custom-role', name:'Synthetic Custom Role', perms:['library.read'], scope:{geo:'area',records:'own'} }];`);
const screen = run(`renderRoles(__chief)`);
ok('the role matrix lists the compiled definitions, not the forged row',
  screen.includes('Caregiver') && !screen.includes('Forged Caregiver Template'));
ok('the installation\'s own custom role is still listed once',
  (screen.match(/Synthetic Custom Role/g) || []).length === 1);
ok('and the page names the ignored row instead of dropping it silently',
  /1 role row.? in the shared state .?was ignored/i.test(screen.replace(/<\/?[a-z][^>]*>/gi, '')),
  'the notice is missing');
ok('the notice names the role id it refused to apply', /caregiver/.test(screen));

/* ---- with nothing forged, the screen makes no such claim ---------------- */
run('DB.db.roles = []; DB.db.customRoles = [];');
const clean = run(`renderRoles(__chief)`);
ok('a clean installation shows no ignored-row notice', !/was ignored/i.test(clean));
ok('and still shows every compiled role', run('RBAC.catalogue().length') === run('(typeof ROLES!=="undefined"?ROLES.length:0)'));

console.log(`rbac-catalogue-integrity: ${passed} checks passed`);
