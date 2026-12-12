/* Account identity in incomplete heads and current scope: mock KV only. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const f=await clinicalFixture(), root='carelink_cloud_v66', name='caregiver.nairobird';
const token=f.tokens[name], password=f.passwords[name];
const {__resetCloudCachesForTests}=await import('../../api/index.js');
const initial=f.state(), target=structuredClone(initial.db.users.find(u=>u.username===name));
const fillers=Array.from({length:505},(_,i)=>({id:'synthetic-head-'+i,username:'synthetic.head.'+i,roleId:'caregiver',status:'active',active:true}));
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
function install(state,format,{omittedUsers=false,legacy=false,complete=false,editHead=null}={}){
  const raw=JSON.stringify(state), data=zlib.gzipSync(Buffer.from(raw)).toString('base64');
  const head={setup:state.setup,globallyActivated:state.globallyActivated,rev:state.rev,saved:state.saved,org:state.org,
    devices:state.devices,devicePolicyInstalled:state.devicePolicyInstalled,creds:state.creds,
    loginFailures:state.loginFailures,sessions:state.sessions,revokedSessions:state.revokedSessions,
    selfSignedOutSessions:state.selfSignedOutSessions,audit:state.audit,users:omittedUsers?[]:state.db.users.slice(0,500),
    ...(legacy?{}:{usersComplete:complete})};
  if(editHead)editHead(head);
  if(format==='gzip')f.kv.set(root,JSON.stringify({format:'carelink-cloud-gzip-v1',rev:state.rev,saved:state.saved,head,data}));
  else{
    const key='synthetic-head-shard';f.kv.set(key,data);
    f.kv.set(root,JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:state.rev,saved:state.saved,
      shardCount:1,shardKeys:[key],shardDigests:[hash(data)],snapshotDigest:hash(raw),head}));
  }
  __resetCloudCachesForTests();
}
const login=()=>f.call('auth/login',{method:'POST',body:{username:name,password}});
const who=(t=token)=>f.call('session/whoami',{token:t});
const poll=()=>f.call('state?since='+initial.rev,{token});

for(const format of ['gzip','sharded'])for(const legacy of [false,true]){
  const s=structuredClone(initial);
  // An apparently unique head row has a conflicting ID after row 500.
  s.db.users=[target,...fillers,...s.db.users.filter(u=>u.username!==name),{...target,username:'synthetic.other-owner'}];
  install(s,format,{omittedUsers:format==='sharded',legacy});
  const result=await login();
  assert.equal(result.status,409,`${format} legacy=${legacy}: ${JSON.stringify(result.body)}`);
  assert.equal(result.body.code,'account_identity_inconsistent');assert.equal(result.body.token,undefined);
  assert.equal((await who()).status,401,`${format}: an existing token cannot use an ambiguous ID`);
  assert.equal((await poll()).status,401,`${format}: an unchanged poll cannot bypass the full directory`);
}
for(const format of ['gzip','sharded']){
  const s=structuredClone(initial);
  // With no visible head row, a revoked/inactive row is not a credential-only account.
  s.db.users=[...fillers,...s.db.users.filter(u=>u.username!==name),{...target,status:'inactive',active:false}];
  install(s,format,{omittedUsers:format==='sharded'});
  assert.equal((await who()).status,401,`${format}: inactive row outside the head`);
  assert.equal((await poll()).status,401,`${format}: inactive row cannot use unchanged polls`);
  const result=await login();assert.equal(result.status,403,JSON.stringify(result.body));
  assert.equal(result.body.code,'account_inactive');
}
// The compact head must never mask a conflicting full row by overwriting
// the other half of its identity. Neither format may rewrite the KV root.
for(const format of ['gzip','sharded'])for(const conflict of ['same-name','same-id','duplicate-head']){
  const s=structuredClone(initial),u=s.db.users.find(x=>x.username===name);
  if(conflict==='same-name')u.id='synthetic-recreated-id';
  if(conflict==='same-id')u.username='synthetic.recreated-name';
  install(s,format,{legacy:true,editHead:head=>{
    const index=head.users.findIndex(x=>x.id===u.id||x.username===u.username);
    head.users[index]=structuredClone(target);
    if(conflict==='duplicate-head')head.users.push(structuredClone(target));
  }});
  const before=f.kv.get(root);
  const result=await login();
  assert.equal(result.status,503,`${format} ${conflict}: ${JSON.stringify(result.body)}`);
  assert.equal(result.body.code,'kv_account_identity_inconsistent');
  assert.equal(result.body.token,undefined);
  assert.equal((await who()).status,503);
  assert.equal(f.kv.get(root),before,`${format} ${conflict}: conflicting head must remain intact`);
}
// Duplicate credentials also cannot reuse an ID, even with a single directory row.
{
  const s=structuredClone(initial);s.creds['mcm.kisumu'].id=s.creds[name].id;
  install(s,'gzip',{legacy:true});
  assert.equal((await who()).status,401);const result=await login();
  assert.equal(result.status,409);assert.equal(result.body.code,'account_identity_inconsistent');
}
// Deliberate fail-closed treatment of legacy stored sessions without an ID.
{
  const s=structuredClone(initial),payload=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
  s.sessions['synthetic-legacy-no-id']={username:name,roleId:payload.r,countyId:payload.c,sessionId:payload.sid,
    deviceId:payload.d,sessionEpoch:payload.e||'',createdAt:new Date().toISOString(),lastSeen:new Date().toISOString()};
  install(s,'gzip',{legacy:true});assert.equal((await who('synthetic-legacy-no-id')).status,401);
}
// The revision alone does not identify the root. Switch to a different
// same-revision auth head after password verification but before hydration.
{
  const s=structuredClone(initial);install(s,'sharded',{omittedUsers:true});
  const next=JSON.parse(f.kv.get(root));next.head.creds[name].revokedAt='synthetic-revoked-at-same-revision';
  let rootReads=0;f.onSnapshotRead(key=>{
    if(key===root && ++rootReads===2){f.kv.set(root,JSON.stringify(next));f.onSnapshotRead(null);}
  });
  const result=await login();f.onSnapshotRead(null);
  assert.equal(rootReads,2,'the race must change the second primary root read');
  assert.equal(result.status,409,JSON.stringify(result.body));assert.equal(result.body.code,'state_conflict');
  assert.equal(result.body.token,undefined);assert.equal((await who()).status,401);
  assert.equal(f.kv.get(root),JSON.stringify(next),'the changed root was not overwritten');
}
// A real unique row beyond the prefix is returned, rather than synthesized
// as a credential-only user. Use a fresh lease after the earlier session ends.
{
  const s=structuredClone(initial);s.db.users=[...fillers,...s.db.users.filter(u=>u.username!==name),{...target,name:'Synthetic directory beyond head'}];
  install(s,'sharded',{omittedUsers:true});
  let result=await who();assert.equal(result.status,200);assert.equal(result.body.user,undefined,'the actual row exists');
  result=await f.call('auth/logout',{method:'POST',token});assert.equal(result.status,200);
  result=await login();assert.equal(result.status,200,JSON.stringify(result.body));
  assert.equal(result.body.user.name,'Synthetic directory beyond head');
  assert.equal((await f.call('auth/logout',{method:'POST',token:result.body.token})).status,200);
}

// A deliberate rename must change the credential and directory together.
// A cached token for the previous username no longer authenticates, while the
// renamed account can sign in without conflating the two principals.
for(const format of ['gzip','sharded']){
  const s=structuredClone(initial),renamed='synthetic.renamed.caregiver';
  const cred=s.creds[name];delete s.creds[name];cred.username=renamed;s.creds[renamed]=cred;
  s.db.users.find(u=>u.username===name).username=renamed;
  install(s,format,{legacy:true});
  const before=f.kv.get(root);assert.equal((await who()).status,401);assert.equal(f.kv.get(root),before);
  const signed=await f.call('auth/login',{method:'POST',body:{username:renamed,password}});
  assert.equal(signed.status,200,`${format}: ${JSON.stringify(signed.body)}`);
  assert.equal(signed.body.user.username,renamed);assert.equal(signed.body.user.id,target.id);
  assert.equal((await who(signed.body.token)).status,200);
  assert.equal((await f.call('auth/logout',{method:'POST',token:signed.body.token})).status,200);
}
// A complete, well-formed sharded head can authenticate without downloading a
// broken data shard; the actual workspace read still fails without rewriting it.
{
  install(structuredClone(initial),'sharded',{complete:true});
  const manifest=JSON.parse(f.kv.get(root));manifest.shardKeys=['synthetic-missing-head-test-shard'];
  const broken=JSON.stringify(manifest);f.kv.set(root,broken);__resetCloudCachesForTests();
  const realFetch=globalThis.fetch;let shardReads=0;
  globalThis.fetch=async(input,init={})=>{
    try{const q=JSON.parse(init.body||'[]');if((q[0]==='GET'&&q[1]==='synthetic-missing-head-test-shard')||(q[0]==='EVAL'&&q[3]==='synthetic-missing-head-test-shard'))shardReads++;}catch(_e){}
    return realFetch(input,init);
  };
  try{
    assert.equal((await who('synthetic-invalid-token')).status,401);assert.equal(shardReads,0);
    assert.equal((await who()).status,200);assert.equal(shardReads,0);
    assert.equal((await poll()).status,200);assert.equal(shardReads,0);
    assert.equal((await f.call('state',{token})).status,503);assert.ok(shardReads>0);
    assert.equal(f.kv.get(root),broken);
  }finally{globalThis.fetch=realFetch;}
}
// An explicitly malformed head user list cannot claim completeness. A
// plausible token needs the full directory; an invalid token need not fetch it.
{
  install(structuredClone(initial),'sharded',{complete:true,editHead:h=>{h.users={bad:'synthetic'};}});
  const manifest=JSON.parse(f.kv.get(root));manifest.shardKeys=['synthetic-missing-head-test-shard'];
  const broken=JSON.stringify(manifest);f.kv.set(root,broken);__resetCloudCachesForTests();
  assert.equal((await who('synthetic-invalid-token')).status,401);
  assert.equal((await who()).status,503);assert.equal(f.kv.get(root),broken);
}
// A malformed explicit geographic restriction in a complete head cannot be
// converted into an absent field and widened by the credential's old area.
{
  install(structuredClone(initial),'sharded',{complete:true,editHead:h=>{
    h.users.find(u=>u.username===name).areaIds='nairobird';
  }});
  const before=f.kv.get(root),r=await who();assert.equal(r.status,200);
  assert.deepEqual(r.body.session.areaIds,[]);assert.equal(f.kv.get(root),before);
}

// Geographic authority can narrow from either credential or directory. A
// disagreement cannot widen a full, paged or fast read to the old area/county.
for(const scenario of ['credential-area','directory-area','county-conflict','matching',
  'credential-area-invalid','directory-area-invalid','area-invalid-member','county-invalid','county-empty',
  'legacy-directory-match','legacy-directory-conflict','legacy-credential-match','missing-directory-areas','missing-credential-areas','credential-only']){
  const s=structuredClone(initial),u=s.db.users.find(x=>x.username===name),cred=s.creds[name];
  if(scenario==='credential-area')cred.areaIds=[];
  if(scenario==='directory-area')u.areaIds=[];
  if(scenario==='county-conflict')cred.countyId='homabay';
  if(scenario==='credential-area-invalid')cred.areaIds={area:'nairobird'};
  if(scenario==='directory-area-invalid')u.areaIds='nairobird';
  if(scenario==='area-invalid-member')cred.areaIds=['nairobird',42];
  if(scenario==='county-invalid')u.countyId={county:'kisumu'};
  if(scenario==='county-empty')u.countyId='';
  if(scenario==='legacy-directory-match'){delete u.areaIds;u.areaId='nairobird';}
  if(scenario==='legacy-directory-conflict'){delete u.areaIds;u.areaId='manyatta';}
  if(scenario==='legacy-credential-match'){delete cred.areaIds;cred.areaId='nairobird';}
  if(scenario==='missing-directory-areas')delete u.areaIds;
  if(scenario==='missing-credential-areas')delete cred.areaIds;
  if(scenario==='credential-only')s.db.users=s.db.users.filter(x=>x.username!==name);
  // A historical self delta can be broader than today's credential and must
  // not publish either the old scope or secret verifier fields.
  s.rev=initial.rev+1;s.deltas=[{rev:s.rev,at:'2035-01-01T00:00:00.000Z',patches:[{c:'users',id:target.id,
    set:{...target,areaIds:['nairobird','manyatta'],hash:'synthetic-old-hash',salt:'synthetic-old-salt'},
    before:{...target,password:'synthetic-old-password'}}]}];
  f.kv.set(root,JSON.stringify(s));__resetCloudCachesForTests();
  const expected=['matching','legacy-directory-match','legacy-credential-match','missing-directory-areas','missing-credential-areas','credential-only'].includes(scenario);
  const full=await f.call('state',{token});assert.equal(full.status,200,JSON.stringify(full.body));
  assert.equal(full.body.db.patients.some(p=>p.id==='long'),expected,scenario+' full');
  const paged=await f.call('state/collection?name=patients',{token});assert.equal(paged.status,200);
  assert.equal(paged.body.records.some(p=>p.id==='long'),expected,scenario+' paged');
  const fast=await f.call('state?fast=1',{token});assert.equal(fast.status,200);
  const fastDb=JSON.parse(zlib.gunzipSync(Buffer.from(fast.body.part0,'base64'))).db;
  assert.equal(fastDb.patients.some(p=>p.id==='long'),expected,scenario+' fast');
  const session=await who();assert.equal(session.status,200);
  assert.equal(session.body.session.areaIds.includes('nairobird'),expected||['county-conflict','county-invalid','county-empty'].includes(scenario),scenario+' session areas');
  if(['county-conflict','county-invalid','county-empty'].includes(scenario))assert.equal(session.body.session.countyId,'');
  if(scenario==='credential-only')assert.deepEqual(session.body.user.areaIds,['nairobird']);
  const expectedSelf=row=>{
    assert.ok(row,scenario+' projected self row');
    assert.equal(row.roleId,session.body.session.roleId,scenario+' self role');
    assert.equal(row.countyId,session.body.session.countyId,scenario+' self county');
    assert.deepEqual(row.areaIds,session.body.session.areaIds,scenario+' self areas');
    if(row.areaId)assert.ok(row.areaIds.includes(row.areaId),scenario+' legacy self area');
    assert.equal(row.hash,undefined);assert.equal(row.salt,undefined);assert.equal(row.password,undefined);
  };
  if(scenario!=='credential-only'){
    expectedSelf(full.body.db.users.find(u=>u.id===target.id));
    expectedSelf(fastDb.users.find(u=>u.id===target.id));
    const users=await f.call('state/collection?name=users',{token});assert.equal(users.status,200);
    expectedSelf(users.body.records.find(u=>u.id===target.id));
    const delta=await f.call('state?since='+initial.rev,{token});assert.equal(delta.status,200);
    const patch=delta.body.patches.find(p=>p.c==='users'&&p.id===target.id);
    assert.ok(patch,scenario+' projected self delta');assert.equal(patch.before,undefined,scenario+' no historical self values');
    assert.equal(patch.replace,true,scenario+' self row is an authoritative sanitized replacement');expectedSelf(patch.set);
  }
  // The one-round-trip login projection must use the same restrictive scope,
  // not a looser credential-only or directory-only approximation.
  const beforeLogin=f.kv.get(root),signed=await login();
  if(['county-conflict','county-invalid'].includes(scenario)){
    assert.equal(signed.status,409,scenario+': '+JSON.stringify(signed.body));
    assert.equal(signed.body.code,'account_identity_inconsistent');assert.equal(f.kv.get(root),beforeLogin);continue;
  }
  assert.equal(signed.status,200,scenario+': '+JSON.stringify(signed.body));
  assert.ok(signed.body.inlineState,scenario+' inline state');
  assert.equal(signed.body.inlineState.db.patients.some(p=>p.id==='long'),expected,scenario+' inline');
  if(scenario!=='credential-only')expectedSelf(signed.body.inlineState.db.users.find(u=>u.id===target.id));
  expectedSelf(signed.body.user);
  assert.deepEqual(signed.body.principal.areaIds,session.body.session.areaIds,scenario+' principal areas');
  assert.equal(signed.body.principal.countyId,session.body.session.countyId,scenario+' principal county');
  assert.deepEqual(signed.body.user.areaIds,session.body.session.areaIds,scenario+' login user areas');
  assert.equal((await f.call('auth/logout',{method:'POST',token:signed.body.token})).status,200);
}
console.log('Session identity heads: truncated/legacy gzip and sharded directories, rename, head-only failure, duplicates, legacy sessions and full/paged/fast/inline geographic scope passed.');
