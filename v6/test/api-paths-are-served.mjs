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

/* ---- onboarding approvals are server-owned and one-time -----------------
   The ordinary account-approval path must use server-issued ACT activation,
   not a browser-chosen temporary password, local hash or generic provisioning
   fallback. The legacy provision API is tested below as a separate, restricted
   server operation. */

const { clinicalFixture } = await import('./clinical-api-fixture.mjs');
const fx = await clinicalFixture();

const chosen = 'ChosenByTheClient1';
fx.change(s => s.db.users.push({id:'fx-fresh-onboarding',username:'synthetic.fresh-onboarding',name:'Synthetic fresh onboarding',roleId:'caregiver',countyId:'kisumu',active:true,status:'active'}));
const first = await fx.call('credentials/provision',
  { method: 'POST', token: fx.tokens['kisumu.admin'], body: { id:'fx-fresh-onboarding', username: 'synthetic.fresh-onboarding', roleId:'caregiver', countyId:'kisumu', password: chosen, mustChange: true } });
ok('provisioning succeeds', first.status === 200 && first.body.ok === true, String(first.status));
const row = (first.body.issued || [])[0] || {};
ok('a chosen password is not accepted as the account password',
  row.password && row.password !== chosen, JSON.stringify(row.password));
ok('the issued password is returned so it can be shown once',
  typeof row.password === 'string' && row.password.length >= 10);
ok('and the credential still demands a change at first sign-in',
  row.mustChange === true);

/* Account approval must issue a server-owned ACT code and must not fall back
   to browser-generated passwords or a local credential hash. */
