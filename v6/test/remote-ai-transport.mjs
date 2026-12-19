/* Synthetic encryption/authentication tests for the remote PC agent protocol. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  REMOTE_AI_PROTOCOL, RemoteAiError, auditStamp, openJobForAgent, openResultForServer,
  remoteAiConfig, sealJobForAgent, sealResultForServer, signAgentRequest, verifyAgentRequest,
} from '../../api/remote-ai.mjs';

const server=crypto.generateKeyPairSync('x25519'),agent=crypto.generateKeyPairSync('x25519');
const serverPrivate=server.privateKey.export({format:'jwk'}),agentPrivate=agent.privateKey.export({format:'jwk'}),agentPublic=agent.publicKey.export({format:'jwk'});
const secret=crypto.randomBytes(32).toString('base64url');
const config=remoteAiConfig({CARELINK_AI_REMOTE_ENABLED:'v1',CARELINK_AI_AGENT_ID:'synthetic-pc-agent',CARELINK_AI_AGENT_BOOTSTRAP_SECRET:secret,CARELINK_AI_SERVER_X25519_PRIVATE_JWK:JSON.stringify(serverPrivate)});
assert.equal(config.enabled,true);
const job={protocol:REMOTE_AI_PROTOCOL,jobId:crypto.randomBytes(24).toString('base64url'),claimToken:crypto.randomBytes(24).toString('base64url'),expiresAt:Date.now()+60_000,action:'carelink_help',content:'Explain the authorised form review procedure.',scope:{roleId:'caregiver',countyId:'kisumu',areaIds:['nairobird'],profile:'field'}};
const envelope=sealJobForAgent(config,agentPublic,job);
assert.doesNotMatch(JSON.stringify(envelope),/authorised form review/i,'stored job envelope must not reveal plaintext');
assert.deepEqual(openJobForAgent(agentPrivate,envelope),job,'only the PC private key opens the task');
assert.throws(()=>openJobForAgent(crypto.generateKeyPairSync('x25519').privateKey.export({format:'jwk'}),envelope),RemoteAiError);
const result={jobId:job.jobId,claimToken:job.claimToken,expiresAt:job.expiresAt,reply:'Use the authorised form review procedure and verify the source document.',model:'qwen2.5-coder:1.5b'};
const replyEnvelope=sealResultForServer(agentPrivate,config.serverPublicJwk,result);
assert.doesNotMatch(JSON.stringify(replyEnvelope),/source document/i,'stored result envelope must not reveal plaintext');
assert.deepEqual(openResultForServer(config,agentPublic,replyEnvelope),result);
const auth={agentId:config.agentId,operation:'poll',timestamp:Date.now(),nonce:crypto.randomBytes(24).toString('base64url'),payload:{maxJobs:1}};
auth.signature=signAgentRequest(secret,auth);
assert.equal(verifyAgentRequest(config,auth).agentId,config.agentId);
assert.throws(()=>verifyAgentRequest(config,{...auth,payload:{maxJobs:2}}),RemoteAiError,'a changed signed payload is denied');
const audit={event:'queued',jobId:job.jobId,ownerDigest:'synthetic-owner',action:'carelink_help',at:'2030-01-01T00:00:00.000Z',expiresAt:job.expiresAt};
assert.notEqual(auditStamp(config,audit),auditStamp(config,{...audit,action:'proofread'}),'audit stamp covers content-free event metadata');
console.log('remote AI transport: synthetic encrypted envelopes, device HMAC, and audit stamps verified');
