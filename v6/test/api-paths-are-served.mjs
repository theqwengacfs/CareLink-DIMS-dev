/* Every path the shipped client calls must be a path the service serves.

   This exists because of a mistake I made and then repeated. I diagnosed a
   defect in `v6/src/sync.js`, which is the retired pre-v6 client and is in no
   build input, and I added a server route for a caller that does not ship. The
   reverse error is cheaper to check and more damaging: code that DOES ship,
   calling a path that was never routed. The client gets a 404, `_json()`
   returns ok:false, and the feature reports a refusal as though a person or a
   policy had said no.

   Measured while writing this: `api/rollback` was called by the shipped sync and
   by the governance console, and the service has no such route. The governance
   dialog promised "restores the central host state to an earlier revision
   snapshot while recording an immutable audit event". It did neither.

   The list below is the set of paths that are deliberately not served by
   `api/index.js` because they are not routes at all.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..', '..');
const modules = require('./modules');

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

/* ---- what the server serves ------------------------------------------- */

const server = fs.readFileSync(path.join(root, 'api', 'index.js'), 'utf8');
const routes = new Set([...server.matchAll(/route\s*===?\s*'([^']+)'/g)].map((m) => m[1]));
/* Routes checked against a list rather than string equality. */
for (const m of server.matchAll(/\[([^\]]*)\]\.includes\(route\)/g)) {
  for (const r of m[1].matchAll(/'([^']+)'/g)) routes.add(r[1]);
}
ok('the route table was read', routes.size > 50, `${routes.size} routes`);

/* ---- what ships, and what it calls ------------------------------------ */

/* Patterns that are configuration prose or documentation, not requests. */
const NOT_A_REQUEST = new Set([
  'ai',            /* the configured Ollama URL in ai.js; ollamaProbe is stubbed */
  'admin/referral-seat', /* the literal half of `api/admin/referral-seat/${mode}`;
                     confirm and recover both exist and are served */
  'credentials/vote',    /* a best-effort notify whose result is discarded with
                     .catch(()=>{}); the vote is recorded locally and the server
                     has no ceremony store. Listed so it is deliberate rather
                     than forgotten - see the note in hub6.js. */
  'v1/status', 'v1/orgUnits', 'v1/dataElements', 'v1/indicators',
  'v1/dhis2/dataValueSets', 'v1/fhir/Bundle',  /* a disabled interoperability surface */
]);

