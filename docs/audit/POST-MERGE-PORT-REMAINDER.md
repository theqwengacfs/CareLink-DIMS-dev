# Porting the rest of the branch: what is now on `main`, and what still is not

`docs/audit/MAIN-137-INTEGRATION-REVIEW.md` recorded that three items were ported
onto `main` (takeover lease hand-back, write fence, nine-domain Android backup
policy) and that everything else the branch held stayed in Git at `29fb9b4`:
service-worker shell guards, the non-mutating `tools/dev-restore.sh` diagnostic,
offline-credential pauses, setup staging, and the earlier `MAIN-1xx` notes. This
note closes that list item by item.

## Applied on `main`

| Item | Where it now lives | What it changes |
|---|---|---|
| Service-worker shell guards | `public/sw.js`, `v6/test/service-worker-behaviour.js`, `v6/test/service-worker-http.cjs` (new, in `test:all`) | A live shell is cached only when it is a same-URL `200`, not redirected and `text/html`; only the three entry paths fall back to the shell; a live 3xx/4xx is passed through instead of masked; the worker reads its own versioned cache only; a worker whose shell could not be stored refuses to activate, so the older working shell stays in charge. Cache `v33` → `v36`. |
| Restore helper | `tools/dev-restore.sh`, `v6/test/dev-restore-safety.cjs` (new, in `test:all`) | The default is a read-only diagnostic. `--apply <branch>` moves HEAD and the index only (`--mixed`; the working tree is never written) and `--install` is a separate explicit step. A branch argument without `--apply` is refused. |
| Offline-credential pauses | `v6/src/offline_signin.js`, `v6/test/offline-signin.js` | Credential creation and use were already paused on `main`; now `touch()` cannot extend a legacy record's shelf life, erasure still removes one named account but refuses to rewrite a store it could not parse, and `recordFor()` accepts only a record with non-empty string digest and salt. |
| Setup staging | `v6/src/dev_console6.js`, `v6/src/entry6.js`, `v6/test/setup-staging-preservation.cjs` (new, in `test:all`) | Commissioning builds a detached candidate, never rewrites the live document or device storage before the request, refuses beside a session or held work, requires an explicit Chief password, and fences an unconfirmed outcome with a screen-level disclosure. See the deliberate difference below. |
| Earlier `MAIN-1xx` notes | `docs/audit/MAIN-1xx-INTEGRATION-REVIEW.md` | Already present on `main` as documentation; nothing further to port. They describe the state of the older line and are left as history. |

## Deliberate differences from the branch

1. **Device-only commissioning still works.** The branch paused it outright
   (`Device-only setup is paused to preserve existing data`). That is a product
   decision, not a safety repair, and `main` still exercises the device-only
   path end to end in `v6/test/v66.js` and the exports that depend on it. The
   destructive part was the *manner* of commissioning, not its existence: the
   live document was reset and persisted before the request and an old snapshot
   restored on failure. That is what is gone. The device-only path now builds
   its candidate in memory and writes once, at the end, only if the workspace is
   unchanged. If the product decision is to pause device-only setup after all,
   it is one guard and one test fixture away.
2. **`forget()` still erases.** The branch made erasure a no-op, which would
   leave an indestructible credential on a shared device after the user asked to
   remove it. The risk the branch was pointing at - a read/modify/write of one
   shared `localStorage` document discarding unknown data - is addressed by
   refusing to rewrite a document that does not parse, not by refusing to erase.
3. **The setup screen matters as much as the thrown error.** The branch set
   `_setupUnconfirmed`; `renderOnboarding6()` now also says *Setup outcome
   unconfirmed* on both the setup card and the "checking the shared source"
   placeholder, because that is where a hosted browser lands after a failure.

## What is still not done

- The unconfirmed-outcome fence is in page memory. A reload, another tab or an
  older client still offers setup again; only the shared installation's own
  state stops a second commission. A durable, cross-tab outcome record is not
  designed.
- No real multi-tab browser race, server-side concurrency test, provider
  failover, or response-loss injection was performed. All evidence is synthetic
  handler, storage and loopback HTTP.
- The other branch work listed in the `MAIN-137` note but never ported
  (pre-reconciliation `api/` extractions, the older `role_consoles`/`views_*`
  implementations and their tests) is not re-applied; `main`'s own
  implementations are canonical. `29fb9b4` remains the record.
- No clinical, security, privacy, accessibility, device or authorized-workbook
  acceptance was performed, and none of this is a claim that the deployment is
  production-ready.
