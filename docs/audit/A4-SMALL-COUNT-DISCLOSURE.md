# A4 — Small-count and differencing disclosure

**Status:** closed, in stages, across v6.11.23 → v6.11.51.
**Running total:** 43 disclosures closed · 1 claim withdrawn after its own fault
injection passed.

This document is the audit trail for one item: disclosure of small counts of
people, and the differencing attacks that recover a withheld count from published
ones. It records what was found, **how**, and — more usefully — the four ways the
detectors themselves were wrong.

---

## 1. What the rule is

A count of one to four **people** is not an aggregate. Beside a village, a
caregiver, a condition or a ministry area it describes the individuals in it.
Two counts published a release apart can be subtracted to recover a third that
was withheld.

Therefore:

| Rule | Enforced in |
|---|---|
| A person-count of 1–4 is printed as *Fewer than 5*, never as a number | `table()` (`ui.js`) and `bandSmallCountsInDoc()` (`views_ops.js`) |
| The withholding states itself and its reason — never a blank | every band carries `title` or an adjacent note |
| Money is **not** a person: currency and percentage rows are exempt | same two places, plus a money assertion in `v6139` |
| A total is withheld when two or more counts sit beside it | `table()` total-column rule; `CARE.aggregate()` |
| A screen that **names** the people it counts bands none of them | asserted in `v6139`, so a later reader does not "fix" it |

The last row matters: suppression protects people from being *identified by a
count*. A register that already prints every name protects nobody by banding the
number beside them — it just looks broken.

---

## 2. What was found

### Counts (v6.11.44)

The rule existed before this work, in one report, applied by hand. Beside it, on
the same pages, the same counts were printed in full:

| Document | Printed | Already banded nearby |
|---|---|---|
| `patient_figures` | *Opening active caseload 3*, *Partial calculation 3*, *System active count 3* | its own area cells: *Fewer than 5* |
| `weekly_indicators` | *Village-based 4*, *Slum-based 3* | the same areas one line above |
| `home_visits` | *Nyalenda 4 · Ahero 3 · Ombeyi 2 · Manyatta 1* | — |
| `hospital_ops` | *Service completed 1 · Returned 1 · Open 2* | — |

With three patients in scope, a bare count of 1–4 people appeared in **6 of the
11 printable documents**.

### Identities in documents (v6.11.48)

Every identity sweep in the sequence rendered **views**. Printed documents are
built by a different function and had never been asked which patients they name.

| # | Document | Printed | To whom |
|---|---|---|---|
| 41 | `home_visits` — *Visit log (up to 70 records)* | code · **name** · village · weight · free-text notes · visitor | every account holding `visit.view`, including accounts that can open nothing — **36 rows, 36 patients** |
| 41b | `quality` — *Findings* | a CareLink **code on every finding** | one code per patient, a code at a time |

### The rule biting the wrong way (v6.11.47)

The money exemption was incomplete. The expenditure line reads
`Outpatient expenses | KES 420,000 | … | 4% | 3 transactions`; the exclusion list
matched `transactions`, but the person vocabulary then matched **outpatients** in
the category name and banded a transaction count sitting beside a shilling
figure. A banded expense line tells a finance officer their own accounts are
unavailable — the same severity as a leak, in the other direction.

---

## 3. How they were found — and the four detector failures

The findings are only half the value of this work. Four times, a detector that
could not run or could not fire reported exactly what a detector reports when it
finds nothing.

| # | Failure | Where | Cost |
|---|---|---|---|
| 1 | A hand-chosen view list. 25 views → 684 renders → "zero leaks", twice. | `v6138` header | 4 leaks survived |
| 2 | **One probe id for every action.** `{id:'cnp001'}` never fired an action keyed on a patient — the largest category in the registry. | `v6138` modal audit | Leak 35 invisible |
| 3 | **One account per `roleId`.** 93 usernames, 36 role ids, **65 authorities**; seven area coordinators shared one render. | `v6138` render sweep | 29 authorities unrendered |
| 4 | **A regex escaped twice.** `\b` arrived in the sandbox as a literal backslash-`b`, matched nothing, and certified the fix it was written to test. | `v6139` cell scanner | — |

And one more, in v6.11.49: the assistant probe called `AIX.answer`, which does
not exist. Every call threw and the result read *clean*.

### The countermeasures now built in

- **Width is asserted, not assumed.** `rendered >= 5000`, `seenRoles.size >= 68`,
  `admin.modals >= 85`, `namedOpenable >= 15`, `ai.checked >= 20`.
- **Every detector prints a positive control before it is trusted** — a synthetic
  row that must be caught, a synthetic money row that must not be.
- **Every finding is fault-injected.** An injection that *passes* means the check
  is broken, not that the fix was unnecessary. This is how the false "Leak 35"
  was caught and withdrawn in `8937a33` / `8ce42b4`.
- **A conjunction is documented as one.** Two gates where either half alone
  holds is stated in the file, with the one-gate injection result recorded.

---

## 4. Where the rule is enforced

| Layer | Mechanism |
|---|---|
| Screen and document tables | `table()` — `ui.js` |
| Hand-written report documents | `bandSmallCountsInDoc()` — a pass over the finished document |
| Aggregates with a total column | `table()` total rule; `CARE.aggregate()` differencing |
| Chart bars | `chartGrouped()` bands a bar and its table row together |
| Patient identity | `donorMayNamePatient()` at every surface that prints a name or code |

