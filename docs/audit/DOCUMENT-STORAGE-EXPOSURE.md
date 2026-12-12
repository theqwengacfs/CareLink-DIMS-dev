# Documents — what issue #173 is, and what is actually exposed

**Issue:** #173 · **Status:** the production path is closed; the legacy store is
not · **Last verified:** v6.11.55, against deployed commit `2f39fd8`
(READY/PROMOTED on `main`; the deployment id is not pinned here — see
`A4-SMALL-COUNT-DISCLOSURE.md` §7 for why a pinned id goes stale).

---

## 1. The exposure, stated exactly

`v6/server.py` serves a document store:

| Route | Line | Gate |
|---|---|---|
| `GET /api/files` | `v6/server.py:780` | session only |
| `GET /api/files/<id>` | `v6/server.py:764` | session only |
| `POST /api/files` | `v6/server.py:967` | session only |

"Session only" means **any signed-in account can list every stored document —
including the `patient` column — and download any of them by id.** No role, no
patient scope, no recipient, no scan, no read audit. That is the finding.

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
