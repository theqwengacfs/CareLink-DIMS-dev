/* Tracker item 10: the international medical workspace.

   The stated gap was "existing authorized PDCA sharing and line discussions do
   not constitute the complete workspace - define and enforce its approved
   scope". The first half of that belongs to the Foundation. The second half is
   the part a repository can be held to, and measuring it found a fault.

   The international medical team's seat is declared external:true. Its written
   remit is reviewing 120+ day PDCA overstay reports. It was nevertheless given
   records:'global' with patient.view.clinical - the widest clinical grant in the
   role catalogue - so the register page put all 4,000 patients, and the clinical
   detail of each, in front of an outside party. The workflow layer already
   enforced the narrower rule ("only the international medical team may review an
   MCM-authorized, shared revision"); the catalogue was the half that disagreed,
   and the register follows the catalogue.

   These checks hold the workspace to what the system itself already says: an
   external reviewer sees a patient because that patient's dossier was shared
   with an MCM authorization, and for no other reason.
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

const intl = run("(DB.db.users||[]).filter(function(u){ return u && u.roleId === 'intl.medical'; })[0]");
ok(!!intl, 'the international medical seat exists in the register');

const totalPatients = run('(DB.db.patients||[]).length');

/* ---- 1. the declared scope is the narrow one --------------------------- */

const scope = JSON.parse(run(`JSON.stringify((function(){
  var r = ROLES.filter(function(x){ return x.id === 'intl.medical'; })[0];
  return r ? { records: r.scope.records, geo: r.scope.geo, crossCounty: !!r.scope.crossCounty,
               external: !!r.external } : null;
})())`));

ok(scope && scope.external === true, 'the seat is still declared external');
ok(scope && scope.records === 'shared',
  'its record scope is "shared", not "global"',
  `records=${scope && scope.records}`);
ok(scope && scope.geo === 'global',
  'its geography stays global - the record rule is what narrows it, not geography');

/* ---- 2. an unshared estate yields an empty register -------------------- */

/* This is the fault as it was: with no dossier shared at all, the international
   seat could list every patient. */
run('DB.db.intlPdcaDossiers = []');
const unshared = run('repo.patientList((DB.db.users||[]).filter(function(u){return u.roleId==="intl.medical";})[0]).length');
ok(unshared === 0,
  'with nothing shared, the international register is empty',
  `${unshared} of ${totalPatients} patients were visible`);

/* ---- 3. only a genuine authorization opens a record -------------------- */

const p = run('(DB.db.patients||[])[0]');
const probe = (setup, teardown) => {
  const n = run(`(function(){
    ${setup}
    var intl = (DB.db.users||[]).filter(function(u){ return u.roleId === 'intl.medical'; })[0];
    var rows = repo.patientList(intl);
    ${teardown || ''}
    return rows.length;
  })()`);
  return n;
};

const nowIso = 'new Date().toISOString()';
/* P is resolved inside every probe, because the register is re-read each time. */
const withShareNoAuth = probe(`
  var P = (DB.db.patients||[])[0];
  DB.db.intlPdcaDossiers = [{ id:'d1', patientId:P.id, reviewId:'r1', sharedAt:${nowIso} }];
`);
ok(withShareNoAuth === 0,
  'a dossier marked shared but carrying no authorization opens nothing',
  `${withShareNoAuth} visible`);

const danglingAuth = probe(`
  var P = (DB.db.patients||[])[0];
  DB.db.intlPdcaDossiers = [{ id:'d2', patientId:P.id, reviewId:'r1', sharedAt:${nowIso}, authorizedRevisionId:'missing' }];
`);
ok(danglingAuth === 0,
  'a share pointing at a revision that does not exist opens nothing',
  `${danglingAuth} visible`);

