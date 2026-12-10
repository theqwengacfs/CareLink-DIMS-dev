# Setup and audit preservation containment

This development increment preserves data rather than claiming a recovery solution. It has not been deployed or independently approved.

## First-run setup and reset

The old public reset endpoint treated a malformed online state as evidence that it could be erased and also replaced a readable unactivated state. Activation status cannot be inferred from corrupted data, and an unactivated installation can contain records. `setup/reset-first-run` now returns a non-destructive refusal regardless of whether the store is missing, unactivated, activated or corrupt. The browser no longer offers a reset button; its old action only warns and does not clear browser data, credentials, in-memory state or the outbox. Incorrect sign-in and KV error messages no longer advise a reset.

The setup endpoint creates a state only when the primary snapshot is confirmed missing. It refuses even authenticated forced recommissioning of any existing state. This can block a genuinely empty but already-created or interrupted installation, intentionally requiring an authorized review; no automatic clearing or migration is provided. Failed login against a missing root does not create a blank root that would block initial commissioning. A CAS race test verifies that a concurrently created root is not overwritten. This does not prevent an operator or other storage tool from changing or deleting the store, does not verify a backup, and does not secure every other state replacement or operational workflow.

## Malformed audit fields

The full-snapshot loader refuses explicit non-array top-level or database audit fields with `kv_audit_invalid` before they can be normalized or written back. Missing fields in legacy snapshots retain their previous compatibility default. This may block access to an otherwise readable installation until authorized repair; it does not repair or remove data. It also blocks exact command receipt retries for malformed full snapshots.

The check covers loads of plain, compressed and intact sharded snapshots. Head-only authentication, polling and metadata operations may not load the full snapshot. Later changes reject explicitly malformed head audit, refuse over-capacity writes, and limit damaged-shard reconstruction; see [the sync recovery increment](SYNC-RECOVERY-AUDIT-INCREMENT.md). Simultaneous rollback of manifest and shards remains undetectable, and no complete append-only audit, backup, retention or restore service exists. Client-side containment cannot revoke old clients or saved data.

## Synthetic evidence

`v6/test/audit-state-preservation.mjs` checks malformed top-level and database audit fields in plain, gzip and sharded values; refused reads, commands, setup and reset leave the tested root and shards intact. It also tests absent legacy fields, existing/incomplete installations, forced recommissioning, missing-root login, fresh setup and a competing CAS write. The KV recovery fixture confirms the old reset button/action cannot clear browser work and that a malformed synthetic root is preserved. Tests use isolated fake accounts and an in-memory provider, not live data or devices.

The full `npm run test:all` suite passed after this increment, including the new audit-preservation fixture. Targeted clinical, devotion, SOAP, equipment-loan, security, entry and KV-recovery tests passed. Both bundle builders, production build, repository-only privacy, dependency audit and diff check passed. The authorized-workbook identity comparison and real-device or operational recovery tests were not run.
