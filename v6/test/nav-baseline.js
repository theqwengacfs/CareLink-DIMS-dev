/* A baseline of what every role is offered, so that removing a destination is a
   decision somebody makes on purpose.

   Why this exists: nothing in the suite noticed when a caregiver silently lost
   Messages and Drafts. I proved it by adding both to ROLE_NAV_EXCLUDE and running
   the nav suites - v665 passed all 36 assertions, v51 passed 5682, v52 passed
   2264, and the navigation audit passed. Every one of those suites checks what a
   role is *denied*; almost nothing checks what it is still *given*. A role can
   lose a page it needs and the whole suite stays green.

   The tracker calls this out as open item 17: "ensure an authorized alternative
   exists before hiding any destination". This file is that assurance, expressed
   as data rather than as a rule, because the rules are genuinely role-specific -
   the MCM holds user.view and is deliberately not offered Users, since the Chief
   administers accounts. A capability-implication rule would have failed on
   designed behaviour and been loosened until it meant nothing.

   So the baseline is the reviewed state, and the test is that the state has not
   drifted from it. Changing a role's navigation now means editing this file,
   which shows up in the diff as the deliberate act it is. That is the whole
   point: the change is allowed, it is just no longer silent.

   Regenerate with:  node v6/test/nav-baseline.js --update
   and read the diff before committing it. */

const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom');

const BASELINE = path.join(__dirname, 'nav-baseline.json');

/* The floor no account may fall below: its own landing page and its own
   settings. Those two hold even if a baseline were regenerated carelessly. */
const ALWAYS = ['home', 'settings'];

function collect() {
  /* Keep this navigation-only fixture small: a file/local context auto-seeds
     the full synthetic register before seedDemo replaces it. A hosted fixture
     avoids that unrelated 4,000-row startup; seedDemo still provides every
     role and destination pinned below. */
  const { run } = makeCtx({location:{hash:'',protocol:'https:',origin:'https://nav.test',host:'nav.test',hostname:'nav.test'}});
  run('DB.load(); DB.seedDemo();');
  const J = (c) => JSON.parse(run('JSON.stringify(' + c + ')'));
  const users = J(`DB.db.users
    .filter((u,i,a)=>a.findIndex(x=>x.roleId===u.roleId)===i)
    .map(u=>u.username+":"+u.roleId)`);

  const roles = {};
  for (const pair of users) {
    const [username, role] = pair.split(':');
    run('AUTH.logout&&AUTH.logout();');
    /* A clean role: grants and denials left over from other work must not leak
       into the baseline. */
    run(`DB.db.users.find(x=>x.username==='${username}').permOverrides={grant:[],deny:[]};`);
    run(`AUTH.login("${username}","LOMAMO2026")`);
    const ids = J('navModel(AUTH.user).reduce((a,g)=>a.concat(g.items.map(i=>i.id)),[])');
    roles[role] = ids.slice().sort();
  }
  return roles;
}

function main() {
  const current = collect();

  if (process.argv.includes('--update')) {
    fs.writeFileSync(BASELINE, JSON.stringify(current, null, 2) + '\n');
    const n = Object.keys(current).length;
    const d = Object.values(current).reduce((a, b) => a + b.length, 0);
    console.log('nav baseline written: ' + n + ' roles, ' + d + ' destinations');
    return 0;
  }

  if (!fs.existsSync(BASELINE)) {
    console.error('nav baseline is missing; run: node v6/test/nav-baseline.js --update');
    return 1;
  }

  const expected = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  const failures = [];
  let passed = 0;
  const check = (name, cond, detail) => {
    if (cond) { passed++; }
    else failures.push(name + (detail ? ' | ' + detail : ''));
  };

  /* Every pinned role must still exist, and every role that exists must be
     pinned. A new role with no baseline is a role nobody reviewed. */
  const rolesNow = Object.keys(current).sort();
  const rolesPinned = Object.keys(expected).sort();
  check('every pinned role still exists', rolesPinned.every((r) => rolesNow.includes(r)),
    rolesPinned.filter((r) => !rolesNow.includes(r)).join(', '));
  check('every role that exists is pinned', rolesNow.every((r) => rolesPinned.includes(r)),
    rolesNow.filter((r) => !rolesPinned.includes(r)).join(', '));
  check('the baseline covers a realistic number of roles', rolesPinned.length > 30, String(rolesPinned.length));

  for (const role of rolesPinned) {
    if (!current[role]) continue;
    const now = current[role];
    const then = expected[role];
    const removed = then.filter((id) => !now.includes(id));
    const added = now.filter((id) => !then.includes(id));

    /* The assertion that would have caught Messages and Drafts leaving the
       caregiver console. */
    check(role + ': keeps every destination it was reviewed with', removed.length === 0,
      'lost: ' + removed.join(','));

    /* Additions are reported too: a page appearing for a role that was not meant
       to have it is the same class of silent change in the other direction. */
    check(role + ': has gained no unreviewed destination', added.length === 0,
      'gained: ' + added.join(','));

    check(role + ': can still reach the pages every account needs',
      ALWAYS.every((id) => now.includes(id)),
      ALWAYS.filter((id) => !now.includes(id)).join(','));
  }

  console.log(failures.length ? '\nFAILED:\n  ' + failures.join('\n  ') : '');
  console.log('\n' + passed + '/' + (passed + failures.length) + ' navigation baseline checks passed\n');
  if (failures.length) {
    console.log('If a change is intended, regenerate and review the diff:');
    console.log('  node v6/test/nav-baseline.js --update\n');
  }
  return failures.length ? 1 : 0;
}

process.exit(main());
