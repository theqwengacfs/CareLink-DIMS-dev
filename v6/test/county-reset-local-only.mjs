/* Hosted recovery must stop before mutating local credentials, regardless of
   reachability. Offline simulation remains explicitly device-only. */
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

/* Hosted recovery is refused before any local mutation or request, whether the
   transport appears reachable or not. A cached session is still a session. */
for(const available of [true,false]) {
  const {ctx,run}=makeCtx();
  const {cid,overwrite}=readyCeremony(ctx,run);
  ok('the local overwrite step is ready',overwrite.ok===true);
  const before=run(`JSON.stringify({user:DB.db.users.find(u=>u.username==='caregiver.nyalenda'),ceremony:DB.db.passwordCeremonies.find(c=>c.id==='${cid}')})`);
  run(`SYNC.sessionToken='synthetic-token'; SYNC.available=()=>${available}; globalThis.__called=false; SYNC._json=async()=>{globalThis.__called=true; throw Error('unexpected');}`);
  const rst=await run(`GOV6.countySetPassword(AUTH.user, '${cid}', '${TYPED}')`);
  ok('hosted recovery is paused with a clear warning',rst.ok===false && /paused.*No password was changed/i.test(rst.error),rst.error);
  ok('the local user and ceremony remain unchanged',run(`JSON.stringify({user:DB.db.users.find(u=>u.username==='caregiver.nyalenda'),ceremony:DB.db.passwordCeremonies.find(c=>c.id==='${cid}')})`)===before);
  ok('no provisioning request is sent',run('globalThis.__called')===false);
}
/* Offline simulation stays explicitly device-only, not authoritative. */
{
  const {ctx,run}=makeCtx(); const {cid}=readyCeremony(ctx,run);
  run("SYNC.sessionToken=''");
  const rst=await run(`GOV6.countySetPassword(AUTH.user, '${cid}', '${TYPED}')`);
  ok('offline simulation stays device only',rst.ok===true && rst.deviceOnly===true && rst.issuedPassword===TYPED);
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