const notAuthorized = probe(`
  var P = (DB.db.patients||[])[0];
  DB.db.careReviewRevisions = [{ id:'rev-a', event:'drafted', patientId:P.id, reviewId:'r1' }];
  DB.db.intlPdcaDossiers = [{ id:'d3', patientId:P.id, reviewId:'r1', sharedAt:${nowIso}, authorizedRevisionId:'rev-a' }];
`);
ok(notAuthorized === 0,
  'a revision that is not an authorization event opens nothing',
  `${notAuthorized} visible`);

const wrongPatient = probe(`
  var P = (DB.db.patients||[])[0];
  var OTHER = (DB.db.patients||[])[1];
  DB.db.careReviewRevisions = [{ id:'rev-b', event:'authorized', patientId:P.id, reviewId:'r1' }];
  DB.db.intlPdcaDossiers = [{ id:'d4', patientId:OTHER.id, reviewId:'r1', sharedAt:${nowIso}, authorizedRevisionId:'rev-b' }];
`);
ok(wrongPatient === 0,
  'a dossier whose authorization names a different patient opens nothing',
  `${wrongPatient} visible`);

const genuine = probe(`
  var P = (DB.db.patients||[])[0];
  DB.db.careReviewRevisions = [{ id:'rev-c', event:'authorized', patientId:P.id, reviewId:'r1' }];
  DB.db.intlPdcaDossiers = [{ id:'d5', patientId:P.id, reviewId:'r1', sharedAt:${nowIso}, authorizedRevisionId:'rev-c' }];
`);
ok(genuine === 1,
  'an MCM-authorized, shared revision opens exactly that patient',
  `${genuine} visible`);

/* ---- 3b. clinical detail follows the record, not just the capability --- */

/* Found while proving the above. clinicalView() asked whether the role held
   patient.view.clinical and never whether the record was in that person's scope,
   so narrowing the register left the clinical detail of every patient still
   readable by direct call. A capability says what kind of thing you may read;
   scope says whose. */
const clinical = JSON.parse(run(`JSON.stringify((function(){
  var intl = (DB.db.users||[]).filter(function(u){ return u.roleId === 'intl.medical'; })[0];
  var P = (DB.db.patients||[])[0];
  var mcm = (DB.db.users||[]).filter(function(u){ return u.username === 'mcm.kisumu'; })[0];
  var inScope = repo.patientList(mcm)[0];
  var cg = (DB.db.users||[]).filter(function(u){ return u.username === 'caregiver.ombeyi'; })[0];
  var cgP = repo.patientList(cg)[0];
  /* With nothing shared, the external seat has no claim on any clinical detail. */
  DB.db.intlPdcaDossiers = [];
  var intlUnshared = !!repo.clinicalView(intl, P);
  /* With a genuine authorization in place, it can read the one it was given. */
  DB.db.careReviewRevisions = [{ id:'rev-d', event:'authorized', patientId:P.id, reviewId:'r2' }];
  DB.db.intlPdcaDossiers = [{ id:'d6', patientId:P.id, reviewId:'r2', sharedAt:new Date().toISOString(), authorizedRevisionId:'rev-d' }];
  var intlShared = !!repo.clinicalView(intl, P);
  DB.db.intlPdcaDossiers = [];
  return {
    intlUnshared: intlUnshared,
    intlShared: intlShared,
    mcm: mcm && inScope ? !!repo.clinicalView(mcm, inScope) : null,
    caregiver: cg && cgP ? !!repo.clinicalView(cg, cgP) : null
  };
})())`));

ok(clinical.intlUnshared === false,
  'clinical detail of an unshared patient is not readable by the external seat',
  `got ${clinical.intlUnshared}`);
ok(clinical.intlShared === true,
  'but the clinical detail of a genuinely shared patient is',
  `got ${clinical.intlShared}`);
ok(clinical.mcm === true,
  'an MCM can still read the clinical detail of a patient in their county');
ok(clinical.caregiver === true,
  'a field caregiver can still read the clinical detail of a patient in their area');

/* ---- 4. the narrowing did not leak into other roles -------------------- */

