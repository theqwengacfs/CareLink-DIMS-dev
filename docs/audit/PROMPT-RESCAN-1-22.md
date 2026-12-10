# Prompt and sequence rescan

Scope: a repository-only review of the verbatim [Android and 19-point extension](PROMPT-SOURCE-002.md), the historical A–D [index](PROMPT-SOURCE-OF-TRUTH.md) and [audit](PROMPT-AUDIT-001.md), and all 22 entries of the [current sequence](SEQUENTIAL-OUTSTANDING-WORK.md). The earlier A–D source messages and screenshots are not reproduced in the checkout. Their historical summaries and quotations were reviewed, but cannot establish a literal word-for-word comparison. No live accounts, real patient records, private workbook or physical device were inspected. The older audit's captured verdicts are historical, not current acceptance.

## Mapping the verbatim extension

| Original request | Sequence coverage and current limit |
|---|---|
| Android project and real testing | 13, 22: `android/` is the requested Capacitor project; secure native authentication, offline design, build and real-device acceptance remain open. |
| 1 Public health and surveillance | 2, 4: source conditions/net labels are provisional and not a statutory or clinical report. |
| 2 Staff borrowing | 5: default-off development ledger and online staff/custodian UI; no approved production inventory, persistent retry recovery or real custodian assignments. |
| 3 Adult BMI and child MUAC | 2, 6: existing measurement provenance and clinical standards require review; no unvalidated classification is presented as clinical advice. |
| 4 Food procurement and bag rules | 7–8: source contains the recipes and split; approved pricing, inpatient episodes, issue and reconciliation are not implemented. Packet size for additional milk is not specified. |
| 5 Focal in/outpatient distinction | 8: historical form categories are not proof of a current episode. |
| 6 Budget/issued bag discrepancies | 7, 14: not a reconciled ledger or verified issue history. |
| 7 Online/offline USB/network printing | 9, 13, 22: physical printer and device acceptance outstanding. |
| 8 Visit/assessment authority | 1–2, 10: scoped clinical access and actual staff permissions require server and real-account validation; the new explicit-denial containment is narrow. |
| 9 Blank form previews | 9: selected mapped form improvements are not global physical pagination acceptance. |
| 10 Monday departmental updates | 11, 19: meetings preserve records but do not implement the requested departmental update and decision workflow. |
| 11 Leave and delegation | 12: legacy self-issued grants paused; approved leave-linked authority and evidence remain open. |
| 12 Scanning, upload and hardware | 3, 13: legacy file routes retained at user request; per-file authorization, scanning, safe storage and device acceptance remain open. |
| 13 Document identity/security | 9: do not claim a visible pattern is uncopyable or a captured mark is a verified signature. |
| 14 Windows/Android offline and online | 1, 13, 22: no approved secure offline vault or signed Windows client; current client pauses legacy offline sign-in. |
| 15 Special budgets/live spend | 14: existing displays are not an authorized ledger. |
| 16–18 Transitions, reveal, layout | 15: synthetic layout tests do not establish global or physical accessibility acceptance. |
| 19 Stylus, handwriting and assistant | 16, 21: bounded unverified capture only, SOAP paused, no approved recognition/processor. |

## Earlier A–D summary cross-check

The historical A–D review is mapped to the same sequence: A1/A4–A7 to 19; A2 and D13–D17/D24 to 17; A3 and D12/D15 to 11; A8 and C1 to 1 and 13; A9/C13/D2/D25 to 9 and 18; B1/C4/D4–D5 to 22; B2 to 3; B5–B6 to 20; B9/D21/D26 to 21; D11/D18 to 14; D19 to 16; D23 to 18; D27 to 13. The visual/navigation, discrepancy, mapping and missing-screenshot topics B3–B4/B7–B8/B10–B14/C2–C3/C5–C14/D1/D6–D10/D22/D28–D30 are covered by 15; D3 messaging/calling and device permissions are also explicitly retained in 22. The incomplete random-selection clause and missing screenshots cannot be resolved from these summaries. A role-to-department mapping, official calendar, authorized private records and templates cannot be invented.

## Additional safe work from this rescan

- The hosted generic sync path previously ignored an explicit `form.create` denial for an in-scope new form. The current server now rejects new `formRecords` and modifications or deletion of existing draft/returned forms when that account's current override explicitly denies `form.create`. A denial takes precedence over a contradictory grant in this narrow check. Synthetic tests exercise an existing session, a contradictory grant, refusal without mutation or echoing form content, another account and removal of the denial. The check previously read the override with `Array.isArray(deny)`, so a **malformed** override—`deny` given as a bare string, or `permOverrides` replaced by a non-object—skipped the denial entirely and created the form for an account that otherwise held clinical write scope. It now fails closed like `conditionCapability` and `mcmNoteVisibility`: an unrecognisable override, a non-array `deny`, or a `form.create`, `form.*` or `*` denial all refuse the write. A synthetic test locks this in (and fails with the earlier check restored).
- This uses the existing per-patch rejection mechanism: older clients, in-flight or held work and uncertain outcomes still need safe reconciliation. It does **not** implement all form capability rules, submitted/verified form protections, `form.verify`, secure legacy files, patient scope on all collections, idempotent receipts or a complete authorization model. It does not change or remove existing records.
- The sequence now explicitly records assessment status, scoped discrepancy review, the department/landing mapping and missing screenshots, and calling/microphone/camera review. Outdated tracker language about offline sign-in, SOAP/stylus testing, PDCA and the Android project was corrected; the older audit is marked historical.

All 22 sequence items remain open, with the concrete engineering, independent review, provenance, privacy, account, physical-device and decision gates recorded there. A test pass is not release approval. Existing and pending work must be preserved.

## Verification

`npm run test:all` passed on the final server and test source, including the synthetic hosted clinical API tests (24 policy groups). The separate Python-host API suite passed 50/50. `npm run build`, `npm run privacy:repository`, `npm audit --audit-level=low` (zero reported vulnerabilities) and `git diff --check` passed. The repository-only privacy check did not run the authorized-workbook identity comparison. These are development checks, not proof of real-account behavior, full privacy clearance or production readiness.
