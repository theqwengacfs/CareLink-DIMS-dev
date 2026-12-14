/* ============================================================================
   hosted-origin-policy.mjs

   The hosted API decides two things from the Origin header: whether to return
   CORS headers, and whether to allow a write. Both were written separately in
   the Android/Capacitor work, and the first one shipped three defects at once:

   1. `new URL(origin).host` carries the port, and it was compared against
      ['localhost','127.0.0.1']. `'localhost:8000'` is not in that list, so the
      allowlist could never match the development origin it was added for.

   2. The Android emulator's host loopback is 10.0.2.2, and the Capacitor config
      points its server.url at `http://10.0.2.2:8000`. That address was not in
      the list at all, and could not have matched for the same reason.

   3. The preflight block read `method` before it was declared further down the
      function - a temporal dead zone error on every OPTIONS request, so CORS
      preflight could not succeed even when the origin was allowed.

   What this suite pins is the BOUNDARY, not just the fix. A policy that allows
   everything would pass a naive "localhost works now" check and be a
   catastrophic regression, so refusal is asserted with the same weight as
   acceptance - including the suffix trick, which is the obvious way to walk
   past a `startsWith` or `endsWith` test on a hostname.

   Structural where it must be: this drives the real handler, so it proves the
   decision the deployed function makes, not a copy of it.
   ============================================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const apiPath = path.join(root, 'api/index.js');
const src = fs.readFileSync(apiPath, 'utf8');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

/* The handler is an ES module; load it the way Node will. */
const load = async () => (await import(`file://${apiPath}`)).default;

/* One request through the real handler. Nothing is stubbed except the
   transport: no KV is configured, so an ALLOWED request reaches the storage
   layer and answers 503 kv_required. That answers the question this suite asks,
   because the origin decision is made before storage is touched. */
const call = async (handler, { origin, method = 'POST', host = 'care-link-dims-dev-three.vercel.app' }) => {
  const headers = { host };
  if (origin !== null && origin !== undefined) headers.origin = origin;
  const req = { method, url: '/api/session', headers, body: '{}', query: {} };
  let status = 200;
  let body = '';
  const out = {};
  const res = {
    setHeader: (k, v) => { out[k.toLowerCase()] = v; },
    getHeader: (k) => out[k.toLowerCase()],
    removeHeader: () => {},
    get statusCode() { return status; },
    set statusCode(v) { status = v; },
    end: (b) => { body = b || ''; },
    write: (b) => { body += b; },
  };
  try { await handler(req, res); }
  catch (e) { return { threw: String(e && e.message), status, acao: null, body: '' }; }
  return { status, acao: out['access-control-allow-origin'] || null, body: String(body) };
};

