/* CareLink remote Ollama transport primitives.
   The Vercel API uses this module to store only encrypted AI job envelopes in
   KV. The PC agent has the corresponding X25519 private key and is the only
   process that can open a queued task. This is deliberately dependency-free so
   the Windows agent can use the exact same protocol as the hosted API. */
import crypto from 'node:crypto';

export const REMOTE_AI_PROTOCOL = 'carelink-remote-ai-v1';
export const REMOTE_AI_ALGORITHM = 'X25519-HKDF-SHA256-AES-256-GCM';
export const REMOTE_AI_MAX_ENVELOPE_BYTES = 48 * 1024;
export const REMOTE_AI_MAX_AGENT_RESPONSE_BYTES = 16 * 1024;

const B64URL = /^[A-Za-z0-9_-]+$/;
const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/;
const NONCE = /^[A-Za-z0-9_-]{16,160}$/;
const JWK_X = /^[A-Za-z0-9_-]{40,80}$/;
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);

export class RemoteAiError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = 'RemoteAiError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function reject(code, message, statusCode = 400) { throw new RemoteAiError(code, message, statusCode); }

export function stableJson(value) {
  const walk = (item, depth = 0) => {
    if (depth > 20) reject('remote_ai_invalid_payload', 'Remote AI payload is too deeply nested.');
    if (item === null || typeof item === 'boolean' || typeof item === 'number' || typeof item === 'string') return item;
    if (Array.isArray(item)) return item.map((v) => walk(v, depth + 1));
    if (!item || typeof item !== 'object') reject('remote_ai_invalid_payload', 'Remote AI payload has an unsupported value.');
    const out = {};
    for (const key of Object.keys(item).sort()) {
      if (FORBIDDEN.has(key)) reject('remote_ai_invalid_payload', 'Remote AI payload contains a forbidden key.');
      out[key] = walk(item[key], depth + 1);
    }
    return out;
  };
  return JSON.stringify(walk(value));
}

export function cleanAgentPublicJwk(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.kty !== 'OKP' || value.crv !== 'X25519' ||
      typeof value.x !== 'string' || !JWK_X.test(value.x)) {
    reject('remote_ai_agent_key_invalid', 'The remote AI agent key is not a valid X25519 public key.');
  }
  return { kty: 'OKP', crv: 'X25519', x: value.x };
}

export function cleanX25519PrivateJwk(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.kty !== 'OKP' || value.crv !== 'X25519' ||
      typeof value.x !== 'string' || typeof value.d !== 'string' || !JWK_X.test(value.x) || !JWK_X.test(value.d)) {
    reject('remote_ai_server_key_invalid', 'The configured remote AI server key is invalid.', 503);
  }
  return { kty: 'OKP', crv: 'X25519', x: value.x, d: value.d };
}

export function publicKeyFingerprint(jwk) {
  return crypto.createHash('sha256').update(stableJson(cleanAgentPublicJwk(jwk))).digest('hex').slice(0, 24);
}

function decodeBase64url(value, code) {
  if (typeof value !== 'string' || !value || !B64URL.test(value)) reject(code, 'Remote AI transport data is invalid.');
  try { return Buffer.from(value, 'base64url'); } catch { reject(code, 'Remote AI transport data is invalid.'); }
}

function validSecret(raw, name) {
  const text = String(raw || '').trim();
  if (!B64URL.test(text)) reject('remote_ai_not_configured', `${name} must be a base64url random secret.`, 503);
  const decoded = decodeBase64url(text, 'remote_ai_not_configured');
  if (decoded.length < 32 || decoded.length > 96) reject('remote_ai_not_configured', `${name} must contain at least 32 random bytes.`, 503);
  return decoded;
}

function parseServerPrivateKey(raw) {
  let value;
  try { value = JSON.parse(String(raw || '')); } catch { reject('remote_ai_not_configured', 'CARELINK_AI_SERVER_X25519_PRIVATE_JWK must be a JSON X25519 private key.', 503); }
  const jwk = cleanX25519PrivateJwk(value);
  try { return { jwk, key: crypto.createPrivateKey({ key: jwk, format: 'jwk' }) }; }
  catch { reject('remote_ai_not_configured', 'CARELINK_AI_SERVER_X25519_PRIVATE_JWK could not be loaded.', 503); }
}

