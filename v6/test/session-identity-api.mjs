/* Synthetic account, alias and receipt-isolation checks. No live host or data. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const f=await clinicalFixture();
const name='caregiver.nairobird', password=f.passwords[name];
const login=(handle,pw=password)=>f.call('auth/login',{method:'POST',body:{username:handle,password:pw}});
const logout=token=>f.call('auth/logout',{method:'POST',token});
const receipt=(token,opId,patches)=>f.call('state/receipt',{method:'POST',token,body:{opId,patches}});
const put=(token,opId,patches,baseRev)=>f.call('state',{method:'PUT',token,body:{opId,patches,baseRev}});
assert.equal((await logout(f.tokens[name])).status,200);
const alias='synthetic.owner@example.invalid';
f.change(s=>{s.creds[name].email=alias;s.db.users.find(u=>u.username===name).email=alias;});
let result=await login(alias);
assert.equal(result.status,200,JSON.stringify(result.body));
assert.equal(result.body.username,name,'a unique email resolves to the credential username');
assert.equal(result.body.principal.username,name);assert.equal(result.body.user.username,name);
const aliasToken=result.body.token;
assert.equal((await f.call('session/whoami',{token:aliasToken})).body.session.userId,'fx-caregiver');
assert.equal((await logout(aliasToken)).status,200);
f.change(s=>{s.creds['mcm.kisumu'].email=alias;});
result=await login(alias);assert.equal(result.status,409);assert.equal(result.body.code,'ambiguous_email_alias');
f.change(s=>{delete s.creds['mcm.kisumu'].email;});

// The singleton Chief aliases also resolve to the credential's canonical name.
assert.equal((await logout(f.tokens.chief)).status,200);
result=await login('system.admin',f.passwords.chief);
assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.username,'chief.admin');
assert.equal(result.body.principal.username,'chief.admin');assert.equal((await logout(result.body.token)).status,200);

// A second directory row using this account's ID is ambiguous even if its
// username is different. No token may be minted to either interpretation.
const original=f.state().db.users.find(u=>u.username===name);
f.change(s=>{s.db.users.push({...original,username:'synthetic.other-account'});});
result=await login(name);assert.equal(result.status,409,JSON.stringify(result.body));
assert.equal(result.body.code,'account_identity_inconsistent');assert.equal(result.body.token,undefined);
f.change(s=>{s.db.users=s.db.users.filter(u=>u.username!=='synthetic.other-account');});

// An account with a valid credential but no directory row can sign in; the
// verified whoami response supplies the same minimal account for safe reload.
f.change(s=>{s.db.users=s.db.users.filter(u=>u.username!==name);});
result=await login(alias);assert.equal(result.status,200,JSON.stringify(result.body));
assert.equal(result.body.user.id,'fx-caregiver');
const token=result.body.token;
let who=await f.call('session/whoami',{token});assert.equal(who.status,200);
assert.equal(who.body.user.id,'fx-caregiver');assert.equal(who.body.user.username,name);
assert.equal(who.body.user.roleId,who.body.session.roleId);

const payload=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
const legacyToken='synthetic-stored-session-token';
f.change(s=>{s.sessions[legacyToken]={username:name,userId:payload.uid,roleId:payload.r,countyId:payload.c,
  sessionId:payload.sid,deviceId:payload.d,sessionEpoch:payload.e||'',createdAt:new Date().toISOString(),lastSeen:new Date().toISOString()};});
assert.equal((await f.call('session/whoami',{token:legacyToken})).status,200,'a matching stored session remains usable');
const base=f.state().rev, opId=`op-${base}-0-0123456789abcdef`;
const patches=[{c:'visits',id:'synthetic-identity-receipt',set:{id:'synthetic-identity-receipt',patientId:'long',notes:'Synthetic identity receipt'}}];
result=await put(token,opId,patches,base);assert.equal(result.status,200,JSON.stringify(result.body));
assert.equal((await receipt(token,opId,patches)).body.matches,true);

// A credential recreated with the same handle and another ID cannot inherit
// either an already-issued signed/stored session or the old account's receipt.
f.change(s=>{s.creds[name].id='synthetic-recreated-id';});
assert.equal((await f.call('session/whoami',{token})).status,401,'an old signed token cannot become the recreated account');
assert.equal((await f.call('session/whoami',{token:legacyToken})).status,401,'an old stored token cannot become the recreated account');
assert.equal((await receipt(token,opId,patches)).status,401);
f.change(s=>{s.creds[name].id='fx-caregiver';});
assert.equal((await logout(token)).status,200);
f.change(s=>{s.creds[name].id='synthetic-recreated-id';});
result=await login(alias);assert.equal(result.status,200,JSON.stringify(result.body));
const recreated=result.body.token;
assert.equal(result.body.principal.userId,'synthetic-recreated-id');
result=await receipt(recreated,opId,patches);assert.equal(result.status,200);assert.equal(result.body.known,false);
result=await put(recreated,opId,patches,f.state().rev);assert.equal(result.status,409);assert.equal(result.body.code,'request_id_conflict');

// Old receipt rows did not record whether `actor` was an ID or a username.
// Even if the untyped string happens to equal a current ID, it is not proof.
const oldOp='synthetic-untyped-receipt-001',digest=crypto.createHash('sha256').update(JSON.stringify(patches)).digest('hex');
f.change(s=>{s.db.stateWriteReceipts.push({id:oldOp,actor:'synthetic-recreated-id',digest,commitRev:s.rev,at:new Date().toISOString(),applied:1,rejected:0});});
result=await receipt(recreated,oldOp,patches);assert.equal(result.status,200);assert.equal(result.body.known,false);
result=await put(recreated,oldOp,patches,f.state().rev);assert.equal(result.status,409,'an untyped historical receipt cannot acknowledge or reapply an operation');
assert.equal(result.body.code,'request_id_conflict');

console.log('Session identity API: aliases, conflicting rows, credential-only accounts, replaced IDs and typed receipt ownership passed.');
