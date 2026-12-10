/* ============================================================================
   v6123-malformed-delete-ledger.mjs — a broken guard must refuse, not disarm.

   On the line this ports from, `stateDeleteTombstones()` replaced any
   non-array value with `[]`. A malformed ledger therefore *disappeared*, and the
   delete-replay guard quietly stopped working: a replayed delete could then take
   a row that had been written after it. The guard was written once (PR #142)
   but never carried onto this line, because that branch diverged.

   These checks drive the real handler through the synthetic fixture:
     1. absent ledger  -> first use, a delete works and records a tombstone
     2. valid ledger   -> a replayed delete is refused, a new delete works
     3. malformed      -> 503 before any mutation, and nothing is written
     4. no write id    -> unaffected (the ledger is not consulted at all)
   ============================================================================ */
import assert from 'node:assert/strict';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const f = await clinicalFixture();
const token = f.tokens['caregiver.nairobird'];
const put = body => f.call('state', { method: 'PUT', token, body });

let passed = 0;
const ok = (name, fn) => { fn(); passed += 1; console.log(`  ok  ${name}`); };

const opId = n => `op-${f.state().rev}-0-${String(n).padStart(16, 'a')}`;

console.log('\nMalformed delete ledger: refuse, never silently disarm');

/* ---- 1. absent ledger is first use, not corruption --------------------- */
f.change(s => { delete s.db.stateDeleteTombstones; });
const rev1 = f.state().rev;
const victim = { c: 'careNotes', id: 'synthetic-tombstone-1' };
let r = await put({ patches: [{ ...victim, set: { id: victim.id, patientId: 'long', text: 'Synthetic' } }], baseRev: rev1 });
assert.equal(r.status, 200, JSON.stringify(r.body));
const id1 = opId(1);
r = await put({ patches: [{ c: victim.c, id: victim.id, del: true }], baseRev: f.state().rev, opId: id1 });
ok('a delete on an absent ledger works and records a tombstone', () => {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const led = f.state().db.stateDeleteTombstones;
  assert.ok(Array.isArray(led) && led.length >= 1, 'tombstone was not recorded');
  assert.ok(led.some(t => t.c === victim.c && t.id === victim.id && t.op === id1));
});

/* ---- 2. a replay of that delete is refused ---------------------------- */
r = await put({ patches: [{ c: victim.c, id: victim.id, del: true }], baseRev: f.state().rev, opId: id1 });
ok('replaying the same delete is refused rather than applied', () => {
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate === true || (r.body.results || []).some(x => x.status === 'rejected'), true,
    JSON.stringify(r.body));
});

/* ---- 3. a malformed ledger refuses before any mutation ---------------- */
f.change(s => { s.db.stateDeleteTombstones = { not: 'an array' }; });
const before = JSON.stringify(f.state().db.careNotes || []);
const bad = await put({
  patches: [{ c: 'careNotes', id: 'synthetic-tombstone-2', del: true }],
  baseRev: f.state().rev,
  opId: opId(2),
});
ok('a malformed ledger answers 503 with a typed code', () => {
  assert.equal(bad.status, 503, JSON.stringify(bad.body));
  assert.equal(bad.body.code, 'state_delete_tombstones_invalid');
  assert.match(bad.body.error, /No changes were applied/);
});
ok('and the malformed value is left exactly as it was, not replaced', () => {
  assert.deepEqual(f.state().db.stateDeleteTombstones, { not: 'an array' });
  assert.equal(JSON.stringify(f.state().db.careNotes || []), before, 'the batch mutated data before refusing');
});

/* ---- 3b. a mixed batch must not apply its edit and then refuse -------- */
const mixed = await put({
  patches: [
    { c: 'careNotes', id: 'synthetic-mixed-edit', set: { id: 'synthetic-mixed-edit', patientId: 'long', text: 'Mixed' } },
    { c: 'careNotes', id: 'synthetic-tombstone-3', del: true },
  ],
  baseRev: f.state().rev,
  opId: opId(3),
});
ok('a mixed batch is refused whole, not half-applied', () => {
  assert.equal(mixed.status, 503, JSON.stringify(mixed.body));
  const now = JSON.stringify(f.state().db.careNotes || []);
  assert.equal(now, before, 'an earlier patch in the refused batch was applied');
});

/* ---- 4. an ordinary write is unaffected ------------------------------- */
const plain = await put({
  patches: [{ c: 'careNotes', id: 'synthetic-plain-1', set: { id: 'synthetic-plain-1', patientId: 'long', text: 'Plain' } }],
  baseRev: f.state().rev,
});
ok('an ordinary write still works while the ledger is malformed', () => {
  assert.equal(plain.status, 200, JSON.stringify(plain.body));
});

/* ---- 4b. a delete with no write identifier is unaffected -------------- */
const legacy = await put({
  patches: [{ c: 'careNotes', id: 'synthetic-legacy-1', set: { id: 'synthetic-legacy-1', patientId: 'long', text: 'Legacy' } }],
  baseRev: f.state().rev,
});
assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
const legacyDel = await put({
  patches: [{ c: 'careNotes', id: 'synthetic-legacy-1', del: true }],
  baseRev: f.state().rev,
});
ok('a legacy delete without an identifier is not blocked by the ledger', () => {
  assert.equal(legacyDel.status, 200, JSON.stringify(legacyDel.body));
});

/* ---- 5. an over-capacity ledger is malformed, not trimmed ------------- */
f.change(s => { s.db.stateDeleteTombstones = new Array(5001).fill({ c: 'careNotes', id: 'x', op: 'op-1-0-aaaaaaaaaaaaaaaa', actor: 'a', at: new Date().toISOString() }); });
const huge = await put({ patches: [{ c: 'careNotes', id: 'synthetic-tombstone-4', del: true }], baseRev: f.state().rev, opId: opId(5) });
ok('a ledger beyond its capacity refuses rather than silently trimming', () => {
  assert.equal(huge.status, 503, JSON.stringify(huge.body));
  assert.equal(huge.body.code, 'state_delete_tombstones_invalid');
});

console.log(`\nmalformed delete ledger: ${passed} checks passed\n`);
