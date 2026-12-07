# Main #126 local reconciliation and patient-retention check

Upstream `657831a` was fetched and its changes reconciled locally with the uncommitted workspace. This is not a Git merge, commit or deployment. The pre-work archive `/tmp/carelink-before-next-work.tar.gz` is ephemeral, not a durable or access-controlled backup.

## Checkout preservation

The upstream `tools/dev-restore.sh` used a hard-coded different branch as its default, reset the current branch to that remote tip, and checked tracked changes but ignored untracked files. It was **not run or integrated as written**. The local tool at that path is a read-only diagnostic: it accepts no branch argument and performs no fetch, reset, switch, install, stash, clean or merge. It reports whether Git sees tracked or untracked changes without listing their potentially sensitive names. It does not inventory ignored files, credentials, or establish that a backup exists. Synthetic isolated-repository tests verify that HEAD, index, staged and unstaged edits, untracked and ignored files remain unchanged. Do not infer that a clean Git status proves data is safely backed up.

## Patient deletion

A synthetic probe reproduced generic deletion of an in-scope patient with pre-enrolment status; linked history remained, making the loss particularly concerning. The generic patch policy now refuses **all** patient-row deletions, including pre-enrolment, malformed, supported, missing, out-of-scope and colliding identifiers. It does not distinguish row existence to the caller. Existing patients and linked evidence are not migrated or deleted; ordinary permitted non-lifecycle edits remain possible. The refusal is recorded as a rejected indexed outcome when a receipt is used, and an exact retry returns the refusal without reapplying.

This intentionally pauses legitimate patient deletion through generic sync. There is no replacement authorized correction, archive, retention, or erasure workflow, and other routes/storage mechanisms and non-patient collections require separate review. Do not use this as a claim of complete data-integrity or deletion protection. Generic deletes where the upstream tombstone ledger exists remain paused as documented in [the prior reconciliation](MAIN-124-INTEGRATION-REVIEW.md); other legacy deletes still carry replay risks.

## Public header

The upstream portal search width change has been adapted to a preferred viewport-relative width with a zero minimum and a 100% container ceiling, so a narrower parent can shrink the input. Structural stylesheet tests do not prove 400% zoom behavior on actual browsers or devices; real-device accessibility and physical acceptance remain open.

## Release gates

Clinical safety, privacy, secure documents, durable synchronization and recovery, authorization, real devices, independent backups and restore testing remain incomplete. Repository-only privacy checks do not compare the authorized workbook. Complete these reviews and reconcile Git ancestry with explicit approval before publication or deployment. No production data was inspected or changed by the synthetic tests.

Local validation: `npm run test:all` passed, including the patient-retention and restore-diagnostic regressions; both bundle builders produced identical files; `npm run build`, repository-only privacy checks, `npm audit --audit-level=low` and `git diff --check` passed. The authorized-workbook comparison was not run. The synthetic suite log `/tmp/carelink-main126-testall.log` is ephemeral and is not production acceptance evidence.
