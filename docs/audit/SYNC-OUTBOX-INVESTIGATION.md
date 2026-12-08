# Hosted outbox — investigation and implementation gate

Initially reviewed against `a3b776a` on 2026-11-23. Initial reproductions used synthetic fixtures only; later sections describe subsequent code changes. No production data or live browser storage was inspected or changed. This is not a secure or durable offline implementation and is not a migration authorization. Later sections supersede earlier descriptions of replay behavior.

## Selected generated runtime containment

The repository still retains the pre-v6 `v6/src/sync.js` for historical and
standalone-server reference. It has a different session API and predates the
paused legacy-outbox recovery boundary, so it must not silently re-enter the
selected hosted/Capacitor runtime. `v6/test/bundle-boot.js` now has **45**
checks that pin all three checked assembly inputs — the shared test module list,
`tools/sync-lovable.mjs`, and `v6/build.py` — to exactly one `sync6.js` and no
`sync.js`. It then boots both generated HTML artefacts and proves they carry the
`sync6` marker, expose its receipt-only held-work confirmation path and
session-release path, omit the legacy open/end-session API, and do not contain a
generic state `PUT` in `attemptOutbox()`.

Named negative controls show the check is load-bearing: adding `sync.js` to the
Lovable/static builder fails its selected-runtime assertion, and removing the
`sync6` marker from the public artefact fails its artefact assertion. This only
prevents an accidental builder/module regression. It does **not** encrypt a
legacy box, authorize or recover its contents, make replay safe, revoke cached
older artefacts, or establish offline clinical safety.

## Generic write-receipt ledger containment

The current hosted generic `PUT /api/state` accepts an optional operation ID,
binds its SHA-256 batch digest to the authenticated actor and stores the compact
outcome receipt in the same cloud save as the processed batch. An exact retry
receives a receipt-only duplicate acknowledgement; a changed batch or another
actor using that ID is refused. `GET /api/state/receipt` is actor-bound and
reveals only known/unknown plus bounded outcome metadata, never patch contents.
The selected `sync6.js` client creates a fresh 128-bit ID with synchronous
`crypto.getRandomValues` before each request, retains it in-page only for that
exact request batch, and copies it into a held box only after that request's
outcome becomes unknown. It never creates an ID after a response is lost. If
secure randomness is unavailable, it omits a receipt-bearing ID and leaves the
box unconfirmable rather than fabricating a weak key. These IDs are used only
to confirm a genuinely unknown earlier send; the client does not automatically
resend held legacy work.

A present but malformed receipt ledger now fails closed with
`state_receipts_invalid`; it is retained rather than silently reset. At 5,000
valid retained rows, the server checks an exact actor/digest-bound retry first,
then refuses a genuinely new receipt-bearing write with
`state_receipt_retention_capacity` without mutating state or evicting history.
The per-record delete-tombstone ledger has the same no-eviction rule: a malformed
ledger blocks an ID-bearing delete with `state_delete_tombstones_invalid`, and a
valid 5,000-record ledger blocks a batch needing a tombstone for a different
record with `state_delete_tombstone_retention_capacity`, before any patch in that
batch can apply. A new delete of a record that already has a tombstone can still
replace that record's retained destructive-operation identity without another
slot. This avoids turning corrupted or aged-out bookkeeping into a fresh
duplicate write or a destructive stale delete. `v6/test/collection-authority.mjs`
exercises malformed ledgers and both retention boundaries in an isolated fixture,
proving the API returns 503 without changing the snapshot or revision for the
paused write.

The selected `sync6.js` client recognizes only six received first-chunk
status/code pairs as definite no-mutation pauses: the four `503` ledger pairs
`state_receipts_invalid`, `state_delete_tombstones_invalid`,
`state_receipt_retention_capacity`, and
`state_delete_tombstone_retention_capacity`; `409 rebuild_refresh_required`,
which the handler returns before it enters the patch loop when a hierarchy
rebuild invalidates the base revision; and `413 patch_batch_too_large`, which
is rejected before any batch prefix can apply. The latter two are backed by the
isolated state-patch accounting fixture, including a stale non-empty patch that
leaves the snapshot and revision unchanged. The client retains the local diff
in the legacy box with `unknownOutcome:false`, so it is visibly refused work
rather than a possible duplicate, but does not send it again or issue a receipt
lookup. That distinction is intentionally narrow: an unrecognised code,
mismatched status, malformed response, transport loss, session change, and the
same pause code after any earlier chunk all remain unknown and use the
receipt-confirmation-only boundary. `clinical-sync` proves every allow-listed
pair, no-automatic-replay/retry behavior, and those negative controls. This is
not an authorized recovery workflow or durable client storage; the retained
legacy box is still unencrypted, best-effort browser storage and every pause
remains an operator pause.

