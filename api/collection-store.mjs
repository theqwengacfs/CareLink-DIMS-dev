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
export async function commitCollections(adapter, changes, { rev = 0, now = new Date().toISOString() } = {}) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new CollectionStoreError('changes_invalid', 'A commit needs a map of collection name to rows.');
  }
  const before = await adapter.read(MANIFEST_KEY);
  const current = parseManifest(before);
  const collections = { ...((current && current.collections) || {}) };
  const written = [];

  for (const [name, rows] of Object.entries(changes)) {
    assertName(name);
    const { payload, digest, bytes, count } = serialiseCollection(name, rows);
    const key = contentKey(name, digest);
    /* Writing the same content twice is harmless: the key is its digest. */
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
  if (!swapped) {
    throw new CollectionStoreError('store_conflict', 'The collection manifest changed while this save was running. Nothing was applied.', 409);
  }
  return { manifest, written, rev: nextRev };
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
