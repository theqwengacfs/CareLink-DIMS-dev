# Build record

| Field | Value |
|---|---|
| Application | CareLink DIMS v6.11.76 |
| Organisation | LOMAMO Foundation Kenya |
| Build date | 2026-11-23 |
| Database schema | 6 |
| Artefact | `v6/LOMAMO-CareLink-DIMS-v6.0.html` and `public/carelink-v6.html` (one file each, no dependencies), regenerated from `src/` by `tools/sync-lovable.mjs` on every build |
| Source modules | 11 (`src/`) |
| Offline tooling | `tools/import_engine.py`, `tools/make_master_template.py`, `tools/gen_rbac.py` |
| Test suites | 334 test files in `v6/test/` (`.js`, `.mjs`, `.cjs`, `.py`). `npm run test:all` → 258 steps; full verification of the current working tree is pending |
| Authorisation controls verified | 13 / 13 |
| Central database | `server.py` · SQLite · revision snapshots · 26/26 API checks |
| Audit pass | 2026-11-22 — suppression audit, leaks 1–37 (this log) |

## v6.11.76 — collection authority and scoped records (work in progress)

The hosted state path now governs Monday agendas, inventory movements, import
history, counties, areas and security-test results. Household links require
two visible patient records, and clinic appointments require a visible patient
and matching request; both use scoped full, paged and delta reads. Monday
notes and proposals have county-scoped reads, owner-only personal notes and
server-enforced write authority. Current client-supplied diagnostic, import,
appointment and unlink histories are not independently attested. The target
versioning rule brought forward from v6.11.75 now also checks the writer's level
and area: a county administrator can no longer set a national target, and a
coordinator is limited to assigned areas. Empty values are not treated as zero.
The client now uses level-specific authority instead of the legacy blanket
grant, while respecting explicit denials and the server's county/area and value
boundaries. Synthetic action tests cover the previously blocked roles; hosted
end-to-end and real-user acceptance remain unverified. These changes do not
close the wider collection review or replace clinical and device
review. A targeted calendar fix also refuses changing or removing the patient
link to rewrite an out-of-scope existing event; other calendar authority and
privacy questions remain open. A coarse co-work workspace audience guard now
blocks caregiver writes without altering reads, but signatures are still
client-supplied and are not server-verified approvals. Generic writes to the
legacy `consents` collection are paused for all roles; no shipped client
consent-recording workflow for that collection was found. Existing rows and
reads are unchanged, and patient consent fields are separate. A trustworthy
consent workflow, legacy-record review and read privacy remain open. Generic
writes to the separately unused `ceremonies` and `workflowActionsLog` collections
are also paused, without changing reads; the local assistant no longer reports
the unrelated `ceremonies` count as a verified recovery ledger. Legacy handover
packets now have scoped summary reads with patient lists and unreviewed free text
withheld; generic packet writes are paused. Legacy and synthetic/demo clients
that wrote these collections will receive refusals. Existing cached data cannot
be recalled and summary names and labels remain unverified. The co-work and recovery
screens warn that the shared service does not verify claimed
approvals; these warnings do not implement the missing controls. Full
regression verification is pending. An earlier run failed when the isolated
trial's staff session received 401; the isolated trial passed when rerun on
its own. The cause of that failure has not been established.

## v6.11.75 — a target could be rewritten after the report read it

A target is a versioned, dated statement of what a programme set out to achieve.
`reports.js` `targetsFor()` picks the **highest** version and states attainment
against it, so the recorded figure is the denominator of a published claim.

`targets` was registered on the server under `report.targets.view` — the
capability a **reader** needs, not a writer. Measured through the real handler,
with that registration as the only rule:

| Sent to the server | Client | Server before |
|---|---|---|
| rewrite a recorded figure from 50 to 999999 in place | only ever appends a version | **stored** |
| delete a target version | not offered | **deleted** |
| a negative target value | refused | **stored** |
| invent version 77 | the version is a count | **stored** |
| claim `setBy:'forged-actor'`, `setAt:'2020-01-01'` | stamped from the session | **stored as claimed** |

Six refusals now live on the server, at the capability the client uses:
`target_immutable` for an existing or deleted row, `target_authority_required`,
`target_level_invalid`, `target_scope_denied`, `target_value_invalid`, and
`target_version_invalid`. `setBy`/`setAt` are stamped from the session, and the
version is computed as one more than the existing rows for that county, area,
indicator and period rather than taken from the payload.

`target-writes-are-versioned.mjs` — **17** checks, including a zero target (zero
is a figure, not an absence) and a legitimate second version at version 2. Eight
faults injected, seven caught; the eighth removes only the `patch.del` check and
is still refused by the existing-row rule. That is defence in depth, and the test
says so where it happens rather than leaving a passing fault to be misread.

## v6.11.74 — the list was read one way only

**A regression was live in production, and it is fixed first.** The v6.11.65
content freeze refused any field on a submitted or verified form that was neither
content nor named in `FORM_WRITABLE_WHEN_FROZEN`. The shipped client's `verify()`
writes `verifyNote`, `publishedAt` and `publishedBy` (forms.js:774-775) and its
`returnForCorrection()` writes `history` (forms.js:829) — none of the four was
named. Measured against the real handler, the ordinary enter-submit-verify path
in the exact shape the browser produces:

| Sent | Result before | Result now |
|---|---|---|
| `{status:'verified', verifiedBy, verifiedAt, verifyNote, publishedAt, publishedBy}` | `form_content_frozen`, form stays `submitted` | accepted, form verified |
| `{status:'returned', returnedBy, returnedAt, returnReason, history}` | `form_content_frozen` | accepted, form returned |

The existing suites did not see it because they send the minimal
`{status, verifiedBy, verifiedAt}` patch instead of the client's.

Three further holes in the same file, all measured:

| Attempted | Before | Now |
|---|---|---|
| a caregiver sets `status:'returned'` with their own reason | accepted | `form_verify_required` |
| a caregiver moves a submitted form back to `draft` | accepted; content then editable | `form_verify_required` |
| `submittedBy:'somebody-else'`, `submittedAt:'2001-01-01'` | stored verbatim | stamped from the session |

Then the structural cause. `collectionWriteRefusal` looked the collection up in
`COLLECTION_CAPABILITY` and returned `''` when it was absent — so a collection
nobody had named was ALLOWED:

| Collection | Forged write accepted before | Refusal now |
|---|---|---|
| `delegations` | caregiver self-reliever, window to 2099, self-approved, self-accepted | `delegation_self_relief_denied` and ten further rules |
| `mondayDepartmentUpdates` | `status:'accepted'`, `submittedBy` naming another officer | `monday_update_chair_required` |
| `meta` | `db.meta` replaced by `[{evil:'yes'}]` | `meta_server_owned` |
| `totallyNewCollection` | stored | `collection_not_governed` |

`delegations` and `mondayDepartmentUpdates` now carry server rules mirroring
`delegation.js` and `monday_updates.js`; `meta` is the system administrator's.
An allow-list (`CLIENT_WRITABLE_COLLECTIONS`) is derived from the tree so an
invented name cannot be stored and a new collection is admitted deliberately.

**Stated plainly, not hidden:** 23 client collections inside that allow-list
still have no governing rule of their own — `counties`, `areas`, `consents`,
`householdLinks`, `handoverPackets`, `procRequisitions`, `mondayProposals`,
`mondayAgendas`, `passwordCeremonies`, `securityTests` among them — each
accepted from a caregiver seat. They are recorded as open, not closed here.

An accidental find of the same kind: `delegation-revoke` was declared twice in
`ACTIONS`, the later a containment that answered every click with "Revocation
unavailable". An object literal keeps the last duplicate key, so the real
handler was unreachable and the Revoke button on the handover screen could never
work — measured, `ACTIONS['delegation-revoke'].toString()` returned the toast.
A per-literal duplicate-key check now runs in `action-registration.mjs`, and it
immediately found a second (`do-print` in `office_actions.js`).

Suites added: `form-lifecycle-authority.mjs` (17 checks),
`governed-collections-authority.mjs` (39 checks);
`collection-write-authority.mjs` 32; `action-registration.mjs` 6.
## v6.11.73 — a loan's dates decide whether it is overdue

Fourth of the same class. `borrowRequests` carries `from` and `to`, and
`workplace.js` derives "overdue" from `to`:

    (DB.db.borrowRequests || []).filter(r => r.status === 'approved' && r.to
      && dateOnly(r.to) < t)

Measured through the real handler with no server rule on the dates: `from
'2026-11-20' to '2026-11-10'` stored, and `from 'not-a-date'` stored. The
self-decision guard on this collection was already in place and is not
disturbed — a person still cannot open their own loan already approved, and still
cannot write somebody else's.

Three refusals now apply: `borrow_range_inverted`, `borrow_from_date_invalid`,
`borrow_to_date_invalid`. They reuse `leaveDateValid`, so the round-trip check
that rejects `2026-02-30` is shared rather than written twice.

`borrow-dates-are-validated.mjs` — **11** checks, four faults injected and all
caught, including refusing every borrow write, and pinning that a request naming
no dates at all is still accepted.
**Live verification.** Merged `bcbec71` is deployed and serving: an uncached
`GET /api/health` answers `version 6.11.73`, and
`/public/carelink-v6.html` renders with `?v=6.11.73`. The plain endpoint without
a cache-buster still returned 6.11.72 immediately after promotion, which is a
cached response rather than a stale deploy — the same URL with a query string
returned 6.11.73. Worth knowing before calling a deploy un-landed.

