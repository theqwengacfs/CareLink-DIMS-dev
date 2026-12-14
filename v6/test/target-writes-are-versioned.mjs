/* A target is a versioned, dated statement — and reports read it.

   v6/src/app.js only ever APPENDS a target version, gates the write on
   `report.targets.manage` plus a level capability, and stamps setBy/setAt from
   the session. reports.js targetsFor() picks the HIGHEST version and states
   attainment against it, so a rewritten figure or an invented version changes
   what a report claims was targeted.

   Measured through the real handler before this rule existed: a recorded figure
   was rewritten from 50 to 999999 in place, a version could be deleted, a
   negative value stored, version 77 invented, and setBy/setAt claimed as
   'forged-actor' / '2020-01-01'.

   The collection is registered on the server under `report.targets.view` — the
   capability a READER needs. The write capability is the one the client uses. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { clinicalFixture } from './clinical-api-fixture.mjs';

const baseline=JSON.parse(readFileSync(new URL('./capability-baseline.json',import.meta.url),'utf8'));
const source=readFileSync(new URL('../../api/index.js',import.meta.url),'utf8');
const table=source.match(/const TARGET_LEVEL_ROLES = \{([\s\S]*?)\n\};/);
assert.ok(table,'target level roles are declared');
for(const level of ['national','county','area']) {
  const row=table[1].match(new RegExp(`${level}: new Set\\(\\[([^\\]]*)\\]\\)`));
  assert.ok(row,level);
  assert.deepEqual([...row[1].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort(),
    Object.keys(baseline).filter(role=>baseline[role].includes('report.targets.'+level)).sort());
}
const fixture = await clinicalFixture();
const patch = (user, patches) =>
  fixture.call('state', { method: 'PUT', token: fixture.tokens[user], body: { patches } });
const reasons = (res) => (res.body.rejected || []).map((r) => r.reason);
const rows = () => fixture.state().db.targets || [];
const row = (id) => rows().find((r) => r.id === id) || {};
const clear = () => fixture.change((s) => {
  s.db.targets = (s.db.targets || []).filter((r) => !String(r.id || '').startsWith('tg-probe'));
});
const DIRECTOR = 'synthetic-director.localtest';
const target = (id, over = {}) => ({
  c: 'targets', id,
  set: { id, level: 'county', countyId: 'kisumu', areaId: '', indicator: 'Ind A',
    period: '2026 Q4', value: 50, version: 1, ...over },
});

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

/* --- a recorded version is a historical figure -------------------------- */
{
  clear();
  assert.deepEqual(reasons(await patch(DIRECTOR, [target('tg-probe-a')])), [],
    'an ordinary target is accepted');
  const res = await patch(DIRECTOR, [{ c: 'targets', id: 'tg-probe-a', set: { value: 999999 } }]);
  ok('rewriting a recorded target figure is refused',
    reasons(res).join() === 'target_immutable', JSON.stringify(reasons(res)));
  ok('and the recorded figure is unchanged', row('tg-probe-a').value === 50, String(row('tg-probe-a').value));
}
{
  clear();
  await patch(DIRECTOR, [target('tg-probe-del')]);
  const res = await patch(DIRECTOR, [{ c: 'targets', id: 'tg-probe-del', del: true }]);
  ok('deleting a target version is refused', reasons(res).join() === 'target_immutable',
    JSON.stringify(reasons(res)));
  ok('and the version is still there', row('tg-probe-del').id === 'tg-probe-del');
}

/* The delete refusal is doubled up on purpose: removing the `patch.del` check
   alone still leaves the row refused by the existing-row rule, so a fault that
   removes only one of them passes. That is defence in depth rather than a hole,
   and it is worth saying so here so the passing fault is not misread later. */

/* --- who and when are the server's to state ----------------------------- */
{
  clear();
  const res = await patch(DIRECTOR, [target('tg-probe-who',
    { setBy: 'forged-actor', setAt: '2020-01-01', version: 1 })]);
  ok('a forged setBy is not accepted as sent',
    reasons(res).length === 0, JSON.stringify(reasons(res)));
  ok('setBy is stamped from the session', row('tg-probe-who').setBy === 'fx-director',
    String(row('tg-probe-who').setBy));
  ok('setAt is stamped by the server, not the payload',
    row('tg-probe-who').setAt !== '2020-01-01' && /^\d{4}-\d{2}-\d{2}T/.test(String(row('tg-probe-who').setAt)),
    String(row('tg-probe-who').setAt));
}

