/* Legacy offline credential storage is retained for non-destructive recovery.
   This client cannot establish managed-device proof, trusted time or a secure
   per-account vault. Credential creation and use are therefore paused. */
const OFFLINE_SIGNIN = (() => {
  const STORE_KEY = 'carelink.offline.signin.v1';
  const ITERATIONS = 210000;
  const DEFAULT_MAX_DAYS = 14;

  /* localStorage is used rather than the database because the point of the record
     is to exist when the shared database cannot be reached. Anything unreadable is
     treated as "no record" - failing closed is the only safe reading here. */
  function readAll() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_e) { return {}; }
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

  /* Paused credentials must not have their lifetime silently extended. */
  function touch(_username) { return false; }

  // The legacy store is one shared localStorage document. A read/modify/write
  // cannot be made atomic against older tabs, and parsing may discard unknown
  // or duplicate data. Preserve it until an authorized removal/recovery
  // workflow is designed; these methods do not claim a credential was erased.
  function forget(_username) { return false; }
  function forgetAll() { return false; }

  function recordFor(username) {
    const all = readAll();
    const key = String(username || '').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(all, key)) return null;
    const rec = all[key];
    return rec && typeof rec === 'object' && typeof rec.digest === 'string' && rec.digest &&
      typeof rec.salt === 'string' && rec.salt ? rec : null;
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
