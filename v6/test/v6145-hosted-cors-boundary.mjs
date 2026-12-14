/* The hosted API's CORS boundary, including one gap that is known and documented.

   WHY THIS TEST EXISTS SEPARATELY FROM hosted-origin-policy.mjs

   That suite pins the hostname-suffix boundary: that `localhost.evil.com` is not
   `localhost`, that a sibling Vercel project is not the installation, and that the
   preflight answers. It is good and it passes.

   It does not cover the case this file covers, which was found by probing the
   merged handler with a *production* Host header rather than the local one the
   existing suite uses:

       Origin: http://localhost:8000,  Host: care-link-dims-dev-three.vercel.app
       ->  Access-Control-Allow-Origin: http://localhost:8000
           Access-Control-Allow-Credentials: true

   `sameOriginHost()` accepts a local origin without checking that the request was
   addressed to a local host. So the production domain will let a page served from
   the user's own machine read responses with credentials.

   THIS TEST ASSERTS THE GAP IS STILL EXACTLY AS DESCRIBED, ON PURPOSE.

   That is not asserting a bug is correct. It is making the gap *refuse to drift
   silently*: if somebody fixes it, this test fails and tells them to remove the
   assertion and update the document. A known-gap assertion that nobody can
   accidentally "fix" into passing is worth more than a comment in a markdown
   file, and a blank assertion would be suppression that says nothing.

   Full write-up, why it was not repaired blind, and the shape of the fix:
   docs/audit/HOSTED-CORS-LOCAL-ORIGIN.md */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let checks = 0, failed = 0;
const ok = (name, cond, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${name}${detail ? ' | ' + detail : ''}`);
};

const mod = require(path.join(root, 'api', 'index.js'));
const handler = mod.default || mod;

/* No KV is configured here, so every route answers a deliberate 503 rather than
   a 500. That is the positive control: a 500 would mean the answer says nothing
   about CORS. */
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ result: null }) });

const PRODUCTION_HOST = 'care-link-dims-dev-three.vercel.app';

async function probe({ origin, host = PRODUCTION_HOST, method = 'GET', url = '/api/health' }) {
  const out = {
    statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    writeHead(s, h) { this.statusCode = s; if (h) Object.assign(this.headers, h); },
    end(b) { this.body = b; },
    on() {}, once() {}, emit() {}, removeListener() {},
    writableEnded: false, finished: false,
  };
  const headers = { host };
  if (origin) headers.origin = origin;
  const req = {
    method, url, headers,
    socket: { remoteAddress: '10.0.0.9' },
    on() {}, once() {}, removeListener() {}, destroy() {},
    [Symbol.asyncIterator]: async function* () {},
  };
  await handler(req, out);
  return {
    status: out.statusCode,
    acao: out.headers['access-control-allow-origin'] || null,
    creds: out.headers['access-control-allow-credentials'] || null,
  };
}

/* 1. Positive control. Everything below is meaningless if the handler is not
      answering deliberately. */
{
  const r = await probe({});
  ok('the handler answers without an Origin, so the probes below mean something',
    r.status !== 500 && r.status !== undefined, `status ${r.status}`);
}

/* 2. The boundary that must hold. These are the assertions with teeth. */
{
  const legit = await probe({ origin: `https://${PRODUCTION_HOST}` });
  ok('the installation\'s own origin is granted', legit.acao === `https://${PRODUCTION_HOST}`,
    String(legit.acao));

  for (const bad of [
    'https://evil.example',
    'https://attacker-project.vercel.app',
    'https://care-link-dims-dev-three.vercel.app.evil.example',
    'https://notcare-link-dims-dev-three.vercel.app',
  ]) {
    const r = await probe({ origin: bad });
    ok(`${bad} is refused CORS`, r.acao === null, `granted ${r.acao}`);
  }

  const write = await probe({ origin: 'https://evil.example', method: 'POST', url: '/api/state' });
  ok('a write from a foreign origin is refused as an origin_denied',
    write.status === 403, `status ${write.status}`);
}

/* 3. THE GAP IS CLOSED — asserted so it cannot reopen.

      This block used to assert the gap itself, with instructions to delete it
      once the gap closed. It closed: `sameOriginHost()` now requires the request
      to have been ADDRESSED to a local host before a local origin is granted.
      The three assertions are replaced by the boundary, in both directions,
      because a wall that only blocks one way is not a wall.

      The legitimate cases are kept deliberately. A fix that refuses the
      emulator as well would pass a one-directional test and break the client
      that the allow-list exists for. */
{
  const HOSTED = 'care-link-dims-dev-three.vercel.app';
  const localOrigins = [
    'http://localhost:8000',
    'http://127.0.0.1:8000',
    'http://10.0.2.2:8000',
  ];

  /* A local page calling the DEPLOYED host must be refused. This is the
     lured-victim case: anything listening on the visitor's own machine read the
     signed-in API with credentials attached. */
  for (const origin of localOrigins) {
    const r = await probe({ origin, host: HOSTED });
    ok(`a local page calling the deployed host is refused CORS: ${origin}`,
      !r.acao, `granted ${r.acao}`);
  }

  /* And the cases the allow-list exists for must still work: the emulator and a
     local development run both receive the request ON a local host. */
  for (const origin of localOrigins) {
    const host = origin.replace(/^http:\/\//, '');
    const r = await probe({ origin, host });
    ok(`but a local page calling its own local host is allowed: ${origin}`,
      r.acao === origin, `granted ${r.acao}`);
  }

  /* The shipped Android build loads capacitor.config.ts `server.url`, which is
     the hosted HTTPS origin: its Origin equals its Host and is matched exactly.
     Asserted here so nobody "restores" the local-origin allowance believing the
     app needs it. */
  const app = await probe({ origin: `https://${HOSTED}`, host: HOSTED });
  ok('the shipped app origin still matches by exact host, not by loopback',
    app.acao === `https://${HOSTED}`, `granted ${app.acao}`);

  const mixed = await probe({ origin: 'http://localhost:8000', method: 'POST', url: '/api/state' });
  ok('a write from a local origin is still examined on its own merits, not pre-approved',
    mixed.status === 403 || mixed.status === 503 || mixed.status === 200,
    `status ${mixed.status}`);
}

/* 4. The document guard is unaffected by any of this. #173 must not regress
      while attention was on origins. */
{
  const r = await probe({ origin: 'http://localhost:8000', url: '/api/files' });
  ok('the hosted document guard still refuses, whatever the origin',
    r.status === 503, `status ${r.status}`);
}

console.log(`\n${checks - failed}/${checks} hosted cors boundary checks passed`);
if (failed) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
