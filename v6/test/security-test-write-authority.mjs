/* Client self-test results are unverified submissions, not server attestations.
   Only roles with a diagnostic entry point may change this shared history. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const baseline=JSON.parse(readFileSync(new URL('./capability-baseline.json',import.meta.url),'utf8'));
const source=readFileSync(new URL('../../api/index.js',import.meta.url),'utf8');
const block=source.match(/const SECURITY_TEST_CAPABILITIES = new Map\(\[([\s\S]*?)\n\]\);/);
assert.ok(block,'diagnostic capability table must exist');
for (const cap of ['audit.view','system.audit','system.health','dev.console']) {
  const row=[...block[1].matchAll(/\['([^']+)', new Set\(\[([^\]]*)\]\)\]/g)].find(m=>m[1]===cap);
  assert.ok(row,cap+' must be present');
  const roles=[...row[2].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort();
  assert.deepEqual(roles,Object.keys(baseline).filter(role=>baseline[role].includes(cap)).sort(),cap+' roles must match the pinned client catalogue');
}
const f=await clinicalFixture({extraAccounts:[
  {id:'fx-it',username:'synthetic-it.localtest',roleId:'it',countyId:'kisumu',areaIds:[]},
  {id:'fx-audit',username:'synthetic-auditor.localtest',roleId:'auditor',countyId:'kisumu',areaIds:[]}
]});
const put=(user,p)=>f.call('state',{method:'PUT',token:f.tokens[user],body:{patches:[p]}});
const reasons=r=>(r.body.rejected||[]).map(x=>x.reason);
const row=id=>(f.state().db.securityTests||[]).find(x=>x.id===id);
for(const [user,id] of [['synthetic-it.localtest','dev'],['synthetic-auditor.localtest','audit'],['kisumu.admin','county'],['chief','chief']]) {
  const r=await put(user,{c:'securityTests',id,set:{passed:1,total:1}});
  assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
  assert.equal(row(id).passed,1);
}
for(const user of ['caregiver.nairobird','synthetic-finance.localtest']) {
  for(const p of [{c:'securityTests',id:'forged',set:{passed:999}},{c:'securityTests',id:'audit',set:{passed:999}},{c:'securityTests',id:'audit',del:true}]) {
    const r=await put(user,p);
    assert.ok(reasons(r).includes('security_test_authority_required'),JSON.stringify(r.body));
    assert.equal(row('audit').passed,1);
    assert.equal(row('forged'),undefined);
  }
}
/* Audit alone still works when system.audit is denied; denying both fails. */
f.change(s=>{s.db.users.find(u=>u.username==='synthetic-auditor.localtest').permOverrides={deny:['system.audit']};});
let r=await put('synthetic-auditor.localtest',{c:'securityTests',id:'audit',set:{passed:2}});
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
f.change(s=>{s.db.users.find(u=>u.username==='synthetic-auditor.localtest').permOverrides={deny:['system.audit','audit.view']};});
r=await put('synthetic-auditor.localtest',{c:'securityTests',id:'audit',del:true});
assert.ok(reasons(r).includes('security_test_authority_required'),JSON.stringify(r.body));
assert.equal(row('audit').passed,2);
f.change(s=>{s.db.users.find(u=>u.username==='synthetic-it.localtest').permOverrides={deny:'dev.console'};});
r=await put('synthetic-it.localtest',{c:'securityTests',id:'dev',set:{passed:2}});
assert.ok(reasons(r).includes('security_test_authority_required'),JSON.stringify(r.body));
assert.equal(row('dev').passed,1);
console.log('Security self-test write authority: passed');
