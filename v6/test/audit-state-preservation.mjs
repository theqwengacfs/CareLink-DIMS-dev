/* Synthetic authenticated fixture: no live account or provider is contacted. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),root='carelink_cloud_v66';
const {__resetCloudCachesForTests:reset}=await import('../../api/index.js');
const original=f.state(),originalRoot=f.kv.get(root);
const admin={username:'chief.admin',password:'Synthetic#Replacement2040!'};
try{
 // Neither an authenticated forced recommission nor an anonymous setup may
 // replace a retained pre-activation or incomplete installation.
 for(const setup of [true,false]){
  f.change(s=>{s.globallyActivated=false;s.db.settings.globallyActivated=false;s.db.meta.globallyActivated=false;s.db.meta.demoDisabled=false;s.setup=setup;
    s.db.meta.syntheticRetained='do not erase';});
  const before=f.kv.get(root);
  for(const token of ['',f.tokens.chief]){
   const r=await f.call('setup',{method:'POST',token,body:{forceRecommission:true,admin,db:{meta:{synthetic:true},audit:[]}}});
   assert.equal(r.status,409);assert.equal(r.body.code,setup?'already_setup':'setup_existing_state');
   assert.equal(f.kv.get(root),before,'existing installation must not be replaced');
  }
  const r=await f.call('setup/reset-first-run',{method:'POST',body:{confirm:'RESET-FIRST-RUN'}});
  assert.equal(r.status,409);assert.equal(r.body.code,'setup_reset_paused');assert.equal(f.kv.get(root),before);
 }
 // An empty installation remains commissionable. Failed anonymous logins do
 // not create a misleading root, and a concurrent creation wins the CAS.
 f.kv.delete(root);reset();
 const login=await f.call('auth/login',{method:'POST',body:{username:'synthetic-wrong',password:'wrong'}});
 assert.equal(login.status,401);assert.equal(f.kv.has(root),false);
 const competing=JSON.stringify(original);
 f.onCommit(()=>{f.kv.set(root,competing);});
 const race=await f.call('setup',{method:'POST',body:{admin,db:{meta:{synthetic:true},users:[],audit:[]}}});
 assert.equal(race.status,409);assert.equal(f.kv.get(root),competing,'a concurrently created installation must win');
 f.kv.delete(root);reset();
 const fresh=await f.call('setup',{method:'POST',body:{admin,db:{meta:{synthetic:true},users:[],audit:[]}}});
 assert.equal(fresh.status,200);assert.equal(f.state().setup,true);
 // A malformed explicit audit value must not be silently normalized to an
 // empty history. Verify actual plain, compressed and intact sharded loads.
 for(const field of ['audit','db.audit'])for(const bad of [null,{},'synthetic-invalid'])for(const format of ['plain','gzip','sharded']){
  const damaged=structuredClone(original);if(field==='audit')damaged.audit=bad;else damaged.db.audit=bad;
  const raw=JSON.stringify(damaged),part=zlib.gzipSync(Buffer.from(raw)).toString('base64');let stored;
  if(format==='plain')stored=raw;
  else if(format==='gzip')stored=JSON.stringify({format:'carelink-cloud-gzip-v1',rev:damaged.rev,saved:damaged.saved,data:part});
  else{
   const key='synthetic-audit-shard';f.kv.set(key,part);
   stored=JSON.stringify({format:'carelink-cloud-gzip-sharded-v1',rev:damaged.rev,saved:damaged.saved,shardCount:1,
    shardKeys:[key],shardDigests:[crypto.createHash('sha256').update(part).digest('hex')],head:{rev:damaged.rev}});
  }
  f.kv.set(root,stored);reset();
  for(const [route,opts] of [
   ['state',{token:f.tokens.chief}],
   ['care/command',{method:'POST',token:f.tokens.chief,body:{command:'create_review',payload:{patientId:'short'},requestId:'synthetic-audit-invalid'}}],
   ['setup',{method:'POST',body:{admin}}]
  ]){
   const r=await f.call(route,opts);assert.equal(r.status,503,`${field} ${format} ${route}`);assert.equal(r.body.code,'kv_audit_invalid');
   assert.equal(f.kv.get(root),stored,'a refused load must preserve the exact root');
  }
  const r=await f.call('setup/reset-first-run',{method:'POST',body:{confirm:'RESET-FIRST-RUN'}});
  assert.equal(r.status,409);assert.equal(f.kv.get(root),stored);
  if(format==='sharded')assert.equal(f.kv.get('synthetic-audit-shard'),part,'the original shard must be retained');
 }
 // Older snapshots with absent optional audit fields remain readable; this
 // compatibility case is distinct from an explicitly malformed field.
 const legacy=structuredClone(original);delete legacy.audit;delete legacy.db.audit;
 f.kv.set(root,JSON.stringify(legacy));reset();
 assert.equal((await f.call('state',{token:f.tokens.chief})).status,200);
}finally{f.kv.set(root,originalRoot);reset();}
console.log('Audit loading and setup containment: malformed plain/compressed/sharded values and existing installations preserved; absent legacy fields remain readable.');
