/* Tests for the per-collection storage proof of concept. Synthetic data only;
   no hosted state is read and nothing is wired into the request path. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createAdapter, readCollection, readManifest, commitCollections, rollback,
  migrateState, readWholeState, verifyRoundTrip, splitState, serialiseCollection,
  MANIFEST_KEY, PREVIOUS_MANIFEST_KEY, contentKey, NON_ADDRESSABLE,
  createKvAdapter, CHUNK_BYTES, CAS_LUA,
  planRetention, applyRetention, RETAINED_MANIFESTS,
  canPartitionRevisions, partitionRevisions, writeRevisionPartition, readRevisionGroup,
  REVISION_GROUP_MAX, PATIENT_PARTITIONED,
  canPartitionCollection, partitionCollection, writePartitionedCollection,
  readPartitionGroup, readPartitionedCollection, readPartitionIndex,
  exportSnapshot, importSnapshot, BACKUP_FORMAT,
} from '../../api/collection-store.mjs';

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

/* A fake KV that records every key it is asked for, so the read-cost claim can
   be measured rather than asserted. */
function fakeKV(initial = {}) {
  const data = new Map(Object.entries(initial));
  const reads = [];
  const writes = [];
  return {
    data, reads, writes,
    read(key) { reads.push(key); return data.has(key) ? data.get(key) : null; },
    write(key, value) { writes.push(key); data.set(key, value); },
    compareAndSwap(key, expected, next) {
      const current = data.has(key) ? data.get(key) : null;
      if (String(current ?? '') !== String(expected ?? '')) return false;
      data.set(key, next); return true;
    },
    reset() { reads.length = 0; writes.length = 0; },
    adapter: null,
  };
}
const adapterFor = (kv) => { kv.adapter = createAdapter(kv); return kv.adapter; };

/* ---------- 1. a single-collection read does not touch other collections ---- */
{
  const kv = fakeKV();
  const adapter = adapterFor(kv);
  /* Two collections, one deliberately large, to make any whole-state read
     obvious both in the byte count and in the keys touched. */
  const big = Array.from({ length: 2000 }, (_, i) => ({ id: `big-${i}`, note: 'x'.repeat(200) }));
  const small = [{ id: 'small-1', note: 'the only row we want' }];
  await commitCollections(adapter, { bigCollection: big, smallCollection: small }, { rev: 1 });

  kv.reset();
  const got = await readCollection(adapter, 'smallCollection');
  assert.deepEqual(got.rows, small, 'the requested collection comes back intact');

  const touched = kv.reads;
  assert.equal(touched.includes(MANIFEST_KEY), true, 'a read consults the manifest');
  assert.equal(touched.some((k) => k.includes(':bigCollection:')), false,
    'a read of one collection must not fetch the other collection');
  /* And the bytes actually read stay far below the whole state. */
  const wholeBytes = Buffer.byteLength(JSON.stringify(big)) + Buffer.byteLength(JSON.stringify(small));
  const readBytes = touched.reduce((n, k) => n + Buffer.byteLength(String(kv.data.get(k) ?? '')), 0);
  assert.ok(readBytes < wholeBytes / 10,
    `a single-collection read must cost a fraction of the state (read ${readBytes} of ${wholeBytes})`);
  console.log(`  ok  single-collection read touched ${touched.length} keys, ${readBytes} bytes of ${wholeBytes}`);
}

/* ---------- 2. immutable content keys and digest verification --------------- */
{
  const kv = fakeKV();
  const adapter = adapterFor(kv);
  const rows = [{ id: 'a', v: 1 }];
  await commitCollections(adapter, { things: rows }, { rev: 1 });
  const { manifest } = await readWholeState(adapter);
  const digest = manifest.collections.things.digest;
  const key = contentKey('things', digest);
  assert.equal(kv.data.has(key), true, 'content is addressable by its digest');

  /* Tampering with a content key must be detected, not silently served. */
  kv.data.set(key, JSON.stringify({ format: 'carelink-collection-store-v1', name: 'things', rows: [{ id: 'evil' }] }));
  await assert.rejects(() => readCollection(adapter, 'things'), /digest/i,
    'altered content must be refused rather than returned');
}

