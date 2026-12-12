# A — the three items from the 25-prompt list, at v6.11.17

Asked to "work on A". This records what could be built, what was already built by
someone else, and what is genuinely blocked on you. It replaces the A3 section of
`OPEN-ITEMS-AT-v6.11.16.md`, which described an earlier state.

**Outcome: one of the three was workable — and it turned out to be already done
on a parallel branch. The other two are blocked on things I cannot produce.**

---

## A3. Prompt 1 — donor confidentiality — **ENFORCEMENT DONE, RULE STILL OPEN**

**Done, on `main` as v6.11.17** (PR #160, branch `arena/4af512a6`):

- `v6/src/donor_gate.js` — floor of five, `donorSuppress`, `donorPartition`,
  `donorReach`, `donorSupportPublishable`, `donorClassification`.
- Both donor surfaces read it: the screen (`views_care.js`) and the printable
  report (`views_ops.js`). Neither now claims "No patient is identifiable"
  while enforcing nothing.
- `donorReach` does something my version did not: it **reconciles** active,
  extended, discharged and withdrawn against the register instead of assuming
  the three states account for every patient. If they do not add up, the
  breakdown is withdrawn rather than printed with a silent gap.
- A support figure is withheld unless its **recipient** count also clears the
  floor — a quantity of 500 mattresses delivered to 3 people discloses the 3.
- Tests: `v6121-donor-gate.js` (39 checks), `v6122-donor-report-renders.js`
  (17), plus the existing `public-statistics-suppression.mjs` and
  `public-statistics-governance.js`.

**What I got wrong, twice, and am recording rather than quietly dropping.**

1. I said the donor report's 286-patient ministry-area cell described "a small,
   identifiable community." It does not. 286 people is not an identifying
   disclosure, and a floor of five does not withhold it. The page's *claim* was
   false; the size of the risk I attributed to it was overstated.
2. I then built a second donor gate (`donor_gate.js`, batch 7, `a077741`)
   without checking whether the branch already had one. It did — merged, more
   thorough, and already tested. I discarded my duplicate and kept main's.

**Still open — Q1, and only Q1.** The threshold the Foundation adopts (the code
uses the existing five, not a new one), what may never be shared in the
Foundation's words, and the Kenyan-law basis to cite. `donor_gate.js` says so on
the page rather than citing a statute approximately, because a citation that
cannot be defended invites reliance.

---

## A1. W18 — Windows client — **BLOCKED, and I checked rather than assumed**

Verified in this checkout:

- `android/` exists and is contained: `app/`, gradle wrapper, `variables.gradle`,
  `capacitor.config.ts` (`com.lomamofoundation.org`), backup rules with their own
  Python test, and `npm run android:sync` with a verifier.
- **No Windows artefacts of any kind** — no `windows/`, no Electron or Tauri
  config, no installer script, no signing configuration.
- `docs/audit/ANDROID-CAPACITOR-STATUS.md` is blunt about the ceiling, and it is
  recent: *"The environment used here had no Java runtime or configured Android
  SDK, so no APK/AAB was produced… Do not use real patient information in this
  unverified client. Windows installer/signing/update work is also outstanding."*

**Why I cannot close it:** a distributable Windows build needs an installer
toolchain plus a **code-signing certificate and publisher identity**. Unsigned,
Windows SmartScreen blocks it and the installer cannot be trusted; self-signed
gets the same treatment. That is procurement and a legal identity, not code.

**What I could do without the certificate:** scaffold a Tauri or Electron shell
and an unsigned installer, and stop there. I have not, because an unsigned
installer for an app holding patient data is worse than none — it teaches people
to click through the warning that exists to protect them. Say the word if you
want the scaffold anyway as a starting point.

---

## A2. W19 — offline sign-in key — **BLOCKED BY POLICY, and the policy is right**

Not "hard", **deliberately paused**. The team's own safety register:

> Hosted offline sign-in is deliberately unavailable until a managed-device proof
> and encrypted scoped vault exist.

The distinction matters. A key that unlocks an **encrypted** local store is safe:
a thief gets ciphertext. A key that unlocks a **plaintext** local store is a
liability: a stolen tablet becomes a patient-data breach, and the key is the only
thing that was supposed to prevent it. The register exists because someone
thought that through.

**Dependencies, both yours:** the encrypted scoped vault (platform item C1, still
open — *"do not rely on it for durable or confidential clinical work"*), and the
managed-device proof (decision item 9 in `PENDING-ON-YOUR-SIDE.md`).

I did not build a design document either. A design for a key whose store does not
exist would be a document about a system that is not this one — the same mistake
I made with W14 before Q6 was settled by the installation.

---

## So what did this turn actually produce?

1. **A correction**, twice over: my A3 risk description was wrong, and my batch-7
   duplicate was avoidable.
2. **A clean merge**: main adopted wholesale, my duplicate test and release-log
   entry removed, nothing from main overwritten. `test:all` EXIT=0, audit 16/16,
   bundle 5777.9 KB.
3. **A verified, honest status** for A1 and A2 instead of "blocked" asserted from
   memory — including the exact ceiling quoted from the project's own Android
   document.

The remaining open list is: **Q1** (donor rule) · **Q3** (programme default cycle)
· **Q4** (regimen lengths) · **Q5** (medicine list) · **W18 Windows signing** ·
**W19 vault** — plus the wider platform items that predate all of this, chiefly
C1, the sync foundations.

---

## Addendum at v6.11.24 — the differencing class is closed, the case definitions are not

Audit item A4 was carried as "current suppression can be differenced". That part
is now closed, in the system rather than in a note:

| Surface | Defect | Fixed in |
|---|---|---|
| Public statistics | a stored floor of 0, -1 or "0" disabled suppression; a release published a count of three | v6.11.23 |
| Public-health review | the number of patients in scope sat beside its category counts and could be subtracted from them | v6.11.23 |
| Condition summary | `COND.aggregate` returned the same subtrahend | v6.11.23 |
| Executive report | a county office holding one patient printed `1`, with no suppression wording in the document | v6.11.24 |
| Weekly planning | an area holding one patient printed `1` beside neighbours holding hundreds | v6.11.24 |
| Patient figures | the same row shape, twelve small cells, no band | v6.11.24 |
| Master workbook | one area printed `1` in eleven columns; the totals row summed it as zero | v6.11.24 |
| Expenditure | a "patients served" column printed small counts, and an average divided by them | v6.11.24 |
| Sign-out | a failed audit write was silent | v6.11.23 |

The arithmetic that suppression alone does not stop is now handled in every place
it appears: a total is withheld when the rows it sums are withheld, one side of a
partition is never published alone, and two published halves withhold the whole
they belong to. Withheld figures are never printed or charted as zero.

**What remains open is what A4 always had beyond the arithmetic:** validated
Kenya-priority case definitions and statutory reporting. Nothing here notifies a
public-health authority, and the screens say so. That is held open in the in-app
open-work ledger as **S1**, where the form can be closed by a clinical authority
rather than by a commit.

Tests: `v6130` (54) · `v6131` (34) · `v6132` (76). Each proven load-bearing by
reverting its fix and watching the suite fail.
