# Per-collection storage: design, migration and rollback

Status: **development proof of concept, not wired into the request path.** `api/collection-store.mjs` is exercised only by its own tests. Nothing reads or writes it in production, `isCollectionStoreEnabled()` requires `CARELINK_COLLECTION_STORE=experimental-v1`, and no route calls it. This document is the design and the plan; it is not a deployment approval.

## Why this exists

The hosted reader (`loadCloudState`) inflates, decodes and parses the **entire** state before any route logic runs, and the `state` GET refuses a paged read that is not anchored at a fresh revision. There is no seam where one collection could be read alone, so a collection filter on the existing route would shrink the response but not the peak cost.

Measured against the isolated 4,444-patient candidate (`npm run test:synthetic-4444-capacity`):

| | value |
| --- | --- |
| raw state | 194.6 MiB |
| gzip | 7.7 MiB |
| heap for one reader | **+648 MiB — 6.39x amplification** |
| reader time | 3.5–4.0 s |
| two concurrent writers | **97% of the heap limit** |
| heap needed by a state merely *reaching* 128 MiB | **~818 MiB** |

That last row is the point: **the 128 MiB constant is not the blocker.** Raising it to 195 MiB would put a single request at about 64% of the heap and a concurrent save near 97%. Any larger installation needs a reader that does not materialise everything.

## The layout

```
carelink_store_v2_manifest                     <- one small mutable pointer
carelink_store_v2_c:<name>:<sha256>            <- immutable collection content
carelink_store_v2_previous:<rev>               <- retained manifest for rollback
```

- **Content keys are content-addressed and therefore immutable.** Writing the same collection twice produces the same key; a changing collection produces a new key and leaves the old one untouched.
- **One manifest is the only mutable object.** It maps `collection -> {digest, bytes, count, updatedAt}` plus `rev`, `saved` and `previousRev`.
- **A commit writes content first, then swaps the manifest under a compare-and-swap.** A crash between the two leaves orphaned content keys (collectable) and an unchanged manifest, so a reader never observes a partial state.
- **A reader fetches the manifest and only the collections it needs.** Other collections' bytes are never requested, decoded or parsed.
- **Digests are verified on read.** A content key whose bytes no longer hash to their name is refused rather than served, so tampering or corruption fails closed instead of returning altered rows.
- **Rollback is a pointer swap**, not a rebuild: the manifest a commit replaced is retained under `previous:<rev>`.

Security material (`creds`, `sessions`, `devices`, `passwordVault`, `system`, …) is deliberately **not addressable**. `serialiseCollection` and `commitCollections` both refuse it, and `splitState` reports it as not-migrated rather than dropping it silently. Moving credential material is a separate decision with its own review.

## Measured benefit

Against the same 4,444 candidate (`v6/test/collection-store-4444.cjs`):

| collection | size | share of state |
| --- | --- | --- |
| careReviewRevisions | 68.3 MiB | 35.1% |
| visits | 40.6 MiB | 20.8% |
| pdcas | 23.9 MiB | 12.3% |
| patients | 14.6 MiB | 7.5% |
| careReviews | 12.7 MiB | 6.6% |
| careCycles | 10.4 MiB | 5.3% |

Reading `patients` alone is **7.5% of the bytes and 5.8% of the time** of a monolithic read — and that comparison still gives the monolithic reader credit for not having to inflate its 8.1 MiB gzip envelope. A read of one collection no longer pays for the 68 MiB revision history it does not need.

The tests hold that ratio as an assertion (`sizes[one]/raw < 0.15`), so this is a regression gate rather than a narrative claim.

## What the tests prove

`v6/test/collection-store.mjs` covers:

1. **read isolation** — reading one collection fetches the manifest plus that collection only; asserted by recording every key touched and measuring bytes (540 bytes of 454,939 in the fixture case).
2. **digest verification** — altered content is refused, not returned.
3. **CAS atomicity** — a stale writer is refused with `store_conflict` and the manifest does not move.
4. **pointer rollback** — restores the previous content; a revision with no retained manifest refuses rather than guessing.
5. **non-addressable enforcement** — security material cannot be serialised or committed, and `splitState` reports it instead of dropping it.
6. **lossless migration** — a full round-trip verifies digests for every array collection, and a deliberately truncated restore **fails** verification.
7. **fail-closed manifests** — unparseable, unknown-format and bad-digest manifests are refused; manifest entries whose content is absent report recovery rather than reading as empty.

## Migration plan (not executed)

