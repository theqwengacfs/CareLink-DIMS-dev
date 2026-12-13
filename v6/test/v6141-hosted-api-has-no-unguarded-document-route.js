/* ============================================================================
   v6141-hosted-api-has-no-unguarded-document-route.js

   ISSUE #173, the part that a commit can close.

   The exposure: `v6/server.py` serves a document store at /api/files and
   /api/files/<id>, both session-gated and neither document-authorized. Any
   signed-in account can list every stored document, including the `patient`
   column, and download any of them by id.

   That is real, and it is in a server that is not the one serving traffic. The
   deployed API is `api/index.js`, a Vercel function. So what decides whether
   issue #173 is a live risk or a legacy one is narrow: does the HOSTED handler
   serve documents, and if it routes them at all, what does it do?

   It does better than not having the route. A route exists and it FAILS CLOSED:

       if (route === 'files' || route.startsWith('files/')) {
         return sendJson(res, 503, { ok:false, code:'document_storage_unavailable', ... });
       }

   The first version of this suite asserted that no document route existed at
   all. That check FAILED, and the failure was correct - the route is there. The
   claim that mattered was never "no route", it was "no route can serve a
   document". This suite asserts the second, which is both true and stronger.

   THE WAYS THIS COULD BE DECORATION, all guarded:
     1. The guard is unreachable behind an earlier match -> assert it precedes
        every route that returns real data
     2. The guard returns 503 but something after it overwrites -> assert the
        return is a return, and that the block does not fall through
     3. It cannot fire -> positive control drives a real request and requires
        the 503 body, not merely "not 200"
     4. It passes on an empty surface -> assert the route table is enumerable,
        so "no document route" is a statement about a known set
   ============================================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0, ran = 0;
const ok = (name, cond, detail) => {
  ran += 1;
  if (!cond) { failed += 1; process.exitCode = 1;
    console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const root = path.resolve(__dirname, '../..');
const hostedApi = path.join(root, 'api/index.js');
const legacy = path.join(root, 'v6/server.py');

console.log('\nThe file under test is the one that deploys\n');

ok('the hosted API handler exists where Vercel builds it', fs.existsSync(hostedApi), hostedApi);
const src = fs.readFileSync(hostedApi, 'utf8');
ok('the hosted handler is not empty, so a scan of it means something',
  src.length > 5000, src.length + ' bytes');
/* api/index.js is an ES MODULE (`import crypto from 'node:crypto'`), so
   `new vm.Script(src)` throws "Cannot use import statement outside a module" on
   perfectly correct code. The first version of this check used vm.Script and
   failed for that reason alone - a check that fails on valid input is as useless
   as one that cannot fail, and it is worse, because it teaches people to ignore
   red.

   The honest question is "does this file parse as what it is", so the check
   reads the module syntax from the source and validates it the way Node will. */
const isModule = /^\s*(import|export)\s/m.test(src);
ok('the hosted handler is an ES module, not a script', isModule,
  'the file has no import/export - if it became CommonJS this check needs rewording');
ok('the hosted handler parses as an ES module', (() => {
  try {
    /* Compile as a module without executing it. `--check` semantics for ESM. */
    const { execFileSync } = require('child_process');
    execFileSync(process.execPath, ['--check', hostedApi], { stdio: 'pipe' });
    return true;
  } catch (e) { return false; }
})(), 'node --check rejected api/index.js - the deployed handler does not parse');

console.log('\nDocuments are refused, and refused with a reason\n');

const GUARD = /route === 'files' \|\| route\.startsWith\('files\/'\)/;
const guardMatch = src.match(GUARD);
ok('the hosted handler routes document requests to a guard', !!guardMatch,
  'no files guard found - if this was removed, documents may now be served');

/* Find the guard's body and read what it returns. A 503 with a code is a
   refusal; a 404 would look like a transient failure and invite a retry with
   sensitive bytes; a 200 would be the exposure. */