Receipt-only legacy-box cleanup is deliberately narrower than `known:true`.
The client requires one valid, unique ID per original 1,200-patch chunk, an
exact echoed operation ID for each receipt lookup, and an exact receipt count
with `rejected:0` for every chunk; a known partial/refused, mismatched-ID or
malformed outcome remains held because the compact receipt does not identify
which individual patches may be removed. Before deleting, it compares the exact
stored box bytes again and verifies that the key is absent afterward. A changed,
unreadable or undeleted box is retained. Newly held boxes likewise recheck the
persistent key immediately before replacement and read back the exact written
bytes immediately afterward; a detected competing change makes retention
visibly unconfirmed and blocks normal sending without exposing either box's
contents. These checks detect selected replacements while receipt GETs await or
a hold is running, but local storage has no atomic compare-and-delete/
compare-and-write or multi-tab ownership protocol, so this is containment—not
tab isolation or durable recovery. `v6/test/clinical-sync.js` covers
partial/refused receipts, mismatched receipt IDs, malformed ID lists, concurrent
replacement during the checks and swallowed legacy deletion failure;
`v6/test/v6100-sync-outbox.js` covers pre-write and post-write shared-key
contention.

This is still bounded server-side bookkeeping, not an offline recovery system:
new receipt-bearing writes pause at 5,000 retained rows until authorized
retention work occurs; deletes retain a separate 5,000-record tombstone guard
for older or externally rolled-back receipt history; identifier-less/older
clients retain weaker behavior; and the receipt does not establish encrypted
browser persistence, device management, semantic clinical acknowledgement,
migration, multi-tab atomicity or a safe legacy replay procedure. The older
historical sections below that say generic writes have no receipt protocol
predate this containment and are superseded by this section.

## Reproduced with isolated synthetic fixtures

The existing `v6/test/dom` harness and synthetic notes/identities were used in memory; no real records were accessed. The following observations describe current behavior, not desired behavior:

1. With a token and a held box whose owner is set, but `AUTH.user` absent, `attemptOutbox()` sent the held patch. The current identity comparison rejects only when *both* usernames are present and unequal. A token must be bound to the authenticated principal before any replay; a client-side username by itself is not proof of the token's identity.
2. A mocked HTTP 200 containing a per-row `rejected` entry caused replay to clear the held box. HTTP success is not acknowledgement of every patch. The host can return rejected rows in an otherwise successful `PUT /api/state`.
3. After held work was created, a simulated fresh pull left no local difference; a subsequent replay transport exception called `holdWork()`, which derived an empty patch list and cleared the stored outbox. A transport failure can have an **unknown** server outcome, not necessarily a refusal or absence of a write.
4. Mocking `Store.set` to return `false` made `writeOutbox()` report `true`. The storage adapter can fall back to memory when durable storage is unavailable or full; memory is not durable across reload.

Additional code inspection: `holdWork()` replaces a single shared `carelink.sync.outbox` key with patches for the current snapshot; a different account or empty diff can overwrite/remove earlier held work. Replay sends chunks with newly generated `opId`s and deletes on selected HTTP errors. Regular `_runPush()` also clears the shared outbox after successful pushes, including after per-row refusals, and failures may leave some earlier chunks accepted. The generic hosted `PUT /api/state` handler does not use the client `opId` as a durable idempotency receipt; it can return `rejected` rows and skips some invalid patches. The specific command endpoints have separate receipt mechanisms, but those do not make generic patches idempotent. The old synthetic test that expects 403-refused work to be discarded encodes unsafe behavior and must be replaced as part of the fix.

## Required design before clinical reliance

