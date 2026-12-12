/* The audit screen has to say which rows the server wrote and which were
   reported by a browser session. This drives the real renderHistory with a
   synthetic trail: one attested row, one self-reported row that names somebody
   else, one legacy row with no origin, and a duplicate copy of the self-reported
   row as it arrived before stamping. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
const { run } = makeCtx();

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};
const countOf = (haystack, needle) => haystack.split(needle).length - 1;

run('DB.load();DB.seedDemo();');
const chiefId = run("DB.db.users.find(u=>u.roleId==='chief').id");
const caregiverId = run("DB.db.users.find(u=>u.roleId==='caregiver').id");
const stamp = '2026-11-23T09:00:00.000Z';

/* Build the rows through the real appender so their hash chain is genuine, then
   mark them the way the hosted server marks them: one attested, one reported by
   a session that named somebody else, one left as it was written before rows
   carried an origin - plus a second copy of the reported row as the browser
   held it before the server stamped it. */
run('DB.db.audit = [];');
run(`AUTH.user = DB.db.users.find(u=>u.id===${JSON.stringify(chiefId)});`);
run(`AUDIT.append({actor:'chief.admin', action:'device.enrolled', entity:'device', entityId:'dev-1', detail:'Server wrote this row.'});`);
run(`AUDIT.append({actor:'chief.admin', action:'support.issued', entity:'patient', entityId:'p-1', detail:'Claimed by the caregiver.'});`);
run(`AUDIT.append({actor:'system', action:'system.demo_loaded', entity:'system', entityId:'demo', detail:'Legacy row with no origin.'});`);
run(`Object.assign(DB.db.audit[0], {source:'server', attestedAt:${JSON.stringify(stamp)}});
     Object.assign(DB.db.audit[1], {source:'client', submittedBy:${JSON.stringify(caregiverId)}, submittedRole:'caregiver', submittedAt:${JSON.stringify(stamp)}});
     delete DB.db.audit[2].source; delete DB.db.audit[2].submittedBy; delete DB.db.audit[2].submittedRole;
     const dup = JSON.parse(JSON.stringify(DB.db.audit[1])); delete dup.source; delete dup.submittedBy; delete dup.submittedRole; delete dup.submittedAt;
     DB.db.audit.push(dup);`);
const page = run(`AUTH.user = DB.db.users.find(u=>u.roleId==='chief'); renderHistory(AUTH.user)`);
/* The untouched copy existed only to prove the screen shows one event once; it
   is removed before the chain check, because a second copy at a later position
   is genuinely out of chain order. */
run('DB.db.audit = DB.db.audit.slice(0,3);');

ok('the page still says the trail is append-only', /Append-only and hash-chained/.test(page));
ok('and now says whose claim an actor name is', /reporter's claim, not the server's finding/.test(page), page.slice(0, 240));
ok('a server-written row is labelled as recorded by the server', countOf(page, 'Recorded by the server') === 1,
  String(countOf(page, 'Recorded by the server')));
ok('a browser-written row names the session that submitted it and is marked self-reported',
  countOf(page, 'self-reported</span>') === 1 &&
  page.includes(run(`esc(userName(${JSON.stringify(caregiverId)}).replace(/^Demo - /,''))`)),
  String(countOf(page, 'self-reported</span>')));
ok('a row that names another person says the reporter named them',
  countOf(page, 'named by the reporter') === 1, String(countOf(page, 'named by the reporter')));
ok('a row with no origin is not guessed at', /origin not recorded/.test(page));
ok('the duplicate copy of one event is shown once, not twice', countOf(page, 'Claimed by the caregiver.') === 1,
  String(countOf(page, 'Claimed by the caregiver.')));
ok('a non-person actor is not described as misattributed', countOf(page, 'named by the reporter') === 1);
ok('the foot counts what the reader is looking at',
  /1 recorded by the server · 1 self-reported by the session that submitted them · 1 without an origin/.test(page),
  (page.match(/\d+ entries[^<]*/) || [''])[0]);

/* ---- local rows carry their own origin -------------------------------- */
run(`AUTH.user = DB.db.users.find(u=>u.id===${JSON.stringify(caregiverId)});`);
const appended = run(`AUDIT.append({actor:AUTH.user.id, action:'visit.recorded', entity:'patient', entityId:'p-1', detail:'Local row.'})`);
ok('a row appended by this browser records the session that wrote it',
  appended.source === 'client' && appended.submittedBy === run('AUTH.user.id') && appended.submittedRole === 'caregiver',
  JSON.stringify({ source: appended.source, submittedBy: appended.submittedBy, submittedRole: appended.submittedRole }));
ok('the signed-in person is not described as naming somebody else',
  appended.actor === appended.submittedBy);
const before = run('DB.db.audit.length');
run('AUTH.user = null;');
const anonymous = run(`AUDIT.append({actor:'system', action:'system.self_test', entity:'system', entityId:'t', detail:'No session.'})`);
ok('a row written with no session falls back to the actor it records, not to a person',
  anonymous.source === 'client' && anonymous.submittedBy === 'system', anonymous.submittedBy);
ok('and the trail stays verifiable with the added fields', run('AUDIT.verify().ok') === true,
  JSON.stringify(run('AUDIT.verify()')));
ok('nothing was dropped by appending', run('DB.db.audit.length') === before + 1);

console.log(`audit-attribution-ui: ${passed} checks passed`);
