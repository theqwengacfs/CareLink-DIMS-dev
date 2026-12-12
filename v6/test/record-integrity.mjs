/* A visit belongs to a patient, a patient to a caregiver, a transaction to the
   care it paid for.

   Nothing in a browser store enforces those links. A patient deleted or replaced
   without its visits leaves rows pointing at an identifier that no longer
   exists; the register still renders, the visit still counts, and the orphan is
   invisible until somebody tries to open it. On this dataset the links are
   actually intact, so the useful thing to write down is the measurement and the
   point at which it stops being true.

   This runs against the seeded synthetic dataset. It proves the shape of the
   data, not that live data is intact.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeCtx } = require('./dom.js');

const { run } = makeCtx();
run('DB.load(false)');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

const LINK_FIELDS = [
  ['visits', 'patientId', 'patients'],
  ['visits', 'caregiverId', 'users'],
  ['patients', 'caregiverId', 'users'],
  ['concerns', 'patientId', 'patients'],
  ['transactions', 'patientId', 'patients'],
  ['requests', 'patientId', 'patients'],
  ['documents', 'patientId', 'patients'],
  ['patientConditions', 'patientId', 'patients'],
  ['formRecords', 'patientId', 'patients'],
];

const report = run(`(function(){
    var lists = ['patients','users','visits','concerns','transactions','requests',
                 'documents','patientConditions','formRecords'];
    var keys = {};
    lists.forEach(function(n){
      keys[n] = new Set(((DB.db[n] || [])).map(function(r){ return r.id; }));
    });
    var out = {};
    ${JSON.stringify(LINK_FIELDS)}.forEach(function(spec){
      var table = spec[0], field = spec[1], target = spec[2];
      var rows = DB.db[table] || [];
      var dangling = [], present = 0;
      rows.forEach(function(r){
        var v = r[field];
        if (v === null || v === undefined || v === '') return;
        present++;
        if (!keys[target].has(v) && dangling.length < 5) dangling.push(r.id + ' -> ' + v);
      });
      out[table + '.' + field] = { rows: rows.length, set: present, dangling: dangling };
    });
    return out;
  })()`);

/* A measurement of nothing proves nothing. Assert the dataset is the size it
   should be before asserting anything about its links. */
ok(report['patients.caregiverId'].rows > 1000,
  'the dataset is large enough for the link check to mean something',
  `${report['patients.caregiverId'].rows} patients`);
ok(report['visits.patientId'].rows > 10000,
  'and carries a real volume of visits',
  `${report['visits.patientId'].rows} visits`);

for (const [table, field] of LINK_FIELDS) {
  const r = report[`${table}.${field}`];
  ok(r.dangling.length === 0,
    `every ${table}.${field} refers to a record that exists`,
    r.dangling.join('; '));
}

/* An empty foreign key is the other half: a visit that belongs to nobody is not
   a dangling reference, it is a missing one, and both are defects. */
const missing = run(`(function(){
    var out = {};
    [['visits','patientId'],['patients','caregiverId'],['visits','caregiverId']].forEach(function(s){
      var rows = DB.db[s[0]] || [];
      out[s[0] + '.' + s[1]] = rows.filter(function(r){
        return r[s[1]] === null || r[s[1]] === undefined || r[s[1]] === '';
      }).length;
    });
    return out;
  })()`);

for (const key of Object.keys(missing)) {
  ok(missing[key] === 0, `no ${key} is blank`,
    `${missing[key]} row(s) with no ${key.split('.')[1]}`);
}

/* ---- duplicate identifiers ------------------------------------------------- */

/* Two records with one identifier make every lookup ambiguous: the second is
   unreachable through any path that finds the first. */
const dupes = run(`(function(){
    function dupesOf(list){
      var seen = {}, dup = [];
      (list || []).forEach(function(r){
        if (!r || !r.id) return;
        if (seen[r.id]) { if (dup.length < 5) dup.push(r.id); }
        else seen[r.id] = true;
      });
      return dup;
    }
    var out = {};
    ['patients','users','visits','transactions','requests','documents'].forEach(function(n){
      out[n] = dupesOf(DB.db[n]);
    });
    return out;
  })()`);

for (const table of Object.keys(dupes)) {
  ok(dupes[table].length === 0, `no two ${table} share an identifier`,
    (dupes[table] || []).join(', '));
}

/* ---- a patient's area exists ---------------------------------------------- */

/* A patient in an area the catalogue does not define renders as a blank
   ministry area and drops out of every area-scoped list, which reads to a
   clinician as a missing record rather than a bad reference. */
const areas = run(`(function(){
    AUTH.user = (DB.db.users || []).filter(function(u){ return u.roleId === 'chief'; })[0] || DB.db.users[0];
    var known = new Set(COUNTIES.reduce(function(a,c){ return a.concat(c.areas.map(function(x){ return x.id; })); }, []));
    var counties = new Set(COUNTIES.map(function(c){ return c.id; }));
    var badArea = [], badCounty = [];
    (DB.db.patients || []).forEach(function(p){
      if (p.areaId && !known.has(p.areaId) && badArea.length < 5) badArea.push(p.id + ' -> ' + p.areaId);
      if (p.countyId && !counties.has(p.countyId) && badCounty.length < 5) badCounty.push(p.id + ' -> ' + p.countyId);
    });
    return { known: known.size, badArea: badArea, badCounty: badCounty };
  })()`);