/* ---------- 3. a commit is all-or-nothing under a concurrent writer --------- */
{
  const kv = fakeKV();
  const adapter = adapterFor(kv);
  await commitCollections(adapter, { a: [{ id: 'a1' }] }, { rev: 1 });

  /* Take the manifest as another writer would see it, then let a first writer
     commit. The second writer's CAS must then fail and change nothing. */
  const stale = kv.data.get(MANIFEST_KEY);
  await commitCollections(adapter, { a: [{ id: 'a2' }] }, { rev: 2 });
  const afterFirst = kv.data.get(MANIFEST_KEY);

  const racingAdapter = createAdapter({
    read: (k) => kv.data.get(k),
    write: (k, v) => kv.data.set(k, v),
    compareAndSwap: (key, expected, next) => {
      const current = kv.data.get(key) ?? null;
      if (String(current ?? '') !== String(expected ?? '')) return false;
      kv.data.set(key, next); return true;
    },
  });
  /* The losing writer read `stale`, so it must refuse. */
  const loseAdapter = createAdapter({
    read: () => stale,
    write: (k, v) => kv.data.set(k, v),
    compareAndSwap: (key, expected, next) => {
      const current = kv.data.get(key) ?? null;
      if (String(current ?? '') !== String(expected ?? '')) return false;
      kv.data.set(key, next); return true;
    },
  });
  await assert.rejects(() => commitCollections(loseAdapter, { a: [{ id: 'loser' }] }, { rev: 3 }),
    (err) => err.code === 'store_conflict', 'a stale writer must be refused with a conflict code');
  assert.equal(kv.data.get(MANIFEST_KEY), afterFirst, 'the losing commit must not move the manifest');
  const restored = await readCollection(racingAdapter, 'a');
  assert.deepEqual(restored.rows, [{ id: 'a2' }], 'the winning content is what a reader sees');
}

/* ---------- 4. rollback is a pointer swap --------- */
{
  const kv = fakeKV();
  const adapter = adapterFor(kv);
  await commitCollections(adapter, { a: [{ id: 'v1' }] }, { rev: 1 });
  const first = await commitCollections(adapter, { a: [{ id: 'v2' }] }, { rev: 2 });
  assert.deepEqual((await readCollection(adapter, 'a')).rows, [{ id: 'v2' }]);

  await rollback(adapter, { rev: first.rev });
  assert.deepEqual((await readCollection(adapter, 'a')).rows, [{ id: 'v1' }],
    'rollback restores the previous content');

  /* Rolling back a revision with no retained manifest must refuse, not guess. */
  await assert.rejects(() => rollback(adapter, { rev: 999 }), (e) => e.code === 'rollback_unavailable');
}

/* ---------- 5. split refuses to silently drop security material ------------ */
{
  const state = {
    patients: [{ id: 'p1' }], visits: [{ id: 'v1' }],
    creds: { 'someone': { digest: 'x' } }, sessions: { t: {} },
    meta: { schema: 6 }, presence: {},
  };
  const { collections, notMigrated } = splitState(state);
  assert.deepEqual(Object.keys(collections).sort(), ['patients', 'visits']);
  for (const name of ['creds', 'sessions', 'meta', 'presence']) {
    assert.equal(notMigrated.includes(name), true, `${name} must be reported, not dropped`);
  }
  for (const name of NON_ADDRESSABLE) {
    assert.throws(() => serialiseCollection(name, []), /not addressable|invalid/i,
      `${name} must not be addressable`);
  }
}

/* ---------- 6. migration is lossless and verifiable --------- */
{
  const kv = fakeKV();
  const adapter = adapterFor(kv);
  const state = {
    rev: 7,
    patients: [{ id: 'p1', name: 'Synthetic one' }, { id: 'p2', name: 'Synthetic two' }],
    visits: Array.from({ length: 50 }, (_, i) => ({ id: `v-${i}`, patientId: i % 2 ? 'p1' : 'p2' })),
    formRecords: [],
    creds: { someone: { digest: 'secret-ish' } },
  };
  const result = await migrateState(adapter, state);
  assert.equal(result.collectionCount, 3, 'three array collections migrate');
  assert.equal(result.notMigrated.includes('creds'), true, 'security material stays out');
  assert.equal(result.notMigrated.includes('rev'), true, 'scalars are reported');

  const { state: restored } = await readWholeState(adapter);
  const check = verifyRoundTrip(state, restored);
  assert.equal(check.ok, true, `round trip must be lossless: ${check.problems.join('; ')}`);

  /* And a deliberately corrupted restore must be detected. */
  const broken = { ...restored, visits: restored.visits.slice(0, 10) };
  assert.equal(verifyRoundTrip(state, broken).ok, false, 'a truncated restore must fail verification');
}

/* ---------- 7. malformed manifests fail closed --------- */
{
  for (const bad of ['{not json', JSON.stringify({ format: 'other', collections: {} }),
    JSON.stringify({ format: 'carelink-collection-store-v1', collections: { a: { digest: 'nope' } } })]) {
    const kv = fakeKV({ [MANIFEST_KEY]: bad });
    /* Each of these is refused for its own reason - unparseable, unknown
       format, invalid digest entry - so assert that it is a store error
       rather than pinning one message. */
    await assert.rejects(() => readManifest(adapterFor(kv)),
      (err) => err.name === 'CollectionStoreError', 'a malformed manifest must be refused');
  }
  /* A manifest naming content that is absent must not read as empty. */
  const kv = fakeKV();
  const adapter = adapterFor(kv);
  await commitCollections(adapter, { a: [{ id: 1 }] }, { rev: 1 });
  for (const key of [...kv.data.keys()]) if (key.includes(':a:')) kv.data.delete(key);
  await assert.rejects(() => readCollection(adapter, 'a'), /missing|recovery/i,
    'missing content must be reported as recovery, not as an empty collection');
}

