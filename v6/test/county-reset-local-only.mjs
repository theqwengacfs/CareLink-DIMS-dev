/* The county password reset when the shared service does not confirm.

   This branch is the one that matters most to the person holding the sheet: the
   local change has been made and audited, but the service has not confirmed, so
   the officer must be told NOT to hand over the typed password - and the ceremony
   must still read as complete, because locally it is.

   It had no behavioural test. The only checks were regular expressions over
   hub6.js, which cannot fail when the branch is chosen wrongly: changing the
   stage returned by the local-only path from 'completed' to
   'overwritten_awaiting_county' left them all passing. That is the defect this
   file exists to close. A source-text match is not a test of behaviour.

   Two transports are driven:
     - the service answers but does not issue a row (a refusal it can explain)
     - the service cannot be reached at all (a thrown fetch)
   both must produce ok:false, localOnly:true, stage:'completed', and a password
   the officer is warned not to use.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeCtx } = require('./dom');

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

/* Put a ceremony in the state the county step requires, and return its id. */
function readyCeremony(ctx, run) {
  run(`
    DB.load(); DB.seedDemo();
    AUTH.logout(); AUTH.login('director','LOMAMO2026');
    const __c = GOV6.openCeremony(AUTH.user,'caregiver.nyalenda','Lost device recovery').ceremony;
    GOV6.castVote(AUTH.user, __c.id);
    AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');   GOV6.castVote(AUTH.user, __c.id);
    AUTH.logout(); AUTH.login('program.admin','LOMAMO2026'); GOV6.castVote(AUTH.user, __c.id);
    AUTH.logout(); AUTH.login('program.assistant','LOMAMO2026'); GOV6.castVote(AUTH.user, __c.id);
    AUTH.logout(); AUTH.login('chief.admin','LOMAMO2026');
    const __ow = GOV6.adminOverwrite(AUTH.user, __c.id);
    AUTH.logout(); AUTH.login('kisumu.admin','LOMAMO2026');
    globalThis.__cid = __c.id;
    globalThis.__ow = __ow;
  `);
  return { cid: run('globalThis.__cid'), overwrite: run('globalThis.__ow') };
}

const TYPED = 'TypedOnThisDevice1';

/* --- 1. the service answers, but issues no credential -------------------- */
{
  const { ctx, run } = makeCtx();
  const { cid, overwrite } = readyCeremony(ctx, run);
  ok('the overwrite step completed before the county step can run',
    overwrite.ok === true && overwrite.ceremony.stage === 'overwritten_awaiting_county',
    overwrite.error || overwrite.ceremony.stage);

  /* Hosted, with a service that refuses to issue a row. */
  run(`
    SYNC.sessionToken = 'synthetic-token';
    SYNC.available = () => true;
    SYNC._json = async () => ({ ok: true, body: { issued: [] } });
  `);
  const rst = await run(`GOV6.countySetPassword(AUTH.user, '${cid}', '${TYPED}')`);

  ok('a service that issues no credential is not reported as a completed reset',
    rst.ok === false, JSON.stringify({ ok: rst.ok }));
  ok('and it says the change is on this device only',
    rst.localOnly === true, JSON.stringify({ localOnly: rst.localOnly }));
  ok('and the ceremony still reads complete, because locally it is',
    rst.stage === 'completed', `stage=${rst.stage}`);
  ok('and the officer is told not to hand over a password yet',
    /device only/i.test(String(rst.error || '')), String(rst.error));
  ok('and the local account really did change, so the ceremony is not a lie',
    run(`DB.db.users.find(u=>u.username==='caregiver.nyalenda').mustChange`) === true);
}

/* --- 2. the service cannot be reached at all ----------------------------- */
{
  const { ctx, run } = makeCtx();
  const { cid } = readyCeremony(ctx, run);
  run(`
    SYNC.sessionToken = 'synthetic-token';
    SYNC.available = () => true;
    SYNC._json = async () => { throw new Error('network down'); };
  `);
  const rst = await run(`GOV6.countySetPassword(AUTH.user, '${cid}', '${TYPED}')`);

  ok('an unreachable service is not reported as a completed reset', rst.ok === false);
  ok('and it says the change is on this device only', rst.localOnly === true);
  ok('and the ceremony still reads complete locally', rst.stage === 'completed', `stage=${rst.stage}`);
  ok('and the warning is specific: do not hand over a password until confirmed online',
    /confirmed online/i.test(String(rst.error || '')), String(rst.error));
}

/* --- 3. the refusal must not be a blanket one ---------------------------- */
/* The two local-only branches above must stay distinguishable from a refusal of
   the ACTOR or the STAGE. If every failure were localOnly:true, an officer told
   "only the County Administrator may..." would be given the wrong instruction. */
{
  const { ctx, run } = makeCtx();
  const { cid } = readyCeremony(ctx, run);
  run(`AUTH.logout(); AUTH.login('caregiver.nyalenda','LOMAMO2026');`);
  const rst = await run(`GOV6.countySetPassword(AUTH.user, '${cid}', '${TYPED}')`);
  ok('an unauthorised actor is refused as a refusal, not as an unconfirmed device change',
    rst.ok === false && rst.localOnly === undefined,
    JSON.stringify({ ok: rst.ok, localOnly: rst.localOnly, error: rst.error }));
  ok('and the refusal names the authority that would be allowed',
    /County Administrator/i.test(String(rst.error || '')), String(rst.error));
}

console.log(`\n${passed} county-reset local-only checks passed\n`);
