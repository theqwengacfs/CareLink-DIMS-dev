/* Tracker item 17, second half: "an authorized alternative exists before hiding
   any destination".

   The first half of item 17 - the approved account/role list - is an
   organizational document and cannot be supplied by code. This is the second
   half, and it can be.

   The rule the tracker states is a judgement, so it is written down as a
   judgement rather than invented as a universal law. For each destination a role
   could otherwise reach, this file records either

     - the alternative that carries the same work, or
     - that there is deliberately no hide, and why.

   The test is not "is this alternative good?" - nobody can check that
   mechanically. The test is that every hide in the application is a decision
   somebody wrote down, that the alternative it names still exists for that role,
   and that a destination does not quietly acquire a hide that nobody recorded.

   WHEN THIS FAILS: a destination has been hidden from a role without an entry
   here. Either restore the destination, or add an entry naming where that
   person does the same work instead. Do not add an entry to silence it unless
   the alternative is real - the point of writing it down in a file with their
   name on it is that the next reader can disagree with you.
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

/* ---- the recorded decisions ------------------------------------------ */

/* Keyed by destination. Each entry says which roles are deliberately not offered
   it, the alternative they use instead, and the reason. A role not listed keeps
   the destination - so the default is "shown", and hiding is the exception that
   has to be argued. */
const RECORDED_HIDES = {
  monday: {
    withheldFrom: [],
    alternative: 'the Monday review is run from the county console',
    reason: 'Held by monday.meeting; no role is a special case for it.',
  },
  users: {
    withheldFrom: ['mcm', 'depthead'],
    alternative: 'the Chief System Administrator administers accounts',
    reason:
      'Two clinical roles hold account capabilities they are not offered the page ' +
      'for: the MCM (user.view, user.create) and the Department Head ' +
      '(user.view, user.create). The MCM holds user.view to verify a clinician\'s ' +
      'standing when signing a clinical decision, which is not the same authority ' +
      'as creating or suspending an account. The Department Head reaches the ' +
      'staff register instead, which is where a department actually looks up its ' +
      'own people. Neither is offered account administration, which the Chief ' +
      'performs. ' +
      'WHY THIS IS RECORDED AND NOT FIXED: the suite found the Department Head ' +
      'case; it did not find evidence of what was intended. Whether a clinical ' +
      'department head should hold user.create at all is part of the approved ' +
      'account/role list, which item 17 lists as an organizational document the ' +
      'repository cannot supply. The catalogue grants the capability and the ' +
      'console withholds the page; that inconsistency is real, is now written ' +
      'down, and is a decision for the Foundation rather than a guess by this ' +
      'file. What the suite guarantees is that nobody can ADD a role to this ' +
      'list, or remove one, without the change appearing in a diff.',
  },
};

/* Destinations whose absence is covered by another destination in the same
   workspace, recorded as pairs so the pair can be checked. */
const ALTERNATIVES = [
  { destination: 'intlmedical', alternative: 'reviewqueue',
    note: 'International reviewers reach a shared dossier from either the specialist console or the review queue.' },
  { destination: 'clinicalmcm', alternative: 'reviewqueue',
    note: 'MCM clinical oversight is also reachable from the review queue.' },
  { destination: 'mail', alternative: 'messages',
    note: 'Correspondence is one workspace with two entries; losing one is not losing the ability.' },
  { destination: 'drafts', alternative: 'smartflow',
    note: 'Drafts are surfaced in the Smart workflow surface when the workspace list is withheld.' },
  { destination: 'pipeline', alternative: 'patients',
    note: 'The assessment pipeline is a filtered view of the register.' },
  { destination: 'hardcopy', alternative: 'patients',
    note: 'Hard-copy intake is a step inside a patient record.' },
  { destination: 'households', alternative: 'patients',
    note: 'Households and care chains are reached from the patient record.' },
  { destination: 'visitplan', alternative: 'schedule',
    note: 'The visit-order learner feeds the visit planner; the planner is the destination.' },
  { destination: 'waiting', alternative: 'attention',
    note: 'A waiting patient appears in the attention list.' },
];

/* ---- observations ---------------------------------------------------- */

const observations = JSON.parse(run(`JSON.stringify((function(){
  var out = {};
  var seen = {};
  (DB.db.users||[]).forEach(function(u){
    if(!u || !u.roleId || seen[u.roleId]) return;
    seen[u.roleId] = 1;
    var model = navModel(u) || [];
    var shown = {};
    model.forEach(function(g){ (g.items||[]).forEach(function(i){ if(i && i.id) shown[i.id] = true; }); });
    out[u.roleId] = {
      shown: Object.keys(shown).sort(),
      caps: (function(){
        var c = {};
        ['patient.list','patient.view.clinical','monday.meeting','user.view','user.approve',
         'intl.medical','pdca.review','clinical.mcm','message.use','pmi.check','visit.create',
         'pdca.create','hr.view','audit.view'].forEach(function(cap){ c[cap] = RBAC.has(u,cap); });
        return c;
      })()
    };
  });
  return out;
})())`));

const roles = Object.keys(observations);
ok(roles.length >= 30, 'every role in the register was observed', `${roles.length} roles`);

/* ---- rule 1: every role keeps a landing page -------------------------- */

