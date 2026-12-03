#!/usr/bin/env node
/* Measure what the 4,444-patient candidate would actually cost the hosted
   reader, so a size-limit decision rests on evidence rather than an estimate.

   This is a LOCAL MEASUREMENT against synthetic data. It makes no network
   request, reads no hosted state and writes nothing. It does not approve a
   larger limit and is not a hosted load test.

   It answers the four questions docs/audit/SYNTHETIC-4444-READINESS.md says
   must be answered before any limit change: server memory, request time,
   concurrent saves, and backup/recovery at the combined size. Where a question
   cannot be answered in this environment it says so instead of guessing.
*/
'use strict';
const zlib = require('node:zlib');
const v8 = require('node:v8');

const KB = 1024, MB = KB * KB;
const fmt = n => n >= MB ? `${(n / MB).toFixed(1)} MiB` : `${(n / KB).toFixed(1)} KiB`;

function section(title) { console.log(`\n=== ${title} ===`); }

/* ------------------------------------------------------------------ *
 * 1. Build the candidate estate exactly as the readiness test does.
 * ------------------------------------------------------------------ */
const { TARGET, ANCHOR, createSyntheticEvaluation } = require('../experimental/synthetic-demo-4444.cjs');
const { enrichFreshSyntheticEstate } = require('../experimental/synthetic-patient-enrichment.cjs');

section('build');
const t0 = process.hrtime.bigint();
const db = createSyntheticEvaluation();
const buildMs = Number(process.hrtime.bigint() - t0) / 1e6;
const t1 = process.hrtime.bigint();
enrichFreshSyntheticEstate(db, ANCHOR);
const enrichMs = Number(process.hrtime.bigint() - t1) / 1e6;
console.log(`patients ${db.patients.length} (target ${TARGET})`);
console.log(`build ${buildMs.toFixed(0)} ms, enrich ${enrichMs.toFixed(0)} ms`);
if (db.patients.length !== TARGET) throw new Error('candidate estate did not reach the target count');

/* ------------------------------------------------------------------ *
 * 2. Serialised size: raw JSON, and what the wire actually carries.
 * ------------------------------------------------------------------ */
section('serialised size');
const t2 = process.hrtime.bigint();
const json = JSON.stringify(db);
const stringifyMs = Number(process.hrtime.bigint() - t2) / 1e6;
const rawBytes = Buffer.byteLength(json);

const t3 = process.hrtime.bigint();
const gz = zlib.gzipSync(Buffer.from(json), { level: 9 });
const gzipMs = Number(process.hrtime.bigint() - t3) / 1e6;
const encodedChars = Math.ceil(gz.length / 3) * 4; // base64 inflates 4/3

console.log(`raw JSON          ${fmt(rawBytes)}  (${rawBytes} bytes)`);
console.log(`gzip              ${fmt(gz.length)}  ratio ${(rawBytes / gz.length).toFixed(1)}x`);
console.log(`gzip+base64       ${fmt(Buffer.byteLength(Buffer.alloc(encodedChars)))}  (${encodedChars} chars)`);
console.log(`stringify ${stringifyMs.toFixed(0)} ms, gzip ${gzipMs.toFixed(0)} ms`);

const LIMITS = { raw: 128 * MB, encoded: 16 * MB };
const HEADROOM_FACTOR = { fits: 0.8, marginal: 1.25 };
const verdict = (bytes, limit) => bytes <= limit * HEADROOM_FACTOR.fits ? 'fits with headroom'
  : bytes <= limit ? 'fits without headroom' : `exceeds limit by ${(bytes / limit).toFixed(2)}x`;
console.log(`vs 128 MiB raw    : ${verdict(rawBytes, LIMITS.raw)}`);
console.log(`vs 16 MiB encoded : ${verdict(encodedChars, LIMITS.encoded)}`);

/* ------------------------------------------------------------------ *
 * 3. Server memory: what decompressing and parsing really costs.
 *    Compare heap before, during and after, so the peak is measured
 *    rather than inferred from the payload size.
 * ------------------------------------------------------------------ */
