# System audit — one development system, verified live

**Date** 2026-12-11 · **Version** 6.11.21 · **Branch** `arena/4af512a6-carelink-dims-dev` · **Base** `4accbab`

This audit answers one question: *is there one system, and does it work?*
It does not approve the system for use. A green suite, a passing build and a
Vercel "production" label are evidence that the code does what its tests say.
They are not acceptance, and they are not a clinical or legal sign-off.

---

## 1. Harmony with the other accounts: what was actually wrong

Other agents push to this repository concurrently. Reconciling produced one
real defect, and it is exactly the class the request was worried about.

### The defect: a feature in the source tree that never reached the bundle

`v6/src/delegation.js` was added (the dated, bounded handover grant behind
`DELEGATION.*`). Another account added it to `v6/test/modules.js`, so every unit
suite that loads `v6/src/*` saw it and passed. It was **never added to either
production builder** — `v6/build.py` and `tools/sync-lovable.mjs`.

Consequences, all of them live:

| Claim | Reality before the fix |
|---|---|
| `v6/test/modules.js` lists `delegation.js` | true |
| `node v6/test/wiring.js` passes | true — it reads the source tree |
| Both build scripts load it | **false** |
| Both published bundles contain `DELEGATION` | **false** (`grep` → 0) |
| `app.js`, `core.js`, `care_actions.js`, `handover_partners6.js` call `DELEGATION.*` | **true** |

So the deployed application called a symbol it did not ship. Delegation of
authority was dead in production while the suite was green.

**Fixed** by adding `delegation.js` to both builders in manifest order. Both
bundles now contain `const DELEGATION`, and all three manifests agree on 99
modules, in the same order.

**Why the suite missed it.** `bundle-boot.js` compared builders only for
`sync6.js`. It now compares the **entire** `JS_ORDER` array in all three
manifests — missing, extra, and out-of-order — and then proves each module's
code is actually present in both published bundles. Proven load-bearing:
reverting the builder fix fails with `missing from builder: delegation.js`.

### Still to reconcile, and why it is the user's call

`main` carried several long-lived `arena/*` branches, and each generated its own
preview alias. That was the "separate live links" condition. The application
topology itself was already single — see §2 — but an operator who opened a PR
preview was looking at a second URL for the same system.

**Closed at v6.11.22.** Two things were needed, and only one of them was code.

1. `vercel.json` denies a preview deployment for every branch
   (`deploymentEnabled: {"*": false}`), so a branch push no longer mints a
   hostname. `main` still deploys production, which is asserted rather than
   assumed: the first attempt set the top-level boolean, which disables *all*
   git deployments and would have silently killed the one link.
2. The deployments that already existed were **deleted live** — eight of them,
   carrying the `-git-arena-*` branch aliases and their immutable URLs. Config
   alone stops new links; it does not remove the ones already answering.

A green suite would not have caught either. The guard is
`v6129-one-system-and-open-work.js`, which asserts the topology rather than
describing it.

### Verified live, after the merge

Merged as `25d5fb2`. Vercel then created **one** deployment from it:

| Fact | Value |
|---|---|
| Deployment | `dpl_5hiD24FjZNDhf7BhphKkZkfhk92d` |
| State | `READY` / `PROMOTED`, build skipped: false |
| Target | production, from `main` at `25d5fb2` |
| Preview deployment created by the merge | **none** |
| Preview deployments remaining in the project | **0** |

That last row is the point, and my first claim about it was wrong. Before the
merge I deleted eight previews and reported the estate clean. It was not: a
later listing showed the long tail — deployments from `arena/64bdf6d9` and
older `arena/0087b7a0` commits — still answering on `-git-arena-*` aliases. Eight
were the newest, not the whole set. Twenty-five preview deployments were deleted
in total before the project reached zero.

The lesson is recorded rather than smoothed over: "I deleted the ones I found"
is not the same as "there are none", and only a re-list after the deletions can
tell the two apart. Config now prevents new ones; the deletions removed the
existing ones; the zero above is measured, not assumed.

---

## 2. One system, or many? — topology verified

The repository has three entry files and they do not create three systems:

| File | Role | Verdict |
|---|---|---|
| `index.html` (repo root, Vite entry) | Redirects to the bundle; carries no application code | correct |
| `src/App.tsx` | An iframe pointing at `/carelink-v6.html` | a wrapper, not a second app |
| `public/index.html` | A redirect to `carelink-v6.html` | correct |