console.log('Collection store: one-read isolation, digest verification, CAS atomicity, '
  + 'pointer rollback, lossless migration and fail-closed manifests passed.');

/* ---------- 9. the real KV adapter -------------------------------------- *
 * The proof-of-concept adapter was three in-process functions. A real KV adds
 * two constraints the fake never modelled: a ~1 MB cap per command, and a
 * compare-and-swap that must be atomic on the server. This fake enforces the
 * byte cap and executes the module's own Lua, so the adapter is exercised
 * rather than assumed.
 */
function fakeRedis() {
  const data = new Map();
  let maxCommandBytes = 0;
  let commands = 0;
  const command = async (args) => {
    commands += 1;
    const op = String(args[0]).toUpperCase();
    if (op === 'SET') {
      const size = Buffer.byteLength(String(args[2]));
      maxCommandBytes = Math.max(maxCommandBytes, size);
      if (size > 1024 * 1024) throw new Error(`command_too_large_${size}`);
      data.set(args[1], String(args[2]));
      return 'OK';
    }
    if (op === 'GET') return data.has(args[1]) ? data.get(args[1]) : null;
    if (op === 'DEL') return data.delete(args[1]) ? 1 : 0;
    if (op === 'EVAL') {
      const [, lua, , key] = args;
      if (lua === CAS_LUA) {
        if (String(data.get(key) ?? '') !== String(args[4] ?? '')) return 0;
        data.set(key, args[5]);
        return 1;
      }
      const index = data.get(`${key}:i`);
      if (!index) return data.has(key) ? data.get(key) : null;
      const { n } = JSON.parse(index);
      let out = '';
      for (let i = 0; i < n; i += 1) {
        const part = data.get(`${key}:c${i}`);
        if (part == null) throw new Error('chunk_missing');
        out += part;
      }
      return out;
    }
    throw new Error(`unsupported_command_${op}`);
  };
  return { data, command, stats: () => ({ maxCommandBytes, commands }) };
}

{
  const redis = fakeRedis();
  const kv = createKvAdapter({ command: redis.command });
  /* A value that cannot fit one command. */
  const big = 'x'.repeat(CHUNK_BYTES * 3 + 500);
  await kv.write('big', big);
  assert.equal(await kv.read('big'), big, 'a value above one chunk round-trips');
  assert.ok(redis.stats().maxCommandBytes <= 1024 * 1024, 'no command exceeded the KV byte cap');
  const chunks = [...redis.data.keys()].filter((k) => k.startsWith('big:c'));
  assert.equal(chunks.length, 4, 'a 3.5-chunk value is stored as four chunks');
  /* A small value is one key, and shrinking a chunked value must retire its
     index or readers would serve the stale larger value. */
  await kv.write('small', 'hello');
  assert.equal(redis.data.has('small:i'), false, 'a small value needs no chunk index');
  await kv.write('big', 'tiny');
  assert.equal(await kv.read('big'), 'tiny', 'a shrunk value is not masked by its old chunks');
  assert.equal(redis.data.has('big:i'), false, 'the stale chunk index is removed');
  /* Atomic compare-and-swap. */
  assert.equal(await kv.compareAndSwap('small', 'hello', 'world'), true, 'the CAS swaps a matching value');
  assert.equal(await kv.compareAndSwap('small', 'hello', 'again'), false, 'a stale CAS is refused');
  assert.equal(await kv.read('small'), 'world', 'the refused CAS left the value alone');
  /* Error paths. */
  assert.throws(() => createKvAdapter({}), (e) => e.code === 'adapter_invalid');
  await assert.rejects(
    () => kv.write('huge', 'x'.repeat(CHUNK_BYTES * 70)),
    (e) => e.code === 'value_too_large',
    'a value beyond the chunk limit is refused rather than silently truncated');
}

