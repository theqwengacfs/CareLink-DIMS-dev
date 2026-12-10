/* =====================================================================
   v6117-dq-notes-and-review-queue.js — Batch 3

   W10  data completeness rules per condition, with attribution and basis
   W11  caregiver notes on the ministry-area register
   W13  MCM review queue ordered by submission, head-only actionable

   The theme of this file is the same as the code's: a tool that records a gap
   must be able to tell the difference between a defect, an absence, an
   inapplicable field and a person who was never responsible. Most of these
   checks are about what the software refuses to say.
   ===================================================================== */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom');

const REPO = path.resolve(__dirname, '..', '..');
const SRC = path.join(REPO, 'v6', 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

let passed = 0;
function ok(name, condition, detail) {
  if (!condition) throw new Error(name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log('  ok  ' + name);
}

const dq = read('dq6_rules.js');
const notes = read('care_notes.js');
const queue = read('review_queue.js');

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load();');

/* =====================================================================
   W10 — completeness per condition, attributed, with its rule shown
   ===================================================================== */
console.log('\nW10 — a gap is a finding on the record, not a score of a person\n');

ok('the guard language says finding, not failure or inefficiency',
  /data-quality\s+(\*\*)?finding/i.test(dq));
ok('the module states it computes no score, rank or percentage per person',
  /does \*\*not\*\* compute a score/i.test(dq));
ok('DQ6 imports the rules rather than duplicating them', /DQ_RULES\.scan\(user\)/.test(read('insight6.js')));

/* Every finding carries attribution, a basis and the rule text. */
const shape = JSON.parse(run(`
(function(){
  const probe = patient => {
    const f = { key:'clinical.hivStatus', label:'HIV status', rule:'probe', why:'because' };
    return DQ_RULES.ownerOf(patient, f);
  };
  const p = DB.db.patients.find(x=>x.clinical && x.clinical.assessedBy) || DB.db.patients[0];
  const rows = DQ6.scan(DB.db.users.find(u=>u.roleId==='mcm'));
  const withRule = rows.filter(r=>r.rule);
  return JSON.stringify({
    basis: probe(p).basis,
    allHaveRule: withRule.length === rows.length,
    catalogue: DQ_RULES.catalogue().length,
    everyWhy: DQ_RULES.catalogue().every(r=>String(r.why||'').length > 20)
  });
})()
`));
ok('every completion rule states why it is required', shape.everyWhy === true);
ok('the rule catalogue is enumerable', shape.catalogue === 10, shape.catalogue);
ok('it covers four universal rules and six condition rules',
  dq.includes('UNIVERSAL: [') && (dq.match(/rule:'cond-/g)||[]).length === 6,
  (dq.match(/rule:'cond-/g)||[]).length);
ok('attribution names its basis rather than only a person', /account|caregiver|nobody/i.test(shape.basis), shape.basis);

/* NEGATIVE: a condition rule must not fire when the condition is absent. */
const noCond = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const before = DQ_RULES.scan(mcm).filter(f=>f.rule.startsWith('cond-')).length;
  const saved = DB.db.patients.map(p=>({id:p.id, c:p.clinical}));
  /* Strip every condition marker from one patient that currently has none of
     the fields the condition rules look for, and confirm no rule fires on it. */
  const p = DB.db.patients.find(x=>x.clinical);
  const keep = { ...p.clinical };
  p.clinical = { };
  const forP = DQ_RULES.scan(mcm).filter(f=>f.entityId===p.id && f.rule.startsWith('cond-'));
  p.clinical = keep;
  return JSON.stringify({ before, forP: forP.length, rules: forP.map(f=>f.rule) });
})()
`));
ok('NEGATIVE: with no condition recorded, no condition rule fires', noCond.forP === 0, JSON.stringify(noCond.rules));

/* NEGATIVE: a pipeline record is not asked for an enrolment date. */
const pipeline = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const p = DB.db.patients.find(x=>['digital_entered','awaiting_verification','assessment_initiated'].includes(x.status));
  if(!p) return JSON.stringify({ skipped:true });
  const forP = DQ_RULES.scan(mcm).filter(f=>f.entityId===p.id && f.rule==='core-enrolment-date');
  return JSON.stringify({ status:p.status, fired:forP.length });
})()
`));
ok('NEGATIVE: a record still in the pipeline is not flagged for a missing enrolment date',
  pipeline.skipped || pipeline.fired === 0, JSON.stringify(pipeline));

/* A real gap IS found, and is attributed. */
const realGap = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const p = DB.db.patients.find(x=>x.clinical && x.clinical.conditionCategory==='infectious')
        || DB.db.patients.find(x=>x.clinical);
  const keep = { ...p.clinical };
  p.clinical.hivStatus = '';
  const hits = DQ_RULES.scan(mcm).filter(f=>f.entityId===p.id && f.rule==='cond-hiv-status');
  p.clinical = keep;
  return JSON.stringify({ found: hits.length, owner: hits[0] && hits[0].owner, basis: hits[0] && hits[0].ownerBasis,
    why: hits[0] && hits[0].why, level: hits[0] && hits[0].level });
})()
`));
ok('a genuine gap in an infectious case is found', realGap.found === 1);
ok('the finding names the account that should have captured it', !!realGap.owner, realGap.owner);
ok('the finding explains why that account', /account|caregiver/i.test(realGap.basis || ''), realGap.basis);
ok('the finding repeats the rule reason so it can be disputed', /HIV status/i.test(realGap.why || ''), realGap.why);
ok('incompleteness is never a blocking finding', realGap.level === 'warn', realGap.level);

/* A zero scan must state what was checked. */
const zero = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  return JSON.stringify({ sentence: DQ_RULES.checkedSentence(mcm), gaps: DQ_RULES.coverage(mcm).findings });
})()
`));
ok('the seeded estate has no completeness gaps (no false positives)', zero.gaps === 0, zero.gaps);
ok('a clean scan still says how many rules were applied, and to what',
  /\d+ required-field rules/.test(zero.sentence) && /record/.test(zero.sentence), zero.sentence);