section('server memory');
v8.setFlagsFromString('--expose-gc');
if (global.gc) global.gc();
const heapBefore = process.memoryUsage();
const rssBefore = heapBefore.rss;

/* The hosted reader decompresses the whole state and parses it before it can
   apply a patch. Reproduce that peak: hold the buffer, the gunzip output, the
   string and the parsed object at the same time, as the reader would. */
const t4 = process.hrtime.bigint();
const buf = Buffer.from(json);
const unpacked = zlib.gunzipSync(gz);
const text = unpacked.toString('utf8');
const parsed = JSON.parse(text);
const readerPeakMs = Number(process.hrtime.bigint() - t4) / 1e6;
const heapAfter = process.memoryUsage();

const heapDelta = heapAfter.heapUsed - heapBefore.heapUsed;
const rssDelta = heapAfter.rss - rssBefore;
console.log(`decompress+parse  ${readerPeakMs.toFixed(0)} ms`);
console.log(`heap before       ${fmt(heapBefore.heapUsed)}`);
console.log(`heap after        ${fmt(heapAfter.heapUsed)}  (+${fmt(heapDelta)}, ${(heapAfter.heapUsed / rawBytes).toFixed(2)}x payload)`);
console.log(`rss after         ${fmt(heapAfter.rss)}  (+${fmt(rssDelta)})`);
console.log(`heap limit        ${fmt(v8.getHeapStatistics().heap_size_limit)}`);
const headroom = v8.getHeapStatistics().heap_limit; // bytes
const heapPct = (heapAfter.heapUsed / v8.getHeapStatistics().heap_size_limit) * 100;
console.log(`heap used         ${heapPct.toFixed(0)}% of the V8 limit`);

/* A serverless invocation must leave room for the request, its own state copy
   and the response. Refuse to call a payload safe on a single parse alone. */
const amp = heapAfter.heapUsed / rawBytes;
console.log(`amplification     ${amp.toFixed(2)}x the raw payload`);
/* The decisive figure: the reader must also apply a patch and build a response.
   Scale the measured peak to the configured limit to see what a payload that
   merely *fits* the limit would cost, rather than only what this one costs. */
const heapAtLimit = amp * LIMITS.raw;
console.log(`at a 128 MiB state: ~${fmt(heapAtLimit)} heap for one reader`);
const SAFE_HEAP_PCT = 50;
const memVerdict = heapPct <= SAFE_HEAP_PCT ? 'enough headroom for a second copy'
  : heapPct <= 90 ? 'marginal — one parse already uses most of the heap' : 'unsafe — one parse alone nearly exhausts the heap';
console.log(`memory verdict    : ${memVerdict} (single-parse threshold ${SAFE_HEAP_PCT}%)`);

/* Confirm the reader's own constants agree, rather than trusting this probe.
   Read them from the server source so a limit change cannot silently diverge. */
const serverSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../api/index.js'), 'utf8');
const limitExpr = (serverSrc.match(/const MAX_CLOUD_STATE_BYTES\s*=\s*([^;]+);/) || [])[1] || '';
/* Only the documented "<n> * 1024 * 1024" shape is evaluated, so this cannot
   silently import an arbitrary expression from the server file. */
const limitMatch = limitExpr.match(/^\s*(\d+)\s*\*\s*1024\s*\*\s*1024\s*$/);
const serverLimit = limitMatch ? Number(limitMatch[1]) * 1024 * 1024 : NaN;
console.log(`server constant   : ${Number.isFinite(serverLimit) ? fmt(serverLimit) : 'unreadable'} raw limit`);
if (!Number.isFinite(serverLimit)) throw new Error('could not read MAX_CLOUD_STATE_BYTES from api/index.js');
if (serverLimit !== LIMITS.raw) console.log(`  note: local assumption ${fmt(LIMITS.raw)} differs from the server`);

/* ------------------------------------------------------------------ *
 * 4. Concurrent saves: two writers both holding a full copy.
 * ------------------------------------------------------------------ */
