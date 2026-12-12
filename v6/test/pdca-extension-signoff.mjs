/* Tracker item 12: "review normal/extended formatting and transitions;
   implement the MCM-confirmed individual period without bypassing the existing
   clinical authorization chain."

   The formatting and the extended-field policy were already right: PDCAX
   validates against the stricter extended field set, and PDCAX.extensionRequired()
   suppresses re-flagging when a current-cycle review exists.

   The transition was not. extensionRequired() decided whether an overstay had
   been reviewed by reading the STATUS STRING on a care review. The workflow
   refuses to set 'authorized' without an MCM, but this check never consulted the
   workflow - it trusted the stored field. A review written into the register by
   anyone, including the caregiver whose own continuation was the question, cleared
   a clinical gate with no MCM anywhere in the chain. That is recording an
   authority and calling it enforcing one.

   A record now counts only when it names the authorizing MCM and the moment, and
   that person still holds the MCM role. Everything else leaves the requirement
   standing, which is the fail-closed direction.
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

/* Everything happens inside one closure so the planted state cannot leak. */
const result = JSON.parse(run(`JSON.stringify((function(){
  var out = {};
  var p = (DB.db.patients||[]).filter(function(x){ return x.status === 'active'; })[0];
  var cg = (DB.db.users||[]).filter(function(u){ return u.roleId === 'caregiver'; })[0];
  var mcm = (DB.db.users||[]).filter(function(u){ return u.username === 'mcm.kisumu'; })[0];
  if(!p || !cg || !mcm) return { setup:'missing actor' };

  /* Put the patient over the programme maximum. */
  DB.db.settings = DB.db.settings || {};
  DB.db.settings.programme = { maxDays: 1 };
  var cycle = CARE_RULES.cycleId(p);
  var nowIso = new Date().toISOString();
  var restore = (DB.db.careReviews||[]).slice();

  out.requiredWithNoReview = PDCAX.extensionRequired(p);

  /* A caregiver-authored record, correctly statused. */
  DB.db.careReviews = [{ id:'x1', patientId:p.id, cycleId:cycle, status:'authorized',
    authorizedBy:cg.id, authorizedAt:nowIso, evaluatedAt:nowIso }];
  out.caregiverCannotClear = PDCAX.extensionRequired(p);

  /* Right authorizer field, wrong person in it. */
  DB.db.careReviews = [{ id:'x2', patientId:p.id, cycleId:cycle, status:'authorized',
    authorizedBy:cg.id, authorizedAt:nowIso }];
  out.nonMcmNamedClears = !PDCAX.extensionRequired(p);

  /* A genuine MCM authorization. */
  DB.db.careReviews = [{ id:'x3', patientId:p.id, cycleId:cycle, status:'authorized',
    authorizedBy:mcm.id, authorizedAt:nowIso }];
  out.mcmClears = !PDCAX.extensionRequired(p);

  /* 'reviewed' and 'scheduled' are earlier steps, not authorization. */
  DB.db.careReviews = [{ id:'x4', patientId:p.id, cycleId:cycle, status:'reviewed',
    evaluatedAt:nowIso }];
  out.reviewedAloneClears = !PDCAX.extensionRequired(p);

  /* An MCM authorization for a DIFFERENT cycle must not clear this one. */
  DB.db.careReviews = [{ id:'x5', patientId:p.id, cycleId:'some-other-cycle', status:'authorized',
    authorizedBy:mcm.id, authorizedAt:nowIso }];
  out.otherCycleClears = !PDCAX.extensionRequired(p);

  /* An MCM authorization older than the 90-day window must not clear it. */
  var old = new Date(Date.now() - 120*86400000).toISOString();
  DB.db.careReviews = [{ id:'x6', patientId:p.id, cycleId:cycle, status:'authorized',
    authorizedBy:mcm.id, authorizedAt:old }];
  out.staleClears = !PDCAX.extensionRequired(p);

  /* An MCM authorization with no recorded moment is not a moment. */
  DB.db.careReviews = [{ id:'x7', patientId:p.id, cycleId:cycle, status:'authorized',
    authorizedBy:mcm.id }];
  out.undatedClears = !PDCAX.extensionRequired(p);

  /* A person who no longer holds the MCM role does not clear it. */
  DB.db.careReviews = [{ id:'x8', patientId:p.id, cycleId:cycle, status:'authorized',
    authorizedBy:cg.id, authorizedAt:nowIso }];
  var mcmRoleBefore = mcm.roleId;
  mcm.roleId = 'caregiver';
  out.demotedMcmClears = !PDCAX.extensionRequired(p);
  mcm.roleId = mcmRoleBefore;

  /* Restore. */
  DB.db.careReviews = restore;
  out.cycle = cycle;
  out.cg = cg.roleId;
  return out;
})())`));

ok(!result.setup, 'the actors needed for the transition exist', result.setup || '');

/* ---- the requirement itself ------------------------------------------- */

ok(result.requiredWithNoReview === true,
  'a patient past the programme maximum with no review is flagged as requiring extension');

/* ---- the fault as it was ---------------------------------------------- */

/* This is the check that would have failed before the fix: a caregiver-authored
   record, correctly statused, used to clear the gate. */
ok(result.caregiverCannotClear === true,
  'a caregiver-authored record does not clear the extension requirement',
  'this is the defect: status alone used to be enough');
ok(result.nonMcmNamedClears === false,
  'naming a non-MCM in the authorizer field does not clear it');

/* ---- the authorized path still works ---------------------------------- */

ok(result.mcmClears === true,
  'an MCM authorization for the current cycle clears the requirement');

/* ---- neighbouring states that must not clear it ----------------------- */

ok(result.reviewedAloneClears === false,
  'a review that is only "reviewed" is not an authorization');
ok(result.otherCycleClears === false,
  'an authorization for another cycle does not clear this one');
ok(result.staleClears === false,
  'an authorization older than the ninety-day window does not clear it');
ok(result.undatedClears === false,
  'an authorization with no recorded moment does not clear it');
ok(result.demotedMcmClears === false,
  'a person who no longer holds the MCM role does not clear it');

console.log(`\n${checks - failed}/${checks} PDCA extension transition checks passed`);
process.exit(failed ? 1 : 0);
