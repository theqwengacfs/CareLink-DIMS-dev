/* Legacy offline credential storage is retained for non-destructive recovery.
   This client cannot establish managed-device proof, trusted time or a secure
   per-account vault. Credential creation and use are therefore paused. */
const OFFLINE_SIGNIN = (() => {
  const STORE_KEY = 'carelink.offline.signin.v1';
  const ITERATIONS = 210000;
  const DEFAULT_MAX_DAYS = 14;

  /* localStorage is used rather than the database because the point of the record
     is to exist when the shared database cannot be reached. Anything unreadable is
     treated as "no record" - failing closed is the only safe reading here.

     Read and write are kept apart on purpose: a caller that may rewrite the store
     has to know whether the current document was actually understood, because
     replacing an unreadable document with {} would erase credentials this client
     does not understand (a newer schema, a duplicate-key document, a half-written
     value from an older tab). */
  function readStore() {
    let raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (_e) { return { ok:false, all:{} }; }
    if (raw === null || raw === '') return { ok:true, all:{} };
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (_e) { return { ok:false, all:{} }; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok:false, all:{} };
    return { ok:true, all:parsed };
  }
  function readAll() { return readStore().all; }
  function writeAll(all) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); return true; }
    catch (_e) { return false; }
  }

  function policy(db) {
    const sec = (db && db.settings && db.settings.security) || {};
    const allow = sec.offlineSignIn !== false;
    const days = Number(sec.offlineSignInDays);
    return { allow, maxDays: Number.isFinite(days) && days > 0 ? Math.min(days, 60) : DEFAULT_MAX_DAYS };
  }

  function cryptoApi() {
    try { return (typeof globalThis !== 'undefined' && globalThis.crypto) || null; } catch (_e) { return null; }
  }
  function toHex(buf) {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function fromHex(hex) {
    const out = new Uint8Array(String(hex).length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(String(hex).substr(i * 2, 2), 16);
    return out;
  }

  async function derive(password, saltHex) {
    const c = cryptoApi();
    if (!c || !c.subtle) throw new Error('This browser cannot create an offline credential securely.');
    const key = await c.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
    const bits = await c.subtle.deriveBits({ name: 'PBKDF2', salt: fromHex(saltHex), iterations: ITERATIONS, hash: 'SHA-256' }, key, 256);
    return toHex(bits);
  }

  async function newSalt() {
    const c = cryptoApi();
    if (!c || !c.getRandomValues) throw new Error('This browser cannot create an offline credential securely.');
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    return toHex(bytes.buffer);
  }

  function deviceStamp() {
    try {
      if (typeof CLIENT_UI !== 'undefined' && CLIENT_UI.snapshot) {
        const s = CLIENT_UI.snapshot();
        return String((s && (s.label || s.type)) || 'This browser').slice(0, 100);
      }
    } catch (_e) {}
    return 'This browser';
  }

  async function remember(user, password, opts = {}) {
    return { ok:false, msg:'Secure offline sign-in is unavailable; connect to the shared service.' };
  }

  /* Credential creation and use are paused, so nothing may extend the lifetime
     of a legacy record: a credential that quietly keeps renewing itself while the
     feature is paused is a standing offline password on a shared device. This is
     deliberately a no-op that reports it did nothing. */
  function touch(_username) { return false; }

  /* Erasure is a real user request ("forget this device"), so it still removes
     exactly one account and never rewrites a store this client could not read. */
  function forget(username) {
    const store = readStore();
    if (!store.ok) return false;
    const key = String(username || '').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(store.all, key)) return false;
    delete store.all[key];
    return writeAll(store.all);
  }
  function forgetAll() {
    const store = readStore();
    if (!store.ok) return false;
    return writeAll({});
  }

  /* A credential is a record carrying a non-empty string digest and salt. A
     truthy number or object in those fields is not a credential and must not be
     offered to the sign-in path as one. */
  function recordFor(username) {
    const store = readStore();
    const key = String(username || '').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(store.all, key)) return null;
    const rec = store.all[key];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
    const valid = typeof rec.digest === 'string' && rec.digest && typeof rec.salt === 'string' && rec.salt;
    return valid ? rec : null;
  }

  function availability(username, db, now = Date.now()) {
    return { ok:false, reason:'Secure offline sign-in is unavailable; connect to the shared service.' };
  }

  async function attempt(username, password, opts = {}) {
    return { ok:false, code:'offline_unavailable', msg:'Secure offline sign-in is unavailable; connect to the shared service.' };
  }

  /* What the console must say while running on an offline credential. */
  function banner(daysLeft) {
    return {
      title: 'Offline session',
      body: `You are working from the credential this device remembered${Number.isFinite(daysLeft) ? `, valid for ${daysLeft} more day${daysLeft === 1 ? '' : 's'}` : ''}. Records you change are held on this device and offered to the server when the network returns. Nothing here is confirmed as saved centrally until then.`,
      tone: 'warn',
    };
  }

  return { STORE_KEY, ITERATIONS, DEFAULT_MAX_DAYS, policy, remember, touch, forget, forgetAll, recordFor,
    availability, attempt, banner, derive, newSalt };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OFFLINE_SIGNIN;
