# Publishing this branch's session-safety work onto current `main`

## Why this is a controlled port, not a wholesale merge

`main` is what Vercel deploys to production on every push. While this branch was
being developed, `main` advanced 248 commits through PRs #44–#138 on a partially
different architecture: it keeps clinical source review, sync processing and
write-receipt logic inline in `api/index.js`, whereas this branch had extracted
them into `api/clinical-source-*.mjs`, `api/sync-processing.mjs` and
`api/sync-write-receipts.mjs`. A textual three-way merge of the two lines
conflicted in 77 files (64 hunks in `api/index.js` alone) and would have produced
duplicated authorization and receipt paths — the wrong outcome for a live
deployment.

So `main` is treated as canonical and only this branch's genuinely new,
self-contained work is ported onto it:

1. **A failed takeover hands the earlier lease back.** A takeover releases the
   earlier client's lease (taken with `NX`) and only then can reserve its own. If
   the replacement loses its compare-and-set, the earlier owner's exact lease
   value and age are restored, and the error says the earlier session was not
   confirmed. Without this the account was left unowned — the earlier session
   stayed valid and the next *ordinary* sign-in was then accepted beside it, so
   two browsers were usable at once.
2. **Writes are fenced by lease ownership.** `saveCloudState()` verifies on the
   writable primary that the acting session still owns the account lease before
   any shard, manifest or root write; another owner gets
   `401 session_superseded` with nothing saved, a free or lapsed lease may be
   re-taken by the still-valid session, and an unreadable store fails closed.
   The previously dead `sessionLeaseState()` helper also called an undefined
   `readKvPrimaryValue`; it now uses the existing primary-verified
   `readKvString`. Cost: one cached lease read per writing request, named
   explicitly in the bandwidth fixture rather than hidden.
3. **Android backup policy covers every separately scanned domain.** AOSP's
   `BackupAgent.onFullBackup` scans root, files, databases, shared preferences,
   their device-protected equivalents and external storage as separate trees,
   matching exclusions against exact canonical paths. Root-only exclusions (as
   merged in #136) therefore cannot establish exclusion of the other domains;
   the source rules now exclude nine domains in both the legacy and Android 12+
   policies, with `v6/test/android_backup_rules.py` (30 negative controls)
   registered in `test:all` next to the existing containment test.

Everything else this branch held — service-worker shell guards, the non-mutating
`tools/dev-restore.sh` diagnostic, offline-credential pauses, setup staging and
the earlier `MAIN-1xx` reconciliation notes — was **preserved in Git** at commit
`29fb9b4` (and in ephemeral tarballs under `/tmp`, which are not durable) rather
than merged, because their old surrounding code no longer exists on `main`.

Those items have since been re-applied individually, each with its own tests, and
the differences that were chosen deliberately (device-only commissioning still
exists; credential erasure still erases) are recorded in
[POST-MERGE-PORT-REMAINDER.md](POST-MERGE-PORT-REMAINDER.md). `29fb9b4` remains
the record of the older line; nothing in it is lost.

## What was checked

- `v6/test/session-and-single-client.js` — **72 checks**: both takeover commit
  orderings behind one-shot primary barriers (earlier window wins ⇒ takeover
  `409`, account still held, a third browser still refused; takeover wins ⇒
  delayed write `409`, stored configuration unchanged), the existing
  current/retired token matrix, two valid-body probes where the current session's
  configuration write is accepted and the retired token's identical request is
  refused with the root unchanged, and the write fence (foreign lease ⇒ `401`
  with the root unchanged, reads still served, free lease re-taken).
- Disabling the hand-back makes the "account still held, not silently shared"
  assertion fail; disabling the fence makes the `session_superseded` assertion
  fail. Both negative controls were run and reverted.
- `python3 v6/test/android_backup_rules.py` and
  `node v6/test/capacitor-android-containment.js` pass together.
- Full `npm run test:all`, `npm run build`, the repository-only privacy scan,
  `npm audit` and the version audit are recorded in `v6/docs/BUILD_LOG.md` and
  the deployment notes. They are synthetic checks: not clinical, security, legal,
  privacy, accessibility or device acceptance, and not the authorized-workbook
  comparison.