**A merge that stopped one commit short.** PR #231 was merged at `37facff`, one
commit before the borrow fix was pushed. `git merge-base --is-ancestor 7bf517d
origin/main` returned NO and `origin/main` showed `d0247b3` ending at `37facff`,
so the borrow fix needed its own PR (#233) to reach production at all. Checking
rather than assuming is what caught it.

## v6.11.72 — a director approved their own leave

Third of the same class, and the one with the clearest consequence. `leaveRequests`
had a capability gate and nothing else: any holder of `hr.leave.approve` could
write whatever row they liked through the generic endpoint. Measured through the
real handler, before this release:

| Sent to the server | Client | Server before |
|---|---|---|
| range `2026-11-20` → `2026-11-10` (last day first) | refused | **stored** |
| `fromDate:'not-a-date'` | refused | **stored** |
| a new row created already `status:'approved'` | always `pending` | **stored** |
| a director approving a leave against their own record | refused | **approved** |

`v6/src/leave.js` refuses all four — "You cannot approve or refuse your own
leave. Another approving officer must decide it", and "You recorded this
application. A second approving officer must decide it." The server is where the
decision is actually made, so the same four rules now live there:
`leave_range_inverted`, `leave_from_date_invalid`, `leave_to_date_invalid`,
`leave_status_invalid`, `leave_own_decision_denied`, `leave_own_application_denied`.

**The limit is stated in the test rather than hidden.** The fixture ships no
employee directory, so the "your own employee record" rule cannot be reached
there — and a test asserting it would be asserting a fixture that names a field
the code never reads. The suite pins that fact explicitly and tests the reachable
side of the same protection (the applicant may not decide). Fault-injecting that
unreachable rule *passes*, which is the honest result; the five reachable faults
all fail.

`leave-writes-are-guarded.mjs` — **16** checks. Seven faults injected, six caught
and the seventh being the documented unreachable one — plus a fault that blocks
the legitimate approval by a different officer, which is caught because the suite
pins that a colleague can still decide.

## v6.11.71 — the condition record took any date too

Same class as v6.11.70, found by asking where else the client refuses a date the
server accepts. `patientConditions` had no meaning-level validation at all.
Measured through the real handler, before this release:

| Written to the server | Client | Server before |
|---|---|---|
| TB treatment start `2099-01-01` | refused | **stored** |
| completion `2026-01-01` before a start of `2026-06-01` | refused | **stored** |
| `tbType:'Not a real subtype'` | refused | **stored** |

These are not inert fields: the condition register prints `treatmentStartedAt` and
`expectedCompletionAt` to the reader as **the patient's treatment dates**, and the
subtype is shown beside the diagnosis.

Five refusals now live on the server: `condition_treatment_start_invalid`,
`condition_treatment_completion_invalid`, `condition_treatment_start_future`,
`condition_completion_before_start`, `condition_tb_subtype_invalid`. The date
check validates meaning as well as shape — `2026-13-45` matches a `\d{4}-\d{2}-\d{2}`
pattern and is not a date, so the round-trip through `Date` is asserted.

`condition-dates-are-validated.mjs` — **12** checks. Six faults injected and all
six caught, including the one in the other direction: making every condition write
fail is caught too, because the suite pins that a properly dated TB record, a
record with no dates at all, and a malaria record with no TB fields all still
land. A rule that refuses ordinary work is not a fix.

## v6.11.70 — the server took any date an episode was given

`episodeWriteRefusal()` validated what an episode *says* — status, outcome,
cancellation reason, facility name, admission-date shape — and not what its dates
*mean*. The client refuses a future admission, an episode older than its 400-day
limit, a discharge dated before its admission, and any attempt to loosen the
admission date. The server accepted all of them. Measured through the real
handler, before this release:

| Sent to the server | Client | Server, before |
|---|---|---|
| admission dated `2099-01-01` | refused | **stored** |
| admission dated `1990-01-01` | refused (older than 400 days) | **stored** |
| discharge dated `2020-01-01` against a 2026 admission | refused | **accepted** — status became `discharged` |
| discharge with no date at all | refused | accepted if an outcome was given |
| `admittedAt` rewritten on an existing episode | not offered | **accepted** |

**Why this is not cosmetic.** An open episode is precisely what authorises an
inpatient-only sheet — `inpatientEpisodeRefusal()` reads the ledger for an
`inpatient` row. So a forged admission date was a way to open that gate. A gate on
the button is not a gate on the action.

Six refusals now live on the server, which is the side that decides:
`episode_admission_date_future`, `episode_admission_date_too_old`,
`episode_admission_date_immutable`, `episode_discharge_date_required`,
`episode_discharge_date_future`, `episode_discharge_before_admission`. The
400-day constant is mirrored in both files with a comment saying why: the server
cannot read the client bundle and must not trust it. The client's own rule was
not copied blindly — `EPISODES.command` already keeps `admittedAt` fixed, so the
two agree rather than one being stricter by accident.

`inpatient-issuance.mjs` grew from 16 to **22** groups, including the positive
case: a properly dated admission and discharge are still accepted, because a rule
that refuses ordinary work is not a fix. Six faults injected — one per refusal,
each EXIT=1. While adding them the new groups landed *after* the file's summary
line, so the suite reported 16 and passed while silently not counting them; the
summary now prints last, which is the general lesson about a count that is not a
result.

## v6.11.69 — the audit trail could not tell you what it recorded

`AUDIT.verify()` returns ok:true when every row's hash recomputes and every
`prevHash` links to the row before it. That is a real guarantee, and it is
narrower than the panel implied. The hashed string was

    seq|ts|actor|action|entity|entityId|detail|prevHash

which does not include `before`, `after`, or `meta`. So a row recording a weight
of 40 kg could be edited to record 99 kg, and the chain still verified:

    AUDIT.append({... before:{weightKg:40}, after:{weightKg:42} ...})
    DB.db.audit[0].before = {weightKg:99}
    AUDIT.verify()   ->   { ok: true }

**How narrow, measured rather than assumed.** Most of the 226 call sites put
their substance in `detail`, which *is* hashed — `detail:'weight 40 kg -> 42 kg'`
is covered, and editing it is caught. Only four sites passed structured values
instead. So the exposure was small in practice and complete where it applied, and
nothing in the result said which was which. That is the defect: not a wide hole,
but an unmarked one.

**The scheme is now v2** and seals `before`, `after` and `meta` as well, using one
`auditCanonical()` function called by both the writer and the verifier — they had
a copy of the field list each, which is how the two could have drifted apart
without either being edited. Rows written under the old scheme keep verifying,
because a trail that begins reporting itself as tampered on upgrade is worse than
the gap it closes; they are counted as `v1Entries` and the result says that those
rows do not carry the wider guarantee.

**A second fault surfaced while testing the first, and it was the more dangerous
kind.** Rows the shared source seals are written into the same `db.audit` that a
pull delivers to the browser, and the server seals them with sha256 over the older
field list — a different function from ours. Recomputing one with `fnv1a` reported
a **correctly sealed row as tampered**. A check that fails on valid data teaches
people to ignore the check, so this now classifies instead: the link is still
verified (that part does not depend on the hash function) and the hash is reported
as not recomputable here. Fault-injected both ways — reverting to the false
accusation fails, and exempting server rows from the *link* check also fails,
because that exemption would be a hole through which a row could be spliced in.

**Fixed in the callers too, not just the function.** `audit-verification-claims`
re-derived the hash with its own copy of the field list; the moment the scheme
changed, its "a re-linked forged log verifies" case failed against a log that was
correctly re-sealed. The fault was in the helper, not the product, so the helper
now calls `auditCanonical()` and cannot fall behind again.

The panels no longer say "N entries verified". They say how many were recomputed,
how many are sealed by the shared source, and how many predate the wider seal.
No server-side audit verifier exists at all — the shared source stores client
seals without checking them — so the browser is the only place this runs, and it
now says so accurately.

## v6.11.68 — the production API trusted a page on the visitor's own machine

`sameOriginHost()` granted CORS when the *Origin* was local, without checking
whether the request had been **addressed** to a local host. So
`care-link-dims-dev-three.vercel.app` answered a page served from
`http://localhost:8000` with `Access-Control-Allow-Origin: http://localhost:8000`
and `Allow-Credentials: true` — anything already listening on the visitor's own
machine could read the signed-in API with the session cookie attached.

This was written up in `docs/audit/HOSTED-CORS-LOCAL-ORIGIN.md` and deliberately
left open, on the reasoning that the same allow-list is what the Android client
depends on and no device is reachable from here. **That reasoning did not hold,
and measuring showed why:** `capacitor.config.ts` sets `server.url` to the hosted
HTTPS URL, so the shipped app loads *from* that origin and its Origin equals its
Host — matched by the exact-host comparison at the end of the function, never by
the local branch. The local branch only ever served the emulator (`10.0.2.2`) and
a local development run, and both of those are requests genuinely received on a
local host.

Fixed by requiring both halves, with the port stripped from `Host`:

```js
const requestHost = String(hostHeader || '').toLowerCase().replace(/:\d+$/, '');
if (hostname && LOCAL_APP_HOSTS.includes(hostname) && LOCAL_APP_HOSTS.includes(requestHost)) return true;
```

Measured through the real handler after the change: production page, emulator and
local development run still granted; a local page calling the deployed host
refused; `https://evil.example` and lookalike suffixes still refused; the
`capacitor:` scheme unchanged.

Two suites had to be corrected, and one of them matters. `hosted-origin-policy.mjs`
was **asserting the defect**: its "allowed" cases sent `Host` as the production
domain and required `http://localhost:8000` to be granted. Those cases now send a
local host, so the contract they were protecting — a development origin is
accepted — is preserved rather than abandoned. And `v6145` carried a tripwire
written to fail on exactly this day, with instructions in the assertion name to
delete it and update this document when it fired. It fired; both were done.

Fault-injected: reverting to the origin-only rule fails; refusing every local
origin fails; granting everything fails.

## v6.11.67 — a page nobody could sign in from
Production serves `/public/carelink-v6.html`. `vercel.json` rewrites `/api/(.*)`
and nothing under `/public/`, so from that page a relative `api/auth/login`
requests `/public/api/auth/login`, which does not exist — **a person opening the
deployed site could not sign in.**

The rule that compensated (`'../' + s` at `/public/` depth) existed before
`951da68` and was dropped when that commit made `api/` paths absolute for the
native desktop client. An absolute path has no depth to lose; a relative one does.

It went unnoticed for a release because **a red suite cannot report a second
defect**: five suites were failing for the transport change, and this was the
sixth, invisible until the other five were fixed and the chain could run further.

Restored and gated on the absence of an absolute candidate, so the desktop client
and a loopback server are untouched. Fault-injected both ways: removing the depth
rule fails, and routing a loopback host to the hosted backend fails.

### The county password reset, reported as a refusal it never made

`countySetPassword` became `async` in 6.11.62 so it could read the service's
reply. `v60.js` still called it through a synchronous evaluator, so the check was
handed a Promise, `{}.ok` read as `undefined`, and the suite reported that a
County Administrator's password reset had been refused. Nothing had been refused:
the reset had succeeded and the local account really did hold the new password.

The `localOnly` branch - the one that matters most to the officer holding the
sheet - had **no behavioural test at all**. Its only coverage was regular
expressions over `hub6.js`. I proved that by changing the stage that branch
returns from `'completed'` to `'overwritten_awaiting_county'` and watching every
source-text check keep passing; a source-text match cannot fail when the branch
is chosen wrongly. `county-reset-local-only.mjs` now drives both transports (the
service answers without issuing a credential, and the service cannot be reached),
asserts the stage stays truthful, and asserts the refusal for an unauthorised
actor is **not** dressed up as an unconfirmed device change. Fault-injected: the
wrong stage and the blanket `localOnly` both fail it.

The stage question is not cosmetic. The local change and its audit line have both
happened by the time the service is called, so reporting `overwritten_awaiting_county`
would tell the officer a step they completed is still outstanding, and leave the
ceremony permanently unclosable. `localOnly` is what says the service did not
confirm.

## v6.11.58 — a guard that only existed in the browser

`forms.js` refuses to edit a submitted form and prints the remedy: record an
amendment, or await its return for correction. That message was on the screen and
the server did not implement it. `formAuthorityRefusal` had four branches —
attesting, re-opening, deleting, new or draft entry — and `submitted` matched
none, so it fell off the end as allowed.

Measured against the handler: a caregiver changed a submitted form's recorded
weight from 40 kg to 99 kg. No refusal, no audit line, while the form awaited an
attestation checked against the paper original.

Content is now frozen on `submitted`, `verified`, `approved` and `completed`,
checked before any identity branch — it is a statement about the payload, not
about who sent it. Decisions (verify, return, amend, supersede) still pass; a
draft is untouched; returning a form reopens it for correction.

Two things came out of writing the check rather than out of the fix itself. An
authorised officer could attest and alter in the same patch, so a form read as
verified against figures nobody had checked — my first placement sat after the
attestation branch and left that open. And the guard is a catch-all rather than a
list of known content fields, because a list is a hole the next added field walks
through.

`v6/test/form-content-freeze.mjs`, 17 checks. Removing the freeze fails 8;
keeping only named content fields lets a novel field pass and fails 1.

## v6.11.57 — a rule the file claimed and never applied

`delegation.js` has said since its rewrite that a handover window runs inside
the absent person's own approved leave. Nothing enforced it: the module never
read `leaveRequests`, and every occurrence of "leave" was in a refusal message.
A sixty-day handover could be recorded for somebody who had applied for
nothing — and the same header calls a delegation the only thing that widens
patient visibility beyond a person's own role, so its window is an
authorization boundary.

`create()` now merges the absent person's approved leave, reached through
`employees[].userId`, and refuses unless one merged range contains the window.
Contiguous approved blocks merge; a real gap does not bridge; pending leave is
not leave.

Two fixtures were themselves the defect. `delegation-window.mjs` never called
`create()`, and `leave-delegation.js` called it for a caregiver with an
employee record and no leave at all, asserting that it worked. Both corrected;
the window suite gained 22 checks. Mutation-tested: rule removed → 9 fail,
containment weakened → 4, gaps bridged → 1, pending accepted → 1.

The version number also stopped moving: four behaviour changes were merged
while every file still said 6.11.56.

## v6.11.63 — a capability is not a scope

*This release was first written as v6.11.57, then 6.11.58, 6.11.59, 6.11.60, 6.11.61, and is now 6.11.67.
Each time, another branch independently used the number I had just taken - for
the handover-leave fix, then for the forms guard. Two different builds answering
to one version is the exact defect v6.11.56 was released to repair, so the number
moves rather than the claim. The lesson is that a version is only reserved once it
is pushed: numbering on an unpushed branch is a guess about what everyone else is
doing.*

Issue #173 was fixed in two halves. The first — a session is not an authority —
shipped in v6.11.55. This release is the second, and it is the one that mattered.

`patient.list` means *may open the register*. It does not mean *may open every
patient in the register*. A reader whose role scope is one county holds that
capability legitimately and could still list every document in the installation,
including the `patient` column, and download any of them by id.

`v6/server.py` now carries `patient_in_scope()`, its own copy of the client's
`RBAC.patientVisible()` in the same order, because the two must not disagree:
county, areas, assigned, global, and `shared` — the last checked *before*
geography, since an international seat is legitimately global while having no
claim to the register.

Three cases decide a document. No patient named: an administrative document,
capability alone. Patient in the register: that patient's scope, and only that,
so the uploader gains nothing. Patient not in the register: the uploader alone,
because a mistyped id must not bury a document permanently — *a gate that refuses
the legitimate user is not a fix.*

A refused download answers 404, not 403, so the refusal cannot confirm a patient
exists. A delegation widens only its own areas, only inside its window, only for
the `patients.view` duty. A download writes `file.read` to the audit chain before
the body is sent; a refused one writes nothing.

`v6147` — 51 checks, six role shapes, both directions. Permitting everybody fails
ten; refusing everybody fails twelve; gating the list without the download fails
four; removing the audit fails two.
## v6.11.56 — two different builds had shipped as v6.11.55

`/api/health` answered `6.11.55` before and after the account-approval and
budget-commitment fixes, so the one figure a tester reads to know what they are
holding could not tell the two builds apart. `rev 537` does not distinguish them
either: it is the data revision, and the register did not change. That is exactly
why the patch number has to move.

**This record was missed by that bump.** It still said 6.11.55 while fourteen
other files said 6.11.56, so `tools/audit-version.cjs` failed 1 of 23 checks on
`main` — the version audit, whose whole job is to catch exactly this, caught it
and nothing acted on the result. Two more figures in the table above were stale by
the same neglect: the artefact was still named `v5.0`, and the test-suite count
said 116 against a measured 288. Corrected here, with the counts taken from the
tree rather than assumed.

## v6.11.53+ — the address bar kept a version nobody was reading

Reported as a screenshot: the console header said **v6.11.53** while the address
bar said `?v=6.11.22`. The obvious reading is a bad deployment. It was not. The
deployment was correct; the link was stale, and nothing in the application had
ever read `?v=` or written it, so a bookmarked or forwarded link kept the
version it was captured with forever, across every redeploy.

Two sources of truth, one of them frozen. The redirect stubs
(`public/index.html`, `index.html`, `vite.config.ts`) were already on the current
version and `APP.version` was the single source of truth, which is exactly why
nothing looked broken from the inside.

`alignVersionParam()` now runs as the **first statement of `boot()`**, before
`CANONICAL_HOST.enforce()` and before any data is loaded:

```
? v=6.11.22                     -> ?v=6.11.53
? v=6.11.22&tab=patients        -> ?v=6.11.53&tab=patients
? tab=x&v=6.9.4                 -> ?tab=x&v=6.11.53
? v=0.0.1#/home                  -> ?v=6.11.53#/home
? v=6.11.53  /  ?tab=patients   -- untouched
file://                          -- untouched
```

It uses `history.replaceState`, so the repair does not add a history entry and
Back still goes where the person expects. Position is preserved by splitting the
query by hand rather than through `URLSearchParams`; argument order is part of a
link's shape and rebuilding it is not free.

### Two traps this cost, both worth recording

**`URLSearchParams` does not exist in the `v6/test/dom.js` sandbox.** The first
implementation used it inside a `try/catch`, which turned a missing global into a
silent no-op that looked exactly like a passing version check. A `try/catch`
around a missing global cannot be distinguished from correctness by its result.

**A suite that calls a function directly does not prove it is wired in.**
Deleting `alignVersionParam()` from `boot()` left the suite at 22/22 green.
The suite now asserts the call site from source *and* drives `boot()` end to end.

### Fault injection

```
URLSearchParams reintroduced     FAIL  7 checks
call removed from boot()         FAIL  2 checks
restored                         ok    24 checks passed
```

`v6/test/address-bar-version.mjs` is registered in `test:all`.

## v6.11.55 — the panel a tester actually reads

A document in `docs/` can go stale quietly. The **Open Work tab inside the
development console** is what a person testing the deployment actually reads, so
it has to be right. It had two defects.

### 1. Arithmetic a reader can see is wrong

```
tab label     Open Work (4)
rows shown    11  (4 decisions + 1 active + 3 partial + 3 ceilings)
```

`count()` counted only the decision questions. A number a reader can see is wrong
is a number that teaches them to distrust the rest of the panel. The label now
counts every row shown; the decision count remains available as `openCount()`.

### 2. Not false, only incomplete — which is worse

The C3 ceiling read:

> *"Blocked on a supplier; legacy file routes lack per-document authority and scanning."*

Every word true, and a tester reasonably reads it as **the documents feature is
exposed**. What is deployed refuses every document route with a `503` and always
has. Both facts now appear, each naming its own server, and a check requires the
panel to keep the distinction — so neither the exposure nor the reassurance can
be dropped silently.

### Fault injection

```
count reverted   FAIL  label says 4, panel shows 11
C3 reverted      FAIL  the legacy exposure has been dropped from the panel
restored         ok    12 checks passed
```

`v6142` is registered in `test:all`.

## v6.11.54 — a closing condition nobody checked

Issue **#173** names its own closing condition: *"Verification that the hosted
`api/index.js` never grows a `/api/files` route until storage authorization,
scanning and access audit exist."*

Nothing verified it. A closing condition nobody checks is a hope.

### Writing the check corrected three of my own errors

| I assumed | What the run showed |
|---|---|
| the hosted API has no document route | it **has** one — and it **fails closed** with `503 document_storage_unavailable` and a sentence saying why |
| a match for `server.py` meant the handler reaches the legacy server | it matched a **comment describing** that legacy server, not a reach |
| my single-document regex worked | it matched nothing, so it **could not have failed** — a regex that cannot fire |

The first was the important one. The claim that matters was never *"no route"*, it
was ***"no route can serve a document"*** — which is true, stronger, and not what
I set out to assert.

### What the suite does now

It **drives the real exported handler** with real requests rather than reading it:

| Request | Expected |
|---|---|
| `GET /api/files` | 503, `document_storage_unavailable`, no `patient` column, no listing |
| `GET /api/files/<id>` | same gate, no `sha`/`mime`/`bytes` metadata |
| `POST /api/files` | 503, does not claim success |
| `GET /api/state` | **not** the document refusal — positive control, so the 503s prove something about documents rather than about everything |

Plus: the guard precedes the data routes (a guard after an answering handler never
runs); it returns rather than falling through; it covers `files`, `files/<id>` and
nested paths; and the legacy server still exists, so #173 is still **tracked, not
silently deleted**.

### Fault injection

```
guard disabled   FAIL  the hosted handler routes document requests to a guard
                 ... 9 failures total, including the driven requests
guard restored   ok   24 checks passed
```

### What is still open in #173

The **legacy** `/api/files` in `v6/server.py` still has no document-level
authorization. It is not the deployed API, and closing it needs storage
authorization, malware scanning and an access audit — item 3 in
`PENDING-AND-OPEN-ITEMS.md`, blocked on a supplier decision. This release proves
the exposure **cannot reach production**; it does not fix the exposure.

## v6.11.53 — eleven documents, not two

The last open item of A4 was **cross-release differencing**, and it was open for
the reason this audit keeps rediscovering: it had been asserted for **two report
families out of eleven** — the condition register and the donor report — and those
two were asserted because they were the two somebody had thought about.

The attack needs no bug. Print the same document for the whole register, then for
a single ministry area:

```
wide release   area counts withheld, programme total withheld   (correct)
narrow release the same, for one area                          (correct)
the pair       narrow − wide = the withheld cell               (disclosed)
```

`v6139` now **enumerates the report catalogue** instead of naming two types:

| Check | What it asks |
|---|---|
| catalogue is enumerable | ≥ 9 report types found, so this is not a sample |
| issued in both scopes | every type renders wide **and** narrow |
| no silent narrow release | a type that banded in the wide release must not publish in the narrow one without a word |
| pair arithmetic | no narrow release publishes counts beside a wide release with no suppression at all |

### Fault injection — both directions

```
note suppressed      FAIL  the expenditure band carries its reason where it is printed
                     FAIL  the quality band carries its reason where it is printed
                     FAIL  the donor band carries its reason where it is printed
band removed         FAIL  eleven document checks, each naming the figures that escaped
                     (e.g. "1 in \"Visits recorded\" | 4 in \"Village-based Withheld\"")
band + note present  ok    89 checks passed
```

### What this does not do

It catches the pair **the software generates**. It cannot stop a reader holding two
documents the software never compared. That limitation is stated in the test, in
`docs/audit/A4-SMALL-COUNT-DISCLOSURE.md`, and — since v6.11.52 — in every
document that withholds anything. That is disclosure of the risk, not a defence
against it.

## v6.11.52 — the document tells you what the band cannot do

A band protects the people it describes. **It does not make two releases
unlinkable.** An earlier or later document — one issued for a narrower period, a
single ministry area, or a subset of the register — can still recover a withheld
figure by subtraction.

That was true, it was written in the audit paper, and it was written **nowhere a
reader would ever see it**. Every document that withholds something now carries
the statement: a cell reading “Fewer than 5” is *withheld, not zero*, and
comparing two releases can still recover it. A document that withholds nothing
carries no note, so the sentence cannot become furniture people learn to skip.

### It took three attempts, and one was the old mistake

```
attempt 1   note in reportShell()      never fired: the shell is handed an
                                       UNBANDED body
attempt 2   trigger on /withheld/i     matched the note's own text, so every
                                       document qualified - self-triggering
attempt 3   withDifferencingNote()     added at the same layer as the banding,
                                       where the band is known to have happened
```

Attempt 1 is the **third** time in this audit that a rule was placed one layer
away from the data it was meant to read.

### The suite that noticed

`v6139` failed with:

```
FAIL  the banding call site is where this suite expects it
      — views_ops.js has changed shape; update the injection rather than deleting it
```

That check exists to stop the injection from silently becoming a no-op. The
anchor was updated rather than deleted, and the injection now **keeps the note
and removes only the band**, so its failure still means what it says.

```
64 checks passed
ok  removing the document banding makes the detector fail
      (the injected run failed 5 checks, in a captured child process)
```

`v6125` 22 · `v6126` 22 · `views` render · `lint` 21/21 · `smoke` 25/26.

## v6.11.51 — a trend line is a table with a shape

The last openly unclosed item in the small-count audit.

Grouped bars and their table were banded two releases ago; a **line series** was
not. A line chart publishes its numbers in **four** places:

| Where | Read by |
|---|---|
| the marker tooltip | a mouse |
| the value label above the marker | everyone |
| the accessible summary — also the caption when none is given | **a screen reader** |
| the table beneath the chart | anyone who asks for it |

Banding one and leaving the rest is the same defect this sequence keeps finding:
gating one of two blocks that draw the same records.

All four are banded for a count below five. The positive control checks that a
publishable figure in the same series still prints, so the rule cannot degenerate
into withholding everything, and a formatted money series is untouched.

### Fault injection

```
band switched off   FAIL  a line chart bands a count below five in its tooltip
                    FAIL  it bands the value label as well as the tooltip
                    FAIL  it does not spell the small count out anywhere a reader can find it
band restored       ok    49 checks passed
```

### What remains open, honestly

- **Cross-release differencing** is asserted for the condition register and the
  donor reports (`v6125`, `v6126`), not for every document.
- **Suppression is not confidentiality.** Two overlapping documents can still
  reveal a small count to a reader who does the arithmetic. No amount of banding
  inside one document prevents that, and [the A4 audit](../audit/A4-SMALL-COUNT-DISCLOSURE.md)
  says so in as many words.

## v6.11.50 — a red gate that had been red for a year

The full suite came back with **one** failure, and it was not from this work:
`v6126-donor-page-level-differencing` had been failing since before the A4 audit
began. Chasing it produced three findings, none of them the expected one.

### 1. The red was not the register total — it was a shilling figure

The assertion looked for a bare `\b42\b`. The failure it was firing on was:

```
Paid and reconciled KES 42,186
```

A word boundary matches the leading digits of a money amount. The test had been
failing on a **cost**, which is the same class of defect as banding a cost — in
the opposite direction. It now strips currency and thousands separators before
reading a number as a count of people.

### 2. The assertion named one row

`Care plans on file 42` was the row that happened to equal the register total.
A standalone measure equal to the total hands that total back beside the
**withheld** programme total — exactly the differencing the document exists to
prevent. Now:

- every standalone measure passes the register total to `donorStandalone()`;
- a figure equal to it is withheld **with its reason**;
- the assertion asks the question of **every row**, not the row somebody noticed.

### 3. A constant that outlived its fixture

The check was written when the register held 42 patients, and the number stayed
in the assertion after the fixture changed — so it meant something different the
moment any unrelated 42 appeared anywhere in the document.

### Fault injection

```
guard removed   FAIL  the register total (42) appears as a count in the printable donor report
                FAIL  measure(s) printing the total: All visits in the register Care plans on file 42
guard present   ok    22 checks passed
```

`v6121` 39 · `v6122` 17 · `v6139` 44 · `v6133` 59 · `views` render · `lint` 21/21.

## v6.11.49 — the assistant is a surface

An account can ask the assistant a question and read the answer, so the assistant
is a surface like any other — and no sweep in this sequence had asked it anything.

It is asked now: **4 accounts × 7 prompts = 21 answers**, and every answer is
compared against the set the asker can open.

### The probe that could not run

The first version called **`AIX.answer`** — a function that does not exist. Every
call threw, nothing was compared, and the result read *clean*.

That is the fourth time in this sequence a detector has been unable to run, or
unable to fire, and reported exactly what a detector reports when it finds
nothing. So this one asserts **the number of answers it actually received**
before it says anything about their contents, and fails if that number collapses.

Fault injection: planting a patient name in every answer fails the check for the
account that cannot open that patient.

### Also swept, also clean

Two surface classes nobody had touched:

| Class | Driven | Result |
|---|---|---|
| export & print actions (45) | `download`, print-window and modal channels captured, 4 accounts | no name or code |
| notification / mail / message views | 5 accounts that can open no clinical record | no name or code |

### Totals

`v6140` **11** · `v6139` 44 · `v6138` 90 · `v6137` 73 · `v6133` 59 · `bundle-boot` 64 ·
`views` all render · `lint` 21/21 · `suite-registration` 12/12.

## v6.11.48 — documents were never asked

Every identity sweep in this sequence rendered **views**. Printed documents are
built by a different function, so nobody had ever asked them which patients they
name. Two answered badly.

| # | Document | Printed | To whom |
|---|---|---|---|
| 41 | `home_visits` — *Visit log (up to 70 records)* | code · **name** · village · weight · free-text notes · who visited | every account holding `visit.view`, including accounts that can open no clinical record — **36 rows, 36 patients** |
| 41b | `quality` — *Findings* | a CareLink **code on every finding** | the same accounts: one code per patient in the register, a code at a time |

The second is the enumeration list these releases have been closing everywhere
else, arriving one release later through a function nobody had questioned.

### The fix, and both directions

Both are gated at the source on the same predicate the screens use.
A withheld row says *Not named to this account*; it does not go blank.

| | `finance.kisumu` | `president` | `kisumu.admin` |
|---|---|---|---|
| `home_visits` names shown | 0 (10 withheld) | 0 (12 withheld) | **10 (0 withheld)** |

### The detector is now permanent

`v6139` asks **every one of the 11 printable documents** for **all 93 accounts**
which patient names and which CareLink codes it prints, and compares them with
the set the account can actually open.

Fault injection, both for the right accounts:

```
un-gating the visit log    FAIL  president/home_visits codes=11 names=11 | coord.nyalenda/home_visits ...
un-gating the quality codes FAIL president/quality codes=13 names=0 | ...
```

### Totals

`v6139` **44** · `v6140` 9 · `v6138` 90 · `v6137` 73 · `v6133` 59 · `bundle-boot` 64 ·
`views` all render · `lint` 21/21 · `suite-registration` 12/12.

A4 running total: **41 disclosures closed, 1 claim withdrawn.**

## v6.11.47 — money is not a person, in every row

The small-count rule was too eager in exactly the way these releases have been
closing leaks from the other direction.

The expenditure document prints one line per category:

```
Outpatient expenses | KES 420,000 | KES 0 | KES 18,687 | KES 4,998 | KES 401,313 | 4% | 3 transactions
```

The exclusion list looked for `transactions`, `receipts`, `payments`, `fares` —
so the row was excluded, until the wider person vocabulary consulted for the
same row found the word **outpatients** in the category name and banded the
transaction count sitting beside a shilling figure.

> A row carrying money is a money row, whatever else is in it.

The rule now leaves every cell alone in any row containing a currency figure or a
percentage. **Both the rule and the test scanner were corrected together**,
because a detector that disagrees with the rule it is testing reports on itself.

A banded expense line tells a finance officer their own accounts are unavailable,
and the number it hides is not a person. That is the same severity as a leak.

### Totals

`v6139` 43 · `v6140` 9 · `v6138` 90 · `v6137` 73 · `v6133` 59 · `bundle-boot` 64 ·
`views` all render · `lint` 21/21 · `suite-registration` 12/12.

## v6.11.46 — two suites, and what they are for

The two detectors written in the last two releases are now part of the standard
run rather than afternoon experiments.

### `v6139` — small counts, 44 checks

Asks the A4 question of **every printable document** with exactly three patients
in scope, and asserts the **exception** as well as the rule:

> A register that names all three of them bands **none** of them. A named row is
> already identified by its name; banding the number beside the names protects
> nobody and just looks broken.

That exception is asserted so a later reader does not "fix" it.

### `v6140` — every authority drives every action

| | |
|---|---|
| accounts driven | **61** (every authority that can open only part of the register) |
| actions | 614 |
| probe ids per action | 3 |
| channels read | modal **title**, **subtitle**, **body**, `toast` |
| runtime | ~15 minutes, the slowest suite in the repository |

This is the only suite here that would have found Leaks 39 and 40.

**Coverage is asserted before the verdict**: 61 of 61 accounts must return a
result, and the sweep must have opened modals. A run that tested nothing cannot
report a clean estate.

### Registered, because an unrun suite counts for nothing

Both are in `test:all` and `suite-registration` passes 12/12. As that suite says:
*a suite nothing runs is worse than no suite — it counts for nothing, it rots
against code nobody is checking, and when it is finally run it reports failures
that have been true for releases.*

### A control that was wrong, recorded rather than replaced

The authority suite's first full run passed its sweep — **61 accounts, zero
offenders** — and failed its own control. The control asserted that its fixture
group could open records; the group it picked was an authority that can open
none. The control now asks its own question of the whole register, and the
failure is written into the release note because a control that was silently
corrected teaches nobody anything.

### Totals

`v6139` **44** · `v6140` **9** · `v6138` 90 · `v6137` 73 · `v6133` 59 ·
`bundle-boot` 64 · `views` all render · `lint` 21/21 · `suite-registration` 12/12.

## v6.11.45 — the audit read one channel

Every modal audit in this sequence inspected `modal.body` and nothing else.

| Surface | Where the name was | Where the audit was looking |
|---|---|---|
| `PAT_DISCHARGE.openModal` (`open-discharge-summary`, `pdca-sheet-mode`) | **title**: name · code · county · village · days in programme | body — already scoped, already saying *"Clinical report unavailable in this account scope"* |
| `edit-consent` | body: name · code · **entire consent history** — who withdrew what, when, why | the action was ungated, but the audit never reached it because it only read bodies of actions that opened for its probes |

A refusal is not a suppression if its heading identifies the person being refused.

### The fix is in the detector, not only the surfaces

The audit now reads **title · subtitle · body** as one string. Within the same
run it found the second leak. Both surfaces are gated twice:

| # | Surface | Gates |
|---|---|---|
| 39 | `PAT_DISCHARGE.openModal` | identity predicate + `AUDIT.deny`; exports were already scoped through `CARE_REVIEW.data()` |
| 40 | `edit-consent` | `media.consent.manage` **and** identity predicate |

Fault injections, for the right accounts:

```
removing the discharge gate   FAIL  ... open-discharge-summary:1 pdca-sheet-mode:1
removing both consent gates   FAIL  ... edit-consent:1
removing only the consent identity gate   PASSED - the capability gate still holds
```

That last line is recorded rather than hidden: the refusal is a conjunction, and
an injection that removes one half of it proves only that the other half works.

### The sweep that found them

Every account with a partial authority — **61 of them** — driven through all 614
actions with three probes each, reading modal title, subtitle, body and toast
text, each account in its own process so one heap limit costs one account instead
of the run.

**Result: 2 offending actions, both now closed. Zero.**

That is the first sweep in this sequence to finish with nothing left for the next
release to find.

### Totals

`v6138` **90 checks** · `v6139` 42 · `v6137` 73 · `v6133` 59 · `bundle-boot` 64 ·
`views` all render · `lint` 21/21.

A4 running total: **40 disclosures closed, 1 claim withdrawn.**

## v6.11.44 — a rule applied by argument is a rule applied where somebody remembered

Audit item **A4: small-count and differencing disclosure**, in its own words.

The rule existed in this codebase before this release. It lived in one report,
per row, applied by hand — and beside it, on the same pages, the same counts were
printed in full:

| Document | Printed | Already banded nearby |
|---|---|---|
| `patient_figures` | *Opening active caseload (start of period) = 3*, *Partial calculation = 3*, *System active count = 3* | its own ministry-area cells: *Fewer than 5* |
| `weekly_indicators` | *Village-based 4*, *Slum-based 3* | the same areas one line above |
| `home_visits` | *Caregiver, Nyalenda 4 · Ahero 3 · Ombeyi 2 · Manyatta 1* | — |
| `hospital_ops` | *Service completed 1 · Returned 1 · Open 2* | — |

With three patients in scope, a bare count of one to four people appeared in
**six of the eleven printable documents**.

### Where the rule lives now

Two shared places, so it is applied where nobody remembered:

1. **`table()` in `ui.js`** — the builder every screen and document table uses:
   person-count cells band, and a total column is withheld when two or more
   count columns sit beside it (differencing).
2. **`bandSmallCountsInDoc()` in `views_ops.js`** — one pass over the finished
   report document, because the documents are hand-written `<table>`s.

A withheld figure is **a band that says what it is** — *Fewer than 5*, with the
reason on the cell or in the band — never a blank. A reader shown a blank
supplies their own explanation, and it is usually zero.

**Money is exempt by construction**, and that is asserted rather than assumed:
a 3 KES probe line still prints in `expenditure`. Banding a cost would be the
over-suppression defect these suites are equally required to catch.

### Three probe defects, recorded

All the same mistake in different clothes:

1. Scanning the document for the digit `3` found chart geometry, axis ticks and
   a five-digit hash. A count is a **cell whose row and column heads describe
   people**.
2. Reading the row's context from its **first cell**. Caseload and movement
   tables put an empty cell first and the label in the second, so `" | | 60 days
   | | 2 |"` read as a duration.
3. A detector whose vocabulary arrived in the sandbox **escaped twice**, so
   `\b` became a literal backslash-b. It matched nothing, could not fire, and
   certified the fix it was written to test. The scan now runs in the parent
   process on plain strings and **prints its own positive control** before it is
   trusted.

### Leak 38 — the list was scoped, the action behind it was not

`PLAN6.add` checked whether the account may schedule visits and never asked which
patient. Any id in the register was accepted and confirmed with the patient's
code, so an account could enumerate the register one code at a time and could put
a patient from another ministry area on its own plan. The suggestion list was
correctly scoped; the action behind it was not.

```
coord.nyalenda  plan-add p003 (Ahero)  ->  "LOM-AHE-1003 is on your plan"
                after v6.11.44         ->  "That patient is outside the area you are responsible for."
```

### Fault injection

Switching the document rule off fails **6 checks in a captured child process**,
reported as a count so that a passing run never prints the word FAIL anywhere.

### Totals

`v6139` **42 checks** (new) · `v6138` 90 · `v6137` 73 · `v6133` 59 · `bundle-boot`
64 · `views` all render · `lint` 21/21.

A4 running total: **38 disclosures closed, 1 claim withdrawn** after its own
fault injection passed.

## v6.11.43 — an account is not a role

The render detector exists to stop this sequence reporting on a sample of the
estate. It was still reporting on a sample — of the **people**.

It logged in one account per `roleId` and skipped the rest, on the theory that a
role is an authority:

| | value |
|---|---|
| usernames in the demonstration register | 93 |
| distinct `roleId`s | 36 |
| distinct **authorities** (scope + openable records) | **65** |

Seven area coordinators share `roleId: coordinator` and see different villages.
The first one rendered; the other six, and their villages, were never drawn.

### The key is now the authority

```
roleId | sorted(areaIds) | countyId | sorted(ids of openable patients)
```

| | before | after |
|---|---|---|
| accounts rendered | 36 | **71** |
| renders | 2,880 | **5,751** |
| leaks | 0 | **0** |

The estate is still clean at almost twice the width — which is the only sentence
worth writing in a release note about a detector.

### Both floors asserted, and both injections fail

`rendered >= 5000` and `seenRoles.size >= 68`. Putting the old per-role key back:

```
FAIL  the sweep really rendered the estate - renders=2916
FAIL  the sweep covers every authority, not one account per role - authorities=36
```

### The action sweep, asked the same question

Driven across every account with a partial authority — 56 of the 65 — all 614
registered actions were inspected for names, codes and free text the account
cannot open, through **both** output channels: the modal body *and* the `toast`
text. Result: **zero**. Recorded as a measured result, not a fix, because a clean
sweep is only evidence when the sweep is known to be able to fail.

Two probe defects were found and fixed inside that sweep before it could be
trusted, both of them repeats of mistakes already in this log:

1. Breaking out of the probe loop on the first `toast` — "not found" is the most
   common reply to a probe aimed at the wrong entity kind, so the patient-keyed
   actions were never reached. Every probe is now tried and the results unioned.
2. Not reassigning `AUTH.user` inside the loop, so all 80 "accounts" were one
   identity tested 80 times. The verdict was identical for every account, which
   is what a bug looks like when it is reported as a result.

`v6138` 90 checks · `v6137` 73 · `v6133` 59 · `smoke` 26 · `lint` 21/21.

## v6.11.42 — the audit could not see what it was not asked to open

Most of this release is about the audit rather than about what it found.

### The probe was a placeholder

The sweep that drives every registered action passed the same id to all of them.
Any action **keyed on a patient or a request id** therefore never opened its
modal — and that is the largest category of action in the registry. Each one
counted as clean. An audit that tests nothing reports nothing, and reports it
with the same confidence as an audit that tests everything.

Widening the probe to try a concern id, a patient id **and** a request id:

| | narrow probe (`cnp001` only) | widened |
|---|---|---|
| modals opened for the administrator | 80 | **89** |
| modals naming a patient it may open | 11 | **17** |
| offenders for `finance.kisumu` / `president` | 0 | **2** |

The two numbers are now asserted (`modals >= 85`, `namedOpenable >= 15`), so a
future narrowing of the probe fails the suite instead of silently passing it.
The positive control stays what it was: an entitled account is still **shown**
names, which is the only thing that proves the audit can see one.

### Leaks 36 and 37 — the button was gated, the action was not

Both surfaces printed the patient's name above clinical fields, and both sat
behind a button their own module already refused:

| # | Surface | Printed | Gate before |
|---|---|---|---|
| 36 | `HOSP_FOLLOWUP.openModal` (`open-hosp-followup`) | name, CareLink code, facility | none — `canOpen`/`canAck` role lists four methods away, never consulted |
| 37 | `CLINIC_APPT_UI.openModal` (`open-tca`) | name, request number | none — `canRecord` guarded the button only |

Each is now gated **twice** — on the capability that may record, and on the
identity predicate that may name — with `AUDIT.deny` and a refusal that says so
rather than an empty modal. "Access denied" with no reason is a dead end for a
clinician holding a legitimate request, so both refusals name the condition.

### Fault injection

Removing **either** gate alone leaves the other one holding: the refusal is a
conjunction and is stated as one. Removing **both** is the only injection that
makes the audit fail, and it fails for the right reason and the right accounts:

```
FAIL  no modal offers finance.kisumu a patient it cannot open - open-hosp-followup:1 open-tca:1
FAIL  no modal offers president     a patient it cannot open - open-hosp-followup:1 open-tca:1
```

Restored: 89 checks pass. The same injections were first tried one gate at a
time and **passed** — which is why the conjunction is documented here rather
than left to look like a test that cannot fail.

### Totals

`v6138` 89 checks · `v6137` 73 · `v6133` 59 · `bundle-boot` 64 · `views` all
render · `lint` 21/21. A4 suppression audit: 37 real disclosures closed, 1 claim
withdrawn after its own fault injection passed.

## v6.11.41 — a picker is a list of names

v6.11.40 found one modal by **noticing** it. This release stopped noticing and
**drove every registered action** — 614 of them — asking what each modal body
would print.

### Leaks 33–34 — five pickers, one helper

| Surface | What it offered `finance.kisumu` |
|---|---|
| `record-visit` / `new-form` / `new-careplan` → `patientOptions()` | 36 patients, `code · name` on every option |
| `new-request` | 36 patients by name, code and ministry area |
| `uc-add-open` | 36 patients |
| `new-publication` | 9 consenting patients |

`patientOptions()` fed **four** surfaces from one place — so fixing it fixed four
and removed the fifth version somebody would have written later. It now lists
only records the reader could open, and **states** how many were withheld:

> *"… 36 further records not named to this account"*

### The publication picker was defensible, and wrong anyway

It lists only patients whose **storytelling consent** is recorded. Consent is a
real basis for naming a person — but *consent to tell a story* is not permission
for a finance officer to read a clinical register. Every consenting patient on
that list was one the account could not open. Both conditions are now required.

### The positive control that had to be re-thought

An entitled account will **never** be an offender by definition, so
*"admin has offenders"* is a false control. The control asserts the audit can
**see** a name: that an entitled account is still *shown* patients it may open.

### Result

| Account | modal actions naming a patient it cannot open |
|---|---|
| `finance.kisumu` | **0** (was 5) |
| `president` | **0** (was 5) |
| `kisumu.admin` | 11 modals still name patients it may open |

`v6138` is now **80 checks**; reverting the shared helper fails it naming
`record-visit`, `new-form` and `new-careplan` for both accounts.

## v6.11.40 — a modal is a surface

Every sweep in this sequence renders **views**. A modal is not a view: it is
built by a click, so the router never encounters it and no render count will
ever include it.

### Leak 31 — the discharge-review modal

`ACTIONS['discharge-review']` listed every patient whose status recommends
discharge, with:

- the **name**
- the **CareLink code**
- days in the programme
- the **clinician's reason for the recommendation**

…to any account that may merely **list** those patients — and then offered a
button labelled **Review** for a record those accounts cannot open.

### Why no sweep had found it

The demonstration register contains **no patient in `discharge_recommended`
status**, so the modal had never rendered — not in 2,880 renders, not in any
earlier run. A surface that never renders cannot fail a sweep. The fixture had
to be built by hand.

### The gate

| Column | Entitled reader | Enumerating reader |
|---|---|---|
| name | shown | *"Not named to this account"* |
| reason | shown | *"Withheld with identity"* |
| Review button | offered | *"No access"* |

The suite drives the **click** and hooks `openModal`, so the assertion is on the
body the reader would see, not on the source. `v6138` is now **72 checks**;
reverting the column fails it for both accounts.

## v6.11.39 — gated once, or gated nowhere

v6.11.38 concluded that a free-text field must be **gated, not scanned**.
Applying that conclusion to the remaining free-text fields found two more.

### Leak 29 — the request reason

    {label:'Request', render:r => esc(r.reason.slice(0,58))}

A reason reads *"DEMO Patient 001 transport to JOOTRH, mother accompanying"* —
it identifies the patient and their care without containing a recorded name. The
request number does not identify anyone, so it stays; the reason does not.

### Leak 30 — one of two blocks, which is worse than none

A probe that planted a marker into **every** free-text field and asked which
views still printed it found the `attention` screen.

Two releases earlier, v6.11.36 gated the **clinical priority** block on that
screen. The **administrative follow-up** block, a few lines below it, prints the
same `concern.detail` field with the ministry area beside it — and was not gated.

> Gating one of two blocks that draw the same records is not a partial fix. It is
> worse than no fix, because it makes the screen look audited.

Both sites (`views_patients.js:400` and `:1139`) now ask the same question.

### The probe plants a marker, not a name

    DB.db.concerns.forEach(c => c.detail = "DEMO-ZZ " + c.detail)

A name is the one thing free text may not contain, so looking for a name is the
wrong instrument. The suite seeds the field with a marker and asserts which
accounts can read it.

`v6138` is now **55 checks**; reverting the gate fails it four times across two
accounts.

## v6.11.38 — free text cannot be scanned for what it contains

Every detector written so far matched **recorded identifiers**: this name, that
code, this telephone number.

### Leak 28 — a sentence is not a field

A caregiver note is free text a person wrote about another person:

> *"DEMO Patient 001 missed the ART refill again, spoke to her mother."*

It identifies the patient and describes her care, **without containing her
recorded name as a field**. A name-matching sweep is structurally incapable of
finding it — and the demo register writes generic notes, so the column looked
clean in every run, including the 2,880-render sweep.

A fixture note that names its own patient is what exposed it:

| Account | before | after |
|---|---|---|
| `finance.kisumu` | note body printed | *"Note on file / Withheld with identity"* |
| `president` | note body printed | *"Note on file / Withheld with identity"* |
| `kisumu.admin` | note body printed | note body printed |

### Not a blank cell

A blank cell in a notes column reads as **"no note"**, which is a different and
false statement. The cell says a note exists, dates it, and says why it is not
shown.

### The generalisable lesson

> A detector over recorded identifiers **cannot vouch for free text**. The
> assurance for a free-text field has to be a *gate*, not a scan.

Visit notes and concern details were checked the same way with fixture text that
named its patient — both were already gated. The note body was the gap.

`v6138` is now **46 checks**; reverting the gate fails it four times across the
two accounts.

## v6.11.37 — search answers the question an outsider is asking

Search exists to **confirm that a named person exists**. Type two characters and
the panel answers yes or no.

### Leak 27 — the gate asked scope, not authority

`repo.search()` filtered on:

    .filter(p => RBAC.patientVisible(user, p))

`patientVisible` asks *is this record inside the reader's scope*. It does not ask
*is this reader permitted to identify this person*. `finance.kisumu` and
`president` both hold `patient.list`, so:

| Search | Returned | Openable |
|---|---|---|
| `"DEMO"` as `finance.kisumu` | **5 names + 5 CareLink codes** | 0 |
| `"DEMO"` as `president` | **5 names + 5 CareLink codes** | 0 |

### Why `v6137` never caught it

`v6137-search-confirms-nothing-out-of-scope.js` was written for this exact
surface and passed **68 checks** against the defect. Every check asked whether a
search reached *outside the reader's list*. None asked whether the reader may be
shown a name at all. **The test was aimed at the wrong noun.**

It now asks the second question (`73` checks):

| Account | may list | may open | search "DEMO" confirms |
|---|---|---|---|
| `finance.kisumu` | 36 | 0 | **nothing** |
| `president` | 50 | 0 | **nothing** |
| `kisumu.admin` | 36 | 36 | its own records |

### Two gates, not one

The **repository** now filters to records the reader can open, and the **panel
that renders the result** asks again rather than trusting the payload — because
the reader sees the panel, not the query.

Injection (repo gate reverted to visibility-only): `finance.kisumu hits=5`,
`president hits=5`. Note that `v6138`'s render sweep does **not** catch this —
search returns a panel object, not view HTML — which is why the identity
assertion belongs in `v6137`.

## v6.11.36 — the sweep reported on its sample

Twenty-five views rendered as every role came back **zero leaks**, twice — and
the list of views had been **chosen by hand**. The router dispatches **80**.

| Sweep | Renders | Leaks found |
|---|---|---|
| 18 views (v6.11.32) | 684 | 5 |
| 25 views (v6.11.33–35) | 684 | 1 (Leak 22, only after adding `pmi` by hand) |
| **80 views — the full router** | **2,880** | **7, in four more places** |

### Leaks 23–26

| Surface | What it printed | Found in |
|---|---|---|
| `attention` | patient names on **four** separate blocks — clinical priority, administrative follow-up, overdue visits, reconciliation | `views_patients.js:1113` |
| `appointments` | patient name on every row | `views_ops.js:1101` |
| `calendar` | `Home visit due - LOM-NYA-1002` | `views_extra.js:49` |
| `liaison` / `pdca` | patient name and cycle, on two tables | `care_review_ui.js:411` |

The calendar one is the most telling: the function *already contained*

    const mine = p => repo.patient(user, p.id);

and never called it. The predicate was written and forgotten, four lines above
the loop that needed it.

None of these were new. They had survived every screen-by-screen audit because
**nobody had looked at those screens**.

### Guards

- The suite now renders the **full router** and asserts `rendered >= 2000`, so
  the sample cannot quietly shrink back to a clean-looking subset.
- Four fault injections, each naming the surface and the patient:
  `president/calendar 20 by code`, `president/attention 14`,
  `president/appointments 10`, `liaison.kisumu/pdca 2`.
- Mirror direction re-checked at full width: **168 surfaces still name patients
  for accounts entitled to them**; `finance.kisumu` and `president` name on
  zero.

`v6138` remains **41 checks** but now covers 2,880 renders instead of 684.

## v6.11.35 — the advisory named the patient it warns about

A retained discharge advisory is the most sensitive name on any screen. It does
not merely say a person exists — it says **a concern is recorded about them**.

### Leak 22 — the card that asked the wrong question

`DISCHARGE_HARDCOPY.watchlistSummaryCard(user)` gated on
`RBAC.has(user,'patient.list')` and then named every patient on it. Both
`finance.kisumu` and `president` hold that grant and can open **no** record, so
they were shown name and code of a patient carrying an advisory — while the
button to open that record was correctly withheld beside it.

The banner was worse: `watchlistBannerFor(res.matches)` was assembled from a
search result that had already been scoped, then printed the name **without
asking the identity question at all**, because the caller never passed the
reader. The signature is now `watchlistBannerFor(matches, user)` and the caller
in `pmi.js` passes `AUTH.user`.

### What is withheld, and what is not

| | Shown | Withheld |
|---|---|---|
| the flag | ✅ *"Prior advisory recorded"* | |
| the safety sentence | ✅ *"unverified … seek authorized review"* | |
| the identity | | ❌ name and code → *"A patient you cannot open"* |

A reader who cannot identify a patient may still need to know an advisory exists
before acting on that record. **Suppressing the flag would be a safety defect;
the name is what is withheld, and the card says so.**

### Why the 684-render sweep missed it

`pmi` — the returning-patient surface — was **not in the sweep's view list**.
The sweep reported zero while this card printed a name. The list now includes
`pmi`, `repeat` and `recognition`.

The fixture also taught a lesson: rendering `pmi` *seeds an advisory of its own*,
so the first version of the check asserted "exactly 2 flagged" and broke the
moment the sweep grew a view. The fixture now establishes its own state first.
**An order-dependent test is a test that will fail for the wrong reason later.**

`v6138` is now **41 checks**. Reverting the card's gate fails it with
`named=2` for both accounts.

## v6.11.34 — counting and naming are two different entitlements

The render sweep cannot see the assistant. An answer is generated prose, not a
view, so 684 clean renders can sit beside an assistant that answers:

> **visit plan** → `DEMO Patient 001 (Nyahera, 45d) -> DEMO Patient 002 …`

to an account that can open none of those records.

### Leak 21 — `patient.list` read as "may identify"

`AI.context()` set `canPatients = RBAC.has(user,'patient.list')`. That grant is
permission to **enumerate** — `finance.kisumu` and `president` hold it
legitimately for reconciliation, and can open zero records. Three places printed
a name through it:

| Site | Now gated on |
|---|---|
| `visit plan` → five priority stops | `canIdentify` |
| `highest risk` / concerns → clinical priority list | `canIdentify` |
| named-patient lookup | `canIdentify` |

`canIdentify` = `patient.list` **and** `patient.view.basic` — the question
`repo.patient()` asks.

### The over-suppression this fix first caused

The first attempt gated **both** names and counts on `canIdentify`. The finance
officer then lost 36 records from its own reconciliation figures and was told:

> *"Patient records are not within your authority, so I cannot summarise
> caseload, concerns or hospital activity for you."*

That is false, and it is the v6.11.30 defect repeated in a new place: **a count
is not an identity**, and a count withheld with the same excuse teaches the
reader the tool lies just as surely as a withheld name.

So the two entitlements are now separate:

| Account | `patients.total` | names in `visit plan` |
|---|---|---|
| `finance.kisumu` | **36** (25 active) | 0 — *"households not named to this account"* |
| `president` | **50** (34 active) | 0 |
| `kisumu.admin` | 36 (25 active) | **5** |

`v6138` is now **33 checks**, and both fault injections fail it:

| Injection | Result |
|---|---|
| names gated back on `patient.list` | `leaked=20` |
| counts gated on `canIdentify` | counts `{total:0,…}` and *"not within your authority"* |

## v6.11.33 — a code in a sentence is still an identifier

v6.11.32's sweep matched **patient names**, and reported zero leaks. It was
clean on a screen that was printing **25 CareLink codes** to an account that
could open none of those records.

### Leak 20 — identity in prose

The data-quality screen formats each finding as a sentence:

    LOM-NYA-1001 — Treatment adherence is not recorded

The identifier is interpolated into the string, so a detector matching names
cannot see it. Identity is not only the name: the code, the telephone number,
the CCC number and the national identifier each name a person to anyone holding
a list.

The sweep now asks the same question of **every identifier kind** the register
holds — `name=50 code=50 phone=50` — and the three come back clean across 684
renders.

### Two producers, one answer

| Producer | Was | Now |
|---|---|---|
| `insight6.scan()` | `${p.code}` in five rule texts | `label(p)` → `donorPatientLabel()` |
| `dq6_rules.scan()` | `${p.code}` in `emit()` | `donorPatientLabel()` |

`donorPatientLabel(user, patient)` returns the CareLink code where the reader
could open the record, and *"A record you cannot open"* where they could not. A
duplicate-identifier finding now reports the collision without printing the
shared CCC or national ID to a reader who cannot open either record.

### The count must not change

Withholding an identifier may change what is **printed**; it must never change
what is **found**.

| Account | Codes read | Findings (`DQ6` / `DQ_RULES`) |
|---|---|---|
| `kisumu.admin` | 40 | 57 / 39 |
| `finance.kisumu` | 0 (40 "cannot open" labels) | **57 / 39** |

The suite asserts that identity directly: *"withholding the identifier changes
nothing that is counted."*

`v6138` is now **28 checks**. Reverting the formatter fails it naming 25 codes
and the two surfaces; reverting the artefact fails it naming 36 and 50.

## v6.11.32 — the detector stopped naming screens

Every disclosure fixed before this release was found screen by screen, and each
fix was correct on its own screen. That is why the question changed. Instead of
asking *where else is a patient name printed*, the estate was rendered wholesale
and asked *which patients can this account actually open*: **18 views × every
role = 684 renders**, each compared against `repo.patient()`, the function that
decides whether a record may be opened at all.

### Leak 19 — one grant, five surfaces

`finance` is granted `patient.list` **without** `patient.view.basic`
(`v6/src/data.js:301`). That is coherent: a finance officer may enumerate the
register to reconcile money against people, and may not open a case. Five
surfaces read "this account is in the county" as "this account may identify":

| Surface | What the finance officer was shown |
|---|---|
| Patient register | name, CareLink code, **telephone**, village, household GPS, weight/height, caregiver, **72 "Open" buttons** to records that refuse them |
| Visits log | patient name, area, visit weight, visit notes, dead Open buttons |
| Requests | patient name on three separate tables |
| Clinic TCA panel | patient name with the Open button withheld beside it |
| Clinic reminders strip | patient name (the filter was `areaIds`, not authority) |

`president` shared the defect on two of the five (46 and 23 names). Neither
account could open a single record: `openable = 0` for both.

### The fix is one predicate, not five

`donorMayNamePatient()` (`v6/src/donor_gate.js`) already mirrored the four
checks inside `repo.patient()` in the same order. It is now applied to every
column that reads a patient out of the register — 11 call sites across
`views_patients.js`, `views_ops.js` and `clinic_appts_ui.js`.

Withheld cells read **"Not named to this account"**, never blank, and the
register states the position at page level: *"36 of 36 rows are listed without
identity — this account holds `patient.list` for reconciliation and counting,
but not `patient.view.basic` … A count of rows is not a count of people you may
identify."*

Contact detail and measurements are withheld **with** identity rather than
separately. A phone number, a village and a weight are identifying on their own
in a county of this size; withholding only the name while publishing the
telephone number would be a fix in name only.

### The detector, now a suite

`v6/test/v6138-identity-matches-what-the-account-can-open.js` — 18 checks.
It asserts the equivalence **in both directions**: every surface names exactly
the patients the account can open, no more **and no less**. Over-suppression is
recorded as a defect of the same severity, because a name withheld from someone
entitled to it teaches them the screen lies.

The requests page is asserted **exactly** (names printed == openable patients
referenced by the rows shown) rather than sampled, because it is paginated by
status rather than by page.

Six fault injections each fail the suite and name the surface and the patients:

| Injection | Result |
|---|---|
| Register identity column reverted | names `president/patients` 46, `finance.kisumu/patients` 32 |
| Shared predicate loosened to area membership | all five Leak 19 surfaces reappear |
| Requests identity column over-suppressed | `kisumu.admin expected 17 named 15` |
| Register blanked for an entitled account | 5 accounts flagged by the positive control |
| Why-banner removed | `finance.kisumu explains why at page level` fails |
| Clinic TCA panel tightened to `false` | correctly does **not** fail — tightening is not a leak; the over-suppression check was then extended to `requests` to cover that direction |

### Probe mistakes recorded in the suite, not repeated

1. `contentFor(view)` with no user throws on `roleId`. The signature is
   `contentFor(view, params, user)`.
2. `try/catch{continue}` hid the fact that every `home` render was throwing.
3. `DB.db.users` keys people by `username`, not `id` — sweeping `id` produced
   **zero roles** and a perfectly clean, perfectly empty result.

## v6.11.31 — one account, two financial surfaces, two different answers

Leak 18, found by turning the equivalence from v6.11.30 into a sweep: for every
account, the names a financial surface shows must be exactly the patients that
account can open.

The finance officer's **reconciliation queue** printed patient names straight out
of the register. The cost ledger beside it withheld the same seven patients'
names. One account, two surfaces on the same home screen, disagreeing about what
that account is entitled to. A rule enforced on one screen and not on its
neighbour is not a rule; it is a habit.

The queue now says "Not named to this account" where the ledger says "Withheld",
and `kisumu.admin` — which may open those records — still sees the names. Both
directions are asserted for three surfaces across six accounts, because both
directions have now been wrong at least once each. Reverting that single column
fails the suite and names the three patients that reappeared.

The predicate lives in one place (`donorMayNamePatient`) instead of being
answered inline, which is how the two surfaces came to disagree in the first
place.

## v6.11.30 — a name may not appear where the record would be refused

The identity rule for the cost ledger had been written twice and wrong both
times, in opposite directions. Both errors were found by asserting the mirror
image of the leak, which no earlier pass had thought to do.

**Over-suppression.** The predicate asked `RBAC.can(user,'cost.ledger',…)`. A
read-only role is refused every capability outside a small read pattern, so the
auditor — which holds `patient.list` and can open every record — was shown 4,046
ledger lines with **no name against any of them**, while the country director saw
92. A name withheld from someone entitled to it is a defect of its own: it
teaches the reader that the screen is unreliable, and the next time it is right
they may not believe it.

**Then a real leak, in the fix.** Dropping to `patient.list` plus visibility let
the finance office name patients it cannot open. The finance office holds
`patient.list` and **not** `patient.view.basic`: it may enumerate the register and
may not open a record. `patientVisible` is true for it, so 52 names came back of
patients `repo.patient()` refuses outright.

The predicate now asks exactly what `repo.patient()` asks, in the same order —
`patient.list`, `patient.view.basic`, visibility, and a scoped capability check —
so a name cannot appear where the record would be refused. `v6133` asserts that
equivalence for every account holding the ledger: **names = records it can open,
no more and no less.** Loosening the predicate fails on `openable=0 named=52`.

Two of this suite's own assertions were wrong and are corrected in place with the
reason kept: it required a county finance reader to be named within its county,
which was an assumption, not the system's rule, and it passed by making the
ledger more permissive than opening the record.

## v6.11.29 — search must not confirm a person it will not show

Search is the surface where a system confirms someone exists without ever
showing them. A reader who types a name and gets a hit has learnt that this
person is in the register — a disclosure even when every field on the result is
withheld, and the exact kind that answers the question an outsider is asking:
"is she a patient here?"

`v6137` searches every patient name as every role: 36 roles, 21 of which
successfully confirm patients they hold, **none confirming a patient outside
their own list**. `repo.patientList` already gates on `patient.list` and
`patientVisible`, and `repo.search` filtered a second time; this holds both true.

Three things had to be corrected before that result meant anything.

**The probe read the wrong shape.** It called `repo.search` as though it returned
an array, took `.length` off an object and got `undefined` for every query, so the
estate looked clean because nothing was being measured.

**The first injection proved nothing.** Removing `search`'s own `patientVisible`
filter changed no result at all — because `patientList` underneath already
enforces it. That is defence in depth working, not a hole, but it means the
injection has to bypass the gate where the gate lives. Doing that fails the suite
**27 times**, naming the accounts and patients.

**The clean result needed a control.** A zero only means something if searches
succeed elsewhere, so the suite requires that most accounts holding patients do
get their own hits back, and prints both counts.

## v6.11.28 — a document may only name a patient its reader can open

`v6135` asks screens whether they publish a count to someone who could not have
computed it. `v6136` asks the companion question of the documents, which are
worse: a screen is read once by one person while signed in, whereas a document is
forwarded, printed, attached to a funding report and read years later by people
who were never in the room.

The rule is the same one. A document may only name a patient the reader could
open; anything else has taken that person's record out of the system and put it
in a file. 396 documents across 36 roles, 33 of them naming patients, **none
naming a patient its reader cannot open.** Reverting is not the way this one
proves itself, so the fault was injected instead: one patient added to the data
quality report, and the suite names the accounts and the patients.

Both directions matter here. Empty because every report is denied would be a
clean result that means the reports are broken for everyone, so the counts are
asserted and printed — a document count of zero fails.

The count sweep's surface list was widened in the same pass. The home screen is
the notice board — counts arrive there without anyone opening a report, which is
exactly why it belongs in a sweep like this — and the visit planner rank a
patient list. 324 renders now, still no leak. Proven load-bearing the same way as
the documents: a count injected into the home screen is caught, naming five
accounts and the figure 50.

This probe's first version reported a clean estate and was measuring nothing:
it asked for report types that do not exist (`patient`, `referrals`, `finance`)
and got an empty string from all 36 accounts. Two thresholds were also asserted
from memory rather than measurement — 100 patients where the demonstration
register holds 50 — and failed on a correct estate. Both are now facts about the
fixture, checked before they are relied on.

## v6.11.27 — a count of people is not a sum of money

The rule from v6.11.26 was applied by name: a list of aggregates, each checked.
That only ever covers surfaces somebody remembered to list. `v6135` does not need
the list. It asks every registered surface for every distinct role and reads what
comes back — is there a number next to the word "patients", and can this reader
enumerate patients at all? — 252 renders across 36 roles. A screen added next
month is covered the moment it renders.

**It immediately found leak 17.** The cost console told a stores clerk, and a
procurement officer, that **2,010 patients have a recorded cost**. Neither can
open a single patient record. The expenditure beside that figure is legitimately
theirs — a procurement officer is entitled to know what the programme spends —
but the number of people behind it is a fact about people, and no arithmetic on
the expenditure yields it.

The distinction the earlier passes had missed is that these are two different
kinds of number on one screen. So they are treated differently. Every money
figure stays exactly as it was. The count of patients, the patient-days, the
average per patient and the per-category patient columns are withheld from
accounts without `patient.list`, stated as "Withheld" with the reason, and the
cost-per-patient-day KPI says "Needs a count of patients" rather than printing a
rate divided by a hidden denominator. Accounts that can list patients see all of
it, unchanged — withholding from them would be a screen contradicting its own
data.

Verified: `procurement` and `clerk.stores.kisumu` get 5,572,226 and no count;
`finance.kisumu` gets the same money with 2,010 patients; `director` gets all of
it. Reverting the fix fails `v6135`, naming the account and the surface.

The detector's vocabulary was widened after the fix, and the whole estate swept
again with it: the nouns people wear in this product are not only "patients" —
beneficiaries, households, children, caregivers, guardians, individuals. 120
renders under the wider set, no further hits. "Cases" is deliberately excluded: a
case load is workload a clerk may legitimately see, and counting it here would
report a disclosure that is not one.

The detector had to be taught to see first. Its initial pattern counted
`de-001 patients active in the programme` as a figure and reported five leaks in
the indicator catalogue that did not exist. A count is a standalone number; an
identifier preceded by a letter, digit or hyphen is not. The suite now plants a
count and asserts the pattern catches it, plants an indicator id and asserts it
does not, and counts what it inspected — a detector that inspected nothing would
otherwise report a clean bill of health forever.

## v6.11.26 — the rule behind A4, written as a test instead of argued screen by screen

Every suppression decision in this audit was made one surface at a time: is this
table's floor low enough, does this pivot need a band, does this ledger need a
name. Each argument was sound and each was local, which is why nothing stopped
the next aggregate from publishing a figure its reader could not have reached.

The rule they were all groping for is shorter: **an aggregate may only be
published to a reader who could compute it themselves.** If you can list the
patients, a count of them tells you nothing you did not already have — suppress
it and the screen contradicts its own arithmetic. If you cannot list them, any
figure you did not have before is a disclosure, however small it looks.

`v6134` applies that rule to every aggregate surface and every account in the
register at once — 141 checks — so a new surface joins the audit by existing
rather than by someone remembering to argue about it. It found no new leak,
which is the point: the rule holds, and now something proves it each run.

It also pins the two cases settled in v6.11.25 as executable statements rather
than comments. The analytics pivot is sound because **no account gets a grid it
could not have built from its own list** — measured across all 60+ accounts, the
non-enumerators receive 0 rows and a 0 grand total, not a suppressed-looking
zero. The cost ledger needed a rule of its own because its audience genuinely
includes accounts that cannot enumerate; those keep the spend and lose the name.

### A test that failed on a schedule

`v6126` failed inside the full run and passed standalone, three times running.
The cause was not the code under test. It searched the whole printed donor
report for a bare `42` — the withheld programme total — and the report header
prints the generation time. Any run whose wall clock read **09:42** matched the
timestamp and went red. A gate that fails once an hour for no reason is worse
than no gate: people learn to re-run it, and the once when it means something
they re-run it too.

The fix is the one that should have been there: scrub the timestamps, then look
for the figure. Verified with the clock frozen at 09:42 — the raw text matches,
the scrubbed text does not — and with a negative control that a real `42` in the
report body is still caught, so the check cannot quietly become a tautology. Two
further raw uses in the same file were found and fixed with it.

Chasing it produced a false alarm worth recording. A probe without the suite's
fixture showed `Care plans on file 42` in the report and I briefly took it for a
real disclosure — the withheld total published as a plan count. Re-run with the
fixture, the value is 0. The comment in the file says what was measured, not
what was feared.

### The artefact had no disclosure test at all

Every A4 suite loads `v6/src/*`. The file a user downloads is the built bundle.
A fix can be in the sources, pass every unit suite, and be missing from the
artefact if a builder reads a stale copy or a module drops out of the
concatenation — and nothing would say so.

`bundle-boot.js` already booted the real artefact and checked the sync boundary
and the sign-in screen through it. It now also measures the withholding **inside
the booted bundle**: `procurement` must receive no real patient name while still
receiving the spend, `director` must still receive names, the withheld wording
and the CSV band must both be present. 64 checks, up from 54.

Proven load-bearing against the case that matters — a bundle current in every
other way and missing only the fix. Regenerating from the pre-fix `costing.js`
gives an artefact that reports version 6.11.26 and fails on the disclosure check
with `blockedReal: 27`: twenty-seven patients named to an account that cannot
open one of them, in a file that otherwise passes everything.

### The ledger's own account of what is left

The in-app ledger's `S1` entry was rewritten to match: the disclosure work behind
it is closed as far as code can close it, and what remains is the case
definition, which is a clinical-authority question and not a coding one. The
ledger still says plainly that without validated Kenya-priority definitions this
system may not claim to report a disease to anyone.

Auditability of the check itself caught a real flaw. The first version asserted
`named === 0` on a flag — and passed against a reverted build, because the
pre-fix code has no `named` property at all, and `undefined !== true` is quietly
fine with leaking. A check that passes when the mechanism is missing proves
nothing. It now judges the output: it looks for the patient's actual name and
actual code in each row. Against the pre-fix ledger it fails 9 times, naming the
accounts and the row counts (33, 26, 33, 33).

## v6.11.25 — the cost ledger stops naming patients to accounts that may not open them

A different defect class from the differencing work, found by following the CSV
exports of the reports that had just been gated.

The cost ledger is readable by finance, procurement, audit and stores roles.
Several of those hold `cost.ledger` and **no `patient.list` at all** — they may
not open a single patient record. The ledger gave them a patient name, a patient
code, a ministry area and a per-visit amount on every line, and `COSTX.csv`
wrote all of it to a file. On the demo register that is **2,010 identifiable
patients, each with their spend, to an account that could not open one of them**.

`access_rules.js:215` already stated the rule this breaks — a financial record
belongs to the patient it belongs to, and may not be read outside that patient's
scope — but `COSTX.lines()` never passed a patient context, so the rule was never
reached. Nothing enforced it.

The rule now lives in one function, `COSTX.mayName`, used by the console, the
printable report and the export together so the three cannot disagree. A reader
who may open the record keeps the name and code; a reader who may not gets the
cost with the identity removed — explicitly, as "Patient not named to this
account", never as a blank. The expenditure itself is untouched: a procurement
officer is entitled to know what the programme spends. Only who it was spent on
is withheld. `v6133` holds 25 checks; reverting the fix fails 8 of them, naming
the exact code and name that were leaking.

One defect of my own, caught before it shipped: the first version put the
identity predicate on the wrong method, so the identifier was undefined in the
scope that used it and **every coordinator and caregiver home page fell back to
an error panel**. `views.js` caught it across 21 accounts. Reverted; 5,426 view
renders clean again. The lesson is the same one this whole audit keeps
reteaching — a fix is not finished when the surface it was written for passes.

Two smaller things in the same pass. The report CSV export
(`LOMAMO-patient-figures-…-current.csv`) wrote the gated `null`s straight out,
which put an empty cell in every withheld row — summed as zero by every
spreadsheet that opens it, the exact false statement the screen had just been
changed to stop making. It now writes the band and marks the affected column in
the header, via `donorCsvCell` and `donorCsvColumnWithheld`.

The analytics pivot was examined and deliberately **left unsuppressed**, with
the reason recorded: every role that can reach it either holds `patient.list`
and can already enumerate the records it counts, or sees zero rows. Suppression
there would have been ceremony.

## v6.11.24 — report tables that cannot be read back a person at a time

The audit item A4 asked one question of every report surface: where does a count
of one or two people print as a number? Four surfaces answered yes, and fixing
two of them created two further leaks in the same arithmetic.

1. **Executive report, county rows.** One patient alone in Homa Bay printed
   `Homa Bay County Office | 1 | 0 | 15`, with no suppression wording anywhere
   in the document. Every cell now goes through the shared gate.
2. **Monday Planning Indicators, ministry-area rows.** An area holding one
   patient printed `1` beside neighbours holding hundreds.
3. **Patient-figures planning report, ministry-area rows.** The same row shape,
   twelve small cells, no band at all.
4. **The subtrahend problem these created.** The area rows add up to the
   programme totals printed above them. Withholding a row while publishing the
   total hands the row back: 1,574 in scope minus 1,573 visible rows is the one
   person the rule had just hidden. The programme figures, the village/slum
   category totals and the patient-figures caseload count now withhold
   together with the rows they are the sum of.
5. **A hidden 1 printed as a visible 0.** The first version of the fix let a
   withheld cell contribute nothing to its category total, so the category
   printed `0`; the chart then drew that withheld total as a zero-height bar.
   Withheld figures now leave the sum and the chart entirely.

6. **The master-workbook analysis.** It reproduces the worksheet's rows 152-160
   live, so a one-patient ministry area printed `1` in eleven columns, and the
   totals row then summed that row as zero into a total the hidden figure could
   be subtracted from. The row is now banded, every derived share withheld with
   the count it divides by, and the column totals withheld because a total over
   a withheld cell publishes that cell back.
7. **The slum/village split**, which partitions the register, is withheld on
   both sides together and labelled "withheld by partition" rather than as a
   band: a figure that may be thousands must not be described as small. The
   first version of this fix filtered the withheld area out of the list
   entirely, hiding the very case it was written to flag.

8. **Two published halves of a partition.** A director holds
   `patient.ministry.view`, so the weekly report prints the recorded-decision
   count and the blank count exactly — and those two add up to the in-programme
   population above them. That population is now withheld for an authorised
   reader, who keeps both halves and loses only the figure they are halves of.
   `v6127` asserted the old behaviour in two places; both are superseded in
   place, with the reason written into the suite, rather than deleted.

9. **The expenditure report.** It carries a "patients served" column per
   ministry area. Filtered to one service category it leaves areas holding a
   single patient, and the row printed that count beside an average per patient
   computed by dividing by it. The count is gated, the average withheld with
   it, and the money left alone: money is not a count of people, and the count
   of patients behind a figure is what identifies them.
10. **A load-order dependency, found by a failing test rather than by reading.**
    `smoke.js` failed with "donorSuppress is not defined": its harness loads a
    hand-maintained subset of modules and did not list `donor_gate.js`, which
    `reports.js` now calls. The harness is fixed and `donor_gate.js` moved ahead
    of `reports.js` in all three manifests, so the dependency is declared rather
    than left to whichever order a loader happens to use. `bundle-boot`'s order
    guard caught the divergence at once.

11. **Over-suppression, caught by an older suite.** The first version of the
    workbook fix nulled a whole row when one cell was withheld: an area of one
    patient lost its disease counts and its duration bands as well as its
    patient count, and `v62` failed five arithmetic assertions because of it.
    Each cell is now judged on its own terms. The day totals stay withheld with
    the count they sum, because 290,510 days minus the visible 290,170 would
    have handed back the hidden area's 340.

`v6/test/v6132-report-tables-withhold-small-counts.js` holds 79 checks. Reverting
the source fixes fails 21 of them on the seed register, including the exact
string the old document printed (`Homa Bay County Office | 1 | 0`). The suite
also pins the manifest order, so the dependency above cannot silently return.

## v6.11.23 — a floor that cannot be lowered, and a total that cannot be subtracted from

Three defects, all found by attacking the running code rather than by reading a
document that described it. The progression matters: the first two were found
because the earlier donor work taught me what to look for, and the third because
I checked whether the *other* surface with the same shape had been missed.

### 1. A stored setting could disable suppression entirely

`api/public-statistics.mjs` read its floor straight from
`settings.publicStatistics.floor` and handed it to the rules:

```js
const floor = Number(state?.db?.settings?.publicStatistics?.floor || SUPPRESSION_FLOOR);
```

So a stored value of `0`, `-1`, or the string `"0"` turned suppression off, and a
figure **released by a named reviewer** published a count of **three people**.
Nothing in the code was wrong in the ordinary sense — every rule was correct
given the floor it was handed. The floor was the hole.

The floor is now a minimum, not a preference. A stored value may raise it (a
programme that wants ten-person cells gets ten) but never lower it; anything
unreadable falls back to five; and the response states which value it refused
and what it actually ran at, so the refusal is visible rather than absorbed.

The client gate in `donor_gate.js` had the same shape. It was safe only because
no current caller passes a floor — a guarantee held up by the accident of its
call sites. It now normalises the floor for the same reason.

### 2. The review screen could be subtracted from itself

The internal public-health screen shows three condition categories, each
suppressed below five, and warned that suppression "does not guarantee
confidentiality". That warning was true and did nothing.

A clinician scoped to 40 patients, shown categories of 12 and 13, learns that at
least 15 carry neither — a figure nobody released, produced by two correctly
suppressed cells. The donor report and the public-statistics page were each fixed
for this exact class. This surface had the warning but not the rule.

The same correction is now applied: the scoped total is withheld when two or more
categories carry a number. One numeric category beside bands and zeros is left
alone, because a band cannot be subtracted from — over-suppressing would turn an
internal review screen into an empty page, which is its own failure.

**A note on getting it wrong first.** My first version withheld the total
whenever two or more categories were *visible*, including bands and zeros. That
over-suppressed the single-category case, where nothing can be recovered. The
suite pins both directions so a later "tighten privacy" change cannot quietly
empty the screen.

I also deleted the original warning sentence while rewriting the paragraph, and
the existing clinical suite caught it. The sentence was honest and is restored
verbatim: a rule being added does not make an honest caveat untrue.

### 3. The printable condition summary had the same shape

`COND.aggregate()` returned `total: patients.length` beside sixteen numeric
category rows, and backs the printable Condition Summary. Identical subtrahend,
identical recovery. Now guarded by the same rule with a stated reason.

### 4. A sign-out whose audit row failed was silent

`SESSION.expire()` ends the session and writes `session.expired` to the audit
trail inside one `try{...}catch(e){}`. A full or blocked store meant **no audit
row and no evidence that one was attempted** — the one failure an auditor most
needs to know about. The session still ends (this must never block sign-out), but
the failure is now recorded as `session.expiry_audit_failed` with the error.

### Verification

- `v6130-suppression-floor-cannot-be-weakened.js` — 54 checks
- `v6131-public-health-reach-differencing.js` — 34 checks
- Both **proven load-bearing**: reverting the fix produces 20 and 7 failures
  respectively. A test that passes without the fix proves nothing.
- `npm run test:all` EXIT=0, zero failures
- `clinical-ui` 31 policy groups, unchanged

## v6.11.22 — one system, one deployment, and the open work inside it

The instruction was precise: one system, no separate testing environment, strip
it of separate versions, and let everything be captured in it. An audit found
three real things, and one assumption of mine that was wrong.

**1. Parallel live links.** Every branch produced its own Vercel preview
deployment with its own hostname. Both live branches had one; there were four
distinct hostnames in play for one application. `vercel.json` now denies a
preview deployment for every branch (`deploymentEnabled['*'] = false`), so a
branch push no longer mints a shareable link.

Config stops *new* links. It does not silence the ones already answering, so
eight existing preview deployments were deleted live — every `-git-arena-*`
branch alias and its immutable URL. The only remaining hostnames belong to
production.

**I had this wrong once, in the same turn.** My first attempt set
`deploymentEnabled: false` at the top level — which disables *all* git
deployments including production, killing the one link this system needs. Caught
before it was committed, reverted, and replaced with a per-branch map that leaves
`main` deploying. The suite now asserts the production target is **not** disabled,
because that failure mode is silent and total.

`main` is now pinned `true` explicitly rather than left to the wildcard. A
wildcard is not proof: the config that governs a deployment comes from the
commit being deployed, so an unqualified `"*": false` would have stopped the
production deploy the moment this merged. The suite asserts `main === true`, not
merely `main !== false`, and asserts every other entry is `false`.

**2. A second rendering of the application, in the repository.** `.preview/` held
seven standalone HTML files — six per-batch "preview" pages and an `index.html`
that was a full copy of the application pinned at v6.11.4. A second rendering of
a system that must remain one is precisely what should not sit beside it. Deleted,
and the `.gitignore` entry now explains why rather than vanishing silently.

**3. The open work was not in the system.** Releases were already captured in the
development console — 39 of them, with schema and telemetry — but the *outstanding*
work was only in Markdown files beside the code. The console gains an **Open Work**
tab:

- the four questions held on a decision, each stating what it blocks and who can
  close it;
- the three items built only as far as the installation allows — W14 as an index
  rather than a vault, W19 paused by policy, W18 not built;
- the three standing ceilings, quoted in the register's own words, including that
  the sync foundations must not be relied on for durable or confidential clinical
  work.

The tab counts the open questions in its own label, and the page says plainly
that a green suite is not acceptance. It sits behind `dev.console`, so it is a
development surface — a caregiver opening it gets a refusal.

**4. The prompts were outside it too.** The instruction that produces a change
belongs beside the change, or it cannot be judged later. A second tab, **Prompt
Record**, holds the instructions this system was built from. Each row is marked
for basis — `verbatim` where the text is what was asked, `indexed` where the
original message was long and `docs/audit/` holds the full text — and each states
what actually happened to it. That includes the request that was withdrawn as a
duplicate of a parallel branch's work, and the items still open. The page says
outright that recording an instruction is not evidence of obeying it.

**What is deliberately unchanged.** `main` still deploys to production on every
push; that is the one link. The Android project, the release ledger, the version
audit and the bundle are untouched. No new environment, no staging target, no
second URL.

39 checks in `v6129-one-system-and-open-work.js`. `npm run test:all` → **EXIT=0**.
Bundle 5793.7 KB. Version audit 16/16 on v6.11.22.

## v6.11.21 — a restricted figure may not be one subtraction away

### What was wrong

The weekly planning indicators report restricted one field and then published its exact complement beside the exact population. In section 5:

| Row | What the page printed |
|---|---|
| Patients in programme | **9** (published) |
| Households with a recorded decision | Restricted |
| Households with no recorded decision | **5** (published) |

9 − 5 = **4** — the restricted count, to the person.

The panel text made the over-claim plain: the blank count was described as "the figure an audit can act on, rather than a count the reader is not entitled to see". That was true of the arithmetic and false of the restriction. This is the same defect class as C4 (public statistics, v6.11.18) and C6 (donor report, v6.11.19): each section was correct in isolation, and nobody checked the page as one document.

### What changed

- `REPORTS.weeklyIndicators` no longer returns the exact blank count to a reader without `patient.ministry.view`. It returns `faithNotRecorded: null` and a `faithBand` instead — `None`, `Fewer than 5`, `5 to 9`, `10 or more`.
- The printed report publishes **neither side** of the split for such a reader, and states that plainly: it prints the band, and explains that the exact blank count is withheld because subtracted from the programme figure it *is* the restricted figure.
- A reader who holds `patient.ministry.view` still receives both exact counts, and the panel still reports the blank count beside the recorded one. The fix is a restriction on one audience, not a removal of the field.

### Why a band and not a number

A band is only safe if it is not invertible. `10 or more` covers every count of ten and above, so a reader cannot map the band back to a number. The suite asserts the mapping widens and that the top band is open-ended, so a later edit cannot quietly narrow it into an encoding.

### A restricted figure that is only unprinted is not restricted

The same review found the same mistake in a different shape on the executive summary. County spend is gated on `finance.view`, but the gate lived in the template: `REPORTS.executive()` summed the figure for every reader who could open the report, and the page simply printed `restricted` instead of it. The returned object therefore carried the real total — `56,903` and `9,918` — for a reader not entitled to it.

This is worth stating plainly because the repository claims the opposite for itself: "County, ministry area and department boundaries are checked on every record, not hidden in the interface." Here it was hidden in the interface.

The figure is now computed only for a reader who holds the capability, and is `null` otherwise. A finance reader is unaffected and still receives the total for every county; `v6127` asserts that direction too, so the fix cannot have been made by removing the column.

### Checked and found sound

- **Condition summary.** Per-row suppression, and deliberately no total is published. The rows are not a partition — a patient may hold several conditions — so the published cells sum to more or less than the patient count and cannot be subtracted back to a suppressed cell. Verified by probing the aggregate across four roles.
- **Weekly indicators, section 6.** The village/slum split *is* a partition of the register and both rows are published, but neither underlying cell is withheld, so there is nothing to recover.

### Why the old test was superseded rather than deleted

`v6102-weekly-indicators.js` asserted that a field role *is* told how many records are blank. That assertion encoded the defect as a requirement. It now requires the band and forbids the exact count, with a comment naming `v6127` and the reason, so the change of intent is recorded in the place a future reader will look.

### Verification

- New suite `v6/test/v6127-restricted-field-differencing.js` — **36 checks**. Three restricted readers (a county M&E officer, a caregiver, a coordinator), a director as a negative control, and the band's non-invertibility.
- **The suite was run against the pre-fix sources and fails 14 checks**, including the exact leaked values (`5`, `4`) — so it tests the defect and not merely the current code.
- `v6102-weekly-indicators` **54**, `report-period-labels` **25**, `report-snapshot-and-blank-forms` **24**, `report-layout-provenance` pass.
- `npm run test:all` → EXIT=0.
- Bundles rebuilt at 6.11.20; `sync-lovable.mjs` and `build.py` outputs verified byte-identical. `test:version` 16/16.

## v6.11.17 — the donor report may not say more than the code does

### What was wrong

`renderDonor` aggregated correctly but published raw counts. A reader scoped to
one ministry area received a single cell of 286 patients — a number describing a
small, identifiable community — beside text that read *"No patient is
identifiable in this document."* The public portal already enforced a floor of
five with complementary suppression; the donor report simply never called it.
That is the one place where a page claimed more than the code did.

### What changed

- **One gate, in one file.** `v6/src/donor_gate.js` holds the rule so no future
  donor-facing view can forget it: a count below the floor is withheld with a
  reason, zero is published as zero because nobody is disclosed, and a figure
  that cannot be counted is withheld rather than shown as zero.
- **Differencing resistance.** A breakdown containing a withheld cell is
  withdrawn in full, and its total is not published beside it — otherwise the
  hidden figure is recoverable by subtraction.
- **The programme total is a partition total.** It is published only when the
  three care states (active, discharged, withdrawn) account for every patient.
  When the register holds unrecorded statuses the total is withheld and says so.
- **Support quantities are gated too.** "Bags to two people" names those two
  people, so the block is withheld when the recipient count is too small.
- **The classification is derived.** It reads *Donor-facing (small-group figures
  withheld)* when anything was withheld, instead of asserting approval.
- `donorFigures` now reports `withdrawn`, so the three states can be checked
  against the register instead of assumed.

### The second surface, and the guard that was never carried across

Two more defects were found while verifying this release, and both are fixed here.

- **There were two donor surfaces.** The screen view (`renderDonor` in
  `views_care.js`) is separate from the printable report in `views_ops.js`, and
  it published raw counts in its KPI tiles, its ministry-area chart, its support
  table and a "care plans on file ... of 50" line. Fixing only the report would
  have left the screen disclosing exactly what the report withheld. Both now pass
  every figure through the same gate. `v6/test/v6122-donor-report-renders.js`
  (**17 checks**) proves it against rendered HTML, including a deliberately
  shrunk three-patient register and a one-ministry-area reader — the original
  reported case.

- **A malformed delete ledger silently disarmed the replay guard.** On this line
  `stateDeleteTombstones()` replaced any non-array value with `[]`, so a corrupt
  destructive-operation ledger *disappeared* and a replayed delete could take a
  row written after it. The guard existed on the diverged branch behind PR #142
  and was never carried across; it is ported here, with its validator, plus a
  refusal at the request boundary **before** the patch loop so a mixed batch
  cannot apply an edit and only then discover its guard was unavailable. A delete
  that carries no write identifier is unaffected, and an ordinary write is
  unaffected. `v6/test/v6123-malformed-delete-ledger.mjs` (**8 checks**) drives
  the real handler: absent ledger, replay refused, malformed refused with
  `state_delete_tombstones_invalid`, the malformed value left untouched, a mixed
  batch refused whole, and an over-capacity ledger refused rather than trimmed.

### Build notes

- `v6/test/v6121-donor-gate.js` — **39 checks**: primary suppression, the exact
  threshold boundary, differencing resistance, the partition-total rule, a
  support-block refusal, the derived classification, builder registration, and a
  planted-disclosure negative control proving the assertions can fail.
- Writing the test found two real defects in the first draft and both were fixed
  in the code rather than the assertions: `donorReach` accepted arrays through
  `Number()` coercion (where `Number([])` is 0 and `Number([x])` is NaN, silently
  misreporting figures), and the view would have thrown on `f.withdrawn`.
- Threshold is 5, matching `SUPPRESSION_FLOOR` in `api/public-statistics.mjs`.
  **Q1 (the legal basis and whether anything should be released at all) remains
  the Foundation's decision**; this makes a release safe once given, and does not
  decide that a release should happen.

## v6.11.16 — batch 6: a mark is a mark, and an index is not a vault

W15 and W14 were both recorded as blocked on Q6 — where the signed assessment
and its attachments are stored. That turned out to be half true, and the half
that was false mattered.

A signature record is small. It is a statement that somebody made a mark, how
the mark was made, on what record, in which session. It lives in the workspace
document next to the assessment it belongs to and needs no object store at all.
So W15 was not blocked on Q6; it was blocked on nothing, and should have been
built two batches ago.

`signature_gate.js` gives an assessment exactly three states — `signed`,
`draft`, `unsignable` — and one pipeline question, `deliberable()`. An unsigned
assessment is a draft, and a draft is not deliberated. The refusal returns a
sentence explaining that, because a pipeline downstream of `false` will render
a blank where a reason belongs.

The gate records **how** the mark was made: stylus, finger on a touch screen, or
a typed name. It copies the ink record's `method` verbatim rather than
re-deriving it, so the record cannot drift from the thing it describes. A typed
name is accepted as `typed:true` and is described on the page as *evidence that a
paper form was signed* — **not itself a signature**. That distinction comes
straight from `ink.js`, which already refused to present a typed name as a
signature; the gate inherits the refusal rather than relaxing it.

Prompt 21 asks for AI signature recognition. This does not do that, and the
module says so in the record it writes: `verification:'unverified'`,
`comparedWith:null`, `recognition:'not attempted — …'`. The software does not
know what a person's handwriting looks like, so it cannot say whether two marks
match, and a confidence score would be a number invented to look like evidence.
Verification, where it happens, is a separate named act by a second person.

Refusals: a signature presented against another patient's record is refused
(`signature_patient_mismatch`) and nothing is recorded; an untouched pad is
refused (`signature_empty`) rather than stored as an empty signature; a stale
session capture is refused (`signature_capture`); a signature with no record to
attach to is refused (`signature_record`). Re-signing adds a row and names the
mark it replaces — no signature is ever overwritten, because overwriting a
signature is editing history.

W14 is where Q6 actually landed, and it has now been answered by the
installation rather than by a decision. The Vercel project carries `KV_URL`,
`KV_REST_API_*` and `REDIS_URL`. There is no private blob store and no malware
scanning service. A bundle that implied either would be describing a different
system, so `assessment_bundle.js` builds an **index by reference**: six sections
— photographs, identification, signed form, clinical notes, medication,
prescription notes — each `present`, `absent` or `unreadable`, each item a
`ref` plus a metadata hash, never a copy of the file.

Every section says why it is empty. That is not decoration: before a
deliberation, "absent" with no reason is indistinguishable from a bug. The
first run of the suite caught two sections that returned `absent` with a blank
reason, and the module was fixed rather than the assertion.

The panel states on every render that the bundle is **not a backup**, does not
hold copies of anything, and cannot restore. The index hash is FNV-1a over the
listing: it detects that the listing changed, and the page says it does **not**
prove the underlying file exists tomorrow. Scope is the reader's own — a patient
outside it is refused with `bundle_scope`.

**A defect found after the first commit, and fixed.** The identification section
reported "absent — no ID-card or clinic-card copy is attached" for patients whose
`ccc_card` was in fact on file. The section filter read
`classification || type || kind`, which stops at the first truthy value; a card
classified `hospital` never had its own `kind` consulted. An index that says a
document is missing when it is present is worse than no index, so the filter now
joins every field that could name a document, and the suite checks coverage
across forty patients rather than one convenient record: **60 of 60** patients
holding a card now show it. Batch 6 suite went from 74 to **77 checks**.

`npm run test:all` → **EXIT=0**; batch 6 suite **77 checks**, of which the
majority are refusals. Bundle 5764.0 KB. Version audit 16/16 on v6.11.16.

W12 was examined again this batch and found **already satisfied**:
`CARE_RULES.classify` returns `repeat` at exactly twelve months inclusive,
`returning` at one day past, and clamps a 29-February anniversary to 28
February. `renderRepeatCheck` in `pmi.js` already renders it. The only part of
W12 still open is the *programme default* length, which is Q3 — a decision, not
code. It is recorded here as satisfied rather than rebuilt.

## v6.11.15 — batch 5: how far along, and how that is known

Portion 2 closes properly here. W8 was the last item held in it, waiting on
Q4 — TB regimen lengths and the programme cycle length. Q4 is still unanswered,
and this batch does not answer it by picking the textbook figure. Both bars are
built to *read* a length rather than *assume* one, which is the only defensible
choice while the programme has not stated its protocols.

### W8 — a bar carries its own denominator, or it is not drawn

A progress bar is the most confident thing on a page: a filled green line reads
as success even when it is measuring the wrong thing. So the rules are strict.

- **No protocol length is encoded.** No 180 days, no six months, no four. The
  TB length is `tbTreatmentStartedAt` → `tbExpectedCompletionAt`, the two dates
  the prescriber recorded. The cycle length is `plannedDays`, the estimate the
  case manager wrote and signed. Both are labelled as such on the bar.
- **A missing date means no bar.** Not a half bar, not a bar at an assumed
  regimen: a stated reason naming which date is missing, plus the sentence
  explaining why no length is substituted. The absence is styled deliberately
  (`.prog-absent`), so it reads as a decision rather than a rendering fault.
- **Overdue is a day count, not a rounding.** A passed completion date marks the
  bar overdue, clamps at 100% so the bar stays readable, and states how many
  days late it is. Capping at 100 without the count would let "arrived" and
  "should have arrived three months ago" look identical.
- **Interrupted is not nearly-done.** A regimen recorded as interrupted reads
  "Interrupted", not 94%.

The estimator fixes a class of related dishonesty: **coverage**. The index now
carries a panel counting how many people in scope can be measured at all, how
many cannot, and why. A dashboard showing twelve bars drawn from a cohort of
three hundred is not lying about the twelve; it is lying by omission about the
two hundred and eighty-eight.

On the seeded estate: TB bars are computable for all 38 records in a caregiver's
scope (13 overdue), cycle bars for all 284 (56 past their plan, 50 closed).

### W9 — the issued set is derived, not invented

Q5 (the confirmed home-visit medicine list beyond Septrin and Pyridoxine) is
also unanswered. Inventing the list would have been easy and wrong: a flag that
appears for a medicine nobody supplies teaches people to ignore flags.

So the catalogue is **read from what the workspace already records**, and each
entry prints its source:

| Entry | Derived from |
|---|---|
| Septrin | the printed visit form's "Septrin" field |
| Pyridoxine (B6) | the standard cost table's PYR10 / PYR14 / PYR30 |
| TB medication | the printed visit form's TB medicine field |
| ARVs | the form's ARV list and the cost table's ARV refill |
| Wound dressings, saline | the form's wound-care fields |

Nothing outside those six is included, and the panel says so in words. An
entry that turns out to be unbacked is reported as unbacked rather than used.

Recording hangs off a **real visit**: an issue against a visit that is not in
the register is refused, because a medicine handed over on a day the foundation
has no visit for is exactly the record that cannot be defended later. Rows are
attributed, additive, one per item per visit, and there is no edit path — a
correction is a new row naming what it corrects. A flag is raised only where
there is evidence (a recorded row, or a positive printed-form answer); the
panel states that a blank is a fact about the record, not about the care.

### Verification

`npm run test:all` **EXIT=0**; `v6119-progress-and-visit-materials.js`
**84 checks**, roughly two thirds refusals; version audit 16/16 at 6.11.15;
bundle rebuilt.

## v6.11.14 — batch 4: where the work waits, an honest forecast, mail

Portion 2 closes here. W6 was held because it needed W10's data completeness;
batch 3 delivered that, so the director's index can now be built on a real
scanner instead of a second one. Portion 6 (W17) and portion 5 (W16) are single
items and independent of the clinical chain, so the three travel together.

They share one rule, which is why they are one batch: **a figure that cannot be
computed is absent with its reason, never a zero.** An empty register is not a
good month. An unprojectable line is not on budget. A message with no visible
recipients is not confidential — it is broken.

### W6 — performance index, built so it cannot score a person

The prompt asked for efficiency, timeliness and completion "per team and per
ministry area". Built literally that is a staff scoreboard, and a scoreboard
against a thin register punishes everyone at once. So the index measures
queues, records and steps instead, and three properties are enforced rather
than promised:

- **No per-person field exists.** No account id appears anywhere in the output,
  and the suite asserts that against every user in the database.
- **No combined score exists.** The area table carries a literal
  "not computed, by design" column, because adding a queue age to a cycle count
  would produce a number nobody could defend in a meeting.
- **An unavailable figure is null with its reason**, never zero. A zero reads as
  "all clear", which is the opposite of "the register cannot answer this".

`scoringViolations()` walks the payload for forbidden keys and the test plants a
score to prove the checker works. Capture findings are read from `DQ_RULES`
rather than recomputed — one definition of a gap.

### W17 — budget projection that refuses when it cannot be defended

`special_budgets.js` deliberately does not forecast; that is right for a ledger
and useless in week three of a month. The projection composes from the county
administrator's own `budgets` register, sums spend from the same transaction
records the ledger uses, and refuses in three cases: fewer than three elapsed
days, no registered amount for the line, or a period that has not started.
Every projection states its elapsed days, its daily rate, its month length and
how much is left to spend per remaining day. The one-way / two-way transport
distinction is a declared reading with a warning when the wrong declaration
would overstate.

The suite caught one real defect here: a reader with no finance capability was
being handed an **empty** projection, which reads as a county that has
registered nothing. It is now a capability refusal.

### W16 — mail, where a blind copy stays blind

`bcc` is stored apart from `to` and `cc` and filtered on every read, because if a
blind recipient is in the stored `to` list then any CC can reveal them. A CC
recipient sees "1 recipient is hidden from you" rather than a silently trimmed
list; a blind recipient sees only themselves; nobody unaddressed sees the
message at all, **including an administrator**, since administering mail is not
reading it. The visible recipient list is computed before send. Attachments are
references, opened through the document store's own patient scoping — a pointer
is not a permission.

The suite caught a second real defect: an address on two lists was dropped from
both and reported twice. Resolution is now decided once per address, most
hidden list wins, with the override reported.

### Verification

`npm run test:all` **EXIT=0**; `v6118-index-budget-and-mail.js` **98 checks**;
version audit 16/16 at 6.11.14; bundle rebuilt.

Also seeded: November 2026 budget lines for both counties, labelled
`synthetic:true`, because the current-month register held nothing and the
projection had nothing to compose against. October keeps its single closed
version.

## v6.11.13 — batch 3: completeness, caregiver notes, review queue

Verification at close of work: `npm run test:all` **EXIT=0** across every suite,
`node tools/audit-version.cjs` 16/16, bundle rebuilt at 5642.1 KB.

Three integration faults surfaced only under the full suite, and each is recorded
because it is a class of mistake, not a typo:

1. **Fixtures in a guarded collection.** The three synthetic `careReviews` rows
   were labelled `fixture:true` but not `demo:true`, so seeding the estate tripped
   `synthetic-patient-enrichment.cjs` — "Refusing to modify an existing clinical
   workspace". Anything synthetic that lands in a collection the enrichment pass
   treats as evidence of care must carry both markers.
2. **An emitted control without a handler.** The queue's primary button emitted
   `mcm-review`, which nothing handled. It now routes into `CARE_REVIEW.openReport`
   — the same report modal the report list opens — so there is one review path,
   not a second one with its own rules.
3. **A new clinical nav group without bespoke labels.** `chief` and `homestay`
   fell back to the generic `·` label. Both now read as review-queue oversight in
   their own domain language.

`v6/test/quality-integrity.js` was narrowed, not weakened: it now asserts that the
receipt waiver cannot hide the `receipt-missing` finding specifically, because the
stub record legitimately attracts the new completeness rules (no area, no sex) and
the assertion's intent was always about the receipt.


The three items in portion 3 that did not need an answer from the field. W9
(home-visit medicines) and W12 (repeat vs returning) are held: W9 needs the
confirmed medicine list in Q5, and W12's rule already exists in
`CARE_RULES.classify` but the policy boundary in Q3 is unsigned — building the
classification without the policy would fix a number nobody agreed to.

### W10 · data completeness — a finding, not a score

> *"…gaps logged as a failure or inefficiency on that responsible account."*

Built literally, that sentence turns a missing phone number into a disciplinary
record, and within a month nobody trusts the completeness report. What ships is
a **data-quality finding**:

* **what** is missing, on which record, with the rule that produced it;
* **which account should have captured it** — taken from the record itself (the
  account named on the clinical assessment, the account that enrolled the
  record, the assigned caregiver) and never from a role table;
* **why that account**, shown next to the name so the attribution can be
  disputed rather than merely resented;
* **why the field is required**, so a reader can argue with the rule instead of
  the verdict.

Three construction rules keep it from crying wolf:

1. **A condition rule applies only when the condition is recorded.** A patient
   with no TB diagnosis is never asked for a TB completion date. Twenty
   infectious cases in the demo estate produced forty findings only because
   those fields were genuinely empty; the four rules that do not apply produced
   nothing.
2. **A pipeline record is not asked for an enrolment date.** A record still in
   assessment has not been enrolled; flagging it would be a finding about the
   future.
3. **When the record names nobody, the finding says "unattributed".** It never
   blames the reader's role.

Incompleteness is never `block`. The existing blocking rules — missing intake,
inverted dates, duplicate identifiers — are untouched.

A scan that finds nothing says **how many rules were applied to how many
records**, and explicitly does not claim completeness on that basis.

The rules live in `dq6_rules.js` and are folded into the existing `DQ6` scan, so
one list of findings keeps the page, the waivers, the counts and the CSV export
in agreement. The data-quality page gained a catalogue of every rule and its
basis, so the method is auditable rather than implied.

### W11 · caregiver notes on the ministry-area register

A caregiver sees what no form asks for: the grandmother who stopped cooking, the
road that floods, the neighbour willing to escort. That observation now has a
home beside the patient.

* **attributed** to the account that wrote it, with a time;
* **filed per cycle**, so next cycle's team does not inherit last cycle's
  circumstances as though they were current;
* **immutable** — there is no edit path. A correction is a second note that
  names what it corrects, because a note that silently changes is worthless as
  evidence of what someone saw;
* **scoped** through the same patient check as the record: a caregiver outside
  the area cannot read another area's notes;
* **an observation, not a decision** — it cannot change a status, close a
  review or discharge anyone.

The register gained a note column and a filter (any note, or one kind), and
safeguarding notes are listed together in their own lane, because one that is
only visible by opening a patient record is not a safeguard.

### W13 · review queue ordered by submission

The unfairness this fixes looks like efficiency: with twenty reports waiting,
the natural move is to open the easiest one, and the report submitted first then
waits longest.

* ordered by **submission time, oldest first**;
* **only the head is actionable** — the action buttons render for it alone;
* everything behind it is **visible with its position and its age**, so nothing
  is hidden;
* the head may be **released with a stated reason**, which is recorded against
  it — a safety valve, not a shortcut. A release does not remove the head or
  promote the next report; it keeps its place and its age.

Two honest exceptions are stated on the page rather than hidden: a report sent
back for correction is not re-queued at the back (the person asked to correct it
goes to the front of the work), and a safeguarding note is surfaced separately
without ever making a report actionable or moving anyone up the clinical queue.

A submission with no recorded time sorts **last** and is labelled, rather than
being presented as the newest.

### Verification

`v6/test/v6117-dq-notes-and-review-queue.js` — **64 checks**. Again roughly half
are refusals: no condition rule fires without the condition; a pipeline record
is not flagged; ownership is empty rather than guessed; a three-word note is
refused; an out-of-scope caregiver cannot write or read; a release with a token
reason is refused, as is releasing anything but the head, as is releasing
without review authority; a submission with no time sorts last.

## v6.11.12 — batch 2: attendance, TCA tagging and reminders

Portion 2 of the structural list, minus the two items still waiting on an answer
from the field (W6's performance index and W8's TB regimen lengths). These three
are a dependent chain: a date recorded once (W4), a reminder built from it (W5),
and a report that counts only what the records can prove (W3).

### W3 · hospital attendance — a referral is not an attendance

> *"…inpatient, outpatient, MOPC, SOPC, POPC, GOPC… how many are female, how many
> male, which ministry area has the highest attendance, which patient has the
> highest bill, how many patients annually, quarterly, mid-year, average caseload
> per ministry area, overall weekly/monthly/yearly average attendance."*

All six questions are answered. The work was in **which records are allowed to
answer them.** This database holds far more evidence of referral than of
attendance, and the team's own gate document is explicit that "a referral is not
evidence of attendance, admission or completed treatment". So:

* **outpatient** counts a hospital request only where someone wrote a clinical
  report *after* the visit. A status of `completed` with no note is not
  attendance — it is a gap, and it is reported as one with its count.
* **inpatient** counts only an admission the medical case manager confirmed
  (`programAdmissions` with a confirmer). Ward admissions outside that register
  are not in this database, so the inpatient figure is labelled **a floor, not a
  total** rather than presented as complete.
* **cost** says whether a figure is settled or estimated. The highest-cost
  patient is flagged when any contributing amount is an estimate.
* **sex** has a not-recorded line. It is never inferred from a name.
* **clinic type** has an `Other / not recorded` bucket. An unstated clinic is
  never assigned to the nearest guess.
* **averages** divide by elapsed days, not by a hard-coded 52 weeks, so a short
  window is not silently inflated.

The empty-admission problem was real: the register existed but nothing ever
populated it, so inpatient could only ever read zero — and a zero meaning
"not seeded" is indistinguishable from a zero meaning "nobody was admitted".
Four clearly-labelled synthetic admissions are now seeded with the rest of the
demo dataset, one of them deliberately still open so the report has to render
"still admitted" instead of assuming a length of stay.

This also uncovered a genuine data defect: the demo generator numbered patients
`p00001` while the register it merges into uses `p001`, so every record keyed to
a generated patient — admissions, but equally other collections — pointed at an
id no lookup could resolve. The generator now uses the same three-digit scheme.

### W4 · TCA tagging — one date, four desks

The clinic date (TCA) previously existed only inside a single post-visit
follow-up entry, so the caregiver, the medical case manager, the hospital focal
person and the administrator each saw a different slice of it, or none.

`CLINIC_APPT` now derives the date **once**, from the sources in a stated
precedence, and labels where it came from. It is never duplicated. Rules:

* **one active appointment per request**; revising supersedes and keeps the date
  it replaced in `history`, so a patient told one date and then another is not
  silently rewritten into always having been told the second;
* **nothing is generated** — with no source, `date` is `''` and the row says so;
* **a part-day is called a part-day** — a stored timestamp reports `approx` with
  the reason, because a booking time is not a booking date;
* `Home_Recovery` books no clinic and is refused; a requested date is shown but
  marked *not a booking* and is never counted as one.

It surfaces as a nav tab, a column and panel on the Hospital requests page, a
modal, and a tab in the caregiver and clinical console strips under one shared
name — the same fact, named the same way, everywhere.

### W5 · reminders from dates, never invented

A reminder is created only when a date exists, and it names the date, the clinic
and the place. The card states plainly that a reminder is not a booking and not
a diagnosis, and tells the reader to confirm with the hospital before
travelling. Rendering the reminder list creates no notification of its own.

### Verification

`v6/test/v6116-attendance-tca-and-reminders.js` — **59 checks**. Roughly half of
them are refusals: a served status with no note is not attendance; an
unconfirmed admission is not counted; `Home_Recovery` cannot be booked; a
missing date is refused; a finance account cannot book a clinic; a requested
date is not promoted to a booking; an empty window produces no reminder; no
appointment outside the reader's patient scope is listed.

## v6.11.11 — batch 1: the work-safety net

The first batch of the structural-improvement list. Three items, chosen because
none of them needs an answer from the field and all three reduce the chance that
a person loses work.

### W1 · autosave — a second of typing is never worth losing

> *"Can a measure be put in place where the user is asked to save work first
> before logging out, or work can autosave every second."*

There was already a proven, account-bound device draft (`saveDraft`): it refuses
secrets, signatures, files, rich text and record identity, verifies every write
by reading it back, and refuses to replace a draft another tab changed. It was
only ever called when someone pressed **Save draft**.

`v6/src/autosave.js` calls that same writer on a debounce:

* **1200 ms** after the last keystroke, and **never later than 6000 ms** after
  the first unsaved keystroke — a literal 1-second timer restarted on every key
  would never fire for a fast typist, which is the usual autosave bug;
* **cancelled on submit**, so a draft can never land on an accepted record, and
  **flushed on `pagehide`**, because closing the tab is the common departure;
* **flushed then paused** before sign-out, so a departure cannot race a write;
* excluded entirely for login, unlock, activation and emergency forms, and for
  the read-only synthetic preview.

The status line reports one of three facts and never says "saved":

| state | what it says |
|---|---|
| kept | a device draft was written and read back, at HH:MM — *the record is not saved until you submit* |
| partial | the text is kept; a signature, file or drawn mark is **not** |
| refused | this device could not keep a draft — keep the form open and save deliberately |

The distinction matters: a draft cannot reconstruct a drawn signature, so a
green tick would be a lie on exactly the forms where losing work hurts most.

### W2 · the paused sign-in states facts a person can act on

The old page said *"keep this page and browser data open and contact an
authorized administrator"* — an instruction nobody can follow from a locked
screen. It now renders a panel that says **whose** work is held, **how many**
changes, **when** they were entered, and offers two honest choices: sign in and
check them, or keep the tab open. Both guarantees are composed once and applied
to all three branches — the message cannot drift per branch again:

* the authenticated identity will be verified before anything is sent or replaced;
* nothing will be discarded.

`SYNC.heldAt()` reads the outbox's own `savedAt` and returns `''` rather than
inventing a time.

### W7 · a master import writes patients in enrollment order

> *"patients per ministry area should be arranged in order of date of enrollment."*

Workbook row order is an artefact of how the file was assembled. `commit()` now
writes rows grouped by ministry area and ordered by enrollment date, earliest
first, with a **stable** sort so two rows on the same date keep their workbook
order. A row with no readable intake date sorts **last within its area** — never
first, and never silently dated today, because inventing a date would move a
patient to the front of the register they did not earn.

### Verification

`v6/test/v6115-work-safety-and-import-order.js` — **31 checks**, including the
negative cases that matter (a submit cancels the pending write; an
authentication form is never autosaved; a wrong password still authenticates
nobody; an unknown date never outranks a known one). `npm run test:all` →
**EXIT=0**. Three pre-existing assertions were tightened or repaired where the
new wording was better than the old: the held-work message now names the account
instead of saying "its owner", and the identity-verification and
nothing-discarded promises are asserted on all three branches.

## v6.11.19 — the donor page may not publish the total it just withheld

The same defect class as C4 in v6.11.18, on the donor document, where it was
worse because the page contradicted itself in one screen.

### The disclosed case

| Shown | Value |
|---|---|
| Care states | active **40**, discharged **0** |
| "Patients in the programme" | **withheld** — one care state is too small |
| Ministry-area cells | Nyalenda **22**, Nairobi Road **20** |
| 22 + 20 | **42** — the register total the row above refused to print |
| 42 − 40 − 0 | **2** — the withdrawn count, recovered by subtraction |

The reach panel stated, in the same view, that *no hidden state could be
recovered by subtraction*. The area card directly beneath it published exactly
the figure needed to recover one. `chartRows` made it worse: its table mode adds
a **share** column computed from the row sum, so 52.4% / 47.6% disclosed the same
42 without printing it.

Every individual rule held — the floor, the one-cell partition withdrawal, the
donor gate's own total rule. What was missing was a rule about the *page*.

### The fix

Both donor surfaces — the screen (`renderDonor`, `views_care.js`) and the
printable report (`buildReportDocInner('donor')`, `views_ops.js`) — now hoist
the reach verdict and, before publishing the area breakdown, check whether those
areas sum to a total the reach panel withheld. If they do, the breakdown is
withheld and the page says which total it would have reproduced, rather than
leaving a blank.

The cross-check is deliberately narrow: it fires only when the area cells sum to
*exactly* the withheld total. A breakdown that is already withheld by the
partition rule keeps its own reason; a page where every care state is
publishable keeps its breakdown.

### Why the area count is not otherwise suppressed

The prompt's own rule is that *a patient is counted once*. That makes the
ministry-area breakdown **not** a partition of the register — a patient with
records in two areas is counted twice, so 22 + 20 is 42 only when nobody is
double-counted. Suppressing an area cell because a *care-state* count is small
would conflate two unrelated dimensions. The honest fix is the one applied: stop
the page publishing a total it has already refused.

### Verification

- New: `v6126-donor-page-level-differencing.js` **18 checks** — the disclosed
  arithmetic reproduced and closed on both surfaces, the share column proven not
  to leak, and three negative controls (every care state above the floor keeps
  its breakdown; a partition-withheld breakdown keeps its own reason; the guard
  proven load-bearing).
- Undisturbed: `v6121` 39 · `v6122` 17 · `v6120` 77 ·
  `public-statistics-suppression` 27 · `v6125` 22.
- Both bundles rebuilt; `cmp` identical. `test:version` 16 checks on 6.11.19.
  `npm run test:all` EXIT=0.

### Still open

`Q1` remains unsigned — the thresholds are enforced, the Kenyan-law basis they
cite is not. The donor report's own text now describes what the code does rather
than claiming an approval it has not been given, which is the interim position.

## v6.11.18 — printing is a read, and a page must not subtract to a secret

Three defects, each found by reading the code against its own claims.

### C5 — the print action had no authority check

`renderFormRecord` refuses an out-of-scope form by calling `FORMSX.canSee`. The
`print-form` **action** did not: it looked the record up by id and printed
whatever it found, so an id from a stale tab or a hand-edited call was enough to
render another patient's form into a printable document.

Authority now lives in one place — `FORMSX.printable()` / `printReason()` —
which wraps the same `canSee` the record page uses, and returns a sentence
rather than a bare `false`. The action refuses with *Not printed* and the
reason. A single function means a future caller cannot forget the check, and
the printable route can never be a way around the record page's refusal.

### B3 — the bundle could not print the form it said was present

The prompt asks for the signed physical form as a clean PDF. The bundle
reported the form present and offered nothing printable. `printableForm()` now
returns the record and the ink state, re-checking authority itself through
`FORMSX.printable`, and the panel offers a control only when a form exists —
labelled *Print the signed form* or *Print the form (not signed)*. It reuses
the form module's renderer rather than growing a second one, so the ink,
provenance and reproduction note cannot drift apart. The custody text was
corrected to match: the printable document is produced in the page, under the
reader's own authority, and is never attached, mailed or stored.

### C4 — public statistics could be subtracted to a sub-floor cell

Every individual rule held: small cells withheld, one-cell breakdowns withheld
in full, no total beside its breakdown, no period deltas. The page could still
be subtracted from itself:

| Released | Value |
|---|---|
| County cells | kisumu 23 + siaya 13 = **36 people** |
| `patientsDischargedHealthy` | **33** |
| 36 − 33 | **3** — the exact active caseload, which was correctly withheld |

`activeCaseload` was refused by the floor while the same number was recoverable
by arithmetic. Now, when a released partition sums to a total, every
register-wide figure that could be subtracted from it is withheld with a stated
reason, and `complementary.crossRelease` reports the total used and the figures
withheld. The informative breakdown survives; the smaller headline figure is
the one withdrawn. Fail-closed: a figure that is not shown cannot be subtracted
from.

### Verification

- New: `v6124-form-print-authority-and-bundle-print.js` **27 checks** (authority
  refuses a reader without the capability, refuses an out-of-scope patient,
  refuses a missing record, never returns a record on refusal, and the action
  consults the gate instead of printing an unchecked lookup);
  `v6125-public-statistics-cross-release.mjs` **22 checks** (the disclosed
  arithmetic reproduced, closed, and four negative controls including one that
  proves the guard is load-bearing).
- Existing suites undisturbed: `v6120` 77 · `v6121` 39 · `v6122` 17 ·
  `v6123` 8 · `public-statistics-suppression` 27.
- Both bundles rebuilt by `sync-lovable` and `v6/build.py`; `cmp` identical.
  `test:version` 16 checks on 6.11.18.

### Still open

`Q1` — the donor and public thresholds are enforced, but the Kenyan-law basis
they cite is still unsigned. `A1` Windows signing, `A2` offline key (needs the
vault), `B4` (Q5), `C1`–`C3` and `C5`'s wider lifecycle remain open. Nothing
here is clinical, privacy or legal acceptance.

## v6.11.10 — a save is proved against the context it started in

### What was reported

Two things kept coming back from the field. An account activated across the
whole foundation was granted clinical work but opened a register with nothing
in it, because activation stored an empty area list. And a save that had been
sent could still be re-sent, or applied on top of a session that was no longer
the one that began it — the receipt named the work, but not the workspace.

### What changed

- **A refused read leaves nothing behind.** `applyPatchList()` records a
  reference snapshot of exactly the rows it is about to write, so a directory
  row refused part-way through a list rolls back the rows and shadow entries
  already applied — including the authenticated principal — instead of leaving
  a half-applied workspace. Only rows named by the list are copied, so a
  4,000-row scoped register still refuses in well under half a second.
- **A push belongs to the read that began it.** `_runPush()` freezes the
  attempt and binds the whole initiating read context — account, session,
  token, role, geography, status, online state, acting principal, scope flag
  and opening-login token. An answer that arrives after any of those changed is
  kept as a warning in the page that made it, never written into the
  replacement workspace. Multi-group retries stop before the next group, and a
  lost answer after the first group is retained as uncertain rather than resent.
- **A heartbeat is bound to the same context.** `SYNC.beat()` carries the full
  twelve-kind read context, so a rotated token from an old context is not
  installed into a session that happens to still hold the token.
- **Sign-out and session saves are bound too.** `settleBeforeLeaving()`,
  `logout()` and `recordSessionSave()` resolve against the context they were
  raised in; a save that settles everything the host holds clears a stale
  page-exit review flag, while the flag keeps refusing sign-out while any work
  may remain unconfirmed.
- **Receipts are typed.** Generic receipts bind the credential ID and canonical
  username to a SHA-256 fingerprint of the frozen attempt and are committed
  with the state under a compare-and-set. An absent, evicted, legacy-untyped or
  mismatched receipt does **not** prove the write failed and does not authorise
  replay; only a copy independently marked definitely unsent may be retried.
- **Activation grants the area it says it grants.** `setup` and both
  `setup/activate-global` paths write the seat's `areas`, so an account
  activated across the foundation receives the clinical records it was granted
  instead of an empty list that denied every one of them.
- **Self rows are projected to the effective intersection.**
  `accountGeography()` intersects credential and directory `areaIds` and an
  empty intersection means no area scope, rather than silently meaning "all".
  `credentialIdentityConsistent()` refuses a self row whose role or geography
  disagrees with the verified principal.

### Build notes

- **Evidence.** `sync-recovery-safety.js` (changed-context single-group pushes,
  additional in-page attempts, multi-group stop-before-next-group, multi-group
  lost answer, stale heartbeats across twelve context changes, held receipt
  checks under a scope flag, the opening-login exemption and stale review-flag
  resolution), `scope-read-races.js` (atomic refusal of a partly applied
  directory read, including 4,000 rows), `clinical-sync.js` (40 groups),
  `equipment-recovery-safety.mjs`, `referral-session-safety.js`,
  `session-and-single-client.js` (90 checks), `session-save-and-signout.js`
  (73 checks), `v6100-sync-outbox.js` (110 checks) and `first-password-races.js`
  all pass.
- **Full suite.** `npm run test:all` ran to completion on this exact patch:
  every command passed, ending at `accessibility-audit: 17 checks passed`.
  `npm run test:safety` exits 0. `node tools/sync-lovable.mjs` and
  `python3 v6/build.py` rebuilt both bundles and `cmp` reports
  `public/carelink-v6.html` and `v6/LOMAMO-CareLink-DIMS-v6.0.html`
  byte-identical; `npm run build` passes; `npm run test:version` reports 16
  checks agreeing on 6.11.10.
- **Still open.** These guarantees require the new client and server together;
  older cached clients, older servers and legacy untyped receipts do not
  acquire the protocol. A detached attempt from a changed-context push lives
  only in the page and a reload can lose it. The generic receipt register keeps
  5,000 entries. Rollout ordering, offline caches, version skew, real accounts,
  production data, Android devices and printers remain unvalidated.

## v6.11.9 — held work can be sent again, so a pause is not a dead end

### Release notes

v6.11.8 made a session end saved. It did not make a *held* save finish. Work
that the shared source had never received stayed in the browser while the chip
said *Held on this device* and the only remaining action was to wait for a
receipt that would never exist — because the write had never landed, not
because the answer was lost. The same screen appeared for a session that ended
mid-save: correct that nothing had been applied, wrong that nothing could be
done about it without an administrator.

- **No receipt is an answer, and it means "send it".** `attemptOutbox()` now
  reads `known:false` from the receipt endpoint as the server saying it has no
  record of that write. The held chunks are re-sent under the identifier they
  were first written with (`opIds`), so a chunk that did land is answered
  `duplicate` and the register does not gain a second row. Only silence - an
  unreachable or unparseable answer - keeps the box untouched.
- **A refusal is still a refusal.** A content refusal (`refused`, and not an
  ended session) is never auto-sent: the source answered about that work, and
  the row must be corrected. An ended session (`authFailed`) is known *not* to
  have been applied, so signing in sends it instead of pausing on it.
- **The identifier is carried, never recomputed.** `resendHeldWork()` sends each
  chunk with its stored `opId`; a chunk without one is not sent at all, because
  sending it again could apply it twice.
- **A partial answer keeps the whole copy.** If some rows are refused or the
  answer is incomplete, the box remains, says so, and does not claim a save.
- **The sync panel offers the remedy.** Wherever a held box exists the panel
  shows **Send held work again**, which calls `resendHeldWork()`, records
  `sync.held_resent` / `sync.held_resend_failed` in the audit trail, and pushes
  any remaining page diff afterwards.
- **A browser that keeps no lasting copy still keeps the tab.** `writeOutbox()`
  falls back to `sessionStorage` and reads the value back before claiming it;
  the box records `tabOnly`, the chip reads **Held in this tab**, and the
  explanation says the work survives a reload of this tab but not closing it.
  Only when both stores refuse is the honest *this page only* state used.
- **Where the work is is one phrase.** `heldPhrase()` is used by every message
  that reports held work, so no screen promises a lasting copy the browser
  cannot keep, or hides one it can.

### Build notes

- **Evidence.** `v6/test/session-save-and-signout.js` **70 checks** (a lost
  answer confirmed by receipt, a 401 held and then finished by signing in with
  `resumeHeldWork`, a box re-sent under its stored identifier, a duplicate
  answered rather than applied, the audit row, and the panel button);
  `v6/test/session-only-signin.js` **35 checks** (blocked storage keeps a tab
  copy across a reload of that tab, the chip distinguishes it from a device
  copy, the reload wording, and sending the held work actually saves it);
  `v6/test/v6100-sync-outbox.js` **109** (held work offered again only under its
  stored identifier; an unknown outcome still pauses; an in-memory unknown
  outcome survives the deletion of the stored box); `clinical-sync` 33 policy
  groups (a preflight still refuses while work is unsettled, and a box the
  source has no record of is re-sent rather than abandoned); `held-work-signin`
  64; `v6110-signin-latency`, `offline-signin`, `session-and-single-client`
  clean. `node tools/sync-lovable.mjs` rebuilt (v6.11.9); `npm run test:all`
  EXIT=0.
- **Negative controls** (`v6/test/negative-controls-hold-and-resend.py`, 10
  cases, each applied alone and reverted, every one caught by its own named
  check): no resend when the source has no receipt; a fresh identifier instead
  of the stored one; a duplicate treated as a new application; the resend not
  recorded; the panel button removed; an ended session recorded as a content
  refusal; a session refusal treated like a content refusal; nothing kept for
  the tab; the tab copy unreadable after a reload; the chip no longer
  distinguishing a tab copy.
- **Still open.** The tab copy is bounded by the tab itself; a browser that
  keeps nothing at all still depends on the shared source being reachable
  before the page closes. Receipt lookups are one GET per held chunk, which a
  server that does not implement `state/receipt` answers as silence - such a
  deployment is still paused rather than guessed at. All evidence is synthetic;
  no production device or account was used.

## v6.11.8 — a session ends saved, or it does not end

### What was reported

After v6.11.7 shipped, sign-in was reachable again, but the console reported
**"Work unconfirmed"** and **"Save outcome unconfirmed"** and never once said
online or saved. The two warnings were not the cause of the problem; they were
the visible end of a loop the safety machinery had built around itself.

### The loop

1. A save whose answer never arrived set the unknown-outcome flag, raised a
   transition review and moved the work into the held box - correctly.
2. Signing out did not settle either flag, so both outlived the session.
3. The next sign-in of the *same* account found its own unconfirmed work,
   refused the snapshot, and answered `ok:false, canResume:true`. The person
   was told to hand over or resume - and resuming led back to step 1.

Nothing could say "saved", because no settled state existed. The chip's
vocabulary had "saving", "reconciled", "error" and "unconfirmed" - but no word
for the ordinary case where everything really was on the shared source.

### What changed

- **A settled state exists.** `SYNC.settled()` is true only when there is no
  page diff, no held box, no unknown outcome, no review flag and the console is
  connected. It is the *only* condition under which the chip reads
  "Online · all saved" (or "Saved · this page only" where the browser keeps no
  copy). The live chip reads "Live · all saved" under the same condition.
- **Sign-out saves first.** Every route out - the Sign out button, the
  inactivity timer, an account switch - now calls `settleBeforeLeaving()`: send
  the page's outstanding work, confirm any held box by server receipt (never by
  resending), then report. If it cannot be saved the person is offered Stay,
  Save and sign out, or Sign out anyway - and "anyway" is recorded in the audit
  trail (`auth.logout_unsaved`) rather than done quietly. A confirmed sign-out
  records `sync.session_saved`.
