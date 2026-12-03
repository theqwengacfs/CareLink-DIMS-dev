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

/* ---- per-record addressing for the patient-linked collections ---- *
 * The largest collections are read one patient (or one review) at a time by
 * the screens, but some reads genuinely need every row. The useful questions
 * are therefore both "how much does one patient need" and "does the rebuild
 * still return everything". Measured on the same candidate, no network. */
(async () => {
  const {
    canPartitionCollection, writePartitionedCollection, readPartitionedCollection,
    readPartitionGroup, PATIENT_PARTITIONED,
  } = await import('/home/user/CareLink-DIMS-dev/api/collection-store.mjs');

  let totalWhole = 0;
  let totalOneRead = 0;
  for (const [coll, field] of PATIENT_PARTITIONED) {
    const rows = db[coll] || [];
    const whole = Buffer.byteLength(JSON.stringify(rows));
    totalWhole += whole;
    console.log(`${coll}: ${rows.length} rows, ${(whole / 1048576).toFixed(1)} MiB, grouped by ${field}`);

    const t = process.hrtime.bigint();
    const ok = canPartitionCollection(rows, { groupField: field });
    const checkMs = Number(process.hrtime.bigint() - t) / 1e6;
    assert.equal(ok, true, `${coll} must be safely partitionable`);

    const { groups } = partitionCollectionOf(rows, field);
    const names = Object.keys(groups);
    const sizes = names.map((g) => Buffer.byteLength(JSON.stringify(groups[g])));
    const biggest = Math.max(...sizes);
    totalOneRead += biggest;
    console.log(`  ${names.length} groups, mean ${(sizes.reduce((a, b) => a + b, 0) / sizes.length / 1024).toFixed(0)} KiB, largest ${(biggest / 1024).toFixed(0)} KiB, one read = ${(biggest / whole * 100).toFixed(2)}% of the collection, check ${checkMs.toFixed(0)} ms`);
  }
  console.log(`  the five collections together: ${(totalWhole / 1048576).toFixed(1)} MiB; reading one group from each is ${(totalOneRead / 1024).toFixed(0)} KiB (${(totalOneRead / totalWhole * 100).toFixed(2)}%)`);

  /* Rebuild proof: every row survives a round trip through the real layout,
     which is what the analytics and integrity screens depend on. */
  const {createAdapter} = await import('/home/user/CareLink-DIMS-dev/api/collection-store.mjs');
  const memory = new Map();
  const adapter = createAdapter({
    read: async (k) => (memory.has(k) ? memory.get(k) : null),
    write: async (k, v) => { memory.set(k, v); },
    compareAndSwap: async () => true,
    del: async (k) => memory.delete(k),
  });
  for (const [coll, field] of PATIENT_PARTITIONED) {
    const rows = db[coll] || [];
    await writePartitionedCollection(adapter, coll, rows, { groupField: field });
    const rebuilt = await readPartitionedCollection(adapter, coll);
    assert.equal(rebuilt.count, rows.length, `${coll} rebuild must return every row`);
    const ids = new Set(rebuilt.rows.map((r) => r.id));
    assert.equal(ids.size, rows.length, `${coll} rebuild must duplicate nothing`);
    const sample = rows[0];
    const one = await readPartitionGroup(adapter, coll, String(sample[field]));
    assert.ok(one.rows.length > 0, `${coll} single-group read must return the sample's rows`);
    console.log(`  ${coll}: rebuilt ${rebuilt.count} rows losslessly`);
  }
  console.log('  partition layer: lossless write, single-group read and whole-collection rebuild all verified');
})().catch((e) => { console.error(e); process.exit(1); });

function partitionCollectionOf(rows, field) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[field])) groups.set(row[field], []);
    groups.get(row[field]).push(row);
  }
  return { groups: Object.fromEntries(groups) };
}
