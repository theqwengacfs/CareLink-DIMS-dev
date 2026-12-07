/* Normal shared API with synthetic accounts and in-memory KV only. */
import assert from 'node:assert/strict';import {clinicalFixture} from './clinical-api-fixture.mjs';import {readWorkspaceFlows} from '../../api/workspace-flows.mjs';
const legacy={desks:[],referrals:[],reports:[],receipts:[]},actor={id:'synthetic',username:'synthetic',roleId:'caregiver',countyId:'kisumu',status:'active'};
assert.deepEqual(readWorkspaceFlows(legacy,{userId:'synthetic',username:'synthetic',roleId:'caregiver',countyId:'kisumu',areaIds:[]},{users:[actor]}).welfare,[]);
assert.equal(Object.hasOwn(legacy,'welfare'),false,'reading a legacy ledger must not mutate it');
const malformed={...legacy,welfare:{unexpected:true}};assert.equal(readWorkspaceFlows(malformed,{userId:'synthetic',username:'synthetic',roleId:'caregiver',countyId:'kisumu',areaIds:[]},{users:[actor]}).code,'workflow_invalid');assert.deepEqual(malformed.welfare,{unexpected:true});
const f=await clinicalFixture(),username='synthetic-assistant.localtest';process.env.VERCEL_ENV='production';
f.change(s=>{const u=s.db.users.find(x=>x.username===username),c=s.creds[username];u.roleId=c.roleId='welfare';});
await f.call('auth/logout',{method:'POST',token:f.tokens[username]});const login=await f.call('auth/login',{method:'POST',body:{username,password:f.passwords[username]}});assert.equal(login.status,200);const officer=login.body.token;
const original=f.state(),owner=original.db.users.find(u=>u.username==='caregiver.nairobird'),other=f.tokens['mcm.kisumu'],contributor=f.tokens['caregiver.nairobird'];
const payload={ownerId:owner.id,type:'Synthetic contribution',amount:'12.29',currency:'KES',reference:'Synthetic receipt'};
const send=(token,p,id)=>f.call('workspace-flows/team',{method:'POST',token,body:{command:'welfare.record',payload:p,requestId:id}});
let r=await send(contributor,payload,'welfare-not-officer-001');assert.equal(r.status,403);
for(const amount of ['0','-1','1.001','2e3']){r=await send(officer,{...payload,amount},'welfare-invalid-'+amount.padEnd(12,'x'));assert.equal(r.status,400,amount);}
r=await send(officer,{...payload,currency:'KESX'},'welfare-invalid-currency-01');assert.equal(r.status,400);
f.loseNextCommitResponse();r=await send(officer,payload,'welfare-lost-response-01');assert.equal(r.status,503);
const saved=JSON.stringify(f.state().workspaceFlowLedger);r=await send(officer,payload,'welfare-lost-response-01');assert.equal(r.body.duplicate,true);assert.equal(JSON.stringify(f.state().workspaceFlowLedger),saved);
r=await f.call('workspace-flows/team',{token:contributor});assert.equal(r.body.welfare.length,1);assert.equal(r.body.welfare[0].amountMinor,1229);
r=await f.call('workspace-flows/team',{token:other});assert.deepEqual(r.body.welfare,[]);
r=await f.call('workspace-flows/team',{token:officer});assert.equal(r.body.welfare.length,1);
f.change(s=>{s.db.users.find(u=>u.username===username).permOverrides={deny:['welfare.manage']};});
r=await send(officer,payload,'welfare-denied-role-0001');assert.equal(r.status,403);
r=await f.call('workspace-flows/team',{token:officer});assert.deepEqual(r.body.welfare,[]);
const final=f.state();assert.equal(JSON.stringify(final.creds),JSON.stringify(original.creds));assert.equal(final.workspaceFlowLedger.welfare.length,1);
console.log('Shared welfare API: synthetic officer entries, exact monetary input, scoped self-view, denial and retry passed.');