- **Leftovers clear themselves.** `tick()` reconciles a held box belonging to
  the signed-in account at most once every twenty seconds, and `login()`
  reconciles its own box before deciding whether to accept the snapshot. That
  breaks the loop at step 3: the account no longer finds its own work
  unconfirmed after a successful recovery.
- **No administrator-only advice on any of these paths.** The idle-expiry toast
  and the account-switch refusal now name an action the person can take.

### Evidence

`v6/test/session-save-and-signout.js` - 40 checks through the real `SYNC`,
`LIVE`, `ACTIONS` and `SESSION.expire`: the settled labels and tone; a lost
answer confirmed by receipt without a resend; an unconfirmable change reported
as unsaved with the work kept; offline as a reason rather than a dead end; the
inactivity path saving while a server-ended session does not pretend to; the
next sign-in of the same account accepted and settled; the audit rows for both
outcomes; and another account never being sent after this one's held work.
Nine reverted negative controls confirm each check fails without its fix.

**Still open:** a page-only browser still loses unsaved work on reload once the
shared source is unreachable; a genuinely unreadable box still needs a person
or the recorded handover; all evidence is synthetic, not from a production
device.

## v6.11.7 — a browser that will not keep a copy is not a browser with an unreadable box

### Release notes

The report after 6.11.6 came with screenshots, and they named the cause: one console told the operator **"Browser work cannot be checked"** with a panel saying *"Sync is paused because earlier work is unconfirmed or cannot be checked … contact an authorized administrator"*, the sign-in screen said *"Sign-in is paused because work from an earlier session may not be confirmed"*, and the same page displayed the app's own banner: **"This browser has blocked persistent storage, so changes are held for this session only."** Nothing saved in real time, and no account could get in.

