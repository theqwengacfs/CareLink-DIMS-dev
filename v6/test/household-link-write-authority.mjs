/* Household links have two patient endpoints; validate both against the
   server's trusted patient scope and the existing client management role. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const source=readFileSync(new URL('../../api/index.js',import.meta.url),'utf8');
const baseline=JSON.parse(readFileSync(new URL('./capability-baseline.json',import.meta.url),'utf8'));
const literal=source.match(/const HOUSEHOLD_LINK_MANAGERS = new Set\(\[([^\]]*)\]\)/);
assert.ok(literal);
assert.deepEqual([...literal[1].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort(),
 Object.keys(baseline).filter(role=>baseline[role].includes('household.manage')).sort());
const f=await clinicalFixture();
const put=(user,p)=>f.call('state',{method:'PUT',token:f.tokens[user],body:{patches:[p]}});
const reasons=r=>(r.body.rejected||[]).map(x=>x.reason);
const row=id=>(f.state().db.householdLinks||[]).find(x=>x.id===id);
const patch=(id,set)=>({c:'householdLinks',id,set});
const valid={a:'long',b:'short',kind:'manual',note:'Synthetic written reason'};
let r=await put('caregiver.nairobird',patch('forged',valid));
assert.ok(reasons(r).includes('household_authority_required'),JSON.stringify(r.body));
assert.equal(row('forged'),undefined);
r=await put('mcm.kisumu',patch('link-1',valid));
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
assert.equal(row('link-1').a,'long');
for(const bad of [
  {a:'long',b:'other',kind:'manual',note:'outside county'},
  {a:'long',b:'long',kind:'manual',note:'self link'},
  {a:'long',b:'nonexistent',kind:'manual',note:'unknown patient'}
]) {
 r=await put('mcm.kisumu',patch('invalid',bad));
 assert.ok(reasons(r).includes('household_scope_denied'),JSON.stringify(r.body));
 assert.equal(row('invalid'),undefined);
}
r=await put('mcm.kisumu',patch('link-1',{b:'other'}));
assert.ok(reasons(r).includes('household_scope_denied'),JSON.stringify(r.body));
assert.equal(row('link-1').b,'short');
r=await put('mcm.kisumu',patch('duplicate',{...valid,a:'short',b:'long'}));
assert.ok(reasons(r).includes('household_link_duplicate'),JSON.stringify(r.body));
for(const fields of [{kind:'imaginary'},{note:'  '},{note:'x'.repeat(301)}]) {
 r=await put('mcm.kisumu',patch('link-1',fields));
 assert.ok(reasons(r).includes('household_link_invalid'),JSON.stringify(r.body));
}
r=await put('caregiver.nairobird',{c:'householdLinks',id:'link-1',del:true});
assert.ok(reasons(r).includes('household_authority_required'),JSON.stringify(r.body));
assert.ok(row('link-1'));
f.change(s=>{s.db.users.find(u=>u.username==='mcm.kisumu').permOverrides={deny:['household.manage']};});
r=await put('mcm.kisumu',{c:'householdLinks',id:'link-1',del:true});
assert.ok(reasons(r).includes('household_authority_required'),JSON.stringify(r.body));
assert.ok(row('link-1'));
f.change(s=>{delete s.db.users.find(u=>u.username==='mcm.kisumu').permOverrides;});
r=await put('kisumu.admin',{c:'householdLinks',id:'link-1',del:true});
assert.deepEqual(reasons(r),[],JSON.stringify(r.body));
assert.equal(row('link-1'),undefined);
/* Duplicate patient identities and duplicate link ids must fail closed. */
f.change(s=>{s.db.patients.push({...s.db.patients.find(p=>p.id==='short')});});
r=await put('mcm.kisumu',patch('ambiguous',valid));
assert.ok(reasons(r).includes('household_scope_denied'),JSON.stringify(r.body));
f.change(s=>{s.db.householdLinks.push({id:'dupid',...valid},{id:'dupid',...valid});});
r=await put('mcm.kisumu',{c:'householdLinks',id:'dupid',del:true});
assert.ok(reasons(r).includes('household_link_ambiguous'),JSON.stringify(r.body));
/* Full reads and historical deltas must not disclose either a hidden endpoint
   or an old reason after a link leaves scope. A missing/hidden delta requires
   a scoped refresh rather than leaving a stale local link behind. */
f.change(s=>{
 s.db.patients=s.db.patients.filter((p,i,all)=>all.findIndex(x=>x.id===p.id)===i);
 s.db.householdLinks=[{id:'visible',...valid},{id:'hidden',a:'long',b:'otherarea',kind:'manual',note:'SYNTHETIC-HIDDEN-HOUSEHOLD'}];
});
let read=await f.call('state',{token:f.tokens['caregiver.nairobird']});
assert.equal(read.status,200);
assert.ok(JSON.stringify(read.body).includes('Synthetic written reason'));
assert.doesNotMatch(JSON.stringify(read.body),/SYNTHETIC-HIDDEN-HOUSEHOLD/);
read=await f.call('state',{token:f.tokens['synthetic-finance.localtest']});
assert.doesNotMatch(JSON.stringify(read.body),/Synthetic written reason|SYNTHETIC-HIDDEN-HOUSEHOLD/);
for(const route of ['state?fast=1','state/collection?name=householdLinks']) {
 const scoped=await f.call(route,{token:f.tokens['caregiver.nairobird']});
 assert.equal(scoped.status,200);
 assert.doesNotMatch(JSON.stringify(scoped.body),/SYNTHETIC-HIDDEN-HOUSEHOLD/);
 const finance=await f.call(route,{token:f.tokens['synthetic-finance.localtest']});
 assert.doesNotMatch(JSON.stringify(finance.body),/Synthetic written reason|SYNTHETIC-HIDDEN-HOUSEHOLD/);
}
let before=f.state().rev;
f.change(s=>{s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'householdLinks',id:'hidden',set:{note:'SYNTHETIC-OLD-SECRET'},before:{note:'SYNTHETIC-OLD-SECRET'}}]}];});
let delta=await f.call('state?since='+before,{token:f.tokens['caregiver.nairobird']});
assert.equal(delta.status,200);
assert.equal(delta.body.requiresScopedRefresh,true);
assert.doesNotMatch(JSON.stringify(delta.body),/SYNTHETIC-OLD-SECRET|SYNTHETIC-HIDDEN-HOUSEHOLD/);
before=f.state().rev;
f.change(s=>{s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'householdLinks',id:'visible',set:{note:'SYNTHETIC-OLD-SECRET'},before:{note:'SYNTHETIC-OLD-SECRET'}}]}];});
delta=await f.call('state?since='+before,{token:f.tokens['caregiver.nairobird']});
assert.equal(delta.status,200);
assert.doesNotMatch(JSON.stringify(delta.body),/SYNTHETIC-OLD-SECRET/);
assert.equal(delta.body.patches.find(p=>p.c==='householdLinks').set.note,'Synthetic written reason');
before=f.state().rev;
f.change(s=>{s.db.householdLinks=s.db.householdLinks.filter(x=>x.id!=='visible');s.rev=before+1;s.deltas=[{rev:s.rev,patches:[{c:'householdLinks',id:'visible',del:true}]}];});
delta=await f.call('state?since='+before,{token:f.tokens['caregiver.nairobird']});
assert.equal(delta.body.requiresScopedRefresh,true,'deletion must refresh a formerly visible link');
console.log('Household link scope and write authority: passed');
