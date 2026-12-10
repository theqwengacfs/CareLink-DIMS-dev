# Open items at v6.11.17 — everything not finished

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

### A3. Prompt 1 — donor confidentiality rule — **ENFORCEMENT NOW BUILT (v6.11.17)**

**State:** the *enforcement* gap is closed. The *rule* is still yours.

Built in v6.11.17:
- `v6/src/donor_gate.js` mirrors `api/public-statistics.mjs` exactly, and the
  suite reads the server file and fails if the two floors ever disagree.
- A count of 1 to 4 people is withheld and renders as a dash; a breakdown that
  must hide one cell is withheld in full; a total beside exactly one hidden cell
  is refused; nothing is publishable without a named reviewer, a date and a
  stated basis; a release cannot un-suppress a cell.
- **Both** the donor screen (`views_care.js`) and the printed donor report
  (`views_ops.js`) now read that gate, so a screen and its printout cannot
  diverge.
- Every donor surface prints what the gate enforces **and** says Q1 has not been
  stated — it calls itself not a legal opinion and cites no statute.

**Correction to what I told you earlier.** I described the 286-patient
ministry-area cell as "a number describing a small, identifiable community."
That was wrong. 286 people is not an identifying disclosure, and the floor of
five does not withhold it. Measured honestly, on the synthetic 4,000-record
register **almost every cell is in the hundreds**, so the gate rarely bites —
it bites for small populations. `focal.homabay` holds 10 patients and its
support breakdown contains a **Special bag count of 3**; that now renders as a
dash, and the regression test is written against that reader.

The earlier statement that the page claimed more than the code did was correct:
the page said "no patient is identifiable" while applying no threshold. The
size of the risk I attributed to it was overstated.

**What is still open:** the *rule itself* — the aggregate threshold the
Foundation adopts (the module uses the existing floor of 5, not a new one), what
may never be shared in the Foundation's words, and the Kenyan-law basis to cite.
Q1.

---

## B. Defects found in shipped work

### B1. Donor report vs Q1 — **FIXED** (v6.11.17)

The donor report and the donor screen both applied no suppression while the page
claimed none was needed. Both now pass every count through `DONOR_GATE`. See A3
for the correction to how large that risk actually was.

### B2. Evidence bundle identification section — **FIXED** (`f046c64`)

The bundle filtered documents on `classification || type || kind`, which
short-circuits at the first truthy value. A `ccc_card` classified `hospital`
never had its `kind` read, so the section reported *"absent — no ID-card or
clinic-card copy is attached"* for patients whose card was in the register.
Now joins every naming field and is checked across 40+ patients: **60 of 60**
card-holding patients show their card. Suite 74 → 77 checks.

### B3. W14 printable document — **FIXED** (v6.11.18)

The bundle referenced the signed form and reported whether the ink was present,
but produced no printable document while prompt 16 asks for the signed physical
form "as a clean PDF". `ASSESSMENT_BUNDLE.documentFor()` now renders one: every
section with its state and the reason when empty, every referenced item with its
hash, the signature line taken from the gate, and the custody limits printed on
the paper. It carries no navigation, buttons or cards and prints through the
shared `printDoc`/`PRINT_CONTROL` path, so there is one print mechanism rather
than two. An unsigned assessment prints "must not be treated as deliberated" and
the suite asserts the phrase "may be deliberated" does not appear on that page.
101 checks.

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
ledgers*) is also **open and stale** — 40 files, +1,947/−3,018, `mergeable:
UNKNOWN` because it is far behind `main`, overlapping `api/index.js` and
`v6/src/sync6.js` heavily. It needs a human decision: rebase and re-verify, or
close as superseded.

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

Production (`main`, `45f91d4`) carries **none** of batches 1–6. Merging PR #159
is a decision that has not been made, and it is not mine to make.
