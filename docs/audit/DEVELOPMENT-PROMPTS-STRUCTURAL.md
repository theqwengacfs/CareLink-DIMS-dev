# Structural improvement prompts — grouped working list

**Source:** 25 prompts supplied as "CARELINK STRUCTURAL IMPROVEMENTS".
**Baseline:** `v6.11.10` (`45f91d4`), Vercel production `dpl_CYyLEAfJMRKmhpWUqcxk9qt3Shq7`, READY/PROMOTED.
**Status vocabulary:** this is a *sequencing plan*, not a completion claim. The live
target is a shared **development, testing and demonstration** deployment. Nothing
here becomes clinical production until the acceptance conditions in
[PENDING-AND-OPEN-ITEMS.md](PENDING-AND-OPEN-ITEMS.md) §C are met.

---

## 0. Duplicates and non-features, resolved first

Eight of the 25 are not new work. Confirming this up front avoids building the
same thing twice.

| # | Relationship | Resolution |
|---|---|---|
| **17 ≡ 24** | Identical text: "swift code or key… log in safely offline" | One item: **offline sign-in key** |
| **18 ≡ 17+24** | Same request, stated as a module with sync | Folded into the same item |
| **19 ≡ 25** | Identical text: AI budget model | One item: **budget intelligence** |
| **21 ≡ 23** | Same requirement: assessment must be signed | One item: **signature gate** (21 adds "AI recognition", see §5) |
| **5 ≡ 4** | 4 describes the *symptom* (paused sign-in); 5 the *fix* (autosave/save-first) | One work item, two acceptance conditions |
| **2** | "patients per ministry area in enrollment-date order" | A sort in the import, not a module — kept deliberately small |
| **6** | Reflection on the source of all things | **Not code.** See §6 |
| **8** | Android + Windows + web | Platform programme, not a feature. See §7 |

**Result: 25 prompts → 17 work items across 7 portions.**

---

## Portion 1 — Work-safety net *(do first: unblocks trust in everything else)*

The family is "my work vanished". Highest value, lowest risk, no dependency on
the safety register's open items.

| ID | Prompt | What ships | Acceptance |
|---|---|---|---|
| **W1** | 5 | **Autosave + save-before-leaving.** Continuous local draft (target ~1s debounce, not 1s × every keystroke), explicit "Save & leave" before logout, sign-out blocked only while a write is genuinely unresolved, and a recovery banner on return. | A killed tab loses at most the debounce window; sign-out never loses a confirmed field; the paused-sign-in page is reached only when a write is truly uncertain |
| **W2** | 4 | **Truthful blocked-sign-in page.** Reworded to say *what* is unconfirmed, *which* account, and *what* to do — with the account holder, timestamp and a copy-details control. | The page never asks the person to guess; it never claims work is safe when it is not |

> Why first: items W3–W8 all ask the field to trust the system with money,
> medications and clinical decisions. That trust is not available while a
> person can be locked out by an earlier session.

---

## Portion 2 — Reporting, visibility and workload *(read-only; no writes)*

| ID | Prompt | What ships | Depends on |
|---|---|---|---|
| **W3** | 9 | **Hospital attendance report**, scoped to the reader: inpatient, outpatient, and clinic types (MOPC, SOPC, POPC, GOPC, other), by patient, ministry area, period. Answers all six questions asked — sex split, busiest ministry area, highest-cost patient, annual/quarterly/mid-year burden, average caseload per ministry area, overall weekly/monthly/yearly average. | Clinic taxonomy (Q2) |
| **W4** | 7 | **TCA tagging.** MOPC/SOPC/other scheduled appointments carried as first-class fields, with a dedicated column/tab in the admin, medical case manager, hospital liaison and caregiver consoles so all four see the same date. | Clinic taxonomy (Q2) |
| **W5** | 13 | **Caregiver hospital-visit reminders** driven off W4's dates, with the existing notification rules — no invented appointments. | W4 |
| **W6** | 15 | **Director performance index.** Efficiency, timeliness and completion of care tasks, per team and per ministry area, with the metric definition shown next to every figure. | Data completeness (W10) |
| **W7** | 2 | **Master-workbook import order.** Patients per ministry area sorted by enrollment date. | — |
| **W8** | 20 | **Progress bars.** TB treatment progress against regimen length, and program-cycle progress against the PDCA cycle. | TB regimen data (Q4) |

> **Caution on W6:** an index that ranks people is a management instrument, not a
> neutral report. It will be built to show *where work is waiting*, with the
> method stated, and will not be described as a measure of a person's worth.

---

## Portion 3 — Clinical capture and accountability