The app knew the browser could not keep a copy, and read that as *"there may be an older box I cannot read"* — a state nothing in the browser could ever resolve. So every such browser paused sync on the first hiccup, refused every later save, and answered every sign-in with an administrator who could not help. Three of the four screenshots come from an in-app webview, which is exactly where this happens.

- **Three states, not two.** `readOutbox()` now separates *"the box may exist but cannot be read"* (`unavailable`/`invalid`) from *"this browser will not keep a copy at all"* (`nopersist`, proven by the storage probe, and checked again with a direct read in case an older box is still readable). The second no longer counts as held, unconfirmed or at risk.
- **Nothing is held in a browser that cannot hold.** `holdWork()` records the work as in-this-page-only, keeps nothing, and — crucially — no longer sets the sticky failure flag that stopped every later save for the life of the tab. The next save runs.
- **The chip tells the truth.** A non-persistent browser shows *Session-only saving*, or *Unsaved — this page only* while work is pending, with a line that says the shared source is the only lasting record and to retry now. The word "administrator" is gone from these paths.
- **Signing in finishes the save.** `{resumeHeldWork:true}` now, after the identity is verified, confirms what is held by receipt (never a resend), sends what is still only in this page, closes the review, and only then adopts a snapshot. A resume-save is idempotent by chunk identifier, so it cannot duplicate a write. If work in the page is still unconfirmed, the sign-in succeeds with a warning instead of logging the person out again.
- **A review flag does not outlive its purpose.** With nothing left in the page it is settled, with a plain statement that the earlier work was not saved; while work is still only in the page it keeps its one honest job (stopping a snapshot from replacing it, and making the sign-in screen offer resume or handover).
- **A sign-in no longer retires unsaved page work.** `AUTH.loginOnline` used to rebase and clear the dirty flag unconditionally; it now keeps the page's own pending diff tracked so it can actually be sent.
- **The page remembers whose it is.** `rebase()` records the owner while the identity is certain, so a person returning after an expired session is recognised as the person who typed the work rather than as "another account".
- **The panel's overlap is fixed**, and it now offers **Save this page's changes again** next to Retry now — the remedy it keeps recommending.

### Build notes

- **Evidence.** New `v6/test/session-only-signin.js`, **31 checks**, driving the real SYNC object, the real sync panel and the real `AUTH.loginOnline` against a storage that refuses every persistent call: the browser is reported as `nopersist` (not unreadable); the chip reads *Session-only saving* and the detail names the browser, never an administrator; a lost response leaves the work in the page and the chip says *Unsaved — this page only*; the retry sends exactly one write and clears the claim; `holdWork` keeps nothing, claims nothing, sets no sticky flag and leaves the next save allowed; a review with nothing in the page is settled with a statement that the earlier work was not saved, while a review protecting page work is kept; another account is offered the handover rather than an administrator; the account that typed the work signs in and the save actually reaches the server (one PUT), the review closes, and the snapshot is adopted afterwards; a durable browser with no box can still finish its own save through the review; a refused row stays a refusal; the panel renders the honest label with the save action and no administrator. `held-work-signin.js` 64, `v6100-sync-outbox.js` 109, `v6103-entry-ui`, `offline-signin`, `modals`, `views` re-run clean.
- **Negative controls, each applied alone and reverted (all exit 1 by name):** the nopersist read removed → *a browser that cannot keep a copy is not reported as an unreadable box*; the session-only chip removed → *the chip says what is true rather than "cannot be checked"*; the holdWork branch removed → *the chip says the page is the only copy*; the unconfirmed exemption removed → *so nothing is claimed to be held, unknown or at risk*; the resume save removed → *the work is actually saved by that sign-in*; the resume-save bypass removed → *that same person can still sign in and save that work*; the login rebase guard removed → *the page still knows it has work to send*; the panel's save action removed → *the panel offers the save that can actually fix it*; the review settlement removed → *it says the earlier work was not saved rather than assumed*.
- **Still open.** A browser that will not persist cannot keep anything between reloads: work survives only if it reaches the shared source first, and the app now says so instead of pretending. The `unavailable`/`invalid` cases (a box that genuinely cannot be read) still need a person, and still offer the recorded handover. Synthetic evidence only; no real device, webview or account was used.

## v6.11.6 — a shared device can be handed over, so a pause is never a dead end

### Release notes

The first fix (below) let a browser out of a *stale* review and let the person who typed the work back in. It did not cover the case reported next: **work left in the page by one account blocked sign-in for every other account on that machine**, with no action on the screen at all — only advice to "contact an authorized administrator", who is often the person locked out. A clinic tablet where the chief's session ended with unsaved work could not be used by the coordinator, or by anyone, until somebody remembered to sign back in as the chief.

- **The pause now always offers a way forward.** Every refusal carries `canHandover`, and the paused panel shows **Sign in on this device anyway**. It opens a panel that names the earlier account and what is being left: how many changes are already held for that account, what will be kept, what cannot be kept and will be discarded, and that the next session starts from the shared record rather than from the previous person's page. Nothing is replaced until **Sign in and leave it for its owner** is pressed.
- **What can be kept, is kept.** Before the handover the previous page's unsaved work is written to the browser-held box under **that account's** username, marked as not applied, so it is never attributed to the person who takes over. A box belonging to a different account is never replaced — the work that cannot be kept is counted instead of glossed over.
- **What cannot be kept is counted and recorded.** The handover writes an audit entry (`sync.device_handover`) with the owner and how much was kept or discarded, and the new session is told once, in a toast, what stayed behind. A handover that discarded anything says so in red.
- **The check step is not a shortcut for other accounts.** "Sign in and check held work" is offered to the owner of the box, or to a device with no page work of its own; another account with both a box and unsaved page work must take the handover. The handover flag cannot be smuggled in by the check step and vice versa.

### Build notes

- **Evidence.** `v6/test/held-work-signin.js` now **64 checks**: the shared-device pause names the owner, offers `canHandover` and leaks no content; the handover signs the next person in, keeps the chief's work in the box under `chief.synthetic` marked `refused`, records the audit entry with the owner, starts the new session blank (`visits` 0), clears the review, and says "nothing discarded" when it all fitted; a box belonging to somebody else is untouched and one change is recorded as discarded; another account cannot use the check step (`canResume` false, forced call still refused) while the owner still can; the panel renders with the owner and held count, cancel leaves the form as it was, and the confirm step re-posts the same credentials with only `handover:true`.
- **Negative controls, each run and reverted (all exit 1):** remove the handover route → *"the handover signs the next person in"*; stop preserving the work → *"the chief's work is kept in this browser under the chief's account"*; keep the previous page instead of a clean session → *"the new session starts from the shared record, not the previous page"*; skip the audit entry → *"the handover is written into the audit trail with what was left"*; stop counting discards → *"and the discarded work is counted in the record and the audit"*; remove the button → *"a device whose work belongs to another account offers the handover, not a dead end"*.
- **Also re-validated.** `v6100-sync-outbox.js` (109), `views.js`, `wiring.js`, `clinical-ui.js` (31), `v61.js` (616/616), `hosted-clients.js`, `one-live-source.js`, `session-and-single-client.js` (86), `offline-signin.js`, `v6103-entry-ui.js`.
- **Still open.** Held work is not replayed automatically: a box kept for its owner is a record that the work was not applied, not a way to put it back. The owner must re-enter it (or an administrator may inspect the box server-side). The handover does not ask for a typed confirmation, only a two-step panel — a determined person can still discard another account's page work deliberately, which is why it is audited. Synthetic evidence only.

