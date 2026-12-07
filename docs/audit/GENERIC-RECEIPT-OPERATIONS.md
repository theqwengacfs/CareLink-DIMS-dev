# Generic write receipts — operational safety gate

This describes the uncommitted integration, not a deployed service or authorization to change a live database. The generic `opId` mechanism is distinct from the opt-in, account/device-bound `syncWriteReceipts` batch protocol.

## What it does and does not establish

For a new generic `opId`, the server stores the authenticated actor, a digest of the submitted patches, the base revision and content-free indexed outcomes in the same CAS-protected snapshot as the write. A same-ID retry with a different actor, payload or base revision is refused. A retry of an intact new receipt returns its recorded indexed outcome; current browser synchronization still holds uncertain work and does not automatically replay it. Browser-generated IDs are secure random values where supported, not a durable per-device journal. Without a secure random source, the legacy request has no `opId` receipt.

Existing count-only receipts cannot establish individual outcomes; their exact retries require review, not fabricated success or reapplication. All retained indexed outcomes are structurally checked before any new identified write or retry; damage to one row pauses the entire identified-write path rather than only that row's retry. Invalid storage, duplicate receipt IDs, ambiguous account identity, any receipt from a future revision and a full table fail closed. The original data remains untouched by those refusals. New sharded manifests carry a digest of this receipt table to reject reconstruction from a mismatched previous generation; older manifests and complete rollback of the primary remain weaker. The digest is not an independent backup or signature.

## Availability and recovery warning

The table has a **global capacity of 5,000**. New `opId` writes stop when it is full; exact valid retries remain available. This prevents silently forgetting old operations, but it is not a production retention policy. A single account or coordinated accounts can consume this shared capacity; ordinary usage can also exhaust it. The current browser normally sends an `opId`, so capacity or corruption can pause ordinary synchronization. The repository does not implement a safe archive, tombstone, eviction window, quota allocation, operator repair or user-facing reconciliation process for this condition.

Do not delete, truncate, reset or rewrite a live receipt table to restore availability. Do not assume a missing receipt proves that a write did not commit. First preserve the exact primary and independent verified backup, hold affected work and arrange authorized security/data-recovery review. Any future retention plan must explicitly address replay horizons, slow/offline clients, rollback, loss of historical evidence, collision/account binding, concurrency, capacity abuse, and restoration; prove it with representative testing before production use.

Separate measures still required include confidential account/device-scoped durable outboxes, authenticated per-device operation ownership, exclusive multi-tab handling, partial-result reconciliation, lost-device and sign-out recovery, a trusted backup/restore procedure, and real-device acceptance. The synthetic tests are not evidence of these properties.
