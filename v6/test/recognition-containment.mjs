/* Synthetic records only. Narrow recognition containment is not an HR policy or system-wide privacy certification. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const require=createRequire(import.meta.url);const {makeCtx}=require('./dom');
const f=await clinicalFixture();
f.change(s=>{
 s.db.credits={'fx-caregiver':{coins:999,note:'SYNTHETIC-CREDIT-PRIVATE'}};
 s.db.rewardEvents=[{id:'synthetic-event',userId:'fx-caregiver',delta:5,note:'SYNTHETIC-REWARD-PRIVATE'}];
 s.rev++;s.deltas=[{rev:s.rev,patches:[{c:'credits',id:'fx-caregiver',set:{note:'SYNTHETIC-CREDIT-OLD'},before:{note:'SYNTHETIC-CREDIT-BEFORE'}},
 {c:'rewardEvents',id:'synthetic-event',set:{note:'SYNTHETIC-REWARD-OLD'},before:{note:'SYNTHETIC-REWARD-BEFORE'}},
 {c:'rewardEvents',id:'deleted',del:true,before:{note:'SYNTHETIC-REWARD-DELETED'}}]}];
});
const before=JSON.stringify([f.state().db.credits,f.state().db.rewardEvents]),since=f.state().rev-1;
const marker=/SYNTHETIC-(CREDIT|REWARD)-(PRIVATE|OLD|BEFORE|DELETED)/;
assert.equal((await f.call('state')).status,401);
for(const user of ['chief','caregiver.nairobird','mcm.kisumu','kisumu.admin','synthetic-finance.localtest','synthetic-director.localtest']){
 const token=f.tokens[user];
 for(const route of ['state','state/collection?name=rewardEvents','state?since='+since]){
  const r=await f.call(route,{token});assert.equal(r.status,200);assert.doesNotMatch(JSON.stringify(r.body),marker);
  if(route==='state'){assert.deepEqual(r.body.db.credits,{});assert.deepEqual(r.body.db.rewardEvents,[]);assert.equal(r.body.db.meta.recognitionHistoryUnavailable,true);}
  if(route.includes('collection'))assert.deepEqual(r.body.records,[]);
  if(route.includes('since='))assert.ok((r.body.patches||[]).every(p=>!['credits','rewardEvents'].includes(p.c)));
 }
 assert.equal((await f.call('state/collection?name=credits',{token})).status,404);
 const pack=await f.call('state?fast=1',{token});assert.equal(pack.status,200);let data=pack.body.part0;
 for(let i=1;i<pack.body.totalParts;i++){const part=await f.call(`state?fast=1&targetRev=${pack.body.rev}&part=${i}`,{token});assert.equal(part.status,200);data+=part.body.data;}
 const db=JSON.parse(zlib.gunzipSync(Buffer.from(data,'base64'))).db;
 assert.deepEqual(db.credits,{});assert.deepEqual(db.rewardEvents,[]);assert.doesNotMatch(JSON.stringify(db),marker);
 for(const c of ['credits','rewardEvents'])for(const change of [{set:{id:'synthetic',delta:50}},{del:true}]){
  const r=await f.call('state',{method:'PUT',token,body:{patches:[{c,id:c==='credits'?'fx-caregiver':'synthetic-event',...change}]}});
  assert.equal(r.status,200);assert.equal(r.body.rejected[0].reason,'recognition_workflow_paused');
 }
}
const logout=await f.call('auth/logout',{method:'POST',token:f.tokens['caregiver.nairobird']});assert.equal(logout.status,200);
const login=await f.call('auth/login',{method:'POST',body:{username:'caregiver.nairobird',password:f.passwords['caregiver.nairobird']}});
assert.equal(login.status,200);assert.doesNotMatch(JSON.stringify(login.body),marker);
assert.equal(JSON.stringify([f.state().db.credits,f.state().db.rewardEvents]),before);
const {run}=makeCtx();run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='director');
 DB.db.credits={[AUTH.user.id]:{coins:999,note:'SYNTHETIC-CREDIT-PRIVATE'}};DB.db.rewardEvents=[{id:'synthetic',userId:AUTH.user.id,delta:50,reason:'SYNTHETIC-REWARD-PRIVATE'}];
 globalThis.before=JSON.stringify([DB.db.credits,DB.db.rewardEvents]);`);
for(const view of ['renderRecognition(AUTH.user)','renderStaffEvaluation(AUTH.user)']){
 const html=run(view);assert.match(html,/unavailable|paused/i);assert.doesNotMatch(html,/SYNTHETIC-(CREDIT|REWARD)-PRIVATE|coins-podium|Standing rank|Accounts evaluated|follow-up required/);
}
const response=await run(`AI.ask(AUTH.user,'recognition')`);assert.match(response.text,/balances and rankings are unavailable/);assert.doesNotMatch(response.text,/SYNTHETIC/);
assert.equal(run('CREDITS.runMonthly(AUTH.user).ok'),false);assert.equal(run("CREDITS.redeem(AUTH.user,'perk-camera').ok"),false);
assert.equal(run('JSON.stringify([DB.db.credits,DB.db.rewardEvents])'),run('before'));
console.log('Recognition containment: synthetic snapshot, delta, writes, UI and assistant checks passed; existing records retained.');
