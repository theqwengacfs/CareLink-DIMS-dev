/* Per-collection storage layout - DEVELOPMENT PROOF OF CONCEPT.
 *
 * The monolithic reader inflates, decodes and parses the entire state before
 * any route logic runs. Measured against the 4,444-patient candidate that cost
 * 648 MiB of heap and 3.5-4.0 s for one read, at 6.39x amplification over the
 * payload, and a state merely reaching the 128 MiB limit would need ~818 MiB.
 * That is why the raw limit is not the real blocker: no constant can fix a
 * reader that must materialise everything.
 *
 * This module implements the alternative in isolation so the design can be
 * tested before anything depends on it:
 *
 *   - every collection is stored under its own content-addressed key,
 *     `c:<name>:<digest>`, so a content key is immutable once written;
 *   - one small manifest key maps collection name -> digest, and is the only
 *     mutable pointer;
 *   - a commit writes the new content key first, then swaps the manifest with
 *     a compare-and-swap. An interrupted commit leaves the old manifest intact,
 *     so a reader never observes a half-applied state;
 *   - because content keys are immutable and named by digest, a reader that has
 *     the manifest can never see a torn collection;
 *   - the previous manifest digest is retained, which is what makes rollback a
 *     pointer swap rather than a rebuild.
 *
 * It is NOT wired into the request path. `isCollectionStoreEnabled()` requires
 * an explicit opt-in, and nothing calls it yet. Migration, rollback and the
 * read-cost claim are exercised only by its own tests.
 */
'use strict';
import crypto from 'node:crypto';

export const STORE_FORMAT = 'carelink-collection-store-v1';
export const MANIFEST_KEY = 'carelink_store_v2_manifest';
export const CONTENT_PREFIX = 'carelink_store_v2_c';
export const PREVIOUS_MANIFEST_KEY = 'carelink_store_v2_previous';