1. **Dual-write, read-old.** Enable the store in shadow mode: the existing monolithic save stays authoritative, and the store is written after it commits. Nothing reads the store. Verify every collection's digest matches what was written, on every save, for a defined soak period.
2. **Verify, then verify again.** Run `readWholeState()` and compare it against the live state collection-by-collection using `verifyRoundTrip`. Any mismatch aborts the migration.
3. **Read-switch behind a flag.** Move reads to the store for one low-risk, read-heavy route at a time, each with its own rollback to the monolithic reader. Keep the monolithic writer authoritative throughout.
4. **Write-switch last.** Only after reads and writes both match over a soak period does the store become authoritative. The monolithic snapshot is retained as the rollback artefact until the store has survived a full backup/restore cycle.
5. **Backup/restore is a prerequisite, not a follow-up.** `readWholeState()` exists for exactly this: a backup must reconstruct the whole state from the store and verify it. This is not yet exercised against a real KV, and it must be before step 4.

## Rollback plan (not executed)

- **Per commit:** `rollback(adapter, {rev})` swaps the manifest back to the retained previous one. Content keys are immutable, so the previous content is still present and correct.
- **Per route:** the read flag returns that route to the monolithic reader without touching stored data.
- **Whole migration:** because step 4 is last, the monolithic snapshot is still present and current until the store has proven itself; reverting is a configuration change, not a restore.
- **Caveat:** retained `previous:<rev>` manifests accumulate. A real deployment needs a retention bound and a sweep for orphaned content keys, neither of which is implemented here.

## What is deliberately not done

- **No route uses it.** No request path reads or writes the store.
- **The KV adapter exists but is unexercised against a real Redis.** `createKvAdapter({ command })` binds the layout to the existing `runKvCommand(args)` primitive and models the two constraints the in-process fake did not: the ~1 MB command cap (payloads are split into 700 KB chunks behind a small `:i` index, with a 64-chunk ceiling and an explicit `value_too_large` refusal) and a server-side atomic compare-and-swap via Lua. The chunk index is published last and removed when a value shrinks, so a reader cannot be served stale chunks. It has been proved against a fake that enforces the byte cap and executes the module's own Lua, not against a hosted Redis; snapshot/request-scoping semantics of `readKvString` are not yet applied.
- **Per-record addressing covers the five largest collections.** `careReviewRevisions` (68.3 MiB), `visits` (40.6 MiB), `pdcas` (23.9 MiB), `careReviews` (12.7 MiB) and `careCycles` (10.4 MiB) — 156 MiB between them — can be partitioned by `reviewId` or `patientId`. Measured on the 4,444 candidate, reading one group from each of the five costs **57 KiB, 0.04%** of the whole. The set is declared explicitly rather than inferred, and it is only safe because of the rebuild path: `visits` and `pdcas` have genuine whole-collection readers (programme statistics, the geo map, integrity checks), and splitting them without `readPartitionedCollection` would have silently emptied those screens. The rebuild returns every row in a deterministic order, and fails loudly if any group's row count disagrees with the index. Partitioning refuses any collection it cannot prove lossless — a missing group value, a non-string value, a name containing a colon, or the same record twice in one group; a mis-filed group is reported as corrupt on read.
- **Retry is opt-in and off by default.** `commitCollections` accepts `maxAttempts` (1–10, default 1). Retrying is only safe for a caller that merges named collections, because the retry re-derives the manifest from the current pointer and re-applies only the named collections; a caller that read a collection and wrote a value back computed from it must not be retried, or the retry would re-apply a stale computation and silently discard the winning writer. There is no retry on the rollback path, and no cross-request lock — two writers that both exhaust their attempts still surface `store_conflict` to their callers.
- **Retention is planned, not automatic.** `planRetention` returns what it would delete and never writes; `applyRetention` is a separate explicit call, bounded per run, and refuses an adapter that cannot delete rather than blanking a content key. Superseded content and all but the newest retained manifests are offered for deletion. The first version of this test used 4 KB values, which never chunk, so the rule protecting a live collection's chunk siblings was silently untested; the test now uses content above one chunk and fails if that rule is removed.
- **Backup and restore are implemented and proved against the fake KV, not a real one.** `exportSnapshot` refuses to produce a backup from a store that already disagrees with its own manifest, and `importSnapshot` verifies every entry's digest and its membership of the backup's manifest *before writing anything*, then writes content before the manifest so an interrupted restore leaves the target in its previous state. A backup carries live content only, not `previous:` history — restoring rollback history could resurrect a state an operator had deliberately rolled away from. Restoring over a live store requires an explicit `allowOverwrite`. Still to do: an actual backup of the hosted store, and a timed restore rehearsal against real Redis.
- **Not a privacy or security review.** Content keys are not encrypted. Addressable collections are still stored in plaintext base64/gzip, exactly as the monolithic state is today, so this changes the *read cost and blast radius*, not the confidentiality of stored data. Encrypting per collection is a separate decision that this layout would make easier, not one it makes.

## Conclusion

The layout is sound and the benefit is large and measured: a single-collection read costs a few percent of the current read. It is **not** a drop-in change — it needs a dual-write soak, a backup/restore proof against a real store, a reviewed retention run against a real key space, and then a per-route switchover. It should not be activated until those exist and until someone has reviewed the security-material boundary above.