- **Principal and isolation:** bind each operation to a server-authenticated stable account ID and installation; enforce current scope server-side on every retry and receipt read. Fail closed when the principal is unknown, changed, revoked or out of scope. Separate accounts and installations; never replace or reveal another person's queue. Define a cautious owner-confirmed process for legacy boxes with no trustworthy owner; do not automatically relabel them or erase them.
- **Persistence and encryption:** use a reviewed encrypted, per-account/per-device vault with atomic durable writes, explicit quota/private-mode failures and recovery, following [offline security requirements](../OFFLINE_SECURITY_REQUIREMENTS.md). This is not solved merely by assigning extra localStorage keys. While vault support is absent, don't describe local storage as confidential or guarantee survival.
- **Operation identity and acknowledgement:** create stable cryptographically strong operation IDs before sending, bind payload digest and authenticated actor, and store a server receipt atomically with the resulting write. Same ID and same payload must return the same result; a changed payload/actor must fail. Check current authorization on retry and receipt reads. Define an explicit result for every submitted operation; malformed, truncated, rejected or missing results are not accepted. A response-lost write remains unknown until a secure receipt confirms it. Generic patch IDs currently do not provide this guarantee.
- **Batching and conflicts:** atomically persist each operation and its state before sending; mark only specifically acknowledged operations confirmed. Preserve refusal, conflict and unknown-outcome entries and later chunks for review, without replaying accepted earlier chunks. Protect edits made while a request is in flight; avoid overwriting remote values based on stale before-state. Define explicit conflict resolution, audit and manual recovery with no clinical data in diagnostic logs.
- **Migration and rollback:** retain the legacy box unchanged until ownership, contents, integrity, durable storage and new receipt state are safely resolved. Do not auto-submit or erase ambiguous legacy work. Handle multiple tabs, crash boundaries and rollback between old/new clients; a one-way version bump or local-memory-only copy is not recovery. Do not publish private contents in Git, test fixtures or logs.
- **User-facing state:** distinguish pending, refused, conflict, unknown, locally unavailable and confirmed by the server. Do not promise automatic retry, durable storage, privacy or server receipt without evidence. Ensure the original author has a safe route to review held work without exposing it to the next user.

## Minimum synthetic test matrix

Test both normal pushes and replay: authenticated identity absent/different/revoked; legacy unowned box; two accounts and two tabs; storage denied/quota and crash at each persistence boundary; 401/403/409/422/429/5xx; mixed accepted/refused/malformed rows; more than one chunk and interruption after each chunk; duplicate and reordered retries; response lost after commit; changed payload using the same ID; simultaneous server writes and local edits; rollback and migration. Assert no cross-account disclosure or replay, no lost pending data, accurate receipts and no false confirmed/durable status. Add authenticated API tests for stable receipts, transaction atomicity, scope changes and direct/alternate transports. Device and independent security/privacy acceptance remain separate gates.

## Narrow safeguards in progress

A limited client mitigation now leaves an existing held box untouched when the current diff is empty, requires both a matching client username and a recorded box username before replay, and reports a failed `Store.set` rather than claiming the work was stored. Network and session copy no longer promises that work is safely held or will reach the server. Synthetic checks exercise missing/unowned identities, empty diffs and failed storage for thrown network and HTTP service failures. Targeted outbox (23 checks), bandwidth (14), clinical-sync (13) and session tests (31), the full `npm run test:all`, bundle synchronization, `npm run build`, repository-only privacy and `git diff --check` passed. Repository-only privacy does not compare identities against the authorized workbook. This does **not** bind the token to the username, solve concurrent/cross-account overwrites, retain HTTP refusals or partial acknowledgements, provide idempotency or recovery, encrypt the outbox, or guarantee the saved box survives. Existing risky replay and clear paths still operate. No clinical workflow should be re-enabled based on these safeguards. No live records were tested.

## Further narrow containment

