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
/* A distinct safety copy prevents two current tabs from replacing each
   other's only device copy during the legacy key's check/write/delete gap. */
const SYNC_OUTBOX_COPY_PREFIX = 'carelink.sync.outbox.copy.';
// A non-sensitive, best-effort warning marker, not a queue or receipt.
const SYNC_TRANSITION_KEY = 'carelink.sync.transition-review';
/* A token issued for a workspace that never opened may need a release retry.
   The marker holds no token or identity; the existing tab token is used. */
const SYNC_UNOPENED_SESSION_KEY = 'carelink.session.unopened';

const SYNC = {
  /* idle | probing | connected | device | saving | merge | error */
  state:'idle', rev:0, saved:null, message:'', latency:null,
  sessionToken:null, server:null, authError:null,
  lastMerged:0, lastPatchAt:null, pendingRemote:false, deviceOnlyOverride:false,
  _timer:null, _inflight:false, _poll:null, _shadow:{}, _retry:0,
  _transitionWorkPending:false,
  _scopeRefreshRequired:false, _scopeSelfRequired:false,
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
        (location.hostname === 'localhost' && (!location.port || location.port === '' || location.port === '80' || location.port === '443')) ||
        (typeof window !== 'undefined' && (window.Capacitor || window.CapacitorCustomPlatform)) ||
        (typeof navigator !== 'undefined' && /Capacitor|AndroidContainer/i.test(navigator.userAgent));
      if(!isNative && !/^https?:$/.test(location.protocol)) return false;
      return true;
    }
    catch(e){ return false; }
  },

  resolveApiUrl(url){
    try{
      let s = String(url || '');
      if(s.startsWith('/api/')) s = s.slice(1);
      const isLocal = typeof location !== 'undefined' && (/^(localhost|127\.0\.0\.1|10\.0\.2\.2)$/i.test(location.hostname) || location.port === '8000' || location.port === '8765');
      const isNativeHost = typeof location !== 'undefined' && (
        location.protocol === 'capacitor:' || location.protocol === 'file:' ||
        (typeof window !== 'undefined' && (window.Capacitor || window.CapacitorCustomPlatform)) ||
        (typeof navigator !== 'undefined' && /Capacitor|AndroidContainer/i.test(navigator.userAgent)));
      const origin = isLocal
        ? `${location.protocol}//${location.host}`
        : ((typeof CANONICAL_HOST !== 'undefined' && CANONICAL_HOST.origin) ? CANONICAL_HOST.origin : 'https://care-link-dims-dev-three.vercel.app');
      /* A page served from /public/ needs one level of depth in a RELATIVE api/
         path, and only there.

         This rule existed before 951da68 and was dropped when that commit made
         api/ paths absolute for the native desktop client. Dropping it was not
         noticed because the suites that assert it were already failing for the
         transport reason - a red suite cannot report a second defect.

         It matters because /api/(.*) is rewritten in vercel.json but
         /public/api/(.*) is not, so from /public/carelink-v6.html a relative
         "api/auth/login" requests /public/api/auth/login and there is nothing
         there. A person opening that page cannot sign in at all.

         A host with an absolute candidate (native, a loopback port, any other
         origin) is unaffected: an absolute URL has no depth to lose, and
         returning a relative one for a packless client would be worse. */
      const hasAbsoluteOrigin = isNativeHost || isLocal || location.protocol === 'capacitor:' || location.protocol === 'file:';
      if(/^api\//.test(s)){
        if(!hasAbsoluteOrigin && typeof location.pathname === 'string' && /\/public\/[^/]*$/.test(location.pathname)){
          return '../' + s;
        }
        return origin + '/' + s;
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
    /* A 401 may invalidate a token while its workspace is still opening. */
    if(!t && this._openingLoginToken && this._openingLoginToken===this.sessionToken){
      this._openingLoginToken=null; this._openingMarkerStored=false;
      try{ sessionStorage.removeItem(SYNC_UNOPENED_SESSION_KEY); }catch(_e){}
    }
    this.sessionToken = t || null;
    try{ t ? sessionStorage.setItem('carelink.session', t) : sessionStorage.removeItem('carelink.session'); }catch(e){}
  },

  /* ---- held work ("outbox") -------------------------------------------- */
  /* This legacy browser queue is unencrypted and is not a reliable clinical
     vault. A stored patch is not proof of server receipt or safe replay. */
  outboxCopyId(){
    let id='';
    try{ if(globalThis.crypto && globalThis.crypto.randomUUID) id=globalThis.crypto.randomUUID(); }catch(_e){}
    if(!id){
      try{const bytes=new Uint8Array(24);globalThis.crypto.getRandomValues(bytes);id=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}catch(_e){}
    }
    if(!id) id=`copy-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    return id;
  },
  outboxCopies(){
    try{
      /* If device keys cannot be enumerated, a second retained copy could be
         hidden. Do not treat that as an empty device. */
      if(typeof localStorage.key!=='function' || !Number.isSafeInteger(localStorage.length)) return {ok:false};
      const values=[];
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(typeof key==='string' && key.startsWith(SYNC_OUTBOX_COPY_PREFIX)){
          const value=localStorage.getItem(key);
          if(value!==null) values.push(value);
        }
      }
      return {ok:true,values};
    }catch(_e){ return {ok:false}; }
  },
  writeOutbox(){
    const box = this.outbox;
    // An empty in-memory diff is not evidence that an older held box is saved.
    if(!box || !Array.isArray(box.patches) || !box.patches.length) return false;
    box.savedAt = new Date().toISOString();
    if(!Number.isSafeInteger(box.rev)) box.rev = this.rev;
    const serialise = () => { try{ return JSON.stringify(box); }catch(_e){ return null; } };
    /* A browser that refuses persistent storage is not a browser that cannot
       keep a copy at all: this-tab storage survives a reload, which is the
       accident that actually loses a visit. Prefer the durable copy, fall back
       to the tab, and record which one holds it (box.tabOnly). */
    /* A tab copy may be reloaded after device storage starts working again.
       Rewriting only the device copy would leave a stale tab copy claiming the
       retry was never sent. Update the original tab copy instead. */
    const keepInTab=box.tabOnly===true && box.sessionOnly!==true;
    if(!keepInTab && typeof Store !== 'undefined' && Store.set){
      box.tabOnly = false;
      if(!box.storageId) box.storageId=this.outboxCopyId();
      if(!/^[A-Za-z0-9_-]{16,100}$/.test(String(box.storageId))) return false;
      const durableText = serialise(), copyKey=SYNC_OUTBOX_COPY_PREFIX+box.storageId;
      if(durableText !== null){
        try{
          /* Each attempt writes its own copy before touching the legacy key.
             Even if another tab interleaves a write or removal, its distinct
             copy is not replaced. Neither copy is a receipt or secure vault. */
          if(Store.set(copyKey,durableText)===true){
            const backup=Store.peek(copyKey);
            if(backup && backup.ok===true && backup.value===durableText){
              Store.set(SYNC_OUTBOX_KEY,durableText);
              const view=this.readOutbox();
              if(view.status==='available' && JSON.stringify(view.box)===durableText) return true;
            }
          }
        }catch(_e){}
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
      /* A quota failure may leave older device copies readable. Never pretend
         the tab replaced them: every distinct copy remains for review. */
      const view=this.readOutbox();
      return view.status==='available' && JSON.stringify(view.box)===tabText;
    }catch(_e){ box.tabOnly = false; return false; }
  },
  readOutbox(){
    // Never fall back to Store.get's memory cache: a failed device read is
    // not evidence that an older copy is absent.
    if(typeof Store==='undefined' || typeof Store.getChecked!=='function') return {status:'unavailable'};
    let result;
    try{ result=this.persistenceBlocked() ? Store.peek(SYNC_OUTBOX_KEY) : Store.getChecked(SYNC_OUTBOX_KEY); }
    catch(_e){ return {status:'unavailable'}; }
    if(!result || result.ok!==true) return {status:'unavailable'};
    let tab=null;
    try{ tab=sessionStorage.getItem(SYNC_OUTBOX_KEY); }catch(_e){ return {status:'unavailable'}; }
    const copies=this.outboxCopies();
    if(!copies.ok) return {status:'unavailable'};
    const distinct=new Set([result.value,tab,...copies.values].filter(value=>value!==null && value!==undefined));
    /* Do not choose one attempt merely because it was last to write the
       legacy key. A different tab or an interrupted marker update may hold a
       second copy; leave all of them untouched. */
    if(distinct.size>1) return {status:'unavailable',reason:'multiple_copies'};
    if(distinct.size===1) return this.parseOutbox(distinct.values().next().value);
    return {status:this.persistenceBlocked()?'nopersist':'absent'};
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
  loadOutbox(){
    const read=this.readOutbox();
    if(read.box) return read.box;
    if(read.status!=='nopersist' && read.status!=='absent') return null;
    const page=this._unretainedAttempt || this.outbox;
    return page && page.sessionOnly && Array.isArray(page.patches) && page.patches.length ? page : null;
  },
  /* Tab storage survives a reload; a page-only copy survives neither reload
     nor tab close. Do not describe the latter as a retained browser copy. */
  tabOnlyHeld(){ const box=this.loadOutbox(); return Boolean(box && box.tabOnly && !box.sessionOnly); },
  pageOnlyHeld(){ const box=this.loadOutbox(); return Boolean(box && box.sessionOnly); },
  /* One way of saying where held work is, so no screen promises a lasting copy
     this browser cannot keep - or hides one it can. */
  heldPhrase(n){
    const one = Number(n)===1;
    return this.pageOnlyHeld()
      ? `${n} change${one?' is':'s are'} in this page only (a reload or closing the tab can lose it)`
      : this.tabOnlyHeld()
        ? `${n} change${one?' is':'s are'} held in this tab (a reload keeps it, closing the tab does not)`
        : `${n} change${one?' is':'s are'} held in browser storage`;
  },
  /* Forget the held box in every place it may have been kept. Clearing only
     one of them is how a browser would find its own work again after a
     confirmed save. */
  dropOutbox(expectedSnapshot=null){
    /* A missing read is not permission to remove a possibly older copy. Nor
       may one confirmed box erase a separate in-page attempt. Recheck the
       exact box at the deletion boundary, not only before the last await. */
    if(this.outboxReadRisk() || this._unretainedAttempt?.additionalAttempts?.length ||
       (this._unretainedAttempt && this.loadOutbox()!==this._unretainedAttempt)) return false;
    const box=this.loadOutbox();
    if(expectedSnapshot!==null && JSON.stringify(box)!==expectedSnapshot) return false;
    const copyId=box && typeof box.storageId==='string' && /^[A-Za-z0-9_-]{16,100}$/.test(box.storageId) ? box.storageId : '';
    try{ if(typeof Store!=='undefined' && Store.del) Store.del(SYNC_OUTBOX_KEY); }catch(_e){}
    try{ if(copyId && typeof Store!=='undefined' && Store.del) Store.del(SYNC_OUTBOX_COPY_PREFIX+copyId); }catch(_e){}
    try{ sessionStorage.removeItem(SYNC_OUTBOX_KEY); }catch(_e){}
    this.outbox=null;
    this._unretainedAttempt=null;
    return !this.outboxReadRisk() && !this.loadOutbox();
  },
  heldOutbox(){ const box = this.loadOutbox(); return box ? box.patches.length : 0; },
  /* When the held work was last written, so a paused sign-in can say whether it
     is today's work or last week's. Returns '' rather than inventing a time. */
  heldAt(){
    const box = this.loadOutbox();
    const at = box && (box.at || box.savedAt || box.createdAt);
    if (!at) return '';
    const d = new Date(at);
    return isNaN(d) ? '' : d.toISOString();
  },
  outboxReadRisk(){ const status=this.readOutbox().status; return status==='unavailable' || status==='invalid'; },
  unconfirmedOutbox(){
    const status = this.readOutbox().status;
    if(status==='nopersist'){
      /* No browser storage does not mean a lost response was rejected. While
         this page is open, keep the exact attempt in memory for receipt checks. */
      return Boolean(this._unknownPushOutcome || this.loadOutbox() || this.transitionReviewPending());
    }
    return Boolean(this._outboxStorageFailed || this._unknownPushOutcome || this._unretainedAttempt) || this.transitionReviewPending() || status!=='absent';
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
    /* A form can hold work even when the DB diff is empty and no field has
       focus. A refresh must not replace its context or cause a redraw. */
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return true;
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
  /* A recovery sign-in may replace the old scoped workspace only when every
     in-page patch is already represented by the same readable retained box.
     The original box remains held. Recheck again at the adoption boundary so
     an edit or a second tab appearing during the fetch cannot be lost. */
  recoverySnapshotGuard(){
    if(!this._acting || !this.sessionToken || this._inflight || this._unretainedAttempt || this._outboxStorageFailed || this._outboxBlocked) return null;
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return null;
    if(typeof CARE_REVIEW!=='undefined' && (CARE_REVIEW.devotionPending?.() || CARE_REVIEW.clinicalPending?.())) return null;
    const read=this.readOutbox(), box=read.box;
    if(read.status!=='available' || !box || box.sessionOnly || !box.username ||
       String(box.username).toLowerCase()!==String(this._acting.username||'').toLowerCase() ||
       (box.ownerId && box.ownerId!==this._acting.id)) return null;
    const current=this.patches();
    if((!current.length && this.hasPendingLocal()) || (current.length &&
       (!box.ownerId || box.ownerId!==this._acting.id || JSON.stringify(current)!==JSON.stringify(box.patches)))) return null;
    return {token:this.sessionToken, username:String(this._acting.username).toLowerCase(), ownerId:this._acting.id,
      box:JSON.stringify(box), current:JSON.stringify(current)};
  },
  canAdoptRecovery(guard){
    if(!guard || !this._acting || this.sessionToken!==guard.token || this._acting.id!==guard.ownerId || String(this._acting.username||'').toLowerCase()!==guard.username ||
       this._inflight || this._unretainedAttempt || this._outboxStorageFailed || this._outboxBlocked) return false;
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return false;
    if(typeof CARE_REVIEW!=='undefined' && (CARE_REVIEW.devotionPending?.() || CARE_REVIEW.clinicalPending?.())) return false;
    const read=this.readOutbox();
    return read.status==='available' && JSON.stringify(read.box)===guard.box && JSON.stringify(this.patches())===guard.current &&
      (!this.hasPendingLocal() || JSON.parse(guard.current).length>0);
  },
  // Includes open-page equipment actions and referral markers/checks, which
  // can also survive in IndexedDB after the referral desk or page is closed.
  pageOnlyActionPending(){
    try{ return Boolean((typeof EQUIPMENT_LOANS_UI!=='undefined' && EQUIPMENT_LOANS_UI.hasUnconfirmed?.()) ||
      (typeof HOSTED_REFERRALS!=='undefined' && HOSTED_REFERRALS.hasUnconfirmed?.())); }catch(_e){ return true; }
  },
  commandActionPending(){
    return Boolean(this._clinicalBusy || this.pageOnlyActionPending() ||
      (typeof CARE_REVIEW!=='undefined' && (CARE_REVIEW.devotionPending?.() || CARE_REVIEW.clinicalPending?.())));
  },
  transitionWorkAtRisk(){
    const active=Boolean(typeof AUTH!=='undefined' && AUTH.user && this._shadow && Object.hasOwn(this._shadow,'__settings'));
    const pendingCommand=typeof CARE_REVIEW!=='undefined' && (CARE_REVIEW.devotionPending?.() || CARE_REVIEW.clinicalPending?.());
    const pendingForm=active && typeof unsubmittedFormPending==='function' && unsubmittedFormPending();
    return Boolean(pendingCommand || this.pageOnlyActionPending() || pendingForm || this._heldReviewBusy || this._heldReviewWrite || active && (this.hasPendingLocal() || this._inflight || this._pulling || this._clinicalBusy || this._activationBusy));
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
  /* Whose work this page is holding. Used only to let that same person sign
     back in to finish their own save; never as a claim about anyone else. */
  pageWorkOwner(){
    try{ if(typeof AUTH!=='undefined' && AUTH.user && AUTH.user.username) return String(AUTH.user.username).toLowerCase(); }catch(_e){}
    if(this._pageOwner) return String(this._pageOwner).toLowerCase();
    try{ if(typeof DB!=='undefined' && DB.db && DB.db.meta && DB.db.meta.snapshotOwner) return String(DB.db.meta.snapshotOwner).toLowerCase(); }catch(_e){}
    return '';
  },
  pageWorkOwnerId(){
    try{ if(typeof AUTH!=='undefined' && AUTH.user && typeof AUTH.user.id==='string' && AUTH.user.id) return AUTH.user.id; }catch(_e){}
    return typeof this._pageOwnerId==='string' ? this._pageOwnerId : '';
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
    if(this.pageOnlyActionPending()) return false;
    /* A browser that will not keep a copy has nothing to carry across a session
       change. While work is still only in this page the flag keeps its one
       honest job - stopping a snapshot from replacing it, and making the
       sign-in screen offer resume/handover - so it is not cleared here. Once
       there is nothing in the page, it protects nothing and must go. */
    if(this.readOutbox().status==='nopersist'){
      if(this.hasPendingLocal() || this.loadOutbox() || this._unknownPushOutcome || this._inflight) return false;
      this.clearTransitionReview();
      this.transitionNotice='Earlier unsaved changes were in this page and this browser will not keep a copy of them. Nothing was saved on their behalf; check the records you were editing.';
      return true;
    }
    if(this._inflight || this._outboxStorageFailed || this._outboxBlocked || this.outboxReadRisk() || this._unknownPushOutcome) return false;
    const box=this.loadOutbox();
    const held=box && Array.isArray(box.patches) ? box.patches.length : 0;
    /* Work the server already answered is not an unknown outcome: it was
       refused, so no receipt can exist and nothing about its fate is open. */
    if(held && box.refused===true && !this.hasPendingLocal() && !this._unretainedAttempt){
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
    this.message = this.outboxReadRisk()
      ? 'Browser-held work cannot be checked. Keep this page open and restore storage access before retrying; an older copy was not assumed absent or removed.'
      : this.sessionOnly()
      ? 'Sync is paused for this page, not for the clinic: this browser will not keep a copy of changes. Retry now to check them with the shared source, and keep the page open until the outcome is confirmed.'
      : this.heldOutbox() > 0
        ? 'Sync is paused because earlier work could not be confirmed and is held in this browser. Some changes may already be on the shared source; retry now to check it, and keep this page open because unsaved changes may be lost if it closes.'
        : 'Sync is paused because earlier work could not be confirmed. Some changes may already be on the shared source. Retry now; if it still cannot be confirmed, save the changes again or have the person who typed them sign in.';
    this.bump();
  },

  /* Nothing is outstanding: no diff in this page, no box, no unknown outcome,
     no review, and the shared source is reachable. This is the only state in
     which the console may say the work is saved - and it is the state a clean
     session should reach and then stay in. */
  noOutstandingWork(){
    const status=this.readOutbox().status;
    if(status!=='absent' && status!=='nopersist') return false;
    const busy=Boolean(this._inflight || this._pulling || this._clinicalBusy || this._activationBusy || this._heldRecoveryPromise || this._heldReviewBusy || this._heldReviewWrite || this.pageOnlyActionPending() ||
      (typeof CARE_REVIEW!=='undefined' && (CARE_REVIEW.devotionPending?.() || CARE_REVIEW.clinicalPending?.())));
    const pendingForm=typeof unsubmittedFormPending==='function' && unsubmittedFormPending();
    return !busy && !pendingForm && !this.hasPendingLocal() && !this.loadOutbox() &&
      !this._outboxBlocked && !this._outboxStorageFailed && !this._unknownPushOutcome && !this.transitionReviewPending();
  },
  settled(){ return this.state==='connected' && this.noOutstandingWork(); },
  /* A session must not end leaving work behind that nobody knows about.
     Before the token is thrown away, everything this page holds is offered to
     the shared source once: what is only in the page is sent, what is held is
     confirmed by receipt (never resent), and what could not be saved is
     reported with counts - so it is a fact the person leaving can see and an
     auditor can read, not an "unconfirmed" chip in somebody else's session. */
  async settleBeforeLeaving(opts={}){
    const out={ok:true, pending:0, held:0, unconfirmed:false, saved:0, reason:'', message:'', ms:0};
    const t0=Date.now();
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()){
      out.ok=false; out.reason='form_open'; out.message='An open form has unsubmitted entries. Submit it or deliberately close it before signing out.'; return out;
    }
    if(!this.sessionToken){ out.ok=false; out.reason='no_session'; out.message='The online session is no longer available to confirm this save. Sign in again to finish it.'; return out; }
    if(typeof navigator!=='undefined' && navigator && navigator.onLine===false){
      out.ok=false; out.reason='offline';
      out.pending=this.patches().length; out.held=this.heldOutbox();
      out.message='This device has no network, so nothing more can be saved now.';
      return out;
    }
    /* No deadline by default: signing out waits for the save, because that is
       the whole promise. A caller that cannot wait (an inactivity timer) passes
       a budget and gets an honest "still saving" answer instead. */
    const budget=Math.max(0, Number(opts.timeoutMs)||0),leaveContext=this.readContext();
    const work=(async()=>{
      // A referral marker can survive reload while the desk has never been
      // opened in this page. Recheck it before claiming the session is clear.
      if(typeof HOSTED_REFERRALS!=='undefined' && typeof AUTH!=='undefined' && AUTH.online && AUTH.user){
        try{await HOSTED_REFERRALS.watchSession();}catch(_e){}
      }
      if(!this.sameReadContext(leaveContext))return;
      if(this._pushPromise){ try{ await this._pushPromise; }catch(_e){} }
      if(!this.sameReadContext(leaveContext))return;
      if(this.heldOutbox()>0){
        let actor=null;
        try{ actor=(typeof AUTH!=='undefined' && AUTH.user && AUTH.user.username)||null; }catch(_e){}
        try{ await this.attemptOutbox(actor); }catch(_e){}
      }
      if(!this.sameReadContext(leaveContext))return;
      if(!this.heldOutbox() && !this.outboxReadRisk() && !this._unknownPushOutcome && !this._outboxBlocked && !this._outboxStorageFailed &&
         (this.patches().length || (typeof APPX!=='undefined' && APPX.dirty))){
        try{ await this.push({resumeSave:true}); }catch(_e){}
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
      out.message='The save is still running. Keep this page open, give it a moment, and try again.';
      return out;
    }
    if(!this.sameReadContext(leaveContext)){
      out.ok=false;out.reason='session_changed';out.message='The session or its scope changed before the save check completed.';out.ms=Date.now()-t0;return out;
    }
    /* A review flag raised by a page exit protects work only while that work is
       still unconfirmed. Once this save has settled everything the host holds,
       leaving the flag would refuse a sign-out that is now honest - and would
       keep refusing it for the life of the tab. resolveStaleTransition() is the
       only path that clears it, and it declines whenever anything may remain. */
    if(this.transitionReviewPending() && !this.transitionWorkAtRisk()) this.resolveStaleTransition();
    out.pending=this.patches().length;
    out.held=this.heldOutbox();
    out.unconfirmed=Boolean(this._unknownPushOutcome);
    out.saved=Math.max(0, (this._lastPushCount||0));
    const readStatus=this.readOutbox().status;
    const storageUncertain=(readStatus!=='absent' && readStatus!=='nopersist') || this._outboxStorageFailed || this._outboxBlocked;
    const formPending=typeof unsubmittedFormPending==='function' && unsubmittedFormPending();
    const externalAction=this.pageOnlyActionPending();
    const busy=Boolean(this._inflight || this._pulling || this._clinicalBusy || this._activationBusy || this._heldReviewBusy || this._heldReviewWrite || this._heldRecoveryPromise ||
      (typeof CARE_REVIEW!=='undefined' && (CARE_REVIEW.devotionPending?.() || CARE_REVIEW.clinicalPending?.())));
    out.ok = !out.pending && !out.held && !out.unconfirmed && !storageUncertain && !busy && !externalAction && !formPending && !this.transitionReviewPending();
    if(out.ok){
      this.clearTransitionReview();
      this.state='connected';
      this.message='All changes are confirmed on the shared source.';
      this.saved=new Date().toISOString();
      this.bump();
      out.message='All changes are confirmed on the shared source.';
    }else{
      out.reason = formPending ? 'form_open' : externalAction ? 'external_action_unconfirmed' : storageUncertain && !out.held ? 'storage_unreadable' : busy ? 'busy' : out.held ? 'held' : out.unconfirmed || this.transitionReviewPending() ? 'unconfirmed' : 'pending';
      out.message = out.reason==='form_open'
        ? 'An open form has unsubmitted entries. Submit it or deliberately close it before signing out.'
        : out.reason==='external_action_unconfirmed'
          ? 'An equipment or referral action is still running or unconfirmed. Keep this page open and check its original receipt or arrange authorized review.'
        : out.reason==='storage_unreadable'
        ? 'Browser-held work cannot be checked safely. Keep the browser data and retry; no complete save is claimed.'
        : out.reason==='busy'
          ? 'An operation is still running. Wait for it to finish, then save and sign out again.'
          : this.sessionOnly()
            ? `${out.pending} change${out.pending===1?' is':'s are'} still only in this page, and this browser will not keep a copy.`
            : `${out.pending} change${out.pending===1?' is':'s are'} not yet confirmed${out.held?` and ${out.held} held in this browser`:''}; some may already be on the shared source.`;
    }
    out.ms=Date.now()-t0;
    return out;
  },

  /* Persist the control on the host while the same session is still open.
     This records the browser's report, not an independent proof of all work.
     Reuse the identifier if a response is lost so a retry is not a new event. */
  async recordSessionSave(opts={}){
    const token=this.sessionToken,context=this.readContext();
    if(!token || !this.settled() || this.transitionWorkAtRisk())
      return {ok:false, reason:'not_settled', message:'Finish saving this session before recording the sign-out control.'};
    const rev=Number(this.rev)||0;
    if(!this._saveControl || this._saveControl.token!==token || this._saveControl.rev!==rev || !this.sameReadContext(this._saveControl.context)){
      let id='';
      try{ if(globalThis.crypto && globalThis.crypto.randomUUID) id=globalThis.crypto.randomUUID(); }catch(_e){}
      if(!id){
        try{ const bytes=new Uint8Array(24); globalThis.crypto.getRandomValues(bytes); id=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''); }catch(_e){}
      }
      if(!id) id=`save-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
      this._saveControl={id, token, rev, context};
    }
    const control=this._saveControl;
    try{
      const r=await this._json('api/session/save-control', {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({controlId:control.id, rev:control.rev}), ...(opts.timeoutMs ? {timeoutMs:opts.timeoutMs} : {})});
      if(!this.sameReadContext(context) || this._saveControl!==control)
        return {ok:false,reason:'session_changed',message:'The session or account scope changed while the save control was recorded.'};
      if(!r || !r.ok || !r.body || r.body.ok!==true || r.body.controlId!==control.id)
        return {ok:false, reason:'audit_unconfirmed', message:(r && r.body && r.body.error) || 'The shared source did not confirm the session-save control.'};
      if(!this.settled() || this.transitionWorkAtRisk() || Number(this.rev)!==rev)
        return {ok:false, reason:'new_work', message:'Work changed while sign-out was being recorded. Save it and try again.'};
      control.confirmed=true;
      return {ok:true, controlId:control.id};
    }catch(_e){
      return {ok:false, reason:'audit_unconfirmed', message:'The session-save control could not be confirmed. Retry while connected.'};
    }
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
    const { preserveTokenOn401, skipAuthHeader, openingRequest, timeoutMs = 20000, ...fetchOpts } = opts || {};
    const requestToken=this.sessionToken, requestContext=this.readContext();
    /* The issued token is not a workspace session until scoped adoption (and
       any first-password gate) finishes. Only the sign-in's own identity,
       scoped reads and guarded recovery requests may use it in that interval. */
    if(!skipAuthHeader && this._openingLoginToken && this._openingLoginToken===requestToken && openingRequest!==true)
      return {status:0,ok:false,body:{ok:false,code:'signin_in_progress',error:'Sign-in is still opening; no workspace request was sent.'}};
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
      const resolvedUrl = this.resolveApiUrl(url);
      const isCrossOrigin = typeof location !== 'undefined' && /^https?:\/\//i.test(resolvedUrl) && !resolvedUrl.startsWith(location.origin);
      const credMode = isCrossOrigin ? 'omit' : 'same-origin';
      const reqInit = Object.assign({cache:'no-store',credentials:credMode}, fetchOpts, {headers});
      if(controller && !reqInit.signal) reqInit.signal = controller.signal;
      r = await fetch(resolvedUrl, reqInit);
    }catch(err){
      if(timedOut) throw new Error('The shared online service timed out while responding. Check your connection and try again.');
      throw err;
    }finally{
      if(timer) clearTimeout(timer);
    }
    const latency = Math.round(nowMs()-t0);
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
    // A response from an older session or scope must not expire or alter the new one.
    if(!skipAuthHeader && !this.sameReadContext(requestContext)) return {status:r.status,ok:false,body:{code:'session_changed',error:'The session changed while the request was in flight.'}};
    this.latency=latency;
    if(!r.ok && body && body.code === 'kv_quota_exceeded'){
      const retrySeconds = Math.max(300, Math.min(3600, Number(body.retryAfterSeconds) || 300));
      this._kvRetryAt = Date.now() + retrySeconds * 1000;
      this._kvFailure = { status:r.status, ok:false, body };
      this.state = 'error'; this.message = body.error || 'The online database has reached a provider usage limit.';
      if(this._poll) this.startPolling();
      this.bump();
    }
    /* A wrong unlock password is not evidence that the session was revoked.
       The host distinguishes it from an expired/unauthorized session; keep the
       locked workspace and its work instead of treating it as a sign-out. */
    const wrongUnlockPassword=url==='api/auth/unlock' && body && body.code==='invalid_unlock_password';
    if(r.status === 401 && this.sessionToken && !preserveTokenOn401 && !skipAuthHeader && !wrongUnlockPassword){
      /* The host ended the session (idle window, revocation, a sign-in from
         another browser, or restart). Anything typed but not yet accepted is held
         against this account before the session goes, so signing back in finishes
         the save. A superseded window says so, because "signed out" with no reason
         looks like a fault to the person sitting in front of it. */
      const superseded = Boolean(body && body.code === 'session_superseded');
      /* A 401 rejects this request, not earlier chunks in the same push. */
      if(this._activePush && this._activePush.sentChunks>0){
        this._unknownPushOutcome=true; this.markTransitionReview();
      }
      const rejectedFirstPush=Boolean(url==='api/state' && String(fetchOpts.method||'GET').toUpperCase()==='PUT' && this._activePush && this._activePush.sentChunks===0 && !this._unknownPushOutcome);
      try{ if(url !== 'api/auth/logout') this.holdWork(!this._unknownPushOutcome, null, true, rejectedFirstPush); }catch(_e){}
      this.storeToken(null);
      if(typeof SESSION !== 'undefined' && AUTH.user) SESSION.serverExpired(superseded ? 'superseded' : 'server',{firstPushRejected:rejectedFirstPush});
    }
    return {status:r.status, ok:r.ok, body};
  },
  /* A newly issued token is not an open workspace until the scoped pull (and,
     for first login, the password change) completes. Arm a tab marker before
     any asynchronous pull or release so a reload cannot resume it as one. */
  rememberUnopenedToken(token){
    try{
      sessionStorage.setItem(SYNC_UNOPENED_SESSION_KEY,'1');
      if(sessionStorage.getItem(SYNC_UNOPENED_SESSION_KEY)!=='1') throw Error('marker not retained');
      sessionStorage.setItem('carelink.session',token);
      if(sessionStorage.getItem('carelink.session')!==token) throw Error('token not retained');
      return true;
    }catch(_e){
      /* No unmarked token may survive as an apparently open session. If the
         marker remains while the token cannot be retained, fail closed. */
      try{
        sessionStorage.removeItem('carelink.session');
        if(sessionStorage.getItem('carelink.session')===null) sessionStorage.removeItem(SYNC_UNOPENED_SESSION_KEY);
      }catch(_ignored){}
      return false;
    }
  },
  beginUnopenedLogin(token){
    this.sessionToken=token;
    this._openingLoginToken=token;
    this._openingMarkerStored=this.rememberUnopenedToken(token);
  },
  finishUnopenedLogin(token){
    if(!token || this.sessionToken!==token || this._openingLoginToken!==token) return false;
    if(this._openingMarkerStored){
      try{
        if(sessionStorage.getItem('carelink.session')!==token || sessionStorage.getItem(SYNC_UNOPENED_SESSION_KEY)!=='1') return false;
        sessionStorage.removeItem(SYNC_UNOPENED_SESSION_KEY);
        if(sessionStorage.getItem(SYNC_UNOPENED_SESSION_KEY)!==null) return false;
      }catch(_e){ return false; }
    }
    this._openingLoginToken=null; this._openingMarkerStored=false;
    this._scopeRefreshRequired=false;this._scopeSelfRequired=false;
    this.storeToken(token);
    return true;
  },
  unopenedLoginPending(){
    if(this._openingLoginToken || this._unopenedLoginToken) return true;
    try{ return sessionStorage.getItem(SYNC_UNOPENED_SESSION_KEY)==='1'; }catch(_e){ return false; }
  },
  async abandonUnopenedLogin(token){
    if(!token || (this.sessionToken && this.sessionToken!==token) ||
       (this._unopenedLoginToken && this._unopenedLoginToken!==token)) return false;
    this._unopenedLoginToken=token;
    this._openingLoginToken=null; this._openingMarkerStored=false;
    this.rememberUnopenedToken(token);
    /* A release-only token is not available to ordinary app requests, even
       if a previous account's page remains open for safe form handling. */
    this.sessionToken=null;
    clearTimeout(this._timer); this.stopPolling();
    let confirmed=false;
    try{
      const r=await this._json('api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CareLink-Session':token},
        body:'{}',skipAuthHeader:true,preserveTokenOn401:true,timeoutMs:6000});
      confirmed=Boolean(r && r.ok===true && r.body && r.body.ok===true);
    }catch(_e){}
    if(confirmed && this._unopenedLoginToken===token && !this.sessionToken){
      this._unopenedLoginToken=null;
      try{
        if(sessionStorage.getItem('carelink.session')===token) sessionStorage.removeItem('carelink.session');
        if(sessionStorage.getItem('carelink.session')===null) sessionStorage.removeItem(SYNC_UNOPENED_SESSION_KEY);
      }catch(_e){}
    }
    return confirmed;
  },
  async retryUnopenedLoginRelease(){
    if(this._openingLoginToken) return false;
    if(!this.unopenedLoginPending()) return true;
    let token=this._unopenedLoginToken;
    if(!token) try{ token=sessionStorage.getItem('carelink.session'); }catch(_e){}
    if(!token || this.sessionToken) return false;
    return this.abandonUnopenedLogin(token);
  },
  /* A token alone is not the whole read context: an in-place role/area change
     or a replacement AUTH session can happen while a snapshot is in flight. */
  userScope(user){
    return JSON.stringify([user?.id,user?.username,user?.roleId,user?.countyId,user?.areaId,user?.areaIds||[],user?.permOverrides||null,user?.status,user?.active,user?.unconfirmed]);
  },
  readContext(){
    const user=typeof AUTH!=='undefined' ? AUTH.user : null;
    const session=typeof AUTH!=='undefined' ? AUTH.session : null;
    const scope=this.userScope(user);
    const acting=JSON.stringify([this._acting?.id,this._acting?.username]);
    return {token:this.sessionToken,user,session,scope,acting,online:typeof AUTH!=='undefined' && AUTH.online,
      opening:this._openingLoginToken||null,scopeUnverified:Boolean(this._scopeRefreshRequired)};
  },
  sameReadContext(before){
    if(!before)return false;
    const now=this.readContext();
    return now.token===before.token && now.user===before.user && now.session===before.session &&
      now.scope===before.scope && now.acting===before.acting && now.online===before.online &&
      now.opening===before.opening && now.scopeUnverified===before.scopeUnverified;
  },
  /* A confirmation-only endpoint may check an already attempted action when
     only the local refresh flag changed. Every identity/scope component must
     still match, and the response itself remains bound to the current context.
     This is never permission to send or replay a write. */
  sameReceiptContext(before){
    return this.sameReadContext(before) || Boolean(before && before.scopeUnverified===false && this._scopeRefreshRequired &&
      this.sameReadContext({...before,scopeUnverified:true}));
  },
  requireScopeRefresh(expectSelf=true){
    this._scopeRefreshRequired=true;this._scopeSelfRequired=Boolean(this._scopeSelfRequired || expectSelf);
    this.pendingRemote=true;this.state='error';
    this.message='The account or scope changed while receiving updates. Refresh the current scoped workspace; if identity cannot be verified, sign in again. Keep unfinished entries.';
    this.bump();
  },
  scopeSignature(scope){
    // Undefined is an older host without scope metadata; null denotes a
    // malformed new envelope. Do not combine old and new envelopes in one
    // multi-part read. Older hosts alone cannot attest unchanged scope.
    if(scope===undefined)return undefined;
    if(!scope || typeof scope!=='object' || typeof scope.userId!=='string' || !scope.userId ||
       typeof scope.username!=='string' || !scope.username || typeof scope.roleId!=='string' || !scope.roleId ||
       typeof scope.countyId!=='string' || !Array.isArray(scope.areaIds) || scope.areaIds.some(a=>typeof a!=='string'))return null;
    return JSON.stringify([scope.userId,scope.username.toLowerCase(),scope.roleId,scope.countyId,[...new Set(scope.areaIds)].sort()]);
  },
  scopeSelfPresent(){
    const user=typeof AUTH!=='undefined' ? AUTH.user : null,name=String(user?.username||'').toLowerCase();
    return Boolean(user && Array.isArray(DB.db?.users) && DB.db.users.some(u=>u &&
      (u.id===user.id || (name && String(u.username||'').toLowerCase()===name))));
  },
  checkServerScope(body){
    const scope=body?.effectiveScope,signature=this.scopeSignature(scope);
    if(signature===undefined)return true;
    const user=typeof AUTH!=='undefined' ? AUTH.user : null;
    if(signature===null){if(user && !this._openingLoginToken)this.requireScopeRefresh(this.scopeSelfPresent());return false;}
    // During login the scoped identity is checked against the authenticated
    // principal after the snapshot opens, not against the previous page user.
    if(this._openingLoginToken || this._acting || !user)return true;
    const current=this.scopeSignature({userId:user.id,username:user.username,roleId:user.roleId,
      countyId:typeof user.countyId==='string'?user.countyId:'',areaIds:Array.isArray(user.areaIds)?user.areaIds:[]});
    if(signature===current)return true;
    const wasPresent=this.scopeSelfPresent();
    if(scope.userId===user.id && scope.username.toLowerCase()===String(user.username||'').toLowerCase()){
      const next={...user,roleId:scope.roleId,countyId:scope.countyId,areaIds:[...scope.areaIds]};
      if(next.areaId && !scope.areaIds.includes(next.areaId))delete next.areaId;
      AUTH.user=next;
    }
    this.requireScopeRefresh(wasPresent);
    return false;
  },
  sameScopeEnvelope(expected,body){
    const actual=this.scopeSignature(body?.effectiveScope);
    if(expected!==null && actual!==null && expected===actual)return true;
    if(typeof AUTH!=='undefined' && AUTH.user && !this._openingLoginToken)this.requireScopeRefresh(this.scopeSelfPresent());
    return false;
  },
  /* A delta is not a replacement for a new scoped snapshot. Recheck a clean
     page before using the newly observed scope; ambiguous or missing self rows
     stay unverified and do not authorize a local revision advance. */
  async revalidateScope(){
    if(!this._scopeRefreshRequired)return true;
    if(this.hasPendingLocal() || this.unconfirmedOutbox() || this.commandActionPending() ||
       (typeof unsubmittedFormPending==='function' && unsubmittedFormPending()))return false;
    const context=this.readContext();
    const ok=await this.pullFull();
    if(!ok || !this.sameReadContext(context))return false;
    this._scopeRefreshRequired=false;this._scopeSelfRequired=false;
    this.state='connected';this.message='The current scoped workspace has been refreshed.';
    this.softRefresh();
    return true;
  },
  sessionIdentityMatches(principal,user){
    return Boolean(principal && user && typeof principal.username==='string' && principal.username &&
      typeof principal.userId==='string' && principal.userId && typeof principal.roleId==='string' && principal.roleId &&
      typeof user.username==='string' && user.username && principal.username.toLowerCase()===user.username.toLowerCase() &&
      user.id===principal.userId && user.roleId===principal.roleId &&
      (!principal.countyId || !user.countyId || principal.countyId===user.countyId));
  },
  scopedIdentityMatches(principal){
    const users=DB.db && Array.isArray(DB.db.users) ? DB.db.users : [];
    const rows=users.filter(u=>u && (String(u.username||'').toLowerCase()===String(principal.username||'').toLowerCase() || u.id===principal.userId));
    /* An absent directory row may be a credential-only account. A conflicting
       or ambiguous row is never permission to pick a different identity. */
    return rows.length===0 || (rows.length===1 && this.sessionIdentityMatches(principal,rows[0]));
  },

  async login(username, password, device, opts={}){
    if(this.pageOnlyActionPending()){
      this.markTransitionReview();
      return {ok:false,code:'external_action_unconfirmed',error:'An equipment or referral action is still unconfirmed. Keep this page open and arrange authorized review before changing accounts.',status:0};
    }
    if(this._openingLoginToken) return {ok:false,code:'signin_in_progress',error:'A sign-in is still opening. Finish it before trying another account.',status:0};
    if(this.unopenedLoginPending() && !await this.retryUnopenedLoginRelease()){
      this.state='error';
      this.message='The previous sign-in did not open a workspace and its online session release is not confirmed. Retry sign-in while connected; keep this page and browser data.';
      this.bump();
      return {ok:false,code:'session_release_pending',error:this.message,status:0};
    }
    /* Flags belong to this attempt, not to an earlier refused sign-in. */
    this._resumeHeldWork=false; this._checkStorageAfterLogin=false;
    /* The marker is best effort and may be absent. Independently check the
       page before allowing a new identity to replace or inherit it. */
    const pendingCommand=typeof CARE_REVIEW!=='undefined' && (CARE_REVIEW.devotionPending?.() || CARE_REVIEW.clinicalPending?.());
    if(this.hasPendingLocal() || this._inflight || this._unretainedAttempt || this._unknownPushOutcome || pendingCommand)
      this.markTransitionReview();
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
      const box=this.loadOutbox();
      const owner=(!this.hasPendingLocal() && box && box.username ? String(box.username).toLowerCase() : this.pageWorkOwner());
      /* An unreadable copy must not lock everyone out of the sign-in screen.
         If no page work would be overwritten, authenticate and load only the
         new account's scoped snapshot; saving remains paused until storage can
         be checked. This must not expose the previous user's cached page. */
      const checkStorage=this.outboxReadRisk() && !this.hasPendingLocal() && !this._inflight && !this._unretainedAttempt && !this._unknownPushOutcome;
      /* A typed email or Chief alias is not the canonical account name. Offer
         an explicit identity check and compare the *authenticated* principal
         with the retained owner before any receipt, save or scoped adoption. */
      const canCheck=Boolean(owner || checkStorage);
      if(opts && opts.resumeHeldWork===true && canCheck){
        this._resumeHeldWork=true;
        this._checkStorageAfterLogin=checkStorage;
      } else {
        this.state='error';
        /* Every one of these sentences states what is held, what it is bound
           to, and what the person can actually do next. None of them asks the
           person to find an administrator who cannot reach this tab. */
        const heldNow = Number(this.heldOutbox() || 0);
        const heldPhrase = heldNow > 0 ? `${heldNow} unsent ${heldNow === 1 ? 'change' : 'changes'}` : 'unsent changes';
        /* Two guarantees run through every branch, so they are composed once
           rather than retyped (and half-remembered) three times:
             - the authenticated identity is verified before anything is sent,
               which is what stops account B taking work typed by account A;
             - nothing will be discarded, which is what makes the pause a pause
               rather than a loss. */
        const GUARANTEE_IDENTITY = 'The authenticated identity will be verified before anything is sent or replaced.';
        const GUARANTEE_KEPT = 'Nothing will be discarded.';
        this.message = checkStorage
          ? `This browser holds ${heldPhrase} it cannot read back. Sign in with your own account so the check can run against your records. ${GUARANTEE_IDENTITY} The unreadable copy will not be replaced. ${GUARANTEE_KEPT}`
          : canCheck
            ? `This browser holds ${heldPhrase} from an earlier session that was not confirmed. Sign in as ${owner || 'its owner'} to check them. ${GUARANTEE_IDENTITY} ${GUARANTEE_KEPT} Nothing is sent or replaced until you review the comparison.`
            : `This browser holds ${heldPhrase} whose owner could not be identified. Keep this tab open and sign in with the account that entered them to unlock the check. ${GUARANTEE_IDENTITY} ${GUARANTEE_KEPT}`;
        this.bump();
        return {ok:false,code:'work_recovery_required',error:this.message,status:0,
          canResume:canCheck, canHandover:false, owner:owner||'', held:this.heldOutbox()};
      }
    }
    const priorPageRev=this.rev;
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
    if(r.ok && r.body && typeof r.body.token==='string' && r.body.token){
      /* A success response that cannot identify its actor is not a usable
         session. Release its token as an unopened login, retaining a retry
         marker if that release is not acknowledged. */
      this.beginUnopenedLogin(r.body.token);
      try{
      const u=r.body.user, name=r.body.username;
      if(r.body.ok!==true || !u || typeof u!=='object' || Array.isArray(u) ||
         typeof u.id!=='string' || !u.id || typeof u.roleId!=='string' || !u.roleId ||
         typeof u.username!=='string' || !u.username || typeof name!=='string' || !name ||
         u.username.toLowerCase()!==name.toLowerCase() || !Number.isSafeInteger(r.body.rev) || r.body.rev<0){
        const releaseConfirmed=await this.abandonUnopenedLogin(r.body.token);
        this._acting=null; this._resumeHeldWork=false; this._checkStorageAfterLogin=false;
        this.rev=priorPageRev; this.state='error';
        this.message='The sign-in response did not identify a complete account and revision. No workspace was opened.'+
          (releaseConfirmed ? ' Retry while connected.' : ' The online session release was not confirmed; retry sign-in while connected to request it again.');
        this.bump();
        return {ok:false,code:'signin_unconfirmed',error:this.message,status:503};
      }
      /* Current hosts return the credential principal used to mint this token.
         Older hosts must prove it through whoami before a held copy or page
         work is sent. A username supplied by the browser is not that proof. */
      let principal=r.body.principal;
      if(!principal){
        let who=null;
        try{ who=await this._json('api/session/whoami',{openingRequest:true,preserveTokenOn401:true,timeoutMs:8000}); }catch(_e){}
        if(this.sessionToken!==r.body.token) return {ok:false,code:'session_changed',error:'The session changed before sign-in finished.',status:0};
        principal=who && who.ok===true && who.body && who.body.ok===true ? who.body.session : null;
      }
      if(!this.sessionIdentityMatches(principal,u) || String(principal.username).toLowerCase()!==String(name).toLowerCase()){
        const released=await this.abandonUnopenedLogin(r.body.token);
        this._acting=null; this._resumeHeldWork=false; this._checkStorageAfterLogin=false;
        this.rev=priorPageRev; this.state='error';
        this.message='The authenticated session identity could not be verified. No workspace was opened.'+
          (released?' Retry while connected.':' The online session release was not confirmed; retry while connected.');
        this.bump();
        return {ok:false,code:'signin_unconfirmed',error:this.message,status:503};
      }
      if(this._resumeHeldWork && !this._checkStorageAfterLogin){
        const name=String(principal.username).toLowerCase(), box=this.loadOutbox();
        const pageMismatch=this.hasPendingLocal() &&
          (!this.pageWorkOwner() || this.pageWorkOwner()!==name || !this.pageWorkOwnerId() || this.pageWorkOwnerId()!==principal.userId);
        const boxMismatch=box && (!box.username || String(box.username).toLowerCase()!==name ||
          (box.ownerId && box.ownerId!==principal.userId));
        if(pageMismatch || boxMismatch){
          const released=await this.abandonUnopenedLogin(r.body.token);
          this._acting=null; this._resumeHeldWork=false; this._checkStorageAfterLogin=false;
          this.rev=priorPageRev; this.state='error';
          this.message='The authenticated account does not match the identity that entered the held work. Nothing was sent or replaced; keep this page and browser data.'+
            (released?'':' The online session release is unconfirmed; retry while connected.');
          this.bump();
          return {ok:false,code:'work_recovery_required',error:this.message,status:503,canResume:false,canHandover:false,held:this.heldOutbox()};
        }
      }
      /* A first-password gate clears the workspace before it can load. It
         must not clear a page or retained copy being recovered. Change the
         password elsewhere, then return to this page to check the work. */
      if(r.body.passwordBeforeWorkspace && (this.hasPendingLocal() || this.transitionReviewPending() ||
         this.heldOutbox() || this.outboxReadRisk() || this._unknownPushOutcome)){
        const released=await this.abandonUnopenedLogin(r.body.token);
        this._acting=null; this._resumeHeldWork=false; this._checkStorageAfterLogin=false;
        this.rev=priorPageRev; this.state='error';
        this.message='This account must change its password before opening the workspace, but this page holds work to check. Keep this page and browser data; change the password on another device, then return to check the work.'+
          (released?'':' The online session release is unconfirmed; retry while connected.');
        this.bump();
        return {ok:false,code:'password_change_with_held_work',error:this.message,status:409};
      }
      /* No handover can discard another person's pending page work. The old
         sign-in-anyway path was not a durable or server-audited recovery. */
      this._handover = false;
      this._passwordBeforeWorkspace = false;
      this.rev = r.body.rev;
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
      this._acting={ id:principal.userId, username:principal.username };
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
        if(!this.heldOutbox() && !this.hasPendingLocal() && !this.outboxReadRisk() && !this._unknownPushOutcome) this.clearTransitionReview();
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
          if(!this.heldOutbox() && !this.hasPendingLocal() && !this.outboxReadRisk() && !this._unknownPushOutcome) this.clearTransitionReview();
          if(/confirmed on the shared source/.test(this.message||'')) confirmNotice=this.message;
        }
      }
      if(this.sessionToken!==loginToken)return {ok:false,code:'session_changed',error:'The session changed before sign-in finished.',status:0};
      /* Never open the old cached workspace under a newly authenticated
         session: even the same account may now have a narrower record scope.
         When the exact page work is in a readable held box, keep that box and
         load the host's current scoped snapshot for a safe comparison. */
      const storageOnlyCheck=Boolean(this._checkStorageAfterLogin && this.outboxReadRisk() && !this.hasPendingLocal());
      this._checkStorageAfterLogin=false;
      const blockedByOwnWork = !storageOnlyCheck && (this.transitionReviewPending() || this.riskySnapshotReplacement());
      const recoveryGuard=blockedByOwnWork ? this.recoverySnapshotGuard() : null;
      let pulled=null;
      if(!blockedByOwnWork || recoveryGuard){
        /* Recovery may have committed a known-unsent update after the login
           response was prepared. Its inline snapshot then predates that save. */
        const minimumRev=Math.max(Number(r.body.rev)||0,Number(this.rev)||0);
        pulled=await this.pullFull({openingWorkspace:true,minRev:minimumRev,inlineState:r.body.inlineState || null,
          checkUnreadableStorage:storageOnlyCheck,recoveryGuard});
      }
      if(this.sessionToken!==loginToken)return {ok:false,code:'session_changed',error:'The session changed before sign-in finished.',status:0};
      if(!pulled){
        const releaseConfirmed=await this.abandonUnopenedLogin(loginToken);
        if(this.sessionToken && this.sessionToken!==loginToken)
          return {ok:false,code:'session_changed',error:'The session changed before sign-in finished.',status:0};
        this.rev=priorPageRev; this._acting=null;
        this.state='error';
        this.message=blockedByOwnWork
          ? 'The current scoped workspace could not be opened without replacing unconfirmed page work. Keep this page and browser data; restore storage access and retry as its owner.'
          : 'The shared online state could not be loaded. No workspace was opened; retry while connected.';
        if(!releaseConfirmed) this.message+=' The online session release was not confirmed; retry sign-in while connected to request it again.';
        this.bump();
        return {ok:false,code:blockedByOwnWork?'work_recovery_required':'state_unavailable',error:this.message,status:503,
          canResume:blockedByOwnWork,canHandover:false,held:this.heldOutbox()};
      }
      if(!this.scopedIdentityMatches(principal)){
        const released=await this.abandonUnopenedLogin(loginToken);
        this._acting=null; this.rev=priorPageRev; this.state='error';
        this.message='The scoped account record did not match the authenticated session. No workspace was opened.'+
          (released?' Arrange authorised account review.':' The online session release is unconfirmed; retry while connected.');
        this.bump();
        return {ok:false,code:'signin_unconfirmed',error:this.message,status:503};
      }
      if(DB.db && DB.db.meta){
        DB.db.meta.snapshotOwner=signingIn;
        try{ if(typeof DB.persistState==='function') DB.persistState(); }catch(_e){}
      }
      this._acting=null;
      if(confirmNotice){ this.message=confirmNotice; this.bump(); }
      if(recoveryGuard){
        this.state='error';
        this.message='Signed in to your current scoped records. The earlier copy remains held and unconfirmed; compare it with the shared records before deciding what to do.';
        this.bump();
      }
      if(storageOnlyCheck){
        this.state='error';
        this.message='Signed in to your own shared records. Browser-held work could not be read and was not replaced; restore browser storage access and retry the check before saving.';
        this.bump();
      }
      if(this._resumeHeldWork){
        this._resumeHeldWork=false;
        this.clearTransitionReview();
      } else if(this.transitionReviewPending()){
        this.resolveStaleTransition();
      }
      if(!this.finishUnopenedLogin(loginToken)){
        const released=await this.abandonUnopenedLogin(loginToken);
        this.state='error'; this.message='The sign-in could not be safely completed in this tab. No workspace was opened.'+
          (released ? ' Retry while connected.' : ' The online session release was not confirmed; retry sign-in while connected.');
        this.bump();
        return {ok:false,code:'signin_unconfirmed',error:this.message,status:503};
      }
      return {ok:true, user:r.body.user, mustChange:!!r.body.mustChange, idleSeconds:r.body.idleSeconds, username:r.body.username, supersededClient:Boolean(r.body.supersededClient)};
      }catch(_e){
        if(this.sessionToken===r.body.token || this._unopenedLoginToken===r.body.token) await this.abandonUnopenedLogin(r.body.token);
        this._acting=null; this._resumeHeldWork=false; this._checkStorageAfterLogin=false;
        this.state='error'; this.message='Sign-in could not be completed. No workspace was opened; retry while connected to check the session release.';
        this.bump();
        return {ok:false,code:'signin_unconfirmed',error:this.message,status:503};
      }
    }
    if(r.ok){
      this.state='error';
      this.message='The sign-in response contained no usable session token. No workspace was opened; a server session may remain until it expires or is taken over.';
      this.bump();
      return {ok:false,code:'signin_unconfirmed',error:this.message,status:r.status};
    }
    const failure=(r && r.body && typeof r.body==='object') ? r.body : {};
    this.authError = failure.error || 'The shared online source did not accept that sign-in.';
    return {ok:false, code:failure.code||'failed', error:this.authError, status:r.status,
      /* Carried through so the sign-in form can offer the takeover rather than
         asking the person to wait for an idle window to run down. */
      canTakeover:Boolean(failure.canTakeover), heldForSeconds:failure.heldForSeconds};
  },

  /* A pagehide also occurs on reload and cannot await a save or a control
     audit. Do not turn it into a silent sign-out. Keep a best-effort copy of
     pending work; the host's idle/security expiry still applies. */
  releaseOnExit(){
    try{
      if(!this.sessionToken) return;
      if(this._inflight){ this._unknownPushOutcome=true; this.markTransitionReview(); }
      if(this.transitionWorkAtRisk()){
        this.markTransitionReview();
        if(this.hasPendingLocal() || this._activePush) this.holdWork();
      }
    }catch(_e){}
  },

  async logout(){
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()){
      this.state='error'; this.message='An open form has unsubmitted entries. Submit it or deliberately close it before signing out.'; this.bump();
      return false;
    }
    if(this._openingLoginToken && this._openingLoginToken===this.sessionToken)
      return this.abandonUnopenedLogin(this._openingLoginToken);
    const logoutToken=this.sessionToken,logoutContext=this.readContext();
    /* A hosted workspace may leave only after the same session's acknowledged
       control. Pre-workspace sign-in cleanup has no open workspace to save. */
    if(logoutToken && typeof AUTH!=='undefined' && AUTH.online && AUTH.user && !this._passwordBeforeWorkspace){
      // Recheck immediately before release too: a marker may have appeared
      // after the save-control report. This is not a cross-tab transaction.
      const context=this.readContext();let checked=true;
      if(typeof HOSTED_REFERRALS!=='undefined'){
        try{checked=await HOSTED_REFERRALS.watchSession();}catch(_e){checked=false;}
      }
      if(!this.sameReadContext(context) || !this.sameReadContext(logoutContext))return false;
      if(!checked){
        this.state='error';this.message='Referral recovery storage or the current session could not be checked. Stay signed in and retry.';this.bump();return false;
      }
      const control=this._saveControl,controlCurrent=Boolean(control && this.sameReadContext(control.context));
      const releaseRetry=Boolean(this._logoutReleasePending && controlCurrent && control.confirmed && control.token===logoutToken &&
        control.rev===this.rev && this.noOutstandingWork() && !this.transitionWorkAtRisk());
      if(!releaseRetry && (!controlCurrent || !control.confirmed || control.token!==logoutToken || control.rev!==this.rev || !this.settled() || this.transitionWorkAtRisk())){
        this.state='error'; this.message='Save this session and record the sign-out control before leaving.'; this.bump();
        return false;
      }
    }
    const before=this.transitionWorkAtRisk();
    if(before)this.markTransitionReview();
    clearTimeout(this._timer);
    if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.clearCredentialPack) PROD_SETUP.clearCredentialPack();
    if(this.sessionToken){
      this._logoutReleasePending=true;
      try{
        const result=await this._json('api/auth/logout', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}', timeoutMs:6000});
        if(!result || result.ok!==true || !result.body || result.body.ok!==true) return false;
      }catch(e){ return false; }
    }
    if(!this.sameReadContext(logoutContext))return false;
    const changed=before || this.transitionWorkAtRisk() || this.hasPendingLocal() || this.unconfirmedOutbox() ||
      (typeof unsubmittedFormPending==='function' && unsubmittedFormPending());
    if(changed){
      this.markTransitionReview();
      try{ this.holdWork(); }catch(_e){}
    }
    this.deviceOnlyOverride = false;
    this.storeToken(null);
    this._logoutReleasePending=false;
    if(!this._transitionWorkPending)this._shadow = {};
    this.stopPolling();
    this.state = changed ? 'error' : 'idle';
    if(changed) this.message='The session ended while new work was still pending. Sign in again as the same account to check it; it is not confirmed.';
    this.bump();
    return !changed;
  },

  async beat(){
    if(!this.sessionToken || this._openingLoginToken) return null;
    const context=this.readContext();
    try{
      const r = await this._json('api/session/beat', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}', timeoutMs:8000});
      if(!this.sameReadContext(context))return null;
      if(r.ok && r.body && r.body.token) this.storeToken(r.body.token);
      return r.ok ? r.body.expiresIn : null;
    }catch(e){ return null; }
  },

  async changePassword(current, next){
    const token=this.sessionToken, user=typeof AUTH!=='undefined' && AUTH.user, session=typeof AUTH!=='undefined' && AUTH.session;
    if(!token || !user || !session) return {ok:false,error:'Not connected to the host'};
    const before=this.readContext();
    const r = await this._json('api/auth/change-password', {method:'POST', headers:{'Content-Type':'application/json'},
      openingRequest:Boolean(this._passwordBeforeWorkspace), body: JSON.stringify({current, password: next})});
    if(!this.sameReadContext(before))
      return {ok:false,code:'session_changed',error:'The session changed while the password request was in flight. The change may have completed; verify it before continuing.'};
    if(r.ok && r.body && r.body.ok===true && r.body.rev) this.rev = Math.max(this.rev || 0, Number(r.body.rev) || 0);
    return {ok: Boolean(r.ok && r.body && r.body.ok === true), rev: r.body && r.body.rev, error: r.body && r.body.error};
  },

  /* ---- boot ----------------------------------------------------------- */
  async start(){
    if(this._entryRetryInProgress || this._passwordBeforeWorkspace) return;
    if(this.unopenedLoginPending()){
      this.stopPolling(); this.state='error';
      this.message='A previous sign-in did not open a workspace and its release is unconfirmed. Retry sign-in while connected.';
      this.bump(); return;
    }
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
    /* A token left after an unavailable whoami is not a verified workspace.
       Boot must not quietly pull, reconcile or poll under it without a user. */
    if(this.sessionToken && (typeof AUTH==='undefined' || !AUTH.user)){
      this.stopPolling(); this.state='error';
      this.message='The online session has not been verified. Sign in again while connected; no workspace was opened.';
      this.bump(); return;
    }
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
    if(this._entryRetryInProgress || this._passwordBeforeWorkspace || this.unopenedLoginPending() || (this.transitionReviewPending() && !this.sessionToken)) return;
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

  async _catchUpDeltasSince(fromRev, readContext=this.readContext(), expectedScope=null){
    if(!fromRev || fromRev <= 0) return true;
    try{
      const d = await this._json(`api/state?since=${fromRev}`, { openingRequest:Boolean(this._openingLoginToken && this._pulling), timeoutMs: 12000, preserveTokenOn401: true });
      if(!this.sameReadContext(readContext))return false;
      if(d && d.ok && d.body && (!this.checkServerScope(d.body) ||
         (expectedScope && !this.sameScopeEnvelope(expectedScope.signature,d.body))))return false;
      if(d && d.ok && d.body?.requiresScopedRefresh===true){
        if(!this._openingLoginToken && typeof AUTH!=='undefined' && AUTH.user)this.requireScopeRefresh(this.scopeSelfPresent());
        return false;
      }
      if(this.unconfirmedOutbox() || this.hasPendingLocal() || (typeof unsubmittedFormPending==='function' && unsubmittedFormPending())){
        this.pendingRemote=true;
        return true;
      }
      if(d && d.ok && d.body){
        if(Array.isArray(d.body.patches) && d.body.patches.length){
          const validSelf=this.applyPatchList(d.body.patches);
          // A self-row catch-up can legitimately replace the authenticated
          // principal. Do not finish a multi-part read made under the previous
          // scope, or after an ambiguous/removed self row; recheck identity.
          if(!validSelf || !this.sameReadContext(readContext)){
            this.requireScopeRefresh();return false;
          }
          this.rev = Number(d.body.rev) || this.rev;
          this.saved = d.body.saved || this.saved;
          DB.db.meta = Object.assign({}, DB.db.meta, { serverRev: this.rev, serverSaved: this.saved });
          if(typeof DB !== 'undefined' && DB.persistState) DB.persistState();
        } else if(d.body.unchanged && d.body.rev){
          this.rev = Math.max(this.rev || 0, Number(d.body.rev) || 0);
        }
      }
      return true;
    }catch(e){ return this.sameReadContext(readContext); }
  },

  async _tryFastPackPull(minRev, requireReferenceMaster, readToken=this.sessionToken, recoveryGuard=null, readContext=this.readContext()){
    const isCloudHost = Boolean(
      (this.server && this.server.cloud) ||
      (typeof APPX !== 'undefined' && APPX.host && APPX.host.cloud)
    );
    if(!isCloudHost || !this._canDecompressGzip()) return null;
    const delays = [0, 250, 600];
    let first = null;
    for(let attempt = 0; attempt < delays.length; attempt++){
      if(delays[attempt] > 0) await this._sleep(delays[attempt]);
      if(!this.sameReadContext(readContext))return false;
      try{
        first = await this._json('api/state?fast=1', {
          openingRequest:Boolean(this._openingLoginToken && this._pulling),
          preserveTokenOn401: attempt < delays.length - 1,
          timeoutMs: 35000
        });
      }catch(e){ first = null; }
      if(!this.sameReadContext(readContext))return false;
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
    if(!this.checkServerScope(first.body))return false;
    const expectedScope={signature:this.scopeSignature(first.body.effectiveScope)};
    const totalParts = Number(first.body.totalParts) || 1;
    const packRev = Number(first.body.rev) || 0;
    const chunks = new Array(totalParts);
    chunks[0] = first.body.part0;

    const fetchPart = async (partIdx) => {
      for(let pTry = 0; pTry < 4; pTry++){
        if(pTry > 0) await this._sleep(250 * pTry);
        if(!this.sameReadContext(readContext))return false;
        try{
          const pr = await this._json(`api/state?fast=1&part=${partIdx}&targetRev=${packRev}`, {
            openingRequest:Boolean(this._openingLoginToken && this._pulling),
            preserveTokenOn401: pTry < 3,
            timeoutMs: 35000
          });
          if(!this.sameReadContext(readContext) || this.kvBlocked()) return false;
          if(pr && pr.ok && pr.body && (!this.checkServerScope(pr.body) || !this.sameScopeEnvelope(expectedScope.signature,pr.body)))return false;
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
      if(!this.sameReadContext(readContext))return false;
      if(results.some(ok => !ok)) return null;
    }

    try{
      const unpacked = await this._gunzipBase64Json(chunks.join(''));
      if(!this.sameReadContext(readContext))return false;
      if(!unpacked || !unpacked.db || typeof unpacked.db !== 'object' || Number(unpacked.rev) !== packRev) return null;
      if(requireReferenceMaster && !(unpacked.db.meta && unpacked.db.meta.referenceMaster)) return null;
      if(!this.adoptRemote(unpacked.db, unpacked.rev || packRev, unpacked.saved || first.body.saved, recoveryGuard)) return false;
      if(!await this._catchUpDeltasSince(unpacked.rev || packRev, readContext, expectedScope)) return false;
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
    if(this._openingLoginToken && opts.openingWorkspace!==true && opts.afterPasswordChange!==true) return false;
    /* During an explicit storage-check sign-in, a clean page may load only the
       newly authenticated account's scoped snapshot. A recovery sign-in may
       also do so if an exact retained copy covers the current page; that copy
       remains held and is rechecked at the actual adoption boundary. */
    const checkStorage=Boolean(opts.checkUnreadableStorage===true && this._acting && this.outboxReadRisk() &&
      !this.hasPendingLocal() && !this._unretainedAttempt && !this._unknownPushOutcome && !this._inflight);
    const recoveryGuard=opts.recoveryGuard || null;
    const checkRecovery=this.canAdoptRecovery(recoveryGuard);
    if(this.transitionReviewPending() && !checkStorage && !checkRecovery){ this.pauseUnconfirmedSync(); return false; }
    if((this._passwordBeforeWorkspace && !opts.afterPasswordChange) || this.kvBlocked() || this._clinicalBusy || this._pulling || this._heldReviewBusy || this._heldReviewWrite || this._heldRecoveryPromise) return false;
    const readToken=this.sessionToken, readContext=this.readContext();
    // An already-started ordinary save (e.g. first-login audit) must settle
    // before adopting a snapshot. Do not turn that short overlap into a
    // permanently failed post-login / verified reference-master refresh.
    if(this._inflight && this._pushPromise)await this._pushPromise;
    if(!this.sameReadContext(readContext) || this._inflight || this._clinicalBusy || this._pulling || this.kvBlocked())return false;
    if(this.riskySnapshotReplacement() && !this.canAdoptRecovery(recoveryGuard)){ this.pauseUnconfirmedSync(); return false; }
    const minRev = Number(opts && opts.minRev) || 0;
    const requireReferenceMaster = Boolean(opts && opts.requireReferenceMaster);
    const inlineState = opts && opts.inlineState && typeof opts.inlineState === 'object' ? opts.inlineState : null;
    /* If POST /api/auth/login already included the complete non-paged Primary
       state snapshot, adopt it directly with zero extra round-trip or replica lag. */
    if(!requireReferenceMaster && inlineState && inlineState.db && Number.isSafeInteger(inlineState.rev) && inlineState.rev>=minRev &&
       (!Array.isArray(inlineState.pagedCollections) || inlineState.pagedCollections.length === 0)){
      if(!this.checkServerScope(inlineState))return false;
      if(!this.adoptRemote(Object.assign({}, inlineState.db), inlineState.rev, inlineState.saved, recoveryGuard)) return false;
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
      const fastOk = await this._tryFastPackPull(minRev, requireReferenceMaster, readToken, recoveryGuard, readContext);
      if(!this.sameReadContext(readContext))return false;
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
          if(!this.sameReadContext(readContext))return false;
          try{
            r = await this._json('api/state', { openingRequest:Boolean(this._openingLoginToken && this._pulling), preserveTokenOn401: attempt < delays.length - 1, timeoutMs: 30000 });
          }catch(e){
            r = null;
          }
          if(!this.sameReadContext(readContext) || this.kvBlocked()) return false;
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
        if(!this.checkServerScope(r.body))return false;
        const expectedScope={signature:this.scopeSignature(r.body.effectiveScope)};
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
            if(!this.sameReadContext(readContext))return null;
            try{
              page = await this._json(qs, {
                openingRequest:Boolean(this._openingLoginToken && this._pulling),
                preserveTokenOn401: pTry < pageDelays.length - 1,
                timeoutMs: 35000
              });
            }catch(e){
              page = null;
            }
            if(!this.sameReadContext(readContext))return null;
            if(this.kvBlocked()) return page;
            if(page && page.ok && page.body && (!this.checkServerScope(page.body) || !this.sameScopeEnvelope(expectedScope.signature,page.body)))return null;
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
          if(!this.sameReadContext(readContext))return false;
          if(!this.adoptRemote(remoteDb, baseRev, r.body.saved, recoveryGuard)) return false;
          if(maxSeenRev > baseRev){
            if(!await this._catchUpDeltasSince(baseRev, readContext, expectedScope)) return false;
          } else if(!this.sameReadContext(readContext)) return false;
          if(this.sessionToken!==readToken || this.kvBlocked()) return false;
          this.state='connected'; this.message='Reading the shared online source'; this.bump();
          return true;
        }catch(err){
          if(!this.sameReadContext(readContext) || this.kvBlocked()) return false;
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

  adoptRemote(db, rev, saved, recoveryGuard=null){
    // Recheck at the actual adoption boundary: a person or another callback
    // may have created unsaved work while pages were being downloaded. A
    // recovery exception is valid only while its exact held box and page match.
    if(recoveryGuard && !this.canAdoptRecovery(recoveryGuard)){ this.pauseUnconfirmedSync(); return false; }
    if(this.riskySnapshotReplacement() && !this.canAdoptRecovery(recoveryGuard)){ this.pauseUnconfirmedSync(); return false; }
    const keep = (DB.db && DB.db.meta) || {};
    const prevPrefs = (DB.db && DB.db.personalPrefs && typeof DB.db.personalPrefs === 'object') ? DB.db.personalPrefs : {};
    const storedPrefs = (typeof DB.loadLocalPrefs === 'function' && DB.loadLocalPrefs()) || null;
    if((db.meta?.schema||0) > (APP.schema||0)){
      this.state='error'; this.message='The host holds a newer schema — update this device';
      this.bump(); return false;
    }
    /* An already-open hosted workspace must not silently adopt a full poll
       for a different, ambiguous or newly scoped principal. Credential-only
       accounts may have no directory row, but a previously visible self row
       cannot simply disappear during the same session. Opening login has its
       own authenticated identity check after the snapshot is loaded. */
    if(typeof AUTH!=='undefined' && AUTH.online && AUTH.user && !this._acting && !this._openingLoginToken){
      const user=AUTH.user,name=String(user.username||'').toLowerCase();
      const matches=Array.isArray(db.users)?db.users.filter(u=>u && (u.id===user.id || (name && String(u.username||'').toLowerCase()===name))):[];
      const wasPresent=Array.isArray(DB.db?.users) && DB.db.users.some(u=>u && (u.id===user.id || (name && String(u.username||'').toLowerCase()===name)));
      if(matches.length>1 || (!matches.length && (wasPresent || this._scopeSelfRequired)) ||
         (matches.length===1 && (matches[0].id!==user.id || String(matches[0].username||'').toLowerCase()!==name))){
        this.requireScopeRefresh();return false;
      }
      if(matches.length===1){
        const row=matches[0];
        if(this.userScope(row)!==this.userScope(user)){
          // Observe the new context, but do not adopt pages fetched under the
          // old one. A subsequent complete read must verify that context.
          AUTH.user=row;this.requireScopeRefresh();return false;
        }
        for(const key of Object.keys(user))if(!Object.hasOwn(row,key))delete user[key];
        Object.assign(user,row);db.users[db.users.indexOf(row)]=user;
      }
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
        this._pageOwnerId=typeof AUTH.user.id==='string' ? AUTH.user.id : '';
        if(DB.db && DB.db.meta && !DB.db.meta.snapshotOwner) DB.db.meta.snapshotOwner=this._pageOwner;
      }
    }catch(_e){}
  },

  patches(){
    const out = [];
    const db = DB.db || {};
    for(const [c,val] of Object.entries(db)){
      if(!Array.isArray(val)) continue;
      /* Activation and emergency recovery codes are device-local only when
         explicitly used offline. Hosted code issuance/redemption is server-owned;
         never serialize a browser's code array into a shared-state patch. */
      if(['audit','mergeJournal','presence','weatherCache','pendingActivations','emergencyCodes'].includes(c)) continue;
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
    if(!this.available() || !this.sessionToken || this._clinicalBusy || this._passwordBeforeWorkspace || this._openingLoginToken || this._scopeRefreshRequired) return;
    if(this.kvBlocked()){ this.holdWork(); return; }
    if(this._pulling || (typeof REFERENCE_MASTER !== 'undefined' && (REFERENCE_MASTER.phase === 'uploading' || REFERENCE_MASTER.phase === 'loading'))) return;
    if(this._inflight){ this._queuedWhileInflight = true; return; }
    clearTimeout(this._timer);
    this._timer = setTimeout(()=>this.push(), 320);
  },

  async push(opts={}){
    const openingRecovery=Boolean(this._openingLoginToken && this._openingLoginToken===this.sessionToken && this._acting);
    if(this._pulling || !this.sessionToken || this._passwordBeforeWorkspace ||
       (this._scopeRefreshRequired && !(opts.resumeSave===true && openingRecovery)) ||
       (this._openingLoginToken && !(opts.resumeSave===true && openingRecovery)) || (this._clinicalBusy && !opts.clinicalPreflight)) return;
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
  holdWork(refused=false, forOwner=null, authFailed=false, knownUnsentAttempt=false){
    const latest = this.patches();
    const active=this._activePush;
    /* If the person reverted an edit while its response was lost, the current
       diff can be empty even though the original request may have committed. */
    const patches = latest.length ? latest : (this._unknownPushOutcome && active ? active.patches : []);
    if(!patches.length) return 0;
    const exactAttempt=Boolean(active && JSON.stringify(latest)===JSON.stringify(active.patches));
    const divergentAttempt=active && !exactAttempt
      ? {patches:active.patches, opIds:active.opIds, rev:active.rev, latestPatches:latest}
      : null;
    const definitelyUnsent=Boolean(!this._unknownPushOutcome && (!active || (knownUnsentAttempt && exactAttempt)));
    let username = null, ownerId=null;
    try{
      username=forOwner || this.pageWorkOwner() || null;
      if(username && String(username).toLowerCase()===this.pageWorkOwner()) ownerId=this.pageWorkOwnerId() || null;
    }catch(_e){}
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
      if(exactAttempt) opIds.push(...active.opIds);
      else {
        const chunk = 1200;
        for(let i = 0; i < patches.length; i += chunk)
          opIds.push(this._writeIdFor(patches.slice(i, i + chunk), i / chunk));
      }
    }catch(e){ /* a box without complete identifiers stays held for review */ }
    let read = this.readOutbox();
    const pageCopy=this._unretainedAttempt || this.outbox;
    if((read.status==='nopersist' || read.status==='absent') && pageCopy && pageCopy.sessionOnly && Array.isArray(pageCopy.patches) && pageCopy.patches.length)
      read={status:'available',box:pageCopy};
    if(read.status==='nopersist'){
      /* This browser will not persist anything - but the tab itself may still
         keep a copy, and a reload (the accident that actually loses a visit) is
         survived by that copy. Try it before saying the page is the only one. */
      this.outbox = Object.assign({}, this.outbox, {
        patches, rev:exactAttempt ? active.rev : this.rev, savedAt:new Date().toISOString(), username, ownerId,
        opIds: opIds.filter(id => typeof id === 'string' && id), exactAttempt, divergentAttempt, definitelyUnsent, sessionOnly:false,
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
      this._outboxStorageFailed=false; this._outboxBlocked=false;
      if(username) this._pageOwner=String(username).toLowerCase();
      this.outbox = Object.assign({}, this.outbox, {patches, rev:exactAttempt ? active.rev : this.rev, savedAt:new Date().toISOString(), username, ownerId, sessionOnly:true});
      this.state='error';
      this.message=`${patches.length} change${patches.length===1?' is':'s are'} in this page only: this browser will not keep a copy, so nothing survives the page closing. Retry now to save them to the shared source, or sign in and save again.`;
      this.bump();
      return 0;
    }
    if(read.status==='unavailable' || read.status==='invalid'){
      /* Keep the frozen attempt in this page without replacing an unreadable
         older device/tab copy. This is not a durable queue: if the page closes,
         the in-memory attempt may be lost. Multiple attempts are not merged. */
      if(!this._unretainedAttempt){
        this._unretainedAttempt={patches,rev:exactAttempt ? active.rev : this.rev,savedAt:new Date().toISOString(),username,ownerId,
          opIds:opIds.filter(id=>typeof id==='string' && id),exactAttempt,divergentAttempt,definitelyUnsent,sessionOnly:true,
          unknownOutcome:Boolean(this._unknownPushOutcome),authFailed:Boolean(authFailed),refused:Boolean(refused && !this._unknownPushOutcome)};
      }
      this._outboxStorageFailed=true;
      this._outboxBlocked=true;
      this.state='error';
      this.message='Browser-held work cannot be checked safely and was not replaced. Current changes may be lost if this page closes. Restore storage access and retry; do not clear browser data.';
      this.bump();
      return patches.length;
    }
    if(read.status==='available'){
      const previous=read.box;
      /* Even a superset of the same rows is not the same attempt: replacing
         its identifiers, revision or unknown-outcome flag can destroy the
         only association with a receipt. Never rewrite an existing box. */
      let identical=false;
      try{ identical=Boolean(previous && username && previous.username &&
        String(previous.username).toLowerCase()===String(username).toLowerCase() &&
        (previous.ownerId||null)===ownerId && JSON.stringify(previous.patches)===JSON.stringify(patches) &&
        (!this._unknownPushOutcome || previous.unknownOutcome===true) &&
        (!active || (previous.exactAttempt===true && JSON.stringify(previous.opIds)===JSON.stringify(active.opIds))));
      }catch(_e){}
      if(!identical){
        /* Another box may have appeared while the request was in flight. The
           current diff alone cannot reconstruct a lost frozen attempt after
           _activePush is released, so keep its identifiers and payload apart
           from the older copy for as long as this page remains open. */
        if(!this._unretainedAttempt){
          this._unretainedAttempt={patches,rev:exactAttempt ? active.rev : this.rev,savedAt:new Date().toISOString(),username,ownerId,
            opIds:opIds.filter(id=>typeof id==='string' && id),exactAttempt,divergentAttempt,definitelyUnsent,sessionOnly:true,
            unknownOutcome:Boolean(this._unknownPushOutcome),authFailed:Boolean(authFailed),refused:Boolean(refused && !this._unknownPushOutcome)};
        }
        this._outboxStorageFailed=true;
        this._outboxBlocked=true;
        this.state='error';
        this.message='Existing browser work was not replaced. Some current changes or their write identifiers may be only in this page; keep it open and check the held work.';
        this.bump();
      }
      return patches.length;
    }
    /* Only an *unknown* outcome is worth confirming later. Work held after a
       definite refusal (401, 403, quota, validation) is known not to have
       landed; asking the server about it would spend the very quota or link the
       refusal was caused by, and could never return a receipt anyway. */
    const unknownOutcome = Boolean(this._unknownPushOutcome);
    this.outbox = Object.assign({}, this.outbox, {
      patches,
      rev: exactAttempt ? active.rev : this.rev,
      savedAt: new Date().toISOString(),
      exactAttempt, divergentAttempt, definitelyUnsent,
      /* A session that ended is a refusal of the *session*, not of the work:
         the rows are fine and only need to be sent under a new sign-in. A later
         hold must not erase that fact, or the box becomes a content refusal it
         never was. */
      authFailed: Boolean(authFailed) || Boolean(this.outbox && this.outbox.authFailed),
      username, ownerId,
      opIds: opIds.filter(id => typeof id === 'string' && id),
      unknownOutcome,
      /* Only a hold caused by a per-row refusal has a known fate. A hold after
         a lost response, a sign-out or an exception does not, and must keep the
         conservative "may already be on the shared source" reading. */
      refused: Boolean(refused && !unknownOutcome)
    });
    this._outboxStorageFailed = !this.writeOutbox();
    if(this._outboxStorageFailed){
      /* If even the tab copy was not retained, keep the exact attempt in this
         page separately from any unreadable older browser copy. */
      let tabValue=null;
      try{ tabValue=sessionStorage.getItem(SYNC_OUTBOX_KEY); }catch(_e){}
      let tabRetained=false;
      try{ tabRetained=tabValue!==null && tabValue===JSON.stringify(this.outbox); }catch(_e){}
      if(!tabRetained && !this._unretainedAttempt)
        this._unretainedAttempt=Object.assign({},this.outbox,{sessionOnly:true});
    }
    if(this._outboxStorageFailed && this.readOutbox().status==='nopersist'){
      /* Storage may have failed only during this very write. Preserve the
         frozen attempt in memory just as when storage was blocked at boot. */
      this.outbox.sessionOnly=true;
      this._outboxStorageFailed=false;
      this.state='error';
      this.message=`${patches.length} change${patches.length===1?' is':'s are'} in this page only; a reload or tab close can lose it. Check the shared receipt now.`;
      this.bump();
    }else if(this._outboxStorageFailed){
      this.state = 'error';
      this.message = 'Changes are not confirmed by the shared source and browser storage failed. They may be lost if this page closes; do not rely on this device to retain them.';
      this.bump();
    }
    return patches.length;
  },

  /* Receipt lookup is also used by the manual button: neither a failed GET nor
     an unrecognized answer is permission to resend a potentially old batch. */
  async attemptOutbox(actor){
    const box=this.loadOutbox() || (this.outbox && this.outbox.sessionOnly ? this.outbox : null);
    if(!box){
      if(this.resolveStaleTransition()){ this.bump(); return true; }
      return false;
    }
    const result=await this.resendHeldWork(actor);
    return result.ok===true;
  },

  _heldResendKept(message, reason='kept', context=null){
    // An old asynchronous operation must not overwrite the status/message of
    // a replacement session, even though its held copy remains untouched.
    if(context && !this.sameReadContext(context))
      return {ok:false,reason:'changed',message:'The session changed while the held work was being checked. Nothing was cleared.'};
    this.state='error';
    /* After a reload the unknown flag may exist only in the stored copy, not
       in this.outbox. Older copies without a definite-unsent marker are also
       ambiguous; a failed receipt check is not evidence they were refused. */
    const box=this.loadOutbox();
    const maybeSent=Boolean(this._unknownPushOutcome || (this.outbox && this.outbox.unknownOutcome) ||
      (box && (box.unknownOutcome===true || (box.definitelyUnsent!==true && box.refused!==true))));
    this.message = maybeSent
      ? `${message} Some changes may already be on the shared source; the held copy has not been cleared.`
      : message;
    this.bump();
    return {ok:false, reason, message:this.message};
  },

  /* Serialize button, polling, sign-in and sign-out recovery: two attempts in
     one tab must not race to clear a box or transmit its chunks twice. */
  async resendHeldWork(actor){
    if(this._heldReviewBusy || this._heldReviewWrite) return this._heldResendKept('A held-work review is still running. Wait, then check again.', 'review_busy');
    if(this._heldRecoveryPromise) return this._heldRecoveryPromise;
    const promise=this._resendHeldWork(actor);
    this._heldRecoveryPromise=promise;
    try{ return await promise; }
    finally{ if(this._heldRecoveryPromise===promise) this._heldRecoveryPromise=null; }
  },
  async _resendHeldWork(actor){
    const box=this.loadOutbox() || (this.outbox && this.outbox.sessionOnly ? this.outbox : null);
    if(!box) return {ok:true, sent:0, duplicate:0, message:'There is no held work to send.'};
    if(!this.sessionToken) return this._heldResendKept('Sign in to check this held work.', 'no_session');
    const openingRecovery=Boolean(this._openingLoginToken && this._openingLoginToken===this.sessionToken && this._acting);
    if(this._openingLoginToken && (!openingRecovery || !actor || String(actor).toLowerCase()!==String(this._acting.username||'').toLowerCase()))
      return this._heldResendKept('Sign-in is still opening. Wait for its own recovery check.', 'signin_in_progress');
    if((this._unretainedAttempt && box!==this._unretainedAttempt) || box.additionalAttempts?.length)
      return this._heldResendKept('A separate attempt is still in this page. Neither copy can be cleared automatically; keep the page open and review both.', 'multiple_copies');
    if(box.refused===true && box.authFailed!==true)
      return this._heldResendKept('The shared source refused this work. Nothing was resent; review the affected records and correct them before saving again.', 'refused');
    let who=String((this._acting && this._acting.username) || ''), whoId=(this._acting && this._acting.id)||'';
    try{ if(!who && typeof AUTH!=='undefined' && AUTH.user){who=AUTH.user.username||'';whoId=AUTH.user.id||'';} }catch(_e){}
    if(!who || !whoId || !box.username || String(box.username).toLowerCase()!==String(who).toLowerCase() ||
       (actor && String(actor).toLowerCase()!==String(who).toLowerCase()) || (box.ownerId && box.ownerId!==whoId))
      return this._heldResendKept('This held work belongs to another account or its owner could not be verified. Nothing was sent.', 'other_account');
    const patches=box.patches, ids=Array.isArray(box.opIds) ? box.opIds : [];
    const chunk=1200, context=this.readContext();
    let snapshot=JSON.stringify(box);
    if(!Array.isArray(patches) || !patches.length || ids.length!==Math.ceil(patches.length/chunk) ||
       ids.some(id=>typeof id!=='string' || !/^[A-Za-z0-9_-]{12,100}$/.test(id)) || new Set(ids).size!==ids.length)
      return this._heldResendKept('This copy has no usable write identifier for every group. Keep it and review the affected records; it cannot be resent safely.', 'no_write_id');
    if(box.divergentAttempt)
      return this._heldResendKept('Changes were made while an earlier save was in progress. Both versions are kept; review the affected records before attempting another save.', 'concurrent_edit');
    const unchanged=()=>this.sameReadContext(context) && JSON.stringify(this.loadOutbox() || (this.outbox && this.outbox.sessionOnly ? this.outbox : null))===snapshot;
    const answers=[];
    for(let i=0;i<patches.length;i+=chunk){
      if(!unchanged()) return this._heldResendKept('The session or held copy changed while it was being checked. Nothing has been cleared.', 'changed', context);
      const slice=patches.slice(i,i+chunk), opId=ids[i/chunk];
      let r=null;
      try{
        r=await this._json('api/state/receipt', {method:'POST',headers:{'Content-Type':'application/json'},
          openingRequest:openingRecovery,body:JSON.stringify({opId,patches:slice})});
      }catch(_e){}
      if(!unchanged()) return this._heldResendKept('The session or held copy changed while it was being checked. Nothing has been cleared.', 'changed', context);
      const answer=r && r.ok && r.body;
      if(!answer || answer.ok!==true || answer.opId!==opId || typeof answer.known!=='boolean')
        return this._heldResendKept('The shared source could not verify this held work. Retry when it is reachable; nothing was resent.', 'receipt_unavailable');
      if(answer.known){
        if(answer.matches!==true || !Number.isSafeInteger(answer.rev) ||
           !Number.isSafeInteger(answer.applied) || !Number.isSafeInteger(answer.rejected) ||
           answer.applied<0 || answer.rejected<0 || answer.applied+answer.rejected!==slice.length)
          return this._heldResendKept('The receipt does not confirm the exact held changes. Review the affected records; nothing was resent.', 'receipt_mismatch');
        if(answer.rejected)
          return this._heldResendKept(`The earlier save included ${answer.rejected} refused change${answer.rejected===1?'':'s'}. Review and correct the affected records.`, 'refused');
        answers.push({opId,slice,known:true});
      }else{
        /* A watermark inside the same snapshot cannot detect an external
           rollback or restore. A missing receipt therefore never proves an
           attempted write did not happen. Only work explicitly captured before
           it was sent may be retried, and only against its unchanged revision. */
        if(box.definitelyUnsent!==true || answer.unchangedSinceBase!==true)
          return this._heldResendKept('The shared source cannot prove whether this earlier write was applied. Compare the held work with the shared records; nothing was resent.', 'receipt_window');
        if(!box.ownerId || box.ownerId!==whoId)
          return this._heldResendKept('This older copy has no verified account ID. It was kept and cannot be resent automatically; arrange authorised review.', 'owner_unverified');
        answers.push({opId,slice,known:false,expectedRev:Number(box.rev)});
      }
    }
    if(answers.some(group=>!group.known)){
      if(this._scopeRefreshRequired && !openingRecovery)
        return this._heldResendKept('Refresh the account scope before sending even known-unsent work. The held copy remains.', 'scope_unverified');
      /* Before the first retry, persist that it may be sent. If the response is
         lost or the host is later restored, a missing receipt must not turn a
         once-unsent batch into a second automatic application. A page-only
         box can be marked in memory; it cannot survive this page closing. */
      if(!unchanged()) return this._heldResendKept('The held copy changed before the retry was prepared. Nothing was sent.', 'changed', context);
      const armed=Object.assign({},box,{definitelyUnsent:false,unknownOutcome:true});
      this.outbox=armed;
      if(box===this._unretainedAttempt) this._unretainedAttempt=armed;
      if(!box.sessionOnly && !this.writeOutbox()){
        this._outboxStorageFailed=true;
        return this._heldResendKept('The retry could not be marked safely in browser storage. Nothing was sent; keep the page open.', 'retry_marker_failed');
      }
      const retained=this.loadOutbox();
      if(!retained || JSON.stringify(retained)!==JSON.stringify(armed)){
        this._outboxStorageFailed=true;
        return this._heldResendKept('The retry marker could not be read back. Nothing was sent; keep the page open.', 'retry_marker_failed');
      }
      snapshot=JSON.stringify(retained);
      this._unknownPushOutcome=true;
      this.markTransitionReview();
    }
    let sent=0, duplicate=0, expectedRev=Number(box.rev);
    for(const group of answers){
      if(group.known){ duplicate+=1; continue; }
      if(!unchanged()) return this._heldResendKept('The session or held copy changed before sending. Nothing has been cleared.', 'changed', context);
      const request={patches:group.slice,baseRev:Number.isSafeInteger(box.rev)?box.rev:this.rev,
        opId:group.opId,requireUnchangedRevision:expectedRev,ts:new Date().toISOString()};
      let r=null;
      try{ r=await this._json('api/state', {method:'PUT',headers:{'Content-Type':'application/json'},openingRequest:openingRecovery,body:JSON.stringify(request)}); }
      catch(_e){ return this._heldResendKept('The shared source could not be reached while sending. Retry the check when it is reachable.', 'send_unavailable', context); }
      if(!unchanged()) return this._heldResendKept('The session or held copy changed during sending. Nothing has been cleared.', 'changed', context);
      const body=(r && r.body)||{};
      if(!r || r.ok!==true) return this._heldResendKept(body.error || 'The shared source did not accept this retry. Review the held work.', 'send_refused');
      if(body.duplicate===true){
        if(body.ok!==true || body.opId!==group.opId || !Number.isSafeInteger(body.rev) || !Number.isSafeInteger(body.applied) || !Number.isSafeInteger(body.rejected) ||
           body.applied<0 || body.rejected<0 || body.applied+body.rejected!==group.slice.length || body.rejected)
          return this._heldResendKept('The earlier write was incomplete or included refused changes. Review the held records.', 'refused');
        duplicate+=1;
      }else{
        if(body.ok!==true || body.opId!==group.opId || body.rev!==expectedRev+1 || !Array.isArray(body.rejected) || !this.validPatchAccounting(body,group.slice.length))
          return this._heldResendKept('The retry answer was incomplete. The held copy has not been cleared.', 'incomplete');
        if(body.rejected.length)
          return this._heldResendKept(`${body.rejected.length} change${body.rejected.length===1?' was':'s were'} refused. Review and correct the affected records.`, 'refused');
        sent+=1;
      }
      expectedRev=body.rev;
      if(body.rev===this.rev+1) this.rev=body.rev;
      else if(body.rev>this.rev) this.pendingRemote=true;
    }
    if(!unchanged()) return this._heldResendKept('The held copy changed during recovery; it has not been cleared.', 'changed', context);
    /* Never rebase unrelated concurrent page edits. If the exact held diff is
       still the entire local diff it is safe to mark that page clean; otherwise
       leave newer edits pending. */
    const current=this.patches();
    if(current.length && JSON.stringify(current)!==JSON.stringify(patches))
      return this._heldResendKept('Held work reached the shared source, but this page also has newer changes. Keep the page open and review those changes before continuing.', 'newer_work');
    if(!this.dropOutbox(snapshot) || this.heldOutbox()>0 || this.outboxReadRisk())
      return this._heldResendKept('The shared source confirmed the work, but the browser copy could not be cleared. Retry the check.', 'clear_unconfirmed');
    this._unknownPushOutcome=false; this._outboxBlocked=false; this._outboxStorageFailed=false; this._refusedRows=0;
    this.clearTransitionReview();
    if(current.length){ this.rebase(); if(typeof APPX!=='undefined') APPX.dirty=false; }
    this.state=this._scopeRefreshRequired?'error':'connected';
    this.message=sent ? 'The held work has now been saved to the shared source.'
      : 'Browser-held work was confirmed on the shared source; the duplicate copy has been cleared. Nothing was resent.';
    if(this._scopeRefreshRequired)this.message+=' The account scope still needs a complete refresh before new work.';
    this.saved=new Date().toISOString(); this.bump();
    return {ok:true, sent, duplicate, message:this.message};
  },

  /* Compare only against records the host currently exposes to this account.
     Equality says what is present now, not whether a lost write ever happened. */
  async reviewHeldWork(){
    if(this._heldReviewBusy || this._heldReviewWrite || this._heldRecoveryPromise) return this._heldResendKept('A held-work check is still running. Wait, then compare again.', 'review_busy');
    this._heldReviewBusy=true;
    try{ return await this._reviewHeldWork(); }
    finally{ this._heldReviewBusy=false; }
  },
  async _reviewHeldWork(){
    this._heldComparison=null;
    if(this._scopeRefreshRequired)return this._heldResendKept('Refresh the account scope before comparing held records. The copy remains.', 'scope_unverified');
    const box=this.loadOutbox(), token=this.sessionToken;
    let who='', whoId=''; try{ if(typeof AUTH!=='undefined' && AUTH.user){who=AUTH.user.username||'';whoId=AUTH.user.id||'';} }catch(_e){}
    if(!token || !box) return this._heldResendKept('Sign in to check the held copy.', 'no_session');
    if((this._unretainedAttempt && box!==this._unretainedAttempt) || box.additionalAttempts?.length)
      return this._heldResendKept('A separate attempt is still in this page. Neither copy can be cleared automatically; keep the page open and review both.', 'multiple_copies');
    if(!who || !whoId || !box.username || !box.ownerId || box.ownerId!==whoId || String(who).toLowerCase()!==String(box.username).toLowerCase())
      return this._heldResendKept('The account ID for this held copy could not be verified. Nothing was revealed or changed; keep the copy and arrange authorised review.', 'other_account');
    const snapshot=JSON.stringify(box), current=this.patches(), context=this.readContext();
    /* A definite refusal can be corrected in the still-open page. Compare
       those corrections instead of forcing the rejected values back. */
    const corrected=Boolean(box.refused===true && !box.unknownOutcome && current.length &&
      box.patches.every(old=>current.some(p=>p && old && p.c===old.c && String(p.id)===String(old.id))));
    const patches=corrected ? current : [...box.patches, ...(box.divergentAttempt && Array.isArray(box.divergentAttempt.patches) ? box.divergentAttempt.patches : [])];
    if(patches.length>5000) return this._heldResendKept('There are too many changes to compare in one review. Keep the copy and review the records in the workspace.', 'review_too_large');
    const groups=[];
    for(let i=0;i<patches.length;i+=25){
      const slice=patches.slice(i,i+25);
      let bytes=Infinity;
      try{ bytes=new Blob([JSON.stringify(slice)]).size; }catch(_e){}
      if(bytes>512*1024) return this._heldResendKept('This group is too large for the comparison. Keep the page open and review its records in the workspace.', 'review_too_large');
      groups.push(slice);
    }
    const unchanged=()=>this.sameReadContext(context) && JSON.stringify(this.loadOutbox())===snapshot;
    const results=[], reviewable=[], details=[]; let rev=null;
    for(const group of groups){
      let r=null;
      try{ r=await this._json('api/state/verify-held',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({patches:group,includeReviewable:true,includeValues:true})}); }catch(_e){}
      if(!unchanged() || JSON.stringify(this.patches())!==JSON.stringify(current)) return this._heldResendKept('The session, page or held copy changed during comparison. Nothing was cleared.', 'changed', context);
      const b=r && r.ok && r.body;
      if(!b || b.ok!==true || !Number.isSafeInteger(b.rev) || b.rev<0 || !Array.isArray(b.results) || b.results.length!==group.length ||
         b.results.some(x=>x!=='matches_shared' && x!=='needs_review') || !Array.isArray(b.reviewable) || b.reviewable.length!==group.length || b.reviewable.some(x=>typeof x!=='boolean') ||
         !Array.isArray(b.details) || b.details.length!==group.length)
        return this._heldResendKept('The shared records could not be compared. Reconnect and check again; the copy is unchanged.', 'review_unavailable');
      if(rev!==null && rev!==b.rev) return this._heldResendKept('The shared records changed during comparison. Check again; nothing was cleared.', 'review_changed');
      rev=b.rev; results.push(...b.results); reviewable.push(...b.reviewable); details.push(...b.details);
    }
    /* Do not ask somebody to accept an unseen result. The UI shows at most
       100 rows and the host bounds values; if any value was omitted or any
       row is outside scope, retain the copy for individual review instead. */
    const fullyVisible=patches.length<=100 && patches.every((p,i)=>reviewable[i]===true && details[i] && Array.isArray(details[i].fields) &&
      p && !p.del && p.set && typeof p.set==='object' && !Array.isArray(p.set) && details[i].fields.length===Object.keys(p.set).length &&
      details[i].fields.every((f,j)=>f && f.field===Object.keys(p.set)[j] && typeof f.present==='boolean' && (!f.present || Object.hasOwn(f,'value'))));
    const canAccept=Boolean(fullyVisible && results.every(x=>x==='matches_shared'));
    const canApply=Boolean(fullyVisible && !box.divergentAttempt && results.some(x=>x==='needs_review'));
    const comparison={token,context,snapshot,patches,groups,rev,results,reviewable,details,corrected,canAccept,canApply,currentSnapshot:JSON.stringify(current),controlIds:[]};
    this._heldComparison=comparison;
    return {ok:true, comparison};
  },
  /* An explicit new update is different from replaying the uncertain write.
     It is allowed only after the person sees scoped current and proposed
     values, and the host rechecks the displayed revision in its CAS commit. */
  async applyReviewedHeld(){
    const c=this._heldComparison, box=this.loadOutbox();
    if(!c || !box || !this.sameReadContext(c.context) || JSON.stringify(box)!==c.snapshot || !c.canApply || c.actionAttempted ||
       this._inflight || this._pulling || this._heldReviewBusy || this._heldReviewWrite || this._heldRecoveryPromise || JSON.stringify(this.patches())!==c.currentSnapshot)
      return this._heldResendKept('Compare the work and the current shared values again before applying a new change.', 'review_changed');
    const current=JSON.parse(c.currentSnapshot);
    if(!c.corrected && current.length && JSON.stringify(current)!==JSON.stringify(box.patches))
      return this._heldResendKept('This page has newer changes. Review those before applying the held values.', 'newer_work');
    const selected=c.patches.filter((_,i)=>c.results[i]==='needs_review');
    if(!selected.length || selected.length>100) return this._heldResendKept('These changes cannot be applied as one reviewed update.', 'review_too_large');
    let opId=''; try{ opId=globalThis.crypto.randomUUID(); }catch(_e){}
    if(!opId) opId=`review-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    c.actionAttempted=true;
    this._heldReviewWrite=true;
    try{
      let r=null;
      try{ r=await this._json('api/state',{method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({patches:selected,baseRev:c.rev,requireUnchangedRevision:c.rev,reviewedHeld:true,opId,ts:new Date().toISOString()})}); }catch(_e){}
      if(!this.sameReadContext(c.context) || JSON.stringify(this.loadOutbox())!==c.snapshot)
        return this._heldResendKept('The session or held copy changed while the reviewed update was sent. Compare again; nothing was cleared.', 'changed', c.context);
      const b=r && r.ok && r.body;
      const duplicate=Boolean(b && b.duplicate===true && b.rejected===0 && b.applied===selected.length);
      const complete=Boolean(b && Array.isArray(b.rejected) && b.rejected.length===0 && this.validPatchAccounting(b,selected.length));
      if(!b || b.ok!==true || b.opId!==opId || b.rev!==c.rev+1 || !(duplicate||complete))
        return this._heldResendKept((r && r.body && r.body.error) || 'The new update was not completely confirmed. Compare again before deciding what to do; the original copy remains.', 'review_update_unconfirmed');
      this.pendingRemote=true;
      this._heldComparison=null;
      this.state='error';
      this.message='The reviewed update was accepted. Compare again before accepting the held copy; the earlier write is not assumed to have occurred.';
      this.bump();
      return {ok:true,message:this.message};
    }finally{ this._heldReviewWrite=false; }
  },
  async confirmHeldMatches(){
    if(this._heldReviewBusy || this._heldReviewWrite || this._heldRecoveryPromise)
      return this._heldResendKept('A held-work check is still running. Wait before accepting the comparison.', 'review_busy');
    this._heldReviewBusy=true;
    try{ return await this._confirmHeldMatches(); }
    finally{ this._heldReviewBusy=false; }
  },
  async _confirmHeldMatches(){
    const c=this._heldComparison, box=this.loadOutbox();
    if(!c || !box || !this.sameReadContext(c.context) || JSON.stringify(box)!==c.snapshot || !c.canAccept ||
       c.results.some(x=>x!=='matches_shared') || this._inflight || this._pulling || this._heldReviewWrite)
      return this._heldResendKept('Compare the held copy again before accepting any matches.', 'review_changed');
    const current=this.patches();
    if(JSON.stringify(current)!==c.currentSnapshot || (!c.corrected && current.length && JSON.stringify(current)!==JSON.stringify(box.patches)))
      return this._heldResendKept('This page also has newer changes. Keep the page open and review them before accepting the comparison.', 'newer_work');
    const unchanged=()=>this.sameReadContext(c.context) && JSON.stringify(this.loadOutbox())===c.snapshot;
    for(let i=0;i<c.groups.length;i++){
      if(!c.controlIds[i]){
        let id='';
        try{ id=globalThis.crypto.randomUUID(); }catch(_e){}
        if(!id) id=`review-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
        c.controlIds[i]=id;
      }
      let r=null;
      try{ r=await this._json('api/state/verify-held',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({patches:c.groups[i],confirm:true,expectedRev:c.rev,controlId:c.controlIds[i]})}); }catch(_e){}
      if(!unchanged()) return this._heldResendKept('The session or held copy changed during review. Nothing was cleared.', 'changed', c.context);
      const b=r && r.ok && r.body;
      if(!b || b.ok!==true || b.rev!==c.rev || b.controlId!==c.controlIds[i] || typeof b.duplicate!=='boolean' ||
         !Array.isArray(b.results) || b.results.length!==c.groups[i].length || b.results.some(x=>x!=='matches_shared'))
        return this._heldResendKept((r && r.body && r.body.error) || 'The shared comparison could not be recorded. Check again; nothing was cleared.', 'review_unconfirmed');
    }
    /* A later local edit must not be rebased into the reviewed snapshot. */
    if(!unchanged() || JSON.stringify(this.patches())!==JSON.stringify(current))
      return this._heldResendKept('This page changed during review. Nothing was cleared.', 'changed', c.context);
    if(!this.dropOutbox(c.snapshot) || this.heldOutbox()>0 || this.outboxReadRisk())
      return this._heldResendKept('The comparison was recorded, but the browser copy could not be cleared. Check again.', 'clear_unconfirmed');
    this._heldComparison=null;
    this._unknownPushOutcome=false; this._outboxBlocked=false; this._outboxStorageFailed=false; this._refusedRows=0;
    this.clearTransitionReview();
    if(current.length || (typeof APPX!=='undefined' && APPX.dirty)){ this.rebase(); if(typeof APPX!=='undefined') APPX.dirty=false; }
    this.pendingRemote=true;
    this.state='connected';
    this.message='The held values were compared and match the current shared records. This does not prove an earlier write occurred.';
    this.bump();
    return {ok:true,message:this.message};
  },

  /* An older host may return 200 without accounting for every submitted row.
     Do not mistake a version-skewed or truncated answer for a confirmation. */
  validPatchAccounting(body,count){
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
     This is a 64-bit non-cryptographic identifier, not proof of content. The
     server separately binds its receipt to the actor and a SHA-256 digest of
     the exact patches. A collision with different content, including another
     write by the same account, must be rejected as a conflict while that
     receipt exists; an evicted receipt does not provide that protection. */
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

  /* A session can change while a save is in flight. Do not reconstruct that
     attempt from the replacement workspace: retain the original frozen rows,
     revision, owner and identifiers, without replacing any existing copy. */
  _frozenAttemptHeld(attempt,allowDefinitelyUnsent=false){
    const samePart=part=>Boolean(part && part.rev===attempt.rev &&
      JSON.stringify(part.patches)===JSON.stringify(attempt.patches) && JSON.stringify(part.opIds)===JSON.stringify(attempt.opIds));
    const sameBox=box=>Boolean(box && (allowDefinitelyUnsent || box.definitelyUnsent!==true) &&
      (box.ownerId||null)===(attempt.ownerId||null) &&
      String(box.username||'').toLowerCase()===String(attempt.username||'').toLowerCase() &&
      (samePart(box) || samePart(box.divergentAttempt)));
    const page=this._unretainedAttempt;
    return sameBox(this.loadOutbox()) || sameBox(page) || Boolean(Array.isArray(page?.additionalAttempts) && page.additionalAttempts.some(sameBox));
  },
  _retainDetachedPush(attempt){
    if(!this._frozenAttemptHeld(attempt)){
      const copy={patches:attempt.patches,opIds:attempt.opIds,rev:attempt.rev,username:attempt.username,ownerId:attempt.ownerId,
        savedAt:new Date().toISOString(),exactAttempt:true,definitelyUnsent:false,unknownOutcome:true,sessionOnly:true,refused:false};
      if(!this._unretainedAttempt)this._unretainedAttempt=copy;
      else{
        const prior=this._unretainedAttempt;
        prior.additionalAttempts=[...(Array.isArray(prior.additionalAttempts)?prior.additionalAttempts:[]),copy];
        this._outboxBlocked=true;
      }
      if(this.readOutbox().status==='available')this._outboxBlocked=true;
    }
    this._unknownPushOutcome=true;this.markTransitionReview();this._queuedWhileInflight=false;
    this.state='error';this.message=this._unretainedAttempt
      ? 'An earlier session save may have completed. Its frozen work is retained in this page only; a reload or tab close may lose it. Keep this page open and check the original receipt.'
      : 'An earlier session save may have completed. Keep the held work and check its original receipt before taking another action.';
    this.bump();
  },

  async _runPush(opts={}){
    const openingRecovery=Boolean(this._openingLoginToken && this._openingLoginToken===this.sessionToken && this._acting && opts.resumeSave===true);
    if(this._inflight || this._pulling || !this.sessionToken || (this._scopeRefreshRequired && !openingRecovery) ||
       (this._openingLoginToken && !openingRecovery)) return;
    if(typeof REFERENCE_MASTER !== 'undefined' && (REFERENCE_MASTER.phase === 'uploading' || REFERENCE_MASTER.phase === 'loading')) return;
    const pushContext=this.readContext(), owner=this._acting || (typeof AUTH!=='undefined' ? AUTH.user : null);
    const previousShadow = this._shadow;
    const sentShadow = this.captureShadow();
    const rejected = [];
    /* Freeze the request before yielding to fetch. Otherwise an edit made
       while it is in flight can silently change the batch or its retry id. */
    const patches = JSON.parse(JSON.stringify(this.patches()));
    const safeResume=opts.resumeSave && !this.heldOutbox() && !this.outboxReadRisk() &&
      !this._outboxBlocked && !this._outboxStorageFailed && !this._unknownPushOutcome;
    if(this.unconfirmedOutbox() && !safeResume){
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
    const activeAttempt={patches,opIds:chunkIds,rev:this.rev,sentChunks:0,
      username:typeof owner?.username==='string'?owner.username.toLowerCase():null,
      ownerId:typeof owner?.id==='string'?owner.id:null};
    this._activePush=activeAttempt;
    try{
      for(let i=0;i<patches.length;i+=chunk){
        const slice = patches.slice(i, i+chunk);
        const r = await this._json('api/state', {
          method:'PUT', headers:{'Content-Type':'application/json'},
          openingRequest:openingRecovery,
          body: JSON.stringify({patches: slice, baseRev: this.rev, opId: chunkIds[i / chunk] || '',
                                ts: new Date().toISOString()})
        });
        if(!this.sameReadContext(pushContext)){
          // A genuine first-chunk 401 can have already held the known-unsent
          // attempt before expiring its session. Every other changed-context
          // answer may have committed; keep the original frozen attempt and do
          // not touch the replacement database, shadow or revision.
          const rejectedFirst=Boolean(r && r.status===401 && r.body?.code!=='session_changed' &&
            activeAttempt.sentChunks===0 && !this._unknownPushOutcome);
          if(rejectedFirst && this._frozenAttemptHeld(activeAttempt,true)){
            this._queuedWhileInflight=false;return;
          }
          this._retainDetachedPush(activeAttempt);return;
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
          /* A proxy or storage failure can happen after a commit. Also, a
             definitive refusal of a later chunk says nothing about earlier
             chunks. Both cases require exact receipt checks, not a claim that
             the whole batch was refused. */
          const outcomeUnknown=!(Number.isSafeInteger(r.status) && r.status>=400 && r.status<500 && r.status!==408 && r.status!==429) || i>0;
          if(outcomeUnknown){ this._unknownPushOutcome=true; this.markTransitionReview(); }
          const held = r.status === 401 && !this.sessionToken ? this.heldOutbox() : this.holdWork(!outcomeUnknown);
          // Do not immediately resend the whole diff from the finally block.
          // A prior chunk may already have committed without a durable receipt.
          this._queuedWhileInflight=false;
          this.state = 'error';
          this.message = ((r.body && r.body.error) || 'The shared online source refused the save') +
            (outcomeUnknown ? ' Some changes may already have reached the shared source; check the receipt before retrying.' : '') +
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
        // A 200 from an old host, a proxy, or a partial duplicate is not proof
        // of a complete save. Require the same identifier and full accounting.
        const reply=r.body;
        const duplicate=Boolean(reply && reply.duplicate===true);
        const completeDuplicate=duplicate && Number.isSafeInteger(reply.applied) && reply.applied>=0 &&
          reply.rejected===0 && reply.applied===slice.length;
        const completeNew=!duplicate && reply && Array.isArray(reply.rejected) && this.validPatchAccounting(reply,slice.length);
        if(!reply || reply.ok!==true || reply.opId!==chunkIds[i/chunk] || !Number.isSafeInteger(reply.rev) || reply.rev<0 ||
           !(completeDuplicate || completeNew)){
          this._unknownPushOutcome=true; this.markTransitionReview();
          const held=this.holdWork();
          this.state='error';
          this.message='The save response was incomplete or came from an older service; some changes may already be on the shared source. '+
            (this.sessionOnly() ? 'They are still in this page, and this browser will not keep a copy: check the receipt and keep this page open.'
              : this._outboxBlocked ? 'Existing browser work was not replaced; current changes may be lost if this page closes.'
              : held && !this._outboxStorageFailed ? 'Current changes were put in browser storage but are not confirmed.'
              : 'Browser retention is not confirmed; current changes may be lost if this page closes.');
          this._queuedWhileInflight=false;
          this.bump(); this._inflight=false; return;
        }
        activeAttempt.sentChunks++;
        // A duplicate or an intervening revision requires a later scoped poll.
        if(duplicate) this.pendingRemote=true;
        else if(reply.rev === rev+1) rev = reply.rev;
        else if(reply.rev > rev) this.pendingRemote = true;
        merged += (reply.merged||0);
        // Malformed collection names are redacted by the server. Its index is
        // relative to this chunk; use our original patch to retain the local
        // shadow instead of treating that rejected row as confirmed.
        rejected.push(...(duplicate ? [] : reply.rejected).map(p=>{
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
      if(!this.sameReadContext(pushContext)){
        this._retainDetachedPush(activeAttempt);return;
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
      if(this._activePush===activeAttempt) this._activePush=null;
      this._inflight = false;
      if(this.sameReadContext(pushContext) && before==='merge' && this.state==='saving') this.state='connected';
      if(this.sameReadContext(pushContext) && this._queuedWhileInflight && this.sessionToken && !this._pulling && !this.kvBlocked()){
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
    if(!this.sessionToken || this._openingLoginToken || this._inflight || this._pulling || this._clinicalBusy || this._heldReviewBusy || this._heldReviewWrite || this._heldRecoveryPromise || this._ticking || document.hidden || this.kvBlocked()) return;
    this._ticking = true;
    const readContext=this.readContext();
    try{
      if(this._scopeRefreshRequired){ await this.revalidateScope();return; }
      /* Held work from an earlier session of this account is confirmed by
         receipt before the poll, so the chip settles by itself. */
      if(this.heldOutbox()>0 && this.reconcileDue() && this.boxBelongsToCurrentAccount()){
        this._lastReconcile=Date.now();
        try{ await this.attemptOutbox(); }catch(_e){}
        if(!this.sameReadContext(readContext)) return;
      }
      /* A resume-save is the person finishing the very work the review was
         raised for. The chunk identifier makes an identical resend idempotent,
         so with nothing held there is nothing to duplicate and saving is the
         only remedy; refusing it here is what left work unsavable. */
      if(this.unconfirmedOutbox()){ this.pauseUnconfirmedSync(); return; }
      if(APPX.dirty){ await this.push(); }
      if(!this.sameReadContext(readContext))return;
      // A failed push may have put work on hold. Do not follow it with a full
      // poll that could replace the unsaved in-memory workspace.
      if(this.unconfirmedOutbox()){ this.pauseUnconfirmedSync(); return; }
      if(this._inflight || this._pulling || !this.sessionToken || this.kvBlocked()) return;
      const r = await this._json(`api/state?since=${this.rev}`);
      if(!this.sameReadContext(readContext))return;
      if(r && r.ok && r.body && !this.checkServerScope(r.body))return;
      if(r && r.ok && r.body?.requiresScopedRefresh===true){this.requireScopeRefresh(this.scopeSelfPresent());return;}
      if(this.unconfirmedOutbox()){ this.pauseUnconfirmedSync(); return; }
      if(this.hasPendingLocal() || (typeof unsubmittedFormPending==='function' && unsubmittedFormPending())){
        if(!r || !r.body || !r.body.unchanged) this.pendingRemote=true;
        return;
      }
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
        const validSelf=this.applyPatchList(r.body.patches);
        if(!validSelf || !this.sameReadContext(readContext)){
          this.requireScopeRefresh();return;
        }
        this.rev = r.body.rev; this.saved = r.body.saved;
        DB.db.meta = Object.assign({}, DB.db.meta, {serverRev:r.body.rev, serverSaved:r.body.saved});
        if(typeof DB.persistState === 'function') DB.persistState();
        this.reconcileCalls();
        this.softRefresh();
        return;
      }
      if(r.body.partial){
        const validSelf=this.applyDelta(r.body);
        if(!validSelf || !this.sameReadContext(readContext)){
          this.requireScopeRefresh();return;
        }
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
      if(this.sameReadContext(readContext)) this.pollFailed();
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

  /* Which rows, shadow entries and singleton objects a patch list is about to
     touch, kept as references rather than copies. A refused directory row must
     not leave the earlier rows of the same read applied, and a scoped workspace
     is too large to serialize just to guarantee that. Returns null when no
     refusal is possible, which is every list that leaves the directory alone. */
  _rowBackupFor(patches){
    if(!Array.isArray(patches) || !patches.some(p=>p && p.c==='users')) return null;
    const rows=new Map();
    const note=(c,id)=>{
      const key=c+'\u0000'+String(id);
      if(rows.has(key)) return;
      const col=Array.isArray(DB.db[c])?DB.db[c]:null;
      const index=col?col.findIndex(row=>row?.id===id):-1;
      const map=this._shadow[c];
      rows.set(key,{c,id,index,hadArray:Boolean(col),row:index>=0?col[index]:null,
        shadowHad:Boolean(map && Object.hasOwn(map,id)),shadow:map?map[id]:undefined});
    };
    for(const p of patches){
      if(!p || typeof p.c!=='string' || p.c==='settings' || p.c==='personalPrefs' || p.c==='audit') continue;
      if(p.id!=null) note(p.c,p.id);
    }
    return {rows,settings:DB.db.settings,personalPrefs:DB.db.personalPrefs,
      auditLen:Array.isArray(DB.db.audit)?DB.db.audit.length:null,
      shadowSettings:this._shadow.__settings,shadowPrefs:this._shadow.__personalPrefs,
      shadowAuditLen:this._shadow.__auditLen,user:typeof AUTH!=='undefined'?AUTH.user:null};
  },
  applyPatchList(patches){
    if(!DB.db || !Array.isArray(patches)) return false;
    const initialUser=typeof AUTH!=='undefined' ? AUTH.user : null;
    const initialName=String(initialUser?.username||'').toLowerCase();
    const selfTouched=Boolean(initialUser && patches.some(p=>p?.c==='users' &&
      ((initialUser.id && p.id===initialUser.id) || (initialName &&
        [p.set?.username,p.before?.username].some(name=>String(name||'').toLowerCase()===initialName)))));
    /* A directory row can be refused part-way through this list: a malformed
       replacement or an ambiguous self row. Rejecting it after the earlier rows
       were already written leaves the workspace holding half a read, so the
       exact rows, shadow entries and principal this list touched are restored
       before the refusal is reported. Only rows named by these patches are
       copied: a scoped workspace can be far too large to serialize on a read. */
    const refuse=(backup)=>{
      if(!backup) return false;
      const restores=new Map();
      for(const saved of backup.rows.values()){
        if(!restores.has(saved.c))restores.set(saved.c,[]);
        restores.get(saved.c).push(saved);
      }
      for(const [c,saved] of restores){
        const ids=new Set(saved.map(r=>r.id));
        const keep=(Array.isArray(DB.db[c])?DB.db[c]:[]).filter(row=>!ids.has(row?.id));
        for(const row of saved.filter(r=>r.index>=0).sort((a,b)=>a.index-b.index))
          keep.splice(Math.min(row.index,keep.length),0,row.row);
        if(keep.length || saved.some(r=>r.hadArray)) DB.db[c]=keep;
        else delete DB.db[c];
        const map=this._shadow[c];
        for(const row of saved){
          if(!map) continue;
          if(row.shadowHad) map[row.id]=row.shadow; else delete map[row.id];
        }
      }
      DB.db.settings=backup.settings; DB.db.personalPrefs=backup.personalPrefs;
      if(backup.auditLen!==null && Array.isArray(DB.db.audit)) DB.db.audit.length=backup.auditLen;
      this._shadow.__settings=backup.shadowSettings; this._shadow.__personalPrefs=backup.shadowPrefs;
      this._shadow.__auditLen=backup.shadowAuditLen;
      if(typeof AUTH!=='undefined') AUTH.user=backup.user;
      return false;
    };
    const backup=this._rowBackupFor(patches);
    if(backup===false) return false;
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
      if(p.c==='users' && p.replace===true){
        // The current host explicitly marks a sanitized complete user row.
        // Merging it with the old shadow would resurrect removed permissions
        // or legacy scope fields. Older unmarked patches retain merge semantics.
        if(p.del || !p.set || typeof p.set!=='object' || Array.isArray(p.set) || p.id==null || p.set.id!==p.id)return refuse(backup);
        const rows=DB.db.users=Array.isArray(DB.db.users)?DB.db.users:[];
        const indexes=rows.map((row,i)=>row?.id===p.id?i:-1).filter(i=>i>=0);
        if(indexes.length>1)return refuse(backup);
        const row={...p.set};
        if(indexes.length)rows[indexes[0]]=row;else rows.push(row);
        const shadow=this._shadow.users=this._shadow.users||{};shadow[p.id]=JSON.stringify(row);
        continue;
      }
      // Delta reads and response-loss replays use the same exact-row rebase
      // as command acknowledgements. Rebasing an entire touched collection
      // would silently acknowledge unrelated home visits typed meanwhile.
      this.applyCommandPatches([p]);
    }
    if(typeof AUTH !== 'undefined' && AUTH.user && Array.isArray(DB.db.users)){
      const user=AUTH.user, name=String(user.username||'').toLowerCase();
      const matches=DB.db.users.filter(u=>u && (u.id===user.id || String(u.username||'').toLowerCase()===name));
      const updatedSelf=matches.length===1 && matches[0].id===user.id &&
        String(matches[0].username||'').toLowerCase()===name ? matches[0] : null;
      // A deletion or ambiguous identity cannot silently keep the old
      // authenticated directory row as proof of the current principal.
      if(selfTouched && !updatedSelf)return refuse(backup);
      if(updatedSelf && updatedSelf!==user){
        if(this.userScope(updatedSelf)===this.userScope(user)){
          // A new snapshot necessarily contains new object references. Keep
          // the authenticated reference when authority is unchanged, so a
          // harmless self-row refresh does not abort its own catch-up.
          for(const key of Object.keys(user))if(!Object.hasOwn(updatedSelf,key))delete user[key];
          Object.assign(user,updatedSelf);
          DB.db.users[DB.db.users.indexOf(updatedSelf)]=user;
        }else AUTH.user=updatedSelf;
      }
    }
    return true;
  },

  applyDelta(body){
    const context=this.readContext(),patches=[];
    for(const [c, records] of Object.entries(body.collections||{})){
      if(!Array.isArray(records))return false;
      for(const rec of records)if(rec && rec.id!=null)patches.push({c,id:rec.id,set:rec});
    }
    for(const [c, ids] of Object.entries(body.removed||{})){
      if(!Array.isArray(ids))return false;
      patches.push(...ids.map(id=>({c,id,del:true})));
    }
    const validSelf=this.applyPatchList(patches);
    if(!validSelf || !this.sameReadContext(context))return false;
    if(typeof DB.persistState === 'function') DB.persistState();
    else { try{ Store.set(DB.KEY, JSON.stringify(DB.db)); }catch(e){} }
    return true;
  },

  /* Redraw only when it is safe. A form in progress is never wiped. */
  softRefresh(){
    const editing = (()=>{
      if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return true;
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
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return false;
    if(this.pendingRemote){ this.pendingRemote = false; try{ render(); }catch(e){} }
    return true;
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
    if(this._scopeRefreshRequired) return 'Account scope needs refresh';
    /* A refused row is the actionable fact, even when a copy is also held: the
       person has to correct the row, not wait for a receipt. */
    if(this._refusedRows) return 'Refused — not saved';
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return 'Form not submitted';
    if(this.commandActionPending()) return 'Action or recovery check pending';
    /* A browser that cannot keep a copy is not a fault in the work: say what is
       true - saving to the shared source still works, and until it does the
       page is the only copy. */
    if(this.sessionOnly()) return this.hasPendingLocal() ? 'Unsaved — this page only'
      : this._unknownPushOutcome || this.heldOutbox() ? 'Save not confirmed — retry'
      : this.settled() ? 'Online · saved (no device copy)' : 'Session-only saving';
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
    if(this._scopeRefreshRequired) return 'warn';
    if(this.settled()) return 'ok';
    if(this.commandActionPending()) return 'warn';
    if(this.sessionOnly()) return (this.hasPendingLocal() || this._unknownPushOutcome || this.heldOutbox()) ? 'crit' : 'warn';
    if(this.unconfirmedOutbox()) return 'crit';
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return 'warn';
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
    if(this._scopeRefreshRequired) return this.message || 'Account scope needs a complete refresh. Keep unfinished entries; do not assume this workspace is current.';
    if(this._refusedRows) return this.message || `${this._refusedRows} change${this._refusedRows===1?'':'s'} were refused by the shared source and are not saved. Nothing was discarded; correct the row and save again.`;
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return 'An open form has unsubmitted entries. They have not been saved to the shared source; submit or deliberately close the form before leaving.';
    if(this.commandActionPending()) return 'An action is running or unconfirmed, or referral recovery storage has not been checked. Keep this page and browser data; check the original receipt or arrange authorized review.';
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
  /* Retry checks held work before trying to send a new page diff. A receipt
     error must remain visible instead of being replaced by a generic message. */
  async retryNow(){
    if(!this.sessionToken || !this.available() || this._inflight || this._pulling) return false;
    try{
      if((this.heldOutbox()>0 || (this._unknownPushOutcome && this.outbox && this.outbox.sessionOnly)) && !await this.attemptOutbox()) return false;
      if(this.outboxReadRisk() || this._unknownPushOutcome || this._outboxStorageFailed || this._outboxBlocked){
        this.pauseUnconfirmedSync(); return false;
      }
      if(this.hasPendingLocal()) await this.push({resumeSave:true});
      if(this.unconfirmedOutbox()) return false;
      await this.tick();
      this.startPolling();
      return this.settled() && !this._scopeRefreshRequired;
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
  /* The hosted service serves no `api/rollback` route - it answers 404 Unknown
     CareLink API endpoint - so this method used to return a refusal that looked
     like a policy decision about one revision. It could never have restored
     anything. It now says so without making a request, so a caller gets the
     truth immediately instead of after a round trip that cannot succeed. */
  async rollback(rev, reason){
    return { ok:false, unavailable:true,
      error:'The hosted service has no revision-restore route. Rolling back is a host operation; nothing was changed.' };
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
  const referral=typeof HOSTED_REFERRALS!=='undefined' ? HOSTED_REFERRALS.recoveryStatus?.() : null;
  if(referral && (referral.pending || referral.state!=='ready')){
    body+=`<div class="alert warn" style="margin-top:12px"><div><b>Referral recovery needs checking</b>
      <span class="small">A marker may represent a completed action. A missing receipt does not prove it was never saved. Keep browser data and do not resend it.</span></div></div>
      <button type="button" class="btn btn-primary btn-sm" data-act="sync-check-referral-recovery" ${referral.busy||referral.state==='checking'?'disabled':''}>Check referral recovery</button>`;
  }
  const heldBox = s.loadOutbox();
  if(s.heldOutbox()>0) {
    body += `<div class="alert warn" style="margin-top:12px">${ic('sync2',16)}<div><b>${esc(s.heldPhrase(s.heldOutbox()))}</b>
      <span class="small">Check the shared receipt first. An old, refused or incomplete receipt may need review; a repeat is not always safe. Keep this page open and do not clear browser data.</span></div></div>
      ${heldBox && heldBox.refused===true && !heldBox.authFailed ? '' : `<button class="btn btn-primary btn-sm" style="margin-top:10px" data-act="sync-resend-held">Check held work</button>`}
      <button class="btn btn-ghost btn-sm" style="margin-top:10px;margin-left:8px" data-act="sync-review-held">Compare with shared records</button>`;
  }
  openModal({title:'Shared online source', narrow:true, body,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>
      <button class="btn btn-ghost" data-act="go" data-v="mergejournal">Merge journal</button>`});
}

function openHeldReview(c){
  if(!c || !SYNC.sameReadContext(c.context) || !Array.isArray(c.results)) return;
  const matches=c.results.filter(x=>x==='matches_shared').length;
  const all=matches===c.results.length;
  const shown=c.results.slice(0,100).map((result,i)=>{
    const p=c.patches[i]||{}, visible=c.reviewable[i]===true, detail=c.details && c.details[i];
    const label=visible ? `${esc(p.c)} · ${esc(p.id)}` : `Change ${i+1} · not available for comparison in this account`;
    const open=visible && ['patients','visits','requests'].includes(p.c)
      ? `<button class="btn btn-xs btn-ghost" data-act="sync-open-held-record" data-index="${i}">Open records</button>` : '';
    const fields=detail && Array.isArray(detail.fields)
      ? `<details open><summary>Current and proposed values</summary>${detail.fields.map(f=>`<div class="small" style="margin:6px 0;overflow-wrap:anywhere"><b>${esc(f.field)}</b><br>Shared now: <code>${esc(f.present ? JSON.stringify(f.value) : '(not present)')}</code><br>Proposed: <code>${esc(JSON.stringify(p.set[f.field]))}</code></div>`).join('')}</details>` : '';
    return `<li style="margin:6px 0"><b>${label}</b> — ${result==='matches_shared'?'values currently match':'needs review'} ${open}${fields}</li>`;
  }).join('');
  const body=`<div class="alert ${all?'warn':'crit'}">${ic('alert',16)}<div><b>${matches} of ${c.results.length} changes match current shared values</b>
      <span class="small">This compares only what your account may see now. A match does not prove an earlier save occurred. Deletes, unavailable records and unsupported fields need individual review.</span></div></div>
    ${c.corrected?`<p class="small">The earlier values were refused. This comparison uses the corrections currently in this page.</p>`:''}
    <ol class="small" style="max-height:40vh;overflow:auto">${shown}</ol>
    ${c.results.length>100?`<p class="small muted">The first 100 results are shown; ${c.results.length-100} more were checked.</p>`:''}
    ${c.canAccept?`<label class="small"><input type="checkbox" id="sync-review-confirm"> I checked these values and choose the matching shared records; I understand this is not proof of the earlier write.</label>`:
      c.canApply?`<p class="small">Review each difference above and both values. Applying the proposed values is a <b>new change</b> that can overwrite the values shown; it does not prove the earlier write.</p>
        <label class="small"><input type="checkbox" id="sync-review-apply-confirm"> I reviewed the current and proposed values and intentionally want to apply the proposed values as a new change.</label>`:
      `<p class="small muted">Not every value can be shown here. Open the available records and review individually; the held copy stays in place. Work outside your current scope remains untouched.</p>`}`;
  openModal({title:'Compare held work',wide:true,body,footer:`<button class="btn btn-ghost" data-act="sync-review-held">Compare again</button>
    <button class="btn btn-ghost" data-act="close-modal">Return to workspace</button>
    ${c.canAccept?`<button class="btn btn-primary" data-act="sync-review-confirm">Accept matching shared records</button>`:
      c.canApply?`<button class="btn btn-primary" data-act="sync-review-apply">Apply reviewed values as a new change</button>`:''}`});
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
