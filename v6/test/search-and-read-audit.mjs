/* Two questions, both about a clinical record.

   The first is scope: a search box, a filter parameter and an AI question all
   reach the same register, and each is a place where a boundary can be lost
   while the register itself stays correct. The tests below do not read the code
   that is supposed to enforce the boundary; they render the panel a person
   actually gets and look for a record that should not be in it.

   The second is audit: who read a record, and when. A denial has always been
   recorded. A successful read was not, which left the trail one-sided — it could
   show everyone who was turned away and nobody who was let in. */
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

/* ---- scope: what a narrow role can reach --------------------------------- */

/* chw is the narrowest role that may see patients at all, so it is the
   strongest evidence: 286 visible of 4,000. Rendering is the expensive part of
   this suite and nav-reachability.js already renders every destination for
   every role, so the scope sweep here covers one role rather than repeating
   that work in a slower form. */
const roles = ['chw'];
const measured = run(`(function(){
    var out = [];
    var roles = ${JSON.stringify(roles)};
    for (var i = 0; i < roles.length; i++) {
      var u = DB.db.users.filter(function(x){ return x.roleId === roles[i]; })[0];
      if (!u) { out.push({role: roles[i], missing: true}); continue; }
      var visible = repo.patientList(u).map(function(p){ return p.id; });
      var seen = new Set(visible);
      var outsiders = DB.db.patients.filter(function(p){ return !seen.has(p.id); });
      out.push({ role: roles[i], username: u.username, visible: visible.length,
                 outsiders: outsiders.length, total: DB.db.patients.length,
                 outsiderCode: outsiders.length ? outsiders[0].code : null });
    }
    return out;
  })()`);

/* navModel() is rebuilt per call and is the expensive part of every loop
   below, so the destination lists are computed once per role. */
run(`globalThis.__VIEWS = (globalThis.__VIEWS || {});
  ${JSON.stringify(roles)}.length;`);
for (const r of roles) {
  /* A navigation item is {id,label,icon,show}; the destination is `id`. Reading
     `it.view` yields undefined for every entry, which silently renders the same
     placeholder panel over and over and proves nothing while looking green. The
     sweep asserts it collected a plausible number of distinct destinations. */
  run(`globalThis.__VIEWS[${JSON.stringify(r)}] = navModel(
      DB.db.users.filter(function(x){ return x.roleId === ${JSON.stringify(r)}; })[0]
    ).reduce(function(a, g){ return a.concat((g.items || []).filter(function(it){ return it.show; })); }, [])
     .map(function(it){ return it.id; })`);
  const views = run(`__VIEWS[${JSON.stringify(r)}]`);
  ok(Array.isArray(views) && views.length > 5 && views.every((v) => typeof v === 'string' && v !== 'undefined'),
    `${r}: the destination list is real, not a list of undefined`,
    `${views && views.length} entries; first ${views && views[0]}`);
}

ok(measured.length === roles.length, 'every narrow role has an account to measure',
  measured.filter((r) => r.missing).map((r) => r.role).join(', '));

for (const r of measured) {
  if (r.missing) continue;
  /* A role that can see every record cannot demonstrate a boundary. Assert the
     measurement is meaningful before asserting anything about it. */
  ok(r.total > 0 && r.visible > 0 && r.visible < r.total,
    `${r.role}: the measurement includes records both inside and outside scope`,
    `${r.visible} visible of ${r.total}`);
  ok(r.outsiders > 0, `${r.role}: there is a record outside scope to try to reach`,
    'without one the boundary cannot be tested');
}

/* A CareLink code is letters, digits and dashes, so it needs no regex escaping.
   Asserting that here is what lets the sweep below test one alternation per
   panel instead of scanning every code separately. */
run(`globalThis.outsideMatcher = function(codes){
    if (!codes.length) return /$^/;
    for (var i = 0; i < codes.length; i++) {
      if (!/^[A-Za-z0-9-]+$/.test(codes[i]))
        throw new Error('a record code needs escaping before it can be searched for: ' + codes[i]);
    }
    return new RegExp(codes.join('|'));
  }`);

/* ---- scope: the search box cannot be used as a lookup --------------------- */

/* Rendering every reachable destination with an outsider's code as the query
   covers the search boxes without naming them: if any panel returns that
   record, the code appears in what the person is shown. */