A later client change retains the original legacy box on replay HTTP refusals, HTTP 200 per-row refusals, malformed acknowledgements and response-loss errors; it also stops unrelated normal pushes from clearing a stored box. A hold attempt will not knowingly replace an unreadable, unowned or different-account box and warns that the current changes are not in that box. Synthetic tests cover 401/403/409/422/429/503, partial rejection, malformed response, response loss, cross-account overwrite and an unrelated successful push. These protections are not atomic across tabs or a server-authenticated ownership check. At that stage same-owner hold operations could still replace earlier work; see the later containment below. **Automatic replay still operates**, including after a partial or unknown outcome; earlier chunks can be replayed and generic server writes have no durable operation receipts. The server does not explicitly acknowledge every accepted patch, so a replay response without refusals does not prove each patch was applied; the legacy code still removes the box after such a response, but now warns rather than showing a confirmed state. Existing clients and caches may still use older behavior. Browser storage remains unencrypted and unreliable, and preserving a box does not provide a secure recovery interface or guarantee current edits are stored. Do not rely on this mitigation for clinical work or assume the whole box is unsaved; some changes may already be present on the server.

## Additional normal-push and host accounting containment

A subsequent increment attempts to hold normal-push refusals, not just network/provider failures, and attempts to hold refused rows after an HTTP 200 if no readable box already exists. An incomplete success response is treated as an unknown outcome, with no shadow acknowledgement and no immediate queued resend. A 401 is held before session expiry and is not recomputed under a signed-out identity. If an earlier chunk was accepted before a later refusal, the whole current diff is held and the user is warned that earlier chunks may already have reached the server. A normal-push partial refusal does not overwrite an existing readable box; newer work may therefore remain only in memory. Storage is still unencrypted, so additional held data is not confidential or guaranteed durable.

A further same-owner hold check only replaces an existing readable box if the new diff contains every old patch unchanged, including duplicate occurrences. Divergent snapshots, changed same-row patches and missing old patches leave the original box untouched, with an explicit warning that not all current edits are stored and may be lost. This is intentionally conservative and may block retention of a later edit; it does not offer a recovery interface. Identical earlier patches can be extended with independent changes. The read/check/write is not atomic across tabs, the username is not proof of ownership, the existing box can still be removed by legacy replay, and older clients remain unsafe.

On the host, malformed collection entries and invalid preference keys now produce explicit rejected-row metadata instead of being silently skipped. An oversized batch is rejected before any prefix is applied, rather than silently truncating after 5,000 patches. The current browser uses 1,200-patch chunks; older or other clients submitting larger batches will receive a refusal and may not preserve their local work. The client maps an invalid-row index to its own original chunk so the rejected row is not falsely rebased. Synthetic tests cover normal 400/403/409/413/422/429/503 refusals, actual 401 expiry, malformed response, partial rejection, an existing box, 1,201-row interruption, malformed rows, and the batch limit. The full test suite, synchronized bundles, build and repository-only privacy checks passed; the latter does not compare identities against the authorized workbook. These changes **do not** provide per-operation acknowledgements or atomic durable receipts: field sanitization and other paths can still silently modify/omit values, earlier chunks can be resent, cross-tab races can overwrite boxes despite the same-owner containment, and cached old clients retain the old behavior. They are not a safe recovery protocol.

## Isolated storage experiment

An encrypted IndexedDB snapshot primitive is under synthetic test in [EXPERIMENTAL-ENCRYPTED-QUEUE.md](EXPERIMENTAL-ENCRYPTED-QUEUE.md). It is not connected to the application, does not access the legacy box, does not authenticate the caller or managed device, and does not implement server receipts or migration. It is not approved for real data.

## Automatic legacy replay paused (uncommitted increment)

`attemptOutbox()` no longer transmits or deletes any readable legacy box: the generic endpoint cannot prove individual application, and replay could repeat a write after a lost response. The status chip continues to warn when a later successful read reports connectivity, and a failed hold remains visibly at risk even after a successful poll. The separate live-update indicator also warns of unconfirmed work rather than showing a reassuring green live state when a readable box or storage failure is known; its refresh state is unchanged. No held content or account identity is shown in these warnings. The browser box is preserved, not recovered; staff must not clear browser data or assume the work is unsaved, and should arrange authorized review. There is **not yet a safe operational recovery interface**, so this pause trades automated recovery for non-destructive containment. Legacy cached clients can still run older replay logic.

A failed/unknown normal push clears the concurrent-edit flag before returning, preventing an immediate recursive resend from the same invocation. The later paused-retry increment below also blocks subsequent normal pushes when held work, a storage failure or an unknown outcome is known in this client. It does not protect a different or older tab. Normal pushes still lack receipts and may silently transform or omit fields; no success status is proof that all data is correct. Held and newer work can still be lost if local storage fails, is evicted, or a divergent/cross-tab write cannot be held. The AI settings/probe use raw connection state for model-service availability, not as proof of a save; other consumers still need review. The username is not authenticated ownership and local storage is unencrypted. Do not treat this increment as a safe queue, clinical release or complete item 1.

