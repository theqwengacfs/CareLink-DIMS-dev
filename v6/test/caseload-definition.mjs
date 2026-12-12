/* One caseload number, or none.

   The assistant answered "how many patients do we have" with a figure that
   contradicted itself two sentences later:

     Your authorised caseload is **3363 active** patients (4000 records ...)
     Rolling caseload check: opening 1678 + new 0 minus discharged 0
       = **1678** (system active count 1678).

   Both numbers came from the same database and the same signed-in person. The
   1,685-patient gap was reported to the reader as "a difference indicates a
   status change or date outside the period" — that is, the system told the
   person her own data was inconsistent, when the fault was three different
   definitions of "in care" living in three files:

     1. Which counties the report may count. patientFigures resolved this from
        the role's scope alone, but the lead MCM holds a deliberate two-county
        clinical reach (leadMcmClinicalCounty, honoured by repo.scope and by
        RBAC.patientVisible). She was reading a 4,000-patient register and being
        told her caseload was 1,678.
     2. Whether an un-enrolled record is a beneficiary. The demonstration
        register stamps an enrolment date onto every record it creates, so
        taking a cycle start from that field alone pulled 18 patients still in
        assessment into the active caseload.
     3. Whether 'discharge_recommended' is still care. It is: the only route in
        is from active/extension, and it can be declined back. The BMI register
        and insight counts already said so; the register count did not.

   This suite pins the agreement, not any particular total, so it keeps holding
   as the demonstration register changes.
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

/* ---- the definition exists once ---------------------------------------- */

ok(run('typeof CARE_STATUS === "object" && typeof CARE_STATUS.inCare === "function"'),
  'there is a single definition of who is in care');
ok(run('typeof CARE_STATUS.pipeline === "function"'),
  'and a single definition of who is still being assessed');

/* The two sets must not overlap: a record cannot be an active beneficiary and
   an un-enrolled assessment at the same time. */
const overlap = run(`(function(){
  var st = ['assessment_initiated','form_submitted','physical_completed','digital_entered',
            'awaiting_verification','returned','approved_enrolment',
            'active','extension','discharge_recommended','discharged','rejected'];
  return st.filter(function(s){ return CARE_STATUS.inCare(s) && CARE_STATUS.pipeline(s); });
})()`);
ok(overlap.length === 0, 'no status is both in care and in the assessment pipeline',
  JSON.stringify(overlap));

ok(run('CARE_STATUS.inCare("discharge_recommended")') === true,
  'a recommended discharge is still care: the decision is pending, not taken');
ok(run('CARE_STATUS.inCare("discharged")') === false,
  'a completed discharge is not care');
ok(run('CARE_STATUS.pipeline("approved_enrolment")') === true,
  'approved enrolment is still the pipeline, not a beneficiary');
ok(run('CARE_STATUS.inCare("active")') === true, 'active is care');
ok(run('CARE_STATUS.inCare("extension")') === true, 'an extension is care');

/* ---- the four readers of "in care" must agree -------------------------- */

/* Scoped roles are the ones where a scope disagreement can hide. A global role
   resolves every branch the same way, so it would not catch the fault. */
const scoped = run(`(function(){
  var seen = {};
  var roles = [];
  (DB.db.users||[]).forEach(function(u){
    if(!u || seen[u.roleId]) return;
    var r = roleObj(u.roleId) || {};
    var s = r.scope || {};
    if(s.geo === 'global' || s.crossCounty) return;   /* global roles agree trivially */
    seen[u.roleId] = 1; roles.push(u.roleId);
  });
  return roles;
})()`);

ok(scoped.length >= 2, 'there is more than one scoped role to compare', String(scoped.length));

const rows = scoped.map((roleId) => run(`(function(){
  var users = (DB.db.users||[]).filter(function(u){ return u && u.roleId === ${JSON.stringify(roleId)}; });
  var out = [];
  users.forEach(function(u){
    AUTH.user = u;
    if(!RBAC.has(u,'patient.list')) return;
    var st = repo.stats(u);
    var figs = null;
    try { figs = REPORTS.patientFigures(u, {}); } catch(_e) { figs = null; }
    /* the executive snapshot's own per-county line, which had drifted too */
    var perCounty = 0;
    if(figs){
      COUNTIES.forEach(function(c){
        perCounty += repo.patientList(u).filter(function(p){
          return p.countyId===c.id && CARE_STATUS.inCare(p.status); }).length;
      });
    }
    out.push({ username:u.username, roleId:u.roleId, county:u.countyId,
               stats:st.active, report:figs?figs.active.length:null, perCounty:perCounty });
  });
  return out;
})()`)).flat();

ok(rows.length >= 3, 'enough accounts to compare', String(rows.length));

const disagreements = rows.filter(
  (r) => r.report !== null && (r.stats !== r.report || r.report !== r.perCounty));
ok(disagreements.length === 0,
  'the register count, the Patient Figures report and the per-county line agree',
  disagreements.map((r) => `${r.username}: register ${r.stats}, report ${r.report}, per-county ${r.perCounty}`).join('; '));

