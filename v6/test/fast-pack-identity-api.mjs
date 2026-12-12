/* Synthetic same-revision fast-pack cache isolation for recreated principals. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const f=await clinicalFixture(),name='caregiver.nairobird',token=f.tokens[name];
const unpack=async t=>{
  const first=await f.call('state?fast=1',{token:t});assert.equal(first.status,200,JSON.stringify(first.body));
  let parts=first.body.part0;
  for(let i=1;i<first.body.totalParts;i++){
    const next=await f.call(`state?fast=1&targetRev=${first.body.rev}&part=${i}`,{token:t});
    assert.equal(next.status,200);parts+=next.body.data;
  }
  return JSON.parse(zlib.gunzipSync(Buffer.from(parts,'base64')));
};
const before=await unpack(token);
assert.equal(before.db.users.find(u=>u.username===name).id,'fx-caregiver');
const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()),s=f.state();
const newId='synthetic-recreated-account';
s.creds[name].id=newId;s.db.users.find(u=>u.username===name).id=newId;
s.sessions['synthetic-recreated-token']={username:name,userId:newId,roleId:'caregiver',sessionId:claims.sid,
  deviceId:claims.d,sessionEpoch:claims.e||'',createdAt:new Date().toISOString(),lastSeen:new Date().toISOString()};
// Deliberately keep revision, saved time, username, epoch, scope, patient list
// and restrictions identical. The root changes without clearing the pack ring.
f.kv.set('carelink_cloud_v66',JSON.stringify(s));
const after=await unpack('synthetic-recreated-token');
assert.equal(after.rev,before.rev,'fixture exercises a reused revision');
assert.equal(after.db.users.find(u=>u.username===name).id,newId,'a new account ID cannot receive the earlier principal’s cached snapshot');
console.log('Fast-pack identity API: a recreated same-name account cannot reuse a cached snapshot at the same revision.');
