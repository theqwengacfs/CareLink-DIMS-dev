# Pending on your side — the running list

> Everything below needs a **person**, not a commit. Nothing here can be closed by
> writing more code, and each line names what stays blocked until it arrives.
> Re-read this at the start of every development round; items move off it only when
> you say they are done.
>
> Deployed through **v6.11.67**, on `main` at `9ceb05f`, Vercel production,
> READY/PROMOTED, alias `care-link-dims-dev-three.vercel.app`. Read from the Vercel
> API rather than recalled. The commit is the pin; a deployment id is not, because
> it changes on every rebuild of the same code. The health figures below were last read by hand at v6.11.58 and have
> **not** been re-read since this deploy, so treat `rev` and the account count as
> stated-as-of-then.
>
> **v6.11.59 through v6.11.67 carry a sign-in outage that was live in production.**
> Production serves `public/carelink-v6.html`; `vercel.json` rewrites `/api/(.*)`
> and nothing under `/public/`, so a relative `api/auth/login` from that page
> requested `/public/api/auth/login` and no rule matched it. A person opening the
> deployed site could not sign in at all. The rule that compensated was dropped by
> `951da68` when `api/` paths were made absolute for the native desktop client, and
> nothing failed loudly enough to say so, because six suites were already red for
> that same transport change. That is the lesson worth keeping: **a red suite
> cannot report a second defect.** Nine suites were misreporting their own stale
> URL comparisons, five of them as durability or password defects they were not
> finding.
>
> **v6.11.56 exists because two different builds shipped as v6.11.55.** The
> account-approval and budget-commitment fixes went out under the same version
> string as the release before them, and the address bar would have agreed with a
> console that was running different code. `rev 537` did not distinguish them
> either — it is the data revision, not the code revision. A patch release number
> is the only thing here that tells a tester which build they are holding.
>
> **`d88d389` carries an outage fix.** Between `ce2c57e` and `d88d389` the
> deployed API answered `500 internal_error` to *every* request carrying an
> `Origin` header — every browser request, and every request from the Capacitor
> app. It was live and it was total; see
> [the incident record](audit/INCIDENT-ORIGIN-HEADER-500.md). Corrected here
> because anyone reading the deployment status during that window was reading a
> service that was failing for its actual clients.
>
> **Why the commit and not the deployment id — the id is not pinned:** a `dpl_…` id belongs to one build.
> Correcting a document produces a new commit, which produces a new deployment, so
> any id written here is out of date the moment this paragraph is deployed. The
> merge commit `2f39fd8` is the durable reference; the deployment serving `main`
> right now is whichever one the Vercel dashboard shows as PROMOTED. Writing the id
> down made the document look precise while quietly going stale, which is the same
> defect as the figures above — so it is described instead of pinned.
>
> **What changed in the list below:** the small-count and differencing disclosure work
> (audit A4) is closed, tested and deployed. The document-storage exposure (#173) is
> verified as unable to reach production — every document route on the deployed API
> returns 503 — and the legacy `v6/server.py` store now requires document authority
> (`patient.list`) instead of merely a session. **#173's three remaining parts
> closed in v6.11.58:** documents now follow the patient's scope rather than the
> reader's appetite, a document naming a patient outside your scope answers 404
> rather than 403 so the refusal cannot confirm the patient exists, the uploader
> keeps only what they filed, and every download writes a `file.read` entry to the
> audit chain before the body is sent. What remains of #173 is storage: encryption
> at rest and malware scanning, item 14 below. None of that closes anything in this
> file — every item here still needs a person.

---

## 1. Three decisions only the Foundation can make

| # | Decision | What stays blocked | Also blocks |
|---|---|---|---|
| 1 | **Official 52-week calendar and boundary rule** — which Monday is week 1, how a 53-week year is handled | Every weekly report keeps the word **(provisional)** | A1, A4 |
| 2 | **4,444-patient reconciliation** — the authorised private records, or a written instruction that the 4,000-patient contract stands | The register stays at 4,000. Fabricating patient rows is prohibited, so this cannot be worked around | B6 |
| 3 | **16 → 11 department structure** — which of the 16 departments becomes which of the 11, and which 8 appear on the landing graphic | `D9` is the **only** requirement still recorded as *not captured*. Merging changes RBAC, reporting and palettes — it is not a rename | D9, D10 |
| 3b | **Confirm the foodbag contents and prices** in the new Monday Procurement Protocol. The module ships the Foundation's standard baskets and working prices; the contents document you mentioned was not among the attachments, so Bag 1 / Bag 2 carry the items already used by the food budget | Every line says *working* until Procurement keys a verified quotation price on the Item Budget tab. If the baskets differ from the real ones, the quantities — and therefore the week budget — differ too | Procurement budget |
| 3c | **Decide the Bag 1 / Bag 2 split** (default: 34% of the roster takes Bag 1, i.e. single/smaller households take Bag 1 and couple/larger households take Bag 2) | The split changes the money, not the headcount: both bags are bought every week because patients alternate. The percentage is editable on the Monday Arithmetic tab | Procurement budget |

## 2. Physical and account acceptance only you can perform

| # | What to do | Why a test cannot cover it |
|---|---|---|
| 4 | Sign in on the **Samsung Tab A11+** and one desktop; tap through every workspace tab | Tab reveal is measured in a simulated scrollport; a real screen is the only real proof (B4/C5) |
| 5 | **Two browsers, one account** — confirm the second is refused, press takeover, confirm the first says *why* it was signed out | 54 client-session checks (including retired-token route denials, unchanged shared state, and a stale logout that cannot release the new owner lease) plus 11 stateless signed-session boundary checks prove the protocol; the wording on a real screen is your acceptance (D4/C4) |
| 6 | **Print** a report and a discharge summary, wired and wireless | Output on physical paper is unverified (D2) |
| 7 | **Stylus**: sign a SOAP encounter on the tablet, then print it | Capture works with pointer events; the pen feel and printed ink need your eye (D19) |
| 8 | **Offline access design** — do **not** try the retired *Remember this device* flow: hosted offline sign-in is deliberately unavailable. Choose the managed-device proof and trusted-time approach required for a 24-hour grant, then approve a real-device acceptance plan | The old browser verifier and local queue are not an encrypted scoped vault or safe clinical sync path. A radio-off test today can only prove refusal; it cannot validate the unimplemented secure design (C1) |
| 8a | **Look at the console banner on your own screen** and confirm it now ends at the divider under the greeting (v6.10.0). The role tabs and the `Layout` control sit on the page below it, not inside the gradient | The height was restored from the padding rules; only your eye can say it reads right at your zoom and font size |
| 8b | **Let a page change, a sheet opening and a switch play once** with animation on, then once with *Interface animation* switched off, and once with your device set to reduce motion | The guards prove the rules are dropped; whether the motion itself is comfortable is your judgement (B3) |
| 8c | **Look at the current role chip on the dark green MCM console** (v6.11.0). It used to be dark green text on the dark green highlight; it now takes its label colour from the fill it actually got | The fill/ink pair is solved and tested to 4.5:1 in code, but "is the selected tab obvious at a glance" is a judgement only your eye can make |
| 8e | **Confirm the install pill is where you want it.** It is back to exactly what you liked: red, floating at the bottom-right, 16px from each edge, visible without scrolling. The one place it moves is inside a signed-in console, where it steps up clear of the shortcut row and role strip so it covers nothing | I restored it rather than re-designed it. If you would rather it stay in the literal corner even inside the console, say so — that is a one-line change, and it is your call, not mine |
| 8f | **Confirm the selected tab reads on your Samsung now.** Two phones showed the current page tab with an invisible label — a green chip with no text on one, a navy chip with maroon text on the other. Both are fixed at the source: a selected control now takes its fill and the ink on that fill from one solved pair, so they cannot disagree | Please re-check the Care Management Plans tab and the Area Coordination Smart QA tab, and any others you scroll past. The colour audit now measures 18,720 selected-control pairs (45 themes x 8 console colour schemes x 4 account signatures) and refuses to ship below 4.5:1 on any of them |
| 8g | **Confirm the metric cards are legible now.** The circled boxes showed a white number on a pale card. It is 9.17:1 now instead of 1.12:1, and the same fix covers the alert card and every dark theme | Also please look at the new coloured corner tab on the navigation block and the scrolling banner on a phone. If the banner should scroll the other way, or the tab should say something other than the department code (ADM, MED, EXE), that is a one-line change |
| 8h | **Choose which themes to keep.** All 30 are still there and all 45 palettes pass the readability gate, but the contrast audit reports which ones sit close together (Canopy is close to 10 others, mangrove/sunset/coral/copper/lake to 8 each). Say which you would retire or re-ground, or leave them all — nothing is removed without your word | The fifteen institutional themes now have their own grounds and ink ramps rather than sharing Foundation White's, so the shelf should finally look like 30 choices rather than 4 |
| 8i | **Look at the top-left block on your phone and in the ministry console.** It is now three bands: tag row, logo + console name + role, then the signed-in row. The name wraps to two lines instead of becoming "Ministry Area …" | If you would rather the tag say the county or the console name than the department code (ADM, MED, EXE), say which and it is a one-line change |
| 8j | **Scroll a wide table and tell me if the hint is right.** A sheet wider than its panel now fades at the cut, shows "Slide to see all 8 columns" once, and has a small rail underneath showing how much is off-screen. The pill disappears for good after you slide | If it is too chatty, the pill can be dropped and the fade kept; if it is not enough, the rail can be made taller and always visible |
| 8d | **Tell me whether sign-in is now acceptable on the phone**, and if not, how long it waits and what the progress line says while it waits. I measured the server side: the login handler answers in **67 ms** with a **1.1 KB** response, and the workspace it needs is **0.04 MB compressed** at the full 4,000-patient register. If it still takes a minute, the wait is the phone's link, not the server | The measurement proves where the time is *not*. Only the device can show the link's share — and whether the app is now using the compressed pack on that device at all |

## 3. Licences, suppliers and third parties

| # | Needed | Consequence until it arrives |
|---|---|---|
| 9 | **Bible translation licence** — which of the seven can be reproduced, plus the licence reference | Only public-domain **KJV** text is displayed; the other six show references that open at the publisher (A6) |
| 10 | **Private storage + malware scanning** supplier or budget | Document sharing stays **blocked**; the legacy file service keeps running without document-level authorisation (B2) |
| 11 | **Clinical / privacy review** of the PDCA pattern review engine | The engine stays advisory-only and is never presented as a clinical model (D17) |
| 12 | **120 real MCM-reviewed cycles**, approved for training, if you want a real engine rather than a pattern check | The engine keeps learning from the demonstration register, and says so on screen (D17) |

## 3b. Things on the deployed host only you can confirm

| # | To confirm | Why |
|---|---|---|
| 12a | Whether the **4,000-patient demonstration register** is meant to be loaded on the live host at `care-link-dims-dev-three` | It is a live, globally activated installation that had **36 accounts** and no patient rows loaded when last read (**rev 505 on v6.11.5**; account and revision counts have not been re-verified since v6.11.10 was deployed, and the 4,000-patient register is not imported). The register is imported deliberately, never seeded automatically — so this waits on your instruction. |
| 12c | **Try to break the delete protections once on a real browser.** Delete a row you created, let someone recreate it, then re-send the old delete — the app should refuse it and say the delete was already applied. Server-side this is proven by synthetic tests; seeing it once on a real device is the acceptance | The guard exists because a replayed delete once destroyed a row written after it. The test suite proves the protocol; only your screen proves the *message* reads clearly to a person under time pressure |
| 12e | **Tell me whether anything you filed between midnight and 03:00 now reads a day early.** Dates entered in that window before v6.11.4c were stored with the previous day. This was **not** migrated: the true date cannot be recovered from the stored value, so correcting it needs your authorised review, not a guess. New entries are correct from this release |
| 12d | **Print one long table** (a register or a report with more than a page of rows) and confirm page 2 carries the column headings | Pagination is now a stylesheet rule (`thead` repeats per page, rows do not split). Whether a particular printer driver honours it is only visible on paper — this is the physical half of item 9 |
| 12b | Name a **reviewer** for the public statistics (`settings.publicStatistics.<figure>.reviewedBy`) | Until a figure carries a named official's review, the portal keeps showing the labelled cumulative totals and prints no live number. That is by design (B5). |

## 4. Verification that needs an approved private process

| # | Needed | Note |
|---|---|---|
| 13 | Real-patient completeness verification | Must run through the approved private process — never in this repository. The full Git-history repository check now passes; identity comparison still needs the authorised workbook in ephemeral private storage |
| 14 | **Android APK** signing and store submission | `native-android/` and both workflows are committed and building; the keystore and the store listing are yours |

---

## How these are tracked in the repository

- `docs/OUTSTANDING-DELIVERY-TRACKER.md` — the same list, inside the standing tracker.
- `docs/audit/PROMPT-AUDIT-001.md` — each blocked or provisional requirement says
  beside the requirement which of the items above it is waiting on.
- `v6/docs/BUILD_LOG.md` — what was deployed and when, per release.

## Standing rules that stay in force while you work through this list

- The **4,000-patient** register is contractual. Do not reseed it to 4,444.
- **No real patient record** is created or modified in this repository.
- Do not clear browser storage, reset the installation, or delete held work as a shortcut.
- Public portal statistics must never show a marketing figure as a counted one, and
  never expose patient-level data (suppression floor is 5 people).
- A captured stroke is **not** a verified signature, and is never presented as one.