const appSrc = fs.readFileSync(path.join(root, 'v6', 'src', 'app.js'), 'utf8');
const approvalStart=appSrc.indexOf("'submit-account-decision':");
const approvalEnd=appSrc.indexOf("\n  'manage-user':",approvalStart);
const approvalBody=appSrc.slice(approvalStart,approvalEnd<0?undefined:approvalEnd);
ok('the account approval uses the dedicated activation route',approvalBody.includes('api/credentials/activation'));
ok('the approval path contains no generic credential provisioning fallback',!approvalBody.includes('api/credentials/provision'));
ok('and does not generate local temporary passwords or verifier hashes',
  !/generateStrongPassword|Math\.random|strongHash\(|DB\.db\.users\.push/.test(approvalBody));
ok('and tells offline approvers no local account or code was created',
  /No local account, password, activation code or approval was created/.test(approvalBody));
const createChiefStart=appSrc.indexOf("'create-chief':");
const createChiefEnd=appSrc.indexOf("\n  'change-password':",createChiefStart);
const createChiefBody=appSrc.slice(createChiefStart,createChiefEnd<0?undefined:createChiefEnd);
ok('legacy create-chief action is a shared-service-only refusal, not a local account creator',
  /Shared online setup required/.test(createChiefBody) && !/DB\.db\.users\.push|newSalt\(|strongHash\(/.test(createChiefBody));
const entrySrc=fs.readFileSync(path.join(root,'v6','src','entry6.js'),'utf8');
const offlineActionStart=entrySrc.indexOf("'login-offline-device-mode':");
const offlineActionEnd=entrySrc.indexOf("\n  'ob-retry-host':",offlineActionStart);
const offlineAction=entrySrc.slice(offlineActionStart,offlineActionEnd<0?undefined:offlineActionEnd);
ok('offline evaluation action cannot seed a dataset or mint a shared-password credential',
  /Offline Evaluation Locked/.test(offlineAction) && !/DB\.seedSynthetic|strongHash\(|newSalt\(|AUTH\.login/.test(offlineAction));

console.log(`\n${passed} served-path checks passed\n`);

/* Hosted county recovery and onboarding cannot turn local ceremony claims into authority. */
const hubSrc = fs.readFileSync(path.join(root, 'v6', 'src', 'hub6.js'), 'utf8');
ok('county reset no longer mutates a local password hash',
  !/target\.salt\s*=\s*newSalt|target\.hash\s*=\s*strongHash/.test(hubSrc));
ok('county activation no longer creates local pending codes',
  !/DB\.db\.pendingActivations\s*=|DB\.db\.emergencyCodes\s*=/.test(hubSrc));
ok('legacy master credential generation is explicitly disabled',
  /Browser-local master credential generation is disabled/.test(hubSrc));
const beforeCred=JSON.stringify(fx.state().creds['caregiver.nairobird']);
const provisioned = await fx.call('credentials/provision',
  {method:'POST',token:fx.tokens['kisumu.admin'],body:{username:'caregiver.nairobird',password:'TypedOnThisDevice1'}});
ok('legacy provisioning refuses to replace an existing credential',
  provisioned.status===409 && provisioned.body.code==='credential_recovery_unverified');
ok('the existing credential is unchanged', JSON.stringify(fx.state().creds['caregiver.nairobird'])===beforeCred);
for (const actor of ['chief','kisumu.admin']) {
  const before=JSON.stringify(fx.state().creds['caregiver.nairobird']);
  const response=await fx.call('credentials/provision',{method:'POST',token:fx.tokens[actor],body:{username:'CAREGIVER.NAIROBIRD',roleId:'caregiver',countyId:'kisumu'}});
  ok('existing credentials are protected even from an authorized '+actor,response.status===409 && response.body.code==='credential_recovery_unverified');
  ok('refusal preserves the credential and session epoch',JSON.stringify(fx.state().creds['caregiver.nairobird'])===before);
}
const beforeTemp=JSON.stringify(fx.state().creds['caregiver.nairobird']);
const legacyTemp=await fx.call('credentials/temp',{method:'POST',token:fx.tokens.chief,body:{username:'caregiver.nairobird'}});
ok('single-actor temporary reissue is paused',legacyTemp.status===409 && legacyTemp.body.code==='credential_recovery_unverified');
ok('temporary reissue leaves the credential unchanged',JSON.stringify(fx.state().creds['caregiver.nairobird'])===beforeTemp);
const stillSignedIn=await fx.call('session/whoami',{token:fx.tokens['caregiver.nairobird']});
ok('the refused replacement does not invalidate the existing session',stillSignedIn.status===200);
for(const status of ['temporary','revoked']) {
  fx.change(s=>{const c=s.creds['synthetic.fresh-onboarding']; if(status==='revoked') c.revokedAt='2026-01-01T00:00:00.000Z';});
  const before=JSON.stringify(fx.state().creds['synthetic.fresh-onboarding']);
  const response=await fx.call('credentials/provision',{method:'POST',token:fx.tokens.chief,body:{username:'synthetic.fresh-onboarding'}});
  ok(status+' credentials are not replaced through legacy provisioning',response.status===409 && JSON.stringify(fx.state().creds['synthetic.fresh-onboarding'])===before);
}
const batch=await fx.call('credentials/provision',{method:'POST',token:fx.tokens.chief,body:{accounts:[{username:'synthetic.not-issued',roleId:'caregiver'},{username:'caregiver.nairobird'}]}});
ok('a mixed pack cannot partially issue before encountering an existing account',batch.status===409 && !fx.state().creds['synthetic.not-issued']);
const dup=await fx.call('credentials/provision',{method:'POST',token:fx.tokens.chief,body:{accounts:[{username:'synthetic.duplicate',roleId:'caregiver'},{username:'SYNTHETIC.DUPLICATE',roleId:'caregiver'}]}});
ok('case-folded duplicate pack entries are refused without issuing a credential',dup.status===409 && !fx.state().creds['synthetic.duplicate']);
fx.change(s=>{s.creds['caregiver.nairobird'].revokedAt='2026-01-01T00:00:00.000Z';});
const revoked=JSON.stringify(fx.state().creds['caregiver.nairobird']);
const activation=await fx.call('setup/activate-global',{method:'POST',token:fx.tokens.chief,body:{accounts:[{username:'caregiver.nairobird',roleId:'caregiver',countyId:'kisumu'}]}});
ok('repeated global activation preserves revoked private credentials',activation.status===200 && activation.body.preserved.includes('caregiver.nairobird') && JSON.stringify(fx.state().creds['caregiver.nairobird'])===revoked);
console.log(`\n${passed} served-path checks passed\n`);