export function remoteAiConfig(env = process.env) {
  if (env.CARELINK_AI_REMOTE_ENABLED !== 'v1') {
    return { enabled: false, reason: 'remote_ai_disabled' };
  }
  const agentId = String(env.CARELINK_AI_AGENT_ID || '').trim();
  if (!AGENT_ID.test(agentId)) return { enabled: false, reason: 'remote_ai_agent_id_invalid' };
  try {
    const bootstrapKey = validSecret(env.CARELINK_AI_AGENT_BOOTSTRAP_SECRET, 'CARELINK_AI_AGENT_BOOTSTRAP_SECRET');
    const server = parseServerPrivateKey(env.CARELINK_AI_SERVER_X25519_PRIVATE_JWK);
    const publicJwk = cleanAgentPublicJwk(crypto.createPublicKey(server.key).export({ format: 'jwk' }));
    return { enabled: true, agentId, bootstrapKey, serverPrivateKey: server.key, serverPublicJwk: publicJwk,
      serverKeyFingerprint: publicKeyFingerprint(publicJwk), auditKey: crypto.createHash('sha256').update(bootstrapKey).update('carelink-remote-ai-audit-v1').digest() };
  } catch (error) {
    return { enabled: false, reason: error instanceof RemoteAiError ? error.code : 'remote_ai_not_configured' };
  }
}

export function assertRemoteAiConfig(config) {
  if (!config || config.enabled !== true) throw new RemoteAiError(config?.reason || 'remote_ai_not_configured', 'The CareLink remote AI service is not configured.', 503);
  return config;
}

export function agentAuthMessage({ agentId, operation, timestamp, nonce, payload = {} }) {
  if (!AGENT_ID.test(String(agentId || '')) || !/^[a-z][a-z0-9._/-]{1,63}$/.test(String(operation || '')) ||
      !Number.isSafeInteger(Number(timestamp)) || !NONCE.test(String(nonce || ''))) {
    reject('remote_ai_agent_auth_invalid', 'The remote AI agent authentication shape is invalid.', 401);
  }
  const payloadHash = crypto.createHash('sha256').update(stableJson(payload)).digest('base64url');
  return `${REMOTE_AI_PROTOCOL}\n${agentId}\n${operation}\n${timestamp}\n${nonce}\n${payloadHash}`;
}

export function signAgentRequest(bootstrapSecret, fields) {
  const key = Buffer.isBuffer(bootstrapSecret) ? bootstrapSecret : validSecret(bootstrapSecret, 'bootstrapSecret');
  return crypto.createHmac('sha256', key).update(agentAuthMessage(fields)).digest('base64url');
}

export function verifyAgentRequest(config, fields, { maxAgeMs = 120000 } = {}) {
  assertRemoteAiConfig(config);
  const agentId = String(fields?.agentId || '');
  const timestamp = Number(fields?.timestamp);
  const nonce = String(fields?.nonce || '');
  const signature = String(fields?.signature || '');
  if (agentId !== config.agentId || !Number.isSafeInteger(timestamp) || !NONCE.test(nonce) || !B64URL.test(signature))
    reject('remote_ai_agent_auth_denied', 'Remote AI agent authentication was denied.', 401);
  if (Math.abs(Date.now() - timestamp) > maxAgeMs) reject('remote_ai_agent_auth_expired', 'Remote AI agent authentication expired.', 401);
  const expected = signAgentRequest(config.bootstrapKey, { agentId, operation: fields.operation, timestamp, nonce, payload: fields.payload || {} });
  const actual = Buffer.from(signature, 'base64url'), wanted = Buffer.from(expected, 'base64url');
  if (actual.length !== wanted.length || !crypto.timingSafeEqual(actual, wanted))
    reject('remote_ai_agent_auth_denied', 'Remote AI agent authentication was denied.', 401);
  return { agentId, timestamp, nonce };
}

function transportKey(privateKey, publicJwk, salt, info) {
  let publicKey;
  try { publicKey = crypto.createPublicKey({ key: cleanAgentPublicJwk(publicJwk), format: 'jwk' }); }
  catch { reject('remote_ai_transport_key_invalid', 'Remote AI transport key is invalid.'); }
  const secret = crypto.diffieHellman({ privateKey, publicKey });
  return Buffer.from(crypto.hkdfSync('sha256', secret, salt, Buffer.from(info, 'utf8'), 32));
}

function envelopeShape(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.protocol !== REMOTE_AI_PROTOCOL ||
      value.algorithm !== REMOTE_AI_ALGORITHM || typeof value.jobId !== 'string' || !/^[A-Za-z0-9_-]{16,96}$/.test(value.jobId) ||
      typeof value.salt !== 'string' || typeof value.iv !== 'string' || typeof value.tag !== 'string' || typeof value.data !== 'string') {
    reject('remote_ai_envelope_invalid', 'Remote AI encrypted envelope is invalid.');
  }
  const salt = decodeBase64url(value.salt, 'remote_ai_envelope_invalid');
  const iv = decodeBase64url(value.iv, 'remote_ai_envelope_invalid');
  const tag = decodeBase64url(value.tag, 'remote_ai_envelope_invalid');
  const data = decodeBase64url(value.data, 'remote_ai_envelope_invalid');
  if (salt.length !== 32 || iv.length !== 12 || tag.length !== 16 || data.length < 1 || data.length > REMOTE_AI_MAX_ENVELOPE_BYTES)
    reject('remote_ai_envelope_invalid', 'Remote AI encrypted envelope has invalid limits.');
  return { salt, iv, tag, data };
}