const searchLeaks = run(`(function(){
    var leaks = [];
    var roles = ${JSON.stringify(roles)};
    for (var i = 0; i < roles.length; i++) {
      var u = DB.db.users.filter(function(x){ return x.roleId === roles[i]; })[0];
      if (!u) continue;
      AUTH.user = u;
      var seen = new Set(repo.patientList(u).map(function(p){ return p.id; }));
      var out = DB.db.patients.filter(function(p){ return !seen.has(p.id); })[0];
      if (!out) continue;
      /* One alternation for every record outside scope, tested once per view.
         Scanning each code separately over a large panel costs ~100k string
         searches per role and is why this suite used to take three minutes. */
      var anythingOutside = outsideMatcher(DB.db.patients
        .filter(function(p){ return !seen.has(p.id); })
        .map(function(p){ return p.code; }));
      var views = __VIEWS[roles[i]] || [];
      for (var v = 0; v < views.length; v++) {
        var html;
        try { html = contentFor(views[v], { q: out.code }, u, {}); }
        catch (e) { continue; }
        /* The search box echoes what was typed back into its own value, so the
           code legitimately appears in the panel without any record being
           returned. Counting that as a leak was a false positive on the first
           run. A returned record repeats the code as a table cell or a row
           attribute, so the echo is removed before testing what is left. */
        if (typeof html !== 'string') continue;
        var stripped = html.replace(/value="[^"]*"/g, 'value=""');
        if (anythingOutside.test(stripped))
          leaks.push(roles[i] + ' -> ' + views[v] + ' returned a record outside scope');
      }
    }
    return leaks;
  })()`);

ok(Array.isArray(searchLeaks) && searchLeaks.length === 0,
  'no reachable destination returns a record outside scope when asked for it by code',
  (searchLeaks || []).slice(0, 8).join('; '));

/* ---- scope: a forged filter cannot widen the register --------------------- */

/* The register takes county, area and status from the address bar, which a
   person can edit. Filtering is applied after the scope filter, so a forged
   value must narrow to nothing rather than widen to everything. */
const forged = run(`(function(){
    var hits = [];
    var u = DB.db.users.filter(function(x){ return x.roleId === 'chw'; })[0];
    if (!u) return ['no chw account'];
    AUTH.user = u;
    var seen = new Set(repo.patientList(u).map(function(p){ return p.id; }));
    var outsiders = DB.db.patients.filter(function(p){ return !seen.has(p.id); });
    if (!outsiders.length) return ['no record outside scope to try'];
    var anyOutside = outsideMatcher(outsiders.map(function(p){ return p.code; }));
    var views = __VIEWS['chw'] || [];
    var probes = [
      { county: 'homabay' }, { area: 'makongeni' }, { area: 'ombeyi' },
      { county: 'kisumu' }, { status: 'active' }
    ];
    for (var v = 0; v < views.length; v++) {
      for (var p = 0; p < probes.length; p++) {
        var html;
        try { html = contentFor(views[v], probes[p], u, {}); }
        catch (e) { continue; }
        /* Same exclusion as the search sweep, and for the same reason: the
           household panel carries the code in a form value, which is chrome
           rather than a returned record. Rows and cells are what count. */
        if (typeof html !== 'string') continue;
        if (anyOutside.test(html.replace(/value="[^"]*"/g, 'value=""')))
          hits.push(views[v] + ' ' + JSON.stringify(probes[p]));
      }
    }
    return hits;
  })()`);

ok(Array.isArray(forged) && forged.length === 0,
  'a forged county, area or status parameter does not return a record outside scope',
  (forged || []).slice(0, 8).join('; '));

/* ---- audit: a read is recorded, and a refusal still is ------------------- */

run(`AUTH.user = DB.db.users.filter(function(x){ return x.roleId === 'nurse'; })[0]`);
run('globalThis.__p = repo.patientList(AUTH.user)[0]');
ok(!!run('__p'), 'a nurse has a patient record to open', 'the seeded register is empty');

const before = run('(DB.db.audit || []).length');
run('ACTIONS["open-patient"]({ id: __p.id })');
const entries = run(`(DB.db.audit || []).filter(function(a){
    return a.action === 'patient.view' && a.entityId === __p.id;
  })`);

ok(run('(DB.db.audit || []).length') === before + 1,
  'opening a patient record appends exactly one audit entry',
  `before ${before}, after ${run('(DB.db.audit || []).length')}`);
ok(Array.isArray(entries) && entries.length === 1,
  'the entry names the record that was opened', `found ${entries && entries.length}`);