## v6.11.5ag — the sign-in screen can no longer be left shut by held work

### Release notes

Reported from production: the sign-in screen said *"Sign-in is paused because work from an earlier session may not be confirmed. Keep this page and browser data open and contact an authorized administrator; closing or reloading may lose work."* — and **no account could sign in on that browser again**. The only way out was to close the tab, which is also the one action the message warned could lose the work it was protecting. The console showed the same state as *Work unconfirmed* / *Save outcome unconfirmed*.

- **A refused row is not an unknown outcome.** A `200` with per-row refusals was recorded as an unknown save outcome, which raised a permanent session-transition review. The server had answered plainly: those rows were not applied. Refusals are now recorded as refusals (`refusedWork()`), the chip reads **Refused — not saved**, and the console says what was refused and why. A status-code response (`401`, `403`, `413`, quota, validation) is now treated the same way: the rows in that request were not applied, and only a failure to *retain* the copy raises the transition warning.
- **A review flag protects something, or it is cleared.** `resolveStaleTransition()` clears the review when there is no held box, no work pending in the page and no storage failure — and says, once, that earlier unsaved work could not be recovered, instead of pretending it was saved. The flag no longer outlives the work it was raised for, and `attemptOutbox()` now closes it when every held chunk has a server receipt (it used to clear the outcome flag but leave the review, so the screen stayed shut).
- **Held work crosses the sign-in.** Instead of being told to find an administrator who cannot reach the browser, the screen offers **Sign in and check held work**: the same credentials plus one explicit flag. Held work is confirmed against the server by receipt — never resent — and cleared only when every chunk is proven. If a receipt cannot be found, the box and the review stay and the console keeps saying so.
- **Work still in this page belongs to the account that typed it.** That person may sign back in to finish their own save (the pull already refuses to replace pending local work); another account still cannot take it. The pause message now names the case it is in.
- **The page's own work is not the same as the box's.** A hold caused by a definite answer is marked `refused`, so a session that simply ended no longer reads as "may have been saved".

### Build notes

- **Evidence.** `v6/test/held-work-signin.js` (**40 checks**): refusal → no review, chip and message say refused, held copy described as a copy; sign-out over refused work warns but does not block the next sign-in, box byte-identical after it; a lost response is held as unknown, sign-in pauses with the offered step, a receipt per chunk clears box and review and says nothing was resent; an unconfirmed receipt keeps both and still lets the person in; a session that ends holds the work as not applied; unsaved work in the page admits its own account and refuses another; a stale flag clears with a notice; `attemptOutbox()` closes a review on confirmation and on an empty box; the sign-in screen renders the step only when it can be taken and re-posts the same credentials with only that flag.
- **One existing assertion changed deliberately.** `v6100-sync-outbox.js` asserted that a reloaded tab stays shut for *every* account after a transition warning. That is the defect reported here: with no box and nothing pending in the page, the earlier work is already gone from the browser and refusing sign-in protects nothing while stopping all clinical work. It now asserts that the reload does not resume the session or adopt a snapshot, and that the person is told the earlier work was not recovered. 109 checks still pass.
- **Negative controls, each run and reverted:** restore the blanket refusal → *"but that warning does not block the sign-in it was raised for"*; raise the review for refusals again → *"a refused row is recorded as refused, not as an unknown save outcome"*; stop marking a status-code hold as not-applied → *"a save that ends the session holds the work and knows it was not applied"*; drop the review clear on confirmation → *"a recovery check that finds a receipt for every chunk closes the review by itself"*; remove the same-account step → *"the same account is told the step exists rather than that it is shut out"*; remove the button → *"the paused screen offers Sign in and check held work"*. All exit 1.
- **Also re-validated.** `views.js`, `wiring.js`, `clinical-ui.js` (31), `v61.js` (616/616), `hosted-clients.js` (26), `one-live-source.js` (16), `session-and-single-client.js` (86), `offline-signin.js`, `client-login-and-themes-e2e.js`, `kv-recovery-and-autofeed.js`, `v6103-entry-ui.js`.
- **Still open.** Held work is never replayed automatically, so a box whose fate stays unknown must still be settled by a person: receipts can prove it landed, and nothing here can undo a duplicate if it did not. The transition warning is still tab-scoped (`sessionStorage`), so a different tab does not inherit it. Nothing here is a claim that an interrupted save reached the shared record. Synthetic evidence only; no real account or device was used.

## v6.11.5af — item 20: the audit trail says who wrote the entry, and refuses to be rewritten

### Release notes

- **The trail recorded whatever the reporter said.** The policy text on the audit screen has always read *"append-only and hash-chained; no role may edit or delete an entry"*, and the append-only half held. The attribution half did not: any signed-in writer could post an `audit` row naming **another person** — `actor:'chief.admin', action:'support.issued'` — and it was stored as if the chief had done it. A trail that records the reporter's claim is a report, not a record.
- **A browser can no longer decide how its row is attributed.** The server strips any `source`, `attestedAt`, `submittedBy`, `submittedRole` or `submittedAt` the patch carries and writes its own: `source:'client'`, `submittedBy` from the **session**, `submittedRole` from the session's role, `submittedAt` from the server clock. `source:'server'` is only ever written by the server itself, so a browser cannot launder a claim into an attested entry — the check confirmed a patch asking for server attestation is stored as a client claim naming the session that submitted it. Rows the server writes (`sync.patch_rejected`, `auth.logout`, device and account events) now carry `source:'server'` and `attestedAt`, including rows replayed from offline deltas, which are attributed to the delta's recorded author.
- **The claim is preserved, not hidden.** The `actor`, `action`, `detail` and the row's own hash stay exactly as reported. Hiding a claim would be worse than labelling it: a forged row is now visible as *chief.admin named, by a caregiver session*, and the screen says so.
- **A delete is refused by name.** It used to fall through as a silent no-op; a caller could believe the entry was gone. It now returns `audit_append_only`, the entry stays, and the refusal itself is recorded by the server. A rewrite cannot replace an entry either — a patch can only add another claim beside it.
- **The screen tells the reader which is which.** The audit trail gains an Origin column (*Recorded by the server* / the submitting session with *self-reported* / *origin not recorded* for rows written before entries were stamped), a *named by the reporter* marker where a self-reported row names a real person other than its submitter, and a foot that counts each kind. The same event arriving twice — the browser's own row and the server's stamped copy — is shown once. Local rows written by this browser are stamped by `AUDIT.append` with the session they were written under.

### Build notes

- **Evidence.** `v6/test/audit-attribution.mjs` (**22 checks**, hosted API) and `v6/test/audit-attribution-ui.js` (**14 checks**, the real `renderHistory` and `AUDIT.append`). Hosted API: a forged row survives as a client claim with the session's identity and role, no attestation timestamp, a server-clock stamp, and the claim intact; a second session stamps itself on a row claiming the same actor; a delete is refused `audit_append_only` with the entry present and the trail grown only by the server's own refusal record; a rewrite lands as a second self-reported claim beside the original; every role is still handed no shared trail and the absence is labelled. Screen: attested / self-reported / legacy rows are labelled distinctly, the misattribution marker appears once and never for `system`, the duplicate copy is shown once, the foot counts, local appends carry their session, a session-less append falls back to its actor, and `AUDIT.verify()` still passes with the added fields.
- **Negative controls, each run and reverted.** Storing the client row verbatim fails *"it is stored as a client claim, not as server attestation — server"*. Dropping the delete refusal fails *"a delete is refused by name rather than silently ignored — []"*. Stamping with the name the row claims fails *"the server stamps the session that submitted it, not the name the row carries — chief.admin vs fx-caregiver"*. Removing the local stamp fails *"a row appended by this browser records the session that wrote it"*. Making the Origin column always say server fails *"a server-written row is labelled as recorded by the server — 3"*. Removing the duplicate collapse fails *"a browser-written row names the session that submitted it and is marked self-reported — 0"*. All exit 1.
- **Also re-validated.** `views.js` (all renders), `wiring.js`, `clinical-ui.js` (31 policy groups), `v61.js` (616/616), `api-security.mjs` (31).
- **Still open.** Attribution makes a forgery visible; it does not make the trail tamper-evident against someone who can rewrite the stored register, because the hash chain is `fnv1a` and its `prevHash` is supplied by the same writer — the honest claim is "bytes unchanged since they were written", not "nobody could have changed them". Hosted browsers are still handed no shared history at all (`auditHistoryUnavailable`), so the Origin column is exercised on local and imported rows and the hosted trail must be read server-side. Rows written before this build carry no origin and are labelled as such rather than guessed at. Synthetic evidence only; no real account, patient or event was used.

## v6.11.5ae — items 2/18: an encounter is history, and a form belongs to the patient who signed it

### Release notes

- **Deleting a visit was allowed; deleting a verified form was not.** `clinicalPatchPolicy` refused a delete of a patient record once support had started (`clinical_history_retained`), and the form lifecycle refused the delete of a verified sheet, but nothing applied to `visits` or `encounters`: any clinical writer could delete a home visit and its summary with one patch, and the row left no history. Both are now refused with `clinical_history_retained`, and the row is returned unchanged in the state a client reads.
- **The half of the hazard that was still open.** The same writer who was refused the *delete* of a verified form could still **re-bind** it: `{patientId: other}` on an existing `formRecords` row moved a signed LMMK 001 sheet onto a different patient while leaving the row, its status and its verifier intact. That is worse than a delete, because nothing looks wrong afterwards. An encounter, a form record and a document upload now refuse a patient re-bind (`clinical_record_rebind_denied` / `form_patient_rebind_denied`) and an identifier rewrite (`…_identity_rewrite_denied`), for every status including `verified`. A sheet entered against the wrong person is **discarded and re-entered** — the existing lifecycle rule still allows discarding an unverified form — which leaves a gap in numbering but no evidence attached to the wrong household.
- **The rule is precise.** Re-stating the same patient on an update is not a re-bind (the client's re-intake loop rewrites a row's `cycleId` and re-sends `patientId`), an ordinary field correction is still accepted and stored, a new encounter can still be recorded, and collections outside the rule keep their existing behaviour. History is not a privilege: an MCM and a county administrator are refused the same delete. A refusal names the reason and does not echo the attempted values.

### Build notes

- **Evidence.** `v6/test/clinical-record-identity.mjs` (**36 checks**, hosted API): visit and encounter delete refused with the row byte-identical afterwards; re-bind and identifier rewrite refused for both; a form at draft/returned/submitted/verified cannot be re-bound or renamed, while the verified one's delete still fails by the lifecycle rule and an unverified one may still be discarded; a document cannot be moved; same-patient updates, field corrections and new records still work; `requests` deletion unchanged; MCM and county administrator refused alike; no echo, and the refused row still present in client reads. In `test:all`.
- **Negative controls, each run and reverted.** Not applying the rule fails *"visits: a recorded encounter cannot be deleted"* with an empty rejection list. Keeping the delete rule but removing the re-bind rule fails *"visits: an encounter cannot be moved to another patient"*. Giving the form its generic reason fails *"a draft form cannot be re-bound to another patient"* with `clinical_record_rebind_denied`. All three exit 1.
- **Also re-validated.** `api-security.mjs` (31), `clinical-api.mjs` (32 policy groups), `collection-authority.mjs` (21 governed collections), `cycle-file-api.mjs`, `volunteer-form-authority.mjs` (21 groups).
- **Still open.** Field edits to an existing encounter are still accepted and no correction trail exists for them — the audit records *that* a patch was applied, not what the earlier values were, so a silently rewritten summary remains possible. `formRecords` evidence is still a row in the shared state rather than server-owned storage, documents have no malware scanning or per-document audience, and nothing here is a clinical review of whether a recorded visit is accurate. Synthetic evidence only; no real visit, form, patient, account or device was used.

## v6.11.5ad — item 8: an admission ledger, so a closed episode is still answerable

### Release notes

- **The desk could answer one question and not the next.** The hospital desk lists the episodes that are **open now**. Once an episode closed, the only place its officer, outcome or cancellation reason existed was the patient card, one patient at a time — so "who discharged this patient, when, with what outcome, and who recorded the admission that was later cancelled" had no answer at the desk that asks it. The register gained a ledger: every episode the reader may see, newest admission first, with facility and ward, the admitting date and officer, how each one ended, and the days it lasted.
- **A cancelled admission stays cancelled.** The register distinguishes three endings — still open, discharged with an outcome, and cancelled because the record was made in error — and the ledger refuses to collapse them: a cancelled row reads **"Cancelled, not discharged"** with the officer and the stated reason, never an outcome. That distinction is the whole point of keeping the cancellation, and it is asserted by name.
- **Reads stay on patient visibility.** The ledger is filtered by `RBAC.patientVisible` per patient, exactly like the desk and the patient card, so an episode whose patient is outside the officer's county or area does not appear even when the episode's own fields name a facility the officer recognises. Patients with no episode at all are counted separately and described as unknown, not as outpatients.
- **It says what it is not.** The card repeats that this is CareLink's record of admissions and not the facility's, that a patient absent from it may still be in a bed, and it foots its own counts (open · discharged · cancelled · visible patients with no episode) and states whether it is showing all of them or the most recent N.

### Build notes

- **Evidence.** `v6/test/hospital-episodes.js` 56 → **74 checks**. New coverage: the ledger lists exactly the in-scope episodes; counts open/discharged/cancelled; orders by admission date; a closed row carries outcome, date, officer and the four days it lasted; an open row counts its days so far against a stated date; a cancelled row keeps its reason and has no outcome; a limit shows the most recent rows and the true total; the rendered card labels the cancellation, foots the counts and repeats the limits; the hospital desk page carries the ledger beside the open-episode summary; an episode for a synthetic third-county patient is absent, and a second role's ledger shows only what it may see.
- **Negative controls, each run and reverted.** Resolving patients without `RBAC.patientVisible` fails *"the ledger lists every episode in the reader's scope"* with 4 rows where 3 are expected. Rendering the cancelled row through the discharge branch fails *"a cancelled admission is labelled cancelled on the page, never discharged"*. Removing the card from the hospital desk fails *"the hospital desk page carries the ledger beside the open-episode summary"*. All three exit 1.
- **Also re-validated.** `views.js` (5,154 renders), `wiring.js`, `clinical-ui.js` (31 policy groups), `v61.js` (616).
- **Still open.** This is a screen over CareLink's own record; it is not the hospital's, cannot prove anybody is in a bed, and does not read a facility system. Whether a discharge outcome is clinically correct, whether a cancellation was justified, and whether the two-role seating for recording and closing is the right one remain reviewers' decisions. No real admission, facility record, account or device was used.

## v6.11.5ac — item 22: the permission catalogue was writable by the accounts it governs

### Release notes

- **The catalogue was application data.** `roles` had no governing capability on the generic patch path, so any signed-in account could create, rewrite or delete a role row in the shared state. That row mattered because the client resolved a role from the shared state **before** its compiled catalogue (`roleObj` read `db.roles`, then `db.customRoles`, then `ROLE(id)`): a forged `{id:'caregiver', perms:['*'], scope:{geo:'global'}}` redefined what **every** console in the installation was allowed to draw and decide locally, and an empty `perms` row hid controls an account does hold. A forged delete removed a role other accounts were working under. The server's own decisions were **not** escalated — they read compiled role sets, never these rows — and that disagreement is the defect: the client offered what the server would refuse, or hid what it would allow. `roles` is now server-owned (`role_catalogue_server_owned`) for every account including the chief, because the only writer is the server-side setup merge and a patch path that can rewrite the catalogue can be aimed at somebody else's session.
- **The custom-role list keeps its one real writer.** The development console's configuration rollback restores `customRoles`, so the system administrator may still write it; everyone else is refused by name (`role_catalogue_authority_required`), an explicit `role.manage` denial stops the administrator too, and a refusal records the reason without echoing the attempted permissions.
- **The client cannot be re-defined by what it receives.** `roleObj` now reads the compiled catalogue first and consults state rows only for ids the compiled catalogue does not define, so an installation's own custom roles keep working while a received row can neither widen nor narrow a compiled role. Final enrolment stays the MCM office's even under a wildcard row, and scope is not widened by a row that claims `geo:'global'`.
- **The screen shows the catalogue the checks use.** `renderRoles` reads `RBAC.catalogue()` (compiled roles plus custom roles with uncompiled ids) instead of `DB.db.roles`, and names any row that claimed a compiled id rather than displaying it as if it were the configuration in force: *"N role rows in the shared state were ignored … the compiled catalogue defines it, the server never reads these rows for authority, and the generic write path now refuses them."*

### Build notes

- **Evidence.** `v6/test/role-catalogue-authority.mjs` (26 checks, hosted API): six roles including the county administrator refused for `roles`; create and delete refused; the chief refused as well; five roles refused for `customRoles`; the chief permitted and the row stored; an explicit denial stopping the chief and removal restoring it; refusal without echo; nothing stored and nothing leaked into the state a client reads; a role-shaped write into `users` still refused. `v6/test/rbac-catalogue-integrity.js` (17 checks, real client resolution and role screen): a wildcard row grants nothing, does not widen county scope, does not bypass the MCM enrolment rule; an empty row strips nothing and does not demote the MCM; an uncompiled custom role still resolves and grants only what it names; the matrix lists compiled definitions, lists a custom role once, names the ignored row, and a clean installation shows no such notice. Both are in `test:all`.
- **Negative controls, each run and reverted.** Removing the server gate fails *"caregiver.nairobird cannot redefine a compiled role"* with an empty rejection list. Reverting `roleObj` to state-first fails *"an empty forged row does not strip a compiled capability"*. Reverting the matrix to `DB.db.roles` fails *"the role matrix lists the compiled definitions, not the forged row"*. All three exit 1.
- **Also re-validated.** `collection-authority.mjs` (21 governed collections), `api-security.mjs` (31), `clinical-ui.js` (31 policy groups), `v61.js` (616), `wiring.js`, `views.js` (5,154 renders).
- **Still open.** This is synthetic evidence only, and it closes one path: no real account, credential, device or independent security review was involved. Generic `users` writes remain available to account administrators (deliberately, for the account screens), an account administrator can still write user fields directly, delegation records are not server-approved grants, and the catalogue is still *described* by compiled code rather than by a server-side authority — whether a given seat should hold a given capability is a reviewer's decision, not this build's.

## v6.11.5ab — group A: an export leaves as the document that was issued, or it says it is not

### Release notes

- **The preserved copy was kept and then not used.** Item 9 hashed the printed report so an archived report could be shown as the document that was issued, and the archived view does exactly that. The Word export did not: `DOCEXPORT.report` ignored `REPORTS.preserved` entirely and rebuilt the report from current data for **every** archived record, prefixing the honest line *"Live reconstruction: current data, not a preserved historical report."* inside a file named `patient_figures-<county>-<date>.docx`. An officer filing that file has a Word document carrying the issued report's type, county and date, built from whatever the register says today, and nothing outside the document distinguishes it. The export now serves the **preserved** copy, and refuses rather than substitutes: `report_snapshot_integrity_failed` and `report_snapshot_absent` stop the export with a message saying a reconstruction would not be the document that was issued. Nothing is written to the browser and no `export.docx` audit row is recorded when it refuses.
- **The file and the audit trail now name the basis.** A preserved export is `…-v3-2026-12-04-preserved.docx` and its audit detail carries the version and the first 16 hex characters of the verified hash; an ad-hoc preview (no record id) is `…-current.docx`, is marked `preserved:false`, and its audit entry says *current data*. The returned object carries `preserved`, `sha256` and `version` so the caller does not have to re-derive which document it just wrote.
- **The figures CSV was named as the issued report and computed as today.** For an archived `patient_figures` report the "download current area figures" action wrote `LOMAMO-patient-figures-<periodKey>.csv` from live figures — the issued period in the name, this morning's numbers in the file. It now writes `…-<periodKey>-current-<date>.csv`, its first column is `Basis` and every row reads *Current data at YYYY-MM-DD — not the issued report (vN, period)*, and the `report.exported` audit detail says the same. The same basis column goes into the metadata CSV for the other report types. The capability is unchanged — current figures are still exportable — only the claim is corrected.
- **A verified report no longer carried a contradiction.** The archived view put *"This is a live reconstruction using current data, not a preserved copy of the report at generation time."* under **every** archived report, including the ones whose preserved copy had just been verified and labelled *"Preserved report … This is the document as issued, not a reconstruction."* The note is now gated on the copy actually being absent or altered, and the dead `buildReportDoc` call whose result was immediately overwritten by the preserved HTML is gone.

### Build notes

- **Evidence.** `v6/test/report-export-integrity.js` (25 checks, real report engine, real DOCX and CSV paths with the download seam captured): preserved export succeeds, its hash equals the stored hash, its bytes equal a DOCX built from the preserved HTML, the name says preserved and the audit row says which; an altered copy refuses `report_snapshot_integrity_failed` with nothing downloaded and no audit row; a missing copy refuses `report_snapshot_absent`; an ad-hoc export still works and is named `-current`; the CSV carries the basis column, the `-current-` name and the audit wording; a preserved page carries no reconstruction note while an altered one does, with its reason; another county's report and a role without the report capability are refused. In `test:all`.
- **Negative controls, each run and reverted.** Reverting the export to the live document fails the suite (exit 1, the export proceeds on a failed hash). Dropping the CSV `Basis` column fails *"its first column is the basis"* (exit 1). Making the reconstruction note unconditional again fails *"a preserved report page carries no live-reconstruction note"* (exit 1).
- **Also re-validated.** `report-snapshot-and-blank-forms.js` (24) and `views.js` (5,154 renders) unchanged and green after the view edit.
- **Still open.** This is code and synthetic evidence only. Physical printer output, preview sizing, real Word/Excel rendering of the downloaded files and real-officer filing behaviour remain untested, as does anything about whether the numbers in a report were right when it was issued — the hash proves the bytes did not change, not that they were correct.

## v6.11.5aa — group A: an inpatient-only sheet needs an episode, and the episode ledger needs its own authority

### Release notes

- **The rule existed and nobody asked it.** `inpatientOnly()` — the gate the episode model was written to provide — had one caller: its own test. The LMMK 020 inpatient sheet could therefore be submitted and verified, and the hospital desk printed it, while the patient's admission status was unknown. It now has callers: the sheet can be **recorded as a draft**, but it cannot be **submitted or verified** without an open admission episode for that patient. The refusal is `inpatient_episode_required` and the message says what to do: record the episode (facility, ward, admission date, the officer who saw the patient), then attest the sheet.
- **Unknown is not authorisation.** A discharged episode, a cancelled one, an episode for a different patient and no episode at all are all refused alike. Verification is the second attestation, so a sheet entered before this rule cannot be verified until an episode exists — deliberately, because the alternative is a verified inpatient record whose admission nothing supports.
- **The hole behind the gate.** Writing the gate showed that the `hospitalEpisodes` ledger itself was writable by **any** signed-in role through the generic patch path: a caregiver could open the episode that authorised its own sheet, and could delete or re-bind one recorded by an MCM. The ledger now has the authority its own client rule describes (`care.manage` to admit, `patient.discharge.approve` to close — `mcm` and `countyadmin` in this catalogue), is scoped to the patient's county and area, and refuses a delete (`episode_ledger_server_owned`), a patient rebind, an id rewrite, a second open episode (`episode_already_inpatient`), an admission without a facility or date and a discharge without an outcome. The admitting/discharging officer, the recording time and the update time come from the session, so a client cannot name somebody else or back-date the entry, and each write audits `hospital_episode.recorded` with no facility or clinical text.
- **The console says it before the server has to.** The forms workspace carries a line on the inpatient card: an inpatient sheet can be drafted, but it cannot be submitted or verified until the patient has an open admission episode. `FORMSX.submit` and `FORMSX.verify` refuse locally with the same code, and `FORMSX.inpatientEpisodeBlocker` is the single place both ask.

### Build notes

- **Evidence.** `v6/test/inpatient-issuance.mjs` (16 groups, hosted API against the synthetic clinical fixture) and `hospital-episodes.js` (47 → 56 checks over the real register, cards, desk and form controller). Both are in `test:all`. They cover draft-versus-attestation, an episode for the wrong patient, discharged and cancelled episodes, submission after the episode is opened, verification of a pre-rule sheet, the non-inpatient form types, an MCM refused by the same rule, refusals in the chained audit without content, and the ledger's own boundary (authority, scope, delete, rebind, rename, second open episode, outcome-less discharge, server-set officer and time).
- **Negative controls, each run and reverted.** Removing `inpatientEpisodeRefusal` fails *"an inpatient sheet cannot be attested without an episode"* with an empty rejection list. Removing `episodeWriteRefusal` fails the ledger check with an empty rejection list. Removing the client blocker fails *"but it cannot be submitted while admission status is unknown"* — the form submits and says *"Hospital inpatient submitted for verification."*
- **Also re-validated after the change.** `clinical-ui.js` (31 policy groups), `views.js` (5,154 renders), `v61.js` (616), `wiring.js` (219 controls, all handled).
- **Deliberately not claimed.** An episode is **CareLink's record, not the facility's**: it cannot read the hospital's system, cannot prove a patient is in a bed, and an MCM can still record an episode from a misread bed card — the gate then trusts that. A legacy submitted sheet with no episode is unverifiable until an episode is recorded, which is a deliberate interruption of work, not a bug fix. Episodes close by status and are never deleted, so a wrong record is corrected forward. The ledger roles are fixed to the two seats the catalogue grants today; a county that reorganises its clinical command must change the server set, and no screen manages episodes as a ledger (the console still writes them through the generic save). Older clients bypass the console guard but not the server gate, and none of this is evidence about real hospitals, real admissions, ward data, clinical correctness or device acceptance. Synthetic proof only.

## v6.11.5z — group A: a CHW's authority is a registration record, not a role label

### Release notes

- **The last role whose rights came from its name.** `chw` was simply a member of `FORM_CREATE_ROLES`: a seat that knew a password could enter any of the six paper forms, for any patient in the county, and nothing recorded whether the person was still a volunteer or who had registered them. A volunteer registration is now a record — cadre, the areas covered, the officer who registered the person, the dates — and it is the record, not the label, that authorises a form.
- **What a registered volunteer may do is stated, not implied.** A registered CHW enters **home-visit forms only**, for a patient whose **area is in the registration and whose county is the volunteer's own**. Assault, assessment and discharge forms stay staff tasks. An unregistered, incomplete, malformed or inactive registration enters nothing at all, and a registration that ends stops the same signed-in session on its next write.
- **The patient record decides the area, not the patch.** A volunteer that sends a spoofed `areaId`/`countyId` on the form record is refused by the patient's trusted county/area, and an unknown patient is refused rather than accepted as an orphan. Deleting an unverified draft it entered is still a `form.create` act; verification, re-opening and deleting a verified form remain `form.verify` acts that a registration never confers.
- **Recording a registration is itself authorised and audited.** The community supervisor or the county's clinical lead (`coordinator`, `mcm`, `countyadmin`, `chief`) may record a CHW registration **inside its own county**, for a `chw` seat only, in a patch that carries nothing but the registration. The registrar's name and both dates are taken from the session, so a browser cannot sign as somebody else or back-date a registration into a period it did not supervise; `volunteer` is an access-granting field, so a volunteer cannot register itself. Each recorded registration writes a `volunteer.registration_recorded` entry to the chained audit.
- **The console stops promising what the server refuses.** The forms workspace shows a volunteer its registration state ("Home visits only" or "Entering forms blocked" with the reason), offers only the form cards the registration covers, and refuses a draft or submission outside it before anything is written. The patient-row "Enter a form" chooser filters its list the same way.

### Build notes

- **Evidence.** `v6/test/volunteer-form-authority.mjs` (21 groups, hosted API against the synthetic clinical fixture: four volunteer seats — unregistered, registered, suspended, incomplete — plus a coordinator and a cross-county MCM) and `v6/test/volunteer-form-ui.js` (8 checks over the real shell and `FORMSX`). Both are in `test:all`. They cover refusal by reason, no durable row on refusal, the spoofed-area case, the task list, verification still refused, deregistration mid-session, the audit trail carrying no form content, staff roles untouched, and the registration path itself (server-set registrar and date, self-registration refused, out-of-county refused, field smuggling refused, non-CHW target refused).
- **Negative controls, each run and reverted.** Removing the server call (`const volunteerRefusal = ''`) fails *"an unregistered CHW enters no form at all"* with an empty rejection list. Removing the client guard fails *"an unregistered CHW cannot save a home-visit draft"* with *"Draft saved on this device"*. Dropping the `volunteerRegistrationOnly` exemption fails *"a coordinator records a volunteer registration"* with `not_permitted` — which is how the ordinary user-record rule was caught swallowing the registration patch.
- **Also re-validated after the change.** `collection-authority.mjs` (21 governed collections), `clinical-api.mjs` (32 policy groups), `views.js` (5,154 renders, including every CHW demo seat), `v61.js` (616), `wiring.js` (219 controls, all handled), `smoke.js` (25/0).
- **Deliberately not claimed.** Only `chw` exists as a volunteer role in this catalogue; `chv` and `chp` are accepted spellings for a future seat but no such role, screen or credential exists, so mapping "registered casual CHVs, CHPs" is **not** demonstrated — it is a name, not a tested cadre. There is no volunteer-registration screen: a coordinator records the registration through the account patch path, and no receipt, amendment history or expiry is kept beyond the record itself. An account administrator can still write any user field directly, so the server-set registrar and date only bind the narrow path. Registration does not grant any *other* authority (no verification, no hospital forms, no patient-level exception), and a volunteer's reach is the area list it was given, which may be wider than a real supervisor intended. Nothing here is evidence about real volunteers, real credentials, real supervision or device acceptance; older clients and direct generic writes from a `chw` seat are refused by the same server gate, but a cached client can still show a form the server will reject. Synthetic proof only.

## v6.11.5y — group A: a label beside a field is now a label for it, and every tab is announced

### Release notes

- **Two rendering passes, applied to the whole shell.** Every page in this codebase assembled its own rows of `class="tab"` controls and its own `<div class="field"><label>…</label><input>` blocks. Both looked right and read wrong: a screen reader met unnamed fields and unlabelled buttons with no statement of which view was selected. The shell now marks tab controls with `role="tab"` and `aria-selected` (from the `active` class each view already sets), and points each field's label at its control (`for`/`id`), leaving alone anything that already had a `for`, an `aria-label` or an `aria-labelledby`. Hidden inputs are not labelled.
- **A structural audit with a fixed floor.** `v6/test/accessibility-audit.js` renders the real shell for **every demo account across 65 views** (6,231 pages in this run) and asserts: no page repeats an element id, every field has a label, every button has an accessible name, every image has an alt, and every tab says it is a tab and whether it is selected. It also proves the two passes leave existing correct markup untouched and rename no action.
- **Three real defects fixed in place, not papered over by the pass.** The patient-register search box, the Settings account switches (the two `select`s and the demonstration-badge toggle) and the three inline fields on the Messages, Conditions, Finance and Import pages had no programmatic label at all; they now carry one. `personalToggle()` takes the setting's name so a switch is never anonymous.

### Build notes

- **Evidence.** The suite is in `test:all` and reports its own coverage (`6231 pages, 705142 buttons, 8140 fields`). Negative controls, each run and reverted: removing the label pass fails "every field has a label…" naming the households/costing/governance fields; removing the tab pass fails "every tab is announced…" naming the sheet nav's 37 tabs. Both restored, audit re-run green.
- **Also re-validated.** `views.js` (5,154 renders), `wiring.js` (every emitted control still has a handler; the passes add no action), `v64.js` (79/79), `smoke.js` (25).
- **Deliberately not claimed.** This sandbox has no browser engine, so nothing here measures **contrast as painted, real screen-reader output, keyboard order in a browser, 200%/400% zoom and reflow, touch-target geometry, or any device**. Those remain unmeasured, and the test's own header says so. Modals are rendered by a separate path and are not covered by either pass. `aria-controls` and roving tabindex are still absent: the panels have no published ids, so claiming a full ARIA tab pattern would be false.

## v6.11.5x — group A: a special budget line is versioned, and the spend behind it is summed

### Release notes

- **A figure in force is not edited, it is superseded.** `specialBudgetLines` records every version of a special budget line: a change appends a new row that names the version it replaced (id, version, amount), who set it, when, and why. Setting the same figure twice writes nothing; changing a figure that is in force without a reason is refused; the older rows stay readable. Amounts are whole shillings, in KES, inside a stated ceiling.
- **Spend is summed from the register, never typed.** For a county and month, spend is the total of the transactions already recorded, split into paid and open, with the amount that carries no receipt. The ledger compares the line in force against that spend, names the lines whose payments exceed the figure, and says plainly that neither side proves a payment.
- **The evidence report lists what is missing, by department.** For each recorded entry in the month: whether there is a receipt, whether there is a payment reference, and which department it belongs to — with the totals for both kinds of gap. It carries no patient identifier, name or clinical detail, and states that it is not an audit opinion, an approval or evidence that money moved.
- **The month boundary is stated, not forecast.** The page shows the days left in the month and the amount committed but unpaid. No figure is estimated; the only comparison is against the registered lines.
- **Authority and scope are explicit.** Setting a line needs `finance.budget.manage`; reading spend needs `cost.view` or `finance.view`; the evidence report needs `finance.report` or `cost.ledger`; every call is confined to the caller's county, and a line owned by a department is visible to that department, to finance and to cost-ledger holders only.

### Build notes

- **Evidence.** New `v6/src/special_budgets.js`, a budget-page section, and `v6/test/special-budgets.js` (41 checks, in `test:all`): caregiver refused authority, first version naming its setter, identical figure not re-written, change-without-reason refused, version 2 naming version 1, the earlier row retained, the highest version in force, unreadable month / negative / fractional / over-ceiling amounts refused, out-of-county refused, spend summing the fixture's transactions with paid+open reconciling, the no-receipt amount, line-narrowed spend, a caregiver reading their own county but not another, the ledger row and totals, over-budget naming, the month boundary's day count and committed figure, the evidence audit's capability requirement, its counts and department grouping, no patient identifier in the payload, its limit statement, department-line visibility, and the page carrying the ledger, the boundary and the evidence line above the unchanged unverified warning.
- **Negative controls, each run and reverted.** Removing the "changing a figure in force needs a reason" branch fails its assertion; removing the evidence capability check fails "a caregiver cannot read the evidence audit". Both restored, suite re-run green.
- **Also re-validated.** `views.js` (all renders), `v6110-monday-procurement-protocol` (the food policy groups), `v64.js` (79/79), `dev-restore-safety.cjs` with `specialBudgetLines` added to the record restore set.
- **Not acceptance.** This is a client-side ledger over the workspace document, not a server-owned double-entry system: it cannot stop an older client writing `budgets` directly, does not generate journals or postings, does not approve spending, and its reconciliation describes evidence rather than certifying it. The legacy `budgets` rows are untouched and remain labelled unverified. No real finance data was used.

## v6.11.5w — group A: admission status is a dated episode, not a form type

### Release notes

- **The hospital desk no longer says "unavailable" and no longer implies a form type is a bed.** There is now an admission episode register (`v6/src/episodes.js`): admitted on a date, at a named facility and ward, by a named officer; closed on a date with an outcome (recovered, referred, left against advice, died, other); or cancelled with a reason when the record was made in error. Every change appends to an ordered history.
- **Status is derived, never stored.** `categorize()` answers `inpatient` (an episode is open), `outpatient` (a closed episode exists and nothing is open), `deceased` (the last episode ended in death) or **`unknown`** — and `unknown` is the answer whenever there is no episode at all. A submitted `hospital_inpatient` or `hospital_outpatient` form is now labelled on the page as a historical form type, not admission status.
- **Inpatient-only support has one gate.** `inpatientOnly()` returns allowed only while an episode is open; every other case returns a refusal with a reason. Nothing in the register can be read as proof that a patient is physically in a bed, and the desk says its counts are not a ward census.
- **Recording is narrow on purpose.** Admitting needs `care.manage`, discharging needs `patient.discharge.approve`, both require the patient to be visible to the officer, and both are refused for a future date, a discharge before the admission, a second open admission, a second discharge, and an episode older than 400 days. A first discharge is not reopened; a mistake is corrected by a new episode or a cancellation.

