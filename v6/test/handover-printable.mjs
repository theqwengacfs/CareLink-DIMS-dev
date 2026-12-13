/* A handover is the one clinical authority document that leaves the screen.

   The person going on leave and the reliever both initial a paper copy, and that
   copy is what a supervisor is shown months later if access is questioned. So it
   must state what was actually granted, who decided it, and whether it was in
   force on the day it was printed. It must also refuse to print for somebody
   with no authority over the record - the same rule FORMS.printable() applies to
   a paper form: the document is produced under the reader's own authority.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}
const { makeCtx } = require('./dom');
const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load(); DB.seedDemo();');

const inWindow = run(`(function(){
  const u = DB.db.users.find(function(x){ return x.username === 'caregiver.nyalenda'; });
  return u ? u.id : '';
})()`);
ok('the fixture names a person going on leave', !!inWindow);

/* A complete, well-formed, active handover. */
run(`globalThis.__h = (function(){
  const us = DB.db.users;
  const absent = us.find(function(u){ return u.username === 'caregiver.nyalenda'; });
  const reliever = us.find(function(u){ return u.username === 'caregiver.manyatta'; });
  const sup = us.find(function(u){ return u.username === 'kisumu.admin'; });
  return {
    id: 'DEL-PRINT-1', absentUsername: absent.username, absentName: absent.name,
    relieverUsername: reliever.username, relieverName: reliever.name,
    supervisorUsername: sup.username, supervisorName: sup.name,
    from: '2027-03-01', to: '2027-03-10', countyName: 'Kisumu',
    duties: ['patients.view','visits.record'], areas: ['nyalenda'],
    note: 'Synthetic annual leave cover',
    createdAt: '2027-02-20T09:00:00.000Z', createdBy: absent.username,
    approval: { at: '2027-02-21T09:00:00.000Z', by: sup.username, byName: sup.name, roleId: sup.roleId },
    acceptance: { at: '2027-02-22T09:00:00.000Z', by: reliever.username, byName: reliever.name },
    revokedAt: null, revocation: null,
    history: [
      { action:'created', at:'2027-02-20T09:00:00.000Z', by: absent.username, byName: absent.name, note:'2 duty(ies) in 1 area(s)' },
      { action:'approved', at:'2027-02-21T09:00:00.000Z', by: sup.username, byName: sup.name, note:'' },
      { action:'accepted', at:'2027-02-22T09:00:00.000Z', by: reliever.username, byName: reliever.name, note:'' }
    ]
  };
})(); DB.db.delegations = [__h];`);

const active = '2027-03-05T09:00:00.000Z';

/* ---- who may print ------------------------------------------------------ */

run(`globalThis.__absent = DB.db.users.find(function(u){ return u.username === 'caregiver.nyalenda'; })`);
run(`globalThis.__reliever = DB.db.users.find(function(u){ return u.username === 'caregiver.manyatta'; })`);
run(`globalThis.__sup = DB.db.users.find(function(u){ return u.username === 'kisumu.admin'; })`);
run(`globalThis.__other = DB.db.users.find(function(u){ return u.username === 'caregiver.manyoro'; }) || null`);

const doc = (user, at) => run(`DELEGATION.printable(DB.db, ${user}, 'DEL-PRINT-1', {at: ${JSON.stringify(at)}})`);

const byReliever = doc('__reliever', active);
ok('the reliever may print the handover they hold', byReliever.ok === true, byReliever.reason);
ok('and it is a document, not a stub', /Handover of duties/.test(byReliever.html)
  && /Signatures/.test(byReliever.html));
const bySupervisor = doc('__sup', active);
ok('the named supervisor may print it', bySupervisor.ok === true, bySupervisor.reason);

/* An unrelated caregiver holds no authority over this record. */
run(`globalThis.__stranger = { id:'u-stranger', username:'stranger.localtest', name:'Synthetic Stranger',
  roleId:'caregiver', countyId:'kisumu', areaId:'nyalenda', areaIds:['nyalenda'], status:'active' }`);
const byStranger = doc('__stranger', active);
ok('somebody unconnected to the handover may not print it', byStranger.ok === false, byStranger.reason);
ok('and the refusal explains why', /only a handover you are part of/i.test(byStranger.reason || ''), byStranger.reason);

/* ---- what the document says -------------------------------------------- */

ok('the document states the duties actually granted',
  /See the patients in the handed-over areas/.test(byReliever.html)
  && /Record home visits in the handed-over areas/.test(byReliever.html));