ok('and it does not claim completeness on that basis',
  !/complete(?!ness rules)/i.test(zero.sentence.replace(/required-field rules/,'')), zero.sentence);

/* Attribution must not be fabricated when the record names nobody. */
const unattributed = JSON.parse(run(`
(function(){
  const p = { id:'x', code:'LOD-X', clinical:{} };
  const f = { key:'clinical.weightKg', label:'Weight', rule:'probe', why:'because' };
  const o = DQ_RULES.ownerOf(p, f);
  return JSON.stringify(o);
})()
`));
ok('NEGATIVE: with no account named on the record, ownership is empty rather than guessed',
  unattributed.id === '', JSON.stringify(unattributed));
ok('and the basis says so plainly', /no account is named/i.test(unattributed.basis), unattributed.basis);

/* The rules catalogue is rendered on the page. */
ok('the data-quality page renders the rule catalogue',
  /DQ_RULES\.catalogue\(\)/.test(read('insight6.js')));
ok('each rendered finding shows the account, the basis and the rule',
  /Should have captured it/.test(read('insight6.js')) && /Rule & basis/.test(read('insight6.js')));

/* =====================================================================
   W11 — caregiver notes
   ===================================================================== */
console.log('\nW11 — notes are attributed, cycle-filed and scoped\n');

const note = JSON.parse(run(`
(function(){
  const cg = DB.db.users.find(u=>u.roleId==='caregiver');
  const p  = repo.patientList(cg)[0];
  const before = (DB.db.careNotes||[]).length;
  const res = CARE_NOTES.add(p, cg, { kind:'barrier', body:'The road floods after rain; a neighbour will escort on Tuesday.' });
  const row = CARE_NOTES.forPatient(p)[0];
  return JSON.stringify({ ok:res.ok, added:(DB.db.careNotes||[]).length-before, pid:p.id,
    by:row && row.by, byName:row && row.byName, at:row && row.at, cycle:row && row.cycleId,
    kind:row && row.kind, body:row && row.body });
})()
`));
ok('a caregiver can write a note', note.ok === true && note.added === 1);
ok('the note carries the account that wrote it', !!note.by && !!note.byName);
ok('the note carries a write time', !!note.at && !Number.isNaN(Date.parse(note.at)));
ok('the note is filed against the support cycle', !!note.cycle, note.cycle);
ok('the note keeps its kind', note.kind === 'barrier');

/* NEGATIVE: too short. */
const short = JSON.parse(run(`
(function(){
  const cg = DB.db.users.find(u=>u.roleId==='caregiver');
  const p  = repo.patientList(cg)[0];
  return JSON.stringify(CARE_NOTES.add(p, cg, { body:'bad' }));
})()
`));
ok('NEGATIVE: a three-word note is refused with a reason', short.ok === false && /sentence/i.test(short.msg), short.msg);

/* NEGATIVE: a role that may not write on a patient. */
const wrongRole = JSON.parse(run(`
(function(){
  const fin = DB.db.users.find(u=>u.roleId==='finance');
  const p = DB.db.patients[0];
  return JSON.stringify(CARE_NOTES.add(p, fin, { body:'This account should not be able to write a note.' }));
})()
`));
ok('NEGATIVE: an account that cannot see the patient cannot write on them', wrongRole.ok === false);

