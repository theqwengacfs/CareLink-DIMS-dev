/* Synthetic end-to-end API test: browser -> encrypted queue -> outbound PC agent.
   It uses only the isolated fixture KV and generated ephemeral keys. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {clinicalFixture} from './clinical-api-fixture.mjs';
import {REMOTE_AI_PROTOCOL,openJobForAgent,sealResultForServer,signAgentRequest} from '../../api/remote-ai.mjs';

const f=await clinicalFixture({extraAccounts:[
  {id:'fx-ccc-ai',username:'synthetic-ccc-ai.localtest',roleId:'ccc.clinician',countyId:'kisumu',areaIds:[]},
  {id:'fx-gov-ai',username:'synthetic-gov-ai.localtest',roleId:'gov.partner',countyId:'kisumu',areaIds:[]},
]});
const server=crypto.generateKeyPairSync('x25519'),agent=crypto.generateKeyPairSync('x25519');
const agentPrivate=agent.privateKey.export({format:'jwk'}),agentPublic=agent.publicKey.export({format:'jwk'});
const old={};for(const name of ['CARELINK_AI_REMOTE_ENABLED','CARELINK_AI_AGENT_ID','CARELINK_AI_AGENT_BOOTSTRAP_SECRET','CARELINK_AI_SERVER_X25519_PRIVATE_JWK'])old[name]=process.env[name];
const secret=crypto.randomBytes(32).toString('base64url');
Object.assign(process.env,{CARELINK_AI_REMOTE_ENABLED:'v1',CARELINK_AI_AGENT_ID:'synthetic-pc-agent',CARELINK_AI_AGENT_BOOTSTRAP_SECRET:secret,CARELINK_AI_SERVER_X25519_PRIVATE_JWK:JSON.stringify(server.privateKey.export({format:'jwk'}))});
try{
 const agentCall=async(route,operation,payload)=>{
  const timestamp=Date.now(),nonce=crypto.randomBytes(24).toString('base64url');
  const signed={agentId:'synthetic-pc-agent',operation,timestamp,nonce,payload};
  signed.signature=signAgentRequest(secret,signed);
  return f.call(route,{method:'POST',body:signed});
 };
 let r=await agentCall('ai/agent/register','register',{publicKey:agentPublic,model:'qwen2.5-coder:1.5b',version:'synthetic',protocol:REMOTE_AI_PROTOCOL});
 assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.serverPublicKey.kty,'OKP');const serverPublicKey=r.body.serverPublicKey;
 r=await agentCall('ai/agent/status','status',{status:'ready',model:'qwen2.5-coder:1.5b',version:'synthetic',ollamaLoopback:true,protocol:REMOTE_AI_PROTOCOL,diskFreeBytes:8*1024**3});
 assert.equal(r.status,200,JSON.stringify(r.body));
 for(const user of ['caregiver.nairobird','synthetic-ccc-ai.localtest','synthetic-gov-ai.localtest']){
  const probe=await f.call('ai/probe',{method:'GET',token:f.tokens[user]});
  assert.equal(probe.status,200,`${user}: ${JSON.stringify(probe.body)}`);assert.equal(probe.body.online,true);
 }
 const question='Explain the authorised CareLink form verification procedure.';
 r=await f.call('ai/chat',{method:'POST',token:f.tokens['caregiver.nairobird'],body:{action:'carelink_help',content:question,profile:'field'}});
 assert.equal(r.status,202,JSON.stringify(r.body));const jobId=r.body.jobId;
 const rawBefore=f.kv.get(`carelink_remote_ai_job_v1:${jobId}`);
 assert.ok(rawBefore);assert.doesNotMatch(rawBefore,/authorised CareLink form/i,'KV must not retain a clear prompt');
 r=await agentCall('ai/agent/poll','poll',{maxJobs:1});
 assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.jobs.length,1);
 const task=openJobForAgent(agentPrivate,r.body.jobs[0]);
 assert.equal(task.content,question);assert.equal(task.scope.roleId,'caregiver');assert.equal(task.scope.countyId,'kisumu');
 const storedJob=JSON.parse(f.kv.get(`carelink_remote_ai_job_v1:${jobId}`));assert.ok(storedJob.claimDigest);assert.equal(Object.hasOwn(storedJob,'claimToken'),false);assert.equal(storedJob.expiresAt,task.expiresAt);
 const reply='Use the authorised workflow and verify the source document before submitting.';
 const envelope=sealResultForServer(agentPrivate,serverPublicKey,{jobId:task.jobId,claimToken:task.claimToken,expiresAt:task.expiresAt,reply,model:'qwen2.5-coder:1.5b'});
 r=await agentCall('ai/agent/result','result',{envelope});
 assert.equal(r.status,200,JSON.stringify(r.body));
 const rawAfter=f.kv.get(`carelink_remote_ai_job_v1:${jobId}`);
 assert.doesNotMatch(rawAfter,/source document before/i,'KV must not retain a clear reply');
 r=await f.call(`ai/result?jobId=${encodeURIComponent(jobId)}`,{method:'GET',token:f.tokens['caregiver.nairobird']});
 assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.reply,reply);
 const outsider=await f.call(`ai/result?jobId=${encodeURIComponent(jobId)}`,{method:'GET',token:f.tokens['synthetic-ccc-ai.localtest']});
 assert.equal(outsider.status,404,'a job belongs only to its requester');
 const restricted=await f.call('ai/chat',{method:'POST',token:f.tokens['caregiver.nairobird'],body:{action:'carelink_help',content:'Explain a patient named Synthetic clinical case long',profile:'field'}});
 assert.equal(restricted.status,400);assert.equal(restricted.body.code,'remote_ai_restricted_content');
 const replayPayload={status:'ready',model:'qwen2.5-coder:1.5b',version:'synthetic',ollamaLoopback:true,protocol:REMOTE_AI_PROTOCOL};
 const replayAt=Date.now(),replayNonce=crypto.randomBytes(24).toString('base64url'),replay={agentId:'synthetic-pc-agent',operation:'status',timestamp:replayAt,nonce:replayNonce,payload:replayPayload};replay.signature=signAgentRequest(secret,replay);
 assert.equal((await f.call('ai/agent/status',{method:'POST',body:replay})).status,200);
 assert.equal((await f.call('ai/agent/status',{method:'POST',body:replay})).status,409,'an agent request nonce is single use');
 console.log('remote AI API: synthetic encrypted PC queue, RBAC eligibility, ownership, result audit and replay protection verified');
}finally{
 for(const [name,value] of Object.entries(old)) { if(value===undefined)delete process.env[name]; else process.env[name]=value; }
}
