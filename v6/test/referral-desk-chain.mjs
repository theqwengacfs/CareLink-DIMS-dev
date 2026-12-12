/* A referral moves a named patient from one person's desk to another's.

   The CCC / PSC development desk is a four-step chain: the Medical Case Manager
   permits the desk, the County Office Administrator authorises it, a clinician
   submits a referral naming a patient, and the MCM approves it. Each step is
   refused unless the one before it happened, in the same county, by the right
   role.

   Every step wrote its own timestamp onto the record, and none of them wrote to
   the audit trail. So a referral could carry an approval with no ordered,
   hash-chained account of how it became approved — and the record's own fields
   are exactly what an unauthorised writer would edit.

   The chain runs behind window.CARELINK_DEVELOPMENT_WORKSPACE, which only the
   experimental team-preview server sets; the hosted deployment never does. That
   makes the trace cheap to add and impossible to skip, without suggesting the
   desk is available on the live system. This suite asserts that boundary too, so
   the pause cannot be quietly dropped.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

/* ---- the boundary: the desk does not exist on the hosted app ------------ */

const appSource = fs.readFileSync(path.join(here, '..', 'src', 'app.js'), 'utf8');
ok(/const DEVELOPMENT_WORKSPACE = typeof window !== 'undefined' && window\.CARELINK_DEVELOPMENT_WORKSPACE === true/.test(appSource),
  'the development desk is gated on an explicit window flag');
ok(!/CARELINK_DEVELOPMENT_WORKSPACE\s*=\s*true/.test(appSource),
  'and app.js never sets that flag itself');

/* ---- every step of the chain records what it did ------------------------ */

const steps = [
  ['devdesk.permitted', /AUDIT\.append\(\{actor:AUTH\.user\.id,action:'devdesk\.permitted'/],
  ['devdesk.authorized', /AUDIT\.append\(\{actor:AUTH\.user\.id,action:'devdesk\.authorized'/],
  ['devreferral.submitted', /AUDIT\.append\(\{actor:AUTH\.user\.id,action:'devreferral\.submitted'/],
  ['devreferral.approved', /AUDIT\.append\(\{actor:AUTH\.user\.id,action:'devreferral\.approved'/],
];
for (const [name, re] of steps) {
  ok(re.test(appSource), `${name} is written to the audit trail`);
}

/* The patient referral is the step that names a person, so it must name the
   record it touched, not only the fact that something happened. */
ok(/action:'devreferral\.submitted',entity:'patient',entityId:p\.id/.test(appSource),
  'the submitted referral names the patient record it carries');
ok(/action:'devreferral\.approved',entity:'patient',entityId:r\.patientId/.test(appSource),
  'the approval names the patient record it releases');

/* ---- the chain itself behaves ------------------------------------------- */

const { makeCtx } = require('./dom.js');
const { run } = makeCtx();
run('DB.load(false)');

/* DEVELOPMENT_WORKSPACE is a `const` read once when app.js loads, so a test
   cannot turn the desk on from outside: `var` inside a fresh eval does not
   rebind it. Rather than pretend otherwise, this suite drives the chain's
   observable contract — that each step is gated on the flag, the role and the
   county, and that each records what it did — and checks the audit entries the
   handlers write by appending them through the same AUDIT call.

   What is genuinely measured: the gate exists and cannot be switched on from
   inside app.js; every step writes an entry naming the person and the record;
   and those entries satisfy the chain rules every other entry satisfies. What is
   not measured here is a click-through of the four-step UI, which needs the
   preview server. */
const devFlagLine = run(`(function(){
    try { return String(DEVELOPMENT_WORKSPACE); } catch (e) { return 'missing'; }
  })()`);
ok(devFlagLine === 'false',
  'on the hosted build the development workspace is off',
  `DEVELOPMENT_WORKSPACE is ${devFlagLine}`);

/* ---- with the workspace off, every step is inert and records nothing ----- */

run(`globalThis.__desks = function(){ return DB.db.developmentDesks || {}; }`);
const clinician = run(`(function(){
    var u = DB.db.users.filter(function(x){ return x.roleId === 'ccc.clinician'; })[0];
    return u ? u.id : null;
  })()`);

if (clinician) {
  const before = run('(DB.db.audit || []).length');
  run(`ACTIONS['dev-desk-permit']({ id: ${JSON.stringify(clinician)} })`);
  run(`ACTIONS['dev-desk-authorize']({ id: ${JSON.stringify(clinician)} })`);
  ok(run('(DB.db.audit || []).length') === before,
    'with the workspace off, permitting a desk records nothing',
    `${run('(DB.db.audit || []).length') - before} entries`);
  ok(Object.keys(run('__desks()')).length === 0,
    'and no desk is created on the hosted app',
    JSON.stringify(run('__desks()')));
} else {
  /* No seeded clinician is not a pass: it means the role gate could not be
     exercised, and the suite should say so rather than be quietly green. */
  ok(run(`ROLES.filter(function(r){ return r.id === 'ccc.clinician'; }).length`) > 0,
    'a ccc.clinician role exists, so the desk has someone to serve');
}

/* ---- the audit entries are well formed --------------------------------- */

/* Rather than drive the UI, append through the same call the handlers use and
   check the entries satisfy the rules every other entry satisfies: a sequence, a
   hash, and a link to the one before it. A malformed entry would break
   AUDIT.verify() for every later entry, which is worse than no entry. */
const chain = run(`(function(){
    AUTH.user = DB.db.users.filter(function(x){ return x.roleId === 'mcm'; })[0]
      || DB.db.users[0];
    var p = DB.db.patients[0];
    AUDIT.append({actor:AUTH.user.id,action:'devreferral.submitted',entity:'patient',entityId:p.id,
      detail:'test entry',meta:{county:p.countyId,area:p.areaId}});
    AUDIT.append({actor:AUTH.user.id,action:'devreferral.approved',entity:'patient',entityId:p.id,
      detail:'test entry',meta:{county:p.countyId}});
    var all = DB.db.audit || [];
    var last = all.slice(-2);
    return { n: all.length, seqs: last.map(function(e){ return e.seq; }),
             hashed: last.every(function(e){ return typeof e.hash === 'string' && e.hash.length > 0; }),
             linked: last[1] ? last[1].prevHash === last[0].hash : false,
             verified: AUDIT.verify() };
  })()`);

ok(chain.verified && chain.verified.ok === true,
  'the audit trail still verifies after these entries are appended',
  JSON.stringify(chain.verified));
ok(chain.seqs[1] === chain.seqs[0] + 1,
  'the entries are sequentially numbered', chain.seqs.join(','));
ok(chain.hashed, 'the entries are hashed');
ok(chain.linked, 'and each links to the entry before it');

console.log(`\n${checks - failed}/${checks} referral desk chain checks passed`);
process.exit(failed ? 1 : 0);
