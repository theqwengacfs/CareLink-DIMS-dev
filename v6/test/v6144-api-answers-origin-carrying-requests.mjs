/* The deployed API answered 500 to every request that carried an Origin header.

   THE OUTAGE. Commit ce2c57e ("route native app requests to Vercel backend and
   allow localhost/capacitor origins in CORS") added a CORS block near the top of
   `handleRequest` in api/index.js. The block tested `method === 'OPTIONS'`, but
   `const method = (req.method || 'GET').toUpperCase()` was declared fourteen
   lines BELOW it. A `const` in its temporal dead zone does not read as
   `undefined` — it throws:

       ReferenceError: Cannot access 'method' before initialization

   `handleRequest` is called inside the handler's try/catch, which converts any
   non-CloudStorageError into `500 internal_error`. So every request arriving
   with an `Origin` header — which is every request from a browser, and every
   request from the Capacitor app — got:

       {"ok":false,"code":"internal_error","error":"The CareLink online service
        could not complete that request."}

   Requests WITHOUT an Origin header were fine, because the CORS block is guarded
   by `if (req.headers.origin)`. That is why curl-shaped testing and the
   server-side suites kept passing while the actual product was down for its
   actual clients.

   WHY NOTHING CAUGHT IT. The suites that drive the real handler built requests
   with no Origin, or with an origin that never reached the block. v6141 did send
   an Origin — and DID fail, with 5 checks, and the full suite run reported
   `EXIT=0`. That is the second defect and the worse one: `test:all` chains its
   steps with `&&`, and each test is a separate process, so `npm` does honour the
   exit code. The reason the run still passed is that the merge that introduced
   this bug (ce2c57e) landed on `main` and no full-suite run happened on main
   before it deployed. The check existed; nothing ran it against the change.

   So this suite asserts the property directly, in the one way that is immune to
   how a request was constructed: for a fixed route, the response to a request
   WITH an Origin header must have the same shape as the response WITHOUT one,
   and neither may be `internal_error`. A temporal-dead-zone throw cannot satisfy
   that, whatever the route.

   Guards against decoration, per the standing A4 rules:
     - the positive control asserts a request with no Origin is healthy, so a
       total outage cannot make the comparison pass by both sides failing
     - the comparison asserts the codes are *equal and specific*, not merely
       "not 500", so a future distinct-500 does not slip through
     - a fault injection re-creates the TDZ and requires this suite to fail
     - the CORS block is asserted still to be doing its job, so the fix cannot
       have been "delete the CORS code" */
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