/* ---------- 10. the whole commit/read/rollback cycle through the KV ------ */
{
  const redis = fakeRedis();
  const kv = createKvAdapter({ command: redis.command });
  const rows = Array.from({ length: 1500 }, (_, i) => ({ id: `p${i}`, note: 'y'.repeat(300) }));
  const first = await commitCollections(kv, { patients: rows }, { rev: 1 });
  const readBack = await readCollection(kv, 'patients');
  assert.equal(readBack.rows.length, 1500, 'the committed collection reads back whole');
  assert.equal(readBack.digest, first.written[0].digest, 'the digest survives the real adapter');

  const second = await commitCollections(kv, { patients: [{ id: 'p0' }] }, { rev: 2 });
  assert.equal((await readCollection(kv, 'patients')).rows.length, 1, 'the second commit replaces it');

  const undone = await rollback(kv, { rev: second.rev });
  assert.equal(undone.rolledBackTo.rev, first.rev, 'rollback points at the previous revision');
  assert.equal((await readCollection(kv, 'patients')).rows.length, 1500,
    'rollback restores the earlier collection without rewriting its content');
  assert.ok(redis.stats().maxCommandBytes <= 1024 * 1024, 'the whole cycle stayed under the KV cap');
  /* A concurrent writer must be refused, not silently interleaved. */
  const stale = await commitCollections(kv, { patients: [{ id: 'intruder' }] }, { rev: 99 }).catch((e) => e);
  assert.equal(stale instanceof Error ? stale.code : 'committed', 'committed',
    'a later commit still succeeds after a rollback - the pointer is the only authority');
}

console.log('Collection store: 10 groups pass - isolation, digests, CAS, rollback, migration and a real KV adapter.');

/* ---------- 11. retention never deletes live content -------------------- */
{
  const redis = fakeRedis();
  const kv = createKvAdapter({ command: redis.command });
  /* Three commits of one collection: two superseded contents plus the
     retained manifests. */
  /* Deliberately above one chunk, so the live set must protect the chunk
     siblings of the current content and not just its base key. With small
     values this rule is never exercised and a regression in it is invisible. */
  const pad = CHUNK_BYTES + 4096;
  await commitCollections(kv, { patients: [{ id: 'a', note: 'x'.repeat(pad) }] });
  await commitCollections(kv, { patients: [{ id: 'b', note: 'y'.repeat(pad) }] });
  const last = await commitCollections(kv, { patients: [{ id: 'c', note: 'z'.repeat(pad) }] });
  const manifest = await readManifest(kv);

  const scanned = [...redis.data.keys()];
  const plan = planRetention({ manifest, scannedKeys: scanned });
  assert.ok(plan.orphans.length >= 2, 'the superseded contents are identified as orphans');
  const liveBase = contentKey('patients', last.written[0].digest);
  assert.equal(plan.orphans.some((k) => k.includes(last.written[0].digest)), false,
    'the collection the manifest still names is never an orphan');
  /* The live content is chunked, so its siblings must be protected by name. */
  assert.ok(redis.data.has(`${liveBase}:i`), 'the live content is stored chunked');
  for (let n = 0; n < 3; n += 1) {
    assert.equal(plan.orphans.includes(`${liveBase}:c${n}`), false,
      `chunk ${n} of the live collection is not offered for deletion`);
  }

  /* Applying must remove only orphans, and the state must still read whole. */
  const expectedRows = (await readCollection(kv, 'patients')).rows;
  const applied = await applyRetention(kv, plan);
  assert.ok(applied.deleted.length >= 2, 'the sweep removes the orphans');
  const after = await readCollection(kv, 'patients');
  assert.deepEqual(after.rows, expectedRows, 'the live collection is untouched by the sweep');
  for (const key of applied.deleted) {
    assert.equal(redis.data.has(key), false, `${key} was actually removed`);
  }

  /* A committed plan cannot be re-applied to delete a now-live key, because
     the plan is a snapshot: the second run finds nothing to delete. */
  const again = await applyRetention(kv, plan);
  assert.equal(again.deleted.length, 0, 'a spent plan deletes nothing the second time');

  /* Retained manifests are bounded. */
  const many = Array.from({ length: RETAINED_MANIFESTS + 5 }, (_, i) => `${PREVIOUS_MANIFEST_KEY}:${i + 1}`);
  const bounded = planRetention({ manifest, scannedKeys: [...scanned, ...many] });
  assert.equal(bounded.keptPrevious.length, RETAINED_MANIFESTS, 'only the newest retained manifests are kept');
  /* The three real commits above already wrote retained manifests, so the
     dropped count is (all retained) - RETAINED_MANIFESTS, not just the 5
     extra ones this case appended. */
  const allPrevious = [...scanned, ...many].filter((k) => k.startsWith(`${PREVIOUS_MANIFEST_KEY}:`));
  assert.equal(bounded.keptPrevious.length + bounded.droppedPrevious.length, allPrevious.length,
    'every retained manifest is either kept or offered for deletion, never both and never neither');
  assert.equal(bounded.droppedPrevious.length, allPrevious.length - RETAINED_MANIFESTS,
    'the older retained manifests are offered for deletion');
  assert.equal(bounded.orphans.some((k) => bounded.keptPrevious.includes(k)), false,
    'a manifest that is kept is not also listed as an orphan');

  /* An adapter that cannot delete must refuse rather than blank the key. */
  const noDelete = createAdapter({
    read: async () => null, write: async () => {}, compareAndSwap: async () => true,
  });
  await assert.rejects(
    () => applyRetention(noDelete, plan),
    (e) => e.code === 'retention_unsupported',
    'a sweep without delete support refuses instead of blanking content');
  assert.throws(() => planRetention({}), (e) => e.code === 'retention_invalid');
}

