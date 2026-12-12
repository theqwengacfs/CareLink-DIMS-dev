# Outstanding delivery tracker

**Current working sequence:** [sequential outstanding-work register](audit/SEQUENTIAL-OUTSTANDING-WORK.md). The older audit counts and verdicts below are historical and do not override the later safety findings, staged status or actual acceptance gates.

> **Historical prompt index and audit.** The A–D requirements are represented by
> the [source index](audit/PROMPT-SOURCE-OF-TRUTH.md) and the historical
> [line-by-line audit](audit/PROMPT-AUDIT-001.md); the full original A–D wording
> and referenced screenshots are not reproduced in those files. The later
> [19-point request](audit/PROMPT-SOURCE-002.md) is preserved verbatim. Earlier
> captured/count verdicts do not reflect subsequent safety discoveries or paused
> features; use the current sequential register and its linked reviews.

This tracker records known outstanding work; it is **not** proof of completion, clinical approval or production readiness. It is based on repository documentation and the partial 18-part cross-system audit in [draft PR #75](https://github.com/theqwengacfs/CareLink-DIMS-dev/pull/75), [audit at reviewed revision `231adc77`](https://github.com/theqwengacfs/CareLink-DIMS-dev/blob/231adc77f6265fc3a4815a262bfeefe4d4995646/docs/CROSS_SYSTEM_IMPROVEMENTS_WORK_IN_PROGRESS.md). Earlier A–D prompt messages are not preserved verbatim here; the later 19-point extension is. Re-check the original instructions when available before closing any item; another branch or a preview deployment is not evidence that a feature is on production.

## Deployment terminology — current shared system is development/test/demo

The Vercel target is technically named **production** by the hosting platform, and
merged `main` changes are deliberately captured there so the team has one shared
integration system. For this project it is a **development, testing and
demonstration deployment**, not an assertion that the system is ready for
clinical, operational or public production use. Each verified increment should
be merged and deployed to that shared target, then recorded with its remaining
limitations. The system can be described as fully production only after the
outstanding development work is complete and the applicable authorized privacy,
security, clinical, operational, backup/recovery and real-device acceptance
conditions have been met. A green deployment, test suite, or platform label does
not substitute for those conditions.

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
| 5 | **Two browsers, one account** — confirm the second is refused, accept the takeover, confirm the first is told *why* it was signed out | Behaviour is proven by `session-and-single-client` (54 checks, including a real-handler revoked-token route matrix, unchanged-snapshot assertion, and stale-logout owner-lease check) and the stateless signed-session boundary (11 checks), but the message on a real screen is your acceptance. |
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
| 14 | Independent review and device test of the user's **Capacitor `android/`** build | The wrapper now disables Android backup/cleartext HTTP and excludes roots in legacy and Android 12+ backup/data-transfer rules (12 static containment checks), including a corrected instrumentation app-ID expectation. Native authentication, offline security, a reproducible signed build and device acceptance remain open. `native-android/` is a separate project, not a substitute. |

## Safety and release rules

- Do not deploy draft PR #75 as a completed upgrade. Its held-work review, quality waiver safeguard, report printing, cycle manifest and other changes are partial and not merged into main at the time this tracker was written.
- **Legacy offline sign-in is paused in the updated client**, and existing offline credentials and held work are retained for review rather than deleted. A retained record can no longer renew its own shelf life (`touch()` is a no-op while the feature is paused), and erasure removes exactly one named account and refuses to rewrite a store it could not parse. Cached/older clients may still expose the earlier mechanism. It is not managed-device proof, a trusted-time 24-hour authorization, an encrypted per-account clinical vault or safe reconnect. Do not rely on it for confidential or durable clinical work; see [offline requirements](OFFLINE_SECURITY_REQUIREMENTS.md) and the sequential register.
- The legacy outbox is unencrypted and can lose refused work or falsely acknowledge partially rejected work. Do not rely on it for secure or durable clinical work. Do not clear browser storage, reset/recommission the shared installation, seed production, or delete held work as a shortcut. First-run commissioning no longer rewrites the live document or device storage before its request, but a commissioning attempt whose outcome is unconfirmed is fenced only for the life of that page; see [audit/POST-MERGE-PORT-REMAINDER.md](audit/POST-MERGE-PORT-REMAINDER.md).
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
8. **Icons — partial.** Seven names were drawn by screens but never defined, so `ic()` fell back to the "info" dot: the arrow on "View record", the pencil on "Message Drafts", the globe on "Open Partnership Analytics", the play glyph on "Run test", the printer in the print guidance, the laptop on the sign-in panel, and the second spelling "arrowright" in the statutory register. All seven are defined and `v6/test/icon-registry.mjs` now fails on any requested-but-undefined name, naming the call site. **Still open:** the visual audit of context and consistency across authorized roles, views and supported devices — the automated check proves the glyph exists, not that it is the right picture in that place.

8a. **Dead controls — partially closed.** `onClick()` resolves a `data-act` through `ACTIONS` and, when the name is missing, only writes a console warning: the button renders, takes the click and stays inert. **"Stay signed in"** on the 30-second inactivity warning was in that state — the person is told the session is ending, clicks the offered remedy, and is signed out anyway. It now asks the host to slide its own idle window (`SYNC.beat`), restarts the local clock, and distinguishes host-confirmed, device-only and unconfirmed in what it says. `v6/test/action-registration.mjs` compares every rendered `data-act` with the registry the application actually builds, so a new dead control is a suite failure rather than a discovery.

    An unreachable upload modal in `app.js` was removed: `openUploadModal` had no caller anywhere, and its only button had no handler. `FORMS.upload` remains implemented and guarded but is not reachable, which matches the decision to keep file transfer closed — `FILEVAULT.available()` returns `false` while the legacy `/api/files` service remains unapproved (see #173).

    **Deliberately untouched:** the pre-v6 `v6/src/sync.js` is outside the build order and is excluded from the bundle by an assertion in `bundle-boot.js`. Its conflict dialogue offers three choices (`sync-adopt`, `sync-keep`, `sync-both`) with no handlers, but that code cannot reach a person through the hosted app or the standalone `server.py` page. It is left as found because editing superseded source for a file that never ships would create the impression it is maintained. The new suite asserts it stays out of the build, so it cannot quietly become live.
9. **Care-cycle drawer/archive — partial in draft.** Replace the live scoped source-count manifest with a complete, immutable, correctly attributed cycle file and append-only access audit; design scoped notifications without expanding clinical access.
10. **International medical workspace — partial.** Existing authorized PDCA sharing and line discussions do not constitute the complete workspace. Define and enforce its approved scope.
11. **Referral and Care Cycle File — open.** Gather linked sources with correct attribution; define audience, consent, purpose, redaction, provenance and legally reviewed, scoped audited export. Do not default patient data to public.

    **The public half of "do not default to public" is now measured.** The unauthenticated portal is built from the same database the clinical registers read, and it states in its own banner that "zero patient names, National IDs, CCC numbers or individual disease profiles are ever exposed". `v6/test/public-portal-disclosure.mjs` holds that sentence to the behaviour: with nobody signed in, no patient name, patient code, household GPS coordinate or Kenyan mobile number survives once the published staff listing is excluded, and no control on the portal resolves to a clinical action. Injecting one patient name and code fails two checks.

    Measuring it correctly took three attempts, and the mistakes are recorded in the suite because they are the kind that ship as green. The first count "found" fourteen leaked patient names; all fourteen were fifteen **staff** cards — "Daniel Naphtaly Ombija · Head of Media" contains the patient "Naphtaly Ombija" as a substring, because common Kenyan name pairs collide. Word-boundary matching did not help: a space is a boundary. The check was only settled by removing the staff listing and re-testing, and the suite now says so.

    **Still open:** the care-cycle file and referral pack themselves — linked sources, attribution, consent, purpose, redaction, provenance and a legally reviewed scoped export — and whether anything is released publicly at all is the Foundation's decision, not the code's.
12. **PDCA formats and individual period — partial in draft.** Review normal/extended formatting and transitions; implement the MCM-confirmed individual period without bypassing the existing clinical authorization chain.
13. **Search and AI — partial.** Specify coverage, per-record permission checks, freshness, audit, evaluation and approved processing. Do not expose unshared records or make unverified medical claims.

    **What is now pinned.** `v6/test/search-and-read-audit.mjs` renders the destinations a field caregiver can reach and fails if any of them returns a record outside that person's scope — including when the search box is given another person's exact CareLink code, and when the county, area or status parameter in the address bar is forged. It also pins that opening a patient record writes a `patient.view` audit entry naming the reader, the record, the time and the hash. **That entry did not exist:** the denial path had always recorded `access.denied`, so the trail could show every person turned away and nobody who was let in. "Who opened this record, and when" could not be answered from the audit at all. `open-patient` is the funnel every route into a record passes through, so a newly added view cannot introduce an unrecorded read.

    The suite also caught two faults in its own first version, which is why the checks read the way they do. It collected destinations from a navigation field that does not exist (`it.view`; the field is `id`), so it rendered the same placeholder thirty times and reported no leaks — a green result that measured nothing. And it counted the search box echoing the typed code back into its own `value` as a returned record. Both are false-positive classes worth knowing about before trusting any similar sweep.

    **The assistant was the one unrecorded read.** Asking the assistant about a patient returns that patient's clinical detail — diagnosis, weight, adherence — and wrote no audit entry at all, while opening the same record from the register did. So clinical detail could be put in front of a person with no trace of the ask. The named-patient answer now appends a `patient.view` naming the person, the record and the route (`meta.via='assistant'`, so an inquiry can tell it from a register open). A question that names nobody records no read, which the suite also pins.

    **The age of the records is now stated with the answer.** Every reply already carried an `at` field, and `at` is `todayISO()` — the moment the question was asked. It says nothing about the data. A caseload figure computed from a snapshot saved thirty days ago, or from a browser that had lost the host entirely, came back identical to one computed from the live database: same shape, same wording, same confidence, on numbers people act on. `v6/test/assistant-freshness.mjs` now drives the sync layer through the states it can report and checks what the answer says in each: `connected` with a save today; `connected` with a save thirty days ago, which must state the age and warn that anything recorded since is absent; one day, which must not read "1 days"; `device`, where no central server has ever answered, which must say the records are on this device only and may be missing updates made elsewhere; and a save date in the future, which must be called a clock disagreement rather than printed as a negative age. The age is also exposed as a structured `dataFresh` field so a renderer or log can read it without parsing prose. Removing the suffix fails ten of nineteen checks.

    **Still open:** retrieval evaluation, approved processing and model governance, and the coverage question for anything indexed outside the register. Scope, read-audit and the age of the records are now measured, not asserted.
14. **Device layouts — partial.** Shared chart/cost-card layout improvements and sampled synthetic browser checks are described in [chart and policy layout](CHART_AND_POLICY_LAYOUT.md); other draft workspace layout changes are not included. Complete role-by-role PC, tablet, phone, zoom, keyboard and assistive-technology acceptance; sampled browser coverage is not universal device acceptance.
15. **PWA and sync — open.** Select managed-device proof and trusted 24-hour expiry; implement an encrypted scoped vault, safe command policy, isolated durable queues, idempotent receipts, atomic acknowledgements, conflict recovery, integrity-protected audit, revocation and real-device tests. Draft PR #75 has partial fail-closed handling, not complete sync recovery. See [offline security requirements](OFFLINE_SECURITY_REQUIREMENTS.md).
16. **Pane behavior — partial in draft.** Verify touch, keyboard and browser behavior, preferences and navigation on supported devices.
17. **Pane role audit — partial.** The direction that was unguarded is now covered: `v6/test/nav-baseline.js` pins every role's offered destinations (36 roles, 987) and fails when a role silently gains or loses one, and `v6/test/nav-reachability.js` asserts that each offered destination actually opens for that role (965 destination/role pairs). Authority is pinned separately: `v6/test/capability-baseline.js` covers 36 roles and 887 granted capabilities, including the roles holding an escalation primitive and any role the permission builder special-cases without the catalogue defining it. **Still open:** the approved account/role list is an organizational document, not something the code can supply, and "an authorized alternative exists before hiding any destination" remains a policy judgement recorded in the baseline rather than proven by it.
18. **Policy-card overlap — partial.** The policy-card metadata wrapping fix and synthetic browser checks are described in [chart and policy layout](CHART_AND_POLICY_LAYOUT.md). Complete global rendered visual audit and physical-device acceptance, beyond the tested template.

## Civil dates — a defect class, not three accidents

Three separate faults had one cause: a civil date taken by slicing a UTC
instant. Kenya is UTC+3 all year, so for the first three hours of every Nairobi
day the UTC date is still yesterday.

- **Delegation window** (batch 6). A handover ending 31 January stayed active
  until 03:00 on 1 February, and opened three hours early at the other end — the
  window that decides whether a reliever may see a patient's record.
- **Field roster week** (batch 7). A person opening the planner at 00:30 on a
  Monday was given the *previous* week's five working days **and** had the
  proposal filed under the previous week's start.
- **Handover packet dates** (batch 7). A seeded leave period started yesterday
  for anyone reading it between midnight and 03:00 EAT. The TB refill status
  compared against the UTC day, so a course that had run out still read as
  covered, and a refill window that had opened still read as closed. The
  delegation-issued message named the wrong final day.

All three are invisible in the afternoon, which is when tests usually run, and
all three are wrong exactly when a field worker starts early.

**Each is now pinned at the boundary, with the clock frozen into the hours where
the two dates differ** — `delegation-window.mjs` (17), `roster-week-boundary.mjs`
(17), `civil-date-fields.mjs` (16). Each suite was shown to fail when the fault is
put back. The first version of the packet check passed against the defect because
it read the clock, which is the trap this whole section is about; the suite now
records that. A source sweep also fails if a new civil date is taken by slicing
an instant.

**Still open:** the sweep excludes `v6/src/sync.js`, which is outside the build
and asserted to stay out, and it judges lines rather than data flow, so a date
computed indirectly still needs a reviewer. Server-side date handling in
`api/index.js` was not audited by this pass.

## Additional outstanding items

- **Official calendar and weeks:** obtain the organization's observances, Monday/Friday times and 52-week boundary rule; design archive-key migration before replacing provisional labels. See [planning work](PLANNING_AND_PDCA_WORK_IN_PROGRESS.md) and [devotions](DEVOTIONS-AND-ROSTER.md).
- **Minutes and roster:** the official minutes template is deferred until the organization provides it. Plan preservation/migration of the device-only ledger. Design shared-devotion amendments, post-minutes substitutions and staff-change roster handling. Do not assume attendance or historic devotion completion.
- **Late paper receipts:** establish an auditable correction/late-addition process after a Monday draw. Physical receipt confirmation is an attestation, not independent proof.
- **Clinical forms:** obtain the missing discharge source page 2, secure field-by-field professional sign-off, resolve Trial Report edge cases and review server-side clinical schema enforcement. See [forms audit](FORMS-AND-COORDINATION-AUDIT.md).
- **Native Android:** implement identity, role enforcement, production API access, secure storage/sync, clinical and operational workflow parity, signed release and device acceptance before real use. The existing native application is a fictional-data preview, not production parity. See [native preview](../native-android/README.md).
- **Report history and output:** draft PR #75 says archive entries retain metadata but are reconstructed from current data; implement immutable snapshots if required. Validate all report layouts, long narratives, Word and PDF output and actual printer behavior. See [PDCA layout](PDCA-REPORT-LAYOUT-AND-PROVENANCE.md).
- **Full privacy:** the repository-only check is not clearance. Obtain the authorized workbook through a private channel, use ephemeral storage and complete the full identity comparison under [privacy verification](PRIVACY_VERIFICATION.md). Never put workbook contents in chat, Git or test fixtures.
- **Real-world acceptance and live diagnostics:** investigate the account/setup issue described in draft PR #75 without assuming its cause. Verify authorized real-account access, configured data, PC/Android/tablet layouts, accessibility, physical printer output and two-account calling using an approved test plan. Synthetic patient counts do not establish production counts. Do not reset or seed live data to test.
- **Dependencies and release security:** At v6.11.5, `npm audit --omit=dev` and the full dependency audit both report zero vulnerabilities after the transitive production resolution `minimatch` was moved from 11.0.9 to 11.0.10. **Re-run at v6.11.22** (2026-12-12) after a clean `npm install`: both audits report **0 vulnerabilities**, and `package-lock.json` was byte-identical afterwards, so the result describes the lockfile in this repository rather than a resolved set from a different day. Re-run and review advisories whenever dependencies change; dependency audit is not privacy, security, clinical or legal sign-off, and production exposure must not be conflated with development-only findings.

## Subsequent 16-point request — staged, not complete

See [request traceability](REQUEST-TRACEABILITY.md) for the reconstructed numbered references and evidence. The original numbered text is not in the available context; exact line-by-line completeness cannot be verified until it is provided.

- **Sessions:** Explicit logout attempts durable revocation and owner-checked lease release. A second browser is refused by default and may make an explicit current-password takeover; the losing signed session ID is revoked and the older window receives `session_superseded`. Browser tab closure still cannot reliably notify the server, and refresh or a background tab must not silently terminate other work. There is no immediate tab-close guarantee. [Session handoff design gate](SESSION-HANDOFF-DESIGN-GATE.md) records the implemented boundary, remaining route/in-flight review and target-device acceptance.
- **Documents — in progress, not secure sharing:** The hosted `api/index.js` has no `/api/files` implementation. The older standalone `v6/server.py` file list, upload and download routes require a session but do not enforce document-level patient or recipient authorization, and do not scan uploads. The user chose to keep the legacy routes running and preserve existing files. The client now warns about this exposure, checks metadata scope, does not mark a failed file open as successful, verifies upload receipts and avoids creating a document record after an unconfirmed upload. These client-side checks do **not** secure direct legacy server requests. The user has clarified that private storage and malware-scanning services are not yet available: defer integration, but retain both as future build needs. Secure scanning/uploads, editing, personal libraries and selected user/department/team sharing (including tags, notes and the TB-completion example) still require approved private storage, malware scanning, server authorization, audit and migration/recovery. No real file was accessed or migrated.
- **Navigation, transitions and boxes:** Patient-record tabs now focus and reveal their selected section. Patient metadata and the executive action matrix have container-aware layouts; synthetic browser checks cover selected narrow and wide containers, not all workspaces or devices. Global click/scroll behavior, transitions and other boxes remain to be audited.
- **Public statistics:** Central data and publication rules, approval, disclosure thresholds and suppression remain open. Existing public figures must not be treated as authorized live aggregates.
- **Patient count and completeness:** The existing 4,000-patient reference set is synthetic. The requested 4,444 real-patient figure and all real patient/program/user completeness require authorized private reconciliation and provenance; no real records have been created or modified. The patient metadata card no longer asserts 100% completeness or fabricates GPS accuracy.
- **Foundation C-DIMS Coins:** The page now explains the five weighted proxy indicators and their limits and improves standings layout; it does not establish an independently validated measure of accuracy, timeliness, effectiveness, efficiency or disciplined performance. Workload/role fairness, scoring design, rewards governance and independent verification remain open.
- **Account identities and contrast:** The screenshots identify the navigation identity block and the workspace greeting banner. The default account signature now derives stable colors from the account ID for both bands; explicit personal color choices remain respected. It is a visual cue, not proof of identity: hash collisions and perceptually similar colors are possible, and accounts can intentionally choose the same palette. The role dot has padded space and an in-box outline to avoid clipping. Synthetic tests cover 93 default account signatures and gradient-stop contrast; browser geometry covers six synthetic roles at four widths with light/dark themes. Coins hero text also has a targeted contrast improvement. A comprehensive contrast and real-account/device accessibility audit remains open.
- **Department naming and reporting:** The media console title is now Media & Information Governance; the hospital liaison Monday navigation label is Hospital Department Update. The latter still opens the existing Monday meeting and is not yet a dedicated, complete hospital/clinical reporting workflow. Scope, authorization and reporting content remain open.
- **Release evidence:** This staged UI change includes non-browser regressions and an optional Chromium synthetic geometry/navigation test; physical device, accessibility, clinical and live-account acceptance remain outstanding.

    Recorded as confirmed, each against the merged commit and the deployment built from it: #172 `ce3fda6`; #174 `e9d4322`; #175 `48ae367`; #176 `b533a2b`; #177 `463c319`. Every one was verified by comparing the deployed tree with the tested tree and loading the production page; a deployment being present is not acceptance, and none of the above is physical device, accessibility, clinical or live-account acceptance.

## Development desk chain — trace added, desk still paused

The CCC / PSC development desk is a four-step chain: the MCM permits the desk,
the County Office Administrator authorises it, a clinician submits a referral
naming a patient, and the MCM approves it. Each step wrote its own timestamp onto
the record; **none of them wrote to the audit trail**, so a referral could carry
an approval with no ordered, hash-chained account of how it became approved — and
the record's own fields are exactly what an unauthorised writer would edit.

All four now append an entry naming the person and, for the referral steps, the
patient record. `v6/test/referral-desk-chain.mjs` pins the entries, their
sequence, their hashes and their links, and asserts the desk is still gated on
`window.CARELINK_DEVELOPMENT_WORKSPACE`, which app.js never sets and only the
experimental team-preview server does. The desk is **still paused on the hosted
deployment**; this adds a trace, not an approval.

The suite states its own limit: it does not click through the four-step UI, which
needs the preview server. It measures the gate, the entries and their chain
integrity, and says so rather than implying more.

**Also checked, no change needed:** every report generation path already stores a
SHA-256 over the printed HTML, so an issued report reopens as the document that
was signed off rather than being rebuilt from today's register — the tracker's
"reconstructed from current data" note was out of date. Report archiving is
deliberately paused while online (a hosted browser is a scoped client, not a
global scheduler) and the UI says so and hides the buttons. Public-statistics
suppression already implements primary *and* complementary suppression with a
named release, and was exercised with small, zero, negative, fractional, string
and single-cell inputs without finding a way to recover a hidden cell.

## Caseload definition — one number, or no number

The assistant answered "how many patients do we have" with a figure that contradicted itself two sentences later:

```
Your authorised caseload is **3363 active** patients (4000 records visible in total; ...)
Rolling caseload check: opening 1678 + new 0 minus discharged 0 = **1678** (system active count 1678).
```

Both numbers came from the same database and the same signed-in person. The reply then offered the reader an explanation — "Difference indicates a status change or date outside the period" — which told her that her own records were inconsistent. The fault was three separate definitions of "in care" living in three files, and none of them was wrong on its own terms:

1. **Which counties the report may count.** `patientFigures` resolved scope from the role alone. The lead MCM holds a deliberate two-county clinical reach (`leadMcmClinicalCounty`), honoured by `repo.scope` and by `RBAC.patientVisible` but not by the report. She read a 4,000-patient register and was told her caseload was 1,678. **1,685 patients** were missing from a report built to count them.
2. **Whether an un-enrolled record is a beneficiary.** The demonstration register stamps an `enrolledAt` onto every record it creates, including the assessment pipeline, so a cycle start taken from that field alone pulled **18 patients still being assessed** into the active caseload. This was not one account's problem: with only this fault reintroduced, **53 accounts across 32 roles** disagree between the register and the report.
3. **Whether `discharge_recommended` is still care.** It is: the state machine's only route in is from `active`/`extension`, and it can be declined back to `active`. `bmi_clinical6` and `insight6` already counted it; the register count did not. **16 patients** sat on the wrong side of that.

`CARE_STATUS` in `core.js` now defines `inCare` and `pipeline` once, and the register count, the Patient Figures report, the BMI register, the insight counts and the assistant's per-county line all read it. All four now agree at **3,379**, and the executive snapshot's counties sum to it (1,669 + 1,710).

`v6/test/caseload-definition.mjs` (21 checks) pins the agreement rather than any particular total, so it keeps holding as the register changes: it compares register, report and per-county line for every scoped account, asserts the assistant's top and bottom figures match and that it no longer prints the inconsistency sentence, and moves one established patient back into assessment to confirm both counts drop by exactly one. Each of the three faults, reintroduced alone, fails it.

## TB refill status — the cover has to run out before it is called run out

`TBCARE.nextDue` decided a refill's status from the refill window alone. A ten-day course given nine days ago still had a dose left — `daysToExhaust` was `0` — but the row read **`overdue`**, with copy saying "The cover ran out on *<a date still to come>*". `daysToExhaust` is not rendered anywhere, so the status word was the only signal a person had. Keeping an accurate stock count meant a patient reading as needing tablets they still held, and the patient who had genuinely run out read identically. On a course that must not be interrupted that is the worse way round: the board becomes noise and the row that matters stops standing out.

The status is now anchored on the cover, not the window — `overdue` and `missed` both claim the patient has no tablets left, so they may not be used while any remain — and the window only decides the wording. `v6/test/tb-refill-status.mjs` (18 checks) pins eight boundary days from freshness to past the grace period, cross-checks every `overdue`/`missed` row against its own `daysToExhaust`, refuses any panel that dates a run-out in the future, and requires an open window with cover remaining to be described in terms of the cover it still has. Reverting the ternary fails two checks.

## Role preferences — eighteen switches, none of them connected

Settings → role preferences offered eighteen toggles across seven role groups, each rendered as **Enabled** beside a specific promise. Three of them:

- **Mandatory Signed Consent Verification Gate** — "Block publication if beneficiary consent has expired or lacks guardian co-signature for minors." (media head, PR; on by default)
- **Strict Receipt & Voucher Reference Check** — "Highlight disbursements and hospital reconciliations awaiting supporting voucher numbers." (finance, procurement)
- **Auto-Compile Full Discharge Summary on Approval** — "Generate the printable Patient Programme Discharge Summary and Referral Handover sheet upon discharge." (nurse, MCM, dept head)

**Not one of the eighteen keys is read anywhere outside the file that draws the switch.** The button stores a value in `personalPrefs` that no other code consults. A media officer was shown a consent gate switched on, and the application would publish without one.

Wiring eighteen behaviours is eighteen design decisions, and several would change clinical or financial behaviour that is deliberately paused. Saying a safeguard is active is not a design decision. Every row now reads **not yet applied** with "This setting is recorded but does not yet change what the system does", and each card carries a banner that also states what remains true: *the clinical, finance and consent rules that do run are enforced regardless of these switches*. Stored preferences are preserved, so wiring a key later honours the choices people have already made, and `ROLE_PREF_WIRED` is the one place a key is declared connected.

**Two are now genuinely connected.** `focusDigest` — "Show Daily Priority Summary Strip" — is `heroQuickTabs()`, the strip itself, so the switch removes it and restores it. `critBannerFirst` — "Pin Critical Clinical Concerns & Escalations First" — reorders the attention page: with the switch off the clinical block is drawn below the administrative one and the page says the position is a preference, not a judgement about urgency.

`ROLE_PREF_WIRED` is the single declaration of which keys are connected. `v6/test/role-preference-honesty.mjs` (48 checks) holds three things together: a switch is rendered as an active control if and only if it is declared; each declared switch is driven through both positions on the real render path; and a switch the code demonstrably honours may not be flagged. The first version of these checks read each row up to the *next* key and so swallowed the following row's badge, and deleting a declaration while the code still honoured the preference passed every check — both are now pinned, and each of the four mutations fails.

**The remaining sixteen stay flagged**, because wiring each one is a decision about clinical or financial behaviour that has been deliberately paused — starting with `strictConsentGate` (block publication without signed consent) and `receiptEnforce` (flag disbursements lacking a voucher), which are the two with real safety consequences.

## Announcement reach — the rule was right, the silence was not

Publishing to the Nyalenda ministry area showed the author *"Current audience: 2 · One ministry area · Nyalenda"*. The area rule selects four accounts. The two that were left out are unconfirmed seats — including **the caregiver who holds all 286 of Nyalenda's patients** — and `resolve()` excludes unconfirmed seats on purpose, because a notice must not be addressed to an account nobody can sign into yet.

The exclusion is correct. The silence around it was not: the author saw a count with no hint that the rule had found anyone else, so a clinic-day notice read as sent while the person who would have brought the patients never received it. It is systemic — of 93 accounts in this register, **57 are unconfirmed, and every caregiver is among them**. "One role · caregiver" names 10 people and reaches 2; a Kisumu county letter names 70 and reaches 29.

`addressed()` now returns what the rule selects before the eligibility gate, with the reason for each exclusion. `publish()` records `namedCount`, `excludedCount`, `excludedWhy` and an `exclusionNote` — *"2 of the 4 accounts this audience names can be reached. 2 cannot sign in yet (2 not yet confirmed) and will not see it."* — the audit entry records reached-of-named, and the confirmation says so in the error tone rather than the warning tone. An audience whose holders all exist but none can sign in is no longer refused as "includes nobody". Reach itself is unchanged: an unconfirmed seat is still never counted, which the suite enforces.

`v6/test/announcement-reach.mjs` — 24 checks. Muting the note fails 3; disabling the exclusion rule fails 7.

## What cannot be closed from this repository

A request to "solve all of them" needs this stated plainly, because most of the open items are not code.

| Cannot be closed by code | Count | Why |
|---|---:|---|
| Foundation decisions | 3 | Calendar boundary rule, the 4,444-patient reconciliation, the 16 → 11 department mapping. Each is an organisational decision, not a defect. |
| Physical / account acceptance | 5 | Tablet and desktop sign-in, two-browser refusal, a real printer, stylus ink, offline sign-in. Needs a person and a device. |
| Licences and third parties | 4 | Bible translation licence, private storage and malware scanning supplier, clinical/privacy review, lawful source for any real engine. |
| Private-process verification | 2 | Real-patient completeness and independent review of the Capacitor build. Must run outside this repository. |
| Design decisions with no approved requirement | ~20 | Care Cycle File audiences and consent, PWA/sync vault, internal workspace scope, native Android parity, immutable report snapshots. Writing code before the requirement is approved would produce a system nobody specified. |

**Nothing in the table above can be discharged by editing source.** What can be done, and has been done in each batch, is to make the residual risk explicit and measured rather than assumed: a fault that is written down with a suite that fails when it returns is a different object from one that is merely listed.

## Record integrity — measured once, as a regression guard

Nothing in a browser store enforces that a visit belongs to a patient that
exists. `v6/test/record-integrity.mjs` measures the seeded dataset across nine
links: 48,785 visits and 4,000 patients, plus concerns, transactions, requests,
documents, conditions and form records. At this commit there are **zero** dangling
references, zero blank required links, zero duplicate identifiers, and every
patient sits in a ministry area and county that the catalogue defines.

The suite also injects a dangling visit, a duplicate patient identifier and a
patient in an unknown area, and asserts the same checks report them — because a
green result that cannot go red is not evidence.

It also answers the client half of the role-catalogue question: a forged `roles`
row with `perms:['*']` and a global scope does not widen what the browser grants
or returns. `role-catalogue-authority.mjs` already covers the server refusing the
same forgery.

**This proves the shape of the synthetic dataset, not that live data is intact.**
Live integrity needs the approved private process (row 13). Deletion paths that
could create orphans are the place this would break first, and are not exercised
here.

## Completion evidence for each item

Record the decision-maker and approved requirements; implementation PR/commit and deployment; synthetic positive, refusal and scope tests; migration/rollback and audit behavior; browser/device/clinical/privacy acceptance as applicable; and explicit remaining limitations. Do not close an item based only on a preview URL or a passing build. Track external decisions and private documents by reference, not by storing sensitive contents here.
