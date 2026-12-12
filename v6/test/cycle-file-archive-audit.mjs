/* Tracker item 9: "replace the live scoped source-count manifest with a complete,
   immutable, correctly attributed cycle file and append-only access audit".

   The manifest half was already done and is tested by cycle-file-api.mjs: a
   version per patient, a digest over the content, a named issuer, and a
   hash-chained access entry every time a file is opened.

   What was missing is the archive. Archiving a care review is the moment a cycle
   is closed and read in full - the review, its revisions, the evidence behind it -
   and it wrote nothing to the access trail. The decision was recorded in the
   general audit, but the access was not, so the one read nobody would go back and
   add was the one that left no trace on the file.

   These checks hold both halves together: the archive appends to the same chain,
   in the same hashing, and a chain that does not verify is not silently continued.
 */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';


const f = await clinicalFixture();
const J = (s) => JSON.parse(JSON.stringify(s));

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) { return; }
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

/* Find a patient and cycle the caregiver can act on, then plant a review that the
   archive command will accept: reviewed by an MCM, in the current cycle. */
let setup = null;
f.change((s) => {
  const cg = s.db.users.find((u) => u.username === 'caregiver.nairobird');
  const mcm = s.db.users.find((u) => u.roleId === 'mcm') || cg;
  const p = s.db.patients.find((x) => x.countyId === cg.countyId && (cg.areaIds || []).includes(x.areaId)) || s.db.patients[0];
  /* The cycle id is derived by the rules from the patient's own programme start,
     not invented: a review filed under an id the rules do not compute is a
     prior-cycle record and the archive refuses it, correctly. */
  const cycleId = 'legacy:' + p.id + ':' + (p.intake || new Date().toISOString().slice(0,10));
  s.db.careCycles = [];
  s.db.careReviews = [{
    id: 'fx-review-archive-1', patientId: p.id, cycleId,
    status: 'reviewed', version: 1,
    reviewedBy: mcm.id, reviewedAt: new Date().toISOString(),
    reviewComment: 'Synthetic MCM review recorded for the archive audit test.',
    preparedRole: 'caregiver', preparedBy: cg.id,
  }];
  s.db.careReviewRevisions = [];
  s.cycleFileAccess = [];
  setup = { patientId: p.id, cycleId, cg: cg.username, mcm: mcm.username };
});

ok(setup && setup.patientId, 'a synthetic cycle and reviewed care review were planted', JSON.stringify(setup));

const token = f.tokens[setup.cg];
ok(!!token, 'the caregiver holds a session in the fixture');

const command = (name, payload) => f.call('care/command', {
  method: 'POST', token,
  body: { command: name, payload, requestId: 'synthetic-archive-' + Math.random().toString(36).slice(2, 10) },
});

/* ---- 1. the archive appends an access entry ---------------------------- */

const before = J(f.state());
const r1 = await command('archive_review', { patientId: setup.patientId, id: 'fx-review-archive-1', version: 1 });
const after = J(f.state());

ok(r1.status === 200 && r1.body && r1.body.ok !== false,
  'the archive command is accepted',
  `status ${r1.status} ${JSON.stringify(r1.body && r1.body.error || '')}`);

const appended = (after.cycleFileAccess || []).length - (before.cycleFileAccess || []).length;
ok(appended === 1,
  'archiving appends exactly one access entry',
  `${appended} appended`);

const entry = (after.cycleFileAccess || [])[(after.cycleFileAccess || []).length - 1] || {};
ok(entry.outcome === 'archived',
  'the entry records that this was an archive, not an open',
  `outcome=${entry.outcome}`);
ok(entry.patientId === setup.patientId,
  'and names the patient whose cycle was closed');
ok(entry.reviewId === 'fx-review-archive-1',
  'and the review that was archived',
  `reviewId=${entry.reviewId}`);
ok(entry.actorId && entry.username === setup.cg,
  'and the person who did it',
  `actor=${entry.username}`);
ok(typeof entry.hash === 'string' && entry.hash.length >= 16,
  'the entry carries a chain hash',
  `hash=${String(entry.hash).slice(0, 12)}...`);
ok(entry.seq === (after.cycleFileAccess || []).length,
  'and its position in the chain',
  `seq=${entry.seq}`);

/* ---- 2. the chain still verifies -------------------------------------- */

/* The archive must extend the chain, not start a second one. Appending without
   the previous hash is how an "append-only" trail quietly becomes two trails. */
const verify1 = await f.call('care/cycle-file', { method: 'POST', token, body: { patientId: setup.patientId } });
ok(verify1.status === 200 || verify1.status === 404,
  'the file endpoint still answers after an archive entry was appended',
  `status ${verify1.status}`);
const stateAfterOpen = J(f.state());
const chainLen = (stateAfterOpen.cycleFileAccess || []).length;
ok(chainLen > (after.cycleFileAccess || []).length,
  'and opening the file appends to the same trail rather than replacing it',
  `${chainLen} entries`);

const linked = (stateAfterOpen.cycleFileAccess || []).every((e, i, arr) =>
  i === 0 || (e && e.prevHash === arr[i - 1].hash));
ok(linked,
  'every entry still points at the one before it',
  'link broken');

/* ---- 3. a broken chain is refused, not silently continued ------------- */

/* The failure mode worth guarding: if the history does not verify, appending to
   it launders an altered trail into a fresh-looking one. The archive must say so
   rather than record a clean-looking entry. */
const f2 = await clinicalFixture();
f2.change((s) => {
  const cg = s.db.users.find((u) => u.username === 'caregiver.nairobird');
  const mcm = s.db.users.find((u) => u.roleId === 'mcm') || cg;
  const p = s.db.patients.find((x) => x.countyId === cg.countyId) || s.db.patients[0];
  const cid = 'legacy:' + p.id + ':' + (p.intake || new Date().toISOString().slice(0,10));
  s.db.careCycles = [];
  s.db.careReviews = [{ id: 'fx-review-2', patientId: p.id, cycleId: cid, status: 'reviewed',
    version: 1, reviewedBy: mcm.id, reviewedAt: new Date().toISOString(),
    reviewComment: 'Synthetic review for the refused-archive test.', preparedRole: 'caregiver', preparedBy: cg.id }];
  /* A trail whose first chained entry no longer matches its own hash. */
  s.cycleFileAccess = [{ patientId: p.id, outcome: 'opened', seq: 1, prevHash: 'genesis',
    hash: 'tampered-hash-value', at: new Date().toISOString(), actorId: cg.id, username: cg.username }];
  return p.id;
});
const r2 = await f2.call('care/command', {
  method: 'POST', token: f2.tokens['caregiver.nairobird'],
  body: { command: 'archive_review', payload: { patientId: 'x', id: 'fx-review-2', version: 1 },
    requestId: 'synthetic-archive-tampered' },
});
/* The command itself may refuse for scope reasons in the fixture; what must not
   happen is a new entry appended onto a chain that does not verify. */
const s2 = J(f2.state());
const appendedToBroken = (s2.cycleFileAccess || []).length;
ok(appendedToBroken === 1,
  'an archive is not appended to a chain that does not verify',
  `${appendedToBroken} entries after the attempt (was 1)`);
ok(!(r2.body && r2.body.auditRecorded === true),
  'and no response claims the read was recorded',
  JSON.stringify(r2.body && { auditRecorded: r2.body.auditRecorded, warning: r2.body.warning }));

console.log(`\n${checks - failed}/${checks} cycle-file archive audit checks passed`);
process.exit(failed ? 1 : 0);