/* Off unless explicitly switched on, and never in production while unproven. */
export function isCollectionStoreEnabled(env = process.env) {
  return env.CARELINK_COLLECTION_STORE === 'experimental-v1';
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const COLLECTION_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export class CollectionStoreError extends Error {
  constructor(code, message, statusCode = 500) {
    super(message);
    this.name = 'CollectionStoreError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/* Collections that hold server-owned security material are deliberately not
 * addressable here. Moving them is a separate decision with its own review. */
export const NON_ADDRESSABLE = new Set([
  'creds', 'sessions', 'devices', 'devicesPending', 'passwordVault',
  'credentialExports', 'revokedSessions', 'loginFailures', 'system',
]);

function assertName(name) {
  if (typeof name !== 'string' || !COLLECTION_NAME.test(name)) {
    throw new CollectionStoreError('collection_name_invalid', 'That collection name cannot be addressed.');
  }
  if (NON_ADDRESSABLE.has(name)) {
    throw new CollectionStoreError('collection_not_addressable', 'Server-owned security material is not addressable by collection.');
  }
  return name;
}

/* An adapter over the existing KV primitives so tests can inject a fake store
 * and the real deployment can pass its own read/write/CAS functions. */
export function createAdapter({ read, write, compareAndSwap, del }) {
  if (typeof read !== 'function' || typeof write !== 'function' || typeof compareAndSwap !== 'function') {
    throw new CollectionStoreError('adapter_invalid', 'A collection store adapter needs read, write and compareAndSwap.');
  }
  /* Deletion is optional: only the retention sweep needs it. Carrying it
     through here matters because this factory previously dropped it, which
     made an adapter look incapable of deleting when it could. */
  if (del !== undefined && typeof del !== 'function') {
    throw new CollectionStoreError('adapter_invalid', 'The adapter del, when supplied, must be a function.');
  }
  return { read, write, compareAndSwap, ...(del ? { del } : {}) };
}

export const contentKey = (name, digest) => `${CONTENT_PREFIX}:${name}:${digest}`;

export function serialiseCollection(name, rows) {
  /* Enforce the addressability rule here too: this is the function that turns
     rows into stored bytes, so a caller reaching it directly must not be able
     to write security material into the addressable space. */
  assertName(name);
  if (!Array.isArray(rows)) throw new CollectionStoreError('collection_invalid', `${name} is not a list.`);
  const payload = JSON.stringify({ format: STORE_FORMAT, name, rows });
  return { payload, digest: sha256(payload), bytes: Buffer.byteLength(payload), count: rows.length };
}

const parseManifest = (raw) => {
  if (raw === null || raw === undefined || raw === '') return null;
  let value;
  try { value = typeof raw === 'string' ? JSON.parse(raw) : raw; }
  catch { throw new CollectionStoreError('manifest_malformed', 'The collection manifest is not valid JSON; nothing was replaced.'); }
  if (!value || value.format !== STORE_FORMAT || typeof value.collections !== 'object' || value.collections === null) {
    throw new CollectionStoreError('manifest_malformed', 'The collection manifest has an unknown shape; nothing was replaced.');
  }
  for (const [name, entry] of Object.entries(value.collections)) {
    if (!COLLECTION_NAME.test(name) || !entry || typeof entry.digest !== 'string' || !/^[a-f0-9]{64}$/.test(entry.digest)) {
      throw new CollectionStoreError('manifest_malformed', 'The collection manifest names an invalid entry; nothing was replaced.');
    }
  }
  return value;
};

export async function readManifest(adapter) {
  return parseManifest(await adapter.read(MANIFEST_KEY));
}

/* Read ONE collection. This is the whole point of the design: the bytes of the
 * other collections are never fetched, decoded or parsed. */
export async function readCollection(adapter, name, manifest = null) {
  assertName(name);
  const m = manifest || await readManifest(adapter);
  if (!m) return { rows: [], digest: null, rev: 0, found: false };
  const entry = m.collections[name];
  if (!entry) return { rows: [], digest: null, rev: m.rev, found: false };
  const raw = await adapter.read(contentKey(name, entry.digest));
  if (raw === null || raw === undefined) {
    throw new CollectionStoreError('collection_missing', `${name} content is missing for the committed manifest; recovery is required.`);
  }
  /* Verify the digest: a content key is claimed immutable, so a mismatch means
   * the stored bytes were altered rather than read from an older generation. */
  if (sha256(raw) !== entry.digest) {
    throw new CollectionStoreError('collection_digest_mismatch', `${name} content does not match its committed digest; it was not used.`);
  }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { throw new CollectionStoreError('collection_malformed', `${name} content is not valid JSON; it was not used.`); }
  if (parsed.format !== STORE_FORMAT || parsed.name !== name || !Array.isArray(parsed.rows)) {
    throw new CollectionStoreError('collection_malformed', `${name} content has an unknown shape; it was not used.`);
  }
  return { rows: parsed.rows, digest: entry.digest, rev: m.rev, found: true, bytes: entry.bytes };
}

/* Commit a set of collections as one atomic step.
 *
 * Content is written first (immutable, so a crash leaves unreferenced keys that
 * the next sweep can collect). Only then is the manifest swapped, under a CAS on
 * the exact manifest value that was read. A concurrent writer therefore either
 * loses the swap and changes nothing, or wins and its whole change is visible.
 */
export async function commitCollections(adapter, changes, {
  rev = 0, now = new Date().toISOString(), maxAttempts = 1,
} = {}) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new CollectionStoreError('changes_invalid', 'A commit needs a map of collection name to rows.');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
    throw new CollectionStoreError('attempts_invalid', 'maxAttempts must be a whole number between 1 and 10.');
  }
  /* Retry is OPT-IN and off by default, because it is only safe for a caller
     that merges named collections. A caller that read a collection and then
     wrote it back ("read the total, add one, save it") must NOT be retried:
     the retry would re-apply a value computed from the superseded state and
     silently discard whatever the winning writer did. Such a caller should
     pass maxAttempts: 1 (the default) and handle the refusal itself. */
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const before = await adapter.read(MANIFEST_KEY);
    const current = parseManifest(before);
    const collections = { ...((current && current.collections) || {}) };
    const written = [];

    for (const [name, rows] of Object.entries(changes)) {
      assertName(name);
      const { payload, digest, bytes, count } = serialiseCollection(name, rows);
      const key = contentKey(name, digest);
      /* Writing the same content twice is harmless: the key is its digest, so
         a retry re-writes identical bytes at an identical address. */
      await adapter.write(key, payload);
      collections[name] = { digest, bytes, count, updatedAt: now };
      written.push({ name, key, digest });
    }

    const nextRev = Math.max(Number(current?.rev) || 0, Number(rev) || 0) + 1;
    const manifest = {
      format: STORE_FORMAT,
      rev: nextRev,
      saved: now,
      collections,
      ...(current ? { previousRev: current.rev } : {}),
    };
    const payload = JSON.stringify(manifest);

    /* Retain the manifest we are replacing so rollback is a pointer swap. */
    if (before !== null && before !== undefined && before !== '') {
      await adapter.write(`${PREVIOUS_MANIFEST_KEY}:${nextRev}`, before);
    }
    const swapped = await adapter.compareAndSwap(MANIFEST_KEY, before === undefined ? null : before, payload);
    if (swapped) return { manifest, written, rev: nextRev, attempts: attempt };

    lastError = new CollectionStoreError('store_conflict',
      'The collection manifest changed while this save was running. Nothing was applied.', 409);
    if (attempt < maxAttempts) {
      /* The content keys written above are immutable and already correct for
         this attempt; only the pointer swap has to be retried. A short backoff
         with jitter stops two writers from colliding on every round. */
      const backoff = 5 * attempt + Math.floor(Math.random() * 10);
      await new Promise((resolve) => setTimeout(resolve, backoff));
    }
  }
  throw lastError;
}

