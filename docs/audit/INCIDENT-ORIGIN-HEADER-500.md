# Incident: the deployed API answered 500 to every request carrying an Origin header

**Introduced:** `ce2c57e` — *"fix(android): route native app requests to Vercel
backend and allow localhost/capacitor origins in CORS"*
**Fixed:** `5141a5d` on `main`
**Detected by:** `v6/test/v6141`, whose exit code was then misread as a pass
**Severity:** total API failure for every browser and every Capacitor client;
silent to curl-shaped and server-side testing

---

## 1. What happened

`ce2c57e` added a CORS block near the top of `handleRequest` in `api/index.js`.
The block reads `method`:

```js
if (method === 'OPTIONS') {
  res.statusCode = 204;
  return res.end();
}
```

The declaration was fourteen lines **below** it:

```js
const method = (req.method || 'GET').toUpperCase();
```

A `const` read inside its temporal dead zone does not evaluate to `undefined`.
It throws:

```
ReferenceError: Cannot access 'method' before initialization
    at handleRequest (api/index.js:4672:5)
```

`handleRequest` is called inside the exported handler's try/catch, which converts
every error that is not a `CloudStorageError` or `MasterPackageError` into a 500:

```js
return sendJson(res, status, {
  ok: false,
  code: storage || master ? err.code : 'internal_error',
  error: storage || master ? err.message : 'The CareLink online service could not complete that request.',
});
```

So the failure mode was not a broken feature — it was **every route**, for every
client that sends an `Origin` header.

## 2. Why it looked fine

The CORS block is guarded by `if (req.headers.origin)`. A request without an
`Origin` header never touches the throwing line.

| Request | Before the fix |
|---|---|
| `curl /api/health` (no Origin) | **503 `kv_required`** — correct, deliberate |
| Browser `fetch /api/health` | **500 `internal_error`** |
| Capacitor app, `capacitor://localhost` | **500 `internal_error`** |
| `OPTIONS` preflight from a browser | **500 `internal_error`** |
| `/api/files` from a browser | **500 `internal_error`** — the guard was correct but unreachable |

Every server-side test, every API suite and every manual `curl` check built a
request without `Origin` and saw a healthy service. The clients that matter
always send one.

## 3. How it was found

Not by a new test — by an existing one, run late.

`v6141` drives the real handler and does send an `Origin`. After merging `main`
it failed **5 checks** and exited **1**. The failure was reported, and then
misread: the harness prints

```
v6141: 21 checks passed
```

because `passed` counted only successes. 21 + 5 = 26, and the true state was
*21 passed, 5 failed*. I read "21 checks passed" as "21 checks ran" and treated
it as a reduced check count rather than a failing gate. The exit code was correct
the whole time; the summary line invited the wrong reading through a pipe.

Both defects are now fixed in the harness: it prints `21 passed, 5 FAILED of 26`
when anything fails.

## 4. The fix

```js
async function handleRequest(req, res) {
  const method = (req.method || 'GET').toUpperCase();
  const urlObj = new URL(req.url || '/api/health', `http://${req.headers.host || 'localhost'}`);
  ...
```

The declaration is hoisted above the CORS block and the duplicate is deleted. No
other behaviour changes.

## 5. What now holds

`v6/test/v6144-api-answers-origin-carrying-requests.mjs` — **20 checks**.

The property it pins is deliberately immune to how a request was constructed:
*for a fixed route, the answer to a request carrying an `Origin` header must be
the same as the answer without one, and neither may be `internal_error`.*

That single comparison cannot be satisfied by a temporal-dead-zone throw, whatever
the route or the future refactor.

| Guard | Why |
|---|---|
| Positive control: no-Origin request must be healthy | a total outage must not make the comparison pass by both sides failing |
| Codes must be **equal and specific**, not merely "not 500" | a future distinct-500 does not slip through |
| Allowed origin still echoed; foreign origin still refused | the fix cannot have been "delete the CORS code" |
| `OPTIONS` preflight must be 204 | the browser write path is covered |
| `/api/files` with an Origin must still be 503 `document_storage_unavailable` | the #173 property re-asserted via the browser path |
| Source check: declaration index < first-read index | catches the class even if request construction changes |
| Fault injection re-creates the TDZ and requires a `ReferenceError` | "fails for the right reason", not any failure |

**Fault-injected, twice.** Re-introducing the exact ordering made `v6144` fail
**13 of 20** checks — including `no-origin 503/kv_required vs a same-origin
browser request 500/internal_error` — and made `v6141` fail 5. Both restored
byte-for-byte afterwards.

## 6. What this says about the process

The commit that caused this was a genuine improvement, tested the way it was
framed: by building the APK. Building an artefact proves it compiles. It does not
prove the server answers the request the artefact will send.

The generalisation worth keeping: **a change to how requests are constructed
must be tested with a request shaped like a client's, not a shape convenient to
the test harness.** Every suite here built requests by hand; none of them sent an
`Origin`, because none of them was a browser. The one that did caught it.

And the second lesson, which cost more time than the first: **a summary line that
counts successes is not a result.** It must count failures, or it will eventually
be read as one.
