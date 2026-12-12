/* Who a notice reaches, who may send it, and who may answer it.

   Announcements are the app's one way of telling people something they must
   know — including safeguarding and urgent notices that require an
   acknowledgement. The audience model is a set of *rules* resolved against the
   register at read time ("one county office", "one role", "one ministry area"),
   not a stored list of recipients, so the two things that can go wrong are
   opposite: a notice reaching somebody it was not addressed to, and a notice
   silently failing to reach somebody it was.

   None of this was asserted anywhere. These checks pin the boundary in both
   directions, plus the audit evidence that a person was told. */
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

const { makeCtx } = require('./dom.js');
const { run } = makeCtx();
run('DB.load(false)');

const user = (name) =>
  `DB.db.users.find(function(u){return u.username===${JSON.stringify(name)};})`;

/* A county administrator is the interesting author: senior enough to publish,
   not global, so every cross-county route must close. */
run(`globalThis.__author=${user('kisumu.admin')}`);
run(`globalThis.__outsider=${user('homabay.admin')}`);
ok(run('!!__author && !!__outsider'), 'the two county administrators exist');
ok(run('isGlobal(__author)') === false,
  'the Kisumu administrator is not a global author — otherwise the boundary below is untestable');

const publish = (aud) => run(`(function(){
    var o = ANNOUNCEMENTS.publish(DB.db, __author, Object.assign({title:'T',body:'B'}, ${JSON.stringify(aud)}));
    return JSON.stringify({ok:o.ok, msg:o.msg, reached:o.rec?o.rec.resolvedCount:null, id:o.rec?o.rec.id:null});
  })()`);
const parsed = (s) => JSON.parse(s);

/* ---- what an author may address ---------------------------------------- */

const own = parsed(publish({ audience: 'county', countyId: 'kisumu' }));
ok(own.ok === true && own.reached > 0, 'a county administrator may address their own county',
  JSON.stringify(own));

for (const [label, aud] of [
  ['another county office', { audience: 'county', countyId: 'homabay' }],
  ['everybody', { audience: 'everyone' }],
  ['a role', { audience: 'role', roleId: 'caregiver' }],
  ['a department', { audience: 'department', departmentId: 'medical' }],
  ['a ministry area', { audience: 'area', areaId: 'nyalenda' }],
  ['named people', { audience: 'people', userIds: ['homabay.admin'] }],
  ['an invalid audience', { audience: '__no_such_audience__' }],
]) {
  const r = parsed(publish(aud));
  ok(r.ok === false, `a county administrator may not address ${label}`, JSON.stringify(r));
}

/* An audience that resolves to nobody must not create a record: a notice that
   reached no one but is stored as sent is a false statement in the log. */
const empty = parsed(publish({ audience: 'county', countyId: 'homabay' }));
ok(empty.id === null, 'a refused notice creates no record', JSON.stringify(empty));

/* ---- what a person may see and answer ---------------------------------- */

const notice = own.id;
ok(!!notice, 'the own-county notice exists to test against');

const insiders = run(`ANNOUNCEMENTS.resolve(DB.db, DB.db.announcements.find(function(a){return a.id===${JSON.stringify(notice)};}).audience).length`);
ok(insiders > 0, 'the notice resolves to an audience', `${insiders} people`);

const visibleToOutsider = run(`ANNOUNCEMENTS.visibleTo(DB.db, __outsider).filter(function(a){return a.id===${JSON.stringify(notice)};}).length`);
ok(visibleToOutsider === 0, 'a notice does not appear to somebody outside its audience');

const ack = parsed(run(`JSON.stringify(ANNOUNCEMENTS.acknowledge(DB.db, __outsider, ${JSON.stringify(notice)}))`));
ok(ack.ok === false, 'an outsider cannot acknowledge a notice addressed elsewhere', JSON.stringify(ack));

const seen = run(`ANNOUNCEMENTS.markSeen(DB.db, __outsider, ${JSON.stringify(notice)})`);
ok(seen === false, 'an outsider cannot mark it seen');

const receipts = run(`JSON.stringify(Object.keys((DB.db.announcements.find(function(a){return a.id===${JSON.stringify(notice)};})||{}).acknowledged||{}))`);
ok(receipts === '[]', 'and no receipt is recorded for them', receipts);

/* An insider must be able to answer, or the notice is a dead end. */
run(`globalThis.__insider=(DB.db.users.filter(function(u){
    return u.status==='active' && u.id!==__author.id &&
      ANNOUNCEMENTS.resolve(DB.db, DB.db.announcements.find(function(a){return a.id===${JSON.stringify(notice)};}).audience)
        .some(function(x){return x.id===u.id;});
  })[0])`);
ok(!!run('__insider'), 'the audience contains a second person to test with');
const inAck = parsed(run(`JSON.stringify(ANNOUNCEMENTS.acknowledge(DB.db, __insider, ${JSON.stringify(notice)}))`));
ok(inAck.ok === true, 'a person inside the audience can acknowledge', JSON.stringify(inAck));

/* A second acknowledgement cannot move the date — it is evidence of the first
   time the person read it. */
const first = run(`DB.db.announcements.find(function(a){return a.id===${JSON.stringify(notice)};}).acknowledged[__insider.id]`);
run(`ANNOUNCEMENTS.acknowledge(DB.db, __insider, ${JSON.stringify(notice)}, '2099-01-01T00:00:00.000Z')`);
const second = run(`DB.db.announcements.find(function(a){return a.id===${JSON.stringify(notice)};}).acknowledged[__insider.id]`);
ok(first === second, 'acknowledging twice does not move the recorded date', `${first} then ${second}`);

/* ---- the audit must be able to show a person was told ------------------ */

{
  const src = fs.readFileSync(path.join(here, '..', 'src', 'app.js'), 'utf8');
  const start = src.indexOf("'notice-open':");
  ok(start > 0, 'the notice reader exists');
  const body = src.slice(start, src.indexOf("'notice-ack':", start));
  ok(/ANNOUNCEMENTS\.markSeen/.test(body), 'opening a notice still marks it seen');
  ok(/'notice\.opened'/.test(body),
    'opening a notice writes an audit entry — the receipt and the audit must agree');
  ok(/if\(seen\)/.test(body),
    'the audit entry is written only when the receipt was actually recorded');
}

console.log(`\n${checks - failed}/${checks} announcement audience checks passed`);
process.exit(failed ? 1 : 0);