/* Roll back to the manifest that this revision replaced. Refuses when there is
 * no retained previous manifest rather than guessing a state. */
export async function rollback(adapter, { rev }) {
  if (!Number.isInteger(rev) || rev < 1) throw new CollectionStoreError('rollback_invalid', 'A rollback needs the revision to undo.');
  const previousRaw = await adapter.read(`${PREVIOUS_MANIFEST_KEY}:${rev}`);
  if (previousRaw === null || previousRaw === undefined) {
    throw new CollectionStoreError('rollback_unavailable', 'No retained manifest exists for that revision; nothing was changed.', 409);
  }
  parseManifest(previousRaw);
  const current = await adapter.read(MANIFEST_KEY);
  const swapped = await adapter.compareAndSwap(MANIFEST_KEY, current, previousRaw);
  if (!swapped) {
    throw new CollectionStoreError('store_conflict', 'The manifest changed while the rollback was running. Nothing was changed.', 409);
  }
  return { rolledBackTo: parseManifest(previousRaw) };
}

/* ------------------------------------------------------------------ *
 * Real KV adapter
 *
 * The proof-of-concept adapter took three functions. A real store adds two
 * constraints the fake never modelled:
 *
 *   - the KV refuses any single command above ~1 MB, so a collection whose
 *     payload is larger than one chunk must be split across sibling keys;
 *   - compare-and-swap must be atomic on the KV itself, not in this process,
 *     so it is a Lua script that compares and sets in one round trip.
 *
 * Chunking rule: a payload of at most CHUNK_BYTES is one key with no header.
 * A larger payload is stored as `<key>:c<n>` chunks plus a tiny `<key>:i`
 * index naming the chunk count and the whole-payload digest. A reader that
 * finds no `<key>:i` knows the value is single-key. Chunk keys are derived
 * from the content digest, so they are immutable exactly like the content
 * key itself; only the index and the manifest are mutable.
 * ------------------------------------------------------------------ */

export const CHUNK_BYTES = 700 * 1024; /* under the KV's ~1 MB command cap */
export const CHUNK_COUNT_MAX = 64;

/* Compare-and-swap on one key. Returns 1 when it swapped, 0 when the stored
 * value no longer matched. Same semantics as the existing CLOUD_CAS_LUA. */
export const CAS_LUA =
  "local current=redis.call('GET',KEYS[1]); if current~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1";

/* Read a chunked or single value in one round trip: the index (if any), then
 * its chunks. Kept as a script so the count cannot change between the two
 * reads; a torn read is reported rather than returned. */
export const CHUNKED_READ_LUA = [
  "local idx=redis.call('GET',KEYS[1]..':i')",
  "if not idx then return redis.call('GET',KEYS[1]) end",
  "local parsed=cjson.decode(idx)",
  "local out={}",
  "for n=0,parsed.n-1 do",
  "  local part=redis.call('GET',KEYS[1]..':c'..n)",
  "  if not part then return redis.error_reply('chunk_missing') end",
  "  out[#out+1]=part",
  "end",
  "return table.concat(out)",
].join('\n');

