/* Synthetic-only containment checks for the optional loopback companion.
   They never start Ollama and never carry a real CareLink record. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {makeCtx}=require('./dom');

function seeded(location, fetchImpl){
  const c=makeCtx({location,fetch:fetchImpl});
  c.run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='caregiver');`);
  return c;
}

let hostedFetches=0;
const hosted=seeded({hash:'',protocol:'https:',hostname:'carelink.example'},async(url)=>{hostedFetches++;assert.match(String(url),/^\/api\/ai\//,'hosted CareLink may use only its same-origin AI API');throw new Error('Synthetic remote agent unavailable');});
assert.equal(await hosted.run(`AI.ollamaProbe()`),false);
assert.equal(hostedFetches,1,'hosted HTTPS probes only the same-origin remote AI API');
const hostedBaseline=hosted.run(`AI.answer(AUTH.user,'Explain the CareLink form verification procedure')`);
const hostedAnswer=await hosted.run(`AI.ask(AUTH.user,'Explain the CareLink form verification procedure','forms',${JSON.stringify(hostedBaseline)})`);
assert.equal(hostedAnswer.text,hostedBaseline.text);
assert.equal(hostedFetches,1,'without a signed session the hosted browser must not queue a remote model request');
const privateReview=await hosted.run(`AI.proofreadNarrative(AUTH.user,{kind:'home_visit',text:'Please bring the signed paper form to the county office by Friday.',declaredNonSensitive:true})`);
assert.equal(privateReview.ok,true);
assert.equal(privateReview.source,'local deterministic check');
assert.equal(hostedFetches,1,'hosted wording check without a session must remain in browser');

let localCalls=[];
const local=seeded({hash:'',protocol:'http:',hostname:'127.0.0.1'},async(url,options)=>{
  localCalls.push({url:String(url),body:options?.body||''});
  if(String(url).endsWith('/v1/health')) return {ok:true,json:async()=>({ok:true,protocol:'carelink-local-ai-v1',model:'synthetic-approved',models:['synthetic-approved']})};
  return {ok:true,json:async()=>({ok:true,model:'synthetic-approved',reply:'Use the authorised verification workflow and verify the source document first.'})};
});
assert.equal(await local.run(`AI.ollamaProbe()`),true);
assert.equal(localCalls.length,1);
assert.equal(localCalls[0].url,'http://127.0.0.1:11435/v1/health');
localCalls=[];
const localBaseline=local.run(`AI.answer(AUTH.user,'Explain the CareLink form verification procedure')`);
const localAnswer=await local.run(`AI.ask(AUTH.user,'Explain the CareLink form verification procedure','forms',${JSON.stringify(localBaseline)})`);
assert.match(localAnswer.text,/Local model draft/);
assert.equal(localCalls.length,1);
assert.equal(localCalls[0].url,'http://127.0.0.1:11435/v1/respond');
const sent=JSON.parse(localCalls[0].body);
assert.equal(sent.protocol,'carelink-local-ai-v1');
assert.equal(sent.action,'carelink_help');
assert.equal(sent.content,'Explain the CareLink form verification procedure');
assert.equal(Object.hasOwn(sent.scope,'roleId'),true);
assert.equal(Object.hasOwn(sent.scope,'countyId'),true);
assert.equal(Object.hasOwn(sent.scope,'areaIds'),true);
assert.equal(Object.hasOwn(sent.scope,'roleName'),false,'the companion receives only minimal stable scope IDs');
assert.equal(Object.hasOwn(sent.scope,'patients'),false);
assert.equal(Object.hasOwn(sent.scope,'nationalId'),false);
assert.equal(Object.hasOwn(sent.scope,'phone'),false);
assert.doesNotMatch(JSON.stringify(sent),new RegExp(local.run(`repo.patientList(AUTH.user)[0].name`).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'));

localCalls=[];
const named=local.run(`repo.patientList(AUTH.user)[0]`);
const namedFallback=local.run(`AI.answer(AUTH.user,${JSON.stringify('Explain CareLink procedure for '+named.name)})`);
const namedAnswer=await local.run(`AI.ask(AUTH.user,${JSON.stringify('Explain CareLink procedure for '+named.name)},'forms',${JSON.stringify(namedFallback)})`);
assert.equal(namedAnswer.text,namedFallback.text);
assert.equal(localCalls.length,0,'an authorised record name must not be sent to the model');
assert.equal(local.run(`AI_SCOPE.proofreadGate(AUTH.user,{kind:'home_visit',text:${JSON.stringify('Follow up with '+named.name+'.')},declaredNonSensitive:true})`).code,'proofread_restricted_content');

const restricted=local.run(`AI_SCOPE.proofreadGate(AUTH.user,{kind:'home_visit',text:'The patient is taking medication.',declaredNonSensitive:true})`);
assert.equal(restricted.ok,false);
assert.equal(restricted.code,'proofread_restricted_content');
assert.equal(local.run(`AI_SCOPE.questionGate(AUTH.user,'Explain a patient named Synthetic Person')`).code,'record_data_not_for_model');
assert.equal(local.run(`RBAC.has(DB.db.users.find(u=>u.roleId==='ccc.clinician'),'ai.use')`),true);
assert.equal(local.run(`RBAC.has(DB.db.users.find(u=>u.roleId==='gov.partner'),'ai.use')`),true);
console.log('AI local companion containment: hosted loopback blocked; synthetic local guidance scoped; record and restricted content withheld');