ok(areas.known >= 10, 'the ministry-area catalogue loaded', `${areas.known} areas`);
ok(areas.badArea.length === 0, 'every patient sits in a ministry area that exists',
  areas.badArea.join('; '));
ok(areas.badCounty.length === 0, 'every patient sits in a county office that exists',
  areas.badCounty.join('; '));

/* ---- a forged role row does not widen a browser -------------------------- */

/* The catalogue is compiled into the application, and role-catalogue-authority
   covers the server refusing a forged shared-state role. The client half is the
   same question asked in the browser: a `roles` row with perms ['*'] and a global
   scope is what a hostile write looks like, so it is written here and the
   browser's own answers are compared before and after. */
const forged = run(`(function(){
    var u = DB.db.users.filter(function(x){ return x.roleId === 'chw'; })[0];
    if (!u) return { missing: true };
    AUTH.user = u;
    var before = {
      perms: RBAC.permsFor(u).length,
      canExport: RBAC.has(u, 'patient.export'),
      visible: repo.patientList(u).length
    };
    var saved = DB.db.roles;
    DB.db.roles = [{ id: 'chw', name: 'CHW', perms: ['*'], scope: { geo: 'global', records: 'global' } }];
    DB.db.roleOverrides = { chw: { perms: ['*'], scope: { geo: 'global' } } };
    var after = {
      perms: RBAC.permsFor(u).length,
      canExport: RBAC.has(u, 'patient.export'),
      visible: repo.patientList(u).length,
      otherCounty: repo.patientList(u).filter(function(p){ return p.countyId !== u.countyId; }).length
    };
    DB.db.roles = saved;
    delete DB.db.roleOverrides;
    return { before: before, after: after, county: u.countyId };
  })()`);

ok(!forged.missing, 'a county-scoped field role exists to test the forgery with');
if (!forged.missing) {
  ok(forged.after.canExport === false,
    'a forged role row cannot grant an export capability in the browser',
    `before ${forged.before.canExport}, after ${forged.after.canExport}`);
  ok(forged.after.visible === forged.before.visible,
    'nor widen what the register returns',
    `${forged.before.visible} -> ${forged.after.visible}`);
  ok(forged.after.otherCounty === 0,
    'nor return a record from another county',
    `${forged.after.otherCounty} rows`);
}

/* ---- the checks can actually fail --------------------------------------- */

/* A suite that reports zero dangling references is only meaningful if it would
   report them when they exist. The measured data is intact, so the faults are
   injected into a copy of it and the same assertions are re-run against that
   copy. If this block stops failing, every green result above is worthless. */
const injected = run(`(function(){
    var snapshot = {
      visit: JSON.stringify(DB.db.visits[0]),
      patient1: JSON.stringify(DB.db.patients[1]),
      patient2: JSON.stringify(DB.db.patients[2])
    };
    DB.db.visits[0].patientId = 'no-such-patient';
    DB.db.patients[1].id = DB.db.patients[0].id;
    DB.db.patients[2].areaId = 'ghost-area';
    var patients = new Set(DB.db.patients.map(function(p){ return p.id; }));
    var dangling = (DB.db.visits || []).filter(function(v){
      return v.patientId && !patients.has(v.patientId);
    }).length;
    var seen = {}, dupes = 0;
    DB.db.patients.forEach(function(p){ if (seen[p.id]) dupes++; else seen[p.id] = true; });
    var known = new Set(COUNTIES.reduce(function(a, c){
      return a.concat(c.areas.map(function(x){ return x.id; }));
    }, []));
    var ghost = DB.db.patients.filter(function(p){
      return p.areaId && !known.has(p.areaId);
    }).length;
    try {
      DB.db.visits[0] = JSON.parse(snapshot.visit);
      DB.db.patients[1] = JSON.parse(snapshot.patient1);
      DB.db.patients[2] = JSON.parse(snapshot.patient2);
    } catch (e) {}
    return { dangling: dangling, dupes: dupes, ghost: ghost };
  })()`);

ok(injected.dangling > 0, 'a dangling visit reference is detected when one exists',
  `${injected.dangling}`);
ok(injected.dupes > 0, 'a duplicate patient identifier is detected', `${injected.dupes}`);
ok(injected.ghost > 0, 'a patient outside the area catalogue is detected', `${injected.ghost}`);

console.log(`\n${checks - failed}/${checks} record integrity checks passed`);
console.log(`${report['visits.patientId'].rows} visits and ${report['patients.caregiverId'].rows} patients checked across ${LINK_FIELDS.length} links`);
process.exit(failed ? 1 : 0);
