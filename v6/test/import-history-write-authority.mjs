/* Generic import history patches are not evidence that an import occurred.
   Only the system administrator can write them; the server's master-import
   workflow writes its own entries independently of this patch gate. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const baseline = JSON.parse(readFileSync(new URL('./capability-baseline.json', import.meta.url), 'utf8'));
const source = readFileSync(new URL('../../api/index.js', import.meta.url), 'utf8');
const literal = source.match(/const SYSTEM_ADMIN_ROLES = new Set\(\[([^\]]*)\]\)/);
assert.ok(literal, 'system administrator roles must be present');
assert.deepEqual([...literal[1].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort(),
  Object.keys(baseline).filter(role=>baseline[role].includes('system.import')).sort(),
  'import write roles must match the pinned client capability catalogue');
const f = await clinicalFixture();
const put = (user, patch) => f.call('state',{method:'PUT',token:f.tokens[user],body:{patches:[patch]}});
const reasons = r => (r.body.rejected || []).map(x=>x.reason);
const row = id => (f.state().db.imports || []).find(x=>x.id===id);
let r = await put('chief',{c:'imports',id:'import-1',set:{file:'synthetic.csv',created:1}});
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
assert.equal(row('import-1').created,1);
for (const user of ['caregiver.nairobird','kisumu.admin','synthetic-director.localtest']) {
  for (const patch of [
    {c:'imports',id:'forged',set:{created:123}},
    {c:'imports',id:'import-1',set:{created:123}},
    {c:'imports',id:'import-1',del:true}
  ]) {
    r = await put(user,patch);
    assert.ok(reasons(r).includes('import_authority_required'),JSON.stringify(r.body));
    assert.equal(row('import-1').created,1);
    assert.equal(row('forged'),undefined);
  }
}
f.change(s=>{
  if (!s.db.users.some(u=>u.username==='chief.admin'))
    s.db.users.push({id:s.creds['chief.admin'].id,username:'chief.admin',roleId:'chief',status:'active',active:true});
});
r = await put('chief',{c:'imports',id:'import-2',set:{file:'synthetic-two.csv'}});
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
f.change(s=>{s.db.users.find(u=>u.username==='chief.admin').permOverrides={deny:['system.import']};});
r = await put('chief',{c:'imports',id:'import-2',del:true});
assert.ok(reasons(r).includes('import_authority_required'),JSON.stringify(r.body));
assert.ok(row('import-2'));
f.change(s=>{s.db.users.find(u=>u.username==='chief.admin').permOverrides={deny:'system.import'};});
r = await put('chief',{c:'imports',id:'import-2',set:{file:'invalid.csv'}});
assert.ok(reasons(r).includes('import_authority_required'),JSON.stringify(r.body));
assert.equal(row('import-2').file,'synthetic-two.csv');
console.log('Import history write authority: passed');