Money is exempt at every layer. `v6139` asserts a 3 KES probe line still prints.

---

## 5. Suites that hold this closed

| Suite | Checks | Asks |
|---|---|---|
| `v6139-small-counts-are-withheld-not-printed` | 44 | every printable document, 3 patients in scope: no bare 1–4 person count; no name or code the reader cannot open; money still prints; the named-row exception holds |
| `v6140-every-authority-drives-every-action` | 11 | 61 authorities × 614 actions × 3 probes, reading title · subtitle · body · toast; plus the assistant |
| `v6138-identity-matches-what-the-account-can-open` | 90 | 5,751 renders over 71 authorities, both directions |
| `v6137`, `v6133` | 73, 59 | search differencing, cost-ledger identity |

All four are registered in `test:all`, because a suite nothing runs counts for
nothing.

---

## 6. What is still open

Honestly:

- ~~**Chart line series.**~~ **Closed in v6.11.51.** `chartLine` publishes its
  numbers in four places — the marker tooltip, the value label, the accessible
  summary (also the caption, and read aloud) and the table beneath it. All four
  are banded; money and formatted series are untouched; three injection points
  fail when the band is switched off.
- ~~**Cross-release differencing** is asserted for the condition register and the
  donor reports (`v6125`, `v6126`), not for every document.~~ **Closed in
  v6.11.53.** `v6139` now enumerates the report catalogue and compares **all
  eleven** types in a wide and a narrow scope, failing if a narrow release is
  silent about what the wide one banded. Two injections prove it fires: removing
  the note fails three checks, removing the band fails eleven.
- ~~**The reader is not told what a band cannot do.**~~ **Closed in v6.11.52.**
  Every document that withholds something now states *in the document* that a
  withheld cell is not zero and that two releases can still be differenced. The
  note is added at the banding layer, appears only where a band actually exists,
  and `v6139` fails if it is missing from any document that withheld anything.
- **Suppression is not confidentiality.** As `care.js` says: comparing
  overlapping groups or releases can still reveal small counts. This work closes
  the surfaces the software controls, not the arithmetic an informed reader can
  still do with two documents.

---

## 7. Is any of this live?

**Yes — since 2026-12-12 14:33Z.** PR #170 merged to `main` as `678cb0f`, and
`main` deploys automatically, so this is the first version of the audit trail
whose claims are also true of the running site.

This section previously said "No", and that was correct when it was written an
hour earlier. It is corrected here rather than deleted: a status document that
is only ever right is a status document nobody verified.

| | |
|---|---|
| merge | PR #170 → `678cb0f`, 2026-12-12T14:33:15Z |
| deployment | `dpl_85apRVywg1CWrBhWqypAHKqCJUV4` — `READY` / `PROMOTED` |
| then superseded by | `dpl_HxE5dYjbfERod12E8synwfx7uDvg` (main `b36cb38`, PR #187) |
| version | v6.11.53 |

Verified in the **deployed artefact**, not in `src/`: the bundle main serves
contains `rpt-differencing-note`, `withheld, not zero`, and
`can still recover a figure withheld here`. The in-document disclosure added in
v6.11.52 is therefore in front of real readers, not only in the source tree.

This is the acceptance condition A4 was held to — *a disclosure fix is only
accepted when verified in the built artefact* — met for the last time, in the
artefact that is actually being served.

**A READY deployment is still not acceptance.** Items in
[PENDING-ON-YOUR-SIDE.md](../../PENDING-ON-YOUR-SIDE.md) are untouched by any of
this, and §6 lists what A4 itself still cannot claim.

---

## 8. Where this sits in the wider list, as of the merge

A4 is closed. The rest of the open list is **not**, and merging #170 moved none of
it. Recorded here so the audit is not read as a clean bill of health.

| Item | State | Why it is not closed by this work |
|---|---|---|
| **1 — sync and safety foundations** | Hardened, explicitly unfinished | still says *do not rely on it for durable or confidential clinical work*; durable encrypted recovery, the vault, and multi-client conflict proof are open |
| **3 — document evidence** | Open, and now **tracked as issue #173** | legacy `/api/files` routes have no per-document authorization and no malware scanning. A4 governs *counts of people*; it does not touch a document somebody can fetch |
| **6, 8, 17 — clinical review** | Open | BMI and paediatric thresholds, hospital episode status, PDCA engine. All need qualified Kenyan clinical review, not code |
| **20 — public statistics** | Open | the 4,000-record register is synthetic and contractual; the 4,444 reconciliation is a decision for you |
| **22 — release assurance** | Open | security, privacy, clinical, legal and accessibility sign-off are all still outstanding |
| **21 items in `PENDING-ON-YOUR-SIDE.md`** | Open | calendar, department mapping, storage supplier, named statistic reviewers, APK signing |

**The honest one-line summary:** the small-count and differencing class is closed
in code, tested, and now deployed. That is one audit item out of roughly
twenty-two, and the ones that remain are mostly blocked on a person, a supplier,
or a clinical judgement rather than on a commit.