Synthetic tests cover the no-send/no-delete behavior across reload and different or unknown users, status after a successful poll, painted live-indicator warning without held content, preserved original bytes, storage failure status and no immediate recursive resend after a concurrent edit and an error. The full `npm run test:all` passed after the live-indicator update, as did both bundle builds, `npm run build`, repository-only privacy check, `npm audit` and `git diff --check`. Two date-dependent synthetic demo assertions were fixed to evaluate at their respective dataset generation dates. These do not prove actual device persistence, real server receipt, recovery or privacy; the full privacy check was blocked because the authorized workbook was unavailable and the identity comparison was not run.

## Fail-closed legacy read containment (uncommitted increment)

A checked storage read now distinguishes a missing outbox key from persistent-storage access failure or malformed/empty legacy contents. The hold path refuses to replace data when it cannot check it, and the sync and live-update indicators warn without displaying the contents or owner. A storage failure remains a warning after access returns; restored read access does not prove that later edits were retained. A new empty `patches` array in an existing stored box is treated conservatively as invalid rather than cleared. The ordinary general-purpose storage adapter still has its legacy fallback behavior; only the outbox uses the checked read.

The office-command preflight and post-save check also block when the outbox is unreadable or retention has failed, as does the administrator refresh-after-write path. A restored-network toast no longer asserts shared sync is active merely because the browser reports connectivity. Synthetic tests cover invalid JSON, empty values, invalid box shapes, a thrown read hidden by the old adapter, preservation after access returns, a prior unrelated storage failure, a preflight read failure, the admin refresh guard and the network-restored message. The outbox test passed 68 checks and clinical sync passed 15 groups. The full `npm run test:all`, synchronized bundle builds, `npm run build`, repository-only privacy, `npm audit` and `git diff --check` passed; no authorized-workbook identity comparison or physical-device test was run.

This is not account isolation, recovery, or atomic storage: another tab can still change the key between the check and write, the legacy box is unencrypted, some current edits can remain only in memory, and the warning cannot detect eviction, rollback or data already lost. `loadOutbox()` and `heldOutbox()` still return no box/count for unreadable data, so callers must use `unconfirmedOutbox()` when making safety decisions. Reads, cached older clients, device behavior and all alternate write paths still need review; clinical use remains paused.

## Paused normal retries and refresh protection (uncommitted increment)

After a generic push refusal, incomplete response or transport exception, an in-memory unknown-outcome flag prevents later timer, manual, reconnect and queued normal pushes from resending the diff with a fresh operation ID. Known held boxes, unreadable storage and failed retention also pause these sends. Polling stops while work is unconfirmed, and a poll already in flight is discarded if work becomes unconfirmed before it returns. Inline, paged and fast snapshots are refused when unconfirmed work and local edits coexist; a paged or fast pull started clean also refuses adoption if edits arrive during the read. Delta catch-up defers if an edit arrives during the request rather than rebasing it away. Synthetic reference-import actions refuse to start when local work is pending or unconfirmed, so they do not knowingly commit before a blocked refresh. A partial refusal can now pause an unrelated queued preference change; the UI warns that later edits may exist only in memory. This is an intentionally conservative operational interruption, not retry or recovery.

The flag is **memory-only**. A restart, eviction, storage failure, old cached client or different tab can lose or bypass it; an unreadable or missing box is not a durable receipt. In particular, a lost response after the user reverts all local changes may leave no persistent outbox at all. A full pull begun with pre-existing local differences and no known held/unknown work can still replace them, and sign-out resets the sync shadow; safe account-transition preservation remains unresolved. The generic endpoint now has actor/digest-bound receipts only for identifier-bearing writes; it remains neither device-bound nor a proof that legacy/no-ID writes or every transformed field applied exactly, so an apparently successful response is not general proof of exact application. Other commands, direct API clients, cross-tab writes, sign-out/account transitions, storage durability, rollback and recovery must be separately solved and tested. Do not enter real clinical work or delete browser data based on this mitigation.

