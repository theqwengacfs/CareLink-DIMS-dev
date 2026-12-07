/* ============================================================
   sync6.js - Shared online source client (v6)

   WHAT CHANGED FROM v5 AND WHY
   ----------------------------
   v5 sent the whole database document up and down and refused a save that did
   not sit on the latest revision. Two people working on different patients
   still collided, and the person was asked to choose between two copies.

   v6 sends **patches**. A patch names a collection, a record id, and only the
   fields that changed together with the value they replaced. The host applies
   patches one at a time and merges at field level, so:

     - two devices editing different patients both succeed;
     - two devices editing different fields of one patient both succeed;
     - two devices editing the same field: the later edit wins. The host may
       record both values in its journal, but access is paused for privacy
       review and the record must be checked through an approved process.

   The client also polls for changes. When the host has moved on, only the
   records that changed are delivered (`/api/state?since=REV`), so a tablet on
   a weak signal is not asked to download three thousand patients to see one
   new visit.

   A page being typed into is never redrawn underneath the person. An update
   that arrives mid-form is applied to the data, marked pending, and drawn when
   the form closes or the person navigates.
   ============================================================ */

const SYNC_OUTBOX_KEY = 'carelink.sync.outbox';
// A non-sensitive, best-effort warning marker, not a queue or receipt.
const SYNC_TRANSITION_KEY = 'carelink.sync.transition-review';

