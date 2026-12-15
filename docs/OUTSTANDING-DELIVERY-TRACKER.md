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

1. **Quality and evidence — partial; export certification implemented.** A report could be generated and exported while a **blocking** data-quality finding stood against records inside its own scope, and nothing on the document said so. The system had already decided blocks are not advisory — `DQ6.waive()` refuses them with *"Blocking findings are corrected in the record, not waived"* — but that rule never reached the export.

    Every report now carries a certification computed from the **same scanner the quality page uses**, restricted to the report's own county and frozen with the version it describes: status, blocking count, rule names, and the moment it was checked. An uncertified report prints the position on the document itself, names the rule so a reader can go and fix it, and distinguishes *not certified* from *no data* — the figures are real, the document is not signed.

    County containment was verified: a block in Homa Bay leaves a Kisumu report certified, and uncertifies the whole-country report. What is deliberately **not** decided here is whether a given report type may be issued at all while a block stands, and who may certify an exception — those are policy questions of the same kind as item 17's approved role list.

    `v6/test/report-certification.mjs` — 20 checks. Ignoring blocks fails 4; dropping county scoping gives 19/20; not printing the banner fails 4.

    **Still open:** per-record authorized evidence attachments, validation, malware scanning, retention, redaction, deletion, and replacement of the remaining legacy free-text waivers with scoped, versioned, server-owned decisions. The waiver path as it stands is fail-closed and is pinned by the same suite: hosted refuses outright, `dq.manage` is required, blocks cannot be waived, a reason of at least twelve characters is demanded, waivers expire, and every one is audited. Review and replace legacy free-text waivers with scoped, versioned, server-owned decisions; review other free-text and historical audit records. In draft PR #75 shared legacy waivers are deliberately withheld, not migrated or deleted.
2. **Monday decisions — open.** Record acceptance/on hold/not accepted, MCM-confirmed individual period and decision date, assignment and conditional progression; enforce existing enrollment authority, versioning, history, notifications and scope.
3. **Caregiver plan — open.** Add structured plan items, item details, assignment, escalation and MCM-confirmed duration. Fixed reflection prompts in the draft are not trained clinical AI. A model trained on clinical records needs approved sources, lawful processing and independent clinical/privacy/security review.
4. **Month boundaries — arithmetic fixed; the policy rule is still yours.** Confirm rules and implement properly authorized monthly commitments and forecasts; current guidance/segmentation is not a purchase or automatic allocation.
    **Fixed in source (this change):** the forecast collected money already ordered — `SPECIAL_BUDGETS.spend().open` — displayed it in a column, and then excluded it from every calculation. On a 780,000 KES line with 60,000 paid and 500,000 committed it reported "594,000 under" and authorised **34,286 a day** of money already owed. With commitments subtracted the allowance is **10,476**, and the variance a reader acts on is the committed-aware -94,000 rather than the paid-only -594,000. Committed money now reaches the projection, the county totals, the month-end position and the allowance; the paid-only figures are still shown beside them so the difference between the two is inspectable rather than hidden. An over-committed line reports zero allowance and never a negative one, which would read as a refund. Pinned by 23 checks in `v6/test/budget-commitments.mjs`; reverting the allowance to `budget - paid` or the variance to paid-only fails the suite.
    **Still yours to decide:** what a monthly commitment *means* — which orders count as committed, whether a commitment may be cancelled after the month closes, who may authorise one, and what a forecast is permitted to imply. The arithmetic above computes whatever rule you set; it does not choose it. The clearance figures remain guidance and are still not an automatic allocation.
5. **Handwriting — open.** Design stylus input, approved recognition, proofing and original-stroke provenance; do not represent typing or pasted images as verified signatures.
6. **Performance — measured here, device acceptance still open.** Defined metrics and benchmarked nine authorised workloads against stated ceilings, and the benchmark found three quadratic scans. `SCHED.lastContact` filtered all 48,785 visits for every patient it was asked about; `PLAN6.fieldDays` ran an `Array.find` over 4,000 patients for every visit; `PLAN6.week` recomputed every due date once per day of the week. The visit planner drew in 2,627 ms. With the scans indexed and `due()` hoisted out of the loop it drew in 592 ms, and `lastContact` was verified to return an identical answer for 400 patients, so the change is cost and not behaviour.

    `v6/test/performance-budgets.mjs` — 21 checks: nine workload ceilings, a first-paint bound, a linear-scaling probe, and a **deterministic work counter** that reads how many patient records a planner draw touches. The counter is what makes the quadratic fault catchable: on a quiet machine the buggy version still finished inside a 1.5 s budget, but it read 2,217,386 patient records to plan 1,526 stops where the correct version reads 4,000. Restoring the per-visit `find` fails that check; restoring the per-patient scan fails the planner budget at 2,399 ms.

    **Still open:** target-device acceptance. A ceiling measured on this machine is not a claim about a Samsung Tab A11+, and the tracker does not make that claim.
7. **Announcements — open.** Define authorized recipients, privacy, delivery/read states, quiet hours, accessible opt-in sound/highlighting and offline behavior.
8. **Icons — partial.** Seven names were drawn by screens but never defined, so `ic()` fell back to the "info" dot: the arrow on "View record", the pencil on "Message Drafts", the globe on "Open Partnership Analytics", the play glyph on "Run test", the printer in the print guidance, the laptop on the sign-in panel, and the second spelling "arrowright" in the statutory register. All seven are defined and `v6/test/icon-registry.mjs` now fails on any requested-but-undefined name, naming the call site. **Still open:** the visual audit of context and consistency across authorized roles, views and supported devices — the automated check proves the glyph exists, not that it is the right picture in that place.