### Build notes

- **Evidence.** New `v6/src/episodes.js` and `v6/test/hospital-episodes.js` (47 checks, in `test:all`): unknown-vs-outpatient for a patient with no episode, caregiver refused an admission, MCM records one with dates/names/history, inpatient-only allowed only then, a second open admission refused, unknown patient and unnamed facility refused, out-of-county refused, future and over-age admissions refused, discharge before admission / in the future / without an outcome refused, the closing discharge leaving the patient recorded as not an inpatient, a second discharge refused, a caregiver unable to close an episode, cancellation with a reason and its history, cancellation not repeatable, death recorded as an outcome, the desk's visible-only counts and unknown count, the patient card for a deceased patient (no admission action), an unknown patient (action offered to the MCM, not to a caregiver), the hospital desk page carrying the summary and the form-type warning, and the two actions end to end with audit entries.
- **Negative controls, each run and reverted.** Removing the open-episode check fails "a second open admission for the same patient is refused"; making a missing episode read as `outpatient` fails "a patient with no episode has an unknown admission status". Both restored, suite re-run green.
- **Also re-validated.** `views.js` (all renders), `wiring.js` (219 emitted controls, including the new episode actions), `dev-restore-safety.cjs` with `hospitalEpisodes` added to the record restore set. `clinical-ui.js` asserted the old blanket "Current admission status unavailable" line on the focal desk; it now asserts the episode summary, the unknown count and the form-type warning that replaced it, with its access-separation checks unchanged.
- **Not acceptance.** This is CareLink's register, not the hospital's: it cannot read the facility system and cannot prove a bed. The `programAdmissions` (foundation-supported hospitalization) record is untouched and is still the MCM's support record, not admission status. Nothing yet blocks food-bag or support issuance automatically — `inpatientOnly()` is the gate a caller must use, and the existing issuance paths have not been rewired to it in this increment. No real admission data was used.

## v6.11.5v — group A: the Monday meeting tracks each department's update, and only a chair decides it

### Release notes

- **A sitting now has a register of departmental updates.** Every registered department (16, including Hospital Coordination and International Data & Verification) either has an update for that meeting Monday or is listed as missing. The Medical & Clinical Services update is the dedicated hospital/clinical report: while it is missing the page says the sitting is missing the hospital ministry report, and the warning clears only when it is submitted.
- **Submission is the department's, the decision is the chair's.** An officer records an update for their own department; a chair or the county office can record another department's. Only a chair (`chief`, `president`, `director`, `program.admin`, `countyadmin`, `mcm`, `assistant` in that county) decides, with a **dated, named decision and their role**, and a **reason whenever the update is not accepted**. Holding is the only outcome a later decision can revisit; the first acceptance or refusal stands. A decided update cannot be decided again, and an update that was never submitted cannot be decided at all.
- **Amendments never erase.** Resubmitting the same text is recognised and changes nothing; a change keeps the wording it replaced (`corrections[].previousSummary`) and moves the version so a decision can be tied to the text it saw. A correction after a decision is flagged `amendedAfterDecision` rather than quietly rewriting the record the decision was taken on.
- **The only indicator is the registered status.** The page prints `N accepted · N held · N not accepted · N missing` and says, on the page and in the data, that this is not attendance, not a resolution and not a claim that the meeting processed anything. Nothing in the register can hold an attendance count or a figure, and the legacy "processed plan" remains labelled unverified.

### Build notes

- **Evidence.** New `v6/src/monday_updates.js` (rules + a page section) and `v6/test/monday-department-updates.js` (46 checks, in `test:all`): week normalisation (any day resolves to its Monday, an unreadable week refused), self-department-only submission, another department's update refused for an officer and allowed for a chair, short text and unknown department refused, out-of-county refused, identical resubmission recognised without a version bump, amendment keeping the replaced wording, chair-only decisions, reason required for held/refused, the recorded name/role/date, duplicate decision recognised, held→accepted with `supersedes`, accepted not reopened, deciding a missing department refused, author/chair-only corrections with the post-decision flag, the sitting register's counts and missing list, both hospital rows identified, the hospital warning clearing only when the clinical update arrives, the page's tab and wording, and the four actions end to end with audit entries.
- **Negative controls, each run and reverted.** Removing the chair check fails "a department officer cannot decide their own update"; dropping `previousSummary` from an amendment fails "an amended update keeps the wording it replaced". Both restored, suite re-run green.
- **Also re-validated.** `wiring.js` (every emitted control has a handler, including the four new actions), `views.js` (all renders), `dev-restore-safety.cjs` (27) with the new collection added to the record restore set, and `v6100-monday-procurement-protocol`, `meetings.js` and `v6110-monday-procurement-protocol` were not changed by this work.
- **Not acceptance.** The register lives in the workspace document, so the existing limits apply: it is not server authorization, an older client or a direct write can bypass these rules, and there is no receipt. There is no department-update deadline, no escalation for a missing update, no per-area bundling and no fair-selection mechanism in this increment — the drawn order that exists elsewhere in the Monday page is unchanged and is not presented here as a selection decision. Attendance, minutes and the legacy processed plan are untouched.

## v6.11.5u — group A: an unconfirmed setup survives the reload that used to forget it

### Release notes

- **The fence was in memory only.** When a commissioning attempt could not be verified — a refused request, a lost response, a workspace that changed mid-flight, or an accepted request whose health read disagreed — the page set `_setupUnconfirmed`. A reload erased it, and the setup screen was free to offer first-run setup again over an installation that may already exist. The outcome is now written to durable storage (`carelink.setup.unconfirmed.v1`, `{at, reason}`: no password, no username, no patient data) at the moment it becomes unconfirmed, and read back before anything is offered.
- **The refusal is on the function, not only the screen.** `completeFourStepHostSetup` reads the stored record and refuses, sending nothing, so a stale button, a deep link or a second tab cannot get past it. The setup screen discloses the same outcome on a reloaded page.
- **Only a confirmed commissioning clears it.** A verified hosted setup (health shows `setup: true`, not activated, workspace unchanged) calls `clearSetupUnconfirmed()`. Nothing in the interface clears the fence; an operator who has established that the shared installation is real signs in instead.

### Build notes

- **Evidence.** `v6/test/setup-staging-preservation.cjs` gained two blocks, driving the real functions and pages: a lost response writes the record (and the record contains no credential or username); a *second, freshly constructed page* over the same storage — the reload — reads it, starts with no in-page flag, refuses a new attempt with `/unconfirmed/`, sends **zero** requests, shows "Setup outcome unconfirmed" on its onboarding screen, and leaves retained data untouched; a confirmed commissioning leaves no record behind.
- **Negative control, run and reverted.** Restoring the in-memory-only guard (`if (this._setupUnconfirmed)`) makes the reloaded page's refusal succeed and its whole attempt fail with "did not match /unconfirmed/". Restored, green.
- **Also re-validated.** The other seven blocks of `setup-staging-preservation.cjs` (staging, pending-work refusal, no default credential, lost response, accepted-but-unverifiable, confirmed success, device-only commissioning) are unchanged and pass.
- **Not acceptance.** This is a browser-storage fence, not a server lock: the installation itself still accepts a `setup` POST if one arrives (the API refuses a root that already exists, which is the real boundary), and an operator who clears this browser's storage can attempt setup again — the server's existing-root refusal, not this record, is what protects a commissioned installation. No real commissioning attempt was made against a live installation.

## v6.11.5t — group A: public statistics survive differencing, not just small cells

### Release notes

- **A withheld figure cannot be recovered by subtraction.** `GET /api/public/statistics` now computes each figure from the register and puts it through three rules: a count of fewer than **five people** is never published; a **breakdown that has to hide one cell is withheld in full**, so a large county beside a small one cannot be subtracted to recover the small one; and a **total is never published beside a breakdown of the same people**. Period-over-period differences are not published at all, because two large released totals can still difference down to a handful of people.
- **A review cannot make a small cell publishable.** Publication still requires a named reviewer, a date and a stated basis per figure, and the Foundation still decides whether anything is released — the default remains *withheld*. When a figure is released, its value is returned with `reviewedBy`, `reviewedAt` and `basis`; when it is below the floor, the value stays `null` even though the review is recorded.
- **The payload states its own rules.** Every response carries `suppressionFloor`, `complementary.applied`, the complementary rule in words, `timeSeriesDeltasPublished: false`, the county breakdown's release state and the reason it was withheld or omitted, and `generatedAt`. No patient identifier, name or record is read or returned — only counts.

### Build notes

- **Evidence.** New `api/public-statistics.mjs` (pure, testable) and `v6/test/public-statistics-suppression.mjs` (27 checks, in `test:all`): floor at four/five, a counted zero versus a small cell, an uncountable value, one-small-cell breakdown withheld in full with the large cell suppressed too, two small cells hiding each other, all-large breakdown published, all-small breakdown showing nothing, no-review default, a released figure with reviewer/date/basis, an unreleased figure in the same response, a review that cannot release a small cell, a released county breakdown without its total, a mixed breakdown withheld with its reason, and the live endpoint (anonymous, then against a synthetic installation) including that no identifier appears.
- **Negative controls, each run and reverted.** Making the complementary rule publish the large cell fails "a breakdown holding one small cell is withheld in full" (`[100,null]`); letting a release override primary suppression fails "a review cannot make a small cell publishable". Both restored and re-run green.
- **Also re-validated.** `v6/test/public-statistics-governance.js` still passes unchanged: with no release, nothing is published and no static marketing number is printed.
- **Not acceptance.** The publication policy itself — what may be released and by whom — remains the Foundation's decision and is not made here; the mechanism is safe-by-default and unreleased. The floor is a single global number, not a per-figure policy, and there is no k-anonymity across combinations of breakdowns (two different released breakdowns could still combine); the county breakdown is the only partition implemented, and it is withheld when mixed. Counts are synthetic.

## v6.11.5s — group A: a handover is a dated, bounded grant that can be revoked

### Release notes

- **Delegation is no longer a set of flags.** The old model was a handover packet containing `supervisorApproved: true`, `relieverAccepted: true` and `status: 'active_reliever'`, typed by whoever created it — no date, no named approver, no end that anything enforced, no revocation, and no statement of what was actually handed over. A handover is now a record (`v6/src/delegation.js`) with **named duties** (an allowlist), **named ministry areas**, a **from/to window of at most 60 days**, a **named supervisor**, a **dated approval**, a **dated acceptance by the reliever**, a **dated revocation with a reason**, and an **append-only history**. Capabilities are never delegated: the old capability door returns a refusal that points at this workflow.
- **The rules that make it bounded.** The reliever cannot be the person on leave or the supervisor; the supervisor cannot be either of them; only the named supervisor or an HR approver may approve; only the reliever may accept; a second approval, acceptance or revocation is refused so the first date stands; a handover may only name areas that are actually the absent person's, so it cannot be used to widen anyone's reach; and a legacy packet grants nothing at all.
- **Access exists only inside the window.** `RBAC.patientVisible()` now consults active delegations: the reliever — who must already hold `patient.list` in their own role — sees a household only while the delegation is approved, accepted, inside its dates, not revoked, and the household is in a handed-over area. Status is computed from the record and today's date, so an expired delegation stops working overnight without a sweep; a revocation stops it on the next check.
- **The reliever's screen says so.** A banner on every page names the colleague being covered for, the last day, the supervisor and the areas ("You are covering for … until …: 2 duties in 1 area"), and disappears with the delegation.
- **The pages are real.** *Delegation & Role Handover* lists the delegations a person is on leave for, relieving, or supervising, with Approve / Accept duties / Revoke actions; *Delegation review* reads the same records; retained legacy packets are shown separately as history that carries no authority.

### Build notes

- **Evidence.** New `v6/test/leave-delegation.js` (44 checks, in `test:all`) drives the real module and pages: every create/approve/accept/revoke refusal, the dated approval and acceptance, expiry before/after the window, the area bound (in-area visible, another area not), the duty bound, the banner text and its presence/absence on the shell, immediate revocation, first-date-wins, the ordered history, a legacy packet granting nothing, capability delegation refused, and the four page actions end to end including the audit entries.
- **Negative controls, each run and reverted.** Removing the delegation consult from `RBAC.patientVisible()` fails "inside the window, the reliever can see the handed-over household"; removing the revoked check from the computed status fails "revocation takes effect immediately, not at the end date". Both restored, suite re-run green.
- **Existing tests updated to the stronger behaviour, not weakened.** `v6/test/handover-containment.js` asserted the old "Handover creation and acceptance paused" warning; it now asserts the real workflow page, that legacy packets are labelled *not authority*, and — unchanged — that stale actions and client grants change no stored record and grant no capability. `v6/test/v64.js` test 10 asserted the same paused wording and now asserts that the placeholder is gone and the real page is what renders; its EPPH leave-ledger checks are untouched.
- **Also re-validated.** `wiring.js` (every emitted action handled), `views.js` (all renders), `modals.js` (67 paths, 28 report documents), `smoke.js` (25), `v60.js` (175), `v66.js`.
- **Not acceptance.** No server-side delegation: the record lives in the same database (and, on a hosted installation, the shared document, where the existing write fence applies), so a hostile operator who can rewrite the whole document can also rewrite the grant. Only record visibility is enforced by a duty today; `visits.record`, `support.issue`, `reports.view` and `care.command` are recorded as the scope of the handover and their write paths are not yet gated by them — stated here rather than implied. No real leave, staff or roster data was used.

## v6.11.5r — group A: a report is preserved with a content hash, and an empty report says it is blank

### Release notes

- **An issued report is kept as the document that was issued.** `REPORTS.generate()` now stores the printed document with its version and a SHA-256 content hash. Opening an archived report shows that preserved document with "Preserved report · generated … · v… · content hash … verified", instead of rebuilding it from whatever the register says today. Re-issuing the same report makes version 2 and leaves version 1 exactly as it was. A preserved copy that no longer matches its hash is refused and the page says **Live reconstruction**, names the reason, and never presents the altered content as the issued document. If no copy could be stored (no printable document, or above the 512 KB preserved-copy limit), the record says so.
- **A report with nothing behind it says so.** Every printed report now carries `data-report-blank` and, when the register, visits, requests and expenditure for that period and scope hold nothing, a **Blank form — no records in this period** notice at the top of the page: "the figures below are the empty form, not a measured zero; they must not be read as results." The notice is injected once, in `buildReportDoc`, so no single report builder can omit it. The issued record also records `blank`.
- **The archive page no longer describes every record as a reconstruction.** It states that reports issued from this build keep a preserved copy verified against a hash, and each row shows whether the copy is stored and hash-verified.
- **A real content hash.** `sha256Hex()` (synchronous SHA-256, UTF-8) is now in `core.js`, checked against the standard vectors (`"abc"`, the empty string). `fnv1a` remains what the local audit chain uses and is not presented as a substitute.

### Build notes

- **Evidence.** New `v6/test/report-snapshot-and-blank-forms.js` (24 checks, in `test:all`): SHA-256 vectors; a preserved copy equal to the printed document; version and hash on the archived page; re-issue leaves the earlier copy untouched; a tampered copy fails its hash and the view refuses it as preserved while saying why; a report without a copy is labelled as such; the blank-form sweep builds **all eleven report types** on an empty register for an account that holds each report's capability and requires the blank notice, the words about an empty form, and no `NaN`/`undefined`/`[object Object]`/`>null<`; the control (same report, register holds records) has no blank notice; generating on an empty register marks the record blank and the preserved document carries the notice.
- **Existing test updated to the stronger behaviour.** `v6/test/report-layout-provenance.js` asserted the old "metadata only, live reconstruction" wording; it now asserts the preserved document, the hash on the page, and that the archive names the preserved copy. The guarantees it was protecting (no generic preview or CSV for a missing/unauthorised id) are unchanged and still asserted.
- **Negative controls, each run and reverted.** Removing the snapshot from `generate()` fails "issuing a report stores a preserved copy"; removing the digest comparison in `preserved()` fails "an altered preserved copy fails its own hash"; removing the blank notice from `buildReportDoc()` fails the blank sweep for all eleven types. All restored and re-run green.
- **Also re-validated.** `report-layout-provenance.js`, `report-period-labels.js` (25), `v6102-weekly-indicators.js` (54), `referral-report-containment-ui.js`, `smoke.js` (25) and `v60.js` (175) pass.
- **Not acceptance.** The preserved copy and its hash live in the same local document as the report index, so an operator able to rewrite both could rewrite the pair: this detects alteration of a document against the record, not a hostile custodian. Hosted installations still pause the report archive entirely (`archivePaused()`) pending the privacy review, so nothing here turns the archive on; the snapshot path is exercised on the device-only archive. The 512 KB limit means a very large register report is not preserved and says so.

## v6.11.5q — group A: the care-cycle file is sealed, citable and its access history is append-only

### Release notes

- **A care-cycle file is now an issued document, not a fresh calculation.** Each open seals a manifest with an id, a per-patient version, a SHA-256 digest over its content and a named issuer (account, role, device). Issuing the same patient again makes version 2 and leaves version 1 exactly as it was, so a file that was discussed in a meeting can be cited and re-read later without the record having quietly moved underneath it.
- **Re-opening is by id, and refuses to serve an altered file.** `GET /api/care/cycle-file?id=…` returns the stored payload only while its digest verifies. A stored file that no longer matches its digest is refused with `409 cycle_file_integrity_failed`, the altered content is not served, and the attempt is recorded — in the access history and in the audit trail.
- **The access history is append-only and attributable.** Every open records the manifest, person, role, device, time and outcome, with a sequence number and a hash chain (`prevHash` → `hash`). An altered, reordered or removed entry stops both issuing and re-opening with `503 cycle_file_audit_integrity_failed` rather than continuing from a laundered history. A pre-existing, unchained history from an older build is sealed into the first chained entry, so it too cannot be edited afterwards; the number of unchained entries is reported rather than hidden.
- **Nothing is claimed that was not saved.** If the sealed file and its access entry cannot be saved to the shared source, the issue fails with `503 cycle_file_not_saved` instead of handing back a file the source does not hold. Attempts by somebody outside the patient scope remain a 404 and write no access entry, so the endpoint is not an existence oracle.

### Build notes

- **Evidence.** New `v6/test/cycle-file-sealing.mjs` (29 checks, in `test:all`) drives the real handler behind the clinical fixture: issue, re-issue, re-open by id, scope refusal, attribution of each access entry, chain order and sequence, a tampered payload (refused, recorded, not served), an altered entry (issue refused), a removed entry (re-open refused), and the legacy-prefix seal. `v6/test/cycle-file-api.mjs` still passes unchanged.
- **Negative controls, each run and reverted.** Removing the digest comparison serves the altered file (`200`) and fails "a stored file that no longer matches its digest is refused"; removing the chain check in the write path fails "an altered access entry stops a new file being issued". Both restored, suite re-run green.
- **Not acceptance.** There is no archive/WORM storage, no signature or timestamping authority, no retention schedule enforcement and no independent custodian: this is a digest and a chain inside the same database, and an operator able to rewrite the whole document could rewrite both together. The chain is verified on every access, which is bounded at 5,000 entries and refuses rather than truncates at that limit. Real clinical content and a real archive were not used.

## v6.11.5p — group A: search and assistant results are records, and an acknowledgement is only a receipt once the host has it

### Release notes

- **Search and the assistant now check the record, not just the collection.** Hospital requests were filtered by the request row's own county and area, so a row that disagreed with the register it points at — a household moved after the referral was written, a stale or mis-filed row, a request naming a patient who is no longer there — could be found and summarised by somebody who cannot open that household. `repo.requests()` now drops any request whose patient the person cannot see, and `repo.search()` repeats the check on each returned result. `repo.search()` is the single search path used by the header search box, so the popover and the assistant read exactly the rows the person is entitled to.
- **Notice receipts no longer vanish, and are no longer counted as delivered before they are.** `seen` and `acknowledged` are per-person and add-only: a second acknowledgement keeps the date of the first (it is evidence of when the person first read it), and a host refresh now carries receipts across instead of replacing the document that held them. A receipt made while the host copy does not contain it is marked **awaiting the server**, counted separately in the author's receipt view (`1 awaiting the server`), and reported as pending to the person who acknowledged. It clears only when a host copy actually contains it. The acknowledgement toast says which of the two happened.
- **Opening a notice is a read, not an acknowledgement.** Both are recorded with the time they first happened; neither is claimed as delivery to anyone.

### Build notes

- **Evidence.** New `v6/test/record-scoping-and-notice-receipts.js` (30 checks, in `test:all`) builds a request that names an out-of-area household while every field the collection filter reads says the caregiver's own area, then asserts the caregiver's collection, the search helper, the search popover, and the assistant's context and hospital answer all omit it, while a leadership role still sees it; an administrative row without a patient is not over-filtered; a request naming a patient absent from the register is hidden from a scoped role. For notices it drives pending → confirmed → second-acknowledgement-keeps-the-date, a host copy that lacks the receipt (carried forward, still pending), a host copy that has it (confirmed, marker cleared), and the real `DB.adopt()` path.
- **Negative controls, each run and reverted.** Removing the per-record filter from `repo.requests()` fails "its request no longer appears in the collection the caregiver may read"; removing `ANNOUNCEMENTS.carryReceipts()` from `DB.adopt()` fails "adopting a fresh host copy keeps the receipt and its pending marker". Both restored, suite re-run green.
- **Also re-validated.** `smoke.js` (25), `ai_and_export.js` (10), `scoped-announcements.js` (44, extended by the pending fields without changing its rules) and `search-session-containment.js` (still green).
- **Not acceptance.** The host is simulated by a second copy of the document in the same process: no real multi-device receipt race, no host rejection of a receipt, no delivery to any person, and no server-side announcement workflow. The audience is still resolved on read from the local register; a person who transfers between the send and the read is resolved by the current register, and the author's receipt view reports current recipients, not former ones.

## v6.11.5o — group A: the session fence finished across instances, and the pre-save write closed

### Release notes

- **A write is committed only by the session that owns the account, even when a second server instance answered first.** The lease was read for the write fence through a three-second per-process cache, so an instance that had not been asked recently could accept a commit from a session another instance had already taken over. The fence now reads the lease on the writable primary every time (`sessionLeaseState(..., { fresh: true })`); reads, heartbeats and the lease writes themselves still use the cached answer and pay nothing new. The added cost is stated as a measured test rather than assumed: one lease read per accepted write, a second write inside the cache window reads again, and a state poll reads none.
- **The reference-master upload no longer leaves a chunk behind on a refused request.** `master-import/chunk` writes its 24-hour KV chunk *before* the state save, so the state-save fence could only refuse the save after the chunk already existed. The chunk path is now fenced first: a superseded session gets `401 session_superseded` and no chunk key is written; the same chunk from the restored owner is accepted and is the only key written.

### Build notes

- **Evidence.** `v6/test/session-and-single-client.js` now runs **86 checks** (was 72 before this group). The fence probes no longer sleep: they demand enforcement on the very next commit. Two separately evaluated copies of `api/index.js` (`loadSecondHandler()` in `v6/test/api-host-harness.cjs`, imported as `api/index.js?instance=<tag>` to defeat the module cache) share one synthetic KV, so an instance holding a cached owner refuses a superseded session. The upload probe moves the synthetic installation into the post-setup, pre-activation window, opens a real upload, attempts the chunk under a foreign lease, then restores the root and the lease.
- **Negative controls, each run and reverted.** Removing `{ fresh: true }` from `assertActingSessionOwnsLease()` fails "a write is refused while another session owns the account lease" (the cached owner is accepted, `200`); removing the chunk-path fence fails "and no chunk key was written by the refused request". Both were restored and the suite re-run green.
- **Also re-validated.** `node v6/test/api-security.mjs` (31 checks), `npm run test:kv-bandwidth` (16 checks) and `v6/test/v6110-signin-wire-cost.mjs` (5 KV round-trips on the sign-in stage) still pass.
- **Not acceptance.** No real multi-instance deployment, no server concurrency or response-loss race, no multi-tab browser race and no live-host check was possible here: the second instance is a second evaluation of the same file in one process, sharing one synthetic KV. Reads remain unfenced by design (documented, and asserted as such). `presenceKey` writes and the lease writes themselves are intentionally outside the fence.

## v6.11.5n — staged commissioning, a guarded offline shell and a restore helper that does nothing by default

### Release notes

- **Commissioning no longer rewrites the device before the request.** First-run setup used to `DB.reset()` the live document, install the new register and write it to local storage *before* sending `api/setup`, then restore an old snapshot when the request failed. Another tab's edit, or anything typed while the request was in flight, could be destroyed by that snapshot. The candidate installation is now built in a detached document: the live workspace and device storage are not touched at all, so there is nothing to roll back. A hosted installation never adopts its own candidate - the shared source is the only authority - and a device-only installation writes once, at the end, after the same unchanged-workspace check.
- **Commissioning refuses to run underneath a session or held work, and never retries an unconfirmed outcome.** Setup is refused while anyone is signed in or work is pending, refuses without an explicit Chief password (the old default `TempSetup#2026!` is gone), and fences its own outcome: a lost reply, a refused request or a health read that cannot verify the commission marks the attempt unconfirmed, blocks the next attempt, and says so on the setup screen instead of re-offering a fresh-looking first run.
- **The offline shell only caches the app, and only when it is the app.** `public/sw.js` now caches a live shell only when it is a same-URL `200`, not redirected and `text/html`; serves the cached shell only for the three entry paths, never for a download, deep link or failed document; passes a live 3xx/4xx through instead of masking it; reads only its own versioned cache; and refuses to activate a worker whose shell could not be stored, leaving the older working shell in charge. Cache bumped `carelink-shell-v33` → `v36`.
- **The paused offline credential can no longer renew or be half-erased.** `touch()` is now a no-op, so a legacy record cannot silently extend its own shelf life while offline sign-in is paused. `forget()`/`forgetAll()` still erase (a user asking to forget a device must be obeyed) but refuse to rewrite a document they could not parse, and `recordFor()` only accepts a record with non-empty string digest and salt.
- **`tools/dev-restore.sh` does nothing unless told exactly what to do.** It defaulted to one particular arena branch and ran a mixed reset plus `npm ci` unbidden; run in a checkout that had moved on, that repointed HEAD and deleted `node_modules`. The default is now a read-only diagnostic; `--apply <branch>` moves HEAD and the index only (`--mixed`, working tree untouched) and `--install` is a separate explicit step. A branch argument without `--apply` is refused.

### Build notes

- **Evidence.** `v6/test/setup-staging-preservation.cjs` (new, in `test:all`) drives the real setup function: pending-work and session refusals send nothing, the candidate carries no client-side password hash, an in-flight edit and another tab's write survive an accepted response, a lost reply and an unverifiable success are fenced and disclosed, a confirmed success leaves the live document untouched, and device-only commissioning still commits once. `v6/test/service-worker-behaviour.js` grew from 14 to **28 checks** and `v6/test/service-worker-http.cjs` (new, in `test:all`) drives the worker against real loopback HTTP so redirect/206/JSON responses are rejected as shells by real fetch metadata. `v6/test/dev-restore-safety.cjs` (new, in `test:all`, 27 checks) builds throwaway repositories and proves staged/unstaged/untracked/ignored content survives, that `--apply` moves HEAD to the remote tip without rewriting the working tree, and that refusals change nothing. `v6/test/offline-signin.js` was extended to pin non-renewal, single-account erasure and refusal to rewrite an unreadable store.
- **Negative controls, each run and reverted.** Removing the app-navigation scope, the 3xx/4xx passthrough, the install shell guard, the cacheable-shell test or the own-cache lookup each fails its named service-worker assertion; removing the pre-request staging, the unconfirmed fence, the pending-work guard, the explicit password or the unconfirmed banner each fails its named setup assertion; restoring the old restore script fails the restore-safety suite.
- **Re-validated after the change.** `node v6/test/v66.js` (75), `hosted-clients.js` (26), `session-and-single-client.js` (72), `hosted-e2e.js`, `kv-recovery-and-autofeed.js`, `reference-master-e2e.js`, `client-login-and-themes-e2e.js`, `v665-ux-nav-login-e2e.js`, `v670-strategic-governance-workspaces-e2e.js` and `canonical-host.js` all pass with the staged setup and the guarded worker. One legacy fixture needed a change of state, not of meaning: `v66.js` test 8 now clears the session the earlier tests left behind, because first-run commissioning refuses to run beside an active sign-in.
- **Not acceptance.** Synthetic handler, storage and loopback checks only: no real browser multi-tab race, no server concurrency or response-loss test, no real device, no OEM backup transfer, no authorized-workbook comparison. The unconfirmed-outcome fence lives in page memory and disappears on reload or in another tab; retrying from a fresh page is still possible, and only the shared installation's own state stops a second commission.
- **Recorded deployment v6.11.5n.** Merged to `main` as pull request #143 (`65d74ff`); Vercel production deployment `dpl_95KPsqrWcQ5suErUG7u14tRrPN3c` finished `READY` and `PROMOTED` for that commit on the development, testing and demonstration target described under *Deployment designation*. The live host was not fetched from this environment (outbound access was limited to the repository hosts), so the served pages were not re-verified over HTTP after promotion.

## v6.11.5m — a refused takeover hands the account back, and writes are lease-fenced

### Release notes

- **A takeover that loses its race no longer strands the account.** The takeover released the earlier browser's lease before it could reserve its own; if its commit then lost the compare-and-set, the account was left with no owner — the earlier session stayed valid and the next ordinary sign-in was accepted beside it, so two browsers were usable at once. The earlier lease value and age are now handed back when the replacement cannot be reserved or committed, and the refusal says the earlier session was not confirmed.
- **Writes are fenced by lease ownership.** `saveCloudState()` verifies on the writable primary that the acting session still owns the account lease before any shard, manifest or root write. Another owner receives `401 session_superseded` and nothing is saved; a free or lapsed lease may be re-taken by the still-valid session so a window whose exit release fired is not locked out; an unreadable store fails closed. One cached lease read is added per writing request, named in the bandwidth fixture rather than hidden.
- **Every separately scanned Android domain is excluded.** AOSP scans root, files, databases, shared preferences, their device-protected equivalents and external storage separately, so root-only exclusions were not enough. Both policies now exclude nine domains, with a Python check (30 negative controls) registered in `test:all`.

### Build notes

- **Evidence.** `v6/test/session-and-single-client.js` (72 checks) drives both takeover commit orderings behind one-shot primary barriers, keeps the current/retired token matrix, adds valid-body write probes and the write fence (foreign lease refused with the root unchanged, reads still served, free lease re-taken). Both new behaviours were disabled in turn as negative controls and each failed the expected assertion before being restored.
- **Reconciliation.** Production deploys `main`, which advanced separately on a partially different architecture. This change is a controlled port of the session-safety work and the Android policy onto current `main`; the rest of the older branch is preserved in Git at `29fb9b4` and still needs individual re-application. See `docs/audit/MAIN-137-INTEGRATION-REVIEW.md`.
- **Not acceptance.** Synthetic handler/KV checks only: no real device, OEM transfer, multiple-instance/failover, in-flight replacement or authorized-workbook privacy check was performed.
- **Recorded deployment.** Merged to `main` as pull request #140 (`a63f853`); Vercel production deployment `dpl_CTkm36dgY6ALFZrZV7YNSi4nyJTK` finished `READY` and `PROMOTED` for that commit on the development, testing and demonstration target described under *Deployment designation* below. The live host was not fetched from this environment (outbound access was limited to the repository hosts), so the served pages themselves were not re-verified after promotion.
## Deployment designation

The hosting platform calls the Vercel `main` target **production**, and every
verified merge is intentionally captured there as the shared CareLink system.
For this project that target is presently the **development, testing and
demonstration system**. Its label and a successful deployment do not mean
clinical, operational or public-production acceptance. The system becomes fully
production only after the remaining development features and their applicable
privacy, security, clinical, backup/recovery and real-device acceptance gates
are completed and recorded.

## v6.11.5j — exercise retired tokens beyond the main state read

A takeover already recorded the losing signed session ID in the same cloud-state
write and the session test already proved the older browser could not read
`/api/state`. That was not enough evidence that a route added later would not
accidentally treat a superseded browser as current authority.

`v6/test/session-and-single-client.js` now uses the real API handler, its real
KV contract and the retired browser's same device proof to make a representative
route matrix after takeover. It denies the old token before active snapshot and
delta reads, scoped collection and receipt lookup, equipment boundary,
credential export, device/audit administration, heartbeat, generic state write,
care command and administrative mutation. The test records the serialized cloud
snapshot before the probes and proves it is byte-for-byte unchanged afterward.
The session suite is now **54 checks**. It also drives a stale `auth/logout`
retry after takeover: the endpoint may acknowledge that idempotent cleanup, but
its compare-and-release cannot free the newer owner's lease or alter shared
state. A negative control replacing that compare-and-delete with unconditional
lease deletion makes the newer browser's next activity beat fail the named
owner-lease assertion. Removing revocation enforcement from a route likewise
makes that route return a successful response or changes the snapshot, causing
its named check to fail.

Disabled workspace-flow routes return route-hiding 404 before any database read;
the test proves a retired token cannot turn those into success but does not claim
that as an enabled-route revocation test. This remains a representative
source/handler test, not a complete future-route inventory, enabled-production
referral-flow proof, in-flight-request analysis, device acceptance or
privacy/security approval. Browser closure also remains best effort only.

## v6.11.5k — keep the legacy sync client out of generated artefacts

`v6/src/sync.js` remains in the repository for the older standalone-server
lineage, but the selected hosted and Capacitor bundles use `sync6.js`. Replacing
the modern client accidentally would undo the current signed-session and paused
legacy-outbox behavior without necessarily breaking ordinary source unit tests.

`v6/test/bundle-boot.js` now checks the test module fixture plus both production
assemblers (`tools/sync-lovable.mjs` and `v6/build.py`) for exactly one
`sync6.js` and no legacy `sync.js`. It boots each generated HTML artefact and
requires the modern client marker, receipt-only `attemptOutbox()` path, explicit
session-release methods and the absence of legacy open/end-session methods. The
bundle boot gate is now **45 checks**. Adding legacy `sync.js` to one builder or
removing the public artefact's `sync6` marker fails its named assertion.

This is an assembly regression guard, not offline security or migration. It
cannot encrypt existing browser work, recover an ambiguous operation, revoke an
older downloaded artefact or make the legacy local outbox clinically safe.

## v6.11.5g — contain the Capacitor wrapper before it contains data

The Foundation-selected Android project is `android/`, the Capacitor wrapper —
not the separate Kotlin preview. Its manifest left `android:allowBackup` at the
Android template default of `true`. That can copy WebView/browser cache or held
work into a device/cloud transfer precisely while native identity, encrypted
offline storage and safe sync are still unbuilt.

The application now explicitly sets **`android:allowBackup="false"`** and
**`android:usesCleartextTraffic="false"`**. The new
`v6/test/capacitor-android-containment.js` (7 checks, in `test:all`) also pins
the minimal current Android surface: bundled public assets, Internet-only
permission, non-exported app-ID-scoped FileProvider, and no Capacitor debug
server/cleartext-navigation escape hatch. Re-enabling backup fails *"Android
backup is explicitly disabled rather than left to a platform default"*; removing
the cleartext restriction fails *"the wrapper explicitly refuses cleartext HTTP
transport"*.

This is deliberate containment, **not** a claim of Android readiness. The
wrapper still needs native authentication, reviewed cross-origin transport,
managed-device/trusted-time offline authorization, encrypted scoped storage,
safe sync/recovery, signed release and real-device accessibility/hardware tests.
No Android SDK is available in this editing environment, so Gradle compilation
and installation remain user-side acceptance work.

## v6.11.5i — make Android backup exclusion explicit on every supported policy path

The selected Capacitor wrapper targets SDK 36, but had only the broad
`android:allowBackup="false"` switch. That is the primary control, yet it left
no explicit full-backup or Android 12+ cloud/device-transfer exclusion policy
in the source. The wrapper has no approved encrypted per-account vault,
offline authorization or recovery path, so WebView/browser state, held work and
future files must not enter data extraction through a platform-default path.

The manifest now references `@xml/backup_rules` and
`@xml/data_extraction_rules`. Both rule sets exclude the app, device-encrypted
and external roots; the latter applies the same exclusions independently to
`cloud-backup` and `device-transfer`. The containment test now has **12**
checks: target SDK 36, both manifest resources, the legacy policy, cloud
backup and device transfer are all pinned alongside the existing backup,
transport, permission, provider and app-ID checks. Removing the Android 12+
manifest reference or one device-transfer exclusion fails the named test.