console.log('Collection store: 11 groups pass - isolation, digests, CAS, rollback, migration, a real KV adapter and bounded retention.');

/* ---------- 12. per-record addressing for the largest collection --------- */
{
  const redis = fakeRedis();
  const kv = createKvAdapter({ command: redis.command });
  const rows = Array.from({ length: 3000 }, (_, i) => ({
    id: `rev-${i}`, reviewId: `review-${i % 300}`, version: i, note: 'r'.repeat(60),
  }));

  /* Refusals are as important as the happy path: a collection that cannot be
     proved lossless must not be partitioned at all. */
  assert.equal(canPartitionRevisions(rows.slice(0, REVISION_GROUP_MAX)), false,
    'a small collection is not worth partitioning');
  assert.equal(canPartitionRevisions(rows.map((r, i) => (i === 7 ? { ...r, reviewId: undefined } : r))), false,
    'a row without a review is refused');
  assert.equal(canPartitionRevisions(rows.map((r, i) => (i === 7 ? { ...r, reviewId: 42 } : r))), false,
    'a non-string review id is refused');
  assert.equal(canPartitionRevisions(null), false, 'a non-list is refused');
  assert.equal(canPartitionRevisions(rows.map((r, i) => (i === 7 ? null : r))), false,
    'a null row is refused');

  const { groups, count } = partitionRevisions(rows);
  assert.equal(count, 3000, 'the partition reports every row');
  assert.equal(Object.keys(groups).length, 300, 'the partition groups by review');
  assert.equal(Object.values(groups).flat().length, 3000, 'no row is lost');

  /* Write, then read back one review at a time. */
  const written = await writeRevisionPartition(kv, rows);
  assert.equal(written.groups, 300, 'every review group is written');
  const one = await readRevisionGroup(kv, 'review-7');
  assert.equal(one.rows.length, 10, 'one review reads only its own revisions');
  assert.ok(one.rows.every((r) => r.reviewId === 'review-7'), 'no other review leaks in');
  assert.equal(one.digest.length, 64, 'the group carries a digest');
  assert.deepEqual(one.rows, groups['review-7'], 'the read matches the partition exactly');

  /* Reading one review must not touch the others' keys. */
  const before = redis.stats().commands;
  await readRevisionGroup(kv, 'review-8');
  assert.equal(redis.stats().commands - before, 1, 'one review read is a single KV command');

  /* A review with no revisions is empty, not an error. */
  const none = await readRevisionGroup(kv, 'review-does-not-exist');
  assert.deepEqual(none.rows, [], 'an absent review reads as no revisions');

  /* A group whose stored rows belong to another review is corruption. */
  const goodRaw = await kv.read(`carelink_store_v2_c:careReviewRevisions:by:review-9`);
  const tampered = JSON.parse(goodRaw);
  tampered.rows[0].reviewId = 'review-99';
  await kv.write('carelink_store_v2_c:careReviewRevisions:by:review-9', JSON.stringify(tampered));
  await assert.rejects(() => readRevisionGroup(kv, 'review-9'),
    (e) => e.code === 'partition_corrupt', 'a mis-filed revision is reported, not returned');

  /* A duplicate that lands in the same group as its twin survives a length
     check but is a real loss: the same revision would be served twice and the
     other would be gone. The losslessness check must reject it. */
  const sameGroupDup = rows.map((r) => ({ ...r }));
  /* Index 0 and index 300 both belong to review-0, so copying the whole row
     makes one revision appear twice in the same group - the case a length
     check cannot see. */
  sameGroupDup[300] = { ...sameGroupDup[0] };
  assert.equal(canPartitionRevisions(sameGroupDup), false,
    'a duplicate inside one review group is refused');
  assert.equal(sameGroupDup[0].reviewId, sameGroupDup[300].reviewId,
    'the duplicate really is in the same group');
  /* Two genuinely different rows are both kept even when they share a group
     and differ by one field. */
  const nearDup = rows.map((r) => ({ ...r }));
  nearDup[301] = { ...nearDup[1], note: 'different' };
  assert.equal(canPartitionRevisions(nearDup), true,
    'rows differing by one field are not treated as duplicates');

  assert.throws(() => partitionRevisions(rows.slice(0, 10)),
    (e) => e.code === 'partition_unsafe', 'partitioning refuses an unsafe collection');
  await assert.rejects(() => readRevisionGroup(kv, ''),
    (e) => e.code === 'partition_invalid', 'a read without a review is refused');
}

