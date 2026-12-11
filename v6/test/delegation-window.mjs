/* A handover grants access for a window, and the window must close on time.

   Delegation is the only thing that widens patient visibility beyond a person's
   own role, so its boundaries are an authorization boundary. The window was
   compared against the UTC date: a delegation ending 31 January stayed active
   until 03:00 EAT on 1 February, and the same defect opened the start a day
   early. Three hours of patient access at every handover is not a rounding
   error in a system holding clinical records.

   These checks pin the whole lifecycle in Kenyan civil time — draft, awaiting
   the reliever, not yet started, active, expired, revoked — because only
   'active' may grant anything. */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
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

/* EAT is UTC+3 with no daylight saving, so these instants are unambiguous.
   Each pair is the same Nairobi wall-clock moment and the UTC instant. */
const WINDOW = {
  from: '2026-01-20',
  to: '2026-01-31',
  base: {
    id: 'd1', relieverUsername: 'reliever', absentUsername: 'absent',
    /* The window has to be part of the record, or `d > rec.to` compares against
       undefined and every instant reads as inside the window. */
    from: '2026-01-20', to: '2026-01-31',
    areas: ['nyalenda'], duties: ['patients.view'],
    approval: { at: '2026-01-19T00:00:00Z' }, acceptance: { at: '2026-01-19T00:00:00Z' },
    revokedAt: null,
  },
};
const record = (over = {}) => run(`globalThis.__rec = Object.assign(${JSON.stringify(WINDOW.base)}, ${JSON.stringify(over)}), __rec`);
const stateAt = (iso) => run(`DELEGATION.status(__rec, ${JSON.stringify(iso)})`);

/* ---- the window, in Nairobi civil time ---------------------------------- */

record();
const boundaries = [
  ['EAT 19 Jan 12:00 — the day before it starts', '2026-01-19T09:00:00.000Z', 'approved'],
  ['EAT 20 Jan 00:00 — the first minute of the window', '2026-01-19T21:00:00.000Z', 'active'],
  ['EAT 20 Jan 09:00 — a normal working morning', '2026-01-20T06:00:00.000Z', 'active'],
  ['EAT 31 Jan 23:59 — the last minute of the window', '2026-01-31T20:59:00.000Z', 'active'],
  ['EAT 1 Feb 00:00 — the minute after it ends', '2026-01-31T21:00:00.000Z', 'expired'],
  ['EAT 1 Feb 01:00 — the hour the old code still allowed', '2026-01-31T22:00:00.000Z', 'expired'],
  ['EAT 1 Feb 03:30 — the UTC rollover the old code waited for', '2026-02-01T00:30:00.000Z', 'expired'],
];
for (const [label, iso, expected] of boundaries) {
  const got = stateAt(iso);
  ok(got === expected, `${label} is ${expected}`, `got ${got}`);
}

/* ---- only 'active' may be treated as granting access -------------------- */

const inactive = [
  ['a draft with no approval', { approval: null, acceptance: null }],
  ['an approved delegation the reliever has not accepted', { acceptance: null }],
  ['a revoked delegation', { revokedAt: '2026-01-22T09:00:00.000Z' }],
];
for (const [label, over] of inactive) {
  record(over);
  const s = stateAt('2026-01-25T09:00:00.000Z');
  ok(s !== 'active', `${label} is not active`, `got ${s}`);
}

/* A revoked delegation must stop immediately, not at the end of the window —
   including on a day that would otherwise be inside it. */
record({ revokedAt: '2026-01-25T09:00:00.000Z' });
ok(stateAt('2026-01-25T09:00:00.000Z') === 'revoked', 'revocation takes effect at the moment it is recorded');
ok(stateAt('2026-01-26T09:00:00.000Z') === 'revoked', 'and stays revoked for the rest of the window');

/* ---- the guard that makes the boundary matter --------------------------- */

record();
run(`globalThis.__reliever = DB.db.users.filter(function(u){
    return u.status === 'active' && RBAC.has(u, 'patient.list');
  })[0]`);
ok(!!run('__reliever'), 'a reliever holding patient.list exists to test with');

/* patientInScope() is the function RBAC.patientVisible() consults, so its
   answer at each instant is the authorization answer. */
run(`globalThis.__patient = DB.db.patients.filter(function(p){ return p.areaId === 'nyalenda'; })[0]`);
const hasNyalenda = run(`!!__patient`);
if (!hasNyalenda) {
  ok(false, 'a patient exists in the delegated area', 'the baseline area name has changed');
} else {
  /* The seeded workspace already carries delegations, and grantFor() returns
     the FIRST active one, so a leftover record granting this area would answer
     for the record under test. Clear them for the duration of this check: the
     question here is this window's boundary, not the seed data's. */
  run('globalThis.__savedDelegations = (DB.db.delegations || []).slice(); DB.db.delegations = []');
  run(`globalThis.__d = {
      id:'d-live', relieverUsername:__reliever.username, absentUsername:'absent',
      from:${JSON.stringify(WINDOW.from)}, to:${JSON.stringify(WINDOW.to)},
      areas:[__patient.areaId], duties:['patients.view'],
      approval:{at:'2026-01-19T00:00:00Z'}, acceptance:{at:'2026-01-19T00:00:00Z'}, revokedAt:null };
    (DB.db.delegations = DB.db.delegations || []).push(__d);`);
  const inScope = (iso) => run(`DELEGATION.patientInScope(DB.db, __reliever, __patient, ${JSON.stringify(iso)})`);
  ok(inScope('2026-01-25T09:00:00.000Z') === true, 'the patient is in scope during the window');
  ok(inScope('2026-01-31T20:59:00.000Z') === true, 'and in the last minute of it');
  ok(inScope('2026-01-31T22:00:00.000Z') === false,
    'and out of scope one EAT hour after it ends — the three hours the UTC date allowed');
  ok(inScope('2026-01-19T19:00:00.000Z') === false,
    'and out of scope the EAT night before it starts — the same defect at the other end');
  run('DB.db.delegations = __savedDelegations');
}

console.log(`\n${checks - failed}/${checks} delegation window checks passed`);
process.exit(failed ? 1 : 0);
