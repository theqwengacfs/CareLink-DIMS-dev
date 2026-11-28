# Android and 19-point extension — staged work

Source: [verbatim user request](PROMPT-SOURCE-002.md). Baseline reviewed: `873b668`, v6.11.4. This table records work to investigate, not acceptance or an assertion that the broader system is complete. Private patient or staff details, credentials, signed forms and budgets do not belong in this public repository.

| Item | Required work and current position |
|---|---|
| Android | `android/` is the selected Capacitor project. Asset sync and remaining online/offline blockers are documented in [Android Studio testing](../ANDROID-STUDIO-TESTING.md). Build, authentication, hardware and device acceptance remain open. |
| 1 | Design scoped, human-reviewed surveillance/reporting with authoritative current Kenya/WHO sources, data quality, reporting thresholds and approval; do not present AI as a licensed officer or invent diagnoses/notifications. |
| 2 | Borrowing requests, authorized media inventory approval, issue/return history, scoped access and audit remain to be assessed and implemented. |
| 3 | Independently review Kenya/WHO age-specific measurement standards and relevant exceptions; do not assume a single adult BMI/child MUAC rule is clinically sufficient. Assess existing `v6/src/bmi_clinical6.js` before altering clinical logic. |
| 4, 6 | Define immutable weekly supplier prices, authorized price changes, alternating 52-week scheduling, all four bag types and hospital-only portions, patient-linked issuance and reconciliation/discrepancy controls. Avoid assuming unspecified quantities, prices or past transactions. |
| 5 | Assess focal-person outpatient/inpatient views against reliable recorded status; do not infer admission from food issuance. |
| 7 | Audit supported device and print flows; physical USB/network printer and offline/online acceptance are open. |
| 8 | Caregiver, approved `chw` and MCM roles already hold `form.create` in the built-in role table. A client-side inconsistency denying the lead MCM's existing two-county clinical reach for forms is fixed and covered with synthetic client/API tests in this working change. Actual account configuration, explicit denies, assigned area and end-to-end receipt on the user's device remain to be verified; CHV/CHP/casual account mapping and clinical authorization must be reviewed rather than inferred from staff labels. |
| 9 | Inventory blank-form previews and test each layout, window, device and print path. |
| 10 | Define department coverage, authorized reporting, missing-update visibility, corrections and meeting records; do not invent historical reports. |
| 11 | Design approved absence/delegation plans, bounded delegated duties and dates, explicit county-admin approval, accessible notifications, signing/printing and secure evidence lifecycle. Current delegation is not equivalent to the requested workflow. |
| 12 | Private file storage, malware scanning and per-document authorization are deferred as unavailable; cross-platform scanning/camera and other hardware require platform-specific tests. Legacy file routes retain known access risks. |
| 13 | Establish consistent document identity and verification/signing/issuance controls. No visible pattern is inherently impossible to copy or fraud-proof. |
| 14 | Windows installer/client architecture, signing, update and secure offline parity are open. Android is tracked above; no universal 100% claim. |
| 15 | Scoped budget allocation, immutable period/version history, live spend, authorization and reconciliation require a ledger design and server enforcement. |
| 16–18 | Audit transitions, selected-content reveal, layout/contrast and navigation across actual roles and supported widths/devices. Existing partial fixes do not prove global coverage. |
| 19 | Audit existing ink/signature functionality; implement authorized capture, intent, provenance and accessibility. Handwriting recognition requires an approved data processor and privacy/security review, or a local alternative; no service can be assumed free or confidential. Never claim that an image alone proves a person's signature. |

## Safety and delivery

Clinical surveillance and nutrition changes need qualified Kenyan clinical/public-health review and current-source verification. The hosted API remains authoritative for scope; UI checks alone do not secure records. Pending offline work must not be advertised as confirmed server storage. Staged tests use synthetic data and do not establish real-account, live-data or physical-device acceptance. Preserve existing files and held work; do not reset the installation or seed real data to test.

## Evidence for this increment

- Reproduced the lead MCM cross-county draft refusal in the synthetic client fixture before the change; the same fixture now exercises caregiver, community-health-worker and MCM form draft/submission, existing two-county lead scope, out-of-scope refusals and an explicit account denial.
- The isolated authenticated API fixture tests caregiver and lead MCM writes, and rejects other-area, other-county and finance attempts. It does not establish a new clinical-form schema or repair partial-ack/offline sync risks.
- `npm run test:all`, `npm run build`, `npm run privacy:repository` and `git diff --check` passed. Repository-only privacy verification does not include the private workbook identity comparison. `npx cap sync android` copied assets; no Gradle build, Android device test, live account test or deployment was performed.
- npm reported one moderate and one high dependency advisory during installation; the findings need a separate exposure review. No forced dependency changes were made.
- The checkout was fast-forwarded after preserving existing tracked and untracked work in a separate Git stash by user choice. That stash has not been reapplied or compared in full.
