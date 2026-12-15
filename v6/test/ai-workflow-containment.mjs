/* Isolated tests only: no provider is contacted and no real data is used. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {makeCtx}=require('./dom');
const f=await clinicalFixture();
process.env.OPENAI_API_KEY='synthetic-test-key';
try{
 const before=f.kv.get('carelink_cloud_v66');
 const anon=await f.call('ai/chat',{method:'POST',body:{prompt:'synthetic private prompt'}});
 assert.equal(anon.status,401);
 for(const user of ['chief','caregiver.nairobird','synthetic-finance.localtest']){
  const r=await f.call('ai/chat',{method:'POST',token:f.tokens[user],body:{prompt:'synthetic private prompt'}});
  assert.equal(r.status,503);assert.equal(r.body.code,'ai_review_paused');
  assert.doesNotMatch(JSON.stringify(r.body),/synthetic private prompt/);
 }
 assert.equal((await f.call('ai/probe',{method:'POST'})).status,503);
 assert.equal(f.kv.get('carelink_cloud_v66'),before);
}finally{delete process.env.OPENAI_API_KEY;}
const {run}=makeCtx();
run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='chief');DB.db.patients[0].nationalId='';DB.db.patients[0].phone='';DB.db.patients[0].docsVerified=false;globalThis.beforePatient=JSON.stringify(DB.db.patients);globalThis.beforeLog=JSON.stringify(DB.db.workflowActionsLog||[]);globalThis.calls=0;fetch=async()=>{calls++;throw Error('Unexpected network');}`);
run(`ACTIONS['wf-complete-qa-gaps']();ACTIONS['wf-ask-ai']();`);
assert.equal(run('JSON.stringify(DB.db.patients)'),run('beforePatient'));
assert.equal(run('JSON.stringify(DB.db.workflowActionsLog||[])'),run('beforeLog'));
assert.match(run('WORKFLOW_ENGINE.render(AUTH.user,{})'),/Workflow quality estimates unavailable/);
assert.doesNotMatch(run('WORKFLOW_ENGINE.render(AUTH.user,{})'),/100\.0%|wf-complete-qa-gaps/);
assert.match((await run(`AI.ask(AUTH.user,'Prioritise my workflow and 100% data completion')`)).text,/estimates.*paused/i);
run(`DB.db.ceremonies=[{id:'synthetic-forged'}];`);
const governance=(await run(`AI.ask(AUTH.user,'Summarise governance & executive actions')`)).text;
assert.match(governance,/Recovery approvals: \*\*not independently verified\*\*/);
assert.doesNotMatch(governance,/Password recovery ceremonies on ledger/);
assert.equal(await run('AI.ollamaProbe()'),false);
run("ACTIONS['ai-save-cfg']()");
assert.equal(run('calls'),0);
console.log('AI/workflow containment: synthetic server and client block provider calls and invented patient data');
