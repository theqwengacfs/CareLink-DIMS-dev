# Pending and open items — in order

Recorded after the **v6.11.10** release (PR #157 merged as `7ef691f`), updated for
**v6.11.11–v6.11.16** (PR #159 merged as `08aa99c`) and **v6.11.17** (donor gate
and delete-ledger guard), and re-read at **v6.11.58**.

**Two entries below have moved since this was written** and are corrected in
place rather than left to mislead:

- **Item 3** said legacy file routes lack per-document authorization. **That is
  now closed**, in two halves across v6.11.55 and v6.11.58: a session is not an
  authority, and a capability is not a scope. `v6147` asserts it in 58 checks over
  six role shapes, both directions. Separately, the *deployed* handler refuses
  every document route with `503 document_storage_unavailable`, verified
  dynamically in `v6141` against the exact commit Vercel built, so the exposure
  never reached production either way. Storage, scanning and sharing remain
  blocked on the supplier.
- **Item 4** gained its last engineering part: cross-release differencing is now
  asserted across **all eleven** report types in a wide and a narrow scope
  (`v6139`, 89 checks), not the two families it used to cover. The case
  definitions are still a clinical-authority question.

This is a sequencing record, not a claim of completion, security, clinical
acceptance or production readiness.

The platform calls the target "production" because that is the Vercel environment
name. For this project it is a **shared development, testing and demonstration
deployment**. It becomes production only when the acceptance conditions in items
4–14 below are met.

---

## A. Engineering work still open (in dependency order)

These are the open engineering items from
[SEQUENTIAL-OUTSTANDING-WORK.md](SEQUENTIAL-OUTSTANDING-WORK.md), restated in the
order they should be approached. **None is closed by v6.11.67.** The column
heading used to read "state after v6.11.10" and the rows still do — the states
below have been updated in place as releases landed, and the heading is corrected
here so a reader is not told the table is eleven releases out of date when it is
current. Rows 10, 11, 12 and 22 gained server-side rules at **v6.11.74**.

| # | Item | State after v6.11.74 | Blocks |
|---|---|---|---|
| 1 | **Shared synchronization and safety foundations** | Hardened, not finished. Attempts are now bound to the read context that started them, refusals roll back atomically, and receipts are typed and credential-bound. Still open: durable encrypted recovery, an encrypted vault, migration off legacy untyped receipts, and multi-client conflict proof. **Do not rely on it for durable or confidential clinical work.** | 2, 5, 13, 22 |
| 2 | **Patient and clinical source integrity** | Paused. SOAP entry and the home-visit shortcut remain disabled. Needs an authorised private review of previously generated notes before anything is signed. | 17, 18 |
| 3 | **Secure document evidence and sharing** | The per-document authorization this row used to flag is **closed** (v6.11.58): a document follows the patient's scope, not the reader's capability, and every download is audited. Still blocked on the supplier: malware scanning, encryption at rest, and sharing to outsiders. | — |
| 4 | **Public health and disease surveillance** | Partly closed (v6.11.23–v6.11.24). The suppression can no longer be differenced: the scoped total, the condition summary total and every printed report cell that would have been the subtrahend are withheld together, and the programmes that hold counts below five print a band rather than a number. **Still open:** validated Kenya-priority case definitions and statutory reporting. Nothing in the system is a notification to a public-health authority. | 20 |
| 5 | **Staff inventory borrowing** | Requests now persist to the server, and the server refuses a person deciding their own loan. **v6.11.73:** a loan's own dates are checked — `from` after `to` and a malformed date are refused (`borrow_range_inverted`, `borrow_from_date_invalid`, `borrow_to_date_invalid`; `borrow-dates-are-validated.mjs`, 11 checks). The equipment-loan ledger is server-owned and separate from `db`: the generic patch path refuses it as `server_owned_security`, a digest binds it into compressed/sharded recovery heads, and it is refused at audit capacity rather than truncating history (`equipment-loans-api.mjs`, `equipment-recovery-safety.mjs`). The endpoint is **disabled by default** — read returns `503 equipment_loans_not_ready` until `CARELINK_EQUIPMENT_LOANS_MODE=experimental-v1`. **Still open, and why the switch stays off:** durable encrypted recovery and backup. The ledger sits at the root of the cloud state and is **not** in the browser `db` backups (`v6/src/backup.js` `RECORD_KEYS` and the client transport never carry it), there is no server-side export/restore route for it, and no real account, physical count or occupancy has been validated. | — |
| 6 | **Adult and child nutrition** | Open. Needs qualified Kenyan clinical review of BMI and paediatric thresholds. | — |
| 7 | **Food procurement, issuance and budget reconciliation** | Monday Procurement Protocol ships with working prices. Waits on items 3b and 3c (basket contents, bag split) before any figure is a commitment. | — |
| 8 | **Hospital episode status and focal console** | Largely closed. Admission status is now a dated episode, not a form category: `v6/src/episodes.js` (`EPISODES`/`EPISODES_UI`) records admitted-on, facility, admitting officer, discharge outcome or cancellation, and derives current status from those dates. The hospital desk (`views_ops.js`) shows open episodes and the admission ledger; the patient card states unknown rather than inferring outpatient. Server-side, six date refusals hold — future admission, admission past the 400-day limit, rewritten admission date, missing discharge date, future discharge, discharge before admission — because an open episode is what authorises the inpatient-only sheet (`inpatient-issuance.mjs`, 22 groups; `hospital-episodes.js`, 74 checks). **Still open:** it is CareLink's own record, not the facility's — it cannot prove a patient is in a bed or read a facility system, and no real admission, facility or account was used. | — |
| 9 | **Print, previews and document identity** | Stylesheet pagination and snapshots implemented; physical printer behaviour unverified (item 12d). | 12d, 14 |
| 10 | **Assessment and home-visit authority** | Partial, further closed. Server-side: `form.create` denial, volunteer registration gate, inpatient-episode gate, attestation vs re-opening, delete authority, and now **content frozen on submitted/verified/approved/completed before any identity branch** — a caretaker could previously rewrite a submitted form's recorded weight with no refusal. **v6.11.74:** the freeze was refusing the real client's own verify and return (`verifyNote`/`publishedAt`/`publishedBy`/`history` were not named as writable); that regression is fixed. Returning a form and re-opening a submitted one to `draft` now need `form.verify`, and the six actor/time fields are stamped from the session (`form-lifecycle-authority.mjs`, 17 checks). **Still open:** the full lifecycle and capability matrix beyond these branches. | 2, 3 |
| 11 | **Monday departmental updates and decisions** | **v6.11.74:** the collection had no server rule at all — a caregiver could store a row already `status:'accepted'` with `submittedBy` naming another officer. Submissions, the chair's decision, its reason, the correction chain and the submitter identity are now the server's (`governed-collections-authority.mjs`). **Still open:** the random-selection source is incomplete and must not be guessed. | — |
| 12 | **Leave and delegation** | Partly closed. A retained legacy handover row grants nothing structurally, not by accident: it must carry names, a parseable window, duties and areas before it is considered, it cannot be approved into existence, and a nameless row can no longer be listed to an account called `undefined`. A handover window must now sit inside the absent person's own **approved** leave — the rule the module's header had claimed since the rewrite without enforcing, so a 60-day handover could be recorded for somebody who had applied for no leave at all. Delegate access is bounded (duties allowlist, the absent person's own areas only, 60-day maximum, computed status). **v6.11.74:** the `delegations` collection had no server rule, so a caregiver could write a handover naming themselves reliever with a window to 2099, self-approved and self-accepted. Eleven rules now mirror `delegation.js` (duties, the absent person's own areas, the 60-day maximum, approved leave behind the window, no self-approval or self-acceptance, immutable terms, a revocation with a reason, history retained). The printable handover exists (`handover-printable.mjs`, 31 checks) and the real `delegation-revoke` handler is reachable again — it had been shadowed by a stale duplicate key. **Still open:** the form picks a user rather than an approved leave row, so a person not yet linked to an employee record cannot get a handover. | — |
| 13 | **Platform and offline security** | Paused by design. Hosted offline sign-in is deliberately unavailable until a managed-device proof and encrypted scoped vault exist. | 1, 8 |
| 14 | **Special budgets and finance/evidence** | Substantially closed. Server-owned budget lines shipped in v6.11.63 (`specialBudgetLines` -> `finance.budget.manage`, append-only, no in-place rewrite) and period history is reconciled by `SPECIAL_BUDGETS.ledger()` against recorded transactions - both proven by value in `special-budgets.js` (57 checks), including the overrun, the negative remainder and the raise that clears it. **Still open:** reconciliation is read-only and proves nothing was paid; evidence-audit output has no reviewer sign-off; and no state names a period as formally closed, so a month's figures can still change after it ends. | — |
| 15 | **Navigation, visual and accessibility audit** | Large parts shipped (tab reveal, ink solving, three-band identity, wide-table hint). Waits on item 3 (16→11 departments) for the landing graphic and on item 4 for real-device acceptance. | 4 |
| 16 | **Handwritten notes and signatures** | Capture exists with pressure-aware pointer events (`stylus-handwriting.js`, 56 checks), and `v6/src/ink.js` keeps the distinction: a captured stroke is always labelled a captured stroke, never a verified signature, and typed names are captioned as typed. **Still open:** real stylus feel and printed ink remain unverified on a device (item 7). | 7 |
| 17 | **Care plans, PDCA and international medical** | Pattern review only. It is not a clinical model and must not be presented as one (item 11 review). | 11, 12 |
| 18 | **Clinical archive, referrals and exports** | Partly closed. Care-cycle files are sealed manifests: `POST care/cycle-file` issues `{id, version, digest, issuedAt, issuedBy}`, re-issuing makes a new version rather than rewriting evidence, `GET ?id=` serves only when the digest verifies, and every open appends to a hash-chained access log (`cycle-file-sealing.mjs`, 29 checks; `cycle-file-archive-audit.mjs`, 15/15). Archiving a review also appends to that chain. **Still open:** consent/purpose/redaction is not enforced (consent records exist but no redaction boundary), legacy referral and report archives are withheld rather than reviewed, and no print/download has had legal review. | 3 |
| 19 | **Calendar, devotions, minutes and paper receipts** | Partly closed. Paper receipt and the drawn meeting order are server-enforced: only the county admin assistant may record receipt, a second receipt for the same assessment is refused (`monday_duplicate_receipt`), and once the order is drawn a late receipt is refused (`monday_draw_locked`) — the draw is a persisted randomized area order (`monday-physical-api.mjs`). **Still open:** there is no auditable late-receipt correction workflow (the UI tells the user to preserve the paper and arrange an authorized manual correction), and the calendar/devotion rules are explicitly provisional pending item 1 (official 52-week calendar). | 1 |
| 20 | **Public statistics and real register** | The 4,000-record reference is synthetic. Waits on item 2 (4,444 reconciliation) and item 12b (named reviewer). | 2, 12b |
| 21 | **Search, assistant, announcements and coins** | Partly closed. Search and announcements are scope-bounded and read-audited (`search-session-containment.js`, `search-and-read-audit.mjs` 25/25, `announcement-audience.mjs` 24/24, `announcement-reach.mjs` 24/24, `scoped-announcements.js` 44 checks). Coins are **paused**, not scored: `CREDITS.award` returns null, `runMonthly`/`redeem` refuse, and the server refuses `credits`/`rewardEvents` as `recognition_workflow_paused` — legacy scores are withheld rather than presented as measured performance. **Still open:** the assistant/AI workflow remains contained rather than reviewed, and any coins process needs an approved fair-scoring policy and a server-owned ledger before it can run. | — |
| 22 | **Sessions, performance and release assurance** | Single-client lease, recovery and latency instrumentation shipped. The hosted write path now rejects invented collection names. A subsequent caregiver-seat probe found **30** admitted collections needing individual review, not 23; the current working tree adds guards for ten: areas, counties, clinicAppointments, householdLinks, imports, inventoryMoves, mondayAgendas, mondayNotes, mondayProposals and securityTests. Household links, clinic appointments and Monday notes/proposals also receive scoped reads. **Still open:** 20 others require review, including audit (legitimate append by all signed-in roles), publicFeed, calendarEvents, drafts and passwordCeremonies. A partial `coWorkBatches` audience gate blocks caregiver writes but does not verify either signature, so it remains in the open review. Generic `consents`, `ceremonies`, `workflowActionsLog` and `handoverPackets` writes are paused for all roles; handover reads return county-scoped summaries with nested patient details and free text withheld. Trusted workflows, legacy-read privacy, and synthetic/demo compatibility remain open. Client-supplied histories are not independently attested, and scoped caches already downloaded are not revoked. Full regression, deployment, security, privacy, clinical, legal and accessibility sign-off remain open. | 13 |

## B. Pull requests and branch state

| Item | State | Action |
|---|---|---|
| PR **#157** — v6.11.10, a save is proved against the context it started in | **MERGED** as `7ef691f`; deployed READY/PROMOTED | none |
| PR **#159** — *Structural improvements: batches 1–6 (v6.11.11 → v6.11.16)* | **MERGED** as `08aa99c` after an independent local `test:all` (EXIT=0) | none |
| PR **#142** — *Fail closed on malformed generic write ledgers*, branch `arena/64bdf6d9-carelink-dims-dev` | **CLOSED as superseded** on 2026-12-10. Its distinctive guard (`validStateDeleteTombstones`) had **never** been carried onto this line, so the risk it fixed was still live: a malformed ledger was silently replaced by `[]`, disarming the delete-replay guard. The guard was **ported, not rebased** (the branch is 27 ahead / 20 behind with 127 files of unrelated divergence) and now lives at `api/index.js:2560`, covered by `v6123-malformed-delete-ledger.mjs` (8 checks) | none |
| Branch `arena/64bdf6d9-carelink-dims-dev` | Backs the closed PR #142; was deployed once to production at `4bbb50d` | Kept for history; nothing on it is needed |

There are **no open GitHub issues**.

## C. Needs a person, not a commit

The full list with the exact wording stays in
[PENDING-ON-YOUR-SIDE.md](../PENDING-ON-YOUR-SIDE.md). Summary in order:

1. **Official 52-week calendar and boundary rule** — every weekly report keeps the word *(provisional)* until this arrives.
2. **4,444-patient reconciliation** — authorised private records, or a written instruction that the 4,000 contract stands. Fabricating rows is prohibited.
3. **16 → 11 department structure** — the mapping, and which 8 appear on the landing graphic. Merging changes RBAC, reporting and palettes.
4. **Confirm foodbag contents and prices**, and the **Bag 1 / Bag 2 split** (default 34%).
5. **Sign in on the Samsung Tab A11+ and a desktop** and tap through every workspace tab.
6. **Two browsers, one account** — confirm the refusal, the takeover, and that the first browser says *why* it was signed out.
7. **Print a report and a discharge summary** wired and wireless; print one long table and confirm headings repeat on page 2.
8. **Stylus** — sign a SOAP encounter on the tablet and print it, after a reviewed workflow exists.
9. **Offline access design** — choose the managed-device proof and trusted-time approach; do not retry the retired *Remember this device* flow.
10. **Visual confirmations** — the console banner height, motion and reduced motion, the current-role chip on the dark console, the install pill placement, the selected-tab contrast on the Samsung, the metric cards, the three-band identity block, and the wide-table slide hint.
11. **Which themes to keep** — all 45 palettes pass the readability gate; several sit close together. Nothing is removed without your word.
12. **Sign-in latency on the phone** — say whether it is now acceptable, and if not, how long it waits and what the progress line says.
13. **Bible translation licence** — only public-domain KJV is displayed today.
14. **Private storage + malware scanning supplier or budget** — document sharing stays blocked until this exists.
15. **Clinical / privacy review** of the PDCA pattern engine, and **120 real MCM-reviewed cycles** if you want a real engine rather than a pattern check.
16. **Whether the 4,000-patient demonstration register should be loaded** on the live host at `care-link-dims-dev-three`.
17. **A named reviewer** for each public statistic (`settings.publicStatistics.<figure>.reviewedBy`), or the portal keeps printing labelled cumulative totals without a live number.
18. **Try to break the delete protections once** on a real browser and tell me whether the refusal message reads clearly.
19. **Tell me whether anything filed between midnight and 03:00 reads a day early** — those dates were never migrated and need your authorised correction.
20. **Real-patient completeness verification** through the approved private process — never in this repository.
21. **Android APK signing and store submission** — the keystore and store listing are yours.

### Open technical items found by this round, not on the person list

1. **CLOSED — a localhost page was granted credentialed CORS on the production
   host.** `sameOriginHost()` accepted `localhost`, `127.0.0.1`, `[::1]` and
   `10.0.2.2` as origins without checking that the *request* was addressed to a
   local host, so the deployed domain handed
   `Access-Control-Allow-Origin` + `Allow-Credentials: true` to a page served
   from the visitor's own machine.

   It was recorded as needing a device before it could be fixed safely, because
   the same allow-list is what the Android client depends on. That caution did
   not hold: `capacitor.config.ts` points `server.url` at the hosted HTTPS URL,
   so the shipped app loads *from* that origin and was always matched by the
   exact-host comparison, never by the local branch. The branch only ever served
   the emulator (`10.0.2.2`) and a local development run — both requests
   genuinely addressed to a local host.

   Fixed by requiring both halves, with the port stripped from `Host`. Measured
   through the real handler: the production page, the emulator and a local
   development run are all still granted; a local page calling the deployed host
   is now refused; `https://evil.example` and the lookalike suffixes are still
   refused. `hosted-origin-policy.mjs` had been *asserting the defect* — its
   allowed cases sent `Host` as the production domain and required a localhost
   origin to be granted — and those cases are rewritten in place to send a local
   host, so the contract they protected survives. The tripwire in
   `v6145-hosted-cors-boundary.mjs`, which was written to fail on exactly this
   day, fired and was replaced with the boundary. Reverting to origin-only,
   refusing every local origin, and granting everything each fail.

2. **CLOSED in v6.11.69 — the audit hash did not cover the values it recorded.**
   `AUDIT.verify()` recomputed
   `seq|ts|actor|action|entity|entityId|detail|prevHash` and nothing else, so a
   row's `before`, `after` and `meta` sat outside the chain. Measured: appending a
   row that recorded a weight of 40 kg, then editing the stored value to 99 kg,
   then calling `verify()` returned `{ ok: true }`. The same eight fields were
   hashed by the server, so this was a shared design limit rather than a drift
   between two implementations — a reconciliation would not have caught it.

   **How much it exposed, measured rather than assumed.** Of 226 `AUDIT.append`
   call sites, most put their substance in `detail`, which *is* hashed; only four
   passed structured values. So the hole was narrow in practice and total where
   it applied, and the result said nothing about which rows were which. The
   scheme is now v2, sealing all three fields through a single `auditCanonical()`
   used by both the writer and the verifier. Rows written under v1 keep verifying
   and are counted as `v1Entries`, because a trail that reports itself as tampered
   on upgrade is worse than the gap.

   A worse fault surfaced while testing it: the server seals its own rows with
   sha256 over the older field list into the same `db.audit` a pull delivers, so
   recomputing one as a client row reported a **correctly sealed row as
   tampered** — a check failing on valid data. Those rows are now classified: the
   link is still verified, the hash is reported as not recomputable here.
   `audit-values-are-covered.mjs` — **22** checks, including both directions of
   the exemption (a spliced server row with a bad link is still caught) and the
   v1 compatibility path. Faults injected: widen-nothing, drop `meta`, seal a
   constant, verify server rows locally, exempt them from the link check, and
   stop reporting the count — all EXIT=1.

   **Still open and stated plainly:** there is no server-side audit verifier at
   all. The shared source stores client-sealed rows without checking them, so the
   chain is verified only in a browser that holds the trail, and only against
   itself. A party who can rewrite the stored log can re-link it.

3. **CLOSED in v6.11.70 — the server accepted any date an episode was given.**
   `episodeWriteRefusal()` checked what an episode says and not what its dates
   mean. Measured through the real handler: an admission dated `2099-01-01` was
   stored, a discharge dated `2020-01-01` against a 2026 admission was accepted
   (the patient became `discharged` on a date before they were admitted), an
   admission dated `1990-01-01` was stored, and `admittedAt` could be rewritten
   on an existing episode. The client refuses all four; the server is where the
   decision is made. This matters because an open episode is exactly what
   authorises an inpatient-only sheet, so a forged date opened that gate.

   Six refusals now live on the server. `inpatient-issuance.mjs` 16 → **22**
   groups, including the positive case that a properly dated admission and
   discharge still pass, and six injected faults (one per refusal, each EXIT=1).

4. **`prebuild` rewrites the committed bundles from `src/`.** The Vercel build
   runs `tools/sync-lovable.mjs` at prebuild, so a hand-edited bundle is discarded
   on deploy and the artefact always reflects `src/`. Correct, and worth knowing:
   a change that exists only in the bundle never reaches production, and two
   branches "synchronizing bundles" in parallel will conflict every time. It has
   happened twice in one session.
5. **CLOSED in v6.11.71 — the condition record took any date as well.**
   Found by asking where else the client refuses a date the server accepts.
   `patientConditions` had no meaning-level validation. Measured through the real
   handler: a TB treatment start of `2099-01-01`, an expected completion of
   `2026-01-01` against a start of `2026-06-01`, and `tbType:'Not a real subtype'`
   were all stored — every one refused by `v6/src/care.js`. The condition register
   prints those two dates to the reader as the patient's treatment dates.

   Five server refusals now apply. `condition-dates-are-validated.mjs` — 12
   checks, six faults injected and all caught, including the over-blocking
   direction (a properly dated record, a dateless record and a malaria record must
   still land).

6. **CLOSED in v6.11.75 — a target could be rewritten after the report read it.**
   `targets` was registered on the server under `report.targets.view` — the
   capability a reader needs — while the client gates the write on
   `report.targets.manage` plus a level capability. Measured through the real
   handler: a recorded figure rewritten from 50 to 999999 in place, a version
   deleted, a negative value stored, version 77 invented, `setBy`/`setAt` claimed
   as `forged-actor` / `2020-01-01`. `reports.js` `targetsFor()` picks the highest
   version and states attainment against it, so the figure is the denominator of a
   published claim. Six server refusals now apply and both provenance fields are
   stamped from the session. `target-writes-are-versioned.mjs` — 17 checks, eight
   faults injected, seven caught (the eighth is refused twice by design).
   Follow-up in the current working tree: a county administrator could still
   submit a national-level target. Level-specific authority, assigned-area and
   county checks now refuse that; blank values no longer become zero. The client
   action now uses the level authority while honoring explicit denials; synthetic
   action tests cover formerly blocked roles and county/area choices. Hosted
   end-to-end and real-user acceptance remain open, including the policy for
   binding national targets to the actor's county.

7. **CLOSED in v6.11.73 — a loan's dates decide whether it is overdue.**
   `borrowRequests` carries `from`/`to` and `workplace.js` derives overdue from
   `to`. Measured through the real handler: an inverted range and
   `from:'not-a-date'` were both stored. Three server refusals now apply, reusing
   the shared date round-trip. `borrow-dates-are-validated.mjs` — 11 checks, four
   faults injected and all caught; the self-decision guard already on this
   collection is pinned unchanged.

8. **CLOSED in v6.11.72 — a director could approve their own leave.**
   `leaveRequests` had a capability gate and no other rule. Measured through the
   real handler: an inverted date range stored, `fromDate:'not-a-date'` stored, a
   new row created already `status:'approved'`, and a director approving a leave
   against their own record. `v6/src/leave.js` refuses all four — "another
   approving officer must decide it". Six server refusals now apply.
   `leave-writes-are-guarded.mjs` — 16 checks. The fixture has no employee
   directory, so the own-record rule is unreachable there; the suite says so
   rather than asserting it, and pins the reachable half of the same protection
   (the applicant may not decide their own application).

9. **Issue #173 is closed for the code.** Both halves are now fixed in the
   legacy store: "a session is not an authority" (`_files_authority()`,
   `patient.list`, via `COLLECTION_CAPS`), and "a capability is not a scope"
   (`patient_in_scope()`, mirroring the client's `RBAC.patientVisible()` in the
   same order, including delegations). A download writes a `file.read` entry
   before the body is sent, and a refused one answers 404 rather than 403 so the
   refusal cannot confirm that a patient exists. `v6147` — **58** checks over six
   role shapes, both directions, including the name-comparison rule ported from
   the client. What remains is encryption at rest, malware
   scanning and document sharing, which are purchasing and policy decisions, not
   commits.
10. **CLOSED — `sync-recovery-safety.js` was never a durability defect.**
   The line that failed asked for `definitelyUnsent === true` after a
   first-chunk 401. The fixture compared `url === 'api/state'`, and since
   `951da68` the transport hands an absolute URL, so the comparison missed and
   the fixture threw `Unexpected synthetic route`. To SYNC a thrown fetch is
   indistinguishable from a lost response, so the attempt was correctly marked
   as an unknown outcome and `definitelyUnsent` was correctly false. The suite
   was reporting a durability failure that was its own stale URL comparison, in
   the most alarming terms available.

   The contradiction recorded here earlier — how `sentChunks` reached 1 before
   any response — dissolved once the request was traced: `_runPush` never sent
   anything at all (`active=false`, no increment on that path), because it never
   left. Nine suites had the same stale comparison; all nine now normalise the
   URL, and each carries the reason in the file.

11. **v6.11.59 fixed a sign-in outage that shipped in v6.11.58 and was invisible
   in the suite run.** `951da68` dropped the rule that made a relative `api/`
   path one directory up from `/public/`, and production serves
   `public/carelink-v6.html`. `vercel.json` rewrites `/api/(.*)` and nothing under
   `/public/`, so the served page requested `/public/api/auth/login`, which does
   not exist. A person opening the deployed site could not sign in. It was found
   only because six suites were red and fixing five let the sixth run: **a red
   suite cannot report a second defect.** Worth remembering the next time the
   chain stops early and the count of known failures feels sufficient.
12. **Five ways to break the budget ledger were silent.** `special-budgets.js`
   had 41 passing checks over `spend()`, `ledger()` and `monthEnd()`, and I
   counted which of five deliberate breaks it noticed: counting every
   transaction as paid, removing the capability gate from `spend()`, zeroing
   `remaining`, never setting `overBudget`, and counting every row as open. None
   was caught. The suite was reporting on its sample — `paid + open === amount`
   holds when `open` is 0, and the over-budget line read
   `length === 0 ? true : ...`, which is true whenever the list is empty. The
   demo fixture records no `status` field at all, so the paid/open split was
   never exercised. Closed: a purpose-built ledger with real statuses, 59 checks,
   all five breaks now fail. The two open-status lists that had drifted apart by
   duplication are now one list, with the agreement pinned.

13. **The MCM provenance gate had no boundary test, so half of it could be
   deleted.** Removing `confirmedBy` and `confirmedAt` from
   `supportedAdmission()` left every clinical suite green, while an ordinary
   unconfirmed inpatient form began counting as foundation support — handing a
   caregiver the 120+ day report that policy reserves for the Medical Case
   Manager. A ward form proves a hospital stay, not that the Foundation funded
   it. Closed by `mcm-provenance-gate.mjs`: each required field removed on its
   own, the look-alike shapes refused, and the 119/120 boundary pinned.

14. **Android permissions have had no privacy review.** `381a9d7` added camera,
   coarse and fine location, media read, capped storage, biometric, notifications,
   vibrate and network state. They are now an enumerated reviewed set in
   `capacitor-android-containment.js`, so a change fails until it is written down —
   but nobody has decided whether they belong. For a health-worker app, location
   and camera deserve a deliberate answer.

## D. Standing rules while this list is worked through

- The **4,000-patient** register is contractual. Do not reseed it to 4,444.
- **No real patient record** is created or modified in this repository.
- Do not clear browser storage, reset the installation, or delete held work as a shortcut.
- Public statistics never show a marketing figure as a counted one, and never expose patient-level data (suppression floor 5 people).
- A small count is withheld **with its subtrahends**. Withholding a row while printing the total it belongs to publishes the row back; withholding one side of a partition while printing the other does the same. Withheld figures are never rendered as zero, and never summed into a total as if they were zero.
- A captured stroke is **not** a verified signature and is never presented as one.
- A green test suite, a green deployment or the platform's "production" label is **not** acceptance.

**Co-work containment, pending release:** shared generic co-work patches now
refuse signature/commit claims and deletion for authorized actors as well as
outsiders; unsigned draft edits remain possible. Hosted signing and committing
are paused. Historical and offline claims are unverified, and the local seat
preference is not a shared lock. Implement server-bound independent, value-bound,
replay-safe approval and a real shared lease before treating either as a control.
This does not remediate the separate credential recovery/provisioning bypass.

**Credential recovery containment, pending release (supersedes the earlier
legacy-provision reproduction):** generic `credentials/provision` refuses a
whole request when an existing credential or duplicate account is included;
first-time issuance remains available. `credentials/temp` is paused. Hosted
county reset stops before local changes or a provisioning call. Roster export
and repeated global activation preserve credentials with `privateSetAt`, even
if revoked. The handoff and revoke screens warn that verified recovery is not
available and revocation may lock someone out. Offline ceremonies remain local
simulations, not approval evidence. This is not a complete recovery system:
unused temporary credentials can still be re-issued by the Chief, older
credentials may lack `privateSetAt`, and existing activation/emergency-code and
owner-maintenance paths have different authority and need review. No four-office
server-verified, distinct-actor, value-bound and replay-safe recovery exists.
Staff may be unable to recover a lost or revoked private credential; operator
acceptance, a safe recovery design and full release verification remain open.