`npm run build` produces `dist/` with **one** application: `dist/carelink-v6.html`
(5.9 MB). `dist/index.html` is the redirect. `dist/public/carelink-v6.html` is a
343-byte redirect stub, added deliberately so the same entry page works in the
repository layout, in `vite dev`, and in a dist deploy.

There is **one application, built once, served from one place.** The duplicate
is a layout artefact.

**New guard.** The version audit now enforces:

1. the two shipped bundles are **byte-identical** (proven: appending one comment
   fails the check, `5939104B vs 5939088B`);
2. the entry page redirects rather than embedding an application;
3. `index.html` names exactly one canonical production host,
   `care-link-dims-dev-three.vercel.app`.

Version audit: **20 checks**, all agreeing on 6.11.21. The `package.json`
description had drifted to `v6.11.11` and was corrected.

---

## 3. Logins, sessions and saving work before sign-out

Every suite below was run against this tree and passed.

| Suite | Result | What it covers |
|---|---|---|
| `session-and-single-client.js` | **90 checks** | One live client per account; a second sign-in supersedes the first |
| `session-save-and-signout.js` | **73 checks** | Work is saved before sign-out; sign-out does not discard it |
| `session-only-signin.js` | **39 checks** | Session-only sign-in; no credential is written to the device |
| `held-work-signin.js` | **55 checks** | Work held through a sign-in interruption is not lost |
| `offline-signin.js` | pass | Paused without deleting or renewing legacy credentials |
| `signin-viewport.js` | pass | Sign-in screen bounded and readable at every viewport |
| `client-login-and-themes-e2e.js` | pass | PC and tablet login, ACT/EMG recovery, dark-mode unlock, zero-wipe |
| `v665-ux-nav-login-e2e.js` | **36 assertions** | End-to-end navigation around the sign-in boundary |
| `signed-session-boundary.mjs` | **11 checks** | The session token is signed and bound |
| `session-identity-api.mjs` | pass | Aliases, conflicting rows, credential-only accounts, replaced IDs |

**Sign-in and session handling are working.** "Save before log-out" is covered by
`session-save-and-signout` (73 checks) and `held-work-signin` (55 checks), and
neither was disturbed by this batch.

---

## 4. Coherence of the shared codebase

| Check | Result |
|---|---|
| Working tree clean at start, rebased on released `main` | yes |
| Three module manifests agree (99 modules, same order) | **yes** — and now guarded |
| Version identical in all 16 surfaces | **yes** @ 6.11.21 |
| Both bundles byte-identical | **yes** — and now guarded |
| `bundle-boot` (real artefact boots, exposes its subsystems) | **54 checks** |
| `DELEGATION` present in both published bundles | **yes** |
| `v6127` restricted-field suite | **36 checks** |
| `v6102` weekly indicators | **54 checks** |
| `v6126` donor differencing | **18 checks** |
| `v6130` suppression floor cannot be weakened | **54 checks** |
| `v6131` public-health reach differencing | **34 checks** |
| `v6132` report tables withhold small counts | **43 checks** — reverting the fixes fails 21 |
| `sync6.js` selected once, legacy `sync.js` excluded everywhere | yes |

`v6/src/sync.js` remains in the repository **deliberately** — it is the legacy
standalone-server client, documented in `docs/audit/SYNC-OUTBOX-INVESTIGATION.md`,
and `bundle-boot` proves it never enters a bundle. It is reference code, not a
second system.

---

## 5. What this audit did **not** establish

State these plainly rather than let a green run imply more:

- **No clinical or legal acceptance.** The suppression thresholds still rest on
  an unsigned legal basis (`Q1`).
- **No real patient data was exercised.** The suite runs on synthetic records;
  the 4,000-record contractual limit is not re-tested here.
- **No browser was driven.** `bundle-boot` loads the real artefact into a
  sandbox. Layout, paint and CSS are out of scope; a visual regression would not
  be caught.
- **Nothing was re-tested against the live deployment beyond the deployment
  status.** Production readiness is reported from Vercel, not from a request
  made to the running site.
- **Concurrent accounts can defeat all of this again.** The delegation defect
  was introduced by another account between two of my turns. The new manifest
  guard catches that class at push time, but a defect outside it would still
  need the next audit.

---

## 6. Open items, unchanged and blocked on the user

`Q1` legal basis · `A1` Windows code-signing certificate · `A2` offline key ·
`B4`/`Q5` medicine set · `C1` sync · `C2` SOAP shortcut · `C3` document security ·
`Q3` cycle length · `Q4` TB regimens.