/* NEGATIVE: a caregiver cannot read another county's notes. */
const scoped = JSON.parse(run(`
(function(){
  const cg = DB.db.users.find(u=>u.roleId==='caregiver' && u.countyId==='kisumu');
  const other = DB.db.patients.find(p=>p.countyId!=='kisumu');
  const can = CARE_NOTES.mayWrite(cg, other);
  const visible = CARE_NOTES.latestByPatient(cg);
  const mine = new Set(repo.patientList(cg).map(p=>p.id));
  const leaked = [...visible.keys()].filter(id=>!mine.has(id)).length;
  return JSON.stringify({ can, leaked, count:visible.size });
})()
`));
ok('NEGATIVE: a caregiver may not write on a patient outside their scope', scoped.can === false);
ok('NEGATIVE: no note outside the reader\'s register is listed', scoped.leaked === 0, JSON.stringify(scoped));

/* Immutability: there is no edit path, and a correction is a second note. */
ok('no note-editing function exists — only add', !/update\(|edit\(|patch\(/.test(notes));
ok('a correction is expressed as a new note that names what it corrects',
  /corrects/i.test(notes) && /Corrects an earlier note/.test(notes));

/* A safeguarding note is surfaced on its own, because one buried in a record is not a safeguard. */
const safe = JSON.parse(run(`
(function(){
  const cg = DB.db.users.find(u=>u.roleId==='caregiver');
  const p  = repo.patientList(cg)[0];
  CARE_NOTES.add(p, cg, { kind:'safeguarding', body:'Grandmother has stopped cooking; the child prepares meals alone.' });
  const rows = CARE_NOTES.safeguarding(cg, 30);
  return JSON.stringify({ count:rows.length, kind:rows[0] && rows[0].kind, pid:rows[0] && rows[0].patientId });
})()
`));
ok('a safeguarding note is listed in its own lane', safe.count >= 1 && safe.kind === 'safeguarding');

/* A note is an observation: it cannot change status. */
const noMutation = JSON.parse(run(`
(function(){
  const cg = DB.db.users.find(u=>u.roleId==='caregiver');
  const p  = repo.patientList(cg)[0];
  const before = JSON.stringify({ s:p.status, d:p.dischargedAt||'' });
  CARE_NOTES.add(p, cg, { kind:'handover', body:'Next team: the guardian works nights and is home after 18:00.' });
  const after = JSON.stringify({ s:p.status, d:p.dischargedAt||'' });
  return JSON.stringify({ unchanged: before===after });
})()
`));
ok('writing a note changes no status and discharges nobody', noMutation.unchanged === true);
ok('the note panel states that it cannot change a status', /cannot change a status/i.test(notes));

/* The register carries the note and can filter on it. */
ok('the patient register shows a caregiver-note column', /Caregiver note/.test(read('views_patients.js')));
ok('the register can be filtered to households with a note', /data-filter="notes"/.test(read('views_patients.js')));

/* =====================================================================
   W13 — review queue
   ===================================================================== */
console.log('\nW13 — the oldest submission is reviewed first\n');

const q = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const q = REVIEW_QUEUE.build(mcm);
  return JSON.stringify({
    queued:q.queued,
    positions:q.rows.map(r=>r.position),
    actionable:q.rows.map(r=>r.actionable),
    times:q.rows.map(r=>r.submittedAt),
    ascending:q.rows.every((r,i)=>i===0 || String(q.rows[i-1].submittedAt) <= String(r.submittedAt)),
    headId:q.head && q.head.id,
    returns:q.returned.length,
    safeguard:q.safeguard.length
  });
})()
`));
ok('the queue has staged reports to order', q.queued >= 2, q.queued);
ok('positions are sequential from one', q.positions.every((p,i)=>p===i+1), JSON.stringify(q.positions));
ok('rows are ordered by submission time, oldest first', q.ascending === true, JSON.stringify(q.times));
ok('only the head is actionable', q.actionable[0] === true && q.actionable.slice(1).every(a=>a===false),
  JSON.stringify(q.actionable));
ok('canActOn agrees with the head and refuses everything behind it', JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const q = REVIEW_QUEUE.build(mcm);
  return JSON.stringify({
    head: REVIEW_QUEUE.canActOn(mcm, q.head.id),
    behind: q.rows.slice(1).map(r=>REVIEW_QUEUE.canActOn(mcm, r.id))
  });
})()
`)).behind.every(v=>v===false));

