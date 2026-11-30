/* Synthetic hosted fixture; limited containment is not welfare access or privacy certification. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
f.change(s=>{
 s.db.welfareActs=[{id:'synthetic-act',title:'SYNTHETIC-WELFARE-PRIVATE'}];
 s.db.contributions=[{id:'synthetic-contribution',employeeId:'synthetic-person',amount:123,note:'SYNTHETIC-CONTRIBUTION-PRIVATE'}];
 s.rev++;s.deltas=[{rev:s.rev,patches:[
  {c:'welfareActs',id:'synthetic-act',set:{title:'SYNTHETIC-WELFARE-OLD'},before:{title:'SYNTHETIC-WELFARE-BEFORE'}},
  {c:'contributions',id:'synthetic-contribution',set:{note:'SYNTHETIC-CONTRIBUTION-OLD'},before:{note:'SYNTHETIC-CONTRIBUTION-BEFORE'}},
  {c:'contributions',id:'deleted',del:true,before:{note:'SYNTHETIC-CONTRIBUTION-DELETED'}}]}];
});
const original=JSON.stringify([f.state().db.welfareActs,f.state().db.contributions]);const since=f.state().rev-1;
const marker=/SYNTHETIC-(WELFARE|CONTRIBUTION)-(PRIVATE|OLD|BEFORE|DELETED)/;
assert.equal((await f.call('state')).status,401);
for(const user of ['chief','caregiver.nairobird','mcm.kisumu','kisumu.admin','synthetic-finance.localtest','synthetic-director.localtest']){
 const token=f.tokens[user];
 for(const route of ['state','state/collection?name=welfareActs','state/collection?name=contributions','state?since='+since]){
  const r=await f.call(route,{token});assert.equal(r.status,200,user+' '+route);assert.doesNotMatch(JSON.stringify(r.body),marker);
  if(route==='state'){assert.deepEqual(r.body.db.welfareActs,[]);assert.deepEqual(r.body.db.contributions,[]);assert.equal(r.body.db.meta.welfareHistoryUnavailable,true);}
  if(route.includes('collection'))assert.deepEqual(r.body.records,[]);
  if(route.includes('since='))assert.ok((r.body.patches||[]).every(p=>!['welfareActs','contributions'].includes(p.c)));
 }
 const pack=await f.call('state?fast=1',{token});assert.equal(pack.status,200);let data=pack.body.part0;
 for(let i=1;i<pack.body.totalParts;i++){const r=await f.call(`state?fast=1&targetRev=${pack.body.rev}&part=${i}`,{token});assert.equal(r.status,200);data+=r.body.data;}
 const db=JSON.parse(zlib.gunzipSync(Buffer.from(data,'base64'))).db;
 assert.deepEqual(db.welfareActs,[]);assert.deepEqual(db.contributions,[]);assert.doesNotMatch(JSON.stringify(db),marker);
 for(const collection of ['welfareActs','contributions'])for(const change of [{set:{id:'forged',note:'synthetic'}},{del:true}]){
  const r=await f.call('state',{method:'PUT',token,body:{patches:[{c:collection,id:change.del?(collection==='welfareActs'?'synthetic-act':'synthetic-contribution'):'forged',...change}]}});
  assert.equal(r.status,200);assert.equal(r.body.rejected[0].reason,'welfare_workflow_paused');
 }
}
const out=await f.call('auth/logout',{method:'POST',token:f.tokens['caregiver.nairobird']});assert.equal(out.status,200);
const login=await f.call('auth/login',{method:'POST',body:{username:'caregiver.nairobird',password:f.passwords['caregiver.nairobird']}});
assert.equal(login.status,200);assert.doesNotMatch(JSON.stringify(login.body),marker);
assert.equal(JSON.stringify([f.state().db.welfareActs,f.state().db.contributions]),original);
console.log('Welfare containment: synthetic full, paged, packed, delta, login and rejected writes; durable rows retained.');