Synthetic coverage includes manual/poll/reconnect retries, queued edits after partial refusal, lost responses after local reversion, no mutation of the held box, concurrent paged/fast reads, in-flight polls and delta catch-up. A password-gated placeholder is not sent as a generic workspace patch. The outbox test passed 79 checks, clinical sync 15 groups, and the full `npm run test:all` passed after updating the synthetic import fixture to finish its pending save before importing. Both bundle builds, `npm run build`, repository-only privacy, `npm audit` and `git diff --check` also passed. These tests do not establish real-device behavior, durability or production authorization; the authorized-workbook identity comparison was not run.

## Synthetic server receipt trial

[SYNC-RECEIPT-TRIAL.md](SYNC-RECEIPT-TRIAL.md) records an isolated, default-off server experiment that atomically commits actor-bound receipts and version-checked synthetic booleans. Its batch format is exercised by a test-only journal bridge; that bridge does not authenticate receipts. It does not apply real patches or connect to the application or legacy outbox. Simulated post-commit response loss and CAS races are tested through the authenticated hosted handler. Production generic sync still has no such receipt protocol.

## Next safe step

Implement and test a bounded, fail-closed replacement protocol and non-destructive legacy recovery before re-enabling paused clinical actions. Until then, avoid treating the existing outbox as durable, secure or proof of receipt. Existing records must not be cleared to make tests pass. The previously preserved pre-sync Git stash is not visible in the reconstructed checkout; its contents have not been verified or recovered.

## Indexed processing outcomes

The hosted generic PUT now supplies an indexed `results` entry for every submitted patch and includes the input index on each refusal. The updated client validates complete, unique, consistent indexes whenever the host supplies them, and maps a refusal to the original input instead of trusting response identifiers. A malformed or inconsistent response remains unknown and triggers existing held-work handling. Older servers without `results` retain their previous compatibility path. Non-admin self-profile writes containing privileged or server-managed fields are now rejected in full rather than silently stripping those fields while acknowledging accompanying edits.

`processed` means only that the legacy patch loop processed the input. It is not a durable idempotent receipt, does not guarantee that every field survived legacy transformations, and cannot distinguish a lost response from an uncommitted request. Automatic recovery, per-operation receipts, encrypted persistence, multi-tab recovery and legacy migration remain to be implemented. Synthetic tests cover indexed mixed outcomes, a duplicated record ID, malformed account fields, missing/duplicate/mismatched response indexes and retained local work.

## Snapshot and session-transition containment (uncommitted increment)

Active full-snapshot refreshes now refuse replacement when the local workspace has pending edits, even without a known outbox. Sign-out and inactivity/server expiry mark a memory-only transition guard if an initialized workspace has pending edits or an in-flight save, read, clinical command or hosted activation; subsequent online sign-in in that tab is paused. Account switching refuses to begin while work is at risk, and preserves a concurrent edit if one appears during sign-out. Hosted activation stages changes on a copy rather than modifying the live workspace, avoids restoring a stale copy over concurrent edits after failure, and refreshes the server's projected state after confirmation only when replacement is safe. If the Chief session changes during activation or refresh, it releases no credential pack. Confirmation can still succeed while refresh is refused; the existing workspace remains pending review.

Full, paged and fast snapshot reads, delta catch-up and polling discard responses when the session token changes. A stale HTTP 401 cannot expire a newer token; stale push responses do not rebase or place the newer workspace in the earlier account's held box. A push interrupted by a session change is treated as unknown, not as a confirmed failure or save. The sign-in pull, heartbeat and sign-out have additional token checks, and the password-gated refresh avoids signing out a different session. These checks do not cover every asynchronous command, concurrent login attempt, or reuse of the same token as a session identity; they do not provide cross-tab synchronization or authenticated ownership.

Hosted sign-out, expiry, failed switch and password-gated failure avoid the particular `DB.save()` call after token removal that could persist the entire workspace. **This is not a general storage privacy fix:** `DB.persistState()` still writes the whole hosted workspace for smaller datasets, other paths (including pre-activation setup/reset), existing copies, old clients, browser caches and outboxes need separate review. Expiry records remain only in memory in these hosted paths; this is not a reliable audit ledger. Reload or tab closure bypasses the memory-only transition and unknown-outcome guards, and a missing browser outbox cannot prove that no work was lost. No secure recovery or durable receipt exists, and the older description above of refresh/sign-out limitations describes the earlier increment, not proof that recovery is now solved.