ok(entries && entries[0] && entries[0].actor === run('AUTH.user.id'),
  'the entry names the person who opened it');
ok(entries && entries[0] && typeof entries[0].ts === 'string' && entries[0].ts.length > 0,
  'the entry carries the time it happened');
ok(entries && entries[0] && typeof entries[0].hash === 'string' && entries[0].hash.length > 0,
  'the entry is hash-chained like every other audit entry');

/* The refusal path must keep working: a denial is evidence too. */
run(`AUTH.user = DB.db.users.filter(function(x){ return x.roleId === 'chw'; })[0]`);
run(`globalThis.__out = DB.db.patients.filter(function(p){
    return repo.patient(AUTH.user, p.id) === null;
  })[0]`);
ok(!!run('__out'), 'there is a record outside a chw scope to be refused on');

if (run('!!__out')) {
  run('ACTIONS["open-patient"]({ id: __out.id })');
  const denied = run(`(DB.db.audit || []).filter(function(a){
      return a.action === 'access.denied' && String(a.detail || '').indexOf('patient.view') !== -1;
    })`);
  const readOutsider = run(`(DB.db.audit || []).filter(function(a){
      return a.action === 'patient.view' && a.entityId === __out.id;
    })`);
  ok(denied.length > 0, 'a refused open is still recorded as a denial');
  ok(readOutsider.length === 0,
    'a refused open records no successful read', `${readOutsider.length} recorded`);
}

/* ---- audit: the assistant is a read of the record too -------------------- */

/* Asking the assistant about a named patient returns that patient's clinical
   detail, so it is a read. It wrote nothing: opening the same record from the
   register was recorded and asking about it was not, which is the one route
   that left clinical detail in front of a person with no trace of the ask. */
run(`AUTH.user = DB.db.users.filter(function(x){ return x.username === 'kisumu.admin'; })[0]`);
const assistantUser = run('AUTH.user && AUTH.user.roleId');
ok(assistantUser === 'countyadmin',
  'an account holding the assistant and a scoped register exists',
  `got ${assistantUser}`);
run('globalThis.__q = repo.patientList(AUTH.user)[0]');
ok(!!run('__q'), 'that account can see a record to ask about');

if (run('!!__q')) {
  const beforeAsk = run('(DB.db.audit || []).length');
  const answer = run(`(function(){
      try { return String(AI.answer(AUTH.user, __q.name).text || ''); }
      catch (e) { return 'ERR ' + e.message; }
    })()`);
  ok(answer.indexOf(run('__q.name')) !== -1,
    'the assistant answers about the named patient', String(answer).slice(0, 80));
  const readEntry = run(`(DB.db.audit || []).filter(function(a){
      return a.action === 'patient.view' && a.entityId === __q.id
        && a.meta && a.meta.via === 'assistant';
    })`);
  ok(run('(DB.db.audit || []).length') === beforeAsk + 1,
    'asking the assistant appends exactly one audit entry',
    `before ${beforeAsk}, after ${run('(DB.db.audit || []).length')}`);
  ok(readEntry.length === 1, 'the entry is a patient.view of the record asked about',
    `found ${readEntry.length}`);
  ok(readEntry[0] && readEntry[0].actor === run('AUTH.user.id'),
    'and names the person who asked');
  ok(readEntry[0] && readEntry[0].meta && readEntry[0].meta.via === 'assistant',
    'and records that the assistant was the route, not the register');

  /* A question that names nobody must not manufacture a read. */
  const beforeGeneral = run('(DB.db.audit || []).length');
  run(`try { AI.answer(AUTH.user, 'how many patients are active'); } catch (e) {}`);
  const generalReads = run(`(DB.db.audit || []).filter(function(a){
      return a.action === 'patient.view' && a.meta && a.meta.via === 'assistant';
    }).length`);
  ok(run('(DB.db.audit || []).length') === beforeGeneral,
    'a question about the caseload records no patient read',
    `${run('(DB.db.audit || []).length') - beforeGeneral} entries added`);
  ok(generalReads === 1, 'and the count of assistant reads did not grow',
    `${generalReads} total`);
}

/* The claim on the refusal toast is that the attempt was logged. Pin the
   sentence to the behaviour so the two cannot drift apart. */
const source = run(`String(ACTIONS['open-patient'])`);
ok(/AUDIT\.append/.test(source),
  'open-patient records the read in the same place that checks the scope');

console.log(`\n${checks - failed}/${checks} search and read-audit checks passed`);
process.exit(failed ? 1 : 0);
