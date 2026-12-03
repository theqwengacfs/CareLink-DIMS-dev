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
export function createAdapter({ read, write, compareAndSwap }) {
  if (typeof read !== 'function' || typeof write !== 'function' || typeof compareAndSwap !== 'function') {
    throw new CollectionStoreError('adapter_invalid', 'A collection store adapter needs read, write and compareAndSwap.');
  }
  return { read, write, compareAndSwap };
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