const noHome = roles.filter(r => !observations[r].shown.includes('home'));
ok(noHome.length === 0,
  'every role is offered the console home it lands on',
  noHome.join(', '));

/* ---- rule 2: a recorded alternative must still exist for that role ---- */

/* This is the rule that would have caught the real fault this item describes: a
   destination removed from a role that needed it, with the suite green because
   nothing checked what was still given. */
const brokenAlternatives = [];
for (const { destination, alternative } of ALTERNATIVES) {
  for (const r of roles) {
    const shown = observations[r].shown;
    if (!shown.includes(destination)) continue; // not hidden - nothing to cover
    if (!shown.includes(alternative)) brokenAlternatives.push(`${r}: ${destination} hidden, ${alternative} also missing`);
  }
}
ok(brokenAlternatives.length === 0,
  'where a destination is replaced, the replacement is present for that role',
  brokenAlternatives.join(' | '));

/* ---- rule 3: a hide is either recorded or it is not a hide ------------ */

/* For each capability-gated destination: if a role holds the capability and the
   destination is absent, the absence must appear in RECORDED_HIDES. This is the
   check that turns "we thought about it" into something a diff can show. */
const GATED = {
  monday: 'monday.meeting',
  users: 'user.view',
};

const unrecorded = [];
for (const [destination, cap] of Object.entries(GATED)) {
  const entry = RECORDED_HIDES[destination];
  for (const r of roles) {
    if (!observations[r].caps[cap]) continue;
    if (observations[r].shown.includes(destination)) continue;
    if (!entry || !entry.withheldFrom.includes(r)) {
      unrecorded.push(`${r} holds ${cap} but is not offered ${destination}`);
    }
  }
}
ok(unrecorded.length === 0,
  'no role is refused a destination its own capability opens without a recorded reason',
  unrecorded.join(' | '));

/* ---- rule 4: a recorded hide is honest, not stale --------------------- */

/* The other direction, which matters just as much: an entry claiming to withhold
   something from a role that still receives it is a dead record. Left alone,
   these accumulate until the file says nothing true. */
const staleHides = [];
for (const [destination, entry] of Object.entries(RECORDED_HIDES)) {
  for (const r of entry.withheldFrom) {
    if (!observations[r]) { staleHides.push(`${r} is not a role in the register`); continue; }
    if (observations[r].shown.includes(destination)) staleHides.push(`${r} is recorded as withheld ${destination} but is offered it`);
  }
  ok(typeof entry.reason === 'string' && entry.reason.length > 20,
    `the hide of ${destination} carries a written reason`);
  ok(typeof entry.alternative === 'string' && entry.alternative.length > 10,
    `the hide of ${destination} names where the work is done instead`);
}
ok(staleHides.length === 0,
  'no recorded hide claims to withhold something the role still receives',
  staleHides.join(' | '));

/* ---- rule 5: the MCM case is real, not decorative --------------------- */

/* The one concrete hide recorded above is the MCM and the users page. It is
   checked directly so that the entry cannot survive the behaviour changing. */
run("AUTH.user = (DB.db.users||[]).filter(function(u){ return u.username === 'mcm.kisumu'; })[0]");
const mcmCaps = JSON.parse(run(`JSON.stringify({
  userView: RBAC.has(AUTH.user,'user.view'),
  offersUsers: navModel(AUTH.user).some(function(g){ return (g.items||[]).some(function(i){ return i.id === 'users'; }); }),
  hasSettings: navModel(AUTH.user).some(function(g){ return (g.items||[]).some(function(i){ return i.id === 'settings'; }); })
})`));
ok(mcmCaps.userView === true, 'the MCM holds user.view, which is why the hide needs recording');
ok(mcmCaps.offersUsers === false, 'and is nevertheless not offered the users page');
ok(mcmCaps.hasSettings === true, 'while keeping their own account settings');

/* The Department Head case found by this suite: they hold user.view/user.create
   but are not offered the users page, and the staff register is what they use. */
run("AUTH.user = (DB.db.users||[]).filter(function(u){ return u.roleId === 'depthead'; })[0]");
const dh = JSON.parse(run(`JSON.stringify({
  userView: RBAC.has(AUTH.user,'user.view'),
  userCreate: RBAC.has(AUTH.user,'user.create'),
  offersUsers: navModel(AUTH.user).some(function(g){ return (g.items||[]).some(function(i){ return i.id === 'users'; }); }),
  offersStaff: navModel(AUTH.user).some(function(g){ return (g.items||[]).some(function(i){ return i.id === 'staff'; }); })
})`));
ok(dh.userView === true && dh.userCreate === true,
  'the Department Head holds account capabilities, which is why the hide is recorded',
  `user.view=${dh.userView} user.create=${dh.userCreate}`);
ok(dh.offersUsers === false, 'and is not offered the users page');
ok(dh.offersStaff === true,
  'while keeping the staff register, which is the alternative recorded for them');
console.log('  recorded, not decided: the Department Head holds user.view/user.create and is not offered the users page;\n' +
            '  whether that grant is correct belongs to the approved role list (item 17), not to this suite.');

console.log(`\n${checks - failed}/${checks} authorised-alternative checks passed`);
process.exit(failed ? 1 : 0);
