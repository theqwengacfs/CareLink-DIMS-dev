/* Tracker item 1, the half that can be closed here: "complete global
   quality/export certification rules".

   What was wrong was not the absence of a rule but the absence of the
   certification. The system already treats blocking data-quality findings as
   non-negotiable - DQ6.waive() refuses them with "Blocking findings are corrected
   in the record, not waived" - and then let a report be generated and exported
   while one stood against records inside that report's own scope. Nothing on the
   document said so. A printed report is a claim; "certified" is the claim it
   makes by existing.

   The fix records the position instead of inventing a gate: the same scanner the
   quality page uses runs over the report's own county, the blocking findings are
   frozen onto the report with the version they describe, and the document itself
   says it is not certified and why. Whether a given report type may be issued at
   all while a block stands, and who may certify an exception, belong to the
   Foundation; this suite does not pretend otherwise.

   The waiver half of item 1 is also checked here, because it is the rule this
   one depends on: if a block could be waived, "not certified" would mean nothing.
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

run("AUTH.user = (DB.db.users||[]).filter(function(u){ return u.roleId === 'chief'; })[0]");

/* ---- 1. a clean scope is certified ------------------------------------ */

const clean = JSON.parse(run(`JSON.stringify((function(){
  /* Make the whole register clean of blocking findings first. */
  (DB.db.patients||[]).forEach(function(p){ if(p){ delete p.ccc; delete p.nationalId; if(!p.intake) p.intake='2026-01-05'; } });
  var u = (DB.db.users||[]).filter(function(x){ return x.roleId === 'chief'; })[0];
  var rec = REPORTS.generate('patient_figures', { countyId:'kisumu' }, u);
  return { status: rec.certification.status, blocking: rec.certification.blocking,
    rules: rec.certification.rules, checkedAt: rec.certification.checkedAt,
    docHasWarning: /Not certified/.test(rec.snapshot ? rec.snapshot.html : '') };
})())`));

ok(clean.status === 'certified',
  'a report whose scope has no blocking finding is certified',
  `status=${clean.status} blocking=${clean.blocking}`);
ok(clean.blocking === 0, 'and records no blocking count');
ok(Array.isArray(clean.rules) && clean.rules.length === 0, 'and names no blocking rule');
ok(clean.checkedAt, 'and states when it was checked');
ok(clean.docHasWarning === false, 'and the printed document carries no warning');

/* ---- 2. a block makes it uncertified, and says why -------------------- */

const blocked = JSON.parse(run(`JSON.stringify((function(){
  var u = (DB.db.users||[]).filter(function(x){ return x.roleId === 'chief'; })[0];
  var ks = (DB.db.patients||[]).filter(function(p){ return p.countyId === 'kisumu'; });
  ks[0].ccc = 'CCC-SYNTHETIC-DUP-1';
  ks[1].ccc = 'CCC-SYNTHETIC-DUP-1';
  var rec = REPORTS.generate('patient_figures', { countyId:'kisumu' }, u);
  var html = rec.snapshot ? rec.snapshot.html : '';
  return { status: rec.certification.status, blocking: rec.certification.blocking,
    rules: rec.certification.rules, reason: rec.certification.reason,
    docHasWarning: /Not certified/.test(html),
    docNamesRule: /duplicate-ccc/.test(html),
    docSaysCorrect: /corrected in the record/.test(html),
    docStatesFiguresReal: /figures below are real/.test(html) };
})())`));

ok(blocked.status === 'uncertified',
  'a report whose scope carries a blocking finding is not certified',
  `status=${blocked.status}`);
ok(blocked.blocking === 1,
  'the blocking finding is counted',
  `${blocked.blocking}`);
ok(blocked.rules.includes('duplicate-ccc'),
  'and the rule is named',
  blocked.rules.join(','));
ok(typeof blocked.reason === 'string' && blocked.reason.length > 40,
  'with a written reason',
  blocked.reason);
ok(blocked.docHasWarning === true,
  'the printed document itself carries the warning');
ok(blocked.docNamesRule === true,
  'and names the blocking rule so a reader can go and fix it');
ok(blocked.docSaysCorrect === true,
  'and says blocking findings are corrected rather than certified around');
ok(blocked.docStatesFiguresReal === true,
  'and distinguishes "not certified" from "no data"',
  'the figures are real but uncertified, and the document must say so');

