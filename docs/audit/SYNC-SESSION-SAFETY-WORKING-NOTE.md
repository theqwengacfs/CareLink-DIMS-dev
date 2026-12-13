# Sync and session safety — working increment

Status: released as v6.11.10 on 2026-12-09. This note supersedes conflicting descriptions of automatic replay and username-only ownership in older audit entries; those entries describe earlier increments and are retained as history. This is not clinical acceptance, a security certification, a migration plan, evidence of production use or evidence that any deployment behaves as tested.

## What this increment changes

- Generic saves use frozen operation IDs and patch content. Server receipts bind the credential ID and canonical username to a SHA-256 fingerprint and are committed with the state using a CAS. A complete, exact acknowledgement or typed matching receipt is required to clear an attempted copy. An absent, evicted, legacy-untyped or mismatched receipt **does not** prove that an attempted write failed and does not authorize replay. Only a copy independently marked definitely unsent may be retried, after it is marked uncertain and verified in storage, and against an unchanged revision. Explicit human comparison and revision-bound acceptance are separate from proving that the historical write occurred.
- Held copies, receipt checks, comparisons, explicit reviewed updates, save controls and releases are bound to the full in-page account, session, token and scope context. Stored copies need a verified account ID for automatic known-unsent replay and review. Storage failure, competing copies, divergent edits and unknown outcomes are retained or blocked conservatively; these copies remain unencrypted and best effort.
- Online login, token resume and unlock verify the server principal. Self rows are projected to the effective credential/directory intersection. The current server identifies sanitized user deltas as complete replacements, so removed restrictions are not silently restored from an old shadow. Fast-pack cache keys include both account ID and username. A changed self row, an ambiguous or removed identity, or a changed server-reported role/geography stops stale delta advancement and requires a fresh scoped snapshot. New server responses carry effective scope on unchanged, fast, paged and delta reads; mixed-scope parts are rejected. An explicit invalidation bit requests a complete refresh when a scoped delta could remove a formerly visible row or introduce only a fragment of a newly visible row. Hidden values and IDs are not included in that bit. These conservative checks can increase full downloads and can block use while forms, held work or actions require review.
- Clinical and devotion commands use typed, confirmation-only receipts. Equipment and referral recovery also checks the original receipt rather than replaying an uncertain action. Referral markers are checked outside the referral desk at session opening and before hosted sign-out. Delayed form, review, discharge, referral and equipment responses are checked against their initiating session and form; newer or unrelated entries are retained rather than silently redrawn or closed.
- Generic pushes now bind the complete initiating read context: after any asynchronous answer the original frozen attempt is retained in this page when the account, session, token, role, geography, status, online state, acting principal, scope flag or opening-login token changed. A replacement workspace, revision and shadow are never advanced by the old answer. A push that changes context therefore leaves work that may exist only in this page; a reload can lose it. Multi-group retries stop before the next group when the context changes, and a lost answer after the first group is retained as uncertain rather than resent.
- Activity heartbeats are bound to the same read context, so a rotated token from an old context is not installed into a replacement session that happens to retain the token.
- A refused directory row now rolls back the exact rows and shadow entries the same patch list had already applied, including the authenticated principal, instead of leaving a half-applied read. Only rows named by the list are copied, so a large scoped workspace still refuses cheaply.
- A save that settles everything the host holds resolves a stale transition-review flag left by a page exit; the flag continues to refuse sign-out while any work may remain unconfirmed.
- A scope invalidation still blocks new writes, held comparisons and known-unsent replay, but an action that was already attempted may be checked through its exact typed receipt when every other part of the context matches. Opening-login recovery remains the only path that may replay a known-unsent copy while the flag is set, and only for the verified acting principal with the opening token.

## Verification for this increment

- Synthetic: `v6/test/sync-recovery-safety.js` covers changed-context single-group pushes (success and lost response), additional in-page attempts, multi-group stop-before-next-group, multi-group lost answer, stale heartbeats across twelve context changes, held receipt checks under a scope flag, the opening-login exemption, and stale review-flag resolution. `v6/test/scope-read-races.js` covers the atomic refusal of a partly applied directory read, including a 4,000-row workspace. `v6/test/clinical-sync.js` (40 groups), `equipment-recovery-safety.mjs`, `referral-session-safety.js`, `session-and-single-client.js` (90 checks), `session-save-and-signout.js` (73 checks), `v6100-sync-outbox.js` (110 checks) and `first-password-races.js` pass.
- Full suite, run to completion on this exact patch (`npm run test:all`, log kept outside the repository): every command passed, ending at `accessibility-audit: 17 checks passed`. No `FAIL`, assertion error or failed-check summary appears in the log. Earlier attempts on intermediate patches found and fixed four real issues in this increment's code - activation stored an empty credential area list that denied every clinical record, a partly applied directory read, a heartbeat that could install a rotated token into a replacement context, and a stale page-exit review flag that refused an honest sign-out - plus five suites whose assertions had encoded the older contract. Do not treat this as a green build of `main`: `main` is far ahead in unrelated areas, and this branch was verified in isolation.
- `node tools/sync-lovable.mjs` and `python3 v6/build.py` rebuilt both bundles; `cmp` reports `public/carelink-v6.html` and `v6/LOMAMO-CareLink-DIMS-v6.0.html` byte-identical. `npm run build` passed. `npm run test:version` reports 16 checks agreeing on 6.11.9. `node --check` passes for every `v6/src/*.js` and `api/*` module, and `git diff --check` reports no whitespace errors.
- `npm run privacy:repository` reports no failed check and no detected leak; it remains BLOCKED only because this checkout is a shallow clone, so absence from all Git history cannot be proven locally.
- Real-Chromium safety suites (`npm run test:browser:safety`) passed individually on this patch: async forms, form transitions, session geography, session boundary, sync recovery, held review and referral session safety. Nothing here is evidence of production, real-account or physical-device acceptance.

