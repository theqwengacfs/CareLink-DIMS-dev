/* No provider access by an ordinary Vercel preview, even if it inherits the
   ordinary store credentials. All data and accounts here are synthetic. */
import assert from 'node:assert/strict';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
const token=f.tokens['caregiver.nairobird'];
const before=JSON.stringify([...f.kv]);
const providerFetch=globalThis.fetch;let calls=0;
globalThis.fetch=async(...args)=>{calls++;return providerFetch(...args);};
try {
 process.env.VERCEL_ENV='preview';
 for(const [route,method,body] of [
  ['health','GET',{}],['kv-diagnostics','GET',{}],['state','GET',{}],
  ['state?since=1','GET',{}],['state/collection?name=patients','GET',{}],
  ['auth/login','POST',{username:'synthetic',password:'synthetic'}],
  ['state','PUT',{patches:[{c:'scheduleDrafts',id:'synthetic-preview',set:{userId:'fx-caregiver'}}]}],
  ['setup','POST',{}],['public/statistics','GET',{}]
 ]) {
  const result=await f.call(route,{method,body,token});
  assert.equal(result.status,503,route);assert.equal(result.body.code,'preview_isolation_required',route);
 }
 assert.equal((await f.call('workspace-flows/team',{token})).status,404);
 assert.equal(calls,0,'preview was rejected before any provider operation');
 assert.equal(JSON.stringify([...f.kv]),before,'the ordinary store is unchanged');
 process.env.VERCEL_ENV='production';
 assert.equal((await f.call('state',{token})).status,200,'production path remains available to the authenticated fixture');
} finally { delete process.env.VERCEL_ENV;globalThis.fetch=providerFetch; }
console.log('Preview isolation: ordinary previews cannot read, diagnose or write the configured store.');