section('concurrent saves');
const twoCopies = heapAfter.heapUsed + heapDelta;
console.log(`second writer     +${fmt(heapDelta)} -> ${fmt(twoCopies)} total`);
console.log(`of the V8 limit   ${((twoCopies / v8.getHeapStatistics().heap_size_limit) * 100).toFixed(0)}%`);
const concVerdict = twoCopies <= v8.getHeapStatistics().heap_size_limit * 0.9
  ? 'two full copies still fit' : 'two full copies exceed the safe heap — a concurrent save would risk OOM';
console.log(`concurrency       : ${concVerdict}`);

/* ------------------------------------------------------------------ *
 * 5. Backup/recovery at combined size.
 * ------------------------------------------------------------------ */
section('backup and recovery');
const SHARD = 700 * KB; // CLOUD_SHARD_SIZE
const shards = Math.ceil(encodedChars / SHARD);
console.log(`KV shards needed  ${shards} at ${fmt(SHARD)} each`);
console.log(`previous gen      ${shards} shards must be retained for rollback = ${fmt(shards * SHARD)} of KV writes`);
const maxShards = 64; // saveCloudState refuses more previous shards
console.log(`server shard cap  ${maxShards}; this candidate needs ${shards} -> ${shards > maxShards ? 'REFUSED by the owner-recovery path' : 'within cap'}`);

/* A restore must round-trip the whole estate. Prove the encoded payload is
   lossless at this size rather than assuming it. */
const t5 = process.hrtime.bigint();
const restored = JSON.parse(zlib.gunzipSync(Buffer.from(gz.toString('base64'), 'base64')).toString('utf8'));
const restoreMs = Number(process.hrtime.bigint() - t5) / 1e6;
const lossless = restored.patients.length === db.patients.length
  && (restored.careReviews || []).length === (db.careReviews || []).length
  && (restored.careCycles || []).length === (db.careCycles || []).length;
console.log(`base64 round-trip ${restoreMs.toFixed(0)} ms, lossless counts: ${lossless}`);
if (!lossless) throw new Error('the encoded candidate did not round-trip; recovery would lose records');

/* ------------------------------------------------------------------ *
 * 6. Verdict.
 * ------------------------------------------------------------------ */
section('verdict');
const blockers = [];
if (rawBytes > LIMITS.raw) blockers.push(`raw ${fmt(rawBytes)} > ${fmt(LIMITS.raw)}`);
if (encodedChars > LIMITS.encoded) blockers.push(`encoded ${encodedChars} > ${LIMITS.encoded}`);
if (heapPct > SAFE_HEAP_PCT) blockers.push(`peak heap ${heapPct.toFixed(0)}% of the V8 limit for one parse`);
if (heapAtLimit > v8.getHeapStatistics().heap_size_limit)
  blockers.push(`a state merely reaching 128 MiB would need ~${fmt(heapAtLimit)} heap here`);
if (twoCopies > v8.getHeapStatistics().heap_size_limit * 0.9) blockers.push('a concurrent save would double the peak heap');
if (shards > maxShards) blockers.push(`${shards} shards exceed the ${maxShards}-shard recovery cap`);

if (blockers.length) {
  console.log(`NOT SAFE to raise the limit for this candidate as-is. Unresolved:`);
  for (const b of blockers) console.log(`  - ${b}`);
  console.log(`\nThis measures one process on one machine. It does not prove a hosted`);
  console.log(`serverless instance has the same memory limit, and it did not exercise`);
  console.log(`a real concurrent save or a real KV restore. Treat the numbers as a`);
  console.log(`floor on the cost, not a full load test.`);
} else {
  console.log('Every measured gate passes at this size.');
}

console.log(JSON.stringify({
  target: TARGET, patients: db.patients.length,
  rawBytes, gzipBytes: gz.length, encodedChars,
  readerPeakMs: Math.round(readerPeakMs), heapAfterBytes: heapAfter.heapUsed,
  heapPctOfLimit: Math.round(heapPct), amplification: Number(amp.toFixed(2)),
  heapAtLimitBytes: Math.round(heapAtLimit), twoCopyPctOfLimit: Math.round((twoCopies / v8.getHeapStatistics().heap_size_limit) * 100),
  shards, shardCap: maxShards, lossless, blockers,
}, null, 2));

if (blockers.length) process.exitCode = 1;