## Important limits

- These guarantees require the new client and server together. Older cached clients, older servers and legacy untyped receipts do not acquire this protocol automatically. A new client accepts legacy state responses lacking the new scope envelope for compatibility; such a response cannot attest that the scope is unchanged. Rollout ordering, offline caches and version skew have not been validated.
- A retained detached attempt from a changed-context push exists only in the page; closing or reloading can lose it, and it is a warning, not a durable receipt or proof of a save.
- Invalidation depends on the server receiving the relevant delta or an effective role/geography change. It does not prove safe revocation after external rollback, a missing/incomplete delta, every permission-override or every record-visibility change. An old scoped view can remain in the open page until it can be safely replaced; this is not instantaneous erasure, a complete cross-tab protocol or a substitute for server authorization. Full multi-page reads are checked for the reported effective identity and geographic scope, not every possible authorization input.
- A missing receipt can mean eviction or a restore. Even an exact receipt does not independently prove that a later restore still contains the outcome. The 5,000-entry generic receipt retention limit and legacy untyped receipts can leave legitimate work unresolved. Comparison of current values is not historical proof. LocalStorage and IndexedDB checks are not atomic across tabs, and interrupted writes, browser eviction, older clients and device loss remain unproven.
- Clinical/devotion actions, equipment actions, and form-confirmed markers are page-only; reload or close can lose them. A referral marker retains limited recovery metadata, not a durable encrypted clinical payload. A form or pending action may block refresh or account transition with no proven in-app resolution. Do not clear browser data or claim that memory-only work is retained.
- Session-save controls are authenticated reports by a browser, not independent evidence that all work in all tabs exists on the host. Rechecking a referral marker before release is not an atomic cross-tab transaction. Session ID and username reuse, physical device compromise and unmanaged-device access remain outside these checks.
- Standalone file routes still lack per-document authorization and malware scanning. Every form handler, device/browser combination, rollback path and real account has not been examined. No real patient data, live account, production provider, physical Android device or printer was used for these tests.

## The conflict dialog now has two working answers (6.11.59)

Found and fixed: the conflict dialog offered "keep this device's copy" and
"adopt the other device's copy". The second worked. The first posted to
`api/state/resolve`, **which did not exist** - so the button did nothing, and
because the handler ran entirely inside `if (r.ok)`, it also said nothing. The
dialog stayed on screen and read as a network fault.

`state/resolve` now exists, and the rule it enforces is narrow on purpose: a
device's copy may be **added to** the centre, never substituted for it.

- Only the collections listed in `RESOLVE_ACCEPTED` are carried. `RESOLVE_REFUSED`
  (users, roles, creds, sessions, devices, passwordVault, mailboxes, tombstones,
  audit, meta, system, config, backups, settings, org) is never written.
- A row that already exists centrally is skipped, not overwritten. The centre
  wins any disagreement; this endpoint cannot change a record somebody else
  already has.
- Each carried row is re-checked against the caller's `principalScope`, so a
  device copy cannot push a patient into a county the caller cannot see.
- Deletion cannot occur: an empty collection yields no candidates. Absence on a
  device is not evidence of deletion at the centre.
- The body being superseded is retained as an inert audit entry, so what the
  device held is still readable afterwards.
- Above 256 KB the request is refused with 413 rather than truncated.
- Every skip is returned in `skipped[]` with a reason, and the client reports
  all of it - including the server's reason - instead of no-oping.

Measured: 25 synthetic checks, three of them load-bearing (removing the refusal
list, the scope re-check or the "already central" skip each makes the suite exit
non-zero). Verified against the live deployment: the route answers 401 for an
unauthenticated request where an unknown route answers 404.

This does not make recovery durable. It makes one button do what it says, and it
does so without letting a device overwrite the centre.

## Verification and rollout

Focused synthetic checks are registered as `npm run test:safety`; actual Chromium checks are registered as `npm run test:browser:safety`. The optional `test:browser:all` runner can skip when unconfigured; set `REQUIRE_BROWSER=1` to make a missing browser a failure. Full-suite and build outcomes must be recorded for the exact final patch, not inferred from an earlier deployment. Before release, independently review the current branch against the latest `main`, scope and retry compatibility with older clients, data migration, recovery, authorization and real-device acceptance. Shipping this branch does not make the rollout, migration or recovery questions above answered.