This is source-level defense in depth, not proof of the APK's merged manifest
or OEM-specific extraction behavior. No Android SDK/Gradle wrapper/device is
available here. It also does not create encrypted storage, native login, safe
sync or release approval.

## v6.11.5h — make the real Android smoke test assert the real app

Review of the selected Capacitor wrapper found that the template instrumentation
test was still asserting `com.getcapacitor.app`, while Capacitor configuration,
Gradle, namespace and `MainActivity` all identify the actual application as
`com.lomamofoundation.org`. This would turn a routine Android instrumentation
run into a false failure before it tested any app behavior.

The smoke assertion now expects `com.lomamofoundation.org`. The Android
containment gate now has **eight** checks and makes the Capacitor config, Gradle
application ID/namespace, activity package and instrumentation assertion agree.
A control that restores the template assertion fails the named package-agreement
check. The test is source-level evidence only: Android SDK/Gradle execution,
installation and device behavior remain unrun and required before release.

## v6.11.5f — resolve the dependency advisory; make the open gates truthful

**Dependency evidence.** Both `npm audit --omit=dev` and the full audit found
one low-severity transitive advisory: `minimatch@11.0.9`, reached through the
production dependency chain `@capacitor/cli → rimraf → glob`. The lockfile now
resolves **`minimatch@11.0.10`**, the non-breaking fix. Fresh production-only
and full audits both report **0 vulnerabilities**; `npm ci` reproduces the lock.
This is dependency hygiene, not a clinical, privacy, legal or device-security
approval, and it must be repeated when dependencies change.

**Open-item correction.** The user-facing pending list still told an operator to
sign in online, tick *Remember this device*, turn the radio off and sign in
offline. That is no longer a valid acceptance step: hosted offline sign-in is
deliberately unavailable because it lacks managed-device proof, trustworthy
24-hour expiry, an encrypted scoped vault and safe reconnect. The list now asks
for the actual external decision — the managed-device/trusted-time approach and
a later real-device acceptance plan — rather than asking somebody to exercise a
retired path.

The session handoff gate and historical audit were also brought forward to the
current production boundary: explicit password-authenticated takeover exists,
revokes the losing signed session and reports `session_superseded`; `pagehide`
remains a best-effort request, **not** evidence that a closed tab logged out.
The pending list now cites 54 interaction-level session checks (including the
representative retired-token route matrix and owner-safe stale-logout retry) and
11 stateless signed-session checks, while preserving the required real-screen
acceptance.

## v6.11.5e — the activity beat really renews the browser token

**The boundary.** A stateless signed session expires fifteen minutes after its
issued-at time. `POST /api/session/beat` deliberately returns a replacement
HMAC token rather than writing the multi-megabyte cloud snapshot just to extend
an active person's timer. That works only when the browser installs the returned
token. If it silently discards it, a person actively working can be signed out
at the old token's boundary despite a visible successful heartbeat.

`v6/test/session-and-single-client.js` now drives two real browser contexts
through the real handler and asserts that the arriving window's beat returns
**900 seconds**, replaces its stored `s1.*` token with a distinct one, and can
make the next authenticated state request using that installed token. The suite
is now **37 checks**. A control that discards only `r.body.token` inside
`SYNC.beat()` fails *"the client installs the server-issued replacement token"*.

## v6.11.5d — a signed token is not authority

**The work.** A normal CareLink session is intentionally a small HMAC-signed
token. It avoids rewriting the shared cloud snapshot on every poll and lets an
immediate request survive the short interval before an Upstash replica has its
new session row. The token necessarily contains the role, county and device ID
that were true *at login*. That makes it a potential stale-authority trap.

### `v6/test/signed-session-boundary.mjs` (11 checks)

This is a real `api/index.js` handler behind the normal KV contract, not a
regex test. It commissions one Chief, logs it in, then deliberately works with
the issued signed token **without a stored `state.sessions[token]` row** — the
stateless/replica-lag branch itself. It proves:

- changing one token character invalidates the HMAC;
- copying the token to another browser without its HttpOnly same-origin device
  cookie is refused;
- a token minted as **Chief** reports the **current** `finance` role after the
  server demotes that account, and cannot read the Chief device console;
- revoking its browser ends it immediately; and
- revoking its account ends it immediately.

Three controls make this more than a happy-path exercise: removing the
fallback device-proof check fails *"a copied token without its HttpOnly device
proof is refused"*; using the role embedded in the token fails *"a stateless
signed token takes its role from current server credentials"*; and ignoring
current credential revocation fails *"account revocation stops the stateless
signed token immediately"*.

The important distinction: a signature proves that **the server minted the
token**. It does *not* prove the old role, device approval or account status is
still authorised. Those are looked up afresh on every request.

## v6.11.5c — pin the demo-entry lock

**The work.** `demoEntryBlocked()` is what six separate call sites in the client
ask before refusing shared-password demonstration entry. It returned `false` in
earlier builds, which is exactly how "sign in with LOMAMO2026" worked on a
hosted demo. It now returns `true` unconditionally — and **nothing pinned that.**
Any one of those six call sites could have been re-opened and every suite would
still have passed.

### `v6/test/demo-entry-lock.js` (14 checks)

- `demoEntryBlocked()` is permanently closed;
- the sensitive action **refuses**, says *why*, and opens **no session**;
- the three offline sign-in entry points are hard stubs, not back doors;
- password derivation **refuses** rather than falling back when WebCrypto is
  absent — and the test first proves the harness really has no WebCrypto, so
  that assertion is not vacuous;
- the credential store **fails closed**: corrupt JSON reads as empty, a record
  with no digest is not a credential, and a well-formed record *is* readable —
  which is checked so the two negative cases above cannot pass trivially.

Negative controls: re-opening the predicate fails *"demoEntryBlocked() is
permanently closed"*, and removing the guard **inside the action** while leaving
the predicate closed fails *"the refusal names the lock rather than failing
silently"*. The second is the one that matters — a closed predicate with an
unguarded action would pass a predicate-only test.

### Observed, not changed

`OFFLINE_SIGNIN.derive()` and `newSalt()` — a complete PBKDF2-SHA256
implementation at 210,000 iterations — are exported and reachable from any
console in the shipped bundle, with **no caller anywhere in the client**. They
are unrunnable as an authentication path because `remember`, `attempt` and
`availability` are hard stubs, so this is not a defect. It is a latent hazard:
a future change that wires `derive` back up would silently restore a 14-day
offline credential shelf life that item 13 says is not designed yet. Recorded
here rather than deleted, because removing code that a recovery procedure might
depend on is a decision, not a cleanup.

## v6.11.5b — the offline shell, executed rather than grepped

**The work.** `v6/test/pwa-offline.js` asserted that `sw.js` *contains* the
string `caches.match(APP_URL)`. That establishes nothing about what a caregiver
with no signal actually sees. The worker is the one file that has to work when
the network is gone, and no test had ever run it.

### `v6/test/service-worker-behaviour.js` (14 checks)

Executes the real worker in a sandbox and drives its fetch handler:

- **offline with a cached shell serves the app** — the caregiver opens CareLink;
- **offline with nothing cached returns 503 and says why** — "not available
  offline yet. Open the app once while online" — never a blank screen;
- **a stalled navigation falls back** within the documented six-second budget
  (measured: 6008 ms against a fetch that never settles);
- **a shell URL requested with an authorisation or session header is never
  cached**;
- API payloads, non-GET and cross-origin requests are never intercepted;
- the **retired GitHub Pages host redirects** to the canonical origin instead of
  serving a stale commissioning shell.

### Three of my own checks were wrong, and only the controls said so

1. The stalled-link assertion allowed **50 ms** against a 6-second timer. It
   failed against correct code. The worker was right; the test was measuring
   nothing. Now bounded at 9 s, and it also asserts the fallback did *not*
   happen early.
2. Removing the API/auth guard left the suite **green**. The seemingly obvious
   fix — test `/api/state` — still passed with the guard gone, because an `/api/`
   path is *also* declined by the shell-URL check. **Defence in depth was hiding
   a weak assertion.** The guard is only load-bearing where the URL would
   otherwise be handled: a shell URL requested with credentials. That case now
   fails by name when the guard is removed.
3. The API assertion is therefore **not uniquely load-bearing today** — the file
   says so rather than implying otherwise — but it guards a real future change:
   the day an API path is added to `SHELL_URLS`, patient payloads would be cached
   and this is the check that would say so.

Negative controls: retired-host redirect removed, API/auth guard removed, the
no-shell fallback removed, and the navigation timeout raised to ten minutes.
Each fails its named assertion.

## v6.11.5a — prove the file people actually download boots

**The work.** Every suite in this repository loads `v6/src/*`. The artefact a
user downloads is a 5.3 MB single-file bundle, and nothing verified that it
runs. A builder can concatenate modules in an order that breaks a top-level
reference, or emit a bundle whose `APP.version` disagrees with the source, and
every one of the 116 suites still passes.

### `v6/test/bundle-boot.js` (38 checks)

Loads both shipped bundles into a sandbox, executes **every** inline script
block in document order, and then asserts what actually ran:

- the bundle carries its inline application script and boots without throwing;
- `APP.version` equals `package.json` — the version the user sees is the version
  that shipped;
- the subsystems the console needs exist afterwards (`render`, `renderLogin6`,
  `DB`, `AUTH`, `SYNC`, `CARE_RULES`, `REPORTS`, `PRINT_CONTROL`, `fmtDate`,
  `dateOnly`);
- the register seeds and the sign-in screen renders **from the bundle alone**;
- the 6.11.4c Kenyan civil-date renderer is present in the artefact, not only in
  the source.

### A vacuous guard in the guard, found by running it

The first version selected only the **largest** inline script, and its retry
selected blocks with a regex that had an escaped slash (`<\\/script>`) inside a
template that already produced the literal — so the block list was empty, the
loop ran nothing, and *"every inline script runs without throwing"* passed while
executing zero blocks.

Both were caught the same way: by injecting a deliberate failure and finding
the test still green. The lesson is recorded in the file itself — **"nothing
threw" is not evidence that anything ran.** The check now asserts an identifiable
effect per block (`window.LOGO` is a `data:` image, `APP.version` is a string,
`navigator` exists), and an empty block list throws instead of passing.

Negative controls, each failing by name:

| Control | Result |
|---|---|
| asset block **emptied** (throws nothing) | fails *"the embedded-asset block executed"* |
| asset block **throws** | fails the same assertion |
| application block emptied | fails *"the application block executed"* |
| bundle ships the wrong version | fails *"APP.version is 6.11.5"* |
| bundle predates the date fix | fails *"carries the Kenyan civil-date renderer"* |

The emptied-block control is the important one: it is silent, and a
"did anything throw?" test cannot see it.

### Not a browser

This proves the artefact parses, executes and wires its subsystems. It does not
prove layout, paint or CSS — `tools/audit-tab-ink.cjs` and
`tools/audit-surface-ink.cjs` were run separately for the cascade (all pairs
meet 4.5:1), and real-browser acceptance stays on the pending list. A real
Chromium could not be downloaded here: browser binaries are outside the sandbox's
network allowlist.

## v6.11.5 · 30 November 2026 · Dates that name the day they mean

### Release notes

- **Six fixes shipped under one unchanged version number.** PRs #120–#126
  deployed between 28 and 30 November while `package.json`, `APP.version`, the
  health endpoint, the entry-page cache-busters and both bundles all still read
  **6.11.4**. Two builds with different behaviour were indistinguishable from
  the console footer, the version history and `/api/health` — the one question
  an operator asks when something behaves differently is *which build am I on*,
  and the honest answer was "6.11.4, but I cannot tell you which one".
- **This release is that bump**, and nothing else: no behaviour changes.
- **What 6.11.4 actually contained**, retrospectively: a stale delete could
  destroy a row written after it (fixed); long tables printed without column
  headings (fixed); documents were stamped with the raw UTC date (fixed); six
  server-state tables answered `processed` to a patch that changed nothing
  (refused by name); the public header could not reflow at 400% zoom (fixed,
  then fixed again for the search input's own floor); and the app-wide date
  formatter shifted days for devices outside Nairobi and stored *yesterday*
  for anything entered between midnight and 03:00 EAT (fixed).

### Build notes

`tools/audit-version.cjs` is the gate: it reads `package.json` and refuses to
pass unless every place that quotes the version to a user or busts a cache with
it agrees — the package and lock, `APP.version`, both builders' descriptions,
the health endpoint and its fallbacks, three entry pages, the dist iframe, both
bundles and this log. Bumping without rebuilding the bundles fails four checks
by name, which is exactly how this entry was produced.

No migration. Stored values are untouched; only the rendering and the future
default for date fields changed in 6.11.4.

## v6.11.4c — the same wrong-day defect, in the formatter the whole app uses

**The work.** The previous round fixed the *print stamp* in `reports.js` and
stopped there. `fmtDate` — the app's universal date renderer, **184 call sites in
26 modules** — had the same defect twice over, and `dateOnly()` had a worse one.

### The defects

- **A real instant was read on the device clock.** `fmtDate` had no `timeZone`,
  so a laptop still on UTC showed *3 Dec* for a record written at 02:30 EAT on
  4 Dec. Every date in the app came from this one function.
- **A bare `YYYY-MM-DD` was parsed as an instant.** A civil date names a day, not
  a moment; `new Date('2026-12-04')` puts it at UTC midnight, which a device west
  of UTC reads back as **3 Dec**. Stored intake, review and assessment dates
  therefore displayed a day early for anyone in the Americas. This one could not
  be dismissed as a Kenyan-only concern.
- **`dateOnly()` stored yesterday's date.** It sliced
  `new Date(v).toISOString()`, so between 00:00 and 03:00 EAT it returned the
  previous day — and it feeds **stored** fields: `assessmentDate`,
  `effectiveFrom`, `reviewDate`, `homeCheckDate`, record references and the
  care-flow audit dates. A form filled at 02:30 was persisted with the wrong day
  on it. This was a data defect, not a display one.

### The change

`CARE_TZ` moved above `fmtDate` so one constant governs every renderer. A bare
civil date is now formatted through **noon UTC**, which no offset on earth can
roll to another day, and never becomes an instant. A real instant is resolved
into `Africa/Nairobi`. `dateOnly()` returns the Nairobi civil date via
`Intl.DateTimeFormat` and is idempotent for round-tripping. The account master
file (`entry6.js`) switched from `toLocaleString('en-GB')` to `fmtDateTime`.

### A defect in the fix, caught before shipping

The first version spread the parsed `Date` into the options object, which yields
no own enumerable properties — so an instant silently lost the app-wide
`{day:'2-digit',month:'short',year:'numeric'}` default and printed `04/12/2026`
where every other date reads `04 Dec 2026`. **The full suite passed it.** The
assertion that caught it now pins the exact format for instants, because a
default-format regression is invisible to a regex that only checks the day.

### Verification

`report-layout-provenance` gained 12 checks covering both halves, the
idempotent round-trip, empty and unparseable inputs, and the format regression.
The suite runs **twice** in `test:all`, once under `TZ=America/New_York`: three
of the defects are only observable off Nairobi time, and a UTC container can
pass every one of them. Negative controls: dropping `timeZone` fails *"an
instant renders as Kenyan civil date"*; parsing the bare date fails *"a bare
civil date is not shifted by the device timezone"* (only under an eastern
offset); slicing the UTC instant fails *"a stored default is the Nairobi civil
date"*. Full suite, build, repository-only privacy and `diff --check` green.

### Build notes

**Existing records are not rewritten.** Dates already stored with the wrong
day stay as they are — this was not migrated, deliberately: the correct value
cannot be recovered from the stored one, since both the true date and the
device offset are lost. Any record entered between midnight and 03:00 EAT before
this release may carry the previous day, and that needs the Foundation's
authorised review process, not a guess.

## v6.11.4b — five defects found by probing, not by reading

**The work.** A round of adversarial probing against the deployed build, in the
order the outstanding register lists the doable items. Each defect was
reproduced in a synthetic fixture before it was fixed, and each fix carries
negative controls that fail a named assertion when reverted.

### Release notes

- **A stale delete could destroy a row written after it.** The write-receipt
  table is bounded at 5,000 entries. Evicting a receipt is harmless for a
  replayed create or edit — the replay is the last-write-wins the endpoint
  already documents. A replayed *delete* carries no content, only a record
  name, so once its receipt aged out nothing distinguished "finish the delete I
  started" from "delete the row written since". Reproduced: a row was deleted,
  recreated, its receipt aged out, and the stale retry removed the recreated
  row. Each committed delete now records the identifier that performed it, one
  entry per deleted record rather than per write, so the ledger is bounded by
  how many records have ever been deleted. A delete matching the recorded
  identifier is refused `stale_operation_replayed`; a *new* delete of the same
  row still applies, which is asserted specifically because a guard that
  refused re-deletion would be worse than the defect. The ledger is withheld
  from snapshots, paged reads and deltas and is not client-writable.
- **Long tables did not paginate when printed.** `.tbl th` ships
  `position:sticky` and `white-space:nowrap` for the screen, and nothing
  repeated `<thead>` across pages: a table longer than a page printed with
  unlabelled columns, one sticky band over page one, and clipped headings. The
  print block now claims the page width, repeats `thead`/`tfoot`, refuses to
  split a row, and returns the sticky nowrap header to normal flow. Five of the
  six declarations are load-bearing under control; the sticky-position one is
  an honest guard because `audit6.css` already resets it.
- **Documents were stamped with the wrong civil date.** A printed sheet carried
  the raw UTC ISO string, so a document produced at 02:30 EAT on 4 December was
  stamped 3 December. Displayed times now resolve to `Africa/Nairobi` through
  `fmtDateTime`; the exact instant stays in `<time datetime="…">` for matching a
  printout to its record.
- **Six server-state tables answered `processed` to a patch that did nothing.**
  `sessions`, `revokedSessions`, `deltas`, `mergeJournal`, `presence` and
  `weatherCache` are top-level server state; a generic patch naming one fell
  through to the ordinary array upsert and was acknowledged while changing
  nothing that any code reads. They are now refused
  `server_state_not_client_owned`, creates and deletes alike. The list is
  restricted to names that are *only* server-maintained, because
  `accountRequests`, `recoveryRequests`, `credentialExports`, `devices` and
  `mailboxes` are written by real administrator screens — a first attempt named
  them and a test caught the breakage.
- **The public header could not reflow at 400% zoom.** The search input carries
  `min-width:min(280px,52vw)` and the ≤640px rule then *set* the floor to 100%
  instead of lowering it; the input is a plain child of a plain `div` in a flex
  row, so nothing could absorb the difference. The input now has a
  `max-width:100%` ceiling with `border-box` sizing, the wrapper and its flex
  row may shrink, and the phone rule sets `width:100%` with `min-width:0`.
- **A replayed delete no longer reads like data loss.** Refusal reasons reached
  the operator as raw codes; `stale_operation_replayed` now says that the delete
  was already applied and nothing written since was removed.

### Verification

`npm run test:all` green, `npm run build` green, repository-only privacy green
(**identity comparison not run**), `git diff --check` clean. `collection-authority`
gained the delete-replay and server-state blocks; `device-print-controls` gained
the pagination rules; `report-layout-provenance` the civil-time stamp;
`v6110-mobile-layout` the reflow block (52 checks); `v6100-sync-outbox` 105 → 108.

### Build notes

Merged as PRs #120–#124 and deployed to production. Item 1 is **narrowed, not
closed**: creates and edits still rely on the bounded receipt window, the
tombstone ledger is itself capped at 5,000 records, identifier-less deletes keep
the older behaviour, and an aged-out *create* retry can still revert a later
edit — that is indistinguishable from documented last-write-wins and was left
alone rather than narrowed by guessing at policy. Item 9's physical half (printer
output, preview sizing on real hardware, network printing) remains open.

## v6.11.4a — one version number, everywhere

**The report.** "Make sure everything including version number is accurately and
truly updated."

It was not. The version lived in eleven places and four of them had drifted:

| where | was | consequence |
|---|---|---|
| `public/index.html` (the live entry page) | `?v=6.6.4` | every visitor got a cache-buster five releases stale |
| `src/App.tsx` (the dist iframe) | `?v=6.9.4` | the shell was requested under an old key |
| `vite.config.ts` (dist redirect stub) | `?v=6.9.4` | same |
| `v6/src/data.js` `build:` | `2026.10.29` | the About panel reported an October build |

The app itself was on 6.11.4, so the symptom was a user opening the live link
and being served a shell from a stale cache key — which looks exactly like "the
fix didn't ship".

Three tests had *encoded* the drift rather than catching it: `workspace-
navigation-audit` pinned `release=20261125-workspace-audit`, `canonical-host`
listed the cache lineage up to `v16`, and `v6101-pwa-hardening` asserted
`CACHE === 'carelink-shell-v16'`. A correct cache bump failed the suite, and a
stale one passed it.

**The fix.** All four references moved to 6.11.4, the build stamp to
2026.11.28, and the service-worker cache to `carelink-shell-v17` so an already
installed client actually takes the new shell. The three tests now **derive**
their expectation — from `package.json` for the release tag, from the worker's
own `CACHE` declaration for the lineage — so a future bump needs no test edit
and an old value can no longer pass.

**The guard.** `tools/audit-version.cjs` (`npm run test:version`, wired into
`test:all`) reads the shipping number from `package.json` and checks

    package.json, package-lock.json
    v6/src/data.js, api/index.js
    v6/build.py, tools/sync-lovable.mjs
    index.html, public/index.html, src/App.tsx, vite.config.ts
    both built bundles, BUILD_LOG.md

and that the worker declares a versioned cache. **16 checks, all agree on
6.11.4.** Release history in `dev_console6.js` is exempt by design — it is
supposed to list old versions.

## v6.11.4 — the identity block, and saying when a table slides

**The report.** Two layout faults in one screenshot:

1. the top-left block of every console was badly composed — the console name
   rendered as *"Ministry Area …"*, the role name was pushed into the bottom
   corner, and *"Signed in as Catherine Awuor Obila"* was squeezed into a
   column too narrow for it;
2. wide tables, registers and reports slid sideways with nothing to say so:
   *"ensure that new users aren't confused when rows need sliding left and
   right to view more information."*

**The identity block was a structural fault, not a cosmetic one.** The
coloured tag, the logo, the identity column and the close control were four
flex **siblings in one row**. On a 300 px pane each starved the others: the tag
took ~120 px, the title column got what was left and clipped to an ellipsis,
and the account band was crammed under the role name.

It is now three stacked bands, each owning its own row:

| band | contents |
|---|---|
| 1 | the coloured department tag, with the close control opposite it |
| 2 | the logo, then the console name (two-line clamp, wrapping) and the role |
| 3 | "Signed in as · name" on its own rule, full pane width |

The title is allowed to wrap to two lines instead of being cut. `overflow-wrap:
anywhere` means a long name breaks rather than overflows. The folded icon rail
hides all three bands — a 64 px rail has room for the logo only — and every
colour is still a chrome token, so all 45 themes inherit the layout.

`v6/test/v6114-identity-and-scrollers.js` checks the structure on the rendered
shell **and sweeps every seeded account**, so the fix is not specific to the
ministry console in the screenshot.

**The scroll affordance.** A wide table looks finished: the header stops at the
panel edge, the last visible column has a border, and a phone shows no
scrollbar at all. `v6/src/table_hints.js` decorates every scrolling table
family (`.tbl-wrap`, `.tbl-scroll`, `.reg-tbl-wrap`, `.reg-table-wrap`,
`.chart-tbl-wrap`, `.monday-review-ledger`) from **measurement**, never from a
breakpoint:

* an **edge fade** on the side that still has content — so the cut reads as a
  cut, and a sheet that fits has no fade at all;
* a **"Slide to see all 8 columns"** pill, which names the count, is
  `aria-hidden`, and is **spent** the first time the reader slides;
* a **position rail** whose thumb is the visible fraction (430/1200 → 36 %),
  draggable, so the reader can see and control how much is hidden.

The scroller is focusable and labelled from the table's caption, panel heading
or first column, with *"slide to see every column"* in its accessible name —
the same instruction the pill gives. A swipe inside the sheet does not scroll
the console behind it. Print shows the whole sheet with no controls; reduced
motion drops the nudge.

The same reasoning is applied to the other strips that scroll with no visible
scrollbar: the role tabs under the banner, the sheet toolbar, and the console
tool row now fade at their cut, and snap.

**Verified.** `npm run test:all` EXIT=0, including 32 new checks
(`npm run test:layout`). The mechanism was exercised against real numbers:
770 px of overflow, a 36 % thumb, and the at-end state after a slide.

## v6.11.3 — text on a tinted panel, the corner tab, and the themes as real choices

**The report.** The hero metric cards on a Foundation console showed
"Caregiver Feedback **71**" as white text on a pale card: the number was
painted, and invisible. "The former default Foundation White and its beautiful
features didn't have the issue of fonts and texts in these boxes not being
seen."

**Why it happened.** The card's SURFACE came from one layer — a 7% wash of the
console signature over `--surface`, `#F4F1EF` — and its NUMBER came from
another: a hard `#fff` in `entry_theme.css`. White on that wash is **1.12:1**.
Same shape of defect as the tab in v6.11.2: two layers, each correct alone, the
pair never solved. Two related faults came out of the same sweep:

* the alert card is pale (`#fff4df`) and was also pinned to white text;
* in a DARK theme the card panel is **darker than the page**, so a hue
  corrected to read on the page lost contrast on the panel (**4.34:1**).

**The fix.** `themes.js` now solves each signature hue a second time, against
the panel it is actually printed on, and emits `--console-cN-panel` and
`--console-cN-panel-ink`. The card reads that pair; the chip above it keeps the
page-corrected one. Foundation White's card number went from **1.12:1 to
9.17:1**; the dark themes from 4.34:1 to 4.71:1.

**The audit.** `tools/audit-surface-ink.cjs` resolves the real cascade for the
16 surfaces that carry text on a coloured banner — metric numbers, labels and
icons, the greeting, the pills, the action button, the KPI tiles, the page tab
— across **45 themes × 8 colour schemes × 4 account signatures: 23,040 pairs,
all at 4.5:1 or better**.

The audit itself had to be fixed before it could be trusted: it initially read
`:root` as matching every element (so every dark theme was scored as light), it
composited translucent fills against the page instead of the banner behind them,
and it ignored the inline theme tokens that `themes.js` writes on `<html>`. All
three are corrected in `tools/css-cascade.cjs`, which both this audit and the
v6.11.2 tab audit now share.

**Foundation White stays the default**, and gains what the screenshot was
missing:

* a **coloured corner tab** on the navigation block — department and console on
  the console's own solved fill/ink pair;
* a slim **coloured rail** across the head, and the same colour on the block's
  edge, so the identity reads as a console rather than a page with a colour bar;
* a **scrolling workspace banner** on a phone: the copy and the metric cards
  keep their natural widths and the strip scrolls with snap points, instead of
  squeezing the cards until the numbers wrap.

**The themes were perfected, not replaced.** All 30 remain. The fifteen
"additional institutional" themes were Foundation White with only chrome and
action swapped — fifteen names for one look. Each now carries its own ground,
surface tint, ink ramp, dark chrome, banner inks and operational colours, and
`tools/audit-theme-catalogue.cjs` scores every theme on 13 text pairs plus the
solved tab and card pairs. **45 themes, all at 4.5:1 or better.**

The theme shelf now draws the real console — corner tab, rail, banner, metric
cards, status row — so a palette cannot look better on the shelf than it does
in use, and each card states its family (Warm, Cool, Botanical, Neutral) and
whether it is a day or a night palette.

**More icons.** 26 new ones (compass, sunrise, moonstar, leaf, waves, mountain,
droplet, flame, seed, anchor, scale, handshake, badge, stethoscope, pill,
syringe, dumbbell, apple, bedpan, ambulance, siren, chart bar, chart pie, trend,
calendar, clock, pin, grid, list, filter, bell, quote, star, spark, tree, shield,
book, link, message, wifi, sync, target), drawn on the same 24×24 grid at 1.9
stroke so they take the ink of whatever they sit in.

## v6.11.2 — a selected tab may not paint its text from another layer

**The report.** Two phone screenshots: the current page tab had a visible shape
and no readable label. One was a green chip with its text hidden, the other a
navy chip carrying maroon text.

**Why it happened.** A selected tab's surface and its text were painted by
different layers, and each layer used a colour that was correct *on its own*:

| Layer | What it painted | Token |
|---|---|---|
| `console_color_schemes.css` | the chip's fill | `--console-c1-fill` (the console's solved maroon) |
| `carelink63.css:2103` | the label `<span>` and `<svg>` inside it | `--accent-fg` (the accent *as ink*, solved against the page) |

Both pass their own contrast checks — navy on the page is 10.4:1, white on
maroon is 12.2:1 — but navy on maroon is **1.02:1**. Every earlier review had
checked a colour against the page. None had checked a label against the surface
that ended up behind it, because no single stylesheet was wrong.

**The fix.** One pair, declared once per state, and every selected control reads
only those two tokens: `v6/src/tab_ink.css` (new, loaded last) sets
`--tab-fill` and `--tab-ink` in the same declaration block for the sheet page
tabs, module tab strips, console shortcuts, the header quick bar, the collapsed
rail, the role chips, the Layout segment and the module tiles. The labels and
icons of those controls are re-pointed at `--tab-ink` rather than left to
inherit, because three other sheets colour a tab's `<span>` directly.

`--accent-fg` and `--accent-soft` are no longer used to colour or wash a
selected control: `--accent-fg` is ink solved for the page, and `--accent-soft`
is a pale wash the console fill overpaints. The foundation theme keeps its
crimson selected state, but now owns both halves of the pair instead of pinning
white text while a solved ink arrived from elsewhere.

**The audit.** `tools/audit-tab-ink.cjs` resolves the real cascade — importance,
then specificity, then source order — for every theme × console colour scheme ×
account signature, follows `color:inherit` up the tree, resolves `var()`,
`color-mix()` and `rgba()` against the tokens the page actually emits, and
measures the text against the surface really behind it. 18,720 pairs, minimum
4.5:1, currently the weakest is 5.5:1. With `tab_ink.css` emptied it reports
1,440 failures at 1.00:1, so it is a real gate and not a rubber stamp.

`v6/test/v6112-tab-ink.js` (23 checks) locks the structure down: fill and ink in
one block, a forced ink on the label and the icon, no `--accent-fg`/`--accent-soft`
on a selected control, and no literal fill paired with a variable ink.

## v6.11.0 — Monday Procurement Protocol, colour coherence, sign-in latency

**Monday Procurement Protocol** (`v6/src/monday_procurement_protocol6.js`, new;
route `foodprotocol`; console navigation, and four tabs). Every Monday the Active
Programme Register is counted after discharges, deaths and completions, taken off
the Foundation's 180-patients-a-week envelope, and the remainder is that week's
new-intake target — the same number that sets how many assessment forms the week
can accept. Household and headcount are shown side by side because a couple
household takes one Bag 2 rather than two Bag 1s.

Bag 1 and Bag 2 are bought and issued every week, and each patient alternates, so
no patient receives the same bag twice running; a patient in a ward that week
takes the bedside pack (milk and oranges) instead of a dry household bag. The
item budget is per-bag contents × bags to issue, priced per unit, and a line reads
*working* until Procurement keys the verified quotation price — the sheet says
which figures are which, and closing the Monday freezes both quantities and
prices so a later price change cannot rewrite the order.

**The colour clash.** The current role chip filled with the raw signature hue
(contrast-checked only against the page) while its label assumed white, so on a
dark green console the current tab was dark-on-dark and effectively invisible —
the phone screenshot that started this. Every filled console surface now takes
both its fill and its ink from one solved pair (`--console-cN-fill` /
`--console-cN-ink`, solved by `WTC.fillWithInk`, minimum 4.5:1), covering the
current role chip, the selected navigation tile, the "all" sheet chip, the quick
button and the workspace mode segment. Three Admin Ops index badges were also
moved above 4.5:1.