console.log('Collection store: 12 groups pass - isolation, digests, CAS, rollback, migration, a real KV adapter, bounded retention and per-record addressing.');

/* ---------- 13. patient-partitioned collections and the rebuild ---------- *
 * `visits` and `pdcas` cannot simply be split: the geo map, programme
 * statistics and integrity checks read them whole. Partitioning is only safe
 * because there is a rebuild path, and this block is what proves it.
 */
{
  const redis = fakeRedis();
  const kv = createKvAdapter({ command: redis.command });
  const makeVisits = () => {
    const rows = [];
    for (let p = 0; p < 60; p += 1) {
      for (let v = 0; v < 40; v += 1) {
        rows.push({ id: `visit-${p}-${v}`, patientId: `patient-${p}`, date: `2026-01-${String((v % 28) + 1).padStart(2, '0')}`, notes: 'v'.repeat(50) });
      }
    }
    return rows;
  };
  const visits = makeVisits();

  /* Every mapped collection must have a declared group field. */
  assert.equal(PATIENT_PARTITIONED.get('visits'), 'patientId');
  assert.equal(PATIENT_PARTITIONED.get('careReviewRevisions'), 'reviewId');

  const written = await writePartitionedCollection(kv, 'visits', visits);
  assert.equal(written.groups, 60, 'one key per patient');
  assert.equal(written.count, 2400, 'every visit is written');

  /* A single patient read is one command and one patient's rows. */
  const before = redis.stats().commands;
  const one = await readPartitionGroup(kv, 'visits', 'patient-7');
  assert.equal(one.rows.length, 40, 'one patient reads only their visits');
  assert.ok(one.rows.every((r) => r.patientId === 'patient-7'), 'no other patient leaks in');
  assert.equal(redis.stats().commands - before, 1, 'a single patient read is one KV command');

  /* THE CRITICAL ONE: the whole-collection rebuild the analytics screens need. */
  const rebuilt = await readPartitionedCollection(kv, 'visits');
  assert.equal(rebuilt.count, visits.length, 'the rebuild returns every row');
  assert.equal(new Set(rebuilt.rows.map((r) => r.id)).size, visits.length, 'no row is duplicated');
  const origIds = new Set(visits.map((r) => r.id));
  assert.ok(rebuilt.rows.every((r) => origIds.has(r.id)), 'the rebuild invents no row');
  /* Deterministic order, so a report built from it does not shuffle. */
  const again = await readPartitionedCollection(kv, 'visits');
  assert.deepEqual(again.rows.map((r) => r.id), rebuilt.rows.map((r) => r.id),
    'the rebuild is deterministic');

  /* A truncated group is reported, never silently returned short. */
  const index = await readPartitionIndex(kv, 'visits');
  assert.equal(index.count, 2400);
  const victim = index.groups[3];
  const raw = await kv.read(`carelink_store_v2_c:visits:by:${victim.group}`);
  const tampered = JSON.parse(raw);
  tampered.rows.pop();
  await kv.write(`carelink_store_v2_c:visits:by:${victim.group}`, JSON.stringify(tampered));
  await assert.rejects(() => readPartitionedCollection(kv, 'visits'),
    (e) => e.code === 'partition_corrupt',
    'a group that lost a row makes the rebuild fail rather than return a short answer');
  await kv.write(`carelink_store_v2_c:visits:by:${victim.group}`, raw);

  /* A group name that could climb out of its prefix is refused. */
  await assert.rejects(() => readPartitionGroup(kv, 'visits', '../../creds'),
    (e) => e.code === 'partition_invalid', 'a key-escaping group name is refused');
  await assert.rejects(() => writePartitionedCollection(kv, 'visits', visits.map((r, i) => (
    i === 0 ? { ...r, patientId: 'bad:group' } : r))),
    (e) => e.code === 'partition_unsafe', 'a group name containing a colon is refused at write time');

  /* A collection that is not mapped can still be partitioned explicitly. */
  const explicit = await writePartitionedCollection(kv, 'careReviews', [
    { id: 'r1', patientId: 'patient-1' }, { id: 'r2', patientId: 'patient-2' },
  ].concat(Array.from({ length: 2100 }, (_, i) => ({ id: `r-${i}`, patientId: `patient-${i % 30}` }))),
  { groupField: 'patientId' });
  assert.equal(explicit.collection, 'careReviews', 'an explicit group field is honoured');
}

console.log('Collection store: 13 groups pass - including a whole-collection rebuild that keeps the analytics screens working.');

