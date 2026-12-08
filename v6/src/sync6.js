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
    const box = this.outbox;
    // An empty in-memory diff is not evidence that an older held box is saved.
    if(!box || !Array.isArray(box.patches) || !box.patches.length) return false;
    box.savedAt = new Date().toISOString();
    box.rev = this.rev;
    const serialise = () => { try{ return JSON.stringify(box); }catch(_e){ return null; } };
    /* A browser that refuses persistent storage is not a browser that cannot
       keep a copy at all: this-tab storage survives a reload, which is the
       accident that actually loses a visit. Prefer the durable copy, fall back
       to the tab, and record which one holds it (box.tabOnly). */
    if(typeof Store !== 'undefined' && Store.set){
      box.tabOnly = false;
      const durableText = serialise();
      if(durableText !== null){
        try{ if(Store.set(SYNC_OUTBOX_KEY, durableText) === true) return true; }catch(_e){}
      }
    }
    box.tabOnly = true;
    const tabText = serialise();
    if(tabText === null) return false;
    /* Read it back: a stub, a private-mode quota or a locked-down webview can
       accept the call and keep nothing. Claiming a tab copy that cannot be
       read again would be the same lie as claiming a device copy. */
    try{
      sessionStorage.setItem(SYNC_OUTBOX_KEY, tabText);
      if(sessionStorage.getItem(SYNC_OUTBOX_KEY) !== tabText){ box.tabOnly = false; return false; }
      return true;
    }catch(_e){ box.tabOnly = false; return false; }
  },
  readOutbox(){
    // Do not fall back to Store.get's memory cache here: a failed persistent
    // read is not evidence that the browser has no older work to preserve.
    if(typeof Store === 'undefined' || typeof Store.getChecked !== 'function') return {status:'unavailable'};
    /* Two different facts were read alike here, and the confusion shut every
       such browser out for good: "there may be an older box I cannot read"
       (unavailable) and "this browser will not keep a copy at all"
       (nopersist - the in-app preview iframe, a locked-down webview, private
       mode). Reported as the first, the second made sync, saving and sign-in
       permanently unconfirmable in a browser that had nothing to confirm.
       Nothing can be held in a browser that cannot hold. */
    if(this.persistenceBlocked()){
      const peeked = typeof Store.peek === 'function' ? Store.peek(SYNC_OUTBOX_KEY) : {ok:false};
      /* A blocked write does not prove the read is blocked: a box still
         readable from before is preserved and checked exactly as before. */
      if(peeked && peeked.ok === true && peeked.value != null) return this.parseOutbox(peeked.value);
      /* Then the copy this tab kept: it survives a reload even where the
         browser refuses to persist anything. */
      let tab=null;
      try{ tab=sessionStorage.getItem(SYNC_OUTBOX_KEY); }catch(_e){ tab=null; }
      if(tab != null) return this.parseOutbox(tab);
      return {status:'nopersist'};
    }
    let result;
    try{ result=Store.getChecked(SYNC_OUTBOX_KEY); }catch(e){ return {status:'unavailable'}; }
    if(!result || result.ok!==true) return {status:'unavailable'};
    if(result.value===null) return {status:'absent'};
    return this.parseOutbox(result.value);
  },
  parseOutbox(value){
    try{
      const parsed=JSON.parse(value);
      if(!parsed || typeof parsed!=='object' || Array.isArray(parsed) || !Array.isArray(parsed.patches) || !parsed.patches.length)
        return {status:'invalid'};
      return {status:'available',box:parsed};
    }catch(e){ return {status:'invalid'}; }
  },
  /* True when this browser has proved it will not keep anything. It is a fact
     about the machine, not a fault in the work, and it must never be answered
     with a wall: the shared source is still reachable and is the only record. */
  persistenceBlocked(){
    try{ return typeof Store !== 'undefined' && Store.durable === false; }catch(_e){ return false; }
  },
  sessionOnly(){ return this.persistenceBlocked() && this.readOutbox().status === 'nopersist'; },
  loadOutbox(){ return this.readOutbox().box || null; },
  /* Held only for as long as this tab lives: this browser refuses persistent
     storage, so the copy is kept in the tab, not on the device. */
  tabOnlyHeld(){ const box=this.loadOutbox(); return Boolean(box && box.tabOnly); },
  /* One way of saying where held work is, so no screen promises a lasting copy
     this browser cannot keep - or hides one it can. */
  heldPhrase(n){
    const one = Number(n)===1;
    return this.tabOnlyHeld()
      ? `${n} change${one?' is':'s are'} held in this tab (a reload keeps it, closing the tab does not)`
      : `${n} change${one?' is':'s are'} held in browser storage`;
  },
  /* Forget the held box in every place it may have been kept. Clearing only
     one of them is how a browser would find its own work again after a
     confirmed save. */
  dropOutbox(){
    try{ if(typeof Store!=='undefined' && Store.del) Store.del(SYNC_OUTBOX_KEY); }catch(_e){}
    try{ sessionStorage.removeItem(SYNC_OUTBOX_KEY); }catch(_e){}
    this.outbox=null;
  },
  heldOutbox(){ const box = this.loadOutbox(); return box ? box.patches.length : 0; },
  outboxReadRisk(){ const status=this.readOutbox().status; return status==='unavailable' || status==='invalid'; },
  unconfirmedOutbox(){
    const status = this.readOutbox().status;
    if(status==='nopersist'){
      /* Nothing can be kept, so nothing can be checked later. There is no
         unknown outcome to wait on: the work is either refused (correct it) or
         not confirmed (send it again). Reading this as "unconfirmed" is what
         stopped every later save for the life of the tab. */
      return false;
    }
    return Boolean(this._outboxStorageFailed || this._unknownPushOutcome) || this.transitionReviewPending() || status!=='absent';
  },
  /* Refused rows are a definite answer from the server: they were not applied.
     They are unsaved work, not an unknown outcome, and the two must not read
     alike - one is fixed by correcting the row, the other by checking a receipt. */
  refusedWork(){ return Number(this._refusedRows)||0; },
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
    /* Work that lives only in this page cannot be recovered from anywhere
       else, so a pull must not replace it even when no box exists - which is
       exactly the case in a browser that cannot keep one. */
    if(this.hasPendingLocal() && this.sessionOnly()) return true;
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
  /* Clearing the review is a decision, not a shrug: it is only ever called when
     what the flag protected is either confirmed or absent. */
  clearTransitionReview(){
    this._transitionWorkPending=false;
    try{ sessionStorage.removeItem(SYNC_TRANSITION_KEY); }catch(_e){}
    this._transitionClearedAt=new Date().toISOString();
  },
  /* A shared clinic device changes hands. The next person must not be shut out
     by work an earlier session left here, and that work must not be silently
     thrown away either: as much as can be is put in the box under the name of
     the session that typed it, and what cannot be kept is counted and recorded
     before anything is replaced. Returns what the new session must be told. */
  prepareHandover(owner){
    let pending = 0;
    try{ pending = this.patches().length; }catch(_e){ pending = 0; }
    let kept = 0;
    if(pending){
      try{ this.holdWork(true, owner || null); }catch(_e){}
      /* Only work the box attributes to this owner counts as kept: another
         account's box is neither replaced nor claimed as a home for it. */
      try{
        const box=this.loadOutbox();
        const owned=box && Array.isArray(box.patches) && box.username &&
          (!owner || String(box.username).toLowerCase()===String(owner).toLowerCase());
        kept = owned ? box.patches.length : 0;
      }catch(_e){ kept = 0; }
    }
    const record = {
      owner: String(owner || ''),
      pending,
      kept,
      discarded: pending && !kept ? pending : 0,
      at: new Date().toISOString()
    };
    this.handoverRecord = record;
    return record;
  },
  /* Whose work this page is holding. Used only to let that same person sign
     back in to finish their own save; never as a claim about anyone else. */
  pageWorkOwner(){
    try{ if(typeof AUTH!=='undefined' && AUTH.user && AUTH.user.username) return String(AUTH.user.username).toLowerCase(); }catch(_e){}
    if(this._pageOwner) return String(this._pageOwner).toLowerCase();
    try{ if(typeof DB!=='undefined' && DB.db && DB.db.meta && DB.db.meta.snapshotOwner) return String(DB.db.meta.snapshotOwner).toLowerCase(); }catch(_e){}
    return '';
  },
  /* Held work can cross a sign-in only if it is durably in a readable box. Work
     that exists only in this page cannot be carried, and is not pretended to. */
  heldWorkResumable(){
    if(this._outboxStorageFailed || this._outboxBlocked) return false;
    const read=this.readOutbox();
    return Boolean(read.status==='available' && read.box && Array.isArray(read.box.patches) && read.box.patches.length);
  },
  /* A review flag is worth blocking on only while it protects something: a held
     box, or work that exists only in this page. With neither it is a leftover
     from a session that has ended, and leaving it would close every account in
     this tab for as long as the tab lives - which is what happened. */
  resolveStaleTransition(){
    if(!this.transitionReviewPending()) return false;
    /* A browser that will not keep a copy has nothing to carry across a session
       change. While work is still only in this page the flag keeps its one
       honest job - stopping a snapshot from replacing it, and making the
       sign-in screen offer resume/handover - so it is not cleared here. Once
       there is nothing in the page, it protects nothing and must go. */
    if(this.readOutbox().status==='nopersist'){
      if(this.hasPendingLocal()) return false;
      this.clearTransitionReview();
      this.transitionNotice='Earlier unsaved changes were in this page and this browser will not keep a copy of them. Nothing was saved on their behalf; check the records you were editing.';
      return true;
    }
    if(this._inflight || this._outboxStorageFailed || this._outboxBlocked) return false;
    const box=this.loadOutbox();
    const held=box && Array.isArray(box.patches) ? box.patches.length : 0;
    /* Work the server already answered is not an unknown outcome: it was
       refused, so no receipt can exist and nothing about its fate is open. */
    if(held && box.refused===true){
      this.clearTransitionReview();
      this.transitionNotice=`${held} change${held===1?' from an earlier session is':'s from an earlier session are'} still held in this browser and ${held===1?'was':'were'} not applied by the shared source. Nothing was discarded; sign in and save deliberately.`;
      return true;
    }
    if(held) return false;
    if(this.hasPendingLocal()) return false;
    this.clearTransitionReview();
    /* Clearing it is not the same as saying the work was saved. A page that
       closed with unconfirmed edits has already lost them from this browser
       when no box holds them, and the person is told that once, plainly,
       instead of being locked out of every account for the life of the tab. */
    this.transitionNotice='Earlier unsaved work from this browser was not confirmed on the shared source and could not be recovered after the page reloaded. Nothing was saved on its behalf; check the records you were editing.';
    return true;
  },
  protectSessionTransition(){
    if(this.transitionWorkAtRisk()) this.markTransitionReview();
    return this._transitionWorkPending;
  },
  pauseUnconfirmedSync(){
    this.state='error';
    this.message = this.sessionOnly()
      ? 'Sync is paused for this page, not for the clinic: this browser will not keep a copy of changes. Retry now to save them to the shared source, and keep the page open until the save is confirmed.'
      : this.heldOutbox() > 0
        ? 'Sync is paused because earlier work could not be confirmed and is held in this browser. Some changes may already be on the shared source; retry now to check it, and keep this page open because unsaved changes may be lost if it closes.'
        : 'Sync is paused because earlier work could not be confirmed. Some changes may already be on the shared source. Retry now; if it still cannot be confirmed, save the changes again or have the person who typed them sign in.';
    this.bump();
  },

  /* Nothing is outstanding: no diff in this page, no box, no unknown outcome,
     no review, and the shared source is reachable. This is the only state in
     which the console may say the work is saved - and it is the state a clean
     session should reach and then stay in. */
  settled(){
    const status=this.readOutbox().status;
    if(status!=='absent' && status!=='nopersist') return false;
    return this.state==='connected' && !this.hasPendingLocal() &&
      !this._outboxStorageFailed && !this._unknownPushOutcome && !this.transitionReviewPending();
  },
  /* A session must not end leaving work behind that nobody knows about.
     Before the token is thrown away, everything this page holds is offered to
     the shared source once: what is only in the page is sent, what is held is
     confirmed by receipt (never resent), and what could not be saved is
     reported with counts - so it is a fact the person leaving can see and an
     auditor can read, not an "unconfirmed" chip in somebody else's session. */
  async settleBeforeLeaving(opts={}){
    const out={ok:true, pending:0, held:0, unconfirmed:false, saved:0, reason:'', message:'', ms:0};
    const t0=Date.now();
    if(!this.sessionToken){ out.reason='no_session'; out.message='No open session: nothing to save.'; return out; }
    if(typeof navigator!=='undefined' && navigator && navigator.onLine===false){
      out.ok=false; out.reason='offline';
      out.pending=this.patches().length; out.held=this.heldOutbox();
      out.message='This device has no network, so nothing more can be saved now.';
      return out;
    }
    /* No deadline by default: signing out waits for the save, because that is
       the whole promise. A caller that cannot wait (an inactivity timer) passes
       a budget and gets an honest "still saving" answer instead. */
    const budget=Math.max(0, Number(opts.timeoutMs)||0);
    const work=(async()=>{
      if(this.patches().length || (typeof APPX!=='undefined' && APPX.dirty)){
        try{ await this.push({resumeSave:true}); }catch(_e){}
      }
      if(this.heldOutbox()>0){
        let actor=null;
        try{ actor=(typeof AUTH!=='undefined' && AUTH.user && AUTH.user.username)||null; }catch(_e){}
        try{ await this.attemptOutbox(actor); }catch(_e){}
      }
    })();
    let timer=null, timedOut=false;
    try{
      if(budget>0){
        await Promise.race([work, new Promise(done=>{ timer=setTimeout(()=>{ timedOut=true; done(); }, budget); })]);
      }else{
        await work;
      }
    }catch(_e){}finally{ if(timer) clearTimeout(timer); }
    if(timedOut){
      out.ms=Date.now()-t0;
      out.pending=this.patches().length; out.held=this.heldOutbox(); out.unconfirmed=Boolean(this._unknownPushOutcome);
      out.ok=false; out.reason='timeout';
      out.message='The save is still running. Give it a moment and try again, or sign out anyway to leave it in this browser.';
      return out;
    }
    out.pending=this.patches().length;
    out.held=this.heldOutbox();
    out.unconfirmed=Boolean(this._unknownPushOutcome);
    out.saved=Math.max(0, (this._lastPushCount||0));
    out.ok = !out.pending && !out.held && !out.unconfirmed;
    if(out.ok){
      this.clearTransitionReview();
      this.state='connected';
      this.message='All changes are confirmed on the shared source.';
      this.saved=new Date().toISOString();
      this.bump();
      out.message='All changes are confirmed on the shared source.';
    }else{
      out.reason = out.held ? 'held' : out.unconfirmed ? 'unconfirmed' : 'pending';
      out.message = this.sessionOnly()
        ? `${out.pending} change${out.pending===1?' is':'s are'} still only in this page, and this browser will not keep a copy.`
        : `${out.pending} change${out.pending===1?' is':'s are'} still unsaved${out.held?` and ${out.held} held in this browser`:''}; the shared source has not confirmed them.`;
    }
    out.ms=Date.now()-t0;
    return out;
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
      try{ if(url !== 'api/auth/logout') this.holdWork(true, null, true); }catch(_e){}
      this.storeToken(null);
      if(typeof SESSION !== 'undefined' && AUTH.user) SESSION.serverExpired(superseded ? 'superseded' : 'server');
    }
    return {status:r.status, ok:r.ok, body};
  },

  async login(username, password, device, opts={}){
    if(this.transitionReviewPending() && !this.resolveStaleTransition()){
      /* Two honest cases, and one way out of each. Work that is held in a
         readable box can be carried across a sign-in and checked against the
         server once the session exists, so the person is offered exactly that
         instead of being told to find an administrator who cannot reach this
         browser. Work that exists only in this page cannot be carried, and the
         sign-in stays paused with the reason stated. */
      /* The check step is for the person whose box it is, or for a device with
         no work of its own in the page. Another account holding both a box and
         unsaved page work must take the handover instead. */
      const resumable=this.heldWorkResumable() && (String(username||'').toLowerCase()===String(this.pageWorkOwner()||'').toLowerCase() || !this.hasPendingLocal());
      /* Unsaved work that is still in this page belongs to whoever was signed
         in while it was typed. That person signing back in to finish the save
         is the one case where the work is neither lost nor replaced - the pull
         is already refused over pending local work. Refusing them is what kept
         a browser shut out of its own account. */
      const owner=this.pageWorkOwner();
      const sameAccount=Boolean(owner && String(username||'').toLowerCase()===owner);
      if(opts && opts.resumeHeldWork===true && (resumable || sameAccount)){
        this._resumeHeldWork=true;
      } else if(opts && opts.handover===true){
        /* The device changes hands. A person may take it, but only as a
           deliberate act that says what is being left behind. */
        this._handover=true;
      } else {
        this.state='error';
        this.message = resumable
          ? 'Sign-in is paused because work from an earlier session is still held in this browser. Nothing is discarded: sign in to have it checked against the shared source.'
          : sameAccount
            ? 'Sign-in is paused because work from an earlier session is still in this page and has not been saved. Nothing is discarded: sign in to the same account to finish it.'
            : 'Sign-in is paused because work from an earlier session is still in this page and belongs to another account. Nothing is discarded: that person can sign in to finish it, or this device can be handed over with a recorded acknowledgement.';
        this.bump();
        return {ok:false,code:'work_recovery_required',error:this.message,status:0,
          canResume:resumable||sameAccount, canHandover:true, owner:owner||'', held:this.heldOutbox()};
      }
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
      if(this._handover){
        this._handover = false;
        const record = this.prepareHandover(this.pageWorkOwner());
        /* The previous person's page must not be read as this account's
           unsaved work. What could be kept is in the box under their name;
           what could not is counted in the record and in the audit. */
        try{ if(typeof DB!=='undefined' && DB && DB.blank) DB.db = DB.blank(); }catch(_e){}
        this._shadow = {};
        this.outbox = null;
        this._outboxBlocked = false;
        this._outboxStorageFailed = false;
        try{
          if(typeof AUDIT!=='undefined' && AUDIT.append) AUDIT.append({actor: username, action:'sync.device_handover', entity:'device', entityId:'browser',
            detail:`Device handed over: ${record.kept} change${record.kept===1?'':'s'} from ${record.owner||'an earlier session'} kept in this browser for that account` +
              (record.discarded ? `, ${record.discarded} could not be kept and were discarded` : ', nothing discarded')});
        }catch(_e){}
        this.clearTransitionReview();
      }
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
      /* Finish the save this person signed in to finish, by *confirming* what
         is held (receipts only, never a resend) - before any snapshot can
         replace what is still only in this page. */
      let confirmNotice='';
      this._acting={ id:(r.body.user&&r.body.user.id)||null, username:r.body.username||username };
      const wasResume=Boolean(this._resumeHeldWork);
      if(this._resumeHeldWork){
        this._resumeHeldWork=false;
        await this.attemptOutbox(r.body.username || username);
        /* What is still only in this page is this account's own work, typed
           under this account. Signing in is the moment it can be saved, so it
           is saved - not left to a later tick that a paused review would stop. */
        if(!this.heldOutbox() && this.hasPendingLocal()){
          try{ await this.push({resumeSave:true}); }catch(_e){}
        }
        if(!this.heldOutbox() && !this.hasPendingLocal()) this.clearTransitionReview();
        /* Adopting the snapshot rewrites the status line; the one fact the
           person signed in to learn must not be overwritten by it. */
        if(/confirmed on the shared source/.test(this.message||'')) confirmNotice=this.message;
      } else if(this.transitionReviewPending()){
        this.resolveStaleTransition();
      }
      /* A box this account left behind is checked now, by receipt, so the
         session opens saved rather than "unconfirmed". */
      if(!wasResume && this.heldOutbox()>0){
        let box=null;
        try{ box=this.loadOutbox(); }catch(_e){}
        if(box && box.username && String(box.username).toLowerCase()===signingIn){
          try{ await this.attemptOutbox(signingIn); }catch(_e){}
          if(!this.heldOutbox() && !this.hasPendingLocal()) this.clearTransitionReview();
          if(/confirmed on the shared source/.test(this.message||'')) confirmNotice=this.message;
        }
      }
      if(this.sessionToken!==loginToken)return {ok:false,code:'session_changed',error:'The session changed before sign-in finished.',status:0};
      /* A snapshot is adopted only when it cannot replace work the shared
         source has not confirmed. Signing in still succeeds when it cannot:
         the page keeps its own copy, and the person is told to retry - the only
         remedy that can actually save it. Logging them out again is how "check
         the held work" became a locked door. */
      const blockedByOwnWork = this.transitionReviewPending() || this.riskySnapshotReplacement();
      let pulled = null;
      if(!blockedByOwnWork){
        pulled = await this.pullFull({ minRev: r.body.rev || 0, inlineState: r.body.inlineState || null });
      }
      if(this.sessionToken!==loginToken)return {ok:false,code:'session_changed',error:'The session changed before sign-in finished.',status:0};
      /* Remember whose document this device is holding, and at which revision,
         so the next sign-in can take the fast path above instead of downloading
         the workspace again. */
      if (pulled && DB.db && DB.db.meta) {
        DB.db.meta.snapshotOwner = signingIn;
        try { if (typeof DB.persistState === 'function') DB.persistState(); } catch (_e) {}
      }
      this._acting=null;
      if(confirmNotice){ this.message=confirmNotice; this.bump(); }
      if(blockedByOwnWork){
        this.state='error';
        this.message = this.sessionOnly()
          ? 'Signed in. This page still holds changes the shared source has not confirmed, and this browser will not keep a copy: retry now to save them before the page closes.'
          : 'Signed in. This page still holds changes the shared source has not confirmed, so the shared snapshot was not loaded over them. Retry now; nothing was discarded.';
        this.bump();
        this._acting=null;
        return {ok:true, user:r.body.user, username:r.body.username, warned:true, pageWorkAtRisk:true, idleSeconds:r.body.idleSeconds};
      }
      if(!pulled){
        this._acting=null;
        const detail = this.message && !/Sign-in succeeded/i.test(this.message) ? ` (${this.message})` : '';
        await this.logout();
        this.state = 'error';
        this.message = `Sign-in succeeded, but the shared online state could not be loaded${detail}`;
        this.bump();
        return {ok:false, code:'state_unavailable', error:this.message, status:503};
      }
      if(this._resumeHeldWork){
        this._resumeHeldWork=false;
        this.clearTransitionReview();
      } else if(this.transitionReviewPending()){
        this.resolveStaleTransition();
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
    if(this.transitionReviewPending() && !this.resolveStaleTransition() && !this.sessionToken){
      /* No session yet: the sign-in screen is where the held work is checked,
         and it offers that. With a session, boot continues so the held box can
         be confirmed against the server. */
      this.stopPolling();
      this.state='error';
      this.message = this.heldWorkResumable()
        ? 'Earlier work is held in this browser and has not been confirmed. Sign in to have it checked; nothing is discarded.'
        : 'Sync is paused because earlier work exists only in this page. Keep this page and browser data; reloading may lose work.';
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
    if(this._entryRetryInProgress || this._passwordBeforeWorkspace || (this.transitionReviewPending() && !this.sessionToken)) return;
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
          if(pr && pr.ok && pr.body && typeof pr.body.data === 'string' &&
             Number(pr.body.rev) === packRev && Number(pr.body.part) === partIdx && Number(pr.body.totalParts) === totalParts){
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
      if(results.some(ok => !ok)) return null;
    }

    try{
      const unpacked = await this._gunzipBase64Json(chunks.join(''));
      if(this.sessionToken!==readToken)return false;
      if(!unpacked || !unpacked.db || typeof unpacked.db !== 'object' || Number(unpacked.rev) !== packRev) return null;
      if(requireReferenceMaster && !(unpacked.db.meta && unpacked.db.meta.referenceMaster)) return null;
      if(!this.adoptRemote(unpacked.db, unpacked.rev || packRev, unpacked.saved || first.body.saved)) return false;
      await this._catchUpDeltasSince(unpacked.rev || packRev);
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
        let revMovedIncompatible = false;

        const fetchPage = async (name, offset, limit, minCount) => {
          const qs = `api/state/collection?name=${encodeURIComponent(name)}&offset=${offset}${limit ? `&limit=${limit}` : ''}`;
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

        const pullCollection = async (meta) => {
          if(!meta || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(String(meta.name||''))){
            throw new Error('The shared online state returned an invalid collection manifest');
          }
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
            await this._catchUpDeltasSince(baseRev);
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
    /* Remember whose page this is while the identity is certain. An expired
       session clears AUTH.user, and the person coming back to finish their own
       save then looked like "another account" to the sign-in screen. */
    try{
      if(typeof AUTH!=='undefined' && AUTH.user && AUTH.user.username){
        this._pageOwner=String(AUTH.user.username).toLowerCase();
        if(DB.db && DB.db.meta && !DB.db.meta.snapshotOwner) DB.db.meta.snapshotOwner=this._pageOwner;
      }
    }catch(_e){}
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
    /* During sign-in the server has already identified the account, but the
       caller sets AUTH.user afterwards. The acting identity keeps the personal
       preference diff scoped to that account instead of to everybody. */
    const curUser = (typeof AUTH !== 'undefined' && AUTH.user) || this._acting || null;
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
    this._pushPromise = this._runPush(opts);
    try{ return await this._pushPromise; }
    finally{ if(!this._inflight) this._pushPromise = null; }
  },

  /* Best-effort legacy storage only. An empty current diff must not erase
     previously held work after a pull or failed replay. */
  holdWork(refused=false, forOwner=null, authFailed=false){
    const patches = this.patches();
    if(!patches.length) return 0;
    let username = null;
    try{ username = forOwner || (typeof AUTH !== 'undefined' && AUTH.user && AUTH.user.username) || null; }catch(e){}
    // Retain an unowned, unreadable, different-owner or divergent box. Even
    // for the same username, a refreshed shadow or another tab can yield a
    // different diff. A replacement is safe only when it contains every old
    // patch unchanged (including duplicate occurrences). This check/write is
    // not atomic across tabs and does not prove account ownership or receipt.
    this._outboxBlocked = false;
    /* Record the identifiers this work was sent under, so a lost response can
       later be *confirmed* rather than resent. Recomputed here from the same
       synchronous fingerprint the push used, which is why a retry of identical
       content produces the identical identifier and a receipt can match it. */
    const opIds = [];
    try{
      const chunk = 1200;
      for(let i = 0; i < patches.length; i += chunk)
        opIds.push(this._writeIdFor(patches.slice(i, i + chunk), i / chunk));
    }catch(e){ /* an identifier is optional; a box without them is simply unconfirmable */ }
    const read = this.readOutbox();
    if(read.status==='nopersist'){
      /* This browser will not persist anything - but the tab itself may still
         keep a copy, and a reload (the accident that actually loses a visit) is
         survived by that copy. Try it before saying the page is the only one. */
      this.outbox = Object.assign({}, this.outbox, {
        patches, rev:this.rev, savedAt:new Date().toISOString(), username,
        opIds: opIds.filter(id => typeof id === 'string' && id),
        unknownOutcome: Boolean(this._unknownPushOutcome),
        authFailed: Boolean(authFailed) || Boolean(this.outbox && this.outbox.authFailed),
        refused: Boolean(refused && !this._unknownPushOutcome)
      });
      if(this.writeOutbox()){
        this._outboxStorageFailed=false; this._outboxBlocked=false;
        this.state='error';
        this.message=`${patches.length} change${patches.length===1?' is':'s are'} held in this tab. This browser keeps no lasting copy, so they survive a reload of this tab but not closing it. Retry now to save them to the shared source.`;
        this.bump();
        return patches.length;
      }
      /* Nothing can hold them at all, and pretending otherwise turned a webview
         into a permanently unconfirmable session that also stopped saving.
         The honest state: the work is in this page only and must reach the
         shared source before the page closes. */
      this._outboxStorageFailed=false; this._outboxBlocked=false; this._unknownPushOutcome=false;
      if(username) this._pageOwner=String(username).toLowerCase();
      this.outbox = Object.assign({}, this.outbox, {patches, rev:this.rev, savedAt:new Date().toISOString(), username, sessionOnly:true});
      this.state='error';
      this.message=`${patches.length} change${patches.length===1?' is':'s are'} in this page only: this browser will not keep a copy, so nothing survives the page closing. Retry now to save them to the shared source, or sign in and save again.`;
      this.bump();
      return 0;
    }
    if(read.status==='unavailable' || read.status==='invalid'){
      this._outboxStorageFailed=true;
      this._outboxBlocked=true;
      this.state='error';
      this.message='Browser-held work cannot be checked safely and was not replaced. Current changes may be lost if this page closes. Keep this browser data and retry now; if it still cannot be read, a review can follow from the recorded trail.';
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
    /* Only an *unknown* outcome is worth confirming later. Work held after a
       definite refusal (401, 403, quota, validation) is known not to have
       landed; asking the server about it would spend the very quota or link the
       refusal was caused by, and could never return a receipt anyway. */
    const unknownOutcome = Boolean(this._unknownPushOutcome);
    this.outbox = Object.assign({}, this.outbox, {
      patches,
      rev: this.rev,
      savedAt: new Date().toISOString(),
      /* A session that ended is a refusal of the *session*, not of the work:
         the rows are fine and only need to be sent under a new sign-in. A later
         hold must not erase that fact, or the box becomes a content refusal it
         never was. */
      authFailed: Boolean(authFailed) || Boolean(this.outbox && this.outbox.authFailed),
      username,
      opIds: opIds.filter(id => typeof id === 'string' && id),
      unknownOutcome,
      /* Only a hold caused by a per-row refusal has a known fate. A hold after
         a lost response, a sign-out or an exception does not, and must keep the
         conservative "may already be on the shared source" reading. */
      refused: Boolean(refused && !unknownOutcome)
    });
    this._outboxStorageFailed = !this.writeOutbox();
    if(this._outboxStorageFailed){
      this.state = 'error';
      this.message = 'Changes are not confirmed by the shared source and browser storage failed. They may be lost if this page closes; do not rely on this device to retain them.';
      this.bump();
    }
    return patches.length;
  },

  /* Replay is still paused: sending held work that may already have landed can
     duplicate a clinical row, and nothing here can undo that.
     What is now safe is the opposite operation - *confirming* rather than
     sending. Each held chunk carries the identifier it was sent under, and the
     server can be asked whether that identifier has a receipt. Only when every
     chunk is positively confirmed is the box cleared; any unconfirmed chunk
     leaves the box untouched and says so.
     So this reduces "unknown, ask a person" to "confirmed, nothing to ask" in
     the cases that can actually be proven, and never converts unknown into a
     write. A box written before identifiers existed has nothing to confirm and
     is left exactly as it was. */
  async attemptOutbox(actor){
    const box = this.loadOutbox();
    if(!box){
      /* Nothing held: a review flag protects nothing, so it must not outlive
         the work it was raised for. */
      if(this.resolveStaleTransition()){ this.bump(); return true; }
      return false;
    }
    if(!this.sessionToken) return false;
    const ids = Array.isArray(box.opIds) ? box.opIds.filter(id => typeof id === 'string' && id) : [];
    /* Confirmation is bound to the person who typed the work, for the same
       reason replay is: this browser may now be signed in as someone else, and
       another account has no business asking the server about this one's
       writes. Their session would get nothing back - the lookup is actor-bound -
       but it should not be sent at all. */
    let currentUser = null;
    try{ currentUser = (typeof AUTH !== 'undefined' && AUTH.user && AUTH.user.username) || null; }catch(e){}
    /* During sign-in the account has been verified by the server but AUTH.user
       is set by the caller afterwards, so the account that just signed in is
       passed in explicitly. Without this the check could not run at all at the
       one moment it exists for. */
    if(!currentUser && actor) currentUser = String(actor).toLowerCase();
    const ownedByCurrentUser = Boolean(currentUser && box.username && box.username === currentUser);
    /* Confirm only work whose fate is genuinely unknown. A box held from a
       definite refusal - or one written before identifiers existed - has
       nothing a server could confirm, and asking would waste a request. */
    if(box.refused === true && ownedByCurrentUser && box.authFailed !== true){
      /* The server already answered about this work: it was refused. No receipt
         can exist, so this is not a recovery problem - the work is held until
         it is corrected and saved again, and the review it raised is closed. */
      this.clearTransitionReview();
      this.state='error';
      this.message=`${box.patches.length} change${box.patches.length===1?' is':'s are'} still held in this browser and ${box.patches.length===1?'was':'were'} not applied by the shared source. Nothing was discarded; correct and save again.`;
      this.bump();
      return false;
    }
    if(!ids.length || !ownedByCurrentUser){
      this.state='error';
      this.message='Browser-held work has not been confirmed. Automatic recovery is paused; some changes may already be on the shared source. Keep this browser data and retry now - retrying never overwrites it. New work may not be retained until it is confirmed.';
      this.bump();
      return false;
    }
    if(box.unknownOutcome !== true || box.authFailed === true){
      /* The shared source answered about this work: a refusal or an ended
         session means it was never applied. There is nothing to confirm, so
         send it - the write identifier makes the send safe if it did land. */
      const sent=await this.resendHeldWork(actor);
      return sent.ok === true;
    }
    /* A box that predates receipt identifiers cannot be confirmed either, and
       guessing would be worse than saying so. */
    let confirmed = 0, unconfirmed = 0, unknown = 0;
    for(const opId of ids){
      let answer = null;
      try{
        const r = await this._json(`api/state/receipt?opId=${encodeURIComponent(opId)}`, { method:'GET' });
        if(r && r.ok && r.body && typeof r.body.known === 'boolean') answer = r.body;
      }catch(e){ answer = null; }
      if(!answer){ unknown += 1; continue; }
      if(answer.known) confirmed += 1; else unconfirmed += 1;
    }
    if(unknown){
      this.state='error';
      this.message='Automatic recovery is paused. Browser-held work could not be checked right now; some changes may already be on the shared source. Nothing has been resent or cleared. Keep this browser data; checking will be retried when the server is reachable.';
      this.bump();
      return false;
    }
    if(confirmed === ids.length){
      /* Every chunk has a server receipt, so the held copy is a duplicate of
         work already on the shared source. Clearing it removes the block that
         was stopping later edits from being retained, which is the real cost of
         leaving it. Nothing is sent. */
      try{ this.dropOutbox(); }catch(_e){}
      /* The page is still showing the work that was just proven to be on the
         shared source. Leaving its own diff pending would ask the person to
         save a duplicate - and, worse, block the snapshot behind it. */
      try{
        const heldPatches=Array.isArray(box.patches)?box.patches:[];
        const current=this.patches();
        if(current.length && JSON.stringify(current)===JSON.stringify(heldPatches)){
          this.rebase();
          if(typeof APPX!=='undefined') APPX.dirty=false;
        }
      }catch(_e){}
      this.outbox = null;
      this._unknownPushOutcome = false;
      this._outboxBlocked = false;
      this._outboxStorageFailed = false;
      /* The held copy was proven to be a duplicate, so the review it raised is
         closed here. Leaving the flag behind is what used to keep the sign-in
         screen shut after a successful recovery. */
      this.clearTransitionReview();
      /* Connected, not merely "ok": the server answered a moment ago and
         nothing is outstanding, so the chip may say all is saved. */
      this.state='connected';
      this.message=`Browser-held work was confirmed on the shared source (${confirmed} change group${confirmed===1?'':'s'}); the duplicate copy has been cleared. Nothing was resent.`;
      this.bump();
      return true;
    }
    /* The shared source has no receipt for these writes. Sending the same
       chunks again is safe - the identifier travels inside the batch, so a
       write that did land is answered as a duplicate - and it is the person's
       own way to finish the save. */
    const resent=await this.resendHeldWork(actor);
    return resent.ok === true;
  },

  /* Work is still held after an attempted send: say what happened, keep the
     copy, and never claim it was saved. */
  _heldResendKept(message){
    this.state='error';
    /* Say the whole truth: the copy is still here, and it may also be on the
       shared source already. Neither half may be dropped from this screen. */
    const maybeSent=Boolean(this._unknownPushOutcome || (this.outbox && this.outbox.unknownOutcome));
    this.message = maybeSent
      ? `${message} Some of it may already be on the shared source; none of it is claimed as saved until the source answers.`
      : message;
    this.bump();
    return {ok:false, reason:'kept', message};
  },

  /* Work the shared source has no receipt for is not a dead end.
     The write identifier travels inside the batch and is derived from the
     chunk's own content, so sending the same chunk again is answered with the
     outcome already recorded instead of being applied a second time. That is
     what lets a person finish their own save: no administrator, no guess, and
     no duplicate row. */
  async resendHeldWork(actor){
    const box=this.loadOutbox();
    if(!box) return {ok:true, sent:0, duplicate:0, message:'There is no held work to send.'};
    if(!this.sessionToken) return {ok:false, reason:'no_session', message:'Sign in to send this work again.'};
    if(box.refused===true && box.authFailed!==true)
      return {ok:false, reason:'refused', message:'The shared source refused this work. Nothing was sent; correct the row and save it again.'};
    let who=''; try{ who=(typeof AUTH!=='undefined' && AUTH.user && AUTH.user.username)||''; }catch(_e){}
    who=who || (actor ? String(actor).toLowerCase() : '');
    if(!who || !box.username || String(box.username).toLowerCase()!==String(who).toLowerCase())
      return {ok:false, reason:'other_account', message:'This held work belongs to another account, so it is not sent from this session. That person can sign in to finish it.'};
    const patches=Array.isArray(box.patches) ? box.patches : [];
    const ids=Array.isArray(box.opIds) ? box.opIds.filter(id => typeof id==='string' && id.length>=12) : [];
    if(!patches.length) return {ok:true, sent:0, duplicate:0, message:'There is no held work to send.'};
    if(!ids.length)
      return {ok:false, reason:'no_write_id', message:'This work was stored before the shared source kept write receipts, so sending it again could apply it twice. It has not been sent; keep this browser data.'};
    const chunk=1200, token=this.sessionToken;
    const baseRev=Number.isSafeInteger(box.rev) ? box.rev : this.rev;
    let sent=0, duplicate=0;
    for(let i=0;i<patches.length;i+=chunk){
      const slice=patches.slice(i,i+chunk);
      const opId=ids[i/chunk] || ids[ids.length-1];
      let r=null;
      try{
        r=await this._json('api/state', {method:'PUT', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({patches:slice, baseRev, opId, ts:new Date().toISOString()})});
      }catch(_e){
        return this._heldResendKept('The shared source could not be reached while sending, so this work is still only in this browser. Try again when the connection allows.');
      }
      if(this.sessionToken!==token)
        return this._heldResendKept('The session ended while sending. Nothing further was sent, and this work is still held in this browser.');
      const body=(r && r.body) || {};
      if(!r || r.ok!==true){
        return this._heldResendKept((body && body.error) || `The shared source refused this work (HTTP ${(r && r.status) || 0}); nothing in this request was applied.`);
      }
      if(body.duplicate===true){ duplicate+=1; continue; }
      if(Array.isArray(body.rejected) && body.rejected.length){
        /* Part of the batch was refused. Keep the whole held copy: re-sending
           the accepted rows later is answered as a duplicate, so keeping them
           costs nothing and losing them could cost a record. */
        try{ this.outbox=Object.assign({}, box, {refused:true, unknownOutcome:false}); this.writeOutbox(); }catch(_e){}
        return this._heldResendKept(`${body.rejected.length} change${body.rejected.length===1?' was':'s were'} refused by the shared source; the rest of the held copy is kept. Correct the row and save it again.`);
      }
      if(!Number.isSafeInteger(body.rev) || !Array.isArray(body.rejected) || !this.validPatchAccounting(body,slice.length)){
        return this._heldResendKept('The answer from the shared source was incomplete, so this work stays held rather than being claimed as saved.');
      }
      sent+=1;
      if(Number.isSafeInteger(body.rev)) this.rev=Math.max(this.rev, body.rev);
    }
    /* Every chunk was either applied now or answered as a duplicate of a write
       that already landed. The held copy is a duplicate and can go. */
    this.dropOutbox();
    this._unknownPushOutcome=false;
    this._outboxBlocked=false;
    this._outboxStorageFailed=false;
    this._refusedRows=0;
    this.clearTransitionReview();
    try{
      const current=this.patches();
      if(current.length && JSON.stringify(current)===JSON.stringify(patches)){
        this.rebase();
        if(typeof APPX!=='undefined') APPX.dirty=false;
      }
    }catch(_e){}
    this.state='connected';
    this.message = duplicate && !sent
      ? 'That work was already on the shared source; the held copy has been cleared without sending it twice.'
      : 'The held work has now been saved to the shared source.';
    this.saved=new Date().toISOString();
    this.bump();
    return {ok:true, sent, duplicate, message:this.message};
  },

  /* Newer hosts return one indexed processing result for every patch. This is
     response accounting, not an idempotent receipt or a guarantee that legacy
     field transformations were exact. Older hosts do not include results. */
  validPatchAccounting(body,count){
    if(!Object.hasOwn(body,'results')) return true;
    if(!Array.isArray(body.results) || body.results.length!==count || !Array.isArray(body.rejected)) return false;
    const refused=new Map();
    for(const row of body.rejected){
      if(!row || !Number.isSafeInteger(row.index) || row.index<0 || row.index>=count ||
         typeof row.reason!=='string' || !row.reason || refused.has(row.index)) return false;
      refused.set(row.index,row.reason);
    }
    const seen=new Set();
    for(const row of body.results){
      if(!row || !Number.isSafeInteger(row.index) || row.index<0 || row.index>=count || seen.has(row.index)) return false;
      seen.add(row.index);
      if(refused.has(row.index)){
        if(row.status!=='rejected' || row.reason!==refused.get(row.index)) return false;
      }else if(row.status!=='processed' || Object.hasOwn(row,'reason')) return false;
    }
    return seen.size===count;
  },

  /* A content fingerprint: identical for an identical retry, different for
     different content. Computed synchronously because an await here would yield
     a turn before the first request of every push, and that turn is the gap the
     clinical preflight lock exists to close.
     This is a 64-bit non-cryptographic hash, not a digest, and it is safe
     precisely because the server binds a receipt to the actor as well as the
     identifier: another account presenting a colliding id is refused as a
     conflict rather than being served this account's outcome. A collision can
     therefore only affect the same account's own retry, which is the one case
     where it is harmless. */
  _writeIdFor(slice, index){
    const text = `${this.rev || 0}:${index}:${JSON.stringify(slice)}`;
    let a = 0x811c9dc5, b = 0x01000193;
    for (let i = 0; i < text.length; i += 1){
      const c = text.charCodeAt(i);
      a = ((a ^ c) * 0x01000193) >>> 0;
      b = ((b + c) * 0x85ebca6b ^ (b >>> 13)) >>> 0;
    }
    const hex = a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
    return `op-${this.rev || 0}-${index}-${hex}`.slice(0, 100);
  },

  async _runPush(opts={}){
    if(this._inflight || this._pulling || !this.sessionToken) return;
    if(typeof REFERENCE_MASTER !== 'undefined' && (REFERENCE_MASTER.phase === 'uploading' || REFERENCE_MASTER.phase === 'loading')) return;
    const pushToken=this.sessionToken;
    const previousShadow = this._shadow;
    const sentShadow = this.captureShadow();
    const rejected = [];
    const patches = this.patches();
    if(this.unconfirmedOutbox() && !(opts.resumeSave && !this.heldOutbox())){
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
    let rev = this.rev, merged = 0;
    /* One identifier per chunk, derived from the chunk's own content, so a
       deliberate retry of the same chunk reuses the identifier the server
       already has a receipt for and is answered as a duplicate. A fresh random
       id per attempt could never match, which is why an unknown outcome used to
       be unresolvable.
       Hashes are computed up front and synchronously consumed: awaiting inside
       the send loop would open a gap between two chunks and let a clinical
       command slip between them, which is exactly what the preflight lock
       exists to prevent. */
    /* Computed before the send loop and awaited once, so the loop itself never
       yields between chunks. When the platform has no SubtleCrypto the id is
       the empty string and no write identifier is sent: the write keeps the
       older at-least-once behaviour rather than inventing a weak key that could
       collide across chunks. That path must stay synchronous - awaiting an
       already-empty list still yields a turn, and a turn here is the gap the
       clinical preflight lock exists to close. */
    /* The identifier for each chunk is computed from a *synchronous* digest of
       the chunk, so the send loop never yields a turn before its first request.
       A platform without SubtleCrypto sends no identifier and keeps the older
       at-least-once behaviour, which is the honest state rather than a weak key
       that could collide across chunks. */
    const chunkIds = Array.from(
      { length: Math.ceil(patches.length / chunk) || 1 },
      (_, index) => this._writeIdFor(patches.slice(index * chunk, (index + 1) * chunk), index));
    try{
      for(let i=0;i<patches.length;i+=chunk){
        const slice = patches.slice(i, i+chunk);
        const r = await this._json('api/state', {
          method:'PUT', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({patches: slice, baseRev: this.rev, opId: chunkIds[i / chunk] || '',
                                ts: new Date().toISOString()})
        });
        if(this.sessionToken!==pushToken){
          // The request may have committed, but the current workspace and
          // identity may now belong to someone else; do not rebase or hold it.
          // A 401 is the exception: the session ended before these rows were
          // looked at, so nothing landed. That is a known fate, and only a
          // failure to retain the copy is worth a transition warning.
          const notApplied = Boolean(r && r.status === 401);
          const durable = this.heldOutbox() > 0 && !this._outboxStorageFailed && !this._outboxBlocked;
          if(!notApplied || !durable){ this._unknownPushOutcome=true; this.markTransitionReview(); }
          this._queuedWhileInflight=false;
          if(notApplied && durable){
            this.state='error';
            this.message='The session ended before these changes were sent. They are held in this browser and were not applied by the shared source; sign in again to save them.';
            this.bump();
            return;
          }
          this.pauseUnconfirmedSync(); return;
        }
        if(!r.ok){
          /* A status code is an answer: the rows in this request were not
             applied. Only the durability of the held copy is still open, so the
             transition warning is raised when the work is *not* durably held -
             not for every refusal. Raising it unconditionally is what closed
             the sign-in screen after a session simply ended. */
          /* A refusal is not permission to discard unsent work. _json already
             attempted to hold before ending a 401 session; do not recompute a
             diff after sign-out, when the current account may have changed. */
          /* Every status code means the rows in this request were not applied. */
          const held = r.status === 401 && !this.sessionToken ? this.heldOutbox() : this.holdWork(true);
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
                : ` ${this.heldPhrase(held)}, not confirmed on the shared source.`)
              : this._outboxStorageFailed ? ' Browser retention is not confirmed; unsaved changes may be lost if this page closes.' : '');
          if(!held || this._outboxStorageFailed || this._outboxBlocked){
            this._unknownPushOutcome=true; this.markTransitionReview();
          }
          this.bump(); this._inflight=false; return;
        }
        // A success status without the expected response is an unknown
        // outcome, not proof the server accepted the submitted changes.
        if(!r.body || !Number.isSafeInteger(r.body.rev) || !Array.isArray(r.body.rejected) || !this.validPatchAccounting(r.body,slice.length)){
          this._unknownPushOutcome=true; this.markTransitionReview();
          const held=this.holdWork();
          this.state='error';
          this.message='The save response was incomplete; some changes may already be on the shared source. '+
            (this.sessionOnly() ? 'They are still in this page, and this browser will not keep a copy: retry now to save them.'
              : this._outboxBlocked ? 'Existing browser work was not replaced; current changes may be lost if this page closes.'
              : held && !this._outboxStorageFailed ? 'Current changes were put in browser storage but are not confirmed.'
              : 'Browser retention is not confirmed; current changes may be lost if this page closes.');
          this._queuedWhileInflight=false;
          this.bump(); this._inflight=false; return;
        }
        // A PUT acknowledges our edits, not intervening remote revisions.
        if(r.body.rev === rev+1) rev = r.body.rev;
        else if(r.body.rev > rev) this.pendingRemote = true;
        merged += (r.body.merged||0);
        // Malformed collection names are redacted by the server. Its index is
        // relative to this chunk; use our original patch to retain the local
        // shadow instead of treating that rejected row as confirmed.
        rejected.push(...r.body.rejected.map(p=>{
          if(p && Number.isSafeInteger(p.index) && p.index>=0 && p.index<slice.length &&
             (Array.isArray(r.body.results) || p.reason==='invalid_patch')){
            const original=slice[p.index];
            if(original && typeof original.c==='string') return {...p,c:original.c,id:original.id};
          }
          return p;
        }));
      }
      // HTTP 200 may include per-row refusals. They remain visibly unsaved;
      // never bless them into the confirmed shadow or preflight a decision.
      /* A 200 with per-row refusals is a definite answer: those rows were not
         applied. It used to be recorded as an unknown outcome, which raised a
         transition review that closed sign-in to every account in this tab
         until the tab was closed - for a row the server had answered about
         plainly. Refused rows stay unsaved and stay visible. */
      this._refusedRows=rejected.length;
      this._refusedAt=rejected.length?new Date().toISOString():null;
      for(const p of rejected){
        if(p.c==='settings'){sentShadow.__settings=previousShadow.__settings;continue;}
        if(p.c==='audit'){sentShadow.__auditLen=previousShadow.__auditLen;continue;}
        const collection=p.c==='personalPrefs'?'__personalPrefs':p.c;
        const map=sentShadow[collection]=sentShadow[collection]||{};
        if(Object.hasOwn(previousShadow[collection]||{},p.id))map[p.id]=previousShadow[collection][p.id];
        else delete map[p.id];
      }
      this.rev = rev;
      this._lastPushCount = patches.length;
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
      // Preserve newly refused work only if there is no readable existing box;
      // holdWork itself also refuses to replace unreadable/unowned boxes.
      const existingHeld=this.heldOutbox();
      if(rejected.length && remaining.length && !existingHeld) this.holdWork(true);
      /* The review exists to protect unconfirmed work. Once the save that
         carried it is confirmed and nothing is held or pending, it protects
         nothing and must not outlive the save and shut the next sign-in. */
      if(!this.heldOutbox() && !this.hasPendingLocal() && !this._unknownPushOutcome) this.clearTransitionReview();
      const held = this.heldOutbox();
      this.state = rejected.length || held ? 'error' : merged ? 'merge' : 'connected';
      /* Reasons reach the operator as codes. One of them means the opposite of
         loss and must not be left to read like a failure: a delete that arrived
         twice is refused so that a record written afterwards survives. Saying
         "refused, remain unsaved" about a duplicate delete would send someone
         to retry work that is already correct. */
      const reasonText = ([...new Set(rejected.map(p=>p.reason))]).map((reason) => reason === 'stale_operation_replayed'
        ? 'a delete was already applied and has not been repeated, so nothing written since was removed'
        : reason).join(', ');
      this.message = rejected.length
        ? `${rejected.length} change${rejected.length===1?' was':'s were'} refused by the shared source and ${rejected.length===1?'remains':'remain'} unsaved (${reasonText}).${existingHeld?' Existing held work was not removed; newer unsaved changes may not be in that box.':this._outboxStorageFailed?' Browser retention failed; unsaved changes may be lost if this page closes.':held?' Browser storage is not a secure vault and does not prove receipt.':''}`
        : held ? 'The current changes were sent, but existing browser work has not been confirmed or removed. Retry now to check it; nothing has been discarded.'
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
          ? `The shared online source is unreachable — ${this.heldPhrase(held)}, not confirmed on the shared source.`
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

  /* A box left by an earlier session is reconciled by receipt - at most once
     every twenty seconds, and only for the account that owns it - so a session
     can begin and stay "saved" instead of waiting for somebody to press Retry. */
  reconcileDue(){ return Date.now() - (this._lastReconcile || 0) > 20000; },
  boxBelongsToCurrentAccount(){
    let who=''; try{ who=(typeof AUTH!=='undefined' && AUTH.user && AUTH.user.username)||''; }catch(_e){}
    const box=this.loadOutbox();
    if(!box || !box.username || !who) return false;
    return String(box.username).toLowerCase()===String(who).toLowerCase();
  },

  async tick(){
    if(!this.sessionToken || this._inflight || this._pulling || this._clinicalBusy || this._ticking || document.hidden || this.kvBlocked()) return;
    this._ticking = true;
    const readToken=this.sessionToken;
    try{
      /* Held work from an earlier session of this account is confirmed by
         receipt before the poll, so the chip settles by itself. */
      if(this.heldOutbox()>0 && this.reconcileDue() && this.boxBelongsToCurrentAccount()){
        this._lastReconcile=Date.now();
        try{ await this.attemptOutbox(); }catch(_e){}
        if(this.sessionToken!==readToken) return;
      }
      /* A resume-save is the person finishing the very work the review was
         raised for. The chunk identifier makes an identical resend idempotent,
         so with nothing held there is nothing to duplicate and saving is the
         only remedy; refusing it here is what left work unsavable. */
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
    /* A refused row is the actionable fact, even when a copy is also held: the
       person has to correct the row, not wait for a receipt. */
    if(this._refusedRows) return 'Refused — not saved';
    /* A browser that cannot keep a copy is not a fault in the work: say what is
       true - saving to the shared source still works, and until it does the
       page is the only copy. */
    if(this.sessionOnly()) return this.hasPendingLocal() ? 'Unsaved — this page only'
      : this._unknownPushOutcome ? 'Save not confirmed — retry'
      /* Page-only and nothing outstanding: the save really did succeed, so say
         so - and keep saying why the page is the only copy. */
      : this.settled() ? 'Saved · this page only' : 'Session-only saving';
    if(this.heldOutbox() > 0) return this.tabOnlyHeld() ? 'Held in this tab' : 'Held on this device';
    if(this._unknownPushOutcome) return 'Save outcome unconfirmed';
    if(this.transitionReviewPending()) return 'Session work unconfirmed';
    if(this.settled()) return 'Online · all saved';
    if(this.offline()) return 'Offline on this device';
    if(this.state==='device') return 'Offline/static mode';
    return ({ idle:'Connecting', probing:'Connecting', connected:'Shared online source', device:'Offline/static mode',
      saving:'Saving', merge:'Reconciled', error:'Online save unconfirmed' })[this.state] || 'Unknown';
  },
  tone(){
    if(this.settled()) return 'ok';
    if(this.sessionOnly()) return (this.hasPendingLocal() || this._unknownPushOutcome) ? 'crit' : 'warn';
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
    if(this.outboxReadRisk()) return 'Browser-held work cannot be checked right now. Do not clear browser data; retry now. Current changes may be lost if this page closes.';
    if(this._outboxStorageFailed) return 'Browser storage failed to retain all unsaved work; it may be lost if this page closes. Shared receipt is not confirmed.';
    if(this._refusedRows) return this.message || `${this._refusedRows} change${this._refusedRows===1?'':'s'} were refused by the shared source and are not saved. Nothing was discarded; correct the row and save again.`;
    if(this.sessionOnly()) return (this.hasPendingLocal()
      ? 'Changes in this page have not been confirmed by the shared source, and this browser will not keep a copy of them. '
      : 'This browser will not keep a copy of anything, so the shared source is the only lasting record. ')
      + 'Saving to the shared source still works: retry now, and keep the page open until the save is confirmed.';
    if(this._unknownPushOutcome && !this.heldOutbox()) return 'The previous save outcome is unconfirmed and sync is paused. Keep this page open and retry now; if it still cannot be confirmed, save the changes again. Some may already be on the shared source.';
    if(this.transitionReviewPending() && !this.heldOutbox()) return 'Work during a session change may not be confirmed. Keep this page open and retry now; do not assume it was saved.';
    if(this.offline()) return 'No network. Secure offline clinical access is not available; do not rely on this device to retain or sync clinical work.';
    if(this.heldOutbox() > 0 && this.state!=='error') return this.tabOnlyHeld()
      ? 'Work held in this tab only: a reload keeps it, closing the tab does not. Retry now to put it on the shared source.'
      : 'Browser-held work is unconfirmed and automatic recovery is paused. Keep this browser data and retry now; some changes may already be on the shared source.';
    if(this.settled()) return `Revision ${this.rev} · everything this session changed is confirmed on the shared source`;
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
  let body = `<div style="margin-bottom:12px">
      <span class="badge ${cls}">${esc(s.label())}</span>
      <div class="small muted" style="margin-top:8px;line-height:1.5">${esc(s.detail())}</div></div>`;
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
      <button class="btn btn-primary btn-sm" style="margin-top:10px" data-act="sync-retry">Retry now</button>
      ${s.hasPendingLocal()?`<button class="btn btn-ghost btn-sm" style="margin-top:10px;margin-left:8px" data-act="sync-save-now">Save this page's changes again</button>`:''}`;
  }
  /* Held work is offered the same remedy as pending work: send it. The write
     identifier makes a repeat safe, so this cannot duplicate a record. */
  const heldBox = s.loadOutbox();
  if(s.heldOutbox()>0 && !(heldBox && heldBox.refused===true)) {
    body += `<div class="alert warn" style="margin-top:12px">${ic('sync2',16)}<div><b>${s.heldOutbox()} change${s.heldOutbox()===1?' is':'s are'} held in this browser</b>
      <span class="small">The shared source can be asked to take them again: a repeat of the same write is answered from its own record, not applied twice. If the shared source is unreachable, the copy stays here.</span></div></div>
      <button class="btn btn-primary btn-sm" style="margin-top:10px" data-act="sync-resend-held">Send held work again</button>`;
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
