/* Synthetic integration checks for generic sync receipts and sign-out controls.
   This fixture has no real accounts, network, or production storage. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const f=await clinicalFixture();
const token=f.tokens['caregiver.nairobird'];
const actor='fx-caregiver';
const put=body=>f.call('state',{method:'PUT',token,body});
const receipt=(opId,patches)=>f.call('state/receipt',{method:'POST',token,body:{opId,patches}});
let base=f.state().rev;
const id=`op-${base}-0-0123456789abcdef`;
const patch=[{c:'visits',id:'synthetic-receipt-test',set:{id:'synthetic-receipt-test',patientId:'long',notes:'Synthetic receipt test'}}];
let r=await put({patches:patch,baseRev:base,opId:id});
assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal(r.body.opId,id);
assert.deepEqual(r.body.results,[{index:0,status:'processed'}]);
r=await receipt(id,patch);
assert.equal(r.status,200);assert.equal(r.body.known,true);assert.equal(r.body.matches,true);
assert.equal(r.body.applied,1);assert.equal(r.body.rejected,0);
r=await receipt(id,[{...patch[0],set:{...patch[0].set,notes:'Different synthetic value'}}]);
assert.equal(r.body.known,true);assert.equal(r.body.matches,false);
r=await put({patches:patch,baseRev:base,opId:id});
assert.equal(r.body.duplicate,true);assert.equal(r.body.opId,id);assert.equal(r.body.rejected,0);
r=await f.call('state/receipt',{method:'POST',token:f.tokens['mcm.kisumu'],body:{opId:id,patches:patch}});
assert.equal(r.body.known,false,'one actor cannot inspect another actor’s receipt');

// A credential and directory disagreement must be refused before issuing a
// session, rather than letting the UI select a different actor or role.
const loginName='mcm.kisumu';
assert.equal((await f.call('auth/logout',{method:'POST',token:f.tokens[loginName]})).status,200);
const originalUser=structuredClone(f.state().db.users.find(u=>u.username===loginName));
for(const variant of ['id','role','county','duplicate']){
  f.change(s=>{s.db.users=s.db.users.filter(u=>u.username!==loginName);const row=structuredClone(originalUser);
    if(variant==='id')row.id='synthetic-other-id';if(variant==='role')row.roleId='chief';
    if(variant==='county')row.countyId='homabay';s.db.users.push(row);
    if(variant==='duplicate')s.db.users.push({...row});});
  const refused=await f.call('auth/login',{method:'POST',body:{username:loginName,password:f.passwords[loginName]}});
  assert.equal(refused.status,409,variant);assert.equal(refused.body.code,'account_identity_inconsistent');assert.equal(refused.body.token,undefined);
}
f.change(s=>{s.db.users=s.db.users.filter(u=>u.username!==loginName);s.db.users.push(originalUser);});
const identityLogin=await f.call('auth/login',{method:'POST',body:{username:loginName,password:f.passwords[loginName]}});
assert.equal(identityLogin.status,200,JSON.stringify(identityLogin.body));
const who=await f.call('session/whoami',{token:identityLogin.body.token});
assert.equal(who.status,200);assert.equal(identityLogin.body.principal.userId,who.body.session.userId);
assert.equal(identityLogin.body.principal.roleId,who.body.session.roleId);assert.equal(identityLogin.body.principal.username,who.body.session.username);
assert.equal(identityLogin.body.user.id,who.body.session.userId);
f.tokens[loginName]=identityLogin.body.token;

const mixedBase=f.state().rev, mixedId=`op-${mixedBase}-0-fedcba9876543210`;
const mixed=[{c:'visits',id:'synthetic-receipt-mixed',set:{id:'synthetic-receipt-mixed',patientId:'long'}},
 {c:'stateWriteReceiptWindow',id:'forged',set:{id:'forged'}}];
r=await put({patches:mixed,baseRev:mixedBase,opId:mixedId});
assert.equal(r.body.rejected.length,1);
r=await receipt(mixedId,mixed);assert.equal(r.body.matches,true);
assert.equal(r.body.applied,1);assert.equal(r.body.rejected,1,'a mixed receipt must not claim every row succeeded');

// A restore can return to the same revision on a different history. Missing
// receipts remain unsafe even if a snapshot-local watermark would look current.
const beforeRollback=f.state(), rollbackBase=beforeRollback.rev;
const rollbackId=`op-${rollbackBase}-0-aaaaaaaaaaaaaaaa`;
const rollbackPatch=[{c:'visits',id:'synthetic-rollback-write',set:{id:'synthetic-rollback-write',patientId:'long',notes:'Original attempt'}}];
r=await put({patches:rollbackPatch,baseRev:rollbackBase,opId:rollbackId});assert.equal(r.status,200);
f.change(s=>Object.assign(s,beforeRollback));
r=await put({patches:[{c:'visits',id:'synthetic-after-rollback',set:{id:'synthetic-after-rollback',patientId:'long'}}],baseRev:rollbackBase,opId:`op-${rollbackBase}-0-bbbbbbbbbbbbbbbb`});
assert.equal(r.status,200);
r=await receipt(rollbackId,rollbackPatch);
assert.equal(r.body.known,false);assert.equal(r.body.safeToRetry,false,'restored snapshot must not advertise a replay as safe');
r=await put({patches:rollbackPatch,baseRev:rollbackBase,opId:rollbackId,requireReceiptCoverage:true});
assert.equal(r.status,409);assert.equal(r.body.code,'receipt_proof_unavailable');
assert(!f.state().db.visits.some(v=>v.id==='synthetic-rollback-write'));

// Eviction cannot turn an old attempt into an automatic retry either.
f.change(s=>{
  s.rev=6000;s.db.stateWriteReceipts=[];
  for(let i=1;i<=5000;i++)s.db.stateWriteReceipts.push({id:`synthetic-old-${String(i).padStart(8,'0')}`,actor,digest:'0'.repeat(64),commitRev:i,at:'2026-01-01T00:00:00.000Z',applied:1,rejected:0});
});
const missing=`op-0-0-cccccccccccccccc`;
r=await receipt(missing,patch);assert.equal(r.body.known,false);assert.equal(r.body.safeToRetry,false);
const next=[{c:'visits',id:'synthetic-advance-receipts',set:{id:'synthetic-advance-receipts',patientId:'long'}}];
r=await put({patches:next,baseRev:6000,opId:'op-6000-0-dddddddddddddddd'});assert.equal(r.status,200);
assert.equal(f.state().db.stateWriteReceipts.length,5000);
r=await put({patches:patch,baseRev:0,opId:missing,requireReceiptCoverage:true});
assert.equal(r.status,409);assert.equal(r.body.code,'receipt_proof_unavailable');
assert.equal(f.state().db.visits.filter(v=>v.id==='synthetic-receipt-test').length,1);

// A browser report is persisted once, is actor/session bound, and cannot claim
// independent proof that a browser contains no unsent work.
const controlId='synthetic-save-control-00001', reportedRev=f.state().rev;
r=await f.call('session/save-control',{method:'POST',token,body:{controlId,rev:reportedRev}});
assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.duplicate,false);
r=await f.call('session/save-control',{method:'POST',token,body:{controlId,rev:reportedRev}});
assert.equal(r.status,200);assert.equal(r.body.duplicate,true);
let rows=f.state().audit.filter(a=>a.action==='sync.session_saved'&&a.meta?.controlId===controlId);
assert.equal(rows.length,1);assert.equal(rows[0].actor,actor);assert.equal(rows[0].source,'server');
assert.match(rows[0].detail,/cannot inspect the browser/i);
assert.equal(rows[0].meta.reportedRev,reportedRev);
assert(!JSON.stringify(rows[0]).includes(token),'raw session token must not enter the audit');
r=await f.call('session/save-control',{method:'POST',token,body:{controlId,rev:reportedRev-1}});
assert.equal(r.status,409);assert.equal(r.body.code,'save_control_conflict');
r=await f.call('session/save-control',{method:'POST',token:f.tokens['mcm.kisumu'],body:{controlId,rev:reportedRev}});
assert.equal(r.status,409);assert.equal(r.body.code,'save_control_conflict');
r=await f.call('session/save-control',{method:'POST',token,body:{controlId:'synthetic-control-future-0001',rev:reportedRev+1}});
assert.equal(r.status,409);assert.equal(r.body.code,'save_control_revision_invalid');

const lostId='synthetic-save-control-lost-01';
f.loseNextCommitResponse();
r=await f.call('session/save-control',{method:'POST',token,body:{controlId:lostId,rev:reportedRev}});
assert.equal(r.status,503,'a lost commit response must not be presented as success');
r=await f.call('session/save-control',{method:'POST',token,body:{controlId:lostId,rev:reportedRev}});
assert.equal(r.status,200);assert.equal(r.body.duplicate,true);
assert.equal(f.state().audit.filter(a=>a.action==='sync.session_saved'&&a.meta?.controlId===lostId).length,1);

// Force a real sharded save using incompressible, synthetic bytes. Both the
// report and the later logout have to survive in the authoritative head.
f.change(s=>{s.syntheticIncompressible=crypto.randomBytes(1100000).toString('base64');});
f.setMaxPrimaryBytes(900*1024);
const shardId='synthetic-sharded-control-001';
r=await f.call('session/save-control',{method:'POST',token,body:{controlId:shardId,rev:reportedRev}});
assert.equal(r.status,200,JSON.stringify(r.body));
let manifest=JSON.parse(f.kv.get('carelink_cloud_v66'));
assert.equal(manifest.format,'carelink-cloud-gzip-sharded-v1','fixture must actually use shards');
const stored=JSON.parse(zlib.gunzipSync(Buffer.from(manifest.shardKeys.map(k=>f.kv.get(k)).join(''),'base64')));
assert.equal(stored.audit.filter(a=>a.action==='sync.session_saved'&&a.meta?.controlId===shardId).length,1);
r=await f.call('auth/logout',{method:'POST',token});assert.equal(r.status,200,JSON.stringify(r.body));
manifest=JSON.parse(f.kv.get('carelink_cloud_v66'));
assert(manifest.head.audit.some(a=>a.action==='auth.logout'&&a.actor===actor&&a.source==='server'),'sharded logout must have a server audit');
assert(Object.keys(manifest.head.selfSignedOutSessions||{}).some(k=>k.startsWith('sid:')),'sharded logout must preserve the self-sign-out marker');
console.log('Sync safety API: exact, actor-bound and mixed receipts; rollback and eviction fail closed; idempotent, authenticated save-control; lost response and sharded logout audit passed.');
