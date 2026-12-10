/* Actual API handler against in-memory KV only. No real store is contacted. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture();
const {__resetCloudCachesForTests:reset}=await import('../../api/index.js');
const root='carelink_cloud_v66',original=f.state();
async function check(padding,label){
 const oversized={...original,db:{...original.db,syntheticPadding:padding}};
 f.kv.set(root,JSON.stringify(oversized));reset();
 const before=f.kv.get(root),keys=new Set(f.kv.keys());
 const result=await f.command('caregiver.nairobird','create_review',{patientId:'short',evaluatedAt:new Date().toISOString(),fields:f.fields},'capacity-'+label);
 assert.equal(result.status,503,JSON.stringify(result.body));
 assert.equal(result.body.code,'kv_payload_too_large');
 assert.equal(f.kv.get(root),before,`${label} must not replace the primary or existing accounts`);
 assert.deepEqual(new Set(f.kv.keys()),keys,`${label} must not write orphan shards`);
}
await check('x'.repeat(128*1024*1024),'raw');
await check(crypto.randomBytes(13*1024*1024).toString('base64'),'compressed');
console.log('Cloud storage capacity: oversized raw and compressed snapshots are refused before any root or shard write.');
