# Session handoff — current boundary and remaining safety gate

Status: **partially implemented, not a production security approval**. CareLink
now has an explicit password-authenticated takeover for a single active account
session. It does **not** make browser tab closure reliable, recover work from a
previous browser, or close the remaining multi-device and real-device review.

## What production now does

- **Explicit online logout** stores session revocation before attempting an
  owner-checked compare-and-release of the account lease. If that release cannot
  be confirmed, the signed, device-bound owner can retry it; no later owner can
  release a newer lease.
- A second device is **refused by default**. After it presents the current
  password, it can explicitly choose *Sign out the other browser and continue*.
  This is a deliberate `takeover` login request, not an automatic winner or a
  wait room.
- The server atomically replaces the account lease on the writable primary and
  records the losing session ID in `revokedSessions` in the same state write.
  Routes using `getSession()` reject that revoked ID, including the stateless
  signed-token/replica-lag path. The older browser receives
  `session_superseded`, rather than a misleading generic sign-out message.
- A signed token is still bound to the password-verified browser's HttpOnly
  same-origin device proof. Its role, device approval and account status are
  refreshed from current server records; a token does not retain old Chief
  authority after demotion or remain usable after account/device revocation.
- A successful activity beat returns and the client installs a replacement
  signed token, preserving the fifteen-minute active-session window without
  rewriting the full cloud snapshot for every heartbeat.

A takeover releases the earlier client's lease before it can reserve its own
(the lease is taken with `NX`). If the replacement then loses its compare-and-set,
the earlier owner's exact lease value and age are handed back, so a refused
takeover cannot leave the account unowned; the error says the earlier session was
not confirmed. Writes are also fenced: `saveCloudState()` verifies on the
writable primary that the acting session still owns the account lease before any
shard, manifest or root write, refuses with `401 session_superseded` when another
session owns it, re-takes a free or lapsed lease for the still-valid session, and
fails closed when ownership cannot be read. That check costs one cached lease
read per writing request.

The executable evidence is deliberately interaction-level, not source-text
only: `v6/test/session-and-single-client.js` has **72 checks** for conflict,
takeover, explanation, owner-safe release/retry and token renewal. Its
real-handler revoked-token matrix now denies the retired browser at representative
active reads, receipts, exports, administrative routes, heartbeat and mutations,
and proves those denied commands leave the shared snapshot unchanged. It also
proves that the explicitly idempotent stale-logout acknowledgement cannot release
the newer browser's owner-bound lease. Disabled workspace-flow routes deliberately
hide before a state read and return 404; the matrix asserts they cannot become
successful through a retired token, but does not present that deployment gate as
authenticated-route proof. `v6/test/signed-session-boundary.mjs`
has **11 checks** for stateless signed-token HMAC, device binding, live role,
account and device revocation. The same suite drives both takeover commit orderings behind one-shot primary
barriers — an earlier window that commits first leaves the account held (and a
third browser still refused), a takeover that commits first refuses the delayed
write with `409` and leaves the stored configuration unchanged — and checks the
write fence: a foreign lease refuses the save with the root unchanged, a read is
still served, and a free lease is re-taken so the next write succeeds. Both
suites run in `npm run test:all` against the real API handler and its KV contract.

## Boundaries that remain open

- The browser cannot reliably distinguish closing the last tab from reload,
  navigation, a crash, process termination, mobile suspension or a network
  outage. `pagehide` and an idle hidden page make a **best-effort** keepalive
  release request only. Back/forward-cache navigation does not release. Do not
  promise that closing a tab signs out immediately.
- Takeover retires access; it cannot prove that drafts, held work or an
  unencrypted legacy queue on the other browser were saved. Never clear browser
  storage or silently discard that work as part of handoff.
- The current checks cover the shared state/session path. A complete security
  review still needs to inventory every authenticated command, export and future
  file endpoint for the same revoked-session and scope boundary, and to analyse
  in-flight work across concurrent instances.
- The write fence does not cover reads, presence heartbeats, lease writes,
  per-record collection commits, isolated-trial operation batches or the
  auth-metadata save used during login, beats and logout (the new session
  deliberately takes the lease as it signs in). The ownership answer is cached
  for about three seconds, so a superseded session could still commit inside that
  window, and a failed hand-back or a racing third client can still leave the
  account unowned.
- Synthetic success is not acceptance on a Samsung tablet, desktop browser or
  real account. It also is not clinical/privacy approval.

## Remaining conditions before treating handoff as finished

1. Keep takeover an explicit current-password action with clear disclosure that
   the other session will lose access and unsaved work may remain there. Do not
   bypass device admission, temporary-password, revocation or rate-limit rules.
2. Keep auditing current and future authenticated routes so no endpoint bypasses
   `getSession()`/current revocation checks. A real-handler matrix now covers
   representative active stale-token reads, mutations, exports, receipts and
   commands, and confirms no denied probe changes the shared snapshot. Extend it
   whenever a route is added; test enabled production referral flows and requests
   already in flight under their approved deployment and device review.
3. Preserve owner-safe behavior for simultaneous takeovers, duplicate logins,
   retries, delayed logout/heartbeat, password changes, provider outages and
   lost acknowledgements. Fail closed if primary ownership cannot be verified.
   A failed takeover must hand the earlier lease back; a write must not commit
   for a session that no longer owns the account. Both orderings and the write
   fence are asserted, but multiple instances, provider failover and requests
   already in flight at replacement time remain unproven.
4. Do not promote a best-effort unload beacon into a definitive logout. It must
   not log out on refresh, navigation, back/forward cache, backgrounding or when
   another tab owns the account.
5. Perform target-browser/device and security/privacy review, with rollback and
   user-support procedures, before treating the mechanism as complete.

Until then, use explicit **Sign out** or the disclosed **takeover** control;
do not rely on browser closure as session release.