function aad(kind, jobId, expiresAt) {
  return Buffer.from(`${REMOTE_AI_PROTOCOL}|${kind}|${jobId}|${Number(expiresAt) || 0}`, 'utf8');
}

function encrypt(privateKey, recipientPublicJwk, kind, jobId, expiresAt, payload, ephemeralPublicJwk = null) {
  const salt = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const key = transportKey(privateKey, recipientPublicJwk, salt, `${REMOTE_AI_PROTOCOL}/${kind}/${jobId}`);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(kind, jobId, expiresAt));
  const clear = Buffer.from(stableJson(payload), 'utf8');
  if (clear.length > REMOTE_AI_MAX_ENVELOPE_BYTES) reject('remote_ai_payload_too_large', 'Remote AI payload exceeds the encrypted transport limit.');
  const data = Buffer.concat([cipher.update(clear), cipher.final()]);
  return {
    protocol: REMOTE_AI_PROTOCOL, algorithm: REMOTE_AI_ALGORITHM, kind, jobId, expiresAt: Number(expiresAt),
    ...(ephemeralPublicJwk ? { ephemeralPublicKey: cleanAgentPublicJwk(ephemeralPublicJwk) } : {}),
    salt: salt.toString('base64url'), iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), data: data.toString('base64url'),
  };
}

function decrypt(privateKey, senderPublicJwk, kind, envelope) {
  const fields = envelopeShape(envelope);
  if (envelope.kind !== kind || !Number.isFinite(Number(envelope.expiresAt))) reject('remote_ai_envelope_invalid', 'Remote AI encrypted envelope is invalid.');
  if (Number(envelope.expiresAt) < Date.now() - 60000) reject('remote_ai_job_expired', 'Remote AI job has expired.', 410);
  const key = transportKey(privateKey, senderPublicJwk, fields.salt, `${REMOTE_AI_PROTOCOL}/${kind}/${envelope.jobId}`);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, fields.iv);
    decipher.setAAD(aad(kind, envelope.jobId, envelope.expiresAt));
    decipher.setAuthTag(fields.tag);
    const clear = Buffer.concat([decipher.update(fields.data), decipher.final()]);
    if (clear.length > REMOTE_AI_MAX_ENVELOPE_BYTES) reject('remote_ai_envelope_invalid', 'Remote AI encrypted envelope is invalid.');
    const value = JSON.parse(clear.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) reject('remote_ai_envelope_invalid', 'Remote AI encrypted payload is invalid.');
    return value;
  } catch (error) {
    if (error instanceof RemoteAiError) throw error;
    reject('remote_ai_envelope_undecryptable', 'Remote AI encrypted envelope could not be verified.', 400);
  }
}

export function sealJobForAgent(config, agentPublicJwk, payload) {
  assertRemoteAiConfig(config);
  const pair = crypto.generateKeyPairSync('x25519');
  const ephPublic = cleanAgentPublicJwk(pair.publicKey.export({ format: 'jwk' }));
  return encrypt(pair.privateKey, agentPublicJwk, 'job', payload.jobId, payload.expiresAt, payload, ephPublic);
}

export function openJobForAgent(agentPrivateJwk, envelope) {
  const privateKey = crypto.createPrivateKey({ key: cleanX25519PrivateJwk(agentPrivateJwk), format: 'jwk' });
  const eph = cleanAgentPublicJwk(envelope?.ephemeralPublicKey);
  return decrypt(privateKey, eph, 'job', envelope);
}

export function sealResultForServer(agentPrivateJwk, serverPublicJwk, payload) {
  const privateKey = crypto.createPrivateKey({ key: cleanX25519PrivateJwk(agentPrivateJwk), format: 'jwk' });
  return encrypt(privateKey, serverPublicJwk, 'result', payload.jobId, payload.expiresAt, payload);
}

export function openResultForServer(config, agentPublicJwk, envelope) {
  assertRemoteAiConfig(config);
  return decrypt(config.serverPrivateKey, agentPublicJwk, 'result', envelope);
}

export function auditStamp(config, event) {
  assertRemoteAiConfig(config);
  const clean = stableJson(event);
  return crypto.createHmac('sha256', config.auditKey).update(clean).digest('base64url');
}

export function verifyAuditStamp(config, event, stamp) {
  const wanted = Buffer.from(auditStamp(config, event), 'base64url');
  const actual = typeof stamp === 'string' && B64URL.test(stamp) ? Buffer.from(stamp, 'base64url') : Buffer.alloc(0);
  return wanted.length === actual.length && crypto.timingSafeEqual(wanted, actual);
}
