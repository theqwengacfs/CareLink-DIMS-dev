# Open items at v6.11.16 — everything not finished

> **Status note added later — read this first.** This document records the
> position at **v6.11.16**. Two of its open entries have since closed, and its
> closing paragraph is now wrong. Current state is **v6.11.17** (`main`,
> `4533174`, Vercel production `dpl_Y5TtmZVR2pinnBuJnrzQrBkKaYFF`,
> READY/PROMOTED):
>
> - **A3 / B1 — donor report vs Q1: CLOSED as a defect** (`9c74ebd`, v6.11.17).
>   `renderDonor` now passes every patient-backed figure through
>   `v6/src/donor_gate.js` — floor of five, complementary suppression, a
>   breakdown withheld in full when one cell must be hidden, and the programme
>   total published only when the three care states account for the whole
>   register. Covered by `v6121-donor-gate.js` (39 checks) and
>   `v6122-donor-report-renders.js` (17 checks). The legal basis for the
>   threshold (**Q1**) is still yours to sign off — the figure is now withheld
>   rather than guessed, which is the honest interim position.
> - **C — PR #142: CLOSED as superseded** on 2026-12-10. Its one live guard was
>   *ported*, not rebased: `validStateDeleteTombstones()` in `api/index.js`
>   refuses a malformed delete ledger instead of replacing it with `[]`, covered
>   by `v6123-malformed-delete-ledger.mjs` (8 checks).
> - **Batches 1–6 are merged and deployed.** PR #159 is closed and merged;
>   production carries v6.11.11 → v6.11.17.
>
> What remains open from this document is **A1, A2, B3, B4, C1–C5 and Q1, Q3,
> Q4, Q5** — nothing in scope A or B is code I can close without a decision.

Written because the same question has now been asked three times with slightly
different wording, and the answer was scattered across a plan, a build log and a
2026-11-22 list. This is the consolidated answer: **what is genuinely open, what
it is waiting on, and who can close it.**

Four scopes, because "open" means four different things here:

- **A.** Open from the 25-prompt list — 3 items out of 17 work items.
- **B.** Defects found in work already shipped — 1 open, 2 fixed.
- **C.** Open from the wider platform list — long-standing, not part of the 25.
- **D.** Decisions and answers that block code — 6 questions, 4 still open.

---

## A. From the 25 prompts — 3 open of 17 work items

Fourteen are built and merged into this branch (W1–W17, with W12 satisfied by
existing code rather than rebuilt). These three remain.

### A1. W18 — Android + Windows + web (prompt 8)

**State:** Android exists and is contained (`android/`, `capacitor.config.ts`,
gradle settings, backup rules with their own test). Web is the live target.
**Open:** the Windows installer, code signing, and the update channel do not
exist at all.
**Why it cannot be closed here:** a signed Windows build needs a code-signing
certificate and a publisher identity. That is procurement and a legal identity,
not a commit.
**Who closes it:** you or whoever holds the certificate authority.

### A2. W19 — offline sign-in key (prompts 17 ≡ 18 ≡ 24)

**State:** design only, and deliberately. Nothing is implemented.
**Why:** the team's own safety register pauses it — *"hosted offline sign-in is
deliberately unavailable until a managed-device proof and encrypted scoped vault
exist."* A key that unlocks an **encrypted** local store is safe; a key that
unlocks a **plaintext** one turns a stolen tablet into a patient-data breach.
Building it before the vault creates exactly the risk the register guards
against.
**Who closes it:** the encrypted scoped vault has to exist first (see C1), and
the managed-device proof is a decision in D/PENDING-ON-YOUR-SIDE item 9.

### A3. Prompt 1 — donor confidentiality rule

**State at v6.11.16:** partly built, and honestly partial. **(The code half
closed in v6.11.17 — see the status note above. Only the legal sign-off, Q1,
remains.)**
- Built: `api/public-statistics.mjs` enforces a floor of five people with
  complementary suppression, covered by `public-statistics-suppression.mjs` and
  `public-statistics-governance.js`.
- **Not built: the donor report itself does not use that gate.** `renderDonor`
  in `views_ops.js` aggregates but applies no small-cell suppression. Logged in
  as a caregiver scoped to one ministry area, the donor summary returns a
  **286-patient cell** — a number describing a small, identifiable community —
  while its own limitation paragraph states *"No patient is identifiable
  anywhere in this view."*
- This is the one place among the fourteen built items where the page says more
  than the code does. It is a defect, not a gap in my understanding.

**Why it cannot be closed here:** the fix is small; the *rule* is not. A
threshold I invent and a legal basis I cite approximately would both be wrong,
and this is the surface most likely to be handed to a funder. Q1 is yours.
**Who closes it:** you (Q1), then one small change to `renderDonor`.

---

## B. Defects found in shipped work

### B1. Donor report vs Q1 — **FIXED in v6.11.17** (`9c74ebd`), same subject as A3

