/* Large, explicitly synthetic state in mock KV only. No provider is contacted. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const f=await clinicalFixture(),root='carelink_cloud_v66';
process.env.VERCEL_ENV='production';
// Incompressible synthetic bytes force a 17+ part snapshot while remaining
// below both existing reader limits. It does not include the 4,444 candidate.
const padding=crypto.randomBytes(9*1024*1024).toString('base64');
f.change(s=>{s.db.meta.syntheticLargeShardCheck=padding;});
f.setMaxPrimaryBytes(900*1024);
const cancel=id=>f.call('workspace-flows/cancel',{method:'POST',token:f.tokens['mcm.kisumu'],body:{requestId:id}});
let response=await cancel('synthetic-large-shard-1');assert.equal(response.status,200,JSON.stringify(response.body));
const first=JSON.parse(f.kv.get(root));assert.equal(first.format,'carelink-cloud-gzip-sharded-v1');
assert.ok(first.shardCount>16&&first.shardCount<=64,`expected 17–64 shards, got ${first.shardCount}`);
response=await cancel('synthetic-large-shard-2');assert.equal(response.status,200,JSON.stringify(response.body));
const second=JSON.parse(f.kv.get(root));assert.deepEqual(second.prevShardKeys,first.shardKeys,'the entire previous generation, not only its first 16 parts, is retained');
const previous=zlib.gunzipSync(Buffer.from(second.prevShardKeys.map(k=>f.kv.get(k)).join(''),'base64')).toString('utf8');
assert.equal(crypto.createHash('sha256').update(previous).digest('hex'),first.snapshotDigest,'the retained generation is intact');
assert.equal(JSON.parse(previous).db.meta.syntheticLargeShardCheck,padding);
const {__resetCloudCachesForTests}=await import('../../api/index.js');__resetCloudCachesForTests();
response=await f.call('workspace-flows/receipt?requestId=synthetic-large-shard-1',{token:f.tokens['mcm.kisumu']});
assert.equal(response.status,200);assert.equal(response.body.found,true,'current snapshot remains readable after a fresh load');
delete process.env.VERCEL_ENV;
console.log('Large synthetic snapshot: all previous-generation shards are retained, fingerprinted and readable against mock KV.');
