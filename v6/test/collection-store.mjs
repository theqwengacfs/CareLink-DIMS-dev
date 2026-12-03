/* Tests for the per-collection storage proof of concept. Synthetic data only;
   no hosted state is read and nothing is wired into the request path. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createAdapter, readCollection, readManifest, commitCollections, rollback,
  migrateState, readWholeState, verifyRoundTrip, splitState, serialiseCollection,
  MANIFEST_KEY, PREVIOUS_MANIFEST_KEY, contentKey, NON_ADDRESSABLE,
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