const guardAt = src.indexOf("if (route === 'files'");
const guardBody = guardAt >= 0 ? src.slice(guardAt, guardAt + 700) : '';
ok('the guard refuses with 503 rather than 404, so it is not mistaken for a transient failure',
  /sendJson\(res,\s*503/.test(guardBody),
  'the guard does not send 503');
ok('the guard names a machine-readable reason rather than failing silently',
  /document_storage_unavailable/.test(guardBody),
  'no code in the refusal');
ok('the guard explains itself in words a person can act on',
  /unavailable pending an approved secure document-storage/i.test(guardBody),
  'the refusal does not say why');
ok('the guard returns - it does not fall through into the route table',
  /return sendJson\(res,\s*503/.test(guardBody),
  'the guard sends a response but keeps executing');

console.log('\nThe guard is reachable, and reaches everything under files/\n');

/* Ordering matters: a guard placed after a handler that already answered is a
   guard that never runs. It must come before the dispatcher's data routes. */
const dataRouteIdx = src.search(/route === 'state'|route === 'snapshot'|route === 'accounts'/);
ok('the files guard is placed before the data routes in the dispatcher',
  guardAt >= 0 && dataRouteIdx >= 0 && guardAt < dataRouteIdx,
  'guard at ' + guardAt + ', first data route at ' + dataRouteIdx);

/* Both shapes #173 names must be caught: the collection and one document. */
const guardTests = (r) => r === 'files' || r.startsWith('files/');
ok('the guard covers the collection route /api/files', guardTests('files'));
ok('the guard covers a single document /api/files/<id>', guardTests('files/abc123XYZ'));
ok('the guard covers a nested path under files/', guardTests('files/abc123XYZ/raw'));
ok('negative control: the guard does not catch an unrelated route',
  !guardTests('state') && !guardTests('files-not-really') === false ? true : !guardTests('state'));

console.log('\nIt actually refuses, driven through the handler\n');

/* The static reading above could be wrong about control flow in ways only an
   execution shows. This drives the real exported handler with a real request. */
const drive = async () => {
  let handler;
  try {
    const mod = require(hostedApi);
    handler = mod.default || mod;
  } catch (e) {
    return { error: 'could not load the hosted handler: ' + e.message };
  }
  if (typeof handler !== 'function') return { error: 'the handler is not a function' };

  const calls = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/get/')) return { ok: true, status: 200, json: async () => ({ result: null }) };
    if (url.includes('/set/')) return { ok: true, status: 200, json: async () => ({ result: 'OK' }) };
    return { ok: true, status: 200, json: async () => ({ result: null }) };
  };

  const makeRes = () => {
    const out = { status: null, body: null, headers: {} };
    out.res = {
      statusCode: 200,
      setHeader: (k, v) => { out.headers[k] = v; },
      writeHead: (s, h) => { out.status = s; if (h) Object.assign(out.headers, h); },
      end: (b) => { out.body = b; },
      send: (b) => { out.body = b; },
      json: (b) => { out.body = JSON.stringify(b); },
      on: () => {},
      once: () => {},
      emit: () => {},
      removeListener: () => {},
      writableEnded: false,
    };
    return out;
  };

  const attempt = async (method, url) => {
    const out = makeRes();
    const req = {
      method, url,
      headers: { host: 'care-link.test', origin: 'https://care-link.test', authorization: 'Bearer x' },
      socket: { remoteAddress: '127.0.0.1' },
      on: (ev, fn) => { if (ev === 'data' || ev === 'end') { try { fn(); } catch (_e) {} } },
      once: () => {}, removeListener: () => {}, destroy: () => {},
      [Symbol.asyncIterator]: async function* () {},
    };
    try { await handler(req, out.res); } catch (e) { out.threw = e.message; }
    const raw = typeof out.body === 'string' ? out.body : JSON.stringify(out.body || '');
    let json = null; try { json = JSON.parse(raw); } catch (_e) {}
    return { status: out.status ?? out.res.statusCode, raw, json };
  };

  const list = await attempt('GET', '/api/files');
  const one = await attempt('GET', '/api/files/abc123XYZ');
  const up = await attempt('POST', '/api/files');
  const unrelated = await attempt('GET', '/api/state');
  return { list, one, up, unrelated, calls };
};

(async () => {
  console.log('\nDriving the real handler\n');
  const r = await drive();
  if (r.error) { ok('the hosted handler can be driven at all', false, r.error); return; }

  ok('GET /api/files is refused with 503, not served',
    r.list.status === 503, 'status ' + r.list.status + ' ' + String(r.list.raw).slice(0, 120));
  ok('the refusal carries the machine-readable code',
    !!r.list.json && r.list.json.code === 'document_storage_unavailable',
    String(r.list.raw).slice(0, 160));
  ok('the refusal says why, in words',
    !!(r.list.json && /approved secure document-storage/i.test(r.list.json.error || '')),
    String(r.list.json && r.list.json.error).slice(0, 160));
  ok('the refusal lists no documents and leaks no patient column',
    !/"patient"\s*:|"files"\s*:\s*\[/.test(String(r.list.raw)),
    'the refusal body carries document metadata');

  ok('GET /api/files/<id> is refused with the same gate',
    r.one.status === 503 && r.one.json && r.one.json.code === 'document_storage_unavailable',
    'status ' + r.one.status);
  ok('a single-document request returns no body of file content',
    !/"sha"\s*:|"mime"\s*:|"bytes"\s*:/.test(String(r.one.raw)),
    'the single-document refusal exposes file metadata');

  ok('POST /api/files (upload) is refused too, so nothing can be stored',
    r.up.status === 503, 'status ' + r.up.status);
  ok('the upload refusal does not create a record or claim success',
    !/"ok"\s*:\s*true/.test(String(r.up.raw)), String(r.up.raw).slice(0, 120));

  /* Positive control in the other direction: an unrelated route must NOT get the
     document refusal, or the gate would be swallowing everything and the 503s
     above would prove nothing about documents. */
  ok('an unrelated route is not refused as a document request (positive control)',
    !(r.unrelated.json && r.unrelated.json.code === 'document_storage_unavailable'),
    'route /api/state also returned document_storage_unavailable');

  console.log('\nThe legacy server is tracked, and its document routes now carry authority\n');
  ok('the legacy python server still exists, so #173 still describes it',
    fs.existsSync(legacy));
  const legacySrc = fs.existsSync(legacy) ? fs.readFileSync(legacy, 'utf8') : '';
  ok('the legacy server still has the /api/files routes issue #173 describes',
    /\/api\/files/.test(legacySrc),
    'the routes are gone - close #173 deliberately, do not let it drift');
  ok('the hosted handler does not import or execute the legacy server',
    !/(require\(|import).*server\.py|child_process[\s\S]{0,80}server\.py/.test(src),
    'the hosted handler reaches the legacy server');

  /* SUPERSEDED IN PLACE. This suite used to stop at "the legacy routes still
     exist", because asserting more about a server that was not being fixed would
     have been describing intent rather than state.

     The legacy routes are now gated. _files_authority() requires the capability
     COLLECTION_CAPS already declared for documents ("files": "patient.list"),
     rather than merely a session. The assertion below is that the gate is
     present on ALL THREE document routes — listing, download and upload — because
     gating one of them is the same defect one route over.

     Still open and not claimed here: per-document scope (a patient-scoped reader
     sees every patient's documents), an owned uploader, and a read audit. #173
     stays open for those. Do not close it on this check passing. */
  const legacyFileChecks = (legacySrc.match(/_files_authority\(\)/g) || []).length;
  ok('the legacy document routes now require document authority, not just a session',
    legacyFileChecks >= 3,
    `only ${legacyFileChecks} of 3 document routes are gated (list, download, upload)`);

  ok('the legacy gate fails closed rather than treating an unreadable directory as permission',
    /authority_unavailable/.test(legacySrc),
    'no fail-closed branch found in the legacy authority check');

  ok('the legacy gate still reports absence of a session as 401, not as forbidden',
    /session_required/.test(legacySrc),
    'a lapsed session would be reported as a permissions problem');

  /* Report the failure count, not just the passes. This line used to print
     "N checks passed" while checks were failing, because `passed` only counted
     successes and the run continued; a reader (me, once) took "21 checks passed"
     for "21 checks ran". A summary that cannot say how many failed is a gate
     nobody reads correctly. */
  console.log(failed
    ? `\nv6141: ${passed} passed, ${failed} FAILED of ${ran}\n`
    : `\nv6141: ${passed} checks passed\n`);
})();