/* ---- 3. certification is scoped to the report's own county ------------ */

const scoped = JSON.parse(run(`JSON.stringify((function(){
  var u = (DB.db.users||[]).filter(function(x){ return x.roleId === 'chief'; })[0];
  /* Clear everything, then block only Homa Bay. */
  (DB.db.patients||[]).forEach(function(p){ if(p){ delete p.ccc; delete p.nationalId; if(!p.intake) p.intake='2026-01-05'; } });
  var hb = (DB.db.patients||[]).filter(function(p){ return p.countyId === 'homabay'; });
  hb[0].ccc = 'CCC-SYNTHETIC-HB-1';
  hb[1].ccc = 'CCC-SYNTHETIC-HB-1';
  var k = REPORTS.generate('patient_figures', { countyId:'kisumu' }, u);
  var h = REPORTS.generate('patient_figures', { countyId:'homabay' }, u);
  var all = REPORTS.generate('patient_figures', { countyId:'all' }, u);
  return { kisumu:k.certification.status, kisumuBlocks:k.certification.blocking,
    homabay:h.certification.status, homabayBlocks:h.certification.blocking,
    allCounties:all.certification.status };
})())`));

ok(scoped.kisumu === 'certified' && scoped.kisumuBlocks === 0,
  'a finding in another county does not uncertify a clean county\u2019s report',
  `kisumu=${scoped.kisumu} blocks=${scoped.kisumuBlocks}`);
ok(scoped.homabay === 'uncertified' && scoped.homabayBlocks === 1,
  'and the county that owns the finding is the one uncertified',
  `homabay=${scoped.homabay} blocks=${scoped.homabayBlocks}`);
ok(scoped.allCounties === 'uncertified',
  'a whole-country report is uncertified by a block anywhere in the country');

/* ---- 4. the rule this depends on: a block cannot be waived ----------- */

/* dq.manage is what waiving requires, and the Chief's own register is
   deliberately not offered clinical pages, so the waiver rule is checked with a
   role that holds it and has findings in scope. */
const waiver = JSON.parse(run(`JSON.stringify((function(){
  var u = (DB.db.users||[]).filter(function(x){ return x.roleId === 'director'; })[0];
  var blocks = DQ6.scan(u).filter(function(f){ return f.level === 'block'; });
  if(!blocks.length) return { noBlocks:true };
  var r = DQ6.waive(u, blocks[0].key, 'A synthetic attempt to waive a blocking finding.', 30);
  return { noBlocks:false, refused:r.ok === false, error:(r.error||'').slice(0,80),
    stillOpen:DQ6.open(u).some(function(f){ return f.key === blocks[0].key; }) };
})())`));

if (waiver.noBlocks) {
  ok(false, 'a blocking finding was available to test the waiver refusal against');
} else {
  ok(waiver.refused === true,
    'a blocking finding cannot be waived',
    waiver.error);
  ok(waiver.stillOpen === true,
    'and remains open after the attempt');
}

/* ---- 5. the waiver path itself is fail-closed ------------------------ */

const hosted = JSON.parse(run(`JSON.stringify((function(){
  var u = (DB.db.users||[]).filter(function(x){ return x.roleId === 'director'; })[0];
  var warns = DQ6.scan(u).filter(function(f){ return f.level !== 'block'; });
  if(!warns.length) return { noWarn:true };
  /* In the hosted system a local waiver must be refused outright. */
  var wasHosted = DQ6.hosted ? DQ6.hosted() : null;
  var r = DQ6.waive(u, warns[0].key, 'Synthetic waiver reason of sufficient length.', 30);
  return { wasHosted: wasHosted, refused: r.ok === false, error:(r.error||'').slice(0,90) };
})())`));

ok(hosted.wasHosted !== null, 'the data-quality scanner reports whether it is hosted');
if (hosted.wasHosted === true) {
  ok(hosted.refused === true,
    'in the hosted system a free-text waiver is refused, not recorded',
    hosted.error);
} else {
  ok(hosted.refused === false,
    'on a single device a waiver is still possible, so the rule is not a blanket refusal',
    hosted.error);
}

console.log(`\n${checks - failed}/${checks} report certification checks passed`);
process.exit(failed ? 1 : 0);