**Sign-in latency.** Measured rather than guessed: the server counts KV
round-trips per request and `/api/auth/login?timing=1` now reports the stage
timings (credential check, device admission, auth write) and the round-trip
count. A device that already holds the host's current document no longer
re-downloads the whole workspace on sign-in (with an owner check so another
account's document is never reused), and admission no longer reconstructs a
sharded workspace merely to read the device register. The dominant remaining
cost is the mobile link itself: on the 15 kbps connection in the screenshot a
first sign-in legitimately needs ~50 s to download a large register.

**The three phone defects.** All three came from the screenshot and none of them
was visible on a desktop: (1) every inner page rendered **two** role-tab rows —
six chips in the banner and seven again in the context strip directly beneath
it, because the strip kept its own copy of a tab bar the banner already draws;
the strip now yields its tabs (`contextStrip(user, view, {omitTabs})`) and keeps
only what is genuinely per-page. (2) The `Layout` chip's label was a bare text
node with a `::after` plus sign and no gap, so it clipped; the label is now its
own element and the indicator is `flex:0 0 auto`.

**Correction: the install pill.** An earlier attempt at (2) also converted the
install prompt from a floating pill into a flow chip inside the workspace. That
was wrong on both counts. The pill is the one control whose job is to be
noticed, it was already easy to see and easy to use, and being `position:fixed`
it contributes **zero height** to the page — so it was never what pushed the
one-screen landing or sign-in past `100dvh`. The pill is restored exactly: red,
bottom-right, `16px` from each edge, a direct child of the body, in the flow of
nothing. The notice strips are restored too. The only adjustment left is inside
a signed-in console, whose bottom edge belongs to the shortcut row and the role
strip; there the pill steps up by a **measured** clearance (bounded 64–160px,
with a constant fallback for hosts it cannot measure), never on the entry
pages.

**Sign-in, measured on the wire at the contractual size** (4,000 patients,
1,334 in the field officer's scope, real handler behind a real fetch):

| | calls | downloaded |
|---|---|---|
| `auth/login` | 1 | **1.1 KB** |
| plain snapshot | 1 | 0.41 MB |
| compressed pack | 1 | **0.04 MB** (90.8% saving) |
| no-op revision probe | 1 | 0.1 KB |

Stages `credential_lookup 0 / password_verify 32 / device_admission 8 /
auth_metadata_saved 27 ms`, `totalMs 67`, `kvRoundTrips 5` — the stages now sum
to the reported total, and the KV round-trip count includes the cold read path
(`readKvStringFromCandidate`), which it previously missed. The sign-in response
never carried the workspace: the register is a separate request, where the
compressed pack applies.

**A reported defect that was not one.** `api/state?fast=1` sometimes answered
`rev 1, patients 0`, which read like an empty pack a client could not boot from.
It is what a freshly commissioned installation holds before a register has been
imported, and the plain snapshot says exactly the same. Both routes are now
asserted to agree on an empty install, so the real failure — the two ever
disagreeing — is what fails a test.

**Checks.** `v6110-monday-procurement-protocol` (58), `v6110-active-tab-colour-
coherence` (28, including the solver's maths run for real across 18 hues),
`v6110-signin-latency` (24), `v6110-mobile-layout` (43, phone **and** tablet
tiers **and** the restored pill), `v6110-entry-one-screen` (27, the one-screen
policy for the landing and sign-in pages),
`v6110-signin-wire-cost` (14, measured at 4,000 patients). `npm run test:all`
exit 0. `views.js` renders 5051 views without a fallback.

## Deployed state — v6.10.0, and what is still awaited

**v6.10.0** is the current release. The Foundation's preferred host is
**https://care-link-dims-dev-three.vercel.app/** (project `dandante01-2639/care-link-dims-dev`);
the older `care-link-dims-dev.vercel.app` and the GitHub Pages mirror are kept in
step by the same push to `main`, so all three serve one build.

### v6.10.0 — the banner height, one colour system, and motion

The console banner had been made taller than it used to be: the role-tab strip
(the row of console tabs plus the `Layout` control) had been folded *inside* the
coloured card, so the gradient ran on past the divider that used to end it and
covered the tabs as well.

**Restored geometry (the size question, answered).** The card now contains the
greeting, the actions and the quick metric cards and nothing else; the role strip
is a tab bar directly below it, on the page. On desktop the card keeps the base
`.ws67-hero` padding, **`18px 22px 14px`** (≈626px tall at 1600×900 for a console
with six role tabs), with a **`10px`** gap to the strip.

Two things had grown it. The strip's own `margin-top:20px; padding-top:18px` moved
from inside the card to below it, and — the larger one — a "workspace breathing
room" block in `entry_theme.css` re-declared the card padding at **`26px 28px
22px`** *later in the cascade* than the compact palette value, adding 16px of
padding plus 12px of gap, so the gradient reached ~835px and swallowed the tab
row. That competing declaration is gone: the card padding is stated once. Phone
(`14px 16px 12px`) and short-screen (`10px 20px 8px`) tiers keep the same rule.

The role strip now sits on the page, so its chips are styled against the page
rather than against the gradient: each chip carries its own signature hue and the
current one is filled with `--console-c1`. No stylesheet may paint a border or a
fill on the strip inside the banner, and
`v6100-banner-height-motion-and-scheme-coherence` fails if one does.

**One colour system.** Two blocks were painting a second, fixed palette on top
of each console's own signature: a light-mode block pinned six hex tints onto the
metric cards and role chips of every console in every scheme, and a Foundation
block stepped `.rc68-tile`/`.ctx-rtab` through five fixed colours. A Procurement
crimson console therefore showed teal, mauve and sand chips beside it. Both now
derive from `--console-c1..c6`/`--console-hero-1..3` (already contrast-corrected
by `WTHEME.safeFill`). The mauve page sheet, the blue-to-mauve sheet header, the
three fixed navigation-tile fills and the three fixed metric fills follow the
signature too. Alert/warning/critical colours are untouched. One accent stays
fixed on purpose: `--console-highlight` (`#1e40af`) marks the *current* item
beside gold, in the sidebar and the shortcut bar.

**Motion.** Page changes use the browser View Transition where available and a
short CSS fade-and-lift where not (never both). Sheets fade and scale in, and
play a closing frame before removal — with removal guaranteed by a timer, so a
dialog can never be trapped by an animation. Switches slide their knob
(travel corrected to `20px` so the checked knob sits inside the 44px track),
segmented controls and tabs cross-fade colour. Every rule is dropped for
`prefers-reduced-motion`, for the Interface animation switch (`html[data-calm="on"]`)
and under `@media print`; nothing animates width, height, margin, padding or font
size.

**Measured effect.** On the 6.9.7 screenshots the coloured card ended at ~835px
in a 1599px-wide 1600×900 capture, with the tab row at ~593–620px and the
`Layout` chip at ~643–680px painted inside it. The card is now `18px 22px 14px`
(16px shorter than the `26px 28px 22px` that was winning the cascade) and the
strip sits below it, so the gradient ends on the divider under the copy and the
whole banner region is roughly a quarter shorter. The strip keeps a 10px gap.

**Deployed and verified.** PR #87 → `931e192`; PR #88 → `639d712` (edge cache).
`GET /api/health` (bare path), `/api/bootstrap`, `/api/rev`, `/api/public/statistics`
and the served `carelink-v6.html?v=6.10.0` all report **6.10.0** on
`care-link-dims-dev-three.vercel.app`; GitHub Pages build `built @ 639d712`;
Vercel commit status `success`. One wrinkle worth recording: after #87 the bare
`/api/health` kept answering `6.9.9` from a stale Vercel edge object while every
other route (and the same route with any query string) reported 6.10.0, so the
`/api/(.*)` rule now also sends `CDN-Cache-Control: no-store` and
`Vercel-CDN-Cache-Control: no-store`. If a bare probe ever disagrees with
`/api/bootstrap` again, the probe is cached, not the deployment.

**Checks.** `v6100-banner-height-motion-and-scheme-coherence` (25 checks) pins the
card boundary in real rendered markup for every account, the strip's placement,
the signature-derived palette, the eight schemes' contrast, and each motion guard.
`npm run test:all` → exit 0; `v697` 20/20; `v695` 16/16; `v670` 17/17;
`v6100` **25/25**. `v65`'s version gate was widened from `6.[4-9].x` to accept
`6.10.x` and later.

### v6.9.9 — the public statistics fix

Probing the live host found a real defect rather than a test problem: on a
commissioned installation the 4,000-patient register is a **verified reference
master in KV**, not `state.db.patients` in the process answering a public request.
The endpoint read the rows alone and therefore reported **0 patients discharged,
0 active caseload and 0 home visits** while the programme was running — a public
page stating something false about the Foundation.

`GET /api/public/statistics` now reports which source answered (`register rows` or
`register metadata`), returns the register size it can see, describes the
organisational structure (2 county offices, 10 ministry areas, 16 departments) once
the installation is commissioned, and **withholds** any programme total it cannot
compute for the request with an explanation instead of returning a zero. Before
commissioning it describes nothing at all, because reporting the product's own
defaults as the Foundation's organisation would be an invented figure.
`public-statistics-governance` grew to **29 checks** and now drives the
commissioned-with-no-rows shape as well as the rows-in-hand shape.

The items that remain open need a person rather than a commit, and are listed once
in [docs/OUTSTANDING-DELIVERY-TRACKER.md](../OUTSTANDING-DELIVERY-TRACKER.md) under
*Pending on the Foundation's side*: the three decisions (52-week rule, 4,444
reconciliation, 16→11 departments), real-device and print acceptance, the Bible
translation licence, private storage and scanning, clinical/privacy review, and the
signing of the Android build. Every one of them is also named in the audit record
beside the requirement it blocks.

## Rebuild

```bash
python3 build.py            # inlines CSS, JS and the logo
python3 tools/gen_rbac.py   # regenerates docs/02 from the live role definitions
node test/smoke.js && node test/lint.js && node test/wiring.js && node test/modals.js
node test/workflows.js && node test/scoping.js && node test/ai_and_export.js
node test/dual.js && node test/import.js && node test/views.js
```

## Notes

- `dist/`, `build/` and similar directory names are excluded from workspace snapshots, so the built
  artefact is written to the project root by design.
- The logo is embedded as a base64 data URI; the application makes no external requests at runtime.
- The demonstration dataset is synthetic and is generated deterministically at load time by
  `seedDemo()` in `src/data.js`; it is never written into the source as production data.

## v5.0.0 — 19 October 2026

Modules added: `forms.js`, `pharmacy.js`, `leave.js`, `omaha.js`, `schedule.js`,
`exportdocs.js`, `dashboard.js`, `files.js`, `office_actions.js`. Module count 18 → 28.

- `build.py` and `test/modules.js` updated together; `office_actions.js` is merged into
  `ACTIONS` and `FORMS` at the foot of `app.js`.
- Version raised in `src/data.js`, `build.py` (output file), `server.py` (`APP_VERSION`,
  `APP_FILE`) and `tools/make_kit.py` (kit name, launcher, README).
- Capabilities added: `clinical.prescribe`, `clinical.dispense`, `pharmacy.view`,
  `pharmacy.manage`, `careplan.view`, `careplan.manage`, `careplan.approve`, `form.view`,
  `form.create`, `form.verify`. Grants are in one table, `ROLE_ADDITIONS`, in `src/data.js`.
- `docs/02_RBAC_MATRIX.md` regenerated: 21 roles, 94 capabilities.
- New suites: `test/v43.js` (150 checks). `test/server_api.py` extended to 51 checks for
  password verification and the file store.
- Styles: v5.0 block appended to `src/styles.css` (forms, pharmacy, care plans, coverage
  grid, scheduling, calendar classes the calendar already referenced, print rules,
  small-screen rules).
- Old `renderLeave` removed from `views_admin.js`; old leave actions removed from `app.js`.

## v5.0.0 · browser pass and host verification (same day, later)

- Driven in headless Chromium at 1440 x 900 and 820 x 1180, over HTTP and over TLS with a
  self-signed certificate.
- Defects fixed: the clinical summary row was clipped inside its card (table padding and a
  compact table variant), the reorder count treated never-stocked formulary items as out of
  stock, the medical case manager could not record a visit or open a PDCA cycle, and the
  coverage-check dialogue passed text through an escape/unescape round trip.
- `DB.migrate()` added: a database saved by an earlier release gains the new collections and
  settings without losing a record.
- `SYNC.label()` no longer reports "Unknown" when the host asks for a password.
- Verified over TLS with curl and from the browser: 401 for a wrong password, 401 for a missing
  one, 200 with `verified: true` for the right one, file upload and byte-identical download,
  401 on the file endpoint without a session, and TLS 1.1 refused.

## 19 October 2026, tablet and half-second round

- `src/live.js` added to the build and to `test/modules.js`. It polls `/api/rev` every 500 ms,
  pulls `/api/state` when the revision moves, and redraws without moving the reader.
- `DB.adopt(remote)` added to `core.js`: replaces the record set, migrates, writes storage,
  keeps personal preferences, and writes no audit entry.
- `src/app.js` shell rebuilt: no `<aside>`, no rail. A top bar, a sticky sheet of console tabs,
  and an "All" page map. Root class `div.app.shell`.
- **Defect found and fixed:** the live layer reported "Central database unreachable" because
  `SYNC.start()` asked for the state before a session token existed and never retried after
  signing in. The token now restarts the join.
- **Defect found and fixed:** the first device on a fresh host held demo data the host had
  never seen, so the join table raised a conflict and waited for a person forever. A copy
  marked `meta.demoSeeded` is now adopted away; a copy with real unsynced work still conflicts.
- The live layer takes the host copy on its first tick whatever the revision, so a standby
  tablet never starts stale. Save debounce reduced from 500 ms to 120 ms.
- `test/v43.js` gained two assertions: a demonstration copy is disposable, a working copy is
  not. Suite now 159.
- Stylesheet: tables become labelled cards at 860 px, dialogs become full pages at 700 px,
  first-run actions are pinned on a small screen, the landing page keeps two columns down to
  760 px and scales its headline with height, and a phone held sideways gets a compact bar,
  sheet and hero.
- Settings, Network and devices: personal live-refresh switch and interval, with the state,
  the updates taken and the host revision shown. Personal, not global.
- Measured after the fixes: two browsers, one host, a change visible on the other in about
  one second, both ways, revisions climbing 2 to 4 on a fresh database.

---

## v5.1.0 · 20 October 2026 · workspace themes, navigation pane, tablet layer

- Added `themes.js`, `navpane.js`, `console51.css`, `test/v51.js`; version 5.1.0, schema unchanged.
- Fixed: group-level navigation gates never applied (178 of 550 links were dead ends); hero fallback
  button; undefined `--ink-3`; text size never applied; personal reduce-motion overwritten; organisation
  appearance settings writable by any role; mislabelled accent control; failing contrast on four
  department accents, avatars, hero eyebrow and Settings labels.
- Measured: 15 suites green; 0 dead links of 372; 240-render layout sweep clean; contrast audit 0 failing
  selectors across 9 themes x 11 pages.
- Not measured: a real Galaxy Tab A11+, Samsung Internet, DeX, actual printing, two-device theme sync.

### v5.1.0 second increment · 22 October 2026

- Messaging rebuilt in the data layer (nine defects), 300 second sessions on browser and host, history and
  pagers, Creative Studio, account-level navigation proved, firewall scripts for three platforms.
- Measured: 18 suites green; 345 account variants with no dead links; 240-render layout sweep clean;
  contrast audit 0 failures (9 themes, 13 pages, plus 66 studio renders); three browsers through the host
  including a restart; real-browser Back gesture, Alt+arrows and 300 second clock test.
- Not measured: a real tablet, Windows or macOS firewall execution, real Wi-Fi.


## v6.0.0 · 22 October 2026 · merged lineages

- Added `insight6.js` (data-quality engine `DQ6`, visit-order learner `PLAN6`), landing/sign-in/onboarding
  in `entry6.js`, `console6.css`, and v6 modules `data6.js`, `pmi.js`, `recognition.js`, `workplace.js`,
  `sync6.js`; build now emits `LOMAMO-CareLink-DIMS-v6.0.html`.
- Data quality: blocking findings are not waivable; warnings and advisories are waivable by `dq.manage`
  with a written reason and an expiry, and reappear on their own afterwards.
- Visit-order learning: sequence inferred from the order visits were recorded per field day; needs three
  field days before it proposes anything; every proposal carries its reasons and is added by a person.
- Session policy moved from 300 s to 900 s (warn 870) on both browser and host; `test/v42.js`,
  `test/v52.js` and `server.py` were changed in the same pass.
- v4.1 sync assertions updated where the v6 host-authoritative policy replaces conflict screens
  (`patch` / `adopt` instead of `conflict-ahead` / `conflict-first-sync`).
- Added `test/v60.js` (65 assertions): findings carry stable keys, duplicate national IDs are blocking and
  never merged, a caregiver cannot waive, a two-word reason is refused, a blocking finding is not waivable,
  an expired waiver returns by itself, a withdrawn waiver is kept, the learner refuses to propose below three
  field days, proposals carry reasons, adding twice is refused, future days cannot be marked missed.
- Measured: 16 suites green, 1,541 view renders, 115 emitted controls all handled, 0 dead links.
- Not measured: two physical devices on a real network, any external integration, real printing.

---

## v6.1.0 & v6.2.0 · 23 October 2026 · workbook mapping, households, TB dispensing, costing & public portal

- Added `org_teams.js`, `household.js`, `costing.js`, `tb_dispensing.js`, `master_registry.js`, `master_analysis.js`, `waiting_urgent.js`, `portal_content.js`, `portal6.css`, `audit6.css`, `visual_audit.js`, `test/v61.js`, `test/v62.js`, `test/v63.js`.
- Verified: 635/635 (`v61.js`), 180/180 (`v62.js`), 108/108 (`v63.js`), zero PII/workbook leakage (`verify_no_patient_data.py`).

## v6.3.0 · 23 October 2026 · CareLink OS rebrand, clinical/partner consoles & hard-copy governance (PR #1)

- Rebranded unified Operating System to **CareLink** with browser tab title **`CareLink C-DIMS`** (`formerName: 'LOMAMO C-DIMS'`).
- Added `bmi_clinical6.js`, `discharge_hardcopy6.js`, `monday_procurement6.js`, `handover_partners6.js`, `carelink63.css`, `test/v64.js` (`82/82` assertions).

## v6.4.0 · 24 October 2026 · Unified Online Site Database, Dev Console & County Admin Workflows (PR #2)

- Added Vercel/cloud serverless backend `api/index.js` + `vercel.json`, `admin_workflows6.js` (`Operational Expenses`, Kisumu HQ preparation of Homa Bay Kenya reports, daily PAYG/transport, 9th statutory SHIF/PAYE/KRA/NSSF, annual budgeting & Filing of Societies), `dev_console6.js` (Development Console, SMS credential packs, DPA 12+ char private password enforcement, audited Chief Admin Silent Override), symmetrical zero-slice-text donut charts + View-as-Table, and `test/v65.js` (`68/68` assertions).

## v6.5.0 · 24 October 2026 · Zero-Scroll Entry, Global Activation, Dual Messaging, 3,333 Longitudinal Records & AI Workflow Engine (PR #3)

- Locked Landing & Sign-In strictly to `100dvh` zero-scroll viewports and moved Platform Architecture & Departments Working Together to `renderArchitecture6`.
- Added 14 organogram-faithful Deputy, Secretary & Clerk seats only in applicable departments/levels.
- Upgraded all **3,333 patients** with 100% complete anthropometry, `07001xxxxx` demo phones, mock household GPS, `44,995` longitudinal Home/Hospital/Homestay visits (`>=12` per patient), and paediatric Weight-for-Age, BMI-for-Age & MUAC growth curves.
- Implemented 4-step Live Host Setup -> Official Login -> Password Change -> **`Activate System Globally`** -> WhatsApp credential sheet -> permanent removal of Demo / Live Host Setup UI from Landing & Sign-In + urgent County Admin routing of Sign-In Account & Password Recovery requests.
- Added Dual-Mode Messaging (`1. Global` + `2. Ministry Area / Department`) + 1-click "Who Is Online" instant `#msgForm` composer, 5-lens Presidential/Governor/CHMT/MoH Presentation Hub (`govdashboard`), Harbour Dark default on Samsung Tab A11+ 5G / Wi-Fi Tablet, Universal Workspace Drafts Hub (`drafts`), symmetrical Executive Console & C-DIMS Coins workspaces, Global Expenditure-Against-Budget boards, and `workflow_engine6.js` (`WORKFLOW_ENGINE` driving 100% Data Quality).

## v6.6.0 · 24 October 2026 · Anthropometric & MCM Caseload Registers Overhaul, Live Scroll Auto-Folding Rail & Single-Script Bundle Guard (PR #3 + v6.6 Release)

- Synchronized `APP.version` and all release manifests/cache-busting entry loaders to **`6.6.0`**.
- Implemented capture-phase `#content` scroll and feature-interaction auto-folding (`NAVP.installAutoFoldListeners`, `NAVP.foldForWorkspace`, `NAVP.syncDomRail`) smoothly collapsing the left navigation pane into the `100%` widescreen icon rail without losing focus.
- Overhauled the **Patient Anthropometric & Nutritional Register (`bmiboard`)** and **Master Patient Register (`patients`)** with theme-safe `color-mix()` `.bmi-pill[data-tone]` badges, symmetrical 6-band WHO stratification matrix, `.reg-toolbar`, foodbag ration tags, 3-visit weigh-in dots, and 25-row pagination.
- Overhauled and remade the **Medical Case Manager Caseload Register (`clinicalmcm`)** with a 4-tier Clinical Acuity Stratification Ribbon (`.mcm-acuity-ribbon`), 7-column paginated caseload register, and 8 multi-county 4-quadrant S-O-A-P clinical encounter cards (`.soap-encounter-card` / `.soap-quad-grid`).
- Resolved single-`<script>` TDZ initialization order for `registerCountyUrgentActions` and added compiled browser bundle boot verification (`test/v66.js`: `68/68` assertions, `4,485` view renders, `90/90` kit/firewall, `50/50` server API, `CLEAN` zero-PII guard).

## v6.9.6 · 22 November 2026 · Fixed 4,000-patient demonstration register, one register size, team audio & video calling

- **Demonstration register rebuilt to the Foundation specification** (`v6/src/data6.js`, `DEMO_REGISTER`): 4,000 patients; ages 5–75 with every age present and an even girl/boy split; exactly **40%** of patients inside the **day 60–80** review window and the rest spread evenly from day 81 to day 330; an even **Kisumu / Homa Bay** split (2,000 / 2,000); **at least 12** recorded contacts per patient; and weights on a strict **21-day** grid from enrolment so no patient ever goes more than three weeks without a weigh-in. A patient enrolled inside the window carries additional *clinical* contacts between the three-weekly home visits, which is the flexible scheduling the trial report asks for.
- **One register size, stated once.** `DEMO_REGISTER` is the single source; `v6/src/{app,core,entry6,dev_console6,import,care6_flows,views_settings}.js` and the API now read it instead of repeating `3,333`. `api/index.js` pins `REFERENCE_PATIENT_COUNT` and derives the completeness check labels from the imported register, `MASTER_MAX_RAW_BYTES` raised to 160 MB for the ~80 MB payload, and the reference-master import log no longer claims a fixed patient total.
- **Reference master rebuilt** (`npm run build:reference-master`): 4,000 patients · 48,785 visits · 19,665 PDCAs · 6 verified chunks · 2.25 MB Brotli package from 83.2 MB of JSON · 100% completeness, zero data-quality findings. The seed's 78 MB JSON still gzips to ~3.8 MB and ships in 8 KV shards, well under the 16-shard ceiling.
- **Team Chat audio & video calling** (`v6/src/calling6.js`, `api/index.js`, `views_care.js`, `app.js`, `sync6.js`, `styles.css`): participant-only `teamCalls` rows with an `{offer, answer, callerCandidates[], calleeCandidates[]}` handshake, 45-second ring expiry, 2-hour read window, and a visible `#callUnavailable` explanation instead of hidden buttons when a device cannot call.
- **Held work instead of a lost visit** (`v6/src/sync6.js`). A hosted tablet is a view of the shared record and deliberately does not keep the whole register in browser storage, so a save that failed could not actually be kept anywhere — the status chip said "held on this device" when it was not. Work the host has not accepted (network down, tick interrupted, session ended, browser closed mid-save) is now written to durable storage as a patch list, replayed before anything else after the next sign-in, emptied only when the host accepts it, scoped to the account that typed it, and released with a plain refusal message when the host will never accept it. The chip reads **Held on this device** with a count instead of "Online save unconfirmed".
- **Tests:** new `v6/test/v6100-sync-outbox.js` (16 checks) drives the real `SYNC` object through those paths, including a reload and a second person signing in on the same tablet. New `v6/test/v699-demo-register-spec.js` (29 checks) asserts the register specification, the published master package, the server's single register constant and that no module still advertises the old size. `v60` (175), `v66` (77), `v665` (33), `v696` (27), `v698` (21), `reference-master-e2e`, `kv-recovery-and-autofeed` and `client-login-and-themes-e2e` updated to the 4,000-patient register. `npm run test:all` green; `npm run build` green.

## v6.9.8 · 22 November 2026 · The six unbuilt requirements, built — and the five lines the audit said were partial, measured

### Release notes

- **Public statistics are now governed, not printed** (`api/index.js`, `v6/src/portal_content.js`, `v6/src/views_entry.js`). `GET /api/public/statistics` builds each figure from the central database and returns `{value, suppressed, reason, reviewedBy, reviewedAt, publishable, basis}` for it. Any count of people below the **suppression floor of 5** comes back with `value:null` and a reason; the portal prints only figures a named reviewer has released, and the payload always states its `basis`, `generatedAt` and `rev`. A marketing number can no longer be presented as a counted one. New `v6/test/public-statistics-governance.js` (20 checks).
- **Announcements can be addressed** (`v6/src/announcements.js`). An announcement is aimed at `everyone`, a county, a department, an area, a role or named people, and the audience is resolved **on read** — so a person who transfers into a department sees the notice that was waiting for them. `everyone` is refused for a role that cannot reach everyone, an empty audience is refused rather than quietly widened, `receipt()` reports seen / acknowledged / outstanding, and expired announcements are hidden from readers but kept for audit. Bell, unread count and acknowledgement highlight are wired in `v6/src/app.js`. New `v6/test/scoped-announcements.js` (37 checks).
- **Handwriting is captured, and labelled as exactly that** (`v6/src/ink.js`, `v6/src/ink_pad.js`, SOAP encounter in `v6/src/bmi_clinical6.js`). Strokes are recorded as `[x,y,pressure]` triples, normalised to canvas space, pressure-thinned, and printed as SVG paths — no rasters, so a record stays legible at any size. The pad accepts a stylus, a finger or a mouse and is keyboard-reachable. Every captured mark is `verification:'unverified'` and is described as a captured stroke, never an attested signature; a typed name is captioned `name as written: …` and marked "not a signature". **Recognition and grammar proofing are not built** and are not claimed. New `v6/test/stylus-handwriting.js` (38 checks).
- **Offline sign-in, opt-in and fail-closed** (`v6/src/offline_signin.js`, `v6/src/entry6.js`, `v6/src/views_settings.js`). An account can tick *Remember this device for offline sign-in* **after** a successful online sign-in; the credential is a PBKDF2-SHA256 record over its own 16-byte salt with **210,000** iterations stored in `localStorage['carelink.offline.signin.v1']` — never the server digest. It expires after `security.offlineSignInDays` (default 14, clamped at 60) without an online sign-in, and is refused outright for a locked, inactive or revoked account. A browser without WebCrypto is refused with a plain sentence rather than falling back to something weaker. An offline session sets `SYNC.deviceOnlyOverride`, so nothing typed in it is claimed as saved centrally. New `v6/test/offline-signin.js` (30 checks). **Not built:** an encrypted offline copy of the register re-synced and logged on reconnect.
- **The PDCA review engine is real, and says what it is** (`v6/src/pdca_review.js`, wired to `pdca-review-comment` in `v6/src/app.js`). It learns from both record shapes in the register — `pdcas` rows and `careReviews` narratives — the fill rate, median and p25 length of each PDCA field, refuses to judge below 40 closed cycles, and then reads a new cycle against that pattern. Findings name the field, the reason and the basis: missing, thin, restated (shares ≥80% of the plan's words), undated, unowned, or chain-incomplete (a 120-day cycle with no MCM comment). It never approves anything and the modal says so; the reviewer's own comment box is left empty for the reviewer. On the current register it reads 361 cycles, 302 closed, plan filled 302/302 at a median of 5 words, with check and act fill rates of 0% — which is itself the most useful thing it has said. New `v6/test/pdca-review-engine.js` (26 checks). **Honest limit:** the corpus is the demonstration register, not 120 real MCM-reviewed cycles.
- **Bible references, seven translations, and no unlicensed copying** (`v6/src/scripture.js`, `v6/src/devotion_rules.js`, `v6/src/monday_procurement6.js`). References are read the way staff write them — `John 3:16`, `Jn. 3:16-18`, `1 Cor 13:4-7`, `I Pet 5:7`, `Psalm 23`, `Rom 8:28,31` — with ordinal prefixes preserved ("1 John" is not "John") and ranges formatted consistently. The seven translations are registered with their publisher and permission state; only a public-domain translation (KJV) is displayed in full, any other one can be switched on by recording the clearance in settings, and until then the reference opens at the publisher. The devotion prepare form now offers the translation, stores it with the minutes and states whether anyone has checked the reference against the printed text. New `v6/test/scripture-registry.js` (36 checks).

### Build notes

- **Tab-close release is real, not designed** (`v6/src/sync6.js:266`, `v6/src/app.js:220`). `SYNC.releaseOnExit()` sends a `keepalive` logout on `pagehide` and `visibilitychange` covers a phone backgrounded and then killed, so the next person does not wait out an idle window on a shared tablet. The server's head-only logout path releases the lease even when the sharded state was never loaded. Retiring the 31-minute wait did not remove the single-instance rule: a second client is refused by default and offered an explicit takeover, and the older window is told it was superseded (`session_superseded`) rather than dropped without explanation.
- **Reveal measured against a real scrollport** (`v6/test/workspace-tab-reveal.js`, 14 checks). A purpose-built scroll container records every scroll and focus call, so the test asserts *where* the reveal lands: the pane that actually scrolls moves (not the window), the workspace view is anchored with the sticky toolbar height subtracted, the movement is `behavior:'auto'` so content is there on the click, focus uses `preventScroll`, and the legacy window-scroll path and deep links behave the same way. The rail routes through the same path rather than its own.
- **Roster fairness counted, not asserted** (`v6/test/devotion-fairness.js`, 12 checks). Five different shuffles of a full year: spread never above one turn, every eligible person used, never two consecutive weekdays for the same person, no weekends, Tue–Thu on the 08:30–09:00 slot with Mon/Fri saying "Time not specified" rather than guessing, special days to the director, closing prayer against a named active account.
- **Test suites:** new `public-statistics-governance` (20), `scoped-announcements` (37), `stylus-handwriting` (38), `offline-signin` (30), `pdca-review-engine` (26), `scripture-registry` (36), `devotion-fairness` (12), `workspace-tab-reveal` (14) — all added to `npm run test:all`, which is green. `wiring.js`: 527 actions / 111 forms / 244 emitted controls all handled. `views.js`: 5,037 renders. `npm run build` green (5,112.4 KB single-file artefact).
- **Audit regrade:** `docs/audit/PROMPT-AUDIT-001.md` moves from 4 captured / 43 partial / 6 not captured to **14 captured (four with a stated limitation) / 37 partial / 1 not captured / 10 blocked / 4 unverified**, counted from the 58 requirement rows. The one remaining not-captured row (D9) needs the approved 8-of-11 mapping. No real patient record was created or modified.

## v6.9.7 · 26 November 2026 · Verbatim prompt audit, report period labels & issuing-department provenance

### Release notes

- **The verbatim prompt set is now on record.** [docs/audit/PROMPT-SOURCE-OF-TRUTH.md](../audit/PROMPT-SOURCE-OF-TRUTH.md) records the four prompt batches supplied by the Foundation and states plainly which clauses were cut off mid-sentence. [docs/audit/PROMPT-AUDIT-001.md](../audit/PROMPT-AUDIT-001.md) reconciles roughly 68 requirements line by line against revision `347122a`: **4 captured, 43 partial, 6 not captured, 10 blocked or needing an external decision, 4 unverified.** Both reconstructed checklists now point at that audit and say they are superseded for source wording.
- **Report periods corrected across every family.** The 52-week Monday–Friday labelling existed but was applied to one report of eleven; the rest still printed "7 days to …". `reportPeriodLabel()` now classifies weekly (`weekly_indicators`, `patient_figures`, `patient_days`, `home_visits`), monthly (`expenditure`, `referral`, `quality`, `hospital_ops`, `condition_summary`) and quarterly (`executive`, `donor`) documents, and the patient-figures subtitle no longer leaks the rolling window. Labels stay marked **"(provisional)"** until the Foundation supplies the official 52-week boundary rule.
- **Issuing department on every document.** The report meta grid now reads `Generated by — <name> · <department>`, with the department read from `DEPARTMENTS` rather than typed per report.
- **New test** `v6/test/report-period-labels.js` (26 checks): the week number never exceeds 52 across an 800-day sweep, two planning weeks never share a label, Mon/Fri bounds hold, each report family carries its correct period, and the issuing department appears on clinical and leadership documents.

### Build notes

## v6.9.6 · 22 November 2026 · Installed-app hardening, per-department palette review, the weekly planning page & report periods

### Release notes

- **Installed application.** The install button is attached on every host; an offline notice and a new-version reload notice were added; the status chip reads **Offline on this device** and held work replays as soon as the connection returns; the worker's navigation fallback is bounded at six seconds and honours a skip-waiting request; the manifest declares its id, launch behaviour and four shortcuts.
- **Department palettes.** Every department on the org chart measured, not assumed: banner contrast corrected stop by stop, badge tints corrected against the banner they sit on, department names read from the org chart, and no two departments sharing a rendered gradient. All 30 account types keep their own signature.
- **Weekly Planning Indicators**, the page §7 of the usage trial report asks a Monday meeting to read, with its not-recorded rule stated on the page and tested.
- **Report periods and catalogue.** Reports are filed under the period they cover — ISO week, month, quarter, or registry month — and one list (`REPORTS.types()`) now drives both the report centre and the archive.
- **Governance.** `patient.ministry.view` gates the recorded-decision count.

### Build notes

- **Installed-app shell** (`v6/pwa-install.html`, `public/sw.js`, `public/manifest.webmanifest`, `v6/src/{sync6,app}.js`). The install script was injected *inside `<head>`* by both builders, so `document.body.appendChild(installButton)` ran against a `null` body and the install button was never in the page. It now attaches on `DOMContentLoaded`, on `pageshow`, and again if the prompt arrives early, without stacking duplicates. Two notices were added where a caregiver actually needs them: an **offline strip** ("No network. CareLink is running from this device; changes are kept here until it reconnects") and a **new-build strip** ("A newer version of CareLink is ready on this device") that asks the waiting worker to take over and reloads. `SYNC` gained `offline()` and `retryNow()`: the status chip reads **Offline on this device** instead of "Online save unconfirmed", and regaining the network replays held work immediately rather than at the next poll. The worker's shell cache is bumped to `carelink-shell-v6`, navigation is now raced against a 6-second timeout so a stalled link cannot hold a blank screen, and it honours `CARELINK_SKIP_WAITING`. The manifest gained `id`, `display_override`, `launch_handler: navigate-existing` and four shortcuts (Home, Patients, Monday meeting, Report centre), each verified to open a view the console renders. `pwa-offline.js`'s existing guarantees are untouched and still asserted.
- **Every department palette measured, not assumed** (`v6/src/themes.js`). The "15 departmental color schemes" comment sat above 18 entries; the table is now described accurately and covers every department on the org chart. `deptPaletteFor()` reads the department's *name* from `DEPARTMENTS`, so renaming a department can no longer leave a console banner describing a name the organisation has stopped using. Two real defects were measured and fixed: the white-on-gradient banner text fell to **2.9:1** on the homestay and welfare gradients (it is now corrected stop by stop with `safeFill`, while the identity itself is preserved in `--dept-id-c1..c3`), and the department badge dot fell to **1.7:1** against its own banner (now corrected towards white by `badgeOnFill`, keeping the hue). `hr`'s badge tint no longer duplicates `audit`'s. `v697` grew from 12 to 20 assertions and now renders all 16 departments through a probe role and measures name, identity, badge and contrast for each; all 30 account types keep their own signature, and no two departments share a rendered gradient.
- **Weekly Planning Indicators** (`v6/src/reports.js`, `v6/src/views_ops.js`) — the one page §7 of the trial report asks a Monday planning meeting to read: patients in programme, discharges in the period, children rescued from orphanhood, children who became orphans, orphaned children supported, the deceased, food bags by the register's own codes (BG1/BG2/SPB) *and* by bag number, mattresses, blankets, Bibles, hygiene packages, mosquito nets, special bags, home visits seen, patients not found at home, weights taken against the three-weekly schedule, hospital requests with inpatient/outpatient activity, recorded decisions, and every ministry area split into **village-based** and **slum-based** with totals for each. Two honesty rules are enforced and tested: every figure is counted from a record (nothing is estimated), and a household with no recorded decision is reported as *not recorded* beside the count — `saved + notRecorded === inProgramme`. The four-way bag type split the report asks for cannot be read from bag codes (Bag 1 serves normal and couple households alike), so the page says so instead of inventing a split.
- **Report gaps closed.** `REPORTS.types()` is now the single list the report centre and the archive both read, so a report that can be generated can also be found again (`weekly_indicators` added). `periodKeyFor()` gave every report type the same bare month; weekly and 7-day reports are now filed under their ISO week (`2026-W47`), month reports under their month, quarter reports under their quarter, and the referral register under `registry-YYYY-MM` — so two issues of the same weekly report can be told apart on the archive.
- **Governance.** New capability `patient.ministry.view` (Patients group, sensitive) gates the recorded-decision count. It is held by the Chief System Administrator, President, Country Director and Ministry Area Coordinator; everyone else sees the number of blank records, which is the figure an audit can act on, and no aggregate they are not entitled to.
- **Register honesty** (`v6/src/data6.js`). Demonstration support issues were drawn from a second, parallel item list ("Enriched nutrition food bag", "Child school uniform & books", …) that no report or costing line recognises, and were all dated exactly 14 days after intake. They are now drawn from the register's own seven items (`SUPPORT_ITEMS`) and dated along the patient's programme, so the weekly page, the costing ledger and the care views count the same thing. The 4,000-patient contract is unchanged: 48,785 visits and 19,665 PDCAs still match every artefact.
- **Tests:** new `v6/test/v6101-pwa-hardening.js` (26 checks — install button attachment with and without a body, offline strip, reload strip, worker guarantees, manifest) and `v6/test/v6102-weekly-indicators.js` (45 checks — every named indicator, the not-recorded rule, scope, period keys, archive, printed document). `views.js` now renders all eleven report documents for every account (4,866 renders). `npm run test:all` green, `npm run build` green, `npm run build:reference-master` green (sha256 `e02d12e6…`).

#### Pending 6.11.76 co-work containment

Shared generic co-work signatures, commits and deletion are paused for all
actors; permitted users can still prepare unsigned drafts. Hosted client actions
refuse signing and committing before local mutation. Existing and offline
claims remain unverified, and a local seat preference is not a shared lease.
A server-authoritative two-actor, value-bound, replay-safe workflow remains
open; separate legacy provisioning and temporary-reissue paths are still under
review. This residual work is distinct from the four-office shared recovery
flow recorded below. Synthetic focused checks: collection write authority 85,
v6.0 177, API security 31, bundle matching 15, and governance warning checks
passed. Full current-tree release regression and real-user acceptance are still
required.

#### 6.11.76 shared account recovery hardening — 23 November 2026

- Public `auth/forgot` requests return the same response without revealing an
  account match or county. The server requires four distinct office votes and
  a Chief's private-password reauthentication before confirming a ceremony.
- Issuance is county-scoped and reauthenticated; codes are one-time and
  time-limited. Redemption revalidates the request, quorum, confirmation,
  issuer, target identity and credential version before changing credentials
  and revoking sessions. Credential changes cancel dependent ceremonies and
  issuer changes revoke issued codes.
- Browser-local and offline credential resets are refused. Recovery queue,
  approval, confirmation and issuance responses bind to the current actor and
  session; a stale or switched session cannot receive target details or codes.
- The isolated authority/action sweep now runs four accounts at a time. All 62
  partial-scope authorities returned results across 619 registered actions and
  up to three probes per action; the 11 sweep checks passed with no out-of-scope
  patient identity in modal titles, subtitles, bodies, toasts or assistant
  responses. Recovery workflow, UI contract, fail-closed and local-reset tests
  passed. The complete `npm run test:all` sequence also passed (258 steps).
- Repository-only privacy verification passed: 756 UTF-8 text files, zero
  matching inputs and zero unreadable inputs. The former binary matches were
  traced to CPython's Punycode digit alphabet compiled into the bundled
  standard-library bytecode and native executable; an exact allowlist entry and
  a regression test prevent that known false positive. This limited run did
  **not** read the authorised patient workbook or run identity matching, so it
  is not full privacy clearance.
- No deployment of this commit was confirmed. Vercel still reports production
  at `main` SHA `9365c1aff83db86281258497d6533b4c73c0bf56`; the latest preview
  record for this branch is an older commit and does not represent this recovery
  hardening. Real-user acceptance and production rollout remain separate
  decisions.
