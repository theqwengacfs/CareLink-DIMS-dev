# Structured-condition containment: development notes

This increment protects the hosted `patientConditions` collection; it is not a complete clinical confidentiality or provenance solution. The existing SOAP, visit, patient, audit, form, document and other data paths must not be assumed to have equivalent controls. Real data and accounts were not used in the tests.

## Behavior

- Hosted full, paged, fast-pack and delta reads require the current account's condition-view capability and a uniquely identifiable patient in its server-assigned scope. An explicit deny wins over a grant; a grant never expands patient scope.
- Sensitive keys and unknown keys, plus any row marked sensitive, require sensitive-condition authority. For accounts without that authority, the server supplies a fixed label and structured identity/status fields for known non-sensitive keys; free-text labels, notes and details are omitted. This can change field views and reports.
- Historical deltas return only the currently visible record, not the historical patch contents. A permission or classification change invalidates previous-revision fast packs for these rows. This does **not** erase data already downloaded, nor purge stale fields in a previously loaded client.
- Generic writes require view and record authority, and cannot delete rows, change an existing row's patient, change its ID, or modify sensitive/unknown rows without sensitive access. Malformed collections are retained, not replaced. The updated UI refuses local recording when authority is missing.

## Migration and recovery

No automatic migration, reclassification, deletion or repair is performed. Before deployment, inventory held condition edits and old clients through an authorized private process. Assess whether each edit was saved or rejected using the actual server state and an authorized reviewer; the legacy generic sync response is not a durable receipt, so a missing response does not prove non-commit. Preserve held drafts and do not blindly replay them. Review unknown keys, duplicate IDs and missing patient links privately rather than inferring ownership or marking a row non-sensitive. Reconcile any views or reports affected by removed free text before relying on them.

Do not use this change as authority to synchronize or share clinical records while the outbox, local cache and broader authorization remain unresolved. Existing cached copies, older clients and exports need a separate revocation/recovery plan. The server still accepts some legacy generic condition edits: it does not establish that a label is truthful, a confirmation is authorized or attributable, or that sensitive text has not been placed in an ordinary field. Other collections may also repeat diagnoses.

## Rollback

Keep the current server data and pending drafts intact. If this code causes a problem, stop affected editing and use an authorized recovery process; do not clear local storage or replace the cloud snapshot. Reverting the code makes previously withheld records available again, so it must not be treated as a privacy-safe operational rollback. A safer correction should retain or strengthen server-side filtering and handle any held work explicitly. Restore or revert only after assessing the impact on current records, clients and privacy; no restore has been exercised on a live installation.

## Synthetic verification

`node v6/test/clinical-api.mjs` covers scoped full, paged, fast and delta responses, sensitive and unknown keys, untrusted historical fields, current account grants/denials, fast-pack revocation/reclassification, forged edits, duplicate/missing patient links and malformed-data preservation. `node v6/test/clinical-ui.js` checks client-side refusal without modifying records. The full `npm run test:all` suite passed after the implementation and bundle rebuild; the final extra UI/API assertions were also rerun separately. The production build, both bundle builders, Python-host API tests (50/50), repository-only privacy check, dependency audit and diff check passed. These tests do not establish clinical, security, legal, device or production acceptance. Repository-only privacy checks do not perform the authorized-workbook identity comparison.