Synthetic coverage exercises delayed refused and accepted activations with concurrent edits, session switch and actual 401 during activation refresh, snapshot/delta responses after token change, stale 401, delayed push outcomes, sign-out races and inactivity. These are in-process tests, not validation on actual devices or a multi-tab ownership protocol. Do not use these mitigations as evidence of clinical readiness or clear existing data to bypass a pause.

Validation for this increment: `npm run test:all` passed after adjusting the synthetic hosted fixtures to settle pending work before activation and calculate caregiver expectations from the pre-activation synthetic data, rather than from the Chief's newly scoped projection. The legacy CSV-import fixture is exercised in a separate unsaved copy because its generic patient create is refused by the hosted enrolment boundary. Outbox coverage passed 98 checks, hosted-client coverage 26 checks, and the independent v670 governance test 17/17. Both generated HTML bundles were rebuilt and matched; the application build, repository-only privacy guard and dependency audit passed. The authorized-workbook identity comparison and actual-device validation were not run.

## Tab reload warning marker (uncommitted increment)

When this client knows a generic save outcome is uncertain, or detects work at risk during a session transition or best-effort exit, it now attempts to place a single non-sensitive `1` marker in tab-scoped session storage. A later reload in the same tab checks that marker before session resume, startup, explicit full pulls and online sign-in; known marker state also pauses normal sync. It never automatically removes the marker or stores the work, account identity, token, or a receipt in that marker. Clean sign-out does not create it. Synthetic tests cover reload, direct pull, unknown response, exit and failed session storage.

This is a warning and pause, **not recovery or reliable persistence**. Storage may fail, be cleared or evicted; other tabs, older clients, cloned tab state, crashes before marking, and closing the tab remain unsafe. A reload may already have lost in-memory edits, even if the warning survives. No safe review/clear interface exists; a legitimate user can be blocked until authorized review. Existing stored outboxes are unencrypted, and the marker does not identify ownership or prove whether the host committed anything. Earlier sections describing an exclusively memory-only transition guard predate this best-effort increment.

## Clinical and devotion command response containment (uncommitted increment)

The shared browser command path captures the originating token, account identity and session object. It checks these after preflight and after the command response: a changed session stops an unsent action, while an in-flight action is treated as potentially committed, its response is not applied to the new workspace, and the best-effort transition-review marker is set. A replacement session for the same account is also refused. The marker can block legitimate use and has all of the limitations described above; it is neither a receipt nor durable recovery. Same-object mutation or reuse of all captured session values, other asynchronous workflows and older clients are not covered.

Before applying a successful clinical or devotion acknowledgement, the client validates its entire response envelope, including revision, patch shapes, duplicate receipt-only semantics and duplicate patch keys. An incomplete or malformed acknowledgement is reported as unconfirmed without applying partial patches or advancing the revision. This does not establish that the host did not commit, nor validate every field's authorization or content. A later increment holds one unconfirmed devotion/minutes request ID and exact payload in the open page and prevents a different staff action until an exact retry is confirmed; see [the integrity note](DEVOTION-COMMAND-INTEGRITY.md). This memory-only containment is lost on reload, tab closure or crash, and is not durable recovery. Clinical command IDs and payloads are not durably retained either. New recovery heads bind the devotion collections and receipts; historical heads and complete rollback remain unprotected, and no approved minutes-correction workflow is supplied. Do not use these changes as evidence of durable recovery or production readiness.

Synthetic tests cover session changes during preflight and during successful or failed clinical/devotion responses, same-account session replacement, and malformed success envelopes. They do not exercise real accounts or devices.

Verification: the targeted clinical-sync suite passed 22 synthetic policy groups, and the devotion API/UI tests passed. The first full suite reached the ink test and exposed a timestamp-sensitive comparison: two `record()` calls supply their own capture times. The test now supplies identical synthetic metadata to compare the preserved mark; its 56 checks and a complete `npm run test:all` rerun passed. The bundles were synchronized and matched; `npm run build`, repository-only privacy, dependency audit and `git diff --check` passed. The full privacy comparison and physical-device testing were not performed.