/* --- the version is a count, not a claim -------------------------------- */
{
  clear();
  const res = await patch(DIRECTOR, [target('tg-probe-v77', { version: 77 })]);
  ok('an invented version number is refused',
    reasons(res).join() === 'target_version_invalid', JSON.stringify(reasons(res)));
  ok('and nothing is stored', row('tg-probe-v77').id === undefined);
}
{
  clear();
  await patch(DIRECTOR, [target('tg-probe-v1', { version: 1 })]);
  const second = await patch(DIRECTOR, [target('tg-probe-v2', { value: 75, version: 2 })]);
  ok('a second version of the same target is accepted at version 2',
    reasons(second).length === 0 && row('tg-probe-v2').version === 2,
    JSON.stringify({ reasons: reasons(second), version: row('tg-probe-v2').version }));
  const wrong = await patch(DIRECTOR, [target('tg-probe-v9', { version: 9 })]);
  ok('but a third that claims version 9 is refused',
    reasons(wrong).join() === 'target_version_invalid', JSON.stringify(reasons(wrong)));
}

/* --- a target is a number a programme could set to ---------------------- */
{
  clear();
  const res = await patch(DIRECTOR, [target('tg-probe-neg', { value: -5 })]);
  ok('a negative target value is refused',
    reasons(res).join() === 'target_value_invalid', JSON.stringify(reasons(res)));
}
{
  clear();
  const res = await patch(DIRECTOR, [target('tg-probe-nan', { value: 'lots' })]);
  ok('a non-numeric target value is refused',
    reasons(res).join() === 'target_value_invalid', JSON.stringify(reasons(res)));
}

/* --- level, scope and authority ----------------------------------------- */
{
  clear();
  const res = await patch(DIRECTOR, [target('tg-probe-lvl', { level: 'continent' })]);
  ok('an unknown target level is refused',
    reasons(res).join() === 'target_level_invalid', JSON.stringify(reasons(res)));
}
{
  clear();
  const res = await patch(DIRECTOR, [target('tg-probe-scope', { countyId: 'homabay' })]);
  ok('a target for another county is refused',
    reasons(res).join() === 'target_scope_denied', JSON.stringify(reasons(res)));
}
{
  clear();
  const res = await patch('caregiver.nairobird', [target('tg-probe-cg')]);
  ok('a role without the write capability cannot set a target',
    reasons(res).join() === 'collection_authority_required', JSON.stringify(reasons(res)));
}

/* --- a zero target is legitimate ---------------------------------------- */
{
  clear();
  const res = await patch(DIRECTOR, [target('tg-probe-zero', { value: 0 })]);
  ok('a target of zero is accepted — zero is a figure, not an absence',
    reasons(res).length === 0 && row('tg-probe-zero').value === 0,
    JSON.stringify({ reasons: reasons(res), value: row('tg-probe-zero').value }));
}

/* Level authority is independent from being able to read or set another level. */
{
  clear();
  let res=await patch('kisumu.admin',[target('tg-probe-national',{level:'national'})]);
  ok('county administrator cannot set a national target',reasons(res).includes('target_level_authority_required'),JSON.stringify(reasons(res)));
  res=await patch('mcm.kisumu',[target('tg-probe-mcm')]);
  ok('medical case manager cannot set a county target',reasons(res).includes('target_level_authority_required'),JSON.stringify(reasons(res)));
  res=await patch('coord.nairobird',[target('tg-probe-coord',{level:'area',areaId:'nairobird'})]);
  ok('coordinator may propose a target in their own area',reasons(res).length===0,JSON.stringify(reasons(res)));
  res=await patch('coord.nairobird',[target('tg-probe-otherarea',{level:'area',areaId:'manyatta'})]);
  ok('coordinator cannot target another area',reasons(res).includes('target_scope_denied'),JSON.stringify(reasons(res)));
  res=await patch('kisumu.admin',[target('tg-probe-missingarea',{level:'area',areaId:''})]);
  ok('area target requires a real area',reasons(res).includes('target_scope_denied'),JSON.stringify(reasons(res)));
  res=await patch('kisumu.admin',[target('tg-probe-crossarea',{level:'area',areaId:'makongeni'})]);
  ok('area must belong to the stated county',reasons(res).includes('target_scope_denied'),JSON.stringify(reasons(res)));
  for (const [id,value] of [['tg-probe-blank',''],['tg-probe-null',null]]) {
    res=await patch('kisumu.admin',[target(id,{value})]);
    ok('an absent value is not silently converted to zero',reasons(res).includes('target_value_invalid'),JSON.stringify(reasons(res)));
  }
  fixture.change(s=>{s.db.users.find(u=>u.username==='kisumu.admin').permOverrides={deny:['report.targets.county']};});
  res=await patch('kisumu.admin',[target('tg-probe-denied')]);
  ok('explicit level denial is respected',reasons(res).includes('target_level_authority_required'),JSON.stringify(reasons(res)));
  fixture.change(s=>{delete s.db.users.find(u=>u.username==='kisumu.admin').permOverrides;});
}
console.log(`\n${passed} target-write checks passed\n`);
