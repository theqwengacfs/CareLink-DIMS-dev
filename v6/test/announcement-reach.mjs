/* A notice is only sent if the people it names can read it.

   Selecting the Nyalenda ministry area and publishing produced this:

     Notice entered. Current audience: 2 · One ministry area · Nyalenda.

   Two people. The register has four accounts that the area rule selects: the
   coordinator, the MCM, the caregiver who holds **all 286** of Nyalenda's
   patients, and the deputy medical lead. The caregiver and the deputy are
   unconfirmed seats, and `resolve()` leaves unconfirmed seats out on purpose - a
   notice must not be addressed to an account nobody can sign into yet. That is
   the right rule. The fault was the silence around it: the author was shown a
   count with no hint that the rule had found anyone else, so a notice about a
   clinic day in Nyalenda read as sent while the person who would have brought
   the patients was not on the list at all.

   This is not one area's bad luck. Of 93 accounts in this register, 57 are
   unconfirmed, and every caregiver in it is among them: "One role · caregiver"
   names 10 people and reaches 2.

   The tests below hold the two halves together - the rule must still exclude
   seats that cannot sign in, and the author must be told how many, and which
   kind, were named and left out.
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

const asDirector = `AUTH.user = (DB.db.users||[]).filter(function(u){
  return u && u.username === 'director'; })[0]`;

/* ---- the two sets the notice has to reconcile -------------------------- */

const shapes = run(`(function(){
  var out = [];
  var cases = [
    { key:'area', label:'Nyalenda ministry area', audience:{ audience:'area', areaId:'nyalenda' } },
    { key:'role', label:'every caregiver',        audience:{ audience:'role', roleId:'caregiver' } },
    { key:'county', label:'Kisumu county office', audience:{ audience:'county', countyId:'kisumu' } },
    { key:'everyone', label:'everyone',           audience:{ audience:'everyone' } }
  ];
  cases.forEach(function(c){
    var named = ANNOUNCEMENTS.addressed(DB.db, c.audience);
    var reached = ANNOUNCEMENTS.resolve(DB.db, c.audience);
    out.push({ key:c.key, label:c.label,
      named:named.length, usable:named.filter(function(r){ return r.usable; }).length,
      reached:reached.length,
      why:named.filter(function(r){ return !r.usable; }).map(function(r){ return r.why; })
    });
  });
  return out;
})()`);

for (const s of shapes) {
  /* Addressed and resolve must describe the same world: the reachable half of
     what is named is exactly what resolve returns. If these ever drift, one of
     the two is lying about the audience. */
  ok(s.usable === s.reached,
    `${s.label}: the reachable part of the named audience is what the send will reach`,
    `named ${s.named}, usable ${s.usable}, resolve ${s.reached}`);
}

const area = shapes.find((s) => s.key === 'area');
ok(area.named > area.reached,
  'the Nyalenda area rule names more accounts than it can reach',
  `named ${area.named}, reached ${area.reached}`);
ok(area.named - area.reached >= 2,
  'and the difference is not a rounding error', `${area.named - area.reached}`);

const role = shapes.find((s) => s.key === 'role');
ok(role.named > role.reached * 2,
  'the caregiver role names more than twice as many as it reaches',
  `named ${role.named}, reached ${role.reached}`);

/* ---- the exclusion reason must be the real one ------------------------- */

/* Every unreachable account must say why, and the reason must be one the
   interface can explain. An account excluded for an unexplained reason would be
   worse than one excluded visibly. */
const reasons = run(`(function(){
  var named = ANNOUNCEMENTS.addressed(DB.db, { audience:'role', roleId:'caregiver' });
  return named.filter(function(r){ return !r.usable; }).map(function(r){ return r.why; });
})()`);
ok(reasons.every((r) => ['unconfirmed','inactive'].includes(r)),
  'every exclusion carries a stated reason', JSON.stringify([...new Set(reasons)]));
ok(reasons.includes('unconfirmed'),
  'and an unconfirmed seat is excluded for being unconfirmed, not for being inactive');

/* An inactive seat must be distinguished from an unconfirmed one, because the
   remedy is different: one needs a confirmation, the other needs re-activation. */
const inactive = run(`(function(){
  var u = (DB.db.users||[]).filter(function(x){ return x && x.roleId==='caregiver' && !x.unconfirmed; })[0];
  if(!u) return { skip:true };
  u.status = 'inactive';
  var named = ANNOUNCEMENTS.addressed(DB.db, { audience:'role', roleId:'caregiver' });
  var row = named.filter(function(r){ return r.user.id === u.id; })[0];
  u.status = 'active';
  return { why: row && row.why };
})()`);
if (!inactive.skip) {
  ok(inactive.why === 'inactive',
    'an inactive account is reported as inactive rather than unconfirmed', String(inactive.why));
}

/* ---- the author must be told ------------------------------------------ */

run(asDirector);
const published = run(`(function(){
  DB.db.announcements = [];
  var r = ANNOUNCEMENTS.publish(DB.db, AUTH.user,
    { title:'Nyalenda clinic day', body:'Bring the under-fives to the clinic.', audience:'area', areaId:'nyalenda' });
  return { ok:r.ok, msg:r.msg || '', rec:r.rec ? {
    reached:r.rec.resolvedCount, named:r.rec.namedCount,
    excluded:r.rec.excludedCount, note:r.rec.exclusionNote, why:r.rec.excludedWhy } : null };
})()`);