const chunkCount = (bytes) => Math.ceil(bytes / CHUNK_BYTES);

/* The adapter the request path would use. `command` is the existing
   runKvCommand(args) primitive, injected so this module stays testable and
   keeps no transport of its own. */
export function createKvAdapter({ command, keyPrefix = '' } = {}) {
  if (typeof command !== 'function') {
    throw new CollectionStoreError('adapter_invalid', 'A KV adapter needs a command function.');
  }
  const k = (key) => `${keyPrefix}${key}`;

  const read = async (key) => {
    const result = await command(['EVAL', CHUNKED_READ_LUA, '1', k(key)], 10000, 'read');
    return typeof result === 'string' ? result : (result == null ? null : String(result));
  };

  const write = async (key, value) => {
    const payload = String(value);
    const bytes = Buffer.byteLength(payload);
    if (bytes <= CHUNK_BYTES) {
      /* Drop any stale chunk index so a previously chunked value cannot be
         preferred over this one by a reader. The chunks themselves are
         content-derived and harmless to leave for the retention sweep. */
      await command(['DEL', k(`${key}:i`)], 10000);
      await command(['SET', k(key), payload], 10000);
      return;
    }
    const parts = chunkCount(bytes);
    if (parts > CHUNK_COUNT_MAX) {
      throw new CollectionStoreError('value_too_large',
        `A value of ${bytes} bytes needs ${parts} chunks, above the ${CHUNK_COUNT_MAX} limit.`);
    }
    for (let n = 0; n < parts; n += 1) {
      const slice = payload.slice(n * CHUNK_BYTES, (n + 1) * CHUNK_BYTES);
      await command(['SET', k(`${key}:c${n}`), slice], 10000);
    }
    /* Remove a longer previous tail, then publish the index last so a reader
       never sees a new index pointing at chunks that were not written. */
    for (let n = parts; n < parts + CHUNK_COUNT_MAX; n += 1) {
      const gone = await command(['DEL', k(`${key}:c${n}`)], 10000);
      if (Number(gone) === 0) break;
    }
    await command(['SET', k(`${key}:i`), JSON.stringify({ n: parts, bytes })], 10000);
    await command(['DEL', k(key)], 10000);
  };

  const compareAndSwap = async (key, expected, next) => {
    const result = await command(
      ['EVAL', CAS_LUA, '1', k(key), String(expected ?? ''), String(next)], 10000);
    return Number(result) === 1;
  };

  const del = async (key) => Number(await command(['DEL', k(key)], 10000)) > 0;

  return createAdapter({ read, write, compareAndSwap, del });
}

/* ------------------------------------------------------------------ *
 * Per-record addressing for the largest collection
 *
 * `careReviewRevisions` measured 68.3 MiB - 35% of the whole state - and every
 * client read fetches it exactly one review at a time, filtered by `reviewId`.
 * Storing it as one blob means every revision read pays for all of them.
 *
 * The safe subset is narrow on purpose. A record is only addressed separately
 * when it carries a usable `reviewId` and can be reconstructed byte-for-byte.
 * Anything else is refused here rather than silently partitioned, because a
 * partially-addressed collection that later loses a record is worse than an
 * expensive read.
 * ------------------------------------------------------------------ */

export const REVISION_COLLECTION = 'careReviewRevisions';
export const REVISION_GROUP_FIELD = 'reviewId';
/* Groups are capped so one pathological review cannot exceed the chunk count. */
export const REVISION_GROUP_MAX = 2000;

/* Patient-linked collections that every client path reads one patient at a
 * time. Listed explicitly rather than inferred: a collection joins this set
 * only when a measurement and a code reading both say its rows belong to one
 * patient, and the whole-collection reconstruct path below keeps the analytics
 * readers working.
 *
 * `visits` and `pdcas` are here precisely because that was checked: both have
 * real whole-collection readers (programme statistics, the geo map, integrity
 * checks), so partitioning them without a rebuild would have silently emptied
 * those screens. */
export const PATIENT_PARTITIONED = new Map([
  ['careReviewRevisions', 'reviewId'],
  ['visits', 'patientId'],
  ['pdcas', 'patientId'],
  ['careReviews', 'patientId'],
  ['careCycles', 'patientId'],
]);

