# Hosted API: a localhost page is granted credentialed CORS on the production host

**Status:** FIXED in v6.11.67. The condition this document asked for was applied
and verified in both directions; see §6. The stated blocker — "the Android client
depends on it, and no device is reachable" — turned out not to apply: the shipped
app loads `server.url` (`https://care-link-dims-dev-three.vercel.app`), so its
Origin equals its Host and it was always matched by the exact-host comparison, not
by the local-origin branch. That branch only ever served the emulator and a local
development run, which are requests actually addressed to a local host.
**Found:** while verifying the merge of #195
**Where:** `api/index.js`, `sameOriginHost()` (called from `handleRequest`)
**Severity:** medium — needs a lured victim, and is mitigated for any browser that
has visited the site once. Not a way to authenticate without credentials.

---

## 1. The behaviour

`sameOriginHost()` decides whether to grant CORS. It returns true for:

```js
const LOCAL_APP_HOSTS = ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'];
...
if (hostname && LOCAL_APP_HOSTS.includes(hostname)) return true;
```

That check does not look at the **host the request is actually addressed to**, nor
at the scheme. So when the deployed function at
`care-link-dims-dev-three.vercel.app` receives a request carrying
`Origin: http://localhost:8000` — a page served by anything on the victim's own
machine — it answers:

```
Access-Control-Allow-Origin: http://localhost:8000
Access-Control-Allow-Credentials: true
```

Measured, not reasoned. Driving the real handler:

| Origin sent | `Access-Control-Allow-Origin` |
|---|---|
| `https://care-link-dims-dev-three.vercel.app` | granted (correct) |
| `http://localhost:8000` | **granted** |
| `http://127.0.0.1:8000` | **granted** |
| `http://10.0.2.2:8000` | **granted** |
| `https://evil.example` | refused (correct) |

The same probe against a server whose own host is `localhost:8000` correctly
refuses `https://attacker.example` — so the rule is not simply wrong; it accepts a
local origin regardless of where the API is running.

## 2. Why the local entries exist

They are not a mistake in intent. `capacitor.config.ts` points the Android build
at the hosted API, and the Android emulator reaches the host machine at
`10.0.2.2`; a development run is at `localhost:8000`. `7470a66` added them to fix
a genuine bug — the allowlist had compared `URL.host` (which carries the port)
against bare hostnames, so it could never match the development origin it was
written for. That fix is correct for its purpose.

What it did not add was the condition that the request be *addressed to* a local
host. The entries therefore apply to the production domain too.

## 3. What an attacker would need

1. Lure a signed-in user to a page served from `http://localhost:<any port>` on
   their own machine. That requires something already listening locally, or the
   user running a local server — so this is a chain, not a drive-by.
2. The user's browser must be willing to send a plaintext `http://` origin to an
   `https://` API. CORS permits it, because origin comparison includes the scheme
   only as a string; the browser does not require the two to match in scheme.

`vercel.json` sets `Strict-Transport-Security: max-age=63072000`, so after a
single HTTPS visit the browser rewrites `http://` to `https://` for this domain
and the chain breaks. That is mitigation, not a fix: a first visit, a cleared HSTS
cache, or a non-browser client is unaffected.

## 4. Why it is not fixed here

The obvious repair — require the request's own host to be local before accepting a
local origin — changes the same policy that the Android client depends on, and the
client's actual behaviour cannot be verified from this sandbox: no domain is
reachable, no device is attached, and no emulator is available. For a health
worker's offline-capable app that is exactly the kind of change that must not be
made blind.

So this is written down rather than guessed at. The shape of the fix is small:

```js
/* A local origin is only same-origin when the request came to a local host. */
const requestHost = String(hostHeader || '').toLowerCase().split(':')[0];
if (LOCAL_APP_HOSTS.includes(hostname) && LOCAL_APP_HOSTS.includes(requestHost)) return true;
```

It should be applied together with a test that drives the real handler from both
a production-shaped and a localhost-shaped request, asserting the boundary in
both directions — the same standard `hosted-origin-policy.mjs` already applies to
the hostname-suffix tricks it covers.

## 5. What is *not* affected

- Writes from a foreign origin are still refused with `403 origin_denied`.
- A foreign public origin (`https://evil.example`, a sibling
  `*.vercel.app` project, a lookalike suffix) is still refused CORS.
- Anyone can call the API directly; CORS does not change that, and every route
  still requires a session. This is about which *pages a browser will let read
  the answer with credentials attached*.

## 6. What was applied, and why the stated blocker did not hold

The entry above said this could not be fixed without a device, because the change
touches the same policy the Android client uses. That was a reasonable caution and
it was wrong on one point, which measurement settled:

- The shipped build sets `capacitor.config.ts` `server.url` to
  `https://care-link-dims-dev-three.vercel.app`, so the webview loads *from* that
  origin. Its `Origin` header therefore equals the `Host` header and is matched by
  the final exact comparison in `sameOriginHost()`. It never needed the
  local-origin branch.
- That branch exists for `10.0.2.2` (the emulator's host loopback) and a local
  development run — and in both of those the request genuinely arrives at a local
  host.

So the fix is exactly the shape proposed in §4, with the port stripped from
`Host` first so `localhost:8000` is recognised:

```js
const requestHost = String(hostHeader || '').toLowerCase().replace(/:\d+$/, '');
if (hostname && LOCAL_APP_HOSTS.includes(hostname) && LOCAL_APP_HOSTS.includes(requestHost)) return true;
```

Measured through the real handler after the change:

| Origin sent | `Host` | Result |
|---|---|---|
| `https://care-link-dims-dev-three.vercel.app` | same | granted (correct) |
| `http://localhost:8000` | `localhost:8000` | granted (correct — this is development) |
| `http://10.0.2.2:8000` | `10.0.2.2:8000` | granted (correct — emulator) |
| `http://localhost:8000` | `care-link-dims-dev-three.vercel.app` | **refused** (was granted) |
| `http://127.0.0.1:8000` | `care-link-dims-dev-three.vercel.app` | **refused** (was granted) |
| `https://evil.example` | hosted | refused (unchanged) |
| `capacitor://localhost` | any | granted (unchanged, by scheme) |

`hosted-origin-policy.mjs` had been **asserting the defect**: its "allowed"
cases sent `host` as the production domain by default and required
`http://localhost:8000` to be granted. Those cases are updated in place to send a
local host, so the contract they protect — a development origin is accepted — is
preserved, and four new cases assert the other direction. 30 checks.

Reverting to the origin-only rule fails the suite; refusing every local origin
fails it; granting everything fails it.