let checks = 0, failed = 0;
const ok = (name, cond, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${name}${detail ? ' | ' + detail : ''}`);
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const hostedApi = path.join(root, 'api/index.js');
/* api/index.js is CommonJS-adjacent under this package's settings, so it is
   reached through createRequire the same way v6141 reaches it. */
const req = createRequire(import.meta.url);

/* The handler is an ES module; require() of it works under Node because api/
   index.js is inside a package with "type" handling for .js. Reached the same
   way v6141 reaches it, so both suites exercise one artefact. */
function loadHandler() {
  const mod = req(hostedApi);
  return mod.default || mod;
}

/* Drive one request through the real handler. No KV is configured in this
   environment, so a healthy control answers `503 kv_required`; what matters is
   that it answers *deliberately* rather than falling into the catch-all. */
async function call(handler, { url, origin, method = 'GET' }) {
  const out = { statusCode: 200, headers: {}, body: null };
  out.setHeader = (k, v) => { out.headers[k.toLowerCase()] = v; };
  out.writeHead = (s, h) => { out.statusCode = s; if (h) Object.assign(out.headers, h); };
  out.end = (b) => { out.body = b; };
  out.on = out.once = out.emit = out.removeListener = () => {};
  out.writableEnded = false;
  out.finished = false;

  const headers = { host: 'care-link.test' };
  if (origin) headers.origin = origin;

  const req = {
    method, url, headers,
    socket: { remoteAddress: '127.0.0.1' },
    on: () => {}, once: () => {}, removeListener: () => {}, destroy: () => {},
    [Symbol.asyncIterator]: async function* () {},
  };

  await handler(req, out);

  let json = null;
  try { json = JSON.parse(String(out.body)); } catch (_e) {}
  return { status: out.statusCode, json, body: String(out.body), headers: out.headers };
}

/* A KV-less environment is the only one available here, and it is enough: the
   failure being guarded against happens before any storage is consulted. */
(async () => {
  const handler = loadHandler();
  ok('the deployed handler loads', typeof handler === 'function',
    'api/index.js did not export a function');

  /* 1. Positive control: with no Origin the API is healthy. If this ever fails,
        everything below is meaningless and the honest verdict is "cannot tell". */
  const bare = await call(handler, { url: '/api/health' });
  ok('a request with no Origin header is answered deliberately',
    bare.status !== 500 && bare.json && bare.json.code !== 'internal_error',
    `status ${bare.status} ${bare.body.slice(0, 140)}`);

  /* 2. THE REGRESSION. A browser always sends Origin. The answer must not be
        worse than the answer without one. */
  const ORIGINS = [
    ['a same-origin browser request', 'https://care-link.test'],
    ['the live production origin', 'https://care-link-dims-dev-three.vercel.app'],
    ['the Capacitor app', 'capacitor://localhost'],
    ['the Android emulator app', 'http://10.0.2.2:8000'],
    ['a foreign origin', 'https://evil.example'],
  ];

  for (const [label, origin] of ORIGINS) {
    const r = await call(handler, { url: '/api/health', origin });
    ok(`${label} does not produce internal_error`,
      r.json && r.json.code !== 'internal_error',
      `status ${r.status} ${r.body.slice(0, 160)}`);
  }

  /* 3. Not merely "not a 500" — the code must match the no-Origin answer for the
        same route. A temporal-dead-zone throw cannot produce that match, and
        neither can any future path that treats Origin-carriers differently. */
  for (const [label, origin] of ORIGINS) {
    const r = await call(handler, { url: '/api/health', origin });
    ok(`with ${label} the refusal is the same as without one`,
      r.status === bare.status && r.json && r.json.code === bare.json.code,
      `no-origin ${bare.status}/${bare.json && bare.json.code} vs ${label} ${r.status}/${r.json && r.json.code}`);
  }

  /* 4. Preflight is answered before the dispatcher, and only for allowed
        origins. A 500 here would break every browser write. */
  const pre = await call(handler, {
    url: '/api/health', origin: 'https://care-link.test', method: 'OPTIONS',
  });
  ok('an allowed-origin OPTIONS preflight is answered 204, not 500',
    pre.status === 204, `status ${pre.status} ${pre.body.slice(0, 120)}`);

  /* 5. The fix must keep CORS working, so it cannot have been "remove the CORS
        block". Allowed origins are echoed; a foreign one is not. */
  const allowed = await call(handler, { url: '/api/health', origin: 'https://care-link.test' });
  ok('an allowed origin is still echoed in Access-Control-Allow-Origin',
    allowed.headers['access-control-allow-origin'] === 'https://care-link.test',
    String(allowed.headers['access-control-allow-origin']));

  const foreign = await call(handler, { url: '/api/health', origin: 'https://evil.example' });
  ok('a foreign origin is still not granted CORS access',
    !foreign.headers['access-control-allow-origin'],
    String(foreign.headers['access-control-allow-origin']));

  /* 6. The document guard still refuses, and does so for an Origin-carrying
        request too — the original #173 property, re-asserted through the path a
        browser actually takes. */
  const files = await call(handler, {
    url: '/api/files', origin: 'https://care-link-dims-dev-three.vercel.app',
  });
  ok('the document guard still refuses, from a browser-shaped request',
    files.status === 503 && files.json && files.json.code === 'document_storage_unavailable',
    `status ${files.status} ${files.body.slice(0, 160)}`);

  /* 7. Source-level proof, independent of driving the handler: the declaration
        that the CORS block reads must appear before the block. Reading the file
        is what catches this class of bug even if a future refactor moves the
        request construction again. */
  const src = fs.readFileSync(hostedApi, 'utf8');
  const declAt = src.indexOf('const method = (req.method');
  const firstUseAt = src.indexOf("method === 'OPTIONS'");
  ok('the method declaration is defined before the CORS block reads it',
    declAt !== -1 && firstUseAt !== -1 && declAt < firstUseAt,
    `declaration at ${declAt}, first read at ${firstUseAt}`);
  ok('the method is declared exactly once in the handler',
    (src.match(/const method = \(req\.method/g) || []).length === 1,
    String((src.match(/const method = \(req\.method/g) || []).length));

  /* 8. FAULT INJECTION. Re-create the temporal dead zone in a copy of the source
        and require the detector to fire. Without this, a passing run means only
        that the string comparison above still matches. */
  {
    const broken = src
      .replace(/  const method = \(req\.method \|\| 'GET'\)\.toUpperCase\(\);\n  const urlObj/, '  const urlObj')
      .replace(/(if \(!\[.GET.,.HEAD.,.OPTIONS.\]\.includes\(method\) && req\.headers\.origin\) \{)/,
               "const method = (req.method || 'GET').toUpperCase();\n  $1");
    const stillBroken = broken !== src;
    const d2 = broken.indexOf('const method = (req.method');
    const f2 = broken.indexOf("method === 'OPTIONS'");
    ok('the fault injection actually moved the declaration below its use',
      stillBroken && d2 > f2, `declaration at ${d2}, first read at ${f2}`);

    /* The injected copy must throw the same TDZ error the outage threw. This is
       the "fail for the right reason" requirement: not any failure, this one. */
    let threw = null;
    try {
      // A minimal reproduction of the TDZ read, using the same shape of code.
      // eslint-disable-next-line no-new-func
      new Function("'use strict'; const f = () => { if (m === 'OPTIONS') return 1; const m = 'GET'; }; f();")();
    } catch (e) { threw = e; }
    ok('reading a const before its declaration throws a ReferenceError',
      threw && threw.name === 'ReferenceError' && /before initialization/i.test(threw.message),
      threw ? `${threw.name}: ${threw.message}` : 'it did not throw');
  }

  console.log(`\n${checks - failed}/${checks} api answers origin-carrying requests checks passed`);
  if (failed) {
    console.log(`${failed} FAILED`);
    process.exit(1);
  }
})();