/* A scope rule that quietly empties another role's register would be a worse
   fault than the one being fixed, and it is the obvious way to get this wrong. */
const others = JSON.parse(run(`JSON.stringify((function(){
  var out = {};
  ROLES.forEach(function(r){
    if(r.id === 'intl.medical') return;
    var probe = { id:'p-'+r.id, username:'probe', roleId:r.id, status:'active', countyId:'kisumu', areaIds:['a1'] };
    if(!RBAC.has(probe,'patient.list')) return;
    out[r.id] = repo.patientList(probe).length;
  });
  return out;
})())`));

/* The four area-scoped roles report 0 against a probe with no matching area, and
   did so before this change; that is their scope working, not damage. What must
   hold is that the roles which could see patients still see the same reach, and
   that no role other than the external seat was moved onto the narrow scope. */
const sharedRole = run(`JSON.stringify(ROLES.filter(function(r){ return r.scope && r.scope.records === 'shared'; }).map(function(r){ return r.id; }))`);
ok(sharedRole === '["intl.medical"]',
  'exactly one role is on the shared-only scope',
  `found ${sharedRole}`);

const countyRoles = ['mcm', 'countyadmin', 'assistant', 'nurse'];
const shrunk = countyRoles.filter(r => !(others[r] > 0 && others[r] < totalPatients));
ok(shrunk.length === 0,
  'every county-scoped role still sees its county and not the country',
  shrunk.length ? `wrong reach: ${shrunk.map(r => `${r}=${others[r]}`).join(', ')}` : '');
ok(Object.keys(others).length >= 15,
  'and the sweep covered the roles that hold patient.list',
  `${Object.keys(others).length} roles measured`);

/* The global roles that legitimately hold the whole register are untouched. */
const stillGlobal = ['chief', 'president', 'director', 'program.admin'];
const lostGlobal = stillGlobal.filter(r => others[r] !== undefined && others[r] !== totalPatients);
ok(lostGlobal.length === 0,
  'the roles whose remit is the whole estate still see the whole estate',
  lostGlobal.map(r => `${r}=${others[r]}/${totalPatients}`).join(', '));

/* ---- 5. the workflow rule is unchanged -------------------------------- */

/* The catalogue now agrees with the workflow. The workflow must not have been
   relaxed to agree with the catalogue. */
const wfReady = run("!!(CARE_WORKFLOW && typeof CARE_WORKFLOW.run === 'function')");
ok(wfReady, 'the workflow module exposes its command runner');

const refusesNonIntl = JSON.parse(run(`JSON.stringify((function(){
  var caregiver = (DB.db.users||[]).filter(function(u){ return u.roleId === 'caregiver'; })[0];
  var p = (DB.db.patients||[])[0];
  var r = CARE_WORKFLOW.run(caregiver, 'international_review', { patientId:p.id, id:'d5', decision:'reviewed_concurred', recommendation:'x' });
  return { ok: r.ok, code: r.code };
})())`));
ok(refusesNonIntl.ok === false,
  'a non-international user still cannot record an international review',
  `got ok=${refusesNonIntl.ok} code=${refusesNonIntl.code}`);

const refusesUnshared = JSON.parse(run(`JSON.stringify((function(){
  var intl = (DB.db.users||[]).filter(function(u){ return u.roleId === 'intl.medical'; })[0];
  var p = (DB.db.patients||[])[0];
  DB.db.intlPdcaDossiers = [];
  var r = CARE_WORKFLOW.run(intl, 'international_review', { patientId:p.id, id:'nope', decision:'reviewed_concurred', recommendation:'x' });
  return { ok: r.ok, code: r.code };
})())`));
ok(refusesUnshared.ok === false,
  'and an international review of an unshared dossier is still refused',
  `got ok=${refusesUnshared.ok} code=${refusesUnshared.code}`);

console.log(`\n${checks - failed}/${checks} international workspace checks passed`);
process.exit(failed ? 1 : 0);