const SYNC = {
  /* idle | probing | connected | device | saving | merge | error */
  state:'idle', rev:0, saved:null, message:'', latency:null,
  sessionToken:null, server:null, authError:null,
  lastMerged:0, lastPatchAt:null, pendingRemote:false, deviceOnlyOverride:false,
  _timer:null, _inflight:false, _poll:null, _shadow:{}, _retry:0,
  _transitionWorkPending:false,
  /* A hosted client is a view of the shared record. The legacy held-work
     mechanism is not encrypted and cannot guarantee survival across a reload. */
  outbox:{ patches:[], savedAt:null, rev:null, authFailed:false },

  available(){
    try{
      if(this.deviceOnlyOverride) return false;
      if(typeof fetch!=='function' || typeof location==='undefined') return false;
      if(/\.github\.io$/i.test(String(location.hostname||''))) return false;
      const isNative = location.protocol === 'capacitor:' ||
        location.protocol === 'file:' ||
        (typeof window !== 'undefined' && (window.Capacitor || window.CapacitorCustomPlatform));
      if(!isNative && !/^https?:$/.test(location.protocol)) return false;
      return true;
    }
    catch(e){ return false; }
  },

  resolveApiUrl(url){
    try{
      let s = String(url || '');
      if(s.startsWith('/api/')) s = s.slice(1);
      const origin = (typeof CANONICAL_HOST !== 'undefined' && CANONICAL_HOST.origin) ? CANONICAL_HOST.origin : 'https://care-link-dims-dev-three.vercel.app';
      /* A loopback host is this machine, never a phone. The old check sent every
         local development server other than :3000/:5173 straight to the official
         hosted backend, so signing in on 127.0.0.1 contacted production. Only a
         packaged shell (capacitor:/file:) has no same-origin API to use. */
      const isNative = typeof location !== 'undefined' && (
        location.protocol === 'capacitor:' ||
        location.protocol === 'file:' ||
        (typeof window !== 'undefined' && (window.Capacitor || window.CapacitorCustomPlatform))
      );
      if(isNative && /^api\//.test(s)){
        return origin + '/' + s;
      }
      if(/^api\//.test(s) && typeof location !== 'undefined' && typeof location.pathname === 'string' && /\/public\/[^/]*$/.test(location.pathname)){
        return '../' + s;
      }
      return s;
    }catch(_e){ return url; }
  },

  /* ---- session -------------------------------------------------------- */
  loadToken(){
    try{ this.sessionToken = sessionStorage.getItem('carelink.session') || this.sessionToken || null; }
    catch(e){ /* private mode: memory only */ }
    return this.sessionToken;
  },
  storeToken(t){
    this.sessionToken = t || null;
    try{ t ? sessionStorage.setItem('carelink.session', t) : sessionStorage.removeItem('carelink.session'); }catch(e){}
  },

  /* ---- held work ("outbox") -------------------------------------------- */
  /* This legacy browser queue is unencrypted and is not a reliable clinical
     vault. A stored patch is not proof of server receipt or safe replay. */
  writeOutbox(){
    if(typeof Store === 'undefined' || !Store.set) return false;
    const box = this.outbox;
    // An empty in-memory diff is not evidence that an older held box is saved.
    if(!box || !Array.isArray(box.patches) || !box.patches.length) return false;
    box.savedAt = new Date().toISOString();
    box.rev = this.rev;
    try{ return Store.set(SYNC_OUTBOX_KEY, JSON.stringify(box)) === true; }
    catch(e){ return false; }
  },
  readOutbox(){
    // Do not fall back to Store.get's memory cache here: a failed persistent
    // read is not evidence that the browser has no older work to preserve.
    if(typeof Store === 'undefined' || typeof Store.getChecked !== 'function') return {status:'unavailable'};
    let result;
    try{ result=Store.getChecked(SYNC_OUTBOX_KEY); }catch(e){ return {status:'unavailable'}; }
    if(!result || result.ok!==true) return {status:'unavailable'};
    if(result.value===null) return {status:'absent'};
    try{
      const parsed=JSON.parse(result.value);
      if(!parsed || typeof parsed!=='object' || Array.isArray(parsed) || !Array.isArray(parsed.patches) || !parsed.patches.length)
        return {status:'invalid'};
      return {status:'available',box:parsed};
    }catch(e){ return {status:'invalid'}; }
  },
  loadOutbox(){ return this.readOutbox().box || null; },
  heldOutbox(){ const box = this.loadOutbox(); return box ? box.patches.length : 0; },
  outboxReadRisk(){ const status=this.readOutbox().status; return status==='unavailable' || status==='invalid'; },
  unconfirmedOutbox(){ return Boolean(this._outboxStorageFailed || this._unknownPushOutcome) || this.transitionReviewPending() || this.readOutbox().status!=='absent'; },
  hasPendingLocal(){
    if(typeof APPX !== 'undefined' && APPX.dirty) return true;
    // An uninitialized shadow does not prove the initial loaded workspace is a
    // local edit. Once a shadow exists, a differing workspace is pending.
    return !!(this._shadow && Object.hasOwn(this._shadow,'__settings') && this.patches().length);
  },
  riskySnapshotReplacement(){
    const activeWorkspace=Boolean(this.sessionToken && typeof AUTH!=='undefined' && AUTH.user &&
      this._shadow && Object.hasOwn(this._shadow,'__settings'));
    // An explicit refresh of an active workspace is no safer than a poll:
    // work can already be dirty before a read starts, without a legacy box.
    // Initial sign-in with an uninitialized shadow remains a separate problem;
    // this guard does not establish that cached work is safe across sign-out.
    return this.hasPendingLocal() && (activeWorkspace || this.unconfirmedOutbox() || (this._pulling && this._pullStartedClean));
  },
  transitionWorkAtRisk(){
    const active=Boolean(typeof AUTH!=='undefined' && AUTH.user && this._shadow && Object.hasOwn(this._shadow,'__settings'));
    const pendingCommand=typeof CARE_REVIEW!=='undefined' && (CARE_REVIEW.devotionPending?.() || CARE_REVIEW.clinicalPending?.());
    return Boolean(pendingCommand || active && (this.hasPendingLocal() || this._inflight || this._pulling || this._clinicalBusy || this._activationBusy));
  },
  markTransitionReview(){
    this._transitionWorkPending=true;
    // Do not store work, identity, tokens or an alleged receipt here. A tab
    // reload may retain this warning; storage failure is still memory-only.
    try{ sessionStorage.setItem(SYNC_TRANSITION_KEY,'1'); }catch(_e){}
  },
  transitionReviewPending(){
    if(this._transitionWorkPending)return true;
    try{ return sessionStorage.getItem(SYNC_TRANSITION_KEY)!==null; }
    catch(_e){ return false; }
  },
  protectSessionTransition(){
    if(this.transitionWorkAtRisk()) this.markTransitionReview();
    return this._transitionWorkPending;
  },
  pauseUnconfirmedSync(){
    this.state='error';
    this.message='Sync is paused because earlier work is unconfirmed or cannot be checked. Some changes may already be on the shared source. Keep this page and browser data; newer changes may be lost if this page closes. Contact an authorized administrator.';
    this.bump();
  },
  pauseRevisionAhead(){
    // Best-effort tab warning only. It is not a backup or rollback proof.
    this.markTransitionReview();
    this.pendingRemote=true;
    this.state='error';
    this.message='The shared revision is behind this device. Sync is paused; keep this page and browser data and contact an authorized administrator. Closing the page may lose unconfirmed work.';
    this.bump();
  },
  pauseRevisionUnverified(){
    this.markTransitionReview();
    this.pendingRemote=true;
    this.state='error';
    this.message='The shared revision response could not be verified. Sync is paused; keep this page and browser data and contact an authorized administrator. Closing the page may lose unconfirmed work.';
    this.bump();
  },

  /* A provider quota cannot recover through a fast-pack/page/write retry.
     Keep failures (never data or authorization) during a short retry window.
     An explicit KV retry clears it; its expiry is NOT a quota-reset promise. */
  kvBlocked(){ return Boolean(this._kvFailure && Date.now() < (this._kvRetryAt || 0)); },
  resetKvBackoff(){ this._kvFailure = null; this._kvRetryAt = 0; },

  async _json(url, opts={}){
    if(this.kvBlocked()) return this._kvFailure;
    const nowMs = () => (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') ? performance.now() : Date.now();
    const t0 = nowMs();
    const { preserveTokenOn401, skipAuthHeader, timeoutMs = 20000, ...fetchOpts } = opts || {};
    const requestToken=this.sessionToken;
    const headers = Object.assign({}, fetchOpts.headers||{});
    if(this.sessionToken && !skipAuthHeader){
      headers['X-CareLink-Session'] = this.sessionToken;
      if(!headers.Authorization && !headers.authorization) headers.Authorization = `Bearer ${this.sessionToken}`;
    }
    const controller = (typeof AbortController === 'function' && timeoutMs > 0) ? new AbortController() : null;
    let timedOut = false;
    let timer = null;
    let inSetup = true;
    if(controller){
      timer = setTimeout(() => {
        if(inSetup) return;
        timedOut = true;
        try{ controller.abort(); }catch(_e){}
      }, timeoutMs);
    }
    inSetup = false;
    let r;
    try{
      const reqInit = Object.assign({cache:'no-store',credentials:'same-origin'}, fetchOpts, {headers});
      if(controller && !reqInit.signal) reqInit.signal = controller.signal;
      r = await fetch(this.resolveApiUrl(url), reqInit);
    }catch(err){
      if(timedOut) throw new Error('The shared online service timed out while responding. Check your connection and try again.');
      throw err;
    }finally{
      if(timer) clearTimeout(timer);
    }
    this.latency = Math.round(nowMs()-t0);
    let body = await r.json().catch(()=>({}));
    /* Vercel rejects oversized Function requests before our API can return
       JSON. Preserve that actionable failure instead of showing a generic
       "database refused" message with no status or next step. */
    if(!r.ok && (!body || typeof body !== 'object' || !body.error)){
      const details = body && typeof body === 'object' ? body : {};
      const tooLarge = r.status === 413;
      body = Object.assign({}, details, {
        ok:false,
        code:tooLarge ? 'payload_too_large' : (details.code || `http_${r.status}`),
        error:tooLarge
          ? 'The request exceeded Vercel\'s 4.5 MB Function payload limit. For first-run setup, choose "Start with an empty patient register"; no completion is being claimed.'
          : `The shared online service refused the request (HTTP ${r.status}). No success is being claimed.`
      });
    }
    // A response from an older session must not expire or alter the new one.
    if(!skipAuthHeader && this.sessionToken!==requestToken) return {status:r.status,ok:false,body:{code:'session_changed',error:'The session changed while the request was in flight.'}};
    if(!r.ok && body && body.code === 'kv_quota_exceeded'){
      const retrySeconds = Math.max(300, Math.min(3600, Number(body.retryAfterSeconds) || 300));
      this._kvRetryAt = Date.now() + retrySeconds * 1000;
      this._kvFailure = { status:r.status, ok:false, body };
      this.state = 'error'; this.message = body.error || 'The online database has reached a provider usage limit.';
      if(this._poll) this.startPolling();
      this.bump();
    }
    if(r.status === 401 && this.sessionToken && !preserveTokenOn401 && !skipAuthHeader){
      /* The host ended the session (idle window, revocation, a sign-in from
         another browser, or restart). Anything typed but not yet accepted is held
         against this account before the session goes, so signing back in finishes
         the save. A superseded window says so, because "signed out" with no reason
         looks like a fault to the person sitting in front of it. */
      const superseded = Boolean(body && body.code === 'session_superseded');
      try{ if(url !== 'api/auth/logout') this.holdWork(); }catch(_e){}
      this.storeToken(null);
      if(typeof SESSION !== 'undefined' && AUTH.user) SESSION.serverExpired(superseded ? 'superseded' : 'server');
    }
    return {status:r.status, ok:r.ok, body};
  },

  async login(username, password, device, opts={}){
    if(this.transitionReviewPending()){
      this.state='error';
      this.message='Sign-in is paused because work from an earlier session may not be confirmed. Keep this page and browser data open and contact an authorized administrator; closing or reloading may lose work.';
      this.bump();
      return {ok:false,code:'work_recovery_required',error:this.message,status:0};
    }
    clearTimeout(this._timer);
    this.stopPolling();
    const cryptoApi = typeof globalThis !== 'undefined' && globalThis.crypto;
    let loginAttemptId = '';
    try{ loginAttemptId = cryptoApi && cryptoApi.randomUUID ? cryptoApi.randomUUID() : ''; }catch(_e){}
    if(!loginAttemptId){
      try{ const bytes = new Uint8Array(24); cryptoApi.getRandomValues(bytes); loginAttemptId = Array.from(bytes, b=>b.toString(16).padStart(2,'0')).join(''); }catch(_e){ loginAttemptId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`; }
    }
    const descriptor=device && typeof device==='object' ? device : (typeof CLIENT_UI!=='undefined'?CLIENT_UI.snapshot():{label:device||'Staff browser',type:'other'});
    const loginPayload = JSON.stringify({username, password, deviceLabel:String(descriptor.label||'Staff browser').slice(0,100), deviceType:descriptor.type||'other', loginAttemptId,
      /* A takeover is a deliberate second request after the person has been told
         the account is open elsewhere; it is never implied by a retry. */
      ...(opts && opts.takeover ? { takeover: true } : {})});
    let r = null;
    let netErr = null;
    for(let attempt=0; attempt<2; attempt++){
      try{
        r = await this._json('api/auth/login', {
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body: loginPayload,
          skipAuthHeader: true,
          timeoutMs: 15000
        });
        netErr = null;
        break;
      }catch(e){
        netErr = e;
        if(attempt === 0) await this._sleep(250);
      }
    }
    if(!r){
      this.state = 'error';
      this.message = (netErr && netErr.message && /timed out/i.test(netErr.message))
        ? netErr.message
        : 'The shared online source could not be reached';
      this.bump();
      return {ok:false, code:'offline', error:this.message, status:0};
    }
    if(r.ok && r.body.token){
      this._passwordBeforeWorkspace = false;
      this.storeToken(r.body.token);
      this.rev = r.body.rev || 0;
      this.state = 'connected';
      this.message = 'Signed in on the shared online source';
      this.authError = null;
      this.bump();
      if(r.body.passwordBeforeWorkspace){
        /* Do not load or retain a previous user's workspace before password
           replacement. The server permits only the password-change screen. */
        DB.db = DB.blank();
        this._passwordBeforeWorkspace = true;
        if(typeof APPX !== 'undefined') APPX.dirty = false;
        return {ok:true, user:r.body.user, mustChange:true, passwordBeforeWorkspace:true, idleSeconds:r.body.idleSeconds, username:r.body.username};
      }
      /* A matching revision and account do not establish that cached data has
         the current authorization or projection policy. Always adopt a fresh
         server-scoped snapshot (inline when available), while pullFull refuses
         to overwrite unconfirmed local work. */
      const signingIn = String(r.body.username || username || '').toLowerCase();
      const loginToken=this.sessionToken;
      const pulled = await this.pullFull({ minRev: r.body.rev || 0, inlineState: r.body.inlineState || null });
      if(this.sessionToken!==loginToken)return {ok:false,code:'session_changed',error:'The session changed before sign-in finished.',status:0};
      /* Remember whose document this device is holding, and at which revision,
         so the next sign-in can take the fast path above instead of downloading
         the workspace again. */
      if (pulled && DB.db && DB.db.meta) {
        DB.db.meta.snapshotOwner = signingIn;
        try { if (typeof DB.persistState === 'function') DB.persistState(); } catch (_e) {}
      }
      if(!pulled){
        const detail = this.message && !/Sign-in succeeded/i.test(this.message) ? ` (${this.message})` : '';
        await this.logout();
        this.state = 'error';
        this.message = `Sign-in succeeded, but the shared online state could not be loaded${detail}`;
        this.bump();
        return {ok:false, code:'state_unavailable', error:this.message, status:503};
      }
      return {ok:true, user:r.body.user, mustChange:!!r.body.mustChange, idleSeconds:r.body.idleSeconds, username:r.body.username, supersededClient:Boolean(r.body.supersededClient)};
    }
    this.authError = r.body.error || 'The shared online source did not accept that sign-in.';
    return {ok:false, code:r.body.code||'failed', error:this.authError, status:r.status,
      /* Carried through so the sign-in form can offer the takeover rather than
         asking the person to wait for an idle window to run down. */
      canTakeover:Boolean(r.body.canTakeover), heldForSeconds:r.body.heldForSeconds};
  },

  /* Best-effort exit release: keepalive and pagehide are not guaranteed to run
     or complete. Explicit sign-out is preferable; do not claim close succeeded.
     This only attempts to release the session; it does not save pending work. */
  releaseOnExit(){
    try{
      if(!this.sessionToken) return;
      this.protectSessionTransition();
      const token = this.sessionToken;
      this.storeToken(null);
      const target = this.resolveApiUrl('api/auth/logout');
      try{
        Promise.resolve(fetch(target, {method:'POST', keepalive:true, credentials:'same-origin',
          headers:{'Content-Type':'application/json','X-CareLink-Session':token}, body:'{}'})).catch(()=>{});
      }catch(_e){}
    }catch(_e){}
  },

  async logout(){
    const logoutToken=this.sessionToken;
    const before=this.transitionWorkAtRisk();
    if(before)this.markTransitionReview();
    clearTimeout(this._timer);
    if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.clearCredentialPack) PROD_SETUP.clearCredentialPack();
    if(this.sessionToken){
      try{ const result=await this._json('api/auth/logout', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}', timeoutMs:6000}); if(!result.ok) return false; }catch(e){ return false; }
    }
    if(this.sessionToken!==logoutToken)return false;
    if(before || this.transitionWorkAtRisk())this.markTransitionReview();
    this.deviceOnlyOverride = false;
    this.storeToken(null);
    if(!this._transitionWorkPending)this._shadow = {};
    this.stopPolling();
    this.state = 'idle';
    this.bump();
    return true;
  },

  async beat(){
    if(!this.sessionToken) return null;
    const beatToken=this.sessionToken;
    try{
      const r = await this._json('api/session/beat', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}', timeoutMs:8000});
      if(this.sessionToken!==beatToken)return null;
      if(r.ok && r.body && r.body.token) this.storeToken(r.body.token);
      return r.ok ? r.body.expiresIn : null;
    }catch(e){ return null; }
  },

  async changePassword(current, next){
    const r = await this._json('api/auth/change-password', {method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({current, password: next})});
    if(r.ok && r.body && r.body.rev) this.rev = Math.max(this.rev || 0, Number(r.body.rev) || 0);
    return {ok: Boolean(r.ok && r.body && r.body.ok === true), rev: r.body && r.body.rev, error: r.body && r.body.error};
  },

  /* ---- boot ----------------------------------------------------------- */
  async start(){
    if(this._entryRetryInProgress || this._passwordBeforeWorkspace) return;
    if(this.transitionReviewPending()){
      this.stopPolling();
      this.state='error';
      this.message='Sync is paused because earlier work may be unconfirmed. Keep this page and browser data and contact an authorized administrator; reloading may have lost work.';
      this.bump(); return;
    }
    this.loadToken();
    if(!this.available()){ this.state='device'; this.message='This copy runs from the device'; this.bump(); return; }
    /* Reuse a fresh host snapshot already loaded by boot() when unauthenticated
       so we do not trigger a redundant /api/health redraw while the user is
       typing into the Sign-In form. */
    if(!this.sessionToken && typeof APPX !== 'undefined' && APPX.host && typeof APPX.host === 'object'){
      this.server = APPX.host;
      this.rev = APPX.host.rev || 0;
      this.state = 'idle';
      this.message = APPX.host.setup ? 'Sign in to the shared online source' : 'The shared online source is waiting for first-run setup';
      this.bump();
      return;
    }
    this.state = 'probing'; this.bump();
    let health = null;
    try{ health = await this._json('api/health', { skipAuthHeader: true, timeoutMs: 8000 }); }catch(e){ health = null; }
    if(this._entryRetryInProgress || this._passwordBeforeWorkspace || this.transitionReviewPending()) return;
    if(!health || !health.ok){
      this.state = this.available() ? 'error' : 'device';
      this.message = this.available()
        ? ((health && health.body && health.body.error) || 'The shared online source is unavailable — no local copy is being presented as a live save')
        : 'This copy runs from the device in offline/static mode';
      this.bump(); return;
    }
    this.server = health.body;
    /* Keep the public entry screen on the same activation snapshot as the sync
       client.  This matters when the first boot probe failed but this retry
       reaches an already-activated Vercel host. */
    if(typeof APPX !== 'undefined') APPX.host = health.body;
    this.rev = health.body.rev || 0;
    if(!health.body.setup){
      this.state = 'idle'; this.message = 'The shared online source is waiting for first-run setup'; this.bump();
      APPX.hostReady = true; render(); return;
    }
    if(!this.sessionToken){
      this.state = 'idle';
      this.message = 'Sign in to the shared online source';
      this.bump();
      if(typeof render==='function') render();
      return;
    }
    await this.pullFull();
    /* Surface preserved legacy work; automatic replay is paused. */
    await this.attemptOutbox();
    this.startPolling();
  },

  async _sleep(ms){
    await new Promise(resolve => setTimeout(resolve, ms));
  },

  _canDecompressGzip(){
    return typeof DecompressionStream === 'function'
      && typeof Response === 'function'
      && typeof Blob === 'function'
      && Boolean(Blob.prototype && typeof Blob.prototype.stream === 'function')
      && typeof atob === 'function'
      && typeof Uint8Array === 'function';
  },

  async _gunzipBase64Json(b64){
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for(let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const jsonText = await new Response(stream).text();
    return JSON.parse(jsonText);
  },

  async _catchUpDeltasSince(fromRev){
    if(!fromRev || fromRev <= 0) return;
    const readToken=this.sessionToken;
    try{
      const d = await this._json(`api/state?since=${fromRev}`, { timeoutMs: 12000, preserveTokenOn401: true });
      if(this.sessionToken!==readToken)return;
      if(d && d.status===409 && d.body?.code==='revision_ahead'){ this.pauseRevisionAhead(); return false; }
      if(d && d.ok && d.body){
        if(!Number.isSafeInteger(d.body.rev) || d.body.rev<0 || (d.body.unchanged && d.body.rev>fromRev)){
          this.pauseRevisionUnverified(); return false;
        }
        if(d.body.rev<fromRev){ this.pauseRevisionAhead(); return false; }
      }
      if(this.unconfirmedOutbox() || this.hasPendingLocal()){
        this.pendingRemote=true;
        return;
      }
      if(d && d.ok && d.body){
        if(Array.isArray(d.body.patches) && d.body.patches.length){
          this.applyPatchList(d.body.patches);
          this.rev = Number(d.body.rev) || this.rev;
          this.saved = d.body.saved || this.saved;
          DB.db.meta = Object.assign({}, DB.db.meta, { serverRev: this.rev, serverSaved: this.saved });
          if(typeof DB !== 'undefined' && DB.persistState) DB.persistState();
        } else if(d.body.unchanged && d.body.rev){
          this.rev = Math.max(this.rev || 0, Number(d.body.rev) || 0);
        }
      }
    }catch(e){}
  },

  async _tryFastPackPull(minRev, requireReferenceMaster, readToken=this.sessionToken){
    const isCloudHost = Boolean(
      (this.server && this.server.cloud) ||
      (typeof APPX !== 'undefined' && APPX.host && APPX.host.cloud)
    );
    if(!isCloudHost || !this._canDecompressGzip()) return null;
    const delays = [0, 250, 600];
    let first = null;
    for(let attempt = 0; attempt < delays.length; attempt++){
      if(delays[attempt] > 0) await this._sleep(delays[attempt]);
      if(this.sessionToken!==readToken)return false;
      try{
        first = await this._json('api/state?fast=1', {
          preserveTokenOn401: attempt < delays.length - 1,
          timeoutMs: 35000
        });
      }catch(e){ first = null; }
      if(this.sessionToken!==readToken)return false;
      if(this.kvBlocked()) return null;
      const gotRev = first && first.body ? (Number(first.body.rev) || 0) : 0;
      if(first && first.ok && first.body && first.body.fastPack && typeof first.body.part0 === 'string' && (minRev <= 0 || gotRev >= minRev)){
        break;
      }
    }
    if(!first || !first.ok || !first.body || !first.body.fastPack || typeof first.body.part0 !== 'string' ||
       (minRev > 0 && (Number(first.body.rev) || 0) < minRev)){
      return null;
    }
    const totalParts = Number(first.body.totalParts) || 1;
    const packRev = Number(first.body.rev) || 0;
    // Newer hosts bind every compressed part to the entire current scoped
    // projection. Same-revision scope changes must not mix two snapshots.
    // Old hosts omit the token; their legacy behaviour is not made safe here.
    const packVersion = first.body.packVersion;
    if(packVersion !== undefined && (typeof packVersion !== 'string' || !/^[a-f0-9]{64}$/.test(packVersion))){
      this.state='error'; this.message='The shared snapshot could not be verified; retry the refresh.'; this.bump(); return false;
    }
    let packChanged = false;
    const chunks = new Array(totalParts);
    chunks[0] = first.body.part0;

    const fetchPart = async (partIdx) => {
      for(let pTry = 0; pTry < 4; pTry++){
        if(pTry > 0) await this._sleep(250 * pTry);
        if(this.sessionToken!==readToken)return false;
        try{
          const pr = await this._json(`api/state?fast=1&part=${partIdx}&targetRev=${packRev}`, {
            preserveTokenOn401: pTry < 3,
            timeoutMs: 35000
          });
          if(this.sessionToken!==readToken || this.kvBlocked()) return false;
          if(packVersion !== undefined && pr && pr.ok && pr.body && pr.body.packVersion !== packVersion){
            packChanged = true;
            return false;
          }
          if(pr && pr.ok && pr.body && typeof pr.body.data === 'string' &&
             Number(pr.body.rev) === packRev && Number(pr.body.part) === partIdx && Number(pr.body.totalParts) === totalParts &&
             (packVersion === undefined || pr.body.packVersion === packVersion)){
            chunks[partIdx] = pr.body.data;
            return true;
          }
        }catch(e){}
      }
      return false;
    };

    for(let p = 1; p < totalParts; p += 2){
      const batch = [p];
      if(p + 1 < totalParts) batch.push(p + 1);
      this.message = `Loading compressed workspace (${Math.min(p + batch.length, totalParts)} / ${totalParts})...`;
      const results = await Promise.all(batch.map(idx => fetchPart(idx)));
      if(this.sessionToken!==readToken)return false;
      if(packChanged){
        // Do not fall back to revision-only paging after detecting a change at
        // the same revision; the old workspace and any local work stay intact.
        this.state='error'; this.message='The shared snapshot changed during refresh; retry the refresh.'; this.bump(); return false;
      }
      if(results.some(ok => !ok)) return null;
    }

    try{
      const unpacked = await this._gunzipBase64Json(chunks.join(''));
      if(this.sessionToken!==readToken)return false;
      if(!unpacked || !unpacked.db || typeof unpacked.db !== 'object' || Number(unpacked.rev) !== packRev) return null;
      if(requireReferenceMaster && !(unpacked.db.meta && unpacked.db.meta.referenceMaster)) return null;
      if(!this.adoptRemote(unpacked.db, unpacked.rev || packRev, unpacked.saved || first.body.saved)) return false;
      if(await this._catchUpDeltasSince(unpacked.rev || packRev) === false) return false;
      if(this.sessionToken!==readToken || this.kvBlocked()) return false;
      this.state = 'connected';
      this.message = 'Reading the shared online source';
      this.bump();
      return true;
    }catch(e){
      return null;
    }
  },

  async pullFull(opts={}){
    if(this.transitionReviewPending()){ this.pauseUnconfirmedSync(); return false; }
    if((this._passwordBeforeWorkspace && !opts.afterPasswordChange) || this.kvBlocked() || this._clinicalBusy || this._pulling) return false;
    const readToken=this.sessionToken;
    // An already-started ordinary save (e.g. first-login audit) must settle
    // before adopting a snapshot. Do not turn that short overlap into a
    // permanently failed post-login / verified reference-master refresh.
    if(this._inflight && this._pushPromise)await this._pushPromise;
    if(this.sessionToken!==readToken || this._inflight || this._clinicalBusy || this._pulling || this.kvBlocked())return false;
    if(this.riskySnapshotReplacement()){ this.pauseUnconfirmedSync(); return false; }
    const minRev = Number(opts && opts.minRev) || 0;
    const requireReferenceMaster = Boolean(opts && opts.requireReferenceMaster);
    const inlineState = opts && opts.inlineState && typeof opts.inlineState === 'object' ? opts.inlineState : null;
    /* If POST /api/auth/login already included the complete non-paged Primary
       state snapshot, adopt it directly with zero extra round-trip or replica lag. */
    if(!requireReferenceMaster && inlineState && inlineState.db && (!Array.isArray(inlineState.pagedCollections) || inlineState.pagedCollections.length === 0)){
      if(!this.adoptRemote(Object.assign({}, inlineState.db), inlineState.rev || minRev, inlineState.saved)) return false;
      this.state='connected'; this.message='Reading the shared online source'; this.bump();
      return true;
    }

    clearTimeout(this._timer);
    this._pullStartedClean = !this.hasPendingLocal();
    this._pulling = true;
    try{
      /* Always obtain a server-scoped snapshot. Older IndexedDB snapshots were
         keyed only by host, so another account's (or an outdated scope's) data
         could otherwise be reused when the revision had not changed. A delta is
         not a substitute for reapplying the current account's access scope. */
      /* Fast compressed stream, then paged state when compression is unavailable. */
      const fastOk = await this._tryFastPackPull(minRev, requireReferenceMaster, readToken);
      if(this.sessionToken!==readToken)return false;
      if(fastOk === true) return true;
      if(fastOk === false || this.kvBlocked()) return false;

      /* Controlled-concurrency, revision-tolerant paged collection loader. */
      const delays = [0, 250, 600, 1200];
      const pageDelays = [0, 300, 750, 1500];
      let lastPullErr = null;
      for(let fullAttempt = 0; fullAttempt < 4; fullAttempt++){
        let r = null;
        for(let attempt=0; attempt<delays.length; attempt++){
          if(delays[attempt] > 0) await this._sleep(delays[attempt]);
          if(this.sessionToken!==readToken)return false;
          try{
            r = await this._json('api/state', { preserveTokenOn401: attempt < delays.length - 1, timeoutMs: 30000 });
          }catch(e){
            r = null;
          }
          if(this.sessionToken!==readToken || this.kvBlocked()) return false;
          const gotRev = r && r.body ? (Number(r.body.rev) || 0) : 0;
          const hasMaster = !requireReferenceMaster || Boolean(r && r.body && r.body.db && r.body.db.meta && r.body.db.meta.referenceMaster);
          if(r && r.ok && r.body && r.body.db && (minRev <= 0 || gotRev >= minRev) && hasMaster) break;
        }
        if(!r){
          this.state='error'; this.message='The shared online state could not be read'; this.bump(); return false;
        }
        if(!r.ok || !r.body.db){
          if(r.status === 401){ this.state='idle'; this.message='Session ended — sign in again'; this.bump(); return false; }
          this.state='error'; this.message = r.body.error || `The shared online state could not be read (HTTP ${r.status})`; this.bump(); return false;
        }
        const baseRev = Number(r.body.rev) || 0;
        if((minRev > 0 && baseRev < minRev) ||
           (requireReferenceMaster && !(r.body.db.meta && r.body.db.meta.referenceMaster))){
          this.state='error'; this.message='The shared online state is not yet up to date; retry the refresh.'; this.bump(); return false;
        }
        let maxSeenRev = baseRev;
        const remoteDb = Object.assign({}, r.body.db);
        const paged = Array.isArray(r.body.pagedCollections) ? r.body.pagedCollections : [];
        const projectionVersion = r.body.projectionVersion;
        if(paged.length && projectionVersion !== undefined &&
           (typeof projectionVersion !== 'string' || !/^[a-f0-9]{64}$/.test(projectionVersion))){
          this.state='error'; this.message='The shared snapshot could not be verified; retry the refresh.'; this.bump(); return false;
        }
        let revMovedIncompatible = false;

        const fetchPage = async (name, offset, limit, minCount) => {
          const qs = `api/state/collection?name=${encodeURIComponent(name)}&offset=${offset}${limit ? `&limit=${limit}` : ''}${projectionVersion !== undefined ? '&projectionVersion=1' : ''}`;
          let page = null;
          for(let pTry=0; pTry<pageDelays.length; pTry++){
            if(pageDelays[pTry] > 0) await this._sleep(pageDelays[pTry]);
            if(this.sessionToken!==readToken)return null;
            try{
              page = await this._json(qs, {
                preserveTokenOn401: pTry < pageDelays.length - 1,
                timeoutMs: 35000
              });
            }catch(e){
              page = null;
            }
            if(this.sessionToken!==readToken)return null;
            if(this.kvBlocked()) return page;
            if(page && page.ok && page.body && page.body.name === name && Array.isArray(page.body.records)){
              if(projectionVersion !== undefined){
                if(page.body.projectionVersion !== projectionVersion){
                  revMovedIncompatible = true;
                  throw new Error('The shared snapshot changed during refresh; retry the sync.');
                }
                const total = page.body.total, next = page.body.nextOffset;
                if(!Number.isSafeInteger(total) || total !== minCount ||
                   page.body.offset !== offset || !Number.isSafeInteger(next) ||
                   next !== offset + page.body.records.length || next > total ||
                   typeof page.body.done !== 'boolean' || page.body.done !== (next === total) ||
                   (!page.body.done && next === offset))
                  throw new Error('The shared collection page was incomplete or inconsistent; retry the sync.');
              }
              const pgRev = Number(page.body.rev) || 0;
              const pgTotal = Number(page.body.total);
              if(pgRev === baseRev) break;
              /* Revision-tolerant read: if another client saved an audit entry,
                 preference or record update (pgRev > baseRev) without shrinking
                 the collection below minCount, accept the page and catch up via
                 delta patches at the end instead of aborting sign-in. */
              if(pgRev > baseRev && Number.isFinite(pgTotal) && pgTotal >= minCount){
                maxSeenRev = Math.max(maxSeenRev, pgRev);
                break;
              }
              if(pgRev > baseRev){
                revMovedIncompatible = true;
                break;
              }
            }
          }
          return page;
        };

        const seenPaged = new Set();
        const pullCollection = async (meta) => {
          if(!meta || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(String(meta.name||'')) ||
             (projectionVersion !== undefined && (!Number.isSafeInteger(meta.count) || meta.count < 0 ||
               seenPaged.has(meta.name) || Object.prototype.hasOwnProperty.call(remoteDb,meta.name)))){
            throw new Error('The shared online state returned an invalid collection manifest');
          }
          seenPaged.add(meta.name);
          let targetCount = Number(meta.count) || 0;
          const first = await fetchPage(meta.name, 0, 0, targetCount);
          if(!first) throw new Error(`The shared online collection ${meta.name} could not be read`);
          const firstRev = first.body ? (Number(first.body.rev) || 0) : -1;
          const firstTotal = first.body ? Number(first.body.total) : -1;
          if(!first.ok || !first.body || first.body.name !== meta.name || !Array.isArray(first.body.records) || firstRev < baseRev || (firstRev > baseRev && firstTotal < targetCount)){
            throw new Error((first.body && first.body.error) || 'The shared online state changed or a collection page failed during the read; retry the sync');
          }
          if(firstTotal > targetCount) targetCount = firstTotal;
          const records = [...first.body.records];
          if(!first.body.done){
            let offset = Number(first.body.nextOffset);
            if(!Number.isSafeInteger(offset) || offset <= 0){
              throw new Error(`The shared online collection ${meta.name} did not advance safely`);
            }
            const safeStep = Math.max(200, Math.floor(records.length * 0.75));
            while(offset < targetCount){
              /* Max 2 concurrent collection page requests so cold serverless
                 instances and KV shards are never overwhelmed simultaneously. */
              const waveOffsets = [];
              for(let w=0; w<2 && (offset + w * safeStep) < targetCount; w++){
                waveOffsets.push(offset + w * safeStep);
              }
              const wavePages = await Promise.all(waveOffsets.map(off => fetchPage(meta.name, off, safeStep, targetCount)));
              for(let w=0; w<wavePages.length; w++){
                const pg = wavePages[w];
                const expectedStart = waveOffsets[w];
                if(!pg){
                  throw new Error(`The shared online collection ${meta.name} could not be read`);
                }
                const pgRev = pg.body ? (Number(pg.body.rev) || 0) : -1;
                const pgTotal = pg.body ? Number(pg.body.total) : -1;
                if(!pg.ok || !pg.body || pg.body.name !== meta.name || !Array.isArray(pg.body.records) || pgRev < baseRev || (pgRev > baseRev && pgTotal < targetCount)){
                  throw new Error((pg.body && pg.body.error) || 'The shared online state changed or a collection page failed during the read; retry the sync');
                }
                if(pgTotal > targetCount) targetCount = pgTotal;
                if(offset !== expectedStart) break;
                records.push(...pg.body.records);
                if(pg.body.done){
                  offset = records.length;
                  break;
                }
                const next = Number(pg.body.nextOffset);
                if(!Number.isSafeInteger(next) || next <= offset){
                  throw new Error(`The shared online collection ${meta.name} did not advance safely`);
                }
                offset = next;
              }
              this.message = `Reading shared ${meta.name}: ${Math.min(offset, targetCount)} / ${targetCount}`;
            }
          }
          if(records.length < meta.count){
            throw new Error(`The shared online collection ${meta.name} was incomplete (${records.length} of ${meta.count})`);
          }
          remoteDb[meta.name] = records;
        };

        try{
          for(let i=0; i<paged.length; i++){
            await pullCollection(paged[i]);
          }
          if(this.sessionToken!==readToken)return false;
          if(!this.adoptRemote(remoteDb, baseRev, r.body.saved)) return false;
          if(maxSeenRev > baseRev){
            if(await this._catchUpDeltasSince(baseRev) === false) return false;
          }
          if(this.sessionToken!==readToken || this.kvBlocked()) return false;
          this.state='connected'; this.message='Reading the shared online source'; this.bump();
          return true;
        }catch(err){
          if(this.sessionToken!==readToken || this.kvBlocked()) return false;
          lastPullErr = err;
          if((revMovedIncompatible || fullAttempt < 2) && fullAttempt < 3){
            await this._sleep(350 * (fullAttempt + 1));
            continue;
          }
          break;
        }
      }
      this.state='error';
      this.message=(lastPullErr && lastPullErr.message) || 'The shared online state could not be read';
      this.bump();
      return false;
    }finally{
      this._pulling = false;
      this._pullStartedClean = false;
    }
  },

  adoptRemote(db, rev, saved){
    // Recheck at the actual adoption boundary: a person or another callback
    // may have created unsaved work while pages were being downloaded.
    if(this.riskySnapshotReplacement()){ this.pauseUnconfirmedSync(); return false; }
    const keep = (DB.db && DB.db.meta) || {};
    const prevPrefs = (DB.db && DB.db.personalPrefs && typeof DB.db.personalPrefs === 'object') ? DB.db.personalPrefs : {};
    const storedPrefs = (typeof DB.loadLocalPrefs === 'function' && DB.loadLocalPrefs()) || null;
    if((db.meta?.schema||0) > (APP.schema||0)){
      this.state='error'; this.message='The host holds a newer schema — update this device';
      this.bump(); return false;
    }
    DB.db = db;
    DB.migrate();
    /* Merge local device personal preferences with server personalPrefs so
       theme, font, studio, scale and pack choices never reset on pullFull(). */
    const mergedPrefs = Object.assign({}, (storedPrefs && storedPrefs.personalPrefs) || {}, prevPrefs, DB.db.personalPrefs || {});
    for(const uidKey of Object.keys(mergedPrefs)){
      const locA = (storedPrefs && storedPrefs.personalPrefs && storedPrefs.personalPrefs[uidKey]) || {};
      const locB = prevPrefs[uidKey] || {};
      const rem = (db.personalPrefs && db.personalPrefs[uidKey]) || {};
      mergedPrefs[uidKey] = Object.assign({}, locA, locB, rem);
    }
    DB.db.personalPrefs = mergedPrefs;
    DB.db.meta = Object.assign({}, DB.db.meta, {serverRev:rev, serverSaved:saved, deviceLabel:keep.deviceLabel});
    if(typeof DB.persistState === 'function') DB.persistState();
    else { try{ Store.set(DB.KEY, JSON.stringify(DB.db)); }catch(e){} }
    this.rev = rev; this.saved = saved;
    this.rebase();
    APPX.dirty = false;
    if(typeof WTHEME !== 'undefined' && typeof WTHEME.syncCustomThemes === 'function') WTHEME.syncCustomThemes();
    return true;
  },

  /* The single decision table for joining a shared online source. Kept pure so the
     rule can be read and tested without a network. v6 no longer asks the person
     to choose: a device with no authority adopts the host; a device with local
     work sends patches that the host merges. */
  decide({ remoteRev, localHas, localRev, dirty }){
    if(remoteRev === 0) return localHas ? 'push' : 'idle-empty';
    if(!localHas) return 'adopt';
    if(localRev === null || localRev === undefined) return 'adopt';
    if(localRev === remoteRev) return 'in-step';
    return dirty ? 'patch' : 'remote-moved';
  },
  /* Only synthetic reference data is treated as disposable on a first join. */
  disposableLocal(){
    try{ return !!(DB.db && DB.db.meta && (DB.db.meta.demoSeeded || /synthetic/i.test(DB.db.meta.label||''))); }
    catch(e){ return false; }
  },

  /* ---- patch generation ----------------------------------------------- */
  /* `_shadow` is the state of each collection as the host last confirmed it.
     A patch is the difference between that and what is in front of us now. */
  captureShadow(){
    const shadow = {};
    for(const [c,val] of Object.entries(DB.db||{})){
      if(!Array.isArray(val)) continue;
      const m = {};
      for(const rec of val){ if(rec && rec.id!==undefined) m[rec.id] = JSON.stringify(rec); }
      shadow[c] = m;
    }
    shadow.__settings = { settings: JSON.stringify(DB.db.settings||{}) };
    const prefShadow = {};
    for(const [uidKey, pVal] of Object.entries((DB.db && DB.db.personalPrefs) || {})){
      if(pVal && typeof pVal === 'object') prefShadow[uidKey] = JSON.stringify(pVal);
    }
    shadow.__personalPrefs = prefShadow;
    shadow.__auditLen = ((DB.db && DB.db.audit) || []).length;
    return shadow;
  },

  rebase(){
    this._shadow = this.captureShadow();
    this.lastPatchAt = new Date().toISOString();
  },

  patches(){
    const out = [];
    const db = DB.db || {};
    for(const [c,val] of Object.entries(db)){
      if(!Array.isArray(val)) continue;
      if(['audit','mergeJournal','presence','weatherCache'].includes(c)) continue;
      const prev = this._shadow[c] || {};
      const seen = new Set();
      for(const rec of val){
        if(!rec || rec.id===undefined) continue;
        const id = rec.id; seen.add(id);
        const now = JSON.stringify(rec);
        if(prev[id] === now) continue;
        if(!prev[id]){
          out.push({c, id, set: JSON.parse(now), before:{}});
          continue;
        }
        let before = {};
        try{ before = JSON.parse(prev[id]); }catch(e){ before = {}; }
        const set = {}, bef = {};
        for(const [k,v] of Object.entries(rec)){
          if(JSON.stringify(v) !== JSON.stringify(before[k])){ set[k] = v; bef[k] = before[k] === undefined ? null : before[k]; }
        }
        for(const k of Object.keys(before)){
          if(!(k in rec)){ set[k] = null; bef[k] = before[k]; }
        }
        if(Object.keys(set).length) out.push({c, id, set, before: bef});
      }
      for(const id of Object.keys(prev)){
        if(!seen.has(id)) out.push({c, id, del:true});
      }
    }
    /* settings is a single object, not a list */
    const sNow = JSON.stringify(db.settings||{});
    const sOld = (this._shadow.__settings||{}).settings;
    if(sNow !== sOld){
      out.push({c:'settings', id:'settings', set:{ id:'settings', value: JSON.parse(sNow) }, before:{}});
    }
    /* personalPrefs syncs each user's own theme, font, studio, scale & pack choices */
    const pShadow = this._shadow.__personalPrefs || {};
    const curUser = typeof AUTH !== 'undefined' && AUTH.user ? AUTH.user : null;
    const canManageUsers = curUser && typeof RBAC !== 'undefined' && RBAC.has && RBAC.has(curUser, 'users.manage');
    for(const [uidKey, pVal] of Object.entries(db.personalPrefs || {})){
      if(!uidKey || !pVal || typeof pVal !== 'object') continue;
      if(curUser && !canManageUsers && uidKey !== curUser.id && uidKey.toLowerCase() !== String(curUser.username||'').toLowerCase()) continue;
      const pNow = JSON.stringify(pVal);
      if(pShadow[uidKey] !== pNow){
        out.push({c:'personalPrefs', id:uidKey, set: JSON.parse(pNow), before:{}});
      }
    }
    /* the audit trail only ever grows: append what is new */
    const audit = db.audit || [];
    const known = audit.length - (this._shadow.__auditLen != null ? this._shadow.__auditLen : audit.length);
    if(known > 0){
      for(const e of audit.slice(audit.length-known)) out.push({c:'audit', id: e.seq || e.hash || String(Math.random()), set:e, before:{}});
    }
    return out;
  },

  queue(){
    /* Nothing to send yet (offline copy, or signed out): the register itself is
       the record, exactly as before. */
    if(!this.available() || !this.sessionToken || this._clinicalBusy || this._passwordBeforeWorkspace) return;
    if(this.kvBlocked()){ this.holdWork(); return; }
    if(this._pulling || (typeof REFERENCE_MASTER !== 'undefined' && (REFERENCE_MASTER.phase === 'uploading' || REFERENCE_MASTER.phase === 'loading'))) return;
    if(this._inflight){ this._queuedWhileInflight = true; return; }
    clearTimeout(this._timer);
    this._timer = setTimeout(()=>this.push(), 320);
  },

  async push(opts={}){
    if(this._pulling || !this.sessionToken || this._passwordBeforeWorkspace || (this._clinicalBusy && !opts.clinicalPreflight)) return;
    if(this.kvBlocked()){ this.holdWork(); return; }
    if(typeof REFERENCE_MASTER !== 'undefined' && (REFERENCE_MASTER.phase === 'uploading' || REFERENCE_MASTER.phase === 'loading')) return;
    if(this._inflight){
      this._queuedWhileInflight = true;
      return this._pushPromise || undefined;
    }
    this._pushPromise = this._runPush();
    try{ return await this._pushPromise; }
    finally{ if(!this._inflight) this._pushPromise = null; }
  },

  /* Best-effort legacy storage only. An empty current diff must not erase
     previously held work after a pull or failed replay. */
  holdWork(){
    const patches = this.patches();
    if(!patches.length) return 0;
    let username = null;
    try{ username = (typeof AUTH !== 'undefined' && AUTH.user && AUTH.user.username) || null; }catch(e){}
    // Retain an unowned, unreadable, different-owner or divergent box. Even
    // for the same username, a refreshed shadow or another tab can yield a
    // different diff. A replacement is safe only when it contains every old
    // patch unchanged (including duplicate occurrences). This check/write is
    // not atomic across tabs and does not prove account ownership or receipt.
    this._outboxBlocked = false;
    const read = this.readOutbox();
    if(read.status==='unavailable' || read.status==='invalid'){
      this._outboxStorageFailed=true;
      this._outboxBlocked=true;
      this.state='error';
      this.message='Browser-held work cannot be checked safely and was not replaced. Current changes may be lost if this page closes. Keep this browser data and contact an authorized administrator.';
      this.bump();
      return patches.length;
    }
    if(read.status==='available'){
      const previous = read.box;
      let containsPrevious=false;
      if(previous && username && previous.username===username){
        try{
          const counts=new Map();
          for(const patch of patches){const key=JSON.stringify(patch);counts.set(key,(counts.get(key)||0)+1);}
          containsPrevious=previous.patches.every(patch=>{
            const key=JSON.stringify(patch), n=counts.get(key)||0;
            if(!n)return false;
            counts.set(key,n-1);return true;
          });
        }catch(e){ containsPrevious=false; }
      }
      if(!containsPrevious){
        this._outboxStorageFailed=true;
        this._outboxBlocked=true;
        this.state='error';
        this.message='Existing browser work was not replaced. Not all current changes are in the held-work box; they may be lost if this page closes.';
        this.bump();
        return patches.length;
      }
    }
    this.outbox = Object.assign({}, this.outbox, {
      patches,
      rev: this.rev,
      savedAt: new Date().toISOString(),
      authFailed: false,
      username
    });
    this._outboxStorageFailed = !this.writeOutbox();
    if(this._outboxStorageFailed){
      this.state = 'error';
      this.message = 'Changes are not confirmed by the shared source and browser storage failed. They may be lost if this page closes; do not rely on this device to retain them.';
      this.bump();
    }
    return patches.length;
  },

  /* The generic endpoint has no durable per-operation receipts. Even an HTTP
     success with no refusals cannot prove that every held patch was applied,
     and replay after an unknown outcome can duplicate earlier writes. Keep
     legacy boxes unchanged and do not send them until a reviewed recovery
     protocol exists. This does not prevent normal pushes from resending a diff. */
  async attemptOutbox(){
    const box = this.loadOutbox();
    if(!box || !this.sessionToken) return false;
    this.state='error';
    this.message='Browser-held work has not been confirmed. Automatic recovery is paused; some changes may already be on the shared source. Keep this browser data and contact an authorized administrator for review. New work may not be retained.';
    this.bump();
    return false;
  },

  /* Indexed outcomes are response-local accounting, not durable receipts.
     Some newer hosts report processed rows whose resulting fields differ from
     the input. Older hosts do not supply that evidence. */
  validPatchAccounting(body,count){
    if(!Object.hasOwn(body,'results')) return !Object.hasOwn(body,'transformed') || (Array.isArray(body.transformed) && body.transformed.length===0);
    if(!Array.isArray(body.results) || body.results.length!==count || !Array.isArray(body.rejected) ||
       (Object.hasOwn(body,'transformed') && !Array.isArray(body.transformed))) return false;
    const refused=new Map(),changed=new Map();
    for(const row of body.rejected){
      if(!row || !Number.isSafeInteger(row.index) || row.index<0 || row.index>=count ||
         typeof row.reason!=='string' || !row.reason || refused.has(row.index)) return false;
      refused.set(row.index,row.reason);
    }
    for(const row of body.transformed||[]){
      if(!row || !Number.isSafeInteger(row.index) || row.index<0 || row.index>=count ||
         row.reason!=='server_changed_value' || refused.has(row.index) || changed.has(row.index))return false;
      changed.set(row.index,row.reason);
    }
    const seen=new Set();
    for(const row of body.results){
      if(!row || !Number.isSafeInteger(row.index) || row.index<0 || row.index>=count || seen.has(row.index)) return false;
      seen.add(row.index);
      if(refused.has(row.index)){
        if(row.status!=='rejected' || row.reason!==refused.get(row.index)) return false;
      }else if(changed.has(row.index)){
        if(row.status!=='transformed' || row.reason!==changed.get(row.index))return false;
      }else if(row.status!=='processed' || Object.hasOwn(row,'reason')) return false;
    }
    return seen.size===count;
  },

  /* Random, content-free identifiers avoid treating two distinct but identical
     edits as one operation. They are not stored durably and cannot resolve a
     lost response after reload: the existing unknown-outcome pause still wins.
     Never substitute Math.random or a weak content fingerprint. */
  _writeIdFor(){
    try{
      const c=typeof globalThis!=='undefined' && globalThis.crypto;
      if(!c || typeof c.getRandomValues!=='function')return '';
      const bytes=new Uint8Array(16);c.getRandomValues(bytes);
      return 'op-'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
    }catch(e){return '';}
  },

  async _runPush(){
    if(this._inflight || this._pulling || !this.sessionToken) return;
    if(typeof REFERENCE_MASTER !== 'undefined' && (REFERENCE_MASTER.phase === 'uploading' || REFERENCE_MASTER.phase === 'loading')) return;
    const pushToken=this.sessionToken;
    const sentShadow = this.captureShadow();
    const patches = this.patches();
    if(this.unconfirmedOutbox()){
      // A fresh opId cannot safely retry an earlier unknown outcome. Do not
      // transmit or overwrite the existing box; later edits may remain only
      // in memory and must be reported as such.
      if(patches.length) APPX.dirty = true;
      this._queuedWhileInflight=false;
      this.pauseUnconfirmedSync();
      return;
    }
    if(!patches.length){ APPX.dirty = false; return; }
    this._inflight = true;
    const before = this.state;
    if(this.state !== 'merge') { this.state='saving'; this.bump(); }
    /* A very large first patch is sent whole; the host caps nothing below 64 MB. */
    const chunk = 1200;
    let rev = this.rev, seenWriteRev = this.rev, merged = 0;
    // Generated synchronously before sending so the clinical preflight lock
    // cannot yield. When secure randomness is unavailable, omit opId entirely;
    // the legacy write has no receipt and uncertain work remains paused.
    const chunkIds = Array.from(
      { length: Math.ceil(patches.length / chunk) }, () => this._writeIdFor());
    try{
      for(let i=0;i<patches.length;i+=chunk){
        const slice = patches.slice(i, i+chunk);
        const r = await this._json('api/state', {
          method:'PUT', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({patches: slice, baseRev: this.rev,
                                ...(chunkIds[i / chunk] ? {opId:chunkIds[i / chunk]} : {}),
                                ts: new Date().toISOString()})
        });
        if(this.sessionToken!==pushToken){
          // The request may have committed, but the current workspace and
          // identity may now belong to someone else; do not rebase or hold it.
          this._unknownPushOutcome=true; this.markTransitionReview(); this._queuedWhileInflight=false;
          this.pauseUnconfirmedSync(); return;
        }
        if(!r.ok){
          this._unknownPushOutcome=true; this.markTransitionReview();
          /* A refusal is not permission to discard unsent work. _json already
             attempted to hold before ending a 401 session; do not recompute a
             diff after sign-out, when the current account may have changed. */
          const held = r.status === 401 && !this.sessionToken ? this.heldOutbox() : this.holdWork();
          // Do not immediately resend the whole diff from the finally block.
          // A prior chunk may already have committed without a durable receipt.
          this._queuedWhileInflight=false;
          this.state = 'error';
          this.message = ((r.body && r.body.error) || 'The shared online source refused the save') +
            (i>0 ? ' Earlier chunks may already have reached the shared source; review before retrying.' : '') +
            (held ? (this._outboxBlocked
              ? ' Existing browser work was not replaced; not all current unsaved changes are in the held-work box and they may be lost if this page closes.'
              : this._outboxStorageFailed
                ? ' Browser storage failed; unsaved changes may be lost if this page closes.'
                : ` ${held} change${held===1?' is':'s are'} held in browser storage, not confirmed on the shared source.`)
              : this._outboxStorageFailed ? ' Browser retention is not confirmed; unsaved changes may be lost if this page closes.' : '');
          this.bump(); this._inflight=false; return;
        }
        // A success status without the expected response is an unknown
        // outcome, not proof the server accepted the submitted changes.
        if(!r.body || !Number.isSafeInteger(r.body.rev) || r.body.rev <= seenWriteRev ||
           !Array.isArray(r.body.rejected) || !this.validPatchAccounting(r.body,slice.length)){
          this._unknownPushOutcome=true; this.markTransitionReview();
          const held=this.holdWork();
          this.state='error';
          this.message='The save response was incomplete; some changes may already be on the shared source. '+
            (this._outboxBlocked ? 'Existing browser work was not replaced; current changes may be lost if this page closes.'
              : held && !this._outboxStorageFailed ? 'Current changes were put in browser storage but are not confirmed.'
              : 'Browser retention is not confirmed; current changes may be lost if this page closes.');
          this._queuedWhileInflight=false;
          this.bump(); this._inflight=false; return;
        }
        // A mixed response is not a durable receipt for the other rows. A
        // transformed row was processed but is not equal to the input, so it
        // must not be mistaken for a refusal or blindly replayed either.
        if(r.body.rejected.length || (r.body.transformed||[]).length){
          this._unknownPushOutcome=true; this.markTransitionReview();
          this._queuedWhileInflight=false;
          const held=this.holdWork();
          APPX.dirty=true;
          this.state='error';
          this.message=(r.body.rejected.length?'Some changes were refused. ':'')+
            (r.body.rejected.some(row=>row.reason==='delete_history_review_required')?'A deletion was not saved; the shared deletion history needs authorized review. ':'')+
            ((r.body.transformed||[]).length?'Some processed values differ from what was sent. ':'')+
            (i+slice.length<patches.length?'Later batches were not sent. ':'')+
            'Earlier changes may already be on the shared source; sync is paused for review. '+
            (this._outboxBlocked ? 'Existing browser work was not replaced; current changes may be lost if this page closes.'
              : held && !this._outboxStorageFailed ? 'Current changes were put in browser storage for review, not confirmed.'
              : 'Browser retention is not confirmed; current changes may be lost if this page closes.');
          this.bump(); return;
        }
        // A PUT acknowledges our edits, not intervening remote revisions.
        seenWriteRev = r.body.rev;
        if(r.body.rev === rev+1) rev = r.body.rev;
        else if(r.body.rev > rev) this.pendingRemote = true;
        merged += (r.body.merged||0);
      }
      this.rev = rev;
      this.saved = new Date().toISOString();
      DB.db.meta = Object.assign({}, DB.db.meta, {serverRev:rev, serverSaved:this.saved});
      if(typeof DB.persistState === 'function') DB.persistState();
      else { try{ Store.set(DB.KEY, JSON.stringify(DB.db)); }catch(e){} }
      /* Commit ONLY the shadow that was actually transmitted so any concurrent
         local edits made while PUT /api/state was in flight remain queued! */
      this._shadow = sentShadow;
      this.lastPatchAt = this.saved;
      const remaining = this.patches();
      APPX.dirty = remaining.length > 0;
      this._retry = 0;
      this.lastMerged = merged;
      // A normal push cannot acknowledge an unrelated stored legacy box.
      const held = this.heldOutbox();
      this.state = held ? 'error' : merged ? 'merge' : 'connected';
      this.message = held ? 'The current changes were sent, but existing browser work has not been confirmed or removed. Review with an authorized administrator.'
        : merged ? `Saved · ${merged} overlapping field${merged===1?'':'s'} reconciled automatically`
        : 'Saved to the shared online source';
      this.bump();
      if(merged){
        const box = document.createElement('div');
        box.className = 'merge-note';
        box.innerHTML = `<b>${merged} overlapping field${merged===1?'':'s'}</b> were changed on two devices and reconciled automatically. Journal access is paused for privacy review; verify the resulting record.`;
        document.body.appendChild(box);
        setTimeout(()=>box.remove(), 7000);
      }
    }catch(e){
      if(this.sessionToken!==pushToken){
        this._unknownPushOutcome=true; this.markTransitionReview(); this._queuedWhileInflight=false;
        this.pauseUnconfirmedSync(); return;
      }
      this._retry++;
      this._unknownPushOutcome=true; this.markTransitionReview();
      // An exception can mean the server committed but the response was lost.
      // In particular, do not recursively retry due to a concurrent local edit.
      this._queuedWhileInflight=false;
      const held = this.holdWork();
      this.state='error';
      this.message = held && this._outboxBlocked
        ? 'The shared online source is unreachable. Existing browser work was not replaced; not all current unsaved changes are in the held-work box and they may be lost if this page closes.'
        : held && this._outboxStorageFailed
        ? 'The shared online source is unreachable and browser storage failed. Unsaved changes may be lost if this page closes.'
        : held
          ? `The shared online source is unreachable — ${held} change${held===1?' is':'s are'} held in browser storage, not confirmed on the shared source.`
          : 'The shared online source is unreachable. No shared save is confirmed; do not rely on this device to retain unsaved changes.';
      this.bump();
    }finally{
      this._inflight = false;
      if(before==='merge' && this.state==='saving') this.state='connected';
      if(this._queuedWhileInflight && this.sessionToken && !this._pulling && !this.kvBlocked()){
        this._queuedWhileInflight = false;
        // A refused row must not strand unrelated edits queued during the
        // request (for example, a clinician's personal accessibility settings).
        // The queued flag is consumed once; refusals alone never loop here.
        if(this.patches().length > 0) await this._runPush();
      }
    }
  },

  /* ---- live reads ------------------------------------------------------ */
  startPolling(){
    this.stopPolling();
    const base = this.pendingRemote ? 2000 : 10000;
    const backoff = Math.min(60000, base * Math.pow(2, Math.min(3, this._pollErrStreak || 0)));
    const quotaWait = this.kvBlocked() ? this._kvRetryAt - Date.now() : 0;
    this._poll = setInterval(()=>this.tick(), Math.max(backoff, quotaWait));
  },
  stopPolling(){ if(this._poll) clearInterval(this._poll); this._poll=null; },
  pollFailed(){
    const prevStreak = this._pollErrStreak || 0;
    this._pollErrStreak = Math.min(4, prevStreak + 1);
    if(this._poll && this._pollErrStreak !== prevStreak) this.startPolling();
  },

  async tick(){
    if(!this.sessionToken || this._inflight || this._pulling || this._clinicalBusy || this._ticking || document.hidden || this.kvBlocked()) return;
    this._ticking = true;
    const readToken=this.sessionToken;
    try{
      if(this.unconfirmedOutbox()){ this.pauseUnconfirmedSync(); return; }
      if(APPX.dirty){ await this.push(); }
      if(this.sessionToken!==readToken)return;
      // A failed push may have put work on hold. Do not follow it with a full
      // poll that could replace the unsaved in-memory workspace.
      if(this.unconfirmedOutbox()){ this.pauseUnconfirmedSync(); return; }
      if(this._inflight || this._pulling || !this.sessionToken || this.kvBlocked()) return;
      const r = await this._json(`api/state?since=${this.rev}`);
      if(this.sessionToken!==readToken)return;
      if(this.unconfirmedOutbox()){ this.pauseUnconfirmedSync(); return; }
      // Recognize rollback/installation mismatch even if the user typed while
      // this poll was in flight. Do not refresh or send those new edits.
      if(r && r.status===409 && r.body?.code==='revision_ahead'){ this.pauseRevisionAhead(); return; }
      if(r && r.ok && r.body){
        if(!Number.isSafeInteger(r.body.rev) || r.body.rev<0 || (r.body.unchanged && r.body.rev>this.rev)){
          this.pauseRevisionUnverified(); return;
        }
        if(r.body.rev<this.rev){ this.pauseRevisionAhead(); return; }
      }
      if(this.hasPendingLocal()){ this.pendingRemote=true; return; }
      if(!r || !r.ok || !r.body){
        this.pollFailed();
        return;
      }
      if(this._pollErrStreak){
        this._pollErrStreak = 0;
        if(this._poll) this.startPolling();
      }
      if(r.body.unchanged){
        if(this.state !== 'connected' && this.state !== 'merge'){
          this.state = 'connected';
          this.message = 'Connected to the shared online source';
          this.bump();
        }
        return;
      }
      if(Array.isArray(r.body.patches)){
        this.applyPatchList(r.body.patches);
        this.rev = r.body.rev; this.saved = r.body.saved;
        DB.db.meta = Object.assign({}, DB.db.meta, {serverRev:r.body.rev, serverSaved:r.body.saved});
        if(typeof DB.persistState === 'function') DB.persistState();
        this.reconcileCalls();
        this.softRefresh();
        return;
      }
      if(r.body.partial){
        this.applyDelta(r.body);
        this.rev = r.body.rev; this.saved = r.body.saved;
        DB.db.meta = Object.assign({}, DB.db.meta, {serverRev:r.body.rev, serverSaved:r.body.saved});
        this.reconcileCalls();
        this.softRefresh();
        return;
      }
      if(r.body.db){
        /* CRITICAL: Never pass a split base snapshot with pagedCollections directly
           into adoptRemote(), or large paged arrays (patients/visits/pdcas) get wiped! */
        if(Array.isArray(r.body.pagedCollections) && r.body.pagedCollections.length > 0){
          const ok = await this.pullFull({ minRev: r.body.rev || 0 });
          if(ok) this.softRefresh();
          return;
        }
        if(this.adoptRemote(r.body.db, r.body.rev, r.body.saved)) this.softRefresh();
        return;
      }
    }catch(e){
      /* Dropped connections back off just like HTTP failures. A slow poll must
         also finish before another tick can start. */
      this.pollFailed();
    }finally{
      this._ticking = false;
    }
  },

  /* A command acknowledgement is NOT a full snapshot. Rebase only those
     exact rows against their confirmed shadow, preserving unrelated dirty
     rows and edits made while the command was in flight. The command never
     clears an outbox or advances past unseen remote revisions. */
  applyCommandPatches(patches){
    const protectedPatient=new Set(['status','careCycleId','cycleStartedAt','enrolledAt','enrolDate','enrolledBy','enrolledDecisionAt',
      'enrolmentOfficeConfirmed','discharge','dischargedAt','dischargedBy','dischargeEvidence','assessmentKind','intake','carePlan',
      'countyId','areaId','nationalId','dischargeSummary','dischargeProtocol','dischargeRecommendation','dischargeReferral']);
    for(const patch of patches||[]){
      if(!patch||typeof patch.c!=='string')continue;
      if(['settings','personalPrefs','audit'].includes(patch.c)){this.applyPatchList([patch]);continue;}
      const col=DB.db[patch.c]=Array.isArray(DB.db[patch.c])?DB.db[patch.c]:[];
      const i=col.findIndex(r=>r?.id===patch.id),local=i<0?{}:col[i];
      let before={};try{before=JSON.parse(this._shadow[patch.c]?.[patch.id]||'{}');}catch(e){}
      const map=this._shadow[patch.c]=this._shadow[patch.c]||{};
      if(patch.del){if(i>=0)col.splice(i,1);delete map[patch.id];continue;}
      const server={...before,...patch.set,id:patch.id};
      for(const k of Object.keys(server))if(server[k]===null)delete server[k];
      const rebased={...server};
      const owned=(typeof CARE_WORKFLOW!=='undefined'&&CARE_WORKFLOW.OWNED.includes(patch.c))||
        (typeof DEVOTION_RULES!=='undefined'&&DEVOTION_RULES.OWNED.includes(patch.c));
      // A local deletion of an ordinary row is still pending, even if that
      // same row was updated remotely. Clinical history is never deleted.
      if(!owned&&patch.c!=='patients'&&i<0&&Object.hasOwn(map,patch.id)){map[patch.id]=JSON.stringify(server);continue;}
      const newCycle=patch.c==='patients'&&server.careCycleId&&server.careCycleId!==before.careCycleId;
      for(const k of owned?[]:new Set([...Object.keys(before),...Object.keys(local)])){
        if(k==='id'||patch.c==='patients'&&protectedPatient.has(k)||newCycle&&['clinical','baselineWeightKg','master','programDays','plannedDays'].includes(k))continue;
        if(JSON.stringify(local[k])!==JSON.stringify(before[k])){
          if(local[k]===undefined)delete rebased[k];else rebased[k]=local[k];
        }
      }
      if(i<0)col.push(rebased);else col[i]=rebased;
      map[patch.id]=JSON.stringify(server);
    }
  },

  applyPatchList(patches){
    if(!DB.db || !Array.isArray(patches)) return;
    for(const p of patches){
      if(!p || typeof p.c !== 'string') continue;
      if(p.c === 'settings'){
        if(p.set && p.set.value && typeof p.set.value === 'object'){
          DB.db.settings = Object.assign({}, DB.db.settings || {}, p.set.value);
          this._shadow.__settings = { settings: JSON.stringify(DB.db.settings) };
          if(typeof WTHEME !== 'undefined' && typeof WTHEME.syncCustomThemes === 'function') WTHEME.syncCustomThemes();
        }
        continue;
      }
      if(p.c === 'personalPrefs'){
        if(p.id && p.set && typeof p.set === 'object'){
          DB.db.personalPrefs = DB.db.personalPrefs || {};
          DB.db.personalPrefs[p.id] = Object.assign({}, DB.db.personalPrefs[p.id] || {}, p.set);
          this._shadow.__personalPrefs = this._shadow.__personalPrefs || {};
          this._shadow.__personalPrefs[p.id] = JSON.stringify(DB.db.personalPrefs[p.id]);
        }
        continue;
      }
      if(p.c === 'audit'){
        DB.db.audit = Array.isArray(DB.db.audit) ? DB.db.audit : [];
        if(p.set && !DB.db.audit.some(a => a && a.hash === p.set.hash && a.seq === p.set.seq)){
          DB.db.audit.push(p.set);
        }
        this._shadow.__auditLen = DB.db.audit.length;
        continue;
      }
      // Delta reads and response-loss replays use the same exact-row rebase
      // as command acknowledgements. Rebasing an entire touched collection
      // would silently acknowledge unrelated home visits typed meanwhile.
      this.applyCommandPatches([p]);
    }
    if(typeof AUTH !== 'undefined' && AUTH.user && Array.isArray(DB.db.users)){
      const updatedSelf = DB.db.users.find(u => u && (u.id === AUTH.user.id || String(u.username||'').toLowerCase() === String(AUTH.user.username||'').toLowerCase()));
      if(updatedSelf) AUTH.user = updatedSelf;
    }
  },

  applyDelta(body){
    const touched = new Set();
    for(const [c, records] of Object.entries(body.collections||{})){
      for(const rec of records)this.applyCommandPatches([{c,id:rec.id,set:rec}]);
      touched.add(c);
    }
    for(const [c, ids] of Object.entries(body.removed||{})){
      this.applyCommandPatches(ids.map(id=>({c,id,del:true})));
      touched.add(c);
    }
    if(typeof DB.persistState === 'function') DB.persistState();
    else { try{ Store.set(DB.KEY, JSON.stringify(DB.db)); }catch(e){} }
    return touched;
  },

  /* Redraw only when it is safe. A form in progress is never wiped. */
  softRefresh(){
    const editing = (()=>{
      const a = document.activeElement;
      if(!a) return false;
      const tag = (a.tagName||'').toUpperCase();
      return ['INPUT','TEXTAREA','SELECT'].includes(tag) || !!document.querySelector('.modal-back');
    })();
    if(editing){ this.pendingRemote = true; this.bump(); return; }
    this.pendingRemote = false;
    this.state = this.state==='merge' ? 'merge' : 'connected';
    this.message = 'Updated from the shared online source';
    this.bump();
    try{ render(); }catch(e){}
  },
  flushPending(){
    if(this.pendingRemote){ this.pendingRemote = false; try{ render(); }catch(e){} }
  },
  /* An answered, declined or ended call must reach the other person without a
     refresh: the same reconciliation runs after every adopted remote change. */
  reconcileCalls(){
    try{ if(typeof CALLING!=='undefined' && CALLING.reconcile) CALLING.reconcile(); }catch(e){}
  },

  bump(){
    APPX.sync = {state:this.state, rev:this.rev, saved:this.saved, message:this.message, latency:this.latency, merged:this.lastMerged};
    try{ const el=document.querySelector('[data-sync-chip]'); if(el) el.outerHTML = this.chip(); }catch(e){}
    try{ if(typeof LIVE !== 'undefined' && typeof LIVE.syncFromHost === 'function') LIVE.syncFromHost(); }catch(e){}
  },

  label(){
    /* The chip must never read "unconfirmed" while work is actually held: the
       clinic needs to know whether a visit is safely on the shared record or
       waiting here. */
    if(this.outboxReadRisk()) return 'Browser work cannot be checked';
    if(this._outboxStorageFailed) return 'Unsaved work at risk';
    if(this.heldOutbox() > 0) return 'Held on this device';
    if(this._unknownPushOutcome) return 'Save outcome unconfirmed';
    if(this.transitionReviewPending()) return 'Session work unconfirmed';
    if(this.offline()) return 'Offline on this device';
    if(this.state==='device') return 'Offline/static mode';
    return ({ idle:'Connecting', probing:'Connecting', connected:'Shared online source', device:'Offline/static mode',
      saving:'Saving', merge:'Reconciled', error:'Online save unconfirmed' })[this.state] || 'Unknown';
  },
  tone(){
    if(this.unconfirmedOutbox()) return 'crit';
    if(this.offline()) return 'warn';
    if(this.state==='connected'||this.state==='merge') return 'ok';
    if(this.state==='saving'||this.state==='probing'||this.state==='idle') return 'neutral';
    if(this.state==='device') return 'warn';
    return 'crit';
  },
  /* True when the browser itself says the device has no network. The service
     worker can still serve the cached shell, so the console keeps working; the
     point of this flag is that nothing is claimed as shared until it is. */
  offline(){ try{ return typeof navigator!=='undefined' && navigator.onLine === false; }catch(e){ return false; } },
  detail(){
    if(this.outboxReadRisk()) return 'Browser-held work cannot be checked. Do not clear browser data; contact an authorized administrator. Current changes may be lost if this page closes.';
    if(this._outboxStorageFailed) return 'Browser storage failed to retain all unsaved work; it may be lost if this page closes. Shared receipt is not confirmed.';
    if(this._unknownPushOutcome && !this.heldOutbox()) return 'The previous save outcome is unconfirmed and sync is paused. Keep this page and browser data; contact an authorized administrator. Some changes may already be on the shared source.';
    if(this.transitionReviewPending() && !this.heldOutbox()) return 'Work during a session change may not be confirmed. Keep this browser data and contact an authorized administrator; do not assume it was saved.';
    if(this.offline()) return 'No network. Secure offline clinical access is not available; do not rely on this device to retain or sync clinical work.';
    if(this.heldOutbox() > 0 && this.state!=='error') return 'Browser-held work is unconfirmed and automatic recovery is paused. Keep this browser data and contact an authorized administrator; some changes may already be on the shared source.';
    if(this.state==='connected') return `Revision ${this.rev} · live`;
    if(this.state==='merge') return `Revision ${this.rev} · ${this.lastMerged} field(s) reconciled`;
    if(this.state==='saving') return 'Writing to the online source';
    if(this.state==='device') return this.available() ? 'Online source unavailable — no shared save is claimed' : 'Offline/static mode — local records only';
    if(this.state==='error'){
      const held = this.heldOutbox();
      if(held) return this.message || `${held} change${held===1?' is':'s are'} in browser storage; shared receipt is not confirmed.`;
      if(this.offline()) return 'This device has no network. Records stay here until it reconnects.';
      return this.message;
    }
    if(this.state==='idle' && this.offline()) return 'This device has no network. Records stay here until it reconnects.';
    return this.message || 'Checking the shared online source';
  },
  /* Called when connectivity returns. Legacy held work is not replayed. */
  async retryNow(){
    if(!this.sessionToken || !this.available() || this._inflight || this._pulling) return false;
    if(this.unconfirmedOutbox()){ this.pauseUnconfirmedSync(); return false; }
    try{
      if(APPX.dirty) await this.push();
      await this.attemptOutbox();
      await this.tick();
      this.startPolling();
      return true;
    }catch(e){ return false; }
  },
  chip(){
    const t = this.tone();
    const cls = t==='ok'?'b-ok':t==='warn'?'b-warn':t==='crit'?'b-crit':'b-neutral';
    return `<button class="sync-chip" data-act="open-sync" data-sync-chip title="${esc(this.detail())}">
      <span class="badge ${cls} nodot">${esc(this.label())}</span>
      <span class="xs muted sync-detail">${esc(this.detail())}</span></button>`;
  },

  /* ---- administrator operations --------------------------------------- */
  async rollback(rev, reason){
    const r = await this._json('api/rollback', {method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({toRev:rev, reason})});
    if(r.ok){ await this.pullFull(); }
    return {ok:r.ok, error:r.body.error, rev:r.body.rev};
  },
  async credentialList(){
    const r = await this._json('api/credentials');
    return r.ok ? (r.body.accounts||[]) : [];
  }
};

/* ---------------------------------------------------------------- panel */
function openSyncModal(){
  const s = SYNC;
  const cls = s.tone()==='ok'?'b-ok':s.tone()==='warn'?'b-warn':s.tone()==='crit'?'b-crit':'b-neutral';
  let body = `<div class="spread" style="margin-bottom:12px">
      <span class="badge ${cls}">${esc(s.label())}</span>
      <span class="small muted">${esc(s.detail())}</span></div>`;
  body += `<div class="sync-row"><span>Shared revision</span><b class="mono">${s.rev}</b></div>
    <div class="sync-row"><span>Round trip</span><b>${s.latency!=null? s.latency+' ms':'—'}</b></div>
    <div class="sync-row"><span>Last confirmed save</span><b>${esc((s.saved||'not yet').replace('T',' ').slice(0,19))}</b></div>
    <p class="small muted" style="margin:10px 0 0;text-align:left">Every PC, tablet and other client reads the same
    shared online source. Edits made on two clients are merged field by field by the online service; when both clients change the
    <b>same</b> field the later edit may be kept and recorded in the merge journal, whose access is paused for privacy review. Offline drafts and held work are not a secure or lossless clinical vault; reconnect and verify the server accepted each change.</p>`;
  if(s.state==='device'){
    body += `<div class="alert warn" style="margin-top:12px">${ic('wifi',16)}<div><b>Offline/static mode</b>
      <span class="small">This local mode is not an approved secure clinical vault and does not provide managed-device enforcement or a shared save. Use synthetic demonstration data only.</span></div></div>
      <button class="btn btn-primary btn-sm" style="margin-top:10px" data-act="sync-retry">Check again</button>`;
  }
  if(s.state==='error'){
    body += `<div class="alert crit" style="margin-top:12px">${ic('alert',16)}<div><b>${esc(s.message)}</b>
      <span class="small">No shared save is claimed while the online source is unavailable. Reconnect and retry before treating a browser change as confirmed.</span></div></div>
      <button class="btn btn-primary btn-sm" style="margin-top:10px" data-act="sync-retry">Retry now</button>`;
  }
  openModal({title:'Shared online source', narrow:true, body,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>
      <button class="btn btn-ghost" data-act="go" data-v="mergejournal">Merge journal</button>`});
}

/* Global diagnostic entries can contain confidential values. Do not display
   previously fetched rows while access and per-record scope are reviewed. */
function renderMergeJournal(user){
  if(!RBAC.has(user,'system.audit') && !RBAC.has(user,'audit.view')) return deniedPanel('system.audit');
  return pageHead('Merge journal','Diagnostic access is temporarily paused for privacy review.') +
    `<div class="card"><div class="card-b"><div class="alert warn">${ic('alert',16)}<div><b>Journal unavailable</b><span class="small">Existing entries are retained on the host, but cannot be reviewed here until an authorized access path is in place. This does not mean there are no conflicts; verify affected records through an approved process.</span></div></div></div></div>`;
}

/* Location sharing is paused until purpose, authorization, consent, retention
   and access are reviewed. Do not delete older data or promise its removal. */
const PRESENCE = {
  async locate(){
    return {ok:false, error:'Location sharing is paused pending privacy review.'};
  },
  mark(user, loc){
    // Compatibility entry point: never persist coordinates or overwrite an
    // existing presence record while location handling is under review.
    if(!user || loc) return;
  },
  online(user){
    const p = (DB.db.presence||{})[user.id];
    if(!p) return false;
    return (Date.now() - new Date(p.at).getTime()) < 12*60000;
  }
};
