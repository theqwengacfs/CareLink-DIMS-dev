/* Authenticated synthetic fixtures only; this is containment, not a referral or publication workflow. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
f.change(s=>{
 s.db.cccReferrals=[{id:'synthetic-ref',countyId:'kisumu',areaId:'nairobird',referredByUsername:'synthetic-partner',clinicalNotes:'SYNTHETIC-REFERRAL-PRIVATE'}];
 s.db.reports=[{id:'synthetic-report',countyId:'kisumu',generatedBy:'fx-caregiver',notes:'SYNTHETIC-REPORT-PRIVATE'}];
 s.rev++;s.deltas=[{rev:s.rev,patches:[
  {c:'cccReferrals',id:'synthetic-ref',set:{clinicalNotes:'SYNTHETIC-REFERRAL-OLD'},before:{clinicalNotes:'SYNTHETIC-REFERRAL-BEFORE'}},
  {c:'reports',id:'synthetic-report',set:{notes:'SYNTHETIC-REPORT-OLD'},before:{notes:'SYNTHETIC-REPORT-BEFORE'}},
  {c:'reports',id:'deleted-report',del:true,before:{notes:'SYNTHETIC-REPORT-DELETED'}}]}];
});
const original=JSON.stringify([f.state().db.cccReferrals,f.state().db.reports]);const since=f.state().rev-1;
for(const user of ['chief','caregiver.nairobird','mcm.kisumu','kisumu.admin','synthetic-finance.localtest','synthetic-director.localtest']){
 const token=f.tokens[user];
 for(const route of ['state','state/collection?name=cccReferrals','state/collection?name=reports','state?since='+since]){
  const res=await f.call(route,{token});assert.equal(res.status,200,user+' '+route);
  assert.doesNotMatch(JSON.stringify(res.body),/SYNTHETIC-(REFERRAL|REPORT)-(PRIVATE|OLD|BEFORE|DELETED)/);
  if(route==='state'){assert.deepEqual(res.body.db.cccReferrals,[]);assert.deepEqual(res.body.db.reports,[]);assert.equal(res.body.db.meta.reportArchiveUnavailable,true);}
  if(route.includes('collection'))assert.deepEqual(res.body.records,[]);
  if(route.includes('since='))assert.ok((res.body.patches||[]).every(p=>!['cccReferrals','reports'].includes(p.c)));
 }
 const pack=await f.call('state?fast=1',{token});assert.equal(pack.status,200);let data=pack.body.part0;
 for(let i=1;i<pack.body.totalParts;i++){const part=await f.call(`state?fast=1&targetRev=${pack.body.rev}&part=${i}`,{token});assert.equal(part.status,200);data+=part.body.data;}
 const db=JSON.parse(zlib.gunzipSync(Buffer.from(data,'base64'))).db;
 assert.deepEqual(db.cccReferrals,[]);assert.deepEqual(db.reports,[]);assert.doesNotMatch(JSON.stringify(db),/SYNTHETIC-(REFERRAL|REPORT)-PRIVATE/);
 for(const collection of ['cccReferrals','reports'])for(const change of [{set:{id:'forged',notes:'SYNTHETIC-FORGED'}},{del:true}]){
  const r=await f.call('state',{method:'PUT',token,body:{patches:[{c:collection,id:change.del?(collection==='reports'?'synthetic-report':'synthetic-ref'):'forged',...change}]}});
  assert.equal(r.status,200);assert.equal(r.body.rejected.length,1);assert.equal(r.body.rejected[0].reason,collection==='reports'?'report_archive_paused':'referral_workflow_paused');
 }
 const r=await f.call('coordination/command',{method:'POST',token,body:{kind:'referral.report',id:'synthetic-ref',commandId:'synthetic-request-1',text:'Synthetic attempted progress'}});
 assert.equal(r.status,503);assert.equal(r.body.code,'referral_workflow_paused');
}
const logout=await f.call('auth/logout',{method:'POST',token:f.tokens['caregiver.nairobird']});assert.equal(logout.status,200);
const login=await f.call('auth/login',{method:'POST',body:{username:'caregiver.nairobird',password:f.passwords['caregiver.nairobird']}});
assert.equal(login.status,200,JSON.stringify(login.body));assert.doesNotMatch(JSON.stringify(login.body),/SYNTHETIC-(REFERRAL|REPORT)-(PRIVATE|OLD|BEFORE|DELETED)/);
assert.equal(JSON.stringify([f.state().db.cccReferrals,f.state().db.reports]),original,'refused access and writes preserve retained records');
console.log('Referral/report containment: synthetic full, paged, fast, delta and forged writes fail closed; records retained.');
