/* Counties and ministry areas are shared reference data, not personal rows.
   This tests write authority without narrowing their existing read audience. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const baseline = JSON.parse(readFileSync(new URL('./capability-baseline.json', import.meta.url), 'utf8'));
const source = readFileSync(new URL('../../api/index.js', import.meta.url), 'utf8');
const literal = source.match(/const ORG_REFERENCE_MANAGERS = new Set\(\[([^\]]*)\]\)/);
assert.ok(literal, 'organisation reference role set must exist');
assert.deepEqual([...literal[1].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort(),
  Object.keys(baseline).filter(role=>baseline[role].includes('org.manage')).sort(),
  'server roles must match the pinned client org.manage holders');

const f = await clinicalFixture({extraAccounts:[{id:'fx-it',username:'synthetic-it.localtest',roleId:'it',countyId:'kisumu',areaIds:[]}]});
const put = (user,p) => f.call('state',{method:'PUT',token:f.tokens[user],body:{patches:[p]}});
const reasons = r => (r.body.rejected || []).map(x=>x.reason);
const row = (c,id) => (f.state().db[c] || []).find(x=>x.id===id);
for (const c of ['areas','counties']) {
  const id='synthetic-'+c;
  let r=await put('synthetic-it.localtest',{c,id,set:{name:'Original '+c}});
  assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
  for (const user of ['caregiver.nairobird','kisumu.admin']) {
    for (const patch of [{c,id,set:{name:'Forged'}},{c,id,del:true},{c,id:id+'-forged',set:{name:'Forged'}}]) {
      r=await put(user,patch);
      assert.ok(reasons(r).includes('org_reference_authority_required'),JSON.stringify(r.body));
      assert.equal(row(c,id).name,'Original '+c);
      assert.equal(row(c,id+'-forged'),undefined);
    }
  }
  const read=await f.call('state',{method:'GET',token:f.tokens['caregiver.nairobird']});
  assert.equal(read.status,200);
  assert.ok(JSON.stringify(read.body).includes('Original '+c),'reference data remains readable to staff');
  r=await put('chief',{c,id,set:{name:'Chief '+c}});
  assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
  assert.equal(row(c,id).name,'Chief '+c);
}
f.change(s=>{s.db.users.find(u=>u.username==='synthetic-it.localtest').permOverrides={deny:['org.manage']};});
let r=await put('synthetic-it.localtest',{c:'areas',id:'synthetic-areas',del:true});
assert.ok(reasons(r).includes('org_reference_authority_required'),JSON.stringify(r.body));
assert.ok(row('areas','synthetic-areas'));
f.change(s=>{s.db.users.find(u=>u.username==='synthetic-it.localtest').permOverrides={deny:'org.manage'};});
r=await put('synthetic-it.localtest',{c:'counties',id:'synthetic-counties',set:{name:'Denied'}});
assert.ok(reasons(r).includes('org_reference_authority_required'),JSON.stringify(r.body));
assert.equal(row('counties','synthetic-counties').name,'Chief counties');
console.log('Organisation reference write authority: passed');