const callPattern = /\b(?:fetch|_json)\(\s*['"`]api\/([a-zA-Z0-9/\-_]*)['"`]?/g;
const offenders = [];

/* A call built by concatenation, `'api/admin/' + route`, cannot be resolved from
   the source alone. Rather than trust it, resolve the literal prefixes it builds
   from and require that at least one served route sits under each. */
const dynamicPrefixes = new Set(['admin/']);

for (const mod of modules) {
  const file = path.join(root, 'v6', 'src', mod);
  let src;
  try { src = fs.readFileSync(file, 'utf8'); } catch { continue; }
  for (const m of src.matchAll(callPattern)) {
    const routeName = m[1].replace(/\/+$/, '');
    /* `'api/admin/' + route` and template literals with a ternary inside are
       prefixes, not paths; the prefix check below covers them. */
    if (!routeName || routeName.endsWith('/') || dynamicPrefixes.has(routeName)) continue;
    if (NOT_A_REQUEST.has(routeName) || routeName.includes('${')) continue;
    if (routeName === 'admin' || routeName === 'ai') continue; /* prefix literals */
    if (!routes.has(routeName)) offenders.push(`${mod} → api/${routeName}`);
  }
  for (const built of src.matchAll(/'api\/([a-zA-Z0-9\-_]+)\/'\s*\+/g)) dynamicPrefixes.add(`${built[1]}/`);
}

/* Every dynamic prefix must actually have routes beneath it. */
const badPrefixes = [...dynamicPrefixes].filter((p) =>
  p !== 'admin/' && ![...routes].some((r) => r.startsWith(p)));
ok('dynamic route prefixes resolve to served routes', badPrefixes.length === 0, badPrefixes.join(', '));

ok('no shipped module calls an unrouted API path',
  offenders.length === 0, offenders.join('; '));

/* ---- the specific defect, pinned --------------------------------------- */

ok('api/rollback is not served', !routes.has('rollback'));
const hub = fs.readFileSync(path.join(root, 'v6', 'src', 'hub6.js'), 'utf8');
ok('the governance console no longer offers a rollback form that cannot work',
  !/data-form="gov-rollback"/.test(hub) && /no route that restores the central database/.test(hub));
ok('and it tells the person where a restore actually happens',
  /server\.py/.test(hub), 'no host reference');
const sync6 = fs.readFileSync(path.join(root, 'v6', 'src', 'sync6.js'), 'utf8');
ok('SYNC.rollback no longer posts to the missing route',
  !/api\/rollback/.test(sync6.replace(/\/\*[\s\S]*?\*\//g, '')));
ok('SYNC.rollback says plainly that nothing was changed',
  /nothing was changed/.test(sync6));

/* The retired pre-v6 client keeps its own copy of the call; that is precisely
   why this check reads the build input list rather than the src directory. */
const shipped = new Set(modules);
ok('the retired pre-v6 sync.js is not a build input', !shipped.has('sync.js'));
ok('and the shipped sync is sync6.js', shipped.has('sync6.js'));

console.log(`\n${passed} served-path checks passed\n`);

/* ---- the password on the onboarding sheet must be the one that works -----
   The sheet says "shown once, here". Measured before this: the client sent the
   password it had just displayed, the server ignored it and minted its own, and
   the client discarded the reply - so the person was handed a password that
   could not sign in while the working one was thrown away.

   The server's rule is deliberate and stays: it never accepts a chosen
   password, so a caller cannot set a reusable one (v6103-entry-security.mjs
   pins that). What had to change is the client, which must print what the
   service actually issued. */

const { clinicalFixture } = await import('./clinical-api-fixture.mjs');
const fx = await clinicalFixture();

const chosen = 'ChosenByTheClient1';
const first = await fx.call('credentials/provision',
  { method: 'POST', token: fx.tokens['kisumu.admin'], body: { username: 'caregiver.nairobird', password: chosen, mustChange: true } });
ok('provisioning succeeds', first.status === 200 && first.body.ok === true, String(first.status));
const row = (first.body.issued || [])[0] || {};
ok('a chosen password is not accepted as the account password',
  row.password && row.password !== chosen, JSON.stringify(row.password));
ok('the issued password is returned so it can be shown once',
  typeof row.password === 'string' && row.password.length >= 10);
ok('and the credential still demands a change at first sign-in',
  row.mustChange === true);

/* The client must print the service's answer, not the password it proposed. */
const appSrc = fs.readFileSync(path.join(root, 'v6', 'src', 'app.js'), 'utf8');
ok('the account sheet reads the provisioning response',
  /issuedRow\s*=\s*r\s*&&\s*r\.body\s*&&\s*Array\.isArray\(r\.body\.issued\)/.test(appSrc));
ok('and prints the password the service issued',
  /if\(issuedRow\.password !== temp\)/.test(appSrc) && /temp = issuedRow\.password/.test(appSrc));
ok('and warns on the sheet when they differ', /issued a different temporary password/.test(appSrc));
ok('and does not imply the account is live when the service was unreachable',
  /could not be reached, so this account exists on this device only/.test(appSrc));

console.log(`\n${passed} served-path checks passed\n`);

/* ---- the county officer must be told the password that works ------------
   `countySetPassword` set a local hash, fired provisioning, and discarded the
   reply, reporting "password reset complete". The service generates its own
   temporary password, so the one the officer was told to hand over was not the
   one the account held. This drives the real function and asks the service
   which password actually works. */

const hubSrc = fs.readFileSync(path.join(root, 'v6', 'src', 'hub6.js'), 'utf8');
ok('the county reset waits for the service',
  /async countySetPassword\(/.test(hubSrc) && /const r = await SYNC\._json\('api\/credentials\/provision'/.test(hubSrc));
ok('and refuses to call it complete when the service did not confirm',
  /localOnly:true/.test(hubSrc) && /do not tell the staff member a password until it is confirmed online/.test(hubSrc));
ok('and returns the issued password rather than the typed one',
  /issuedPassword:row\.password/.test(hubSrc));
ok('and the screen shows the issued password',
  /esc\(r\.issuedPassword\)/.test(hubSrc));

/* Which of the two candidate passwords the service actually accepts. The
   fixture records an identity-consistency refusal rather than a wrong-password
   refusal when the credential matches, so a wrong password is 401
   invalid_credentials and a right one is anything else. */
const pw = 'TypedOnThisDevice1';
const provisioned = await fx.call('credentials/provision',
  { method: 'POST', token: fx.tokens['kisumu.admin'], body: { username: 'caregiver.nairobird', password: pw, mustChange: true } });
const issuedPw = (provisioned.body.issued || [])[0]?.password;
const triesTyped = await fx.call('auth/login', { method: 'POST', body: { username: 'caregiver.nairobird', password: pw } });
const triesIssued = await fx.call('auth/login', { method: 'POST', body: { username: 'caregiver.nairobird', password: issuedPw } });
ok('the typed password is not the credential the service holds',
  triesTyped.body && triesTyped.body.code === 'invalid_credentials',
  JSON.stringify(triesTyped.body && triesTyped.body.code));
ok('the issued password is the credential the service holds',
  !(triesIssued.body && triesIssued.body.code === 'invalid_credentials'),
  JSON.stringify(triesIssued.body && triesIssued.body.code));

console.log(`\n${passed} served-path checks passed\n`);