/* ---- and the assistant cannot print two of them in one answer ---------- */

/* 'how many patients' is answered from both sources in a single reply. If they
   ever diverge the reply contradicts itself, so the sentence itself is checked
   for the rolling-check arithmetic closing. */
const answers = run(`(function(){
  var u = (DB.db.users||[]).filter(function(x){ return x && x.roleId==='mcm'; })[0]
       || (DB.db.users||[]).filter(function(x){ return x && RBAC.has(x,'patient.list'); })[0];
  AUTH.user = u;
  var a = AI.answer(u, 'how many patients do we have');
  return { username:u.username, text:String(a.text || a) };
})()`);

ok(/caseload is \*\*\d+ active\*\*/.test(answers.text),
  'the caseload answer states an active figure', answers.text.slice(0, 80));

const closed = answers.text.match(/= \*\*(\d+)\*\* \(system active count (\d+)\)/);
ok(!!closed, 'the rolling caseload check states both sides', answers.text.slice(-120));
if (closed) {
  ok(closed[1] === closed[2],
    'the rolling check closes on the same figure it reports as the system active count',
    `arithmetic ${closed[1]} vs system ${closed[2]}`);
  /* the mismatch sentence must not be printed when there is no mismatch */
  ok(!/Difference indicates/.test(answers.text),
    'and does not tell the reader her data is inconsistent when it is not',
    answers.text.slice(-160));
}

const head = answers.text.match(/caseload is \*\*(\d+) active\*\*/);
const system = answers.text.match(/system active count (\d+)/);
if (head && system) {
  ok(head[1] === system[1],
    'the caseload figure at the top of the answer matches the one at the bottom',
    `top ${head[1]}, bottom ${system[1]}`);
}

/* ---- the executive snapshot must sum to the caseload -------------------- */

const snapshot = run(`(function(){
  var u = (DB.db.users||[]).filter(function(x){ return x && x.roleId==='mcm'; })[0];
  AUTH.user = u;
  var a = AI.answer(u, 'executive cross-county');
  return { text:String(a.text || a), caseload:repo.stats(u).active };
})()`);

const counties = [...snapshot.text.matchAll(/: \*\*(\d+) active\*\*/g)].map((m) => Number(m[1]));
ok(counties.length === 2, 'the snapshot reports one figure per county',
  JSON.stringify(counties));
if (counties.length === 2) {
  const sum = counties.reduce((a, b) => a + b, 0);
  ok(sum === snapshot.caseload,
    'the per-county figures sum to the caseload the assistant reports elsewhere',
    `${counties.join(' + ')} = ${sum}, caseload ${snapshot.caseload}`);
}

/* ---- the executive report is a fourth reader of the same definition ---- */

const exec = run(`(function(){
  var u = (DB.db.users||[]).filter(function(x){ return x && x.roleId==='mcm'; })[0];
  AUTH.user = u;
  var e = REPORTS.executive(u);
  return { sum:e.counties.reduce(function(a,c){ return a+(c.active||0); }, 0),
           caseload:repo.stats(u).active };
})()`);
ok(exec.sum === exec.caseload,
  'the executive report sums to the same caseload as the register',
  `${exec.sum} vs ${exec.caseload}`);

/* ---- and a record in assessment is never counted as a beneficiary ------ */

const pipelineNotCounted = run(`(function(){
  var u = (DB.db.users||[]).filter(function(x){ return x && x.roleId==='mcm'; })[0];
  AUTH.user = u;
  var before = repo.stats(u).active;
  var figsBefore = REPORTS.patientFigures(u, {}).active.length;
  var p = (DB.db.patients||[]).filter(function(x){
    return CARE_STATUS.inCare(x.status); })[0];
  if(!p) return { skip:true };
  /* Turn one established beneficiary back into an assessment in progress. It
     keeps every date field, which is exactly what the demonstration register
     does, so only a status-aware count can exclude it. */
  p.status = 'awaiting_verification';
  var after = repo.stats(u).active;
  var figsAfter = REPORTS.patientFigures(u, {}).active.length;
  p.status = 'active';
  var restored = repo.stats(u).active;
  return { before:before, after:after, figsBefore:figsBefore, figsAfter:figsAfter, restored:restored };
})()`);

if (!pipelineNotCounted.skip) {
  ok(pipelineNotCounted.after === pipelineNotCounted.before - 1,
    'moving a patient back into assessment removes exactly one from the register count',
    `${pipelineNotCounted.before} -> ${pipelineNotCounted.after}`);
  ok(pipelineNotCounted.figsAfter === pipelineNotCounted.figsBefore - 1,
    'and removes exactly one from the Patient Figures report, despite the enrolment date still being present',
    `${pipelineNotCounted.figsBefore} -> ${pipelineNotCounted.figsAfter}`);
  ok(pipelineNotCounted.restored === pipelineNotCounted.before,
    'restoring the status restores the count', String(pipelineNotCounted.restored));
}

console.log(`\n${checks - failed}/${checks} caseload definition checks passed`);
process.exit(failed ? 1 : 0);