ok(published.ok, 'the notice publishes', published.msg);
ok(published.rec && published.rec.named > published.rec.reached,
  'the published record keeps the number the rule named, not only the number it reached',
  published.rec ? `${published.rec.reached} of ${published.rec.named}` : 'no record');
ok(published.rec && published.rec.excluded === published.rec.named - published.rec.reached,
  'and the excluded count is recorded as its own field',
  published.rec ? JSON.stringify(published.rec.excluded) : 'no record');

ok(published.rec && /cannot sign in yet/.test(published.rec.note),
  'the author is told that part of the audience cannot sign in yet',
  published.rec && published.rec.note);
ok(published.rec && /\d+ of the \d+ accounts/.test(published.rec.note),
  'and the note states both numbers rather than a vague apology',
  published.rec && published.rec.note);
ok(published.rec && /not yet confirmed/.test(published.rec.note),
  'naming the reason in words a person can act on',
  published.rec && published.rec.note);
ok(published.rec && !/undefined|NaN|\[object/.test(published.rec.note),
  'with no placeholder text leaking into it',
  published.rec && published.rec.note);

/* ---- and when everybody named can be reached, nothing is said ---------- */

/* A warning that always fires is a warning nobody reads. */
const clean = run(`(function(){
  DB.db.announcements = [];
  var all = (DB.db.users||[]).filter(function(u){ return u && u.username; });
  /* a named-people audience that resolves to exactly those people */
  var ids = all.filter(function(u){ return !u.unconfirmed && u.status === 'active'; })
              .slice(0, 3).map(function(u){ return u.id; });
  var r = ANNOUNCEMENTS.publish(DB.db, AUTH.user,
    { title:'Three people', body:'Body', audience:'people', userIds:ids });
  return { ok:r.ok, rec:r.rec ? { reached:r.rec.resolvedCount, named:r.rec.namedCount,
           note:r.rec.exclusionNote } : null, ids:ids.length };
})()`);
ok(clean.ok, 'a named-people notice with every account usable publishes', JSON.stringify(clean));
if (clean.ok) {
  ok(clean.rec.named === clean.rec.reached,
    'every named person is reachable', `${clean.rec.reached} of ${clean.rec.named}`);
  ok(clean.rec.note === '',
    'and nothing is said about exclusion, because there is none', JSON.stringify(clean.rec.note));
}

/* ---- an audience of nobody reachable says so -------------------------- */

/* Publishing to a rule that finds only unconfirmed seats used to be refused
   with "includes nobody", which was untrue and hid the real state. */
const nobody = run(`(function(){
  DB.db.announcements = [];
  var u = (DB.db.users||[]).filter(function(x){ return x && x.roleId==='cg.unused'; })[0];
  /* a role every holder of which is unconfirmed */
  var roleId = null;
  var byRole = {};
  (DB.db.users||[]).forEach(function(x){
    if(!x || !x.roleId) return;
    byRole[x.roleId] = byRole[x.roleId] || { named:0, usable:0 };
    byRole[x.roleId].named += 1;
    if(!x.unconfirmed && x.status === 'active' && x.active !== false) byRole[x.roleId].usable += 1;
  });
  Object.keys(byRole).forEach(function(k){ if(!roleId && byRole[k].named > 0 && byRole[k].usable === 0) roleId = k; });
  if(!roleId) return { skip:true };
  var r = ANNOUNCEMENTS.publish(DB.db, AUTH.user,
    { title:'Nobody', body:'Body', audience:'role', roleId:roleId });
  return { skip:false, ok:r.ok, msg:String(r.msg || ''), roleId:roleId, published:(DB.db.announcements||[]).length };
})()`);

if (!nobody.skip) {
  ok(nobody.ok === false, 'a role with no usable holder publishes nothing', JSON.stringify(nobody));
  ok(/none of them can sign in yet/.test(nobody.msg),
    'and is told that its holders exist but cannot sign in, instead of "includes nobody"',
    nobody.msg);
  ok(nobody.published === 0, 'with no record left behind', String(nobody.published));
}

/* ---- the reach figure has not been inflated to compensate ------------- */

/* The fix must not be achieved by counting unconfirmed seats as reached. That
   would make the number look right and put the notice in a mailbox nobody opens. */
const notInflated = run(`(function(){
  var named = ANNOUNCEMENTS.addressed(DB.db, { audience:'role', roleId:'caregiver' });
  var reached = ANNOUNCEMENTS.resolve(DB.db, { audience:'role', roleId:'caregiver' });
  var reachedIds = reached.map(function(u){ return u.id; });
  var blockedReached = named.filter(function(r){ return !r.usable && reachedIds.indexOf(r.user.id) >= 0; });
  return { blockedButReached: blockedReached.length, reached:reached.length };
})()`);
ok(notInflated.blockedButReached === 0,
  'an account that cannot sign in is never counted as reached',
  `${notInflated.blockedButReached} of ${notInflated.reached}`);

console.log(`\n${checks - failed}/${checks} announcement reach checks passed`);
process.exit(failed ? 1 : 0);