Tracked there. Listed here so it is not mistaken for a design choice.

### B2. Evidence bundle identification section — **FIXED** (`f046c64`)

The bundle filtered documents on `classification || type || kind`, which
short-circuits at the first truthy value. A `ccc_card` classified `hospital`
never had its `kind` read, so the section reported *"absent — no ID-card or
clinic-card copy is attached"* for patients whose card was in the register.
Now joins every naming field and is checked across 40+ patients: **60 of 60**
card-holding patients show their card. Suite 74 → 77 checks.

### B3. W14 does not produce a PDF — **partially open**

The evidence bundle references the captured form record and reports whether the
ink is present. It does **not** render a printable document: `assessment_bundle.js`
contains no print control. The original prompt asks for the signed physical form
"as a clean PDF". The form module can already print a printable document
(`forms.js:975`, "Print or save as PDF"), but the bundle does not expose that
path over its own six-section view.

**State:** honest but short of the prompt. The bundle says the form is present
and links to the record; it does not hand you one page you can print and file.
**Who closes it:** me, in a later batch. Small, and I would rather name it than
let the bundle's "Signed paper form" row imply it.

### B4. W9's medicine set is bounded by what exists — **by design, still bounded**

Six issued items, all six `backed: true`, each printing its source (printed form,
standard cost table, or both). But the set is *derived from the register*, not
from a confirmed programme list. If Q5 names medicines the register never
mentions, the visit form will not show them.

---

## C. From the wider platform list — long-standing, not part of the 25

`PENDING-AND-OPEN-ITEMS.md` §A carries 22 engineering items that predate this
work and are **not closed by it**. Restating the ones that matter most, because
they set the ceiling on what any green suite means:

| # | Item | Why it caps everything else |
|---|---|---|
| **C1** | Sync and safety foundations | **"Do not rely on it for durable or confidential clinical work."** Durable encrypted recovery, the encrypted vault, migration off legacy untyped receipts and multi-client conflict proof are all still open. This is what W19 waits on. |
| **C2** | Patient and clinical source integrity | SOAP entry and the home-visit shortcut remain **disabled** pending an authorised private review of previously generated notes. |
| **C3** | Secure document evidence and sharing | Blocked on a supplier. Legacy file routes lack per-document authorisation and malware scanning — which is why W14 is an index, not a vault. |
| **C4** | Public health surveillance | Current suppression **can be differenced** across two published figures. |
| **C5** | Assessment and home-visit authority | Only partial: generic form writes are gated on explicit `form.create` denial; the full lifecycle and capability matrix are not enforced. |
| Plus | Items 4–22 | Nutrition clinical review, hospital episode status, leave/delegation linkage, special budgets server-owned lines, accessibility sign-off, clinical archive immutability, the synthetic 4,000 vs 4,444 reconciliation, and sign-off itself. |

**PR #142** (`arena/64bdf6d9-…`, *Fail closed on malformed generic write
ledgers*) was **closed as superseded** on 2026-12-10. It had diverged to 27
ahead / 20 behind with 127 files of unrelated churn, so its one still-live guard
was ported to this line rather than rebased: a malformed delete ledger is now
refused instead of being silently replaced with `[]` (`api/index.js:2560`,
`v6123-malformed-delete-ledger.mjs`).

---

## D. Questions — 4 open, 2 answered

| # | Question | State |
|---|---|---|
| **Q1** | Donor disclosure threshold, what may never be shared, and the Kenyan-law basis to cite | **OPEN** — blocks A3 |
| **Q2** | Official clinic list | **ANSWERED in practice** — `CLINIC_APPT.TYPES` carries MOPC, SOPC, POPC, GOPC plus physiotherapy, specialist review, referral and home recovery; the four named are confirmed inside it. No reply needed unless the real list differs. |
| **Q3** | Repeat-patient policy: the programme *default* cycle length | **OPEN** — the 12-month boundary is already enforced; only the default length is unsigned |
| **Q4** | Official TB regimen lengths | **OPEN** — bars read the prescriber's own two dates instead |
| **Q5** | Home-visit medicine list beyond Septrin and Pyridoxine | **OPEN** — the set is derived from the register, so it cannot exceed it |
| **Q6** | Storage decision for assessment evidence | **ANSWERED by the installation** — `KV_*` and `REDIS_URL`, no object store, no scanning service |

---

## E. What a green suite does not mean here

`npm run test:all` is EXIT=0, the version audit agrees 16/16, and PR #159 is
mergeable. None of that is acceptance. The project's own standing rule applies:

> A green test suite, a green deployment or the platform's "production" label is
> **not** acceptance.

Production now carries **all** of batches 1–6 and v6.11.17. That changes what is
deployed, not what any of it means: no acceptance condition in
`PENDING-AND-OPEN-ITEMS.md` §C has been met by merging code.
