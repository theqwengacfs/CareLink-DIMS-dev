# Outstanding delivery tracker

**Current working sequence:** [sequential outstanding-work register](audit/SEQUENTIAL-OUTSTANDING-WORK.md). The older audit counts and verdicts below are historical and do not override the later safety findings, staged status or actual acceptance gates.

**Clarified direction:** Complete the engineering work for synchronization, clinical-source integrity and secure documents; do not remove unfinished work or mark it complete. Record decisions, infrastructure, approvals and acceptance genuinely requiring the user or their authorized representatives in the [pre-production handoff](audit/PREPRODUCTION-USER-DEPENDENCIES.md). Existing records, safeguards and unresolved safety restrictions remain in place.

> **Historical prompt index and audit.** The A–D requirements are represented by
> the [source index](audit/PROMPT-SOURCE-OF-TRUTH.md) and the historical
> [line-by-line audit](audit/PROMPT-AUDIT-001.md); the full original A–D wording
> and referenced screenshots are not reproduced in those files. The later
> [19-point request](audit/PROMPT-SOURCE-002.md) is preserved verbatim. Earlier
> captured/count verdicts do not reflect subsequent safety discoveries or paused
> features; use the current sequential register and its linked reviews.

This tracker records known outstanding work; it is **not** proof of completion, clinical approval or production readiness. It is based on repository documentation and the partial 18-part cross-system audit in [draft PR #75](https://github.com/theqwengacfs/CareLink-DIMS-dev/pull/75), [audit at reviewed revision `231adc77`](https://github.com/theqwengacfs/CareLink-DIMS-dev/blob/231adc77f6265fc3a4815a262bfeefe4d4995646/docs/CROSS_SYSTEM_IMPROVEMENTS_WORK_IN_PROGRESS.md). Earlier A–D prompt messages are not preserved verbatim here; the later 19-point extension is. Re-check the original instructions when available before closing any item; another branch or a preview deployment is not evidence that a feature is on production.

## Pending on the Foundation's side — needs a person, not code

> Kept here so it is not lost as development continues. Each line says what is
> needed, who has to give it, and what stays blocked or provisional until it arrives.
> Nothing in this list can be closed by writing more code.

### 1. Three decisions only the Foundation can make
| # | Decision needed | Blocked until it arrives | Where it is recorded |
|---|---|---|---|
| 1 | The **official 52-week calendar and boundary rule** (which Monday is week 1, how a 53-week year is treated) | Every weekly report keeps the word **(provisional)**. `A1`, `A4`. | `docs/audit/PROMPT-AUDIT-001.md` |
| 2 | The **4,444-patient reconciliation** — the authorised private records, or a written instruction that the 4,000 contract stands | `B6` stays blocked. Fabricating patient rows is prohibited. | same |
| 3 | The **16 → 11 department structure** — the approved mapping of which of the 16 becomes which of the 11, and the 8 that appear on the landing graphic | `D9` (the one remaining *not captured* row) and `D10`. Changes RBAC, reporting and palettes, so it is not a rename. | same |

### 2. Physical and account acceptance only you can perform
| # | Needs | Why a test cannot cover it |
|---|---|---|
| 4 | Sign in on the **Samsung Tab A11+ and one desktop**, tap through every workspace tab | `B4`/`C5` reveal behaviour is measured in the test DOM; a real device is the only real proof. |
| 5 | **Two browsers, one account** — confirm the second is refused, accept the takeover, confirm the first is told *why* it was signed out | Synthetic API/KV checks now cover both takeover commit orderings, revoked-token reads and writes, and a write refused while another session owns the lease. They do not cover complete request fencing, reads during a handoff, reliable browser closure, multiple server instances or real-device acceptance. |
| 6 | **Print** a report and a discharge summary to a real printer (wired and wireless) | `D2` — output on paper is unverified. |
| 7 | **Stylus** on the tablet and printed ink, after a reviewed workflow is available | `D19` has synthetic pointer-event tests, but SOAP entry is paused; do not use it to sign or print a real encounter. |
| 8 | **Offline sign-in** only after a secure design is approved and implemented | `C1` legacy offline verifier creation and use are paused; the old remember-device procedure is not an acceptance test for the current client. |

### 3. Licences, policies and third parties
| # | Needs | Consequence if not supplied |
|---|---|---|
| 9 | **Bible translation licence** (which of the seven you may reproduce, with the licence reference) | Only public-domain KJV text is displayed; the other six show references that open at the publisher. `A6`. |
| 10 | **Private storage + malware scanning** supplier/budget | `B2` document sharing stays blocked; the legacy file service keeps running without document-level authorisation. |
| 11 | **Clinical/privacy review** of any future PDCA pattern review | `D17` display is paused and the heuristic is not a clinical model. |
| 12 | **Lawful source and independent clinical review** if a real engine is wanted (120 MCM-reviewed cycles) | The retained experimental heuristic has not been trained or validated on that requested real corpus. |

### 4. Verification that needs an approved private process
| # | Needs | Note |
|---|---|---|
| 13 | Real-patient data completeness verification | Must run through the approved private process; never in this repository. `v6/tools/verify_no_patient_data.py` guards the repo side. |
| 14 | Independent review and device test of the user's **Capacitor `android/`** build | Native authentication, offline security, a reproducible signed build and device acceptance remain open; `native-android/` is a separate project, not a substitute. |

## Safety and release rules

- Do not deploy draft PR #75 as a completed upgrade. Its held-work review, quality waiver safeguard, report printing, cycle manifest and other changes are partial and not merged into main at the time this tracker was written.
- **Legacy offline sign-in is paused in the updated client**, and existing offline credentials and held work are retained for review rather than deleted. Cached/older clients may still expose the earlier mechanism. It is not managed-device proof, a trusted-time 24-hour authorization, an encrypted per-account clinical vault or safe reconnect. Do not rely on it for confidential or durable clinical work; see [offline requirements](OFFLINE_SECURITY_REQUIREMENTS.md) and the sequential register.
- The legacy outbox is unencrypted and can lose refused work or falsely acknowledge partially rejected work. Do not rely on it for secure or durable clinical work. Do not clear browser storage, reset/recommission the shared installation, seed production, or delete held work as a shortcut.
- Every clinical/data-access change requires server-side authorization and scope, synthetic security and regression tests, plus clinical/privacy review as appropriate. Never infer approval, consent, signatures, paper delivery or historical facts from a UI action.
- Do not publish real patient information, private organizational documents or credentials in this public repository. Real-data verification uses an approved private process.
- Release only individually reviewed, tested and authorized changes; keep unmet items open. A passing build or Vercel preview is not clinical, security, privacy or physical-device acceptance.

## Android and the 19-point extension

The latest verbatim request is preserved in [audit/PROMPT-SOURCE-002.md](audit/PROMPT-SOURCE-002.md), with staged work and limitations in [audit/PROMPT-002-STATUS.md](audit/PROMPT-002-STATUS.md). The selected `android/` Capacitor build steps and integration blockers are in [ANDROID-STUDIO-TESTING.md](ANDROID-STUDIO-TESTING.md). This does not close any item or supersede earlier release gates.

## Cross-system upgrade — all open or partial

Numbers follow the draft PR audit, not an assertion that the original prompts have been recovered.

1. **Quality and evidence — partial.** Design private, per-record authorized evidence attachments, validation, malware scanning, retention, redaction, access audit and deletion. Complete global quality/export certification rules. Review and replace legacy free-text waivers with scoped, versioned, server-owned decisions; review other free-text and historical audit records. In draft PR #75 shared legacy waivers are deliberately withheld, not migrated or deleted.
2. **Monday decisions — open.** Record acceptance/on hold/not accepted, MCM-confirmed individual period and decision date, assignment and conditional progression; enforce existing enrollment authority, versioning, history, notifications and scope.
3. **Caregiver plan — open.** Add structured plan items, item details, assignment, escalation and MCM-confirmed duration. Fixed reflection prompts in the draft are not trained clinical AI. A model trained on clinical records needs approved sources, lawful processing and independent clinical/privacy/security review.
4. **Month boundaries — partial in draft.** Confirm rules and implement properly authorized monthly commitments and forecasts; current guidance/segmentation is not a purchase or automatic allocation.
5. **Handwriting — open.** Design stylus input, approved recognition, proofing and original-stroke provenance; do not represent typing or pasted images as verified signatures.
6. **Performance — open.** Define metrics and benchmark representative authorized workloads on target devices without weakening permissions or durability.
7. **Announcements — open.** Define authorized recipients, privacy, delivery/read states, quiet hours, accessible opt-in sound/highlighting and offline behavior.
8. **Icons — open.** Audit context and consistency for all authorized roles, views and supported devices.
9. **Care-cycle drawer/archive — partial in draft.** Replace the live scoped source-count manifest with a complete, immutable, correctly attributed cycle file and append-only access audit; design scoped notifications without expanding clinical access.
10. **International medical workspace — partial.** Existing authorized PDCA sharing and line discussions do not constitute the complete workspace. Define and enforce its approved scope.
11. **Referral and Care Cycle File — open.** Gather linked sources with correct attribution; define audience, consent, purpose, redaction, provenance and legally reviewed, scoped audited export. Do not default patient data to public.
12. **PDCA formats and individual period — partial in draft.** Review normal/extended formatting and transitions; implement the MCM-confirmed individual period without bypassing the existing clinical authorization chain.
13. **Search and AI — open.** Specify coverage, per-record permission checks, freshness, audit, evaluation and approved processing. Do not expose unshared records or make unverified medical claims.
14. **Device layouts — partial.** Shared chart/cost-card layout improvements and sampled synthetic browser checks are described in [chart and policy layout](CHART_AND_POLICY_LAYOUT.md); other draft workspace layout changes are not included. Complete role-by-role PC, tablet, phone, zoom, keyboard and assistive-technology acceptance; sampled browser coverage is not universal device acceptance.
15. **PWA and sync — open.** Select managed-device proof and trusted 24-hour expiry; implement an encrypted scoped vault, safe command policy, isolated durable queues, idempotent receipts, atomic acknowledgements, conflict recovery, integrity-protected audit, revocation and real-device tests. Draft PR #75 has partial fail-closed handling, not complete sync recovery. See [offline security requirements](OFFLINE_SECURITY_REQUIREMENTS.md).
16. **Pane behavior — partial in draft.** Verify touch, keyboard and browser behavior, preferences and navigation on supported devices.
17. **Pane role audit — open.** Obtain the approved account/role list and ensure an authorized alternative exists before hiding any destination.
18. **Policy-card overlap — partial.** The policy-card metadata wrapping fix and synthetic browser checks are described in [chart and policy layout](CHART_AND_POLICY_LAYOUT.md). Complete global rendered visual audit and physical-device acceptance, beyond the tested template.

## Additional outstanding items

- **Official calendar and weeks:** obtain the organization's observances, Monday/Friday times and 52-week boundary rule; design archive-key migration before replacing provisional labels. See [planning work](PLANNING_AND_PDCA_WORK_IN_PROGRESS.md) and [devotions](DEVOTIONS-AND-ROSTER.md).
- **Minutes and roster:** the official minutes template is deferred until the organization provides it. Plan preservation/migration of the device-only ledger. Design shared-devotion amendments, post-minutes substitutions and staff-change roster handling. Do not assume attendance or historic devotion completion.
- **Late paper receipts:** establish an auditable correction/late-addition process after a Monday draw. Physical receipt confirmation is an attestation, not independent proof.
- **Clinical forms:** obtain the missing discharge source page 2, secure field-by-field professional sign-off, resolve Trial Report edge cases and review server-side clinical schema enforcement. See [forms audit](FORMS-AND-COORDINATION-AUDIT.md).
- **Native Android:** implement identity, role enforcement, production API access, secure storage/sync, clinical and operational workflow parity, signed release and device acceptance before real use. The existing native application is a fictional-data preview, not production parity. See [native preview](../native-android/README.md).
- **Report history and output:** draft PR #75 says archive entries retain metadata but are reconstructed from current data; implement immutable snapshots if required. Validate all report layouts, long narratives, Word and PDF output and actual printer behavior. See [PDCA layout](PDCA-REPORT-LAYOUT-AND-PROVENANCE.md).
- **Full privacy:** the repository-only check is not clearance. Obtain the authorized workbook through a private channel, use ephemeral storage and complete the full identity comparison under [privacy verification](PRIVACY_VERIFICATION.md). Never put workbook contents in chat, Git or test fixtures.
- **Real-world acceptance and live diagnostics:** investigate the account/setup issue described in draft PR #75 without assuming its cause. Verify authorized real-account access, configured data, PC/Android/tablet layouts, accessibility, physical printer output and two-account calling using an approved test plan. Synthetic patient counts do not establish production counts. Do not reset or seed live data to test.
- **Dependencies and release security:** review reported development-dependency advisories against current versions and exposure; perform privacy, security, clinical and legal sign-off where relevant. Production-dependency results and development advisories must not be conflated.

## Subsequent 16-point request — staged, not complete

See [request traceability](REQUEST-TRACEABILITY.md) for the reconstructed numbered references and evidence. The original numbered text is not in the available context; exact line-by-line completeness cannot be verified until it is provided.

- **Sessions:** Explicit logout releases the server lease on a best-effort basis, and an explicit password-authenticated takeover exists with a disclosed loss warning. A synthetic ordering test proved a takeover that lost its commit after releasing the lease could leave the account unowned; the server now hands the lease back and refuses to appear successful. Writes are fenced by lease ownership (a superseded session is refused and its save is not applied) with a roughly three-second cached window; reads are still retired by revocation records, and presence/lease writes, per-record collection commits, isolated-trial operation batches and the login/beat/logout metadata save are outside the fence. Browser tab closure cannot reliably notify the server, refresh or a background tab must not silently terminate other work, and multi-instance or in-flight behaviour is unproven. [Session handoff design gate](SESSION-HANDOFF-DESIGN-GATE.md) records the remaining conditions and required tests.
- **Documents — in progress, not secure sharing:** The hosted `api/index.js` has no `/api/files` implementation. The older standalone `v6/server.py` file list, upload and download routes require a session but do not enforce document-level patient or recipient authorization, and do not scan uploads. The user chose to keep the legacy routes running and preserve existing files. The client now warns about this exposure, checks metadata scope, does not mark a failed file open as successful, verifies upload receipts and avoids creating a document record after an unconfirmed upload. These client-side checks do **not** secure direct legacy server requests. The user has clarified that private storage and malware-scanning services are not yet available: defer integration, but retain both as future build needs. Secure scanning/uploads, editing, personal libraries and selected user/department/team sharing (including tags, notes and the TB-completion example) still require approved private storage, malware scanning, server authorization, audit and migration/recovery. No real file was accessed or migrated.
- **Navigation, transitions and boxes:** Patient-record tabs now focus and reveal their selected section. Patient metadata and the executive action matrix have container-aware layouts; synthetic browser checks cover selected narrow and wide containers, not all workspaces or devices. Global click/scroll behavior, transitions and other boxes remain to be audited.
- **Public statistics:** Central data and publication rules, approval, disclosure thresholds and suppression remain open. Existing public figures must not be treated as authorized live aggregates.
- **Patient count and completeness:** The existing 4,000-patient reference set is synthetic. The requested 4,444 real-patient figure and all real patient/program/user completeness require authorized private reconciliation and provenance; no real records have been created or modified. The patient metadata card no longer asserts 100% completeness or fabricates GPS accuracy.
- **Foundation C-DIMS Coins:** The page now explains the five weighted proxy indicators and their limits and improves standings layout; it does not establish an independently validated measure of accuracy, timeliness, effectiveness, efficiency or disciplined performance. Workload/role fairness, scoring design, rewards governance and independent verification remain open.
- **Account identities and contrast:** The screenshots identify the navigation identity block and the workspace greeting banner. The default account signature now derives stable colors from the account ID for both bands; explicit personal color choices remain respected. It is a visual cue, not proof of identity: hash collisions and perceptually similar colors are possible, and accounts can intentionally choose the same palette. The role dot has padded space and an in-box outline to avoid clipping. Synthetic tests cover 93 default account signatures and gradient-stop contrast; browser geometry covers six synthetic roles at four widths with light/dark themes. Coins hero text also has a targeted contrast improvement. A comprehensive contrast and real-account/device accessibility audit remains open.
- **Department naming and reporting:** The media console title is now Media & Information Governance; the hospital liaison Monday navigation label is Hospital Department Update. The latter still opens the existing Monday meeting and is not yet a dedicated, complete hospital/clinical reporting workflow. Scope, authorization and reporting content remain open.
- **Release evidence:** This staged UI change includes non-browser regressions and an optional Chromium synthetic geometry/navigation test; physical device, accessibility, clinical and live-account acceptance remain outstanding. Record the merged PR and production deployment separately when confirmed.

## Completion evidence for each item

Record the decision-maker and approved requirements; implementation PR/commit and deployment; synthetic positive, refusal and scope tests; migration/rollback and audit behavior; browser/device/clinical/privacy acceptance as applicable; and explicit remaining limitations. Do not close an item based only on a preview URL or a passing build. Track external decisions and private documents by reference, not by storing sensitive contents here.