| ID | Prompt | What ships | Depends on |
|---|---|---|---|
| **W9** | 12 | **Home-visit materials.** Septrin, Pyridoxine and the rest of the issued-medication set, recorded and visually flagged when issued during the visit. | Confirmed medicine list (Q5) |
| **W10** | 22 | **Data completeness checker.** Required-field rules per condition; a gap is a finding on the *record*, attributed to the account that should have captured it, with the rule that produced it shown. | — |
| **W11** | 14 | **Caregiver notes** on the ministry-area patient register, per patient and per cycle, timestamped and attributed. | — |
| **W12** | 10 | **Repeat vs returning patient**, using the definition supplied: *returning* = re-enrolled more than 12 months after discharge or last cycle close; *repeat* = back within 12 months. | Policy sign-off (Q3) |
| **W13** | 11 | **MCM review queue ordered by submission.** Only the earliest un-reviewed submission is actionable; later ones are visibly queued, so no one is penalised for the order they happened to submit in. | — |

> **Caution on W10:** the prompt asks for gaps to be "logged as a failure or
> inefficiency on that responsible account". Built that way it becomes a
> disciplinary record by accident. It will log a **data-quality finding** with
> attribution, distinguishable from performance, and never auto-converted into a
> score.

---

## Portion 4 — Assessment pipeline *(heaviest; needs a storage decision)*

| ID | Prompt | What ships | Blocked by |
|---|---|---|---|
| **W14** | 16 | **Assessment evidence bundle** per patient: face/condition photos, the signed physical form as a clean PDF, medication history, clinical notes, prescription notes, ID card and CCC/clinic card copy — all viewable together during Monday deliberation. | Secure document storage (register item 3) |
| **W15** | 21 + 23 | **Signature gate.** An assessment is not accepted into the pipeline until it is signed; unsigned is a draft, visibly not deliberated. | Same |

**This is the portion that needs your decision**, because the team's own register
marks document storage as *"private storage and malware scanning are unavailable
and deferred, not cancelled"*. Two honest paths:

- **Local-first:** documents held on the device, referenced by hash, never claimed
  to be backed up — usable for demonstration, not for a real deliberation.
- **Cloud-first:** needs a private bucket plus scanning — a supplier decision, not
  a coding decision.

I will not pretend either one is done until it is.

---

## Portion 5 — Communications module *(prompt 3)*

| ID | Prompt | What ships |
|---|---|---|
| **W16** | 3 | **Inbox rebuilt as a mail handler:** To / CC / BCC, threads, subject, attachments by reference, read receipts, per-recipient access checks (a CC cannot read what a BCC was sent), audit on every send, and a deliberately calm, professional layout. |

CC/BCC on patient-related messages is a **confidentiality** decision, not a UI
one. Defaults will be conservative: no BCC to external addresses, and the visible
recipient list always shown before send.

---

## Portion 6 — Budget intelligence *(prompts 19 + 25)*

| ID | Prompt | What ships |
|---|---|---|
| **W17** | 19 ≡ 25 | **Budget performance and forecast.** SHA, transport (one-way vs two-way) and medication lines set by the county administrator; burn rate from history; projection to month end with warnings, suggestions and the arithmetic shown. A parallel payments view for the county administrator. |

Every figure will be labelled as a **projection from recorded history**, never as
a commitment, and will state how many records it was computed from.

---

## Portion 7 — Platform programmes *(prompt 8; 17/18/24)*