8a. **Dead controls — partially closed.** `onClick()` resolves a `data-act` through `ACTIONS` and, when the name is missing, only writes a console warning: the button renders, takes the click and stays inert. **"Stay signed in"** on the 30-second inactivity warning was in that state — the person is told the session is ending, clicks the offered remedy, and is signed out anyway. It now asks the host to slide its own idle window (`SYNC.beat`), restarts the local clock, and distinguishes host-confirmed, device-only and unconfirmed in what it says. `v6/test/action-registration.mjs` compares every rendered `data-act` with the registry the application actually builds, so a new dead control is a suite failure rather than a discovery.

    An unreachable upload modal in `app.js` was removed: `openUploadModal` had no caller anywhere, and its only button had no handler. `FORMS.upload` remains implemented and guarded but is not reachable, which matches the decision to keep file transfer closed — `FILEVAULT.available()` returns `false` while the legacy `/api/files` service remains unapproved (see #173).

    **Deliberately untouched:** the pre-v6 `v6/src/sync.js` is outside the build order and is excluded from the bundle by an assertion in `bundle-boot.js`. Its conflict dialogue offers three choices (`sync-adopt`, `sync-keep`, `sync-both`) with no handlers, but that code cannot reach a person through the hosted app or the standalone `server.py` page. It is left as found because editing superseded source for a file that never ships would create the impression it is maintained. The new suite asserts it stays out of the build, so it cannot quietly become live.
9. **Care-cycle drawer/archive — the access audit now covers the archive.** The manifest half was already done and tested: a version per patient, a digest over the content, a named issuer, and a hash-chained access entry every time a file is opened (`cycle-file-api.mjs`). What was missing is the archive itself. Archiving a care review is the moment a cycle is closed and read in full — the review, its revisions, the evidence behind it — and it wrote **nothing** to the access trail. The decision was recorded in the general audit; the access was not. The one read nobody would go back and add was the one that left no trace on the file.

    The archive now appends to the **same** chain, with the same hashing, so the two paths cannot disagree about what happened: patient, review, cycle, file version, actor, device and moment, chained to the entry before it. A chain that does not verify is not continued — the archive reports `auditRecorded:false` and tells the person to report it, rather than laundering an altered trail into a fresh-looking one.

    `v6/test/cycle-file-archive-audit.mjs` — 15 checks. Not appending gives 7/15; silently continuing a broken chain gives 14/15.

    **Still open:** the complete cycle file itself (linked sources, attribution, redaction, provenance), and scoped notifications that do not expand clinical access.
10. **International medical workspace — scope enforced; the workspace design is still the Foundation's.** The enforce half is now done, and it exposed the widest grant in the system. The seat is declared `external:true` with a written remit of reviewing 120+ day PDCA overstays, and was given `records:'global'` with `patient.view.clinical`: measured against the synthetic estate that put **all 4,000 patients, and the clinical detail of each, in front of an outside party**, while **zero** dossiers had been shared with it. The workflow layer had already enforced the narrower rule — every international command resolves through *"only the international medical team may review an MCM-authorized, shared revision"* — so the role catalogue was the half that disagreed with the system's own rule, and the register page follows the catalogue.

    A `shared` record scope now means what it says: a record is visible when a dossier naming it has actually been shared **with an authorized revision behind it**. Five states were driven — shared with no authorization, a share pointing at a missing revision, a revision that is not an `authorized` event, an authorization naming a different patient, and a genuine MCM authorization — giving 0, 0, 0, 0 and 1 visible patient respectively.

    Found while proving that: **`clinicalView()` asked only whether the role held `patient.view.clinical`, never whether the record was in that person's scope**, so clinical detail stayed readable by direct call after the register was narrowed. A capability says what kind of thing you may read; scope says whose. Fixed, and the MCM and a field caregiver were re-checked to confirm legitimate clinical access still works.

    The team keeps every page, console, message and review capability it was reviewed with: the navigation and capability baselines are unchanged at 111/111 each. Narrowing reach is a privacy decision; removing a workspace somebody needs is a different decision nobody has made.

    `v6/test/intl-workspace-scope.mjs` — 21 checks. Reverting the scope to `global` gives 9/21; removing the `shared` rule from `patientVisible` gives 11/21; removing the `clinicalView` record check gives 20/21.

    **Still open:** the workspace itself — what an external reviewer should be offered in place of a register they no longer see, and whether an external seat should hold `clinical.mcm` at all. Both are the approved-scope question, which is a Foundation document.
11. **Referral and Care Cycle File — open.** Gather linked sources with correct attribution; define audience, consent, purpose, redaction, provenance and legally reviewed, scoped audited export. Do not default patient data to public.

    **The public half of "do not default to public" is now measured.** The unauthenticated portal is built from the same database the clinical registers read, and it states in its own banner that "zero patient names, National IDs, CCC numbers or individual disease profiles are ever exposed". `v6/test/public-portal-disclosure.mjs` holds that sentence to the behaviour: with nobody signed in, no patient name, patient code, household GPS coordinate or Kenyan mobile number survives once the published staff listing is excluded, and no control on the portal resolves to a clinical action. Injecting one patient name and code fails two checks.

    Measuring it correctly took three attempts, and the mistakes are recorded in the suite because they are the kind that ship as green. The first count "found" fourteen leaked patient names; all fourteen were fifteen **staff** cards — "Daniel Naphtaly Ombija · Head of Media" contains the patient "Naphtaly Ombija" as a substring, because common Kenyan name pairs collide. Word-boundary matching did not help: a space is a boundary. The check was only settled by removing the staff listing and re-testing, and the suite now says so.

    **Still open:** the care-cycle file and referral pack themselves — linked sources, attribution, consent, purpose, redaction, provenance and a legally reviewed scoped export — and whether anything is released publicly at all is the Foundation's decision, not the code's.
12. **PDCA formats and individual period — the normal→extended transition now requires an MCM.** The formatting and the extended-field policy were already right: `PDCAX.validateFields` defaults to the stricter extended field set over `policyDays=120`. The transition was not. `extensionRequired()` decided whether an overstay had been reviewed by reading the **status string** on a care review. The workflow refuses to set `authorized` without an MCM, but this check never consulted the workflow — it trusted the stored field. A record written into the register by anyone, *including the caregiver whose own continuation was the question*, cleared a clinical gate with no MCM anywhere in the chain.

    That is the difference between enforcing an authority and recording one. A record now counts only when it names the authorizing MCM and the moment, that person still holds the MCM role, and the authorization is inside the ninety-day window. Everything else leaves the requirement standing, which is the fail-closed direction: the case stays on the extension list until a person with the authority signs it.

    `v6/test/pdca-extension-signoff.mjs` — 10 checks. Restoring status-only trust gives **4/10**, reproducing the original defect exactly. The suite also pins the neighbouring states that must not clear the requirement: `reviewed` alone, another cycle's authorization, an authorization older than ninety days, one with no recorded moment, and one signed by somebody who has since lost the MCM role.

    **Still open:** the MCM-confirmed *individual period* as a distinct decision with its own record. The transition now requires the authority; the period itself is not yet a field somebody sets.
13. **Search and AI — partial.** Specify coverage, per-record permission checks, freshness, audit, evaluation and approved processing. Do not expose unshared records or make unverified medical claims.

    **What is now pinned.** `v6/test/search-and-read-audit.mjs` renders the destinations a field caregiver can reach and fails if any of them returns a record outside that person's scope — including when the search box is given another person's exact CareLink code, and when the county, area or status parameter in the address bar is forged. It also pins that opening a patient record writes a `patient.view` audit entry naming the reader, the record, the time and the hash. **That entry did not exist:** the denial path had always recorded `access.denied`, so the trail could show every person turned away and nobody who was let in. "Who opened this record, and when" could not be answered from the audit at all. `open-patient` is the funnel every route into a record passes through, so a newly added view cannot introduce an unrecorded read.

    The suite also caught two faults in its own first version, which is why the checks read the way they do. It collected destinations from a navigation field that does not exist (`it.view`; the field is `id`), so it rendered the same placeholder thirty times and reported no leaks — a green result that measured nothing. And it counted the search box echoing the typed code back into its own `value` as a returned record. Both are false-positive classes worth knowing about before trusting any similar sweep.

    **The assistant was the one unrecorded read.** Asking the assistant about a patient returns that patient's clinical detail — diagnosis, weight, adherence — and wrote no audit entry at all, while opening the same record from the register did. So clinical detail could be put in front of a person with no trace of the ask. The named-patient answer now appends a `patient.view` naming the person, the record and the route (`meta.via='assistant'`, so an inquiry can tell it from a register open). A question that names nobody records no read, which the suite also pins.

    **The age of the records is now stated with the answer.** Every reply already carried an `at` field, and `at` is `todayISO()` — the moment the question was asked. It says nothing about the data. A caseload figure computed from a snapshot saved thirty days ago, or from a browser that had lost the host entirely, came back identical to one computed from the live database: same shape, same wording, same confidence, on numbers people act on. `v6/test/assistant-freshness.mjs` now drives the sync layer through the states it can report and checks what the answer says in each: `connected` with a save today; `connected` with a save thirty days ago, which must state the age and warn that anything recorded since is absent; one day, which must not read "1 days"; `device`, where no central server has ever answered, which must say the records are on this device only and may be missing updates made elsewhere; and a save date in the future, which must be called a clock disagreement rather than printed as a negative age. The age is also exposed as a structured `dataFresh` field so a renderer or log can read it without parsing prose. Removing the suffix fails ten of nineteen checks.

    **Still open:** retrieval evaluation, approved processing and model governance, and the coverage question for anything indexed outside the register. Scope, read-audit and the age of the records are now measured, not asserted.
14. **Device layouts — partial.** Shared chart/cost-card layout improvements and sampled synthetic browser checks are described in [chart and policy layout](CHART_AND_POLICY_LAYOUT.md); other draft workspace layout changes are not included. Complete role-by-role PC, tablet, phone, zoom, keyboard and assistive-technology acceptance; sampled browser coverage is not universal device acceptance.
15. **PWA and sync — open.** Select managed-device proof and trusted 24-hour expiry; implement an encrypted scoped vault, safe command policy, isolated durable queues, idempotent receipts, atomic acknowledgements, conflict recovery, integrity-protected audit, revocation and real-device tests. Draft PR #75 has partial fail-closed handling, not complete sync recovery. See [offline security requirements](OFFLINE_SECURITY_REQUIREMENTS.md).
16. **Pane behavior — partial in draft.** Verify touch, keyboard and browser behavior, preferences and navigation on supported devices.
17. **Pane role audit — the withhold rule is now written down as one.** The direction that was unguarded is now covered: `v6/test/nav-baseline.js` pins every role's offered destinations (36 roles, 987) and fails when a role silently gains or loses one, and `v6/test/nav-reachability.js` asserts that each offered destination actually opens for that role (965 destination/role pairs). Authority is pinned separately: `v6/test/capability-baseline.js` covers 36 roles and 887 granted capabilities, including the roles holding an escalation primitive and any role the permission builder special-cases without the catalogue defining it. The second half — "an authorized alternative exists before hiding any destination" — is a judgement, so it is written as one. `v6/test/authorised-alternative.mjs` records every deliberate hide with the alternative used instead and the reason, and fails in three directions: a destination hidden with no recorded reason, a recorded hide that is stale because the role still receives it, and a replacement that is itself missing for that role.

    It found a real second case. **`depthead` holds `user.view` and `user.create` but has never been offered the Users page** — the reviewed navigation baseline confirms this predates the change. It is now recorded rather than guessed at: the Department Head uses the staff register, which is where a department looks up its own people, and whether a clinical department head should hold `user.create` at all belongs to the approved role list.

    It found a worse third case, and this one was exploitable. **Two account-approval actions had no capability check at all.** `review-account` and `submit-account-decision` only ever *appeared* for an administrator, and an action is not protected by the button that draws it. Driving the action directly as a caregiver — who holds neither `user.view` nor `user.approve` — measured 93 accounts before and 94 after, the request moved from `open` to `approved`, and the new account was `beatrice.akinyi.caregiver`, role `caregiver`, status **active**, with no denial recorded anywhere. A role with no approval authority could approve an account and mint an active one. The county path (`county-approve-req`) was always guarded with `user.approve`, so this was an omission rather than a design position. Both actions now enforce the same capability as the path that always worked, refuse without throwing, and write the refusal to the audit. Pinned by 16 checks in `v6/test/account-approval-authority.js`, including that each guard is the *first* thing the action does — removing only the entry guard initially left the suite passing, because a second check further down still refused the caregiver. That gap is closed too.

    **Still open:** that approved account/role list, which is an organizational document the code cannot supply. In particular, whether a clinical department head should hold `user.create` (currently yes, through 32 expanded capabilities) is still your decision; the code now refuses the *approval* step for anyone without `user.approve`, but it does not decide who should be able to *request* an account.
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

**Server-side date handling has now been read, and it is clean.** The server
builds no civil dates at all: every timestamp it emits is a full ISO instant from
`nowISO()`, and `api/index.js` contains no `toISOString().slice(0,10)`. A civil
date is derived only in the client, which is where `dateOnly()` lives.

**And the client sweep found eleven more.** The earlier batches fixed three
instances of this defect and pinned those three, but did not sweep, so the same
defect survived everywhere nobody had looked:

| Where | What it stored or showed | Effect |
|---|---|---|
| `workplace.js` ×4 | `added`, `date`, `lastCount` on inventory items | a stock count taken at 01:00 filed on the previous day, and a reconciliation compares that date |
| `workplace.js` | the `type="date"` input default | the value a person then edited was already a day old |
| `workplace.js` | library loan `today` and `due` | a loan taken at 01:00 showed the wrong start day |
| `hub6.js` | `completeDate` | completion filed a day early |
| `views_care.js` | `today`, for counting today's care logs | **an 01:00 entry disappeared from the day's count** - logged in Nairobi, compared against a UTC day |
| `performance_index.js` | `today`, in the overdue-cycle comparison | a cycle due today read as overdue for three hours |
| `app.js` | "Current data at <date>" on an exported report | the report dated itself a day early |
| `dev_console6.js` | the activation sheet's `Date:` line | the sheet carried the wrong day |

For the 01:30 EAT entry on 15 March 2026 the slice returns `2026-03-14`;
`dateOnly()` returns `2026-03-15`. The helper was already correct and already
existed - the defect was twenty call sites going around it. Filenames are
deliberately still allowed the UTC day: a file named for the day it was produced
is not a clinical record, and the check states that exemption rather than hiding it.

`v6/test/civil-dates-stored-and-shown.js` - 15 checks. Reverting any one site to
the slice fails it; making `dateOnly()` itself resolve in UTC fails four of the
six boundary cases.

**Still open:** the sweep excludes `v6/src/sync.js`, which is outside the build
and asserted to stay out, and it judges lines rather than data flow, so a date
computed indirectly still needs a reviewer.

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

## The address bar — closed, and not by finding a bad deployment

Reported with a screenshot: header **v6.11.53**, address bar `?v=6.11.22`. The
obvious diagnosis is a stale deployment. The deployment was correct. **Nothing in
the application had ever read `?v=` or written it**, so a bookmarked or forwarded
link kept the version it was captured with indefinitely, and every correct
redeployment left it telling the same old story.

`alignVersionParam()` runs as the first statement of `boot()` and rewrites a stale
parameter in place with `history.replaceState` — no new history entry, parameter
order and `#fragment` preserved, `file://` untouched. `v6/test/address-bar-version.mjs`
(24 checks) fails 7 when `URLSearchParams` is reintroduced and 2 when the call is
removed from `boot()`; the second gap was found only because the first version of
the suite stayed green with the wiring deleted.

Recorded in full in [the build log](../v6/docs/BUILD_LOG.md).

## Part B — the twelve items that could be closed here

Part A needs a person: Foundation decisions, devices, licences and private
processes. Part B (12 items) was the remainder that source code could actually
settle. Six were closed by measuring them and finding real faults; none of the
remaining six can be closed from a repository, and they are stated as such
rather than claimed.

**Part A is counted in two places, and they disagree — this paragraph used to say
"35".** The condensed tables above (lines 35–63) carry **14** rows. The expanded
list the Foundation actually works from,
[`docs/PENDING-ON-YOUR-SIDE.md`](PENDING-ON-YOUR-SIDE.md), carries **31** rows:
the same 14, plus the acceptance checks (banner height, animation, role chips,
metric cards, the install pill, table scrolling, sign-in time), the foodbag
contents and Bag 1/Bag 2 split, the deployed-host confirmations, and the
reviewer for public statistics. The "~20 design decisions" row in
[what cannot be closed from this repository](#what-cannot-be-closed-from-this-repository)
overlaps both and is not added to either figure.

A count that appears once and is wrong is worse than no count: it invites a
reader to believe 21 items were closed that nobody closed. The expanded list is
the authority; the condensed table is an index into it.

Every closure below is a suite that fails when the fault returns, and each was
mutation-tested in both directions — breaking the fix must break the suite.

### Closed: five real defects, found by measuring

| Item | What was wrong | Suite | Mutation proof |
|---|---|---|---|
| 6. Performance | `SCHED.lastContact` filtered all 48,785 visits per patient; `PLAN6.fieldDays` did an `Array.find` over 4,000 patients per visit; `PLAN6.week` called `due()` inside a seven-day loop. The visit planner took **2,627 ms** to draw. | `performance-budgets.mjs` (21 checks) | Restoring the quadratic `lastContact` fails the planner budget (2,399 ms). Restoring the per-visit `find` fails the read counter: **4,000 → 2,217,386** patient reads. |
| 10. International workspace | The seat was `external:true` yet granted `records:'global'` + `patient.view.clinical` — **all 4,000 patients**, while zero dossiers were shared with it. `clinicalView()` also checked only the capability, never the record scope. | `intl-workspace-scope.mjs` (21 checks) | Reverting the scope to `global` → 9/21. Removing the `shared` rule from `patientVisible` → 11/21. Removing the `clinicalView` record check → 20/21. |
| 9. Care-cycle archive audit | The sealed manifest had a hash-chained access trail; **archiving wrote nothing to it**. Archiving is the moment a cycle is closed and read in full. | `cycle-file-archive-audit.mjs` (15 checks) | Not appending → 7/15. Silently continuing a broken chain → 14/15. |
| 1. Certification rules | A report generated and exported while a **blocking** data-quality finding stood in its own county. Blocks could not be waived but never reached the export. | `report-certification.mjs` (20 checks) | Ignoring blocks → 4 fail. Dropping county scoping → 19/20. Not printing the banner → 4 fail. |
| 12. PDCA extension sign-off | `extensionRequired()` read the review's **status string**. A caregiver-authored record with status `authorized` cleared the extension gate with no MCM anywhere in the chain. | `pdca-extension-signoff.mjs` (10 checks) | Restoring status-only trust → **4/10**, reproducing the original defect exactly. |

**Performance, before and after** (synthetic 4,000-patient estate, 48,785 visits):

| Screen | Before | After |
|---|---:|---:|
| Visit planner | 2,627 ms | 592 ms |
| `PLAN6.due()` | 4,131 ms | 774 ms |
| Patient reads per planner draw | 2,217,386 (mutated) | 4,000 |

`lastContact` was verified to return an identical answer for 400 patients
(0 mismatches) after the rewrite: the change is cost, not behaviour.

### Closed: a guard that only existed in the browser

`forms.js:702` refuses to edit a submitted form, and its message names the
remedy: "Record an amendment or await its return for correction." That sentence
was on the screen. The server did not implement it.

`formAuthorityRefusal` has four branches — attesting a form, re-opening a
verified one, deleting, and new-or-draft entry. `submitted` matched **none** of
them, so the patch fell off the end of the function as allowed. Measured against
the real handler: a caregiver changed a submitted form's recorded weight from
40 kg to 99 kg. No refusal, no audit line, and the form still read as awaiting
verification — while the entire purpose of that state is an attestation checked
against the paper original.

Content is now frozen on `submitted`, `verified`, `approved` and `completed`,
and the check runs **before** any identity branch, because it is a statement
about the payload rather than about who sent it. Decisions still pass: verifying,
returning for correction, amending, superseding. A draft is untouched. Returning
a form reopens it so the author can correct it — the workflow the client message
had been promising.

**Two things came out of writing the check, not out of writing the fix.** An
authorised officer could attest *and* alter in the same patch, so a form read as
verified against figures nobody had checked; my first placement sat after the
attestation branch and left that open. And the guard is a catch-all rather than a
list of known content fields — a list is a hole the next added field walks
through. Removing the catch-all and sending a novel field proved it.

A third correction was to my own test: `install()` re-seeded a *verified* record
with content, which the new rule correctly refuses, so the helper was failing
itself. It now creates a fresh record per scenario, and asserts its own seed was
accepted.

`v6/test/form-content-freeze.mjs`, 17 checks. Removing the freeze fails 8;
keeping only named content fields fails 1.

## Closed: the `String(undefined)` name comparison, swept instead of patched

The previous change fixed one place where a record's unset name was compared as
the string `"undefined"`. That is a class, not an instance, and `delegation.js`
had eleven more: `approve()`, `accept()`, `revoke()`, `issuedBy()`, `forUser()`,
`activeFor()` and `list()` each built their comparison by hand. They are now all
routed through one `sameName()` that refuses to match when either side is empty.

**One claim in my first attempt was wrong, and the probe is why I know.** I wrote
a check asserting an account named `undefined` could not revoke a record with no
supervisor. It failed, and the failure was correct for a reason I had not
considered: my synthetic account carried `roleId:'chief'`, and a chief may revoke
through `org.manage` whatever their username is. The revocation was authorised,
not a name bug. The test now uses an account with no such capability and asserts
that precondition first — a check that passes for the wrong reason is the same
defect the check exists to catch.

Mutating `sameName()` back to a bare string comparison fails the suite; the
baseline passes.

Also examined and **not** changed: `care_workflow.js` estimates the raw entered
timestamp with `R.date()` alone, which is a shape test rather than a calendar
test, so `2026-02-30T00:00:00Z` rolls to 2 March. The value it reads comes from
stored records rather than the command payload, so I could not reach it with a
request and did not invent a fix for an input I could not deliver.

## Closed: the pause on retained handovers held by luck, not by check

The `delegation.js` header says a legacy `handoverPackets` row "is not
authority, and nothing here reads one as if it were." That is true, and it was
worth checking rather than repeating. This workspace seeds two rows into
`db.delegations` that carry only `id`, `from` and `to` — no names, no duties, no
areas. They compute as `draft` and grant nothing.

The reason they grant nothing, though, is that `status()` asks "is there an
approval?" before it asks "is there a window?" A record with no approval is a
draft whatever else is wrong with it. Measured: stamping an approval and an
acceptance on one of those rows flips it to `active`, and it then sails through
every later check because there is nothing left to fail. The safety was one
`if` deep, not structural.

Two things follow from that, and both are now closed:

**A malformed row can no longer grant.** `activeFor()` requires the record to
carry the fields this file says a delegation *is* — names, a parseable window,
duties and areas — before it is considered at all. Without the bounds test the
comparison is worse than useless: `d > undefined` is false, so a window with no
end reads as still running. `approve()` likewise refuses any record this module
did not create, so a retained row cannot be approved into existence.

**A nameless row can no longer be listed to the wrong person.** `list()` built
its comparison with `String(d.absentUsername).toLowerCase()`, and on a row with
no such field that is the literal string "undefined". An account whose username
actually is `undefined` was shown both seeded handovers — measured, not
theorised. The comparison now uses only names the row really has, and an empty
username matches nothing.

Four checks were added and each was confirmed to fail when its guard is removed.
That took two attempts: the first version of the listing check installed nothing
to match, so it passed with the guard reverted, and it was rewritten to install a
malformed row explicitly. An assertion that passes because there is nothing to
match is not an assertion — which is the same defect class as the one it was
written to catch.

## Closed: a handover could be issued with no leave behind it

`delegation.js` opens by describing what a delegation is, and line 13 of that
header says the window runs "inside the absent person's own approved leave".
Nothing enforced it. There was no reference to `leaveRequests` anywhere in the
file — the only occurrences of "leave" were in refusal messages about the person
going on leave, two of which are about who may *approve*. So `create()` accepted
a full 60-day handover for somebody who had applied for no leave at all.

That matters more here than it would elsewhere. The header states that a
delegation "is the only thing that widens patient visibility beyond a person's
own role", which makes its window an authorization boundary. The widest grant in
the system was being issued without the HR decision meant to justify it.

`create()` now merges the absent person's approved leave — reached through
`employees[].userId`, the only link between a leave row and a user — and refuses
a window unless one merged range contains it. Both sides are `YYYY-MM-DD`
strings, so the comparison is lexical and cannot drift with a timezone, which is
the failure this file already had once. Contiguous approved blocks are merged,
because applying for two back-to-back periods is not a reason to lose the
handover; a real gap is not bridged. Pending leave is not leave.

Refusals say what is missing and which dates would work:

> A handover must sit inside the absent person's own approved leave. Approved
> leave covers 2027-03-01 to 2027-03-05.

The form is unchanged: `delegation-create` shows `res.msg` verbatim in its
toast, so the person sees that sentence rather than a bare refusal.

**Two test fixtures were themselves the defect.** `delegation-window.mjs` built
records directly and never called `create()`. `leave-delegation.js` called it —
for `caregiver.nyalenda`, who has an employee record (`emp10`) and *no leave at
all*, and asserted `ok === true`. It was recording exactly what the rule now
refuses. Both were corrected: the window suite gained 22 checks for the rule and
its edges (no leave, exact match, inside, before, after, pending-only, merged
blocks, gapped blocks, another employee's leave, and that a refusal stores
nothing), and the delegation fixture now carries the approved leave it always
should have.

Mutation-tested: removing the rule fails 9 checks, weakening containment to "any
leave at all" fails 4, bridging every gap fails 1, and accepting pending leave
fails 1.

Still open on this item: the form chooses a user, not an approved leave row, so
somebody whose employee record is not yet linked to their user cannot be given a
handover — the refusal is honest but the workflow needs the link. The printable
signed handover is also still open.

## Examined and not changed: the other two items I had called code-solvable

I told you C9 (immutable report snapshots) and C11 (Monday selection) were
fixable on my side without a person. I checked both before touching them, and
I was partly wrong. Neither is a defect.

**C9 is already implemented and already tested.** The preserved-copy machinery
does what the item asked: `REPORTS.preserved()` recomputes a SHA-256 over the
stored document and refuses it if the digest no longer matches, reporting
`report_snapshot_integrity_failed`; a report whose copy is missing is rendered
as a live reconstruction, labelled as such on the page. The CSV export computes
from current records and says so in its own rows and in its filename. The one
thing that is genuinely unfinished is archive *publication*, and
`REPORTS.archivePaused()` deliberately blocks it pending privacy review — a
policy decision, not an omission. Covered by 69 passing checks across
`report-snapshot-and-blank-forms.js` (24), `report-export-integrity.js` (25) and
`report-certification.mjs` (20). Nothing to fix; writing new code here would
have been inventing work.

**C11 is genuinely blocked.** The item says the random-selection source is
incomplete "and must not be guessed", and the selection logic being pure does
not help: choosing which departmental updates are drawn for review is an
eligibility policy, and the register says so. Implementing a plausible rule and
calling the item closed would replace a known gap with an invented one.

This is worth recording because it is the opposite failure to the last three
rounds. Those were fixes applied where someone remembered rather than
everywhere the rule applies. This one would have been a fix applied where
nothing was broken.

## Closed: staff borrowing persisted only on the device that created it

The register said inventory borrowing was a "development-mode ledger only".
That was accurate, and the cause was a one-word omission: `borrowRequests` sat
in `COLLECTION_CAPABILITY` under `library.manage` — the *approver's* capability
— but not in `SELF_SERVICE_COLLECTIONS`, so a caregiver opening a request for
themselves was refused `collection_authority_required` and nothing was stored.

Adding that collection exposed a second problem, one the first fix created:
because a self-service row belongs to its author, a caregiver could open a
request and then set its own `status` to `approved`. Measured against the real
handler, the write was allowed and the stored status became `approved`. A
decision must come from somebody else, so a self-service write may no longer
move a row into a decided state.

That rule is scoped per collection rather than applied to every self-service
collection. `approvals` also refuses a person deciding their own item, but
through its signature model, reporting `approval_duplicate_signer`; applying the
blunter rule there replaced that specific refusal, which an existing suite
caught. So a collection opts in by being listed in `SELF_DECISION_GUARDED`, and
one carrying its own signer rule stays out. `library-loan-durability.mjs` fails
if a self-service collection appears in neither place — the check that makes the
next such addition safe rather than lucky.

The client was changed in the same pass. `LIBRARY.decide()` refuses a request
whose `requestedBy` is the current user, and the inbox query excludes those rows,
so a person is never offered their own row to decide. A button that always fails
is not a fix.

Measured against the real handler, before and after:

| Action | Before | After |
|---|---|---|
| caregiver creates own request | `collection_authority_required`, not stored | allowed, stored, `status:requested` |
| caregiver creates for someone else | refused | refused |
| caregiver sets own `status:'approved'` | **allowed — self-granted** | `self_decision_not_permitted`, stays `requested` |
| caregiver sets own `status:'declined'` | allowed | `self_decision_not_permitted` |
| `chief` (only fixture user holding `library.manage`) approves | — | allowed, `approved` |

`v6/test/library-loan-durability.mjs` — 17 checks. Mutation-tested: removing the
self-service entry fails 7, removing the self-decision refusal fails 3, removing
the client guard fails 3, adding an unguarded collection fails 1 by name.

Still open on this item: durable recovery and backups for the ledger, and
validation against real accounts. Those need a person and a real seat.

## Closed: the civil-date fix I shipped was itself broken

The commit that fixed eleven UTC-sliced civil dates used `dateOnly()` where it
meant "today". **A bare call returned the empty string.** Twelve call sites were in
that state - six of them introduced by that very commit - and nothing threw,
because an empty string is a legal value everywhere it landed.

That is worth stating plainly rather than folding into "fixed a bug": a change
made to stop silent wrong dates introduced a silent empty date, in the same
module, and the suite written alongside it tested only
`dateOnly(<explicit instant>)` and never `dateOnly()`. The test was shaped around
what the author believed the helper did.

Two things were then measured that had not been:

**A loan was overdue for the whole of its own due date.** `LIBRARY.overdue()`
compared `new Date(r.to) < new Date()`. A bare civil date parses as UTC midnight,
and "now" is later that same day, so every loan flagged itself overdue on the one
day it was still allowed to be out. Compared as civil dates now: due today is not
overdue, due yesterday is, due tomorrow is not.

**And `dateOnly()` no longer means empty.** A no-argument call returns the current
Kenyan day, because that is the only reading of a bare call that cannot quietly
lose data. `dateOnly(null)` and `dateOnly('')` still return empty, and
unparseable input still returns empty rather than an invalid date.

`v6/test/civil-dates-stored-and-shown.js` is now 22 checks and includes the
no-argument case that was missing, the agreement between `dateOnly()` and
`dateOnly(todayISO())`, and the three loan states around their due date.

Mutation-tested: restoring the empty-string bare call fails 2 checks; restoring
the UTC comparison for `overdue()` fails with
`["due-today","due-yesterday"]` where only yesterday should appear.

### Closed: a conflicted bundle that nothing was checking

Asked to close whatever did not need a person, the honest answer was that most of
the remaining 31 do need one. This one did not, and it was not on any list — the
audit was already written and still missed it, because the deployed site looked
healthy.

`public/carelink-v6.html` and `v6/LOMAMO-CareLink-DIMS-v6.0.html` were committed
to `main` with **six** unresolved Git conflict markers, inside a `<script>` block:

```
window.LOGO = "data:image/png;base64,...";
<<<<<<< HEAD
window.BUILD_STAMP = "2026-12-13 07:21";
=======
window.BUILD_STAMP = "2026-12-13 07:12";
>>>>>>> ce7c853798780b9973a5ca7fd128248d58c95115
</script>
```

`<<<<<<< HEAD` is a JavaScript syntax error, not decoration. Every statement
after it in that block dies with the block.

**Why production never showed it,** and why that is the point: `npm run prebuild`
regenerates both files from `v6/src` before the Vercel build, so the deployment was
always clean and the health endpoint was always green. The damage was confined to
the artefacts a person downloads — the standalone
`LOMAMO-CareLink-DIMS-v6.0.html`, the offline kit, and anyone reading the file in
the repository. "It works on the deployment" and "the artefact is valid" had
quietly diverged, and only one of them was being observed.

Two fixes, at both ends:

- `v6/build.py` now **refuses to write** a bundle containing a marker, and says
  which one. The artefact cannot be produced in that state again.
- `v6/test/no-conflict-markers.js` (10 checks) scans every file that can be served
  or downloaded as HTML, asserts no `<script>` block contains a marker, and
  requires both bundles to carry the same build stamp so a half-merged pair cannot
  pass by having one clean side.

Mutation-tested against the real thing: restored from `origin/main` the two broken
files fail 4 of 10 checks and exit 1; the rebuilt pair passes 10/10 and exits 0.
Injecting a marker into `v6/src/ui.js` makes the build refuse with
*"refusing to write a bundle that will not parse"*.

### Closed: item 17's second half

"An authorised alternative exists before hiding any destination" is a policy
judgement, so it is written as one. `authorised-alternative.mjs` (15 checks)
records every deliberate hide with the alternative and the reason, and fails in
three directions: an unrecorded hide, a stale hide, and a missing alternative.

It found a real second case. **`depthead` holds `user.view` and `user.create` but
is never offered the Users page**, and has not been since the navigation baseline
was first written. That inconsistency is now recorded rather than guessed at:
whether a clinical department head should hold `user.create` at all is part of the
approved role list, which is a Foundation document.

The international seat's remit keeps every page it was reviewed with. Narrowing
reach is a privacy decision; removing a workspace somebody needs is a different
decision nobody has made. A brief attempt to mark it `readOnly` silently removed
Messages, Inbox and Drafts — that is what `readOnly` gates — and was taken back out.

### Still genuinely blocked (stated, not claimed)

| Item | Why it cannot close here |
|---|---|
| 3. Caregiver plan duration | Needs an offline transport design before a plan duration can be confirmed without a server. |
| 8. Icon visual audit | No browser binary, no Playwright, no egress to `cdn.playwright.dev` in this environment. The registry check proves a glyph exists, never that it is the right picture in that place. |
| 13. Search/AI evaluation | Needs real query logs and approved processing. What *is* measured — scope containment, read-audit, answer freshness — is already pinned by `search-and-read-audit.mjs` and `assistant-freshness.mjs`. |
| 14, 16, 18. Device/layout/overlap | Same as 8: rendered visual audit needs a browser and a real device. Structural layout checks are not device acceptance and are not presented as such. |

**No visual audit was performed in this work.** Where a check is structural or
timing-based, the suite says so in its own header, so a later reader cannot
mistake it for rendered acceptance.

### Why "no browser" is a finding, not an excuse

An attempt was made to remove the blocker rather than restate it. `registry.npmjs.org`
is the one reachable package host, so a Chromium that ships **inside its own npm
tarball** (`@sparticuz/chromium`) was installed alongside `puppeteer-core`, which
avoids the blocked `cdn.playwright.dev` download entirely. That got further than
expected and then stopped at the operating system:

```
/tmp/chromium: error while loading shared libraries: libnspr4.so
ldd /tmp/chromium | grep "not found"
  libnspr4.so   libnss3.so   libnssutil3.so
apt-get update   E: /var/lib/apt/lists/partial — Acquire (13: Permission denied)
npm view libnss3 / nss-bin / @napi-rs/nss   -> 404
```

The browser binary **does execute**; it cannot be linked because three NSS
libraries are absent, the system package manager is sealed, and they are not
published on the one host that is reachable. This is a real environment limit with
a reproducible trace, not an assumption. Any future session can retry it quickly by
re-running that sequence.

## Collection write-authority review: partial work in progress

The hosted generic state path previously accepted a caregiver's Monday agenda,
inventory movement, import-history, county and ministry-area patches. The
working tree now checks Monday agenda writes against `monday.manage`, movement
writes against the same inventory write authority used for inventory items,
generic import-history writes against system-administrator authority,
county and area reference writes against `org.manage`, and security-test
history writes against the audit, system-health or developer capabilities
used by its diagnostic entry points. Synthetic API tests cover permitted
writes, refused create/edit/delete attempts and explicit permission denials;
agenda and reference-data tests also check that staff retain read access.
Inventory movement edits remain possible for an authorized writer: this is not
an append-only or atomic inventory workflow. Similarly, restricting who may
write import history or self-test results does not verify that an import or
security check actually occurred.

Household links now require `household.manage` and two distinct, unambiguous
patients within the writer's server scope. Full and paged reads withhold links
unless both patients are visible; scoped deltas send only the current visible
row and request a refresh when a link is withheld or removed. This does not
make the existing client-supplied unlink reason or history server-attested.

Clinic appointment writes now require an eligible role, a visible patient and
a unique matching hospital request. They cannot be deleted or rebound to a
different patient/request through this path; invalid calendar dates, clinic
codes and duplicate active appointments are refused. Full, paged and delta
reads are patient-scoped. Existing client-supplied history and timestamps remain
unverified; this is not a server-controlled correction ledger.

Monday personal notes are now owner-only in full, paged and incremental reads;
team notes follow the selected county or a global meeting role. A meeting
attendee may create a note for themselves and update a visible action's status,
but cannot forge an author, edit a note's content or delete it through the
generic path. Current notes are returned instead of historical delta payloads;
withheld or deleted rows request a scoped refresh. This does not erase content
already cached or downloaded by a client before the change; free-text team
notes are not automatically screened for confidential information. County-scoped
Monday proposals now require an eligible meeting participant, and only a
meeting manager may mark one included. New concern-derived proposals use a
fixed title and rationale and hide the concern reference from readers who cannot
see its patient; other submitted fields, ordinary free text and legacy records
remain unverified.

The v6.11.75 target gate was also found to accept a county administrator's
national target. The working tree checks level-specific roles, county and area,
and rejects empty numeric values. The client now uses level-specific authority
instead of requiring the legacy blanket grant, honors explicit denials and
limits the form to the server's current county/area rules. Synthetic tests drive
the actual submit action; a hosted end-to-end and real-user acceptance review
remain open, including whether a national target should be county-bound.

This does **not** close the wider collection review: the other measured
collections still require individual workflow and authority analysis. These
changes are not yet released or deployed.

### Legacy handovers: scope and generic-write containment

In a synthetic hosted fixture, a caregiver could read patient handover details
from another county and rewrite the legacy packet. Generic client writes to
`handoverPackets` are now paused for all roles; existing rows remain at rest.
Full, paged, fast and delta reads now use the existing handover audience and
county/global scope, return only summary fields used by the legacy screen, and
withhold nested patient lists and unreviewed free-text details. Hidden deltas
request a scoped refresh. Summary names and labels are still client-supplied
and have not been independently privacy-reviewed. Data previously downloaded
or cached cannot be recalled. Synthetic/demo clients that try to sync seeded
legacy packets will receive a refusal; a reviewed migration and replacement
workflow remain open. This does not change the separate delegation workflow or
make historical packets authoritative.

### Legacy ceremony and workflow claims: generic writes paused

The shipped client has no interactive writer for the legacy `ceremonies` and
`workflowActionsLog` collections. Generic client writes to both are now paused;
existing rows and reads remain unchanged. This does not verify legacy records or
replace the separate password-recovery workflow. The local assistant no longer
counts the unrelated `ceremonies` collection as proof of password-recovery
activity; it reports that recovery approvals are not independently verified.
Older clients that write these legacy collections will receive a refusal. A
trusted workflow and legacy-record privacy review remain open.

### Legacy consent registry: generic writes paused, workflow still open

The shipped source reads the legacy `consents` collection but no interactive
client writer for it was found. Generic create, edit and delete patches for
that collection are now refused for every role, including the Chief, so an
ordinary state patch cannot manufacture or erase a legacy consent claim.
Existing rows and read behavior are preserved. This does not govern the separate
patient consent field, prove any existing consent, provide a consent-recording
workflow, or establish privacy of legacy rows; those require separate review.
Legacy clients that attempted to write this collection will receive a refusal.
Synthetic tests cover refused writes, retained rows and unchanged reads.

### Open security finding: dual cross-check claims are client-writable

In an isolated synthetic hosted fixture, an ordinary caregiver submitted a new
`coWorkBatches` row already marked `committed`, with both administrative and
international verification identities supplied in the patch. The server accepted
and stored those claims without verifying either signer. A new write-only
workspace-audience gate now rejects that caregiver write and preserves existing
read behavior, while permitting synthetic administration and international data
writers. This is only a partial mitigation: members of the permitted audience
can still submit signature claims. The client presents this as a two-account
cross-check, but the stored claims are not proof of two server-verified approvals.
This was tested only against synthetic data; no production record was changed.
The cross-check screen now warns that signatures are not independently verified.
A role gate alone would not prove that two independent authorized accounts
approved the same values. A safe replacement
needs authenticated, revision-bound sign and commit operations, actor/time
attribution, and retry/concurrency tests. This remains open.

### Calendar scope bypass partially closed

A synthetic caregiver could rewrite another county's patient calendar event by
removing or changing its patient link in the same patch. The server now checks
the stored link as well as the proposed link, preserving `clinical_scope_denied`
and the separate meeting-manager refusal. Focused tests exercise both bypasses
and an in-scope update. This does not complete the calendar authority or
privacy review; free-text events and other calendar workflows remain open.

### Open security finding: recovery ceremony is not enforced by provisioning

In an isolated synthetic hosted fixture, `POST credentials/vote` returned 404,
while `POST credentials/provision` by an authorized county administrator for
an existing account in that county returned one issued credential and changed
that account's credential epoch without any recorded four-office votes. The
client's ceremony vote call discards failures and its ceremony state is still a
client-writable collection. Thus the visible four-office ceremony is **not
proof of four server-verified approvals**, and the current collection-guard PR
does not close this issue. The governance screen and reset dialog now explain
this limitation rather than asserting that the service checked the votes. This
test used synthetic accounts only and did not contact or change the deployed
system.

A safe correction needs an authoritative, session-bound recovery workflow,
replay-safe approval and reset commands, a clear distinction between first
provisioning and recovery of an existing account, and client behavior that does
not claim completion on an unconfirmed response. It must preserve legitimate
account recovery and protect existing sessions; a collection-only role gate
would not enforce the four approvals. Security review and recovery testing are
still required.

## Completion evidence for each item

Record the decision-maker and approved requirements; implementation PR/commit and deployment; synthetic positive, refusal and scope tests; migration/rollback and audit behavior; browser/device/clinical/privacy acceptance as applicable; and explicit remaining limitations. Do not close an item based only on a preview URL or a passing build. Track external decisions and private documents by reference, not by storing sensitive contents here.

### Co-work approval containment (6.11.76, pending release)

The shared generic patch endpoint now refuses co-work signatures, committed
states and deletions even from the permitted co-work audience; unsigned draft
creation and edits remain available. Hosted signing/commit controls refuse
before changing the local draft. Existing claims remain visible but unverified;
local/offline simulation is not an authoritative approval. The local seat
preference is not a shared lock. This is containment, not two-person approval:
server-bound, distinct-actor, value-bound and replay-safe approvals and a real
shared lease are still required. Cached clients may see rejected writes and
need held-work review. Reads and historical claims have not been certified.
Credential provisioning/recovery bypass remains a separate release blocker.

### Credential recovery containment (6.11.76, pending release)

The previously reproduced county-administrator replacement through legacy
`credentials/provision` is now refused for any existing credential; mixed packs
and duplicate names fail before issuance. Legacy `credentials/temp` is paused,
and hosted county reset refuses before touching the local user or ceremony.
Roster export and repeated global activation preserve credentials marked with
`privateSetAt` even if revoked. First-time legacy issuance and Chief reissue of
unused temporary credentials remain available. A revoked private account may be
locked out: the UI and credential handoff now say so. Older credentials may
lack private-set metadata; activation/emergency-code and owner-maintenance
paths need separate review. Four-office recovery is still not server-attested;
this is containment rather than a replacement recovery workflow. No production
operator acceptance or full release verification is claimed.