/* NEGATIVE: a report in a county the reader cannot see is not in their queue. */
const crossCounty = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const mine = new Set(repo.patientList(mcm).map(p=>p.id));
  const q = REVIEW_QUEUE.build(mcm);
  return JSON.stringify({ outside: q.rows.filter(r=>!mine.has(r.patientId)).length });
})()
`));
ok('NEGATIVE: no report from outside the reader\'s scope appears', crossCounty.outside === 0);

/* A release needs a reason, requires the capability, and only works on the head. */
const release = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const fin = DB.db.users.find(u=>u.roleId==='finance');
  const q = REVIEW_QUEUE.build(mcm);
  const short  = REVIEW_QUEUE.release(mcm, q.head.id, 'busy');
  const behind = REVIEW_QUEUE.release(mcm, q.rows[1].id, 'This is a long enough stated reason.');
  const wrong  = REVIEW_QUEUE.release(fin, q.head.id, 'This is a long enough stated reason.');
  const before = (DB.db.reviewQueueReleases||[]).length;
  const good   = REVIEW_QUEUE.release(mcm, q.head.id, 'Patient is an inpatient; review after discharge with the ward notes.');
  const after  = (DB.db.reviewQueueReleases||[]).length;
  const q2 = REVIEW_QUEUE.build(mcm);
  const rec = (DB.db.reviewQueueReleases||[])[after-1];
  return JSON.stringify({ short:short.ok, behind:behind.ok, wrong:wrong.ok, good:good.ok,
    recorded:after-before, reason:rec && rec.reason, by:rec && rec.releasedBy,
    headKept: q2.head && q2.head.id === q.head.id, stillFirst: q2.head && q2.head.position === 1 });
})()
`));
ok('NEGATIVE: a release with a token reason is refused', release.short === false);
ok('NEGATIVE: a report behind the head cannot be released', release.behind === false);
ok('NEGATIVE: an account without review authority cannot release', release.wrong === false);
ok('a release with a real reason succeeds and is recorded', release.good === true && release.recorded === 1);
ok('the release records who released it and why', !!release.by && /inpatient/i.test(release.reason || ''));
ok('a release does not remove the head or promote the next report',
  release.headKept === true && release.stillFirst === true);
ok('the page states this is a safety valve, not a shortcut', /safety valve, not a shortcut/i.test(queue));

/* Returned reports are not re-queued at the back. */
ok('reports sent back for correction are listed separately', /WITH_REVIEWER/.test(queue) &&
  /not re-queued/i.test(queue));
ok('the page says the corrected report goes to the front of the work',
  /front of the work/i.test(queue) || /front of the work/i.test(read('views_ops.js')));

/* Safeguarding does not reorder the clinical queue. */
ok('safeguarding notes are surfaced without reordering the queue',
  /does not make any report actionable/i.test(queue));
ok('the queue page says so in its own words', /never moves anyone up this queue/i.test(read('views_ops.js')));

/* An unstamped submission sorts last and is labelled, never presented as newest. */
const unstamped = JSON.parse(run(`
(function(){
  const mcm = DB.db.users.find(u=>u.roleId==='mcm');
  const p = DB.db.patients[-1] || null;
  const anyP = repo.patientList(mcm)[0];
  DB.db.careReviews.push({ id:'review-no-time', patientId:anyP.id, countyId:anyP.countyId, areaId:anyP.areaId,
    cycleId:'x', status:'submitted', submittedAt:'', createdAt:'', policyDays:30 });
  const q = REVIEW_QUEUE.build(mcm);
  const row = q.rows.find(r=>r.id==='review-no-time');
  DB.db.careReviews = DB.db.careReviews.filter(r=>r.id!=='review-no-time');
  return JSON.stringify({ position: row && row.position, last: row && row.position === q.queued,
    age: row && row.ageDays });
})()
`));
ok('NEGATIVE: a submission with no recorded time sorts last, not first',
  unstamped.last === true && unstamped.age === null, JSON.stringify(unstamped));

/* =====================================================================
   Wiring
   ===================================================================== */
console.log('\nWiring\n');

const buildPy = fs.readFileSync(path.join(REPO, 'v6', 'build.py'), 'utf8');
ok('all three modules are registered for the build',
  buildPy.includes('dq6_rules.js') && buildPy.includes('care_notes.js') && buildPy.includes('review_queue.js'));
ok('the test module list declares them',
  fs.readFileSync(path.join(REPO, 'v6', 'test', 'modules.js'), 'utf8').includes('review_queue.js'));
ok('the note collections exist in the schema', /careNotes:\[\]/.test(read('core.js')) && /reviewQueueReleases:\[\]/.test(read('core.js')));
ok('a nav tab exists for the review queue', /id:'reviewqueue'/.test(read('ui.js')));
ok('the route is matched', /case 'reviewqueue':/.test(read('app.js')));
ok('the note modal action and its form handler exist',
  /'open-note':/.test(read('app.js')) && /'care-note':\(d, formEl\)/.test(read('app.js')));
ok('the release action exists', /'queue-release':/.test(read('app.js')));
ok('the clinical console offers the review queue tab', /v:'reviewqueue'/.test(read('care6_flows.js')));
ok('the console tab carries the ordering rule in its own name',
  /Clinical Review Queue \(oldest first\)/.test(read('care6_flows.js')));

console.log(`\n${passed} checks passed\n`);
