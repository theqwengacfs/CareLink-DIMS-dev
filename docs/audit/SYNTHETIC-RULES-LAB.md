# Synthetic rules lab: executable examples and integration map

This is an **internal development exercise**, not a live-care system, approved regulation, secure application or production audit. It runs independently of CareLink, contains only hard-coded fictional examples, has no database/API/upstream proxy or persistence, and accepts no data-entry forms. The HTTP server returns only the lab's four static files and rejects other methods and paths. Refresh/reset loses all exercise changes. Do not enter real patient or staff data. Server/hosting access logs, if any, are outside the lab's control.

Run `npm run lab:rules` and open the provided preview or `http://localhost:4174/` on the same machine. Run `npm run test:rules-lab` for the synthetic rules tests. The separate hosted team trial in `tools/ISOLATED-TEAM-TRIAL.md` requires its own reviewed project and database and is **not** this lab.

## What staff can exercise

- **Referral:** an example PSC submits a fictional referral. A caregiver cannot see it before the fictional MCM approves it; an other-county example remains unable to see it. This models workflow ordering only, not clinical eligibility, consent or emergency handling.
- **Account permission:** the example MCM permits the county administrator to authorise an example desk. No actual account, privilege, secret or credential is created. Facility assignments and scope still require policy.
- **Reports:** a fictional author shares a draft with one named example recipient and then publishes a separate snapshot. An unrelated example actor cannot see it through the lab view. The sample doesn't persist, revoke access, classify documents or establish real report policy.
- **Partial supply:** an example pharmacy tester records a 3-unit partial supply and then 3 remaining units against a 6-unit fictional order, with a separate record for each event. No medication, dosage, clinical equivalence, stock allocation, prescriber authority or real supply is implied. The numbers are examples, not a threshold or policy.
- **Welfare:** two fictional contributors see their own sample entries and the example welfare officer sees both. No financial balance, remittance, disbursement or real employee mapping is implemented.

The test verifies permitted/refused roles, ordering, repeated operations, a simulated other-county actor, selected report visibility and snapshot copying, stale version rejection, partial quantities and reset. A synthetic Chromium check exercised the lab at 1280 and 390 pixels with external requests blocked, including role changes, actions and reset. To rerun it with the lab server running, use `CHROMIUM_PATH=/path/to/chromium node v6/test/synthetic-rules-lab-browser.mjs` with `playwright-core` installed separately; an optional separate module directory can be set with `RULES_LAB_BROWSER_MODULES`. This is a single-browser in-memory model. Role selection and view filtering **are not authentication or confidentiality**: anyone with browser developer tools can read or alter all fictional state. The exercise log is not durable, authenticated, tamper-proof or an audit service. Concurrency, multiple users, secure storage, retry receipts, accessibility on devices and integration with the real application are not established.

## Seventeen-item integration map

| Item | Executable development direction | What still needs definition or validation |
| --- | --- | --- |
| 1 Forms | Existing blank templates and print layout can be exercised with synthetic data. | Physical printers, handwriting, accessibility and device acceptance. |
| 2 Status | Existing synthetic sync-state tests exercise labelled connection/held states. | Real network and multi-device testing; no claim of durable acknowledgement. |
| 3 Finance | Model period/version selection, explicit unknowns and reconciliation with fictional entries. | Approved budget, currency, period, reversal and accounting rules before balances. |
| 4 Branding/themes | Existing logo/theme code and synthetic visual tests. | Higher-resolution original and accessibility/device acceptance. |
| 5 Navigation | Existing expand, fold, pin and scroll behaviour with synthetic tests. | Real devices, screen readers and browser diversity. |
| 6 Visual quality | Continue synthetic viewport, theme and component tests across role screens. | Broader audit, user feedback and physical-device acceptance. |
| 7 Referrals | Lab models PSC submission, MCM review and field visibility; account permission models MCM then county admin. | Server-owned authentication, facility scope, consent, eligibility, clinical review, escalation and notifications. |
| 8 Reports | Lab models a private draft, an explicit example recipient and copied publication snapshot. | Server-side scope, recipients, supervisors, versions, concurrency, audit, retention, revocation and historical migration. |
| 9 Demo | Existing isolated 4,444-record generator/auditor plus separate lab examples. | Coherent complete synthetic histories, safe isolated delivery and data-quality review; lab is not a 4,444-patient demo. |
| 10 Role workflows/reports | Model deterministic state transitions and explicit unknown values using synthetic events. | Approved report definitions, evidence, discharge authority, duration rules and server-side enforcement. |
| 11 Ownership | Existing committed-source hash inventory and provenance guide. | Legal ownership, contracts, signing and deployment provenance; hashes do not prevent copying. |
| 12 Hospital/pharmacy | Lab models a fictional ordered quantity and distinct partial/remaining events. | Authorised clinical decisions, actual prescriptions, stock evidence, shortage exceptions, transport, payment, follow-up and server commands. |
| 13 Guidance | Existing role-aware guidance plus this lab's instructions. | Role-specific onboarding, user testing and accessibility. |
| 14 Location | Exercise permission denied/unavailable as explicit states without capturing coordinates. | Purpose, notice, lawful basis, precision, retention, access and legal/privacy review before capture. |
| 15 Provisioning | Lab models MCM permission followed by county authorisation without issuing accounts. | Verified recipient, least privilege, revocation, secure delivery and reliable server-side audit. |
| 16 Welfare | Lab models fictional own-entry and officer views; no computed balance. | Contributor identity mapping, actual access rules, financial policies, reconciliation, retention and confidentiality. |
| 17 Timing/recognition | Test connectivity timing as a diagnostic and unavailable states, not worker performance. | Purpose, worker consultation, privacy, lawful basis, retention and fairness; recognition policy. |

## Integration boundary

These are candidate workflows to inform an eventual implementation, not approved clinical/financial/HR decisions. Integrating them into the shared app means replacing role switches with authenticated, server-derived principals; scoped reads and writes; versioned commands; durable idempotent receipts; audit, recovery and migration; actual policy configuration and default-deny behaviour; synthetic multi-user tests; and separately authorised clinical, financial, privacy and security acceptance. Existing paused workflows remain paused: the lab does not bypass them or connect to real/hosted data. Previewing this lab is not deployment of the CareLink application or proof of real-data readiness.