Two programmes, both **deliberately paused** by the team's own safety register
(item 13: *"Hosted offline sign-in is deliberately unavailable until a
managed-device proof and encrypted scoped vault exist"*).

| ID | Prompt | State |
|---|---|---|
| **W18** | 8 | **Android + Windows + web.** Capacitor Android project exists and is contained; Windows installer, code signing and update channel do not exist. Web is the current live target. |
| **W19** | 17/18/24 | **Offline sign-in key.** Design only until the vault exists — a key that unlocks an encrypted local store is safe; a key that unlocks a *plaintext* local store is a liability. |

Building W19 before the vault would create the exact risk the register is
guarding against. I recommend it stays design-only until W14's storage decision
forces the vault question.

---

## Recommended order

```
Portion 1  W1 W2                     ← trust
Portion 2  W7 W3 W4 W5 W8 W6         ← visibility (cheap wins first)
Portion 3  W9 W11 W12 W13 W10        ← capture & accountability
Portion 5  W16                       ← communications
Portion 6  W17                       ← money
Portion 4  W14 W15                   ← needs storage decision
Portion 7  W18 W19                   ← needs vault; paused by policy
```

Within Portion 2, **W7 is a one-line sort** and can ship the same day as W1.

---

## Questions that block code (not guesses I should make)

| # | Needed | Blocks |
|---|---|---|
| **Q1** | Donor disclosure rule (prompt 1): the aggregate threshold, what may never be shared, and the Kenyan-law basis to cite (Data Protection Act 2019). | W3's export surface, and any donor report |
| **Q2** | The official clinic list — confirm MOPC, SOPC, POPC, GOPC and name any others. | W3, W4, W5 |
| **Q3** | Repeat-patient policy: confirm the 12-month boundary and whether discharge or last-cycle-close governs when both exist. | W12 |
| **Q4** | TB regimen lengths and the program-cycle length in use. | W8 |
| **Q5** | The confirmed home-visit medicine list beyond Septrin and Pyridoxine. | W9 |
| **Q6** | Storage decision for assessment evidence (local-first vs cloud-first). | W14, W15, W19 |

---

## Prompt 1 — donor confidentiality (kept as its own item)

Not a screen: a **global rule**. Patient information shared with donors is
aggregated only, suppressed below a minimum cell size, never individually
identifiable, and every donor-facing export passes the same gate — including
anything a future module grows. It will be implemented as one shared filter that
cannot be bypassed by a new view forgetting to call it, and it needs **Q1** to
state the legal basis truthfully rather than approximately.

---

## Prompt 6 — recorded, not built

> *"Once we come to know whence all this is from; the One which all this is
> about, we cease all activity and return to silence…"*

This is a statement about the purpose of the work, not a requirement for the
software. It is recorded here so it is not quietly dropped, and it is not turned
into a feature. The nearest honest expression of it in the system is that the
foundation's own devotion and reflection module already exists and is left
undisturbed.

---

## What this plan does **not** claim

- It does not claim any item is complete.
- It does not claim the live target is production-ready.
- It does not treat a green test suite as clinical, privacy or legal acceptance.
- W6 and W10 are built to inform, not to judge people; if either drifts toward
  scoring staff, that is a defect to fix, not a feature to ship.

---

## Progress log

| Batch | Items | Release | State |
|---|---|---|---|
| 1 | W1 autosave · W2 paused sign-in · W7 enrollment order | v6.11.11 | **implemented**, 31 checks, `test:all` EXIT=0 |
| 2 | W3 attendance report · W4 TCA tagging · W5 visit reminders | v6.11.12 | **implemented**, 59 checks, `test:all` EXIT=0 |
| 3 | W10 completeness rules · W11 caregiver notes · W13 review queue | v6.11.13 | **implemented**, 64 checks, `test:all` EXIT=0 |
| 3b | W12 12-month repeat | v6.11.16 | **satisfied** — `CARE_RULES.classify` already enforces the 12-month boundary; only the programme default (Q3) is open |
| 4 | W6 performance index · W16 inbox as mail · W17 budget projection | v6.11.14 | **implemented**, 104 checks, `test:all` EXIT=0 |
| 5 | W8 progress bars · W9 home-visit materials | v6.11.15 | **implemented**, 84 checks, `test:all` EXIT=0 |
| 6 | W15 signature gate · W14 evidence bundle | v6.11.16 | **implemented**, 77 checks, `test:all` EXIT=0 |
| 7 | Prompt 1 donor disclosure gate | v6.11.17 | **enforcement implemented**, 62 checks, `test:all` EXIT=0 — the *rule* itself still needs Q1 |

Batch 3 keeps the guards the prompts implied. W10 reports where a record waits and
who should have captured it; it never scores a person and never blocks a record.
W11 notes are attributed and additive — a correction is a new note, so the original
account survives. W13's queue is ordered, not filtered: everything submitted stays
visible with its position and age, and a release records a reason without removing
the report.

The two remaining capture items are held rather than guessed: W9 needs the agreed
home-visit medicine list (Q5), and W12's classification rule is already fixed in
`CARE_RULES.classify` but the repeat boundary is unsigned (Q3).

**Portion 2 is now closed** — W6 was waiting on W10's completeness data, which
batch 3 delivered. Portion 5 (W16) and portion 6 (W17) joined it in batch 4
because all three rest on one rule: a figure that cannot be computed is absent
with its reason, never a zero.

W6 needed a guard that outlives the release, so it is enforced rather than
documented. The index has no per-person field, no combined score, and no account
id anywhere in its output; `PERFORMANCE_INDEX.scoringViolations()` walks the
payload for forbidden keys, and the suite plants a score to prove the checker
works. This is the W6 caution applied literally: it reports where work waits and
never scores staff.

W17 refuses to project under three elapsed days, with no registered amount, or
for a period that has not started — and a closed period is reported as a
recorded total rather than dressed up as a projection. W16 stores BCC apart from
To and CC, so a CC recipient is told how many recipients are hidden and never
who; an administrator is granted no read access by role.

**Batch 5 closed W8 and W9 without answering Q4 or Q5 — deliberately.** Both
questions ask the programme to state a fact (official regimen lengths, the full
medicine set). Neither has been answered, and neither was guessed. Instead both
items were built to read the fact from the register where it already exists:

- a TB bar uses the two dates the prescriber recorded, not a textbook regimen;
- a cycle bar uses the care plan's own `plannedDays`, not the programme default;
- the home-visit set is derived from the printed form and the standard cost
  table, with each entry printing its source, and nothing added beyond them.

Where the register cannot support the figure, there is **no figure** — a stated
reason instead. W8 also carries a coverage panel, because bars drawn for a
subset are honest about the subset and silently misleading about the rest.

**Batch 6 built W15 and W14, and corrected the record on why they waited.**
Both were logged as blocked on Q6 — storage. Half of that was wrong. A signature
record is a sentence about a mark: who made it, how, on what record, in which
session. It sits in the workspace document beside the assessment and needs no
object store. W15 was therefore blocked on nothing and could have shipped in
batch 2. It is built now: three states (`signed`/`draft`/`unsignable`), one
pipeline question (`deliberable`), an unsigned assessment not deliberated with a
sentence saying why, the mark's method copied verbatim from the ink record, a
typed name labelled as evidence of a paper signature and explicitly not one, no
comparison, no recognition, no confidence score, and re-signing as a new row
that names the mark it replaces rather than an overwrite.

W14 *was* Q6, and Q6 has since been answered by the installation rather than by
anyone's preference. The project carries `KV_*` and `REDIS_URL` and no private
blob store and no scanning service. So the bundle is an **index by reference**
over six sections, with an FNV-1a hash over the listing and a panel that says on
every render that it is not a backup, holds no copies, cannot restore, and that
the hash proves only that the listing has not changed. Inventing a vault it does
not have would have been the easy way to close the item and the wrong one.

W12 was re-examined and found **already satisfied** — `CARE_RULES.classify`
returns `repeat` at exactly twelve months inclusive, `returning` one day past,
and clamps a 29-February anniversary to 28 February; `renderRepeatCheck` already
renders it. Only the programme *default* length (Q3) is open, which is a
decision, not code. It is recorded as satisfied rather than rebuilt.

---

## Status at v6.11.16 — what is still open from the 25 prompts

Fourteen of the seventeen work items are built. Three are open, and **all three
are held on a decision or a missing programme, not on work.**

| Open item | Prompt | Why it is still open | What it needs |
|---|---|---|---|
| **W18** Android + Windows + web | 8 | The Capacitor Android project exists and is contained; web is the live target. The Windows installer, code signing and update channel do not exist — they need a signing identity and a release channel, which is procurement, not code. | A Windows code-signing certificate, and a decision on the update channel |
| **W19** offline sign-in key | 17 ≡ 18 ≡ 24 | Design only, deliberately. The team's own safety register pauses it: a key that unlocks an *encrypted* local store is safe; a key that unlocks a *plaintext* one is a liability. Building it before the vault would create the exact risk the register guards against. | The encrypted scoped vault |
| **Prompt 1** donor confidentiality | 1 | **Enforcement built in v6.11.17.** `donor_gate.js` mirrors the server rule (the suite fails if they diverge), both the donor screen and the printed report read it, small cells are withheld, a breakdown hiding one cell is withheld in full, and nothing is publishable without a named review. **The rule itself is still open:** the module uses the existing floor of 5 rather than inventing a threshold, and cites no statute. | **Q1**: the aggregate threshold, what may never be shared, and the Kenyan-law basis to cite |

### Defects found while writing this status

- **Donor report vs Q1 (open).** The donor summary aggregates but does not
  suppress. It renders whatever the reader's scope holds, so a reader scoped to
  one ministry area gets a single 286-patient cell — a number describing a small,
  identifiable community. The report's limitation paragraph claims otherwise.
  This is the one place among the fourteen built items where the page says more
  than the code does.
- **Identification section (fixed, `f046c64`).** The evidence bundle filtered
  documents on `classification || type || kind`, which short-circuits at the
  first truthy value; a `ccc_card` classified `hospital` was never matched, and
  the section reported "absent — no ID-card or clinic-card copy is attached" for
  patients whose card was in the register. Now checked across 60 of 60
  card-holding patients.

The consolidated list, including the platform items that predate this work and
the defects found in shipped code, is in
[OPEN-ITEMS-AT-v6.11.16.md](OPEN-ITEMS-AT-v6.11.16.md).

### Questions still unanswered — none of them guessed

Q1 donor disclosure rule · Q3 programme default cycle length · Q4 official TB
regimen lengths · Q5 home-visit medicine set beyond Septrin and Pyridoxine.

Q2 is answered in practice: `CLINIC_APPT.TYPES` carries MOPC, SOPC, POPC and
GOPC alongside physiotherapy, specialist review, referral and home recovery, and
the four clinics the prompts named are confirmed inside it. Q6 is answered by the
installation — KV and Redis, no object store, no scanner.