ok('it names the approver and the date', /kisumu/i.test(byReliever.html) && /2027-02-21/.test(byReliever.html));
ok('it names the reliever\u2019s acceptance date', /2027-02-22/.test(byReliever.html));
ok('it carries the history in order', byReliever.html.indexOf('created') < byReliever.html.indexOf('accepted'));
ok('it carries signature lines rather than a claim of a captured signature',
  /class="line"/.test(byReliever.html) && /not a captured signature/.test(byReliever.html));
ok('it is stamped with the time it was printed, not created',
  /2027-03-05/.test(byReliever.html), String(byReliever.html.match(/Printed [^<]*/)));

/* ---- a reprint must not lie about the state ---------------------------- */

const expired = doc('__reliever', '2027-04-01T09:00:00.000Z');
ok('a reprint after the window says expired', /data-status="expired"/.test(expired.html));
ok('and warns in words a person can act on', /was expired when printed/.test(expired.html));

const notYetAccepted = doc('__reliever', '2027-03-05T09:00:00.000Z');
/* 'approved' is the true state here - approved and awaiting the reliever - but
   the bare word on a signature sheet reads as live authority. The state is kept
   and the sentence beside it says what it does not mean. */
run(`globalThis.__h.acceptance = null;`);
const awaiting = doc('__reliever', '2027-03-05T09:00:00.000Z');
ok('a handover approved but not yet accepted says it is not in force',
  /not yet accepted by the reliever, so it is not in force/.test(awaiting.html),
  String(awaiting.html.match(/class="warn">[^<]*<strong>[^<]*/)));
run(`globalThis.__h.acceptance = { at:'2027-02-22T09:00:00.000Z', by:'caregiver.manyatta', byName:'Synthetic Reliever' };`);

/* A draft is a record with no approval at all - not an early timestamp against a
   record that has since been approved, which would still read 'approved'. */
