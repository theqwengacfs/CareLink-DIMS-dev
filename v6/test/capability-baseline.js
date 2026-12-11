/* Pin what every role is granted, not only what it is refused.

   The suites assert refusals well: an ordinary role is denied finance.view, a
   forged catalogue row grants nothing, the MCM still cannot enrol. What almost
   nothing asserts is the other direction. A permission that silently arrives —
   a capability added to the wrong role's scope, a builder that starts treating
   a role as senior — grants access nobody reviewed, and every refusal test
   still passes because none of them ask what the role now holds.

   nav-baseline.js closed the same gap for destinations after a caregiver
   silently lost Messages and Drafts while 36 navigation assertions passed. This
   is the authority twin: 36 roles, every granted capability, both directions.

   A baseline rather than a rule, for the same reason: the grants are genuinely
   role-specific. The MCM holds user.view and is deliberately not offered
   Users, because the Chief administers accounts. A rule of the form "this
   capability implies that one" would fail on designed behaviour and then be
   loosened until it proved nothing.

   Removing a capability is still allowed; it now costs an edit to the JSON.
   --update regenerates it. Read the diff before committing it. */
const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom.js');

const BASE = path.join(__dirname, 'capability-baseline.json');
const { run } = makeCtx();
run('DB.load(false)');

/* Scope is fixed and empty on purpose: this pins the role's own grants, so a
   change in the baseline is a change in authority rather than in the sample
   account's areas. */
const probe = (roleId) =>
  `(function(){var u={id:'baseline',roleId:${JSON.stringify(roleId)},areaIds:[],countyId:'kisumu'};` +
  `return Array.from(RBAC.permsFor(u)).sort();})()`;

const roleIds = run('ROLES.map(r=>r.id)').slice().sort();
const current = {};
for (const id of roleIds) current[id] = run(probe(id));

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

if (process.argv.includes('--update')) {
  fs.writeFileSync(BASE, JSON.stringify(current, null, 2) + '\n');
  const pairs = Object.values(current).reduce((n, a) => n + a.length, 0);
  console.log(`Wrote ${roleIds.length} roles, ${pairs} granted capabilities to ${path.basename(BASE)}.`);
  console.log('Read the diff before committing it.');
  process.exit(0);
}

const baseline = JSON.parse(fs.readFileSync(BASE, 'utf8'));
const pairs = Object.values(baseline).reduce((n, a) => n + a.length, 0);

ok(Object.keys(baseline).length === roleIds.length && pairs > 800,
  'the baseline describes the whole role catalogue',
  `${Object.keys(baseline).length} compared with ${roleIds.length} roles, ${pairs} capabilities`);

/* A new role is a new authority surface and must be reviewed, not absorbed. */
for (const id of roleIds) {
  if (!baseline[id]) ok(false, `${id}: is a role the baseline knows about`,
    'not in capability-baseline.json — review its grants, then regenerate');
}
for (const id of Object.keys(baseline)) {
  if (!roleIds.includes(id)) ok(false, `${id}: is still a role`,
    'pinned but no longer defined — confirm the role was removed on purpose');
}

for (const id of roleIds) {
  const was = new Set(baseline[id] || []);
  const now = new Set(current[id] || []);
  const gained = [...now].filter(c => !was.has(c)).sort();
  const lost = [...was].filter(c => !now.has(c)).sort();
  ok(gained.length === 0, `${id}: has gained no unreviewed capability`, `gained: ${gained.join(', ')}`);
  ok(lost.length === 0, `${id}: keeps every capability it was reviewed with`, `lost: ${lost.join(', ')}`);
}

/* A role that exists in the catalogue but that the builder gives special-case
   authority to must be pinned. Injection 3 exposed this: adding
   `if(roleId==='shadow.admin') set.add('*')` to the builder changed nothing,
   because 'shadow.admin' is not in ROLES and so was never probed. The escalation
   primitives are the security boundary itself, so they get named directly. */
const ESCALATION_PRIMITIVES = ['*', 'role.admin', 'user.manage', 'db.restore', 'audit.write'];
const reachable = new Set();
for (const cap of ESCALATION_PRIMITIVES) {
  const holders = run(`ROLES.map(function(r){
      var u={id:'baseline',roleId:r.id,areaIds:[],countyId:'kisumu'};
      return RBAC.permsFor(u).has(${JSON.stringify(cap)}) ? r.id : null;
    }).filter(Boolean).sort()`);
  holders.forEach(h => reachable.add(`${h}:${cap}`));
}
const pinnedPrimitives = new Set();
for (const [id, caps] of Object.entries(baseline)) {
  for (const c of caps) if (ESCALATION_PRIMITIVES.includes(c)) pinnedPrimitives.add(`${id}:${c}`);
}
ok([...reachable].sort().join(',') === [...pinnedPrimitives].sort().join(','),
  'the roles holding an escalation primitive are exactly the ones reviewed for it',
  `reachable: ${[...reachable].sort().join(', ') || 'none'}`);

/* Enumerating ROLES only finds roles the catalogue already knows. Authority
   granted to a role identifier that exists nowhere in ROLES is invisible to
   every loop above — including one that grants '*'. The builder names its
   role identifiers as string literals, so those name the reachable surface. */
const namedInBuilder = [...run('(function(){' +
  'var out=[],src=RBAC.expandedPerms.toString()+RBAC.permsFor.toString();' +
  'var re=/roleId\s*===?\s*[\x27"]([A-Za-z0-9_.-]+)[\x27"]/g,m;' +
  'while((m=re.exec(src))) out.push(m[1]);' +
  'return out.sort();' +
  '})()')];
const catalogued = new Set(roleIds);
const phantom = namedInBuilder.filter(id => !catalogued.has(id));
ok(phantom.length === 0, 'the permission builder special-cases no role the catalogue lacks',
  `named but not defined: ${phantom.join(', ')}`);

/* The floor: a role must still be able to do its own job enough to be given a
   sign-in. An empty role is almost certainly a scope-builder defect. */
for (const id of roleIds) {
  ok((current[id] || []).length > 0, `${id}: still holds at least one capability`,
    'the role resolves to no authority at all');
}

console.log(`\n${checks - failed}/${checks} capability baseline checks passed`);
process.exit(failed ? 1 : 0);