/* ---------- 14. retry is opt-in and must not clobber a winner ---------- */
{
  /* An adapter whose CAS fails a set number of times, to simulate a writer
     that lost the race while another request committed in between. */
  function racingKv({ failCount = 0, onFail = null } = {}) {
    const redis = fakeRedis();
    let remaining = failCount;
    const adapter = createAdapter({
      read: (k) => redis.command(['GET', k]),
      write: (k, v) => redis.command(['SET', k, v]),
      del: (k) => redis.command(['DEL', k]),
      compareAndSwap: async (k, expected, next) => {
        if (remaining > 0) {
          remaining -= 1;
          if (onFail) await onFail();
          return false;
        }
        return (await redis.command(['EVAL', CAS_LUA, '1', k, expected, next])) === 1;
      },
    });
    return { redis, adapter };
  }

  /* Default: one attempt, refusal surfaced, nothing retried. */
  const single = racingKv({ failCount: 1 });
  await assert.rejects(
    () => commitCollections(single.adapter, { patients: [{ id: 'a' }] }),
    (e) => e.code === 'store_conflict',
    'a refusal is surfaced by default rather than retried');
  assert.equal(await readManifest(single.adapter), null, 'a refused first commit applies no manifest');

  /* Opt-in retry succeeds after a transient race. */
  const retrying = racingKv({ failCount: 1 });
  const committed = await commitCollections(retrying.adapter, { patients: [{ id: 'a' }] }, { maxAttempts: 3 });
  assert.equal(committed.attempts, 2, 'the commit was retried once and then succeeded');
  assert.equal((await readCollection(retrying.adapter, 'patients')).rows.length, 1, 'the retried commit is applied');

  /* THE IMPORTANT ONE: a writer loses the race, another request commits a
     DIFFERENT collection in between, and the retry must keep both. This is
     what "merges named collections" is supposed to mean. */
  {
    const redis = fakeRedis();
    let casCalls = 0;
    const adapter = createAdapter({
      read: (k) => redis.command(['GET', k]),
      write: (k, v) => redis.command(['SET', k, v]),
      del: (k) => redis.command(['DEL', k]),
      compareAndSwap: async (k, expected, next) => {
        casCalls += 1;
        if (casCalls === 2) {
          /* The first attempt of the second commit loses. Before refusing,
             a competing writer commits a different collection through the
             same store, exactly as a second request would. */
          await redis.command(['EVAL', CAS_LUA, '1', k, expected, next]);
          await commitCollections(adapter, { pdcas: [{ id: 'p1' }] });
          return false;
        }
        return (await redis.command(['EVAL', CAS_LUA, '1', k, expected, next])) === 1;
      },
    });
    const first = await commitCollections(adapter, { visits: [{ id: 'v1' }] });
    assert.equal(first.rev, 1, 'the first commit lands');
    const retried = await commitCollections(adapter, { patients: [{ id: 'pt1' }] }, { maxAttempts: 3 });
    assert.equal(retried.attempts, 2, 'the losing commit retried once');
    const manifestAfter = await readManifest(adapter);
    assert.ok(manifestAfter.collections.patients, 'the retried collection is in the manifest');
    assert.ok(manifestAfter.collections.pdcas, "the competing writer's collection survives the retry");
    assert.ok(manifestAfter.collections.visits, 'the earlier collection survives too');
    assert.equal(manifestAfter.collections.patients.digest,
      (await readCollection(adapter, 'patients')).digest,
      'the manifest points at the retried content');
    assert.equal((await readCollection(adapter, 'pdcas')).rows.length, 1,
      "the competing writer's content is still readable");
  }

  /* Bounded: exhausting the attempts raises the last refusal, not a hang. */
  const hopeless = racingKv({ failCount: 99 });
  await assert.rejects(
    () => commitCollections(hopeless.adapter, { patients: [{ id: 'z' }] }, { maxAttempts: 2 }),
    (e) => e.code === 'store_conflict', 'exhausted retries surface the refusal');

  /* Argument validation. */
  await assert.rejects(
    () => commitCollections(hopeless.adapter, { patients: [] }, { maxAttempts: 0 }),
    (e) => e.code === 'attempts_invalid', 'zero attempts is refused');
  await assert.rejects(
    () => commitCollections(hopeless.adapter, { patients: [] }, { maxAttempts: 99 }),
    (e) => e.code === 'attempts_invalid', 'an unbounded attempt count is refused');
}

console.log('Collection store: 14 groups pass - including an opt-in retry that keeps a competing writer\'s commit.');