(async () => {
  const handler = await load();

  console.log('\nThe helper exists once, so the two callers cannot disagree\n');

  ok('one shared origin decision is defined', /function\s+sameOriginHost\s*\(/.test(src));
  /* Assert the CALL, not the name of the binding it is stored in: a rename is
     not a regression, and a test that fails on one teaches people to edit the
     test. */
  ok('the CORS header decision uses it',
    /const\s+isAllowedOrigin\s*=\s*sameOriginHost\(/.test(src));
  ok('the write guard uses the same helper',
    /const\s+sameOrigin\s*=\s*sameOriginHost\(/.test(src));
  ok('neither site still compares .host against the bare host list',
    !/\[\s*'localhost'\s*,\s*'127\.0\.0\.1'\s*\]\.includes\(\s*orig/.test(src),
    'a .host value carries the port and can never match a bare hostname');
  ok('the helper compares hostname, not host, for the local allowlist',
    /url\.hostname/.test(src) && /LOCAL_APP_HOSTS/.test(src));

  console.log('\nPreflight can actually succeed\n');

  ok('method is declared before the preflight block reads it',
    src.indexOf('const method = (req.method') < src.indexOf("if (method === 'OPTIONS')"),
    'a later declaration is a temporal dead zone error on every OPTIONS request');
  ok('no second declaration of method shadows the first',
    (src.match(/const method = \(req\.method/g) || []).length === 1);

  /* A preflight, and the development origins, are exercised from a request
     ADDRESSED to the local host - which is what they are for.
     *
     * These cases used to send `host` as the production domain by default and
     * expect `http://localhost:8000` to be granted anyway. That is not the
     * development case; it is the defect recorded in
     * docs/audit/HOSTED-CORS-LOCAL-ORIGIN.md, and this suite was asserting it as
     * correct. A page on the visitor's own machine could read the signed-in API
     * with credentials attached. The contract the loop below is protecting - a
     * local development origin is accepted - is preserved and still asserted;
     * what changed is that the request must actually be local, as it is when a
     * developer or the emulator runs one.
     *
     * The shipped Android build is unaffected: capacitor.config.ts sets
     * `server.url` to the hosted HTTPS URL, so the app's webview loads FROM that
     * origin and its Origin equals its Host, matched by the exact-host
     * comparison. It never relied on this branch. */
  const preflight = await call(handler, { origin: 'http://localhost:8000', method: 'OPTIONS', host: 'localhost:8000' });
  ok('a preflight from an allowed origin answers instead of throwing',
    !preflight.threw, preflight.threw);
  ok('the preflight is 204, not an error', preflight.status === 204, String(preflight.status));
  ok('the preflight echoes the origin', preflight.acao === 'http://localhost:8000', String(preflight.acao));

  console.log('\nThe development origin the config actually points at is allowed\n');

  /* capacitor.config.ts sets server.url to 10.0.2.2:8000 during development and
     allowNavigation to localhost / 127.0.0.1. Both must be accepted when the
     request is addressed to that local host. */
  for (const host of ['localhost:8000', '127.0.0.1:8000', '10.0.2.2:8000', 'localhost']) {
    const origin = `http://${host}`;
    const r = await call(handler, { origin, host });
    ok(`allowed when addressed to the same local host: ${origin}`, r.acao === origin && r.status !== 403,
      `status=${r.status} acao=${r.acao}`);
  }

  /* And the same origins, sent to the DEPLOYED host, must be refused. This is
     the half that was missing: the allow-list decided from the Origin alone and
     never looked at where the request arrived. */
  for (const origin of ['http://localhost:8000', 'http://127.0.0.1:8000', 'http://10.0.2.2:8000', 'http://localhost']) {
    const r = await call(handler, { origin, host: 'care-link-dims-dev-three.vercel.app' });
    ok(`refused when a local page calls the deployed host: ${origin}`,
      r.acao !== origin && r.status === 403,
      `status=${r.status} acao=${r.acao}`);
  }

  const app = await call(handler, { origin: 'capacitor://localhost' });
  ok('allowed: capacitor://localhost', app.acao === 'capacitor://localhost' && app.status !== 403,
    `status=${app.status} acao=${app.acao}`);

  const own = await call(handler, { origin: 'https://care-link-dims-dev-three.vercel.app' });
  ok('allowed: the installation\'s own origin',
    own.acao === 'https://care-link-dims-dev-three.vercel.app' && own.status !== 403,
    `status=${own.status}`);

  console.log('\n...and nothing else is, which is the half that matters\n');

  const refused = [
    'https://evil.example.com',
    'https://attacker.vercel.app',
    'http://localhost.evil.com',
    'https://care-link-dims-dev-three.vercel.app.evil.com',
    'https://care-link-dims-dev-three.vercel.app@evil.com',
    'null',
    'http://192.168.1.50:8000',
  ];
  for (const origin of refused) {
    const r = await call(handler, { origin });
    ok(`refused: ${origin}`, r.status === 403 && r.acao === null,
      `status=${r.status} acao=${r.acao}`);
  }

  console.log('\nA write with no Origin is not refused as a cross-origin one\n');

  const none = await call(handler, { origin: null });
  ok('a request without an Origin is not turned into origin_denied',
    !/origin_denied/.test(none.body), none.body.slice(0, 80));

  console.log('\nReads stay open, so a probe from an unlisted page cannot write\n');

  const get = await call(handler, { origin: 'https://evil.example.com', method: 'GET' });
  ok('a GET from a foreign origin is not refused by the write guard',
    get.status !== 403, `status=${get.status}`);
  ok('a GET from a foreign origin receives no CORS header', get.acao === null, String(get.acao));

  console.log(`\n${passed} hosted-origin checks passed\n`);
})().catch((e) => {
  console.error('  FAIL  the suite could not run —', e && e.message);
  process.exitCode = 1;
});
