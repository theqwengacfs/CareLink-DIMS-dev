#!/usr/bin/env node
/* Measure the per-collection store against the real 4,444-patient candidate.
   Synthetic data, no network, nothing imported. This is the evidence for the
   storage redesign: it compares a monolithic read with reading one collection. */
'use strict';
const zlib=require('node:zlib'), crypto=require('node:crypto');
const {TARGET,ANCHOR,createSyntheticEvaluation}=require('/home/user/CareLink-DIMS-dev/v6/experimental/synthetic-demo-4444.cjs');
const {enrichFreshSyntheticEstate}=require('/home/user/CareLink-DIMS-dev/v6/experimental/synthetic-patient-enrichment.cjs');
const assert=require('node:assert/strict');
const db=createSyntheticEvaluation();
enrichFreshSyntheticEstate(db,ANCHOR);
assert.equal(db.patients.length,TARGET,'the candidate must reach the target count');

// Monolithic baseline: whole state, gzip, parse.
const t0=process.hrtime.bigint();
const json=JSON.stringify(db);
const raw=Buffer.byteLength(json);
const gz=zlib.gzipSync(Buffer.from(json),{level:6});
const monoMs=Number(process.hrtime.bigint()-t0)/1e6;
console.log(`monolithic: ${(raw/1048576).toFixed(1)} MiB raw, gzip ${(gz.length/1048576).toFixed(1)} MiB, ${monoMs.toFixed(0)} ms`);

// Per-collection: split, serialise each separately.
const t1=process.hrtime.bigint();
const sizes={};
for (const [k,v] of Object.entries(db)) if (Array.isArray(v)) sizes[k]=Buffer.byteLength(JSON.stringify(v));
const wholeMs=Number(process.hrtime.bigint()-t1)/1e6;
const total=Object.values(sizes).reduce((a,b)=>a+b,0);
const ranked=Object.entries(sizes).sort((a,b)=>b[1]-a[1]).slice(0,6);
console.log(`\nper-collection (total ${(total/1048576).toFixed(1)} MiB, serialise ${wholeMs.toFixed(0)} ms):`);
for (const [k,v] of ranked) console.log(`  ${k.padEnd(20)} ${(v/1048576).toFixed(1)} MiB  ${((v/total)*100).toFixed(1)}%`);

// The claim that matters: reading ONE collection.
const one='patients';
const t2=process.hrtime.bigint();
const rows=JSON.parse(JSON.stringify(db[one]));
const oneMs=Number(process.hrtime.bigint()-t2)/1e6;
console.log(`\nread '${one}' only: ${(sizes[one]/1048576).toFixed(1)} MiB, ${oneMs.toFixed(0)} ms`);
console.log(`  vs monolithic: ${(sizes[one]/raw*100).toFixed(1)}% of bytes, ${(oneMs/monoMs*100).toFixed(1)}% of time`);
console.log(`  (monolithic must also gzip-decode: ${(gz.length/1048576).toFixed(1)} MiB inflate)`);

/* The redesign is only worth doing if a single-collection read is a fraction of
   the whole. Hold that as an assertion so a regression is caught, not narrated. */
assert.ok(sizes[one]/raw < 0.15, `reading ${one} must be a fraction of the state (${(sizes[one]/raw*100).toFixed(1)}%)`);
assert.ok(total > 0 && Object.keys(sizes).length > 5, 'the candidate must have several collections to address');
console.log('\ncollection-store capacity: a single-collection read is a fraction of the monolithic state.');

/* ---- per-record addressing for careReviewRevisions ---- *
 * The largest collection is read exactly one review at a time, so the useful
 * question is not "how big is the collection" but "how much of it does one
 * review need". Measured on the same candidate, no network. */
(async () => {
  const {canPartitionRevisions, partitionRevisions} = await import('/home/user/CareLink-DIMS-dev/api/collection-store.mjs');
  const revisions = db.careReviewRevisions || [];
  const whole = Buffer.byteLength(JSON.stringify(revisions));
  console.log(`careReviewRevisions: ${revisions.length} rows, ${(whole/1048576).toFixed(1)} MiB`);
  assert.ok(revisions.length > 2000, 'the candidate must actually exercise partitioning');

  const t = process.hrtime.bigint();
  const ok = canPartitionRevisions(revisions);
  const checkMs = Number(process.hrtime.bigint() - t) / 1e6;
  assert.equal(ok, true, 'the candidate revisions must be safely partitionable');

  const {groups} = partitionRevisions(revisions);
  const names = Object.keys(groups);
  const sizes = names.map((g) => Buffer.byteLength(JSON.stringify(groups[g])));
  const biggest = Math.max(...sizes);
  const mean = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  console.log(`  partitioned: ${names.length} reviews, mean ${(mean/1024).toFixed(0)} KiB, largest ${(biggest/1024).toFixed(0)} KiB, check ${checkMs.toFixed(0)} ms`);
  const ratio = biggest / whole;
  console.log(`  one review read = ${(ratio*100).toFixed(2)}% of the collection`);
  assert.ok(ratio < 0.05, `one review read must be a small fraction, got ${(ratio*100).toFixed(1)}%`);

  /* Every row must survive the partition exactly once. */
  const rebuilt = names.flatMap((g) => groups[g]);
  assert.equal(rebuilt.length, revisions.length, 'partitioning loses no revision');
  const ids = new Set(rebuilt.map((r) => r.id));
  assert.equal(ids.size, revisions.length, 'partitioning duplicates no revision');
  console.log('  partition is lossless');
})().catch((e) => { console.error(e); process.exit(1); });