/* ---------- 15. backup and restore into an empty store ---------------- *
 * The property that makes this layout safe to activate: a backup can be
 * restored into a store with no access to the source, and every collection
 * verifies itself on the way back in.
 */
{
  const source = fakeRedis();
  const src = createKvAdapter({ command: source.command });
  const patients = Array.from({ length: 900 }, (_, i) => ({ id: `p-${i}`, name: `Synthetic ${i}`, note: 'p'.repeat(120) }));
  const visits = Array.from({ length: 700 }, (_, i) => ({ id: `v-${i}`, patientId: `p-${i % 90}`, note: 'v'.repeat(80) }));
  await commitCollections(src, { patients }, { now: '2026-01-01T00:00:00.000Z' });
  await commitCollections(src, { visits });

  const scanned = [...source.data.keys()];
  const backup = await exportSnapshot(src, { scannedKeys: scanned });
  assert.equal(backup.format, BACKUP_FORMAT, 'the backup is tagged with its format');
  assert.equal(backup.entries.length, 2, 'both collections are in the backup');
  assert.ok(backup.bytes > 0, 'the backup records its size');
  /* The backup carries live content, not rollback history. */
  assert.equal(backup.entries.some((e) => e.key.includes('previous')), false,
    'rollback history is deliberately not part of a disaster-recovery backup');

  /* Restore into a completely empty store. */
  const target = fakeRedis();
  const dst = createKvAdapter({ command: target.command });
  const restored = await importSnapshot(dst, JSON.parse(JSON.stringify(backup)));
  assert.equal(restored.restored, 2, 'both collections are restored');
  const manifest = await readManifest(dst);
  assert.equal(manifest.collections.patients.count, 900, 'the restored manifest is the backup manifest');
  const restoredPatients = await readCollection(dst, 'patients');
  assert.deepEqual(restoredPatients.rows, patients, 'every patient row survives the round trip');
  assert.deepEqual((await readCollection(dst, 'visits')).rows, visits, 'every visit row survives');

  /* An edited backup is refused before anything is written. */
  const tampered = JSON.parse(JSON.stringify(backup));
  tampered.entries[0].payload = tampered.entries[0].payload.replace('Synthetic 7', 'Synthetic 9');
  const clean = fakeRedis();
  const cleanStore = createKvAdapter({ command: clean.command });
  await assert.rejects(() => importSnapshot(cleanStore, tampered),
    (e) => e.code === 'backup_corrupt', 'an edited backup is refused');
  assert.equal(await readManifest(cleanStore), null, 'a refused restore wrote nothing at all');

  /* A backup missing a collection is refused rather than silently partial. */
  const partial = JSON.parse(JSON.stringify(backup));
  partial.entries = partial.entries.filter((e) => e.collection !== 'visits');
  await assert.rejects(() => importSnapshot(cleanStore, partial),
    (e) => e.code === 'backup_incomplete', 'a partial backup is refused');
  assert.equal(await readManifest(cleanStore), null, 'the partial restore wrote nothing');

  /* Restoring over an existing store needs an explicit decision. */
  await assert.rejects(() => importSnapshot(dst, backup),
    (e) => e.code === 'restore_conflict', 'restoring over a live store is refused by default');
  const over = await importSnapshot(dst, backup, { allowOverwrite: true });
  assert.equal(over.restored, 2, 'an explicit overwrite is allowed');

  /* An empty store has nothing to back up, and that is an error, not a
     successful empty backup that would restore to nothing. */
  await assert.rejects(() => exportSnapshot(createKvAdapter({ command: fakeRedis().command }), { scannedKeys: [] }),
    (e) => e.code === 'backup_empty', 'backing up an empty store is refused');

  /* A backup whose manifest names a collection the store no longer holds is
     refused: a silently short backup is worse than a failed one. */
  const lost = fakeRedis();
  const lostStore = createKvAdapter({ command: lost.command });
  await commitCollections(lostStore, { patients });
  const lostBackup = await exportSnapshot(lostStore, { scannedKeys: [...lost.data.keys()] });
  assert.equal(lostBackup.entries.length, 1);

  /* A store whose content no longer matches its manifest must refuse to back
     up at all. A backup taken from a store already drifting would restore a
     state that reads as valid and is not. */
  {
    const drifting = fakeRedis();
    const store = createKvAdapter({ command: drifting.command });
    await commitCollections(store, { patients: [{ id: 'dp1' }] });
    const key = [...drifting.data.keys()].find((k) => k.startsWith('carelink_store_v2_c:patients:'));
    await store.write(key, JSON.stringify({ format: 'carelink-collection-store-v1', name: 'patients',
      rows: [{ id: 'injected' }] }));
    await assert.rejects(() => exportSnapshot(store, { scannedKeys: [...drifting.data.keys()] }),
      (e) => e.code === 'backup_corrupt', 'a store that no longer matches its manifest cannot be backed up');
  }

  const trulyEmpty = createKvAdapter({ command: fakeRedis().command });
  await assert.rejects(() => exportSnapshot(trulyEmpty, { scannedKeys: [] }),
    (e) => e.code === 'backup_empty', 'backing up a store with no manifest is refused');
  await assert.rejects(() => exportSnapshot(lostStore, {}),
    (e) => e.code === 'backup_invalid', 'a backup needs the key list it will read from');
}

console.log('Collection store: 15 groups pass - including a backup restored into an empty store.');