/* A group name is part of a key, so it must not be able to contain a colon or
 * escape the collection prefix. */
const GROUP_NAME = /^[A-Za-z0-9_.-]{1,128}$/;

export function canPartitionCollection(rows, { groupField, minRows = REVISION_GROUP_MAX } = {}) {
  if (!Array.isArray(rows) || !groupField) return false;
  if (rows.length <= minRows) return false;
  const groups = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object') return false;
    const group = row[groupField];
    if (typeof group !== 'string' || !group) return false;
    if (!GROUP_NAME.test(group)) return false;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  /* Round-trip must be lossless or the whole idea is unsafe. Compare every
     record by identity *and* content, not just the count: a partition that
     dropped one row and duplicated another would pass a length check. */
  const seen = new Set();
  for (const [group, list] of groups) {
    for (const row of list) {
      const token = `${group}\u0000${JSON.stringify(row)}`;
      if (seen.has(token)) return false;
      seen.add(token);
    }
  }
  return seen.size === rows.length;
}

/* Kept as the original narrow entry point so the review-revision tests and any
   future caller keep working unchanged. */
export const canPartitionRevisions = (rows) =>
  canPartitionCollection(rows, { groupField: REVISION_GROUP_FIELD });

export function partitionCollection(rows, { groupField, minRows = REVISION_GROUP_MAX } = {}) {
  if (!canPartitionCollection(rows, { groupField, minRows })) {
    throw new CollectionStoreError('partition_unsafe',
      'This collection cannot be partitioned without risking a lost record.');
  }
  const groups = new Map();
  for (const row of rows) {
    const group = row[groupField];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  return { groups: Object.fromEntries(groups), count: rows.length };
}

export function partitionRevisions(rows) {
  return partitionCollection(rows, { groupField: REVISION_GROUP_FIELD });
}

const groupKey = (collection, group) => `${CONTENT_PREFIX}:${collection}:by:${group}`;
const indexKey = (collection) => `${CONTENT_PREFIX}:${collection}:index`;

/* Write every group under its own key, then the index last. The index records
 * the group count and the total, so a reader can tell a complete partition
 * from a truncated one. */
export async function writePartitionedCollection(adapter, collection, rows, { groupField } = {}) {
  const field = groupField || PATIENT_PARTITIONED.get(collection) || REVISION_GROUP_FIELD;
  const { groups, count } = partitionCollection(rows, { groupField: field });
  const written = [];
  for (const [group, list] of Object.entries(groups)) {
    const base = serialiseCollection(collection, list);
    /* Record the grouping field inside the payload: a reader then verifies
       membership from the data rather than from a guessed property name. */
    const payload = JSON.stringify({ ...JSON.parse(base.payload), group, groupField: field });
    const digest = sha256(payload);
    await adapter.write(groupKey(collection, group), payload);
    written.push({ group, digest, count: list.length });
  }
  const index = { format: `${STORE_FORMAT}:partition-index`, collection, groupField: field, count, groups: written };
  await adapter.write(indexKey(collection), JSON.stringify(index));
  return { count, groups: written.length, collection };
}

export async function readPartitionIndex(adapter, collection) {
  const raw = await adapter.read(indexKey(collection));
  if (raw === null || raw === undefined) return null;
  const parsed = JSON.parse(raw);
  if (!parsed || parsed.format !== `${STORE_FORMAT}:partition-index` || parsed.collection !== collection) {
    throw new CollectionStoreError('partition_corrupt', 'A partition index does not belong to this collection.');
  }
  return parsed;
}

/* Read one group. Never falls back to reading everything: an absent group is
 * an empty list, which is what a client already does for a patient with no
 * rows. */
export async function readPartitionGroup(adapter, collection, group) {
  if (typeof group !== 'string' || !group) {
    throw new CollectionStoreError('partition_invalid', 'A partition read needs the group it belongs to.');
  }
  if (!GROUP_NAME.test(group)) {
    throw new CollectionStoreError('partition_invalid', 'That group name cannot address a partition.');
  }
  const raw = await adapter.read(groupKey(collection, group));
  if (raw === null || raw === undefined) return { rows: [], digest: null };
  const parsed = JSON.parse(raw);
  if (!parsed || parsed.format !== STORE_FORMAT || !Array.isArray(parsed.rows)) {
    throw new CollectionStoreError('partition_corrupt', 'A stored partition group is unreadable; nothing was returned.');
  }
  const digest = sha256(raw);
  /* The group field is recorded in the stored payload, so the check never has
     to guess which property identifies the group. A row missing it, or
     carrying another group's value, is corruption - not something to skip. */
  const field = parsed.groupField;
  if (typeof field !== 'string' || !field) {
    throw new CollectionStoreError('partition_corrupt', 'A stored partition group does not say which field groups it.');
  }
  for (const row of parsed.rows) {
    if (!row || typeof row !== 'object' || row[field] !== group) {
      throw new CollectionStoreError('partition_corrupt', "A stored partition group contains another group's rows.");
    }
  }
  return { rows: parsed.rows, digest };
}

/* Whole-collection rebuild for the analytics and integrity readers. This is
 * the path that makes partitioning safe: a screen that genuinely needs every
 * row still gets every row, in a deterministic order, instead of silently
 * seeing only the groups that happened to load. */
export async function readPartitionedCollection(adapter, collection) {
  const index = await readPartitionIndex(adapter, collection);
  if (!index) return { rows: [], count: 0, complete: true };
  const rows = [];
  for (const entry of index.groups) {
    const { rows: groupRows } = await readPartitionGroup(adapter, collection, entry.group);
    if (groupRows.length !== entry.count) {
      throw new CollectionStoreError('partition_corrupt',
        `${collection} group ${entry.group} holds ${groupRows.length} rows but the index records ${entry.count}.`);
    }
    rows.push(...groupRows);
  }
  if (rows.length !== index.count) {
    throw new CollectionStoreError('partition_corrupt',
      `${collection} rebuilt ${rows.length} rows but the index records ${index.count}.`);
  }
  return { rows, count: rows.length, complete: true };
}

/* The narrow review helpers stay available under their original names. */
const revisionKey = (group) => groupKey(REVISION_COLLECTION, group);
export async function writeRevisionPartition(adapter, rows) {
  return writePartitionedCollection(adapter, REVISION_COLLECTION, rows, { groupField: REVISION_GROUP_FIELD });
}
export async function readRevisionGroup(adapter, group) {
  return readPartitionGroup(adapter, REVISION_COLLECTION, group);
}

/* ------------------------------------------------------------------ *
 * Retention
 *
 * Every commit leaves behind content keys that the current manifest no longer
 * references, plus the retained `previous:` manifest. Nothing removes them, so
 * a busy installation would accumulate them forever. The sweep is deliberately
 * *advisory first*: `planRetention` returns what it would delete and never
 * writes, so an operator can review a plan before anything is removed, and the
 * caller supplies the scan function rather than this module guessing at a
 * Redis `SCAN` contract it does not own.
 * ------------------------------------------------------------------ */

/* Keep this many retained manifests (one per revision) for rollback. */
export const RETAINED_MANIFESTS = 10;

export function planRetention({ manifest, scannedKeys, retainedManifests = RETAINED_MANIFESTS }) {
  if (!manifest || typeof manifest.collections !== 'object') {
    throw new CollectionStoreError('retention_invalid', 'A retention plan needs the current manifest.');
  }
  if (!Array.isArray(scannedKeys)) {
    throw new CollectionStoreError('retention_invalid', 'A retention plan needs the list of stored keys.');
  }
  const live = new Set([MANIFEST_KEY]);
  for (const [name, entry] of Object.entries(manifest.collections)) {
    const key = contentKey(name, entry.digest);
    live.add(key);
    /* A chunked value's siblings are live while its base key is. */
    live.add(`${key}:i`);
    for (let n = 0; n < CHUNK_COUNT_MAX; n += 1) live.add(`${key}:c${n}`);
  }

  /* Retained manifests are numbered by the revision they back up. Keep the
     newest `retainedManifests` of them; older ones can no longer be rolled
     back to from the current pointer anyway. */
  const previousRevs = scannedKeys
    .map((key) => {
      const match = key.startsWith(`${PREVIOUS_MANIFEST_KEY}:`)
        ? Number(key.slice(PREVIOUS_MANIFEST_KEY.length + 1)) : NaN;
      return Number.isInteger(match) ? { key, rev: match } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.rev - a.rev);
  const keptPrevious = new Set(previousRevs.slice(0, retainedManifests).map((x) => x.key));
  for (const key of keptPrevious) live.add(key);

  const contentPrefix = `${CONTENT_PREFIX}:`;
  const orphans = scannedKeys.filter((key) => !live.has(key) && (
    key.startsWith(contentPrefix) || key.startsWith(`${PREVIOUS_MANIFEST_KEY}:`)));
  return {
    orphans,
    live: [...live].filter((key) => scannedKeys.includes(key)),
    keptPrevious: [...keptPrevious],
    droppedPrevious: previousRevs.slice(retainedManifests).map((x) => x.key),
  };
}

/* Apply a plan. Separate from planning so the destructive half is never
   reached by accident, and so a dry run is the default the caller sees. */
export async function applyRetention(adapter, plan, { limit = 500 } = {}) {
  if (!plan || !Array.isArray(plan.orphans)) {
    throw new CollectionStoreError('retention_invalid', 'Applying retention needs a plan from planRetention.');
  }
  /* Never fall back to writing an empty value: a blank content key is not a
     deletion, it is corruption that would later read as a valid empty
     collection. An adapter that cannot delete refuses instead. */
  if (typeof adapter.del !== 'function') {
    throw new CollectionStoreError('retention_unsupported', 'This adapter cannot delete keys; no sweep was performed.');
  }
  const deleted = [];
  for (const key of plan.orphans.slice(0, limit)) {
    if (await adapter.del(key)) deleted.push(key);
  }
  return { deleted, remaining: Math.max(0, plan.orphans.length - deleted.length) };
}

/* ------------------------------------------------------------------ *
 * Backup and restore
 *
 * A backup is the manifest plus every content key the manifest names, and it
 * must be restorable into an *empty* store with no access to the source. That
 * is the property that makes the layout safe to activate: content is immutable
 * and addressed by its own digest, so a backup is a set of bytes that verify
 * themselves on the way back in.
 *
 * The snapshot deliberately carries the manifest and the live content only -
 * not the `previous:` history - because rollback history is not the thing a
 * disaster recovery needs, and restoring it could resurrect a state the
 * operator had deliberately rolled away from.
 * ------------------------------------------------------------------ */

export const BACKUP_FORMAT = 'carelink-collection-backup-v1';

export async function exportSnapshot(adapter, { scannedKeys } = {}) {
  if (!Array.isArray(scannedKeys)) {
    throw new CollectionStoreError('backup_invalid', 'A backup needs the list of stored keys to read from.');
  }
  const manifestRaw = await adapter.read(MANIFEST_KEY);
  if (manifestRaw === null || manifestRaw === undefined) {
    throw new CollectionStoreError('backup_empty', 'There is no manifest to back up.');
  }
  const manifest = parseManifest(manifestRaw);
  const entries = [];
  for (const [name, entry] of Object.entries(manifest.collections)) {
    const key = contentKey(name, entry.digest);
    const raw = await adapter.read(key);
    if (raw === null || raw === undefined) {
      throw new CollectionStoreError('backup_incomplete',
        `The collection ${name} is missing from the store; the backup would be incomplete.`);
    }
    const digest = sha256(raw);
    if (digest !== entry.digest) {
      throw new CollectionStoreError('backup_corrupt',
        `The collection ${name} does not match the digest in the manifest; the backup was refused.`);
    }
    entries.push({ key, collection: name, digest, payload: raw });
  }
  return {
    format: BACKUP_FORMAT,
    manifest: manifestRaw,
    rev: manifest.rev,
    saved: manifest.saved,
    entries,
    bytes: entries.reduce((n, e) => n + Buffer.byteLength(e.payload), 0),
  };
}

/* Restore into a store that may be empty. Every entry is verified against its
 * digest before the manifest is written, so a truncated or edited backup is
 * refused instead of producing a store that reads as valid but is not. */
export async function importSnapshot(adapter, backup, { allowOverwrite = false } = {}) {
  if (!backup || backup.format !== BACKUP_FORMAT || !Array.isArray(backup.entries) || !backup.manifest) {
    throw new CollectionStoreError('backup_invalid', 'That is not a collection-store backup.');
  }
  const manifest = parseManifest(backup.manifest);
  const existing = await adapter.read(MANIFEST_KEY);
  if (existing !== null && existing !== undefined && !allowOverwrite) {
    throw new CollectionStoreError('restore_conflict',
      'The target store already has a manifest; restoring would replace it.', 409);
  }

  /* Verify everything before writing anything. */
  for (const entry of backup.entries) {
    if (typeof entry?.key !== 'string' || typeof entry?.payload !== 'string') {
      throw new CollectionStoreError('backup_invalid', 'A backup entry is malformed.');
    }
    if (sha256(entry.payload) !== entry.digest) {
      throw new CollectionStoreError('backup_corrupt',
        `A backup entry for ${entry.collection || entry.key} does not match its digest; nothing was restored.`);
    }
    const named = manifest.collections[entry.collection];
    if (!named || named.digest !== entry.digest) {
      throw new CollectionStoreError('backup_invalid',
        'A backup entry does not belong to the manifest in the same backup; nothing was restored.');
    }
  }
  const covered = new Set(backup.entries.map((e) => e.collection));
  for (const name of Object.keys(manifest.collections)) {
    if (!covered.has(name)) {
      throw new CollectionStoreError('backup_incomplete',
        `The backup does not contain ${name}; nothing was restored.`);
    }
  }

  /* Write content first, the manifest last: an interrupted restore leaves the
     target in its previous state rather than in a half-restored one. */
  for (const entry of backup.entries) await adapter.write(entry.key, entry.payload);
  await adapter.write(MANIFEST_KEY, backup.manifest);
  return { restored: backup.entries.length, rev: manifest.rev, bytes: backup.bytes || 0 };
}

/* Split a monolithic state object into addressable collections. Security
 * material is kept out of the addressable set and must be carried by whatever
 * owns it, so this refuses rather than silently dropping it. */
export function splitState(state) {
  if (!state || typeof state !== 'object') throw new CollectionStoreError('state_invalid', 'A state to migrate is required.');
  const collections = {};
  const notMigrated = [];
  for (const [name, value] of Object.entries(state)) {
    if (NON_ADDRESSABLE.has(name)) { notMigrated.push(name); continue; }
    if (Array.isArray(value)) collections[name] = value;
    else notMigrated.push(name);
  }
  return { collections, notMigrated };
}

/* Prove a migration is lossless: every array collection must round-trip to the
 * same digest, and nothing may be silently absent from the result. */
export function verifyRoundTrip(state, restored) {
  const problems = [];
  for (const [name, value] of Object.entries(state)) {
    if (!Array.isArray(value)) continue;
    if (!(name in restored)) { problems.push(`${name}: missing after restore`); continue; }
    const a = sha256(JSON.stringify(value));
    const b = sha256(JSON.stringify(restored[name]));
    if (a !== b) problems.push(`${name}: content differs after restore`);
  }
  /* readWholeState reports the manifest's own bookkeeping alongside the
     collections; those are expected and are not migrated content. */
  const BOOKKEEPING = new Set(['rev', 'saved']);
  for (const name of Object.keys(restored)) {
    if (name in state || BOOKKEEPING.has(name)) continue;
    problems.push(`${name}: appeared unexpectedly`);
  }
  return { ok: problems.length === 0, problems };
}

export async function migrateState(adapter, state, { now = new Date().toISOString() } = {}) {
  const { collections, notMigrated } = splitState(state);
  const result = await commitCollections(adapter, collections, { rev: Number(state.rev) || 0, now });
  return { ...result, notMigrated, collectionCount: Object.keys(collections).length };
}

/* Rebuild a whole state from the store. Used for backup and for the rollback
 * proof - deliberately NOT used by any read path. */
export async function readWholeState(adapter, { names } = {}) {
  const manifest = await readManifest(adapter);
  if (!manifest) return { state: {}, manifest: null };
  const wanted = names || Object.keys(manifest.collections);
  const state = {};
  for (const name of wanted) {
    const { rows } = await readCollection(adapter, name, manifest);
    state[name] = rows;
  }
  state.rev = manifest.rev;
  state.saved = manifest.saved;
  return { state, manifest };
}
