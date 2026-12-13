# Documents — what issue #173 is, and what is actually exposed

**Issue:** #173 · **Status:** closed in the legacy store — document authority
replaces a bare session, documents now follow the patient's scope, an uploader
owns what they file, and a download writes a read entry · **Last verified:**
v6.11.56, against deployed commit `a55ee3c` (READY/PROMOTED on `main`; the
deployment id is not pinned here — see `A4-SMALL-COUNT-DISCLOSURE.md` §7 for why
a pinned id goes stale).

The production path was never open. The legacy store was, in two stages, and both
are now shut. What remains outside a commit's reach is listed at the end and is
about *where documents are stored*, not who may read them.

---

## 1. The exposure, stated exactly

`v6/server.py` serves a document store:

| Route | Gate before | Gate now |
|---|---|---|
| `GET /api/files` | session only | `_files_authority()` |
| `GET /api/files/<id>` | session only | `_files_authority()` |
| `POST /api/files` | session only | `_files_authority()` |

"Session only" meant **any signed-in account could list every stored document —
including the `patient` column — and download any of them by id.** No role, no
patient scope, no recipient, no scan, no read audit. That was the finding.

### What was fixed, and why it was the right thing to fix first

The requirement was never missing. `COLLECTION_CAPS` already declared

```python
"files": "patient.list",
```

for the state-document path. The document routes simply never consulted it — the
gate was on the wrong thing, and a session is not an authority. They now call
`_files_authority()`, which reuses the existing `user_caps()` / `has_cap()`
model rather than inventing a second one, and fails closed (503
`authority_unavailable`) if the directory cannot be read, because an unreadable
permission store is not permission.

### The second half: a capability is not a scope

`patient.list` means *may open the register*. It does not mean *may open every
patient in it*. A reader whose role scope is one county holds `patient.list`
legitimately, and until this was fixed they could list every document in the
installation — including the `patient` column — and download any of them by id.
The register was gated; the records inside it were not.

`v6/server.py` now carries its own copy of the client's `RBAC.patientVisible()`,
in the same order, because the two must not disagree:

| Role scope | Sees |
|---|---|
| `county` | its own county, not another |
| `areas` | its own areas, not a sibling area |
| `assigned` | only requests assigned to them, or a covering area |
| global / `crossCounty` | everything |
| `shared` | only what an authorised dossier explicitly shared |

The order is load-bearing and matches the client: the `shared` rule is checked
*before* geography, because an international seat is legitimately `geo:'global'`
while having no claim to the register — checking geography first is exactly how
that team once read every patient.

Three cases decide a document, and the third is the one easy to get wrong:

1. **No patient named** — a shared or administrative document. Governed by the
   capability alone: there is no patient whose scope it could fall outside.
2. **Patient in the register** — the patient's scope decides, and only that. The
   uploader gets no extra claim: data follows the patient, not the person who
   filed it, so a nurse who files against the wrong county's patient does not
   thereby acquire the right to read it.
3. **Patient not in the register** — the entitlement cannot be evaluated at all,
   so it falls back to the uploader alone, the narrowest audience with any claim.
   Returning "refused" instead would lock a legitimate user out of their own
   upload over a mistyped id, permanently, with no way to repair it. *A gate that
   refuses the legitimate user is not a fix.*

A refused download answers **404, not 403**. A 403 would confirm the document
exists and therefore that the patient exists, which is the disclosure the check
is there to prevent; out of scope, an id must look like a file that was never
filed.

A delegation widens exactly its own areas, only while its window is open, and only
when it names the `patients.view` duty. An expired, revoked, unapproved or
unaccepted handover grants nothing.

### The read audit

A download now writes a `file.read` entry naming the document, its patient and its
digest, **before the body is sent**. A chain that records only completed downloads
cannot show an attempt, and an attempt is what an investigation needs. A refused
download writes nothing: an audit that logged refusals would be an oracle for what
exists. If the entry cannot be written the download answers `503` — a read that
cannot be recorded is not a read this system may serve.

`v6147` asserts 51 checks over six role shapes in both directions, and the audit
chain still verifies with read entries in it.

**Still open, and genuinely not a commit's to make:**

| Missing | Why |
|---|---|
| encryption at rest | the store is a sqlite file; confidentiality depends on the host, not this code |
| malware scanning | needs a supplier or a budget (person item 14) |
| document sharing to outsiders | blocked until 1 and 2 exist, deliberately |

Issue #173 is closed for the code that could be written. The three above are
purchasing and policy decisions.

## 2. What is deployed does not have it

The production API is `api/index.js`, a Vercel function. It routes document
requests to a guard that refuses them:

```js
if (route === 'files' || route.startsWith('files/')) {
  return sendJson(res, 503, { ok:false, code:'document_storage_unavailable',
    error:'Document transfer is unavailable pending an approved secure document-storage and authorisation service.' });
}
```

Verified three ways, in the order of how much each is worth:

1. **Dynamically** — `v6141` loads the real handler and drives `GET /api/files`,
   `GET /api/files/<id>` and `POST /api/files`; all three return `503` with the
   code, none returns file metadata. `GET /api/state` is the positive control: it
   must *not* get the document refusal, otherwise the 503s would be proving
   something about the whole service rather than about documents.
2. **Statically** — the guard is asserted to appear **before** the data routes in
   the dispatcher, because a guard placed after an answering handler never runs.
3. **Against the deployed commit** — `git show 2f39fd8:api/index.js` contains the
   guard, and `2f39fd8` is the merge commit Vercel built and promoted as
   v6.11.55. (The earlier verification ran against `b36cb38`, whose deployment
   is superseded; the guard text is unchanged between them.) Re-checked when
   `main` moved to `90ff51a` — still present, one occurrence.

### The honest gap in verification

The domain could **not** be reached from the build sandbox — egress is limited to
the package registries and GitHub, and both hosts returned `HTTP 000`. So the live
`503` was **not** confirmed by an HTTP request. It is confirmed against the commit
that was deployed, which is a different claim and a weaker one.

**To close it in one step:** open `https://care-link-dims-dev-three.vercel.app/api/files`
in a browser. It should return `503` with `document_storage_unavailable`. If it
returns anything else, this document is wrong and #173 has become a live incident.

## 3. Why the legacy store has not been rewritten

The user's decision is to keep the routes running and preserve existing files. A
partial authorization retrofit needs a document-to-patient binding and a
recipient model that `docs/OUTSTANDING-DELIVERY-TRACKER.md` says still has to be
designed. Guessing at it would put a half-checked gate in front of real
documents, which is worse than a clearly documented absence — the same reasoning
that made "a gate on the button is not a gate on the action" a rule in A4.

## 4. What would close it

1. Private object storage with document-level authorization, bound to the patient
   or record the document belongs to.
2. Malware scanning **before** a document is retrievable.
3. An access audit for every document read.
4. Migration of existing files, or an explicit decision to retire them.
5. ~~Verification that the hosted API never grows a document route.~~
   **Done in v6.11.54** — `v6141`, 24 checks, 9 of which fail if the guard is
   removed.

Items 1–3 are item 3 in `PENDING-AND-OPEN-ITEMS.md` and are blocked on the
storage/supplier decision. **Item 5 was the only one closable by a commit, and it
is closed.**

## 5. What this document is not

It is not a claim that documents are safe. It is a claim about **which server**
serves them, verified, plus an unchanged statement that the legacy store has no
document-level authorization and that no real file has been accessed, migrated or
deleted.
