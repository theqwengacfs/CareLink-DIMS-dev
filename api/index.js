/* ============================================================
   CareLink C-DIMS v6.4 — Unified Online Site Database, First-Run
   Commissioning Vault & Shared Online Intelligence Engine
   ------------------------------------------------------------
   Vercel / Cloud Serverless Handler (/api/*)
   - Hosts ONE shared online database for all users & accounts.
   - Stores passwords ONLY as PBKDF2-HMAC-SHA256 salted hashes;
     browser clients never receive password hashes from the cloud.
   - Enforces First-Run Chief System Administrator setup, unique
     strong SMS credential generation, first-login privacy password
     replacement, Chief System Admin silent override audit logging,
     and Shared Online Intelligence across all accounts.
   ============================================================ */

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { AsyncLocalStorage } from 'node:async_hooks';
import officialStructure from './official-structure.mjs';
import {executiveMember,BOARD_ROLES,boardSnapshot} from './coordination-policy.mjs';
import {readWorkspaceFlows,searchWorkspacePatients,searchSupplyPatients,searchWorkflowPeople,workspaceFlowCommand,workspaceFlowReceipt,workspaceFlowRecentReceipts,cancelWorkspaceFlow} from './workspace-flows.mjs';
import { generateReferenceManifest } from './synthetic-reference.mjs';
import careRules from '../v6/src/care_rules.js';
import careWorkflow from '../v6/src/care_workflow.js';
import devotionRules from '../v6/src/devotion_rules.js';
import {readEquipmentLoans,equipmentLoanCommand,isEquipmentStaff} from './equipment-loans.mjs';
import {createSoapNote} from './clinical-soap.mjs';
import {correctSoapNote,soapCorrectionDigest} from './clinical-soap-correction.mjs';
import {clinicalSourceReview} from './clinical-source-review.mjs';
import {validSourceFlags,projectSourceFlags,prepareSourceFlag} from './clinical-source-flags.mjs';
import {patchResultComparator} from './sync-processing.mjs';
import {prepareSyncWriteReceipt,lookupSyncWriteReceipt,cancelSyncWriteReceipt} from './sync-write-receipts.mjs';
import {runTrialReceipt} from './sync-receipt-trial.mjs';
import {runTrialBatch,runDeviceTrialBatch} from './sync-batch-trial.mjs';

/* The interactive evaluation deployment must be explicitly configured and
   backed by its own KV database. Its namespace must never address live keys. */
const TRIAL_MODE = process.env.CARELINK_TRIAL_MODE === 'isolated-v1';
const LIVE_CLOUD_KEY = 'carelink_cloud_v66';
const CLOUD_KEY = TRIAL_MODE ? 'carelink_trial_cloud_v1' : LIVE_CLOUD_KEY;
/* Every request remembers the exact primary snapshot it read. Atomic compare-
   and-swap prevents a long-running/stale request from replacing newer accounts
   or records, including saves that do not increment the public revision. */
const requestSnapshot = new AsyncLocalStorage();
const PRIMARY_READ_LUA = "return redis.call('GET', KEYS[1])";
/* Redis hashes the exact current value on its writable primary. An unchanged
   response omits the payload, NOT the online check. No public revision, TTL or
   locally cached authorization can stand in for this digest verification. The
   protocol uses Redis arrays/strings (not cjson re-encoding of stored data). */
const PRIMARY_SNAPSHOT_LUA = "-- carelink-primary-snapshot-v1\nlocal current=redis.call('GET',KEYS[1]); if not current then return {'missing',false} end; local digest=redis.sha1hex(current); if digest==ARGV[1] then return {digest,false} end; return {digest,current}";
let _primarySnapshotCache = null; /* one immutable raw root, verified afresh on every use */
const CLOUD_CAS_LUA = "local current=redis.call('GET',KEYS[1]); local digest=current and redis.sha1hex(current) or 'missing'; if digest~=ARGV[1] then if current==ARGV[2] then return 2 else return 0 end end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
function snapshotDigest(value) {
  return value == null ? 'missing' : crypto.createHash('sha1').update(String(value)).digest('hex');
}
async function commitCloudSnapshot(value, { timeoutMs = 10000 } = {}) {
  const ctx = requestSnapshot.getStore();
  if (!ctx || !ctx.snapshotKnown) throw new CloudStorageError('kv_snapshot_missing', 'The online snapshot could not be verified; no change was saved.');
  const result = await runKvCommand(['EVAL', CLOUD_CAS_LUA, '1', CLOUD_KEY, ctx.snapshot, String(value)], timeoutMs);
  if (![1, 2].includes(Number(result))) {
    const err = new CloudStorageError('state_conflict', 'The online database changed while this request was running. Refresh and retry; no change was saved.');
    err.statusCode = 409;
    throw err;
  }
  ctx.snapshot = snapshotDigest(value);
  invalidateManifestCache();
}

const PBKDF2_ROUNDS = 160000;
/* Fifteen minutes of real inactivity ends a session. The screen used to end at
   900 seconds while the server kept accepting the token for 1800, so a tab left
   open looked signed in long after the person had walked away. Both ends now use
   the same number, and the client reconciles against the server on the next beat
   so a client whose screen timed out cannot keep spending the old token. */
const IDLE_SECONDS = 900;

/* Vercel instances are disposable and may serve different requests on every
   invocation.  KV is therefore not an optional cache: it is the only online
   system of record.  In particular, never fall back to process memory or the
   ephemeral filesystem when KV is missing or unavailable. */
class CloudStorageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CloudStorageError';
    this.code = code;
    this.statusCode = 503;
  }
}

class MasterPackageError extends Error {
  constructor(message, code = 'invalid_master_package') {
    super(message);
    this.name = 'MasterPackageError';
    this.code = code;
    this.statusCode = 400;
  }
}

function nowISO() {
  return new Date().toISOString();
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const digest = crypto.pbkdf2Sync(String(password), Buffer.from(salt, 'hex'), PBKDF2_ROUNDS, 32, 'sha256').toString('hex');
  return { salt, digest };
}

function verifyPassword(password, saltHex, expectedHex) {
  if (!saltHex || !expectedHex) return false;
  try {
    const actual = crypto.pbkdf2Sync(String(password), Buffer.from(saltHex, 'hex'), PBKDF2_ROUNDS, 32, 'sha256');
    const exp = Buffer.from(expectedHex, 'hex');
    return actual.length === exp.length && crypto.timingSafeEqual(actual, exp);
  } catch {
    return false;
  }
}

async function verifyLoginPassword(password, saltHex, expectedHex) {
  if(!saltHex || !expectedHex) return false;
  try {
    const actual = await new Promise((resolve,reject)=>crypto.pbkdf2(String(password),Buffer.from(saltHex,'hex'),PBKDF2_ROUNDS,32,'sha256',(error,key)=>error?reject(error):resolve(key)));
    const expected = Buffer.from(expectedHex,'hex');
    return actual.length===expected.length && crypto.timingSafeEqual(actual,expected);
  } catch { return false; }
}

function generateStrongPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const syms = '!@#$%&*+?';
  const all = upper + lower + digits + syms;
  const pick = (pool) => pool[crypto.randomInt(0, pool.length)];
  const chars = [
    pick(upper), pick(upper),
    pick(lower), pick(lower), pick(lower),
    pick(digits), pick(digits), pick(digits),
    pick(syms), pick(syms),
  ];
  while (chars.length < 14) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function validatePrivacyPassword(pw, username = '', previousPw = '') {
  const s = String(pw || '');
  if (s.length < 12) return 'Password must be at least 12 characters long under CareLink data-protection policy.';
  if (!/[A-Z]/.test(s)) return 'Include at least one uppercase letter (A–Z).';
  if (!/[a-z]/.test(s)) return 'Include at least one lowercase letter (a–z).';
  if (!/[0-9]/.test(s)) return 'Include at least one digit (0–9).';
  if (!/[^A-Za-z0-9]/.test(s)) return 'Include at least one special character (e.g. ! @ # $ % & *).';
  const low = s.toLowerCase();
  if (username && low.includes(String(username).toLowerCase())) return 'Password must not contain your username.';
  if (/(lomamo|carelink|password|123456|qwerty)/i.test(s)) return 'Choose a private password that does not contain organisation or common words.';
  if (previousPw && s === previousPw) return 'Your new private password must be different from the temporary SMS password.';
  return null;
}

function cleanKvUrl(raw) {
  let s = String(raw || '').trim().replace(/^["']+|["']+$/g, '').trim();
  if (!s) return '';
  if (/^[a-z0-9.-]+\.upstash\.io(?::\d+)?(\/.*)?$/i.test(s)) s = `https://${s}`;
  return s.replace(/\/+$/, '');
}

function cleanKvToken(raw) {
  return String(raw || '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .trim();
}

let _pinnedKvIndex = 0;

function kvCandidates({ allowReadOnlyFallback = false } = {}) {
  /* Trial has no fallback to a production KV variable or replica token. */
  if (TRIAL_MODE) {
    const url = cleanKvUrl(process.env.CARELINK_TRIAL_KV_REST_API_URL);
    const token = cleanKvToken(process.env.CARELINK_TRIAL_KV_REST_API_TOKEN);
    return url && token ? [{url, token, readOnly:false}] : [];
  }
  const pairs = [
    [process.env.CARELINK_KV_REST_API_URL, process.env.CARELINK_KV_REST_API_TOKEN],
    [process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN],
    [process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN],
    [process.env.STORAGE_REST_API_URL, process.env.STORAGE_REST_API_TOKEN],
  ];
  const out = [];
  const seen = new Set();
  const add = (u, t, readOnly = false) => {
    const url = cleanKvUrl(u);
    const token = cleanKvToken(t);
    if (!url || !token) return;
    const id = `${url}|${token}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ url, token, readOnly });
  };
  for (const [u, t] of pairs) add(u, t, false);
  /* Fallback cross-pairing only when env vars used mixed prefixes (e.g. KV_REST_API_URL + UPSTASH_REDIS_REST_TOKEN) */
  if (!out.length) {
    const anyUrl = process.env.CARELINK_KV_REST_API_URL || process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || process.env.STORAGE_REST_API_URL || '';
    const anyTok = process.env.CARELINK_KV_REST_API_TOKEN || process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || process.env.STORAGE_REST_API_TOKEN || '';
    add(anyUrl, anyTok, false);
  }
  if (allowReadOnlyFallback) {
    add(process.env.KV_REST_API_URL, process.env.KV_REST_API_READ_ONLY_TOKEN, true);
    add(process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_READ_ONLY_TOKEN, true);
  }
  if (out.length > 1 && _pinnedKvIndex > 0 && _pinnedKvIndex < out.length) {
    const pinned = out[_pinnedKvIndex];
    return [pinned, ...out.filter((_, idx) => idx !== _pinnedKvIndex)];
  }
  return out;
}

function kvConfig() {
  const list = kvCandidates();
  return list.length ? list[0] : null;
}

function redisTcpCandidates() {
  if (TRIAL_MODE) return [];
  const raws = [
    process.env.CARELINK_REDIS_URL,
    process.env.KV_URL,
    process.env.REDIS_URL,
    process.env.UPSTASH_REDIS_URL,
    process.env.STORAGE_URL,
  ];
  const out = [];
  const seen = new Set();
  for (const r of raws) {
    const clean = String(r || '').trim().replace(/^["']+|["']+$/g, '').trim();
    if (!/^rediss?:\/\//i.test(clean)) continue;
    try {
      const u = new URL(clean);
      const id = `${u.protocol}//${u.username}:${u.password}@${u.host}${u.pathname}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const dbMatch = /^\/(\d+)$/.exec(u.pathname || '');
      out.push({
        protocol: u.protocol.toLowerCase(),
        host: u.hostname,
        port: Number(u.port) || 6379,
        username: u.username ? decodeURIComponent(u.username) : '',
        password: u.password ? decodeURIComponent(u.password) : '',
        db: dbMatch ? Number(dbMatch[1]) : 0,
      });
    } catch { /* ignore malformed URL */ }
  }
  return out;
}

/* A request that has selected a backing store must never read its snapshot
   from one database and commit it to a different failover database. */
function restStorageId(kv) { return `rest:${kv.url}|${kv.token}`; }
function tcpStorageId(kv) { return `tcp:${kv.protocol}|${kv.host}|${kv.port}|${kv.username}|${kv.password}|${kv.db}`; }
function boundRestCandidates(options = {}) {
  const selected = requestSnapshot.getStore()?.storageId;
  return kvCandidates(options).filter(kv => !selected || restStorageId(kv) === selected);
}
function boundTcpCandidates() {
  const selected = requestSnapshot.getStore()?.storageId;
  return redisTcpCandidates().filter(kv => !selected || tcpStorageId(kv) === selected);
}
function bindRequestStore(id) {
  const ctx = requestSnapshot.getStore();
  if (ctx && !ctx.storageId) ctx.storageId = id;
}

function encodeRespCommand(args) {
  const chunks = [Buffer.from(`*${args.length}\r\n`, 'utf8')];
  for (const arg of args) {
    const b = Buffer.isBuffer(arg) ? arg : Buffer.from(String(arg), 'utf8');
    chunks.push(Buffer.from(`$${b.length}\r\n`, 'utf8'), b, Buffer.from('\r\n', 'utf8'));
  }
  return Buffer.concat(chunks);
}

function parseNextRespReply(buf, offset = 0, depth = 0) {
  if (depth > 8) return { ok:false, error:'Redis response nesting is too deep', next:offset };
  const crlf = buf.indexOf('\r\n', offset);
  if (crlf === -1) return null;
  const prefix = buf[offset];
  const head = buf.subarray(offset + 1, crlf).toString('utf8');
  if (prefix === 43) return { ok: true, value: head, next: crlf + 2 }; // '+'
  if (prefix === 45) return { ok: false, error: head, next: crlf + 2 }; // '-'
  if (prefix === 58) return { ok: true, value: Number(head), next: crlf + 2 }; // ':'
  if (prefix === 36) { // '$'
    const byteLen = Number(head);
    if (byteLen === -1) return { ok: true, value: null, next: crlf + 2 };
    const end = crlf + 2 + byteLen;
    if (buf.length < end + 2) return null;
    const strVal = buf.subarray(crlf + 2, end).toString('utf8');
    return { ok: true, value: strVal, next: end + 2 };
  }
  if (prefix === 42) { // '*' — conditional primary reads return [digest, payload-or-null]
    const count = Number(head);
    if (count === -1) return { ok:true, value:null, next:crlf+2 };
    if (!Number.isSafeInteger(count) || count < 0 || count > 1024) return { ok:false, error:'Invalid Redis array response', next:crlf+2 };
    const values = []; let next = crlf + 2;
    for (let i = 0; i < count; i++) {
      const part = parseNextRespReply(buf, next, depth + 1);
      if (!part || !part.ok) return part;
      values.push(part.value); next = part.next;
    }
    return { ok:true, value:values, next };
  }
  return { ok: false, error: `Unexpected RESP prefix ${String.fromCharCode(prefix)}`, next: crlf + 2 };
}

function execRedisTcpCommand(cfg, cmdArgs, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const pipeline = [];
    if (cfg.password) {
      pipeline.push(cfg.username ? ['AUTH', cfg.username, cfg.password] : ['AUTH', cfg.password]);
    }
    if (cfg.db > 0) pipeline.push(['SELECT', String(cfg.db)]);
    pipeline.push(cmdArgs);
    const expectedReplies = pipeline.length;
    const payload = Buffer.concat(pipeline.map(encodeRespCommand));

    let settled = false;
    let recv = Buffer.alloc(0);
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch { /* ignore */ }
      if (err) reject(err);
      else resolve(val);
    };

    const sock = cfg.protocol === 'rediss:'
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
      : net.createConnection({ host: cfg.host, port: cfg.port });

    const timer = setTimeout(() => {
      finish(new Error(`Redis TCP connection timed out (${cfg.host}:${cfg.port})`));
    }, timeoutMs);

    sock.once('error', (err) => finish(err));
    sock.once('connect', () => {
      if (cfg.protocol !== 'rediss:') sock.write(payload);
    });
    sock.once('secureConnect', () => {
      sock.write(payload);
    });
    sock.on('data', (chunk) => {
      recv = recv.length ? Buffer.concat([recv, chunk]) : chunk;
      let pos = 0;
      const replies = [];
      while (replies.length < expectedReplies) {
        const parsed = parseNextRespReply(recv, pos);
        if (!parsed) return;
        pos = parsed.next;
        replies.push(parsed);
      }
      for (const r of replies) {
        if (!r.ok) return finish(new Error(r.error || 'Redis error'));
      }
      return finish(null, replies[replies.length - 1].value);
    });
    sock.once('end', () => {
      if (!settled) finish(new Error(`Redis connection closed before reply (${cfg.host})`));
    });
  });
}

function requireKv(opts = {}) {
  const list = kvCandidates(opts);
  const tcpList = redisTcpCandidates();
  if (!list.length && !tcpList.length) {
    throw new CloudStorageError(
      'kv_required',
      'CareLink online storage is not configured. Set KV_REST_API_URL and KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL / REDIS_URL / KV_URL) in Vercel; no local fallback is used.'
    );
  }
  return list[0] || { tcp: tcpList[0] };
}

function blankStore() {
  return {
    setup: false,
    globallyActivated: false,
    rev: 0,
    saved: null,
    org: { name: 'LOMAMO Foundation Kenya', county: 'kisumu', shortName: 'CareLink' },
    db: null,
    creds: {},       // username -> { id, username, name, roleId, salt, digest, mustChange, updatedAt }
    sessions: {},    // token -> { username, userId, roleId, createdAt, lastSeen }
    revokedSessions: {}, // token -> epochMs (revokes stateless HMAC tokens on explicit logout)
    deltas: [],      // [{ rev, at, patches }]
    mergeJournal: [],
    audit: [],
    activations: [],
    emergencies: [],
    accountRequests: [],
    recoveryRequests: [],
    masterImports: [],
    loginFailures: {},
    devices: {},
    devicePolicyInstalled: false,
    credentialExports: [],
    mailboxes: {},
  };
}

function normalizeStore(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains an invalid online database document; it was not replaced.');
  }
  // An invalid retained audit cannot safely be treated as empty. Use a
  // distinct error: legacy first-run recovery must never treat this as a
  // disposable malformed installation. Missing fields still use old defaults.
  if((Object.hasOwn(value,'audit') && !Array.isArray(value.audit)) ||
     (value.db && typeof value.db==='object' && Object.hasOwn(value.db,'audit') && !Array.isArray(value.db.audit)))
    throw new CloudStorageError('kv_audit_invalid', 'The stored audit history is malformed. Nothing was replaced; keep the online data intact and arrange authorized recovery review.');
  /* Keep forwards/backwards-compatible defaults without ever treating a local
     object as the stored state.  The object returned here came from KV. */
  const state = { ...blankStore(), ...value };
  for (const key of ['creds', 'sessions', 'revokedSessions', 'loginFailures', 'devices', 'mailboxes']) {
    if (!state[key] || typeof state[key] !== 'object' || Array.isArray(state[key])) state[key] = {};
  }
  for (const key of ['deltas', 'mergeJournal', 'audit', 'activations', 'emergencies', 'accountRequests', 'recoveryRequests', 'masterImports', 'credentialExports']) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  return state;
}

const CLOUD_GZIP_FORMAT = 'carelink-cloud-gzip-v1';
const CLOUD_COMPRESS_THRESHOLD = 128 * 1024;
const MAX_CLOUD_STATE_BYTES = 128 * 1024 * 1024;
const MAX_CLOUD_ENCODED_CHARS = 16 * 1024 * 1024;

let _manifestReadCache = null; /* { url, at, value } — short burst coalescer on production Upstash hosts */
let _manifestReadInflight = null;

function isTestKvHost(urlStr) {
  try {
    return /\.test$|\.local$|^localhost$/i.test(new URL(urlStr).hostname);
  } catch {
    return true;
  }
}

function invalidateManifestCache() {
  _manifestReadCache = null;
  _manifestReadInflight = null;
}

function cleanKvErrorSnippet(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return '';
  if (/<!doctype html|<html/i.test(s)) {
    if (/cloudflare|just a moment|attention required/i.test(s)) {
      return 'Cloudflare WAF blocked the request with an HTML 403 challenge';
    }
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(s);
    if (titleMatch && titleMatch[1]) return titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 120);
    return 'HTML error page returned instead of Upstash JSON (verify KV_REST_API_URL points to https://<endpoint>.upstash.io)';
  }
  return s.replace(/\s+/g, ' ').slice(0, 160);
}

function hostLabelOf(urlStr) {
  try { return new URL(urlStr).host; } catch { return ''; }
}

function isKvQuotaFailure(status, text) {
  return status === 429 || /max[\w\s-]*(daily|monthly|requests?\s+limit|bandwidth|data\s*size)|quota|limit\s*exceeded|reached[\w\s-]*plan\s+limits|(?:monthly\s+)?bandwidth\s+limit/i.test(String(text || ''));
}

function classifyKvFailure(op, status, errText, hostHint = '') {
  const msg = cleanKvErrorSnippet(errText);
  const hostNote = hostHint && !/\.test$|\.local$|^localhost$/i.test(hostHint) ? ` on ${hostHint}` : '';
  if (/WRONGTYPE/i.test(msg)) {
    return new CloudStorageError(
      'kv_invalid_state',
      'CareLink KV holds a wrong-type or corrupted database key (WRONGTYPE); keep it intact and arrange authorized recovery review.'
    );
  }
  if (op === 'write' && (status === 413 || /max[\w\s-]*(request|value|record)[\w\s-]*size|too large|entity too large/i.test(msg))) {
    return new CloudStorageError('kv_payload_too_large', msg || 'KV command exceeded single-key size limit.');
  }
  if (isKvQuotaFailure(status, errText)) {
    const err = new CloudStorageError(
      'kv_quota_exceeded',
      `The mandatory CareLink KV store${hostNote} refused the ${op} because an Upstash usage limit was reached${status ? ' (HTTP ' + status + ')' : ''}: ${msg || 'request limit reached'}. This is a database quota, not a staff password or KV-token rejection. Check bandwidth, commands and storage in the Upstash console, then confirm when service can resume. Reducing traffic cannot reset usage already counted. Do not reset setup or rotate passwords to repair a quota; no local fallback is used and no change is acknowledged.`
    );
    err.retryAfterSeconds = 300;
    return err;
  }
  if (/archived|paused|suspended/i.test(msg)) {
    return new CloudStorageError(
      op === 'write' ? 'kv_write_failed' : 'kv_unavailable',
      `The mandatory CareLink KV store${hostNote} refused the ${op} (Upstash database is paused/archived${status ? ' HTTP ' + status : ''}: ${msg}). Check its status in the Upstash console; do not reset this installation. No local fallback is used.`
    );
  }
  if (status === 401 || status === 403 || /unauthorized|invalid[\w\s-]*token|wrongpass|noperm|no permissions|forbidden/i.test(msg)) {
    const readOnlyHint = /noperm|no permissions/i.test(msg)
      ? ' — a Read-Only token is configured instead of the Read/Write REST token'
      : '';
    const rawDetail = msg && !/^unauthorized$/i.test(msg) ? ` [${msg}]` : '';
    return new CloudStorageError(
      op === 'write' ? 'kv_write_failed' : 'kv_unavailable',
      `The mandatory CareLink KV store${hostNote} refused the ${op} (HTTP ${status || 401}: Upstash rejected the KV credentials${readOnlyHint}${rawDetail} — verify KV_REST_API_URL & KV_REST_API_TOKEN or UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN in Vercel Environment Variables match an active Upstash database without IP allowlist restrictions, then Redeploy); no local fallback is used.`
    );
  }
  if (op === 'write') {
    const extra = msg && msg !== 'write unavailable' ? ` (${status ? 'HTTP ' + status + ': ' : ''}${msg})` : '';
    return new CloudStorageError('kv_write_failed', `CareLink KV${hostNote} refused the write${extra}; the change was not acknowledged.`);
  }
  const extra = msg && msg !== 'read unavailable' ? ` (${status ? 'HTTP ' + status + ': ' : ''}${msg})` : '';
  return new CloudStorageError('kv_unavailable', `The mandatory CareLink KV store${hostNote} refused the read${extra}; no local fallback is used.`);
}

async function parseKvHttpResponse(response) {
  if (typeof response.text === 'function') {
    const raw = await response.text();
    try {
      return { payload: JSON.parse(raw), rawText: raw };
    } catch {
      return { payload: undefined, rawText: raw };
    }
  }
  try {
    const payload = await response.json();
    return { payload, rawText: '' };
  } catch {
    return { payload: undefined, rawText: '' };
  }
}

function unwrapUpstashStringResult(result) {
  let out = result;
  if (typeof out === 'string' && out.length >= 2 && out.startsWith('"') && out.endsWith('"')) {
    try {
      const unwrapped = JSON.parse(out);
      if (typeof unwrapped === 'string') out = unwrapped;
    } catch {
      /* keep raw result string */
    }
  }
  return out;
}

async function fetchKvWithRetry(url, init = {}, timeoutMs = 8000) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer = null;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let inSetup = true;
    if (controller && timeoutMs > 0) {
      timer = setTimeout(() => {
        if (inSetup) return;
        try { controller.abort(); } catch { /* ignore */ }
      }, timeoutMs);
    }
    inSetup = false;
    try {
      const reqInit = controller ? { ...init, signal: controller.signal } : init;
      return await fetch(url, reqInit);
    } catch (err) {
      lastErr = err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastErr || new Error('KV request failed');
}

async function readKvStringFromCandidate(kv, key) {
  /* Counted here too: this is the path a request takes BEFORE a storage store
     is bound to it, which is exactly the path a cold sign-in walks. Without
     this the KV round-trip figure reported by ?timing=1 omitted every read
     that had not yet gone through runKvCommand. */
  kvCallCounter();
  const isMock = isTestKvHost(kv.url);
  const hostHint = hostLabelOf(kv.url);
  const baseHeaders = isMock
    ? { Authorization: `Bearer ${kv.token}` }
    : { Authorization: `Bearer ${kv.token}`, Accept: 'application/json', 'User-Agent': 'upstash-redis-js/1.34.0' };
  let response;
  try {
    response = await fetchKvWithRetry(`${kv.url}/get/${key}`, { headers: baseHeaders });
  } catch {
    throw new CloudStorageError('kv_unavailable', 'The mandatory CareLink KV store could not be read; no local fallback is used.');
  }
  let { payload, rawText } = await parseKvHttpResponse(response);
  /* On real Upstash/WAF endpoints, if GET /get/<key> returned 403/404/405, retry
     using Upstash's canonical POST root JSON command API (["GET", key]). */
  if (!isMock && !response.ok && (response.status === 403 || response.status === 404 || response.status === 405)
      && !isKvQuotaFailure(response.status, payload?.error || rawText)) {
    try {
      const postResp = await fetchKvWithRetry(kv.url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(['GET', key]),
      });
      if (postResp.ok) {
        response = postResp;
        ({ payload, rawText } = await parseKvHttpResponse(postResp));
      }
    } catch { /* keep original response error */ }
  }
  if (payload === undefined) {
    if (!response.ok) {
      throw classifyKvFailure('read', response.status, rawText, hostHint);
    }
    throw new CloudStorageError('kv_invalid_response', 'CareLink KV returned an unreadable response; no local fallback is used.');
  }
  const errMsg = payload && typeof payload === 'object' && payload.error ? String(payload.error) : '';
  if (!response.ok || errMsg) {
    throw classifyKvFailure('read', response.status, errMsg || rawText, hostHint);
  }
  if (!payload || !Object.prototype.hasOwnProperty.call(payload, 'result')) {
    throw new CloudStorageError('kv_invalid_response', 'CareLink KV returned an invalid response; no local fallback is used.');
  }
  return unwrapUpstashStringResult(payload.result);
}

async function readKvString(key) {
  if (requestSnapshot.getStore()) {
    /* Lua executes on the writable primary, avoiding lagging replica snapshots
       for both authorization and mutations. Capture the immutable cache entry
       before awaiting: concurrent requests may replace the global entry. */
    let value;
    if (key === CLOUD_KEY) {
      const cached = _primarySnapshotCache;
      const result = await runKvCommand(['EVAL', PRIMARY_SNAPSHOT_LUA, '1', key, cached ? cached.digest : ''], 10000, 'read');
      if (!Array.isArray(result) || result.length !== 2 || !/^(?:missing|[a-f0-9]{40})$/.test(result[0])) {
        throw new CloudStorageError('kv_invalid_response', 'CareLink KV returned an invalid primary snapshot check; no cached state was used.');
      }
      const [digest, payload] = result;
      if (digest === 'missing' && payload == null) value = null;
      else if (payload == null && cached && cached.digest === digest) value = cached.value;
      else if (typeof payload === 'string' && snapshotDigest(payload) === digest) value = payload;
      else throw new CloudStorageError('kv_invalid_response', 'CareLink KV could not verify the current primary snapshot; no cached state was used.');
      /* Bound process memory. Even a warm cache is never a fallback: an error,
         missing key or different primary digest cannot reuse its old payload. */
      _primarySnapshotCache = typeof value === 'string' && Buffer.byteLength(value) <= 16 * 1024 * 1024
        ? { digest, value } : null;
      const ctx = requestSnapshot.getStore();
      ctx.snapshot = digest;
      ctx.snapshotKnown = true;
    } else {
      value = await runKvCommand(['EVAL', PRIMARY_READ_LUA, '1', key], 10000, 'read');
    }
    return unwrapUpstashStringResult(value);
  }
  const candidates = kvCandidates({ allowReadOnlyFallback: true });
  const tcpCandidates = redisTcpCandidates();
  if (!candidates.length && !tcpCandidates.length) requireKv();
  const primaryUrl = candidates[0] ? candidates[0].url : `tcp://${tcpCandidates[0].host}`;
  const canBurstCache = key === CLOUD_KEY && !isTestKvHost(primaryUrl);
  if (canBurstCache) {
    if (_manifestReadCache && _manifestReadCache.url === primaryUrl && (Date.now() - _manifestReadCache.at) < 1500) {
      return _manifestReadCache.value;
    }
    if (_manifestReadInflight) return _manifestReadInflight;
  }
  const runRead = async () => {
    let lastErr = null;
    for (let idx = 0; idx < candidates.length; idx++) {
      const cand = candidates[idx];
      try {
        const val = await readKvStringFromCandidate(cand, key);
        if (idx > 0 && !cand.readOnly) _pinnedKvIndex = idx;
        if (key === CLOUD_KEY && !isTestKvHost(cand.url)) {
          _manifestReadCache = { url: primaryUrl, at: Date.now(), value: val };
        }
        return val;
      } catch (err) {
        lastErr = err;
        if (err && err.code === 'kv_invalid_state') throw err;
      }
    }
    for (const tcpCfg of tcpCandidates) {
      try {
        kvCallCounter();
        const rawVal = await execRedisTcpCommand(tcpCfg, ['GET', key]);
        const val = unwrapUpstashStringResult(rawVal);
        if (key === CLOUD_KEY && !isTestKvHost(`https://${tcpCfg.host}`)) {
          _manifestReadCache = { url: primaryUrl, at: Date.now(), value: val };
        }
        return val;
      } catch (err) {
        const msg = String((err && err.message) || '');
        if (/WRONGTYPE/i.test(msg)) throw classifyKvFailure('read', 400, msg, tcpCfg.host);
        if (!lastErr) lastErr = classifyKvFailure('read', 503, msg, tcpCfg.host);
      }
    }
    throw lastErr;
  };
  if (!canBurstCache) return runRead();
  _manifestReadInflight = runRead().finally(() => { _manifestReadInflight = null; });
  return _manifestReadInflight;
}

async function writeKvString(key, value, { exSeconds = 0, timeoutMs = 10000 } = {}) {
  invalidateManifestCache();
  const candidates = boundRestCandidates({ allowReadOnlyFallback: false });
  const tcpCandidates = boundTcpCandidates();
  if (!candidates.length && !tcpCandidates.length) { if (requestSnapshot.getStore()?.storageId) throw new CloudStorageError('kv_unavailable', 'The selected online store is unavailable; retry the request.'); requireKv(); }
  const strVal = String(value);
  let lastErr = null;
  for (let idx = 0; idx < candidates.length; idx++) {
    const kv = candidates[idx];
    const isMock = isTestKvHost(kv.url);
    const hostHint = hostLabelOf(kv.url);
    const hdrs = isMock
      ? { Authorization: `Bearer ${kv.token}`, 'Content-Type': 'application/json' }
      : { Authorization: `Bearer ${kv.token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'upstash-redis-js/1.34.0' };
    let response;
    try {
      response = await fetchKvWithRetry(`${kv.url}/set/${key}${exSeconds ? `?EX=${Math.max(60, Math.floor(exSeconds))}` : ''}`, {
        method: 'POST',
        headers: hdrs,
        body: JSON.stringify(strVal),
      }, timeoutMs);
    } catch (err) {
      const network = timeoutMs > 10000
        ? (err && err.name === 'AbortError' ? ' The connection timed out.' : ' The network connection failed.') : '';
      lastErr = new CloudStorageError('kv_write_failed', `CareLink could not commit to the mandatory KV store; the change was not acknowledged.${network}`);
      continue;
    }
    let { payload, rawText } = await parseKvHttpResponse(response);
    if (!isMock && !response.ok && (response.status === 403 || response.status === 404 || response.status === 405)
        && !isKvQuotaFailure(response.status, payload?.error || rawText)) {
      try {
        const cmd = exSeconds
          ? ['SET', key, strVal, 'EX', String(Math.max(60, Math.floor(exSeconds)))]
          : ['SET', key, strVal];
        const postResp = await fetchKvWithRetry(kv.url, {
          method: 'POST',
          headers: hdrs,
          body: JSON.stringify(cmd),
        }, timeoutMs);
        if (postResp.ok) {
          response = postResp;
          ({ payload, rawText } = await parseKvHttpResponse(postResp));
        }
      } catch { /* keep original response error */ }
    }
    const errMsg = payload && payload.error ? String(payload.error) : '';
    if (!response.ok || errMsg) {
      const classified = classifyKvFailure('write', response.status, errMsg || rawText, hostHint);
      if (classified.code === 'kv_payload_too_large' || classified.code === 'kv_quota_exceeded') throw classified;
      lastErr = classified;
      continue;
    }
    if (idx > 0) _pinnedKvIndex = idx;
    return;
  }
  for (const tcpCfg of tcpCandidates) {
    try {
      const cmd = exSeconds
        ? ['SET', key, strVal, 'EX', String(Math.max(60, Math.floor(exSeconds)))]
        : ['SET', key, strVal];
      await execRedisTcpCommand(tcpCfg, cmd, 10000);
      return;
    } catch (err) {
      const msg = String((err && err.message) || '');
      const classified = classifyKvFailure('write', 503, msg, tcpCfg.host);
      if (classified.code === 'kv_payload_too_large' || classified.code === 'kv_quota_exceeded') throw classified;
      if (!lastErr) lastErr = classified;
    }
  }
  throw lastErr || new CloudStorageError('kv_write_failed', 'CareLink KV refused the write; the change was not acknowledged.');
}

async function deleteKvKey(key) {
  invalidateManifestCache();
  const candidates = boundRestCandidates({ allowReadOnlyFallback: false });
  const tcpCandidates = boundTcpCandidates();
  for (const kv of candidates) {
    try {
      const response = await fetchKvWithRetry(`${kv.url}/del/${key}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${kv.token}`, 'Content-Type': 'application/json' },
        body: '[]',
      }, 5000);
      if (response.ok) return true;
    } catch { /* try next */ }
  }
  for (const tcpCfg of tcpCandidates) {
    try {
      await execRedisTcpCommand(tcpCfg, ['DEL', key], 5000);
      return true;
    } catch { /* try next */ }
  }
  return false;
}

/* Atomic Redis commands back the individual online session leases. These
   commands deliberately use the writable primary, never a read replica. */
/* Sign-in latency used to be unattributable: a minute on the clock told nobody
   whether the wait was the credential check, the online database read, the
   session lease or the client downloading its workspace. Every KV round-trip is
   now counted on the request, and /api/auth/login reports the count and the
   stage timings when asked (`?timing=1`), so a report of "it is slow" can be
   answered with numbers instead of another guess. The counter is per-request
   and never includes data. */
function kvCallCounter() {
  const ctx = requestSnapshot.getStore();
  if (!ctx) return null;
  ctx.kvCalls = (ctx.kvCalls || 0) + 1;
  return ctx;
}

async function runKvCommand(args, timeoutMs = 10000, op = 'write') {
  kvCallCounter();
  const candidates = boundRestCandidates({ allowReadOnlyFallback: false });
  const tcpCandidates = boundTcpCandidates();
  if (!candidates.length && !tcpCandidates.length) { if (requestSnapshot.getStore()?.storageId) throw new CloudStorageError('kv_unavailable', 'The selected online store is unavailable; retry the request.'); requireKv(); }
  let lastErr = null;
  for (const kv of candidates) {
    try {
      const response = await fetchKvWithRetry(kv.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${kv.token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'upstash-redis-js/1.34.0' },
        body: JSON.stringify(args),
      }, timeoutMs);
      const { payload, rawText } = await parseKvHttpResponse(response);
      const errMsg = payload && payload.error ? String(payload.error) : '';
      if (!response.ok || errMsg) {
        lastErr = classifyKvFailure(op, response.status, errMsg || rawText, hostLabelOf(kv.url));
        continue;
      }
      if (!payload || !Object.prototype.hasOwnProperty.call(payload, 'result')) {
        lastErr = new CloudStorageError('kv_invalid_response', 'CareLink KV returned an invalid atomic-command response.');
        continue;
      }
      if (!kv.readOnly) _pinnedKvIndex = Math.max(_pinnedKvIndex, candidates.indexOf(kv));
      bindRequestStore(restStorageId(kv));
      return payload.result;
    } catch (err) {
      lastErr = err instanceof CloudStorageError ? err : new CloudStorageError('kv_unavailable', 'CareLink could not reach the mandatory KV store.');
    }
  }
  for (const tcpCfg of tcpCandidates) {
    try { const result = await execRedisTcpCommand(tcpCfg, args, timeoutMs); bindRequestStore(tcpStorageId(tcpCfg)); return result; }
    catch (err) { if (!lastErr) lastErr = classifyKvFailure(op, 503, String((err && err.message) || ''), tcpCfg.host); }
  }
  throw lastErr || new CloudStorageError(op === 'read' ? 'kv_unavailable' : 'kv_write_failed', 'CareLink KV refused an atomic primary command.');
}

const SESSION_LEASE_SECONDS = IDLE_SECONDS + 60;
/* A second sign-in for the same account normally *takes over*: the person typing
   the right password on a new browser is the account holder, and leaving the old
   window signed in is the bigger risk. The exception is a duplicate submission -
   a double-tapped button or a retried request arriving milliseconds after the
   first - which must not bounce two live windows against each other. Anything
   inside this window is treated as that duplicate and refused, so exactly one
   attempt of a simultaneous pair can ever win. */
const LOGIN_DUPLICATE_GRACE_MS = (() => {
  const n = Number(process.env.CARELINK_LOGIN_GRACE_MS);
  return Number.isFinite(n) && n >= 0 ? n : 5000;
})();
const SESSION_LEASE_RENEW_LUA = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('EXPIRE', KEYS[1], ARGV[2]) else return 0 end";
const SESSION_LEASE_RELEASE_LUA = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";

function sessionLeaseKey(username, epoch = '', sessionId = '') {
  const canonical = String(username || '').trim().toLowerCase();
  // One atomic account/credential-epoch lease, regardless of client or device.
  // Its value is the owner session ID; renew/release compare it before writing.
  const digest = crypto.createHash('sha256').update(JSON.stringify([canonical, epoch])).digest('hex').slice(0, 40);
  return `${TRIAL_MODE ? 'carelink_trial_account_session_v3_' : 'carelink_account_session_v3_'}${digest}`;
}

function loginSessionId(username, attemptId, deviceId = '') {
  const attempt = String(attemptId || '').trim();
  if (/^[A-Za-z0-9_-]{8,128}$/.test(attempt)) {
    return crypto.createHmac('sha256', sessionSigningSecret())
      .update(`carelink-login-attempt-v1:${String(username || '').toLowerCase()}:${deviceId}:${attempt}`)
      .digest('base64url');
  }
  return crypto.randomBytes(32).toString('base64url');
}

async function reserveLoginSession(username, sessionId, epoch = '') {
  const key = sessionLeaseKey(username, epoch, sessionId);
  const result = await runKvCommand(['SET', key, sessionId, 'NX', 'EX', String(SESSION_LEASE_SECONDS)]);
  if (result === 'OK') {
    /* The age of the lease is what tells a duplicate submission apart from a new
       browser, so it is recorded next to the lease itself. */
    try { await runKvCommand(['SET', key + ':at', String(Date.now()), 'EX', String(SESSION_LEASE_SECONDS)]); } catch (_e) {}
    forgetLeaseCache(username, epoch);
    return true;
  }
  // Retries with the same attempt ID remain idempotent.
  return (await runKvCommand(['GET', key])) === sessionId;
}

/* Milliseconds since the current lease was taken, or null when it cannot be read.
   A lease without the timestamp (written by an earlier release) is treated as old,
   because such a lease can only belong to a session that has been live a while. */
async function sessionLeaseAgeMs(username, epoch) {
  try {
    const at = Number(await runKvCommand(['GET', sessionLeaseKey(username, epoch) + ':at']));
    if (!Number.isFinite(at) || at <= 0) return null;
    return Math.max(0, Date.now() - at);
  } catch (_e) { return null; }
}

async function renewSessionLease(username, sessionId, epoch = '') {
  if (!sessionId) return false;
  return Number(await runKvCommand([
    'EVAL', SESSION_LEASE_RENEW_LUA, '1', sessionLeaseKey(username, epoch, sessionId), sessionId, String(SESSION_LEASE_SECONDS),
  ])) === 1;
}

async function releaseSessionLease(username, sessionId, epoch = '') {
  if (!sessionId) return false;
  const released = Number(await runKvCommand([
    'EVAL', SESSION_LEASE_RELEASE_LUA, '1', sessionLeaseKey(username, epoch, sessionId), sessionId,
  ])) === 1;
  if (released) {
    try { await runKvCommand(['DEL', sessionLeaseKey(username, epoch) + ':at']); } catch (_e) {}
  }
  return released;
}

/* A takeover releases the earlier client's lease before the replacement sign-in
   can be written, because the lease is taken with NX. If the replacement then
   loses its compare-and-set (or cannot be reserved), the account must not be
   left with no owner: an unowned lease lets the *next* ordinary sign-in succeed
   without a takeover, and the earlier session is still valid, so two browsers
   would then be usable at once. Restoring the earlier owner's exact lease value
   keeps the single-client rule intact. The original age is carried back so the
   person is not told their own session is a "duplicate submission" afterwards. */
async function restoreSessionLease(username, sessionId, epoch = '', ageMs = null) {
  if (!sessionId) return false;
  const key = sessionLeaseKey(username, epoch, sessionId);
  const restored = (await runKvCommand(['SET', key, sessionId, 'NX', 'EX', String(SESSION_LEASE_SECONDS)])) === 'OK';
  if (!restored) return false;
  const at = Number.isFinite(ageMs) && ageMs >= 0 ? Date.now() - ageMs : Date.now();
  try { await runKvCommand(['SET', key + ':at', String(at), 'EX', String(SESSION_LEASE_SECONDS)]); } catch (_e) {}
  forgetLeaseCache(username, epoch);
  return true;
}

async function ensureSessionLease(sess) {
  const sessionId = sess.sessionId || crypto.createHash('sha256').update(sess.token).digest('base64url');
  if (!sess.sessionId && !await reserveLoginSession(sess.username, sessionId, sess.sessionEpoch)) return null;
  if (await renewSessionLease(sess.username, sessionId, sess.sessionEpoch)) return sessionId;
  // A signed session from the previous release may still have its original
  // account-wide lease. Migrate only if that exact, unexpired lease matches.
  const canonical = String(sess.username || '').trim().toLowerCase();
  const digest = crypto.createHash('sha256').update(sess.sessionEpoch ? `${canonical}:${sess.sessionEpoch}` : canonical).digest('hex').slice(0,40);
  const oldKey = `${TRIAL_MODE ? 'carelink_trial_active_session_v1_' : 'carelink_active_session_v1_'}${digest}`;
  const v2Digest = crypto.createHash('sha256').update(JSON.stringify([canonical, sess.sessionEpoch || '', sessionId])).digest('hex').slice(0,40);
  const v2Key = `${TRIAL_MODE ? 'carelink_trial_session_v2_' : 'carelink_session_v2_'}${v2Digest}`;
  if ((await runKvCommand(['GET', oldKey])) !== sessionId && (await runKvCommand(['GET', v2Key])) !== sessionId) return null;
  // During migration, only the first still-valid old session can own the account.
  if (!await reserveLoginSession(sess.username, sessionId, sess.sessionEpoch)) return null;
  return sessionId;
}

function serializeCloudState(state) {
  const raw = JSON.stringify(state);
  if (Buffer.byteLength(raw) <= CLOUD_COMPRESS_THRESHOLD) return raw;
  /* A full reference installation is ~70 MB as JSON. Upstash's free tier
     rejects individual requests above 10 MB, so large states are stored as a
     gzip envelope. This is still one authoritative KV value, never a memory
     or filesystem fallback. Small installations keep the original format. */
  const data = zlib.gzipSync(Buffer.from(raw), { level: 6 }).toString('base64');
  return JSON.stringify({ format: CLOUD_GZIP_FORMAT, data });
}

function decodeCloudState(stored) {
  let parsed = stored;
  try {
    for (let depth = 0; depth < 3 && typeof parsed === 'string'; depth++) {
      parsed = JSON.parse(parsed);
    }
  } catch {
    throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains malformed JSON; the online database was not reset.');
  }
  if (parsed && parsed.format === CLOUD_GZIP_FORMAT) {
    if (typeof parsed.data !== 'string' || parsed.data.length > MAX_CLOUD_ENCODED_CHARS) {
      throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains an invalid compressed online document; it was not replaced.');
    }
    try {
      const raw = zlib.gunzipSync(Buffer.from(parsed.data, 'base64'), {
        maxOutputLength: MAX_CLOUD_STATE_BYTES + 1,
      }).toString('utf8');
      if (Buffer.byteLength(raw) > MAX_CLOUD_STATE_BYTES) throw new Error('state too large');
      parsed = JSON.parse(raw);
    } catch {
      throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains an unreadable compressed online document; it was not replaced.');
    }
  }
  return normalizeStore(parsed);
}

const CLOUD_SHARDED_FORMAT = 'carelink-cloud-gzip-sharded-v1';
const CLOUD_SHARD_SIZE = 700 * 1024; /* safely under Upstash Free Tier 1 MB command limit */

let _decodedCache = null; /* { cacheKey, rawJson, state } — verified against live KV manifest/envelope on every request */
let _shardedCapUrl = '';  /* KV URL confirmed to enforce <1 MB single-key command limit */

function cloudShardKey(index, rev = 0, writeNonce = '') {
  if (writeNonce) return `${CLOUD_KEY}_w${rev}_${writeNonce}_s${index}`;
  return rev > 0 ? `${CLOUD_KEY}_r${rev}_s${index}` : `${CLOUD_KEY}_shard_${index}`;
}

function replayHeadDeltasOnDb(db, deltas) {
  if (!db || typeof db !== 'object' || !Array.isArray(deltas)) return;
  for (const d of deltas) {
    const patches = d && Array.isArray(d.patches) ? d.patches : [];
    for (const p of patches) {
      if (!p || typeof p !== 'object' || !p.c || FORBIDDEN_KEYS.has(p.c)) continue;
      if (p.c === 'personalPrefs' && p.id && !FORBIDDEN_KEYS.has(p.id)) {
        db.personalPrefs = db.personalPrefs && typeof db.personalPrefs === 'object' ? db.personalPrefs : {};
        db.personalPrefs[p.id] = { ...(db.personalPrefs[p.id] || {}), ...(p.set && typeof p.set === 'object' ? p.set : {}) };
        continue;
      }
      if (p.c === 'settings' && p.set && p.set.value && typeof p.set.value === 'object') {
        db.settings = { ...(db.settings || {}), ...p.set.value };
        continue;
      }
      if (p.c === 'audit' && p.set && typeof p.set === 'object') {
        db.audit = Array.isArray(db.audit) ? db.audit : [];
        if (!db.audit.some((a) => JSON.stringify(a) === JSON.stringify(p.set))) {
          db.audit.push({ ...p.set });
        }
        continue;
      }
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,48}$/.test(p.c)) continue;
      if (!Array.isArray(db[p.c])) db[p.c] = [];
      const col = db[p.c];
      const idx = col.findIndex((r) => r && r.id === p.id);
      if (p.del) {
        if (idx >= 0) col.splice(idx, 1);
      } else if (idx < 0 && p.id) {
        const rec = { ...(p.set && typeof p.set === 'object' ? p.set : {}), id: p.id };
        if (p.c === 'users') { delete rec.hash; delete rec.salt; }
        col.push(rec);
      } else if (idx >= 0 && p.set && typeof p.set === 'object') {
        for (const [k, v] of Object.entries(p.set)) {
          if (FORBIDDEN_KEYS.has(k) || (p.c === 'users' && (k === 'hash' || k === 'salt'))) continue;
          if (v === null) delete col[idx][k];
          else col[idx][k] = v;
        }
      }
    }
  }
}

function mergeHeadAudit(state, entries) {
  if (!state || !Array.isArray(entries)) return;
  state.audit = Array.isArray(state.audit) ? state.audit : [];
  state.db = state.db && typeof state.db === 'object' ? state.db : {};
  state.db.audit = Array.isArray(state.db.audit) ? state.db.audit : [];
  // A missing or reused hash is not evidence that two retained rows are the
  // same event. Preserve distinct serialized rows, including malformed legacy
  // entries, rather than silently collapsing them by hash.
  const seenAudit=new Set(state.audit.map(a=>JSON.stringify(a)));
  const seenDbAudit=new Set(state.db.audit.map(a=>JSON.stringify(a)));
  for (const entry of entries) {
    const key=JSON.stringify(entry);
    if (!seenAudit.has(key)) {state.audit.push(entry);seenAudit.add(key);}
    if (!seenDbAudit.has(key)) {state.db.audit.push(entry);seenDbAudit.add(key);}
  }
  // Never trim retained history during a read or head overlay. If the merged
  // state exceeds the bounded capacity, later saves fail before committing.
}

function assertHeadAudit(head) {
  if(head && typeof head==='object' && Object.hasOwn(head,'audit') && !Array.isArray(head.audit))
    throw new CloudStorageError('kv_audit_invalid','The stored audit head is malformed. Nothing was replaced; arrange authorized recovery review.');
}
function overlayAuthoritativeHead(state, head, manifestRev = 0, manifestSaved = null) {
  if (!head || typeof head !== 'object') return state;
  assertHeadAudit(head);
  if (typeof head.setup === 'boolean') state.setup = head.setup;
  if (typeof head.globallyActivated === 'boolean') state.globallyActivated = head.globallyActivated;
  if (head.org && typeof head.org === 'object') state.org = head.org;
  state.devices = head.devices || {};
  state.devicePolicyInstalled = Boolean(head.devicePolicyInstalled);
  if (head.creds && typeof head.creds === 'object' && !Array.isArray(head.creds)) state.creds = head.creds;
  if (head.sessions && typeof head.sessions === 'object' && !Array.isArray(head.sessions)) state.sessions = head.sessions;
  if (head.selfSignedOutSessions && typeof head.selfSignedOutSessions === 'object' && !Array.isArray(head.selfSignedOutSessions)) state.selfSignedOutSessions = head.selfSignedOutSessions;
  if (head.revokedSessions && typeof head.revokedSessions === 'object' && !Array.isArray(head.revokedSessions)) state.revokedSessions = head.revokedSessions;
  if (head.loginFailures && typeof head.loginFailures === 'object' && !Array.isArray(head.loginFailures)) state.loginFailures = head.loginFailures;
  const baseRev = Number(state.rev) || 0;
  const targetRev = Math.max(baseRev, Number(manifestRev) || 0, Number(head.rev) || 0);
  if (Array.isArray(head.deltas) && head.deltas.length) {
    const newer = head.deltas.filter((d) => d && Number(d.rev) > baseRev);
    if (newer.length && state.db && typeof state.db === 'object') {
      replayHeadDeltasOnDb(state.db, newer);
      state.deltas = [...(Array.isArray(state.deltas) ? state.deltas : []), ...newer].slice(-60);
    }
  }
  state.rev = targetRev;
  if (manifestSaved || head.saved) state.saved = manifestSaved || head.saved;
  state.db = state.db && typeof state.db === 'object' ? state.db : { meta: { schema: 6, version: '6.11.5' }, users: [], audit: [] };
  if (Array.isArray(head.users) && head.users.length) {
    state.db.users = Array.isArray(state.db.users) ? state.db.users : [];
    for (const hu of head.users) {
      if (!hu || typeof hu !== 'object') continue;
      const uname = String(hu.username || '').toLowerCase();
      const idx = state.db.users.findIndex(
        (u) => u && ((hu.id && u.id === hu.id) || (uname && String(u.username || '').toLowerCase() === uname)),
      );
      if (idx >= 0) {
        state.db.users[idx] = { ...state.db.users[idx], ...hu };
        delete state.db.users[idx].hash;
        delete state.db.users[idx].salt;
      } else {
        const cleanHu = { ...hu };
        delete cleanHu.hash;
        delete cleanHu.salt;
        state.db.users.push(cleanHu);
      }
    }
  }
  state.db.settings = {
    ...(state.db.settings || {}),
    ...(head.landingTheme ? { landingTheme: head.landingTheme } : {}),
    ...(head.consoleTheme ? { consoleTheme: head.consoleTheme } : {}),
    ...(head.uiEpoch ? { uiEpoch: Number(head.uiEpoch) } : {}),
    ...(head.system ? { system: head.system } : {}),
    globallyActivated: Boolean(state.globallyActivated),
    ...(state.setup ? { onboarding: { complete: true, step: 4 }, hostSetupComplete: true } : {}),
  };
  mergeHeadAudit(state, head.audit);
  state.db.meta = {
    ...(state.db.meta || {}),
    globallyActivated: Boolean(state.globallyActivated),
    demoDisabled: Boolean(state.globallyActivated),
    productionMode: Boolean(state.globallyActivated),
    ...(head.demoMode && !state.globallyActivated ? { demoMode: true } : {}),
  };
  return state;
}

function soapRecoveryDigest(state) {
  return sha256Hex(JSON.stringify([state.db?.mcmNotes,state.soapCommandReceipts]));
}
function sourceReviewAccessDigest(state) {
  return sha256Hex(JSON.stringify(state.sourceReviewAccess));
}
function sourceReviewFlagsDigest(state) {
  return sha256Hex(JSON.stringify([state.sourceReviewAccess,state.sourceReviewFlags]));
}
function syncWriteReceiptsDigest(state) {
  return sha256Hex(JSON.stringify(state.syncWriteReceipts));
}
function stateWriteReceiptsDigest(state) {
  return sha256Hex(JSON.stringify([state.db?.stateWriteReceipts]));
}
function stateDeleteTombstonesDigest(state) {
  return sha256Hex(JSON.stringify([state.db?.stateDeleteTombstones]));
}
function equipmentLoanRecoveryDigest(state) {
  return sha256Hex(JSON.stringify(state.equipmentLoanLedger));
}
function workspaceFlowRecoveryDigest(state) {
  return sha256Hex(JSON.stringify(state.workspaceFlowLedger));
}
function referralSeatRecoveryDigest(state) {
  return sha256Hex(JSON.stringify(state.referralSeatPacks));
}
function devotionRecoveryDigest(state) {
  return sha256Hex(JSON.stringify(['devotionRosters','devotionMeetings','mondaySittingMinutes','devotionCommandReceipts']
    .map(name=>state.db?.[name])));
}
// Do not repair or replace ambiguous persisted data during a command. The
// checks are structural only: they do not verify historical authorship or that
// every receipt has its corresponding outcome.
function validClinicalReceipts(db) {
  const receipts=db?.careCommandReceipts;
  if(receipts===undefined)return true;
  if(!Array.isArray(receipts))return false;
  const ids=new Set();
  for(const r of receipts){
    if(!r || typeof r!=='object' || Array.isArray(r) || !/^[A-Za-z0-9_-]{12,100}$/.test(r.id||'') || ids.has(r.id) ||
      typeof r.actor!=='string' || !r.actor || typeof r.command!=='string' || !r.command ||
      typeof r.patientId!=='string' || !r.patientId || !/^[a-f0-9]{64}$/.test(r.payloadDigest||'') || typeof r.at!=='string' || !r.at)return false;
    ids.add(r.id);
  }
  return true;
}
function validDevotionStorage(db) {
  if(!db || typeof db!=='object' || Array.isArray(db))return false;
  for(const name of devotionRules.OWNED){
    const rows=db[name];if(rows===undefined)continue;
    if(!Array.isArray(rows))return false;
    const ids=new Set(),keys=new Set();
    for(const r of rows){
      if(!r || typeof r!=='object' || Array.isArray(r) || typeof r.id!=='string' || !r.id || ids.has(r.id))return false;
      ids.add(r.id);
      if(name==='devotionCommandReceipts'){
        if(!/^[A-Za-z0-9_-]{12,100}$/.test(r.id) || typeof r.actor!=='string' || !r.actor || typeof r.command!=='string' || !r.command ||
           !/^[a-f0-9]{64}$/.test(r.digest||'') || typeof r.countyId!=='string' || !r.countyId || typeof r.at!=='string' || !r.at)return false;
        continue;
      }
      if(typeof r.countyId!=='string' || !r.countyId || !Number.isSafeInteger(r.version) || r.version<1 || r.version>=Number.MAX_SAFE_INTEGER)return false;
      let key;
      if(name==='devotionRosters'){
        if(!Number.isInteger(r.year) || !Array.isArray(r.assignments) || r.assignments.some(a=>!a || typeof a!=='object' || Array.isArray(a) || typeof a.date!=='string'))return false;
        const dates=new Set(r.assignments.map(a=>a.date));if(dates.size!==r.assignments.length)return false;
        key=JSON.stringify([r.countyId,r.year]);
      }else if(name==='devotionMeetings'){
        if(typeof r.date!=='string' || !r.date)return false;key=JSON.stringify([r.countyId,r.date]);
      }else{
        if(typeof r.week!=='string' || !r.week || (r.revisions!==undefined && !Array.isArray(r.revisions)))return false;
        key=JSON.stringify([r.countyId,r.week]);
      }
      if(keys.has(key))return false;keys.add(key);
    }
  }
  return true;
}
function recoverySnapshotMatchesHead(state, head) {
  if (!state || !state.db || !head) return false;
  // Replaying an old shard without the command receipt could duplicate an
  // already-committed SOAP note. Refuse reconstruction unless the note and
  // receipt pair agrees with the authoritative current manifest.
  if(head.soapRecoveryDigest && soapRecoveryDigest(state)!==head.soapRecoveryDigest)return false;
  if(head.sourceReviewAccessDigest && sourceReviewAccessDigest(state)!==head.sourceReviewAccessDigest)return false;
  if(head.sourceReviewFlagsDigest && sourceReviewFlagsDigest(state)!==head.sourceReviewFlagsDigest)return false;
  if(head.syncWriteReceiptsDigest && syncWriteReceiptsDigest(state)!==head.syncWriteReceiptsDigest)return false;
  if(head.stateWriteReceiptsDigest && stateWriteReceiptsDigest(state)!==head.stateWriteReceiptsDigest)return false;
  if(head.stateDeleteTombstonesDigest && stateDeleteTombstonesDigest(state)!==head.stateDeleteTombstonesDigest)return false;
  // A prior loan snapshot may lack the operation receipt even when the
  // manifest's revision is current. Do not reconstruct it as current.
  if(head.equipmentLoanRecoveryDigest && equipmentLoanRecoveryDigest(state)!==head.equipmentLoanRecoveryDigest)return false;
  // A referral ledger includes both decisions and idempotency receipts. Never
  // adopt a candidate missing a committed decision, revocation or receipt.
  if(head.workspaceFlowRecoveryDigest && workspaceFlowRecoveryDigest(state)!==head.workspaceFlowRecoveryDigest)return false;
  if(head.referralSeatRecoveryDigest && referralSeatRecoveryDigest(state)!==head.referralSeatRecoveryDigest)return false;
  // A recovered devotion record and its retry receipts must come from the
  // same snapshot; otherwise retrying may repeat a previously committed action.
  if(head.devotionRecoveryDigest && devotionRecoveryDigest(state)!==head.devotionRecoveryDigest)return false;
  for (const name of ['patients', 'visits', 'pdcas']) {
    const expectedDigest = head.collectionDigests && head.collectionDigests[name];
    if (expectedDigest) {
      const collection = Array.isArray(state.db[name]) ? state.db[name] : [];
      if (sha256Hex(JSON.stringify(collection)) !== expectedDigest) return false;
    }
    const expectedCount = head.collectionCounts && Number(head.collectionCounts[name]);
    if (Number.isFinite(expectedCount) && expectedCount >= 0) {
      const collection = Array.isArray(state.db[name]) ? state.db[name] : [];
      if (collection.length !== expectedCount) return false;
    }
  }
  const expectedMasterDigest = head.referenceMasterDigest;
  if (expectedMasterDigest) {
    const actualMasterDigest = state.db.meta && state.db.meta.referenceMaster && state.db.meta.referenceMaster.digest;
    if (actualMasterDigest !== expectedMasterDigest) return false;
  }
  return true;
}

function tryDecodeShardParts(parts) {
  if (!Array.isArray(parts) || !parts.length) return null;
  if (!parts.every((p) => typeof p === 'string' && p.length > 0)) return null;
  try {
    const rawJson = decodeCompressedEnvelopeToRaw(parts.join(''));
    const parsedObj = JSON.parse(rawJson);
    return normalizeStore(parsedObj);
  } catch {
    return null;
  }
}

async function recoverShardedCloudState(unwrapped, currentParts) {
  const count = Number(unwrapped.shardCount) || 0;
  const manifestRev = Number(unwrapped.rev) || 0;
  const head = unwrapped.head && typeof unwrapped.head === 'object' ? unwrapped.head : null;
  // Partial collection digests and head deltas cannot establish that an old
  // generation retains every record and receipt. Legacy manifests lack a
  // whole-snapshot fingerprint and must not be automatically reconstructed.
  if(typeof unwrapped.snapshotDigest!=='string' || !/^[a-f0-9]{64}$/.test(unwrapped.snapshotDigest))return null;

  const prepareCandidate = (parts, sourceKeys) => {
    let raw;
    try { raw=decodeCompressedEnvelopeToRaw(parts.join('')); } catch { return null; }
    if(sha256Hex(raw)!==unwrapped.snapshotDigest)return null;
    const candidate = tryDecodeShardParts(parts);
    if (!candidate) return null;
    overlayAuthoritativeHead(candidate, head, manifestRev, unwrapped.saved);
    if (!recoverySnapshotMatchesHead(candidate, head)) return null;
    Object.defineProperty(candidate, '_activeShardKeys', { value: Array.isArray(sourceKeys) ? sourceKeys : [], enumerable: false, configurable: true });
    return candidate;
  };

  /* Stage 1A: Current shards with stale per-part SHA metadata may be adopted
     only if the complete snapshot fingerprint and head checks both match. */
  let recovered = prepareCandidate(currentParts, Array.isArray(unwrapped.shardKeys) ? unwrapped.shardKeys : []);

  /* Stage 1B: Probe intact previous/adjacent shard sets still present in KV
     (prevShardKeys recorded on manifest, rev-1, rev-2, rev+1, or un-revisioned). */
  if (!recovered) {
    const candidateKeySets = [];
    if (Array.isArray(unwrapped.prevShardKeys) && unwrapped.prevShardKeys.length > 0) {
      candidateKeySets.push(unwrapped.prevShardKeys);
    }
    const probeRevs = [];
    if (manifestRev > 1) probeRevs.push(manifestRev - 1);
    if (manifestRev > 2) probeRevs.push(manifestRev - 2);
    if (manifestRev >= 1) probeRevs.push(manifestRev + 1);
    for (const r of probeRevs) {
      for (const c of [count, count - 1, count + 1]) {
        if (c >= 1 && c <= 64) {
          candidateKeySets.push(Array.from({ length: c }, (_, idx) => cloudShardKey(idx, r)));
        }
      }
    }
    candidateKeySets.push(Array.from({ length: count }, (_, idx) => cloudShardKey(idx, 0)));

    for (const keys of candidateKeySets) {
      try {
        const candParts = await Promise.all(keys.map((k) => readKvString(k)));
        const decoded = prepareCandidate(candParts, keys);
        if (decoded) {
          recovered = decoded;
          break;
        }
      } catch (err) {
        if (err && err.code === 'kv_quota_exceeded') throw err;
        /* Try another stored generation only for an unavailable/broken part,
           never to work around a provider quota by downloading more shards. */
      }
    }
  }

  /* Never substitute a bundled demo/reference database for an unrecoverable
     production shard set. If no intact stored snapshot exists, fail closed and
     preserve the manifest and online records exactly as they are. */
  if (!recovered) return null;
  /* A pre-rebuild shard snapshot cannot reconstruct the wholesale account
     hierarchy from compact head data; fail closed rather than roll it back. */
  if (head && head.rebuildRevision && (Number(recovered.rebuildRevision) || 0) < Number(head.rebuildRevision)) return null;

  overlayAuthoritativeHead(recovered, head, manifestRev, unwrapped.saved);
  recovered.rev = Math.max(Number(recovered.rev) || 0, manifestRev) + 1;
  appendServerAudit(
    recovered,
    'system',
    'kv.shard_recovered',
    'storage',
    'cloud-kv-sharded',
    `Automatically healed degraded KV shard set from authoritative manifest state (rev ${manifestRev} -> ${recovered.rev}).`,
  );
  await saveCloudState(recovered);
  return recovered;
}

function decodeCompressedEnvelopeToRaw(dataB64) {
  if (typeof dataB64 !== 'string' || dataB64.length > MAX_CLOUD_ENCODED_CHARS) {
    throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains an invalid compressed online document; it was not replaced.');
  }
  try {
    const raw = zlib.gunzipSync(Buffer.from(dataB64, 'base64'), {
      maxOutputLength: MAX_CLOUD_STATE_BYTES + 1,
    }).toString('utf8');
    if (Buffer.byteLength(raw) > MAX_CLOUD_STATE_BYTES) throw new Error('state too large');
    return raw;
  } catch {
    throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains an unreadable compressed online document; it was not replaced.');
  }
}

const FAST_PACK_PART_CHARS = 2000000;
let _clientFastPackRing = [];

function buildStateHead(state) {
  const cleanUsers = sanitizeDbForClient({
    users: (state.db && Array.isArray(state.db.users)) ? state.db.users : [],
  }).users || [];
  const compactUsers = cleanUsers.slice(0, 500).map((u) => ({
    id: u.id,
    username: u.username,
    email: u.email,
    name: u.name,
    jobTitle: u.jobTitle,
    roleId: u.roleId,
    departmentId: u.departmentId,
    countyId: u.countyId,
    areaId: u.areaId,
    areaIds: Array.isArray(u.areaIds) ? u.areaIds : undefined,
    status: u.status,
    active: u.active,
    mustChange: u.mustChange,
    unconfirmed: u.unconfirmed,
  }));
  return {
    setup: Boolean(state.setup),
    globallyActivated: isGloballyActivated(state),
    demoMode: Boolean(state.db && state.db.meta && (
      state.db.meta.demoMode || state.db.meta.demoSeed || state.db.meta.demoSeeded || state.db.meta.freshSeeded ||
      /synthetic|demonstration/i.test(String(state.db.meta.label || ''))
    )),
    rev: state.rev || 0,
    rebuildRevision: Number(state.rebuildRevision) || 0,
    saved: state.saved,
    org: state.org,
    landingTheme: systemConfig(state).entryTheme,
    landingThemeExplicit: Boolean(state.db && state.db.settings && state.db.settings.landingThemeExplicit),
    consoleTheme: (state.db && state.db.settings && Number(state.db.settings.uiEpoch || 0) >= 690 && state.db.settings.consoleTheme) || 'foundation',
    uiEpoch: Number((state.db && state.db.settings && state.db.settings.uiEpoch) || 0),
    hasLargeCollections: Boolean(
      (state.db && Array.isArray(state.db.patients) && state.db.patients.length > 400) ||
      (state.db && Array.isArray(state.db.visits) && state.db.visits.length > 800) ||
      (state.db && Array.isArray(state.db.pdcas) && state.db.pdcas.length > 800)
    ),
    collectionCounts: {
      patients: (state.db && Array.isArray(state.db.patients)) ? state.db.patients.length : 0,
      visits: (state.db && Array.isArray(state.db.visits)) ? state.db.visits.length : 0,
      pdcas: (state.db && Array.isArray(state.db.pdcas)) ? state.db.pdcas.length : 0,
    },
    collectionDigests: {
      patients: sha256Hex(JSON.stringify((state.db && Array.isArray(state.db.patients)) ? state.db.patients : [])),
      visits: sha256Hex(JSON.stringify((state.db && Array.isArray(state.db.visits)) ? state.db.visits : [])),
      pdcas: sha256Hex(JSON.stringify((state.db && Array.isArray(state.db.pdcas)) ? state.db.pdcas : [])),
    },
    referenceMasterDigest: state.db && state.db.meta && state.db.meta.referenceMaster && state.db.meta.referenceMaster.digest || null,
    ...(state.soapCommandReceipts!==undefined ? {soapRecoveryDigest:soapRecoveryDigest(state)} : {}),
    ...(state.sourceReviewAccess!==undefined ? {sourceReviewAccessDigest:sourceReviewAccessDigest(state)} : {}),
    ...(state.sourceReviewFlags!==undefined ? {sourceReviewFlagsDigest:sourceReviewFlagsDigest(state)} : {}),
    ...(state.syncWriteReceipts!==undefined ? {syncWriteReceiptsDigest:syncWriteReceiptsDigest(state)} : {}),
    ...(state.db?.stateWriteReceipts!==undefined ? {stateWriteReceiptsDigest:stateWriteReceiptsDigest(state)} : {}),
    ...(state.db?.stateDeleteTombstones!==undefined ? {stateDeleteTombstonesDigest:stateDeleteTombstonesDigest(state)} : {}),
    ...(state.equipmentLoanLedger!==undefined ? {equipmentLoanRecoveryDigest:equipmentLoanRecoveryDigest(state)} : {}),
    ...(state.workspaceFlowLedger!==undefined ? {workspaceFlowRecoveryDigest:workspaceFlowRecoveryDigest(state)} : {}),
    ...(state.referralSeatPacks!==undefined ? {referralSeatRecoveryDigest:referralSeatRecoveryDigest(state)} : {}),
    ...(state.db?.devotionCommandReceipts!==undefined ? {devotionRecoveryDigest:devotionRecoveryDigest(state)} : {}),
    devices: state.devices || {},
    devicePolicyInstalled: Boolean(state.devicePolicyInstalled),
    system: (state.db && state.db.settings && state.db.settings.system) || {},
    creds: state.creds || {},
    loginFailures: state.loginFailures || {},
    sessions: state.sessions || {},
    revokedSessions: state.revokedSessions || {},
    selfSignedOutSessions: state.selfSignedOutSessions || {},
    audit: (Array.isArray(state.audit) ? state.audit : []).slice(-100),
    users: compactUsers,
    ...(() => {
      const allDeltas = Array.isArray(state.deltas) ? state.deltas : [];
      const recent = allDeltas.slice(-16);
      const rawLen = Buffer.byteLength(JSON.stringify(recent));
      if (rawLen <= 48 * 1024) {
        return { deltas: recent, deltasComplete: recent.length === allDeltas.length };
      }
      return { deltas: [], deltasComplete: allDeltas.length === 0 };
    })(),
  };
}

function getClientFastPack(state, targetRev = 0, sess = null) {
  const currentRev = Number(state.rev) || 0;
  // Revision alone is not authority for cached content. Scope and visible
  // values can change without a revision bump (including head-only changes).
  // Fingerprint the *entire current scoped response*, not a hand-picked subset.
  // This costs a projection/serialization per part but avoids serving an old
  // pack when any projected collection changes at the same revision.
  const cleanClientDb = sess ? scopedDbForSession(state.db || {}, state, sess) : sanitizeDbForClient(state.db || {});
  if (state.setup && cleanClientDb && typeof cleanClientDb === 'object') {
    cleanClientDb.settings = {
      ...(cleanClientDb.settings || {}),
      onboarding: { complete: true, step: 4 },
    };
  }
  const payloadJson = JSON.stringify({
    rev: currentRev,
    saved: state.saved,
    db: cleanClientDb,
  });
  // This hash covers only the response already authorized to this session; it
  // is a consistency token, not encryption, an independent integrity proof, or
  // a safe fingerprint for logs. It can be guessable for low-entropy content.
  const packVersion = sha256Hex(payloadJson);
  const scopeKey = `${String(sess?.username || 'anonymous').toLowerCase()}|${sess?.sessionEpoch || ''}|${packVersion}`;
  const existing = _clientFastPackRing.find((e) => e.rev === currentRev && e.saved === state.saved && e.scopeKey === scopeKey);
  if (existing) return existing;
  const gzB64 = zlib.gzipSync(Buffer.from(payloadJson, 'utf8'), { level: 1 }).toString('base64');
  const parts = [];
  for (let offset = 0; offset < gzB64.length; offset += FAST_PACK_PART_CHARS) {
    parts.push(gzB64.slice(offset, offset + FAST_PACK_PART_CHARS));
  }
  if (!parts.length) parts.push('');
  const entry = { rev: currentRev, saved: state.saved, parts, scopeKey, packVersion };
  _clientFastPackRing = [entry, ..._clientFastPackRing.filter((e) => e.rev !== currentRev)].slice(0, 2);
  return entry;
}

async function loadCloudHead() {
  const stored = await readKvString(CLOUD_KEY);
  if (stored === null || stored === undefined) {
    return { state: blankStore(), driver: 'cloud-kv-redis' };
  }
  let unwrapped = stored;
  try {
    for (let depth = 0; depth < 3 && typeof unwrapped === 'string'; depth++) {
      unwrapped = JSON.parse(unwrapped);
    }
  } catch {
    throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains malformed JSON; the online database was not reset.');
  }
  if (unwrapped && (unwrapped.format === CLOUD_SHARDED_FORMAT || unwrapped.format === CLOUD_GZIP_FORMAT)) assertHeadAudit(unwrapped.head);
  if (unwrapped && unwrapped.format === CLOUD_SHARDED_FORMAT) {
    const count = Number(unwrapped.shardCount) || 0;
    const digests = Array.isArray(unwrapped.shardDigests) ? unwrapped.shardDigests : [];
    if (unwrapped.snapshotDigest!==undefined && (typeof unwrapped.snapshotDigest!=='string' || !/^[a-f0-9]{64}$/.test(unwrapped.snapshotDigest)))
      throw new CloudStorageError('kv_invalid_state','The online snapshot fingerprint is malformed; nothing was replaced.');
    if (count < 1 || count > 64 || digests.length !== count) {
      throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains an invalid sharded online manifest; it was not replaced.');
    }
    const cacheKey = `sharded:${unwrapped.rev || 0}:${unwrapped.saved || ''}:${digests.join(',')}:${unwrapped.snapshotDigest || ''}`;
    /* Always take authentication metadata from the just-read primary head;
       a cached full snapshot may predate a logout or account change. */
    if (unwrapped.head && typeof unwrapped.head === 'object') {
      const h = unwrapped.head;
      const headState = {
        setup: Boolean(h.setup),
        globallyActivated: Boolean(h.globallyActivated),
        rev: Number(unwrapped.rev || h.rev) || 0,
        rebuildRevision: Number(h.rebuildRevision) || 0,
        saved: unwrapped.saved || h.saved || null,
        org: h.org || null,
        devices: h.devices || {},
        devicePolicyInstalled: Boolean(h.devicePolicyInstalled),
        creds: h.creds || {},
        loginFailures: h.loginFailures || {},
        sessions: h.sessions || {},
        revokedSessions: h.revokedSessions || {},
        selfSignedOutSessions: h.selfSignedOutSessions || {},
        audit: Array.isArray(h.audit) ? h.audit.slice() : [],
        db: {
          users: Array.isArray(h.users) ? h.users : [],
          audit: Array.isArray(h.audit) ? h.audit.slice() : [],
          settings: {
            landingTheme: ((Number(h.uiEpoch || 0) >= 691 || h.landingThemeExplicit) && h.landingTheme) ? h.landingTheme : 'clinic',
            landingThemeExplicit: Boolean(h.landingThemeExplicit),
            consoleTheme: (Number(h.uiEpoch || 0) >= 690 && h.consoleTheme) ? h.consoleTheme : 'foundation',
            uiEpoch: Number(h.uiEpoch || 0),
            system: h.system || {},
            globallyActivated: Boolean(h.globallyActivated),
            onboarding: { complete: Boolean(h.setup), step: 4 },
          },
          meta: {
            demoMode: Boolean(h.demoMode),
            globallyActivated: Boolean(h.globallyActivated),
          },
        },
        _headOnly: true,
        _hasLargeCollections: Boolean(h.hasLargeCollections),
        deltas: Array.isArray(h.deltas) ? h.deltas : [],
        _headDeltasTruncated: h.deltasComplete === false,
      };
      Object.defineProperty(headState, '_shardedManifest', { value: unwrapped, enumerable: false, configurable: true });
      Object.defineProperty(headState, '_activeShardKeys', { value: Array.isArray(unwrapped.shardKeys) ? unwrapped.shardKeys : [], enumerable: false, configurable: true });
      Object.defineProperty(headState, '_prevShardKeys', { value: Array.isArray(unwrapped.prevShardKeys) ? unwrapped.prevShardKeys : [], enumerable: false, configurable: true });
      return { driver: 'cloud-kv-redis', state: headState };
    }
  }
  if (unwrapped && unwrapped.format === CLOUD_GZIP_FORMAT && unwrapped.head && typeof unwrapped.head === 'object') {
    const h = unwrapped.head;
    return {
      driver: 'cloud-kv-redis',
      state: {
        setup: Boolean(h.setup),
        globallyActivated: Boolean(h.globallyActivated),
        rev: Number(unwrapped.rev || h.rev) || 0,
        rebuildRevision: Number(h.rebuildRevision) || 0,
        saved: unwrapped.saved || h.saved || null,
        org: h.org || null,
        devices: h.devices || {},
        devicePolicyInstalled: Boolean(h.devicePolicyInstalled),
        creds: h.creds || {},
        loginFailures: h.loginFailures || {},
        sessions: h.sessions || {},
        revokedSessions: h.revokedSessions || {},
        selfSignedOutSessions: h.selfSignedOutSessions || {},
        audit: Array.isArray(h.audit) ? h.audit.slice() : [],
        db: {
          users: Array.isArray(h.users) ? h.users : [],
          audit: Array.isArray(h.audit) ? h.audit.slice() : [],
          settings: {
            landingTheme: ((Number(h.uiEpoch || 0) >= 691 || h.landingThemeExplicit) && h.landingTheme) ? h.landingTheme : 'clinic',
            landingThemeExplicit: Boolean(h.landingThemeExplicit),
            consoleTheme: (Number(h.uiEpoch || 0) >= 690 && h.consoleTheme) ? h.consoleTheme : 'foundation',
            uiEpoch: Number(h.uiEpoch || 0),
            system: h.system || {},
            globallyActivated: Boolean(h.globallyActivated),
            onboarding: { complete: Boolean(h.setup), step: 4 },
          },
          meta: {
            demoMode: Boolean(h.demoMode),
            globallyActivated: Boolean(h.globallyActivated),
          },
        },
        _headOnly: true,
        _hasLargeCollections: Boolean(h.hasLargeCollections),
        deltas: Array.isArray(h.deltas) ? h.deltas : [],
        _headDeltasTruncated: h.deltasComplete === false,
      },
    };
  }
  /* Legacy values without an embedded head may enter device admission below.
     Clone their verified raw snapshot: a failed auth save must never leave
     an uncommitted approval in the shared decoded read-only cache. */
  return loadCloudState({ readOnly: false });
}

async function loadCloudState({ readOnly = false } = {}) {
  const stored = await readKvString(CLOUD_KEY);
  /* Upstash returns null for a missing key. Only that explicit result means a
     new installation; a network error or malformed value never looks empty. */
  if (stored === null || stored === undefined) {
    return { state: blankStore(), driver: 'cloud-kv-redis' };
  }
  let unwrapped = stored;
  try {
    for (let depth = 0; depth < 3 && typeof unwrapped === 'string'; depth++) {
      unwrapped = JSON.parse(unwrapped);
    }
  } catch {
    throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains malformed JSON; the online database was not reset.');
  }
  if (unwrapped && (unwrapped.format === CLOUD_SHARDED_FORMAT || unwrapped.format === CLOUD_GZIP_FORMAT)) assertHeadAudit(unwrapped.head);
  if (unwrapped && unwrapped.format === CLOUD_SHARDED_FORMAT) {
    const count = Number(unwrapped.shardCount) || 0;
    const digests = Array.isArray(unwrapped.shardDigests) ? unwrapped.shardDigests : [];
    if (unwrapped.snapshotDigest!==undefined && (typeof unwrapped.snapshotDigest!=='string' || !/^[a-f0-9]{64}$/.test(unwrapped.snapshotDigest)))
      throw new CloudStorageError('kv_invalid_state','The online snapshot fingerprint is malformed; nothing was replaced.');
    if (count < 1 || count > 64 || digests.length !== count) {
      throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains an invalid sharded online manifest; it was not replaced.');
    }
    const cacheKey = `sharded:${unwrapped.rev || 0}:${unwrapped.saved || ''}:${digests.join(',')}:${unwrapped.snapshotDigest || ''}`;
    if (_decodedCache && _decodedCache.cacheKey === cacheKey) {
      if (readOnly && _decodedCache.state) {
        const cached = _decodedCache.state;
        if (unwrapped.head && typeof unwrapped.head === 'object') {
          overlayAuthoritativeHead(cached, unwrapped.head, unwrapped.rev, unwrapped.saved);
        }
        Object.defineProperty(cached, '_shardedManifest', { value: unwrapped, enumerable: false, configurable: true });
        Object.defineProperty(cached, '_activeShardKeys', { value: Array.isArray(unwrapped.shardKeys) ? unwrapped.shardKeys : [], enumerable: false, configurable: true });
        Object.defineProperty(cached, '_prevShardKeys', { value: Array.isArray(unwrapped.prevShardKeys) ? unwrapped.prevShardKeys : [], enumerable: false, configurable: true });
        return { state: cached, driver: 'cloud-kv-redis' };
      }
      if (_decodedCache.rawJson) {
        const cloned = normalizeStore(JSON.parse(_decodedCache.rawJson));
        if (unwrapped.head && typeof unwrapped.head === 'object') {
          overlayAuthoritativeHead(cloned, unwrapped.head, unwrapped.rev, unwrapped.saved);
        }
        Object.defineProperty(cloned, '_shardedManifest', { value: unwrapped, enumerable: false, configurable: true });
        Object.defineProperty(cloned, '_activeShardKeys', { value: Array.isArray(unwrapped.shardKeys) ? unwrapped.shardKeys : [], enumerable: false, configurable: true });
        Object.defineProperty(cloned, '_prevShardKeys', { value: Array.isArray(unwrapped.prevShardKeys) ? unwrapped.prevShardKeys : [], enumerable: false, configurable: true });
        return { state: cloned, driver: 'cloud-kv-redis' };
      }
    }
    const shardKeys = Array.isArray(unwrapped.shardKeys) && unwrapped.shardKeys.length === count
      ? unwrapped.shardKeys
      : Array.from({ length: count }, (_, idx) => cloudShardKey(idx));
    const parts = await Promise.all(shardKeys.map((k) => readKvString(k)));
    let failedShardIdx = -1;
    for (let i = 0; i < count; i++) {
      if (typeof parts[i] !== 'string' || sha256Hex(parts[i]) !== digests[i]) {
        failedShardIdx = i;
        break;
      }
    }
    if (failedShardIdx >= 0) {
      const recovered = await recoverShardedCloudState(unwrapped, parts);
      if (recovered) {
        return {
          state: readOnly ? recovered : normalizeStore(JSON.parse(JSON.stringify(recovered))),
          driver: 'cloud-kv-redis',
        };
      }
      throw new CloudStorageError('kv_invalid_state', `CareLink KV shard ${failedShardIdx + 1} failed integrity verification; the online database was not replaced.`);
    }
    const rawJson = decodeCompressedEnvelopeToRaw(parts.join(''));
    if(unwrapped.snapshotDigest && sha256Hex(rawJson)!==unwrapped.snapshotDigest)
      throw new CloudStorageError('kv_invalid_state','The online snapshot fingerprint does not match; nothing was replaced.');
    let parsedObj;
    try { parsedObj = JSON.parse(rawJson); }
    catch { throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains malformed JSON; the online database was not reset.'); }
    const normalized = normalizeStore(parsedObj);
    if (unwrapped.head && typeof unwrapped.head === 'object') {
      overlayAuthoritativeHead(normalized, unwrapped.head, unwrapped.rev, unwrapped.saved);
    }
    Object.defineProperty(normalized, '_shardedManifest', { value: unwrapped, enumerable: false, configurable: true });
    Object.defineProperty(normalized, '_activeShardKeys', { value: shardKeys, enumerable: false, configurable: true });
    Object.defineProperty(normalized, '_prevShardKeys', { value: Array.isArray(unwrapped.prevShardKeys) ? unwrapped.prevShardKeys : [], enumerable: false, configurable: true });
    _decodedCache = {
      cacheKey,
      rawJson,
      state: readOnly ? normalized : normalizeStore(rawJson ? JSON.parse(rawJson) : parsedObj),
    };
    return { state: normalized, driver: 'cloud-kv-redis' };
  }
  if (unwrapped && unwrapped.format === CLOUD_GZIP_FORMAT && typeof unwrapped.data === 'string') {
    const cacheKey = `gzip:${sha256Hex(unwrapped.data)}`;
    if (_decodedCache && _decodedCache.cacheKey === cacheKey) {
      const cached = readOnly && _decodedCache.state
        ? _decodedCache.state
        : (_decodedCache.rawJson ? normalizeStore(JSON.parse(_decodedCache.rawJson)) : null);
      if (cached) {
        overlayAuthoritativeHead(cached, unwrapped.head, unwrapped.rev, unwrapped.saved);
        return { state: cached, driver: 'cloud-kv-redis' };
      }
    }
    const rawJson = decodeCompressedEnvelopeToRaw(unwrapped.data);
    let parsedObj;
    try { parsedObj = JSON.parse(rawJson); }
    catch { throw new CloudStorageError('kv_invalid_state', 'CareLink KV contains malformed JSON; the online database was not reset.'); }
    const normalized = normalizeStore(parsedObj);
    overlayAuthoritativeHead(normalized, unwrapped.head, unwrapped.rev, unwrapped.saved);
    _decodedCache = {
      cacheKey,
      rawJson,
      state: readOnly ? normalized : normalizeStore(JSON.parse(rawJson)),
    };
    return { state: normalized, driver: 'cloud-kv-redis' };
  }
  return { state: decodeCloudState(unwrapped), driver: 'cloud-kv-redis' };
}

function assertAuditSaveCapacity(state) {
  if(!Array.isArray(state?.audit) || state.audit.length>5000 ||
     (state.db?.audit!==undefined && (!Array.isArray(state.db.audit) || state.db.audit.length>5000)))
    throw new CloudStorageError('audit_retention_unavailable','Audit history needs authorized retention review. No online change was saved.');
}

async function saveCloudState(state, { ownerRecovery = false, onProgress = null } = {}) {
  /* A write is committed only by the session that owns the account lease. This
     runs before any shard, manifest or primary write. */
  await assertActingSessionOwnsLease();
  // Refuse before any shard, manifest or primary write. The legacy ring must
  // not make room by silently deleting retained audit entries.
  assertAuditSaveCapacity(state);
  state.saved = nowISO();
  const rawJson = JSON.stringify(state);
  const rawBytes = Buffer.byteLength(rawJson);
  // Never commit an envelope which the corresponding reader would reject.
  // This must happen before a root, manifest or shard write.
  if (rawBytes > MAX_CLOUD_STATE_BYTES)
    throw new CloudStorageError('kv_payload_too_large', 'The online database exceeds the safe readable size. Nothing was saved or replaced; retained accounts and records remain unchanged.');
  const headSnapshot = rawBytes > CLOUD_COMPRESS_THRESHOLD ? buildStateHead(state) : null;
  const encoded = rawBytes > CLOUD_COMPRESS_THRESHOLD ? zlib.gzipSync(Buffer.from(rawJson), { level: 6 }).toString('base64') : '';
  if (encoded.length > MAX_CLOUD_ENCODED_CHARS)
    throw new CloudStorageError('kv_payload_too_large', 'The compressed online database exceeds the safe readable size. Nothing was saved or replaced; retained accounts and records remain unchanged.');
  const serialized = rawBytes <= CLOUD_COMPRESS_THRESHOLD
    ? rawJson
    : JSON.stringify({
        format: CLOUD_GZIP_FORMAT,
        rev: state.rev || 0,
        saved: state.saved,
        head: headSnapshot,
        data: encoded,
      });

  const currentKvUrl = (kvConfig() && kvConfig().url) || '';
  const shouldShardDirectly = (ownerRecovery && Buffer.byteLength(serialized) > 256 * 1024) ||
    (Buffer.byteLength(serialized) > 900 * 1024
      && (Boolean(_shardedCapUrl && _shardedCapUrl === currentKvUrl) || (currentKvUrl && !isTestKvHost(currentKvUrl))));

  if (!shouldShardDirectly) {
    try {
      await commitCloudSnapshot(serialized, { timeoutMs: ownerRecovery ? 90000 : 10000 });
      if (rawBytes > CLOUD_COMPRESS_THRESHOLD) {
        const env = JSON.parse(serialized);
        _decodedCache = {
          cacheKey: `gzip:${sha256Hex(env.data)}`,
          rawJson,
          state: normalizeStore(JSON.parse(rawJson)),
        };
      }
      return;
    } catch (err) {
      const canFallbackToShards = Buffer.byteLength(serialized) > 900 * 1024
        && err && (err.code === 'kv_payload_too_large' || err.code === 'kv_write_failed' || err.code === 'kv_unavailable');
      if (!canFallbackToShards) throw err;
      _shardedCapUrl = currentKvUrl;
    }
  }

  /* Automatic Upstash Free-Tier fallback: shard the gzip base64 payload into
     write-once non-expiring 700 KB chunks written in parallel before committing
     the manifest key. Unique write nonces guarantee that concurrent or same-rev
     saves NEVER overwrite active shard keys in place, and zero TTL ensures active
     shards are never evicted by Redis volatile-lru or expired during quiet weeks. */
  let envelope = null;
  try { envelope = JSON.parse(serialized); } catch { envelope = null; }
  const b64 = envelope && envelope.format === CLOUD_GZIP_FORMAT && typeof envelope.data === 'string'
    ? envelope.data
    : zlib.gzipSync(Buffer.from(rawJson), { level: 6 }).toString('base64');
  const revTag = Number(state.rev) || 1;
  const writeNonce = `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  const prevShardKeys = Array.isArray(state._activeShardKeys) ? state._activeShardKeys : [];
  const retiredShardKeys = Array.isArray(state._prevShardKeys) ? state._prevShardKeys : [];
  // The reader supports up to 64 parts. Never retain only a prefix of the
  // previous generation: a truncated snapshot cannot be reconstructed.
  if(prevShardKeys.length>64 || prevShardKeys.some(k=>typeof k!=='string'||!k))
    throw new CloudStorageError('kv_invalid_state','The previous shard list is invalid; nothing was saved or replaced.');
  const shards = [];
  const shardKeys = [];
  const shardDigests = [];
  // For the interactive owner tool, smaller sequential uploads and a longer
  // timeout avoid saturating slow connections. Stay within the reader's 64-part
  // limit, the owner tool's conservative 16-part upload limit and the normal
  // maximum value size; no active key is modified here.
  const shardSize = ownerRecovery ? Math.max(128 * 1024, Math.ceil(b64.length / 16)) : CLOUD_SHARD_SIZE;
  if (shardSize > CLOUD_SHARD_SIZE) throw new CloudStorageError('kv_payload_too_large', 'The database is too large to save safely in 16 recovery shards. No recovery was committed.');
  for (let offset = 0, idx = 0; offset < b64.length; offset += shardSize, idx++) {
    const part = b64.slice(offset, offset + shardSize);
    shards.push(part);
    shardKeys.push(cloudShardKey(idx, revTag, writeNonce));
    shardDigests.push(sha256Hex(part));
  }
  if (ownerRecovery) {
    for (let idx = 0; idx < shards.length; idx++) {
      try { await writeKvString(shardKeys[idx], shards[idx], { timeoutMs: 90000 }); }
      catch (err) {
        if (err && err.name === 'CloudStorageError') err.message = `Upload part ${idx + 1} of ${shards.length} failed before the password change was committed. ${err.message}`;
        throw err;
      }
      if (typeof onProgress === 'function') onProgress(idx + 1, shards.length);
    }
  } else {
    await Promise.all(shards.map((part, idx) => writeKvString(shardKeys[idx], part)));
  }
  const headObj = headSnapshot || buildStateHead(state);
  const keepPrev = prevShardKeys.filter((k) => !shardKeys.includes(k));
  let manifestPayload = JSON.stringify({
    format: CLOUD_SHARDED_FORMAT,
    shardCount: shards.length,
    shardKeys,
    shardDigests,
    snapshotDigest: sha256Hex(rawJson),
    ...(keepPrev.length ? { prevShardKeys: keepPrev } : {}),
    saved: state.saved,
    rev: revTag,
    head: headObj,
  });
  if (Buffer.byteLength(manifestPayload) > CLOUD_SHARD_SIZE) {
    manifestPayload = JSON.stringify({
      format: CLOUD_SHARDED_FORMAT,
      shardCount: shards.length,
      shardKeys,
      shardDigests,
      snapshotDigest: sha256Hex(rawJson),
      ...(keepPrev.length ? { prevShardKeys: keepPrev } : {}),
      saved: state.saved,
      rev: revTag,
      head: { ...headObj, users: [] },
    });
  }
  await commitCloudSnapshot(manifestPayload, { timeoutMs: ownerRecovery ? 90000 : 10000 });
  Object.defineProperty(state, '_activeShardKeys', { value: shardKeys, enumerable: false, configurable: true });
  Object.defineProperty(state, '_prevShardKeys', { value: keepPrev, enumerable: false, configurable: true });
  _decodedCache = {
    cacheKey: `sharded:${revTag}:${state.saved}:${shardDigests.join(',')}:${sha256Hex(rawJson)}`,
    rawJson,
    state: normalizeStore(JSON.parse(rawJson)),
  };
  /* Best-effort cleanup of retired shard keys from 2 writes ago (keep prevShardKeys
     from 1 write ago intact so in-flight readers and lagging Read Replicas never race). */
  const keysToDelete = new Set(retiredShardKeys.filter((k) => !shardKeys.includes(k) && !keepPrev.includes(k)));
  if (revTag > 2) {
    const oldRev = revTag - 2;
    for (let idx = 0; idx < shards.length + 2; idx++) {
      keysToDelete.add(cloudShardKey(idx, oldRev));
    }
  }
  if (keysToDelete.size > 0) {
    Promise.all([...keysToDelete].map((k) => deleteKvKey(k))).catch(() => {});
  }
}

async function saveCloudAuthMetadata(state) {
  const mf = state && state._shardedManifest;
  if (mf && mf.format === CLOUD_SHARDED_FORMAT && mf.head && typeof mf.head === 'object') {
    assertAuditSaveCapacity(state);
    const updatedHead = {
      ...mf.head,
      creds: state.creds || mf.head.creds || {},
      devices: state.devices || {},
      devicePolicyInstalled: Boolean(state.devicePolicyInstalled),
      loginFailures: state.loginFailures || {},
      sessions: state.sessions || {},
      revokedSessions: state.revokedSessions || {},
      selfSignedOutSessions: state.selfSignedOutSessions || {},
      // A head-only login can append events not yet present in any shard.
      // Keeping only the last 100 would silently erase earlier head events.
      audit: state.audit,
    };
    const nextManifest = {
      ...mf,
      head: updatedHead,
    };
    const encodedManifest=JSON.stringify(nextManifest);
    if(Buffer.byteLength(encodedManifest)>CLOUD_SHARD_SIZE)
      throw new CloudStorageError('audit_retention_unavailable','Authentication metadata is too large to preserve safely. No online change was saved; arrange authorized retention review.');
    await commitCloudSnapshot(encodedManifest);
    Object.defineProperty(state, '_shardedManifest', { value: nextManifest, enumerable: false, configurable: true });
    if (_decodedCache && _decodedCache.state) {
      _decodedCache.state.devices = updatedHead.devices;
      _decodedCache.state.devicePolicyInstalled = updatedHead.devicePolicyInstalled;
      _decodedCache.state.creds = updatedHead.creds;
      _decodedCache.state.loginFailures = updatedHead.loginFailures;
      _decodedCache.state.sessions = updatedHead.sessions;
      _decodedCache.state.revokedSessions = updatedHead.revokedSessions;
      _decodedCache.state.selfSignedOutSessions = updatedHead.selfSignedOutSessions;
      _decodedCache.state.audit = Array.isArray(_decodedCache.state.audit) ? _decodedCache.state.audit : [];
      for (const entry of updatedHead.audit) {
        if (entry && !_decodedCache.state.audit.some((a) => a && a.hash === entry.hash)) _decodedCache.state.audit.push(entry);
      }
    }
    return;
  }
  await saveCloudState(state);
}

function appendServerAudit(state, actor, action, entity, entityId, detail, meta = {}) {
  state.audit = state.audit || [];
  const prevHash = state.audit.length ? state.audit[state.audit.length - 1].hash : 'GENESIS';
  const entry = {
    seq: state.audit.length + 1,
    ts: nowISO(),
    actor: actor || 'system',
    action,
    entity: entity || '-',
    entityId: entityId || '-',
    detail: detail || '',
    meta,
    prevHash,
  };
  entry.hash = sha256Hex(`${entry.seq}|${entry.ts}|${entry.actor}|${entry.action}|${entry.entity}|${entry.entityId}|${entry.detail}|${entry.prevHash}`).slice(0, 16);
  state.audit.push(entry);
  if (state.db && Array.isArray(state.db.audit)) state.db.audit.push(entry);
  return entry;
}

const PATIENT_LINKED_COLLECTIONS = new Set([
  'patients', 'visits', 'pdcas', 'pdcaDiscussions', 'patientConditions', 'support', 'supportIssues',
  'documents', 'requests', 'transactions', 'adminOpsPayg', 'concerns', 'encounters', 'referrals', 'clinicalRx', 'omahaPlans',
  ...careWorkflow.OWNED, 'hardcopyBatches', 'homestays',
  'careResidents', 'formRecords', 'mcmNotes', 'tbRequests', 'tbDispenses', 'intlPdcaDossiers', 'urgentCases', 'workspaceDrafts',
]);
const COUNTY_AREA_SCOPED_COLLECTIONS = new Set(['waitingList']);
const WAITING_LIST_READ_ROLES = new Set([
  'caregiver', 'coordinator', 'chw', 'mcm', 'nurse', 'liaison', 'homestay', 'countyadmin', 'assistant',
]);
const WAITING_LIST_WRITE_ROLES = new Set(['countyadmin', 'assistant', 'mcm', 'coordinator', 'caregiver']);
const URGENT_CASE_READ_ROLES = new Set([
  'mcm', 'nurse', 'liaison', 'depthead', 'countyadmin', 'finance', 'procurement', 'auditor', 'director', 'president',
  'program.admin', 'chief', 'assistant', 'caregiver', 'coordinator', 'homestay', 'me',
]);
const URGENT_CASE_WRITE_ROLES = new Set(['mcm', 'countyadmin', 'finance', 'liaison', 'depthead', 'program.admin', 'chief']);
const GLOBAL_DATA_ROLES = new Set(['chief', 'president', 'director', 'program.admin', 'auditor', 'hr']);
const GLOBAL_MESSAGE_ROLES = new Set(['chief', 'director', 'program.admin', 'program.assistant', 'president']);
const FINANCIAL_DATA_ROLES = new Set(['finance', 'procurement', 'countyadmin', 'director', 'president', 'program.admin', 'auditor']);
const CLINICAL_READ_ROLES = new Set([
  'countyadmin', 'assistant', 'caregiver', 'coordinator', 'chw', 'mcm', 'liaison', 'nurse', 'homestay',
]);
const AREA_SCOPED_ROLES = new Set(['caregiver', 'chw', 'coordinator']);
const CLINICAL_WRITE_ROLES = new Set(['countyadmin', 'assistant', 'caregiver', 'chw', 'mcm', 'nurse', 'homestay']);

/* Coordinators prepare scoped PDCAs and need the care history, not patient
   finance or hospital expense approval privileges. Never add them to the
   general clinical write set just to allow the new command endpoint. */
const COORDINATOR_CLINICAL_READ = new Set(['patients','visits','pdcas','pdcaDiscussions','patientConditions','support',
  'supportIssues','documents','encounters','clinicalRx','omahaPlans','formRecords',...careWorkflow.OWNED]);
function authorizedDossier(record, db) {
  if (!record?.sharedAt || !record.authorizedRevisionId) return false;
  const version = (db.careReviewRevisions || []).find(r=>r.id===record.authorizedRevisionId);
  return Boolean(version && version.event==='authorized' && version.reviewId===record.reviewId &&
    version.patientId===record.patientId && version.cycleId===record.cycleId && version.by===record.authorizedBy &&
    JSON.stringify(version.fields)===JSON.stringify(record.fields));
}
/* Legacy inventory rows are the Foundation's physical asset register. Until a
   server-owned equipment command owns them, only the roles whose current
   account carries `inventory.manage` may change a row, and an explicit account
   denial always wins over a role grant. Quantities are held work: a silent
   refusal could lose a genuine adjustment, so the refusal names the reason. */
const INVENTORY_WRITE_ROLES = new Set(['chief', 'countyadmin', 'mediahead', 'procurement', 'procure', 'it', 'admin']);
/* Roles that may see the asset register at all, from the client catalogue's
   inventory.view. A view-only role gets the row without the device identifier
   and monetary value, which the register's own on-screen notice says are kept
   on the office host rather than published with the application. */
const INVENTORY_VIEW_ROLES = new Set(['chief', 'countyadmin', 'assistant', 'mediahead', 'procurement', 'procure', 'vehicle', 'program.admin', 'program.assistant', 'it', 'admin']);
const INVENTORY_SENSITIVE_FIELDS = ['serial', 'value', 'imei', 'plate', 'chassis', 'regNo', 'registration'];

/* Resolve the current account and its permission override once, so every
   capability check below reads the same record. Returns null when the caller
   is not a resolvable, current account or when the override is unreadable —
   a malformed override is never permission. */
function capabilityAccount(state, sess) {
  const scope = principalScope(state, sess);
  // Match the equipment-ledger contract: an unresolved identity is not staff.
  if (!scope.userId || !scope.username) return null;
  const user=uniqueScopeAccount(state,scope);
  if (!user) return null;
  const overrides = user.permOverrides;
  if(!validClinicalOverrides(overrides))return null;
  const deny = overrides?.deny, grant = overrides?.grant;
  return { scope, deny: deny || [], grant: grant || [] };
}
/* An explicit denial always wins, including a wildcard; a grant cannot by
   itself lift a role that never held the capability unless the collection is
   delegated on purpose. */
function capabilityAllowed(account, cap, roles, { delegable = false } = {}) {
  if (!account) return false;
  const covers = p => p === cap || p === `${cap.split('.')[0]}.*` || p === '*';
  if (account.deny.some(covers)) return false;
  if (roles.has(account.scope.roleId)) return true;
  return delegable && account.grant.some(covers);
}
function inventoryWriteAllowed(state, sess) {
  return capabilityAllowed(capabilityAccount(state, sess),
    'inventory.manage', INVENTORY_WRITE_ROLES, { delegable: true });
}
function inventoryView(state, sess) {
  const account = capabilityAccount(state, sess);
  // Preserve the established read path for a genuinely legacy chief who has
  // no user row, but not for malformed or ambiguous retained identities.
  const legacyChief = !account && chiefCollectionAllowed(state,sess,'inventory.manage');
  const manage = legacyChief || capabilityAllowed(account, 'inventory.manage', INVENTORY_WRITE_ROLES, { delegable: true });
  const view = legacyChief || (Boolean(account) && !account.deny.some(p=>p==='*' || p==='inventory.*' || p==='inventory.view') &&
    (manage || capabilityAllowed(account,'inventory.view',INVENTORY_VIEW_ROLES,{delegable:true})));
  return { view, manage, account };
}

/* Non-patient collections the generic patch path must not leave open. Each is
   bound to the capability the application already uses to govern that screen,
   read from the client's own RBAC catalogue so the two cannot drift apart.
   Without this, any signed-in role could rewrite staff, budgets, leave
   decisions, publications and the public request queues. */
/* A collection whose rows are private to the person who owns them. There is no
   role that may read another person's rows, so this is deliberately NOT a
   capability: `team.view` is granted to every role by org_teams.js, and listing
   it here claimed a protection that did not exist. */
const OWNER_ONLY = 'owner.only';
/* Collections where any person may create and maintain their OWN row, while the
   governing capability is what lets someone touch another person's. Dual
   control is initiated by any person and countersigned by an authorised
   approver, so requiring the approver capability to open a request would lock
   out the very people the process is for. */
const SELF_SERVICE_COLLECTIONS = new Set(['approvals']);
const COLLECTION_CAPABILITY = new Map([
  ['libraryItems', 'library.manage'], ['libraryBorrows', 'library.manage'], ['borrowRequests', 'library.manage'],
  ['interns', 'intern.manage'],
  ['ohsIncidents', 'ohs.manage'], ['ohsChecks', 'ohs.manage'],
  ['indicators', 'indicator.manage'], ['dataElements', 'indicator.manage'],
  ['leaveRequests', 'hr.leave.approve'], ['leaveCover', 'hr.leave.approve'],
  ['employees', 'hr.manage'],
  ['budgets', 'finance.budget.manage'],
  /* A document is uploaded by the field roles and read by media/pr plus the
     clinical readers; the client already gates the upload action on
     `media.upload` and the media screens on `media.view`, but the generic
     endpoint let any signed-in role forge a document row - including one marked
     `publication:'approved'` - for any patient in its own scope. The upload
     capability is the one the client actually uses, so it governs the write.
     Reading stays on patient scope: widening it to unlinked documents is the
     sharing model that item 3 defers to the storage/scanner decision. */
  ['documents', 'media.upload'],
  ['announcements', 'media.publish'], ['publications', 'media.publish'], ['mediaProjects', 'media.publish'],
  ['enquiries', 'pr.publish'], ['stakeholders', 'pr.publish'],
  ['meetings', 'meeting.manage'],
  ['adminOpsSuppliers', 'procurement.manage'], ['adminOpsSocieties', 'procurement.manage'],
  ['handoverPartners', 'team.manage'],
  /* Admin-operations ledgers hold transport, statutory, utility, operating and
     monthly/annual figures; they belong to the finance view, not to everyone. */
  ['adminOpsTransport', 'finance.view'], ['adminOpsStatutory', 'finance.view'],
  ['adminOpsUtilities', 'finance.view'], ['adminOpsOpEx', 'finance.view'],
  ['adminOpsMonthlyReports', 'finance.view'], ['adminOpsAnnualBudgets', 'finance.view'],
  ['costStandards', 'cost.ledger'],
  ['vehicles', 'vehicle.view'], ['trips', 'vehicle.view'],
  ['kbDocs', 'library.read'],
  ['targets', 'report.targets.view'],
  ['welfareActivities', 'welfare.view'],
  /* Owned per person: the owner-keeping rule leaves each person their own row. */
  ['scheduleDrafts', OWNER_ONLY],
  /* Dual control is initiated by any person and countersigned by an authorised
     approver, so the collection follows the approver capability rather than
     every role. The owner rule keeps a requester's own request visible. */
  ['approvals', 'finance.budget.manage'],
]);
const COLLECTION_CAPABILITY_ROLES = (() => {
  const table = {
    'library.manage': ['mediahead', 'program.admin', 'it'],
    'intern.manage': ['countyadmin', 'mcm', 'hr', 'program.admin', 'program.assistant'],
    'ohs.manage': ['countyadmin', 'hr', 'welfare', 'program.admin'],
    'indicator.manage': ['chief', 'me', 'program.admin', 'intldata'],
    'hr.leave.approve': ['director', 'countyadmin', 'hr', 'depthead'],
    'hr.manage': ['hr'],
    'finance.budget.manage': ['countyadmin', 'finance'],
    'media.publish': ['mediahead'],
    /* The client gates a document upload on this capability, so it is the
       uploaders - field roles and the nurses - who may create a document row,
       not whatever role happened to be signed in. */
    'media.upload': ['caregiver', 'chw', 'liaison', 'nurse'],
    'pr.publish': ['pr'],
    'meeting.manage': ['assistant', 'mediahead'],
    'procurement.manage': ['procurement'],
    'team.manage': ['chief', 'director', 'countyadmin', 'hr', 'program.admin'],
    /* Operational, financial and governance collections that the client
       already gates but the state read did not. */
    'finance.view': ['president', 'director', 'countyadmin', 'finance', 'procurement', 'auditor', 'program.admin'],
    /* costing.js treats cost.ledger and finance.view as interchangeable at
       every read site, so they are kept identical here or a role could read
       the ledger on one path and not the other. */
    'cost.ledger': ['president', 'director', 'countyadmin', 'finance', 'procurement', 'auditor', 'program.admin'],
    'vehicle.view': ['countyadmin', 'vehicle'],
    'library.read': ['mcm', 'nurse', 'mediahead', 'me', 'pr', 'depthead', 'program.admin', 'program.assistant', 'it', 'intldata', 'program'],
    'exec.agenda': ['president', 'director', 'program.admin', 'program.assistant', 'program'],
    'report.targets.view': ['chief', 'president', 'director', 'countyadmin', 'coordinator', 'mcm', 'mediahead', 'finance', 'me', 'auditor', 'hr', 'pr', 'depthead', 'program.admin', 'program.assistant', 'it', 'homestay', 'intldata'],
    'welfare.view': ['countyadmin', 'hr', 'welfare'],
    /* org_teams.js grants team.view to every role ("Everyone may see who
       covers their ministry area and when"), so this is not a confidentiality
       gate. It is listed because the table must never silently resolve a
       capability to an empty role set, which is how schedule drafts and
       approvals became unreadable and unwritable by the people who own them. */
    'team.view': ['caregiver', 'coordinator', 'mcm', 'intl.medical', 'countyadmin',
      'finance', 'assistant', 'director', 'chief', 'president', 'hr', 'depthead',
      'mediahead', 'me', 'pr', 'it', 'auditor', 'procurement', 'program.admin',
      'program.assistant', 'intldata', 'homestay', 'vehicle', 'welfare', 'nurse'],
  };
  const out = new Map();
  for (const [cap, roles] of Object.entries(table)) out.set(cap, new Set(roles));
  return out;
})();
/* The Chief System Administrator holds the system-administration superset
   (user/role/org/system config) rather than every departmental capability in
   the client catalogue. The fallback below still respects account denials and
   refuses malformed or ambiguous retained identities. */
const SYSTEM_ADMIN_ROLES = new Set(['chief']);
/* Paper-form authority, derived from the client catalogue's own grants.
   `form.create` is who may enter a paper form; `form.verify` is who may attest
   it against the original. They are deliberately different sets: a caregiver
   enters forms and cannot verify them. */
const FORM_CREATE_ROLES = new Set(['assistant', 'caregiver', 'chw', 'liaison', 'mcm', 'nurse']);
const FORM_VERIFY_ROLES = new Set(['assistant', 'chief', 'coordinator', 'countyadmin', 'mcm', 'nurse']);
/* `submitted` means *awaiting* verification, not verified. Treating the two as
   one state is what let submitted -> verified skip every authority branch. */
const FORM_VERIFIED_STATUSES = new Set(['verified']);
const FORM_ATTEST_FIELDS = ['verifiedBy', 'verifiedAt', 'verification'];

/* The narrow denial check this replaces only caught an explicit account-level
   `form.create` deny. A role without `form.verify` could still write
   `status:'verified'` and have the store accept an attestation the person had
   no authority to make. Returns a refusal reason, or '' when allowed. */
function formAuthorityRefusal(state, sess, patch) {
  if (!patch || patch.c !== 'formRecords') return '';
  const scope = principalScope(state, sess);
  const current = (Array.isArray(state.db?.formRecords) ? state.db.formRecords : [])
    .find((r) => r && String(r.id) === String(patch.id));
  const next = { ...(current || {}), ...(patch.set || {}) };
  /* An explicit account denial always wins, whatever the role would allow. */
  const account = (Array.isArray(state.db?.users) ? state.db.users : [])
    .find((u) => u && String(u.username || '').toLowerCase() === scope.username);
  const overrides = account?.permOverrides;
  const malformed = overrides != null && (typeof overrides !== 'object' || Array.isArray(overrides));
  const denied = overrides?.deny;
  const deniedList = Array.isArray(denied) ? denied : [];
  const malformedDeny = denied != null && !Array.isArray(denied);
  const denies = (cap) => malformed || malformedDeny
    || deniedList.some((d) => d === cap || d === 'form.*' || d === '*');

  const wasVerified = Boolean(current && FORM_VERIFIED_STATUSES.has(String(current.status)));
  const becomesVerified = FORM_VERIFIED_STATUSES.has(String(next.status));
  /* Touching an attestation field is the attestation, whatever the status says
     in the same patch. */
  const writesAttestation = Object.keys(patch.set || {}).some((k) => FORM_ATTEST_FIELDS.includes(k));
  if (patch.del) {
    /* Only an account that may verify may remove an already-verified record.
       Discarding an unverified one is still an act of entering paper forms, so
       it needs form.create - a plain allowed delete would otherwise let a
       restricted account erase a draft it may no longer touch. */
    if (wasVerified) {
      return denies('form.verify') || !FORM_VERIFY_ROLES.has(scope.roleId) ? 'form_verify_required' : '';
    }
    return denies('form.create') || !FORM_CREATE_ROLES.has(scope.roleId) ? 'form_create_denied' : '';
  }
  if (wasVerified || becomesVerified || writesAttestation) {
    // Editing content under an existing attestation is also a verification
    // decision, even when status and signature fields are left unchanged.
    if (denies('form.verify') || !FORM_VERIFY_ROLES.has(scope.roleId)) return 'form_verify_required';
    return '';
  }
  /* New or draft/returned entry needs form.create. */
  if (!current || ['draft', 'returned'].includes(String(current.status))) {
    if (denies('form.create') || !FORM_CREATE_ROLES.has(scope.roleId)) return 'form_create_denied';
  }
  return '';
}

/* Generic hosted approvals are paused below: retained client-authored rows
   cannot establish historical authorship or independent consent. */

/* ------------------------------------------------------------------ *
 * Durable idempotency receipts for the generic patch path
 *
 * The clinical command path has had actor-bound, digest-bound receipts for a
 * while; the generic `PUT /api/state` had none, so a response lost after the
 * commit left the client's held work "unknown" with no way to find out whether
 * it landed. Replaying it duplicated the rows. These are the same rules the
 * clinical path uses, applied to a batch:
 *
 *   - the identifier is chosen by the client before sending, so a retry reuses
 *     it rather than minting a new operation;
 *   - the receipt records the actor and a digest of the batch, so the same id
 *     with different content - or from a different account - is a conflict, not
 *     a silent replay;
 *   - a duplicate returns the recorded outcome, never a second application.
 *
 * The table is server-owned (clients cannot patch it) and bounded, so it
 * cannot be used to grow the state without limit.
 * ------------------------------------------------------------------ */
/* Capacity fails closed: no receipt is silently evicted. Operators need a
   reviewed retention/recovery procedure before the limit is reached. */
const STATE_WRITE_RECEIPT_MAX = 5000;
const STATE_WRITE_ID = /^[A-Za-z0-9_-]{12,100}$/;

function validStateWriteReceipts(db,revision) {
  const rows=db.stateWriteReceipts;
  if(rows===undefined)return true;
  if(!Array.isArray(rows) || rows.length>STATE_WRITE_RECEIPT_MAX ||
     !Number.isSafeInteger(revision) || revision<0)return false;
  const ids=new Set();
  for(const r of rows){
    if(!r || typeof r!=='object' || Array.isArray(r) || typeof r.id!=='string' || !STATE_WRITE_ID.test(r.id) ||
       ids.has(r.id) || typeof r.actor!=='string' || !r.actor ||
       typeof r.digest!=='string' || !/^[a-f0-9]{64}$/.test(r.digest) ||
       !Number.isSafeInteger(r.commitRev) || r.commitRev<0 || r.commitRev>revision || typeof r.at!=='string' ||
       (Object.hasOwn(r,'baseRev') && r.baseRev!==null &&
        (!Number.isSafeInteger(r.baseRev) || r.baseRev<0 || r.baseRev>=r.commitRev)))return false;
    if(Object.hasOwn(r,'results')) {
      // Corruption in any retained receipt must pause new writes too, not only
      // a retry of the damaged ID. Validate without rewriting the stored row.
      if(!Array.isArray(r.results) || r.results.length>MAX_PATCHES_PER_WRITE ||
         !stateWriteReceiptResponse(r,r.results.length))return false;
    } else if(!Number.isSafeInteger(r.applied) || r.applied<0 ||
              !Number.isSafeInteger(r.rejected) || r.rejected<0 ||
              r.applied+r.rejected>MAX_PATCHES_PER_WRITE || Object.hasOwn(r,'transformed'))return false;
    ids.add(r.id);
  }
  return true;
}

/* Retain only indexed outcomes, never patch contents. Older receipts contain
   counts only, which cannot safely prove per-row results. */
function stateWriteReceiptResponse(receipt,count) {
  if(!Array.isArray(receipt.results) || receipt.results.length!==count ||
     !Array.isArray(receipt.rejected) || !Array.isArray(receipt.transformed))return null;
  const refused=new Map(),changed=new Map(),seen=new Set();
  for(const row of receipt.rejected){
    if(!row || !Number.isSafeInteger(row.index) || row.index<0 || row.index>=count ||
       typeof row.reason!=='string' || !row.reason || refused.has(row.index))return null;
    refused.set(row.index,row.reason);
  }
  for(const row of receipt.transformed){
    if(!row || !Number.isSafeInteger(row.index) || row.index<0 || row.index>=count ||
       row.reason!=='server_changed_value' || refused.has(row.index) || changed.has(row.index))return null;
    changed.set(row.index,row.reason);
  }
  for(const row of receipt.results){
    if(!row || !Number.isSafeInteger(row.index) || row.index<0 || row.index>=count || seen.has(row.index))return null;
    seen.add(row.index);
    if(refused.has(row.index) ? row.status!=='rejected' || row.reason!==refused.get(row.index) :
       changed.has(row.index) ? row.status!=='transformed' || row.reason!==changed.get(row.index) :
       row.status!=='processed' || Object.hasOwn(row,'reason'))return null;
  }
  // Whitelist output fields even if retained storage has unexpected fields.
  return {ok:true,duplicate:true,refreshRequired:true,rev:receipt.commitRev,saved:receipt.at,
    results:receipt.results.map(({index,status,reason})=>reason?{index,status,reason}:{index,status}),
    rejected:receipt.rejected.map(({index,reason})=>({index,reason})),
    transformed:receipt.transformed.map(({index,reason})=>({index,reason})),patches:[]};
}

// Chief fallback supports legacy installations with no chief user row, but
// never overrides an explicit/malformed denial or an ambiguous retained ID.
function chiefCollectionAllowed(state,sess,cap) {
  const scope=principalScope(state,sess);
  if(!SYSTEM_ADMIN_ROLES.has(scope.roleId) || !scope.userId || !scope.username)return false;
  const users=state.db?.users;
  if(users!==undefined && !Array.isArray(users))return false;
  const rows=users||[],names=rows.filter(u=>u && String(u.username||'').toLowerCase()===scope.username),
    ids=rows.filter(u=>u && u.id!=null && String(u.id)===scope.userId);
  if(!names.length && !ids.length)return true; // legacy chief predating user rows
  const user=uniqueScopeAccount(state,scope);
  if(!user || !validClinicalOverrides(user.permOverrides))return false;
  return !(user.permOverrides?.deny||[]).some(p=>p==='*' || p==='system.*' || p===cap || p===`${cap.split('.')[0]}.*`);
}

/* Audience rules follow the stored nested client model; unknown and legacy
   absent rules fail closed until an authorized migration classifies them. */
function noticeReaches(state, notice, scope, account) {
  if (!notice || typeof notice !== 'object' || Array.isArray(notice) || !account ||
      account.status !== 'active' || account.active === false || account.unconfirmed) return false;
  const a = notice.audience && typeof notice.audience === 'object' && !Array.isArray(notice.audience)
    ? notice.audience : typeof notice.audience === 'string' ? notice : null;
  if (!a) return false;
  const valid = x => typeof x === 'string' && x.length > 0;
  switch (a.audience) {
    case 'everyone': return true;
    case 'county': return valid(a.countyId) && a.countyId === scope.countyId;
    case 'department': return valid(a.departmentId || a.dept) && (a.departmentId || a.dept) === (account.departmentId || account.dept);
    case 'role': return valid(a.roleId) && a.roleId === scope.roleId;
    case 'people': return Array.isArray(a.userIds) && a.userIds.every(valid) && (a.userIds.includes(scope.userId) || a.userIds.includes(scope.username));
    case 'area': {
      if (!valid(a.areaId) || !Array.isArray(state.db?.patients)) return false;
      const patients=state.db.patients;
      return patients.some(p => p && p.areaId === a.areaId && p.caregiverId === scope.userId) ||
        (scope.roleId === 'coordinator' && Array.isArray(account.areaIds) && account.areaIds.includes(a.areaId)) ||
        (scope.roleId === 'mcm' && patients.some(p => p && p.areaId === a.areaId && p.countyId === scope.countyId));
    }
    default: return false;
  }
}

// These names are server metadata, never client database collections. Preserve
// any legacy values at rest but do not acknowledge or disclose browser patches.
const SERVER_STATE_ONLY = new Set(['sessions','revokedSessions','loginFailures','deltas','mergeJournal',
  'presence','weatherCache','activations','emergencies','masterImports','selfSignedOutSessions']);
const SERVER_OWNED_CLIENT_BLOCK = new Set(['devices','devicesPending','devicePolicyInstalled','creds','credentialExports','passwordVault','system','config','reactivationPack','referralSeatPacks','mailboxes','equipmentLoanLedger','workspaceFlowLedger','soapCommandReceipts','sourceReviewAccess','sourceReviewFlags','syncReceiptTrial','syncBatchTrial','syncDeviceBatchTrial','syncWriteReceipts','stateWriteReceipts','stateDeleteTombstones']);
function collectionWriteRefusal(state, sess, collection, patch = null) {
  if(SERVER_STATE_ONLY.has(collection))return 'server_state_not_client_owned';
  const cap = COLLECTION_CAPABILITY.get(collection);
  if (!cap) return '';
  if (cap === OWNER_ONLY) {
    // scheduleDrafts uses userId as its owner. Never authorize from the
    // client-provided before image, and require both existing and proposed
    // owners to match. A hidden collision or malformed collection fails closed.
    const scope=principalScope(state,sess),rows=state.db?.[collection];
    if(!scope.userId || !patch || typeof patch.id!=='string' || !patch.id ||
       (rows!==undefined && !Array.isArray(rows)))return 'collection_authority_required';
    const matches=(rows||[]).filter(r=>r && r.id!=null && String(r.id)===patch.id);
    if(matches.length>1 || (matches.length===1 && matches[0].id!==patch.id))return 'collection_authority_required';
    const current=matches[0],proposed={...(current||{}),...safeObject(patch.set)};
    if((current && current.userId!==scope.userId) || proposed.userId!==scope.userId ||
       (Object.hasOwn(patch.set||{},'id') && patch.set.id!==patch.id))return 'collection_authority_required';
    return '';
  }
  /* Recognise the system administrator from the resolved session role, so a
     legacy installation whose chief predates the users collection is still
     administered by its own chief. An explicit denial still wins below. */
  const scope = principalScope(state, sess);
  if (SYSTEM_ADMIN_ROLES.has(scope.roleId))
    return chiefCollectionAllowed(state,sess,cap) ? '' : 'collection_authority_required';
  const account = capabilityAccount(state, sess);
  const roles = COLLECTION_CAPABILITY_ROLES.get(cap) || new Set();
  if (capabilityAllowed(account, cap, roles)) return '';
  /* A person may always act on their own row in a self-service collection, but
     never on somebody else's - so an initiator can open a request and an
     approver still needs the capability to countersign it. */
  if (SELF_SERVICE_COLLECTIONS.has(collection) && patch) {
    const row = patch.set || patch.before || {};
    if ([row.requestedBy, row.userId, row.ownerId]
      .some(v => v != null && String(v) === scope.userId)) return '';
  }
  return 'collection_authority_required';
}

function clinicalPatchPolicy(patch, db, sess) {
  const current=(Array.isArray(db[patch.c])?db[patch.c]:[]).find(r=>r?.id===patch.id);
  const set=safeObject(patch.set), next={...(current||{}),...set};
  // An ordinary field patch is not a patient-identity correction workflow.
  // Even two patients in the same user's scope must not have their clinical
  // history silently reassigned. Preserve existing rows for a reviewed repair.
  if(['visits','formRecords','encounters','omahaPlans'].includes(patch.c)) {
    if(patch.del)return 'clinical_history_retained';
    if ((Object.hasOwn(set,'id') && set.id!==patch.id) ||
        (current && Object.hasOwn(set,'patientId') && set.patientId!==current.patientId))
      return 'clinical_identity_review_required';
  }
  if(devotionRules.OWNED.includes(patch.c)) return 'devotion_command_required';
  // Legacy quality waivers contain arbitrary source descriptions and reasons.
  // They cannot be accepted as unscoped client patches or trusted decisions.
  if(patch.c==='dqIssues') return 'quality_command_required';
  if(careWorkflow.OWNED.includes(patch.c)||patch.c==='pdcas') return 'clinical_command_required';
  if(patch.c==='calendarEvents' && (current?.careReviewId || next.careReviewId || /pdca/i.test(String(current?.kind||'')+String(next.kind||'')) || next.source==='care-review')) return 'clinical_command_required';
  if(patch.c!=='patients') return '';
  // An un-enrolled or malformed patient can still have drafts, evidence or
  // history. Generic sync cannot establish that deletion is safe; retain all
  // patient rows until an authorized correction/retention workflow exists.
  if(patch.del)return 'clinical_history_retained';
  if(Object.hasOwn(set,'id') && set.id!==patch.id) return 'immutable_patient_identity';
  const locked=['careCycleId','cycleStartedAt','enrolledAt','enrolDate','enrolledBy','enrolledDecisionAt','enrolmentOfficeConfirmed',
    'discharge','dischargedAt','dischargedBy','dischargeEvidence','dischargeSummary','carePlan','assessmentKind'];
  if(locked.some(k=>Object.hasOwn(set,k)&&!(k==='assessmentKind'&&!current&&set[k]==='new')&&(current||set[k]!=null&&set[k]!=='')&&JSON.stringify(set[k])!==JSON.stringify(current?.[k]))) return 'clinical_command_required';
  if(current && careRules.supported(current)) {
    if(['intake','countyId','areaId','nationalId'].some(k=>Object.hasOwn(set,k)&&JSON.stringify(set[k])!==JSON.stringify(current[k])))return 'clinical_history_retained';
    if(Object.hasOwn(set,'status')&&set.status!==current.status) {
      const transition=current.status==='active'||current.status==='extension'
        ? set.status==='discharge_recommended' && ['mcm','caregiver','coordinator','countyadmin'].includes(sess.roleId)
        : current.status==='discharge_recommended' && set.status==='active' && ['mcm','countyadmin'].includes(sess.roleId);
      if(!transition)return 'clinical_command_required';
    }
  } else {
    if(!current && (patch.del||!['assessment_initiated','form_submitted','digital_entered'].includes(next.status)))return 'mcm_office_enrolment_required';
    if(['active','extension','discharged','discharge_recommended'].includes(next.status))return 'mcm_office_enrolment_required';
    // A hidden out-of-scope exact ID match also refuses duplicate creation,
    // without returning the other patient's identity to the caller.
    const key=String(next.nationalId||'').replace(/[^a-z0-9]/gi,'').toLowerCase();
    if(key && (db.patients||[]).some(r=>r.id!==patch.id&&String(r.nationalId||'').replace(/[^a-z0-9]/gi,'').toLowerCase()===key))return 'identity_review_required';
  }
  return '';
}

function sanitizeDbForClient(db) {
  if (!db || typeof db !== 'object') return db;
  const copy = { ...db };
  for (const key of ['devices','devicesPending','passwordVault','creds','credentialExports','reactivationPack','referralSeatPacks','mailboxes','stateDeleteTombstones','sessions','revokedSessions','loginFailures','deltas','presence','weatherCache','activations','emergencies','masterImports','selfSignedOutSessions']) delete copy[key];
  if (Array.isArray(db.users)) {
    copy.users = db.users.map((u) => {
      const clean = { ...u };
      delete clean.hash;
      delete clean.salt;
      for(const key of ['digest','temporary','password','tempPassword','sessionEpoch']) delete clean[key];
      return clean;
    });
  }
  /* A call record keeps only a bounded, text-only handshake. The payload is
     read solely by the two sides of that call (callVisibleToScope), never by
     the shared register or by anyone else's console. */
  if (Array.isArray(db.teamCalls)) {
    copy.teamCalls = db.teamCalls.map((call) => {
      if (!call || typeof call !== 'object') return call;
      const clean = { ...call };
      const signal = call.signal && typeof call.signal === 'object' ? call.signal : null;
      const list = (value) => (Array.isArray(value) ? value.slice(-10) : []).map((item) => callSignalText(item)).filter(Boolean);
      clean.signal = signal ? {
        offer: callSignalText(signal.offer), answer: callSignalText(signal.answer),
        callerCandidates: list(signal.callerCandidates), calleeCandidates: list(signal.calleeCandidates),
        sdp: callSignalText(signal.sdp), candidate: callSignalText(signal.candidate),
        from: clipString(signal.from || '', 160),
        at: typeof signal.at === 'string' ? signal.at.slice(0, 40) : '',
      } : {};
      return clean;
    });
  }
  return copy;
}

/* Server-side clinical data scope. The browser's RBAC is presentation only;
   every initial, full, paged and delta read must use this boundary. */
function principalScope(state, sess) {
  const username = String(sess && sess.username || '').toLowerCase();
  const user = (state.db && Array.isArray(state.db.users) ? state.db.users : [])
    .find((u) => String(u.username || '').toLowerCase() === username) || {};
  const cred = state.creds && state.creds[username] || {};
  const areas = Array.isArray(user.areaIds) ? user.areaIds : (Array.isArray(cred.areaIds) ? cred.areaIds : []);
  return {
    userId: String((sess && sess.userId) || cred.id || user.id || ''),
    username,
    roleId: String((sess && sess.roleId) || cred.roleId || user.roleId || 'staff'),
    countyId: String((sess && sess.countyId) || cred.countyId || user.countyId || ''),
    areaIds: areas.map(String),
  };
}

function canManageServerMeetings(roleId) {
  return roleId === 'assistant' || roleId === 'mediahead';
}

/* The lead MCM oversees clinical work in these two counties only. This is an
   account-specific clinical exception, not an organisation-wide role grant. */
function leadMcmClinicalCounty(scope, countyId) {
  return scope.roleId === 'mcm' && scope.username === 'mcm.kisumu' &&
    ['kisumu', 'homabay'].includes(String(countyId || ''));
}

function patientInPrincipalScope(patient, scope) {
  if (!patient || typeof patient !== 'object' || !scope.countyId) return false;
  if (String(patient.countyId || '') !== scope.countyId && !leadMcmClinicalCounty(scope, patient.countyId)) return false;
  if (AREA_SCOPED_ROLES.has(scope.roleId)) return scope.areaIds.includes(String(patient.areaId || ''));
  if (scope.roleId === 'intl.medical') return false;
  return CLINICAL_READ_ROLES.has(scope.roleId);
}

// A permission override is meaningful only when the account identity maps to
// one retained user by both username and ID. Never pick the first colliding
// user: the other identity may be outside the caller's visible scope.
function uniqueScopeAccount(state,scope) {
  if(!scope.username || !scope.userId)return null;
  const users=Array.isArray(state.db?.users)?state.db.users:[];
  const names=users.filter(u=>u && String(u.username||'').toLowerCase()===scope.username);
  const ids=users.filter(u=>u && u.id!=null && String(u.id)===scope.userId);
  if(names.length!==1 || ids.length!==1 || names[0]!==ids[0] || names[0].id!==scope.userId ||
     (names[0].active!=null && names[0].active!==true) ||
     (names[0].unconfirmed!=null && names[0].unconfirmed!==false) ||
     (names[0].status!=null && names[0].status!=='active'))return null;
  return names[0];
}

// A malformed entry must not silently turn an intended restriction into a
// grant. Preserve the account for authorized review rather than guessing.
function validClinicalOverrides(overrides) {
  if(overrides==null)return true;
  if(typeof overrides!=='object' || Array.isArray(overrides))return false;
  return ['deny','grant'].every(k=>overrides[k]==null ||
    (Array.isArray(overrides[k]) && overrides[k].every(p=>typeof p==='string' && p.length>0)));
}

// SOAP entries are accessible only to scoped MCM/nurse accounts. A mutable
// client role or an unlinked/forged county on a note cannot grant access.
function mcmNoteVisibility(state, sess) {
  const scope=principalScope(state,sess);
  const user=uniqueScopeAccount(state,scope);
  const overrides=user?.permOverrides, denied=overrides?.deny;
  if(!user || !['mcm','nurse'].includes(scope.roleId) || !validClinicalOverrides(overrides) ||
     (denied && (denied.includes('*') || denied.includes('clinical.mcm') || denied.includes('clinical.*'))))return ()=>false;
  const inScope=unambiguousPatientScope(state,scope);
  return note=>Boolean(note && note.patientId!=null && inScope(note.patientId));
}
function unambiguousPatientScope(state,scope) {
  const patients=Array.isArray(state.db?.patients)?state.db.patients:[];
  const visibility=new Map();
  for(const patient of patients){
    if(!patient || patient.id==null)continue;
    const id=String(patient.id);
    // Duplicate identities are ambiguous; don't infer a safe owner.
    visibility.set(id,visibility.has(id)?false:patientInPrincipalScope(patient,scope));
  }
  return id=>id!=null && visibility.get(String(id))===true;
}

// Resident-linked care entries do not carry a direct patientId. Never infer
// visibility from a colliding resident or entry ID, and never treat a browser
// permission grant as authority for a safeguarding record.
function careRecordVisibility(state,sess,name){
  const scope=principalScope(state,sess);
  const user=uniqueScopeAccount(state,scope);
  const incident=name==='careIncidents';
  const roles=incident ? ['mcm','nurse','homestay'] : ['countyadmin','assistant','caregiver','coordinator','mcm','nurse','liaison','homestay'];
  if(!user || !roles.includes(scope.roleId))return ()=>false;
  const overrides=user.permOverrides,denied=overrides?.deny;
  if(!validClinicalOverrides(overrides) ||
     (denied && (denied.includes('*') || denied.includes('care.*') || denied.includes('care.view') || (incident && denied.includes('care.incident')))))return ()=>false;
  const visiblePatient=unambiguousPatientScope(state,scope),residents=new Map(),counts=new Map();
  for(const resident of Array.isArray(state.db?.careResidents)?state.db.careResidents:[]){
    if(!resident || resident.id==null)continue;
    const id=String(resident.id);
    residents.set(id,residents.has(id)?false:visiblePatient(resident.patientId));
  }
  for(const record of Array.isArray(state.db?.[name])?state.db[name]:[]){
    if(!record || record.id==null)continue;
    const id=String(record.id);counts.set(id,(counts.get(id)||0)+1);
  }
  return record=>Boolean(record && record.id!=null && counts.get(String(record.id))===1 && record.residentId!=null && residents.get(String(record.residentId))===true);
}

// Structured condition access is deliberately narrower than generic patient
// access. Unknown/legacy keys are treated as sensitive rather than guessed.
const CONDITION_LABELS = Object.freeze({wound:'Wound care',diarrhoea:'Diarrhoeal illness',other:'Other recorded condition',malaria:'Malaria',pneumonia:'Pneumonia',malnutrition:'Malnutrition',anaemia:'Anaemia',hypertension:'Hypertension',diabetes:'Diabetes mellitus'});
const CONDITION_STATUSES = new Set(['suspected','document','documented','confirmed','historical','resolved','follow_up']);
function sensitiveCondition(record) {
  const key=typeof record?.key==='string'?record.key.trim().toLowerCase():'';
  return !record || Boolean(record.sensitive) || !Object.hasOwn(CONDITION_LABELS,key);
}
const CONDITION_ROLE_CAPS = Object.freeze({
  'condition.view':new Set(['assistant','coordinator','caregiver','mcm','nurse','liaison']),
  'condition.record':new Set(['assistant','caregiver','mcm','nurse']),
  'condition.sensitive':new Set(['mcm','nurse']),
});
function conditionCapability(state,sess,cap) {
  const scope=principalScope(state,sess);
  const user=uniqueScopeAccount(state,scope);
  if(!user || !CLINICAL_READ_ROLES.has(scope.roleId) || !CONDITION_ROLE_CAPS[cap])return false;
  const overrides=user.permOverrides;
  if(!validClinicalOverrides(overrides))return false;
  const deny=overrides?.deny, grant=overrides?.grant;
  if((deny||[]).some(p=>p===cap||p==='condition.*'||p==='*'))return false;
  return CONDITION_ROLE_CAPS[cap].has(scope.roleId) || (grant||[]).some(p=>p===cap||p==='condition.*');
}
function mayReadSensitiveConditions(state,sess) {
  return conditionCapability(state,sess,'condition.view') && conditionCapability(state,sess,'condition.sensitive');
}
function conditionForClient(record,mayReadSensitive) {
  if(!record || typeof record!=='object')return null;
  if(mayReadSensitive)return record;
  if(sensitiveCondition(record))return null;
  const key=record.key.trim().toLowerCase();
  // Arbitrary labels, notes and detail fields can contain another diagnosis;
  // use only bounded structured values for non-sensitive access.
  return {id:record.id,patientId:record.patientId,key,label:CONDITION_LABELS[key],sensitive:false,
    status:CONDITION_STATUSES.has(record.status)?record.status:''};
}

function countyAreaRecordInScope(record, scope, collection) {
  if (!record || typeof record !== 'object') return false;
  const roleSet = collection === 'waitingList' ? WAITING_LIST_READ_ROLES : URGENT_CASE_READ_ROLES;
  if (!roleSet.has(scope.roleId)) return false;
  if (GLOBAL_DATA_ROLES.has(scope.roleId)) return true;
  if (!scope.countyId || (String(record.countyId || '') !== scope.countyId && !leadMcmClinicalCounty(scope, record.countyId))) return false;
  if (AREA_SCOPED_ROLES.has(scope.roleId)) return scope.areaIds.includes(String(record.areaId || ''));
  return true;
}

function patchPatientInScope(patientId, state, scope) {
  return unambiguousPatientScope(state,scope)(patientId);
}

function financialRecordInScope(record, scope) {
  return Boolean(record && FINANCIAL_DATA_ROLES.has(scope.roleId) &&
    (GLOBAL_DATA_ROLES.has(scope.roleId) || (scope.countyId && String(record.countyId || '') === scope.countyId)));
}

function redactFinancialLink(record) {
  const safe = { ...(record || {}) };
  for (const key of ['patientId', 'patientName', 'patientLabel', 'patientCode', 'requestId', 'clinicalReport', 'diagnosis', 'note', 'description', 'contact', 'phone', 'phoneNumber', 'householdId', 'medicalNotes']) delete safe[key];
  return safe;
}

function financialPatchInScope(patch, state, sess) {
  const scope = principalScope(state, sess);
  if (!['transactions', 'adminOpsPayg'].includes(patch.c)) return false;
  const current = (state.db && Array.isArray(state.db[patch.c]) ? state.db[patch.c] : [])
    .find((r) => r && String(r.id) === String(patch.id));
  if (patch.del) return Boolean(current && financialRecordInScope(current, scope));
  const candidate = { ...(current || {}), ...(patch.set || {}) };
  if ((current && !financialRecordInScope(current, scope)) || !financialRecordInScope(candidate, scope)) return false;
  if (candidate.patientId) {
    const patient = (state.db.patients || []).find((p) => p && String(p.id) === String(candidate.patientId));
    if (!patient || String(patient.countyId || '') !== scope.countyId) return false;
  }
  return true;
}

function activeServerUser(state, id) {
  return (state.db && Array.isArray(state.db.users) ? state.db.users : [])
    .find((u) => u && String(u.id) === String(id) && u.status === 'active' && u.active !== false) || null;
}

function syncReceiptAccountValid(state,sess){
  const users=Array.isArray(state.db?.users)?state.db.users:[];
  const byId=users.filter(u=>u && u.id!=null && String(u.id)===String(sess.userId));
  const byName=users.filter(u=>u && String(u.username||'').toLowerCase()===sess.username);
  return byId.length===1 && byName.length===1 && byId[0]===byName[0] && byId[0].id===sess.userId &&
    byId[0].active!==false && byId[0].status==='active';
}

function serverMessageKind(thread) {
  const value = String(thread || '');
  if (value.startsWith('dm:')) return 'direct';
  const kind = value.split(':')[0];
  return ['dept', 'area', 'global'].includes(kind) ? kind : '';
}

function serverMessageRecipients(state, sess, thread) {
  const users = state.db && Array.isArray(state.db.users) ? state.db.users : [];
  const sender = activeServerUser(state, sess.userId);
  const value = String(thread || '');
  if (!sender) return null;
  const globalReach = GLOBAL_MESSAGE_ROLES.has(sess.roleId);
  const inReach = (u) => u && u.id !== sender.id && u.status === 'active' && u.active !== false &&
    (globalReach || String(u.countyId || '') === String(sender.countyId || ''));
  if (value.startsWith('dm:')) {
    const ids = value.slice(3).split(':');
    if (ids.length !== 2 || ids[0] === ids[1] || !ids.includes(sender.id)) return null;
    const recipient = activeServerUser(state, ids.find((id) => id !== sender.id));
    return inReach(recipient) ? [recipient.id] : null;
  }
  if (value.startsWith('dept:')) {
    const dept = value.slice(5);
    if (!dept || dept.length > 80) return null;
    const recipients = users.filter((u) => u.departmentId === dept && inReach(u)).map((u) => u.id);
    return recipients.length ? recipients : null;
  }
  if (value.startsWith('area:')) {
    const areaId = value.slice(5);
    const areaPatient = (state.db.patients || []).find((p) => String(p.areaId || '') === areaId);
    const areaUser = users.find((u) => (u.areaIds || []).map(String).includes(areaId));
    const countyId = (areaPatient && areaPatient.countyId) || (areaUser && areaUser.countyId);
    if (!areaId || !countyId) return null;
    const recipients = users.filter((u) => u.id !== sender.id && u.status === 'active' && u.active !== false &&
      ((u.areaIds || []).map(String).includes(areaId) || (u.countyId === countyId && ['countyadmin', 'assistant', 'mcm', 'coordinator', 'depthead'].includes(u.roleId))))
      .map((u) => u.id);
    return recipients.length ? recipients : null;
  }
  if (value.startsWith('global:')) {
    const countyId = value.slice(7);
    if (countyId !== 'all' && !['kisumu', 'homabay'].includes(countyId)) return null;
    const recipients = users.filter((u) => u.id !== sender.id && u.status === 'active' && u.active !== false &&
      !['gov.partner', 'ccc.partner'].includes(u.roleId) && (countyId === 'all' || u.countyId === countyId)).map((u) => u.id);
    return recipients.length ? recipients : null;
  }
  return null;
}

function serverMessageTextAllowed(text, state) {
  const body = String(text || '');
  if (!body.trim() || body.length > 2000 || /LOM-[A-Z]{3}-\d{4}/.test(body) || /CCC\s*\/?\s*\d{3,}/i.test(body) || /(?:\+254|\b254|\b0)[17]\d{8}\b/.test(body)) return false;
  const lower = body.toLowerCase();
  return !(state.db && Array.isArray(state.db.patients) && state.db.patients.some((patient) => patient && (
    (patient.name && patient.name.length > 6 && lower.includes(String(patient.name).toLowerCase())) ||
    (patient.code && lower.includes(String(patient.code).toLowerCase())) ||
    (patient.id && lower.includes(String(patient.id).toLowerCase()))
  )));
}

function messagePatchAllowed(patch, state, sess) {
  const messages = state.db && Array.isArray(state.db.messages) ? state.db.messages : [];
  const current = messages.find((message) => message && String(message.id) === String(patch.id));
  const set = patch.set && typeof patch.set === 'object' && !Array.isArray(patch.set) ? patch.set : {};
  if (!current) {
    if (patch.del || !set || String(set.from || '') !== String(sess.userId) || !Array.isArray(set.to) ||
        !serverMessageTextAllowed(set.text, state)) return false;
    const expected = serverMessageRecipients(state, sess, set.thread);
    const recipients = set.to.map(String);
    return Boolean(expected && set.kind === serverMessageKind(set.thread) && recipients.length === expected.length &&
      new Set(recipients).size === recipients.length && expected.every((id) => recipients.includes(String(id))));
  }
  if (patch.del || (current.from !== sess.userId && !(Array.isArray(current.to) && current.to.map(String).includes(String(sess.userId))))) return false;
  const keys = Object.keys(set);
  if (keys.some((key) => key !== 'readBy')) return false;
  if (set.readBy !== undefined) {
    const allowed = new Set([...(Array.isArray(current.readBy) ? current.readBy.map(String) : []), String(sess.userId)]);
    if (!Array.isArray(set.readBy) || set.readBy.some((id) => !allowed.has(String(id)))) return false;
  }
  return true;
}

/* ---- Team Chat audio / video calling -------------------------------------
   Calls are signalled through the same authenticated state channel: a single
   `teamCalls` record carries the invite (who, what kind, which thread) and the
   short-lived SDP/ICE handshake. The server decides who may invite whom; the
   browser never names its own participants. Media never leaves the devices
   directly between the two people (peer-to-peer WebRTC) and nothing is recorded. */
const CALL_KINDS = new Set(['audio', 'video']);
const CALL_STATES = new Set(['ringing', 'accepted', 'declined', 'ended', 'missed']);
const CALL_MAX_SIGNAL_CHARS = 20000;
const CALL_MAX_AGE_MS = 2 * 60 * 60 * 1000;

/* A signed-in account is always resolvable: the credential record carries its
   own role and county, so a call works even where the directory row was created
   by activation rather than by the roster import. */
function callAccount(state, id) {
  const user = activeServerUser(state, id);
  if (user) return user;
  const cred = Object.values(state.creds || {}).find((c) => c && String(c.id) === String(id));
  if (!cred) return null;
  const row = (state.db && Array.isArray(state.db.users) ? state.db.users : [])
    .find((u) => u && (String(u.username || '').toLowerCase() === String(cred.username || '').toLowerCase() ||
      String(u.id || '') === String(id)));
  if (row && (row.active === false || row.status === 'inactive' || row.status === 'disabled' || row.archivedByRebuild)) return null;
  return { id: cred.id, username: cred.username, roleId: cred.roleId, countyId: cred.countyId, status: 'active', active: true };
}

function callKindOf(value) { return CALL_KINDS.has(String(value || '')) ? String(value) : ''; }
function callStateOf(value) { return CALL_STATES.has(String(value || '')) ? String(value) : ''; }
function callSignalText(value) { return typeof value === 'string' ? value.slice(0, CALL_MAX_SIGNAL_CHARS) : ''; }

/* Only a direct colleague chat or a shared channel can carry a call, so an
   invitation can never reach someone outside the messaging reach rules. */
function callThreadRecipients(state, sess, thread) {
  const value = String(thread || '');
  if (!value || value.length > 200) return null;
  const account = callAccount(state, sess.userId);
  if (!account) return null;
  const resolved = { userId: account.id, roleId: account.roleId, countyId: account.countyId };
  /* A broadcast or department channel has one recipient per member, and the
     invitation must list exactly those people. */
  const people = serverMessageRecipients(state, resolved, value);
  if (people && people.length) return people;
  /* A direct chat between the signed-in person and one colleague is the one
     case the sender can address by name: the thread names both parties. */
  if (value.startsWith('dm:')) {
    const ids = value.slice(3).split(':');
    if (ids.length !== 2 || ids[0] === ids[1] || !ids.includes(String(account.id))) return null;
    const other = callAccount(state, ids.find((id) => id !== String(account.id)));
    if (!other) return null;
    return [other.id];
  }
  return null;
}

function callPatchAllowed(patch, state, sess) {
  const calls = state.db && Array.isArray(state.db.teamCalls) ? state.db.teamCalls : [];
  const current = calls.find((call) => call && String(call.id) === String(patch.id));
  const set = patch.set && typeof patch.set === 'object' && !Array.isArray(patch.set) ? patch.set : {};
  const me = String(sess.userId);
  const callerId = String((current && current.callerId) || set.callerId || '');
  const participantIds = current
    ? (Array.isArray(current.participantIds) ? current.participantIds.map(String) : [])
    : (Array.isArray(set.participantIds) ? set.participantIds.map(String) : []);
  if (!current) {
    /* A new call is always invited by the signed-in account to the people the
       server says are in that thread. The inviter cannot choose the audience. */
    if (patch.del) return false;
    if (callerId !== me) return false;
    if (!callKindOf(set.kind) || !callThreadRecipients(state, sess, set.thread)) return false;
    const expected = callThreadRecipients(state, sess, set.thread).map(String);
    if (!expected.length || participantIds.length !== expected.length + 1 ||
        !participantIds.includes(me) || !expected.every((id) => participantIds.includes(id))) return false;
    return callStateOf(set.state || 'ringing') === 'ringing';
  }
  /* Only the inviter or an invited person may change a call record. */
  if (callerId !== me && !participantIds.includes(me)) return false;
  const changed = Object.keys(set).filter((key) => key !== 'before');
  /* Signs are the handshake itself: either party may post the other's. */
  if (changed.length === 1 && changed[0] === 'signal') return typeof set.signal === 'object';
  /* Anything else is a lifecycle step: nobody may rewrite who took part. */
  if (changed.some((key) => ['callerId', 'participantIds', 'thread', 'kind', 'startedAt'].includes(key))) return false;
  return changed.every((key) => ['state', 'signal', 'answeredBy', 'endedBy', 'endedAt', 'reason'].includes(key));
}

function callVisibleToScope(call, state, scope) {
  if (!call || !call.id || !callStateOf(call.state)) return false;
  const participantIds = Array.isArray(call.participantIds) ? call.participantIds.map(String) : [];
  if (!participantIds.includes(String(scope.userId))) return false;
  const created = Date.parse(String(call.createdAt || ''));
  if (Number.isFinite(created) && Date.now() - created > CALL_MAX_AGE_MS) return false;
  /* The invitation must still resolve to real, in-reach colleagues. */
  const caller = callAccount(state, call.callerId);
  if (!caller) return false;
  const expected = callThreadRecipients(state, { userId: caller.id, roleId: caller.roleId, countyId: caller.countyId }, call.thread) || [];
  const invited = participantIds.filter((id) => id !== String(caller.id));
  return invited.length === expected.length && expected.every((id) => invited.includes(String(id)));
}

function messageVisibleToScope(message, state, scope) {
  if (!message || (String(message.from || '') !== scope.userId &&
      !(Array.isArray(message.to) && message.to.map(String).includes(scope.userId)))) return false;
  const sender = activeServerUser(state, message.from);
  const expected = sender && serverMessageRecipients(state, { userId: sender.id, roleId: sender.roleId }, message.thread);
  const actual = Array.isArray(message.to) ? message.to.map(String) : [];
  if (!expected || message.kind !== serverMessageKind(message.thread) || actual.length !== expected.length ||
      new Set(actual).size !== actual.length || !expected.every((id) => actual.includes(String(id)))) return false;
  const text = String(message.text || '');
  const patients = state.db && Array.isArray(state.db.patients) ? state.db.patients : [];
  const matches = patients.filter((patient) => patient && (
    (patient.name && patient.name.length > 6 && text.toLowerCase().includes(String(patient.name).toLowerCase())) ||
    (patient.code && text.toLowerCase().includes(String(patient.code).toLowerCase())) ||
    (patient.id && text.includes(String(patient.id)))
  ));
  if (matches.length && (!CLINICAL_READ_ROLES.has(scope.roleId) || !matches.every((patient) => patientInPrincipalScope(patient, scope)))) return false;
  if (/(?:LOM-[A-Z]{3}-\d{4}|CCC\s*\/?\s*\d{3,}|(?:\+254|\b254|\b0)[17]\d{8}\b)/i.test(text)) {
    if (!CLINICAL_READ_ROLES.has(scope.roleId)) return false;
  }
  return true;
}

function notificationPatchAllowed(patch, state, sess) {
  const notifications = state.db && Array.isArray(state.db.notifications) ? state.db.notifications : [];
  const current = notifications.find((notification) => notification && String(notification.id) === String(patch.id));
  const set = patch.set && typeof patch.set === 'object' && !Array.isArray(patch.set) ? patch.set : {};
  if (current) {
    if (patch.del || String(current.userId || '') !== String(sess.userId)) return false;
    return Object.keys(set).every((key) => ['read', 'seenAt'].includes(key));
  }
  if (patch.del || !set || !set.userId || typeof set.title !== 'string' || typeof set.body !== 'string' ||
      set.title.length > 240 || set.body.length > 1000) return false;
  const sender = activeServerUser(state, sess.userId);
  const recipient = activeServerUser(state, set.userId);
  if (!sender || !recipient) return false;
  const canReach = GLOBAL_MESSAGE_ROLES.has(sess.roleId) || String(sender.countyId || '') === String(recipient.countyId || '');
  if (!canReach) return false;
  const text = `${set.title} ${set.body} ${String(set.link || '')}`;
  const matches = (state.db && Array.isArray(state.db.patients) ? state.db.patients : []).filter((patient) => {
    if (!patient) return false;
    const lowerText = text.toLowerCase();
    return Boolean((patient.name && patient.name.length > 6 && lowerText.includes(String(patient.name).toLowerCase())) ||
      (patient.code && lowerText.includes(String(patient.code).toLowerCase())) ||
      (patient.id && text.includes(String(patient.id))));
  });
  if (!matches.length) return true;
  const senderScope = principalScope(state, sess);
  const recipientScope = principalScope(state, { username: recipient.username, userId: recipient.id, roleId: recipient.roleId, countyId: recipient.countyId });
  return matches.every((patient) => patientInPrincipalScope(patient, senderScope) && patientInPrincipalScope(patient, recipientScope));
}

function scopedDbForSession(db, state, sess) {
  if(BOARD_ROLES.has(sess.roleId)){
    const board=boardSnapshot(db||{},sess);
    board.credits={};board.rewardEvents=[];
    for(const name of ['stockLots','stockMoves','tbStockCounts','tbFindings'])board[name]=[];
    board.meta={...(board.meta||{}),auditHistoryUnavailable:true,backupHistoryUnavailable:true,referralHistoryUnavailable:true,reportArchiveUnavailable:true,welfareHistoryUnavailable:true,recognitionHistoryUnavailable:true,pharmacyStockHistoryUnavailable:true};
    return board;
  }
  const copy = sanitizeDbForClient(db || {});
  // Existing free-text waiver records have no reliable patient/county linkage
  // or server-owned decision provenance. Retain them at rest but fail closed
  // in full, paged and packed snapshots until they can be reviewed safely.
  copy.dqIssues = [];
  // Legacy shared diagnostic entries may contain patient data and have no
  // reliable per-entry audience. Withhold them on every state transport just
  // as on the paused audit endpoint; do not alter the persisted records.
  copy.audit=[];
  // Write receipts are server bookkeeping: they name the actor and the commit
  // revision of other accounts' writes. No screen reads them, and the receipt
  // path answers a replay from the server's own copy, so there is nothing to
  // gain by publishing them and an activity record to lose.
  if(Object.hasOwn(copy,'stateWriteReceipts'))copy.stateWriteReceipts=[];
  if(Object.hasOwn(copy,'mergeJournal'))copy.mergeJournal=[];
  // Historical browser backups serialize entire snapshots (including audit,
  // clinical fields and other counties), and have no trustworthy audience.
  // Withhold them without altering the durable copies.
  copy.backups=[];
  copy.meta={...(copy.meta && typeof copy.meta==='object' && !Array.isArray(copy.meta)?copy.meta:{}),auditHistoryUnavailable:true,backupHistoryUnavailable:true,careRecordWritesPaused:true};
  const scope = principalScope(state, sess);
  // These private collections must not escape their row filters as malformed
  // legacy objects. Keep those objects at rest for later authorized repair.
  for(const name of ['inventoryItems','accountRequests','recoveryRequests','pendingActivations','emergencyCodes',
    'messages','notifications','teamCalls','devotionRosters','devotionMeetings','mondaySittingMinutes',
    'execIssues','execMeetings',...COLLECTION_CAPABILITY.keys()]) {
    if(Object.hasOwn(copy,name) && !Array.isArray(copy[name]))copy[name]=[];
  }
  for(const name of ['devotionRosters','devotionMeetings','mondaySittingMinutes'])if(Array.isArray(copy[name]))
    copy[name]=copy[name].filter(r=>devotionRules.visible({...scope,id:scope.userId},r,name));
  if(Array.isArray(copy.devotionCommandReceipts))copy.devotionCommandReceipts=[];
  copy.execIssues=executiveMember(db,sess,officialStructure.exec)?(copy.execIssues||[]):[];
  copy.execMeetings=executiveMember(db,sess,officialStructure.exec)?(copy.execMeetings||[]):[];
  // Legacy referrals and report records have no trustworthy server-owned
  // approval or audience. Preserve them at rest, but withhold them until a
  // reviewed migration and authorization model exists.
  copy.cccReferrals=[];
  copy.reports=[];
  copy.meta.referralHistoryUnavailable=true;
  copy.meta.reportArchiveUnavailable=true;
  // Legacy welfare records lack a reviewed contributor mapping and audience.
  // Withhold both collections even from administrators; preserve them at rest.
  copy.welfareActs=[];
  copy.contributions=[];
  copy.meta.welfareHistoryUnavailable=true;
  // No approved audience or authoritative ledger for legacy scores and awards.
  // Preserve the server records; do not mistake withheld values for zero.
  copy.credits={};
  copy.rewardEvents=[];
  copy.meta.recognitionHistoryUnavailable=true;
  // Stock movement notes and counts may contain patient or sensitive data,
  // without a reliable reviewed audience. Retain at rest and withhold.
  for(const name of ['stockLots','stockMoves','tbStockCounts','tbFindings'])copy[name]=[];
  copy.meta.pharmacyStockHistoryUnavailable=true;
  const patients = Array.isArray(copy.patients) ? copy.patients : [];
  const syntheticOnly = patients.length > 0 && patients.every((p) => p && (p.demo === true || p.synthetic === true));
  const demoPreview = !TRIAL_MODE && syntheticOnly && !isGloballyActivated(state) && isDemoDatabase(state);
  // A repeated patient ID cannot establish which patient owns a linked row,
  // even when only one of the two patient records is in the current scope.
  // Withhold both identities and their linked records without changing storage.
  const patientCounts=new Map();
  for(const patient of patients)if(patient?.id!=null){const id=String(patient.id);patientCounts.set(id,(patientCounts.get(id)||0)+1);}
  const uniquePatient=p=>p && p.id!=null && patientCounts.get(String(p.id))===1;
  const visiblePatients = demoPreview
    ? patients.filter(uniquePatient)
    : (CLINICAL_READ_ROLES.has(scope.roleId)
      ? patients.filter((p) => uniquePatient(p) && patientInPrincipalScope(p, scope)) : []);
  /* Only the roles that actually review provisioning see the whole queue; the
     wider account-administration set is about changing existing accounts, not
     reading applicants' details. */
  const reviewsAccounts = scope.roleId === 'chief' || scope.roleId === 'countyadmin';
  if (!ACCOUNT_ADMIN_ROLES.has(scope.roleId)) {
    for (const name of ['pendingActivations', 'emergencyCodes']) if (Array.isArray(copy[name])) copy[name] = [];
    /* The provision and recovery queues name applicants, their requested job,
       their county and who reviewed them. They are not a staff directory for
       every signed-in role: the applicant's own entry is kept for the
       reference lookup, and the rest are withheld. */
    for (const name of ['accountRequests', 'recoveryRequests']) if (Array.isArray(copy[name])) {
      copy[name] = copy[name]
        .filter(item => item && String(item.username || '').toLowerCase() === scope.username)
        .map(item => { const safe = { ...item }; delete safe.code; delete safe.activationCode; return safe; });
    }
  } else if (!reviewsAccounts) {
    /* Account administrators who are not reviewers keep only a county-scoped
       view of open requests; applicants' usernames and codes stay withheld. */
    for (const name of ['accountRequests', 'recoveryRequests']) if (Array.isArray(copy[name])) {
      copy[name] = copy[name]
        .filter(item => item && item.countyId === scope.countyId)
        .map(item => { const safe = { ...item }; delete safe.code; delete safe.activationCode; delete safe.username; return safe; });
    }
  }
  const patientIds = new Set(visiblePatients.map((p) => String(p.id)));
  for (const name of PATIENT_LINKED_COLLECTIONS) {
    // Drafts may be non-patient records; scope them separately by owner below.
    if (name === 'workspaceDrafts') continue;
    if (name === 'mcmNotes') {
      // Preserve malformed or unlinked legacy records on the host, but never
      // return them as an unscoped object or infer their patient attribution.
      if (Object.hasOwn(copy,name)) copy[name] = Array.isArray(copy[name]) ? copy[name].filter(mcmNoteVisibility(state,sess)) : [];
      continue;
    }
    if (name === 'patientConditions') {
      const inScope=unambiguousPatientScope(state,scope), canView=conditionCapability(state,sess,'condition.view'), canSensitive=mayReadSensitiveConditions(state,sess);
      if(Object.hasOwn(copy,name)) copy[name]=Array.isArray(copy[name]) && canView
        ? copy[name].filter(r=>r && inScope(r.patientId)).map(r=>conditionForClient(r,canSensitive)).filter(Boolean) : [];
      continue;
    }
    if (!Array.isArray(copy[name])) {
      // Keep malformed legacy values at rest; never return them unscoped.
      if (Object.hasOwn(copy,name)) copy[name]=[];
      continue;
    }
    if (name === 'patients') { copy[name] = visiblePatients; continue; }
    if (name === 'intlPdcaDossiers') {
      copy[name] = copy[name].filter(r=>authorizedDossier(r,db) &&
        (scope.roleId==='intl.medical' || patientIds.has(String(r.patientId))));
      continue;
    }
    if (name === 'careCommandReceipts' || (scope.roleId==='coordinator' && !COORDINATOR_CLINICAL_READ.has(name))) { copy[name]=[]; continue; }
    copy[name] = (CLINICAL_READ_ROLES.has(scope.roleId) || demoPreview)
      ? copy[name].filter((r) => r && r.patientId != null && patientIds.has(String(r.patientId)))
      : [];
  }
  for (const name of ['careLogs', 'careIncidents']) {
    if(Object.hasOwn(copy,name))copy[name]=Array.isArray(copy[name]) ? copy[name].filter(careRecordVisibility(state,sess,name)) : [];
  }
  for (const name of COUNTY_AREA_SCOPED_COLLECTIONS) {
    if (Array.isArray(copy[name])) copy[name] = copy[name].filter((r) => countyAreaRecordInScope(r, scope, name));
  }
  for (const name of ['transactions', 'adminOpsPayg']) {
    if (!Array.isArray(db[name]) || CLINICAL_READ_ROLES.has(scope.roleId)) continue;
    copy[name] = FINANCIAL_DATA_ROLES.has(scope.roleId)
      ? db[name].filter((record) => financialRecordInScope(record, scope)).map(redactFinancialLink)
      : [];
  }
  if (Array.isArray(db.urgentCases) && !CLINICAL_READ_ROLES.has(scope.roleId)) {
    copy.urgentCases = URGENT_CASE_READ_ROLES.has(scope.roleId)
      ? db.urgentCases.filter((r) => countyAreaRecordInScope(r, scope, 'urgentCases')).map((record) => {
        const safe = redactFinancialLink(record);
        safe.name = 'Confidential beneficiary';
        safe.what = 'Clinical details restricted to the care team';
        return safe;
      })
      : [];
  }
  if (Object.hasOwn(copy,'workspaceDrafts') && !Array.isArray(copy.workspaceDrafts)) copy.workspaceDrafts=[];
  if (Array.isArray(copy.workspaceDrafts)) {
    const counts=new Map();
    for(const draft of copy.workspaceDrafts)if(draft?.id!=null){const id=String(draft.id);counts.set(id,(counts.get(id)||0)+1);}
    const patientVisible=unambiguousPatientScope(state,scope);
    copy.workspaceDrafts = copy.workspaceDrafts.filter(draft => draft && draft.id!=null && counts.get(String(draft.id))===1 &&
      scope.userId && String(draft.ownerId || '') === scope.userId &&
      (draft.patientId==null || draft.patientId==='' || (CLINICAL_READ_ROLES.has(scope.roleId) && patientVisible(draft.patientId))));
  }
  if (Array.isArray(copy.notifications)) {
    copy.notifications = copy.notifications.filter((notification) => notification && String(notification.userId || '') === scope.userId);
  }
  if (Array.isArray(copy.messages)) {
    copy.messages = copy.messages.filter((message) => messageVisibleToScope(message, state, scope));
  }
  if (Array.isArray(copy.teamCalls)) {
    copy.teamCalls = copy.teamCalls.filter((call) => callVisibleToScope(call, state, scope));
  }
  if (Object.hasOwn(copy,'drafts')) {
    copy.drafts = scope.userId && copy.drafts && typeof copy.drafts === 'object' && !Array.isArray(copy.drafts)
      ? Object.fromEntries(Object.entries(copy.drafts).filter(([key]) => key.startsWith(`${scope.userId}:`))) : {};
  }
  if (Object.hasOwn(copy,'personalPrefs')) {
    const prefs=copy.personalPrefs, own=scope.userId && prefs && typeof prefs==='object' && !Array.isArray(prefs) &&
      Object.hasOwn(prefs,scope.userId) ? prefs[scope.userId] : null;
    copy.personalPrefs = own && typeof own==='object' && !Array.isArray(own) ? { [scope.userId]: own } : {};
  }
  if (Array.isArray(copy.calendarEvents)) {
    copy.calendarEvents = copy.calendarEvents.filter((e) => {
      if (!e) return false;
      if (e.patientId != null && !patientIds.has(String(e.patientId))) return false;
      return e.kind !== 'meeting' || canManageServerMeetings(scope.roleId) ||
        (Array.isArray(e.visibleTo) && e.visibleTo.map(String).includes(scope.userId));
    });
  }
  /* The write gate on these collections is not enough on its own: budgets,
     payroll fields, leave reasons and supplier contacts were still being
     returned to every signed-in role. Read access follows the same capability
     that governs the write, so a role that may not change a record does not
     receive it either. Records a person owns are kept: their own leave, their
     own employee row and their own requests. */
  if (Array.isArray(copy.inventoryItems)) {
    const inv = inventoryView(state, sess);
    if (!inv.view) copy.inventoryItems = [];
      else if (!inv.manage) {
      copy.inventoryItems = copy.inventoryItems.map(row => {
        if (!row || typeof row !== 'object') return null;
        const safe = { ...row };
        for (const f of INVENTORY_SENSITIVE_FIELDS) delete safe[f];
        return safe;
      });
    }
  }
  for (const [name, cap] of COLLECTION_CAPABILITY) {
    if (!Array.isArray(copy[name])) continue;
    // Documents were already patient-scoped above. Upload authority is a
    // write gate, not a second read gate on clinical readers.
    if (name === 'documents') continue;
    if (name === 'announcements') {
      const account=uniqueScopeAccount(state,scope);
      copy[name] = copy[name].filter(row => noticeReaches(state,row,scope,account));
      continue;
    }
    if (cap !== OWNER_ONLY && (SYSTEM_ADMIN_ROLES.has(scope.roleId)
      ? chiefCollectionAllowed(state,sess,cap)
      : capabilityAllowed(capabilityAccount(state, sess), cap,COLLECTION_CAPABILITY_ROLES.get(cap) || new Set()))) continue;
    copy[name] = copy[name].filter(row => row && (
      String(row.userId || '') === scope.userId ||
      String(row.employeeId || '') === scope.userId ||
      String(row.requestedBy || '') === scope.userId ||
      String(row.ownerId || '') === scope.userId ||
      String(row.username || '').toLowerCase() === scope.username));
  }
  return copy;
}

function visibleSourceRecord(state,sess,patientId,collection,recordId){
  const source=state.db?.[collection];
  if(source!==undefined && !Array.isArray(source))return {ok:false,status:503,code:'review_storage_invalid'};
  const originals=(source||[]).filter(r=>r && r.id!=null && String(r.id)===recordId);
  if(originals.length!==1 || originals[0].id!==recordId ||
     (collection==='patients' ? recordId!==patientId : originals[0].patientId!==patientId))
    return {ok:false,status:404,code:'review_unavailable'};
  const visible=scopedDbForSession(state.db||{},state,sess);
  const matches=(Array.isArray(visible[collection])?visible[collection]:[]).filter(r=>r && r.id===recordId &&
    (collection==='patients' ? r.id===patientId : r.patientId===patientId));
  if(matches.length!==1)return {ok:false,status:404,code:'review_unavailable'};
  const record=matches[0],json=JSON.stringify(record);
  if(Buffer.byteLength(json)>128*1024)return {ok:false,status:503,code:'review_record_too_large'};
  return {ok:true,record,recordDigest:sha256Hex(json)};
}

function patchInPrincipalScope(patch, state, sess, readIndex=null) {
  const scope = readIndex?.scope || principalScope(state, sess);
  const rows = state.db && Array.isArray(state.db[patch.c]) ? state.db[patch.c] : [];
  const matches = patch.id==null ? [] : readIndex
    ? readIndex.matches(patch.c,patch.id)
    : rows.filter(r => r && r.id!=null && String(r.id) === String(patch.id));
  if (patch.id==null || matches.length>1 || (matches.length===1 && matches[0].id!==patch.id)) return false;
  const current = matches[0];
  /* `before` is client-provided merge metadata, never an authorization source. */
  const candidate = { ...(current || {}), ...(patch.set || {}) };
  if (patch.c === 'waitingList') {
    return WAITING_LIST_WRITE_ROLES.has(scope.roleId) &&
      (!current || countyAreaRecordInScope(current, scope, 'waitingList')) &&
      countyAreaRecordInScope(candidate, scope, 'waitingList');
  }
  if (patch.c === 'workspaceDrafts') {
    const rows=Array.isArray(state.db?.workspaceDrafts)?state.db.workspaceDrafts:[];
    if (!scope.userId || !CLINICAL_READ_ROLES.has(scope.roleId) || patch.id==null ||
        rows.filter(r=>r && String(r.id)===String(patch.id)).length>1 ||
        (Object.hasOwn(patch.set||{},'id') && String(patch.set.id)!==String(patch.id)) ||
        String(candidate.ownerId || '') !== scope.userId || (current && String(current.ownerId || '') !== scope.userId)) return false;
    const visible=unambiguousPatientScope(state,scope);
    const validLink=r=>!r || r.patientId==null || r.patientId==='' || visible(r.patientId);
    return validLink(current) && validLink(candidate);
  }
  if (!CLINICAL_READ_ROLES.has(scope.roleId)) return false;
  if (patch.c === 'patients') {
    return (!current || patientInPrincipalScope(current, scope)) && patientInPrincipalScope(candidate, scope);
  }
  const patientVisible = readIndex?.patientVisible || unambiguousPatientScope(state,scope);
  return (!current || patientVisible(current.patientId)) && patientVisible(candidate.patientId);
}

function scopedPatchesForSession(patches, state, sess, historicalDeltas=false) {
  const scope = principalScope(state, sess);
  const conditionPatientVisible=unambiguousPatientScope(state,scope);
  // Delta projection observes one fixed snapshot; index each touched collection
  // once instead of rescanning a large register for every patch. Writes do not
  // use this index because earlier operations in a batch can change the state.
  const indexes=new Map();
  const readIndex={scope,patientVisible:conditionPatientVisible,matches(name,id){
    if(!indexes.has(name)){
      const byId=new Map();
      for(const row of Array.isArray(state.db?.[name])?state.db[name]:[]){
        if(!row || row.id==null)continue;
        const key=String(row.id),found=byId.get(key)||[];found.push(row);byId.set(key,found);
      }
      indexes.set(name,byId);
    }
    return indexes.get(name).get(String(id))||[];
  }};
  const careVisibility=new Map();
  let scopedSnapshot=null;
  const scopedIndexes=new Map();
  function currentVisibleRow(name,id){
    // Use the same projection as a full snapshot, but reject colliding raw or
    // visible IDs instead of inferring which record a historic patch meant.
    const raw=readIndex.matches(name,id);
    if(raw.length!==1 || raw[0].id!==id)return null;
    if(!scopedSnapshot)scopedSnapshot=scopedDbForSession(state.db||{},state,sess);
    if(!scopedIndexes.has(name)){
      const byId=new Map();
      for(const row of Array.isArray(scopedSnapshot[name])?scopedSnapshot[name]:[]){
        if(!row || row.id==null)continue;
        const key=String(row.id),matches=byId.get(key)||[];matches.push(row);byId.set(key,matches);
      }
      scopedIndexes.set(name,byId);
    }
    const rows=scopedIndexes.get(name).get(String(id))||[];
    return rows.length===1 && rows[0].id===id ? rows[0] : null;
  }
  const draftRows=new Map();
  for(const row of Array.isArray(state.db?.workspaceDrafts)?state.db.workspaceDrafts:[]){
    if(row?.id==null)continue;const id=String(row.id);draftRows.set(id,draftRows.has(id)?null:row);
  }
  const events = state.db && Array.isArray(state.db.calendarEvents) ? state.db.calendarEvents : [];
  return (patches || []).flatMap((patch) => {
    if (!patch) return [patch];
    // Capability collections are projected from the unique current visible row
    // below. Historical patch.set/before is not trustworthy ownership evidence.
    if(SERVER_STATE_ONLY.has(patch.c) || SERVER_OWNED_CLIENT_BLOCK.has(patch.c))return [];
    if(['audit','mergeJournal','backups','cccReferrals','reports','welfareActs','contributions','credits','rewardEvents','stockLots','stockMoves','tbStockCounts','tbFindings'].includes(patch.c))return [];
    if(patch.c==='personalPrefs'){
      // Full snapshots only expose the current account-ID key. Historical
      // deltas must not leak another person's preferences or old field values,
      // including to administrators or through a username-keyed legacy row.
      const prefs=state.db?.personalPrefs;
      if(!scope.userId || patch.id!==scope.userId || !prefs || typeof prefs!=='object' || Array.isArray(prefs) ||
         !Object.hasOwn(prefs,scope.userId))return [];
      const current=prefs[scope.userId];
      if(!current || typeof current!=='object' || Array.isArray(current))return [];
      return [{c:'personalPrefs',id:scope.userId,set:current}];
    }
    if(BOARD_ROLES.has(sess.roleId))return [];
    if(['inventoryItems','accountRequests','recoveryRequests','pendingActivations','emergencyCodes',
      'messages','notifications','teamCalls','execIssues','execMeetings','users'].includes(patch.c) || COLLECTION_CAPABILITY.has(patch.c)){
      // A former owner or old `before` may contain private staff, financial or
      // inventory details. Project the unique currently visible row instead.
      const current=currentVisibleRow(patch.c,patch.id);
      return current ? [{c:patch.c,id:current.id,set:current}] : [];
    }
    if (['transactions', 'adminOpsPayg'].includes(patch.c) && FINANCIAL_DATA_ROLES.has(scope.roleId) && !CLINICAL_READ_ROLES.has(scope.roleId)) {
      if(historicalDeltas){
        const rows=readIndex.matches(patch.c,patch.id);
        const current=rows.length===1 && rows[0].id===patch.id ? rows[0] : null;
        if(!financialRecordInScope(current,scope) || patch.del || !patch.set || typeof patch.set!=='object' || Array.isArray(patch.set))return [];
        const safe=redactFinancialLink(current),set=Object.create(null);
        for(const key of Object.keys(patch.set))if(!FORBIDDEN_KEYS.has(key) && Object.hasOwn(redactFinancialLink({[key]:true}),key))
          set[key]=Object.hasOwn(safe,key)?safe[key]:null;
        return [{c:patch.c,id:current.id,set}];
      }
      if (!financialPatchInScope(patch, state, sess)) return [];
      const safePatch = { ...patch };
      if (patch.set) safePatch.set = redactFinancialLink(patch.set);
      if (patch.before) safePatch.before = redactFinancialLink(patch.before);
      return [safePatch];
    }
    // Do not replay historical waiver text through incremental state either.
    if (patch.c==='dqIssues'||patch.c==='careCommandReceipts'||patch.c==='devotionCommandReceipts') return [];
    if (['devotionRosters','devotionMeetings','mondaySittingMinutes'].includes(patch.c)) {
      // A deleted or colliding record cannot establish the audience for its
      // older draft. Use the current snapshot's visibility, never patch.set.
      const record=currentVisibleRow(patch.c,patch.id);
      return record ? [{c:patch.c,id:record.id,set:record}] : [];
    }
    if(['careLogs','careIncidents'].includes(patch.c)){
      if(!careVisibility.has(patch.c))careVisibility.set(patch.c,careRecordVisibility(state,sess,patch.c));
      const rows=readIndex.matches(patch.c,patch.id);
      const current=rows.length===1 && rows[0].id===patch.id ? rows[0] : null;
      return current && careVisibility.get(patch.c)(current) ? [{c:patch.c,id:current.id,set:current}] : [];
    }
    if (patch.c==='intlPdcaDossiers') {
      const matches=readIndex.matches(patch.c,patch.id);
      const dossier=matches.length===1 && matches[0].id===patch.id ? matches[0] : null;
      if(!authorizedDossier(dossier,state.db) || !(scope.roleId==='intl.medical'||patchPatientInScope(dossier.patientId,state,scope)))return [];
      // A newly authorized version does not authorize an older draft's fields.
      return historicalDeltas ? [{c:patch.c,id:dossier.id,set:dossier}] : [patch];
    }
    if (patch.c==='workspaceDrafts') {
      // Historical deltas can contain an earlier owner's private content in
      // both `set` and `before`. Only the unique current row may be sent.
      const current=draftRows.get(String(patch.id));
      return current && scope.userId && String(current.ownerId||'')===scope.userId &&
        (current.patientId==null || current.patientId==='' || (CLINICAL_READ_ROLES.has(scope.roleId) && conditionPatientVisible(current.patientId)))
        ? [{c:'workspaceDrafts',id:current.id,set:current}] : [];
    }
    if (patch.c==='mcmNotes' || patch.c==='patientConditions') {
      // Reject ambiguous raw IDs before applying full-snapshot patient scope
      // and sensitive-field projection; old content is not an authority.
      const current=currentVisibleRow(patch.c,patch.id);
      return current ? [{c:patch.c,id:current.id,set:current}] : [];
    }
    if (PATIENT_LINKED_COLLECTIONS.has(patch.c) || COUNTY_AREA_SCOPED_COLLECTIONS.has(patch.c)) {
      if(scope.roleId==='coordinator'&&!COORDINATOR_CLINICAL_READ.has(patch.c))return [];
      if(!patchInPrincipalScope(patch, state, sess, readIndex))return [];
      if(historicalDeltas) {
        // Any patient- or area-linked record can have been transferred,
        // corrected or redacted since this delta. Do not disclose its old
        // values just because the present row is in scope. Send only current
        // values for changed keys. A missing row cannot be authenticated.
        const current=readIndex.matches(patch.c,patch.id)[0];
        if(!current || patch.del || !patch.set || typeof patch.set!=='object' || Array.isArray(patch.set))return [];
        const set=Object.create(null);
        for(const key of Object.keys(patch.set))if(!FORBIDDEN_KEYS.has(key))
          set[key]=Object.hasOwn(current,key)?current[key]:null;
        return [{c:patch.c,id:patch.id,set}];
      }
      return [patch];
    }
    if (patch.c !== 'calendarEvents') return [patch];
    const current = events.find((event) => event && String(event.id) === String(patch.id));
    if(historicalDeltas){
      const rows=readIndex.matches('calendarEvents',patch.id);
      const event=rows.length===1 && rows[0].id===patch.id ? rows[0] : null;
      if(!event || (event.patientId!=null && !patchInPrincipalScope({c:patch.c,id:event.id,set:event},state,sess,readIndex)))return [];
      if(event.kind==='meeting' && !canManageServerMeetings(scope.roleId) &&
         !(Array.isArray(event.visibleTo) && event.visibleTo.map(String).includes(scope.userId))){
        return Array.isArray(patch.before?.visibleTo) && patch.before.visibleTo.map(String).includes(scope.userId)
          ? [{c:'calendarEvents',id:event.id,del:true}] : [];
      }
      if(patch.del || !patch.set || typeof patch.set!=='object' || Array.isArray(patch.set))return [];
      const set=Object.create(null);
      for(const key of Object.keys(patch.set))if(!FORBIDDEN_KEYS.has(key))
        set[key]=Object.hasOwn(event,key)?event[key]:null;
      return [{c:'calendarEvents',id:event.id,set}];
    }
    const candidate = { ...(current || {}), ...(patch.set || {}) };
    if (candidate.patientId != null && !patchInPrincipalScope({ ...patch, set: candidate }, state, sess, readIndex)) return [];
    const isMeeting = (current && current.kind === 'meeting') || (patch.set && patch.set.kind === 'meeting');
    if (!isMeeting || canManageServerMeetings(scope.roleId)) return [patch];
    if (patch.del) return [{ c: 'calendarEvents', id: patch.id, del: true }];
    const visibleTo = current && Array.isArray(current.visibleTo) ? current.visibleTo.map(String) : [];
    const previousVisibleTo = patch.before && Array.isArray(patch.before.visibleTo) ? patch.before.visibleTo.map(String) : [];
    if (previousVisibleTo.includes(scope.userId) && !visibleTo.includes(scope.userId)) {
      return [{ c: 'calendarEvents', id: patch.id, del: true }];
    }
    return visibleTo.includes(scope.userId) ? [patch] : [];
  });
}

function isGloballyActivated(state) {
  return Boolean(
    state.globallyActivated ||
    (state.db && state.db.settings && state.db.settings.globallyActivated) ||
    (state.db && state.db.meta && state.db.meta.globallyActivated) ||
    (state.db && state.db.meta && state.db.meta.demoDisabled)
  );
}

function isDemoDatabase(state) {
  const meta = (state.db && state.db.meta) || {};
  return Boolean(
    meta.demoMode || meta.demoSeeded || meta.seeded === 'official' ||
    /synthetic|demonstration/i.test(String(meta.label || ''))
  );
}

function sessionSigningSecret() {
  const kv = kvConfig();
  return crypto.createHash('sha256').update(`carelink-sess-v1:${(kv && kv.token) || 'local'}:${CLOUD_KEY}`).digest();
}

function mintSignedSessionToken(cred, username, sessionId, deviceId) {
  const payload = {
    u: String(username || '').toLowerCase(),
    uid: cred.id || `u-${username}`,
    r: cred.roleId || 'staff',
    c: cred.countyId || 'kisumu',
    ...(sessionId ? { sid: sessionId } : {}),
    ...(deviceId ? { d: deviceId } : {}),
    ...(cred.sessionEpoch ? { e: cred.sessionEpoch } : {}),
    iat: Math.floor(Date.now() / 1000),
    n: crypto.randomBytes(9).toString('base64url'),
  };
  const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', sessionSigningSecret()).update(`s1.${bodyB64}`).digest('base64url');
  return `s1.${bodyB64}.${sigB64}`;
}

function verifySignedSessionToken(tok) {
  if (!tok || typeof tok !== 'string' || !tok.startsWith('s1.')) return null;
  const parts = tok.split('.');
  if (parts.length !== 3 || !parts[1] || !parts[2]) return null;
  const expectedSig = crypto.createHmac('sha256', sessionSigningSecret()).update(`s1.${parts[1]}`).digest();
  let actualSig;
  try { actualSig = Buffer.from(parts[2], 'base64url'); } catch { return null; }
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return null; }
  if (!payload || typeof payload !== 'object' || !payload.u || FORBIDDEN_KEYS.has(payload.u)) return null;
  const age = Math.floor(Date.now() / 1000) - Number(payload.iat || 0);
  if (!Number.isFinite(age) || age < -60 || age > IDLE_SECONDS) return null;
  return payload;
}

function extractRequestToken(req) {
  const hdr = req.headers['x-carelink-session'];
  if (hdr && typeof hdr === 'string') return hdr.trim();
  const auth = req.headers.authorization;
  if (auth && typeof auth === 'string' && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return '';
}

/* Who currently owns the account's single-instance lease. `known:false` means the
   store could not be read; callers then keep the session, so a provider hiccup can
   never sign somebody out in the middle of their work. A short in-process cache
   keeps a burst of requests from spending one KV read each; at most it delays a
   takeover notice by a few seconds. */
const _leaseCache = new Map();
/* Verify the lease no more than once every LEASE_CHECK_EVERY_MS per account.
   The lease is what makes a session single-client, so it has to be checked every
   request; but a console that polls state and asks who it is on the same roll
   would otherwise pay two KV reads a turn. The lease value is only ever written
   with a compare-and-set (`NX` to take it, an `EVAL` to renew or a compare-and-
   delete to release), so a stale positive can only ever be one that a concurrent
   sign-in has since replaced - and that window is bounded by this interval. */
const LEASE_CHECK_EVERY_MS = 3000;
/* Test seams: the bandwidth fixture resets its store between checks, so the cache
   must be clearable; nothing in production calls this. */
function __resetLeaseCacheForTests() { _leaseCache.clear(); }
async function sessionLeaseState(username, epoch) {
  const key = sessionLeaseKey(username, epoch);
  const hit = _leaseCache.get(key);
  if (hit && Date.now() - hit.at < LEASE_CHECK_EVERY_MS) return { known: true, owner: hit.owner };
  try {
    /* Read on the writable primary through the same path the rest of the API
       uses, so a lagging replica can never report the wrong lease owner. Outside
       a request context there is no primary-verified read to reuse. */
    const owner = requestSnapshot.getStore() ? await readKvString(key) : await runKvCommand(['GET', key]);
    /* Only a real owner is cached. "Nobody is signed in" is exactly the answer
       that changes the instant somebody signs in, so caching it would reject a
       fresh session for up to the cache window. */
    if (owner !== null && owner !== undefined) {
      if (_leaseCache.size > 500) _leaseCache.clear();
      _leaseCache.set(key, { owner, at: Date.now() });
    } else {
      _leaseCache.delete(key);
    }
    return { known: true, owner: owner === undefined ? null : owner };
  } catch (_e) { return { known: false, owner: null }; }
}
function forgetLeaseCache(username, epoch) {
  try { _leaseCache.delete(sessionLeaseKey(username, epoch)); } catch (_e) {}
}

/* Remember which session is acting on this request. No KV read happens here: a
   request that only reads the database pays nothing for this, and a write pays
   one cached lease check when it is about to commit. */
function rememberActingSession(sess) {
  if (!sess || !sess.username || !sess.sessionId) return;
  const ctx = requestSnapshot.getStore();
  if (!ctx) return;
  ctx.acting = {
    username: String(sess.username).toLowerCase(),
    epoch: sess.sessionEpoch || '',
    sessionId: sess.sessionId,
  };
}
/* A write must be committed by the session that currently owns the account's
   single-client lease. Revocation is what normally retires a superseded session,
   but revocation is a record in the same database a write is about to replace:
   if it is missing, stale, or was never written (a takeover that failed after
   releasing the lease, a provider that lost the write), a session that is no
   longer the account's owner could still commit. Checking the lease on the
   writable primary closes that gap for every write that goes through the state
   save, at the cost of one lease read per writing request.
   `sessionLeaseState` is cached for a few seconds and treats an unreadable store
   as unknown; unknown fails closed here because the alternative is committing a
   change on behalf of a session whose ownership could not be established. */
async function assertActingSessionOwnsLease() {
  const ctx = requestSnapshot.getStore();
  const acting = ctx && ctx.acting;
  if (!acting) return;
  if (ctx.leaseOwnership === 'verified') return;
  let lease;
  try { lease = await sessionLeaseState(acting.username, acting.epoch); }
  catch (_e) { lease = { known: false, owner: null }; }
  if (!lease || !lease.known) {
    throw new CloudStorageError('session_store_unavailable', 'The session could not be verified before saving, so nothing was saved. Retry while connected.');
  }
  if (lease.owner === acting.sessionId) { ctx.leaseOwnership = 'verified'; return; }
  if (!lease.owner) {
    /* The lease has lapsed or was released without a sign-out (for example an
       exit release that fired while this window kept working). The still-valid
       session may take the free lease; exactly one session can win. */
    let claimed = false;
    try { claimed = await reserveLoginSession(acting.username, acting.sessionId, acting.epoch); } catch (_e) { claimed = false; }
    if (claimed) { ctx.leaseOwnership = 'verified'; return; }
  }
  const err = new CloudStorageError('session_superseded', 'Another browser now holds this account, so this change was not saved. Keep the work on this device and sign in again.');
  err.statusCode = 401;
  throw err;
}

async function getSession(state, req) {
  const tok = extractRequestToken(req);
  if (!tok || FORBIDDEN_KEYS.has(tok)) return null;
  if (state.revokedSessions && Object.prototype.hasOwnProperty.call(state.revokedSessions, tok)) return null;
  if (state.sessions && Object.prototype.hasOwnProperty.call(state.sessions, tok)) {
    const s = state.sessions[tok];
    if (s.sessionId && state.revokedSessions && Object.hasOwn(state.revokedSessions, `sid:${s.sessionId}`)) return null;
    const age = (Date.now() - new Date(s.lastSeen || s.createdAt).getTime()) / 1000;
    if (age > IDLE_SECONDS) return null;
    /* A stored record must still own the account lease. If another client has
       taken it, this token is retired *here and now* rather than being honoured
       until the next idle sweep; the record is marked so the window can explain
       itself instead of looking as though it simply forgot the person. */
    /* A takeover revokes the losing session id in `revokedSessions`, which the
       check above already honours, so no extra read is spent here on every poll. */
    const username = String(s.username || '').toLowerCase();
    const cred = state.creds && state.creds[username] || null;
    if (!cred || cred.revokedAt || cred.active === false || !accountIsActive(state,username) || (cred.sessionEpoch && s.sessionEpoch !== cred.sessionEpoch)) return null;
    if (!approvedSessionDevice(state, req, s.deviceId) || !validTemporarySession(cred, s.sessionId, s.deviceId)) return null;
    const user = state.db && Array.isArray(state.db.users)
      ? state.db.users.find((u) => String(u.username || '').toLowerCase() === username)
      : null;
    /* Refresh mutable authorization attributes from the server-owned account
       records on every request, so an old session cannot retain a demoted role
       or an area assignment that an administrator has revoked. */
    rememberActingSession({ username, sessionEpoch: s.sessionEpoch || '', sessionId: s.sessionId });
    return {
      token: tok, ...s, username,
      userId: (cred && cred.id) || (user && user.id) || s.userId,
      roleId: (cred && cred.roleId) || (user && user.roleId) || s.roleId,
      countyId: (cred && cred.countyId) || (user && user.countyId) || s.countyId,
      areaIds: (cred && Array.isArray(cred.areaIds) ? cred.areaIds : null)
        || (user && Array.isArray(user.areaIds) ? user.areaIds : s.areaIds),
      lastSeen: nowISO(),
    };
  }
  /* Upstash Global Redis routes writes to Primary and immediate reads (~5-300 ms
     later) to Read Replicas where `state.sessions[tok]` may not have replicated
     yet. Verify the server-signed HMAC session token so immediate post-login
     `/api/state` and `/api/auth/change-password` calls never 401 on replica lag. */
  const verified = verifySignedSessionToken(tok);
  if (!verified) return null;
  if (verified.sid && state.revokedSessions && Object.hasOwn(state.revokedSessions, `sid:${verified.sid}`)) return null;
  if (!state.setup && Object.keys(state.creds || {}).length === 0 && (!isDemoDatabase(state) || isGloballyActivated(state))) return null;
  const cred = state.creds && Object.prototype.hasOwnProperty.call(state.creds, verified.u)
    ? state.creds[verified.u]
    : null;
  if (!cred || cred.revokedAt || cred.active === false || !accountIsActive(state,verified.u) || (cred.sessionEpoch && verified.e !== cred.sessionEpoch)) return null;
  /* The revocation check above is what retires a superseded session id; nothing
     further is read here, so an unchanged poll still costs one primary check. */
  if (!approvedSessionDevice(state, req, verified.d) || !validTemporarySession(cred, verified.sid, verified.d)) return null;
  rememberActingSession({ username: verified.u, sessionEpoch: cred.sessionEpoch || '', sessionId: verified.sid || null });
  return {
    token: tok,
    username: verified.u,
    sessionEpoch: cred.sessionEpoch || '',
    userId: (cred && cred.id) || verified.uid,
    roleId: (cred && cred.roleId) || verified.r,
    countyId: (cred && cred.countyId) || verified.c || 'kisumu',
    sessionId: verified.sid || null,
    deviceId: verified.d,
    createdAt: new Date(verified.iat * 1000).toISOString(),
    lastSeen: nowISO(),
  };
}

const MAX_BODY_BYTES = 24 * 1024 * 1024;
const MAX_PATCHES_PER_WRITE = 5000;
const MAX_PUBLIC_REQUESTS = 500;
const LOGIN_MAX_FAILURES = 8;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const SAFE_COLLECTION = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const MASTER_PACKAGE_FORMAT = 'carelink-reference-master-v1';
const MASTER_PAYLOAD_FORMAT = 'carelink-reference-payload-v1';
/* The synthetic reference register this installation expects. It is the same
   4,000-patient board register the client seeder produces; a package built from
   a different register is refused rather than half-imported. */
const REFERENCE_PATIENT_COUNT = 4000;
const MASTER_ENCODING = 'brotli-base64';
const MASTER_MAX_CHUNKS = 256;
const MASTER_MAX_CHUNK_CHARS = 600000;
const MASTER_MAX_RAW_BYTES = 160 * 1024 * 1024; /* the 4,000-patient register is ~78 MB uncompressed */
const MASTER_MAX_COMPRESSED_BYTES = 8 * 1024 * 1024;
const MASTER_CHUNK_PREFIX = TRIAL_MODE ? 'carelink_trial_reference_master_v1_' : 'carelink_reference_master_v1_';
const STATE_PAGE_MAX_BYTES = 3 * 1024 * 1024;
const STATE_PAGE_THRESHOLD = 512 * 1024;
const MASTER_PROTECTED_KEYS = new Set([
  'settings', 'meta', 'users', 'roles', 'audit', 'approvals', 'backups',
  'drafts', 'mergeJournal', 'presence', 'sessions', 'creds', 'deltas',
  // Preserve unreconciled welfare, reward, pharmacy and TB records on import.
  'welfareActs', 'contributions', 'credits', 'rewardEvents',
  'clinicalRx', 'stockLots', 'stockMoves', 'tbRequests', 'tbDispenses', 'tbStockCounts', 'tbFindings',
  ...careWorkflow.OWNED, ...devotionRules.OWNED,
]);

function retainsClinicalHistory(db={}) {
  return (db.patients||[]).some(p=>p?.demo!==true&&p?.synthetic!==true)||
    careWorkflow.OWNED.some(key=>Array.isArray(db[key])&&db[key].length>0);
}

/* Roles allowed to change who holds which role, county or account status. */
const ACCOUNT_ADMIN_ROLES = new Set(['chief', 'countyadmin', 'hr', 'director', 'president', 'program.admin']);
/* Fields on a user record that grant or revoke access. */
const PRIVILEGED_USER_FIELDS = new Set([
  'roleId', 'countyId', 'areaIds', 'departmentId', 'jobTitle', 'seatTier', 'unconfirmed',
  'permissions', 'permOverrides', 'scopes', 'status', 'active', 'username', 'mustChange', 'demo',
  'consoles', 'extraRoles', 'deptId', 'hash', 'salt',
]);

function safeObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!FORBIDDEN_KEYS.has(k)) out[k] = v;
  }
  return out;
}

function clipString(v, max = 500) {
  return String(v == null ? '' : v).slice(0, max);
}

function masterChunkKey(uploadId, index) {
  return `${MASTER_CHUNK_PREFIX}${uploadId}_${index}`;
}

function ownedMasterImport(state, uploadId, sess) {
  const job = (state.masterImports || []).find((j) => j.id === uploadId && j.username === sess.username);
  if (!job) throw new MasterPackageError('The reference-master upload session was not found or does not belong to this Chief Administrator.', 'master_upload_not_found');
  return job;
}

function assertSafeJson(value) {
  const stack = [{ value, depth: 0 }];
  let visited = 0;
  while (stack.length) {
    const { value: current, depth } = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (depth > 40 || ++visited > 2500000) {
      throw new MasterPackageError('The reference master has an unsafe or excessively complex structure.');
    }
    for (const [key, child] of Object.entries(current)) {
      if (FORBIDDEN_KEYS.has(key)) throw new MasterPackageError('The reference master contains a forbidden object key.');
      if (child && typeof child === 'object') stack.push({ value: child, depth: depth + 1 });
    }
  }
}

function validateReferencePayload(payload) {
  if (!payload || payload.format !== MASTER_PAYLOAD_FORMAT || !payload.db || typeof payload.db !== 'object' || Array.isArray(payload.db)) {
    throw new MasterPackageError('This is not a CareLink full reference-master payload.');
  }
  const db = payload.db;
  assertSafeJson(db);
  const required = [
    'patients', 'visits', 'pdcas', 'patientConditions', 'support', 'documents',
    'requests', 'transactions', 'employees', 'inventoryItems', 'budgets',
    'referralEntities', 'careBeds', 'careResidents', 'stockLots', 'stockMoves',
  ];
  const missing = required.filter((key) => !Array.isArray(db[key]));
  if (missing.length) throw new MasterPackageError(`The reference master is missing required collection(s): ${missing.join(', ')}.`);
  const patients = db.patients;
  if(careWorkflow.OWNED.some(key=>db[key]!=null&&(!Array.isArray(db[key])||db[key].length))) {
    throw new MasterPackageError('A synthetic reference import cannot supply clinical decisions, evidence provenance, review authorizations or command receipts.', 'master_clinical_workflow_forbidden');
  }
  if(devotionRules.OWNED.some(key=>db[key]!=null&&(!Array.isArray(db[key])||db[key].length))) {
    throw new MasterPackageError('A synthetic reference import cannot supply staff devotion decisions or command receipts.', 'master_devotion_workflow_forbidden');
  }
  if(!patients.every(p=>p?.demo===true||p?.synthetic===true))throw new MasterPackageError('The reference-master route accepts synthetic patients only.', 'master_synthetic_only');
  if (patients.length !== REFERENCE_PATIENT_COUNT) throw new MasterPackageError(`The full reference master must contain exactly ${REFERENCE_PATIENT_COUNT.toLocaleString('en-GB')} patients; it contains ${patients.length}.`);
  if ((db.users || []).some((u) => u && (u.hash || u.salt))) {
    throw new MasterPackageError('The reference master must not contain password hashes or salts.');
  }

  for (const [collection, records] of Object.entries(db)) {
    if (!Array.isArray(records)) continue;
    const ids = new Set();
    for (const record of records) {
      if (!record || typeof record !== 'object') throw new MasterPackageError(`Collection ${collection} contains an invalid record.`);
      if (record.id === undefined || record.id === null) continue;
      const id = String(record.id);
      if (ids.has(id)) throw new MasterPackageError(`Collection ${collection} contains duplicate record ID ${id}.`);
      ids.add(id);
    }
  }

  const patientIds = new Set(patients.map((p) => String(p.id)));
  for (const collection of ['visits', 'pdcas', 'patientConditions', 'support', 'supportIssues', 'documents', 'requests', 'concerns']) {
    for (const record of db[collection] || []) {
      if (record.patientId && !patientIds.has(String(record.patientId))) {
        throw new MasterPackageError(`Collection ${collection} contains a record linked to a missing patient.`);
      }
    }
  }

  const incompleteProfile = patients.filter((p) => !(
    p.id && p.code && p.name && p.dob && p.sha && p.village && p.guardian &&
    p.nationalId && p.ccc && p.phone && p.docsVerified && p.intake && p.carePlan && p.carePlan.objectives &&
    p.clinical && p.clinical.diagnosis && p.clinical.conditionCategory && p.clinical.adherence &&
    p.clinical.adherence !== 'Not recorded' && p.clinical.bp &&
    Number(p.clinical.weightKg) > 0 && Number(p.clinical.baselineWeightKg) > 0 &&
    Number(p.clinical.heightCm) > 0 && Number(p.clinical.bmi) > 0
  )).length;
  const visitCounts = new Map();
  (db.visits || []).filter((v) => v.date && v.type && v.outcome && v.summary && v.nextDue && v.by && Number(v.weight) > 0)
    .forEach((v) => visitCounts.set(v.patientId, (visitCounts.get(v.patientId) || 0) + 1));
  const withoutTwelveVisits = patients.filter((p) => (visitCounts.get(p.id) || 0) < 12).length;
  const reviewedPatients = new Set((db.pdcas || []).filter((p) => Array.isArray(p.reviews) && p.reviews.some((r) =>
    r && r.kind === 'review' && Number(r.dueDay) > 0 && Number(r.dueDay) % 30 === 0 &&
    r.completedAt && r.status === 'closed' && r.plan && r.doNote && r.checkNote && r.actNote
  )).map((p) => p.patientId));
  const withoutReviewedPdca = patients.filter((p) => !reviewedPatients.has(p.id)).length;
  const conditionPatients = new Set((db.patientConditions || []).map((r) => r.patientId));
  const supportPatients = new Set((db.support || []).map((r) => r.patientId));
  const documentPatients = new Set((db.documents || []).map((r) => r.patientId));
  const withoutRelated = patients.filter((p) => !conditionPatients.has(p.id) || !supportPatients.has(p.id) || !documentPatients.has(p.id)).length;
  const discharged = patients.filter((p) => p.status === 'discharged');
  const incompleteDischarge = discharged.filter((p) => !p.dischargeReferral || !p.dischargeSummary).length;
  const evidencedTransactions = (db.transactions || []).filter((t) => t.receipt || t.ref).length;
  const verifiedForms = (db.formRecords || []).filter((f) => f.status === 'verified' || f.status === 'submitted').length;
  const completedRequests = (db.requests || []).filter((r) => ['completed', 'reconciled'].includes(r.status));
  const reportedRequests = completedRequests.filter((r) => Boolean(r.clinicalReport)).length;
  const operationalExpected = (db.transactions || []).length + (db.formRecords || []).length + completedRequests.length;
  const operationalActual = evidencedTransactions + verifiedForms + reportedRequests;
  const codes = new Set(); const cccNumbers = new Set(); const nationalIds = new Set();
  let uniqueIdentifiers = 0;
  patients.forEach((p) => {
    const unique = p.code && p.ccc && p.nationalId && !codes.has(p.code) && !cccNumbers.has(p.ccc) && !nationalIds.has(p.nationalId);
    if (unique) uniqueIdentifiers++;
    codes.add(p.code); cccNumbers.add(p.ccc); nationalIds.add(p.nationalId);
  });

  const checks = [
    { key: 'profiles', label: `${patients.length.toLocaleString('en-GB')} complete demographic, identity, anthropometric, adherence and care-plan profiles`, actual: patients.length - incompleteProfile, expected: patients.length },
    { key: 'identifiers', label: 'Unique patient code, CCC number and national identifier for every patient', actual: uniqueIdentifiers, expected: patients.length },
    { key: 'visits', label: 'At least 12 complete longitudinal visits for every patient', actual: patients.length - withoutTwelveVisits, expected: patients.length },
    { key: 'pdcas', label: 'A PDCA cycle with a completed, structured 30-day review for every patient', actual: patients.length - withoutReviewedPdca, expected: patients.length },
    { key: 'related', label: 'Condition, household-support and document coverage for every patient', actual: patients.length - withoutRelated, expected: patients.length },
    { key: 'discharges', label: 'Structured referral and discharge summary for every discharged patient', actual: discharged.length - incompleteDischarge, expected: discharged.length },
    { key: 'operations', label: 'Receipts, verified forms and clinical completion reports for operational records', actual: operationalActual, expected: operationalExpected },
  ];
  const failed = checks.filter((c) => c.actual !== c.expected);
  if (failed.length) {
    throw new MasterPackageError(`The reference master did not pass every completeness check: ${failed.map((c) => `${c.key} ${c.actual}/${c.expected}`).join('; ')}.`, 'master_quality_failed');
  }

  const counts = {};
  for (const [key, value] of Object.entries(db)) if (Array.isArray(value)) counts[key] = value.length;
  return {
    counts,
    quality: {
      passed: true,
      patientRegistryCompleteness: 100,
      recordsChecked: Object.values(counts).reduce((sum, n) => sum + n, 0),
      patientsChecked: patients.length,
      fieldChecks: patients.length * 6,
      checks: checks.map((c) => ({ ...c, passed: true })),
    },
  };
}

function splitLargeStateCollections(db) {
  if (!db || typeof db !== 'object') return { db, pagedCollections: [] };
  const base = { ...db };
  const pagedCollections = [];
  for (const [key, value] of Object.entries(db)) {
    if (!Array.isArray(value)) continue;
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes <= STATE_PAGE_THRESHOLD) continue;
    pagedCollections.push({ name: key, count: value.length, bytes });
    delete base[key];
  }
  return { db: base, pagedCollections };
}

function publicRef(prefix) {
  return `${prefix}-${crypto.randomInt(100000, 1000000)}`;
}

function pruneSessions(state) {
  const now = Date.now();
  for (const [tok, s] of Object.entries(state.sessions || {})) {
    const last = new Date(s.lastSeen || s.createdAt).getTime();
    if (!Number.isFinite(last) || (now - last) / 1000 > IDLE_SECONDS) delete state.sessions[tok];
  }
  for (const [tok, ts] of Object.entries(state.revokedSessions || {})) {
    if (!Number.isFinite(Number(ts)) || (now - Number(ts)) / 1000 > IDLE_SECONDS) delete state.revokedSessions[tok];
  }
  if (state.selfSignedOutSessions && typeof state.selfSignedOutSessions === 'object' && !Array.isArray(state.selfSignedOutSessions))
    for (const key of Object.keys(state.selfSignedOutSessions))
      if (!Object.hasOwn(state.revokedSessions || {},key)) delete state.selfSignedOutSessions[key];
}

function loginLockRemainingMs(state, username) {
  const rec = (state.loginFailures || {})[username];
  if (!rec || !rec.lockedUntil) return 0;
  return Math.max(0, rec.lockedUntil - Date.now());
}

function recordLoginFailure(state, username) {
  state.loginFailures = state.loginFailures || {};
  const now = Date.now();
  const rec = state.loginFailures[username] || { count: 0, first: now };
  if (now - rec.first > LOGIN_WINDOW_MS) { rec.count = 0; rec.first = now; }
  rec.count += 1;
  if (rec.count >= LOGIN_MAX_FAILURES) rec.lockedUntil = now + LOGIN_LOCK_MS;
  state.loginFailures[username] = rec;
}

/* Unauthenticated forms keep only flat text fields of bounded size, so a public caller
   cannot override routing/status fields or bloat the shared database. */
function sanitizePublicSubmission(body) {
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(safeObject(body))) {
    if (count >= 40 || !/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) continue;
    if (['id', 'ref', 'reference', 'status', 'urgent', 'assignedAdminUsername', 'submittedAt', 'at'].includes(k)) continue;
    if (v == null || typeof v === 'object') continue;
    out[k] = clipString(v, 1000);
    count++;
  }
  return out;
}

async function readJsonBody(req) {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length === 0 || req.body.length > MAX_BODY_BYTES) return {};
    try { return JSON.parse(req.body.toString('utf8')); } catch { return {}; }
  }
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    const trimmed = req.body.trim();
    if (!trimmed || trimmed.length > MAX_BODY_BYTES) return {};
    try { return JSON.parse(trimmed); } catch { return {}; }
  }
  /* If Vercel's runtime already consumed/ended the incoming stream (e.g. empty
     POST body where req.body === undefined), never wait on 'end' — it has
     already fired and would otherwise hang until Function maxDuration. */
  if (req.readableEnded || req.complete || typeof req.on !== 'function') return {};
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    let streamTimer = null;
    const finish = (v) => {
      if (!done) {
        done = true;
        if (streamTimer) clearTimeout(streamTimer);
        resolve(v);
      }
    };
    let inSetup = true;
    streamTimer = setTimeout(() => {
      if (inSetup) return;
      finish({});
    }, 10000);
    inSetup = false;
    req.on('data', (c) => {
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
      size += buf.length;
      if (size > MAX_BODY_BYTES) { finish({}); req.destroy?.(); return; }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (!chunks.length) return finish({});
      try { finish(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { finish({}); }
    });
    req.on('error', () => finish({}));
  });
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.end(JSON.stringify(payload));
}

/* Shared Online Intelligence responder grounded in live online DB */
async function answerOnlineIntelligence(state, session, body) {
  const prompt = clipString(body.prompt || body.message || '', 12000).trim();
  const db = state.db || {};
  /* Scope is derived from the verified session only - never from client-supplied context. */
  const cred = (state.creds || {})[session.username] || {};
  const dbUser = (db.users || []).find((u) => String(u.username || '').toLowerCase() === session.username) || {};
  const user = { ...dbUser, roleId: cred.roleId || dbUser.roleId, countyId: cred.countyId || dbUser.countyId };
  const countyId = user.countyId || 'kisumu';
  const isGlobalScope = ['chief', 'director', 'president', 'program.admin', 'auditor', 'intldata', 'it'].includes(user.roleId);
  const patients = (db.patients || []).filter((p) => isGlobalScope || p.countyId === countyId);
  const activePatients = patients.filter((p) => ['active', 'extended', 'enrolled'].includes(p.status));
  const requests = (db.requests || []).filter((r) => isGlobalScope || r.countyId === countyId);
  const openReqs = requests.filter((r) => !['closed', 'rejected', 'reconciled'].includes(r.status));
  const txs = (db.transactions || []).filter((t) => isGlobalScope || t.countyId === countyId);
  const adminOps = db.adminOps || {};
  const statutory = (adminOps.statutory || []).filter((s) => isGlobalScope || s.countyId === countyId);
  const pendingStat = statutory.filter((s) => s.status !== 'paid');
  const dayOfMonth = new Date().getDate();
  const daysTo9th = dayOfMonth <= 9 ? 9 - dayOfMonth : 0;

  /* Optional external cloud LLM enrichment if key configured on deployment */
  const apiKey = process.env.OPENAI_API_KEY || '';
  if (apiKey && prompt) {
    try {
      const sys = `You are CareLink Online Intelligence serving LOMAMO Foundation Kenya from the unified online CareLink C-DIMS database.
Signed-in role: ${user.roleId || 'staff'} (${isGlobalScope ? 'All Counties' : countyId}).
Live scoped counts: ${patients.length} patients (${activePatients.length} active), ${openReqs.length} open hospital requests, ${txs.length} financial transactions, ${pendingStat.length} pending 9th-of-month statutory remittances (SHIF, PAYE, KRA, NSSF).
Never diagnose or prescribe. Keep responses concise, structured, and grounded in these verified figures.`;
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: process.env.CARELINK_OPENAI_MODEL || 'gpt-4o-mini',
          temperature: 0.2,
          messages: [{ role: 'system', content: sys }, { role: 'user', content: prompt }],
        }),
      });
      if (r.ok) {
        const j = await r.json();
        const text = j.choices?.[0]?.message?.content;
        if (text) return { ok: true, engine: 'CareLink Online Cloud Intelligence', reply: text };
      }
    } catch {
      /* fall through to deterministic CareLink Online Domain Intelligence */
    }
  }

  const lines = [
    `CareLink Shared Online Intelligence · Live Cloud Database (rev ${state.rev})`,
    `Scope: ${isGlobalScope ? 'Kisumu Head Office & Homa Bay County (Organisation-Wide)' : countyId.toUpperCase() + ' County Scope'}`,
    `• Scoped Caseload: ${activePatients.length.toLocaleString('en-KE')} active of ${patients.length.toLocaleString('en-KE')} registered beneficiaries.`,
    `• Hospital Pipeline: ${openReqs.length.toLocaleString('en-KE')} open referral/transport requests awaiting clinical, focal desk, or receipt closure.`,
    `• Admin & Finance Cadence: Daily Patient Pay-As-You-Go & Daily Staff Transport active; Weekly Supplier schedule tracked; ${
      dayOfMonth <= 9
        ? `${daysTo9th} day(s) remaining before the 9th statutory deadline (SHIF, PAYE, KRA, NSSF)`
        : `9th statutory window passed for current month (${pendingStat.length} item(s) still open)`
    }.`,
    `• Operational Expenses & Reporting: Monthly Operational Wages, Administrative Wages, and Monthly Financial Reports tracked (Homa Bay reports for Kenya prepared by Kisumu Head Office Admin).`,
  ];
  return { ok: true, engine: 'CareLink Shared Online Intelligence', reply: lines.join('\n') };
}

function readBundledReferenceManifest() {
  return generateReferenceManifest();
}

async function ensureFreshStateMinRev(currentState, minRev) {
  const target = Number(minRev) || 0;
  let s = currentState;
  if (target <= 0 || (Number(s.rev) || 0) >= target) return s;
  const waits = [150, 350, 700];
  for (const ms of waits) {
    await new Promise((r) => setTimeout(r, ms));
    const reloaded = await loadCloudState();
    s = reloaded.state;
    if ((Number(s.rev) || 0) >= target) break;
  }
  return s;
}

/* The one-time handoff is encrypted with a key derived from the Chief's
   reauthentication password. It is never written in cleartext. A short-lived
   recovery copy protects against a lost HTTP response after a successful CAS. */
function sealCredentialPack(rows, password, chiefUsername) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, PBKDF2_ROUNDS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(chiefUsername));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(rows), 'utf8'), cipher.final()]);
  return { chiefUsername, expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: ciphertext.toString('base64') };
}
function openCredentialPack(pack, password, chiefUsername) {
  if (!pack || pack.chiefUsername !== chiefUsername || !Number.isFinite(pack.expiresAt) || pack.expiresAt <= Date.now()) return null;
  try {
    const key = crypto.pbkdf2Sync(password, Buffer.from(pack.salt, 'base64'), PBKDF2_ROUNDS, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(pack.iv, 'base64'));
    decipher.setAAD(Buffer.from(chiefUsername));
    decipher.setAuthTag(Buffer.from(pack.tag, 'base64'));
    const rows = JSON.parse(Buffer.concat([decipher.update(Buffer.from(pack.data, 'base64')), decipher.final()]).toString('utf8'));
    return Array.isArray(rows) ? rows : null;
  } catch { return null; }
}
function chiefReauthenticated(state, sess, password) {
  const cred = sess && state.creds && state.creds[sess.username];
  return Boolean(sess && sess.roleId === 'chief' && cred && cred.roleId === 'chief' &&
    !cred.mustChange && typeof password === 'string' && verifyPassword(password, cred.salt, cred.digest));
}

/* Work addresses are never derived from a person's name or username. Only
   explicit Chief attestation in the server mailbox register makes an address
   eligible for export. Email/SMS delivery and provider verification are Phase 2. */
const OFFICIAL_EMAIL_DOMAIN = 'lomamofoundation.org';
/* Retain sign-in compatibility for an EXISTING legacy account address; this
   matching helper neither creates a mailbox nor makes it exportable. */
const ORG_ALIAS_DOMAINS = new Set([OFFICIAL_EMAIL_DOMAIN, 'lomamo.npo', 'lomamofoundation.co.ke']);
function aliasKey(value){
  const clean = String(value || '').trim().toLowerCase();
  const at = clean.lastIndexOf('@');
  if (at < 1) return clean;
  const local = clean.slice(0, at).replace(/[^a-z0-9._-]/g, '');
  const domain = clean.slice(at + 1);
  return `${local}@${ORG_ALIAS_DOMAINS.has(domain) ? '*' : domain}`;
}

function chiefUsernameOr(username){ return String(username || 'chief.admin').replace(/[^a-z0-9._-]/g, '') || 'chief.admin'; }

function rebuildOfficialAccounts(state, sess) {
  const db = state.db || (state.db = {});
  const existing = Array.isArray(db.users) ? db.users : [];
  const chiefCred = state.creds[sess.username];
  const chiefOld = existing.find(u => u && String(u.username || '').toLowerCase() === sess.username) || {};
  const chiefId = String(chiefCred.id || chiefOld.id || 'u-chief-admin');
  const byName = new Map(existing.filter(Boolean).map(u => [String(u.username || '').toLowerCase(), u]));
  const used = new Set([chiefId]);
  const ids = new Map([['chief.admin', chiefId]]);
  for (const r of officialStructure.roster) {
    if (r.roleId === 'chief') continue;
    const old = byName.get(r.username);
    const preferred = old && old.id ? String(old.id) : `u-${r.username.replace(/\./g, '-')}`;
    let id = preferred;
    if (used.has(id)) id = `u-rebuild-${r.username.replace(/[^a-z0-9]/g, '-')}`;
    if (used.has(id)) throw new Error('Duplicate official account identifier');
    used.add(id); ids.set(r.username, id);
  }
  const idByOfficialId = new Map([...ids].map(([username, id]) => [username === 'chief.admin' ? 'u-chief-admin' : `u-${username.replace(/\./g, '-')}`, id]));
  const now = nowISO();
  const nextCreds = { [sess.username]: { ...chiefCred } };
  const nextUsers = [];
  const rows = [];
  const passwords = new Set();
  for (const r of officialStructure.roster) {
    const chief = r.roleId === 'chief';
    const username = chief ? sess.username : r.username;
    const id = chief ? chiefId : ids.get(r.username);
    const email = chief ? (chiefCred.email || '') : rosterMailbox(state,r);
    const user = {
      id, username, name:r.name, roleId:r.roleId, countyId:r.countyId,
      areaIds:r.areas || [], departmentId:r.dept, jobTitle:r.job,
      reportsTo: idByOfficialId.get(r.reportsTo) || null,
      email, unconfirmed:Boolean(r.unconfirmed), surnamePending:Boolean(r.surnamePending),
      seatNote:r.note || '', visitDays:r.visitDays || [], visitDaysNote:r.visitDaysNote || '',
      canLeaveMonday:Boolean(r.canLeaveMonday), execTeam:officialStructure.exec.includes(r.username),
      ...(r.permOverrides ? { permOverrides:r.permOverrides } : {}),
      status: r.unconfirmed ? 'unconfirmed' : 'active', active:!r.unconfirmed,
      mustChange: !chief && !r.unconfirmed, mustChangePassword: !chief && !r.unconfirmed, dpaFirstLoginRequired: !chief && !r.unconfirmed,
      demo:false, provisioned:!r.unconfirmed, createdBy:chiefId, created:now,
    };
    if (chief) {
      user.mustChange = Boolean(chiefCred.mustChange);
      user.mustChangePassword = Boolean(chiefCred.mustChange);
      user.created = chiefOld.created || now;
      nextCreds[username].name = r.name;
    } else if (!r.unconfirmed) {
      let password;
      do { password = generateStrongPassword(); } while (passwords.has(password));
      passwords.add(password);
      const { salt, digest } = hashPassword(password);
      nextCreds[username] = { id, username, email, name:r.name, roleId:r.roleId, countyId:r.countyId,
        areaIds:r.areas || [], departmentId:r.dept, salt, digest, mustChange:true,
        temporary:temporaryMetadata(state,sess.username),
        issuedAt:now, issuedBy:sess.username,
        sessionEpoch:crypto.randomBytes(16).toString('hex'), updatedAt:now };
      rows.push({ id, name:r.name, username, email, tempPassword:password, roleId:r.roleId,
        role:(officialStructure.roles.find(x=>x.id===r.roleId) || {}).name || r.roleId,
        department:r.dept, county:r.countyId, jobTitle:r.job, expiresAt:new Date(nextCreds[username].temporary.expiresAt).toISOString() });
    }
    nextUsers.push(user);
  }
  /* Keep legacy identities as inactive attribution records; no credential or
     role authority survives for them. Preserve the old IDs used in demo data. */
  const newNames = new Set(nextUsers.map(u=>u.username));
  for (const old of existing) {
    if (!old || newNames.has(String(old.username || '').toLowerCase()) || used.has(String(old.id || ''))) continue;
    const clean = { ...old, status:'inactive', active:false, archivedByRebuild:true };
    delete clean.hash; delete clean.salt; delete clean.permOverrides;
    nextUsers.push(clean);
  }
  db.users = nextUsers;
  /* Relink the employee directory while preserving leave and other records. */
  const officialUsers = nextUsers.filter(u=>!u.archivedByRebuild);
  const employeeByName = new Map(officialUsers.map(u=>[u.username, u]));
  const oldUsernameById = new Map(existing.filter(Boolean).map(u=>[String(u.id || ''), String(u.username || '').toLowerCase()]));
  const linked = new Set();
  db.employees = Array.isArray(db.employees) ? db.employees : [];
  for (const employee of db.employees) {
    if (!employee) continue;
    const uname = String(employee.username || oldUsernameById.get(String(employee.userId || '')) || '').toLowerCase();
    const u = employeeByName.get(uname);
    if (!u) continue;
    employee.userId = u.id; employee.username = u.username; employee.name = u.name;
    employee.dept = u.departmentId; employee.county = u.countyId; employee.role = u.jobTitle;
    employee.unconfirmed = u.unconfirmed; employee.visitDays = u.visitDays;
    employee.visitDaysNote = u.visitDaysNote; employee.canLeaveMonday = u.canLeaveMonday;
    linked.add(u.id);
  }
  for (const u of officialUsers) if (!linked.has(u.id)) db.employees.push({
    id:`emp-official-${u.username.replace(/[^a-z0-9]/g, '-')}`, userId:u.id, username:u.username,
    name:u.name, dept:u.departmentId, county:u.countyId, role:u.jobTitle,
    status:u.unconfirmed ? 'unconfirmed' : 'active', unconfirmed:u.unconfirmed,
    visitDays:u.visitDays, visitDaysNote:u.visitDaysNote, canLeaveMonday:u.canLeaveMonday,
  });
  const officialRoleIds = new Set(officialStructure.roles.map(r=>r.id));
  db.roles = [...officialStructure.roles, ...(Array.isArray(db.roles) ? db.roles.filter(r=>r && !officialRoleIds.has(r.id)) : [])];
  state.creds = nextCreds;
  state.sessions = Object.fromEntries(Object.entries(state.sessions || {}).filter(([,s])=>s && String(s.username || '').toLowerCase()===sess.username));
  state.loginFailures = {};
  for (const field of ['pendingActivations', 'emergencyCodes']) {
    if (Array.isArray(db[field])) db[field] = db[field].filter(x=>x && String(x.username || '').toLowerCase()===sess.username);
  }
  for (const field of ['activations', 'emergencies']) {
    if (Array.isArray(state[field])) state[field] = state[field].filter(x=>x && String(x.username || '').toLowerCase()===sess.username);
  }
  state.org = { ...(state.org || {}), emailDomain:OFFICIAL_EMAIL_DOMAIN };
  db.settings = { ...(db.settings || {}), org:{ ...((db.settings && db.settings.org) || {}), emailDomain:OFFICIAL_EMAIL_DOMAIN } };
  state.rev = (Number(state.rev) || 0) + 1;
  state.rebuildRevision = state.rev;
  state.deltas = [];
  appendServerAudit(state, chiefId, 'system.accounts_rebuilt', 'installation', 'official-hierarchy',
    `Official hierarchy rebuilt; ${rows.length} named staff credentials issued, ${officialStructure.roster.filter(r=>r.unconfirmed).length} unconfirmed seats disabled. Chief credential preserved; non-account records retained.`,{deviceId:sess.deviceId,rowCount:rows.length});
  return rows;
}

/* The opaque browser proof is an HttpOnly same-origin cookie, not a supplied
   fingerprint. Password-verified browsers are enrolled automatically; tokens
   remain bound to that proof and explicitly revoked browsers remain blocked. */
const DEVICE_COOKIE = 'carelink_device_v1';
const ENTRY_THEME_IDS = new Set(['heritage', 'clinic']);
function systemConfig(state) {
  const settings = state.db && state.db.settings || {};
  const cfg = settings.system && settings.system.config || {};
  const entryTheme = ENTRY_THEME_IDS.has(cfg.entryTheme) ? cfg.entryTheme :
    (settings.landingThemeExplicit && ENTRY_THEME_IDS.has(settings.landingTheme) ? settings.landingTheme : 'clinic');
  const days = Number(cfg.temporaryPasswordDays);
  return { entryTheme, temporaryPasswordDays:Number.isInteger(days) && days >= 1 && days <= 30 ? days : 7 };
}
function deviceProof(req) {
  const cookie = String(req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(DEVICE_COOKIE + '='));
  const proof = cookie ? cookie.slice(DEVICE_COOKIE.length + 1) : '';
  return /^[A-Za-z0-9_-]{43}$/.test(proof) ? proof : '';
}
function setDeviceCookie(req, res, proof) {
  const host = String(req.headers.host || '').split(':')[0];
  const local = ['localhost','127.0.0.1','0.0.0.0'].includes(host);
  res.setHeader('Set-Cookie', `${DEVICE_COOKIE}=${proof}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${local && req.headers['x-forwarded-proto'] !== 'https' ? '' : '; Secure'}`);
}
function approvedSessionDevice(state, req, expected) {
  const proof = deviceProof(req);
  if (!proof || !expected || !state.devicePolicyInstalled) return false;
  const id = sha256Hex(proof);
  const record = state.devices && state.devices[id];
  return id === expected && record && record.status === 'approved';
}
function accountIsActive(state,username) {
  const user=(state.db && state.db.users || []).find(u=>u && String(u.username||'').toLowerCase()===username);
  return !user || (!user.unconfirmed && user.active!==false && !['inactive','unconfirmed','revoked'].includes(user.status));
}
function validTemporarySession(cred, sessionId, deviceId) {
  return !cred.temporary || (Number(cred.temporary.expiresAt) > Date.now() &&
    Boolean(cred.temporary.usedAt) && cred.temporary.sessionId === sessionId && cred.temporary.deviceId === deviceId);
}
function temporaryMetadata(state,issuedBy) {
  return {issuedBy,issuedAt:nowISO(),expiresAt:Date.now()+systemConfig(state).temporaryPasswordDays*86400000,usedAt:null,sessionId:null,deviceId:null};
}
/* Device admission needs the full device register, which a sharded installation
   keeps in its manifest head - so a sharded sign-in does NOT need to reconstruct
   the whole workspace (all patient shards) just to read it. Only a legacy head
   with no manifest has to fall back to a full read. This was the single largest
   cost of signing in on a large installation: the login read every patient shard
   twice, once for admission and once to write the session back. */
async function hydrateSecurityState(state) {
  if (state._headOnly && !state._shardedManifest) {
    const full = (await loadCloudState()).state;
    Object.assign(state, full);
    delete state._headOnly;
  }
}
async function admitLoginDevice(state, req, res, body, cred, {save = true} = {}) {
  await hydrateSecurityState(state);
  const current = state.creds && state.creds[cred.username];
  if (!current || current.digest !== cred.digest || current.sessionEpoch !== cred.sessionEpoch) {
    return {ok:false,code:'state_conflict',error:'The account changed while signing in. Please retry.'};
  }
  let proof = deviceProof(req);
  if (!proof) { proof = crypto.randomBytes(32).toString('base64url'); setDeviceCookie(req, res, proof); }
  const id = sha256Hex(proof);
  state.devices = state.devices || {};
  let record = state.devices[id];
  if (record && ['rejected','revoked'].includes(record.status)) return {ok:false,code:'device_rejected',
    deviceId:id, deviceStatus:record.status, error:'This browser has been explicitly revoked. Contact the Chief System Administrator.'};
  if (record && record.status === 'approved' && state.devicePolicyInstalled) return {ok:true,deviceId:id};
  if (!record) {
    if (Object.keys(state.devices).length >= 5000) return {ok:false,code:'device_registry_full',error:'The browser register is full. Contact the Chief System Administrator.'};
    const type = ['computer','tablet','phone','other'].includes(body.deviceType) ? body.deviceType : 'other';
    record = state.devices[id] = {id, label:clipString(body.deviceLabel || (typeof body.device === 'string' ? body.device : '') || 'Staff browser',100),
      type, firstSeen:nowISO(), requestedBy:cred.username, users:[cred.username], status:'approved'};
    appendServerAudit(state, cred.username, 'device.enrolled', 'device', id, 'Browser automatically enrolled after successful credential verification.', {deviceId:id,type});
  } else if (record.status === 'pending') {
    record.status = 'approved';
    appendServerAudit(state, cred.username, 'device.enrolled', 'device', id, 'Pending browser enrolled after successful credential verification.', {deviceId:id});
  }
  if (record.status !== 'approved') return {ok:false,code:'device_rejected',error:'This browser registration cannot be used. Contact the Chief System Administrator.'};
  state.devicePolicyInstalled = true;
  const known = Array.isArray(record.users) ? record.users : [];
  record.users = [...new Set([...known, cred.username])].slice(-100);
  record.lastSeen = nowISO();
  if (save) await saveCloudAuthMetadata(state);
  return {ok:true,deviceId:id};
}
function rosterMailbox(state, seat) {
  if (TRIAL_MODE || seat.unconfirmed) return '';
  const attestation = state.mailboxes && state.mailboxes[seat.username];
  const address = String(attestation && attestation.email || '').trim().toLowerCase();
  return attestation && attestation.confirmedBy && /^[a-z0-9._-]+@lomamofoundation\.org$/.test(address) ? address : '';
}

function staffExportRoster(sess, state) {
  if (TRIAL_MODE) return (state.db?.users || []).filter(u=>u && u.synthetic === true && u.demo === true).map(u=>({
    username:u.username,name:u.name,roleId:u.roleId,countyId:u.countyId,areas:u.areaIds || [],dept:u.departmentId,job:u.jobTitle,unconfirmed:false,
  }));
  // A commissioned Chief may have chosen a different username. Do not export
  // a fictitious chief.admin login that does not exist on this installation.
  return officialStructure.roster.map(seat => seat.roleId === 'chief'
    ? {...seat, username:sess.username} : seat);
}

function credentialExportRow(state, seat) {
  return { username:seat.username, name:seat.name, roleId:seat.roleId, department:seat.dept, county:seat.countyId,
    jobTitle:seat.job, unconfirmed:Boolean(seat.unconfirmed), email:rosterMailbox(state,seat),
    mailboxConfirmed:Boolean(rosterMailbox(state,seat)), temporaryPassword:'', expiresAt:null };
}

async function handleRequest(req, res) {
  const urlObj = new URL(req.url || '/api/health', `http://${req.headers.host || 'localhost'}`);
  const queryPath = req.query && typeof req.query.__path === 'string' ? req.query.__path : null;
  const rewritten = urlObj.searchParams.get('__path') || queryPath;
  let route = rewritten
    ? rewritten.replace(/^\/+|\/+$/g, '')
    : urlObj.pathname.replace(/^\/?api\/?/, '').replace(/\/+$/, '');
  const method = (req.method || 'GET').toUpperCase();
  if (!['GET','HEAD','OPTIONS'].includes(method) && req.headers.origin) {
    let sameOrigin = false;
    try { sameOrigin = new URL(req.headers.origin).host === req.headers.host; } catch { /* fail closed */ }
    if (!sameOrigin) return sendJson(res, 403, {ok:false,code:'origin_denied',error:'Use this installation’s own origin for account and data changes.'});
  }
  if ((route === '' || route === 'index') && method === 'GET') route = 'health';

  // A Vercel preview must never fall back to ordinary KV credentials. This
  // guard precedes diagnostics and every provider read, including session and
  // setup routes. Explicit isolated trials use their own existing safeguards.
  if (process.env.VERCEL_ENV === 'preview' && !TRIAL_MODE) {
    if (['admin/referral-seat/confirm','admin/referral-seat/recover',
      'workspace-flows','workspace-flows/patients','workspace-flows/receipt','workspace-flows/cancel',
      'workspace-flows/team','workspace-flows/team-patients','workspace-flows/team-people',
      'workspace-flows/team-receipt','workspace-flows/team-recent','workspace-flows/team-cancel'].includes(route))
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    return sendJson(res,503,{ok:false,code:'preview_isolation_required',
      error:'This preview requires an isolated trial configuration. No data was accessed.'});
  }

  if (!TRIAL_MODE && (process.env.CARELINK_TRIAL_MODE || process.env.CARELINK_TRIAL_HOST || process.env.CARELINK_TRIAL_SETUP_SECRET ||
      process.env.CARELINK_TRIAL_KV_REST_API_URL || process.env.CARELINK_TRIAL_KV_REST_API_TOKEN)) {
    return sendJson(res, 503, {ok:false,code:'trial_mode_invalid',error:'Incomplete or invalid isolated-trial configuration. No data was accessed.'});
  }
  if (TRIAL_MODE) {
    const host = String(req.headers.host || '').toLowerCase();
    const configuredHost = String(process.env.CARELINK_TRIAL_HOST || '').trim().toLowerCase();
    const protectedHosts = new Set(['care-link-dims-dev-three.vercel.app', 'care-link-dims-dev.vercel.app', 'theqwengacfs.github.io']);
    if (!configuredHost || host !== configuredHost || protectedHosts.has(host) || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/.test(host)) {
      return sendJson(res, 503, {ok:false,code:'trial_host_invalid',error:'The isolated trial host is not configured correctly. No data was accessed.'});
    }
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(String(process.env.CARELINK_TRIAL_SETUP_SECRET || ''))) {
      return sendJson(res, 503, {ok:false,code:'trial_setup_secret_required',error:'The isolated trial requires a 32-byte random base64url setup secret before it can run.'});
    }
    /* A distinct variable and key namespace are not a substitute for a
       separate KV database. Refuse a database containing the live root even
       if the operator accidentally supplied its credentials here. */
    const liveKeyExists = await runKvCommand(['EXISTS', LIVE_CLOUD_KEY], 10000, 'read');
    if (liveKeyExists !== 0 && liveKeyExists !== '0') {
      return sendJson(res, 503, {ok:false,code:'trial_live_store_detected',error:'This database contains a live CareLink root or could not be checked. Use a separate empty trial database; no trial data was written.'});
    }
    if (['setup', 'setup/reset-first-run', 'setup/activate-global'].includes(route) && method === 'POST') {
      return sendJson(res, 403, {ok:false,code:'trial_setup_locked',error:'The isolated trial is initialized only through its protected one-time setup. Production setup and activation are disabled.'});
    }
    if (route === 'trial/initialize' && method === 'POST') {
      const supplied = String(req.headers['x-carelink-trial-setup-secret'] || '');
      const expected = String(process.env.CARELINK_TRIAL_SETUP_SECRET || '');
      const a = crypto.createHash('sha256').update(supplied).digest();
      const b = crypto.createHash('sha256').update(expected).digest();
      if (!supplied || !crypto.timingSafeEqual(a, b)) return sendJson(res, 403, {ok:false,code:'trial_setup_denied',error:'Trial setup authorization failed.'});
    }
  }

  /* 0a. Safe Non-Sensitive KV Connection Diagnostics (never exposes tokens or PII) */
  if (route === 'kv-diagnostics' && method === 'GET') {
    const cands = kvCandidates({ allowReadOnlyFallback: true });
    const tcpCands = redisTcpCandidates();
    if (!cands.length && !tcpCands.length) {
      return sendJson(res, 503, {
        ok: false,
        configured: false,
        code: 'kv_required',
        error: 'CareLink online storage is not configured. Set KV_REST_API_URL and KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL / REDIS_URL / KV_URL) in Vercel.',
      });
    }
    const hosts = [
      ...cands.map((c) => { try { return new URL(c.url).host; } catch { return 'invalid-url'; } }),
      ...tcpCands.map((t) => `${t.protocol}//${t.host}:${t.port}`),
    ];
    try {
      const head = await loadCloudHead();
      return sendJson(res, 200, {
        ok: true,
        configured: true,
        candidateCount: cands.length + tcpCands.length,
        restCandidates: cands.length,
        tcpCandidates: tcpCands.length,
        hosts,
        rev: head.state.rev || 0,
        setup: Boolean(head.state.setup),
        globallyActivated: Boolean(head.state.globallyActivated),
      });
    } catch (err) {
      if (err.retryAfterSeconds) res.setHeader('Retry-After', String(err.retryAfterSeconds));
      return sendJson(res, err.statusCode || 503, {
        ok: false,
        configured: true,
        candidateCount: cands.length + tcpCands.length,
        restCandidates: cands.length,
        tcpCandidates: tcpCands.length,
        hosts,
        code: err.code || 'kv_unavailable',
        ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
        error: err.message || 'CareLink KV diagnostic check failed.',
      });
    }
  }

  /* An invalid document does not prove an installation is unactivated, and
     an unactivated one may still hold records. Do not offer destructive reset
     without a verified backup and an independently reviewed recovery path. */
  if (route === 'setup/reset-first-run' && method === 'POST') {
    return sendJson(res,409,{ok:false,code:'setup_reset_paused',
      error:'Setup reset is paused to preserve existing data. Keep the online store and browser data intact and arrange authorized recovery review.'});
  }

  // A disabled referral endpoint must not load the shared database merely to
  // return 404. This also prevents preview deployments from reading the shared
  // production KV root via these paths when a hosted flag is present.
  if(['admin/referral-seat/confirm','admin/referral-seat/recover'].includes(route)&&
     (TRIAL_MODE||process.env.VERCEL_ENV!=='production'||process.env.CARELINK_HOSTED_REFERRALS==='disabled-v1'))
    return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
  if(['workspace-flows/team','workspace-flows/team-patients','workspace-flows/team-people','workspace-flows/team-receipt','workspace-flows/team-recent','workspace-flows/team-cancel'].includes(route)){
    const trialEnabled=TRIAL_MODE&&process.env.CARELINK_WORKSPACE_FLOWS_TRIAL==='experimental-v1';
    const hostedEnabled=!TRIAL_MODE&&process.env.VERCEL_ENV==='production'&&process.env.CARELINK_SHARED_WORKFLOWS!=='disabled-v1';
    if(!trialEnabled&&!hostedEnabled)return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
  }
  if(['workspace-flows','workspace-flows/patients','workspace-flows/receipt','workspace-flows/cancel'].includes(route)){
    const trialEnabled=TRIAL_MODE&&process.env.CARELINK_WORKSPACE_FLOWS_TRIAL==='experimental-v1';
    const hostedEnabled=!TRIAL_MODE&&process.env.VERCEL_ENV==='production'&&process.env.CARELINK_HOSTED_REFERRALS!=='disabled-v1';
    if(!trialEnabled&&!hostedEnabled)return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
  }

  const sinceParam = route === 'state' && method === 'GET' ? Number(urlObj.searchParams.get('since') || '0') : 0;
  const isHeadRoute = (
    ((route === 'health' || route === 'bootstrap' || route === 'rev' || route === 'session/whoami' || route === 'public/statistics' || route === 'public/status') && method === 'GET') ||
    (route === 'state' && method === 'GET' && sinceParam > 0) ||
    ((route === 'auth/login' || route === 'auth/logout' || route === 'session/beat') && method === 'POST')
  );
  let { state, driver } = isHeadRoute
    ? await loadCloudHead()
    : await loadCloudState({ readOnly: method === 'GET' });

  /* One-time isolated trial initialization. The secret is server-configured,
     never a default or a URL parameter; an existing root is never replaced.
     Credentials are returned once and only salted hashes enter the store. */
  if (route === 'trial/initialize' && method === 'POST') {
    if (!TRIAL_MODE) return sendJson(res, 404, {ok:false,code:'not_found',error:'Not found.'});
    if (requestSnapshot.getStore()?.snapshot !== 'missing' || state.setup) {
      return sendJson(res, 409, {ok:false,code:'trial_already_initialized',error:'Trial storage is not empty. It will not be reset or replaced.'});
    }
    const manifest = generateReferenceManifest();
    const compressed = Buffer.from(manifest.chunks.join(''), 'base64');
    if (compressed.length !== manifest.compressedBytes || crypto.createHash('sha256').update(compressed).digest('hex') !== manifest.compressedDigest) throw new MasterPackageError('Synthetic reference checksum failed.', 'master_digest_mismatch');
    const raw = zlib.brotliDecompressSync(compressed, {maxOutputLength:manifest.rawBytes + 1});
    if (raw.length !== manifest.rawBytes || crypto.createHash('sha256').update(raw).digest('hex') !== manifest.digest) throw new MasterPackageError('Synthetic reference checksum failed.', 'master_digest_mismatch');
    const payload = JSON.parse(raw.toString('utf8'));
    const verified = validateReferencePayload(payload);
    const users = payload.db.users.filter(u => u && u.synthetic === true && u.demo === true && u.active !== false && u.status === 'active');
    /* A trial seat is not a claim that the corresponding real-world staff seat
       is occupied. Give unconfirmed seats explicit synthetic labels, only in
       this separate evaluation database, so every role can be exercised. */
    for (const user of users) if (user.unconfirmed) {
      user.name = `Synthetic trial seat · ${user.jobTitle || user.roleId}`;
      user.unconfirmed = false; user.surnamePending = false;
      user.seatNote = 'Synthetic trial account; not an attestation of a real staff appointment.';
    }
    if (users.filter(u=>u.roleId === 'chief').length !== 1) throw new MasterPackageError('Synthetic trial must have exactly one initial Chief.', 'trial_invalid_users');
    state.db = payload.db;
    state.db.meta = {...state.db.meta, trialMode:true, demoMode:true, demoSeeded:true,
      referenceMaster:{id:'TRIAL-INITIAL',importedAt:nowISO(),importedBy:'trial-initializer',digest:manifest.digest,counts:verified.counts,quality:verified.quality}};
    state.org = {name:'CareLink synthetic team trial',shortName:'CareLink trial',county:'kisumu',emailDomain:'lomamo.example'};
    state.creds = {};
    const issued = [];
    for (const user of users) {
      const username = String(user.username || '').toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,119}$/.test(username) || FORBIDDEN_KEYS.has(username) || state.creds[username]) throw new MasterPackageError('Invalid synthetic trial account.', 'trial_invalid_users');
      const password = generateStrongPassword();
      const {salt,digest} = hashPassword(password);
      const chief = user.roleId === 'chief';
      user.mustChange = !chief; user.mustChangePassword = !chief;
      state.creds[username] = {id:user.id,username,name:user.name,roleId:user.roleId,countyId:user.countyId || 'kisumu',
        areaIds:Array.isArray(user.areaIds) ? user.areaIds : [],departmentId:user.departmentId || '',email:'',salt,digest,
        mustChange:!chief,privacyProtected:true,sessionEpoch:crypto.randomBytes(16).toString('hex'),
        ...(chief ? {privateSetAt:nowISO()} : {temporary:temporaryMetadata(state,'trial-initializer')}),updatedAt:nowISO()};
      issued.push({username,name:user.name,roleId:user.roleId,countyId:user.countyId || 'kisumu',password,mustChange:!chief,
        expiresAt:chief ? null : new Date(state.creds[username].temporary.expiresAt).toISOString()});
    }
    state.setup = true; state.globallyActivated = false; state.devicePolicyInstalled = false;
    state.sessions = {}; state.devices = {}; state.rev = 1; state.deltas = [];
    appendServerAudit(state,'trial-initializer','trial.initialized','installation','synthetic-trial',`Isolated trial initialized with ${verified.counts.patients} synthetic patients and ${issued.length} synthetic accounts.`);
    await saveCloudState(state);
    return sendJson(res, 200, {ok:true,trialMode:true,counts:verified.counts,quality:verified.quality,issued});
  }

  /* Newly issued credentials cannot access a workspace or modify records until
     their holder replaces the temporary password. Public login and recovery
     remain available; the signed-in user can only change password or sign out. */
  const gateSession = extractRequestToken(req) ? await getSession(state, req) : null;
  const gateCred = gateSession && state.creds && state.creds[gateSession.username];
  const allowedBeforePassword = new Set(['auth/login', 'auth/logout', 'auth/change-password', 'auth/unlock', 'session/beat', 'session/whoami']);
  /* Every newly issued temporary credential (including legacy provisioning
     and rebuild controls) is barred from staff data until privately replaced. */
  if (gateCred && (gateCred.temporary || gateCred.sessionEpoch) && gateCred.mustChange && !allowedBeforePassword.has(route)) {
    return sendJson(res, 403, { ok:false, code:'password_change_required', error:'Set a private password before opening the workspace.' });
  }

  /* 1. Health, bootstrap & revision probes */
  if ((route === 'health' || route === 'bootstrap') && method === 'GET') {
    /* Display names only: login usernames are never disclosed to unauthenticated callers. */
    const admins = Object.values(state.creds || {}).filter((c) => c.roleId === 'chief').map((c) => c.name || 'Chief System Administrator');
    const demoMode = Boolean(state.db && state.db.meta && (
      state.db.meta.demoMode || state.db.meta.demoSeed || state.db.meta.demoSeeded || state.db.meta.freshSeeded ||
      /synthetic|demonstration/i.test(String(state.db.meta.label || ''))
    ));
    return sendJson(res, 200, {
      ok: true,
      version: '6.11.5',
      cloud: true,
      onlineDatabase: true,
      mode: TRIAL_MODE ? 'isolated-synthetic-trial' : 'online-site-db',
      ...(TRIAL_MODE ? {trialMode:true} : {}),
      storageMode: driver,
      storageDriver: driver,
      setup: Boolean(state.setup && Object.keys(state.creds || {}).length > 0),
      commissioned: Boolean(state.setup && Object.keys(state.creds || {}).length > 0 && !demoMode),
      demoMode,
      globallyActivated: isGloballyActivated(state),
      demoDisabled: isGloballyActivated(state),
      rev: state.rev || 0,
      saved: state.saved,
      org: state.org,
      landingTheme: systemConfig(state).entryTheme,
      consoleTheme: (state.db && state.db.settings && Number(state.db.settings.uiEpoch || 0) >= 690 && state.db.settings.consoleTheme) || 'foundation',
      accounts: Object.keys(state.creds || {}).length,
      host: req.headers.host || 'carelink-cloud',
      ai: { online: true, engine: 'CareLink Shared Online Intelligence' },
    });
  }

  if (route === 'rev' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      rev: state.rev || 0,
      saved: state.saved,
      setup: Boolean(state.setup),
      globallyActivated: isGloballyActivated(state),
    });
  }

  /* Public aggregate release is paused. A mutable reviewer label is not an
     approved, immutable snapshot, and live recomputation permits differencing.
     Do not return hidden counts, suppression reasons, register size or stale
     labels to an anonymous caller while governance is being designed. */
  if (route === 'public/statistics' && method === 'GET') {
    const figures = {};
    for (const key of ['patientsDischargedHealthy','activeCaseload','homeVisitsThisYear',
      'countiesServed','ministryAreasServed','departmentsOperating']) {
      figures[key] = {value:null, suppressed:false, publishable:false,
        reason:'Public statistics are unavailable pending provenance and publication review.'};
    }
    return sendJson(res, 200, {ok:true, source:'withheld', registerSize:null, figures,
      note:'Public statistics are unavailable pending provenance, privacy and publication review.'});
  }

  if (route === 'public/status' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      setup: Boolean(state.setup),
      globallyActivated: isGloballyActivated(state),
      org: state.org,
      rev: state.rev || 0,
    });
  }

  /* 2. First-Run Production Setup */
  if (route === 'setup' && method === 'POST') {
    const body = await readJsonBody(req);
    /* Global activation is a one-way production boundary.  A setup/recommission
       request must never clear it and make the demo door available again. */
    if (isGloballyActivated(state)) {
      return sendJson(res, 409, {
        ok: false,
        code: 'globally_activated',
        error: 'This installation is globally activated; first-run setup and recommissioning are locked.',
      });
    }
    // Recommissioning replaces the database even when an authenticated Chief
    // asks for it. Existing, partially configured or unknown data must instead
    // be preserved for authorized recovery; only a proven missing key is new.
    if (requestSnapshot.getStore()?.snapshot !== 'missing') {
      return sendJson(res,409,{ok:false,code:state.setup?'already_setup':'setup_existing_state',
        error:'Setup cannot replace an existing online state. Keep it intact and arrange authorized recovery review.'});
    }
    if(devotionRules.OWNED.some(key=>body.db?.[key]!=null&&(!Array.isArray(body.db[key])||body.db[key].length)))
      return sendJson(res,400,{ok:false,code:'devotion_workflow_forbidden',error:'Setup cannot import staff workflow decisions or command receipts.'});
    const admin = body.admin || {};
    const username = String(admin.username || 'chief.admin').trim().toLowerCase();
    const pwErr = validatePrivacyPassword(admin.password, username);
    if (pwErr) return sendJson(res, 400, { ok: false, error: pwErr });

    const { salt, digest } = hashPassword(admin.password);
    state.org = body.org || state.org;
    state.db = sanitizeDbForClient(body.db || { meta: { schema: 6, version: '6.11.5' }, users: [], audit: [] });
    // Setup has no authenticated mailbox attestation yet. A client-supplied or
    // guessed address is not evidence that an official work mailbox exists.
    const chiefEmail = '';
    const chiefDisplayName = admin.name || 'Chief System Administrator';
    let chiefUserId = 'u-chief-admin';
    /* Only the authenticated activation endpoint may set this flag.  Ignore a
       client-supplied true value during public first-run setup as well. */
    if (state.db && typeof state.db === 'object') {
      state.db.settings = {
        ...(state.db.settings || {}),
        onboarding: { complete: true, step: 4 },
        hostSetupComplete: true,
        globallyActivated: false,
      };
      state.db.meta = { ...(state.db.meta || {}), globallyActivated: false, demoDisabled: false, productionMode: false };
      if (Array.isArray(state.db.users)) {
        const dbChief = state.db.users.find((u) => u && (String(u.username || '').toLowerCase() === username || u.roleId === 'chief'));
        if (dbChief) {
          chiefUserId = dbChief.id || 'u-chief-admin';
          dbChief.username = username;
          dbChief.email = chiefEmail;
          dbChief.name = chiefDisplayName;
          dbChief.mustChange = Boolean(admin.mustChange);
          dbChief.mustChangePassword = Boolean(admin.mustChange);
        }
      }
    }
    state.creds = {
      [username]: {
        id: chiefUserId,
        username,
        email: chiefEmail,
        name: chiefDisplayName,
        roleId: 'chief',
        countyId: (body.org && body.org.county) || 'kisumu',
        salt,
        digest,
        mustChange: Boolean(admin.mustChange),
        privacyProtected: true,
        ...(admin.mustChange ? {sessionEpoch:crypto.randomBytes(16).toString('hex'),temporary:temporaryMetadata(state,username)} : {privateSetAt:nowISO()}),
        updatedAt: nowISO(),
      },
    };
    state.sessions = {};
    state.revokedSessions = {};
    state.loginFailures = {};
    state.setup = true;
    state.globallyActivated = false;
    state.devices = {};
    state.devicePolicyInstalled = false;
    await admitLoginDevice(state, req, res, { deviceLabel:'Commissioning browser', deviceType:'computer' }, state.creds[username], { save:false });
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state, username, 'setup.commissioned', 'installation', 'online-cloud',
      `First-Run Production Setup completed by Chief System Administrator (@${username})`);
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, rev: state.rev, admin: username });
  }

  /* Chief-owned server consoles. No normal sync patch can approve a device,
     confirm a mailbox, alter security config or read a credential export. */
  if(route === 'admin/reference-master' && method === 'GET') {
    const sess=await getSession(state,req);
    if(!sess || sess.roleId!=='chief') return sendJson(res,403,{ok:false,error:'Chief session required to generate a synthetic reference export.'});
    return sendJson(res,200,{ok:true,manifest:generateReferenceManifest()});
  }

  if (route === 'admin/system-config' && ['GET','POST'].includes(method)) {
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') return sendJson(res,403,{ok:false,error:'Chief System Administrator access required.'});
    if (method === 'GET') return sendJson(res,200,{ok:true,config:systemConfig(state)});
    const body = await readJsonBody(req);
    const prior = systemConfig(state), next = {...prior};
    if (Object.hasOwn(body,'entryTheme')) {
      if (!ENTRY_THEME_IDS.has(body.entryTheme)) return sendJson(res,400,{ok:false,error:'Choose an official LOMAMO entry theme.'});
      next.entryTheme = body.entryTheme;
    }
    if (Object.hasOwn(body,'temporaryPasswordDays')) {
      const days = Number(body.temporaryPasswordDays);
      if (!Number.isInteger(days) || days < 1 || days > 30) return sendJson(res,400,{ok:false,error:'Temporary passwords must expire in 1–30 days.'});
      next.temporaryPasswordDays = days;
    }
    state.db.settings = {...(state.db.settings || {}), system:{config:next}, landingTheme:next.entryTheme, landingThemeExplicit:true, uiEpoch:691};
    state.rev = (state.rev || 0) + 1;
    state.deltas = []; // configuration must be read as a fresh, authoritative snapshot
    appendServerAudit(state,sess.username,'system.config_changed','system.config','entry-and-credentials',
      `${JSON.stringify(prior)} -> ${JSON.stringify(next)}`,{deviceId:sess.deviceId});
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,config:next,rev:state.rev});
  }

  if (route === 'admin/devices' && method === 'GET') {
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') return sendJson(res,403,{ok:false,error:'Only the Chief System Administrator may review devices.'});
    return sendJson(res,200,{ok:true,currentDeviceId:sess.deviceId,devices:Object.values(state.devices || {})});
  }
  if (route === 'admin/devices/decision' && method === 'POST') {
    const sess = await getSession(state, req), body = await readJsonBody(req);
    if (!chiefReauthenticated(state,sess,body.password)) return sendJson(res,403,{ok:false,code:'reauth_failed',error:'Chief session and private password required.'});
    const deviceId = String(body.deviceId || '');
    const record = Object.hasOwn(state.devices || {},deviceId) ? state.devices[deviceId] : null;
    if (!record || !['approved','rejected','revoked'].includes(body.decision)) return sendJson(res,400,{ok:false,error:'Choose a registered device and approval decision.'});
    if (record.id === sess.deviceId && body.decision !== 'approved') return sendJson(res,409,{ok:false,error:'Approve and sign in on another browser before revoking this Chief device.'});
    record.status = body.decision;
    record.decidedBy = sess.username; record.decidedAt = nowISO();
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state,sess.username,`device.${body.decision}`,'device',record.id,`Device ${record.label} ${body.decision}.`,{deviceId:sess.deviceId,targetDeviceId:record.id});
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,device:record,rev:state.rev});
  }

  if (route === 'admin/staff-accounts' && method === 'GET') {
    const sess = await getSession(state,req);
    if (!sess || sess.roleId !== 'chief') return sendJson(res,403,{ok:false,error:'Chief System Administrator access required.'});
    return sendJson(res,200,{ok:true,domain:TRIAL_MODE ? 'lomamo.example' : OFFICIAL_EMAIL_DOMAIN,config:systemConfig(state),rows:staffExportRoster(sess, state).map(seat => ({
      ...credentialExportRow(state,seat), credentialStatus:state.creds[seat.username]?.revokedAt ? 'revoked' : state.creds[seat.username]?.privateSetAt ? 'private password set' : 'not yet issued / temporary'
    }))});
  }
  /* Confirm one existing placeholder seat without rebuilding accounts or
     granting a referral desk. The Chief attests the actual person; the MCM and
     county administrator still control the separate facility authorization. */
  if (route === 'admin/referral-seat/confirm' && method === 'POST') {
    const sess=await getSession(state,req),body=await readJsonBody(req);
    if(!chiefReauthenticated(state,sess,body.password))return sendJson(res,403,{ok:false,code:'reauth_failed',error:'Chief session and private password required.'});
    if(!state.setup||!isGloballyActivated(state))return sendJson(res,409,{ok:false,code:'not_activated',error:'The installation must be activated first.'});
    const username=typeof body.username==='string'?body.username.trim().toLowerCase():'';
    const seats=officialStructure.roster.filter(r=>r.username===username&&r.roleId==='ccc.clinician'&&r.unconfirmed===true);
    const users=Array.isArray(state.db?.users)?state.db.users:[],matches=users.filter(u=>u&&typeof u.username==='string'&&u.username.toLowerCase()===username);
    const seat=seats.length===1?seats[0]:null,user=matches.length===1?matches[0]:null;
    const name=typeof body.name==='string'?body.name.trim():'';
    if(body.confirm!=='CONFIRM CLINICIAN'||name.length<3||name.length>120||/[\r\n\x00-\x1f]/.test(name))
      return sendJson(res,400,{ok:false,code:'confirmation_required',error:'Enter the confirmed clinician name and the explicit attestation.'});
    if(!seat||!user||user.username!==username||typeof user.id!=='string'||!user.id||users.filter(u=>u&&u.id===user.id).length!==1||user.roleId!==seat.roleId||user.countyId!==seat.countyId||user.unconfirmed!==true||user.status!=='unconfirmed'||user.active===true||user.privacyPasswordSet||user.privacyPasswordAt||user.hash||user.salt)
      return sendJson(res,409,{ok:false,code:'seat_not_available',error:'The existing unconfirmed seat is unavailable or ambiguous; no account was changed.'});
    if(Object.entries(state.creds).some(([key,cred])=>key.toLowerCase()===username||(cred&&((typeof cred.username==='string'&&cred.username.toLowerCase()===username)||cred.id===user.id))))
      return sendJson(res,409,{ok:false,code:'credential_exists',error:'A credential already exists for this seat or identity; it was not changed.'});
    if(state.referralSeatPacks!==undefined&&(!state.referralSeatPacks||typeof state.referralSeatPacks!=='object'||Array.isArray(state.referralSeatPacks)))
      return sendJson(res,503,{ok:false,code:'seat_recovery_invalid',error:'Seat recovery records require review; nothing was saved.'});
    if(state.referralSeatPacks&&Object.hasOwn(state.referralSeatPacks,username))return sendJson(res,409,{ok:false,code:'seat_recovery_exists',error:'An existing seat recovery record was preserved; arrange account review.'});
    if(!Array.isArray(state.audit)||state.audit.length>=5000||(state.db.audit!==undefined&&(!Array.isArray(state.db.audit)||state.db.audit.length>=5000)))
      return sendJson(res,503,{ok:false,code:'workflow_audit_capacity',error:'Audit retention requires review; nothing was saved.'});
    const tempPassword=generateStrongPassword(),{salt,digest}=hashPassword(tempPassword),now=nowISO();
    const temporary=temporaryMetadata(state,sess.username);
    state.creds[username]={id:user.id,username,name,roleId:seat.roleId,countyId:seat.countyId,areaIds:[],departmentId:seat.dept,
      email:'',salt,digest,mustChange:true,temporary,sessionEpoch:crypto.randomBytes(16).toString('hex'),issuedAt:now,issuedBy:sess.username,updatedAt:now};
    Object.assign(user,{name,unconfirmed:false,status:'active',active:true,mustChange:true,mustChangePassword:true,dpaFirstLoginRequired:true,provisioned:true,demo:false,seatConfirmedBy:sess.userId,seatConfirmedAt:now});
    const issued={username,name,tempPassword,expiresAt:new Date(temporary.expiresAt).toISOString()};
    state.referralSeatPacks=state.referralSeatPacks||{};
    state.referralSeatPacks[username]=sealCredentialPack([issued],body.password,sess.username);
    state.rev=(state.rev||0)+1;state.deltas=state.deltas||[];
    state.deltas.push({rev:state.rev,at:now,actor:sess.username,patches:[{c:'users',id:user.id,set:{name,unconfirmed:false,status:'active',active:true,mustChange:true,mustChangePassword:true,dpaFirstLoginRequired:true,provisioned:true,demo:false,seatConfirmedBy:sess.userId,seatConfirmedAt:now}}]});if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,sess.userId,'referral_seat.confirmed','user',user.id,'Chief confirmed one clinician seat; referral desk permission is not granted.',{deviceId:sess.deviceId});
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rev:state.rev,issued});
  }
  if (route === 'admin/referral-seat/recover' && method === 'POST') {
    const sess=await getSession(state,req),body=await readJsonBody(req);
    if(!chiefReauthenticated(state,sess,body.password))return sendJson(res,403,{ok:false,code:'reauth_failed',error:'Chief session and private password required.'});
    const username=typeof body.username==='string'?body.username.trim().toLowerCase():'';
    const seat=officialStructure.roster.find(r=>r.username===username&&r.roleId==='ccc.clinician'&&r.unconfirmed===true);
    const pack=seat&&state.referralSeatPacks&&Object.hasOwn(state.referralSeatPacks,username)?state.referralSeatPacks[username]:null;
    const rows=seat?openCredentialPack(pack,body.password,sess.username):null;
    const cred=Object.hasOwn(state.creds,username)?state.creds[username]:null;
    const row=Array.isArray(rows)&&rows.length===1&&rows[0]?.username===username?rows[0]:null;
    const users=Array.isArray(state.db?.users)?state.db.users:[],matches=users.filter(u=>u&&typeof u.username==='string'&&u.username.toLowerCase()===username);
    const user=matches.length===1?matches[0]:null;
    if(!row||!cred||!user||user.username!==username||user.id!==cred.id||users.filter(u=>u&&u.id===user.id).length!==1||user.roleId!==seat.roleId||user.countyId!==seat.countyId||user.unconfirmed||user.active===false||user.status!=='active'||cred.roleId!==seat.roleId||cred.countyId!==seat.countyId||cred.revokedAt||!cred.mustChange||cred.privateSetAt||!cred.temporary||cred.temporary.usedAt||!Number.isFinite(Number(cred.temporary.expiresAt))||Number(cred.temporary.expiresAt)<=Date.now()||typeof row.tempPassword!=='string'||!verifyPassword(row.tempPassword,cred.salt,cred.digest))
      return sendJson(res,404,{ok:false,code:'pack_unavailable',error:'No unused, unexpired clinician credential is available for recovery.'});
    if(!Array.isArray(state.audit)||state.audit.length>=5000||(state.db.audit!==undefined&&(!Array.isArray(state.db.audit)||state.db.audit.length>=5000)))
      return sendJson(res,503,{ok:false,code:'workflow_audit_capacity',error:'Audit retention requires review; nothing was saved.'});
    state.rev=(state.rev||0)+1;
    appendServerAudit(state,sess.userId,'referral_seat.credential_recovered','user',cred.id,'Chief recovered an unused clinician temporary credential.',{deviceId:sess.deviceId});
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rev:state.rev,issued:row});
  }
  if (route === 'admin/staff-accounts/mailbox' && method === 'POST') {
    if (TRIAL_MODE) return sendJson(res,403,{ok:false,code:'trial_mailbox_disabled',error:'Real staff mailbox attestations are disabled in the synthetic trial.'});
    const sess = await getSession(state,req), body = await readJsonBody(req);
    if (!chiefReauthenticated(state,sess,body.password)) return sendJson(res,403,{ok:false,code:'reauth_failed',error:'Chief session and private password required.'});
    const seat = staffExportRoster(sess, state).find(r => r.username === body.username && !r.unconfirmed);
    const email = String(body.email || '').trim().toLowerCase();
    if (!seat || (email && (!/^[a-z0-9._-]+@lomamofoundation\.org$/.test(email) || body.confirm !== 'MAILBOX CONFIRMED'))) {
      return sendJson(res,400,{ok:false,error:'Use a confirmed roster seat, an existing @lomamofoundation.org mailbox and the explicit MAILBOX CONFIRMED attestation. Leave email blank to withdraw confirmation.'});
    }
    const user = (state.db.users || []).find(u => u && u.username === seat.username);
    state.mailboxes = state.mailboxes || {};
    if (email && Object.entries(state.mailboxes).some(([username,a]) => username !== seat.username && a.email === email)) return sendJson(res,409,{ok:false,error:'This confirmed mailbox already belongs to another seat.'});
    if(email) state.mailboxes[seat.username]={email,confirmedBy:sess.username,confirmedAt:nowISO()};
    else delete state.mailboxes[seat.username];
    if(user){user.email = email; user.mailboxConfirmed = Boolean(email); user.mailboxConfirmedAt = nowISO(); user.mailboxConfirmedBy = sess.username;}
    if (state.creds[seat.username]) state.creds[seat.username].email = email;
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state,sess.username,'staff.mailbox_confirmed','user',seat.username,email ? 'Chief attested that the official mailbox exists.' : 'Mailbox confirmation withdrawn.',{deviceId:sess.deviceId});
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rev:state.rev});
  }
  if (route === 'admin/staff-accounts/export' && method === 'POST') {
    const sess = await getSession(state,req), body = await readJsonBody(req);
    if (!chiefReauthenticated(state,sess,body.password)) return sendJson(res,403,{ok:false,code:'reauth_failed',error:'Chief session and private password required.'});
    if (body.confirm !== 'ISSUE TEMPORARY PASSWORDS') return sendJson(res,400,{ok:false,error:'Confirm ISSUE TEMPORARY PASSWORDS to generate the confidential staff export.'});
    const wanted = Array.isArray(body.usernames) ? new Set(body.usernames.map(String)) : null;
    if (wanted && (!wanted.size || [...wanted].some(u => !staffExportRoster(sess, state).some(r => r.username === u)))) return sendJson(res,400,{ok:false,error:'Export selections must come from the official roster.'});
    const rows = [], exportId = crypto.randomUUID(), issuedAt = nowISO();
    const expiresAt = Date.now() + systemConfig(state).temporaryPasswordDays * 86400000;
    state.db.users = Array.isArray(state.db.users) ? state.db.users : [];
    let issuedCount = 0;
    for (const seat of staffExportRoster(sess, state).filter(r => !wanted || wanted.has(r.username))) {
      const row = credentialExportRow(state,seat), previous = state.creds[seat.username];
      if (seat.unconfirmed) { row.credentialStatus = 'unconfirmed seat — no credential'; rows.push(row); continue; }
      if (seat.roleId === 'chief' || (previous && previous.privateSetAt && !previous.mustChange && !previous.revokedAt)) {
        row.credentialStatus = 'private password retained — not exported'; rows.push(row); continue;
      }
      const password = generateStrongPassword(), {salt,digest} = hashPassword(password);
      const id = previous?.id || `u-${seat.username.replace(/\./g,'-')}`;
      state.creds[seat.username] = {id,username:seat.username,name:seat.name,roleId:seat.roleId,countyId:seat.countyId,areaIds:seat.areas || [],departmentId:seat.dept,
        email:row.email,salt,digest,mustChange:true,active:true,issuedAt,issuedBy:sess.username,updatedAt:issuedAt,
        sessionEpoch:crypto.randomBytes(16).toString('hex'),temporary:{...temporaryMetadata(state,sess.username),exportId,expiresAt}};
      const index = state.db.users.findIndex(u => u && u.username === seat.username);
      const user = {...(index >= 0 ? state.db.users[index] : {}),id,username:seat.username,name:seat.name,roleId:seat.roleId,countyId:seat.countyId,areaIds:seat.areas || [],departmentId:seat.dept,jobTitle:seat.job,
        email:row.email,unconfirmed:false,status:'active',active:true,mustChange:true,mustChangePassword:true,demo:TRIAL_MODE,synthetic:TRIAL_MODE};
      delete user.hash; delete user.salt;
      if (index >= 0) state.db.users[index] = user; else state.db.users.push(user);
      rows.push({...row,temporaryPassword:password,expiresAt:new Date(expiresAt).toISOString(),credentialStatus:'single-use temporary — change before workspace'});
      issuedCount++;
    }
    /* Only ciphertext (AES-GCM under Chief reauthentication) and hashes enter
       KV. The cleartext response is a deliberate confidential download, once;
       no static file, log, public collection or recovery endpoint exposes it. */
    const sealed = sealCredentialPack(rows,body.password,sess.username);
    state.credentialExports = [...(state.credentialExports || []).slice(-9),{id:exportId,issuedAt,expiresAt,exportedAt:issuedAt,issuedBy:sess.username,deviceId:sess.deviceId,rowCount:rows.length,issuedCount,pack:{...sealed,expiresAt}}];
    state.rev = (state.rev || 0) + 1;
    state.deltas = [];
    appendServerAudit(state,sess.username,'staff.credentials_exported','credential-export',exportId,
      `Confidential roster export: ${rows.length} rows; ${issuedCount} temporary credentials; expires ${new Date(expiresAt).toISOString()}.`,{who:sess.username,when:issuedAt,rowCount:rows.length,issuedCount,deviceId:sess.deviceId});
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,exportId,domain:TRIAL_MODE ? 'lomamo.example' : OFFICIAL_EMAIL_DOMAIN,issuedAt,expiresAt:new Date(expiresAt).toISOString(),rows,rev:state.rev});
  }
  if (route === 'admin/staff-accounts/export-log' && method === 'POST') {
    const sess = await getSession(state,req), body = await readJsonBody(req);
    if (!sess || sess.roleId !== 'chief') return sendJson(res,403,{ok:false,error:'Chief System Administrator access required.'});
    const formats = new Set(['html','csv','sms-text','whatsapp-text','clipboard','directory-text']);
    const usernames = Array.isArray(body.usernames) ? [...new Set(body.usernames.map(String))] : [];
    const rosterNames = new Set(staffExportRoster(sess, state).map(seat => seat.username));
    if (!formats.has(body.format) || !usernames.length || usernames.length > 500 || usernames.some(username =>
      !rosterNames.has(username) || (body.format !== 'directory-text' && !Object.hasOwn(state.creds,username)))) {
      return sendJson(res,400,{ok:false,error:'Export only official roster seats; confidential packs require existing issued accounts.'});
    }
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state,sess.username,'staff.export_download_requested','credential-export',body.format,
      `Chief requested ${body.format} handoff for ${usernames.length} existing accounts.`,
      {who:sess.username,when:nowISO(),rowCount:usernames.length,deviceId:sess.deviceId,format:body.format});
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rev:state.rev});
  }
  if (route === 'admin/staff-accounts/revoke' && method === 'POST') {
    const sess = await getSession(state,req), body = await readJsonBody(req);
    if (!chiefReauthenticated(state,sess,body.password)) return sendJson(res,403,{ok:false,code:'reauth_failed',error:'Chief session and private password required.'});
    const username = String(body.username || '');
    const cred = Object.hasOwn(state.creds || {},username) ? state.creds[username] : null;
    if (!cred || cred.roleId === 'chief') return sendJson(res,400,{ok:false,error:'Choose an issued staff account; Chief recovery is a separate procedure.'});
    cred.revokedAt = nowISO(); cred.sessionEpoch = crypto.randomBytes(16).toString('hex');
    delete cred.temporary;
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state,sess.username,'staff.password_revoked','user',cred.username,'Password and all existing sessions revoked. Re-issue from the roster console.',{deviceId:sess.deviceId});
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rev:state.rev});
  }

  /* 2b. Global System Activation (Chief System Administrator) */
  if (route === 'setup/activate-global' && method === 'POST') {
    const body = await readJsonBody(req);
    state = await ensureFreshStateMinRev(state, body.minRev);
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') {
      return sendJson(res, 403, { ok: false, error: 'Only the Chief System Administrator may activate CareLink globally.' });
    }
    if (state.rebuildRevision) return sendJson(res, 409, { ok:false, code:'rebuild_already_active', error:'This installation has been rebuilt. Use the Chief reactivation controls instead.' });
    const entryConfig = systemConfig(state);
    const entrySystem = {...(state.db?.settings?.system || {}), config:entryConfig};
    state.globallyActivated = true;
    state.db = state.db || {};
    /* Write the activation markers into every server-side location, even when
       an older client omits settings/meta.  Health checks and later requests
       therefore see the same permanent boundary. */
    state.db.settings = {
      ...(state.db.settings || {}),
      ...safeObject(body.settings),
      system: entrySystem,
      landingTheme: entryConfig.entryTheme,
      landingThemeExplicit: true,
      globallyActivated: true,
      awaitingGlobalActivation: false,
    };
    state.db.meta = {
      ...(state.db.meta || {}),
      ...safeObject(body.meta),
      globallyActivated: true,
      demoDisabled: true,
      productionMode: true,
    };
    if (Array.isArray(body.users)) {
      state.db.users = sanitizeDbForClient({ users: body.users }).users;
    }

    /* The browser prepares the human-readable credential sheet, but KV owns
       the credentials.  Without this step a sheet could contain passwords
       that no other PC or tablet could ever use.  Existing private passwords
       are never replaced by a repeated activation/reissue action. */
    const accounts = Array.isArray(body.accounts) ? body.accounts : [];
    const issued = [];
    const preserved = [];
    state.creds = state.creds || {};
    for (const acc of accounts) {
      const uname = clipString(acc && acc.username, 120).trim().toLowerCase();
      if (!uname || uname === sess.username || FORBIDDEN_KEYS.has(uname)) continue;
      const existing = state.creds[uname];
      const target=(state.db.users||[]).find(u=>u && u.username===uname);
      if(acc.roleId==='chief' || target?.unconfirmed || officialStructure.roster.some(r=>r.username===uname && r.unconfirmed)) continue;
      if (existing && existing.roleId === 'chief') continue;
      if (existing && existing.privateSetAt && !existing.mustChange) {
        preserved.push(uname);
        const existingUser = (state.db.users || []).find((u) => String(u.username || '').toLowerCase() === uname);
        if (existingUser) {
          existingUser.mustChange = false;
          existingUser.mustChangePassword = false;
          existingUser.dpaFirstLoginRequired = false;
          existingUser.status = 'active';
          existingUser.active = true;
          existingUser.privacyPasswordSet = true;
          delete existingUser.hash;
          delete existingUser.salt;
        }
        continue;
      }
      const tempPassword = generateStrongPassword();
      const { salt, digest } = hashPassword(tempPassword);
      state.creds[uname] = {
        id: clipString(acc.id || `u-${uname.replace(/\./g, '-')}`, 160),
        username: uname,
        name: clipString(acc.name || uname, 240),
        roleId: clipString(acc.roleId || 'staff', 80),
        countyId: clipString(acc.countyId || 'kisumu', 80),
        areaIds: Array.isArray(acc.areaIds) ? acc.areaIds.map((id) => clipString(id, 80)).slice(0, 20) : [],
        departmentId: clipString(acc.departmentId || '', 80),
        email: rosterMailbox(state,{username:uname}),
        salt,
        digest,
        mustChange: true,
        sessionEpoch:crypto.randomBytes(16).toString('hex'),
        temporary:temporaryMetadata(state,sess.username),
        updatedAt: nowISO(),
      };
      const user = (state.db.users || []).find((u) => String(u.username || '').toLowerCase() === uname);
      if (user) {
        user.mustChange = true;
        user.mustChangePassword = true;
        user.demo = false;
        user.status = 'active';
        user.active = true;
        delete user.hash;
        delete user.salt;
        delete user.privacyPasswordSet;
        delete user.privacyPasswordAt;
      }
      issued.push({ username: uname, email:state.creds[uname].email, password: tempPassword, mustChange: true, expiresAt:new Date(state.creds[uname].temporary.expiresAt).toISOString() });
    }
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state, (sess && sess.username) || body.activatedBy || 'chief.admin', 'system.activated_globally', 'system', 'global-activation',
      `CareLink activated globally; ${issued.length} single-use credentials issued, ${preserved.length} private credentials preserved; only attested work mailboxes included; demo & setup screens permanently removed.`,{deviceId:sess.deviceId,who:sess.username,when:nowISO(),rowCount:issued.length});
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, globallyActivated: true, rev: state.rev, issued, preserved });
  }

  /* Anonymous demo provisioning is disabled: first-run is reserved for
     chief-admin commissioning, then role accounts are issued securely. */
  if (route === 'public/demo-bootstrap' && method === 'POST') {
    return sendJson(res, 403, { ok: false, code: 'demo_bootstrap_disabled',
      error: 'Anonymous demonstration bootstrap is disabled. Commission the system first, then issue authorized role accounts.' });
  }

  /* 4. Authentication & DPA First-Login Password Replacement */
  if (route === 'auth/login' && method === 'POST') {
    // A failed login must not create a blank root and thereby make a genuinely
    // empty installation look like retained data to the setup safeguard.
    if(requestSnapshot.getStore()?.snapshot==='missing')
      return sendJson(res,401,{ok:false,code:'invalid_credentials',error:'Invalid username or password.'});
    const loginStarted = Date.now();
    let stageMark = loginStarted;
    const stageTimes = {};
    const mark = (name) => {
      const now = Date.now();
      stageTimes[name] = now - stageMark;
      stageMark = now;
    };
    const wantsTiming = urlObj.searchParams.get('timing') === '1';
    const body = await readJsonBody(req);
    const rawId = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    /* A username is the canonical handle; the issued email alias signs in the
       same account. An alias shared by two accounts must never sign anyone in. */
    const typedAlias = aliasKey(rawId);
    const emailMatches = Object.values(state.creds || {}).filter((c) => {
      const stored = String((c && c.email) || '').toLowerCase();
      if (!stored) return false;
      return stored === rawId || aliasKey(stored) === typedAlias;
    });
    let cred = Object.prototype.hasOwnProperty.call(state.creds || {}, rawId)
      ? state.creds[rawId]
      : (emailMatches.length === 1 ? emailMatches[0] : null);
    if (!cred && emailMatches.length > 1) {
      return sendJson(res, 409, {
        ok: false,
        code: 'ambiguous_email_alias',
        error: 'That email alias is used by more than one account. Sign in with your username instead.',
      });
    }
    /* Canonical Chief System Administrator alias: Step 2 historically pre-filled
       `chief.admin` while operators often sign in as `system.admin` (or vice versa).
       When there is a single `chief` credential provisioned under either canonical
       handle, resolve it seamlessly while still enforcing full PBKDF2 verification. */
    if (!cred && (rawId === 'system.admin' || rawId === 'chief.admin')) {
      const chiefs = Object.values(state.creds || {}).filter((c) => c && c.roleId === 'chief');
      if (chiefs.length === 1 && (chiefs[0].username === 'chief.admin' || chiefs[0].username === 'system.admin')) {
        cred = chiefs[0];
      }
    }
    mark('credential_lookup');
    const username = clipString(cred ? cred.username : rawId, 120);
    const lockMs = loginLockRemainingMs(state, username);
    if (lockMs > 0) {
      return sendJson(res, 429, {
        ok: false,
        code: 'locked',
        retryAfterSeconds: Math.ceil(lockMs / 1000),
        error: `Too many failed sign-in attempts. Try again in ${Math.ceil(lockMs / 60000)} minute(s) or arrange authorized account recovery.`,
      });
    }
    if (!cred || !await verifyLoginPassword(password, cred.salt, cred.digest)) {
      if (state._headOnly && !state._shardedManifest) {
        ({ state, driver } = await loadCloudState({ readOnly: false }));
      }
      recordLoginFailure(state, username || 'anonymous');
      appendServerAudit(state, username || 'anonymous', 'auth.failed', 'user', username, 'Online credential check failed');
      await saveCloudAuthMetadata(state);
      const preActHint = !TRIAL_MODE && state.setup && !isGloballyActivated(state)
        ? 'Invalid username or password. Enter the Chief System Administrator password from Step 2 (both system.admin and chief.admin are accepted), or arrange authorized account recovery.'
        : 'Invalid username or password.';
      return sendJson(res, 401, { ok: false, code: 'invalid_credentials', error: preActHint });
    }
    mark('password_verify');
    if (cred.revokedAt || cred.active === false) return sendJson(res, 403, { ok:false, code:'account_revoked', error:'This account has been revoked. Ask the Chief System Administrator.' });
    const candidateUser = (state.db && state.db.users || []).find(u => u && String(u.username || '').toLowerCase() === username);
    if (candidateUser && (candidateUser.unconfirmed || candidateUser.active === false || ['inactive','unconfirmed','revoked'].includes(candidateUser.status))) {
      return sendJson(res, 403, { ok:false, code:'account_inactive', error:'This staff seat is not active.' });
    }
    const admission = await admitLoginDevice(state, req, res, body, cred, {save:false});
    if (!admission.ok) return sendJson(res, 403, admission);
    mark('device_admission');
    const sessionId = loginSessionId(username, body.loginAttemptId, admission.deviceId);
    if (cred.temporary && (Number(cred.temporary.expiresAt) <= Date.now() ||
        (cred.temporary.usedAt && (cred.temporary.sessionId !== sessionId || cred.temporary.deviceId !== sha256Hex(deviceProof(req)))))) {
      return sendJson(res, 403, { ok:false, code:'temporary_password_unavailable', error:'This temporary password has expired or has already been used. Ask the Chief System Administrator to re-issue it.' });
    }
    cred = state.creds[username];
    const hadPriorFailures = Boolean(
      state.loginFailures && (
        Object.prototype.hasOwnProperty.call(state.loginFailures, username) ||
        (rawId && Object.prototype.hasOwnProperty.call(state.loginFailures, rawId))
      ),
    );
    if (hadPriorFailures) {
      if (state._headOnly && !state._shardedManifest) {
        ({ state, driver } = await loadCloudState({ readOnly: false }));
        const current = state.creds && state.creds[username];
        if (!current || current.digest !== cred.digest || current.sessionEpoch !== cred.sessionEpoch) {
          return sendJson(res, 409, { ok:false, code:'state_conflict', error:'The account changed while signing in. Please retry.' });
        }
        cred = current;
      }
      if (state.loginFailures) {
        delete state.loginFailures[username];
        if (rawId) delete state.loginFailures[rawId];
      }
      pruneSessions(state);
      if (!state._shardedManifest) {
        appendServerAudit(state, cred.id || username, 'auth.login', 'user', cred.id || username,
          `Online sign-in verified after prior failure reset (${cred.mustChange ? 'first-login password change required' : 'personal password'})`);
      }
      await saveCloudAuthMetadata(state);
    }
    const token = mintSignedSessionToken(cred, username, sessionId, admission.deviceId);
    const dbUsers = (state.db && Array.isArray(state.db.users)) ? state.db.users : [];
    const dbMatch = dbUsers.find((u) => String(u.username).toLowerCase() === username)
      || (cred.roleId === 'chief' ? dbUsers.find((u) => u && u.roleId === 'chief') : null);
    const userRec = sanitizeDbForClient({
      users: [dbMatch
        ? { ...dbMatch, username: cred.username, mustChange: Boolean(cred.mustChange) }
        : {
            id: cred.id,
            username: cred.username,
            name: cred.name,
            roleId: cred.roleId,
            countyId: cred.countyId || 'kisumu',
            status: 'active',
            active: true,
            mustChange: Boolean(cred.mustChange),
          }],
    }).users[0];
    /* Include non-paged initial state directly in the login response when under
       512 KB total so post-setup Chief sign-in adopts Primary state in a single
       <150 ms round-trip; the individual session lease is acquired atomically before returning.
       Skip expensive JSON serialisation immediately when sharded head or large
       patient/visit collections already prove the state exceeds 512 KB. */
    let inlineState = null;
    const obviouslyLarge = Boolean(
      state._headOnly ||
      state._hasLargeCollections ||
      (state.db && Array.isArray(state.db.patients) && state.db.patients.length > 400) ||
      (state.db && Array.isArray(state.db.visits) && state.db.visits.length > 800) ||
      (state.db && Array.isArray(state.db.pdcas) && state.db.pdcas.length > 800)
    );
    if (!obviouslyLarge && !((cred.temporary || cred.sessionEpoch) && cred.mustChange)) {
      const loginScope = { username, userId: cred.id, roleId: cred.roleId, countyId: cred.countyId || userRec.countyId || 'kisumu' };
      const cleanClientDb = scopedDbForSession(state.db || {}, state, loginScope);
      if (state.setup && cleanClientDb && typeof cleanClientDb === 'object') {
        cleanClientDb.settings = {
          ...(cleanClientDb.settings || {}),
          onboarding: { complete: true, step: 4 },
        };
      }
      const split = splitLargeStateCollections(cleanClientDb);
      if (split.pagedCollections.length === 0) {
        const dbBytes = Buffer.byteLength(JSON.stringify(split.db || {}));
        if (dbBytes <= 512 * 1024) {
          inlineState = { db: split.db, rev: state.rev || 0, saved: state.saved, pagedCollections: [] };
        }
      }
    }
    let sessionReserved = false;
    try { sessionReserved = await reserveLoginSession(username, sessionId, cred.sessionEpoch); }
    catch (err) {
      if (err && err.code === 'kv_quota_exceeded') throw err;
      return sendJson(res, 503, { ok: false, code: 'session_store_unavailable', error: 'Online session security could not be verified. Please try again.' });
    }
    /* One live client per account. A second sign-in is refused by default - the
       account may be open at a desk somebody has walked away from, and quietly
       closing that window would let whoever is at the new browser in. The person
       is told the account is held elsewhere and offered a takeover instead, which
       is a second, deliberate request. Waiting is never the only way out: the
       takeover retires the other client immediately, so nobody has to sit out a
       fifteen-minute idle window, and signing in again from the abandoned browser
       takes the account straight back.
       A duplicate submission of the same sign-in (inside the grace window) is
       never offered a takeover, so a simultaneous pair still has one winner. */
    let supersededSessionId = null;
    /* Filled in once the earlier client's lease has actually been released. The
       values are what a failed takeover needs in order to hand ownership back. */
    let restorableLease = null;
    let restoreSupersededLease = async () => false;
    if (!sessionReserved) {
      const age = await sessionLeaseAgeMs(username, cred.sessionEpoch);
      const duplicateSubmission = age !== null && age < LOGIN_DUPLICATE_GRACE_MS;
      if (!body.takeover || duplicateSubmission) {
        return sendJson(res, 409, {
          ok: false, code: 'session_conflict',
          canTakeover: !duplicateSubmission,
          heldForSeconds: age === null ? null : Math.round(age / 1000),
          error: duplicateSubmission
            ? 'This account signed in a moment ago on another client. Wait a few seconds and sign in again.'
            : 'This account is signed in on another browser. Sign out there, or choose "Sign out the other browser and continue" to take it over now. A browser close may not release the session; use sign out or takeover.',
        });
      }
      supersededSessionId = await runKvCommand(['GET', sessionLeaseKey(username, cred.sessionEpoch)]);
      if (supersededSessionId) {
        let released = false;
        try { released = await releaseSessionLease(username, supersededSessionId, cred.sessionEpoch); } catch (_e) { released = false; }
        forgetLeaseCache(username, cred.sessionEpoch);
        if (released) {
          const priorSessionId = supersededSessionId;
          restorableLease = { sessionId: priorSessionId, ageMs: age };
          restoreSupersededLease = () => restoreSessionLease(username, priorSessionId, cred.sessionEpoch, age);
        }
        /* Retire the losing session id in the same write as the new sign-in, so the
           earlier window stops working on its very next request without the API
           having to consult the lease on every poll. */
        state.revokedSessions = state.revokedSessions || {};
        state.revokedSessions[`sid:${supersededSessionId}`] = Date.now();
      }
      try { sessionReserved = await reserveLoginSession(username, sessionId, cred.sessionEpoch); }
      catch (err) {
        await restoreSupersededLease().catch(()=>{});
        if (err && err.code === 'kv_quota_exceeded') throw err;
        return sendJson(res, 503, { ok: false, code: 'session_store_unavailable', error: 'Online session security could not be verified. Please try again.' });
      }
    }
    if (!sessionReserved) return sendJson(res, 409, {
      ok: false, code: 'session_conflict', error: 'This account is still signed in on another client and that session could not be released. Sign out there first, then sign in here. A browser close may not release the session; retry or use the authorized takeover process.',
    });
    const loginDevice = state.devices[admission.deviceId];
    if (loginDevice) {
      loginDevice.lastSeen = nowISO();
      if(['computer','tablet','phone','other'].includes(body.deviceType)) loginDevice.type=body.deviceType;
      if(body.deviceLabel) loginDevice.label=clipString(body.deviceLabel,100);
      loginDevice.users = [...new Set([...(loginDevice.users || []), username])].slice(-100);
      loginDevice.logins = [...(loginDevice.logins || []), {at:nowISO(), username,
        type:loginDevice.type, label:clipString(body.deviceLabel || loginDevice.label,100),
        browser:clipString(req.headers['user-agent'] || 'Unknown browser',160)}].slice(-50);
    }
    appendServerAudit(state, cred.id || username, 'auth.client_login', 'user', cred.id || username,
      supersededSessionId ? 'Successful sign-in; the account\'s previous client was retired.' : 'Successful single-instance sign-in.',
      {deviceId:admission.deviceId, clientType:loginDevice?.type || 'other', superseded:Boolean(supersededSessionId)});
    if (supersededSessionId) {
      appendServerAudit(state, cred.id || username, 'auth.client_superseded', 'session', cred.id || username,
        'An earlier client for this account was signed out because the same account signed in again on a new browser.',
        {deviceId:admission.deviceId});
    }
    if (cred.temporary && !cred.temporary.usedAt) {
      cred.temporary.usedAt = nowISO();
      cred.temporary.sessionId = sessionId;
      cred.temporary.deviceId = admission.deviceId;
      appendServerAudit(state, cred.id || username, 'credentials.temporary_consumed', 'user', username,
        'Single-use temporary password redeemed; workspace locked until private-password replacement.', { deviceId:admission.deviceId });
    }
    try { await saveCloudAuthMetadata(state); }
    catch (error) {
      /* Nothing of this sign-in was committed, so give the earlier client its
         lease back. Without this the refused takeover would leave the account
         unowned and a later ordinary sign-in would be allowed alongside the
         session that was never actually retired. */
      await releaseSessionLease(username, sessionId, cred.sessionEpoch).catch(()=>{});
      const handedBack = await restoreSupersededLease().catch(()=>false);
      if (restorableLease && !handedBack) {
        error.message = `${error.message || 'The sign-in could not be saved.'} The earlier session could not be confirmed, so check both browsers before continuing.`;
      }
      throw error;
    }
    mark('auth_metadata_saved');
    if (wantsTiming) {
      stageTimes.totalMs = Date.now() - loginStarted;
      stageTimes.kvRoundTrips = (requestSnapshot.getStore() || {}).kvCalls || 0;
      stageTimes.inlineStateBytes = inlineState ? Buffer.byteLength(JSON.stringify(inlineState)) : 0;
      stageTimes.stateSharded = Boolean(state._shardedManifest);
    }
    return sendJson(res, 200, {
      ...(wantsTiming ? { timing: stageTimes } : {}),
      ok: true,
      token,
      rev: state.rev || 0,
      saved: state.saved,
      user: userRec,
      username,
      mustChange: Boolean(cred.mustChange),
      passwordBeforeWorkspace: Boolean((cred.temporary || cred.sessionEpoch) && cred.mustChange),
      idleSeconds: IDLE_SECONDS,
      supersededClient: Boolean(supersededSessionId),
      ...(inlineState ? { inlineState } : {}),
    });
  }

  if(route==='coordination/presence'&&method==='POST'){
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,error:'Sign in online to continue.'});
    if(state._headOnly)({state,driver}=await loadCloudState({readOnly:false}));
    const board=BOARD_ROLES.has(sess.roleId);
    if(!board&&!executiveMember(state.db,sess,officialStructure.exec))return sendJson(res,403,{ok:false,error:'This workspace is not assigned to your account.'});
    const sid=await ensureSessionLease(sess);
    if(!sid)return sendJson(res,401,{ok:false,error:'This online session has ended.'});
    const presenceKey=name=>'carelink_presence_'+crypto.createHash('sha256').update(CLOUD_KEY+':'+name).digest('hex');
    const at=nowISO();
    await runKvCommand(['SET',presenceKey(sess.username),JSON.stringify({at,sid,epoch:sess.sessionEpoch||''}),'EX','90']);
    const members=(state.db.users||[]).filter(u=>u.status==='active'&&u.active!==false&&(board?BOARD_ROLES.has(u.roleId):executiveMember(state.db,{username:u.username,roleId:u.roleId},officialStructure.exec)));
    const presence={};
    await Promise.all(members.map(async user=>{
      const raw=await runKvCommand(['GET',presenceKey(user.username)]);if(!raw)return;
      let item;try{item=JSON.parse(raw);}catch{return;}
      if((await runKvCommand(['GET',sessionLeaseKey(user.username,item.epoch)]))===item.sid)presence[user.id]={at:item.at,state:'online'};
    }));
    return sendJson(res,200,{ok:true,presence});
  }

  if(route==='coordination/command'&&method==='POST'){
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,error:'Sign in online to continue.'});
    if(state._headOnly)({state,driver}=await loadCloudState({readOnly:false}));
    const body=await readJsonBody(req),kind=String(body.kind||'');
    const text=clipString(body.text||'',5000).trim();
    const commandId=clipString(body.commandId||'',120);
    if(!/^[A-Za-z0-9_-]{8,120}$/.test(commandId))return sendJson(res,400,{ok:false,error:'A unique request identifier is required.'});
    let entity;
    if(kind.startsWith('exec.')){
      if(!executiveMember(state.db,sess,officialStructure.exec))return sendJson(res,403,{ok:false,error:'Executive committee membership is required.'});
      state.db.execIssues=state.db.execIssues||[];
      if(kind==='exec.issue'){
        const old=state.db.execIssues.find(x=>x.id===commandId);
        if(old)return sendJson(res,200,{ok:true,id:old.id});
        const title=clipString(body.title||'',160).trim();
        if(!title||!text)return sendJson(res,400,{ok:false,error:'Title and issue details are required.'});
        entity={id:commandId,title,by:sess.userId,at:nowISO(),status:'open',discussion:[{id:commandId,by:sess.userId,at:nowISO(),text}]};
        state.db.execIssues.push(entity);
      }else{
        entity=state.db.execIssues.find(x=>x.id===String(body.id));
        if(!entity)return sendJson(res,404,{ok:false,error:'Committee issue not found.'});
        if(kind==='exec.reply'){
          if(entity.status==='resolved')return sendJson(res,409,{ok:false,error:'This issue is resolved. Raise a follow-up issue.'});
          if(!text)return sendJson(res,400,{ok:false,error:'Enter a contribution.'});
          if((entity.discussion||[]).some(x=>x.id===commandId))return sendJson(res,200,{ok:true,id:entity.id});
          entity.discussion.push({id:commandId,by:sess.userId,at:nowISO(),text});
        }else if(kind==='exec.resolve'){
          if(!['director','chief','program.admin'].includes(sess.roleId))return sendJson(res,403,{ok:false,error:'The Director or authorised committee administrator records resolutions.'});
          if(!text)return sendJson(res,400,{ok:false,error:'Record the resolution.'});
          if(entity.resolution?.commandId===commandId)return sendJson(res,200,{ok:true,id:entity.id});
          if(entity.status==='resolved')return sendJson(res,409,{ok:false,error:'This resolution is already recorded.'});
          entity.status='resolved';entity.resolution={commandId,text,by:sess.userId,at:nowISO()};
        }else return sendJson(res,400,{ok:false,error:'Unknown committee action.'});
      }
    }else if(kind==='referral.report'){
      return sendJson(res,503,{ok:false,code:'referral_workflow_paused',error:'Referral reporting is paused pending clinical and privacy review. No report was submitted.'});
    }else return sendJson(res,400,{ok:false,error:'Unknown coordination action.'});
    state.rev=(state.rev||0)+1;
    appendServerAudit(state,sess.userId,kind,'coordination',entity.id,'Authorised coordination record saved.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,id:entity.id,rev:state.rev});
  }

  if (route === 'auth/logout' && method === 'POST') {
    const token = extractRequestToken(req);
    let sess = await getSession(state, req);
    // A prior request may have saved revocation but lost connectivity before
    // releasing the lease. Only that signed, cookie-bound owner may retry it.
    if (!sess) {
      const signed = verifySignedSessionToken(token);
      const cred = signed && state.creds && state.creds[signed.u];
      if (signed && signed.sid && cred && signed.e === cred.sessionEpoch &&
          approvedSessionDevice(state, req, signed.d) && state.revokedSessions &&
          Object.hasOwn(state.revokedSessions, `sid:${signed.sid}`)) {
        try { await releaseSessionLease(signed.u, signed.sid, signed.e); }
        catch { return sendJson(res,503,{ok:false,code:'logout_release_pending',error:'Sign-out is recorded but the online session could not be released. Retry while connected.'}); }
      }
      return sendJson(res,200,{ok:true});
    }
    if (state._headOnly && !state._shardedManifest) {
      ({ state, driver } = await loadCloudState({ readOnly: false }));
    }
    if (state.sessions) delete state.sessions[sess.token];
    state.revokedSessions = state.revokedSessions || {};
    pruneSessions(state);
    /* Record that this particular revocation was a deliberate sign-out by the
       person themselves. Without it a window that asks "why am I signed out?"
       cannot tell "I signed out" from "somebody signed this account in on
       another browser", and it was reporting the second for both - telling a
       person their account was taken over when they had simply logged out. */
    state.revokedSessions[sess.token] = Date.now();
    if (sess.sessionId) {
      state.revokedSessions[`sid:${sess.sessionId}`] = Date.now();
      state.selfSignedOutSessions = state.selfSignedOutSessions || {};
      state.selfSignedOutSessions[`sid:${sess.sessionId}`] = Date.now();
      for (const key of Object.keys(state.selfSignedOutSessions)) {
        if (!Object.hasOwn(state.revokedSessions, key)) delete state.selfSignedOutSessions[key];
      }
    }
    if (!state._shardedManifest) {
      appendServerAudit(state, sess.userId || sess.username, 'auth.logout', 'user', sess.userId || sess.username, 'Signed out from online database');
    }
    // Never free an account for a second client before the former token is
    // durably revoked. A failed release is retryable through the branch above.
    await saveCloudAuthMetadata(state);
    try { await releaseSessionLease(sess.username, sess.sessionId || crypto.createHash('sha256').update(sess.token).digest('base64url'), sess.sessionEpoch); }
    catch { return sendJson(res,503,{ok:false,code:'logout_release_pending',error:'Sign-out is recorded but the online session could not be released. Retry while connected before signing in on another client.'}); }
    /* A tab closing (or signing out) frees the account immediately, so the same
       person can sign in again on another browser without waiting for an idle
       window to run down. */
    forgetLeaseCache(sess.username, sess.sessionEpoch);
    return sendJson(res, 200, { ok: true });
  }

  if (route === 'auth/unlock' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, { ok: false, error: 'This session has expired. Sign in again.' });
    let sessionId;
    try { sessionId = await ensureSessionLease(sess); }
    catch (err) {
      if (err && err.code === 'kv_quota_exceeded') throw err;
      return sendJson(res, 503, { ok: false, error: 'Online session security could not be verified.' });
    }
    if (!sessionId) return sendJson(res, 401, { ok: false, error: 'This session has expired. Please sign in again.' });
    const body = await readJsonBody(req);
    const cred = (state.creds || {})[sess.username];
    if (!cred || !verifyPassword(String(body.password || ''), cred.salt, cred.digest)) {
      return sendJson(res, 401, { ok: false, error: 'Incorrect password.' });
    }
    return sendJson(res, 200, { ok: true });
  }

  if (route === 'session/beat' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, { ok: false, error: 'Session expired' });
    let sessionId;
    try { sessionId = await ensureSessionLease(sess); }
    catch (err) {
      if (err && err.code === 'kv_quota_exceeded') throw err;
      return sendJson(res, 503, { ok: false, error: 'Online session security could not be verified.' });
    }
    if (!sessionId) return sendJson(res, 401, { ok: false, error: 'This session has expired. Please sign in again.' });
    /* Stateless HMAC tokens slide their idle window by returning a refreshed
       signed token without rewriting the multi-megabyte database every 10s. */
    if (state.sessions && Object.prototype.hasOwnProperty.call(state.sessions, sess.token)) {
      if (state._headOnly) {
        ({ state, driver } = await loadCloudState({ readOnly: false }));
      }
      if (state.sessions && state.sessions[sess.token]) {
        state.sessions[sess.token].lastSeen = nowISO();
        await saveCloudState(state);
      }
      return sendJson(res, 200, { ok: true, expiresIn: IDLE_SECONDS });
    }
    const cred = (state.creds && state.creds[sess.username]) || {
      id: sess.userId,
      username: sess.username,
      roleId: sess.roleId,
      countyId: sess.countyId || 'kisumu',
    };
    const refreshedToken = mintSignedSessionToken(cred, sess.username, sessionId, sess.deviceId);
    return sendJson(res, 200, { ok: true, expiresIn: IDLE_SECONDS, token: refreshedToken });
  }

  if (route === 'session/whoami' && method === 'GET') {
    const sess = await getSession(state, req);
    if (!sess) {
      /* This route exists so a window can ask "why am I signed out?". A retired
         session id answers "another browser took the account"; anything else is a
         plain ending. It is an explanation, not an authorisation, so it is built
         from the signed token alone and never grants access. */
      const wsigned = verifySignedSessionToken(extractRequestToken(req));
      if (wsigned && wsigned.sid && state.revokedSessions && Object.hasOwn(state.revokedSessions, `sid:${wsigned.sid}`)) {
        /* A deliberate sign-out is reported as one. Only a retired session that
           was *not* signed out by its owner is described as a takeover; saying
           otherwise tells someone their account was compromised when it was
           not, which is both alarming and untrue. */
        if (state.selfSignedOutSessions && Object.hasOwn(state.selfSignedOutSessions, `sid:${wsigned.sid}`)) {
          return sendJson(res, 401, { ok: false, code: 'session_signed_out', error: 'This window was signed out. Sign in again to continue.' });
        }
        return sendJson(res, 401, { ok: false, code: 'session_superseded', error: 'This account signed in on another browser, so this window was signed out.' });
      }
    }
    if (!sess) {
      /* Distinguish "you signed out" from "somebody signed this account in on
         another browser", so the retired client can say so instead of silently
         dropping the person at a sign-in form. */
      return sendJson(res, 401, { ok: false, error: 'Not signed in' });
    }
    return sendJson(res, 200, { ok: true, session: sess, rev: state.rev });
  }

  if (route === 'auth/change-password' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, { ok: false, error: 'Sign in again to set your password.' });
    const body = await readJsonBody(req);
    const cred = (state.creds || {})[sess.username];
    if (!cred) return sendJson(res, 404, { ok: false, error: 'Account credential record not found.' });
    if (!body.current || !verifyPassword(body.current, cred.salt, cred.digest)) {
      return sendJson(res, 400, { ok: false, error: 'Current/temporary password did not match.' });
    }
    const newPw = body.password || body.next || body.newPassword || '';
    const err = validatePrivacyPassword(newPw, sess.username, body.current || '');
    if (err) return sendJson(res, 400, { ok: false, error: err });
    const { salt, digest } = hashPassword(newPw);
    cred.salt = salt;
    cred.digest = digest;
    cred.mustChange = false;
    delete cred.temporary;
    cred.privateSetAt = nowISO();
    cred.updatedAt = nowISO();
    if (state.db && Array.isArray(state.db.users)) {
      const u = state.db.users.find((x) => String(x.username).toLowerCase() === sess.username);
      if (u) {
        u.mustChange = false;
        u.mustChangePassword = false;
        u.dpaFirstLoginRequired = false;
        u.status = 'active';
        u.active = true;
        u.privacyPasswordSet = true;
        u.privacyPasswordAt = cred.privateSetAt;
        delete u.hash;
        delete u.salt;
      }
    }
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state, sess.userId || sess.username, 'auth.privacy_password_set', 'user', sess.userId || sess.username,
      'User established personal privacy-protected password (salted PBKDF2-SHA256; undisclosed to Chief System Admin)');
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, rev: state.rev });
  }

  /* Chief-authorised post-activation rebuild; the structure is compiled into
     the server, never accepted from a browser. */
  if (route === 'admin/reactivate' && method === 'POST') {
    const sess = await getSession(state, req);
    const body = await readJsonBody(req);
    if (!sess || sess.roleId !== 'chief') return sendJson(res, 403, { ok:false, error:'Only the Chief System Administrator may rebuild the hierarchy.' });
    if (!isGloballyActivated(state)) return sendJson(res, 409, { ok:false, error:'Complete initial commissioning before rebuilding this installation.' });
    if (body.confirm !== 'REBUILD') return sendJson(res, 400, { ok:false, error:'Type REBUILD to confirm the account reset.' });
    if (!chiefReauthenticated(state, sess, body.password)) return sendJson(res, 403, { ok:false, code:'reauth_failed', error:'Chief password verification failed.' });
    if (state.reactivationPack && Number(state.reactivationPack.expiresAt) > Date.now()) {
      return sendJson(res, 409, { ok:false, code:'reactivation_pack_pending', error:'A recent rebuild already issued a pack. Recover it rather than resetting the accounts again; a new rebuild is available after the 24-hour recovery window.' });
    }
    const rows = rebuildOfficialAccounts(state, sess);
    state.reactivationPack = sealCredentialPack(rows, body.password, sess.username);
    await saveCloudState(state);
    return sendJson(res, 200, { ok:true, rev:state.rev, issued:rows, expiresAt:state.reactivationPack.expiresAt });
  }

  if (route === 'admin/reactivation-pack' && method === 'POST') {
    const sess = await getSession(state, req);
    const body = await readJsonBody(req);
    if (!sess || sess.roleId !== 'chief' || !chiefReauthenticated(state, sess, body.password)) {
      return sendJson(res, 403, { ok:false, code:'reauth_failed', error:'Chief session and password are required.' });
    }
    const rows = openCredentialPack(state.reactivationPack, body.password, sess.username);
    if (!rows) return sendJson(res, 404, { ok:false, code:'pack_unavailable', error:'No recoverable pack is available, or the 24-hour recovery window has expired.' });
    /* Recovery excludes redeemed/expired/revoked temporaries and any account
       whose holder has since chosen a private password. */
    const usable = rows.filter(row => {
      const cred = state.creds[row.username];
      if (!cred || cred.revokedAt || !cred.temporary || cred.temporary.usedAt || Number(cred.temporary.expiresAt)<=Date.now()) return false;
      const issued = cred.issuedAt || state.saved || new Date().toISOString();
      const changedAfterIssue = Boolean(cred.privateSetAt && new Date(cred.privateSetAt).getTime() > new Date(issued).getTime());
      return !changedAfterIssue && verifyPassword(row.tempPassword, cred.salt, cred.digest);
    });
    appendServerAudit(state, sess.userId || sess.username, 'credentials.reactivation_pack_recovered', 'credentials', 'official-hierarchy',
      `Chief recovered ${usable.length} still-valid temporary credentials.`,{deviceId:sess.deviceId,who:sess.username,when:nowISO(),rowCount:usable.length});
    await saveCloudState(state);
    return sendJson(res, 200, { ok:true, rev:state.rev, issued:usable, expiresAt:state.reactivationPack.expiresAt });
  }

  /* 5. Provision Unique Strong SMS Credential Pack (Chief System Admin or Account Admin) */
  if (route === 'credentials/provision' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess || (sess.roleId !== 'chief' && !ACCOUNT_ADMIN_ROLES.has(sess.roleId))) {
      return sendJson(res, 403, { ok: false, error: 'Only an authorised account administrator may provision user credentials.' });
    }
    const body = await readJsonBody(req);
    const accounts = Array.isArray(body.accounts)
      ? body.accounts
      : (body && body.username ? [body] : []);
    if (Array.isArray(body.accounts) && sess.roleId !== 'chief') {
      return sendJson(res, 403, { ok: false, error: 'Only the Chief System Administrator may provision bulk user credential packs.' });
    }
    const issued = [];
    const origin = `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host || 'care-link-dims-dev-three.vercel.app'}`;
    for (const acc of accounts) {
      const uname = clipString(acc && acc.username, 120).trim().toLowerCase();
      if (!uname || uname === sess.username || FORBIDDEN_KEYS.has(uname)) continue;
      /* Never silently demote or replace another Chief System Administrator through provisioning. */
      if (state.creds[uname] && state.creds[uname].roleId === 'chief') continue;
      if (acc.roleId === 'chief' && sess.roleId !== 'chief') continue;
      const currentUser=(state.db.users||[]).find(u=>u && u.username===uname);
      if(currentUser?.unconfirmed || (TRIAL_MODE ? (!currentUser || currentUser.synthetic !== true || currentUser.demo !== true) : officialStructure.roster.some(r=>r.username===uname && r.unconfirmed))) continue;
      if(sess.roleId!=='chief' && (!currentUser || currentUser.roleId==='chief' ||
        (sess.roleId==='countyadmin' && currentUser.countyId!==sess.countyId))) continue;
      if(sess.roleId!=='chief' && ((acc.roleId && acc.roleId!==currentUser.roleId) || (acc.countyId && acc.countyId!==currentUser.countyId))) continue;
      const tempPassword = generateStrongPassword();
      const { salt, digest } = hashPassword(tempPassword);
      const mustChangeFlag = true;
      state.creds[uname] = {
        id: acc.id || `u-${uname.replace(/\./g, '-')}`,
        username: uname,
        email: rosterMailbox(state,{username:uname}),
        name: acc.name || uname,
        roleId: acc.roleId || 'staff',
        countyId: acc.countyId || 'kisumu',
        areaIds: Array.isArray(acc.areaIds) ? acc.areaIds.map((id) => clipString(id, 80)).slice(0, 20) : [],
        departmentId: clipString(acc.departmentId || '', 80),
        sessionEpoch: crypto.randomBytes(16).toString('hex'),
        salt,
        digest,
        mustChange: mustChangeFlag,
        temporary:temporaryMetadata(state,sess.username),
        updatedAt: nowISO(),
      };
      if (state.db && Array.isArray(state.db.users)) {
        const u = state.db.users.find((x) => String(x.username).toLowerCase() === uname);
        if (u) {
          u.mustChange = mustChangeFlag;
          u.demo = TRIAL_MODE;
          u.status = 'active';
          u.active = true;
          if (Array.isArray(acc.areaIds)) u.areaIds = acc.areaIds.map((id) => clipString(id, 80)).slice(0, 20);
          if (acc.roleId) u.roleId = clipString(acc.roleId, 80);
          if (acc.countyId) u.countyId = clipString(acc.countyId, 80);
          delete u.hash;
          delete u.salt;
        }
      }
      const smsText = `CareLink C-DIMS (${state.org?.shortName || 'LOMAMO'}): Hello ${acc.name || uname}, your ${acc.role || acc.roleName || 'Console'} account is ready at ${origin} | Username: ${uname} | Temp Password: ${tempPassword} | You must set your private password on first login.`;
      issued.push({
        id: state.creds[uname].id,
        name: acc.name || uname,
        username: uname,
        email: state.creds[uname].email,
        roleId: state.creds[uname].roleId,
        departmentId: state.creds[uname].departmentId,
        countyId: state.creds[uname].countyId,
        phone: acc.phone || '',
        role: acc.role || acc.roleName || acc.roleId || '-',
        county: acc.county || '',
        password: tempPassword,
        mustChange: true,
        expiresAt: new Date(state.creds[uname].temporary.expiresAt).toISOString(),
        smsText,
      });
    }
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state, sess.userId || sess.username, 'credentials.sms_pack_provisioned', 'credentials', 'bulk-sms-pack',
      `Generated unique strong temporary passwords for ${issued.length} accounts (mandatory first-login change enforced)`,{deviceId:sess.deviceId,who:sess.username,when:nowISO(),rowCount:issued.length});
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, rev: state.rev, issued });
  }

  if (route === 'credentials' && method === 'GET') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, { ok: false, error: 'Authentication required' });
    if (!ACCOUNT_ADMIN_ROLES.has(sess.roleId)) {
      return sendJson(res, 403, { ok: false, error: 'Only account administrators may list credential records.' });
    }
    const list = Object.values(state.creds || {}).map((c) => ({
      id: c.id,
      username: c.username,
      name: c.name,
      roleId: c.roleId,
      mustChange: Boolean(c.mustChange),
      privateSetAt: c.privateSetAt || null,
      updatedAt: c.updatedAt,
    }));
    return sendJson(res, 200, { ok: true, accounts: list });
  }

  if (route === 'credentials/temp' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') {
      return sendJson(res, 403, { ok: false, error: 'Only the Chief System Administrator may re-issue a temporary SMS password.' });
    }
    const body = await readJsonBody(req);
    const uname = String(body.username || '').trim().toLowerCase();
    const cred = (state.creds || {})[uname];
    if (!cred) return sendJson(res, 404, { ok: false, error: 'Account not found.' });
    const tempPassword = generateStrongPassword();
    const { salt, digest } = hashPassword(tempPassword);
    cred.salt = salt;
    cred.digest = digest;
    cred.mustChange = true;
    cred.temporary = temporaryMetadata(state,sess.username);
    delete cred.revokedAt;
    delete cred.privateSetAt;
    cred.sessionEpoch = crypto.randomBytes(16).toString('hex');
    cred.updatedAt = nowISO();
    if (state.db && Array.isArray(state.db.users)) {
      const u = state.db.users.find((x) => String(x.username).toLowerCase() === uname);
      if (u) u.mustChange = true;
    }
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state, sess.userId || sess.username, 'credentials.temp_reissued', 'user', uname,
      `Temporary SMS reset password issued for @${uname}; mandatory first-login privacy reset armed`,{deviceId:sess.deviceId,rowCount:1});
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, username: uname, password: tempPassword, mustChange: true, expiresAt:new Date(cred.temporary.expiresAt).toISOString() });
  }

  /* 5c. Full reference-master import: authenticated, chunked and KV-backed.
     The four-step setup stays small; the complete synthetic reference package
     is a deliberate post-setup action by the Chief before global activation. */
  if (route === 'master-import/start' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') return sendJson(res, 403, { ok: false, error: 'Only the Chief System Administrator may import the full reference master.' });
    if (!state.setup || isGloballyActivated(state) || !(state.db && state.db.settings && state.db.settings.awaitingGlobalActivation)) {
      return sendJson(res, 409, { ok: false, code: 'master_import_locked', error: 'Import the reference master after the four-step setup and before global activation.' });
    }
    if (state.db.meta && state.db.meta.referenceMaster) {
      return sendJson(res, 409, { ok: false, code: 'master_already_imported', error: 'The full reference master has already been imported into this installation.' });
    }
    if(retainsClinicalHistory(state.db))return sendJson(res,409,{ok:false,code:'clinical_history_retained',error:'Synthetic reference import cannot replace real patient records or retained clinical workflow history.'});
    const body = await readJsonBody(req);
    const integer = (v) => Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : -1;
    const rawBytes = integer(body.rawBytes);
    const compressedBytes = integer(body.compressedBytes);
    const base64Length = integer(body.base64Length);
    const chunkSize = integer(body.chunkSize);
    const chunkCount = integer(body.chunkCount);
    if (body.format !== MASTER_PACKAGE_FORMAT || body.encoding !== MASTER_ENCODING ||
        !/^[a-f0-9]{64}$/.test(String(body.digest || '')) || !/^[a-f0-9]{64}$/.test(String(body.compressedDigest || '')) ||
        rawBytes < 1 || rawBytes > MASTER_MAX_RAW_BYTES || compressedBytes < 1 || compressedBytes > MASTER_MAX_COMPRESSED_BYTES ||
        base64Length < 4 || chunkSize < 1 || chunkSize > MASTER_MAX_CHUNK_CHARS || chunkCount < 1 || chunkCount > MASTER_MAX_CHUNKS ||
        Math.ceil(base64Length / chunkSize) !== chunkCount) {
      return sendJson(res, 400, { ok: false, code: 'invalid_master_manifest', error: 'The reference-master manifest, sizes, encoding or chunk layout is invalid.' });
    }
    const job = {
      id: crypto.randomUUID(), username: sess.username, createdAt: nowISO(), updatedAt: nowISO(),
      status: 'uploading', fileName: clipString(body.fileName || 'CareLink-Reference-Master.json', 240),
      format: body.format, encoding: body.encoding, digest: body.digest, compressedDigest: body.compressedDigest,
      rawBytes, compressedBytes, base64Length, chunkSize, chunkCount, received: {},
    };
    state.masterImports = (state.masterImports || []).filter((j) => j.status === 'completed' || (Date.now() - new Date(j.createdAt).getTime()) < 86400000).slice(-15);
    state.masterImports.push(job);
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, uploadId: job.id, chunkCount, received: 0 });
  }

  if (route === 'master-import/chunk' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') return sendJson(res, 403, { ok: false, error: 'Only the Chief System Administrator may upload reference-master chunks.' });
    const body = await readJsonBody(req);
    const job = ownedMasterImport(state, clipString(body.uploadId, 80), sess);
    if (job.status === 'completed') return sendJson(res, 409, { ok: false, code: 'master_already_imported', error: 'This reference-master upload is already complete.' });
    const index = Number(body.index);
    const data = typeof body.data === 'string' ? body.data : '';
    if (!Number.isSafeInteger(index) || index < 0 || index >= job.chunkCount || !data || data.length > MASTER_MAX_CHUNK_CHARS || !/^[A-Za-z0-9+/=]+$/.test(data)) {
      return sendJson(res, 400, { ok: false, code: 'invalid_master_chunk', error: 'The reference-master chunk index or content is invalid.' });
    }
    const expected = Math.min(job.chunkSize, job.base64Length - (index * job.chunkSize));
    if (data.length !== expected) return sendJson(res, 400, { ok: false, code: 'invalid_master_chunk_size', error: `Chunk ${index + 1} has ${data.length} characters; ${expected} were expected.` });
    const chunkDigest = crypto.createHash('sha256').update(data).digest('hex');
    if (job.received && job.received[index]) {
      if (job.received[index] !== chunkDigest) return sendJson(res, 409, { ok: false, code: 'master_chunk_conflict', error: 'A different chunk is already stored at this position. Restart the import.' });
      return sendJson(res, 200, { ok: true, uploadId: job.id, index, received: Object.keys(job.received).length, duplicate: true });
    }
    await writeKvString(masterChunkKey(job.id, index), data, { exSeconds: 86400 });
    job.received = job.received || {};
    job.received[index] = chunkDigest;
    job.updatedAt = nowISO();
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, uploadId: job.id, index, received: Object.keys(job.received).length });
  }

  if (route === 'master-import/finalize' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') return sendJson(res, 403, { ok: false, error: 'Only the Chief System Administrator may finish the reference-master import.' });
    const body = await readJsonBody(req);
    const job = ownedMasterImport(state, clipString(body.uploadId, 80), sess);
    if (job.status === 'completed') {
      return sendJson(res, 200, { ok: true, rev: state.rev, counts: job.counts, quality: job.quality, alreadyCompleted: true });
    }
    if (isGloballyActivated(state)) return sendJson(res, 409, { ok: false, code: 'master_import_locked', error: 'The installation was globally activated before this import finished.' });
    if(retainsClinicalHistory(state.db))return sendJson(res,409,{ok:false,code:'clinical_history_retained',error:'Synthetic reference import cannot replace real patient records or retained clinical workflow history.'});
    if (!job.received || Object.keys(job.received).length !== job.chunkCount) {
      return sendJson(res, 409, { ok: false, code: 'master_chunks_missing', error: `Only ${Object.keys(job.received || {}).length} of ${job.chunkCount} chunks have been uploaded.` });
    }
    const parts = [];
    for (let i = 0; i < job.chunkCount; i++) {
      const part = await readKvString(masterChunkKey(job.id, i));
      if (typeof part !== 'string' || crypto.createHash('sha256').update(part).digest('hex') !== job.received[i]) {
        throw new MasterPackageError(`Reference-master chunk ${i + 1} is missing or failed its integrity check.`, 'master_chunk_integrity');
      }
      parts.push(part);
    }
    const base64 = parts.join('');
    if (base64.length !== job.base64Length) throw new MasterPackageError('The assembled reference master has the wrong encoded size.', 'master_size_mismatch');
    const compressed = Buffer.from(base64, 'base64');
    if (compressed.length !== job.compressedBytes || crypto.createHash('sha256').update(compressed).digest('hex') !== job.compressedDigest) {
      throw new MasterPackageError('The assembled reference master failed its compressed-file integrity check.', 'master_digest_mismatch');
    }
    let raw;
    try {
      raw = zlib.brotliDecompressSync(compressed, { maxOutputLength: job.rawBytes + 1 }).toString('utf8');
    } catch {
      throw new MasterPackageError('The reference master could not be decompressed safely.', 'master_decompression_failed');
    }
    if (Buffer.byteLength(raw) !== job.rawBytes || crypto.createHash('sha256').update(raw).digest('hex') !== job.digest) {
      throw new MasterPackageError('The decompressed reference master failed its size or SHA-256 integrity check.', 'master_digest_mismatch');
    }
    let payload;
    try { payload = JSON.parse(raw); } catch { throw new MasterPackageError('The reference-master payload is not valid JSON.'); }
    const verified = validateReferencePayload(payload);

    const live = state.db || {};
    if (live.meta && live.meta.referenceMaster) {
      return sendJson(res, 409, { ok: false, code: 'master_already_imported', error: 'Another reference-master upload has already been committed to this installation.' });
    }
    const liveImports = Array.isArray(live.imports) ? live.imports : [];
    for (const [key, value] of Object.entries(payload.db)) {
      if (!SAFE_COLLECTION.test(key) || MASTER_PROTECTED_KEYS.has(key) || key === 'imports') continue;
      live[key] = value;
    }
    live.imports = liveImports;
    const importId = `REF-${job.id.slice(0, 8).toUpperCase()}`;
    live.imports.unshift({
      id: importId, at: nowISO(), by: sess.userId || sess.username, file: job.fileName,
      total: verified.counts.patients, created: verified.counts.patients, skipped: 0, review: 0,
      checksum: job.digest, referenceMaster: true, quality: verified.quality,
    });
    live.meta = {
      ...(live.meta || {}),
      referenceMaster: {
        id: importId, importedAt: nowISO(), importedBy: sess.username,
        digest: job.digest, counts: verified.counts, quality: verified.quality,
      },
    };
    state.db = live;
    state.rev = (state.rev || 0) + 1;
    /* Other clients must take the full paged snapshot rather than replaying an
       older delta stream across this wholesale, audited reference import. */
    state.deltas = [];
    appendServerAudit(state, sess.userId || sess.username, 'data.reference_master_imported', 'import', importId,
      `Full synthetic reference master imported: ${verified.counts.patients.toLocaleString('en-GB')} patients; all ${verified.quality.checks.length} completeness groups passed; accounts/settings preserved.`);
    job.status = 'completed';
    job.completedAt = nowISO();
    job.updatedAt = nowISO();
    job.counts = verified.counts;
    job.quality = verified.quality;
    await saveCloudState(state);
    for (let i = 0; i < job.chunkCount; i++) await deleteKvKey(masterChunkKey(job.id, i));
    return sendJson(res, 200, { ok: true, rev: state.rev, saved: state.saved, counts: verified.counts, quality: verified.quality, importId });
  }

  /* 5d. Zero-local-drive automatic cloud feed of the bundled reference-master
     100%-complete synthetic reference master (Chief Admin, pre-activation). */
  if (route === 'master-import/auto-seed' && method === 'POST') {
    const body = await readJsonBody(req);
    state = await ensureFreshStateMinRev(state, body.minRev);
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') {
      return sendJson(res, 403, { ok: false, error: 'Only the Chief System Administrator may load the full reference dataset.' });
    }
    if (!state.setup || isGloballyActivated(state)) {
      return sendJson(res, 409, { ok: false, code: 'master_import_locked', error: 'Load the full reference dataset after First-Run setup and before Global System Activation.' });
    }
    const live = state.db || {};
    if (live.meta && live.meta.referenceMaster) {
      return sendJson(res, 200, {
        ok: true,
        alreadyCompleted: true,
        rev: state.rev,
        saved: state.saved,
        counts: live.meta.referenceMaster.counts,
        quality: live.meta.referenceMaster.quality,
        importId: live.meta.referenceMaster.id,
      });
    }
    if(retainsClinicalHistory(live))return sendJson(res,409,{ok:false,code:'clinical_history_retained',error:'Synthetic reference import cannot replace real patient records or retained clinical workflow history.'});
    const manifest = readBundledReferenceManifest();
    if (!manifest || manifest.format !== MASTER_PACKAGE_FORMAT || !Array.isArray(manifest.chunks)) {
      return sendJson(res, 404, {
        ok: false,
        code: 'master_bundle_unavailable',
        error: 'Bundled reference master not found on server filesystem; falling back to same-origin chunk stream.',
      });
    }
    const base64 = manifest.chunks.join('');
    if (base64.length !== manifest.base64Length) throw new MasterPackageError('Bundled reference master has invalid encoded length.', 'master_size_mismatch');
    const compressed = Buffer.from(base64, 'base64');
    if (compressed.length !== manifest.compressedBytes || crypto.createHash('sha256').update(compressed).digest('hex') !== manifest.compressedDigest) {
      throw new MasterPackageError('Bundled reference master failed compressed SHA-256 verification.', 'master_digest_mismatch');
    }
    let raw;
    try {
      raw = zlib.brotliDecompressSync(compressed, { maxOutputLength: manifest.rawBytes + 1 }).toString('utf8');
    } catch {
      throw new MasterPackageError('Bundled reference master could not be decompressed.', 'master_decompression_failed');
    }
    if (Buffer.byteLength(raw) !== manifest.rawBytes || crypto.createHash('sha256').update(raw).digest('hex') !== manifest.digest) {
      throw new MasterPackageError('Bundled reference master failed decompressed SHA-256 verification.', 'master_digest_mismatch');
    }
    const payload = JSON.parse(raw);
    const verified = validateReferencePayload(payload);

    const liveImports = Array.isArray(live.imports) ? live.imports : [];
    for (const [key, value] of Object.entries(payload.db)) {
      if (!SAFE_COLLECTION.test(key) || MASTER_PROTECTED_KEYS.has(key) || key === 'imports') continue;
      live[key] = value;
    }
    live.imports = liveImports;
    const importId = `REF-AUTO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    live.imports.unshift({
      id: importId, at: nowISO(), by: sess.userId || sess.username,
      file: 'CareLink-Reference-Master-v6.6.json (Cloud Built-In)',
      total: verified.counts.patients, created: verified.counts.patients, skipped: 0, review: 0,
      checksum: manifest.digest, referenceMaster: true, quality: verified.quality,
    });
    live.meta = {
      ...(live.meta || {}),
      referenceMaster: {
        id: importId, importedAt: nowISO(), importedBy: sess.username,
        digest: manifest.digest, counts: verified.counts, quality: verified.quality,
      },
    };
    state.db = live;
    state.rev = (state.rev || 0) + 1;
    state.deltas = [];
    appendServerAudit(state, sess.userId || sess.username, 'data.reference_master_autoseeded', 'import', importId,
      `Cloud built-in 100%-complete synthetic reference master auto-fed into KV: ${verified.counts.patients.toLocaleString('en-GB')} patients, ${verified.counts.visits} visits, ${verified.counts.pdcas} PDCAs; accounts/settings preserved.`);
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, rev: state.rev, saved: state.saved, counts: verified.counts, quality: verified.quality, importId });
  }

  /* Content-free source inventory for an active, scoped MCM/nurse. The
     original records are not modified and missing provenance is not inferred. */
  if(route==='care/source-review' && method==='POST'){
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in required.'});
    const scope=principalScope(state,sess),user=activeServerUser(state,scope.userId);
    const body=await readJsonBody(req),patientId=body?.patientId;
    if(!user || String(user.username||'').toLowerCase()!==scope.username || typeof patientId!=='string' ||
       !mcmNoteVisibility(state,sess)({patientId}))
      return sendJson(res,404,{ok:false,code:'review_unavailable',error:'Source review unavailable.'});
    // Additional sources such as meetings and drafts have narrower audiences
    // than the patient's care team. Inventory only the current scoped view.
    const raw=state.db?.[body?.collection];
    if(raw!==undefined && !Array.isArray(raw))return sendJson(res,503,{ok:false,code:'review_storage_invalid',error:'Source review is unavailable.'});
    const visible=scopedDbForSession(state.db||{},state,sess);
    const result=clinicalSourceReview(visible,patientId,body?.collection,body?.offset,body?.expectedRev,state.rev??0,body?.expectedVersion,extractRequestToken(req));
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:result.code==='review_changed'?'Records changed; reopen the first page.':'Source review is unavailable.'});
    if((state.sourceReviewAccess!==undefined && !Array.isArray(state.sourceReviewAccess)) ||
       !Array.isArray(state.audit) || state.audit.length>=5000 ||
       (state.db.audit!==undefined && (!Array.isArray(state.db.audit)||state.db.audit.length>=5000)) ||
       (state.sourceReviewAccess||[]).length>=5000)
      return sendJson(res,503,{ok:false,code:'review_audit_unavailable',error:'Access history requires review; no source inventory was opened.'});
    state.sourceReviewAccess=[...(state.sourceReviewAccess||[]),{id:crypto.randomUUID(),patientId,actorId:scope.userId,collection:body.collection,at:nowISO()}];
    appendServerAudit(state,scope.userId,'clinical.source_review_opened','clinical-source','scoped','Source metadata inventory opened; patient identifiers and clinical text omitted.');
    await saveCloudState(state);
    return sendJson(res,200,result);
  }

  /* Open one currently scoped source record for an authorized private review.
     This is not an attestation, correction or historical snapshot. */
  if(route==='care/source-record' && method==='POST'){
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in required.'});
    const scope=principalScope(state,sess),user=activeServerUser(state,scope.userId);
    const body=await readJsonBody(req),patientId=body?.patientId,collection=body?.collection,recordId=body?.recordId;
    const unavailable=()=>sendJson(res,404,{ok:false,code:'review_unavailable',error:'Source record unavailable.'});
    if(!user || String(user.username||'').toLowerCase()!==scope.username || typeof patientId!=='string' ||
       !mcmNoteVisibility(state,sess)({patientId}))return unavailable();
    const allowed=new Set(['patients','mcmNotes','visits','formRecords','pdcas','patientConditions','careCycles','calendarEvents','workspaceDrafts']);
    if(!allowed.has(collection) || typeof recordId!=='string' || !/^[A-Za-z0-9_-]{1,160}$/.test(recordId) ||
       !Number.isSafeInteger(body.expectedRev) || body.expectedRev<0)
      return sendJson(res,400,{ok:false,code:'review_invalid',error:'Source record request is invalid.'});
    if(!Number.isSafeInteger(state.rev) || state.rev!==body.expectedRev)
      return sendJson(res,409,{ok:false,code:'review_changed',error:'Records changed; reopen the source inventory.'});
    // Opt-in session-bound inventory version. Legacy callers remain revision-
    // only; newer callers require the echo to detect an older host ignoring it.
    const versioned=body.expectedVersion!==undefined || body.reviewCollection!==undefined;
    if(versioned){
      if(typeof body.expectedVersion!=='string' || !/^[a-f0-9]{64}$/.test(body.expectedVersion) ||
         typeof body.reviewCollection!=='string' || (collection!=='patients' && body.reviewCollection!==collection))
        return sendJson(res,400,{ok:false,code:'review_invalid',error:'Source record request is invalid.'});
      const raw=state.db?.[body.reviewCollection];
      if(raw!==undefined && !Array.isArray(raw))return sendJson(res,503,{ok:false,code:'review_storage_invalid',error:'Source record unavailable.'});
      const visible=scopedDbForSession(state.db||{},state,sess);
      const inventory=clinicalSourceReview(visible,patientId,body.reviewCollection,0,null,state.rev,null,extractRequestToken(req));
      if(!inventory.ok)return sendJson(res,inventory.status,{ok:false,code:inventory.code,error:'Source record unavailable.'});
      if(inventory.reviewVersion!==body.expectedVersion)
        return sendJson(res,409,{ok:false,code:'review_changed',error:'Records changed; reopen the source inventory.'});
    }
    // Duplicate identifiers anywhere in the original collection make the
    // record ambiguous even if the other row is hidden from this principal.
    const result=visibleSourceRecord(state,sess,patientId,collection,recordId);
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:'Source record unavailable.'});
    const {record,recordDigest}=result;
    if((state.sourceReviewAccess!==undefined && !Array.isArray(state.sourceReviewAccess)) ||
       !Array.isArray(state.audit) || state.audit.length>=5000 ||
       (state.db.audit!==undefined && (!Array.isArray(state.db.audit)||state.db.audit.length>=5000)) ||
       (state.sourceReviewAccess||[]).length>=5000)
      return sendJson(res,503,{ok:false,code:'review_audit_unavailable',error:'Access history requires review; no source record was opened.'});
    if(!validSourceFlags(state.sourceReviewFlags,state.sourceReviewAccess||[]))
      return sendJson(res,503,{ok:false,code:'review_flags_invalid',error:'Follow-up history requires review; no source record was opened.'});
    const accessId=crypto.randomUUID();
    state.sourceReviewAccess=[...(state.sourceReviewAccess||[]),{id:accessId,patientId,actorId:scope.userId,collection,recordId,kind:'content',
      recordDigest,sessionDigest:sha256Hex('source-review-session-v1:'+extractRequestToken(req)),at:nowISO()}];
    const flags=projectSourceFlags(state.sourceReviewFlags,{patientId,collection,recordId,recordDigest});
    appendServerAudit(state,scope.userId,'clinical.source_record_opened','clinical-source','scoped','Scoped source record opened; identifiers and clinical text omitted.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rev:state.rev,collection,record,accessId,flags,...(versioned?{reviewVersion:body.expectedVersion}:{})});
  }

  /* Explicit, structured follow-up flags. These record the reviewer's concern
     about one previously opened version, not a clinical diagnosis, verified
     provenance, correction, or completed review. */
  if(route==='care/source-flag' && method==='POST'){
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in required.'});
    const scope=principalScope(state,sess),user=activeServerUser(state,scope.userId),body=await readJsonBody(req);
    const unavailable=()=>sendJson(res,404,{ok:false,code:'review_unavailable',error:'Source review unavailable.'});
    if(!user || String(user.username||'').toLowerCase()!==scope.username || !['mcm','nurse'].includes(scope.roleId))return unavailable();
    if(!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).sort().join(',')!=='accessId,issue,requestId' ||
       typeof body.accessId!=='string' || !/^[a-f0-9-]{36}$/.test(body.accessId))
      return sendJson(res,400,{ok:false,code:'review_flag_invalid',error:'Follow-up request is invalid.'});
    if((state.sourceReviewAccess!==undefined && !Array.isArray(state.sourceReviewAccess)) ||
       !validSourceFlags(state.sourceReviewFlags,state.sourceReviewAccess||[]))
      return sendJson(res,503,{ok:false,code:'review_flags_invalid',error:'Follow-up history requires review.'});
    const accesses=(state.sourceReviewAccess||[]).filter(a=>a && a.id===body.accessId);
    const access=accesses[0],sessionDigest=sha256Hex('source-review-session-v1:'+extractRequestToken(req));
    if(accesses.length!==1 || access.kind!=='content' || access.actorId!==scope.userId || access.sessionDigest!==sessionDigest ||
       !mcmNoteVisibility(state,sess)({patientId:access.patientId}))return unavailable();
    const allowed=new Set(['patients','mcmNotes','visits','formRecords','pdcas','patientConditions','careCycles','calendarEvents','workspaceDrafts']);
    if(!allowed.has(access.collection) || typeof access.recordId!=='string' || !/^[A-Za-z0-9_-]{1,160}$/.test(access.recordId))return unavailable();
    const current=visibleSourceRecord(state,sess,access.patientId,access.collection,access.recordId);
    if(!current.ok)return sendJson(res,current.status,{ok:false,code:current.code,error:'Source review unavailable.'});
    const result=prepareSourceFlag(state.sourceReviewFlags,access,{requestId:body.requestId,actorId:scope.userId,issue:body.issue,recordDigest:current.recordDigest,at:nowISO()});
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:result.code==='review_changed'?'The source changed; reopen it before flagging.':'Follow-up could not be recorded.'});
    if(!result.duplicate){
      if(!Array.isArray(state.audit) || state.audit.length>=5000 ||
         (state.db.audit!==undefined && (!Array.isArray(state.db.audit)||state.db.audit.length>=5000)))
        return sendJson(res,503,{ok:false,code:'review_audit_unavailable',error:'Access history requires review; no flag was recorded.'});
      state.sourceReviewFlags=[...(state.sourceReviewFlags||[]),result.flag];
      appendServerAudit(state,scope.userId,'clinical.source_followup_flagged','clinical-source','scoped','Reviewer raised a structured follow-up flag; patient identifiers and clinical text omitted.');
      await saveCloudState(state);
    }
    return sendJson(res,200,{ok:true,requestId:result.flag.id,duplicate:result.duplicate,issue:result.flag.issue,recordedAt:result.flag.at,matchesCurrent:result.flag.recordDigest===current.recordDigest});
  }

  /* A scoped, reconstructed source manifest, not a public or immutable export.
     Record an access event before returning; do not put patient identifiers
     in the broadly shared generic audit feed. */
  if (route === 'care/cycle-file' && method === 'POST') {
    const sess=await getSession(state,req);
    if(!sess) return sendJson(res,401,{ok:false,error:'Sign in required.'});
    const body=await readJsonBody(req), patientId=String(body.patientId||'');
    const visible=scopedDbForSession(state.db||{},state,sess);
    const patient=(visible.patients||[]).find(p=>p && String(p.id)===patientId);
    if(!CLINICAL_READ_ROLES.has(sess.roleId) || !patient) return sendJson(res,404,{ok:false,error:'Care-cycle file unavailable.'});
    const cycles=(visible.careCycles||[]).filter(c=>c.patientId===patientId).map(c=>({id:c.id,startedAt:c.startedAt||'',dischargedAt:c.dischargedAt||'',status:c.status||''}));
    const names=['visits','support','supportIssues','careReviews','careReviewRevisions','pdcas','careReferrals','careEvidence','documents','requests','encounters','programAdmissions'];
    const groups=cycles.map(c=>({...c,counts:Object.fromEntries(names.map(n=>[n,0]))}));
    const unassigned=Object.fromEntries(names.map(n=>[n,0]));
    for(const name of names) for(const record of (Array.isArray(visible[name])?visible[name]:[])){
      if(!record || record.patientId!==patientId) continue;
      let group=null;
      if(record.cycleId) group=groups.find(c=>c.id===record.cycleId)||null;
      else {
        const day=careRules.programDate(record.evaluatedAt||record.date||record.visitDate||record.completedAt||record.uploadedAt||record.createdAt||record.due);
        const matching=day?groups.filter(c=>careRules.programDate(c.startedAt) && careRules.programDate(c.startedAt)<=day &&
          (!c.dischargedAt || (careRules.programDate(c.dischargedAt) && day<=careRules.programDate(c.dischargedAt)))):[];
        if(matching.length===1) group=matching[0];
      }
      if(group)group.counts[name]++;else unassigned[name]++;
    }
    if(state.cycleFileAccess!==undefined && !Array.isArray(state.cycleFileAccess))
      return sendJson(res,503,{ok:false,error:'Access history is unavailable; the manifest was not opened.'});
    state.cycleFileAccess=state.cycleFileAccess||[];
    // Never truncate access history to make room; require retention review.
    if(state.cycleFileAccess.length>=5000)
      return sendJson(res,503,{ok:false,error:'Access history is full; the manifest was not opened.'});
    state.cycleFileAccess.push({id:crypto.randomUUID(),patientId,actorId:sess.userId,roleId:sess.roleId,at:nowISO()});
    appendServerAudit(state,sess.userId,'care.cycle_file_opened','care-cycle-file','scoped',
      'Scoped care-cycle source manifest opened; identifiers and clinical text are omitted.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rev:state.rev||0,cycles:groups,unassigned,sources:names,auditRetentionLimit:5000});
  }

  /* 6. Shared Online Database State & Field-Level Patch Merge */
  if (route === 'state/receipt/cancel' && method === 'POST') {
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in required.'});
    if(!syncReceiptAccountValid(state,sess))return sendJson(res,403,{ok:false,code:'sync_receipt_scope_denied',error:'The account cannot use this receipt.'});
    const result=cancelSyncWriteReceipt(state.syncWriteReceipts,sess.userId,sess.deviceId,await readJsonBody(req),state.rev||0);
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:'The receipt cannot be cancelled; no change was saved.'});
    if(!result.changed)return sendJson(res,200,{ok:true,duplicate:true,cancelled:result.cancelled,receipt:result.receipt});
    state.syncWriteReceipts=result.ledger;
    state.rev=result.receipt.commitRev;
    state.deltas=state.deltas||[];
    state.deltas.push({rev:state.rev,at:nowISO(),actor:sess.username,patches:[]});
    if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,sess.userId,'sync.receipt_cancelled','sync_receipt','fence',
      'Account-bound batch ID fenced; no retained local work was deleted.');
    // Both an in-flight PUT and this fence use the same primary CAS. Only one
    // may commit against a given root; the loser must re-read before retrying.
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,duplicate:false,cancelled:true,receipt:result.receipt});
  }

  if (route === 'state/receipt' && method === 'POST') {
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in required.'});
    if(!syncReceiptAccountValid(state,sess))return sendJson(res,403,{ok:false,code:'sync_receipt_scope_denied',error:'The account cannot use this receipt.'});
    const result=lookupSyncWriteReceipt(state.syncWriteReceipts,sess.userId,sess.deviceId,await readJsonBody(req),state.rev||0);
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:'The receipt is unavailable.'});
    return sendJson(res,200,{ok:true,receipt:result.receipt});
  }

  if (route === 'state/verify-held' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, {ok:false,error:'Sign in required to review held work.'});
    const body = await readJsonBody(req);
    const patches = body && body.patches;
    if (!Array.isArray(patches) || !patches.length || patches.length > 100 || Buffer.byteLength(JSON.stringify(patches)) > 512 * 1024)
      return sendJson(res, 400, {ok:false,error:'Review requires 1–100 bounded held changes.'});
    // Compare only a narrow collection allowlist against the same currently
    // scoped snapshot used by reads. No record content or existence oracle is
    // returned: missing, out-of-scope, different and unsupported all look alike.
    const allowed = new Set(['patients','visits','patientConditions','support','supportIssues','requests','concerns','encounters','referrals','clinicalRx','omahaPlans']);
    const visible = scopedDbForSession(state.db || {}, state, sess);
    // A scoped projection alone can hide an ID collision in another patient's
    // row. Equality with the first visible row must not imply a unique target.
    // Build each index once without exposing its contents or existence status.
    const indexes=new Map();
    function uniqueById(db,collection,id){
      const source=db?.[collection];
      if(!Array.isArray(source))return null;
      let byId=indexes.get(source);
      if(!byId){
        byId=new Map();
        for(const row of source){
          if(!row || typeof row!=='object' || Array.isArray(row) || row.id==null)continue;
          const key=String(row.id),previous=byId.get(key);
          byId.set(key,previous===undefined?row:null);
        }
        indexes.set(source,byId);
      }
      const row=byId.get(id);
      return row && row.id===id ? row : null;
    }
    const results = patches.map((p) => {
      if (!p || typeof p!=='object' || Array.isArray(p) || !allowed.has(p.c) || typeof p.id !== 'string' || !p.id || p.del || !p.set || typeof p.set !== 'object' || Array.isArray(p.set)) return 'needs_review';
      const keys = Object.keys(p.set);
      // A top-level null can mean field deletion on an update, but a null
      // value on creation. Equality cannot establish which operation happened,
      // so retain the entire held item for manual review in either case.
      if (!keys.length || keys.some(k=>FORBIDDEN_KEYS.has(k) || p.set[k] === null)) return 'needs_review';
      const original=uniqueById(state.db,p.c,p.id),current=uniqueById(visible,p.c,p.id);
      if (!original || !current) return 'needs_review';
      const matches = keys.every(k => Object.hasOwn(current,k) && JSON.stringify(current[k]) === JSON.stringify(p.set[k]));
      return matches ? 'matches_shared' : 'needs_review';
    });
    return sendJson(res, 200, {ok:true,rev:state.rev || 0,results});
  }

  if (route === 'state/collection' && method === 'GET') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, { ok: false, error: 'Sign in required to read the online database.' });
    const name = String(urlObj.searchParams.get('name') || '');
    const scopedDb = scopedDbForSession(state.db || {}, state, sess);
    const source = Array.isArray(scopedDb[name]) ? scopedDb[name] : null;
    if (!SAFE_COLLECTION.test(name) || !source) return sendJson(res, 404, { ok: false, error: 'The requested online collection does not exist.' });
    const offset = Number(urlObj.searchParams.get('offset') || '0');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > source.length) return sendJson(res, 400, { ok: false, error: 'The collection-page offset is invalid.' });
    const rawLimit = Number(urlObj.searchParams.get('limit') || '0');
    const maxRecords = Number.isSafeInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 10000) : Infinity;
    const records = [];
    let bytes = 0;
    let nextOffset = offset;
    while (nextOffset < source.length && records.length < maxRecords) {
      let record = source[nextOffset];
      if (name === 'users') record = sanitizeDbForClient({ users: [record] }).users[0];
      const size = Buffer.byteLength(JSON.stringify(record));
      if (size > 3 * 1024 * 1024) return sendJson(res, 500, { ok: false, error: `Record ${record && record.id} is too large for a paged online response.` });
      if (records.length && bytes + size > STATE_PAGE_MAX_BYTES) break;
      records.push(record);
      bytes += size;
      nextOffset++;
      if (bytes >= STATE_PAGE_MAX_BYTES) break;
    }
    return sendJson(res, 200, {
      ok: true, name, offset, nextOffset, done: nextOffset >= source.length,
      total: source.length, records, bytes, rev: state.rev || 0, saved: state.saved,
      ...(urlObj.searchParams.get('projectionVersion') === '1'
        ? {projectionVersion: sha256Hex(JSON.stringify({rev:state.rev || 0,saved:state.saved,db:scopedDb}))} : {}),
    });
  }

  if (route === 'state' && method === 'GET') {
    let sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, { ok: false, error: 'Sign in required to read the online database.' });
    const since = Number(urlObj.searchParams.get('since') || '0');
    if (!Number.isSafeInteger(since) || since < 0)
      return sendJson(res,400,{ok:false,code:'invalid_revision',error:'The requested revision is invalid.'});
    // A client ahead of the current primary may reflect rollback or another
    // installation. Never call that unchanged or overwrite its pending work.
    if (since > (state.rev || 0))
      return sendJson(res,409,{ok:false,code:'revision_ahead',error:'The shared revision is behind this device. Keep its work and contact an authorized administrator before syncing.'});
    if (since > 0 && since < (state.rev || 0) && state._headOnly) {
      state = (await loadCloudState({ readOnly: true })).state;
      sess = await getSession(state, req);
      if (!sess) return sendJson(res, 401, { ok:false, error:'Session changed while loading the online database. Sign in again.' });
      if (since > (state.rev || 0))
        return sendJson(res,409,{ok:false,code:'revision_ahead',error:'The shared revision is behind this device. Keep its work and contact an authorized administrator before syncing.'});
    }
    if (since > 0 && since === (state.rev || 0)) {
      return sendJson(res, 200, {
        ok: true,
        unchanged: true,
        rev: state.rev || 0,
        saved: state.saved,
      });
    }
    if (since > 0 && since < (state.rev || 0)) {
      if (state._headOnly && state._headDeltasTruncated) {
        const currentDeltas = (state.deltas || []).filter((d) => d.rev > since).sort((a, b) => a.rev - b.rev);
        if (!(currentDeltas.length > 0 && currentDeltas[0].rev <= since + 1)) {
          state = (await loadCloudState({ readOnly: true })).state;
      sess = await getSession(state, req);
      if (!sess) return sendJson(res, 401, { ok:false, error:'Session changed while loading the online database. Sign in again.' });
        }
      }
      const deltas = (state.deltas || []).filter((d) => d.rev > since).sort((a, b) => a.rev - b.rev);
      if (deltas.length > 0 && deltas[0].rev <= since + 1) {
        return sendJson(res, 200, {
          ok: true,
          rev: state.rev,
          saved: state.saved,
          patches: scopedPatchesForSession(deltas.flatMap((d) => d.patches || []), state, sess, true),
        });
      }
      if (urlObj.searchParams.get('deltaOnly') === '1') {
        return sendJson(res, 200, {
          ok: true,
          deltaMiss: true,
          rev: state.rev || 0,
          saved: state.saved,
        });
      }
      if (state._headOnly) {
        state = (await loadCloudState({ readOnly: true })).state;
      sess = await getSession(state, req);
      if (!sess) return sendJson(res, 401, { ok:false, error:'Session changed while loading the online database. Sign in again.' });
      }
    }
    if (urlObj.searchParams.get('fast') === '1') {
      const targetRev = Number(urlObj.searchParams.get('targetRev') || '0');
      if (targetRev && state.rebuildRevision && targetRev < state.rebuildRevision) return sendJson(res, 409, { ok:false, code:'rebuild_refresh_required', error:'The requested snapshot predates the hierarchy rebuild.' });
      const partParam = urlObj.searchParams.get('part');
      const pack = getClientFastPack(state, targetRev, sess);
      if (partParam !== null) {
        const partIdx = Number(partParam);
        if (!Number.isSafeInteger(partIdx) || partIdx < 0 || partIdx >= pack.parts.length) {
          return sendJson(res, 400, { ok: false, error: 'Invalid fast-pack part index.' });
        }
        return sendJson(res, 200, {
          ok: true,
          fastPack: true,
          rev: pack.rev,
          saved: pack.saved,
          packVersion: pack.packVersion,
          part: partIdx,
          totalParts: pack.parts.length,
          data: pack.parts[partIdx],
        });
      }
      return sendJson(res, 200, {
        ok: true,
        fastPack: true,
        rev: pack.rev,
        saved: pack.saved,
        packVersion: pack.packVersion,
        totalParts: pack.parts.length,
        part0: pack.parts[0],
      });
    }
    const scopedDb = scopedDbForSession(state.db || {}, state, sess);
    const split = splitLargeStateCollections(scopedDb);
    return sendJson(res, 200, {
      ok: true,
      rev: state.rev || 0,
      saved: state.saved,
      db: split.db,
      // This token describes only already-authorized content. It is not an
      // independent integrity proof and can be guessable or linkable.
      ...(split.pagedCollections.length ? {
        pagedCollections: split.pagedCollections, pageMaxBytes: STATE_PAGE_MAX_BYTES,
        projectionVersion: sha256Hex(JSON.stringify({rev:state.rev || 0,saved:state.saved,db:scopedDb})),
      } : {}),
    });
  }

  /* Deliberately confined to the isolated synthetic trial namespace and
     disabled by default. This is not the application's generic outbox and
     must never be used for clinical or real personal data. */
  if(route==='sync-trial/operation' && method==='POST'){
    if(!TRIAL_MODE || process.env.CARELINK_SYNC_RECEIPT_TRIAL!=='experimental-v1')
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in required.'});
    const actor=String(sess.userId||''),user=activeServerUser(state,actor);
    if(!user || String(user.username||'').toLowerCase()!==sess.username)
      return sendJson(res,403,{ok:false,code:'scope_denied',error:'The trial account is not active.'});
    const body=await readJsonBody(req);
    const nextRev=Number.isSafeInteger(state.rev) && state.rev>=0 ? state.rev+1 : NaN;
    const result=runTrialReceipt(state.syncReceiptTrial,actor,body,nextRev);
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:'The trial operation was not accepted.'});
    if(result.duplicate)return sendJson(res,200,{ok:true,duplicate:true,receipt:result.receipt});
    state.syncReceiptTrial=result.ledger;
    state.rev=nextRev;state.deltas=state.deltas||[];
    state.deltas.push({rev:state.rev,at:nowISO(),actor:sess.username,patches:[]});
    if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,actor,'sync_trial.operation','sync_trial','trial','Synthetic receipt trial; no clinical content.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,duplicate:false,receipt:result.receipt});
  }

  /* Isolated synthetic multi-operation receipt experiments; unavailable in
     the production namespace and not called by the application. The device
     variant has a separate ledger so old trial evidence is never rewritten. */
  if((route==='sync-trial/batch' || route==='sync-trial/device-batch') && method==='POST'){
    if(!TRIAL_MODE || process.env.CARELINK_SYNC_RECEIPT_TRIAL!=='experimental-v1')
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in required.'});
    const actor=String(sess.userId||''),user=activeServerUser(state,actor);
    if(!user || String(user.username||'').toLowerCase()!==sess.username)
      return sendJson(res,403,{ok:false,code:'scope_denied',error:'The trial account is not active.'});
    const body=await readJsonBody(req);
    const nextRev=Number.isSafeInteger(state.rev) && state.rev>=0 ? state.rev+1 : NaN;
    const deviceBound=route==='sync-trial/device-batch';
    const result=deviceBound
      ? runDeviceTrialBatch(state.syncDeviceBatchTrial,actor,sess.deviceId,body,nextRev)
      : runTrialBatch(state.syncBatchTrial,actor,body,nextRev);
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:'The trial batch was not accepted.'});
    if(!result.changed)return sendJson(res,200,{ok:true,duplicate:true,receipts:result.receipts});
    if(deviceBound)state.syncDeviceBatchTrial=result.ledger;else state.syncBatchTrial=result.ledger;
    state.rev=nextRev;state.deltas=state.deltas||[];
    state.deltas.push({rev:state.rev,at:nowISO(),actor:sess.username,patches:[]});
    if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,actor,deviceBound?'sync_trial.device_batch':'sync_trial.batch','sync_trial','trial','Synthetic batch receipt trial; no clinical content.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,duplicate:false,receipts:result.receipts});
  }

  /* The hosted referral path uses existing activated accounts and facilities.
     Preview deployments must not address the shared production ledger. An
     explicit disabled-v1 setting remains available for operational rollback.
     Report commands remain trial-only. */
  const trialWorkspaceFlows=TRIAL_MODE&&process.env.CARELINK_WORKSPACE_FLOWS_TRIAL==='experimental-v1';
  const hostedReferrals=!TRIAL_MODE&&process.env.VERCEL_ENV==='production'&&
    process.env.CARELINK_HOSTED_REFERRALS!=='disabled-v1'&&state.setup&&isGloballyActivated(state);
  const workspaceFlowsEnabled=trialWorkspaceFlows||hostedReferrals;
  const teamFlowsEnabled=trialWorkspaceFlows||(!TRIAL_MODE&&process.env.VERCEL_ENV==='production'&&process.env.CARELINK_SHARED_WORKFLOWS!=='disabled-v1'&&state.setup&&isGloballyActivated(state));
  const teamWorkflowCommands=new Set(['report.save','report.publish','welfare.record','supply.order','supply.record']);
  const teamReceiptCommands=new Set([...teamWorkflowCommands,'team.cancelled']);
  const referralWorkflowCommands=new Set(['desk.permit','desk.authorize','desk.revoke','referral.submit','referral.approve','referral.feedback','referral.legacy_link','referral.legacy_unlink']);
  const referralReceiptCommands=new Set([...referralWorkflowCommands,'referral.cancelled']);

  // Discover only this account's recent committed team IDs; never return the
  // payload, digest or other accounts' receipts. Unsent actions are absent.
  if(route==='workspace-flows/team-recent' && method==='GET'){
    if(!teamFlowsEnabled)return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    const result=workspaceFlowRecentReceipts(state.workspaceFlowLedger,principalScope(state,sess),state.db||{},{allowedCommands:teamReceiptCommands});
    return sendJson(res,result.ok?200:result.status,result.ok?result:{ok:false,code:result.code,error:result.msg});
  }

  // GET checks a separately saved ID. POST additionally compares the exact
  // in-page command and payload on the server, without exposing the digest.
  // An absent receipt does not establish that an in-flight request failed.
  if(route==='workspace-flows/team-receipt' && (method==='GET'||method==='POST')){
    if(!teamFlowsEnabled)return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    let requestId=urlObj.searchParams.get('requestId'),match=null;
    if(method==='POST'){
      const body=await readJsonBody(req);
      if(!body || typeof body.command!=='string' || !teamWorkflowCommands.has(body.command) || !body.payload || typeof body.payload!=='object' || Array.isArray(body.payload))
        return sendJson(res,400,{ok:false,code:'receipt_match_invalid',error:'A valid command and payload are required.'});
      requestId=body.requestId;
      match={command:body.command,digest:sha256Hex(JSON.stringify(safeObject(body.payload)))};
    }
    const result=workspaceFlowReceipt(state.workspaceFlowLedger,principalScope(state,sess),state.db||{},requestId,{allowedCommands:teamReceiptCommands,match});
    return sendJson(res,result.ok?200:result.status,result.ok?result:{ok:false,code:result.code,error:result.msg});
  }

  /* The caller can check only their own request; no payload, patient details
     or receipt digest is returned. */
  if(route==='workspace-flows/receipt' && method==='GET'){
    if(!workspaceFlowsEnabled)
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    const result=workspaceFlowReceipt(state.workspaceFlowLedger,principalScope(state,sess),state.db||{},urlObj.searchParams.get('requestId'),hostedReferrals?{allowedCommands:referralReceiptCommands}:{});
    return sendJson(res,result.ok?200:result.status,result.ok?result:{ok:false,code:result.code,error:result.msg});
  }

  /* Reserve a pending request ID as cancelled using the same root CAS as
     command commits. A concurrent commit wins or conflicts; it is never undone. */
  if((route==='workspace-flows/cancel'||route==='workspace-flows/team-cancel') && method==='POST'){
    const isTeam=route==='workspace-flows/team-cancel';
    if(!(isTeam?teamFlowsEnabled:workspaceFlowsEnabled))
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    const scope=principalScope(state,sess),body=await readJsonBody(req),requestId=String(body.requestId||'');
    let match=null;
    if(isTeam&&(body.command!==undefined||body.payload!==undefined)){
      if(typeof body.command!=='string'||!teamWorkflowCommands.has(body.command)||!body.payload||typeof body.payload!=='object'||Array.isArray(body.payload))
        return sendJson(res,400,{ok:false,code:'receipt_match_invalid',error:'A valid command and payload are required.'});
      match={command:body.command,digest:sha256Hex(JSON.stringify(safeObject(body.payload)))};
    }
    const result=cancelWorkspaceFlow(state.workspaceFlowLedger,scope,state.db||{},requestId,nowISO(),isTeam?{allowedCommands:teamWorkflowCommands,cancelCommand:'team.cancelled',match}:hostedReferrals?{allowedCommands:referralWorkflowCommands}:{});
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:result.msg});
    if(result.changed){
      if(!Array.isArray(state.audit)||state.audit.length>=5000||
         (state.db.audit!==undefined&&(!Array.isArray(state.db.audit)||state.db.audit.length>=5000)))
        return sendJson(res,503,{ok:false,code:'workflow_audit_capacity',error:'Audit retention requires review; no changes were saved.'});
      const currentRev=state.rev===undefined?0:state.rev;
      if(!Number.isSafeInteger(currentRev)||currentRev<0||currentRev>=Number.MAX_SAFE_INTEGER)
        return sendJson(res,503,{ok:false,code:'workflow_revision_invalid',error:'Workflow storage requires review; no changes were saved.'});
      state.workspaceFlowLedger=result.ledger;state.rev=currentRev+1;state.deltas=state.deltas||[];
      state.deltas.push({rev:state.rev,at:nowISO(),actor:scope.username,patches:[]});if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
      appendServerAudit(state,scope.userId,'workspace_flow.cancel','workspace_flow','request','Pending request cancelled.');
      await saveCloudState(state);
    }
    return sendJson(res,200,{ok:true,requestId,outcome:result.outcome,command:result.command});
  }

  /* Paged, server-scoped lookup for synthetic pharmacy examples. */
  if(route==='workspace-flows/team-patients' && method==='GET'){
    if(!teamFlowsEnabled)return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    const scope=principalScope(state,sess),rawOffset=urlObj.searchParams.get('offset')||'0';
    const result=searchSupplyPatients(scope,state.db||{},urlObj.searchParams.get('q'),/^\d+$/.test(rawOffset)?Number(rawOffset):NaN,{visiblePatient:unambiguousPatientScope(state,scope)});
    return sendJson(res,result.ok?200:result.status,result.ok?result:{ok:false,code:result.code,error:result.msg});
  }

  if(route==='workspace-flows/team-people' && method==='GET'){
    if(!teamFlowsEnabled)return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    const scope=principalScope(state,sess),rawOffset=urlObj.searchParams.get('offset')||'0';
    const result=searchWorkflowPeople(scope,state.db||{},urlObj.searchParams.get('q'),/^\d+$/.test(rawOffset)?Number(rawOffset):NaN,urlObj.searchParams.get('purpose'));
    return sendJson(res,result.ok?200:result.status,result.ok?result:{ok:false,code:result.code,error:result.msg});
  }

  /* Authenticated, scoped paged patient lookup for referral forms. */
  if(route==='workspace-flows/patients' && method==='GET'){
    if(!workspaceFlowsEnabled)
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    const rawOffset=urlObj.searchParams.get('offset')||'0';
    const offset=/^\d+$/.test(rawOffset)?Number(rawOffset):NaN;
    const result=searchWorkspacePatients(state.workspaceFlowLedger,principalScope(state,sess),state.db||{},urlObj.searchParams.get('q'),offset);
    return sendJson(res,result.ok?200:result.status,result.ok?result:{ok:false,code:result.code,error:result.msg});
  }

  /* Server-owned workflow ledger. The hosted switch exposes only referral and
     desk commands; report workflows stay unavailable on the hosted path. */
  if((route==='workspace-flows'||route==='workspace-flows/team') && (method==='GET'||method==='POST')){
    if(!(route==='workspace-flows/team'?teamFlowsEnabled:workspaceFlowsEnabled))
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    const scope=principalScope(state,sess);
    if(method==='GET'){
      const result=readWorkspaceFlows(state.workspaceFlowLedger,scope,state.db||{},{visiblePatient:unambiguousPatientScope(state,scope)});
      if(result.ok){
        if(route==='workspace-flows/team')return sendJson(res,200,{ok:true,reports:result.reports,welfare:result.welfare,supply:result.supply});
        if(hostedReferrals)result.reports=[];
        delete result.welfare;delete result.supply;
      }
      return sendJson(res,result.ok?200:result.status,result.ok?result:{ok:false,code:result.code,error:result.msg});
    }
    const body=await readJsonBody(req),payload=safeObject(body.payload),command=clipString(body.command||'',80),requestId=String(body.requestId||'');
    if(route==='workspace-flows/team'&&!teamWorkflowCommands.has(command))
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    if(route==='workspace-flows'&&hostedReferrals&&!['desk.permit','desk.authorize','desk.revoke','referral.submit','referral.approve','referral.feedback','referral.legacy_link','referral.legacy_unlink'].includes(command))
      return sendJson(res,404,{ok:false,code:'not_found',error:'Not found.'});
    const result=workspaceFlowCommand(state.workspaceFlowLedger,scope,state.db||{},command,payload,{
      requestId,digest:sha256Hex(JSON.stringify(payload)),now:nowISO(),id:prefix=>prefix+'-'+crypto.randomUUID(),
      visiblePatient:unambiguousPatientScope(state,scope)
    });
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:result.msg});
    if(result.duplicate)return sendJson(res,200,{ok:true,requestId,duplicate:true,refreshRequired:true});
    if(!Array.isArray(state.audit) || state.audit.length>=5000 ||
       (state.db.audit!==undefined && (!Array.isArray(state.db.audit) || state.db.audit.length>=5000)))
      return sendJson(res,503,{ok:false,code:'workflow_audit_capacity',error:'Audit retention requires review; no changes were saved.'});
    const currentRev=state.rev===undefined?0:state.rev;
    if(!Number.isSafeInteger(currentRev) || currentRev<0 || currentRev>=Number.MAX_SAFE_INTEGER)
      return sendJson(res,503,{ok:false,code:'workflow_revision_invalid',error:'Workflow storage requires review; no changes were saved.'});
    state.workspaceFlowLedger=result.ledger;state.rev=currentRev+1;state.deltas=state.deltas||[];
    state.deltas.push({rev:state.rev,at:nowISO(),actor:scope.username,patches:[]});if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,scope.userId,'workspace_flow.'+command,'workspace_flow',result.id,'Workflow action recorded.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,requestId,duplicate:false,id:result.id,rev:state.rev});
  }

  /* The equipment-loan ledger is server-owned and not part of generic sync or
     the library. The explicit custodian appointment starts empty. */
  if(route==='equipment-loans' && (method==='GET'||method==='POST')){
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to use equipment loans.'});
    // This application is used for synthetic development. Retain an explicit
    // off switch for an installation that needs to pause the separate ledger;
    // disabling it does not delete its existing records.
    if(process.env.CARELINK_EQUIPMENT_LOANS_MODE==='off')return sendJson(res,503,{ok:false,code:'equipment_loans_not_ready',error:'Office equipment examples are paused on this installation.'});
    const scope=principalScope(state,sess);
    if(method==='GET'){
      const result=readEquipmentLoans(state.equipmentLoanLedger,scope);
      return sendJson(res,result.ok?200:result.status,result.ok?result:{ok:false,code:result.code,error:result.msg});
    }
    const body=await readJsonBody(req),command=clipString(body.command||'',80),payload=safeObject(body.payload),requestId=String(body.requestId||'');
    const now=nowISO();
    const result=equipmentLoanCommand(state.equipmentLoanLedger,scope,command,payload,{
      requestId,digest:sha256Hex(JSON.stringify(payload)),now,today:careRules.programDate(now),id:prefix=>prefix+'-'+crypto.randomUUID(),
      existingInventoryItem:id=>(state.db.inventoryItems||[]).some(item=>item && String(item.id)===id),
      activeStaff:(id,county)=>{
        const user=activeServerUser(state,id);
        if(!user || user.unconfirmed===true || user.countyId!==county)return false;
        const cred=state.creds && state.creds[String(user.username||'').toLowerCase()];
        return Boolean(cred && String(cred.id)===id && cred.active!==false && !cred.revokedAt && String(cred.countyId||'')===county && isEquipmentStaff({userId:id,roleId:cred.roleId,countyId:cred.countyId}));
      }
    });
    if(!result.ok)return sendJson(res,result.status||400,{ok:false,code:result.code,error:result.msg});
    if(result.duplicate)return sendJson(res,200,{ok:true,requestId,duplicate:true,refreshRequired:true});
    // The legacy audit append truncates history at capacity. Preserve the
    // existing entries and refuse a new pilot command instead of discarding
    // history to manufacture room; duplicate acknowledgements remain readable.
    if(!Array.isArray(state.audit) || state.audit.length>=5000 ||
       (state.db.audit!==undefined && (!Array.isArray(state.db.audit) || state.db.audit.length>=5000)))
      return sendJson(res,503,{ok:false,code:'equipment_audit_capacity',error:'Equipment action paused because audit history needs a retention service; no changes were saved.'});
    const currentRev=state.rev===undefined?0:state.rev;
    if(!Number.isSafeInteger(currentRev) || currentRev<0 || currentRev>=Number.MAX_SAFE_INTEGER)
      return sendJson(res,503,{ok:false,code:'equipment_revision_invalid',error:'Equipment storage requires review; no changes were saved.'});
    state.equipmentLoanLedger=result.ledger;
    state.rev=currentRev+1;state.deltas=state.deltas||[];
    state.deltas.push({rev:state.rev,at:nowISO(),actor:scope.username,patches:[]});
    if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,scope.userId,'equipment_loan.'+command,'equipment_loan',String(result.record.id||'office-equipment'),'Office equipment loan action; details remain in the separate ledger.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,requestId,duplicate:false,record:result.record,rev:state.rev,saved:state.saved});
  }

  /* Isolated development command: the legacy browser SOAP editor stays paused.
     Notes and receipts are committed in the same CAS-backed cloud snapshot. */
  if((route==='care/soap' || route==='care/soap/correct') && method==='POST'){
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    if(process.env.CARELINK_SOAP_MODE!=='experimental-v1')return sendJson(res,503,{ok:false,code:'soap_not_ready',error:'SOAP entry is not available.'});
    const scope=principalScope(state,sess), user=activeServerUser(state,scope.userId);
    if(!user || String(user.username||'').toLowerCase()!==scope.username)
      return sendJson(res,403,{ok:false,code:'soap_scope_denied',error:'Clinical authority is required.'});
    const body=await readJsonBody(req),input=body?.payload,requestId=body?.requestId;
    const currentRev=Number(state.rev);
    if(!Number.isSafeInteger(currentRev) || currentRev<0 || currentRev>=Number.MAX_SAFE_INTEGER)
      return sendJson(res,503,{ok:false,code:'soap_storage_invalid',error:'SOAP storage requires recovery.'});
    let digest;
    const correction=route==='care/soap/correct';
    try{digest=correction?soapCorrectionDigest(input):sha256Hex(JSON.stringify(input));}catch{return sendJson(res,400,{ok:false,code:'soap_fields_invalid',error:'The SOAP fields are invalid.'});}
    const visible=mcmNoteVisibility(state,sess),now=nowISO();
    const execute=correction?correctSoapNote:createSoapNote;
    const result=execute(state.db?.mcmNotes,state.soapCommandReceipts,scope.userId,input,{
      requestId,digest,now,newId:()=>`soap-${crypto.randomUUID()}`,canAccess:patientId=>visible({patientId})
    });
    if(!result.ok)return sendJson(res,result.status,{ok:false,code:result.code,error:'The SOAP action was not accepted; no success is claimed.'});
    if(result.duplicate)return sendJson(res,200,{ok:true,duplicate:true,refreshRequired:true,rev:state.rev,saved:state.saved});
    // appendServerAudit's legacy ring truncates old entries at 5,000. Never
    // drop history to accommodate this experimental clinical command.
    if(!Array.isArray(state.audit) || state.audit.length>=5000 ||
       (state.db.audit!==undefined && (!Array.isArray(state.db.audit) || state.db.audit.length>=5000)))
      return sendJson(res,503,{ok:false,code:'soap_audit_capacity',error:'SOAP action paused because audit history needs a retention service; no changes were saved.'});
    state.db.mcmNotes=[...(state.db.mcmNotes||[]),result.note];
    state.soapCommandReceipts=[...(state.soapCommandReceipts||[]),result.receipt];
    state.rev=currentRev+1;state.deltas=state.deltas||[];
    state.deltas.push({rev:state.rev,at:now,actor:scope.username,patches:[{c:'mcmNotes',id:result.note.id,set:result.note}]});
    if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,scope.userId,correction?'clinical.soap_corrected':'clinical.soap_created','mcmNotes',result.note.id,'Authenticated SOAP command; clinical content omitted.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,duplicate:false,record:result.note,rev:state.rev,saved:state.saved});
  }

  if(route==='devotions/command'&&method==='POST'){
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in online to continue.'});
    const body=await readJsonBody(req),command=clipString(body.command||'',80),payload=safeObject(body.payload);
    const requestId=clipString(body.requestId||'',100),scope=principalScope(state,sess),user={...scope,id:scope.userId};
    if(!/^[A-Za-z0-9_-]{12,100}$/.test(requestId))return sendJson(res,400,{ok:false,code:'request_id_required',error:'A unique request identifier is required.'});
    if(!validDevotionStorage(state.db))return sendJson(res,503,{ok:false,code:'devotion_storage_invalid',error:'Staff workflow storage needs authorized review; no changes were saved.'});
    const digest=sha256Hex(JSON.stringify(payload)),receipt=(state.db.devotionCommandReceipts||[]).find(r=>r.id===requestId);
    if(receipt){
      if(receipt.actor!==scope.userId||receipt.command!==command||receipt.digest!==digest)return sendJson(res,409,{ok:false,code:'request_id_conflict',error:'This command identifier has already been used.'});
      if(!devotionRules.inCounty(user,receipt.countyId))return sendJson(res,403,{ok:false,code:'devotion_scope_denied',error:'This county is no longer in your scope.'});
      return sendJson(res,200,{ok:true,duplicate:true,refreshRequired:true,rev:state.rev,saved:state.saved,patches:[]});
    }
    const result=devotionRules.run(state.db,user,command,payload,{now:nowISO(),id:prefix=>prefix+'-'+crypto.randomUUID(),randomInt:upper=>crypto.randomInt(upper)});
    if(!result.ok)return sendJson(res,result.status||400,{ok:false,code:result.code,error:result.msg});
    if(!Number.isSafeInteger(state.rev) || state.rev<0 || state.rev>=Number.MAX_SAFE_INTEGER ||
       !Array.isArray(state.audit) || state.audit.length>=5000 ||
       (state.db.audit!==undefined && (!Array.isArray(state.db.audit) || state.db.audit.length>=5000)))
      return sendJson(res,503,{ok:false,code:'devotion_audit_or_revision_unavailable',error:'Staff workflow is paused for authorized storage review; no changes were saved.'});
    // Stage and validate before touching the persisted collections. A generated
    // ID must not overwrite another row with a different natural key.
    const staged={...state.db};
    for(const name of devotionRules.OWNED)staged[name]=[...(state.db[name]||[])];
    for(const patch of result.patches){
      const existing=staged[patch.c]?.find(row=>row.id===patch.id);
      if(existing && (existing.countyId!==patch.set.countyId ||
        (patch.c==='devotionRosters' && existing.year!==patch.set.year) ||
        (patch.c==='devotionMeetings' && existing.date!==patch.set.date) ||
        (patch.c==='mondaySittingMinutes' && existing.week!==patch.set.week)))
        return sendJson(res,503,{ok:false,code:'devotion_storage_invalid',error:'Staff workflow storage needs authorized review; no changes were saved.'});
    }
    devotionRules.apply(staged,result.patches);
    staged.devotionCommandReceipts.push({id:requestId,actor:scope.userId,command,digest,countyId:result.rec.countyId,at:nowISO()});
    if(!validDevotionStorage(staged))return sendJson(res,503,{ok:false,code:'devotion_storage_invalid',error:'Staff workflow storage needs authorized review; no changes were saved.'});
    for(const name of devotionRules.OWNED)state.db[name]=staged[name];
    state.rev+=1;state.deltas=state.deltas||[];
    state.deltas.push({rev:state.rev,at:nowISO(),actor:scope.username,patches:result.patches});
    if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,scope.userId,result.event,'devotion',result.rec.id,'Staff devotion action; notes excluded from audit.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rec:result.rec,rev:state.rev,saved:state.saved,patches:scopedPatchesForSession(result.patches,state,sess)});
  }

  /* Every enrollment / cycle / PDCA decision is validated against the current
     primary record and atomically committed. Client role, `before`, author,
     workflow status, timestamps and claimed approval are NEVER trusted. */
  if (route === 'care/command' && method === 'POST') {
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required',error:'Sign in required.'});
    const body=await readJsonBody(req), command=clipString(body.command||'',80);
    const payload=safeObject(body.payload), scope=principalScope(state,sess);
    const account=uniqueScopeAccount(state,scope),overrides=account?.permOverrides,denied=overrides?.deny;
    // At minimum, a wildcard clinical/global denial and an ambiguous account
    // must prevent both new clinical actions and old receipt confirmation.
    // Individual command capability mapping remains a separate policy gap.
    if(!account || !validClinicalOverrides(overrides) ||
       (denied && denied.some(p=>p==='*' || p==='clinical.*')))
      return sendJson(res,403,{ok:false,code:'clinical_authority_denied',error:'Clinical action unavailable for this account.'});
    const visiblePatient=unambiguousPatientScope(state,scope);
    const requestId=clipString(body.requestId||'',100);
    if(!/^[A-Za-z0-9_-]{12,100}$/.test(requestId))return sendJson(res,400,{ok:false,code:'request_id_required',error:'Reopen this form to obtain a command request identifier.'});
    if(!validClinicalReceipts(state.db))return sendJson(res,503,{ok:false,code:'clinical_receipts_invalid',error:'Clinical receipts require authorized storage review. No action was saved.'});
    const receipt=(state.db.careCommandReceipts||[]).find(r=>r.id===requestId);
    if(receipt){
      if(receipt.actor!==scope.userId || receipt.command!==command || receipt.payloadDigest!==sha256Hex(JSON.stringify(payload)))return sendJson(res,409,{ok:false,code:'request_id_conflict',error:'This command identifier has already been used.'});
      const internationalCommand=['international_review','dossier_comment','dossier_reply'].includes(command) && scope.roleId==='intl.medical';
      const dossier=internationalCommand&&(state.db.intlPdcaDossiers||[]).find(d=>d.id===payload.id);
      if(!(internationalCommand?authorizedDossier(dossier,state.db):visiblePatient(receipt.patientId)))
        return sendJson(res,403,{ok:false,code:'clinical_scope_denied',error:'The saved command is no longer in this account’s clinical scope.'});
      // A receipt acknowledges the operation, not a snapshot. The client must
      // read from its previous revision to reconcile a lost response safely.
      return sendJson(res,200,{ok:true,duplicate:true,refreshRequired:true,rev:state.rev,saved:state.saved,patches:[]});
    }
    const result=careWorkflow.run(state.db,{...scope,id:scope.userId},command,payload,{
      visible:p=>Boolean(p && visiblePatient(p.id)), now:nowISO(),id:prefix=>prefix+'-'+crypto.randomUUID(),randomInt:upper=>crypto.randomInt(upper)
    });
    if(!result.ok)return sendJson(res,result.status||400,{ok:false,code:result.code,error:result.msg});
    // The legacy audit ring truncates at 5,000. Do not apply a new clinical
    // decision if appending it would discard retained history. Exact scoped
    // receipt retries above remain available without creating another entry.
    if(!Number.isSafeInteger(state.rev) || state.rev<0 || state.rev>=Number.MAX_SAFE_INTEGER ||
       !Array.isArray(state.audit) || state.audit.length>=5000 ||
       (state.db.audit!==undefined && (!Array.isArray(state.db.audit) || state.db.audit.length>=5000)))
      return sendJson(res,503,{ok:false,code:'clinical_audit_or_revision_unavailable',error:'Clinical decisions are paused for authorized storage review; no changes were saved.'});
    careWorkflow.apply(state.db,result.patches);
    (state.db.careCommandReceipts=state.db.careCommandReceipts||[]).push({id:requestId,actor:scope.userId,command,
      patientId:result.rec.patientId||result.rec.id,payloadDigest:sha256Hex(JSON.stringify(payload)),at:nowISO()});
    state.rev=(state.rev||0)+1;
    state.deltas=state.deltas||[];state.deltas.push({rev:state.rev,at:nowISO(),actor:scope.username,patches:result.patches});
    if(state.deltas.length>60)state.deltas.splice(0,state.deltas.length-60);
    appendServerAudit(state,scope.userId,result.event,'clinical_workflow',payload.patientId||payload.id,
      'Server-validated clinical decision; clinical content retained only in scoped record revisions.');
    await saveCloudState(state);
    return sendJson(res,200,{ok:true,rec:result.rec,rev:state.rev,saved:state.saved,
      patches:scopedPatchesForSession(result.patches,state,sess)});
  }

  // Read-only actor-bound generic receipt lookup. A receipt is not evidence
  // that a whole held outbox was applied; never clear or replay it here.
  if (route === 'state/receipt' && method === 'GET') {
    const sess=await getSession(state,req);
    if(!sess)return sendJson(res,401,{ok:false,code:'sign_in_required'});
    const requested=String(urlObj.searchParams.get('opId')||'');
    if(!STATE_WRITE_ID.test(requested))return sendJson(res,400,{ok:false,code:'request_id_invalid'});
    const scope=principalScope(state,sess);
    if(!uniqueScopeAccount(state,scope))return sendJson(res,403,{ok:false,code:'state_write_receipt_scope_denied'});
    if(!validStateWriteReceipts(state.db,state.rev))return sendJson(res,503,{ok:false,code:'state_write_receipts_invalid'});
    const receipt=(state.db.stateWriteReceipts||[]).find(r=>r.id===requested && r.actor===scope.userId);
    if(!receipt)return sendJson(res,200,{ok:true,known:false});
    if(!Array.isArray(receipt.results))return sendJson(res,200,{ok:true,known:true,reviewRequired:true});
    const outcome=stateWriteReceiptResponse(receipt,receipt.results.length);
    return sendJson(res,200,{ok:true,known:true,reviewRequired:true,rev:receipt.commitRev,
      results:outcome.results,rejected:outcome.rejected,transformed:outcome.transformed});
  }

  if (route === 'state' && method === 'PUT') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, { ok: false, error: 'Sign in required to write to the online database.' });
    const body = await readJsonBody(req);
    if(Object.hasOwn(body,'receipt') && body.opId!=null)
      return sendJson(res,400,{ok:false,code:'receipt_protocol_conflict',error:'Use one receipt protocol per batch; no changes were saved.'});
    let receiptAttempt=null;
    if(Object.hasOwn(body,'receipt')){
      // Opt-in batches bind a unique ID to the server-authenticated account,
      // approved device, exact patches and base revision. The generic legacy
      // client does not yet use this protocol or have a confidential outbox.
      if(!syncReceiptAccountValid(state,sess))
        return sendJson(res,403,{ok:false,code:'sync_receipt_scope_denied',error:'The account cannot use this receipt.'});
      receiptAttempt=prepareSyncWriteReceipt(state.syncWriteReceipts,sess.userId,sess.deviceId,body,state.rev||0);
      if(!receiptAttempt.ok)return sendJson(res,receiptAttempt.status,{ok:false,code:receiptAttempt.code,error:'The batch receipt cannot be used; no change was saved.'});
      // Retry an already committed request without reapplying it, even after a
      // hierarchy rebuild. Only bounded outcomes are returned, never row data.
      if(receiptAttempt.duplicate)return sendJson(res,200,{ok:true,duplicate:true,receipt:receiptAttempt.receipt});
    }
    // An explicitly future base cannot safely be merged into this primary.
    // Older requests without a base remain a documented legacy limitation.
    if(Number.isSafeInteger(body.baseRev) && body.baseRev > (state.rev || 0))
      return sendJson(res,409,{ok:false,code:'revision_ahead',error:'The shared revision is behind this device. Keep its work and contact an authorized administrator before syncing.'});
    if (state.rebuildRevision && (!Number.isSafeInteger(body.baseRev) || body.baseRev < state.rebuildRevision)) {
      return sendJson(res, 409, { ok:false, code:'rebuild_refresh_required', error:'The account hierarchy was rebuilt. Refresh the shared state before saving pending changes.' });
    }
    // Never acknowledge a truncated batch: a legacy client may otherwise
    // clear work the server never examined. Reject the whole request before
    // changing the state, rather than applying an unknown prefix.
    if (!Array.isArray(body.patches)) return sendJson(res, 400, {ok:false,code:'invalid_patch_batch',error:'The patch batch must be an array; no changes were applied.'});
    if (body.patches.length > MAX_PATCHES_PER_WRITE) return sendJson(res, 413, {ok:false,code:'patch_batch_too_large',error:'The patch batch exceeds the server limit; no changes were applied.'});
    const patches = body.patches;
    state.db = state.db || { meta: { schema: 6, version: '6.11.5' } };

    /* A stable client-chosen identifier makes a retry a retry. Older clients do
       not send one, so the path still works; they simply keep the weaker
       at-least-once behaviour and are told so in the response. */
    const scopeForReceipt = principalScope(state, sess);
    const suppliedId = body.opId !== undefined && body.opId !== null;
    if (suppliedId && !(typeof body.opId === 'string' && STATE_WRITE_ID.test(body.opId))) {
      return sendJson(res, 400, { ok:false, code:'request_id_invalid',
        error:'A write identifier must be 12-100 characters of letters, digits, dash or underscore; no changes were applied.' });
    }
    const writeId = suppliedId ? body.opId : '';
    if(writeId && body.baseRev!=null && (!Number.isSafeInteger(body.baseRev) || body.baseRev<0))
      return sendJson(res,400,{ok:false,code:'revision_invalid',error:'The base revision is invalid; no changes were applied.'});
    const writeBase=Number.isSafeInteger(body.baseRev)?body.baseRev:null;
    const writeDigest = writeId ? sha256Hex(JSON.stringify(patches)) : '';
    if (writeId) {
      if(!uniqueScopeAccount(state,scopeForReceipt))
        return sendJson(res,403,{ok:false,code:'state_write_receipt_scope_denied',error:'This account cannot use write receipts; no changes were applied.'});
      if(!validStateWriteReceipts(state.db,state.rev))
        return sendJson(res,503,{ok:false,code:'state_write_receipts_invalid',error:'Write receipts require authorized review; no changes were applied.'});
      const receipts=state.db.stateWriteReceipts||[];
      const prior=receipts.find(r=>r.id===writeId);
      if (prior) {
        if (prior.actor !== scopeForReceipt.userId || prior.digest !== writeDigest ||
            (Object.hasOwn(prior,'baseRev') && prior.baseRev!==writeBase)) {
          return sendJson(res, 409, { ok:false, code:'request_id_conflict',
            error:'This write identifier was already used for different content or base revision; no changes were applied.' });
        }
        if(!Number.isSafeInteger(state.rev) || prior.commitRev>state.rev)
          return sendJson(res,503,{ok:false,code:'state_write_receipts_invalid',error:'Write receipts require authorized review; no changes were applied.'});
        const response=stateWriteReceiptResponse(prior,patches.length);
        if(!response)return sendJson(res,409,{ok:false,code:'legacy_receipt_review_required',
          error:'The saved receipt lacks per-item outcomes. Keep the work and arrange review; nothing was reapplied.'});
        return sendJson(res,200,response);
      }
      // Never silently evict a receipt that might still be needed for recovery.
      if(receipts.length>=STATE_WRITE_RECEIPT_MAX)
        return sendJson(res,503,{ok:false,code:'state_write_receipts_full',error:'Write receipts are full; no changes were applied. Arrange authorized storage review.'});
    }

    const canAdminAccounts = ACCOUNT_ADMIN_ROLES.has(sess.roleId);
    const applied = [];
    const rejected = [];
    let merged = 0;

    for (const [index, p] of patches.entries()) {
      if (!p || typeof p !== 'object' || Array.isArray(p) || typeof p.c !== 'string' || !SAFE_COLLECTION.test(p.c) || FORBIDDEN_KEYS.has(p.c)) {
        // Return only bounded metadata, never rejected field contents.
        rejected.push({index, c:'invalid', id:null, reason:'invalid_patch'}); continue;
      }
      if(BOARD_ROLES.has(sess.roleId)&&p.c!=='personalPrefs'){rejected.push({index, c:p.c,id:p.id,reason:'oversight_read_only'});continue;}
      if (SERVER_OWNED_CLIENT_BLOCK.has(p.c)) {
        rejected.push({index, c:p.c, id:p.id, reason:'server_owned_security'}); continue;
      }
      if(p.c==='backups'){rejected.push({index, c:p.c,id:p.id,reason:'backup_service_required'});continue;}
      // Historical approval rows were client-authored and cannot establish a
      // trustworthy initiator or countersigner. Preserve them unchanged until
      // an authenticated server-owned decision workflow and migration exist.
      if(p.c==='approvals'){rejected.push({index,c:p.c,id:p.id,reason:'approval_workflow_paused'});continue;}
      // The upstream bounded tombstone ledger cannot prove complete delete
      // history and can itself have evicted or replaced old operations. Do not
      // interpret or mutate it, nor permit deletes that might destroy a later
      // row, until a reviewed recovery/migration protocol exists.
      if(p.del && Object.hasOwn(state.db,'stateDeleteTombstones')){
        rejected.push({index,c:p.c,id:p.id,reason:'delete_history_review_required'});continue;
      }
      if(p.c==='mcmNotes'){rejected.push({index, c:p.c,id:p.id,reason:'clinical_command_required'});continue;}
      // Legacy resident records accept client-authored identity, attribution and
      // restricted safeguarding details without a server permission model.
      // Preserve them until reviewed commands and recovery exist.
      if(['careLogs','careIncidents'].includes(p.c)){rejected.push({index,c:p.c,id:null,reason:'care_record_command_required'});continue;}
      if(p.c==='execIssues'){rejected.push({index, c:p.c,id:p.id,reason:'coordination_command_required'});continue;}
      if(p.c==='execMeetings'&&(!executiveMember(state.db,sess,officialStructure.exec)||!['chief','director','program.admin'].includes(sess.roleId))){rejected.push({index, c:p.c,id:p.id,reason:'executive_scope_denied'});continue;}
      if(['cccReferrals','reports','welfareActs','contributions','credits','rewardEvents'].includes(p.c)){
        const reason=p.c==='cccReferrals'?'referral_workflow_paused':p.c==='reports'?'report_archive_paused':
          ['credits','rewardEvents'].includes(p.c)?'recognition_workflow_paused':'welfare_workflow_paused';
        rejected.push({index,c:p.c,id:p.id,reason});continue;
      }
      // Legacy pharmacy and TB mutations have no reviewed server-owned command.
      if(['clinicalRx','stockLots','stockMoves','tbRequests','tbDispenses','tbStockCounts','tbFindings'].includes(p.c)){
        rejected.push({index,c:p.c,id:p.id,reason:'pharmacy_tb_workflow_paused'});continue;
      }
      // A malformed retained clinical collection is not an empty collection.
      // Refuse before any policy lookup or write can replace its contents.
      if (PATIENT_LINKED_COLLECTIONS.has(p.c) && state.db[p.c]!==undefined && !Array.isArray(state.db[p.c])) {
        rejected.push({index,c:p.c,id:p.id,reason:p.c==='patientConditions'?'condition_write_restricted':'clinical_storage_invalid'});continue;
      }
      // The legacy asset register is still a client-owned collection. Keep the
      // rows, but require the current account's inventory.manage permission.
      if(p.c==='inventoryItems' && !inventoryWriteAllowed(state,sess)){
        rejected.push({index,c:p.c,id:p.id,reason:'inventory_authority_required'});continue;
      }
      // Staff, budget, leave, publication and public-request collections are
      // not patient data and were previously writable by any signed-in role.
      const collectionRefusal=collectionWriteRefusal(state,sess,p.c,p);
      if(collectionRefusal){rejected.push({index,c:p.c,id:p.id,reason:collectionRefusal});continue;}
      // Upload authority is not publication authority. Until a server-owned
      // decision workflow exists, do not accept client-authored publication
      // attestations (including a forged approval on a new upload).
      if(p.c==='documents') {
        const set=safeObject(p.set), rows=state.db.documents || [];
        const found=rows.filter(r=>r && r.id!=null && String(r.id)===String(p.id));
        if(found.length>1 || Object.hasOwn(set,'publishedBy') || Object.hasOwn(set,'publishedAt') ||
           (Object.hasOwn(set,'publication') && (found.length ? set.publication!==found[0].publication :
             !['pending_review','not_eligible'].includes(set.publication)))) {
          rejected.push({index,c:p.c,id:p.id,reason:'document_publication_workflow_paused'});continue;
        }
      }
      const clinicalRefusal=clinicalPatchPolicy(p,state.db,sess);
      if(clinicalRefusal){rejected.push({index, c:p.c,id:p.id,reason:clinicalRefusal});continue;}
      if (p.c === 'personalPrefs') {
        if (state.db.personalPrefs!==undefined && (!state.db.personalPrefs || typeof state.db.personalPrefs!=='object' || Array.isArray(state.db.personalPrefs))) {
          rejected.push({index,c:p.c,id:null,reason:'stored_collection_invalid'});continue;
        }
        const prefKey = clipString(p.id || '', 160).trim();
        if (!prefKey || FORBIDDEN_KEYS.has(prefKey)) { rejected.push({index, c:'personalPrefs', id:prefKey, reason:'invalid_preference_key'}); continue; }
        const isOwnPref = prefKey === sess.userId || prefKey.toLowerCase() === sess.username || canAdminAccounts;
        if (!isOwnPref) {
          rejected.push({index,  c: p.c, id: prefKey, reason: 'not_permitted' });
          continue;
        }
        const incomingPref = safeObject(p.set);
        state.db.personalPrefs = safeObject(state.db.personalPrefs);
        state.db.personalPrefs[prefKey] = {
          ...safeObject(state.db.personalPrefs[prefKey]),
          ...incomingPref,
        };
        applied.push({ c: 'personalPrefs', id: prefKey, set: state.db.personalPrefs[prefKey], before: {} });
        continue;
      }
      if (p.c === 'settings') {
        if (sess.roleId !== 'chief') { rejected.push({index, c:p.c,id:p.id,reason:'chief_configuration_required'}); continue; }
        if (state.db.settings!==undefined && (!state.db.settings || typeof state.db.settings!=='object' || Array.isArray(state.db.settings))) {
          rejected.push({index,c:p.c,id:null,reason:'stored_collection_invalid'});continue;
        }
        let appliedPatch = p;
        if (p.set && p.set.value) {
          const incoming = safeObject(p.set.value);
          delete incoming.system;
          delete incoming._landingPreview;
          delete incoming.landingTheme;
          delete incoming.landingThemeExplicit;
          /* Global activation is controlled only by setup/activate-global.
             Ordinary browser patches may change preferences, but can neither
             switch demo mode back on nor activate the installation themselves. */
          if (isGloballyActivated(state)) {
            incoming.globallyActivated = true;
            incoming.awaitingGlobalActivation = false;
          } else {
            delete incoming.globallyActivated;
            delete incoming.demoDisabled;
          }
          state.db.settings = { ...(state.db.settings || {}), ...incoming };
          /* Deltas go to other browsers too; publish the sanitized values, not
             the client's original activation/demo flags. */
          appliedPatch = { ...p, set: { ...p.set, value: incoming } };
        }
        applied.push(appliedPatch);
        continue;
      }
      if (p.c === 'audit') {
        if (state.db.audit!==undefined && !Array.isArray(state.db.audit)) {
          rejected.push({index,c:p.c,id:null,reason:'stored_collection_invalid'});continue;
        }
        state.db.audit = state.db.audit || [];
        if (p.set && !state.db.audit.some((a) => JSON.stringify(a) === JSON.stringify(p.set))) {
          state.db.audit.push(safeObject(p.set));
        }
        applied.push(p);
        continue;
      }
      /* The provision/recovery queues are written by the server's own public
         routes and by the account-administration screens. A client patch must
         not forge a request record (which a reviewer could action) or a
         decision on one, and the queue must not be an enumerable staff list
         for any signed-in role. */
      if (['accountRequests', 'recoveryRequests'].includes(p.c) && !(p.c === 'accountRequests' && canAdminAccounts)) {
        rejected.push({index, c:p.c, id:p.id, reason:'account_queue_server_owned'});continue;
      }
      if (canAdminAccounts && ['accountRequests', 'recoveryRequests'].includes(p.c)) {
        const current = (Array.isArray(state.db[p.c]) ? state.db[p.c] : []).find(x=>x && String(x.id || '') === String(p.id || ''));
        // A decision names a reviewer; reserve that field rather than letting a
        // patch rewrite who approved a request.
        const attempted = safeObject(p.set);
        if (p.del || ['reviewedBy','reviewedAt','generatedUsername'].some(k => Object.hasOwn(attempted, k))) {
          rejected.push({index, c:p.c, id:p.id, reason:'account_queue_server_owned'});continue;
        }
        void current;
      }
      if (['pendingActivations', 'emergencyCodes'].includes(p.c)) {
        const current = (Array.isArray(state.db[p.c]) ? state.db[p.c] : []).find(x=>x && String(x.id || '') === String(p.id || ''));
        const username = String((p.set && p.set.username) || (current && current.username) || '').toLowerCase();
        const target = (state.db.users || []).find(u=>u && String(u.username || '').toLowerCase() === username);
        const allowed = canAdminAccounts && target && (sess.roleId === 'chief' ||
          (target.roleId !== 'chief' && (sess.roleId !== 'countyadmin' || target.countyId === sess.countyId)));
        if (!allowed) { rejected.push({index, c:p.c, id:p.id, reason:'account_recovery_scope_denied'}); continue; }
      }
      if (p.c === 'messages' && !messagePatchAllowed(p, state, sess)) {
        rejected.push({index,  c: p.c, id: p.id, reason: 'message_scope_denied' });
        continue;
      }
      if (p.c === 'teamCalls' && !callPatchAllowed(p, state, sess)) {
        rejected.push({index,  c: p.c, id: p.id, reason: 'call_scope_denied' });
        continue;
      }
      if (p.c === 'notifications' && !notificationPatchAllowed(p, state, sess)) {
        rejected.push({index,  c: p.c, id: p.id, reason: 'notification_scope_denied' });
        continue;
      }
      if (state.db[p.c]!==undefined && !Array.isArray(state.db[p.c])) {
        rejected.push({index,c:p.c,id:null,reason:'stored_collection_invalid'});continue;
      }
      if (!Array.isArray(state.db[p.c])) state.db[p.c] = [];
      const col = state.db[p.c];
      const idx = col.findIndex((r) => r && r.id === p.id);
      let set = safeObject(p.set);
      if (p.c === 'users') {
        for (const key of ['temporary','password','tempPassword','digest','mailboxConfirmed','mailboxConfirmedAt','mailboxConfirmedBy']) delete set[key];
      }
      /* A call record keeps only a bounded, text-only handshake. Each side owns
         one half of it, so an answer can never overwrite the caller's offer. */
      if (p.c === 'teamCalls' && set.signal && typeof set.signal === 'object') {
        const signal = set.signal;
        const list = (value) => (Array.isArray(value) ? value.slice(-10) : []).map((item) => callSignalText(item)).filter(Boolean);
        set = { ...set, signal: {
          offer: callSignalText(signal.offer), answer: callSignalText(signal.answer),
          callerCandidates: list(signal.callerCandidates), calleeCandidates: list(signal.calleeCandidates),
          sdp: callSignalText(signal.sdp), candidate: callSignalText(signal.candidate),
          at: typeof signal.at === 'string' ? signal.at.slice(0, 40) : nowISO(),
          from: clipString(signal.from || sess.userId, 160),
        } };
      }

      /* Clinical records are authorized by the server against the patient's
         trusted county/area, not merely by client-side navigation guards. */
      if (PATIENT_LINKED_COLLECTIONS.has(p.c)) {
        /* Scope authorizes which patient; capability authorizes the act. The
           previous check only caught an explicit account denial, so a role
           without `form.verify` could still attest a paper form. */
        const formRefusal = formAuthorityRefusal(state, sess, p);
        if (formRefusal) {
          rejected.push({index, c:p.c, id:p.id, reason:formRefusal});
          continue;
        }
        const financialWrite = ['transactions', 'adminOpsPayg'].includes(p.c) && financialPatchInScope(p, state, sess);
        const clinicalWrite = CLINICAL_WRITE_ROLES.has(sess.roleId) && patchInPrincipalScope(p, state, sess);
        if (!financialWrite && !clinicalWrite) {
          rejected.push({index,  c: p.c, id: p.id, reason: 'clinical_scope_denied' });
          continue;
        }
        if (p.c==='patientConditions') {
          const matches=col.filter(r=>r && String(r.id)===String(p.id));
          const current=idx>=0?col[idx]:null, candidate={...(current||{}),...set};
          const inScope=unambiguousPatientScope(state,principalScope(state,sess));
          // Preserve history and do not allow an unseen sensitive record to be
          // overwritten, reclassified or reassigned by a less privileged user.
          if(p.del || matches.length>1 || (!current && matches.length) ||
             !conditionCapability(state,sess,'condition.view') || !conditionCapability(state,sess,'condition.record') ||
             (Object.hasOwn(set,'id') && String(set.id)!==String(p.id)) ||
             (current && Object.hasOwn(set,'patientId') && String(set.patientId)!==String(current.patientId)) ||
             !inScope(candidate.patientId) || (current && !inScope(current.patientId)) ||
             (!mayReadSensitiveConditions(state,sess) && (sensitiveCondition(current||candidate) || sensitiveCondition(candidate)))) {
            rejected.push({index,c:p.c,id:p.id,reason:'condition_write_restricted'});continue;
          }
        }
      }
      if (COUNTY_AREA_SCOPED_COLLECTIONS.has(p.c) && !patchInPrincipalScope(p, state, sess)) {
        rejected.push({index,  c: p.c, id: p.id, reason: 'clinical_scope_denied' });
        continue;
      }
      if (p.c === 'calendarEvents') {
        const existingMeeting = (state.db.calendarEvents || []).find((r) => r && String(r.id) === String(p.id));
        const candidate = { ...(existingMeeting || {}), ...set };
        if (candidate.patientId != null && (!CLINICAL_WRITE_ROLES.has(sess.roleId) || !patchInPrincipalScope({ ...p, set: candidate }, state, sess))) {
          rejected.push({index,  c: p.c, id: p.id, reason: 'clinical_scope_denied' });
          continue;
        }
        if ((candidate.kind === 'meeting' || (existingMeeting && existingMeeting.kind === 'meeting')) && !canManageServerMeetings(sess.roleId)) {
          rejected.push({index,  c: p.c, id: p.id, reason: 'meeting_manager_required' });
          continue;
        }
        if (candidate.kind === 'meeting') {
          let validHttps = false;
          try { const u = new URL(String(candidate.meetingUrl || '')); validHttps = u.protocol === 'https:' && !u.username && !u.password; } catch (_) {}
          if (!validHttps || !Array.isArray(candidate.visibleTo) || !candidate.visibleTo.length ||
              !candidate.governance || candidate.governance.confidentialityAcknowledged !== true ||
              candidate.governance.approvedProviderAcknowledged !== true) {
            rejected.push({index,  c: p.c, id: p.id, reason: 'meeting_policy_validation_failed' });
            continue;
          }
        }
      }

      /* Access-granting changes to user records are reserved for account administrators;
         everyone else may only edit non-privileged fields on their own record. */
      if (p.c === 'users' && !canAdminAccounts) {
        const target = idx >= 0 ? col[idx] : null;
        const isSelf = target && (target.id === sess.userId || String(target.username || '').toLowerCase() === sess.username);
        if (p.del || !isSelf) { rejected.push({index,  c: p.c, id: p.id, reason: 'not_permitted' }); continue; }
        // Never acknowledge a mixed profile edit after silently discarding an
        // access or server-managed field. Inspect the original input: some
        // credential fields have already been stripped from the local `set`.
        const attempted = safeObject(p.set);
        const reservedFields = ['temporary','password','tempPassword','digest','mailboxConfirmed','mailboxConfirmedAt','mailboxConfirmedBy'];
        if (Object.keys(attempted).some(k => PRIVILEGED_USER_FIELDS.has(k) || reservedFields.includes(k))) {
          rejected.push({index, c:p.c,id:p.id,reason:'account_admin_required'}); continue;
        }
      }

      if (p.del) {
        if (idx >= 0) col.splice(idx, 1);
        applied.push(p);
        continue;
      }
      // Do not overwrite a concurrently changed clinical field when this
      // client supplied a stale base value. Refuse the whole row without
      // exposing either value. Missing preconditions remain a legacy gap.
      if (idx>=0 && ['patients','visits','formRecords','encounters','omahaPlans','patientConditions'].includes(p.c)) {
        const base=safeObject(p.before),current=col[idx];
        const stale=Object.entries(set).some(([key,value])=>{
          if(!Object.hasOwn(base,key))return false;
          const observed=Object.hasOwn(current,key)?current[key]:null;
          return JSON.stringify(observed)!==JSON.stringify(base[key]) && JSON.stringify(observed)!==JSON.stringify(value);
        });
        if(stale){rejected.push({index,c:p.c,id:p.id,reason:'clinical_stale_conflict'});continue;}
      }
      if (idx < 0) {
        const rec = { ...set, id: p.id };
        if (p.c === 'users') { delete rec.hash; delete rec.salt; }
        col.push(rec);
      } else {
        const cur = col[idx];
        const before = safeObject(p.before);
        for (const [k, v] of Object.entries(set)) {
          if (p.c === 'users' && (k === 'hash' || k === 'salt')) continue;
          if (k in before && JSON.stringify(cur[k]) !== JSON.stringify(before[k]) && JSON.stringify(cur[k]) !== JSON.stringify(v)) {
            merged++;
            state.mergeJournal = state.mergeJournal || [];
            state.mergeJournal.unshift({
              id: `mj-${Date.now()}-${merged}`,
              at: nowISO(),
              actor: sess.username,
              collection: p.c,
              recordId: p.id,
              field: k,
              kept: v,
              replaced: cur[k],
            });
          }
          if (v === null) delete cur[k];
          else cur[k] = v;
        }
      }
      applied.push(p.c === 'users' ? { ...p, set } : p);

      /* Keep the server-side credential role/county in step with an administrator's edit,
         so the session role used for authorization never drifts from the user record. */
      if (p.c === 'users' && canAdminAccounts) {
        const rec = col.find((r) => r && r.id === p.id);
        const uname = rec && String(rec.username || '').toLowerCase();
        const cred = uname && Object.prototype.hasOwnProperty.call(state.creds || {}, uname) ? state.creds[uname] : null;
        if (cred && !(cred.roleId === 'chief' && sess.roleId !== 'chief')) {
          if (set.roleId && !(set.roleId === 'chief' && sess.roleId !== 'chief')) cred.roleId = set.roleId;
          if (set.countyId) cred.countyId = set.countyId;
          if (Array.isArray(set.areaIds)) cred.areaIds = set.areaIds.map((id) => clipString(id, 80)).slice(0, 20);
          if (set.name) cred.name = set.name;
        }
      }
    }

    for (const patch of applied) {
      if (patch && patch.c === 'messages' && patch.set && patch.set.from === sess.userId && typeof patch.set.text === 'string') {
        appendServerAudit(state, sess.userId || sess.username, 'message.sent', 'message', patch.id,
          `Server-validated ${String(patch.set.kind || 'message')} message to ${Array.isArray(patch.set.to) ? patch.set.to.length : 0} recipient(s); text omitted from audit detail.`);
      }
    }
    state.rev = (state.rev || 0) + 1;
    state.deltas = state.deltas || [];
    state.deltas.push({ rev: state.rev, at: nowISO(), actor: sess.username, patches: applied });
    if (state.deltas.length > 60) state.deltas.splice(0, state.deltas.length - 60);
    if (rejected.length) {
      const collections = [...new Set(rejected.map((item) => String(item.c || 'unknown')))].sort();
      const reasons = [...new Set(rejected.map((item) => String(item.reason || 'not_permitted')))].sort();
      appendServerAudit(state, sess.userId || sess.username, 'sync.patch_rejected', 'collection', collections.join(','),
        `${rejected.length} patch(es) refused for role ${sess.roleId}; reason(s): ${reasons.join(', ')}.`);
    }
    // Compare against the final batch state before the atomic save. Results
    // remain response-local unless the caller explicitly opted into receipts.
    // A processed row can still have been filtered or transformed.
    const refusedByIndex = new Map(rejected.map(item => [item.index, item.reason]));
    const matches=patchResultComparator(state.db), transformed=[];
    const results = patches.map((patch, index) => {
      if(refusedByIndex.has(index))return {index,status:'rejected',reason:refusedByIndex.get(index)};
      if(!matches(patch)){
        const row={index,reason:'server_changed_value'};transformed.push(row);
        return {index,status:'transformed',reason:row.reason};
      }
      return {index,status:'processed'};
    });
    let receipt=null;
    if(receiptAttempt){
      const completed=receiptAttempt.finish(results,merged,state.rev);
      state.syncWriteReceipts=completed.ledger;
      receipt=completed.receipt;
    }
    // Generic opId receipts and opt-in receipts are separate protocols. The
    // generic receipt holds bounded content-free indexed outcomes atomically.
    if(writeId){
      if(state.db.stateWriteReceipts===undefined)state.db.stateWriteReceipts=[];
      state.db.stateWriteReceipts.push({id:writeId,actor:scopeForReceipt.userId,
        digest:writeDigest,baseRev:writeBase,commitRev:state.rev,at:state.saved || nowISO(),
        results,rejected:rejected.map(({index,reason})=>({index,reason})),transformed});
    }
    // Receipt and mutations share one CAS-protected snapshot. A failure or
    // lost response remains uncertain until the exact ID and body are retried.
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, rev: state.rev, merged, rejected, results, transformed, saved: state.saved,
      ...(receipt ? {duplicate:false,receipt} : {}), ...(writeId ? {opId:writeId} : {}) });
  }

  /* 7. Chief System Administrator Audited Silent Override */
  if (route === 'admin/silent-override' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess || sess.roleId !== 'chief') {
      return sendJson(res, 403, { ok: false, error: 'Silent workspace override is restricted strictly to the Chief System Administrator.' });
    }
    const body = await readJsonBody(req);
    const phase = String(body.phase || 'start');
    const targetUsername = String(body.targetUsername || '-');
    const targetRole = String(body.targetRole || '-');
    const reason = String(body.reason || 'Workspace & navigation inspection');
    const view = String(body.view || 'home');
    const entry = appendServerAudit(
      state,
      sess.userId || sess.username,
      `admin.silent_override.${phase}`,
      'user',
      body.targetUserId || targetUsername,
      `Chief System Admin (@${sess.username}) silent override [${phase}] -> @${targetUsername} (${targetRole}) · view=${view} · reason: ${reason}`,
      { silent: true, userNotified: false, targetUsername, targetRole, view, reason }
    );
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, auditSeq: entry.seq, hash: entry.hash });
  }

  /* 8. Merge Journal & Audit */
  if ((route === 'merge-journal' || route === 'audit') && method === 'GET') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, { ok: false, error: 'Authentication required' });
    // Legacy entries have no trustworthy per-record access metadata and can
    // contain sensitive values. Preserve them, but do not expose global logs
    // until a separately reviewed, authorized access path exists.
    return sendJson(res, 503, { ok: false, code: 'diagnostic_review_paused', error: 'Diagnostic log access is paused pending a privacy review.' });
  }

  /* External processing and the legacy broad-scope responder are unavailable
     pending approved processor, per-record scope and privacy review. */
  if (route === 'ai/probe' && (method === 'GET' || method === 'POST')) {
    return sendJson(res, 503, {ok:false, online:false, code:'ai_review_paused', error:'Online assistant processing is paused pending privacy review.'});
  }
  if (route === 'ai/chat' && method === 'POST') {
    const sess = await getSession(state, req);
    if (!sess) return sendJson(res, 401, {ok:false,error:'Sign in to use the assistant.'});
    return sendJson(res, 503, {ok:false,code:'ai_review_paused',error:'Online assistant processing is paused pending privacy review.'});
  }

  /* 10. Public County-Routed Urgent Account Request / Recovery */
  if (route === 'public/account-request' && method === 'POST') {
    const body = sanitizePublicSubmission(await readJsonBody(req));
    const ref = publicRef('REQ');
    const countyId = body.assignedCountyId === 'homabay' || body.countyId === 'homabay' ? 'homabay' : 'kisumu';
    const assignedAdminUsername = countyId === 'homabay' ? 'homabay.admin' : 'kisumu.admin';
    const rec = { ...body, id: ref, ref, countyId, assignedCountyId: countyId, assignedAdminUsername, urgent: true, status: 'open', submittedAt: nowISO() };
    state.accountRequests = state.accountRequests || [];
    state.accountRequests.unshift(rec);
    state.accountRequests.splice(MAX_PUBLIC_REQUESTS);
    if (state.db) {
      state.db.accountRequests = state.db.accountRequests || [];
      state.db.accountRequests.unshift(rec);
      state.db.accountRequests.splice(MAX_PUBLIC_REQUESTS);
    }
    appendServerAudit(state, 'public', 'account.requested.county_urgent', 'accountRequest', ref, `URGENT -> ${assignedAdminUsername}: ${body.name || ''} (${body.jobTitle || ''})`);
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, ref, assignedCountyId: countyId, assignedAdminUsername });
  }

  if (route === 'auth/forgot' && method === 'POST') {
    const body = sanitizePublicSubmission(await readJsonBody(req));
    const ref = publicRef('REC');
    const countyId = body.assignedCountyId === 'homabay' || body.countyId === 'homabay' ? 'homabay' : 'kisumu';
    const assignedAdminUsername = countyId === 'homabay' ? 'homabay.admin' : 'kisumu.admin';
    const rec = { ...body, id: ref, reference: ref, countyId, assignedCountyId: countyId, assignedAdminUsername, urgent: true, status: 'open', at: nowISO() };
    state.recoveryRequests = state.recoveryRequests || [];
    state.recoveryRequests.unshift(rec);
    state.recoveryRequests.splice(MAX_PUBLIC_REQUESTS);
    if (state.db) {
      state.db.recoveryRequests = state.db.recoveryRequests || [];
      state.db.recoveryRequests.unshift(rec);
      state.db.recoveryRequests.splice(MAX_PUBLIC_REQUESTS);
    }
    appendServerAudit(state, body.username || 'unknown', 'auth.recovery_requested.county_urgent', 'user', body.username || '-', `URGENT -> ${assignedAdminUsername} · Recovery ${ref}`);
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, reference: ref, assignedCountyId: countyId, assignedAdminUsername });
  }

  /* 10b. Public Account Activation Code (ACT-XXXXXX) & 24h Emergency Code (EMG-XXXX) Redemption */
  if (route === 'public/activate' && method === 'POST') {
    const body = await readJsonBody(req);
    const rawUser = String(body.username || '').trim().toLowerCase();
    const code = String(body.code || '').trim().toUpperCase();
    const newPw = String(body.password || '');
    if (!rawUser || !code || !newPw) {
      return sendJson(res, 400, { ok: false, error: 'Enter your username, activation code, and new password.' });
    }
    const dbUsers = (state.db && Array.isArray(state.db.users)) ? state.db.users : [];
    const matchedUser = dbUsers.find((u) => u && (String(u.username || '').toLowerCase() === rawUser || String(u.email || '').toLowerCase() === rawUser));
    const existingCred = Object.prototype.hasOwnProperty.call(state.creds || {}, rawUser)
      ? state.creds[rawUser]
      : Object.values(state.creds || {}).find((c) => String(c.email || '').toLowerCase() === rawUser);
    const uname = clipString((existingCred && existingCred.username) || (matchedUser && matchedUser.username) || rawUser, 120).toLowerCase();
    const pendingList = (state.db && Array.isArray(state.db.pendingActivations)) ? state.db.pendingActivations : [];
    const act = pendingList.find((a) => a && String(a.username || '').toLowerCase() === uname && String(a.code || '').toUpperCase() === code && !a.used && new Date(a.expiresAt) > new Date());
    if (!act || (!matchedUser && !existingCred)) {
      recordLoginFailure(state, uname || 'anonymous');
      await saveCloudState(state);
      return sendJson(res, 400, { ok: false, error: 'Invalid or expired activation code for that username.' });
    }
    const pwErr = validatePrivacyPassword(newPw, uname);
    if (pwErr) return sendJson(res, 400, { ok: false, error: pwErr });
    const { salt, digest } = hashPassword(newPw);
    act.used = true;
    act.usedAt = nowISO();
    state.creds = state.creds || {};
    state.creds[uname] = {
      ...(existingCred || {}),
      id: (existingCred && existingCred.id) || (matchedUser && matchedUser.id) || `u-${uname.replace(/\./g, '-')}`,
      username: uname,
      email: (existingCred && existingCred.email) || '',
      name: (existingCred && existingCred.name) || (matchedUser && matchedUser.name) || uname,
      roleId: (existingCred && existingCred.roleId) || (matchedUser && matchedUser.roleId) || 'staff',
      countyId: (existingCred && existingCred.countyId) || (matchedUser && matchedUser.countyId) || 'kisumu',
      salt,
      digest,
      sessionEpoch: crypto.randomBytes(16).toString('hex'),
      mustChange: false,
      privateSetAt: nowISO(),
      updatedAt: nowISO(),
    };
    delete state.creds[uname].temporary;
    delete state.creds[uname].revokedAt;
    if (matchedUser) {
      matchedUser.email = state.creds[uname].email;
      matchedUser.active = true;
      matchedUser.status = 'active';
      matchedUser.mustChange = false;
      matchedUser.mustChangePassword = false;
      matchedUser.dpaFirstLoginRequired = false;
      matchedUser.privacyPasswordSet = true;
      matchedUser.privacyPasswordAt = state.creds[uname].privateSetAt;
      delete matchedUser.hash;
      delete matchedUser.salt;
    }
    if (state.loginFailures) {
      delete state.loginFailures[uname];
      delete state.loginFailures[rawUser];
    }
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state, state.creds[uname].id, 'account.activated', 'user', state.creds[uname].id, `Account @${uname} activated via issued ACT code`);
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, rev: state.rev, username: uname });
  }

  if (route === 'auth/emergency' && method === 'POST') {
    const body = await readJsonBody(req);
    const rawUser = String(body.username || '').trim().toLowerCase();
    const code = String(body.code || '').trim().toUpperCase();
    const newPw = String(body.password || '');
    if (!rawUser || !code || !newPw) {
      return sendJson(res, 400, { ok: false, error: 'Enter your username, 24-hour EMG code, and new password.' });
    }
    const dbUsers = (state.db && Array.isArray(state.db.users)) ? state.db.users : [];
    const matchedUser = dbUsers.find((u) => u && (String(u.username || '').toLowerCase() === rawUser || String(u.email || '').toLowerCase() === rawUser));
    const existingCred = Object.prototype.hasOwnProperty.call(state.creds || {}, rawUser)
      ? state.creds[rawUser]
      : Object.values(state.creds || {}).find((c) => String(c.email || '').toLowerCase() === rawUser);
    const uname = clipString((existingCred && existingCred.username) || (matchedUser && matchedUser.username) || rawUser, 120).toLowerCase();
    const emgList = (state.db && Array.isArray(state.db.emergencyCodes)) ? state.db.emergencyCodes : [];
    const emg = emgList.find((e) => e && String(e.username || '').toLowerCase() === uname && String(e.code || '').toUpperCase() === code && !e.used && new Date(e.expiresAt) > new Date());
    if (!emg || (!matchedUser && !existingCred)) {
      recordLoginFailure(state, uname || 'anonymous');
      await saveCloudState(state);
      return sendJson(res, 400, { ok: false, error: 'Invalid or expired 24-hour emergency code for that username.' });
    }
    const pwErr = validatePrivacyPassword(newPw, uname);
    if (pwErr) return sendJson(res, 400, { ok: false, error: pwErr });
    const { salt, digest } = hashPassword(newPw);
    emg.used = true;
    emg.usedAt = nowISO();
    state.creds = state.creds || {};
    state.creds[uname] = {
      ...(existingCred || {}),
      id: (existingCred && existingCred.id) || (matchedUser && matchedUser.id) || `u-${uname.replace(/\./g, '-')}`,
      username: uname,
      email: (existingCred && existingCred.email) || '',
      name: (existingCred && existingCred.name) || (matchedUser && matchedUser.name) || uname,
      roleId: (existingCred && existingCred.roleId) || (matchedUser && matchedUser.roleId) || 'staff',
      countyId: (existingCred && existingCred.countyId) || (matchedUser && matchedUser.countyId) || 'kisumu',
      salt,
      digest,
      sessionEpoch: crypto.randomBytes(16).toString('hex'),
      mustChange: false,
      privateSetAt: nowISO(),
      updatedAt: nowISO(),
    };
    delete state.creds[uname].temporary;
    delete state.creds[uname].revokedAt;
    if (matchedUser) {
      matchedUser.email = state.creds[uname].email;
      matchedUser.active = true;
      matchedUser.status = 'active';
      matchedUser.mustChange = false;
      matchedUser.mustChangePassword = false;
      matchedUser.dpaFirstLoginRequired = false;
      matchedUser.failedLogins = 0;
      matchedUser.privacyPasswordSet = true;
      matchedUser.privacyPasswordAt = state.creds[uname].privateSetAt;
      delete matchedUser.hash;
      delete matchedUser.salt;
    }
    if (state.loginFailures) {
      delete state.loginFailures[uname];
      delete state.loginFailures[rawUser];
    }
    state.rev = (state.rev || 0) + 1;
    appendServerAudit(state, state.creds[uname].id, 'auth.emergency_reset', 'user', state.creds[uname].id, `Password reset via 24h emergency code for @${uname}`);
    await saveCloudState(state);
    return sendJson(res, 200, { ok: true, rev: state.rev, username: uname });
  }

  return sendJson(res, 404, { ok: false, error: `Unknown CareLink API endpoint: /api/${route}` });
}

/* Local owner-maintenance entry point, not an HTTP route. Possession of the
   writable database credentials is required. Use the interactive tool in
   tools/; never expose this function as an unauthenticated web endpoint. */
export async function ownerListChiefs() {
  return requestSnapshot.run({ snapshotKnown: false }, async () => {
    const { state } = await loadCloudHead();
    if (!state.setup) throw new Error('No commissioned CareLink installation was found in this database.');
    return Object.entries(state.creds || {})
      .filter(([username, cred]) => cred && cred.roleId === 'chief' &&
        username === String(cred.username || '').trim().toLowerCase())
      .map(([username, cred]) => ({ username, name: String(cred.name || 'Chief System Administrator') }));
  });
}

export async function ownerListPendingDevices(username) {
  const uname = String(username || '').trim().toLowerCase();
  return requestSnapshot.run({ snapshotKnown: false }, async () => {
    const { state } = await loadCloudHead();
    if (!state.setup || state.creds[uname]?.roleId !== 'chief') {
      throw new Error('That username is not an existing Chief account on this database.');
    }
    return Object.values(state.devices || {})
      .filter(device => device && device.status === 'pending' && device.users?.includes(uname))
      .map(({ id, label, type, firstSeen, requestedBy }) => ({ id, label, type, firstSeen, requestedBy }));
  });
}

export async function ownerRecoverChief({ username, password, deviceId = null, onProgress = null }) {
  const uname = String(username || '').trim().toLowerCase();
  if (!uname || typeof password !== 'string') throw new Error('A Chief username and new password are required.');
  const pwError = validatePrivacyPassword(password, uname);
  if (pwError) throw new Error(pwError);
  return requestSnapshot.run({ snapshotKnown: false }, async () => {
    const { state: head } = await loadCloudHead();
    const ctx = requestSnapshot.getStore();
    const expectedSnapshot = ctx.snapshot;
    const { state } = await loadCloudState({ readOnly: false });
    if (ctx.snapshot !== expectedSnapshot) throw new Error('The database changed during recovery. Run the tool again.');
    if (head._shardedManifest && !state._shardedManifest) {
      throw new Error('The current database shards could not be verified. No recovery was performed.');
    }
    if (state._shardedManifest && state._shardedManifest.head) {
      // Auth-only writes can update the manifest without changing its shards.
      state.creds = state._shardedManifest.head.creds || {};
    }
    const cred = state.creds && state.creds[uname];
    const user = (state.db && Array.isArray(state.db.users) ? state.db.users : [])
      .find(u => u && String(u.username || '').toLowerCase() === uname);
    if (!state.setup || !cred || cred.roleId !== 'chief' || (user && user.roleId !== 'chief')) {
      throw new Error('That username is not an existing Chief account on this database. No changes were made.');
    }
    if(deviceId!==null){
      const device=Object.hasOwn(state.devices || {},String(deviceId)) ? state.devices[String(deviceId)] : null;
      if(!device || device.status!=='pending' || !device.users?.includes(uname)) throw new Error('Choose the exact pending Chief device ID from the owner register; no browser was approved.');
      device.status='approved';device.decidedBy='database-owner';device.decidedAt=nowISO();
      state.devicePolicyInstalled=true;
      appendServerAudit(state,uname,'device.owner_recovery','device',device.id,'Database owner explicitly approved the pending Chief recovery browser.',{targetDeviceId:device.id});
    }
    const { salt, digest } = hashPassword(password);
    Object.assign(cred, { salt, digest, sessionEpoch: crypto.randomBytes(16).toString('hex'),
      mustChange: false, privateSetAt: nowISO(), updatedAt: nowISO() });
    delete cred.temporary;
    delete cred.revokedAt;
    if (user) {
      Object.assign(user, { active: true, status: 'active', mustChange: false, mustChangePassword: false,
        dpaFirstLoginRequired: false, failedLogins: 0, failedAttempts: 0, lockedUntil: null,
        privacyPasswordSet: true, privacyPasswordAt: cred.privateSetAt });
      delete user.hash; delete user.salt;
    }
    if (state.loginFailures) delete state.loginFailures[uname];
    for (const field of ['emergencyCodes', 'pendingActivations']) {
      if (Array.isArray(state.db[field])) state.db[field] = state.db[field]
        .filter(item => String(item && item.username || '').toLowerCase() !== uname);
    }
    state.rev = (Number(state.rev) || 0) + 1;
    appendServerAudit(state, cred.id || uname, 'auth.owner_recovery', 'user', cred.id || uname,
      'Chief password reset by database owner; previous sessions and recovery codes invalidated');
    await saveCloudState(state, { ownerRecovery: true, onProgress });
    return { username: uname, rev: state.rev };
  });
}

/* Convert storage/configuration failures into an explicit unavailable response.
   Most importantly, a failed KV read/write must never be reported as a successful
   online save or silently diverted to an ephemeral local copy. */
export function __resetCloudCachesForTests() {
  _primarySnapshotCache = null;
  _decodedCache = null;
  _manifestReadCache = null;
  _manifestReadInflight = null;
  _clientFastPackRing = [];
  __resetLeaseCacheForTests();
}

export default async function handler(req, res) {
  try {
    return await requestSnapshot.run({ snapshotKnown: false }, () => handleRequest(req, res));
  } catch (err) {
    if (res.writableEnded || res.finished) return;
    const storage = err && err.name === 'CloudStorageError';
    const master = err && err.name === 'MasterPackageError';
    const status = storage ? (err.statusCode || 503) : (master ? (err.statusCode || 400) : 500);
    if (storage && err.retryAfterSeconds) res.setHeader('Retry-After', String(err.retryAfterSeconds));
    return sendJson(res, status, {
      ok: false,
      code: storage || master ? err.code : 'internal_error',
      ...(storage && err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
      error: storage || master ? err.message : 'The CareLink online service could not complete that request.',
    });
  }
}