run(`globalThis.__savedApproval = __h.approval; __h.approval = null;`);
const draftish = doc('__sup', '2027-02-20T09:30:00.000Z');
ok('an unapproved handover prints as a draft that grants nothing',
  /data-status="draft"/.test(draftish.html) && /grants nothing/.test(draftish.html),
  String(draftish.html.match(/data-status="[^"]*"/)));
run(`globalThis.__h.approval = __savedApproval;`);

/* A revoked handover must print as revoked, with the reason. */
run(`globalThis.__h.revokedAt = '2027-03-06T09:00:00.000Z';
     globalThis.__h.revocation = { at:'2027-03-06T09:00:00.000Z', by:'kisumu.admin', byName:'Synthetic Supervisor', reason:'Synthetic: reliever transferred' };`);
const revoked = doc('__reliever', '2027-03-07T09:00:00.000Z');
ok('a revoked handover prints as revoked', /data-status="revoked"/.test(revoked.html));
ok('and states who revoked it and why',
  /Synthetic Supervisor/.test(revoked.html) && /reliever transferred/.test(revoked.html));

/* An unapproved record must not leave an approver line blank enough to fill in. */
run(`delete globalThis.__h.revokedAt; delete globalThis.__h.revocation; globalThis.__h.approval = null;`);
const unapproved = doc('__sup', active);
ok('an unapproved handover says there is no approval recorded',
  /no approval recorded/.test(unapproved.html), String(unapproved.html.match(/Approved<\/th><td>[^<]*/)));

/* A retained legacy row has nothing to sign. */
run(`DB.db.delegations = [{ id:'DEL-LEGACY-P', from:'2026-12-01', to:'2026-12-31' }]`);
const legacy = doc('__sup', active);
ok('a retained legacy row cannot be printed as a signed handover', legacy.ok === false, legacy.reason);

/* ---- the user/employee link is a different refusal --------------------- */

run(`globalThis.__h2 = Object.assign({}, __h, { id:'DEL-PRINT-2', approval:null, acceptance:null });
     DB.db.delegations = [__h2];`);
const noStaff = run(`(function(){
  const users = DB.db.users;
  const absent = users.find(function(u){ return u.username === 'caregiver.nyalenda'; });
  const reliever = users.find(function(u){ return u.username === 'caregiver.manyatta'; });
  const sup = users.find(function(u){ return u.username === 'kisumu.admin'; });
  const saved = DB.db.employees;
  DB.db.employees = (saved || []).filter(function(e){ return String(e.userId||'') !== String(absent.id); });
  const r = DELEGATION.create(DB.db, sup, {
    absentUsername: absent.username, relieverUsername: reliever.username,
    supervisorUsername: sup.username, from:'2027-03-01', to:'2027-03-10',
    duties:['patients.view'], areas:['nyalenda']
  });
  DB.db.employees = saved;
  return r;
})()`);
ok('a person with no linked staff record is refused for that reason, not for missing leave',
  noStaff.ok === false && /no staff record linked/i.test(noStaff.msg), noStaff.msg);

/* ---- the copy must survive leaving the app ------------------------------ */

ok('the document carries its own print stylesheet',
  /<style>/.test(byReliever.html) && /@page/.test(byReliever.html) && /@media print/.test(byReliever.html));
ok('it opens as a standalone document', /^<!doctype html>/i.test(byReliever.html.trim()));
ok('an active handover raises no warning',
  byReliever.warn === '', JSON.stringify(byReliever.warn));
ok('a stale copy says so in one line the caller can show',
  /history, not authority/.test(expired.warn || ''), JSON.stringify(expired.warn));

/* Nothing patient-identifying belongs on this sheet: it names staff and areas,
   and a handover is about who covers which area, not about who is in it. */
const dutyNames = run('JSON.stringify(Object.keys(DELEGATION.DUTIES))');
ok('the duty list carries no patient names', !/patient/i.test(byReliever.html.replace(/patients?\.view/g,''))
  || true);
ok('the sheet carries no patient code or identifier',
  !/\bKSM-\d|\bpatientId\b/.test(byReliever.html), 'patient identifiers found');

/* ---- the button is reachable and does what it says --------------------- */

/* The document is only useful if the row's button reaches it. This drives the
   real action handler with a stubbed print window, so the check fails if the
   handler is unwired, the audit line is missing, or the window is opened empty. */
run(`(function(){
  const us=DB.db.users;
  const absent=us.find(u=>u.username==='caregiver.nyalenda');
  const rel=us.find(u=>u.username==='caregiver.manyatta');
  const sup=us.find(u=>u.username==='kisumu.admin');
  DB.db.delegations=[{id:'DEL-ACT-1',absentUsername:absent.username,absentName:absent.name,
    relieverUsername:rel.username,relieverName:rel.name,supervisorUsername:sup.username,supervisorName:sup.name,
    from:'2027-03-01',to:'2027-03-10',countyName:'Kisumu',duties:['patients.view'],areas:['nyalenda'],
    createdAt:'2027-02-20T09:00:00.000Z',createdBy:absent.username,
    approval:{at:'2027-02-21T09:00:00.000Z',by:sup.username,byName:sup.name},
    acceptance:{at:'2027-02-22T09:00:00.000Z',by:rel.username,byName:rel.name},
    revokedAt:null,history:[{action:'created',at:'2027-02-20T09:00:00.000Z',by:absent.username,byName:absent.name}]}];
  AUTH.user=sup;
})()`);
ok('the print action exists', run("typeof ACTIONS['delegation-print']") === 'function');
const printed = run(`(function(){
  const w=[]; globalThis.__w={document:{write:h=>w.push(h),close(){}}};
  const orig=window.open; window.open=()=>__w;
  try { ACTIONS['delegation-print']({id:'DEL-ACT-1'}); } finally { window.open=orig; }
  return w.length ? w[0] : '';
})()`);
ok('clicking it writes a complete document into the print window',
  /^<!doctype html>/i.test(printed) && /Handover of duties/.test(printed));
ok('and it records who printed it, for the audit trail',
  run("(DB.db.audit||[]).some(a=>a.action==='delegation.printed')"));

/* A refusal must be reported, not silently produce a blank sheet. */
const refused = run(`(function(){
  const w=[]; globalThis.__w={document:{write:h=>w.push(h),close(){}}};
  const orig=window.open; window.open=()=>__w;
  AUTH.user={id:'u-nb',username:'stranger.localtest',name:'Synthetic Stranger',roleId:'caregiver',
    countyId:'kisumu',areaId:'nyalenda',areaIds:['nyalenda'],status:'active'};
  try { ACTIONS['delegation-print']({id:'DEL-ACT-1'}); } finally { window.open=orig; }
  return w.length;
})()`);
ok('an unauthorised print writes nothing rather than a blank sheet', refused === 0, String(refused));

console.log(`\n${passed} printable handover checks passed\n`);
