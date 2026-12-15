/* ============================================================
   app.js - Shell, routing, actions, forms, onboarding, assistant
   ============================================================ */

const APPX = {
  view:'home', params:{}, aiOpen:false, showUserMenu:false, navOpen:false,
  screen:'landing', dirty:false, sync:null, host:null, showMustChange:false,
  get user(){ return AUTH.user; }
};

/* Public board preview is deliberately a separate, ephemeral synthetic DB.
   It never adopts hosted data, persists edits, syncs, or authenticates a user. */
/* Only the dedicated local development server injects this flag. The hosted
   application keeps its normal transport and policies. */
const DEVELOPMENT_WORKSPACE = typeof window !== 'undefined' && window.CARELINK_DEVELOPMENT_WORKSPACE === true;
const DEV_WORKSPACE = {
  revision:0, generation:0, acknowledged:0, timer:null, busy:false, conflict:false, status:'Opening development workspace',
  paint(){ document.querySelectorAll('[data-dev-sync]').forEach(el=>{el.textContent=this.status;}); },
  async open(){
    const r=await fetch('/api/development/state',{cache:'no-store'});
    if(!r.ok) throw Error('Development workspace could not be loaded.');
    const body=await r.json(); this.revision=body.revision; DB.db=body.db; DB._vIdx=null; this.status='Development workspace ready';
    SYNC.deviceOnlyOverride=true; DB.persistState=()=>{};
    DB.save=()=>{this.generation++;this.status='Saving development workspace…';this.paint();this.queue();};
    try{
      const username=sessionStorage.getItem('carelink.development.user');
      const user=(DB.db.users||[]).find(u=>u.username===username && u.status==='active');
      if(user){AUTH.user=user;AUTH.online=false;AUTH.mustChange=false;AUTH.session={started:todayISO(),last:Date.now(),token:'development'};APPX.screen='app';}
    }catch(_e){}
    setInterval(()=>this.pull(),10000);
    window.addEventListener('beforeunload',e=>{if(this.busy||this.generation!==this.acknowledged){e.preventDefault();e.returnValue='';}});
  },
  queue(){ if(this.conflict || this.busy) return;clearTimeout(this.timer);this.timer=setTimeout(()=>this.flush(),700); },
  async flush(){
    if(this.busy||this.conflict||this.generation===this.acknowledged)return;
    this.busy=true;const generation=this.generation;
    try{
      const payload=JSON.stringify({revision:this.revision,db:DB.db});
      let body=payload, headers={'Content-Type':'application/json'};
      if(typeof CompressionStream==='function'){
        body=await new Response(new Blob([payload]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
        headers['Content-Encoding']='gzip';
      }
      const r=await fetch('/api/development/state',{method:'PUT',headers,body});
      const result=await r.json();
      if(r.status===409){this.conflict=true;this.status='Save conflict — changes remain in this tab; do not refresh';}
      else if(!r.ok) this.status='Save failed — changes remain in this tab';
      else{this.revision=result.revision;this.acknowledged=generation;this.status=this.generation===generation?'Development workspace saved':'Saving development workspace…';}
    }catch(_e){this.status='Save failed — changes remain in this tab';}
    this.busy=false;this.paint();
    if(!this.conflict && this.acknowledged===generation && this.generation!==generation)this.queue();
  },
  editing(){
    if(typeof modalStack!=='undefined' && modalStack.length)return true;
    const active=document.activeElement;
    return Boolean(active && (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)||active.isContentEditable));
  },
  async pull(){
    if(this.busy||this.conflict||this.generation!==this.acknowledged||this.editing())return;
    try{
      const startingRevision=this.revision;
      const r=await fetch('/api/development/state?since='+startingRevision,{cache:'no-store'});if(!r.ok)return;
      const body=await r.json();if(body.unchanged||this.revision!==startingRevision||body.revision<=startingRevision||this.busy||this.generation!==this.acknowledged||this.conflict||this.editing())return;
      const id=AUTH.user?.id;DB.db=body.db;DB._vIdx=null;this.revision=body.revision;if(id)AUTH.user=DB.db.users.find(u=>u.id===id)||null;
      this.status='Development workspace updated';render();
    }catch(_e){}
  }
};
const SYNTHETIC_DRAFT = typeof window !== 'undefined' && window.CARELINK_SYNTHETIC_DRAFT === true;
const DEMO_PREVIEW = {
  active:false, savedDb:null, savedUser:null, savedSession:null,
  enter(){
    if(this.active || AUTH.user || AUTH.online) return;
    if(typeof seedOfficial!=='function') return;
    this.savedDb = DB.db;
    this.savedUser = AUTH.user; this.savedSession = AUTH.session;
    const isolated = DB.blank();
    seedSyntheticDataset(isolated, new Date('2026-11-22T00:00:00.000Z'), {patients:DEMO_REGISTER.patients, mustChange:false});
    isolated.meta = Object.assign(isolated.meta||{}, {label:'Isolated synthetic board preview', demoPreview:true, demoSeeded:true, seeded:'official'});
    DB.db = isolated; DB._vIdx=null;
    const user = (isolated.users||[]).find(u=>u.roleId==='director' && u.status==='active')
      || (isolated.users||[]).find(u=>u.roleId==='chief' && u.status==='active')
      || (isolated.users||[]).find(u=>u.status==='active');
    if(!user){ DB.db=this.savedDb; return; }
    this.active=true;
    AUTH.user=user; AUTH.session={started:todayISO(),last:Date.now(),token:'local-read-only-demo'};
    AUTH.mustChange=false; AUTH.online=false;
    APPX.screen='app'; APPX.view='home'; APPX.params={}; APPX.aiOpen=false; APPX.dirty=false;
    render(); window.scrollTo(0,0);
  },
  switchRole(userId){
    if(!this.active) return false;
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()){
      toast('Finish the open form','Submit it or deliberately close it before switching roles.','warn'); return false;
    }
    const user=(DB.db.users||[]).find(u=>u.id===userId&&u.demo===true&&u.status==='active');
    if(!user) return false;
    AUTH.user=user; AUTH.session={started:todayISO(),last:Date.now(),token:'local-read-only-demo'};
    if(SYNTHETIC_DRAFT) closeAllModals(true);
    APPX.view='home'; APPX.params={}; APPX.navOpen=false; render();
    return true;
  },
  exit(){
    if(!this.active) return;
    this.active=false; DB.db=this.savedDb; DB._vIdx=null;
    AUTH.user=this.savedUser; AUTH.session=this.savedSession; AUTH.mustChange=false;
    this.savedDb=null; this.savedUser=null; this.savedSession=null;
    APPX.screen='landing'; APPX.view='home'; APPX.params={}; APPX.aiOpen=false; APPX.dirty=false;
    render(); window.scrollTo(0,0);
  }
};

/* ---------------- Boot ---------------- */
/* ---------------- Inactivity ----------------
   Fifteen minutes without genuine activity ends the browser session. Only
   genuine activity renews the host's separate signed-token idle window; a
   refresh or an abandoned tab must never keep it alive. */
const SESSION = {
  WARN_AT: 870,            // seconds: a 30 second warning before the end
  END_AT: 900,
  last: Date.now(),
  warned: false,
  activeSinceBeat: false,
  BEAT_MS: 60000,
  lastBeat: 0,
  _beating: false,
  _beat: null,
  _watch: null,

  start(){
    this.stop();
    this.last = Date.now(); this.lastBeat=this.last; this.warned=false; this.activeSinceBeat=false;
    if(typeof SYNC!=='undefined' && SYNC.sessionToken) SYNC.startPolling();
    if(typeof LIVE!=='undefined') setTimeout(()=>LIVE.start(), 600);
    this._watch = setInterval(()=>this.tick(), 1000);
    this._beat = setInterval(()=>{ this.heartbeat(); }, 10000);
  },
  stop(){
    if(this._watch) clearInterval(this._watch); this._watch=null;
    if(this._beat) clearInterval(this._beat); this._beat=null;
    if(typeof LIVE!=='undefined') LIVE.stop();
    this.warned=false;
  },
  touch(){
    this.last = Date.now(); this.activeSinceBeat = true;
    if(this.warned){ this.warned=false; const m=$('#idleWarn'); if(m) m.remove(); }
  },
  idleSeconds(){ return (Date.now()-this.last)/1000; },
  /* Restarting the local clock alone would only postpone the warning: the host
     counts the same idle window from its own record and would still refuse the
     session. Ask it to slide that window, and report honestly when it cannot.
     Returns true (host confirmed), 'local' (device-only, nothing to confirm)
     or false (asked, not confirmed). */
  async extend(){
    if(typeof SYNC!=='undefined' && SYNC.sessionToken && typeof SYNC.beat==='function'){
      let left=null;
      try{ left=await SYNC.beat(); }catch(_e){ left=null; }
      if(left===null) return false;
      this.touch(); this.warned=false; return true;
    }
    this.touch(); this.warned=false; return 'local';
  },
  shouldWarn(idle){ return idle>=this.WARN_AT && idle<this.END_AT; },
  shouldEnd(idle){ return idle>=this.END_AT; },
  tick(){
    if(!AUTH.user || this._expiring) return;
    const idle = this.idleSeconds();
    /* One expiry at a time: the inactivity sign-out now saves first, and the
       timer keeps ticking while it does. */
    if(this.shouldEnd(idle)) return this.expire('inactivity');
    if(this.shouldWarn(idle)) this.warn();
  },
  warn(){
    if(this.warned) return;
    this.warned = true;
    const box=document.createElement('div');
    box.className='modal-back'; box.id='idleWarn'; box.style.zIndex='90';
    box.innerHTML = `<div class="modal narrow" role="alertdialog" aria-label="Session ending">
      <div class="modal-h"><div><h3>Your session is about to end</h3><div class="sub">Fifteen minutes without activity signs you out.</div></div></div>
      <div class="modal-b"><p class="small" style="color:var(--ink-2)">Patient information is protected by signing out when a device is left unattended. Any unsaved form on this screen will not be kept unless a draft has been saved on this device.</p>
        <div class="idle-bar"><span style="animation-duration:30s"></span></div></div>
      <div class="modal-f"><button class="btn btn-ghost" data-act="logout">Sign out now</button>
        <button class="btn btn-primary" data-act="stay-signed-in">Stay signed in</button></div></div>`;
    document.body.appendChild(box);
  },
  async heartbeat(){
    /* Ringing invitations and a live call are reconciled every beat, so an
       answer placed on another device is honoured on this one too. */
    try{ if(typeof CALLING!=='undefined') await CALLING.reconcile(); }catch(e){}
    if(AUTH.user){
      DB.db.presence = DB.db.presence||{};
      DB.db.presence[AUTH.user.id] = { at:new Date().toISOString(), state:'online' };
      if(typeof DB.persistState === 'function') DB.persistState();
    }
    if(!AUTH.user||typeof SYNC==='undefined'||!SYNC.sessionToken) return;
    /* Reconcile calls locally every ten seconds, but renew the online lease at
       most once a minute and only after real activity. Keep activity that
       arrives during the request (or a failed renewal) for the next attempt. */
    if(this._beating || !this.activeSinceBeat || document.hidden ||
        this.idleSeconds() >= this.END_AT || Date.now()-this.lastBeat < this.BEAT_MS || SYNC.kvBlocked()) return;
    const activityAt = this.last;
    this._beating = true;
    try{
      const left = await SYNC.beat();
      if(left !== null){
        this.lastBeat = Date.now();
        if(this.last === activityAt) this.activeSinceBeat = false;
      }
    }finally{ this._beating = false; }
  },
  serverExpired(reason, opts={}){ return this.expire(reason || 'server', opts); },
  async expire(reason, opts={}){
    if(this._expiring || !AUTH.user) return;
    this._expiring=true;
    const expiredUser=AUTH.user, expiredSession=AUTH.session;
    try{
    const formAtRisk=typeof unsubmittedFormPending==='function' && unsubmittedFormPending();
    /* Try the same host save and control before the local inactivity deadline.
       The host can already have expired/revoked the token or be unreachable;
       never claim those involuntary endings saved anything. */
    if(reason==='inactivity' && AUTH.online && typeof SYNC!=='undefined'){
      try{
        const saved=await settleThenLeave({timeoutMs:6000});
        if(saved.ok && AUTH.user===expiredUser && AUTH.session===expiredSession && SYNC.sessionToken) await SYNC.logout();
      }catch(_e){}
    }
    /* A delayed inactivity save must not close a replacement session. The
       original account may have been signed out while the network was slow. */
    if(AUTH.user!==expiredUser || AUTH.session!==expiredSession) return;
    /* If a security expiry must close the workspace, preserve pending work
       before removing its identity. Retention is best effort, not guaranteed. */
    if(typeof SYNC!=='undefined' && SYNC._inflight && !opts.firstPushRejected){ SYNC._unknownPushOutcome=true; SYNC.markTransitionReview(); }
    const transitionRisk=typeof SYNC!=='undefined' && typeof SYNC.protectSessionTransition==='function' && SYNC.protectSessionTransition();
    if(transitionRisk && typeof SYNC!=='undefined'){
      try{ SYNC.holdWork(); }catch(_e){}
    }
    const who = AUTH.user.id;
    const hosted=Boolean(AUTH.online);
    try{
      /* A local row after a hosted token expires is not a server audit, and
         would create a phantom unsent patch during the next sign-in. */
      if(!hosted){
        AUDIT.append({actor:who,action:'session.expired',entity:'session',entityId:who,
          detail: reason==='inactivity' ? 'Ended after 900 seconds without activity'
            : reason==='superseded' ? 'Ended because this account signed in on another browser'
            : 'Ended because the host session expired'});
        DB.save();
      }
    }catch(e){
      /* A sign-out audit row that was never written is exactly what an auditor
         needs to know about later, so it is not swallowed. The session still
         ends — this runs inside sign-out and must never block it — but the
         failure is recorded where the rest of the audit trail lives. */
      try{
        if(typeof console!=='undefined' && console.warn) console.warn('[CareLink] sign-out audit row was not written', e && e.message);
        if(typeof AUDIT!=='undefined' && AUDIT.append){
          AUDIT.append({actor:'system', action:'session.expiry_audit_failed', entity:'session',
            entityId:(typeof AUTH!=='undefined' && AUTH.user && AUTH.user.id) || 'unknown',
            detail:'The sign-out audit row could not be written: '+((e && e.message) || 'unknown error')});
        }
      }catch(_e){}
    }
    this.stop();
    closeAllModals(true);
    const box=$('#idleWarn'); if(box) box.remove();
    /* The host has already ended this session (that is why we are here), so do not
       post a second sign-out; just forget the token locally. */
    if(typeof SYNC!=='undefined' && !(SYNC.unopenedLoginPending && SYNC.unopenedLoginPending() && !SYNC.sessionToken)) SYNC.storeToken(null);
    AI.history = [];
    try{ sessionStorage.removeItem('carelink.lastUser'); }catch(e){}
    AUTH.logout({persist:!hosted});
    NAVH.reset(); APPX.screen='login'; APPX.view='home'; APPX.params={}; APPX.dirty=false; APPX.aiOpen=false;
    try{ history.replaceState(null,'',location.pathname+'#/'); }catch(e){}
    render();
    toast(reason==='superseded' ? 'Signed in elsewhere' : 'Signed out',
      formAtRisk
        ? 'The session ended with an unfinished form. Its entries were not submitted and may not have been retained; sign in and check the affected records.'
        : transitionRisk
        ? 'The session ended before some work could be confirmed. A browser copy was attempted but is not guaranteed; sign in as the same account to check it.'
        : reason==='superseded'
          ? 'This account signed in on another browser, so this window was signed out. Unsaved work is not confirmed on the shared source and may not be retained on this device.'
          : 'Your session ended. Sign in again to continue.', 'warn');
    }finally{ this._expiring=false; }
  }
};

/* A refresh is not a sign-out. The session token lives in sessionStorage (it
   dies with the tab), so a person who reloads the page — or comes back to a
   tablet left on the console — continues where they were. The host still owns
   the idle window and still refuses an expired token. */
async function tryResumeSession(){
  if(typeof SYNC==='undefined' || !SYNC.available()) return false;
  /* A token retained solely to retry release was never an open workspace. */
  if(SYNC.unopenedLoginPending && SYNC.unopenedLoginPending()) return false;
  /* A review flag protects work, it does not own the browser. Settle it when it
     protects nothing; when it does protect work, the sign-in screen offers the
     owner a way to check it without replacing the pending page. */
  if(SYNC.transitionReviewPending() && !SYNC.resolveStaleTransition()){
    SYNC.state='error';
    SYNC.message='Session resume is paused because this page still holds work the shared source has not confirmed. Sign in as its owner to check it; nothing will be discarded.';
    SYNC.bump();
    return false;
  }
  SYNC.loadToken();
  if(!SYNC.sessionToken) return false;
  let uname = null;
  try{ uname = sessionStorage.getItem('carelink.lastUser'); }catch(e){}
  const resumeToken=SYNC.sessionToken;
  /* A saved token is not an opened workspace. Mark it before the first await,
     so concurrent retry/poll/file paths cannot use it while whoami or the
     scoped read is outstanding. A reload during this interval may only retry
     release, never silently resume the half-verified token. */
  SYNC.beginUnopenedLogin(resumeToken);
  const rejectIdentity=async()=>{
    try{ sessionStorage.removeItem('carelink.lastUser'); }catch(_e){}
    if(SYNC.sessionToken===resumeToken) await SYNC.abandonUnopenedLogin(resumeToken);
    SYNC.state='error'; SYNC.message='The saved tab identity did not match the authenticated session. No workspace was opened; sign in again while connected.'; SYNC.bump();
    return false;
  };
  if(!uname) return rejectIdentity();
  /* A browser-stored username is not evidence of the token's principal. Ask
     the host before adopting state, and bind the resulting user to its ID. */
  let who=null;
  if(APPX.host) try{ who=await SYNC._json('api/session/whoami',{openingRequest:true,preserveTokenOn401:true,timeoutMs:8000}); }catch(_e){}
  if(SYNC.sessionToken!==resumeToken) return false;
  if(!who || !who.ok){
    if(who && who.status===401){ SYNC.storeToken(null); try{sessionStorage.removeItem('carelink.lastUser');}catch(_e){} }
    else {
      const released=await SYNC.abandonUnopenedLogin(resumeToken);
      SYNC.state='error'; SYNC.message='The online session could not be verified. No workspace was opened; retry while connected.'+
        (released?'':' The online session release is unconfirmed and will be retried before sign-in.'); SYNC.bump();
    }
    return false;
  }
  const principal=who.body && who.body.ok===true && who.body.session;
  if(!principal || typeof principal.username!=='string' || !principal.username ||
     typeof principal.userId!=='string' || !principal.userId || typeof principal.roleId!=='string' || !principal.roleId ||
     principal.username.toLowerCase()!==String(uname).toLowerCase()) return rejectIdentity();
  const ok = await SYNC.pullFull({openingWorkspace:true});
  if(SYNC.sessionToken!==resumeToken) return false;
  if(!ok){
    const released=await SYNC.abandonUnopenedLogin(resumeToken);
    SYNC.state='error'; SYNC.message='The current scoped workspace could not be loaded. No workspace was opened; retry while connected.'+
      (released?'':' The online session release is unconfirmed and will be retried before sign-in.'); SYNC.bump();
    return false;
  }
  let u = (DB.db.users||[]).find(x=>x && String(x.username||'').toLowerCase()===principal.username.toLowerCase());
  if(!SYNC.scopedIdentityMatches(principal)) return rejectIdentity();
  if(!u && who.body.user && SYNC.sessionIdentityMatches(principal,who.body.user)){
    /* The host can identify a migrated credential-only account even if the
       scoped staff directory has no row. Do not manufacture a user from the
       tab's saved username; use only the authenticated host response. */
    u=Object.assign({},who.body.user);
    DB.db.users=Array.isArray(DB.db.users)?DB.db.users:[]; DB.db.users.unshift(u);
  }
  if(!u || !SYNC.sessionIdentityMatches(principal,u)) return rejectIdentity();
  if(!SYNC.finishUnopenedLogin(resumeToken)){
    await SYNC.abandonUnopenedLogin(resumeToken);
    SYNC.state='error'; SYNC.message='The session could not be safely resumed in this tab. No workspace was opened; retry while connected.'; SYNC.bump();
    return false;
  }
  AUTH.user = u; AUTH.online = true;
  if(DB.db && DB.db.meta) DB.db.meta.snapshotOwner=principal.username.toLowerCase();
  /* Record the verified owner for later in-page recovery. The scoped pull
     rebased before AUTH.user was available and could not record that ID. */
  if(typeof SYNC.rebase==='function') SYNC.rebase();
  AUTH.mustChange = Boolean(u.mustChange || u.mustChangePassword);
  AUTH.session = {started:todayISO(), last:Date.now(), token:'resumed', mustChange:AUTH.mustChange};
  try{if(typeof HOSTED_REFERRALS!=='undefined')void HOSTED_REFERRALS.watchSession();}catch(_e){}
  APPX.screen = 'app';
  if(!AUTH.mustChange){
    SESSION.start();
    if(typeof SYNC!=='undefined' && SYNC.sessionToken) SYNC.startPolling();
  }
  return true;
}

function releaseSessionOnPageHide(event){
  if(event && event.persisted) return;
  if(typeof SYNC!=='undefined' && AUTH.user) SYNC.releaseOnExit();
}

/* Capacitor's Back event follows the same guarded sheet and history paths as
   the web controls. It must never dismiss a lower sheet or navigate through
   an unfinished form just because an Android gesture was used. */
function handleNativeBack(){
  try{
    if(typeof modalStack!=='undefined' && modalStack.length){ closeModal(); return; }
    const dialog=document.querySelector('.modal-back:not(.is-closing), .modal-backdrop, .dialog-backdrop, [role="dialog"]');
    if(dialog){
      const close=dialog.querySelector('[data-act="close-modal"], [data-act="modal-close"], .modal-close, [data-act="close"], .btn-close');
      if(close && typeof close.click==='function') close.click();
      return;
    }
    if(formNavigationBlocked()) return;
    if(typeof NAVH!=='undefined' && NAVH.canBack && NAVH.canBack()){ NAVH.back(); return; }
    const app=window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if(app && typeof app.minimizeApp==='function') app.minimizeApp();
  }catch(_e){}
}

let _booted = false;
/* A stale ?v= in the address bar is corrected before anything is drawn.

   ?v= exists only to bust a cached shell: the page it names is served from
   whatever the host currently has. Nothing in the application read it, so a
   bookmark, a chat thread or a link from months ago kept showing an old version
   in the address bar while the console above it correctly said 6.11.53. Two
   versions on one screen is exactly the kind of disagreement that makes a person
   stop trusting the number.

   The link is the stale thing, and the link is what gets repaired: the param is
   rewritten in place with replaceState, so no history entry is created and the
   back button still goes where it went before. Anything else in the query and
   the whole fragment are preserved. A page opened from disk (file://) is left
   alone, because rewriting a local path is not this function's business.

   This runs before the first render and cannot throw into boot: a browser that
   refuses replaceState still gets a working application, just with the old
   param still visible. */
function alignVersionParam(){
  try{
    if(typeof APP==='undefined' || !APP.version) return;
    if(typeof location==='undefined' || !location.search) return;
    if(location.protocol && location.protocol==='file:') return;
    /* Split and rebuild by hand rather than reaching for URLSearchParams.
       The simpler the dependency, the fewer environments can leave this silently
       doing nothing - a try/catch around a missing global is indistinguishable
       from a working version check, and "it looks fine" is how this class of bug
       survives. Position is preserved so a shared link keeps its shape. */
    const parts=location.search.replace(/^\?/,'').split('&').filter(Boolean);
    let found=false, changed=false;
    const out=parts.map(pair=>{
      const eq=pair.indexOf('=');
      const key=eq<0?pair:pair.slice(0,eq);
      if(key!=='v') return pair;
      found=true;
      const value=eq<0?'':pair.slice(eq+1);
      if(decodeURIComponent(value)===APP.version) return 'v='+APP.version;
      changed=true;
      return 'v='+APP.version;
    });
    if(!found || !changed) return;
    const next=location.pathname+'?'+out.join('&')+(location.hash||'');
    if(typeof history!=='undefined' && history.replaceState) history.replaceState(history.state,'',next);
  }catch(_e){ /* an unrewritable address is not a reason to fail to start */ }
}

async function boot(){
  if(_booted) return;
  _booted = true;
  alignVersionParam();
  if(typeof CANONICAL_HOST!=='undefined' && CANONICAL_HOST.enforce()) return;
  if(DEVELOPMENT_WORKSPACE){
    try{await DEV_WORKSPACE.open();}catch(e){document.querySelector('#root').textContent='Could not open the development workspace. Check that the development server is running.';return;}
  } else if(SYNTHETIC_DRAFT){ DB.db=DB.blank(); if(typeof SYNC!=='undefined') SYNC.deviceOnlyOverride=true; }
  else DB.load();
  applyTheme();
  /* Attach click, submit, change and hash listeners synchronously at 0 ms
     BEFORE the first render() or network probe so clicking Sign-In or
     submitting a form works immediately even while /api/health is loading. */
  AUTH.listeners.push(()=>render());
  window.addEventListener('hashchange', ()=>{
    if(formNavigationBlocked()){
      const q=Object.keys(APPX.params||{}).length ? '?'+Object.entries(APPX.params).map(([k,v])=>`${k}=${encodeURIComponent(v)}`).join('&') : '';
      try{ history.replaceState(history.state,'',`#/${APPX.view}${q}`); }catch(_e){}
      return;
    }
    parseHash(); render(); const land=landingTarget(APPX.view); if(AUTH.user){ if(land) revealLanding(land); revealWorkspace(APPX.view, land); }
  });
  // Reload/close cannot await an online save. Warn while work is outstanding;
  // pagehide only attempts local retention and never pretends it signed out.
  window.addEventListener('beforeunload', e=>{
    if(!AUTH.user) return;
    const openForm=typeof unsubmittedFormPending==='function' && unsubmittedFormPending();
    const syncRisk=AUTH.online && typeof SYNC!=='undefined' && (SYNC.transitionWorkAtRisk() || SYNC.unconfirmedOutbox() || SYNC.hasPendingLocal());
    if(openForm || syncRisk){ e.preventDefault(); e.returnValue=''; }
  });
  /* The autosave net: debounced, device-draft writes while a person types. */
  if(typeof AUTOSAVE!=='undefined'){ try{ AUTOSAVE.mount(); }catch(_e){} }
  /* A departure by closing the tab still flushes what it can, synchronously. */
  window.addEventListener('pagehide', ()=>{ if(typeof AUTOSAVE!=='undefined'){ try{ AUTOSAVE.flushPending(); }catch(_e){} } }, true);
  window.addEventListener('pagehide', releaseSessionOnPageHide);
  document.addEventListener('visibilitychange', ()=>{
    if(document.visibilityState!=='hidden') return;
    if(typeof SYNC!=='undefined' && AUTH.user && typeof SESSION!=='undefined' && SESSION.idleSeconds && SESSION.idleSeconds()>SESSION.END_AT) SYNC.releaseOnExit();
  });
  document.addEventListener('click', onClick, false);
  document.addEventListener('submit', onSubmit, false);
  document.addEventListener('change', onChange, false);
  document.addEventListener('input', (e)=>{
    const t = e && e.target;
    if(t && t.name === 'username' && typeof LOGIN6 !== 'undefined' && t.closest && t.closest('[data-form="login6"]')){
      LOGIN6.usernameDraft = t.value;
    }
  }, false);
  ['pointerdown','keydown','touchstart','wheel'].forEach(ev=>
    document.addEventListener(ev, ()=>{ if(AUTH.user) SESSION.touch(); }, {passive:true}));
  window.addEventListener('hashchange', ()=>{ if(AUTH.user) SESSION.touch(); });
  /* The installed-app shell (pwa-install.html) reports the device's network
     state. Reconnection may prompt a normal sync attempt, but legacy held work
     is not replayed and network availability is not proof of a shared save. */
  window.addEventListener('carelink:network-online', ()=>{
    try{ if(AUTH.user && typeof SYNC!=='undefined') SYNC.retryNow(); }catch(e){}
  });
  window.addEventListener('carelink:open-sync', ()=>{ try{ if(AUTH.user && typeof openSyncModal==='function') openSyncModal(); }catch(e){} });
  /* Redraw chip and trigger sync alert/prompt when network connection resumes. */
  const refreshChipOnNetworkChange = ()=>{
    try{
      document.querySelectorAll('[data-network-indicator]').forEach(el=>{ el.hidden = navigator.onLine !== false; });
      if(typeof SYNC==='undefined' || !AUTH.user) return;
      if(navigator.onLine){
        if(SYNC.deviceOnlyOverride){
          SYNC.deviceOnlyOverride = false;
        }
        const unconfirmed = typeof SYNC.unconfirmedOutbox !== 'function' || SYNC.unconfirmedOutbox();
        if(typeof toast === 'function'){
          if(unconfirmed){
            toast('Network Connection Restored',
            (SYNC.outboxReadRisk && SYNC.outboxReadRisk())
              ? 'Browser-held work cannot be checked and has been left untouched. Do not clear browser data; retry now.'
              : (SYNC.sessionOnly && SYNC.sessionOnly())
                ? 'This browser will not keep a copy. Retry now to save the changes in this page to the shared source; storage is not a secure clinical vault.'
                : 'Browser work is unconfirmed. Keep this page open and retry now; storage is not a secure clinical vault.', 'warn');
          } else {
            toast('Network Connection Restored', 'Network connection resumed. Check the sync status before relying on a shared save.', 'warn');
          }
        }
        if(typeof SYNC.attemptOutbox === 'function') SYNC.attemptOutbox();
        if(typeof SYNC.retryNow === 'function') SYNC.retryNow();
      }
      if(SYNC.state==='error' || SYNC.state==='idle' || SYNC.state==='connected' || SYNC.state==='device') SYNC.bump();
    }catch(e){}
  };
  window.addEventListener('online', refreshChipOnNetworkChange);
  window.addEventListener('offline', refreshChipOnNetworkChange);
  if(typeof NAVP!=='undefined' && NAVP.installAutoFoldListeners) NAVP.installAutoFoldListeners();

  /* Native Android Hardware Back Button / Gesture Navigation Integration */
  if(typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App){
    try{ window.Capacitor.Plugins.App.addListener('backButton', handleNativeBack); }catch(_e){}
  }

  /* Respect explicit #/setup, #/onboard, #/login or #/architecture deep links at 0 ms */
  if(location.hash) parseHash();
  if(!AUTH.user && /^#\/?(setup|onboard)\b/i.test(location.hash||'')){
    APPX.screen = 'onboard';
    ONB.step = 1;
  } else if(!AUTH.user && /^#\/?login\b/i.test(location.hash||'')){
    APPX.screen = 'login';
  } else if(!AUTH.user && /^#\/?architecture\b/i.test(location.hash||'')){
    APPX.screen = 'architecture';
  }
  render();

  if(DEVELOPMENT_WORKSPACE){ if(AUTH.user) SESSION.start(); return; }
  if(SYNTHETIC_DRAFT){ DEMO_PREVIEW.enter(); return; }

  /* The front door probes whether a live host is answering and refreshes if needed. */
  try{ APPX.host = await hostProbe(); }catch(e){ APPX.host = null; }
  if(APPX.host && typeof SYNC !== 'undefined') SYNC.server = APPX.host;
  await tryResumeSession();
  if(location.hash) parseHash();
  render();
  if(typeof SYNC!=='undefined') setTimeout(()=>SYNC.start(), 300);
  setInterval(()=>{
    if(AUTH.user && AUTH.locked()) render();
  }, 20000);
  setInterval(()=>{ try{ REPORTS.mondayTick(); }catch(e){} }, 60000);
  setTimeout(()=>{ if(AUTH.user){ try{ REPORTS.mondayTick(); }catch(e){} } }, 2500);
}
function parseHash(){
  const h = location.hash.replace(/^#\/?/,'');
  if(!h) return;
  const [path, query] = h.split('?');
  const [view, id] = path.split('/');
  const params = {};
  if(query) query.split('&').forEach(p=>{ const [k,v]=p.split('='); if(k) params[k]=decodeURIComponent(v||''); });
  if(id) params.id = id;
  APPX.view = view||'home'; APPX.params = params;
}
/* A page change is painted by the browser's View Transition where it exists,
   so the crossing from one workspace to the next is a single coordinated
   fade rather than two unrelated repaints. The CSS entry animation in
   entry_theme.css is the fallback, and the two are never shown together
   (html[data-view-transition="on"] disables the CSS one). Offered only when
   the reader has not asked for reduced motion and has not switched Interface
   animation off; a transition is skipped for the very same view so a refresh
   does not flash, and any failure falls straight through to a plain render. */
function viewTransitionAllowed(){
  try{
    if(typeof document==='undefined' || !document.startViewTransition) return false;
    if(typeof matchMedia==='function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    const calm = document.documentElement && document.documentElement.getAttribute && document.documentElement.getAttribute('data-calm');
    return calm !== 'on';
  }catch(e){ return false; }
}
function formNavigationBlocked(){
  if(AUTH.user && typeof unsubmittedFormPending==='function' && unsubmittedFormPending()){
    toast('Finish the open form','Submit it or deliberately close it before changing pages.','warn');
    return true;
  }
  return false;
}
function go(view, params={}){
  if(formNavigationBlocked()) return false;
  const sameView = APPX.view === view;
  // Capture this before an asynchronous view-transition callback runs. A
  // temporarily expanded rail stays open across routes until workspace scroll.
  const keepPaneOpen = typeof NAVP!=='undefined' && !NAVP.narrow() &&
    (NAVP._keepOpenOnNavigation || NAVP._tempOpen);
  /* History movement needs a synchronous result: a delayed transition could
     otherwise advance the history index after a new form blocks the repaint. */
  if(!sameView && !(typeof NAVH!=='undefined' && NAVH._moving) && viewTransitionAllowed()){
    try{
      const root = document.documentElement;
      if(root && root.setAttribute) root.setAttribute('data-view-transition','on');
      const mark = ()=>{ try{ root.setAttribute('data-view-transition','off'); }catch(e){} };
      const t = document.startViewTransition(()=>{ goRender(view, params, keepPaneOpen); });
      if(t && t.finished && typeof t.finished.then==='function') t.finished.then(mark, mark);
      else if(t && t.updateCallbackDone && typeof t.updateCallbackDone.then==='function') t.updateCallbackDone.then(mark, mark);
      else mark();
      return true;
    }catch(e){ /* fall through to the ordinary render */ }
  }
  return goRender(view, params, keepPaneOpen);
}
function goRender(view, params={}, keepPaneOpen=false){
  /* The view-transition callback can run after the user starts another form. */
  if(formNavigationBlocked()) return false;
  APPX.view = view; APPX.params = params;
  if(typeof NAVP!=='undefined'){
    // Programmatic page reveal and route changes must not end a held expansion.
    NAVP._tempOpen = !!keepPaneOpen;
    NAVP._workspaceEngaged = !keepPaneOpen;
  }
  if(typeof SILENT_OVERRIDE!=='undefined' && SILENT_OVERRIDE.isActive()) SILENT_OVERRIDE.recordView(view);
  const q = Object.keys(params).length? '?'+Object.entries(params).map(([k,v])=>`${k}=${encodeURIComponent(v)}`).join('&'):'';
  const target = `#/${view}${q}`;
  /* Store the destination's index, not the index of the page being left. */
  NAVH.push(view, params);
  if(AUTH.user) NAVH.mirror(target);
  else { try{ if(location.hash !== target) history.replaceState(null,'',target); } catch(e){} }
  APPX.navOpen=false;
  if(view==='messages' && AUTH.user){
    const th = messageThreads(AUTH.user); const id = params.thread || (th[0]&&th[0].thread);
    if(id) MESSAGING.markRead(AUTH.user, id);
  }
  render();
  const land = view==='patient' && params.tab ? 'patient-section-content' : landingTarget(view);
  if(land) revealLanding(land);
  revealWorkspace(view, land);
  return true;
}

/* Click-through into the workspace must land on the content, not on the banner
   above it. Every view opens with a hero/banner, and on a narrow screen that
   banner is most of the first screenful, so a reader who taps a nav item sees a
   heading and no content until they scroll. The landing anchor is the first real
   block below the hero, marked by the view itself; where a view marks nothing the
   reveal falls back to the workspace heading it already used. */
function landingTarget(view){
  /* The console home is a greeting, not a task, so it keeps the top of the page. */
  if(!view || view==='home' || view==='login' || view==='landing') return null;
  const ws = document.getElementById && document.getElementById('workspaceView');
  if(!ws || typeof ws.querySelector!=='function') return null;
  const marked = ws.querySelector('[data-landing]:not(#workspaceView)');
  if(marked && marked.id) return marked.id;
  /* Otherwise every view lands on the workspace itself, which sits below the role
     banner and the shortcut bar. That one anchor covers all 300-odd views, so a
     newly added page cannot forget to opt in. */
  return ws.id || null;
}

/* Reposition the scrollport and then correct once, on the next frame, in case the
   browser re-anchored scrolling while the new markup was laid out. Both passes are
   idempotent: on a short page the clamp leaves the scrollport at 0 and nothing moves. */
function revealLanding(id){
  if(!id) return;
  const settle = ()=>{ try{ revealWorkspace(APPX.view,id); }catch(e){} };
  if(typeof requestAnimationFrame==='function') requestAnimationFrame(settle);
  else if(typeof setTimeout==='function') setTimeout(settle,0);
  else settle();
}

/* The desktop pane shell itself scrolls; #content is not the scrollport.
   Reveal the selected workspace in its own scrollport, below the toolbar;
   older layouts without that scrollport use the shell/window fallback. */
function revealWorkspace(view,targetId=null){
  const content = document.querySelector && document.querySelector('#content');
  const shell = document.querySelector && document.querySelector('.app.shell.has-pane');
  if(!content || !content.getBoundingClientRect){ if(window.scrollTo) window.scrollTo(0,0); return; }
  const requested=targetId && document.getElementById ? document.getElementById(targetId) : null;
  const focusTarget=requested || content;
  if(focusTarget.setAttribute)focusTarget.setAttribute('tabindex','-1');
  if(focusTarget.focus)focusTarget.focus({preventScroll:true});
  if(typeof getComputedStyle==='function'&&/auto|scroll/.test(getComputedStyle(content).overflowY)&&typeof content.scrollTo==='function'){
    const target=requested || (document.getElementById&&document.getElementById('workspaceView'));
    const top=target?.getBoundingClientRect?content.scrollTop+target.getBoundingClientRect().top-content.getBoundingClientRect().top:0;
    content.scrollTo({top:Math.max(0,top-16),behavior:'auto'});return;
  }
  const target=requested || content;
  const bar = document.querySelector('.topbar.cbar');
  const sticky = bar && typeof getComputedStyle==='function' && getComputedStyle(bar).position==='sticky' ? bar.getBoundingClientRect().height : 0;
  if(shell && typeof shell.scrollTo==='function' && typeof getComputedStyle==='function' && /auto|scroll/.test(getComputedStyle(shell).overflowY)){
    const top = shell.scrollTop + target.getBoundingClientRect().top - shell.getBoundingClientRect().top - sticky;
    shell.scrollTo({top:Math.max(0,top),behavior:'auto'});
  }else if(window.scrollTo){
    const top = (window.scrollY||0) + target.getBoundingClientRect().top - sticky;
    window.scrollTo({top:Math.max(0,top),behavior:'auto'});
  }
}
function applyTheme(){
  /* Colour, density, text size, touch size and motion all come from one place,
     so a redraw can never undo a personal preference. */
  WTHEME.apply(AUTH.user || null);
}

/* ---------------- Render root ---------------- */
function captureAuthFormState(root){
  try{
    if(!root || typeof root.querySelectorAll !== 'function') return null;
    const inputs = root.querySelectorAll('input[id], input[name], select[id], select[name]');
    if(!inputs || !inputs.length) return null;
    const values = [];
    for(const el of inputs){
      if(!el || el.type === 'checkbox' || el.type === 'radio' || el.type === 'file') continue;
      if(el.value) values.push({ id: el.id || '', name: el.name || '', form: (el.closest && el.closest('[data-form]') ? el.closest('[data-form]').dataset.form : ''), value: el.value });
    }
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const focus = (active && (active.id || active.name) && root.contains && root.contains(active))
      ? { id: active.id || '', name: active.name || '', selStart: active.selectionStart, selEnd: active.selectionEnd }
      : null;
    return (values.length || focus) ? { values, focus } : null;
  }catch(_e){ return null; }
}

function restoreAuthFormState(root, snap){
  try{
    if(!snap || !root || typeof root.querySelector !== 'function') return;
    for(const item of (snap.values || [])){
      const sel = item.id ? `#${item.id}` : (item.form && item.name ? `[data-form="${item.form}"] [name="${item.name}"]` : '');
      if(!sel) continue;
      const el = root.querySelector(sel);
      if(el && !el.value) el.value = item.value;
    }
    if(snap.focus){
      const fSel = snap.focus.id ? `#${snap.focus.id}` : (snap.focus.name ? `[name="${snap.focus.name}"]` : '');
      const fEl = fSel ? root.querySelector(fSel) : null;
      if(fEl && typeof fEl.focus === 'function'){
        fEl.focus();
        if(typeof snap.focus.selStart === 'number' && typeof fEl.setSelectionRange === 'function'){
          try{ fEl.setSelectionRange(snap.focus.selStart, snap.focus.selEnd); }catch(_e){}
        }
      }
    }
  }catch(_e){}
}

function render(){
  applyTheme();
  /* A new session, or a return to the console, re-enables autosave. */
  if(typeof AUTOSAVE!=='undefined' && AUTH.user){ try{ AUTOSAVE.resume(); AUTOSAVE.mount(); }catch(_e){} }
  try{ if(typeof document!=='undefined') document.title = (typeof APP!=='undefined' && APP.tabTitle) ? APP.tabTitle : 'CareLink C-DIMS'; }catch(e){}
  const root = $('#root');
  if(!DB.db) DB.load();
  /* the assistant dock belongs to an authenticated console only */
  const staleDock = document.querySelector('.ai-dock');
  if(staleDock && (!AUTH.user || AUTH.locked() || !DB.db.users.length || APPX.screen==='public')) staleDock.remove();
  if(APPX.screen==='public'){ root.innerHTML = renderPublicPortal(APPX.params||{}); return; }
  const onboardingDone = Boolean(DB.db && DB.db.settings && DB.db.settings.onboarding && DB.db.settings.onboarding.complete);
  const hostCommissioned = Boolean(AUTH.online || (typeof commissionedEntryActive === 'function' && commissionedEntryActive()));
  if(AUTH.user && !onboardingDone && !hostCommissioned){ root.innerHTML = renderOnboarding(); return; }
  if(!AUTH.user){
    const snap = (APPX.screen==='login' || APPX.screen==='onboard') ? captureAuthFormState(root) : null;
    root.innerHTML = APPX.screen==='login' ? renderLogin()
      : APPX.screen==='onboard' ? renderOnboarding()
      : APPX.screen==='architecture' ? renderArchitecture()
      : renderLanding();
    if(snap) restoreAuthFormState(root, snap);
    return;
  }
  /* A temporary password must be replaced before any console opens. */
  if(AUTH.mustChange){
    const mcSnap = captureAuthFormState(root);
    root.innerHTML = renderMustChange();
    if(mcSnap) restoreAuthFormState(root, mcSnap);
    return;
  }
  if(AUTH.locked()){ root.innerHTML = renderLocked(); return; }
  const paneTop = NAVP.scrollState();
  const sheetLeft = (document.querySelector('.sheet')||{}).scrollLeft;
  const oldShell = document.querySelector('.app.shell.has-pane');
  const workspaceTop = oldShell && typeof oldShell.scrollTop==='number' ? oldShell.scrollTop : null;
  const oldContent=document.querySelector('#content');
  const contentTop=oldContent&&typeof oldContent.scrollTop==='number'?oldContent.scrollTop:null;
  root.innerHTML = renderShell();
  const newContent=document.querySelector('#content');if(newContent&&contentTop!==null)newContent.scrollTop=contentTop;
  const newShell = document.querySelector('.app.shell.has-pane');
  if(newShell && workspaceTop!==null) newShell.scrollTop = workspaceTop;
  NAVP.restoreScroll(paneTop);
  const ms = document.querySelector('.msg-scroll'); if(ms) ms.scrollTop = ms.scrollHeight;
  const sh = document.querySelector('.sheet');
  if(sh && sheetLeft) sh.scrollLeft = sheetLeft;
  renderAIDock();
}

/* ---------------- Front door (v6) ----------------
   The v5.1 screens are kept below as renderLoginLegacy / renderLandingLegacy
   for reference and for the tests that check them; the application itself
   draws the v6 screens in entry6.js. */
function renderLogin(){ return renderLogin6(); }
function renderOnboarding(){ return renderOnboarding6(); }
function renderLanding(){ return renderLanding6(); }
function renderArchitecture(){ return typeof renderArchitecture6==='function' ? renderArchitecture6() : renderLanding6(); }

function renderLoginLegacy(){
  if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated()) return renderLogin6();
  const demo = DB.db.users.filter(u=>u.demo);
  const groups = [
    ['Leadership','chief,president,director'],
    ['Administration','countyadmin,assistant'],
    ['Field','coordinator,caregiver'],
    ['Medical','mcm,liaison,nurse'],
    ['Specialist','finance,mediahead,auditor,hr']
  ];
  return `<div class="login-wrap">
    <div class="login-brand">
      <div>
        <img class="login-logo" src="${window.LOGO||''}" alt="LOMAMO Foundation">
        <div class="login-hero">
          <h1>One foundation.<br><em>One operating system.</em></h1>
          <p>LOMAMO C-DIMS gives every department a purpose-built workspace, enforces least-privilege access at the data layer, and keeps patient information confidential by design.</p>
        </div>
        <div class="login-points">
          <div class="login-point">${ic('shield',20)}<div><b>Governed information</b><span>Clinical, financial, HR and media records are separated by capability, county and ministry area - enforced by the database layer, not by hidden buttons.</span></div></div>
          <div class="login-point">${ic('route',20)}<div><b>Connected workflows</b><span>Assessment → verification → enrolment → hospital request → clinical approval → transport → reconciliation, with the correct people at every step.</span></div></div>
          <div class="login-point">${ic('pulse',20)}<div><b>Offline-first intelligence</b><span>Master workbook import, Monday 08:00 management reports and a local AI assistant that never sends patient data to a cloud service.</span></div></div>
        </div>
      </div>
      <div class="login-foot">
        <div class="spread"><span>${esc(APP.full)}</span><span>v${APP.version} · schema ${APP.schema}</span></div>
        <div style="margin-top:8px;opacity:.75">Love Matters Most · Serving our neighbours in love</div>
      </div>
    </div>
    <div class="login-panel"><div class="login-card">
      ${renderLoginBack()}
      <div class="brand-line"></div>
      <h2>Sign in</h2>
      <div class="sub">Use the credentials issued to you by your County Office Administrator.</div>
      <form data-form="login">
        <div class="field"><label for="u">Username</label><input class="input" id="u" name="username" autocomplete="username" placeholder="e.g. caregiver.nyalenda" required></div>
        <div class="field"><label for="p">Password</label><input class="input" id="p" name="password" type="password" autocomplete="current-password" placeholder="••••••••••" required></div>
        <button class="btn btn-primary btn-block" type="submit">Sign in ${ic('chevron',16)}</button>
      </form>
    </div></div>
  </div>`;
}
function renderLocked(){
  return `<div style="min-height:100dvh;display:grid;place-items:center;padding:18px;background:var(--bg,#0E1013)">
    <div class="paper" style="background:var(--surface,#fff);color:var(--ink,#101828);border:1px solid var(--line,#D8DFE8);border-radius:20px;padding:30px 26px;max-width:410px;width:100%;box-shadow:var(--shadow-lg)">
      <div style="display:flex;gap:12px;align-items:center;margin-bottom:16px">
        <div class="avatar" style="background:var(--accent);width:44px;height:44px">${initials(AUTH.user.name)}</div>
        <div><div class="bold" style="color:var(--ink)">${esc(AUTH.user.name)}</div><div class="xs muted">Session locked after inactivity</div></div>
      </div>
      <form data-form="unlock">
        <div class="field"><label>Enter your password to continue</label>
          <div class="pw-wrap"><input class="input" type="password" name="password" autocomplete="current-password" autofocus required><button type="button" class="pw-eye" data-act="toggle-pw" aria-label="Show password">${ic('eye',15)}</button></div>
        </div>
        <button class="btn btn-primary btn-block" type="submit">Unlock Session</button>
      </form>
      <button class="btn btn-ghost btn-block" style="margin-top:10px" type="button" data-act="logout">Sign out</button>
    </div></div>`;
}

/* ---------------- Onboarding (legacy reference) ---------------- */
function renderOnboardingLegacy(){
  if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated()) return renderLogin6();
  const step = DB.db.settings.onboarding.step||1;
  const wrap = (body)=>`<div style="min-height:100vh;background:linear-gradient(160deg,#0E1013,#191C22);display:grid;place-items:center;padding:24px">
    <div class="paper" style="background:#FFFFFF;color:#0F172A;border-radius:22px;max-width:760px;width:100%;padding:34px;box-shadow:var(--shadow-lg)">${body}</div></div>`;
  if(step===1) return wrap(`
    <div class="row" style="gap:14px;margin-bottom:6px"><img src="${window.LOGO||''}" style="width:52px;border-radius:10px;border:1px solid var(--line)" alt="">
      <div><div class="xs muted" style="letter-spacing:.14em;text-transform:uppercase">First-run configuration</div><h2 style="font-size:22px">Welcome to LOMAMO C-DIMS</h2></div></div>
    <p class="muted small" style="margin:14px 0 20px">This installation has no accounts yet. A controlled bootstrap is required: create the Chief System Administrator, confirm the organisational structure, then issue accounts through the approval workflow. Nothing is silently granted.</p>
    <div class="col" style="gap:10px;margin-bottom:20px">
      ${['Chief System Administrator account created securely','Organisational structure confirmed','Roles and permission templates established','County offices and departments configured','Further accounts created through approval - never automatically'].map((s,i)=>`<div class="row" style="gap:10px"><span class="badge b-neutral nodot">${i+1}</span><span class="small">${esc(s)}</span></div>`).join('')}
    </div>
    <div class="row">
      <button class="btn btn-primary" data-act="onboard-start">Begin setup ${ic('chevron',15)}</button>
    </div>
    <div class="note" style="margin-top:16px">${ic('info',14)}<span>The demonstration dataset is synthetic and clearly labelled. It is intended for evaluation, training and acceptance testing only.</span></div>`);
  if(step===2) return wrap(`
    <div class="xs muted" style="letter-spacing:.14em;text-transform:uppercase">Step 1 of 2</div>
    <h2 style="font-size:21px;margin:4px 0 6px">Create the Chief System Administrator</h2>
    <p class="muted small" style="margin-bottom:18px">This account configures the platform. It does not carry clinical authority by default.</p>
    <form data-form="create-chief">
      <div class="grid g2">
        <div class="field"><label>Full name</label><input class="input" name="name" required placeholder="e.g. J. Ochieng"></div>
        <div class="field"><label>Username</label><input class="input" name="username" required value="chief.admin"></div>
        <div class="field"><label>Password</label><input class="input" type="password" name="password" required minlength="12"><div class="hint">Minimum 12 characters. Stored only as a salted hash.</div></div>
        <div class="field"><label>Confirm password</label><input class="input" type="password" name="password2" required></div>
      </div>
      <div class="row"><button class="btn btn-primary" type="submit">Create account ${ic('chevron',15)}</button>
    </div>
    </form>`);
  return wrap(`
    <div class="xs muted" style="letter-spacing:.14em;text-transform:uppercase">Step 2 of 2</div>
    <h2 style="font-size:21px;margin:4px 0 6px">Confirm the organisational structure</h2>
    <p class="muted small" style="margin-bottom:16px">These are seeded from the supplied organisational records. Confirm before proceeding; you can edit them later in Organisation Configuration.</p>
    <div class="grid g2" style="margin-bottom:16px">
      ${COUNTIES.map(c=>`<div class="card"><div class="card-h"><h3 style="font-size:13px">${esc(c.name)}</h3><div class="r">${badge(c.areas.length+' areas','b-neutral','nodot')}</div></div>
        <div class="card-b"><div class="row" style="gap:6px">${c.areas.map(a=>`<span class="chip">${esc(a.name)}</span>`).join('')}</div></div></div>`).join('')}
    </div>
    ${alertBox('warn','Homa Bay areas require verification','<span class="small">Only the three named areas are loaded. Add verified service areas before importing Homa Bay field data.</span>')}
    <div class="row" style="margin-top:18px"><button class="btn btn-primary" data-act="onboard-finish">Confirm and enter ${ic('chevron',15)}</button></div>`);
}

/* ---------------- Shell ---------------- */
/* Tab semantics, applied once to whatever a template drew.
   Several views build their own rows of controls with `class="tab"`. To a
   screen reader those were unlabelled buttons with no relationship to the panel
   they switch, and no statement of which one is selected. Rather than ask every
   template to remember, the shell marks them: role=tab and aria-selected from
   the class it already carries. `aria-controls` is still absent where a view
   does not publish a panel id, and no roving tabindex is applied, so this is
   real improvement rather than complete ARIA tabs. */
/* A label beside a field is not a label for a field. The dominant pattern in
   this codebase is `<div class="field"><label>From</label><input ...>`, which
   looks right and reads wrong: a screen reader announces an unnamed control,
   and clicking the text does not focus it. This pass gives each such control an
   id (when it has none) and points its label at it, once, for the whole page.
   Controls that already carry aria-label/aria-labelledby, or whose label
   already has `for`, are left untouched. Modals are rendered separately and are
   not covered by this pass. */
function labelFieldsIn(html){
  let n = 0;
  return String(html||'').replace(
    /<div class="field"[^>]*>\s*<label(\s[^>]*)?>([\s\S]*?)<\/label>\s*<(input|select|textarea)([^>]*)>/g,
    (whole, labelAttrs, labelText, tag, attrs) => {
      if (/\bfor=/.test(labelAttrs || '')) return whole;
      if (/aria-label=|aria-labelledby=/.test(attrs)) return whole;
      if (/type="hidden"/.test(attrs)) return whole;
      const id = (attrs.match(/\bid="([^"]+)"/) || [])[1] || `cl-field-${++n}`;
      const withId = /\bid="/.test(attrs) ? attrs : `${attrs} id="${id}"`;
      const cleanLabel = String(labelText || '').replace(/<[^>]+>/g, '').trim().slice(0, 80);
      const labelled = cleanLabel ? ` for="${id}"` : ` for="${id}"`;
      return `<div class="field"><label${labelAttrs || ''}${labelled}>${labelText}</label><${tag}${withId}>`;
    });
}
function ariaTabsIn(html){
  return String(html||'').replace(/<button([^>]*\bclass="[^"]*\btab\b[^"]*"[^>]*)>/g,(whole,attrs)=>{
    if(/aria-selected=/.test(attrs))return whole;
    const active=/(^|[\s"])active([\s"])/.test(attrs);
    const role=/\brole="/.test(attrs)?'':` role="tab"`;
    return `<button${attrs}${role} aria-selected="${active?'true':'false'}">`;
  });
}
function renderShell(){
  const user = AUTH.user;
  const groups = navModel(user);
  const role = roleObj(user.roleId)||{};
  const dept = deptObj(user.departmentId)||{accent:'#C8102E'};
  /* The bell counts two different things and says so: workflow notifications
     addressed to this person, and scoped notices published to an audience that
     includes them. A notice nobody has opened is unread even if every
     notification row has been cleared. */
  const unreadNotes = (()=>{ try{ return ANNOUNCEMENTS.unread(DB.db, user).length; }catch(_e){ return 0; } })();
  const unread = DB.db.notifications.filter(n=>n.userId===user.id&&!n.read).length + unreadNotes;
  const crumb = viewCrumb();
  const here = v => APPX.view===v || (APPX.view==='patient'&&v==='patients')
                 || (APPX.view==='form'&&v==='forms') || (APPX.view==='careplan'&&v==='careplans')
                 || (APPX.view==='report'&&v==='reports') || (APPX.view==='care-resident'&&v==='care');
  const childParent = { patient:'patients', form:'forms', careplan:'careplans', report:'reports', 'care-resident':'care' };
  const canGoBack = NAVH.canBack() || Boolean(childParent[APPX.view]);
  const aiProf = (typeof AI!=='undefined' && AI.profileFor) ? AI.profileFor(user, APPX.view) : { badge:'Console AI' };
  const paneOn = NAVP.enabled(user);
  const railOn = paneOn && NAVP.effectiveRail(user, APPX.view);
  const flatItems = groups.flatMap(g=>g.items);
  const quickBarIds = ['home','smartflow','monday','messages'];
  const quickBarItems = quickBarIds.map(id=>flatItems.find(i=>i.id===id)).filter(Boolean);
  const searchPh = RBAC.has(user,'patient.list') && !['mediahead','pr','finance','procurement','hr','welfare','vehicle','auditor','it','gov.partner','president'].includes(user.roleId)
    ? 'Search CareLink patients, forms, reports...'
    : 'Search CareLink workspace, pages & records...';
  const countyDisp = user.countyId ? countyName(user.countyId) : 'Global / Head Office';
  const heroCtx = { greeting:greeting(), dateStr:new Date().toLocaleDateString('en-GB', {weekday:'long',day:'numeric',month:'long',year:'numeric'}),
    scopeText:scopeSentence(user), actionsHtml:homeHeroActions(user), currentView:APPX.view,
    qtabs:(typeof ROLE_CTX!=='undefined' && ROLE_CTX.heroQuickTabs) ? ROLE_CTX.heroQuickTabs(user) : [] };
  const roleHero = (typeof WORKSPACE_LAYOUTS!=='undefined' && WORKSPACE_LAYOUTS.renderHomeHero)
    ? WORKSPACE_LAYOUTS.renderHomeHero(user, heroCtx) : '';
  const shell = `<div class="app shell ${paneOn?'has-pane':''} ${railOn?'np-rail':''} ${APPX.navOpen?'np-open':''}">
    ${paneOn? NAVP.html(user, here) : ''}${paneOn? `<button type="button" class="np-scrim" data-act="nav-close" aria-label="Close navigation" tabindex="${APPX.navOpen?'0':'-1'}" ${APPX.navOpen?'':'aria-hidden="true"'}></button>` : ''}
    <header class="topbar cbar ${railOn?'cbar-rail':'cbar-open'}" data-role="${esc(user.roleId)}" data-dept="${esc(role.dept||'exec')}">
      <img class="cb-logo" src="${window.LOGO||''}" alt="CareLink · LOMAMO Foundation">
      <div class="cb-nav" role="group" aria-label="Navigation & history">
        ${paneOn?`<button class="icon-btn cb-fold-btn" data-act="nav-rail" aria-label="${railOn?'Expand navigation pane':'Fold navigation pane'}" title="${railOn?'Expand navigation pane':'Fold navigation pane'}">${ic('panel',17)}</button>`:''}
        <button class="icon-btn" data-act="nav-back" aria-label="Back" title="Back (Alt+Left)" ${canGoBack?'':'disabled aria-disabled="true"'}>${ic('back',18)}</button>
        <button class="icon-btn" data-act="nav-forward" aria-label="Forward" title="Forward (Alt+Right)" ${NAVH.canForward()?'':'disabled aria-disabled="true"'}>${ic('forward',18)}</button>
      </div>
      <div class="cb-id">
        <div class="cb-k"><span class="cb-os-tag">CareLink OS</span><span class="cb-county-tag">${esc(countyDisp)}</span></div>
        <h1><span class="cb-console-name">${esc(role.consoleTitle||((role.name||'Staff')+' Console'))}</span>${APPX.view!=='home'?`<span class="cb-title-sep"> / </span><span class="cb-view-name">${esc(crumb.title)}</span>`:''}</h1>
        <div class="xs muted" title="Fixed office role: ${esc(role.name||user.roleId)} · Current role holder: ${esc(user.name)}">Role holder: ${esc(user.displayName||user.name)}</div>
      </div>
      <div class="searchbox"><span>${ic('search',16)}</span><input placeholder="${esc(searchPh)}" data-search aria-label="Search"></div>
      <div class="tb-actions">
        <button type="button" class="network-indicator workspace-network no-print" data-network-indicator data-act="open-sync" title="Network unavailable; shared saves are not confirmed" ${typeof navigator==='undefined' || navigator.onLine!==false?'hidden':''}>No network</button>
        <span class="tb-os-identity" aria-label="CareLink OS">CareLink OS</span><span class="cb-build" title="Application build">${esc(window.BUILD_STAMP||'')}</span>
        ${SYNTHETIC_DRAFT||DEVELOPMENT_WORKSPACE?'':'<span class="live-pill neutral" data-live role="status" aria-label="Checking live updates" title="Checking live updates"><span class="live-dot"></span><span class="live-t">Checking updates</span></span>'}
        ${DEVELOPMENT_WORKSPACE?`<span class="badge b-warn" data-dev-sync>${esc(DEV_WORKSPACE.status)}</span>`:(SYNTHETIC_DRAFT?'<span class="badge b-warn">Fictional · no sync</span>':(typeof SYNC!=='undefined'?SYNC.chip():''))}
        <button class="btn btn-xs btn-ghost no-print tb-ai-label" data-act="toggle-ai" title="Open ${esc(aiProf.title||'Console AI')}">${ic('sparkles',14)} <span>${esc(aiProf.badge||'Console AI')}</span></button>
        <button class="icon-btn tb-ai-icon no-print" data-act="toggle-ai" aria-label="Open ${esc(aiProf.title||'Console AI')}" title="${esc(aiProf.title||'Console AI')}">${ic('sparkles',18)}</button>
        <button class="icon-btn tb-theme no-print" data-act="wtheme-open" aria-label="Themes, Fonts & Visual Packs" title="Themes, Fonts & Visual Packs">${ic('palette',18)}</button>
        <button class="icon-btn no-print" data-act="${DEMO_PREVIEW.active?'demo-role-picker':'open-switch-account'}" aria-label="${DEMO_PREVIEW.active?(SYNTHETIC_DRAFT?'Switch fictional role':'Switch read-only demo role'):'Switch account'}" title="${DEMO_PREVIEW.active?(SYNTHETIC_DRAFT?'Switch fictional role':'Explore another read-only synthetic role console'):'Switch Account / Role Console'}">${ic('users',18)}</button>
        <button class="icon-btn no-print" data-act="open-notifications" aria-label="Notifications${unreadNotes?' and '+unreadNotes+' unopened notice'+(unreadNotes===1?'':'s'):''}" title="Notifications &amp; notices${unreadNotes?' · '+unreadNotes+' unopened notice'+(unreadNotes===1?'':'s'):''}">${ic('bell',18)}${unread?`<span class="ping"></span>`:''}</button>
        <button class="me-btn" data-act="toggle-user-menu" aria-label="Your account" title="${esc(user.name)} · ${esc(role.name||'')}">
          ${avatarFor(user.name, dept.accent, user.photo)}
          <span class="me-nm">${esc(user.name.replace(/^Demo - /,'').split(' ')[0])}</span>
        </button>
      </div>
    </header>

    <nav class="sheet" aria-label="Pages in this console">
      <button class="sheet-all" data-act="${paneOn?'nav-open':'open-console-map'}" aria-label="All pages in this console" ${paneOn?`aria-controls="npane" aria-expanded="${APPX.navOpen?'true':'false'}"`:''}>${ic('menu',16)}<span>All</span></button>
      ${groups.map(g=>`<span class="sheet-g" aria-hidden="true">${esc(g.displayLabel||g.label)}</span>
        ${g.items.map(i=>`<button class="tab ${here(i.id)?'active':''}" data-act="go" data-v="${i.id}">
          ${ic(i.icon,15)}<span>${esc(i.label)}</span>
          ${i.count?`<span class="tcount ${i.tone==='crit'?'crit':''}">${i.count}</span>`:''}
        </button>`).join('')}`).join('')}
      <button class="tab" data-act="go" data-v="settings">${ic('settings',15)}<span>Preferences</span></button>
    </nav>

    <main class="content" id="content" tabindex="-1">
    ${delegationBannerHTML(user)}
    ${roleHero ? `<div class="shell-role-banner no-print" role="region" aria-label="Role console banner" tabindex="0">${roleHero}</div>` : ''}
      <nav class="cb-quick console-shortcuts no-print" role="navigation" aria-label="Quick console shortcuts">
        ${quickBarItems.map(qi=>`<button class="cb-qbtn ${here(qi.id)?'on':''}" data-act="go" data-v="${esc(qi.id)}" title="${esc(qi.label)}">${ic(qi.icon,14)}<span>${esc(qi.id==='home'?'Home':qi.id==='smartflow'?'Smart QA':qi.id==='monday'?'Monday':qi.id==='messages'?'Messages':qi.label)}</span></button>`).join('')}
      </nav>
      ${!Store.durable?`<div class="alert warn no-print" style="margin-bottom:16px">${ic('info',18)}<div><b>This browser will not keep a copy</b>
        <span class="small">Persistent storage is blocked here (an in-app preview, a private window or a locked-down webview), so nothing typed survives the page closing and the shared online source is the only lasting record. Saving to the shared source still works: keep this page open until the chip confirms the save. For a persistent installation, open the downloaded file in Chrome or Edge.</span></div></div>`:''}
      <div class="workspace-view" id="workspaceView" tabindex="-1" data-landing>${contentFor(view=APPX.view, APPX.params, user, {omitHomeHeader:Boolean(roleHero), bannerOwnsTabs:Boolean(roleHero)})}</div>
      ${PAGER.bar(user, here)}</main>
    ${(typeof CALLING!=='undefined' && CALLING.incomingBanner) ? CALLING.incomingBanner() : ''}
  </div>`;
  return labelFieldsIn(ariaTabsIn(shell));
}
var view='home';
function viewCrumb(){
  const v = APPX.view;
  const labels = {home:'Console home',patients:'Patient register',patient:'Patient record',pipeline:'Assessment pipeline',
    attention:'Patients requiring attention',visits:'Visits & progress',pdca:'PDCA follow-up',requests:'Hospital requests',
    liaison:'Focal person assignments',recon:'Receipt reconciliation',reports:'Report centre',report:'Report',referral:'Master Referral Document',
    archive:'Report archive',targets:'Targets & baselines',finance:'Expenditure',budget:'Budget lines',procurement:'Procurement',
    media:'Media library',consent:'Consent register',publish:'Publication queue',policy:'Policy & knowledge',staff:'Staff register',
    leave:'Leave & off-days',welfare:'Staff welfare',vehicles:'Vehicle register',trips:'Trips & fuel',audit:'Audit findings',
    history:'Audit trail',security:'Security self-test',users:'Users & accounts',roles:'Roles & permissions',org:'Organisation',
    workflows:'Workflow configuration',import:'Master data import',health:'System health',backup:'Backup & restore',
    settings:'Settings',executive:'Executive summary',compare:'County comparison',
    care:'Care centre', 'care-resident':'Care centre resident', 'care-incidents':'Safeguarding register',
    conditions:'Condition register', delegation:'Delegation', donor:'Donor summary', workplans:'Monthly work plans', studio:'Media studio', messages:'Messages', calendar:'Calendar', registry:'Organisational registry', pr:'Public relations',
    forms:'Paper forms', form:'Paper form', pharmacy:'Pharmacy', careplans:'Care plans', careplan:'Care plan', schedule:'Visit planning',
    repeat:'Returning patient check', programdays:'Programme days', recognition:'C-DIMS coins', evaluation:'Staff evaluation', quality:'Data quality', visitplan:'Visit order learner', indicators:'Data elements & indicators', analytics:'Pivot tables & maps', interop:'KHIS, DHIS2 & APIs', governance:'Credentials & recovery',
    dualcheck:'Admin / Intl Co-Work Cross-Check', teams:'Ministry teams & visit days', households:'Households & care chains', costing:'Cost per patient',
    tbcare:'TB dispensing control', mastermap:'Master registry mapping', masteranalysis:'Master workbook analysis', waiting:'Waiting list', urgent:'Urgent cases against budget', households:'Households & care chains', visualaudit:'Visual & accessibility audit', accessaudit:'Access & authority audit',
    library:'Department library', execconsole:'Executive console', inventory:'Office equipment', equipmentloans:'Office equipment loans', interns:'Students & interns',
    ohs:'Safety register', presence:'Who is online', weather:'Weather board', mergejournal:'Merge journal',
    monday:'Monday Management Meeting', handover:'Delegation & Role Handover', hardcopy:'Hard-Copy Intake & Scanned Forms',
    clinicalmcm:'Medical Case Manager & Clinical Console', bmiboard:'BMI Nutritional Intelligence',
    cccdesk:'CCC / PSC Hospital Referral Desk', govdashboard:'Government Health Partnership',
    intlmedical:'120+ Day PDCA & International Medical Review', foodbudget:'Projected Food & Hygiene Budget',
    foodprotocol:'Monday Procurement Protocol',
    adminops:'Admin Operations & 9th Statutory', devconsole:'CareLink Development Console'};
  const baseTitle = labels[v]||titleCase(v);
  const t = (AUTH.user && typeof ROLE_CTX!=='undefined' && ROLE_CTX.navLabel) ? ROLE_CTX.navLabel(AUTH.user, v, baseTitle) : baseTitle;
  const role = AUTH.user? (roleObj(AUTH.user.roleId)||{}).consoleTitle : '';
  return { title:t, path:[role||'CareLink C-DIMS', t].join(' · ') };
}
/* Photo-free contextual top strip: Silent Admin Override Banner + Demo Switch Banner +
   Admin/Intl Single-Operator Co-Work Lease Bar + Role-Scoped Context Strip.
   All console and module photographs & captions have been removed by design. */
function workspaceHeroBanner(view, user, opts){
  const bannerOwnsTabs = !!(opts && opts.bannerOwnsTabs);
  const isGlobalAct = (typeof PROD_SETUP!=='undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated());
  const overrideBar = (typeof SILENT_OVERRIDE!=='undefined' && SILENT_OVERRIDE.bannerHTML) ? SILENT_OVERRIDE.bannerHTML() : '';
  const trialActive = typeof trialEntryActive==='function' && trialEntryActive();
  const globalActBar = !trialActive && (typeof PROD_SETUP!=='undefined' && PROD_SETUP.globalActivationBannerHTML) ? PROD_SETUP.globalActivationBannerHTML(user) : '';
  const trialBar = trialActive ? `<div class="alert warn" role="status" style="margin:10px 16px"><span>${ic('shield',15)}</span><div><b>TEAM TRIAL · SYNTHETIC DATA ONLY</b><span class="small">Shared evaluation environment. Never enter real patient, staff or confidential information.</span></div></div>` : '';
  const demoBar = DEVELOPMENT_WORKSPACE
    ? `<div class="alert info" role="status" style="margin:10px 16px"><span>${ic('info',15)}</span><div><b>CARELINK DEVELOPMENT WORKSPACE</b><span class="small">Shared development data · <span data-dev-sync>${esc(DEV_WORKSPACE.status)}</span> · Use provisional accounts to explore each role.</span></div><button class="btn btn-xs btn-ghost" data-act="dev-roadmap">Development roadmap</button><button class="btn btn-xs btn-ghost" data-act="dev-referrals">Referral workflow</button><button class="btn btn-xs btn-ghost" data-act="go" data-v="reports">Department reports</button><button class="btn btn-xs btn-ghost" data-act="dev-retry-save">Retry save</button></div>`
    : DEMO_PREVIEW.active && SYNTHETIC_DRAFT
    ? `<div class="alert warn" role="status" style="margin:10px 16px"><span>${ic('shield',15)}</span><div style="flex:1"><b>DRAFT TEAM PREVIEW · FICTIONAL DATA ONLY</b><span class="small">Paper-form exercises use this tab's memory only. No login, shared storage or sync. Refresh or reset discards work. Never enter real information. Other workflows may be unavailable.</span></div><button class="btn btn-xs btn-ghost" data-act="go" data-v="forms">Paper forms</button><button class="btn btn-xs btn-ghost" data-act="demo-role-picker">Switch demo role</button><button class="btn btn-xs btn-ghost" data-act="demo-draft-reset">Reset</button></div>`
    : DEMO_PREVIEW.active
    ? `<div class="alert info" style="margin:10px 16px;border:1px solid #93C5FD"><span>${ic('shield',15)}</span><div style="flex:1"><b>BOARD PREVIEW · SYNTHETIC DATA · READ ONLY</b><span class="small">Isolated in this browser. No hosted records, account login, edits, uploads or sync are used.</span></div><button class="btn btn-xs btn-ghost" data-act="demo-preview-exit">Exit preview</button></div>`
    : ((!isGlobalAct && typeof DEMO_SWITCH!=='undefined' && DEMO_SWITCH.bannerHTML) ? DEMO_SWITCH.bannerHTML() : '');
  const coeditBar = (typeof DUALCHECK!=='undefined' && DUALCHECK.bannerHTML) ? DUALCHECK.bannerHTML(user) : '';
  const urgentCountyBar = (typeof COUNTY_URGENT_QUEUE!=='undefined' && COUNTY_URGENT_QUEUE.bannerHTML) ? COUNTY_URGENT_QUEUE.bannerHTML(user, view) : '';
  const dpaBar = (typeof CARELINK_GOVERNANCE!=='undefined' && CARELINK_GOVERNANCE.dpaBannerHTML) ? CARELINK_GOVERNANCE.dpaBannerHTML(view, user) : '';
  /* Avoid stacking duplicate context + workflow banners on Console Home: ws67-hero provides a clean, unified Home header.
     On every signed-in page the console banner above already renders the role tab
     row, so the context strip drops its own copy of it rather than repeating the
     same seven chips immediately underneath. */
  const ctxStrip = (view!=='home' && typeof ROLE_CTX!=='undefined' && ROLE_CTX.contextStrip)
    ? ROLE_CTX.contextStrip(user, view, { omitTabs: bannerOwnsTabs }) : '';
  return trialBar + overrideBar + globalActBar + demoBar + coeditBar + urgentCountyBar + dpaBar + ctxStrip;
}
function contentFor(view, params, user, options = {}){
  const guard = (cap)=>{ if(!RBAC.assert(user,cap,{},false)) return deniedPanel(cap); return null; };
  try{
    const html = (()=>{
    switch(view){
      case 'devices': return user.roleId==='chief' ? renderDevicesConsole(user) : deniedPanel('system.config');
      case 'staffaccounts': return user.roleId==='chief' ? renderStaffAccountsConsole(user) : deniedPanel('system.config');
      case 'home': return BOARD_ROLE_IDS.includes(user.roleId)?renderBoardWorkspace(user):renderHome(user, {omitHeader:options.omitHomeHeader});
      case 'attention': return guard('patient.list')||renderAttention(user);
      case 'patients': return guard('patient.list')||renderPatients(user,params);
      case 'patient': return renderPatient(user,params);
      case 'pipeline': return (guard('patient.digitise')||renderPipeline(user));
      case 'boardworkspace': return renderBoardWorkspace(user);
      case 'visits': return guard('patient.list')||renderVisits(user,params);
      case 'pdca': return guard('patient.list')||renderPdca(user,params);
      case 'requests':
        if(!(RBAC.has(user,'hosp.request.create')||RBAC.has(user,'hosp.request.review')||
             RBAC.has(user,'hosp.request.assign')||RBAC.has(user,'hosp.receipt.review')||
             RBAC.has(user,'hosp.close')||RBAC.has(user,'hosp.visit.record'))) return deniedPanel('hosp.request.create');
        return renderRequests(user,params);
      case 'reviewqueue': return (RBAC.has(user,'pdca.review')||RBAC.has(user,'clinical.mcm')||RBAC.has(user,'intl.medical')||RBAC.has(user,'pdca.create'))
        ? renderReviewQueue(user) : deniedPanel('pdca.review');
      case 'mail': return RBAC.has(user,'message.use') ? renderMail(user) : deniedPanel('message.use');
      case 'performance': return (RBAC.has(user,'report.executive')||RBAC.has(user,'report.departmental')||RBAC.has(user,'clinical.mcm')||RBAC.has(user,'cost.view'))
        ? renderPerformanceIndex(user) : deniedPanel('report.executive');
      case 'appointments': return (RBAC.has(user,'hosp.request.create')||RBAC.has(user,'hosp.request.review')||RBAC.has(user,'hosp.visit.record')||RBAC.has(user,'patient.list'))
        ? renderAppointments(user) : deniedPanel('hosp.request.review');
      case 'liaison': return guard('hosp.visit.record')||renderLiaison(user);
      case 'recon': return guard('hosp.receipt.review')||renderRecon(user);
      case 'reports': return DEVELOPMENT_WORKSPACE ? DEV_REPORTS.render(user) : renderReports(user);
      case 'report': return renderReportView(user,params);
      case 'referral': return (guard('report.referral')||renderReportView(user,{type:'referral',countyId:params.countyId}));
      case 'archive': return renderArchive(user);
      case 'targets': return (RBAC.has(user,'report.targets.view')||RBAC.has(user,'report.targets.manage')||(typeof ACCESS!=='undefined'&&ACCESS.targetLevels(user).length))
        ? renderTargets(user) : deniedPanel('report.targets.view');
      case 'finance': return guard('finance.view')||renderFinance(user,params);
      case 'budget': return guard('finance.budget.manage')||renderBudget(user);
      case 'procurement': return guard('procurement.view')||renderProcurement(user);
      case 'media': return guard('media.view')||renderMedia(user);
      case 'consent': return guard('media.consent.manage')||renderConsent(user);
      case 'publish': return guard('media.publish')||renderPublish(user);
      case 'policy': return (RBAC.has(user,'media.view')||RBAC.has(user,'gov.oversight')||RBAC.has(user,'report.executive')||RBAC.has(user,'audit.view')||RBAC.has(user,'system.config')||RBAC.has(user,'admin.ops')) ? renderPolicy(user) : guard('media.view');
      case 'staff': return guard('hr.view')||renderStaff(user);
      case 'leave': return renderLeave(user);
      case 'forms': return (RBAC.has(user,'form.view')||RBAC.has(user,'patient.view.clinical'))?renderForms(user,params):deniedPanel('form.view');
      case 'form': return (RBAC.has(user,'form.view')||RBAC.has(user,'patient.view.clinical'))?renderFormRecord(user,params):deniedPanel('form.view');
      case 'pharmacy': return guard('pharmacy.view')||renderPharmacy(user);
      case 'careplans': return (RBAC.has(user,'careplan.view')||RBAC.has(user,'patient.view.clinical'))?renderCarePlans(user,params):deniedPanel('careplan.view');
      case 'careplan': return (RBAC.has(user,'careplan.view')||RBAC.has(user,'patient.view.clinical'))?renderCarePlan(user,params):deniedPanel('careplan.view');
      case 'schedule': return (RBAC.has(user,'visit.create')||RBAC.has(user,'pdca.create'))?renderSchedule(user,params):deniedPanel('visit.create');
      case 'welfare': return guard('welfare.view')||renderWelfare(user);
      case 'vehicles': return guard('vehicle.view')||renderVehicles(user);
      case 'trips': return guard('vehicle.view')||renderTrips(user);
      case 'audit': return guard('audit.view')||renderAudit(user);
      case 'history': return guard('system.audit')||renderHistory(user);
      case 'security': return (RBAC.has(user,'audit.view')||RBAC.has(user,'system.audit'))?renderSecurity(user):deniedPanel('audit.view');
      case 'users': return guard('user.view')||renderUsers(user);
      case 'roles': return (RBAC.has(user,'role.manage')||RBAC.has(user,'user.approve'))?renderRoles(user):deniedPanel('role.manage');
      case 'org': return guard('org.manage')||renderOrg(user);
      case 'workflows': return guard('system.config')||renderWorkflows(user);
      case 'import': return guard('system.import')||renderImport(user);
      case 'health': return (RBAC.has(user,'system.health')||RBAC.has(user,'system.audit'))?renderHealth(user):deniedPanel('system.health');
      case 'backup': return (RBAC.has(user,'system.backup')||RBAC.has(user,'system.audit'))?renderBackup(user):deniedPanel('system.backup');
      case 'settings': return renderSettings(user);
      case 'care': return renderCare(user);
      case 'care-resident': return renderCareResident(user,params);
      case 'care-incidents': return (RBAC.has(user,'care.incident')||RBAC.has(user,'care.view'))?renderCareIncidents(user):deniedPanel('care.incident');
      case 'conditions': return renderConditions(user);
      case 'delegation': return renderDelegation(user);
      case 'workplans': return renderWorkPlans(user);
      case 'studio': return guard('media.view')||renderStudio(user);
      case 'messages': return guard('message.use')||renderMessages(user,params);
      case 'calendar': return renderCalendar(user,params);
      case 'registry': return (RBAC.has(user,'org.manage')||RBAC.has(user,'user.view'))?renderRegistry(user):deniedPanel('org.manage');
      case 'pr': return guard('pr.view')||renderPR(user);
      case 'donor': return (RBAC.has(user,'report.executive')||RBAC.has(user,'report.patient_figures')||RBAC.has(user,'media.publish'))?renderDonor(user):deniedPanel('report.executive');
      case 'executive': return guard('report.executive')||renderExecutive(user);
      case 'compare': return guard('report.executive')||renderCompare(user);
      /* v6 modules */
      case 'repeat': return renderRepeatCheck(user);
      case 'programdays': return renderProgrammeDays(user);
      case 'recognition': return renderRecognition(user);
      case 'evaluation': return renderStaffEvaluation(user);
      case 'library': return renderLibrary(user);
      case 'execconsole': return renderExecConsole(user);
      case 'inventory': return renderInventory(user);
      case 'equipmentloans': return renderEquipmentLoans(user);
      case 'interns': return renderInterns(user);
      case 'ohs': return renderOhs(user);
      case 'presence': return renderPresence(user);
      case 'weather': return renderWeather(user);
      case 'mergejournal': return renderMergeJournal(user);
      case 'quality': return RBAC.has(user,'patient.list') ? renderDataQuality(user) : deniedPanel('patient.list');
      case 'indicators': return renderIndicators(user);
      case 'analytics': return (RBAC.has(user,'report.patient_days')||RBAC.has(user,'report.patient_figures')||RBAC.has(user,'report.executive')||RBAC.has(user,'report.departmental')) ? renderAnalyticsHub(user, APPX.params) : deniedPanel('report.departmental');
      case 'interop': return (RBAC.has(user,'system.config')||RBAC.has(user,'indicator.manage')||RBAC.has(user,'report.executive')) ? renderInteropHub(user, APPX.params) : deniedPanel('system.config');
      case 'governance': return (RBAC.has(user,'user.approve')||RBAC.has(user,'exec.agenda')||RBAC.has(user,'system.config')) ? renderGovernanceHub(user) : deniedPanel('user.approve');
      case 'visitplan': return (RBAC.has(user,'visit.create')||RBAC.has(user,'pdca.create')) ? renderVisitPlanner(user) : deniedPanel('visit.create');
      case 'teams': return guard('team.view')||TEAMX.render(user);
      case 'households': return guard('household.view')||HOUSEHOLD.render(user, params);
      case 'costing': return guard('cost.view')||COSTX.render(user, params);
      case 'tbcare': return guard('tb.view')||TBCARE.render(user, params);
      case 'mastermap': return guard('system.import')||MASTERX.render(user);
      case 'masteranalysis': return MASTERX2.render(user, params);
      case 'waiting': return guard('waiting.view')||WAITLIST.render(user, params);
      case 'urgent': return guard('urgent.view')||URGENT.render(user, params);
      case 'visualaudit': return (RBAC.has(user,'system.config')||RBAC.has(user,'system.health'))?VISUALX.render(user):deniedPanel('system.config');
      case 'accessaudit': return ACCESS.render(user);
      case 'dualcheck': return renderDualCheck(user);
      /* CareLink v6.3 domain & partner consoles */
      case 'monday': return guard('monday.meeting')||MONDAY_PROC.render(user, params);
      case 'handover': return guard('handover.use')||HANDOVER_PARTNERS.renderHandover(user, params);
      case 'hardcopy': return guard('hardcopy.intake')||DISCHARGE_HARDCOPY.renderHardcopyDesk(user, params);
      case 'clinicalmcm': return guard('clinical.mcm')||BMI_CLINICAL.renderMcmConsole(user, params);
      case 'bmiboard': return BMI_CLINICAL.renderBmiBoard(user, params);
      case 'masterreferrals': return guard('ccc.desk')||HANDOVER_PARTNERS.renderCccDesk(user,{...params,tab:params.tab||'master'});
      case 'cccdesk': return guard('ccc.desk')||HANDOVER_PARTNERS.renderCccDesk(user, params);
      case 'govdashboard': return guard('gov.oversight')||HANDOVER_PARTNERS.renderGovDashboard(user, params);
      case 'intlmedical': return guard('intl.medical')||HANDOVER_PARTNERS.renderIntlMedical(user, params);
      case 'foodbudget': return (RBAC.has(user,'procurement.view')||RBAC.has(user,'finance.view'))?MONDAY_PROC.renderFoodBudget(user, params):deniedPanel('procurement.view');
      case 'foodprotocol': return (RBAC.has(user,'procurement.view')||RBAC.has(user,'finance.view'))?MONDAY_PROTOCOL_UI.render(user, params):deniedPanel('procurement.view');
      /* CareLink v6.4/v6.5 Admin Operations, Development Console & Intelligent Workflow Engine */
      case 'adminops': return (RBAC.has(user,'admin.ops')||RBAC.has(user,'finance.view'))?ADMIN_OPS.render(user, params):deniedPanel('admin.ops');
      case 'devconsole': return DEV_CONSOLE.canAccess(user)?DEV_CONSOLE.render(user, params):deniedPanel('dev.console');
      case 'smartflow': return typeof WORKFLOW_ENGINE!=='undefined'?WORKFLOW_ENGINE.render(user, params):renderHome(user, {omitHeader:options.omitHomeHeader});
      case 'drafts': return typeof WORKSPACE_DRAFTS!=='undefined'?WORKSPACE_DRAFTS.render(user, params):renderHome(user, {omitHeader:options.omitHomeHeader});
      default: return renderHome(user, {omitHeader:options.omitHomeHeader});
    }
    })();
    if(String(html||'').includes('Access denied')) return html;
    /* The shell renders the role strip above this content on every signed-in
       page, so the banner it prefixes has to know that the tab row is already
       spoken for. Asking for a duplicate here is what put two tab rows on one
       phone screen. Content that renders its own banner passes the same flag. */
    const bannerOwnsTabs = Boolean(options && (options.omitHomeHeader || options.bannerOwnsTabs !== false));
    return workspaceHeroBanner(view, user, { bannerOwnsTabs }) + html;
  }catch(e){
    console.error(e);
    return `<div class="card"><div class="card-b">${emptyState('This view could not be rendered','An unexpected error occurred. The event has been logged.','alert')}
      <div class="mono xs muted" style="margin-top:10px">${esc(e.message)}</div></div></div>`;
  }
}
function deniedPanel(cap){
  const globallyActivated = typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated();
  const isDemoSession = !(typeof trialEntryActive==='function' && trialEntryActive()) && !globallyActivated && Boolean((AUTH.user && AUTH.user.demo) || DB.db?.meta?.demoSeeded || DB.db?.meta?.seeded==='official');
  const candidate = (isDemoSession && typeof DEMO_SWITCH!=='undefined' && typeof cap==='string')
    ? DEMO_SWITCH.findBestUserForCap(cap) : null;
  const switchBtn = (candidate && AUTH.user && candidate.username !== AUTH.user.username)
    ? ` <button class="btn btn-sm btn-primary" data-act="prompt-switch-account" data-u="${esc(candidate.username)}" data-v="${esc(APPX.view||'home')}" data-asset="${esc(viewCrumb().title)}">${ic('key',13)} View as ${esc(candidate.name)} (@${esc(candidate.username)})</button>`
    : '';
  return `<div class="card"><div class="card-b">${emptyState('Access denied',
    `Your role does not hold <b>${esc(capLabel(cap))}</b> (${esc(cap)}). The attempt has been recorded in the audit trail.${switchBtn ? ' In demonstration mode, you may switch explicitly to the authorised account for this page, sheet or asset.' : ''}`,
    'lock', `<div class="row" style="justify-content:center;gap:8px;flex-wrap:wrap"><button class="btn btn-sm btn-ghost" data-act="go" data-v="home">Return to console home</button>${switchBtn}</div>`)}</div></div>`;
}

/* ---------------- Event routing ---------------- */
/* A committed action - submit, approve, decline, post, record - must never run
   twice because a finger bounced on a tablet. A second press inside 900 ms on
   the same control is ignored, and the control is visibly disabled during it. */
const COMMITTING = /^submit|^(create-backup|approve-op|request-restore|request-export|revoke-delegation|record-payment|commit-import)$/;
function duplicatePress(act){
  const now = Date.now();
  const last = APPX.lastAct;
  if(last && last.act===act && now-last.at < 900) return true;
  APPX.lastAct = {act, at:now};
  return false;
}
function onClick(e){
  if(DEMO_PREVIEW.active){
    const previewAction = e.target.closest('[data-act]');
    if(!previewAction) return;
    const safe = new Set(['go','page','open-patient','patient-tab','nav-group','nav-close','nav-rail','nav-autofold','toggle-nav','open-console-map','workspace-tips','close-modal','demo-preview-exit','demo-role-picker','demo-role-switch']);
    if(SYNTHETIC_DRAFT){
      ['new-form','new-form-for','choose-form-type','choose-form-go','open-form','open-forms','edit-form','proofread-form','save-form-draft','submit-form','verify-form','submit-verify-form','return-form','submit-return-form','record-visit','nav-open','demo-draft-reset'].forEach(a=>safe.add(a));
    }
    if(!safe.has(previewAction.dataset.act)){
      e.preventDefault(); e.stopImmediatePropagation();
      if(typeof toast==='function') toast(SYNTHETIC_DRAFT?'Not yet available in this draft':'Read-only board preview',SYNTHETIC_DRAFT?'Only the paper-form exercise and navigation are enabled. Other actions remain under development.':'Changes, submissions and account actions are disabled. This preview uses synthetic data only.','info');
      return;
    }
  }
  if(e && e.target && e.target.closest && e.target.closest('#content') && typeof NAVP!=='undefined' && NAVP.foldForWorkspace){
    NAVP.foldForWorkspace('content-click');
  }
  const el = e.target.closest('[data-act]');
  if(!el) return;
  const act = el.dataset.act;
  if(AUTH.user && typeof NAVP!=='undefined' && !NAVP.narrow() && act==='nav-group' &&
      el.closest && el.closest('#npane') && NAVP.effectiveRail(AUTH.user,APPX.view)){
    e.preventDefault();
    NAVP.expandTemporarily();
    render();
    return;
  }
  if(el.disabled && act!=='noop') return;
  if(el.dataset.skip) return;
  if(AUTH.user && typeof NAVP!=='undefined' && !NAVP.narrow() && el.closest && el.closest('#npane') &&
      NAVP.effectiveRail(AUTH.user,APPX.view) && !['go','nav-group','nav-rail','nav-autofold'].includes(act)){
    NAVP.expandTemporarily();
  }
  const fn = ACTIONS[act];
  if(!fn){ if(act!=='noop') console.warn('No action', act); return; }
  e.preventDefault();
  if(COMMITTING.test(act)){
    if(duplicatePress(act)) return;
    el.setAttribute('aria-busy','true'); el.classList.add('is-busy');
  }
  const priorContent=document.querySelector('#content');
  const paneDestination=!!(AUTH.user && typeof NAVP!=='undefined' && !NAVP.narrow() && act==='go' && el.closest && el.closest('#npane'));
  if(paneDestination) NAVP._keepOpenOnNavigation=true;
  try{ fn(el.dataset, el);
    if(AUTH.user&&!modalStack.length&&priorContent!==document.querySelector('#content')&&!/^(patient-tab|nav-group|nav-rail|nav-autofold|nav-open|nav-close|toggle-nav|set-pref|wtheme)/.test(act))revealWorkspace(APPX.view);
  }
  finally{
    if(paneDestination) NAVP._keepOpenOnNavigation=false;
    if(COMMITTING.test(act)) setTimeout(()=>{ el.classList.remove('is-busy'); el.removeAttribute('aria-busy'); }, 350);
  }
}
/* Keep the visible readout and the hidden field in step with the stroke store, so
   what the form posts is exactly what the person can see they drew. */
function updateMarks(id){
  try{
    const methodEl = document.querySelector && document.querySelector(`[data-ink-method="${id}"]`);
    const countEl = document.querySelector && document.querySelector(`[data-ink-count="${id}"]`);
    const errorEl = document.querySelector && document.querySelector(`[data-ink-error="${id}"]`);
    const emptyEl = document.querySelector && document.querySelector(`[data-ink-empty="${id}"]`);
    if (methodEl) methodEl.textContent = INK.describeMethod(INK_PAD.padFor(id));
    if (countEl) countEl.textContent = INK_PAD.points(id) + ' points';
    if (errorEl) errorEl.textContent = INK_PAD.error(id);
    if (emptyEl) emptyEl.style.display = INK_PAD.isEmpty(id) ? '' : 'none';
    const hidden = document.querySelector && document.querySelector(`[data-ink-record="${id}"]`);
    if (hidden){
      const rec = INK_PAD.record(id, { by:(AUTH.user&&AUTH.user.name)||'', role:(AUTH.user&&(roleObj(AUTH.user.roleId)||{}).name)||'' });
      hidden.value = rec ? JSON.stringify({ method:rec.method, points:rec.points, verification:rec.verification, capturedAt:rec.capturedAt }) : '';
    }
  }catch(_e){}
}
function onSubmit(e){
  if(DEMO_PREVIEW.active){ e.preventDefault(); if(typeof toast==='function') toast(SYNTHETIC_DRAFT?'Use the form buttons':'Read-only board preview',SYNTHETIC_DRAFT?'Use Save draft or Submit for verification in the form footer.':'Form submissions are disabled in the isolated synthetic preview.','info'); return; }
  const f = e && e.target && e.target.closest ? e.target.closest('[data-form]') : null;
  if(!f) return;
  e.preventDefault();
  const formName = f.dataset.form;
  if(!['login6','mustchange6','unlock','activate6','emergency6'].includes(formName) && duplicatePress('form:'+formName)) return;
  const fn = FORMS[formName];
  /* A submission is the authority: cancel any pending autosave first, so a
     device draft can never be written on top of an accepted record. */
  if(typeof AUTOSAVE!=='undefined'){ try{ AUTOSAVE.onSubmit(f); }catch(_e){} }
  if(fn) fn(new FormData(f), f);
}
function onChange(e){
  const el = e.target;
  if(DEMO_PREVIEW.active && !el.dataset.filter && !(SYNTHETIC_DRAFT && el.closest && el.closest('#formDoc, #cfpForm, #vfForm, #rfForm'))){
    e.preventDefault(); if(typeof toast==='function') toast('Read-only board preview','Settings and record fields cannot be changed in this preview.','info');
    return;
  }
  if(el.dataset.filter){
    const params = {...APPX.params, [el.dataset.filter]: el.value};
    delete params.page;
    if(el.dataset.filter==='q'){
      clearTimeout(window.__qT);
      window.__qT = setTimeout(()=>go(el.dataset.view, params), 300);
    } else go(el.dataset.view, params);
    return;
  }
  if(el.dataset.orgtheme!==undefined){ ACTIONS['set-org-wtheme']({id:el.value}); return; }
  if(el.dataset.pyear!==undefined){ ACTIONS['set-programme-year']({month:el.value}); return; }
  if(el.dataset.set){ saveSetting(el.dataset.set, el.type==='checkbox'? el.checked : el.value); return; }
  if(el.dataset.setting){ SETTINGS.set(el.dataset.setting, el.type==='checkbox'? el.checked : el.value); return; }
  if(el.dataset.pref){ SETTINGS.pref(el.dataset.pref, el.type==='checkbox'? el.checked : el.value); return; }
}

/* ---------------- Actions ---------------- */
/* ---------------- Unsaved work ----------------
   A person filling a long form on a tablet may lose signal, battery or the
   page. A draft is held on this device only, is never sent to the central
   database as a record, and is applied only when the same person reopens the
   same form. Submitting is still the only way a record is created. */
const DRAFT_IDENTITY_FIELD=/^(?:id|patient|patientId|recordId|caseId|visitId|requestId|planId|formId|thread|entityId|userId|ownerId|targetId|lotId|itemId|fileId|cycleId|reviewId|kind|operation)$/i;
const DRAFT_SECRET_FIELD=/(?:password|passphrase|secret|token|credential|recovery.?code|one.?time.?code|\botp\b)/i;
/* Unknown hidden fields can carry record identity, version or command context.
   Bind them all (other than secrets and ink) rather than maintaining a
   supposedly exhaustive list. Visible camel-case IDs/references also identify
   context; for example residentId, assetId and pdcaId. */
function draftIdentityControl(el){
  const name=String(el.name||''), type=String(el.type||'').toLowerCase();
  return type==='hidden' || DRAFT_IDENTITY_FIELD.test(name) || /(?:Id|ID|_id|Ref|Reference|_ref|Key|_key)$/.test(name);
}
/* An attestation is a fresh human decision, not a draft value. A changed
   confirmation must remain on screen until it is removed or discarded. */
function draftAttestationControl(el){
  const name=String(el.name||'');
  return /(?:^confirm$|confirm(?:ed|ation)$|attest(?:ed|ation)?$|certif(?:y|ied|ication)$|acknowledg(?:e|ed|ment)$|^agree$)/i.test(name) ||
    (String(el.type||'').toLowerCase()==='checkbox' && /^consent$/i.test(name));
}
/* The hosted workspace is replaced by a fresh scoped snapshot on sign-in.
   Keep a draft independently so that replacement cannot silently erase the
   copy just read back to the user. These records are still unencrypted and
   best effort; a per-form key also avoids replacing another form's draft. */
const DRAFT_STORAGE_PREFIX='carelink.form-draft.v1.';
const DRAFT_ACCOUNT_BINDING='user-id-and-username-v1';
function draftOwnerName(user=AUTH.user){
  return user && typeof user.username==='string' ? user.username.trim().toLowerCase() : '';
}
function draftOwnerMatches(d,user=AUTH.user){
  return Boolean(user && typeof user.id==='string' && user.id && draftOwnerName(user) && d &&
    d.ownerBinding===DRAFT_ACCOUNT_BINDING && d.ownerId===user.id && d.ownerUsername===draftOwnerName(user));
}
function draftFields(formEl, includeUnnamed=false){
  try{
    /* form.elements includes controls associated with the form from outside
       its subtree. Do not silently claim those entries were retained either. */
    const fields=formEl && formEl.elements ? Array.from(formEl.elements)
      : formEl && formEl.querySelectorAll ? Array.from(formEl.querySelectorAll('input,select,textarea')) : [];
    return fields.filter(el=>/^(INPUT|SELECT|TEXTAREA)$/i.test(String(el.tagName||'')) && (includeUnnamed || el.name));
  }catch(_e){ return []; }
}
function draftSecretControl(el){
  const type=String(el.type||'').toLowerCase(), name=String(el.name||'');
  const autocomplete=String(el.autocomplete||'').toLowerCase();
  return ['password','file'].includes(type) || DRAFT_SECRET_FIELD.test(name) || /(?:^|\s)(?:current|new)-password(?:\s|$)/.test(autocomplete) ||
    Boolean(el.closest && el.closest('.pw-wrap'));
}
function draftHasUnretainableChanges(formEl){
  try{
    // Device drafts cannot reconstruct rich text, arbitrary canvases or a
    // signature still in the pad's memory, even before a hidden field updates.
    if(formEl?.querySelector?.('[contenteditable]:not([contenteditable="false"])'))return true;
    for(const canvas of Array.from(formEl?.querySelectorAll?.('canvas')||[])){
      const id=canvas.getAttribute('data-ink-id');
      if(!id || typeof INK_PAD==='undefined' || INK_PAD.error(id) || !INK_PAD.isEmpty(id))return true;
    }
  }catch(_e){return true;}
  return draftFields(formEl,true).some(el=>{
    const type=String(el.type||'').toLowerCase();
    const ink=Boolean(el.hasAttribute && el.hasAttribute('data-ink-record'));
    const changed=type==='hidden' ? String(el.value||'')!==String(el.defaultValue||'') : formFieldDirty(el);
    /* A selected file, credential, drawn mark, changed disabled/unnamed
       control, attestation or record identity cannot be safely restored. */
    return changed && (formControlDisabled(el) || ink || draftIdentityControl(el) || !el.name ||
      draftSecretControl(el) || draftAttestationControl(el));
  });
}
function draftControlFields(formEl){
  return draftFields(formEl).filter(el=>{
    const type=String(el.type||'').toLowerCase();
    return !formControlDisabled(el) && !['button','submit','reset','image'].includes(type) &&
      !draftIdentityControl(el) && !draftSecretControl(el) && !draftAttestationControl(el) &&
      !(el.hasAttribute && el.hasAttribute('data-ink-record'));
  });
}
function draftControlSnapshot(el){
  const tag=String(el.tagName||'').toUpperCase(), type=String(el.type||'').toLowerCase();
  const out={name:String(el.name),tag,type};
  if(type==='checkbox'||type==='radio'){
    out.choice=String(el.value); out.checked=Boolean(el.checked);
  }else if(tag==='SELECT'){
    out.options=Array.from(el.options||[],o=>String(o.value));
    out.selected=Array.from(el.options||[],o=>Boolean(o.selected));
  }else out.value=String(el.value||'');
  return out;
}
/* Compare the complete control structure before applying anything or replacing
   an existing draft. Changed choices/order are not evidence of equivalence. */
function draftRestorePlan(d,formEl){
  if(!d || d.controlVersion!==2 || !Array.isArray(d.controls)) return null;
  const fields=draftControlFields(formEl);
  if(fields.length!==d.controls.length) return null;
  for(let i=0;i<fields.length;i++){
    const now=draftControlSnapshot(fields[i]), saved=d.controls[i];
    if(!saved || saved.name!==now.name || saved.tag!==now.tag || saved.type!==now.type) return null;
    if(now.type==='checkbox'||now.type==='radio'){
      if(saved.choice!==now.choice || typeof saved.checked!=='boolean') return null;
    }else if(now.tag==='SELECT'){
      if(!Array.isArray(saved.options) || !Array.isArray(saved.selected) ||
         JSON.stringify(saved.options)!==JSON.stringify(now.options) || saved.selected.length!==now.options.length ||
         saved.selected.some(v=>typeof v!=='boolean') || (now.type!=='select-multiple' && saved.selected.filter(Boolean).length>1)) return null;
    }else if(typeof saved.value!=='string') return null;
  }
  return fields;
}
function draftContext(formEl){
  const fields=draftFields(formEl).filter(el=>draftIdentityControl(el) && !draftSecretControl(el) &&
      !(el.hasAttribute && el.hasAttribute('data-ink-record')))
    .map(el=>{
      const type=String(el.type||'').toLowerCase();
      let value=String(el.value||'');
      if(type==='checkbox'||type==='radio') value=JSON.stringify([value,Boolean(el.checked)]);
      else if(type==='select-multiple') value=JSON.stringify(Array.from(el.options||[]).filter(o=>o.selected).map(o=>String(o.value)));
      return [String(el.name),value];
    });
  /* Any non-secret data attribute may select a record or operation. A new
     attribute must not make two unrelated forms share the same draft. */
  const data=Object.entries((formEl && formEl.dataset)||{}).filter(([name])=>name!=='form' && !DRAFT_SECRET_FIELD.test(name))
    .map(([name,value])=>['@data:'+name,String(value||'')]);
  return [...fields,...data].sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1]));
}
function legacyDraftKeyFromContext(ownerId,formId,context){
  const base=String(ownerId)+':'+String(formId);
  return context.length ? base+':context:'+encodeURIComponent(JSON.stringify(context)) : base;
}
function draftKeyFromContext(ownerId,ownerUsername,formId,context){
  /* Length-safe account tuple avoids treating an ID as another username. */
  return 'account:'+encodeURIComponent(JSON.stringify([String(ownerId),String(ownerUsername)]))+':'+String(formId)+
    (context.length ? ':context:'+encodeURIComponent(JSON.stringify(context)) : '');
}
function draftKey(formId, formEl){
  return draftKeyFromContext(AUTH.user ? AUTH.user.id : 'anon',draftOwnerName(),formId,draftContext(formEl));
}
function legacyDraftKey(formId,formEl){
  return legacyDraftKeyFromContext(AUTH.user ? AUTH.user.id : 'anon',formId,draftContext(formEl));
}
/* Discover the independent copies without exposing values belonging to a
   different account. Enumeration/read failures mean the list may be incomplete;
   the unencrypted keys are not an authorization or storage guarantee. */
function deviceDraftsFor(user){
  if(!user || !AUTH.user || user.id!==AUTH.user.id || !draftOwnerName(user) || draftOwnerName(user)!==draftOwnerName()) return {ok:true,entries:[]};
  const entries=[]; let ok=true, legacyHeld=false;
  try{
    if(typeof localStorage.key!=='function' || !Number.isSafeInteger(localStorage.length)) return {ok:false,entries:[]};
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);
      if(typeof key!=='string' || !key.startsWith(DRAFT_STORAGE_PREFIX)) continue;
      const raw=localStorage.getItem(key);
      let value=null;
      try{ value=JSON.parse(raw); }catch(_e){ok=false;continue;}
      if(!value || typeof value!=='object' || Array.isArray(value) || !Array.isArray(value.context) ||
         value.context.some(p=>!Array.isArray(p) || p.length!==2 || p.some(x=>typeof x!=='string')) ||
         typeof value.form!=='string' || !value.form || typeof value.ownerId!=='string' ||
         !value.values || typeof value.values!=='object' || Array.isArray(value.values)){ok=false;continue;}
      if(value.ownerBinding!==DRAFT_ACCOUNT_BINDING || typeof value.ownerUsername!=='string' || !value.ownerUsername){
        /* An old ID-only copy could belong to a different, recreated account.
           Keep it without exposing or claiming its contents. */
        if(key===DRAFT_STORAGE_PREFIX+sha256Hex(legacyDraftKeyFromContext(value.ownerId,value.form,value.context))) legacyHeld=true;
        else ok=false;
        continue;
      }
      const rawKey=draftKeyFromContext(value.ownerId,value.ownerUsername,value.form,value.context);
      if(key!==DRAFT_STORAGE_PREFIX+sha256Hex(rawKey)){ok=false;continue;}
      if(draftOwnerMatches(value,user)) entries.push({key:rawKey,value});
    }
  }catch(_e){ return {ok:false,entries:[]}; }
  return {ok,entries,legacyHeld};
}
/* The dashboard has no open form from which to derive a key. Verify the owner
   and both readable local locations before claiming that a discard completed. */
function discardDraftByKey(rawKey,expectedDevice,expectedWorkspace){
  if(!AUTH.user || !draftOwnerName() || !String(rawKey).startsWith('account:'+encodeURIComponent(JSON.stringify([String(AUTH.user.id),draftOwnerName()]))+':')) return false;
  const key=DRAFT_STORAGE_PREFIX+sha256Hex(rawKey);
  try{
    const before=Store.peek(key);
    if(!before || before.ok!==true || before.value!==expectedDevice ||
       JSON.stringify((DB.db && DB.db.drafts && DB.db.drafts[rawKey])||null)!==expectedWorkspace) return false;
    if(before.value!==null){
      const d=JSON.parse(before.value);
      if(!draftOwnerMatches(d) || typeof d.form!=='string' || !Array.isArray(d.context) ||
         d.context.some(p=>!Array.isArray(p) || p.length!==2 || p.some(x=>typeof x!=='string')) ||
         draftKeyFromContext(d.ownerId,d.ownerUsername,d.form,d.context)!==rawKey) return false;
      Store.del(key);
      const after=Store.peek(key);
      if(!after || after.ok!==true || after.value!==null) return false;
    }
    const drafts=DB.db && DB.db.drafts;
    if(drafts && Object.hasOwn(drafts,rawKey)){
      if(!draftOwnerMatches(drafts[rawKey])) return false;
      delete drafts[rawKey]; DB.save();
      const stored=Store.peek(DB.KEY);
      if(!stored || stored.ok!==true) return false;
      if(stored.value!==null && Object.hasOwn(JSON.parse(stored.value)?.drafts||{},rawKey)) return false;
    }
    return true;
  }catch(_e){ return false; }
}
function draftMatchesForm(d,formEl){
  if(!d || !d.values || typeof d.values!=='object') return false;
  const context=draftContext(formEl);
  if(Array.isArray(d.context)) return JSON.stringify(d.context)===JSON.stringify(context);
  return context.every(([name,value])=>!name.startsWith('@data:') && Object.hasOwn(d.values,name) && String(d.values[name]||'')===value);
}
function draftFormIn(root,formId){
  if(!root || !root.querySelector) return null;
  const safe=String(formId).replace(/[^a-z0-9_-]/gi,'');
  if(!safe || safe!==String(formId)) return null;
  if(String(root.tagName||'').toUpperCase()==='FORM' && (root.dataset?.form||root.id)===safe) return root;
  return root.querySelector('form[data-form="'+safe+'"]') || root.querySelector('form[id="'+safe+'"]');
}
function activeDraftForm(formId){
  try{
    const top=typeof modalStack!=='undefined' && modalStack[modalStack.length-1];
    return draftFormIn(top,formId) || draftFormIn(document,formId);
  }catch(_e){ return null; }
}
function deviceDraftKey(formId,formEl){
  if(!AUTH.user || typeof AUTH.user.id!=='string' || !AUTH.user.id || !draftOwnerName() || !formId) return '';
  return DRAFT_STORAGE_PREFIX+sha256Hex(draftKey(formId,formEl));
}
function readDeviceDraft(formId,formEl){
  const key=deviceDraftKey(formId,formEl);
  if(!key) return {ok:false};
  try{
    const read=Store.peek(key);
    if(!read || read.ok!==true) return {ok:false};
    if(read.value===null){
      /* Never overwrite an older ID-only copy or hide that its ownership is
         ambiguous. A scoped legacy key and the original unscoped key may both
         exist; neither is automatically restored or discarded. */
      const legacyKeys=[legacyDraftKey(formId,formEl),legacyDraftKey(formId)];
      const old=legacyKeys.map(k=>Store.peek(DRAFT_STORAGE_PREFIX+sha256Hex(k)));
      if(old.some(r=>!r || r.ok!==true)) return {ok:false,key};
      const drafts=(DB.db && DB.db.drafts)||{};
      const legacyHeld=old.some(r=>r.value!==null)||legacyKeys.some(k=>Object.hasOwn(drafts,k));
      return {ok:true,key,raw:null,value:null,legacyHeld};
    }
    const value=JSON.parse(read.value);
    if(!value || typeof value!=='object' || Array.isArray(value) || !draftOwnerMatches(value) ||
       value.form!==formId || !draftMatchesForm(value,formEl)) return {ok:false, key};
    return {ok:true, key, raw:read.value, value};
  }catch(_e){ return {ok:false, key}; }
}
function saveDraft(formId, formEl){
  if(!formId || !formEl || !AUTH.user || !AUTH.user.id || !draftOwnerName() || draftHasUnretainableChanges(formEl)) return false;
  /* Do not replace an unreadable, structurally different, or concurrently
     changed draft. This comparison is best effort, not an atomic tab lock. */
  const existing=readDeviceDraft(formId,formEl);
  if(!existing.ok) return false;
  const sheet=formEl.closest && formEl.closest('.modal-back');
  if(sheet && sheet.__draftBaseline && (sheet.__draftBaseline.key!==existing.key || sheet.__draftBaseline.raw!==existing.raw)) return false;
  if(existing.legacyHeld) return false;
  const previous=existing.value || loadDraft(formId,formEl);
  if(previous && !draftRestorePlan(previous,formEl)) return false;
  const fields=draftControlFields(formEl), values=Object.create(null);
  let controls=fields.map(draftControlSnapshot);
  controls.forEach(c=>{
    if(c.type==='checkbox'||c.type==='radio'){
      if(c.checked) values[c.name]=c.choice;
      else if(!Object.hasOwn(values,c.name)) values[c.name]='';
    }else if(c.tag==='SELECT') values[c.name]=c.options[c.selected.indexOf(true)]||'';
    else values[c.name]=c.value;
  });
  /* The minimal non-browser test harness has no form.elements. FormData is a
     compatibility fallback there; actual forms use the lossless control list. */
  if(!formEl.elements && !fields.length){
    try{new FormData(formEl).forEach((v,k)=>{if(!DRAFT_SECRET_FIELD.test(String(k)) && typeof v==='string') values[k]=v;});}catch(_e){}
  }
  if(!fields.length && !Object.keys(values).length) return false;
  const key=draftKey(formId,formEl), draft={at:new Date().toISOString(),values,controlVersion:2,controls,form:formId,
    ownerId:String(AUTH.user.id),ownerUsername:draftOwnerName(),ownerBinding:DRAFT_ACCOUNT_BINDING,context:draftContext(formEl)};
  let raw='';
  try{
    raw=JSON.stringify(draft);
    if(Store.set(existing.key,raw)!==true) return false;
    const read=Store.peek(existing.key);
    if(!read || read.ok!==true || read.value!==raw) return false;
  }catch(_e){ return false; }
  if(sheet && sheet.__draftBaseline) sheet.__draftBaseline={key:existing.key,raw};
  DB.db.drafts = DB.db.drafts||{};
  DB.db.drafts[key]=draft;
  DB.save();
  return true;
}
function loadDraft(formId, formEl=activeDraftForm(formId)){
  const read=readDeviceDraft(formId,formEl);
  if(read.ok && read.value) return read.value;
  /* An inaccessible dedicated copy is not evidence it is absent. */
  if(!read.ok) return null;
  const drafts=(DB.db && DB.db.drafts)||{}, key=draftKey(formId,formEl);
  const scoped=drafts[key];
  if(scoped && draftOwnerMatches(scoped) && draftMatchesForm(scoped,formEl)) return scoped;
  /* ID-only legacy copies cannot establish the account that created them.
     Retain them for review, but do not reveal or restore their values. */
  return null;
}
function clearDraft(formId, formEl=activeDraftForm(formId)){
  const read=readDeviceDraft(formId,formEl);
  if(!read.ok || read.legacyHeld) return false;
  const sheet=formEl && formEl.closest && formEl.closest('.modal-back');
  if(sheet && sheet.__draftBaseline && (sheet.__draftBaseline.key!==read.key || sheet.__draftBaseline.raw!==read.raw)) return false;
  try{
    Store.del(read.key);
    const after=Store.peek(read.key);
    if(!after || after.ok!==true || after.value!==null) return false;
  }catch(_e){ return false; }
  if(sheet && sheet.__draftBaseline) sheet.__draftBaseline={key:read.key,raw:null};
  const drafts=DB.db && DB.db.drafts; if(!drafts) return true;
  const key=draftKey(formId,formEl), removed=[];
  if(drafts[key]){
    if(!draftOwnerMatches(drafts[key])) return false;
    delete drafts[key];removed.push(key);
  }
  if(removed.length){
    DB.save();
    /* An older workspace snapshot may also hold the draft. Do not claim it was
       discarded if that snapshot could not be updated or removed. */
    try{
      const stored=Store.peek(DB.KEY);
      if(!stored || stored.ok!==true) return false;
      if(stored.value!==null){
        const snapshot=JSON.parse(stored.value);
        if(removed.some(k=>snapshot?.drafts && Object.hasOwn(snapshot.drafts,k))) return false;
      }
    }catch(_e){ return false; }
  }
  return true;
}
function applyDraft(formId, root){
  const form=draftFormIn(root,formId);
  const d=form && loadDraft(formId,form);
  if(!d || !form) return false;
  const fields=draftRestorePlan(d,form);
  if(!fields){
    /* Legacy drafts lacked enough information to reconstruct unchecked and
       repeated controls. Do not guess or overwrite their retained copy. */
    return false;
  }
  try{
    fields.forEach((el,i)=>{
      const c=d.controls[i];
      if(c.type==='checkbox'||c.type==='radio') el.checked=c.checked;
      else if(c.tag==='SELECT'){
        if(c.type==='select-multiple') Array.from(el.options).forEach((option,j)=>{option.selected=c.selected[j];});
        else el.selectedIndex=c.selected.indexOf(true);
      }else el.value=c.value;
    });
    /* Restore dependent visibility without generating change events or
       submitting anything. The entered values still need human review. */
    if(form.id==='formDoc' && typeof refreshFormVisibility==='function') refreshFormVisibility(form);
    return true;
  }catch(_e){ return false; }
}
function draftBanner(formId, formEl=activeDraftForm(formId)){
  const d = loadDraft(formId,formEl);
  if(!d) return '';
  const compatible=Boolean(formEl && draftRestorePlan(d,formEl));
  return `<div class="alert warn" style="margin-bottom:12px">${ic('save',17)}<div style="flex:1"><b>${compatible?'Device draft restored':'Device draft could not be restored'}</b>
    <span class="small">${compatible ? `Draft from ${fmtDateTime(d.at)}. It may be out of date or already submitted. Check every field before continuing.` : 'The retained copy is incompatible with this form and was not replaced. Review the original record before discarding it.'}</span></div>
    <button type="button" class="btn btn-xs btn-ghost" data-act="discard-draft" data-draftid="${esc(formId)}">Discard</button></div>`;
}

function workspaceGuide(user, view){
  const pages=navModel(user).flatMap(group=>group.items);
  const current=pages.find(page=>page.id===view);
  const context={
    forms:'Blank sheets are templates, not patient records. Use the preview controls to read, print or save a PDF.',
    reports:'Reports are limited by your account scope. A reopened report may use current data; check its provenance before sharing.',
    finance:'Review the date, scope and source transactions before relying on totals. A receipt checkbox is not independent evidence verification.',
    patients:'Open only records needed for your authorised work. Check the source and consent status; a missing value is not proof of a negative finding.',
    requests:'A request status does not verify clinical care, transport, payment or evidence. Use the authorised processes and never delay urgent care for a system step.',
    liaison:'Check assignments with the authorised hospital team. A system assignment or follow-up entry is not proof that a visit or treatment happened.',
    recon:'Verify supporting evidence and amounts through the authorised finance process. Clinical approval is not payment or reconciliation.',
    pharmacy:'Verify the original prescription, prescriber authority, available stock and actual supply with authorised professionals. System entries are not independent evidence.',
    tbcare:'Legacy schedules are not clinical advice. Verify the actual prescription and ask an authorised clinician; do not treat the calculated dates as dispensing instructions.',
    presence:'Location sharing is paused pending privacy review. A presence indicator may be stale and does not prove activity or location.',
    messages:'Check the intended recipients and avoid putting patient identifiers in general messages.',
    home:'Use the navigation pane or the All pages control to explore the pages available to this account.'
  };
  const tip=current && Object.hasOwn(context,view)?context[view]:context.home;
  return `<p>${esc(tip)}</p><ol>
    <li>Use the left pane to open a page available to your account. On a narrow screen, use <b>All</b> to open the navigation drawer.</li>
    <li>Choose <b>Auto ON</b> to fold the pane when you scroll, or <b>Auto OFF</b> to pin it open. The panel control can fold or expand it.</li>
    <li>Read both the live-update and shared-source labels. A live indicator is not proof that every change was saved. If work is unconfirmed, preserve this browser data and contact an authorised administrator.</li>
    <li>Review a document before printing or sharing. Reports and access depend on your role and scope.</li>
  </ol><p class="small muted">This guide does not grant access or replace training. Secure offline clinical storage and recovery are not established.</p>`;
}

/* A notice receipt is confirmed only by the host copy. When this build is online
   the receipt is marked pending until a refresh brings it back from the server, so
   the author's count never includes a receipt the server has not accepted. */
function hostedAnnouncements(){
  try { return Boolean(typeof SYNC !== 'undefined' && SYNC.available && SYNC.available()); } catch(_e) { return false; }
}

/* Signing out is one act, and it must never silently drop work. `settle`
   offers everything this page holds to the shared source first; the person is
   told the outcome, and a departure with unsaved work is recorded rather than
   left as an "unconfirmed" chip in the next session. */
async function settleThenLeave(opts={}){
  if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending())
    return {ok:false,reason:'form_open',message:'An open form has unsubmitted entries. Submit it or deliberately close it before signing out.'};
  if(typeof SYNC==='undefined' || typeof SYNC.settleBeforeLeaving!=='function') return {ok:!AUTH.online, settled:false, reason:'sync_unavailable', message:'The online save control is unavailable; stay signed in and retry.'};
  if(!SYNC.sessionToken) return {ok:!AUTH.online, settled:false, reason:'no_session', message:'The online session is no longer available to confirm a save.'};
  const token=SYNC.sessionToken, actor=AUTH.user && AUTH.user.id, context=SYNC.readContext();
  /* A prior logout may have committed before its answer was lost. Retry that
     release, rather than trying to write a second control on a revoked token. */
  if(SYNC._logoutReleasePending && SYNC._saveControl?.confirmed && SYNC.sameReadContext(SYNC._saveControl.context) && SYNC._saveControl.token===token && SYNC._saveControl.rev===SYNC.rev && SYNC.noOutstandingWork() && !SYNC.transitionWorkAtRisk())
    return {ok:true, auditConfirmed:true, releaseRetry:true};
  const r = await SYNC.settleBeforeLeaving(opts);
  if(!r.ok) return r;
  if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending())
    return {ok:false,reason:'form_open',message:'An open form has unsubmitted entries. Submit it or deliberately close it before signing out.'};
  if(!SYNC.sameReadContext(context) || SYNC.sessionToken!==token || !AUTH.user || AUTH.user.id!==actor)
    return {ok:false, pending:0, held:SYNC.heldOutbox(), reason:'session_changed', message:'The session changed before the save control was recorded.'};
  /* The host records an authenticated report, not proof of what may exist in
     some other tab. Do not remove the token until that control is acknowledged. */
  if(typeof SYNC.recordSessionSave!=='function')
    return {ok:false, pending:0, held:SYNC.heldOutbox(), reason:'audit_unavailable', message:'The session-save control is unavailable. Stay signed in and retry.'};
  const control=await SYNC.recordSessionSave(opts);
  if(!control.ok || !SYNC.sameReadContext(context) || SYNC.sessionToken!==token || !AUTH.user || AUTH.user.id!==actor){
    return {ok:false, pending:SYNC.patches().length, held:SYNC.heldOutbox(), reason:control.reason||'audit_unconfirmed',
      message:control.message||'The session-save control has not been confirmed. Stay signed in and retry.'};
  }
  if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending())
    return {ok:false,reason:'form_open',message:'An open form has unsubmitted entries. Submit it or deliberately close it before signing out.'};
  return Object.assign({}, r, {auditConfirmed:true});
}
/* Leaving. The server is told, the session is released, and the console
   returns to the public front page. Called only after the save in
   settleThenLeave() has either succeeded or been explicitly overridden. */
async function completeSignOut(){
  const hosted=Boolean(AUTH.online);
  if(typeof SYNC!=='undefined' && SYNC.sessionToken && !await SYNC.logout()){
    if(!SYNC.sessionToken)
      return toast('Session ended with work to check','The server released the session while new work was being entered. Keep this page open; save any open form as a draft, then sign out and sign in as the same account to check the work.','warn');
    return toast('Sign-out not confirmed','The server could not release this session. Stay connected and retry before signing in on another client.','warn');
  }
  /* Credentials are intentionally excluded from the unsubmitted-work guard.
     After an acknowledged release, remove their dialogs too; never leave a
     password-bearing sheet on top of the public signed-out screen. */
  if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending())
    return toast('Session ended with an open form','Keep the page open and save or deliberately close the form before continuing.','warn');
  SESSION.stop();
  closeAllModals(true);
  AUTH.logout({persist:!hosted});
  if(DEVELOPMENT_WORKSPACE) try{sessionStorage.removeItem('carelink.development.user');}catch(_e){}
  APPX.aiOpen=false; APPX.showUserMenu=false; APPX.navOpen=false;
  const dock=document.querySelector('.ai-dock'); if(dock) dock.remove();
  /* Return to the public front page, never straight into another sign-in panel. */
  NAVH.reset(); APPX.screen='landing'; APPX.view='home'; APPX.params={};
  try{ history.replaceState(null,'','#/'); }catch(e){}
  render();
}

function unsavedSignOutPanel(r){
  const pending=Number(r.pending)||0, held=Number(r.held)||0;
  const summary=r.reason==='external_action_unconfirmed'?'An action or recovery check needs attention.':`${pending} change${pending===1?' is':'s are'} not yet confirmed${held?`, ${held} held in this browser`:''}.`;
  openModal({title:'Work is not yet confirmed',
    body:`<div class="alert crit">${ic('alert',16)}<div><b>${esc(summary)}</b>
      <span class="small">${esc(r.message||'')} Some changes may already be on the shared source. Sign-out is paused until both the work and the session-save control are confirmed.</span></div></div>
      <p class="small muted" style="margin:10px 0 0">Choose <b>Save and sign out</b> to retry, or stay signed in while you check the affected records. Keep this page open; browser storage is not a guaranteed copy.</p>`,
    footer:`<button class="btn btn-ghost" data-act="logout-stay">Stay signed in</button>
      <button class="btn btn-primary" data-act="logout-save-retry">Save and sign out</button>`});
}

const ACTIONS = {
  'workspace-tips':()=>{
    if(!AUTH.user)return;
    openModal({title:'Workspace guide',sub:'Practical navigation and safe-use tips',body:workspaceGuide(AUTH.user,APPX.view),
      footer:'<button class="btn btn-ghost" data-act="close-modal">Close</button>'});
  },
  // Several existing modal footers target a form outside the footer. Route
  // their button through the same validation and submit event as pressing
  // Enter inside the form, rather than leaving the visible button inert.
  'submit':(d)=>{
    const name=String(d?.form||'');
    if(!/^[a-z0-9-]+$/.test(name) || !Object.hasOwn(FORMS,name))return;
    const f=document.querySelector(`form[data-form="${name}"]`);
    if(!f)return toast('Form unavailable','Reopen the form and try again.','warn');
    if(typeof f.requestSubmit==='function'){f.requestSubmit();return;}
    if(typeof f.reportValidity==='function' && !f.reportValidity())return;
    if(typeof f.reportValidity!=='function' && typeof f.checkValidity==='function' && !f.checkValidity())return;
    if(typeof f.reportValidity!=='function' && typeof f.checkValidity!=='function')return toast('Cannot submit','This browser cannot validate the form.','warn');
    onSubmit({target:f,preventDefault(){}});
  },
  'demo-role-picker':()=>{
    if(!DEMO_PREVIEW.active) return;
    const users=(DB.db.users||[]).filter(u=>u.demo===true&&u.status==='active').sort((a,b)=>String(roleObj(a.roleId)?.name||a.roleId).localeCompare(String(roleObj(b.roleId)?.name||b.roleId))||String(a.name).localeCompare(String(b.name)));
    openModal({title:'Explore synthetic role consoles',sub:SYNTHETIC_DRAFT?'Switches the fictional role in this tab. No passwords or real accounts are used.':'Switches only the local demonstration viewpoint. Every account is synthetic; every action remains read-only.',wide:true,
      body:table([{label:'Office role',render:u=>`<b>${esc(roleObj(u.roleId)?.consoleTitle||roleObj(u.roleId)?.name||u.roleId)}</b><span class="sm">${esc(u.jobTitle||'')}</span>`},
        {label:'Current holder (synthetic)',render:u=>esc(u.name)},
        {label:'Scope',render:u=>`${esc(u.countyId?countyName(u.countyId):'Head Office')}${u.areaIds?.length?` · ${esc(u.areaIds.map(areaName).join(', '))}`:''}`},
        {label:'',cls:'act',render:u=>`<button class="btn btn-xs ${u.id===AUTH.user.id?'btn-primary':'btn-ghost'}" data-act="demo-role-switch" data-id="${esc(u.id)}">${u.id===AUTH.user.id?'Current role':'Explore'}</button>`}
      ],users),footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>`});
  },
  'demo-role-switch':(d)=>{ if(!DEMO_PREVIEW.switchRole(d.id)) toast('Role unavailable','Choose an active synthetic role from this preview.','warn'); else toast('Demo role switched',SYNTHETIC_DRAFT?'Fictional role only; changes stay in this tab.':'This remains an unauthenticated, read-only synthetic view.','info'); },
  'demo-preview-enter':()=>toast('Setup required','A Chief System Administrator must commission CareLink before role accounts are issued.','info'),
  'demo-preview-exit':()=>{ if(SYNTHETIC_DRAFT) location.reload(); else DEMO_PREVIEW.exit(); },
  'demo-draft-reset':()=>{ if(SYNTHETIC_DRAFT) (window.confirm('Reset this fictional draft? All exercise changes in this tab will be lost.') && location.reload()); },
  'page':(d)=>{ if(d.skip) return; go('patients',{...APPX.params,page:d.page}); },
  'save-draft':(d)=>{ const fid=d.draftid||d.form; const f=activeDraftForm(fid); if(!f) return;
    if(saveDraft(fid,f)){ if(typeof AUTOSAVE!=='undefined') AUTOSAVE.onSaved(f); toast('Draft saved','An unencrypted device copy was read back. Storage is not guaranteed; passwords, files and drawn marks are excluded.','ok'); }
    else toast('Draft not retained','Some entries cannot be restored, an existing draft changed, or device storage could not be confirmed. Keep the form open.','warn'); },
  'draft-save-close':(d)=>{
    const fid=d.draftid||d.form;
    const f=activeDraftForm(fid);
    if(!fid || !f || !saveDraft(fid,f)) return toast('Draft not retained','Some entries cannot be restored, an existing draft changed, or device storage could not be confirmed. Keep the form open.','warn');
    closeModal(true);
    toast('Draft saved','An unencrypted device copy was read back. Storage is not guaranteed; passwords, files and drawn marks are excluded.','ok');
  },
  'discard-draft':(d)=>{
    const fid=d.draftid||d.form;
    if(!clearDraft(fid)) return toast('Draft not discarded','The device copy could not be removed and verified. Keep the form open and retry.','warn');
    closeModal(true); toast('Draft discarded','The checked device copy was removed; storage failures and other copies are not ruled out.','warn');
  },
  'set-landing-theme':async(d)=>{
    try{ await ENTRY_THEME.apply(d.id); closeModal(true); render(); toast('Entry theme applied','Landing and sign-in now use the shared, audited setting.','ok'); }
    catch(error){ toast('Theme not changed',error.message,'err'); }
  },
  'preview-theme':(d)=>{
    if(!AUTH.user || AUTH.user.roleId!=='chief') return toast('Chief access required','Only the Chief may preview or apply the public entry identity.','err');
    const t=ENTRY_THEMES.find(x=>x.id===d.id)||ENTRY_THEMES[0], page=d.page==='signin'?'signin':'landing';
    let html=''; ENTRY_THEME.previewId=t.id;
    try{html=page==='signin'?renderLogin6():renderLanding6();}finally{ENTRY_THEME.previewId=null;}
    ENTRY_THEME.previewed.add(t.id);
    const measured=ENTRY_THEME.measurements(t.id), passed=measured.every(m=>m.ratio>=4.5);
    closeModal(true);
    openModal({title:'Official entry preview',sub:t.name+' · nothing saved · '+page,wide:true,
      body:`<div class="seg" aria-label="Preview page"><button data-act="preview-theme" data-id="${t.id}" data-page="landing" class="${page==='landing'?'on':''}">Landing</button><button data-act="preview-theme" data-id="${t.id}" data-page="signin" class="${page==='signin'?'on':''}">Sign-in</button></div>
        <div class="theme-preview-wrap"><div class="theme-preview-inner" inert>${html}</div></div>
        <ul class="entry-contrast-evidence">${measured.map(m=>`<li>${esc(m.label)}: <b>${m.ratio.toFixed(2)}:1</b> ${m.ratio>=4.5?'PASS':'FAIL'}</li>`).join('')}</ul>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="set-landing-theme" data-id="${t.id}" ${passed?'':'disabled'}>Apply to landing &amp; sign-in</button>`});
  },
  'goto-public':()=>{ APPX.screen='public'; APPX.params={}; refreshPublicFeed(); render(); window.scrollTo({top:0}); },
  'my-profile':()=>{
    const u=AUTH.user;
    openModal({title:'My profile', sub:'Your own record. Changes are audited and cannot alter your role or permissions.', wide:true, body:`
      <form data-form="profile" id="profileForm">
        <div class="row" style="gap:16px;align-items:flex-start;margin-bottom:14px">
          ${avatarFor(u.name, roleObj(u.roleId)?.accent, u.photo)}
          <div class="grow">
            ${field('Profile photograph','photo','file',{accept:'image/png,image/jpeg',hint:'JPEG or PNG, up to 120 KB. No other file type is accepted.'})}
            ${u.photo?`<label class="small"><input type="checkbox" name="removePhoto"> Remove the current photograph</label>`:''}
            <div class="xs muted" style="margin-top:4px">A photograph is optional. It is visible only to signed-in colleagues.</div>
          </div>
        </div>
        <div class="grid g2">
          ${field('Full name','name','text',{required:true,value:u.name})}
          ${field('Preferred display name','displayName','text',{value:u.displayName||''})}
          ${field('Job title','jobTitle','text',{value:u.jobTitle||''})}
          ${field('Professional designation','designation','text',{value:u.designation||'',hint:'For clinical staff, as registered'})}
          ${field('Work telephone','phone','text',{value:u.phone||''})}
          ${field('Work email','email','email',{value:u.email||''})}
        </div>
        <div class="divider"></div>
        <div class="grid g3">
          <div><div class="label">Department</div><div class="small">${esc(deptName(u.departmentId))}</div></div>
          <div><div class="label">County office</div><div class="small">${esc(countyName(u.countyId))}</div></div>
          <div><div class="label">Ministry areas</div><div class="small">${esc((u.areaIds||[]).map(areaName).join(', ')||'None assigned')}</div></div>
        </div>
        <div class="alert info" style="margin-top:14px">${ic('info',16)}<div><span class="small">Role, department and ministry areas are changed by the Chief Programme Administrator through the registry. They are shown here for confirmation and cannot be edited from this form.</span></div></div>
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="submit-profile">Save profile</button>`});
  },
  'submit-profile':()=>{
    const f=$('#profileForm'); if(!f) return;
    const d=new FormData(f); const u=AUTH.user;
    const file=d.get('photo');
    const finish=(photo)=>{
      u.name=String(d.get('name')||u.name).slice(0,80);
      u.displayName=String(d.get('displayName')||'').slice(0,60);
      u.jobTitle=String(d.get('jobTitle')||'').slice(0,80);
      u.designation=String(d.get('designation')||'').slice(0,80);
      u.phone=String(d.get('phone')||'').slice(0,30);
      u.email=String(d.get('email')||'').slice(0,80);
      if(d.get('removePhoto')==='on') u.photo=null;
      else if(photo) u.photo=photo;
      AUDIT.append({actor:u.id,action:'profile.updated',entity:'user',entityId:u.id,
        detail:'Own profile fields updated'+(photo?' including photograph':'')});
      DB.save(); closeModal(true); toast('Profile saved','','ok'); render();
    };
    if(file && file.size>0){
      if(!/^image\/(png|jpeg)$/.test(file.type)) return toast('Not accepted','Only a PNG or JPEG image is accepted.','err');
      if(file.size>120*1024) return toast('Too large','Keep the photograph under 120 KB. A phone portrait usually needs reducing.','err');
      const fr=new FileReader();
      fr.onload=()=>{
        const data=String(fr.result||'');
        /* Trust the bytes, not the extension: only real PNG/JPEG are stored. */
        if(!/^data:image\/(png|jpeg);base64,/.test(data)) return toast('Not accepted','The file is not a readable image.','err');
        finish(data);
      };
      fr.onerror=()=>toast('Could not read the file','Choose another photograph.','err');
      fr.readAsDataURL(file);
      return;
    }
    finish(null);
  },
  'new-enquiry':()=>{
    openModal({title:'Log a public enquiry', narrow:true, body:`<form data-form="enquiry" id="enqForm">
      ${field('From','from','text',{required:true,hint:'Name and organisation, or "Anonymous"'})}
      ${field('Channel','channel','select',{options:[{v:'phone',l:'Telephone'},{v:'email',l:'Email'},{v:'walk_in',l:'Walk-in'},{v:'social',l:'Social media'},{v:'letter',l:'Letter'}]})}
      ${field('Subject','subject','text',{required:true})}
      ${field('What was asked','detail','textarea',{required:true})}
    </form>`, footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-enquiry">Log it</button>`});
  },
  'submit-enquiry':()=>{
    const d=new FormData($('#enqForm'));
    DB.db.enquiries=DB.db.enquiries||[];
    DB.db.enquiries.unshift({id:uid('enq'), from:d.get('from'), channel:d.get('channel'), subject:d.get('subject'),
      detail:d.get('detail'), at:new Date().toISOString(), status:'open', loggedBy:AUTH.user.id, demo:false});
    AUDIT.append({actor:AUTH.user.id,action:'enquiry.logged',entity:'enquiry',entityId:'new',detail:String(d.get('subject')).slice(0,80)});
    DB.save(); closeModal(true); toast('Enquiry logged','It is now tracked to a reply.','ok'); render();
  },
  'answer-enquiry':(d)=>{
    const e=(DB.db.enquiries||[]).find(x=>x.id===d.id); if(!e) return;
    openModal({title:'Answer enquiry', sub:e.subject, narrow:true, body:`
      <p class="small muted" style="margin-bottom:10px">${esc(e.detail||'')}</p>
      <form data-form="enquiry-answer" id="enqA"><input type="hidden" name="id" value="${e.id}">
        ${field('What was said, in summary','answer','textarea',{required:true,hint:'The full reply is sent outside the system; this is the record of it.'})}
        ${field('Was information requested from another department?','referral','select',{options:[{v:'',l:'No'},{v:'data',l:'Data department - verified statistics'},{v:'media',l:'Media department - approved material'},{v:'finance',l:'Finance - approved figures'}]})}
      </form>`, footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-enquiry-answer">Record the reply</button>`});
  },
  'submit-enquiry-answer':()=>{
    const d=new FormData($('#enqA')); const e=(DB.db.enquiries||[]).find(x=>x.id===d.get('id')); if(!e) return;
    e.status='answered'; e.answer=d.get('answer'); e.answeredBy=AUTH.user.id; e.answeredAt=new Date().toISOString();
    e.referral=d.get('referral')||null;
    AUDIT.append({actor:AUTH.user.id,action:'enquiry.answered',entity:'enquiry',entityId:e.id,detail:(e.referral?'Information requested from '+e.referral:'Answered directly')});
    DB.save(); closeModal(true); toast('Reply recorded','','ok'); render();
  },
  'open-thread':(d)=>{ go('messages',{thread:d.thread, mode:d.mode||'all', focusChat:'1'}); },
  'compose-message':(d)=>{
    if(!RBAC.can(AUTH.user,'message.use').ok) return toast('Not available','Your role may not send messages.','err');
    if(d && d.to){
      const dmThread = 'dm:'+[AUTH.user.id, d.to].sort().join(':');
      go('messages', {thread:dmThread, to:d.to, focusChat:'1'});
      setTimeout(()=>{ const el=document.querySelector('#msgComposeInput'); if(el) el.focus(); }, 30);
      return;
    }
    const people = DB.db.users.filter(u=>MESSAGING.inReach(AUTH.user,u));
    const globals = [{v:'global:all', l:'Global Foundation Broadcast (All Staff)'}].concat(COUNTIES.map(c=>({v:'global:'+c.id, l:`County Broadcast: ${c.name}`})));
    const areas = COUNTIES.flatMap(c=>c.areas.map(a=>({v:'area:'+a.id, l:`Ministry Area Chat: ${a.name} (${c.name})`})));
    const depts = DEPARTMENTS.map(x=>({v:'dept:'+x.id, l:'Department Chat: '+x.name}));
    openModal({title:'New Coordination Message', narrow:true, sub:'Global Messaging, Ministry Area / Department Chat, or Direct Colleague Chat. Patient identifiers are refused.', body:`
      <form data-form="message-new" id="msgNew">
        ${field('Channel or Recipient','to','select',{required:true,value:d.to||'',options:globals.concat(areas).concat(depts).concat(people.map(u=>({v:u.id,l:u.name.replace(/^Demo - /,'')+' · '+(roleObj(u.roleId)?.name||'')})))})}
        ${field('Message','text','textarea',{required:true,hint:'Do not include a patient name, CCC number or clinical detail. Use the patient record for clinical notes.'})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-ghost" data-act="save-compose-draft">Save Draft</button>
        <button class="btn btn-primary" data-act="submit-message">Send Message</button>`});
  },
  'save-compose-draft':()=>{
    const f=$('#msgNew'); if(!f) return;
    const d=new FormData(f);
    const to=String(d.get('to')||'global:all');
    const text=String(d.get('text')||'').trim();
    if(!text) return toast('Message text required','','warn');
    const thread = (to.startsWith('dept:')||to.startsWith('area:')||to.startsWith('global:')) ? to : 'dm:'+[AUTH.user.id,to].sort().join(':');
    DB.db.workspaceDrafts = DB.db.workspaceDrafts || [];
    DB.db.workspaceDrafts.unshift({
      id:uid('wdr'), kind:'message', title:`Draft Message — ${to}`, ownerId:AUTH.user.id,
      countyId:AUTH.user.countyId||'kisumu', dept:AUTH.user.departmentId||'ministry',
      targetView:'messages', targetParams:{thread, draftText:text, focusChat:'1'},
      summary:text.slice(0,140), payload:{thread, text}, updatedAt:todayISO(), status:'draft'
    });
    DB.save(); closeModal(true); toast('Draft entered on this device','Server acceptance is not confirmed; offline storage is not a secure vault.','warn'); render();
  },
  'submit-message':()=>{
    const f=$('#msgNew'); if(!f) return;
    const d=new FormData(f);
    const to=d.get('to')||'';
    const text=String(d.get('text')||'').trim();
    if(!text) return toast('Nothing to send','','err');
    const thread = (to.startsWith('dept:')||to.startsWith('area:')||to.startsWith('global:'))? to : 'dm:'+[AUTH.user.id,to].sort().join(':');
    const r=MESSAGING.send(AUTH.user, {thread, text});
    if(r.error) return toast('Not sent', r.error, 'err');
    clearDraft('message-new');
    closeModal(true); toast('Message sent','Delivered to the authorised channel / recipient.','ok'); go('messages',{thread});
  },
  'new-publication':()=>{
    openModal({title:'New media item', sub:'It starts as a draft. Nothing is public until an authorised person publishes it.', body:`
      <form data-form="publication" id="pubForm">
        ${field('Title','title','text',{required:true})}
        <div class="grid g2">
          ${field('Category','category','select',{options:PUBLICATION_CATEGORIES.map(c=>({v:c.id,l:c.label}))})}
          ${field('Format','format','select',{options:[{v:'article',l:'Written article'},{v:'video',l:'Video feature'},{v:'audio',l:'Audio'},{v:'podcast',l:'Podcast episode'},{v:'photo',l:'Photo essay'}]})}
          ${field('Duration (optional)','duration','text',{hint:'As it will be shown to the public, e.g. 4 min 12 s'})}
          ${field('Publication date, if scheduled','scheduledAt','date',{})}
        </div>
        ${field('Summary','summary','textarea',{required:true,hint:'Two or three sentences. This is what the public portal shows.'})}
        ${field('Body','body','textarea',{hint:'The full text. Leave empty for media that is produced elsewhere.'})}
        ${field('Linked patient (only with recorded storytelling consent)','patientId','select',{options:[{v:'',l:'No patient is identified'}].concat((DB.db.patients||[]).filter(p=>GOV.consentFor(p,'storytelling').ok && donorMayNamePatient(AUTH.user,p)).map(p=>({v:p.id,l:p.code+' - '+p.name}))),hint:'Only patients whose storytelling consent is granted appear in this list.'})}
        <label class="switch" style="margin-top:8px"><input type="checkbox" name="public" checked><span class="track"></span> Eligible for the public portal once published</label>
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="submit-publication">Save draft</button>`});
  },
  'submit-publication':()=>{
    const d=new FormData($('#pubForm'));
    const pt = d.get('patientId')? DB.db.patients.find(p=>p.id===d.get('patientId')) : null;
    if(pt && !GOV.consentFor(pt,'storytelling').ok) return toast('Not permitted','Storytelling consent is not in force for that patient.','err');
    const it={ id:uid('pub'), title:String(d.get('title')||'').trim(), category:d.get('category'), format:d.get('format'),
      duration:d.get('duration')||'', scheduledAt:d.get('scheduledAt')||null, summary:d.get('summary'), body:d.get('body')||'',
      patientId:pt?pt.id:null, public:d.get('public')==='on', status:'draft', createdBy:AUTH.user.id,
      createdAt:new Date().toISOString(), updatedAt:new Date().toISOString(), versions:[], demo:false };
    if(!it.title) return toast('Title required','','err');
    DB.db.publications = DB.db.publications||[];
    DB.db.publications.unshift(it);
    AUDIT.append({actor:AUTH.user.id,action:'publication.created',entity:'publication',entityId:it.id,detail:it.title});
    DB.save(); closeModal(true); toast('Draft created','Submit it for review when it is ready.','ok'); render();
  },
  'publication-open':(d)=>{
    const it=(DB.db.publications||[]).find(x=>x.id===d.id); if(!it) return;
    const canPublish=RBAC.has(AUTH.user,'media.publish');
    const next = { draft:['review','Submit for review'], review:['approved','Approve'], approved:['published','Publish now'],
      scheduled:['published','Publish now'], published:['unpublished','Unpublish'], unpublished:['review','Return to review'], archived:[] }[it.status]||[];
    openModal({title:it.title, sub:`${titleCase(it.category)} · ${titleCase(it.status)} · created ${fmtDate(it.createdAt)} by ${esc(userName(it.createdBy))}`, wide:true, body:`
      <div class="row" style="gap:8px;margin-bottom:12px">${pubBadge(it.status)}${it.public?badge('Eligible for public portal','b-ok','nodot'):badge('Withheld from public portal','b-neutral','nodot')}
        ${it.patientId?badge('Linked patient','b-warn','nodot'):''}</div>
      <p style="font-size:14px;color:var(--ink-2)">${esc(it.summary)}</p>
      ${it.body?`<div class="divider"></div><div class="portal-reader">${esc(it.body).split('\n').filter(Boolean).map(p=>`<p>${p}</p>`).join('')}</div>`:''}
      <div class="divider"></div>
      <div class="label">History</div>
      <div class="col" style="gap:4px">
        <div class="xs muted">${fmtDateTime(it.createdAt)} · created · ${esc(userName(it.createdBy))}</div>
        ${(it.versions||[]).map(v=>`<div class="xs muted">${fmtDateTime(v.at)} · ${esc(v.action)} · ${esc(userName(v.by))}${v.note?' · '+esc(v.note):''}</div>`).join('')}
      </div>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>
        ${canPublish&&it.status!=='published'?`<button class="btn btn-ghost" data-act="publication-withdraw" data-id="${it.id}">Withdraw</button>`:''}
        ${next.length?`<button class="btn btn-primary" data-act="publication-advance" data-id="${it.id}" data-to="${next[0]}">${esc(next[1])}</button>`:''}`});
  },
  'publication-advance':(d)=>{
    const it=(DB.db.publications||[]).find(x=>x.id===d.id); if(!it) return;
    const to=d.to;
    if(['approved','published','unpublished','archived'].includes(to) && !RBAC.has(AUTH.user,'media.publish'))
      return toast('Not permitted','Only a holder of the publication authority may approve or publish.','err');
    if(to==='published'){
      if(it.patientId){
        const p=DB.db.patients.find(x=>x.id===it.patientId);
        const g=p?GOV.consentFor(p,'storytelling'):{ok:false,reason:'The linked patient no longer exists'};
        if(!g.ok) return toast('Publication blocked', g.reason, 'err');
      }
      if(it.category==='story' && !it.patientId)
        return toast('Story not cleared','A story about a patient must be linked to the patient and to a recorded storytelling consent.','err');
      it.publishedAt = it.scheduledAt && new Date(it.scheduledAt) > new Date() ? it.scheduledAt : new Date().toISOString();
    }
    it.status=to; it.updatedAt=new Date().toISOString();
    it.versions=[...(it.versions||[]), {at:new Date().toISOString(), by:AUTH.user.id, action:to}];
    AUDIT.append({actor:AUTH.user.id,action:'publication.'+to,entity:'publication',entityId:it.id,detail:it.title});
    DB.save(); closeModal(true); toast('Item '+to, to==='published'?'It is now visible on the public portal.':'','ok'); render();
  },
  'publication-withdraw':(d)=>{
    const it=(DB.db.publications||[]).find(x=>x.id===d.id); if(!it) return;
    it.status='unpublished'; it.public=false; it.withdrawn=true; it.withdrawnAt=new Date().toISOString(); it.withdrawnBy=AUTH.user.id;
    it.versions=[...(it.versions||[]), {at:new Date().toISOString(), by:AUTH.user.id, action:'withdrawn'}];
    AUDIT.append({actor:AUTH.user.id,action:'publication.withdrawn',entity:'publication',entityId:it.id,detail:it.title});
    DB.save(); closeModal(true); toast('Withdrawn','It has been removed from the public portal and the register still holds it.','warn'); render();
  },
  'portal-cat':(d)=>{ APPX.screen='public'; APPX.params={...(APPX.params||{}), cat:d.cat||''}; render(); },
  'portal-mode':(d)=>{ APPX.screen='public'; APPX.params={...(APPX.params||{}), mode:d.mode==='partner'?'partner':'public'}; render(); },
  'goto-console-partner':()=>{
    if(!AUTH.user){ APPX.screen='login'; render(); return; }
    APPX.screen='app';
    if(RBAC.has(AUTH.user,'gov.oversight')) go('govdashboard');
    else if(RBAC.has(AUTH.user,'ccc.desk')) go('cccdesk');
    else if(RBAC.has(AUTH.user,'intl.medical')) go('intlmedical');
    else go('home');
  },
  'portal-open':(d)=>{
    /* Two kinds of item reach the public portal: the Foundation's own published
       programme content, and an item an authorised person approved for release
       from the publication register. Both open the same way. */
    const org=(typeof PORTAL_CONTENT!=='undefined')? (PORTAL_CONTENT.news||[]).find(x=>x.id===d.id) : null;
    const it=org || (DB.db.publications||[]).find(x=>x.id===d.id && x.status==='published' && x.public!==false);
    if(!it) return toast('Not available','This item is not published.','err');
    const photo = it.photoKey && typeof carelinkPhoto==='function' ? carelinkPhoto(it.photoKey) : '';
    const C = (typeof PORTAL_CONTENT!=='undefined')? PORTAL_CONTENT : {contact:{}};
    openModal({title:it.title, sub:`${esc(it.tag|| (PUBLICATION_CATEGORIES.find(c=>c.id===it.category)||{}).label || it.category)} · ${fmtDate(it.publishedAt||it.date)}`, wide:true, body:`
      ${photo?`<div class="portal-reader-art"><img src="${photo}" alt="${esc(it.title)}"></div>`:''}
      <div class="portal-reader">${it.body? esc(it.body).split('\n').filter(Boolean).map(p=>`<p>${p}</p>`).join('') : `<p class="muted">${esc(it.summary||'')}</p>`}</div>
      ${it.category==='video'||it.category==='audio'?`<div class="alert info" style="margin-top:10px">${ic('info',16)}<div><span class="small">This demonstration does not host media files. In production the approved file or feed address is attached to the item by the Media department.</span></div></div>`:''}
      ${org?`<div class="portal-reader-src">${ic('link',14)}<span class="small">Published by ${esc(C.org?C.org.name:'LOMAMO Foundation Kenya')} · <a href="${esc(C.contact?C.contact.updates:'https://lovemattersmost.org/updates/')}" target="_blank" rel="noopener noreferrer">lovemattersmost.org/updates</a></span></div>`:''}`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>${org?`<a class="btn btn-primary" href="${esc(C.contact?C.contact.website:'https://lovemattersmost.org/')}" target="_blank" rel="noopener noreferrer">Visit our website</a>`:''}`});
  },
  'goto-login':()=>{ if(AUTH.user){ APPX.screen='app'; render(); } else { APPX.screen='login'; APPX.dirty=false; render(); } window.scrollTo({top:0}); },
  'goto-landing':()=>{ APPX.screen='landing'; render(); window.scrollTo({top:0}); },
  'open-sync':()=>openSyncModal(),
  'set-setting':(d)=>{ SETTINGS.set(d.path, d.value); },
  'set-pref':(d)=>{ SETTINGS.pref(d.key, d.value); },
  'care-log':(d)=>openCareLog(d.id),
  'care-incident':(d)=>openCareIncident(d.id),
  'care-incident-close':(d)=>openCareIncidentClose(d.id),
  'condition-record':(d)=>openConditionRecord(d.id),
  'condition-confirm':(d)=>{ const r=COND.confirm(AUTH.user,d.id); toast(r.ok?'Diagnosis confirmed':'Cannot confirm', r.ok?'The confirmation is recorded against your name.':r.msg, r.ok?'ok':'err'); render(); },
  'delegation-issue':()=>{
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return toast('Finish the open form','Submit it or deliberately close it before changing pages.','warn');
    if(closeAllModals()===false) return;
    go('handover');
  },
  'delegation-new':()=>{
    if(!RBAC.can(AUTH.user,'handover.use').ok) return toast('Not permitted','Your role may not arrange a handover.','err');
    const people=(DB.db.users||[]).filter(u=>u && u.status==='active');
    const areas=[...new Set((DB.db.patients||[]).map(p=>p.areaId).filter(Boolean))].sort();
    openModal({title:'New delegation',wide:true,
      sub:'A dated, bounded handover: named duties, named areas, a named supervisor, then the reliever accepts.',
      body:`<form id="delegationForm">
        ${field('Person going on leave','absentUsername','select',{required:true,options:people.map(u=>({v:u.username,l:`${u.name} · ${u.username}`}))})}
        ${field('Reliever','relieverUsername','select',{required:true,options:people.map(u=>({v:u.username,l:`${u.name} · ${u.username}`}))})}
        ${field('Supervisor who must approve','supervisorUsername','select',{required:true,options:people.map(u=>({v:u.username,l:`${u.name} · ${u.username}`}))})}
        <div class="grid g2">${field('First day','from','date',{required:true})}${field('Last day','to','date',{required:true})}</div>
        <div class="field"><label>Duties handed over</label>
          <div style="max-height:190px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px">
            ${Object.entries(DELEGATION.DUTIES).map(([k,l])=>`<label class="row" style="gap:9px;padding:5px 4px"><input type="checkbox" name="duties" value="${esc(k)}"><span class="small"><b>${esc(l)}</b><div class="xs muted">${esc(k)}</div></span></label>`).join('')}
          </div></div>
        <div class="field"><label>Ministry areas handed over</label>
          <div style="max-height:190px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px">
            ${areas.map(a=>`<label class="row" style="gap:9px;padding:5px 4px"><input type="checkbox" name="areas" value="${esc(a)}"><span class="small">${esc(areaName(a))}</span></label>`).join('')}
          </div></div>
        ${field('Note','note','text',{placeholder:'For example: annual leave, 12 to 22 December'})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="delegation-create">Record delegation for approval</button>`});
  },
  'delegation-create':()=>{
    const f=document.querySelector('#delegationForm'); if(!f) return;
    const d=new FormData(f);
    const res=DELEGATION.create(DB.db, AUTH.user, {
      absentUsername:d.get('absentUsername'), relieverUsername:d.get('relieverUsername'),
      supervisorUsername:d.get('supervisorUsername'), from:d.get('from'), to:d.get('to'),
      duties:d.getAll('duties'), areas:d.getAll('areas'), note:d.get('note'),
    });
    if(!res.ok) return toast('Delegation not recorded', res.msg, 'err');
    AUDIT.append({actor:AUTH.user.id, action:'delegation.created', entity:'delegation', entityId:res.rec.id,
      detail:`${res.rec.absentUsername} → ${res.rec.relieverUsername}, ${res.rec.from} to ${res.rec.to}`});
    DB.save(); closeModal(true); render();
    toast('Delegation recorded','It grants nothing until the supervisor approves it and the reliever accepts it.','warn');
  },
  'delegation-approve':(d)=>{
    const res=DELEGATION.approve(DB.db, AUTH.user, d && d.id);
    if(!res.ok) return toast('Not approved', res.msg, 'err');
    AUDIT.append({actor:AUTH.user.id, action:'delegation.approved', entity:'delegation', entityId:res.rec.id,
      detail:`${res.rec.absentUsername} → ${res.rec.relieverUsername}, approved ${res.rec.approval.at.slice(0,10)}`});
    DB.save(); render(); toast('Handover approved',`Dated approval recorded. The reliever must accept the duties before any access begins.`,'ok');
  },
  'delegation-accept':(d)=>{
    const res=DELEGATION.accept(DB.db, AUTH.user, d && d.id);
    if(!res.ok) return toast('Not accepted', res.msg, 'err');
    AUDIT.append({actor:AUTH.user.id, action:'delegation.accepted', entity:'delegation', entityId:res.rec.id,
      detail:`Reliever accepted duties until ${res.rec.to}`});
    DB.save(); render(); toast('Duties accepted',`The handover is active for its dates only, and can be revoked at any time.`,'ok');
  },
  /* Printing a handover is producing an authority document under the reader's
     own name, so a refusal is reported rather than swallowed: the person needs
     to know why they cannot print it before they go looking for a reason. */
  'delegation-print':(d)=>{
    const doc=DELEGATION.printable(DB.db, AUTH.user, d && d.id, {});
    if(!doc.ok) return toast('Not printed', doc.reason, 'err');
    const w=window.open('','_blank');
    if(!w) return toast('Not printed','Your browser blocked the print window. Allow pop-ups for CareLink and try again.','err');
    w.document.write(doc.html); w.document.close();
    if(doc.warn) toast('Printed with a warning', doc.warn, 'warn');
    AUDIT.append({actor:AUTH.user.id, action:'delegation.printed', entity:'delegation', entityId:(d&&d.id)||'',
      detail:`Printed handover ${doc.state||''} at ${new Date().toISOString().slice(0,16)}`});
    DB.save();
  },
  'delegation-revoke':(d)=>{
    const rec=(DB.db.delegations||[]).find(x=>x && x.id===(d&&d.id));
    if(!rec) return toast('Delegation unavailable','That record was not found.','err');
    if(!rec.createdAt || !Array.isArray(rec.history)) return toast('Not revoked','This retained entry is not a dated delegation and grants nothing.','warn');
    openModal({title:'Revoke this handover',sub:`${rec.absentUsername} → ${rec.relieverUsername}`,
      body:`<form id="delegationRevokeForm">${field('Reason','reason','textarea',{required:true,placeholder:'Why the handover is ending early'})}</form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="delegation-revoke-confirm" data-id="${esc(rec.id)}">Revoke now</button>`});
  },
  'delegation-revoke-confirm':(d)=>{
    const f=document.querySelector('#delegationRevokeForm');
    const reason=f?String(new FormData(f).get('reason')||''):'';
    const res=DELEGATION.revoke(DB.db, AUTH.user, d && d.id, {reason});
    if(!res.ok) return toast('Not revoked', res.msg, 'err');
    AUDIT.append({actor:AUTH.user.id, action:'delegation.revoked', entity:'delegation', entityId:res.rec.id,
      detail:`Revoked ${res.rec.revokedAt.slice(0,10)}: ${res.rec.revocation.reason.slice(0,120)}`});
    DB.save(); closeModal(true); render(); toast('Handover revoked','It takes effect immediately; nothing waits for the end date.','warn');
  },
  /* This key used to be declared a second time here, as a containment that
     answered every click with "Revocation unavailable". A later change added the
     real handler above without removing this one, and an object literal keeps
     the LAST duplicate key - so the containment silently shadowed the feature
     and the Revoke button on the handover screen could never do anything.
     Measured, not read: `ACTIONS['delegation-revoke'].toString()` returned the
     toast, not the handler. The containment has no remaining job - the real
     handler calls DELEGATION.revoke, which refuses a retained legacy row, a
     missing reason and an unauthorised actor by name (leave-delegation.js
     checks each), and legacy issue/revoke paths still grant nothing
     (handover-containment.js). */
  'pdca-complete':(d)=>openPdcaComplete(d.id, d.day),
  'pdca-extension':(d)=>openPdcaExtension(d.id),
  'ai-probe':()=>probeAI(),
  'sync-merge':()=>{ closeModal(); go('mergejournal'); },
  'sync-retry':async()=>{ closeModal(); if(SYNC.sessionToken) await SYNC.retryNow(); else await SYNC.start(); },
  /* The remedy for unconfirmed work is to save it, not to wait or to find
     somebody. Offered from the sync panel whenever the page holds changes. */
  'sync-save-now':async()=>{ closeModal(); try{
      if(typeof SYNC!=='undefined') await SYNC.retryNow();
    }catch(e){} },
  /* Check each receipt and only retry when the host can establish that doing
     so is safe. A browser-only audit row is not a server control. */
  'sync-resend-held':async()=>{
    if(typeof SYNC==='undefined' || typeof SYNC.resendHeldWork!=='function') return;
    const context=SYNC.readContext(),btn=$('[data-act="sync-resend-held"]');
    const sheet=btn && btn.closest ? btn.closest('.modal-back') : null;
    const surfaces=modalStack.slice();
    if(btn){ btn.disabled=true; btn.textContent='Checking…'; }
    let r={ok:false, reason:'', message:'Nothing was sent.'};
    try{ r=await SYNC.resendHeldWork(); }catch(_e){}
    if(btn){btn.disabled=false;btn.textContent='Check held work';}
    if(!SYNC.sameReadContext(context))return;
    const sameSurfaces=surfaces.length===modalStack.length && surfaces.every((s,i)=>s===modalStack[i]);
    if(r.ok){ if(sheet && sameSurfaces) dismissModal(sheet); toast('Held work checked', r.message||'The shared source confirmed the held work.','ok'); }
    else if(btn) toast('Work still held', r.message||'It has not been confirmed.','warn');
    if(sameSurfaces && !unsubmittedFormPending()){
      try{ render(); }catch(_e){}
      if(!r.ok && btn) openSyncModal();
    }else SYNC.pendingRemote=true;
  },
  'sync-review-held':async()=>{
    if(typeof SYNC==='undefined' || typeof SYNC.reviewHeldWork!=='function') return;
    const context=SYNC.readContext(),surfaces=modalStack.slice();
    const btn=$('[data-act="sync-review-held"]'); if(btn){btn.disabled=true;btn.textContent='Comparing…';}
    let r=null; try{r=await SYNC.reviewHeldWork();}catch(_e){}
    if(btn){btn.disabled=false;btn.textContent='Compare with shared records';}
    if(!SYNC.sameReadContext(context))return;
    const sameSurfaces=surfaces.length===modalStack.length && surfaces.every((s,i)=>s===modalStack[i]);
    if(!sameSurfaces || unsubmittedFormPending()){
      SYNC.pendingRemote=true;
      return toast('Comparison retained','Finish the other entries, then compare the held work again.','warn');
    }
    if(r && r.ok) openHeldReview(r.comparison);
    else { toast('Comparison not complete',(r && r.message)||'Reconnect and try again; nothing was cleared.','warn'); openSyncModal(); }
  },
  'sync-review-apply':async()=>{
    const checked=$('#sync-review-apply-confirm');
    if(!checked || !checked.checked) return toast('Review confirmation needed','Review the current and proposed values and check the statement before applying.','warn');
    const context=SYNC.readContext(),surfaces=modalStack.slice();
    const btn=$('[data-act="sync-review-apply"]'); if(btn){btn.disabled=true;btn.textContent='Applying…';}
    let r=null; try{r=await SYNC.applyReviewedHeld();}catch(_e){}
    if(btn){btn.disabled=false;btn.textContent='Apply reviewed values as a new change';}
    if(!SYNC.sameReadContext(context))return;
    const sameSurfaces=surfaces.length===modalStack.length && surfaces.every((s,i)=>s===modalStack[i]);
    if(!sameSurfaces || unsubmittedFormPending()){
      SYNC.pendingRemote=true;
      return toast(r?.ok?'Reviewed update accepted':'Update not confirmed',r?.message||'Keep the other entries and compare again.','warn');
    }
    if(r && r.ok){ toast('Reviewed update accepted',r.message,'warn'); await ACTIONS['sync-review-held'](); }
    else {toast('Update not confirmed',(r && r.message)||'Compare again before deciding; the original copy remains.','warn');openSyncModal();}
  },
  'sync-review-confirm':async()=>{
    const checked=$('#sync-review-confirm');
    if(!checked || !checked.checked) return toast('Review confirmation needed','Check the statement before accepting the matching shared records.','warn');
    const context=SYNC.readContext(),surfaces=modalStack.slice();
    const btn=$('[data-act="sync-review-confirm"]'); if(btn){btn.disabled=true;btn.textContent='Recording…';}
    const sheet=btn && btn.closest ? btn.closest('.modal-back') : null;
    let r=null; try{r=await SYNC.confirmHeldMatches();}catch(_e){}
    if(btn){btn.disabled=false;btn.textContent='Accept matching shared records';}
    if(!SYNC.sameReadContext(context))return;
    const sameSurfaces=surfaces.length===modalStack.length && surfaces.every((s,i)=>s===modalStack[i]);
    if(!sameSurfaces || unsubmittedFormPending()){
      SYNC.pendingRemote=true;
      return toast(r?.ok?'Comparison recorded':'Work still held',r?.message||'Keep the other entries and compare again.','warn');
    }
    if(r && r.ok){ if(sheet) dismissModal(sheet); toast('Comparison recorded',r.message,'ok'); try{await SYNC.retryNow();}catch(_e){} }
    else {toast('Work still held',(r && r.message)||'The comparison was not confirmed.','warn');openSyncModal();}
  },
  'sync-open-held-record':(d)=>{
    const c=SYNC._heldComparison, i=Number(d && d.index);
    if(!c || !SYNC.sameReadContext(c.context) || !Number.isSafeInteger(i) || !c.reviewable[i] || !c.patches[i]) return;
    const p=c.patches[i];
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return toast('Finish the open form','Submit it or deliberately close it before changing pages.','warn');
    if(closeAllModals()===false) return;
    if(p.c==='patients') go('patient',{id:p.id});
    else if(p.c==='visits' || p.c==='requests') go(p.c,{q:p.id});
  },
  'sync-auth':()=>{
    const f=document.querySelector('#syncAuthForm'); if(!f) return;
    const pw=new FormData(f).get('password')||'';
    SYNC.reauth(pw).then(ok=>{
      if(ok){ closeModal(true); toast('Reconnected','The shared online source is reachable again.','ok'); }
      else toast('Not accepted', SYNC.message||'The password was not accepted.','err');
    });
  },
  go:(d)=>{
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending())
      return toast('Finish the open form','Submit it or deliberately close it before changing pages.','warn');
    APPX.showUserMenu=false;
    if(closeAllModals()===false) return;
    const params={};
    Object.keys(d||{}).forEach(k=>{ if(k!=='act'&&k!=='v'&&k!=='skip'&&d[k]!==undefined) params[k]=d[k]; });
    go(d.v, params);
  },
  'call-start':(d)=>{
    if(!d || !d.thread) return;
    CALLING.start(d.thread, d.kind==='video'?'video':'audio');
  },
  'call-person':(d)=>{
    if(!d || !d.u || !AUTH.user) return;
    const thread = 'dm:'+[AUTH.user.id, d.u].sort().join(':');
    if(!MESSAGING.route(AUTH.user, thread).ok) return toast('Not in reach','That colleague is outside your messaging reach.','err');
    CALLING.start(thread, d.kind==='video'?'video':'audio');
  },
  'call-accept':(d)=>{ if(d && d.call) CALLING.accept(d.call, d.kind==='video'?'video':'audio'); },
  'call-decline':(d)=>{ if(d && d.call) CALLING.decline(d.call); },
  'call-end':()=>CALLING.end(),
  'call-mute':(d)=>{
    CALLING.toggleMute();
    try{ if(d && d.el) d.el.setAttribute('aria-pressed', CALLING._muted?'true':'false'); }catch(e){}
  },
  'call-camera':()=>CALLING.toggleCamera(),
  'close-modal':()=>closeModal(),
  /* During the 30-second warning the clock is already close to ending, so
     extending it silently would only postpone the same warning. Ask the shared
     source for more time first; if that cannot be confirmed, the click says so
     rather than appearing to work and signing the person out anyway. */
  'stay-signed-in':async()=>{
    const box=$('#idleWarn');
    const btn=$('[data-act="stay-signed-in"]');
    if(btn){ btn.disabled=true; btn.textContent='Checking…'; }
    let granted=null;
    try{ if(typeof SESSION!=='undefined') granted=await SESSION.extend(); }catch(_e){}
    if(btn){ btn.disabled=false; btn.textContent='Stay signed in'; }
    /* The person is present, so the local clock restarts either way: signing
       them out mid-form because a host was briefly unreachable would lose work
       without protecting anything. What changes is what we are entitled to
       claim. The host enforces its own window, so an unconfirmed extension is
       exactly as safe — and described as unconfirmed. */
    SESSION.touch(); SESSION.warned=false;
    if(box && box.remove) box.remove();
    if(granted===false) toast('Session continued on this device only','The shared source did not answer, so its idle window was not extended. Save open work; if it ends, sign in again to reach shared records.','warn');
    else if(granted==='local') toast('Session continued','This device is not signed in to the shared source, so the session rests on this browser. Do not leave it unattended.','info');
    else toast('Session continued','The shared source confirmed the extension.','ok');
  },
  'modal-close':()=>closeModal(),
  'confirm-yes':()=>{ const f=window.__confirmYes; window.__confirmYes=null; f&&f(); },
  /* There is no permanent side panel. This opens the console's own map, on
     demand, and closes again: every page that belongs to this console, in the
     order this person's role places it. */
  'toggle-nav':()=>{ ACTIONS['open-console-map'](); },
  'open-console-map':()=>{
    const groups = navModel(AUTH.user);
    openModal({title:'Pages in this console', sub:`${roleObj(AUTH.user.roleId)?.consoleTitle||'Console'} · ${groups.reduce((n,g)=>n+g.items.length,0)} pages your role may open`, wide:true,
      body:`<div class="cmap">${groups.map(g=>`<div class="cmap-g">
        <div class="cmap-h">${esc(g.label)}</div>
        ${g.items.map(i=>`<button class="cmap-i ${APPX.view===i.id?'on':''}" data-act="go" data-v="${i.id}">
          ${ic(i.icon,16)}<span>${esc(i.label)}</span>${i.count?`<span class="tcount">${i.count}</span>`:''}</button>`).join('')}
      </div>`).join('')}
      <div class="cmap-g"><div class="cmap-h">This account</div>
        <button class="cmap-i" data-act="workspace-tips">${ic('info',16)}<span>Workspace guide</span></button>
        <button class="cmap-i" data-act="go" data-v="settings">${ic('settings',16)}<span>Preferences</span></button>
        <button class="cmap-i" data-act="change-password">${ic('lock',16)}<span>Change password</span></button>
        <button class="cmap-i" data-act="logout">${ic('logout',16)}<span>Sign out</span></button>
      </div></div>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>`});
  },
  /* Navigation pane (v5.1). On a narrow screen the pane is a drawer. */
  'nav-back':()=>{
    if(modalStack.length){ closeModal(); return; }
    if(NAVH.back()) return;
    const childParent = { patient:'patients', form:'forms', careplan:'careplans', report:'reports', 'care-resident':'care' };
    if(childParent[APPX.view]) { go(childParent[APPX.view]); return; }
    toast('Nothing earlier','You are at the first page you opened.','info');
  },
  'nav-forward':()=>{ if(!NAVH.forward()) toast('Nothing later','You are at the latest page you opened.','info'); },
  'nav-open':()=>{ if(NAVP.narrow()){ APPX.navOpen=true; render(); const close=document.querySelector('.np-close'); if(close && close.focus) close.focus(); } else ACTIONS['open-console-map'](); },
  'nav-close':()=>{ const wasOpen=APPX.navOpen; APPX.navOpen=false; render(); if(wasOpen){ const opener=document.querySelector('.sheet-all'); if(opener && opener.focus) opener.focus(); } },
  'nav-group':(d)=>{
    NAVP.toggleGroup(AUTH.user, d.g, Number(d.i)||0); render();
    const group=[...document.querySelectorAll('#npane [data-act="nav-group"]')].find(el=>el.dataset.g===d.g);
    if(group && group.focus) group.focus({preventScroll:true});
  },
  'nav-rail':()=>{
    const pr = NAVP.prefs(AUTH.user);
    const cur = NAVP.effectiveRail(AUTH.user, APPX.view);
    if(cur){
      if(pr.rail) NAVP.setPref(AUTH.user, 'navRail', false);
      NAVP.expandTemporarily();
    } else if(pr.autoFold){
      if(pr.rail) NAVP.setPref(AUTH.user, 'navRail', false);
      NAVP.foldForWorkspace('rail-btn');
    } else {
      NAVP._tempOpen=false;
      NAVP.setPref(AUTH.user, 'navRail', true);
    }
    render();
    const control=document.querySelector('.cb-fold-btn'); if(control && control.focus) control.focus({preventScroll:true});
  },
  'nav-autofold':()=>{
    NAVP.enableAutoFold(AUTH.user);
    toast('Navigation auto-fold updated', NAVP.prefs(AUTH.user).autoFold ? 'Left pane folds when you scroll the workspace.' : 'Left pane pinned open.', 'info');
    render();
    const control=document.querySelector('#npane [data-act="nav-autofold"]'); if(control && control.focus) control.focus({preventScroll:true});
  },
  /* Workspace themes, font styles & installable visual packs. Personal; never touches permissions or data. */
  'wtheme-open':(d={})=>{ openThemePicker(d.tab||'themes'); },
  'wtheme-open-packs':()=>{ openThemePicker('packs'); },
  'wtheme-tab':(d={})=>{ closeModal(true); openThemePicker(d.tab||'themes'); },
  'wtheme-more':()=>{
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return toast('Finish the open form','Submit it or deliberately close it before changing pages.','warn');
    if(closeAllModals()===false) return;
    go('settings',{section:'appearance'});
  },
  'studio-set':(d)=>{
    const r=WTHEME.setStudio(AUTH.user, d.key, d.value);
    if(!r.ok) return toast('Not changed', r.msg, 'err');
    if(document.querySelector('#modalRoot .modal') && APPX._themePickerTab==='studio'){ closeModal(true); openThemePicker('studio'); }
    render();
  },
  'studio-font-pick':(d={})=>{
    const r = WTHEME.setStudio(AUTH.user, 'font', d.value);
    if(!r.ok) return toast('Font not changed', r.msg, 'err');
    closeModal(true); openThemePicker('fonts'); render();
    toast('Font family applied', 'Updated workspace headings and body typography.', 'ok');
  },
  'pref-scale':(d={})=>{
    const sc = Number(d.scale)||100;
    DB.db.personalPrefs[AUTH.user.id] = DB.db.personalPrefs[AUTH.user.id] || {};
    DB.db.personalPrefs[AUTH.user.id].textScale = sc;
    DB.save(); applyTheme();
    if(document.querySelector('#modalRoot .modal')){ closeModal(true); openThemePicker('fonts'); }
    render();
    toast('Text scale updated', `${sc}% typography active.`, 'ok');
  },
  'install-visual-pack':(d={})=>{
    const r = WTHEME.installPack(AUTH.user, d.id);
    if(!r.ok) return toast('Pack not applied', r.msg, 'err');
    if(document.querySelector('#modalRoot .modal')){ closeModal(true); openThemePicker('packs'); }
    render();
    toast('Visual Pack Activated', `${r.pack.name} installed and applied to your console.`, 'ok');
  },
  'import-visual-pack-json':()=>{
    const el = document.querySelector('#customVisualPackJson');
    const raw = el ? el.value : '';
    const r = WTHEME.importCustomPack(AUTH.user, raw);
    if(!r.ok) return toast('Could not install pack', r.msg, 'err');
    closeModal(true); openThemePicker('packs'); render();
    toast('Custom Visual Pack Installed', `${r.pack.name} added to your pack library and activated.`, 'ok');
  },
  'export-visual-pack':()=>{
    const json = WTHEME.exportCurrentPack(AUTH.user);
    const blob = new Blob([json], { type:'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `CareLink-Visual-Pack-${AUTH.user.username}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 3000);
    toast('Visual Pack Exported', 'Downloaded your active theme & font configuration (.json).', 'ok');
  },
  'studio-preset':(d)=>{
    const r=WTHEME.applyPreset(AUTH.user, d.id);
    if(!r.ok) return toast('Not applied', r.msg, 'err');
    if(document.querySelector('#modalRoot .modal') && APPX._themePickerTab==='studio'){ closeModal(true); openThemePicker('studio'); }
    render();
    toast('Look applied', r.preset.name+'. Only you see this. Reset it any time in Preferences.','ok');
  },
  'studio-reset':()=>{
    WTHEME.resetStudio(AUTH.user);
    if(document.querySelector('#modalRoot .modal') && APPX._themePickerTab==='studio'){ closeModal(true); openThemePicker('studio'); }
    render();
    toast('Studio reset','Your colours and shapes are back to the theme.','ok');
  },
  'set-wtheme':(d)=>{
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending()) return toast('Finish the open form','Submit it or deliberately close it before changing the workspace theme.','warn');
    const r = WTHEME.choose(AUTH.user, d.id);
    if(!r.ok){ toast('Theme not changed', r.msg, 'err'); return; }
    closeAllModals(); render();
    const t = WTHEME.byId(d.id);
    toast('Theme applied', d.id==='auto'? 'Following this tablet: Daylight by day, Night ward when the tablet is in dark mode.' : t.name+'. Only you see this choice.', 'ok');
  },
  'set-org-wtheme':(d)=>{
    const r = WTHEME.setOrgDefault(AUTH.user, d.id);
    if(!r.ok){ toast('Not changed', r.msg, 'err'); return; }
    toast('Organisation default saved','People who have not chosen their own theme now see it.','ok'); render();
  },
  'toggle-user-menu':()=>{ userMenu(); },
  logout:async ()=>{
    /* A failed switch may retain only a different, unopened token for release.
       Never discard that retry token while handling the previous page. */
    if(typeof SYNC!=='undefined' && SYNC.unopenedLoginPending && SYNC.unopenedLoginPending() && !SYNC._openingLoginToken){
      if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending())
        return toast('Finish the open form','Save a draft or deliberately close it before returning to sign-in.','warn');
      if(!await SYNC.retryUnopenedLoginRelease())
        return toast('Session release unconfirmed','Keep this page open and retry while connected before switching accounts.','warn');
    }
    /* If the host released this session while a later edit appeared, there is
       no token left to save it. Preserve that work through the expiry path
       once any open form has been deliberately handled. */
    if(AUTH.online && typeof SYNC!=='undefined' && !SYNC.sessionToken){
      if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending())
        return toast('Finish the open form','Save a draft or deliberately close it before returning to sign-in.','warn');
      return SESSION.expire('server');
    }
    /* Flush any pending autosave before the session changes, then pause it so
       the departure cannot race a late write. */
    if(typeof AUTOSAVE!=='undefined'){ try{ AUTOSAVE.beforeSignOut(); }catch(_e){} }
    /* Explicit hosted sign-out requires a confirmed save and host control. */
    const settled=await settleThenLeave();
    if(!settled.ok){
      if(settled.reason==='form_open') return toast('Finish the open form',settled.message,'warn');
      unsavedSignOutPanel(settled); return;
    }
    await completeSignOut();
  },
  'logout-save-retry':async ()=>{
    const btn=$('[data-act="logout-save-retry"]');
    if(btn){ btn.disabled=true; btn.textContent='Saving…'; }
    const settled=await settleThenLeave();
    if(!settled.ok){
      if(btn){ btn.disabled=false; btn.textContent='Save and sign out'; }
      if(settled.reason==='form_open') return toast('Finish the open form',settled.message,'warn');
      unsavedSignOutPanel(settled); return;
    }
    closeAllModals(); await completeSignOut();
  },
  /* Retired action: older markup or a stale event must not bypass the mandatory
     save. A local audit row cannot record an offline departure on the host. */
  'logout-anyway':()=>toast('Sign-out paused','Save and sign out, or stay signed in and retry when the shared source is reachable.','warn'),
  'logout-stay':()=>{ closeModal(true); toast('Still signed in','Nothing was signed out. Retry the save from the sync panel when the connection allows.','warn'); },
  print:()=>PRINT_CONTROL.open('workspace'),
  'toggle-pw':(d, el)=>{
    const wrap = el && el.closest ? el.closest('.pw-wrap') : null;
    const inp = wrap ? wrap.querySelector('input') : null;
    if(!inp) return;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    el.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    el.innerHTML = ic(show ? 'eyeoff' : 'eye', 15);
    try{ inp.focus({preventScroll:true}); }catch(_e){}
  },
  /* ---- stylus pad ------------------------------------------------------
     Pointer events only: they cover a pen, a finger and a mouse in one path, so
     the pad cannot behave differently depending on which one a tablet reports. */
  'ink-draw': (d, el) => {
    const id = (d && d.inkId) || '';
    if (!id || !el) return;
    const canvas = el;
    if (el.__inkBound) return;
    el.__inkBound = true;
    const opts = { passive: false };
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button > 0) return;
      if (!INK_PAD.down(id, e, canvas)) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (_e) {}
      updateMarks(id);
    }, opts);
    el.addEventListener('pointermove', (e) => {
      if (!INK_PAD.move(id, e, canvas)) return;
      e.preventDefault();
      INK_PAD.repaint(id, canvas);
      updateMarks(id);
    }, opts);
    const finish = (e) => { if (INK_PAD.up(id, e, canvas)) { updateMarks(id); } };
    const cancel = (e) => { if (INK_PAD.cancel(id, e, canvas)) { updateMarks(id); } };
    el.addEventListener('pointerup', finish, opts);
    el.addEventListener('pointercancel', cancel, opts);
    el.addEventListener('lostpointercapture', cancel, opts);
    // With capture, leaving the canvas is normal; without it, do not save an
    // incomplete stroke if its pointer-up might occur outside this element.
    el.addEventListener('pointerleave', (e) => {
      if (!(el.hasPointerCapture && el.hasPointerCapture(e.pointerId))) cancel(e);
    }, opts);
    /* A stylus hover tells us which input the tablet actually has, so the label
       is right before the first stroke rather than after it. */
    el.addEventListener('pointerover', (e) => {
      const m = INK.methodOf({ strokes: [[]], kinds: [INK.kindOf(e)] });
      const label = document.querySelector(`[data-ink-method="${id}"]`);
      if (label && !INK_PAD.points(id)) label.textContent = INK.describeMethod(m);
    });
  },
  'ink-clear': (d) => {
    const id = (d && d.inkId) || '';
    if (!id) return;
    INK_PAD.reset(id);
    const canvas = document.getElementById ? document.getElementById(id) : null;
    if (canvas) INK_PAD.repaint(id, canvas);
    const typed = document.getElementById ? document.getElementById(id + '-typed') : null;
    if (typed) typed.value = '';
    updateMarks(id);
  },
  'quick-login': async (d)=>{
    if((typeof demoEntryBlocked === 'function' && demoEntryBlocked()) || (typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated())){
      LOGIN6.tab = 'signin'; APPX.screen = 'login';
      toast('Demonstration locked', 'Use an officially provisioned staff account after global activation.', 'warn');
      render();
      return;
    }
    const u = DB.db.users.find(x=>x.username===d.u);
    if(typeof SYNC !== 'undefined' && SYNC.available && SYNC.available() && (!u || !u.hash || !u.salt)){
      const res = await AUTH.loginOnline(d.u, 'LOMAMO2026');
      if(!res.ok){ toast('Sign-in failed', res.error || 'Use the password LOMAMO2026 for demonstration accounts.','err'); return; }
      APPX.screen = 'app';
      try{ sessionStorage.setItem('carelink.lastUser', AUTH.user.username); }catch(_e){}
      SESSION.start();
      if(SYNC.sessionToken) SYNC.startPolling();
      go('home');
      const usr = AUTH.user || u || { jobTitle: d.u };
      toast('Signed in', `${usr.jobTitle||usr.name} - ${countyName(usr.countyId)}`, 'ok');
      return;
    }
    const r = AUTH.login(d.u,'LOMAMO2026');
    if(!r.ok){ toast('Sign-in failed', r.msg||'Use the password LOMAMO2026 for demonstration accounts.','err'); return; }
    SESSION.start();
    go('home');
    toast('Signed in', `${u.jobTitle} - ${countyName(u.countyId)}`, 'ok');
  },
  'load-reference':()=>{
    if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated()) return toast('Reference data locked', 'Synthetic reference data cannot be loaded into the globally activated installation.', 'err');
    if(!RBAC.has(AUTH.user,'system.import')) return toast('Not permitted','Only a system administrator may load the reference register.','err');
    const n = DB.seedSynthetic({patients:DEMO_REGISTER.patients});
    AUDIT.append({actor:AUTH.user.id,action:'register.reference_loaded',entity:'system',entityId:'register',
      detail:`${n} synthetic patients loaded as the reference register`});
    DB.save();
    toast('Reference register loaded', `${n} synthetic patients. Every record is labelled synthetic and can be cleared from Settings.`, 'ok');
    render();
  },
  'onboard-start':()=>{
    if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated()) return toast('Setup locked', 'This installation is already globally activated.', 'err');
    DB.db.settings.onboarding.step=2; DB.save(); render();
  },
  'onboard-finish':()=>{
    if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated()) return toast('Setup locked', 'This installation is already globally activated.', 'err');
    DB.db.settings.onboarding.complete=true; DB.db.settings.onboarding.step=3;
    AUDIT.append({actor:AUTH.user?.id||'system',action:'system.bootstrap',entity:'system',entityId:'org',detail:'Organisational structure confirmed'});
    DB.save(); go('home'); toast('Installation ready','Organisational structure confirmed. Create accounts through the approval workflow.','ok');
  },
  'patient-tab':(d)=>{ go('patient',{id:d.id,tab:d.tab}); },
  'open-patient':(d)=>{
    const p = repo.patient(AUTH.user,d.id);
    if(!p) return toast('Access denied','This patient is outside your authorised scope. The attempt was logged.','err');
    /* Who read a clinical record, and when, is the question a record-access
       inquiry asks. The denial path has always been recorded (AUDIT.deny);
       the successful read was not, so the trail only ever showed people who
       were turned away. Recorded here because this is the one funnel every
       route into a patient record passes through, so a new view cannot
       introduce an unrecorded read. */
    AUDIT.append({actor:AUTH.user.id,action:'patient.view',entity:'patient',entityId:p.id,
      detail:`Opened ${p.code}`,meta:{county:countyName(p.countyId),area:areaName(p.areaId),via:'open-patient'}});
    go('patient',{id:d.id});
  },
  'req-filter':(d)=>{ go('requests',{status:d.status}); },
  /* Official CareLink C-DIMS PDCA 120-Day & Discharge Summary, Referral, Hospital Post-Visit Follow-Up */
  'open-discharge-summary':(d={})=>{ PAT_DISCHARGE.openModal(d.id, AUTH.user, { mode: d.mode||'auto', subview: d.subview||'official' }); },
  'pdca-sheet-mode':(d={})=>{
    PAT_DISCHARGE._sheetMode = d.mode || 'auto';
    PAT_DISCHARGE._sheetSubview = d.subview || 'official';
    if(document.querySelector('#modalRoot .modal')){ closeModal(true); PAT_DISCHARGE.openModal(d.id, AUTH.user, { mode: d.mode||'auto', subview: d.subview||'official' }); }
    else render();
  },
  'export-pdca-word':(d={})=>{ PAT_DISCHARGE.exportWord(d.id, AUTH.user, d.mode||'auto'); },
  'export-pdca-json':(d={})=>{ PAT_DISCHARGE.exportMergeJson(d.id, AUTH.user, d.mode||'auto'); },
  'print-discharge-summary':(d={})=>CARE_REVIEW.output(CARE_REVIEW.data(d.id,{mode:d.mode||'auto'}),'print'),
  'open-hosp-followup':(d)=>{ HOSP_FOLLOWUP.openModal(d.id, AUTH.user); },
  'open-tca':(d)=>{ CLINIC_APPT_UI.openModal(d.id); },
  'open-note':(d)=>{ CARE_NOTES.openModal(d.id); },
  /* W9 — record what was handed over at a real visit. The form is built from
     the derived catalogue, so an item cannot be entered that the workspace has
     no evidence it ever supplies. */
  'visit-material':(d)=>{
    if(typeof VISIT_MATERIALS==='undefined') return;
    const patientId=d.patient||d.id;
    const p = repo.patient(AUTH.user, patientId);
    if(!p) return;
    const visits = (repo.visits(AUTH.user, p.id)||[]).slice(0,40);
    if(!visits.length){
      modal({ title:'Record home-visit materials',
        body:`<div class="alert warn"><div><b>No visit is recorded for this person</b><span class="small">A material issue has to hang off a visit that happened. Record the visit first — a medicine logged against a day with no visit cannot be defended later.</span></div></div>`,
        footer:button('close-modal','Close') });
      return;
    }
    const cat = VISIT_MATERIALS.catalogue().filter(c=>c.backed);
    modal({ title:'Record home-visit materials', wide:true,
      body:`<p class="small muted" style="margin-top:0">Only items the workspace already records can be entered here. Each row names where its entry came from.</p>
        <form data-form="visit-material" data-patient="${esc(p.id)}">
          ${field('Visit','visitId','select',{required:true,o:visits.map(v=>[v.id, fmtDate(v.date)+' · '+String(v.type||'visit')])})}
          ${field('Item issued','itemId','select',{required:true,o:cat.map(c=>[c.id,c.name+' — '+c.source])})}
          ${field('Quantity (optional)','qty','number',{hint:'Leave blank where the form did not count it'})}
          ${field('Note','note','text',{hint:'Anything the next reader needs to know'})}
          <div class="row" style="gap:8px;margin-top:10px">${button('submit','Save the issue','btn-primary')}</div>
        </form>`,
      footer:button('close-modal','Cancel') });
  },
  'perf-ledger':()=>{
    if(typeof PERFORMANCE_INDEX==='undefined') return;
    const rows = PERFORMANCE_INDEX.ledgerOf(AUTH.user,{});
    modal({ title:'Performance index — method ledger',
      body:`<p class="small muted" style="margin-top:0">Every figure on the index, with its definition, its denominator and the number of records behind it. This is the whole method; there is no other formula anywhere in the code.</p>
        ${table([
          {label:'Metric',render:r=>`<b class="small">${esc(r.metric)}</b>${r.available?'':'<span class="xs" style="display:block;color:#92400e">not computable: '+esc(r.reason||'')+'</span>'}`},
          {label:'Value',cls:'num',render:r=>r.available?`<span class="mono">${esc(String(r.value))}</span>`:'<span class="xs muted">—</span>'},
          {label:'Counted from',render:r=>`<span class="xs">${esc(r.denominator)} · ${r.n} in view</span>`},
          {label:'Definition',render:r=>`<span class="xs">${esc(r.definition)}</span>`},
          {label:'Cannot see',render:r=>`<span class="xs" style="color:#92400e">${esc(r.caution)}</span>`}
        ], rows, {compact:true})}
        <div class="alert info" style="margin-top:12px"><div><b>No score exists</b><span class="small">${esc(PERFORMANCE_INDEX.forbidScoring().statement)}</span></div></div>`,
      footer:`${button('close-modal','Close')}` });
  },
  'budget-export':()=>{
    if(typeof BUDGET_FORECAST==='undefined') return;
    const f = BUDGET_FORECAST.build(AUTH.user,{countyId:AUTH.user.countyId, period:todayISO().slice(0,7)});
    if(!f.ok){ toast(f.msg,'warn'); return; }
    const head = ['line','budget','paid','committed','daily_rate','projected','variance','elapsed_days','days_in_month','projection_available','reason'];
    const csv = [head.join(',')].concat(f.rows.map(r=>[r.line,r.budget,r.paid,r.committed,r.dailyRate??'',r.projected??'',r.variance??'',r.elapsedDays??'',r.daysInMonth??'',r.projectionAvailable?'yes':'no',JSON.stringify(r.reason||'')].join(','))).join('\n');
    downloadText(`budget-projection-${f.countyId}-${f.period}.csv`, csv);
  },
  /* The queue page's primary button is the same review the report list opens —
     one report modal, not a second path with its own rules. */
  'mcm-review':(d)=>{
    if(typeof CARE_REVIEW!=='undefined' && CARE_REVIEW.openReport){ CARE_REVIEW.openReport(d.id); return; }
    go('patient',{id:d.patientId});
  },
  'queue-release':(d)=>{
    const reason = (window.prompt && window.prompt('Why is the head of the review queue being released? The reason is recorded against it and the report keeps its place and its age.','')||'').trim();
    if(!reason) return;
    const r=REVIEW_QUEUE.release(AUTH.user, d.id, reason);
    if(!r.ok) return toast('Not released', r.msg, 'err');
    toast('Head released', r.msg, 'ok'); render();
  },
  'cancel-tca':(d)=>{
    const r=CLINIC_APPT.cancel(d.id, AUTH.user, d.reason);
    if(!r.ok) return toast('Not cancelled', r.msg, 'err');
    toast('Appointment cancelled', r.msg, 'ok'); render();
  },
  'ack-hosp-followup':(d)=>{
    const r = HOSP_FOLLOWUP.acknowledge(d.id, AUTH.user);
    if(!r.ok) return toast('Cannot acknowledge', r.msg, 'err');
    toast('Feedback acknowledged', 'Caregiver clinic follow-up confirmed on Hospital Department register.', 'ok');
    render();
  },
  'coedit-solo':()=>{ DUALCHECK.claimSolo(AUTH.user); toast('Local solo preference recorded', 'This does not establish a shared exclusive lease.', 'warn'); render(); },
  'coedit-claim':()=>{ DUALCHECK.claimSolo(AUTH.user); toast('Local solo preference recorded', 'This does not establish a shared exclusive lease.', 'warn'); render(); },
  'coedit-concurrent':()=>{ DUALCHECK.enableConcurrent(AUTH.user); toast('Local comparison mode recorded', 'The shared service does not enforce two-person approval for these entries.', 'warn'); render(); },
  'open-dualcheck-new':()=>{ DUALCHECK.openNewBatchModal(AUTH.user); },
  'dualcheck-pick':(d)=>{ DUALCHECK.pickResolution(d.id, Number(d.idx)||0, d.choice, AUTH.user); render(); },
  'dualcheck-sign':(d)=>{
    const r = DUALCHECK.signBatch(d.id, d.side, AUTH.user);
    if(!r.ok) return toast('Signature blocked', r.msg, 'warn');
    toast('Local signature claim recorded', r.bothReady ? 'Both claims are local and are not independent server verification.' : 'The local claim is not independently verified.', 'warn');
    render();
  },
  'dualcheck-commit':(d)=>{
    const r = DUALCHECK.commitBatch(d.id, AUTH.user);
    if(!r.ok) return toast('Cannot commit yet', r.msg, 'err');
    toast('Local commit claim recorded', 'The shared service has not verified two independent signatures.', 'warn');
    render();
  },
  'prompt-switch-account':(d)=>{
    if((typeof demoEntryBlocked === 'function' && demoEntryBlocked()) || (typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated())) return;
    DEMO_SWITCH.openPrompt(d.u, d.v||'home', d.asset||'Authorised Console');
  },
  'confirm-switch-account':(d)=>{
    if(typeof unsubmittedFormPending==='function' && unsubmittedFormPending())
      return toast('Finish the open form','Submit it or deliberately close it before switching accounts.','warn');
    if((typeof demoEntryBlocked === 'function' && demoEntryBlocked()) || (typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated())){
      closeAllModals(true);
      return toast('Demonstration locked', 'Demo account switching is disabled after global activation.', 'warn');
    }
    const prev = AUTH.user ? AUTH.user.username : '';
    const target = (DB.db.users||[]).find(x=>x.username===d.u);
    if(!target) return toast('Account not found','','err');
    const r = AUTH.login(d.u, 'LOMAMO2026');
    if(!r.ok){
      AUTH.user = target;
      AUTH.session = { started:todayISO(), last:Date.now(), token:'demo-switch' };
    }
    const role = roleObj(target.roleId);
    const scope = (target.areaIds&&target.areaIds.length) ? `${countyName(target.countyId)} · ${target.areaIds.map(areaName).join(', ')}` : (target.countyId ? countyName(target.countyId) : 'All Counties');
    DEMO_SWITCH.activeNotice = {
      username: target.username,
      name: target.name,
      role: role ? role.name : target.roleId,
      scope,
      asset: d.asset || d.v || 'Authorised Workspace',
      prevUsername: prev
    };
    closeAllModals(true);
    SESSION.start();
    applyTheme();
    go(d.v || 'home');
    toast('Switched to authorised account', `Now viewing "${DEMO_SWITCH.activeNotice.asset}" as ${target.name} (${DEMO_SWITCH.activeNotice.role}).`, 'info');
  },
  'dismiss-switch-banner':()=>{ DEMO_SWITCH.activeNotice = null; render(); },
  'role-pref-toggle':(d)=>{
    const uidKey = AUTH.user.id;
    DB.db.personalPrefs[uidKey] = DB.db.personalPrefs[uidKey] || {};
    const cur = DB.db.personalPrefs[uidKey][d.key];
    DB.db.personalPrefs[uidKey][d.key] = !(cur !== undefined ? !!cur : true);
    DB.save();
    toast('Role preference updated', `${titleCase(d.key)} saved for ${AUTH.user.name}.`, 'ok');
    render();
  },
  ...passwordActions(), ...workflowActionsUI(), ...clinicalActions(), ...financeActions(),
  ...mediaActions(), ...peopleActions(), ...systemActions(), ...reportActions(), ...aiActions(), ...importActions()
};

function passwordActions(){ return {
  'unlock':()=>{},
  'change-password':()=>{
    openModal({title:'Change password', narrow:true, body:`<form data-form="change-password" id="pwForm">
      ${field('Current password','current','password',{required:true})}
      ${field('New password','password','password',{required:true,hint:'Minimum '+DB.db.settings.security.passwordMinLength+' characters'})}
      ${field('Confirm new password','password2','password',{required:true})}</form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-pw">Update password</button>`});
  },
  'submit-pw': async ()=>{
    const f = $('#pwForm'); const d = new FormData(f);
    if(d.get('password')!==d.get('password2')) return toast('Passwords do not match','','err');
    const hosted = typeof SYNC !== 'undefined' && SYNC.available && SYNC.available();
    if(hosted){
      if(!AUTH.user || !SYNC.sessionToken) return toast('Password not changed', 'Sign in to the shared online source again; no local password change was made.', 'err');
      let r;
      try{ r = await AUTH.changeOnServer(String(d.get('current')||''), String(d.get('password')||'')); }
      catch(e){ r = {ok:false, error:'The shared online source could not be reached.'}; }
      if(!r.ok) return toast('Password not changed', r.error || 'The online source refused the change; no local password was saved.', 'err');
      closeModal(); toast('Password updated', 'The shared online credential vault confirmed the change.', 'ok');
      return;
    }
    if(!AUTH.user || AUTH.user.hash!==strongHash(d.get('current'),AUTH.user.salt)) return toast('Incorrect password','Your current password is required.','err');
    const r = AUTH.setPassword(d.get('password'));
    if(!r.ok) return toast('Password not changed', r.msg,'err');
    closeModal(); toast('Password updated','Stored as a salted hash.','ok');
  }
};}

function workflowActionsUI(){ return {
  wf:(d)=>{
    const cfg = WORKFLOW[d.kind];
    const coll = d.kind==='patient'?'patients':'requests';
    const rec = DB.db[coll].find(x=>x.id===d.id);
    if(!rec) return;
    const t = cfg.transitions.find(x=>x.a===d.t);
    const needsAssignee = t.needsAssignee;
    const assignees = DB.db.users.filter(u=>u.roleId==='liaison' && (u.countyId===rec.countyId));
    openModal({
      title:t.label, sub:`${cfg.label} · ${rec.code||rec.no||rec.id}`, narrow:false,
      body:`<form data-form="wf" id="wfForm">
        <input type="hidden" name="kind" value="${d.kind}"><input type="hidden" name="id" value="${d.id}"><input type="hidden" name="t" value="${d.t}"><input type="hidden" name="requestId" value="${CARE_REVIEW.token()}">
        ${t.needsAssignee? field('Assign to hospital focal person','assignee','select',{required:true, options:assignees.map(u=>({v:u.id,l:u.name+' · '+countyName(u.countyId)}))}) : ''}
        ${t.needsReason? field(t.a==='reject'?'Reason for rejection':'Reason','reason','textarea',{required:true,hint:'Recorded permanently in the audit trail'}) : ''}
        ${t.needsEvidence? field('Supporting evidence','evidence','textarea',{required:true,hint:'Cite the assessment, visits, PDCA outcomes or clinical review supporting this decision'}) : ''}
        ${(d.kind==='patient' && t.a==='enrol')? `
          <div class="alert info">${ic('info',17)}<div><b>An initial care plan is part of enrolment</b>
            <span class="small">The plan belongs to the patient. It records what will be done, by whom and over what period, and it is reviewed every 30 days.</span></div></div>
          ${field('Identified need','needs','textarea',{required:true,hint:'What the assessment established, in the patient\'s own circumstances'})}
          <div class="grid g2">
            ${field('Expected duration (days)','expectedDays','number',{required:true,value:(DB.db.settings.programme&&DB.db.settings.programme.defaultDays)||75,hint:'An estimate, not a discharge date'})}
            ${field('Responsible officer','responsible','select',{options:DB.db.users.filter(u=>['caregiver','coordinator','mch'].includes(u.roleId)).map(u=>({v:u.id,l:u.name}))})}
          </div>
          ${field('Reason for that estimate','rationale','textarea',{required:true,hint:'Presenting condition, household capacity and clinical advice'})}
          ${field('Agreed objective','objectives','textarea',{required:true})}
          ${field('Planned intervention','interventions','textarea',{required:true})}
          ${field('I am the MCM recording the final decision at the office — not field enrolment','officeConfirmed','checkbox',{required:true})}
        `:''}
        ${(d.kind==='patient' && t.a==='recommend_discharge' && typeof PAT_DISCHARGE!=='undefined')? PAT_DISCHARGE.referralFieldsHTML(rec) : ''}
        ${t.a==='approve'? field('Clinical note (optional)','note','textarea',{}) : ''}
        ${t.a==='serve'? `
          ${field('Clinical report','report','textarea',{required:true,hint:'Consultation, treatment, medication and follow-up'})}
          ${field('Expenses incurred (KES)','expense','number',{})}
          ${field('Budget line','budgetLine','select',{options:BUDGET_CATEGORIES.map(c=>({v:c.id,l:c.name}))})}
        `:''}
        ${(t.a==='reject'||t.a==='return'||t.a==='approve_discharge')?'':''}
        <div class="alert ${t.a==='reject'?'crit':'info'}" style="margin-top:6px">${ic('info',17)}<div><span class="small">${t.a==='approve_discharge'?'Discharge takes effect immediately and compiles the printable Intake-to-Discharge Programme Summary & Referral Handover.':'This decision is timestamped, attributed to you and written to the append-only audit trail.'}</span></div></div>
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn ${t.a==='reject'?'btn-danger':'btn-primary'}" data-act="submit-wf">${esc(t.label)}</button>`});
  },
  'submit-wf':async()=>{
    const f=$('#wfForm');
    if(!f||f.dataset?.saving||!canSubmitUnconfirmedForm(f)||f.reportValidity&&!f.reportValidity())return;
    const d=new FormData(f),submitted=captureSubmittedForm(f);
    const kind=d.get('kind'), recId=d.get('id'), tr=d.get('t');
    const payload = { reason:d.get('reason'), evidence:d.get('evidence'), note:d.get('note'),
      assignee:d.get('assignee'), report:d.get('report'), expenses:d.get('expense')?[{amount:+d.get('expense'), category:'service', budgetLine:d.get('budgetLine')}]:[],
      needs:d.get('needs'), expectedDays:d.get('expectedDays'), rationale:d.get('rationale'),
      objectives:d.get('objectives'), interventions:d.get('interventions'), responsible:d.get('responsible'),officeConfirmed:!!d.get('officeConfirmed') };
    let r;
    if(f.dataset)f.dataset.saving='true';
    try{
      r = (kind==='patient'&&['enrol','approve_discharge'].includes(tr)&&SYNC.sessionToken)
        ? await CARE_REVIEW.command(tr==='enrol'?'enrol_fresh':'discharge_cycle',{...payload,patientId:recId},d.get('requestId'))
        : transition(kind, recId, tr, AUTH.user, payload);
    }finally{if(f.dataset)delete f.dataset.saving;}
    if(!submittedFormSameSession(submitted))return;
    if(!r.ok) return toast('Action not confirmed', r.msg,'err');
    // These are part of the original transition, not UI cleanup. Preserve the
    // submitted referral facts and synthetic discharge stamp even if a newer
    // edit or another form prevents closing this sheet. A receipt-only
    // duplicate cannot establish that a local side effect should run again.
    const pRec=!r.duplicate && kind==='patient' && typeof PAT_DISCHARGE!=='undefined'
      ? DB.db.patients.find(x=>x.id===recId) : null;
    if(pRec && tr==='recommend_discharge'){ PAT_DISCHARGE.captureReferralFromForm(pRec, d, AUTH.user); DB.save(); }
    if(pRec && tr==='approve_discharge'){ PAT_DISCHARGE.stampOnDischarge(pRec, AUTH.user); DB.save(); }
    if(!completeSubmittedForm(submitted))return;
    if(r.duplicate){toast('Earlier action recognized',r.msg,'warn');render();return;}
    if(pRec && tr==='approve_discharge'){
      toast('MCM discharge decision recorded', 'The report uses saved evaluations and recorded referral facts only. Missing findings and physical signatures remain unrecorded.', 'ok');
      go('patient', { id:pRec.id, tab:'discharge' });
      return;
    }
    toast('Recorded', r.msg,'ok'); render();
  },
  'resolve-concern':(d)=>{
    /* The button that opens this is capability-gated in the view, but the
       ACTION was not, so any caller reached a modal that printed the concern
       detail - free text about a person - and the resolution form beside it.
       A gate on the button is not a gate on the surface. Leak 32. */
    const _cp = DB.db.concerns.find(x=>x.id===d.id);
    const _cpPatient = _cp ? DB.db.patients.find(p=>p.id===_cp.patientId) : null;
    if(!RBAC.has(AUTH.user,'patient.edit') && !RBAC.has(AUTH.user,'pdca.review')){
      AUDIT.deny(AUTH.user,'concern.resolve',{concernId:d.id},'no concern-resolving capability');
      return toast('Access denied','Your role does not resolve concerns. The attempt has been recorded.','err');
    }
    if(_cpPatient && !donorMayNamePatient(AUTH.user,_cpPatient)){
      AUDIT.deny(AUTH.user,'concern.resolve',{concernId:d.id},'concern patient outside identity scope');
      return toast('Access denied','This concern relates to a patient outside your authority.','err');
    }
    const c = _cp;
    openModal({title:'Resolve concern', narrow:true, body:`<form data-form="resolve-concern" id="rcForm">
      <input type="hidden" name="id" value="${d.id}">
      <p class="small muted">${esc(c?.detail||'')}</p>
      ${field('Resolution note','note','textarea',{required:true,hint:'What was done, and by whom'})}</form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-concern">Mark resolved</button>`});
  },
  'submit-concern':()=>{
    const d=new FormData($('#rcForm'));
    const c=DB.db.concerns.find(x=>x.id===d.get('id'));
    if(c){ c.status='resolved'; c.resolvedBy=AUTH.user.id; c.resolvedAt=todayISO(); c.resolution=d.get('note');
      AUDIT.append({actor:AUTH.user.id,action:'concern.resolved',entity:'concern',entityId:c.id,detail:d.get('note')}); DB.save(); }
    closeModal(); toast('Concern resolved','','ok'); render();
  },
  'verify-referral':(d)=>{
    const e=DB.db.referralEntities.find(x=>x.id===d.id);
    confirmDialog('Verify referral entity', `Confirm that <b>${esc(e.name)}</b> is a recognised referral source. This makes it available as an approved source in patient registration.`, ()=>{
      e.status='verified'; e.reviewedBy=AUTH.user.id; e.reviewedAt=todayISO();
      AUDIT.append({actor:AUTH.user.id,action:'referral.verified',entity:'referral',entityId:e.id,detail:e.name});
      DB.save(); toast('Referral entity verified',e.name,'ok'); render();
    },'Verify entity');
  },
  'pdca-review-comment':(d)=>{
    const x=(DB.db.pdcas||[]).find(y=>y.id===d.id);
    if(!x || !PDCAX.canReviewDiscussion(AUTH.user,x)) return toast('Not permitted','Only the scoped Medical Case Manager may review this caregiver PDCA.','err');
    // Legacy pattern estimates use unreviewed historical cycles and a word-count
    // heuristic. They are not a validated clinical model or scope-safe benchmark.
    const adviceHtml = `<div class="alert warn" role="status"><div><b>Pattern review unavailable</b><span class="small">Historical records and the heuristic have not been independently reviewed. The clinician must review the source and make their own decision.</span></div></div>`;
    openModal({title:'Review caregiver PDCA',sub:'Your clinical review and comment will open a formal, audited correction thread with this caregiver.',body:`
      ${adviceHtml}
      <form data-form="pdca-review" id="pdcaReviewForm"><input type="hidden" name="pdcaId" value="${esc(x.id)}">
        <div class="field"><label>Review comment *</label><textarea class="input" name="comment" rows="5" minlength="8" maxlength="1200" required placeholder="Describe the review, required corrections, or follow-up questions."></textarea><div class="hint">8–1,200 characters. Do not include unnecessary identifiers or unrelated sensitive details.</div></div>
      </form>`,footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-pdca-review">Complete review &amp; open thread</button>`});
  },
  'pdca-thread-open':(d)=>{
    const x=(DB.db.pdcas||[]).find(y=>y.id===d.id); const thread=PDCAX.discussion(AUTH.user,d.id);
    if(!x || !thread.allowed) return toast('Not permitted','This PDCA discussion is restricted to its assigned caregiver and reviewing case manager.','err');
    openModal({title:'Secure PDCA correction thread',sub:`${esc(x.plan||'Care-plan cycle')} · Reviewed ${fmtDateTime(x.reviewedAt)}`,wide:true,body:`
      <div class="alert info" style="margin-bottom:12px">${ic('shield',15)}<div><b>Audited case-specific discussion</b><span class="small">Only the assigned caregiver and reviewing Medical Case Manager can read or reply. Messages are retained with this PDCA.</span></div></div>
      <div class="col" style="gap:10px;max-height:44vh;overflow:auto">${thread.rows.map(m=>`<div class="card"><div class="card-b"><div class="spread"><b>${esc(userName(m.senderId))}</b><span class="xs muted">${fmtDateTime(m.at)}${m.kind==='mcm_review'?' · MCM review':''}</span></div><div class="small" style="white-space:pre-wrap;margin-top:7px">${esc(m.text)}</div></div></div>`).join('')||emptyState('No discussion messages','The reviewing MCM comment will appear here.','message')}</div>
      <form data-form="pdca-reply" id="pdcaReplyForm" style="margin-top:14px"><input type="hidden" name="pdcaId" value="${esc(x.id)}"><div class="field"><label>Reply *</label><textarea class="input" name="comment" rows="3" minlength="2" maxlength="1200" required placeholder="Corrections or follow-up concerning this PDCA only."></textarea></div></form>`,footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button><button class="btn btn-primary" data-act="submit-pdca-reply">Send audited reply</button>`});
  },
  'submit-pdca-review':()=>{
    const f=$('#pdcaReviewForm'); if(!f) return;
    const d=new FormData(f); const r=PDCAX.reviewAndComment(AUTH.user,d.get('pdcaId'),d.get('comment'));
    if(!r.ok) return toast('Review not recorded',r.msg,'err');
    closeModal(); render(); toast('PDCA review recorded','The assigned caregiver can now respond in the secured correction thread.','ok');
  },
  'submit-pdca-reply':()=>{
    const f=$('#pdcaReplyForm'); if(!f) return;
    const d=new FormData(f); const r=PDCAX.replyDiscussion(AUTH.user,d.get('pdcaId'),d.get('comment'));
    if(!r.ok) return toast('Reply not sent',r.msg,'err');
    closeModal(); render(); toast('Reply recorded','Your message was added to the audited PDCA thread.','ok');
  },
  'open-pdca':(d)=>{
    const x=DB.db.pdcas.find(y=>y.id===d.id);
    openModal({title:'PDCA cycle', sub:`${esc(x.plan)}`, body:`
      <div class="steps" style="margin-bottom:16px">${['Plan','Do','Check','Act'].map((s,i)=>`<div class="step ${['Plan','Do','Check','Act'].indexOf(x.stage)>=i?'done':''} ${x.stage===s?'cur':''}"><span class="n">${i+1}</span>${s}</div>`).join('')}</div>
      <form data-form="pdca" id="pdcaForm"><input type="hidden" name="id" value="${d.id}">
        ${field('Stage','stage','select',{value:x.stage,options:['Plan','Do','Check','Act'].map(s=>({v:s,l:s}))})}
        ${field('Do - what was done','doNote','textarea',{value:x.doNote||''})}
        ${field('Check - what was observed','checkNote','textarea',{value:x.checkNote||''})}
        ${field('Act - next action','actNote','textarea',{value:x.actNote||''})}
        ${field('Close this cycle','closed','checkbox',{value:x.status==='closed'})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="save-pdca">Save cycle</button>`});
  },
  'save-pdca':()=>{
    toast('Historical entry is read-only','Create an on-demand report in the supplied template. Prior-cycle notes and revisions are retained.','warn');
  }
};}

function clinicalActions(){ return {
  'new-assessment':()=>{
    const areas = COUNTIES.filter(c=>c.id===AUTH.user.countyId).flatMap(c=>c.areas.filter(a=>!['caregiver','coordinator','chw'].includes(AUTH.user.roleId)||(AUTH.user.areaIds||[]).includes(a.id)).map(a=>({v:a.id,l:a.name+' · '+c.name})));
    const durDefaults = [30,60,90,120,150,180,210,240,270,300,330,360];
    const durExtra = [45,75,105,110,135,165,195];
    const durOptions = [
      ...durDefaults.map(n=>({v:String(n), l:`${n} days (Standard ${n/30}-month PDCA review track)`})),
      ...durExtra.map(n=>({v:String(n), l:`${n} days (Custom milestone duration)`}))
    ];
    openModal({title:'Register identity & check prior assessment', sub:'Enter the National ID first to verify instantly whether the person has ever been registered before completing the LOMAMO assessment.',
      body:`<form data-form="assessment" id="assessForm">
        <div class="steps" style="margin-bottom:14px"><div class="step cur"><span class="n">1</span>ID check &amp; initiate</div><div class="step"><span class="n">2</span>Physical form</div><div class="step"><span class="n">3</span>Digitised</div><div class="step"><span class="n">4</span>Verified</div><div class="step"><span class="n">5</span>Enrolled</div></div>
        <div class="field"><label for="assessNatId">National ID number (checked first before assessment)</label>
          <input class="input mono" id="assessNatId" name="nationalId" placeholder="Type National ID number first (or phone / name if minor)..." autocomplete="off"></div>
        <div id="assessRepeatBox"><div class="rb rb-ok"><div class="rb-ic">${ic('search',18)}</div><div style="flex:1"><b>Step 1: Returning beneficiary check active</b><div class="rb-body">Key in the patient's National ID above to check prior enrolment before completing a new assessment.</div></div></div></div>
        ${field('Patient name','name','text',{required:true,hint:'As written on the LOMAMO patient assessment form'})}
        <div class="grid g2">
          ${field('Sex','sex','select',{options:[{v:'',l:'Not recorded'},{v:'F',l:'Female'},{v:'M',l:'Male'}]})}
          ${field('Age (years)','age','number',{required:true})}
          ${field('Ministry area','areaId','select',{required:true,options:areas})}
          ${field('Planned programme duration','plannedDays','select',{value:'180',options:durOptions})}
          ${field('Assessment date','intake','date',{value:dateOnly(new Date())})}
          ${field('Referral source','referralEntityId','select',{options:DB.db.referralEntities.map(e=>({v:e.id,l:e.name+(e.status==='verified'?'':' (unverified)')}))})}
          ${field('CCC / clinic number','ccc','text',{})}
          ${field('Contact number','phone','text',{})}
          ${field('Caregiver','caregiverId','select',{options:DB.db.users.filter(u=>['caregiver','chw'].includes(u.roleId)&&u.countyId===AUTH.user.countyId).map(u=>({v:u.id,l:u.name}))})}
        </div>
        ${field('Initial clinical concern','diagnosis','text',{hint:'Recorded from the physical form; verified by clinical staff'})}
        <details class="bp-group" style="margin:12px 0"><summary><b>Master registry fields</b><span class="xs muted">The Administration's master workbook columns, mapped one to one</span></summary>
          <div style="padding:12px 13px 4px">
            <div class="grid g2">
              ${field('Cover (NHIF / LMM / Other)','insurance','select',{options:[{v:'',l:'Not recorded'},{v:'NHIF',l:'NHIF / SHA'},{v:'LMM',l:'LOMAMO (LMM)'},{v:'Other',l:'Other'}],hint:'Master workbook column D'})}
              ${field("Spouse's ID",'spouseId','text',{hint:'Column C - links two records in one household'})}
              ${field('Male children in the household','maleChildren','number',{min:0,hint:'Column P'})}
              ${field('Female children in the household','femaleChildren','number',{min:0,hint:'Column Q - total children is calculated'})}
              ${field('Visit schedule','schedule','select',{options:[{v:'',l:'Not set'},{v:'EW',l:'EW - every week'},{v:'EOW',l:'EOW - every other week'},{v:'1 Month',l:'Once a month'}],hint:'Column Y'})}
              ${field('Food bag at enrolment','bagCode','select',{options:[{v:'',l:'Not issued yet'},{v:'BG1',l:'BG1 - Bag 1 (normal household)'},{v:'BG2',l:'BG2 - Bag 2 (family / couple)'},{v:'SPB',l:'SPB - Special bag'}],hint:'Week grid codes BG1 / BG2 / SPB'})}
              <p class="small">Repeat / returning status is classified from the previous discharge. Select the existing record above; do not tick a manual repeat flag on a new identity.</p>
              ${field('Relocated patient','relocated','checkbox',{})}
              ${field('Medical only (no food bag)','medicalOnly','checkbox',{})}
              ${field('TB type','tbType','select',{options:[{v:'',l:'Not a TB patient'},{v:'Pulmonary TB',l:'Pulmonary TB'},{v:'Extra pulmonary TB',l:'Extra pulmonary TB'}],hint:'Column CS - opens the ten-day pyridoxine cycle'})}
              ${field('Cancer site','cancerSite','select',{options:[{v:'',l:'Not applicable'},...MASTER_VOCAB.cancerSites.map(c=>({v:c,l:c}))],hint:'Column DH'})}
              ${field('ZvAfrika TB grant','zvAfrika','checkbox',{hint:'Column DB - Zorg voor Afrika grant attribution'})}
            </div>
            <div class="grid g2" style="margin-top:8px">
              ${field('Transport cost known at registration (KES)','mTransport','number',{min:0,hint:'Columns EA / EC'})}
              ${field('Medication cost known (KES)','mMedication','number',{min:0,hint:'Column EB'})}
              ${field('Out-patient cost known (KES)','mOutpatient','number',{min:0,hint:'Column ED'})}
              ${field('SHIF contribution known (KES)','mShif','number',{min:0,hint:'Column EE'})}
              ${field('In-patient cost known (KES)','mInpatient','number',{min:0,hint:'Columns EG to EK'})}
            </div>
            <p class="xs muted" style="margin:6px 0 10px">Days in programme, the minimal-care review beyond 183 days, total children, orphan prevention and every cost total are calculated from these fields - they are never typed twice. See <b>Master registry mapping</b> for the full column-by-column map.</p>
          </div>
        </details>
        ${field('I confirmed any shared name / phone match is a different person','distinctPersonConfirmed','checkbox',{})}
        ${field('Consent to record information','consent','checkbox',{})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-ghost" data-act="save-draft" data-form="assessment">${ic('save',14)} Save draft</button>
        <button class="btn btn-primary" data-act="submit-assessment">Create assessment</button>`});
    const all = document.querySelectorAll('.modal-back'); const last = all[all.length-1];
    if(last){ applyDraft('assessment', last); const f=last.querySelector('form'); if(f && loadDraft('assessment')) f.insertAdjacentHTML('afterbegin', draftBanner('assessment')); }
  },
  'submit-assessment':()=>{
    const d=new FormData($('#assessForm'));
    const area = areaObj(d.get('areaId'));
    const plannedDays = +d.get('plannedDays') || 180;
    const natId = String(d.get('nationalId')||'').trim();
    if(!area||!String(d.get('name')||'').trim())return toast('Assessment incomplete','Record the patient name and an authorized ministry area.','err');
    const matches=PMI.look(DB.db,natId);
    if(natId&&matches.level==='national-id'&&matches.matches.length)return toast('Existing identity found','Open the existing assessment or repeat / returning support report. No second identity was created.','warn');
    const possible=[...PMI.look(DB.db,d.get('name')).matches,...PMI.look(DB.db,d.get('phone')).matches];
    if(possible.length&&!d.get('distinctPersonConfirmed'))return toast('Confirm the person','A name / phone match is only a prompt. Open the existing record if this is the same person; otherwise confirm the distinct person checkbox.','warn');
    const p = { id:uid('p'), code:'LOM-'+area.id.slice(0,3).toUpperCase()+'-'+Math.floor(1000+Math.random()*9000),
      name:d.get('name'), sex:d.get('sex')||'', age:d.get('age')===''?null:Number(d.get('age')), nationalId:natId,
      countyId:COUNTIES.find(c=>c.areas.some(a=>a.id===area.id)).id,
      areaId:d.get('areaId'), caregiverId:d.get('caregiverId')||AUTH.user.id, status:'assessment_initiated',
      intake:d.get('intake')||todayISO(), discharge:null, plannedDays, referralEntityId:d.get('referralEntityId'),
      ccc:d.get('ccc')||'', phone:d.get('phone')||'',
      clinical:{diagnosis:d.get('diagnosis')||'',weightKg:null,heightCm:null},
      household:{children:d.get('maleChildren')!==''&&d.get('femaleChildren')!==''?Number(d.get('maleChildren'))+Number(d.get('femaleChildren')):null,
        maleChildren:d.get('maleChildren')===''?null:Number(d.get('maleChildren')),femaleChildren:d.get('femaleChildren')===''?null:Number(d.get('femaleChildren')),
        orphansSupported:null,guardian:''},
      insurance:String(d.get('insurance')||''), spouseId:String(d.get('spouseId')||''),
      visitFrequency:(()=>{const s=String(d.get('schedule')||'');return s==='EW'?'Every week':s==='EOW'?'Every other week':s==='1 Month'?'Once a month':'';})(),
      /* The master registry fields, with the workbook's own derived measures
         calculated here so they can never disagree with the record. */
      master:{
        insurance:String(d.get('insurance')||''), spouseId:String(d.get('spouseId')||''),
        newInMonth:(()=>{const n=new Date(d.get('intake')||todayISO());return n.toLocaleDateString('en-GB',{month:'long'})+"'"+String(n.getFullYear()).slice(2);})(),
        schedule:String(d.get('schedule')||''), bagAtEnrolment:String(d.get('bagCode')||''),
        repeatPatient:d.get('repeatPatient')?'Yes':'', relocated:d.get('relocated')?'Yes':'',
        medicalOnly:d.get('medicalOnly')?'Yes':'', tbType:String(d.get('tbType')||''),
        cancerSite:String(d.get('cancerSite')||''), zvAfrika:d.get('zvAfrika')?'x':'',
        bags:{BG1:String(d.get('bagCode')||'')==='BG1'?1:0, BG2:String(d.get('bagCode')||'')==='BG2'?1:0, SPB:String(d.get('bagCode')||'')==='SPB'?1:0,
          total:['BG1','BG2','SPB'].includes(String(d.get('bagCode')||''))?1:0},
        costs:MASTER_RULES.costs({ medications:d.get('mMedication'), transport:(+d.get('mTransport')||0),
          outpatient:d.get('mOutpatient'), shif:d.get('mShif'), inpatient1:d.get('mInpatient') }),
        minimalCareFlag:'', orphansPrevented:'', becameOrphans:'',
        sourceWorkbook:'LOMAMO C-DIMS registration (master registry blueprint)', sourceSheet:'', sourceRow:null
      },
      consent:{status:d.get('consent')?'granted':'not_requested',scope:'internal',date:todayISO()},
      faithRecord:'not_recorded', docsVerified:false, flags:['duplicate_check_pending'], assessmentKind:'new', assessmentDate:d.get('intake')||dateOnly(new Date()), pdcaStage:'Plan', demo:CARE_REVIEW.synthetic(), createdBy:AUTH.user.id };
  /* Derived on every save, never typed: days in programme and the minimal-care
     flag beyond 183 days (master columns K and H). */
  p.programDays = 0; // Assessment date is not MCM office enrollment / programme start.
  p.master.minimalCareFlag = MASTER_RULES.minimalCareFlag(p.programDays, p.master.newInMonth && p.status==='discharged'? p.master.newInMonth : '');
    clearDraft('assessment');
    DB.db.patients.push(p);
    /* An assessment is not enrolment. The programme clock and review cycle
       start only after the MCM's explicit office decision. */
    AUDIT.append({actor:AUTH.user.id,action:'patient.assessment_initiated',entity:'patient',entityId:p.id,detail:`${p.name} · ${areaName(p.areaId)} · ${plannedDays}d plan`});
    notify(DB.db.users.find(u=>u.roleId==='assistant'&&u.countyId===p.countyId)?.id,'New assessment submitted',p.name+' - awaiting physical form and digitisation','info');
    DB.save(); closeModal(true); toast('Assessment created — not enrolled', 'Awaiting source verification and final MCM office enrollment. No PDCA completion or programme start was invented.','ok'); go('patient',{id:p.id});openFormEditor(Number(p.age)<18?'minor_assessment':'patient_assessment',p.id);
  },
  'submit_form':()=>{},
  'record-visit':(d={})=>{
    if(d.patient)openFormEditor('home_visit',d.patient);
    else openPatientPicker('home_visit');
  },
  'submit-visit':()=>toast('Use the source-mapped visit sheet','Open Record home visit and submit the detailed form for verification. The former short entry is no longer used.','warn'),
  'new-request':(d)=>{
    /* A picker is a list of names. `repo.patientList` is the enumeration grant,
       and offering every enumerated patient as a select option prints each one
       - to accounts that may count those records and open none. Leak 33/34. */
    const ps = repo.patientList(AUTH.user).filter(p=>donorMayNamePatient(AUTH.user,p));
    openModal({title:'Hospital appointment & transport request', sub:'Stage 1 of 7 - the request goes to the Medical Case Manager for clinical decision.',
      body:`<form data-form="request" id="reqForm">
        ${field('Patient','patientId','select',{required:true,value:d.patient,options:ps.map(p=>({v:p.id,l:p.name+' · '+p.code+' · '+areaName(p.areaId)}))})}
        <div class="grid g2">
          ${field('Patient contact','patientContact','text',{placeholder:'e.g. 0700 000 000'})}
          ${field('SHA status','shaStatus','select',{options:[{v:'Active',l:'Active'},{v:'Inactive',l:'Inactive'},{v:'Pending registration',l:'Pending registration'},{v:'Not registered',l:'Not registered'}]})}
          ${field('Chief complaints','chiefComplaints','text',{placeholder:'e.g. Unresolved genital itchiness'})}
          ${field('Facility','facility','select',{options:DB.db.referralEntities.filter(e=>e.status==='verified').map(e=>({v:e.name,l:e.name}))})}
          ${field('Priority','priority','select',{options:[{v:'routine',l:'Routine'},{v:'urgent',l:'Urgent'},{v:'critical',l:'Critical'}]})}
          ${field('Requested appointment date','preferredDate','date',{})}
        </div>
        ${field('Case / action requested at hospital','reason','textarea',{required:true,hint:'e.g. To pick up Cervical Cancer Screening Results'})}
        <div class="divider"></div>
        <div class="bold small" style="margin-bottom:8px">Transport facilitation</div>
        ${field('Transport assistance required','transportRequired','checkbox',{})}
        <div class="grid g2">
          ${field('Journey','journey','text',{value:'Home ↔ Facility'})}
          ${field('Estimated fare (KES)','fare','number',{})}
          ${field('Persons travelling','persons','number',{value:1})}
          ${field('Treatment companion / escort','escort','checkbox',{})}
        </div>
        ${field('Supporting notes','notes','textarea',{})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-request">Submit request</button>`});
  },
  'submit-request':()=>{
    const d=new FormData($('#reqForm'));
    const p=DB.db.patients.find(x=>x.id===d.get('patientId'));
    if(!p) return toast('Patient required','','err');
    const r={ id:uid('hr'), no:'HR-2026-'+Math.floor(1000+Math.random()*9000), patientId:p.id, countyId:p.countyId, areaId:p.areaId,
      requestedBy:AUTH.user.id, submittedAt:todayISO(), patientContact:d.get('patientContact')||p.phone||'', shaStatus:d.get('shaStatus')||'Active', chiefComplaints:d.get('chiefComplaints')||'', reason:d.get('reason'), priority:d.get('priority')||'routine',
      facility:d.get('facility')||'Facility to be confirmed', preferredDate:d.get('preferredDate')||'', status:'submitted',
      transport:{required:!!d.get('transportRequired'),fare:+d.get('fare')||0,persons:+d.get('persons')||1,journey:d.get('journey')||'Home ↔ Facility',escort:!!d.get('escort'),approved:false},
      assignedTo:null, decision:null, clinicalReport:null, expenses:[], notes:d.get('notes')||'', demo:true };
    DB.db.requests.push(r);
    AUDIT.append({actor:AUTH.user.id,action:'hospital.requested',entity:'request',entityId:r.id,detail:r.no+' · '+p.name});
    DB.db.users.filter(u=>u.roleId==='mcm'&&u.countyId===p.countyId).forEach(u=>notify(u.id,'Hospital request submitted',r.no+' - '+p.name+' ('+r.priority+')','warn'));
    clearDraft('request');
    DB.save(); closeModal(true); toast('Request submitted','Awaiting clinical review by the Medical Case Manager.','ok'); go('requests');
  },
  'open-request':(d)=>openRequestModal(d.id),
  /* Existing document metadata remains visible in its scoped record, but no
     browser action may send more bytes to the unauthorised legacy file route. */
  'upload-doc':()=>toast('Document transfer paused',FILEVAULT.unavailableMessage,'warn'),
  'new-pdca':(d)=>ACTIONS['care-review-new'](d),
  'submit-newpdca':()=>toast('Use the editable template','Legacy note-only reports cannot be submitted as reviewed PDCAs.','warn'),
  'discharge-review':()=>{
    const ps=repo.patientList(AUTH.user).filter(p=>p.status==='discharge_recommended');
    /* A modal is a surface. The render sweep cannot reach this one because it
       is built by a click, not by the router, and it printed the patient's name,
       their CareLink code and the clinician's discharge reason to every account
       that may merely list them. Leak 31. `ps` is the enumeration list; the
       modal offers to REVIEW each record, so it may only name the ones the
       reader can actually open. */
    openModal({title:'Discharge recommendations', body: ps.length? table([
      {label:'Patient',render:p=>donorMayNamePatient(AUTH.user,p)
        ?`<div class="cellname">${esc(p.name)}<span class="sm">${esc(p.code)} · ${PAT.days(p)} days</span></div>`
        :`<div class="cellname muted">Not named to this account<span class="sm">${esc(areaName(p.areaId))} · ${PAT.days(p)} days</span></div>`},
      {label:'Reason',render:p=>donorMayNamePatient(AUTH.user,p)
        ?`<span class="small">${esc(p.dischargeRecommendation?.reason||'')}</span>`
        :'<span class="small muted">Withheld with identity</span>'},
      {label:'',cls:'act',render:p=>donorMayNamePatient(AUTH.user,p)
        ?`<button class="btn btn-xs btn-primary" data-act="open-patient" data-id="${esc(p.id)}">Review</button>`
        :'<span class="xs muted">No access</span>'}
    ], ps) : emptyState('No pending recommendations','','check'), footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>`});
  }
};}

function openRequestModal(id){
  const r = DB.db.requests.find(x=>x.id===id);
  if(!r) return;
  /* facility + county scope must be checked before the record is shown */
  const inScope = repo.requests(AUTH.user).some(x=>x.id===r.id);
  if(!inScope){ AUDIT.deny(AUTH.user,'hosp.request.view',{requestId:id},'request outside assigned scope'); return toast('Access denied','This request is outside your authority. The attempt was logged.','err'); }
  const p = repo.patient(AUTH.user, r.patientId);
  if(!p) return toast('Access denied','This request relates to a patient outside your authority.','err');
  const tx = DB.db.transactions.filter(t=>t.requestId===r.id);
  const timeline = [
    {t:'Submitted', d:fmtDateTime(r.submittedAt), done:true},
    {t:'Clinical decision', d:r.decision?`${titleCase(r.decision.note||'Decided')} - ${fmtDateTime(r.decision.at)}`:'Awaiting Medical Case Manager', done:!!r.decision},
    {t:'Assigned to focal person', d:r.assignedTo?userName(r.assignedTo):'Pending', done:!!r.assignedTo},
    {t:'Hospital service', d:r.serviceCompletedAt?fmtDateTime(r.serviceCompletedAt):'Pending', done:!!r.serviceCompletedAt},
    {t:'Financial reconciliation', d:r.reconciledAt?fmtDateTime(r.reconciledAt):'Pending', done:!!r.reconciledAt},
    {t:'Closed', d:r.status==='closed'?'Closed':'Pending', done:r.status==='closed'}
  ];
  openModal({ title:`Hospital request ${r.no}`, sub:`${p.name} · ${areaName(p.areaId)} · ${countyName(r.countyId)}`, wide:true,
    body:`<div class="row" style="margin-bottom:14px">${rBadge(r.status)} ${badge(titleCase(r.priority),r.priority==='critical'?'b-crit':r.priority==='urgent'?'b-warn':'b-neutral')} ${badge(r.facility,'b-neutral')}</div>
      <div class="grid g2" style="gap:18px">
        <div>
          <div class="label">Official Hospital Ministry Request Summary</div>
          <pre style="white-space:pre-wrap;background:var(--bg,#F8FAFC);border:1px solid var(--line,#E2E8F0);padding:11px;border-radius:9px;font-size:12px;line-height:1.6;margin:6px 0 12px">Kindly consider this patient for hospital ministry work at ${esc(r.facility||'JOOTRH')}:
Patient Name: ${esc(p.name)}
Ministry Area: ${esc(areaName(p.areaId))} Ministry
Patient Contact: ${esc(r.patientContact||p.phone||'Not recorded')}
Chief Complaints: ${esc(r.chiefComplaints||r.concerns||'See clinical notes')}
Case: ${esc(r.reason)}
SHA Status: ${esc(r.shaStatus||'Active')}

Requested by ${esc(userName(r.requestedBy))}</pre>
          <dl class="dl" style="margin-top:12px">
            <dt>SHA status</dt><dd>${badge(r.shaStatus||'Active', (r.shaStatus||'Active')==='Active'?'b-ok':'b-warn', false)}</dd>
            <dt>Requested by</dt><dd>${esc(userName(r.requestedBy))}</dd>
            <dt>Submitted</dt><dd>${fmtDateTime(r.submittedAt)}</dd>
            <dt>Preferred date</dt><dd>${fmtDate(r.preferredDate)}</dd>
            <dt>Transport</dt><dd>${r.transport?.required? money(r.transport.fare)+' · '+r.transport.persons+' person(s)'+(r.transport.escort?' + escort':''):'Not requested'}</dd>
          </dl>
          ${r.clinicalReport?`<div class="divider"></div><div class="label">Clinical report</div><p class="small">${esc(r.clinicalReport)}</p>`:''}
          ${r.decision?.reason?`<div class="alert crit" style="margin-top:12px">${ic('alert',17)}<div><b>Decision note</b><span class="small">${esc(r.decision.reason)}</span></div></div>`:''}
          ${tx.length?`<div class="divider"></div><div class="label">Financial records</div>
            ${table([
              {label:'Reference',render:t=>esc(t.no)},
              {label:'Amount',cls:'num',render:t=>money(t.amount)},
              {label:'Receipt',render:t=>t.receipt?badge('Attached','b-ok'):badge('Missing','b-crit')},
              {label:'Status',render:t=>badge(titleCase(t.status),t.status==='reconciled'?'b-ok':'b-warn')}
            ], tx)}`:''}
        </div>
        <div>
          <div class="label">Workflow</div>
          <div class="timeline" style="margin-top:8px">${timeline.map(s=>`<div class="tl-item ${s.done?'done':'pending'}"><div class="t">${esc(s.t)}</div><div class="m">${esc(s.d)}</div></div>`).join('')}</div>
          <div class="divider"></div>
          <div class="row">${workflowActions('request', r, AUTH.user)}</div>
          ${RBAC.has(AUTH.user,'hosp.receipt.review')&&r.status==='completed'?`<button class="btn btn-sm btn-ghost btn-block" style="margin-top:8px" data-act="add-expense" data-id="${r.id}">${ic('receipt',14)} Add expense / receipt</button>`:''}
          ${typeof HOSP_FOLLOWUP!=='undefined' && HOSP_FOLLOWUP.canRecord(AUTH.user) && ['completed','reconciled','closed'].includes(r.status) ? `
            <button class="btn btn-sm btn-primary btn-block" style="margin-top:8px" data-act="open-hosp-followup" data-id="${r.id}">${ic('send',14)} ${r.postFollowUp?'Update Clinic Follow-Up ('+esc(r.postFollowUp.clinic)+')':'Record Post-Visit Clinic Follow-Up (MOPC / GOPC / Physio)'}</button>` : ''}
          ${r.postFollowUp ? `<div class="alert ${r.postFollowUp.hospitalAck?'ok':'info'}" style="margin-top:10px">${ic('hospital',16)}<div>
            <b>Post-Visit Follow-Up: ${esc(r.postFollowUp.clinic)} · ${fmtDate(r.postFollowUp.reviewDate)}</b>
            <span class="small">${esc(r.postFollowUp.targetFacility||r.facility)} - ${esc(r.postFollowUp.feedbackToHospital)}</span>
            ${!r.postFollowUp.hospitalAck && HOSP_FOLLOWUP.canAck(AUTH.user) ? `<div style="margin-top:6px"><button class="btn btn-xs btn-primary" data-act="ack-hosp-followup" data-id="${r.id}">${ic('check',12)} Acknowledge as Hospital Dept</button></div>` : ''}
          </div></div>` : ''}
        </div>
      </div>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>` });
}

function financeActions(){ return {
  'reconcile-tx':(d)=>{
    const t=DB.db.transactions.find(x=>x.id===d.id);
    openModal({title:'Reconcile transaction', sub:t.no, narrow:true, body:`<form data-form="recon" id="reconForm">
      <input type="hidden" name="id" value="${d.id}">
      <dl class="dl"><dt>Amount</dt><dd>${money(t.amount)}</dd><dt>Payee</dt><dd>${esc(t.payee)}</dd>
        <dt>Reference</dt><dd>${esc(t.ref||'-')}</dd><dt>Receipt</dt><dd>${t.receipt?'Attached':'<b style="color:var(--crit)">Missing</b>'}</dd></dl>
      ${field('Receipt reference verified','receiptRef','text',{value:t.ref||''})}
      ${field('Reconciliation note','note','textarea',{})}
      ${!t.receipt?`<div class="alert warn" style="margin-top:8px">${ic('alert',17)}<div><span class="small">This transaction has no receipt attached. Attach evidence before reconciling - or record a documented exception.</span></div></div>`:''}
      ${field('Record as documented exception','exception','checkbox',{})}
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-recon">Reconcile</button>`});
  },
  'submit-recon':()=>{
    const d=new FormData($('#reconForm')); const t=DB.db.transactions.find(x=>x.id===d.get('id'));
    if(!t.receipt && !d.get('exception')) return toast('Receipt required','Attach evidence or record a documented exception.','err');
    t.status='reconciled'; t.reconciledBy=AUTH.user.id; t.reconciledAt=todayISO(); t.reconNote=d.get('note');
    if(d.get('exception')) t.exception=true;
    AUDIT.append({actor:AUTH.user.id,action:'transaction.reconciled',entity:'transaction',entityId:t.id,detail:`${t.no} · ${money(t.amount)}`});
    DB.save(); closeModal(); toast('Transaction reconciled','','ok'); render();
  },
  'add-expense':(d)=>{
    const r=DB.db.requests.find(x=>x.id===d.id);
    openModal({title:'Add expense & receipt', sub:r.no, body:`<form data-form="expense" id="expForm">
      <input type="hidden" name="requestId" value="${d.id}">
      <div class="grid g2">
        ${field('Category','category','select',{options:[{v:'consultation',l:'Consultation'},{v:'entry',l:'Hospital entry / service charge'},{v:'lab',l:'Laboratory'},{v:'medication',l:'Medication'},{v:'treatment',l:'Treatment'},{v:'transport',l:'Transport'},{v:'companion',l:'Treatment companion'}]})}
        ${field('Amount (KES)','amount','number',{required:true})}
        ${field('Date','date','date',{value:dateOnly(new Date())})}
        ${field('Transaction reference','ref','text',{hint:'From the payment confirmation, not a pasted message'})}
        ${field('Payee','payee','text',{})}
        ${field('Budget line','budgetLine','select',{options:BUDGET_CATEGORIES.map(c=>({v:c.id,l:c.name}))})}
      </div>
      ${field('Receipt attached','receipt','checkbox',{})}
      ${field('Notes','note','textarea',{})}
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-expense">Add expense</button>`});
  },
  'submit-expense':()=>{
    const d=new FormData($('#expForm')); const r=DB.db.requests.find(x=>x.id===d.get('requestId'));
    const t={id:uid('tx'),no:'TX-'+Math.floor(4000+Math.random()*5000),patientId:r.patientId,requestId:r.id,countyId:r.countyId,
      category:d.get('category'),amount:+d.get('amount'),currency:'KES',date:d.get('date')||todayISO(),
      payer:'LOMAMO Foundation',payee:d.get('payee')||'-',ref:d.get('ref')||'',budgetLine:d.get('budgetLine')||'other',
      receipt:!!d.get('receipt'),enteredBy:AUTH.user.id,reviewedBy:null,status:'paid',flags:[],note:d.get('note')||'',demo:true};
    DB.db.transactions.push(t);
    AUDIT.append({actor:AUTH.user.id,action:'expense.recorded',entity:'transaction',entityId:t.id,detail:`${t.no} · ${money(t.amount)}`});
    DB.save(); closeModal(); toast('Expense recorded','Awaiting financial reconciliation.','ok'); render();
  },
  'export-finance':()=>{
    const e=REPORTS.expenditure(AUTH.user,{});
    const csv=toCSV(e.rows,[{label:'Category',get:r=>r.cat.name},{label:'Budget',get:r=>r.budget},{label:'Committed',get:r=>r.committed},
      {label:'Paid',get:r=>r.paid},{label:'Reconciled',get:r=>r.reconciled},{label:'Remaining',get:r=>r.remaining}]);
    download('LOMAMO-expenditure-'+new Date().toISOString().slice(0,10)+'.csv',csv);
    AUDIT.append({actor:AUTH.user.id,action:'data.export',entity:'finance',entityId:'expenditure',detail:'Expenditure CSV export'});
    DB.save();
  },
  'edit-budget':()=>{
    openModal({title:'New budget version', body:`<form data-form="budget" id="budForm">
      ${field('County','countyId','select',{options:COUNTIES.map(c=>({v:c.id,l:c.name}))})}
      ${field('Category','line','select',{options:BUDGET_CATEGORIES.map(c=>({v:c.id,l:c.name}))})}
      ${field('Period (YYYY-MM)','period','text',{value:new Date().toISOString().slice(0,7)})}
      ${field('Amount (KES)','amount','number',{required:true})}
      ${field('Reason for change','reason','textarea',{required:true})}
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-budget">Create version</button>`});
  },
  'submit-budget':()=>{
    const d=new FormData($('#budForm'));
    const existing=DB.db.budgets.filter(b=>b.countyId===d.get('countyId')&&b.line===d.get('line')&&b.period===d.get('period'));
    const version=existing.length+1;
    DB.db.budgets.push({id:uid('b'),countyId:d.get('countyId'),line:d.get('line'),amount:+d.get('amount'),period:d.get('period'),
      version,effectiveFrom:dateOnly(new Date()),setBy:AUTH.user.id,demo:true});
    AUDIT.append({actor:AUTH.user.id,action:'budget.versioned',entity:'budget',entityId:d.get('line'),detail:`${d.get('countyId')} ${d.get('period')} v${version} - ${d.get('reason')}`});
    DB.save(); closeModal(); toast('Budget version created','Historical reports retain their original basis.','ok'); render();
  },
  'set-target':()=>{
    /* Authority is checked before the form is offered, and the form only lists
       the levels and counties this account may actually set. */
    const levels = ACCESS.targetLevels(AUTH.user);
    if(!levels.length){
      const r = RBAC.can(AUTH.user,'report.targets.manage',{level:'county',countyId:AUTH.user.countyId});
      return openModal({title:'Targets & baselines', narrow:true, body:alertBox('warn','Your account may not set a target',
        `<span class="small">${esc(r.reason||'Setting a target belongs to the office that owns the level.')}</span>
         <p class="small" style="margin-top:10px">Measurement and target setting are separate duties. An M&amp;E or Data Officer reads targets, reports against them and raises a data-quality exception; the County Office Administrator sets county targets and baselines, a Ministry Area Coordinator proposes area targets, and only the Director, the President or the Chief Program Administrator sets a national target.</p>`),
        footer:`<button class="btn btn-primary" data-act="close-modal">Understood</button>`});
    }
    /* The hosted target ledger currently binds every level to the actor's
       county, including national targets. Do not offer choices it will refuse. */
    const counties = COUNTIES.filter(c=>c.id===AUTH.user.countyId);
    const areas = counties.flatMap(c=>c.areas);
    openModal({title:'Set target or baseline', sub:'Levels available to you: '+levels.map(titleCase).join(', '), body:`<form data-form="target" id="tgtForm">
      ${field('Level','level','select',{options:levels.map(l=>({v:l,l:l==='area'?'Ministry area (proposal)':l==='county'?'County office':'National'}))})}
      ${levels.includes('area')? field('Ministry area (area level only)','areaId','select',{options:areas.filter(a=>AUTH.user.roleId!=='coordinator' || (AUTH.user.areaIds||[]).includes(a.id)).map(a=>({v:a.id,l:a.name}))}):''}
      ${field('County office','countyId','select',{options:counties.map(c=>({v:c.id,l:c.name}))})}
      ${field('Indicator','indicator','select',{options:Object.keys(INDICATORS).map(k=>({v:k,l:INDICATORS[k].l}))})}
      ${field('Period (YYYY-MM)','period','text',{value:new Date().toISOString().slice(0,7)})}
      ${field('Target value','value','number',{required:true})}
      ${field('Basis / note','note','text',{required:true,hint:'Where the figure comes from: a baseline, a board decision or a donor agreement.'})}
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-target">Save target</button>`});
  },
  'submit-target':()=>{
    const d=new FormData($('#tgtForm'));
    const level = String(d.get('level')||'county');
    const countyId = String(d.get('countyId')||AUTH.user.countyId);
    const areaId = String(d.get('areaId')||'');
    /* The gate, not the form, decides. A target is versioned only if the
       account holds the level and the geography it is written for. */
    if(!['national','county','area'].includes(level)) return toast('Target not saved','Choose a valid target level.','err');
    const cap = `report.targets.${level}`;
    const roles = {national:['director','president','program.admin'],county:['countyadmin','director','program.admin'],area:['coordinator','countyadmin','director','program.admin']};
    if(!roles[level].includes(AUTH.user.roleId)) return toast('Target not saved','This office cannot set that target level.','err');
    const denied = AUTH.user.permOverrides?.deny;
    if(Array.isArray(denied) && denied.some(p=>p==='*' || p==='report.*' || p==='report.targets.manage' || p===cap))
      return toast('Target not saved','Target setting is explicitly denied for this account.','err');
    const chk = RBAC.can(AUTH.user, cap, {countyId, areaId, level});
    if(!chk.ok){
      AUDIT.deny(AUTH.user, cap, {countyId, areaId, level}, chk.reason);
      return toast('Target not saved', chk.reason, 'err');
    }
    if(countyId!==AUTH.user.countyId) return toast('Target not saved','Choose your assigned county.','err');
    const county=COUNTIES.find(c=>c.id===countyId);
    if(level==='area' && (!areaId || !county?.areas.some(a=>a.id===areaId)))
      return toast('Choose a ministry area','Choose an area belonging to your county.','err');
    const rawValue=d.get('value');
    const value=Number(rawValue);
    if(rawValue==null || String(rawValue).trim()==='' || !Number.isFinite(value) || value<0)
      return toast('Target not saved','Enter a non-negative target value.','err');
    const v=DB.db.targets.filter(t=>t.countyId===countyId&&(t.areaId||'')===(level==='area'?areaId:'')&&t.indicator===d.get('indicator')&&t.period===d.get('period')).length+1;
    DB.db.targets.push({id:uid('t'),level,countyId,areaId:level==='area'?areaId:'',indicator:d.get('indicator'),period:d.get('period'),
      value,version:v,note:d.get('note'),setBy:AUTH.user.id,setAt:todayISO()});
    AUDIT.append({actor:AUTH.user.id,action:'target.versioned',entity:'target',entityId:d.get('indicator'),
      detail:`${level} level · ${countyName(countyId)}${level==='area'?' · '+areaName(areaId):''} · ${d.get('period')} v${v} = ${d.get('value')} · ${d.get('note')}`});
    DB.save(); closeModal(); toast('Target saved',`${titleCase(level)}-level target versioned and dated.`, 'ok'); render();
  }
};}

function mediaActions(){ return {
  'review-media':(d)=>{
    const doc=DB.db.documents.find(x=>x.id===d.id); if(!doc) return;
    const p=DB.db.patients.find(x=>x.id===doc.patientId);
    const gate=GOV.canPublish(doc);
    openModal({title:'Review media asset', sub:titleCase(doc.kind), body:`
      <div class="grid g2">
        <div><div class="label">Asset</div>
          <div style="height:150px;border-radius:12px;background:repeating-linear-gradient(45deg,#F4F6F9,#F4F6F9 10px,#EDF0F4 10px,#EDF0F4 20px);display:grid;place-items:center;color:var(--muted-2)">${ic('image',34)}</div>
          <div class="xs muted" style="margin-top:6px">No original file is opened or previewed here. This is retained metadata only; secure document storage and publication review are unavailable.</div></div>
        <div><dl class="dl">
          <dt>Patient</dt><dd>${esc(p?.name||'-')}</dd>
          <dt>Classification</dt><dd>${esc(titleCase(doc.classification))}</dd>
          <dt>Consent status</dt><dd>${badge(p?titleCase(p.consent.status):'-',p?.consent.status==='granted'?'b-ok':'b-crit')}</dd>
          <dt>Purposes agreed</dt><dd>${p?GOV.PURPOSES.filter(x=>GOV.purposesOf(p)[x.id]).map(x=>`<span class="consent-purpose on">${esc(x.l)}</span>`).join(' ')||'<span class="muted">None recorded</span>': '-'}</dd>
          <dt>Restricted</dt><dd>${doc.restricted?'Yes':'No'}</dd>
        </dl></div>
      </div>
      <div class="divider"></div>
      ${gate.ok?alertBox('warn','Publication workflow paused','Consent metadata may be complete, but this installation has no approved secure document store, document-level authorization, scanning or publication receipt. No publication decision can be recorded here.'):alertBox('crit','Publication blocked',esc(gate.reason))}
      ${p?`<div class="xs muted" style="margin-top:8px">Purposes on record: ${GOV.PURPOSES.map(x=>`<span class="consent-purpose ${GOV.purposesOf(p)[x.id]?'on':'off'}">${esc(x.l)}</span>`).join(' ')}</div>`:''}
      ${p?`<div class="row" style="margin-top:12px"><button class="btn btn-sm btn-ghost" data-act="edit-consent" data-id="${p.id}">${ic('shield',14)} Open consent record</button></div>`:''}`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>
        <button class="btn btn-primary" disabled>Publication workflow paused</button>`});
  },
  'approve-publish':()=>toast('Publication workflow paused','No publication decision was recorded. Secure document storage, document-level authorization, scanning and an approved publication process are required first.','warn'),
  'reject-publish':()=>toast('Publication workflow paused','No publication decision was recorded. Preserve the existing document reference for an authorized review process.','warn'),
  'view-doc':(d)=>{
    const doc=repo.documents(AUTH.user).find(x=>x.id===d.id);
    if(!doc) return toast('Not available','This document is not available in your current scope.','err');
    const p=DB.db.patients.find(x=>x.id===doc.patientId);
    if(doc.restricted && !RBAC.has(AUTH.user,'patient.view.clinical')) return toast('Restricted','This attachment requires clinical authority.','err');
    const retention=RETENTION_BY_ID[doc.retention || RETENTION_FOR_CLASS[doc.classification]] || RETENTION_BY_ID.standard;
    const stored=doc.fileStored && doc.fileId;
    openModal({title:titleCase(doc.kind), sub:(p?.name||'')+' · '+titleCase(doc.classification), body:`
      ${stored?`<div class="alert warn" style="margin-bottom:10px">${ic('alert',16)}<div><b>Legacy file reference</b>
        <span class="small">${esc(doc.fileName||'Document')} · ${num(Math.round((doc.fileBytes||0)/1024))} KB. The file’s current availability and security have not been verified. The legacy file service does not enforce document-level permissions.</span></div></div>`
      :`<div class="alert warn" style="margin-bottom:10px">${ic('alert',16)}<div><b>No stored file is recorded</b>
        <span class="small">This metadata does not establish that a file is available. Secure upload is not yet configured.</span></div></div>`}
      <dl class="dl">
        <dt>Uploaded</dt><dd>${fmtDate(doc.uploadedAt)} · ${esc(userName(doc.uploadedBy).replace(/^Demo - /,''))}</dd>
        <dt>Classification</dt><dd>${esc(titleCase(doc.classification))}</dd>
        <dt>Retention</dt><dd>${esc(retention.label)}</dd>
        <dt>Retention note</dt><dd>${esc(retention.note)}</dd>
        <dt>Consent</dt><dd>${esc(titleCase(doc.consent||p?.consent?.status||'pending'))}</dd>
      </dl>
      <div class="note" style="margin-top:12px">${ic('lock',14)}<span>This is a metadata view, not a verified file-access audit. Secure document storage and sharing are not yet available.</span></div>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>
        ${stored&&FILEVAULT.available()?`<button class="btn btn-primary" data-act="open-stored-file" data-id="${esc(doc.fileId)}">Open the file</button>`:''}`});
    AUDIT.append({actor:AUTH.user.id,action:'document.viewed',entity:'document',entityId:doc.id,detail:titleCase(doc.kind)}); DB.save();
  },
  'open-stored-file':async (d)=>{
    const doc=repo.documents(AUTH.user).find(x=>x.fileId===d.id);
    if(!doc || (doc.restricted && !RBAC.has(AUTH.user,'patient.view.clinical'))) return toast('Not available','This document is not available in your current scope.','err');
    const result=await FILEVAULT.open(d.id);
    if(!result.ok) return toast('Not opened',result.msg,'err');
    AUDIT.append({actor:AUTH.user.id,action:'document.file_download_started',entity:'file',entityId:d.id,detail:'File download initiated in this browser'});
    DB.save();
  },
  'edit-consent':(d)=>{
    const p=DB.db.patients.find(x=>x.id===d.id);
    if(!p) return toast('Consent record unavailable','That patient is not in the register.','err');
    /* The buttons that reach this action are gated on media.consent.manage;
       the action was not. It prints the person's name and CareLink code and
       their whole consent history - who withdrew what, when, and why - so a
       finance officer who can enumerate the register could read it by id.
       Leak 40. Both conditions are required: the capability to manage consent,
       and the authority to name the person whose consent it is. */
    if(!RBAC.has(AUTH.user,'media.consent.manage')){
      AUDIT.deny(AUTH.user,'media.consent.manage',{patientId:d.id},'no consent capability');
      return toast('Access denied','Your role does not manage consent records.','err');
    }
    if(!donorMayNamePatient(AUTH.user,p)){
      AUDIT.deny(AUTH.user,'consent.view',{patientId:d.id},'patient outside scope');
      return toast('Access denied','This patient is outside the records your account may open.','err');
    }
    const purposes = GOV.purposesOf(p);
    const c = p.consent||{};
    openModal({title:'Consent record', sub:p.name+' · '+p.code, wide:true, body:`<form data-form="consent" id="conForm">
      <input type="hidden" name="id" value="${d.id}">
      <div class="grid g2">
        ${field('Consent status','status','select',{value:c.status||'pending',options:['granted','pending','withdrawn','not_requested'].map(s=>({v:s,l:titleCase(s)}))})}
        ${field('Date recorded','date','date',{value:dateOnly(c.date||new Date())})}
      </div>
      <div class="label" style="margin-top:6px">What the person has agreed to</div>
      <div class="consent-grid">
        ${GOV.PURPOSES.map(x=>`<label class="consent-item ${x.id==='care'?'locked':''}">
          <input type="checkbox" name="purpose_${x.id}" ${purposes[x.id]?'checked':''} ${x.id==='care'?'disabled':''}>
          <div><b>${esc(x.l)}</b><span>${esc(x.note)}</span></div></label>`).join('')}
      </div>
      <div class="alert info" style="margin-top:12px">${ic('info',17)}<div><b>Withdrawal is a decision, not a deletion</b>
        <span class="small">Unticking a purpose records the withdrawal, the date, your name and the reason. Any approved story or photograph under that purpose is pulled from publication immediately. The clinical record itself is never deleted.</span></div></div>
      ${field('Reason for withdrawal (required if a purpose is removed)','note','textarea',{hint:'In the person\'s own words where possible'})}
      ${c.history?.length?`<details style="margin-top:6px"><summary class="small">Consent history (${c.history.length})</summary><div class="col" style="gap:4px;margin-top:8px">${c.history.slice().reverse().map(h=>`<div class="xs muted">${fmtDate(h.at)} · ${esc(h.action)}${h.purpose?' · '+esc(titleCase(h.purpose)):''} · ${esc(h.reason||'')} · ${esc(userName(h.by))}</div>`).join('')}</div></details>`:''}
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-consent">Save consent record</button>`});
  },
  'submit-consent':()=>{
    const d=new FormData($('#conForm')); const p=DB.db.patients.find(x=>x.id===d.get('id'));
    if(!p) return;
    const before = GOV.purposesOf(p);
    const next = {};
    GOV.PURPOSES.forEach(x=>{ next[x.id] = x.id==='care' ? true : d.get('purpose_'+x.id)==='on'; });
    const removed = Object.keys(next).filter(k=>before[k] && !next[k]);
    if(removed.length && String(d.get('note')||'').trim().length<8){
      return toast('Reason required','Record why consent is being withdrawn for '+removed.map(titleCase).join(', ')+'. The reason is part of the record.','err');
    }
    p.consent = p.consent||{};
    p.consent.purposes = next;
    p.consent.status = d.get('status');
    p.consent.date = d.get('date');
    p.consent.note = d.get('note')||'';
    p.consent.scope = next.storytelling? 'storytelling' : next.donor? 'donor_report' : 'internal';
    p.consent.history = [...(p.consent.history||[]), {at:todayISO(), by:AUTH.user.id, action:'updated', purpose:removed.join(', ')||'none', reason:d.get('note')||'', status:d.get('status')}];
    AUDIT.append({actor:AUTH.user.id,action:'consent.updated',entity:'patient',entityId:p.id,
      detail:`Status ${d.get('status')}${removed.length?'; withdrawn: '+removed.join(', '):'; purposes confirmed'}`});
    if(removed.length){
      p.consent.withdrawnAt = todayISO();
      p.consent.withdrawnPurposes = [...new Set([...(p.consent.withdrawnPurposes||[]), ...removed])];
      DB.db.documents.filter(x=>x.patientId===p.id && ['approved','pending_review'].includes(x.publication))
        .filter(x=>removed.includes('storytelling')||removed.includes('photography'))
        .forEach(x=>{ x.publication='withdrawn'; x.publicationWithdrawnAt=todayISO(); x.publicationWithdrawnReason=d.get('note'); });
    }
    DB.save(); closeModal(true); toast('Consent updated', removed.length?'Withdrawal recorded and publication blocked.':'Purposes recorded against the patient.','ok'); render();
  }
};}

function peopleActions(){ return {
  /* ---------- Monthly work plans ---------- */
  'workplan-edit':(d)=>{
    const period = d.period || WORKPLAN.nextPeriod();
    const existing = DB.db.workPlans.find(w=>w.userId===AUTH.user.id&&w.period===period);
    const objs = existing?.objectives||[{text:'',measure:'',target:''}];
    const emp = DB.db.employees.find(e=>e.userId===AUTH.user.id);
    const supervisors = DB.db.users.filter(u=>['depthead','coordinator','countyadmin','director','hr'].includes(u.roleId) && u.id!==AUTH.user.id);
    openModal({title:(existing?'Edit':'Prepare')+' work plan', sub:WORKPLAN.label(period)+' · due '+fmtDate(WORKPLAN.dueDate(WORKPLAN.period())), wide:true, body:`
      <form data-form="workplan" id="wpForm">
        <input type="hidden" name="period" value="${esc(period)}">
        ${existing?`<div class="alert warn">${ic('info',17)}<div><b>This plan is version ${existing.version} and is ${esc(existing.status)}</b>
          <span class="small">Saving changes after approval creates version ${existing.version+1} and returns it for approval again. The agreed version stays in the record.</span></div></div>`:''}
        <div class="grid g2">
          ${field('Supervisor','supervisorId','select',{required:true,value:existing?.supervisorId||emp?.supervisorId||'',options:supervisors.map(u=>({v:u.id,l:u.name+' · '+(roleObj(u.roleId)?.name||'')}))})}
          ${field('Focus for the month','focus','text',{value:existing?.focus||'',hint:'One sentence: the single most important outcome'})}
        </div>
        <div class="label" style="margin-top:10px">Objectives</div>
        <div class="col" style="gap:10px">
          ${[0,1,2].map(i=>`<div class="obj-row">
            <div class="obj-n">${i+1}</div>
            <div class="grow"><input class="input" name="obj_text_${i}" placeholder="What you will achieve, in plain words" value="${esc(objs[i]?.text||'')}">
              <div class="grid g2" style="margin-top:6px">
                <input class="input" name="obj_measure_${i}" placeholder="How it will be measured" value="${esc(objs[i]?.measure||'')}">
                <input class="input" name="obj_target_${i}" placeholder="Target (number or date)" value="${esc(objs[i]?.target||'')}">
              </div></div></div>`).join('')}
        </div>
        ${field('Support needed from the Foundation','support','textarea',{value:existing?.support||'',hint:'Transport, budget, equipment, another person\'s time'})}
        ${field('Risks or dependencies','risks','textarea',{value:existing?.risks||''})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-ghost" data-act="save-draft" data-form="workplan">${ic('save',14)} Save draft</button>
        <button class="btn btn-primary" data-act="submit-workplan" data-period="${esc(period)}">Submit for approval</button>`});
  },
  'submit-workplan':(d)=>{
    const f=$('#wpForm'); if(!f) return;
    const fd=new FormData(f);
    const period=fd.get('period');
    const objectives=[0,1,2].map(i=>({text:String(fd.get('obj_text_'+i)||'').trim(), measure:String(fd.get('obj_measure_'+i)||'').trim(), target:String(fd.get('obj_target_'+i)||'').trim()})).filter(o=>o.text);
    if(!objectives.length) return toast('Add at least one objective','A plan with no objective cannot be approved.','err');
    const incomplete = objectives.find(o=>!o.measure||!o.target);
    if(incomplete) return toast('Every objective needs a measure and a target','"'+incomplete.text.slice(0,50)+'" has no measure or target.','err');
    const now = new Date();
    const late = now > WORKPLAN.dueDate(WORKPLAN.period()) && period===WORKPLAN.nextPeriod();
    let plan = DB.db.workPlans.find(w=>w.userId===AUTH.user.id&&w.period===period);
    if(plan){
      plan.objectives=objectives; plan.focus=fd.get('focus'); plan.support=fd.get('support'); plan.risks=fd.get('risks');
      plan.supervisorId=fd.get('supervisorId'); plan.version+=1; plan.status='submitted';
      plan.history=[...(plan.history||[]), {at:todayISO(), by:AUTH.user.id, action:'resubmitted', version:plan.version}];
    } else {
      plan={ id:uid('wp'), userId:AUTH.user.id, period, objectives, focus:fd.get('focus'), support:fd.get('support'),
        risks:fd.get('risks'), supervisorId:fd.get('supervisorId'), status:'submitted', version:1,
        submittedAt:new Date().toISOString(), late, history:[{at:todayISO(), by:AUTH.user.id, action:'submitted', version:1}] };
      DB.db.workPlans.push(plan);
    }
    clearDraft('workplan');
    AUDIT.append({actor:AUTH.user.id,action:'workplan.submitted',entity:'workplan',entityId:plan.id,
      detail:`${WORKPLAN.label(period)} · version ${plan.version}${late?' · late':''}`});
    DB.save(); closeModal(true);
    toast(late?'Plan submitted late':'Plan submitted','Your supervisor has been notified.','warn');
    render();
  },
  'workplan-view':(d)=>{
    const w=DB.db.workPlans.find(x=>x.id===d.id); if(!w) return;
    openModal({title:'Work plan', sub:`${userName(w.userId)} · ${WORKPLAN.label(w.period)} · version ${w.version}`, wide:true, body:`
      <div class="row" style="gap:8px;margin-bottom:12px">${badge(titleCase(w.status), w.status==='approved'?'b-ok':w.status==='returned'?'b-crit':'b-warn')}
        ${w.late?badge('Submitted late','b-warn','nodot'):''}
        <span class="chip">Supervisor: ${esc(userName(w.supervisorId))}</span></div>
      ${w.focus?`<p style="font-size:14px">${esc(w.focus)}</p>`:''}
      <div class="col" style="gap:10px">${w.objectives.map((o,i)=>`<div class="obj-row"><div class="obj-n">${i+1}</div>
        <div><b style="font-size:13.5px">${esc(o.text)}</b><div class="xs muted">Measured by ${esc(o.measure)} · target ${esc(o.target)}</div></div></div>`).join('')}</div>
      ${w.support?`<div class="divider"></div><div class="label">Support needed</div><p class="small">${esc(w.support)}</p>`:''}
      ${w.risks?`<div class="label">Risks</div><p class="small">${esc(w.risks)}</p>`:''}
      ${w.decisionNote?`<div class="alert ${w.status==='returned'?'crit':'ok'}" style="margin-top:10px">${ic('info',17)}<div><b>Supervisor note</b><span class="small">${esc(w.decisionNote)}</span></div></div>`:''}
      <div class="divider"></div>
      <div class="label">History</div>
      <div class="col" style="gap:4px">${(w.history||[]).map(h=>`<div class="xs muted">${fmtDateTime(h.at)} · ${esc(h.action)} · version ${h.version} · ${esc(userName(h.by))}</div>`).join('')}</div>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>`});
  },
  'workplan-approve':(d)=>{
    const w=DB.db.workPlans.find(x=>x.id===d.id); if(!w) return;
    w.status='approved'; w.approvedAt=new Date().toISOString(); w.approvedBy=AUTH.user.id;
    w.history=[...(w.history||[]), {at:todayISO(), by:AUTH.user.id, action:'approved', version:w.version}];
    AUDIT.append({actor:AUTH.user.id,action:'workplan.approved',entity:'workplan',entityId:w.id,detail:WORKPLAN.label(w.period)+' v'+w.version});
    DB.save(); toast('Plan approved','The objectives become the basis of the month-end review.','ok'); render();
  },
  'workplan-return':(d)=>{
    const w=DB.db.workPlans.find(x=>x.id===d.id); if(!w) return;
    openModal({title:'Return for revision', sub:`${userName(w.userId)} · ${WORKPLAN.label(w.period)}`, narrow:true,
      body:`<form data-form="workplan-return" id="wprForm"><input type="hidden" name="id" value="${w.id}">
        ${field('What must change','note','textarea',{required:true,hint:'Specific and actionable. The person must know what to fix.'})}</form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="submit-workplan-return">Return plan</button>`});
  },
  'submit-workplan-return':()=>{
    const fd=new FormData($('#wprForm')); const w=DB.db.workPlans.find(x=>x.id===fd.get('id'));
    if(!w) return;
    w.status='returned'; w.decisionNote=fd.get('note'); w.returnedAt=new Date().toISOString(); w.returnedBy=AUTH.user.id;
    w.history=[...(w.history||[]), {at:todayISO(), by:AUTH.user.id, action:'returned', version:w.version, note:fd.get('note')}];
    AUDIT.append({actor:AUTH.user.id,action:'workplan.returned',entity:'workplan',entityId:w.id,detail:fd.get('note')});
    DB.save(); closeModal(true); toast('Returned for revision','The person has been notified with your reason.','warn'); render();
  },
  /* Leave actions live in office_actions.js and are merged at the foot of
     this file. They compute coverage; they are not a status field. */
  'edit-staff':(d)=>{
    const e=DB.db.employees.find(x=>x.id===d.id); if(!e) return;
    openModal({title:'Edit staff record', sub:e.name, body:`<form data-form="editstaff" id="esForm">
      <input type="hidden" name="id" value="${e.id}">
      <div class="grid g2">
        ${field('Full name','name','text',{value:e.name,required:true})}
        ${field('Job designation','role','text',{value:e.role,required:true})}
        ${field('Department','dept','select',{value:e.dept,options:DEPARTMENTS.map(d=>({v:d.id,l:d.name}))})}
        ${field('County office','county','select',{value:e.county,options:COUNTIES.map(c=>({v:c.id,l:c.name}))})}
        ${field('Contract','contract','select',{value:e.contract,options:[{v:'permanent',l:'Permanent'},{v:'casual',l:'Casual'},{v:'contract',l:'Fixed-term'}]})}
        ${field('Status','status','select',{value:e.status,options:['active','suspended','ended'].map(x=>({v:x,l:titleCase(x)}))})}
        ${field('Annual leave entitlement','annualEntitlement','number',{value:e.annualEntitlement})}
        ${field('Casual leave entitlement','casualEntitlement','number',{value:e.casualEntitlement||3})}
      </div>
      ${field('Reason for change','reason','textarea',{required:true,hint:'Recorded in the audit trail'})}
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-editstaff">Save changes</button>`});
  },
  'submit-editstaff':()=>{
    const d=new FormData($('#esForm')); const e=DB.db.employees.find(x=>x.id===d.get('id'));
    if(!e) return;
    const before={role:e.role,dept:e.dept,status:e.status,contract:e.contract};
    e.name=d.get('name'); e.role=d.get('role'); e.dept=d.get('dept'); e.county=d.get('county');
    e.contract=d.get('contract'); e.status=d.get('status');
    e.annualEntitlement=+d.get('annualEntitlement')||0; e.casualEntitlement=+d.get('casualEntitlement')||0;
    AUDIT.append({actor:AUTH.user.id,action:'staff.updated',entity:'employee',entityId:e.id,
      detail:`${e.name} - ${d.get('reason')}`, before:JSON.stringify(before),
      after:JSON.stringify({role:e.role,dept:e.dept,status:e.status,contract:e.contract})});
    DB.save(); closeModal(); toast('Staff record updated',e.name,'ok'); render();
  },
  'add-staff':()=>{
    openModal({title:'Add staff member', body:`<form data-form="staff" id="stfForm">
      <div class="grid g2">
        ${field('Full name','name','text',{required:true})}
        ${field('Job designation','role','text',{required:true})}
        ${field('Department','dept','select',{options:DEPARTMENTS.map(d=>({v:d.id,l:d.name}))})}
        ${field('County office','county','select',{options:COUNTIES.map(c=>({v:c.id,l:c.name}))})}
        ${field('Contract','contract','select',{options:[{v:'permanent',l:'Permanent'},{v:'casual',l:'Casual'},{v:'contract',l:'Fixed-term'}]})}
        ${field('Start date','start','date',{})}
      </div>
      ${field('Annual leave entitlement (days)','annualEntitlement','number',{value:15})}
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-staff">Add staff</button>`});
  },
  'submit-staff':()=>{
    const d=new FormData($('#stfForm'));
    DB.db.employees.push({id:uid('emp'),name:d.get('name'),role:d.get('role'),dept:d.get('dept'),county:d.get('county'),
      contract:d.get('contract'),start:d.get('start'),annualEntitlement:+d.get('annualEntitlement')||15,casualEntitlement:3,
      leaveTaken:0,status:'active',demo:true});
    AUDIT.append({actor:AUTH.user.id,action:'staff.created',entity:'employee',entityId:d.get('name'),detail:d.get('role')});
    DB.save(); closeModal(); toast('Staff record created','','ok'); render();
  },
  'log-trip':()=>{
    openModal({title:'Log trip', narrow:true, body:`<form data-form="trip" id="tripForm">
      ${field('Vehicle','vehicleId','select',{options:DB.db.vehicles.map(v=>({v:v.id,l:v.reg+' · '+v.model}))})}
      ${field('Date','date','date',{value:dateOnly(new Date())})}
      ${field('Purpose','purpose','textarea',{required:true})}
      <div class="grid g2">${field('Distance (km)','km','number',{})}${field('Fuel cost (KES)','fuel','number',{})}</div>
      ${field('Driver','driver','text',{})}
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-trip">Save trip</button>`});
  },
  'submit-trip':()=>{
    const d=new FormData($('#tripForm')); const v=DB.db.vehicles.find(x=>x.id===d.get('vehicleId'));
    DB.db.trips.push({id:uid('tr'),vehicleId:d.get('vehicleId'),countyId:v.countyId,date:d.get('date'),purpose:d.get('purpose'),
      km:+d.get('km')||0,fuel:+d.get('fuel')||0,driver:d.get('driver')||v.driver,demo:true});
    if(v) v.odometer += (+d.get('km')||0);
    AUDIT.append({actor:AUTH.user.id,action:'trip.logged',entity:'vehicle',entityId:v.id,detail:d.get('purpose')});
    DB.save(); closeModal(); toast('Trip logged','','ok'); render();
  },
  'edit-area':(d)=>{
    const a=areaObj(d.id); const c=COUNTIES.find(x=>x.areas.some(y=>y.id===d.id));
    openModal({title:'Edit ministry area', narrow:true, body:`<form data-form="area" id="areaForm">
      <input type="hidden" name="id" value="${d.id}">
      ${field('Name','name','text',{value:a.name,required:true})}
      ${field('County office','county','text',{value:c.name})}
      ${field('Classification','cls','select',{value:a.cls,options:[{v:'urban',l:'Urban / slum-based'},{v:'village',l:'Village-based'}]})}
      <div class="hint">Classification is a configurable attribute, never hard-coded into application logic.</div>
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-area">Save changes</button>`});
  },
  'submit-area':()=>{
    const d=new FormData($('#areaForm')); const a=areaObj(d.get('id'));
    const before=a.cls; a.name=d.get('name'); a.cls=d.get('cls');
    AUDIT.append({actor:AUTH.user.id,action:'org.area_updated',entity:'area',entityId:a.id,detail:`${before} → ${a.cls}`});
    DB.save(); closeModal(); toast('Ministry area updated','','ok'); render();
  },
  'add-area':(d)=>{
    openModal({title:'Add ministry area', narrow:true, body:`<form data-form="newarea" id="naForm">
      <input type="hidden" name="county" value="${d.county}">
      ${field('Name','name','text',{required:true})}
      ${field('Classification','cls','select',{options:[{v:'urban',l:'Urban / slum-based'},{v:'village',l:'Village-based'}]})}
      <div class="hint">Verify against the current organogram before importing field data.</div>
    </form>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-newarea">Add area</button>`});
  },
  'submit-newarea':()=>{
    const d=new FormData($('#naForm')); const c=COUNTIES.find(x=>x.id===d.get('county'));
    const id=d.get('name').toLowerCase().replace(/[^a-z]/g,'').slice(0,12)+Math.floor(Math.random()*99);
    c.areas.push({id,name:d.get('name'),cls:d.get('cls')});
    AUDIT.append({actor:AUTH.user.id,action:'org.area_added',entity:'area',entityId:id,detail:d.get('name')});
    DB.save(); closeModal(); toast('Ministry area added',d.get('name'),'ok'); render();
  }
};}

function systemActions(){ return {
  'new-account':()=>{
    openModal({title:'Request a new account', sub:'A request does not grant access. Approval by the County Office Administrator is required.',
      body:`<form data-form="account" id="accForm">
        ${field('Full name','name','text',{required:true})}
        ${field('Job designation','jobTitle','text',{required:true,hint:'Official position, distinct from account type'})}
        ${field('Account type (role)','roleId','select',{required:true,options:ROLES.filter(r=>r.id!=='chief').map(r=>({v:r.id,l:r.name}))})}
        ${field('Department','departmentId','select',{options:DEPARTMENTS.map(d=>({v:d.id,l:d.name}))})}
        ${field('County office','countyId','select',{required:true,options:COUNTIES.map(c=>({v:c.id,l:c.name}))})}
        ${field('Ministry areas (if field role)','areas','text',{hint:'Comma-separated area IDs, e.g. nyalenda, manyatta'})}
        ${field('Reporting officer','reportsTo','select',{options:DB.db.users.map(u=>({v:u.id,l:u.name}))})}
        ${field('Justification','justification','textarea',{required:true})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-account">Submit request</button>`});
  },
  'submit-account':()=>{
    const d=new FormData($('#accForm'));
    const a={id:uid('ac'),name:d.get('name'),jobTitle:d.get('jobTitle'),roleId:d.get('roleId'),departmentId:d.get('departmentId'),
      countyId:d.get('countyId'),areaIds:(d.get('areas')||'').split(',').map(s=>s.trim()).filter(Boolean),
      reportsTo:d.get('reportsTo'),justification:d.get('justification'),requestedBy:AUTH.user.id,requestedAt:todayISO(),
      status:'submitted',demo:true};
    DB.db.accountRequests.push(a);
    AUDIT.append({actor:AUTH.user.id,action:'account.requested',entity:'account',entityId:a.id,detail:a.name+' · '+a.roleId});
    DB.db.users.filter(u=>u.roleId==='countyadmin'&&u.countyId===a.countyId).forEach(u=>notify(u.id,'Account request',a.name+' - '+a.jobTitle,'info'));
    DB.save(); closeModal(); toast('Account request submitted','Awaiting County Office Administrator approval.','ok'); render();
  },
  /* APPROVING AN ACCOUNT IS NOT A VIEW ACTION.

     Both this and 'submit-account-decision' below were unguarded. The approval
     screen is only *offered* to an administrator, but an action is not protected
     by the button that draws it: any caller that can reach the action can run it,
     and a caregiver - who holds neither `user.view` nor `user.approve` - could
     open a request and approve it, minting an active account. Measured, not
     assumed: 93 accounts before, 94 after, the request moved to approved.

     The real approval path ('county-approve-req') was always guarded with
     `user.approve`. These two now enforce the same bar, and the refusal is
     recorded rather than silent. */
  'review-account':(d)=>{
    const actor=AUTH.user;
    if(!actor || !RBAC.has(actor,'user.approve')){ AUDIT.deny(actor,'user.approve',{requestId:d&&d.id},'account approval review'); return toast('Unauthorised','Recording an account decision needs approval authority.','err'); }
    const a=DB.db.accountRequests.find(x=>x.id===d.id); if(!a) return;
    openModal({title:'Review account request', sub:a.name, body:`
      <dl class="dl">
        <dt>Job designation</dt><dd>${esc(a.jobTitle)}</dd>
        <dt>Account type</dt><dd>${esc(roleObj(a.roleId)?.name||a.roleId)}</dd>
        <dt>Department</dt><dd>${esc(deptName(a.departmentId))}</dd>
        <dt>County</dt><dd>${esc(countyName(a.countyId))}</dd>
        <dt>Ministry areas</dt><dd>${esc((a.areaIds||[]).map(areaName).join(', ')||'-')}</dd>
        <dt>Requested by</dt><dd>${esc(userName(a.requestedBy))}</dd>
        <dt>Justification</dt><dd style="max-width:60%">${esc(a.justification)}</dd>
      </dl>
      <div class="divider"></div>
      <div class="alert info">${ic('info',17)}<div><b>Least privilege</b><span class="small">The account will receive only the capabilities of the selected role template, restricted to ${esc(countyName(a.countyId))}${(a.areaIds||[]).length?' and '+a.areaIds.map(areaName).join(', '):''}.</span></div></div>
      <form data-form="approveaccount" id="aaForm" style="margin-top:12px"><input type="hidden" name="id" value="${d.id}">
        ${field('Decision','decision','select',{options:[{v:'approved',l:'Approve'},{v:'rejected',l:'Reject'}]})}
        ${field('Note','note','textarea',{})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-account-decision">Record decision</button>`});
  },
  'submit-account-decision':async()=>{
    const actor=AUTH.user;
    if(!actor || !RBAC.has(actor,'user.approve')){ AUDIT.deny(actor,'user.approve',{},'account decision submission'); return toast('Unauthorised','Recording an account decision needs approval authority.','err'); }
    const d=new FormData($('#aaForm')); const a=DB.db.accountRequests.find(x=>x.id===d.get('id'));
    if(!a) return;
    /* An approval that would create an account is refused unless the same
       authority that guards the county path is held. Belt and braces: the check
       above is the gate, this is the invariant at the point of creation. */
    if(d.get('decision')==='approved' && !RBAC.has(actor,'user.approve')){
      AUDIT.deny(actor,'user.approve',{requestId:a.id},'account creation'); return; }
    a.status=d.get('decision'); a.reviewedBy=AUTH.user.id; a.reviewedAt=todayISO(); a.note=d.get('note');
    if(d.get('decision')==='approved'){
      const username=(a.name||'user').toLowerCase().replace(/[^a-z ]/g,'').split(' ').filter(Boolean).slice(0,2).join('.')+'.'+a.roleId;
      const salt=newSalt(); let temp='DIMS-'+Math.random().toString(36).slice(2,8).toUpperCase()+'!9a';
      const newId=uid('u');
      const isDemoInstall = !(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated());
      DB.db.users.push({ id:newId, name:a.name, username, roleId:a.roleId, jobTitle:a.jobTitle, departmentId:a.departmentId,
        countyId:a.countyId, areaIds:a.areaIds||[], reportsTo:a.reportsTo, status:'active', active:true, createdBy:a.requestedBy,
        approvedBy:AUTH.user.id, created:todayISO(), salt, hash:strongHash(temp,salt), mustChange:true, demo:isDemoInstall });
      a.generatedUsername=username;
      AUDIT.append({actor:AUTH.user.id,action:'account.created',entity:'user',entityId:username,detail:a.name+' · '+a.roleId});
      DB.save();
      /* The sheet below says "the password is shown once, here, and is never
         stored in readable form". That was only true of this browser: the server
         minted its own temporary password and returned it, and the response was
         discarded, so the person was given one password while the account held
         another. The response is now read, and what it states is what is printed.
         If the call fails the sheet says so rather than implying the account is
         ready on the shared service. */
      let sharedNote = '';
      if(typeof SYNC!=='undefined' && SYNC.available && SYNC.available() && SYNC.sessionToken){
        try{
          const r = await SYNC._json('api/credentials/provision', {
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body: JSON.stringify({ id:newId, username, name:a.name, roleId:a.roleId, countyId:a.countyId, password:temp, mustChange:true })
          });
          const issuedRow = r && r.body && Array.isArray(r.body.issued)
            ? r.body.issued.find(x=>String(x.username||'').toLowerCase()===String(username).toLowerCase()) : null;
          if(r && r.ok && issuedRow && issuedRow.password){
            /* Prefer the server's answer: it is the password the account holds. */
            if(issuedRow.password !== temp){
              temp = issuedRow.password;
              sharedNote = 'The shared service issued a different temporary password from the one this page proposed. The password below is the one the account holds and the one that works; it is shown here once.';
            }
          } else {
            sharedNote = (r && r.body && r.body.error) || 'The shared service did not confirm this account. It exists on this device only until the service accepts it.';
          }
        }catch(_e){
          sharedNote = 'The shared service could not be reached, so this account exists on this device only. Do not give this sheet to the staff member until it is confirmed online.';
        }
      }
      closeModal();
      openModal({title:'Account approved - onboarding sheet', narrow:true, body:`
        <div class="alert ok">${ic('check',17)}<div><b>Account created</b><span class="small">The password is shown once, here, and is never stored in readable form.</span></div></div>
        ${sharedNote?`<div class="alert warn">${ic('alert',17)}<div><b>Check this before printing</b><span class="small">${esc(sharedNote)}</span></div></div>`:''}
        <dl class="dl" style="margin-top:14px">
          <dt>Username</dt><dd class="mono">${esc(username)}</dd>
          <dt>Temporary password</dt><dd class="mono">${esc(temp)}</dd>
          <dt>Role</dt><dd>${esc(roleObj(a.roleId)?.name)}</dd>
          <dt>County</dt><dd>${esc(countyName(a.countyId))}</dd>
        </dl>
        <div class="note" style="margin-top:12px">${ic('info',14)}<span>Print this sheet for the staff member. They must change the password at first sign-in.</span></div>`,
        footer:`<button class="btn btn-primary" data-act="print">Print sheet</button><button class="btn btn-ghost" data-act="close-modal">Done</button>`});
      render();
      return;
    }
    AUDIT.append({actor:AUTH.user.id,action:'account.rejected',entity:'account',entityId:a.id,detail:d.get('note')||''});
    DB.save(); closeModal(); toast('Decision recorded','','ok'); render();
  },
  'manage-user':(d)=>{
    const u=DB.db.users.find(x=>x.id===d.id);
    openModal({title:u.name, sub:`${roleObj(u.roleId)?.name} · ${countyName(u.countyId)}`, body:`
      <dl class="dl"><dt>Username</dt><dd class="mono">${esc(u.username)}</dd><dt>Department</dt><dd>${esc(deptName(u.departmentId))}</dd>
      <dt>Ministry areas</dt><dd>${esc((u.areaIds||[]).map(areaName).join(', ')||'-')}</dd>
      <dt>Status</dt><dd>${badge(titleCase(u.status),u.status==='active'?'b-ok':'b-warn')}</dd>
      <dt>Last login</dt><dd>${u.lastLogin?fmtDateTime(u.lastLogin):'never'}</dd></dl>
      <div class="divider"></div>
      <form data-form="manageuser" id="muForm"><input type="hidden" name="id" value="${d.id}">
        ${field('Account status','status','select',{value:u.status,options:['active','suspended','deactivated'].map(s=>({v:s,l:titleCase(s)}))})}
        ${field('Reason','reason','textarea',{required:true})}
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="submit-manageuser">Apply</button>`});
  },
  'submit-manageuser':()=>{
    const d=new FormData($('#muForm')); const u=DB.db.users.find(x=>x.id===d.get('id'));
    const before=u.status; u.status=d.get('status');
    AUDIT.append({actor:AUTH.user.id,action:'account.status_changed',entity:'user',entityId:u.id,detail:before+' → '+u.status+' - '+d.get('reason')});
    DB.save(); closeModal(); toast('Account updated','','ok'); render();
  },
  'create-backup':()=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','Hosted browser backup creation is paused; existing stored copies are preserved.','err');return;}
    const b = BACKUP.create(AUTH.user,'Manual backup');
    toast('Backup taken', b.id+' · Validate it before relying on it','ok'); render();
  },
  'backup-validate':(d)=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const v = BACKUP.validate(AUTH.user, d.id);
    toast(v.ok?'Validation passed':'Validation failed',
      v.ok?'Every structural check passed. Continue to the migration plan.':v.checks.filter(c=>!c.ok).map(c=>c.name).join('; '),
      v.ok?'ok':'err');
    render();
  },
  'backup-plan':(d)=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const m = BACKUP.plan(AUTH.user, d.id);
    if(!m) return;
    toast(m.ok?'Migration plan prepared':'Cannot plan', m.ok? m.steps.length+' steps listed for review':'Validate the copy first', m.ok?'ok':'err');
    render();
  },
  'backup-verify':(d)=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const v = BACKUP.verify(AUTH.user, d.id);
    toast(v.ok?'Rehearsal passed':'Rehearsal failed',
      v.ok?'The restore was rehearsed in isolation. The live database was not touched.':v.checklist.filter(c=>!c.ok).map(c=>c.name).join('; '),
      v.ok?'ok':'err');
    render();
  },
  'backup-activate':(d)=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const r = BACKUP.requestActivation(AUTH.user, d.id);
    if(!r.ok) return toast('Cannot request activation', r.msg, 'err');
    toast('Activation requested','A second authorised signature is required before anything is restored.','warn');
    render();
  },
  'backup-execute':(d)=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const b = DB.db.backups.find(x=>x.id===d.b);
    if(!b) return;
    openModal({title:'Execute the restore', narrow:true, body:`
      <div class="alert crit">${ic('alert',18)}<div><b>This replaces live records</b>
        <span class="small">Every patient, clinical, care, hospital, finance, HR and fleet record will be replaced by the copy <span class="mono">${esc(b.id)}</span> taken ${fmtDateTime(b.at)}. An automatic pre-restore snapshot will be kept. Accounts and the audit trail are not affected.</span></div></div>
      <p class="small muted">Type the backup identifier to confirm.</p>
      <form data-form="restore-exec" id="restoreForm"><input type="hidden" name="approvalId" value="${esc(d.id)}"><input type="hidden" name="backupId" value="${esc(b.id)}">
        ${field('Backup identifier','confirm','text',{required:true,hint:'Exactly as shown above'})}</form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-danger" data-act="submit-restore" data-approval="${esc(d.id)}" data-backup="${esc(b.id)}">Restore records</button>`});
  },
  'submit-restore':(d)=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const f=$('#restoreForm'); if(!f) return;
    const dd=new FormData(f);
    const b = DB.db.backups.find(x=>x.id===dd.get('backupId'));
    if(!b || dd.get('confirm')!==b.id) return toast('Not executed','The identifier does not match. Nothing was restored.','err');
    const r = BACKUP.activate(AUTH.user, d.approval);
    if(!r.ok) return toast('Restore refused', r.msg, 'err');
    closeModal(true); toast('Restore completed','Pre-restore snapshot '+r.preRestore.id+' retained.','ok');
    render();
  },
  'backup-report':(d)=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const b = DB.db.backups.find(x=>x.id===d.id);
    if(!b) return;
    const st = BACKUP.stageOf(b);
    const checkList = (title, obj, key)=>{
      if(!obj) return `<div class="stage-block"><div class="stage-h">${title}<span class="muted xs">not yet run</span></div></div>`;
      const ok = obj.ok!==false;
      const items = obj.checks||obj.checklist||obj.steps||[];
      return `<div class="stage-block"><div class="stage-h">${title}${badge(ok?'Passed':'Not passed', ok?'b-ok':'b-crit','nodot')}<span class="muted xs">${fmtDateTime(obj.at)} · ${esc(userName(obj.by))}</span></div>
        <div class="col" style="gap:6px;margin-top:8px">${items.map(c=>`<div class="row" style="gap:8px;align-items:flex-start"><span style="color:${c.ok===false?'var(--crit)':'var(--ok)'};flex:0 0 15px">${ic(c.ok===false?'alert':'check',14)}</span>
          <div><span class="small">${esc(c.name||c.step)}</span>${c.detail?`<div class="xs muted">${esc(c.detail)}</div>`:''}</div></div>`).join('')}</div></div>`;
    };
    openModal({title:'Backup report', sub:`${b.id} · ${b.label||''} · ${fmtDateTime(b.at)}`, wide:true, body:`
      <div class="row" style="gap:10px;margin-bottom:14px">
        <span class="badge ${st.tone==='ok'?'b-ok':st.tone==='crit'?'b-crit':'b-warn'}">${esc(st.label)}</span>
        <span class="chip mono">${esc(b.digest)}</span>
        <span class="chip">${b.bytes?(b.bytes/1024).toFixed(0)+' KB':''}</span>
        <span class="chip">Schema ${esc(String(b.schema||'-'))}</span>
      </div>
      ${checkList('1 · Backup', {ok:true, at:b.at, by:b.createdBy, checks:[{name:'Copy taken with an integrity digest', ok:true, detail:b.digest}]})}
      ${checkList('2 · Validate', b.validation)}
      ${checkList('3 · Migrate', b.migration)}
      ${checkList('4 · Verify', b.verification)}
      ${b.activation?`<div class="stage-block"><div class="stage-h">5 · Activate ${badge(b.activation.executed?'Executed':(b.activation.approvalId?'Awaiting approval':'Not requested'), b.activation.executed?'b-ok':'b-warn','nodot')}</div>
        <div class="small" style="margin-top:8px">${b.activation.executed?`Restored ${fmtDateTime(b.activation.executedAt)} by ${esc(userName(b.activation.executedBy))}. Pre-restore snapshot ${esc(b.activation.preRestoreBackup||'-')} retained.`:`Approval request ${esc(b.activation.approvalId||'-')} raised ${fmtDateTime(b.activation.requestedAt)}.`}</div></div>`:''}
    `, footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>`});
  },
  'download-backup':(d)=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const b=DB.db.backups.find(x=>x.id===d.id);
    download(`LOMAMO-DIMS-backup-${b.id}.json`, JSON.stringify(DB.db,null,2),'application/json');
    AUDIT.append({actor:AUTH.user.id,action:'backup.downloaded',entity:'backup',entityId:b.id,detail:'Backup exported'});
    DB.save();
  },
  'request-restore':()=>{
    if(DB.db.meta?.backupHistoryUnavailable){toast('Shared backups unavailable','This hosted browser backup action is paused; stored copies are preserved.','err');return;}
    const a=APPROVALS.request('database restore',AUTH.user,{note:'Restore request from backup console'});
    toast('Restore approval requested','A second approval from the Media & Information Governance Head is required.','warn');
    render();
  },
  'request-export':()=>{
    const a=APPROVALS.request('full database export',AUTH.user,{note:'Export request'});
    toast('Export approval requested','Dual approval required before the export can be released.','warn');
    render();
  },
  'approve-op':(d)=>{
    const r=APPROVALS.approve(d.id,AUTH.user);
    if(!r.ok) return toast('Cannot approve',r.msg,'err');
    toast('Approval recorded', APPROVALS.canExecute(r.a)?'Approval threshold met.':'Awaiting a further approval.','ok');
    render();
  },
  'verify-chain':()=>{
    const v=AUDIT.verify();
    if(v.unavailable)return toast('Audit history unavailable','Shared audit history is withheld pending privacy review; its integrity cannot be verified here.','warn');
    openModal({title:'Audit chain verification', narrow:true, body:`
      <div class="alert ${v.ok?'ok':'crit'}">${ic(v.ok?'check':'alert',18)}<div><b>${v.ok?'Chain intact':'Chain integrity failure'}</b>
        <span class="small">${v.verified} of ${v.entries} entries recomputed and matched${v.serverSealed?`; ${v.serverSealed} sealed by the shared source, not recomputable here`:''}${v.v1Entries?`; ${v.v1Entries} predate the wider seal`:''}.</span></div></div>
      ${v.ok?'':`<p class="small" style="margin-top:10px">Broken at sequence: ${v.broken.join(', ')}</p>`}
      <div class="note" style="margin-top:12px">${ic('lock',14)}<span>Each entry's hash covers the previous entry's hash, so an entry edited or inserted without also rewriting every later entry breaks the chain at that point. <b>This is a check performed in this browser.</b> It cannot prove that entries were not removed from the end of the log, and anyone able to change the stored log can re-link it — that is why the shared source signs its own entries and why only its verification counts. A clean result here means this copy is internally consistent, not that the audit is complete.</span></div>`,
      footer:`<button class="btn btn-primary" data-act="close-modal">Close</button>`});
  },
  'run-security-test':()=>{
    const r=runSecuritySelfTest(AUTH.user);
    toast('Self-test complete',`${r.passed} of ${r.total} controls effective.`, r.passed===r.total?'ok':'warn');
    go('security');
  },
  'monday-now':()=>{
    if(REPORTS.archivePaused())return toast('Report archive paused','No report set was saved. Private publication is not yet available.','warn');
    const run=[];
    COUNTIES.forEach(c=>['patient_figures','patient_days','expenditure'].forEach(t=>{
      run.push(REPORTS.generate(t,{countyId:c.id,scheduled:false},AUTH.user));
    }));
    DB.db.settings.mondayReport.lastRun=todayISO();
    DB.save(); toast('Report set generated',run.length+' reports archived for both counties.','ok'); go('archive');
  },
  'probe-ai':async()=>{
    const ok=await AI.ollamaProbe();
    toast('Online processing paused','Local rule responses are unverified and need review.','warn');
  },
  /* ---- scoped announcements (D21) ------------------------------------- */
  'notice-new':()=>{
    if(!RBAC.assert(AUTH.user,'org.manage',{},false) && !(typeof isGlobal === 'function' && isGlobal(AUTH.user)) &&
       !['depthead','assistant','countyadmin','coordinator','mcm','hr','welfare','mediahead','auditor'].includes(AUTH.user.roleId)){
      return toast('Not permitted','Publishing a notice needs a role that can address other staff. The attempt was logged.','err');
    }
    openModal({ title:'Publish a scoped notice', wide:true,
      body:`<form id="noticeForm">
        <div class="alert info"><b>Address the people who need it, not everybody.</b>
          <span class="small">County-scoped authors can select their own county only. Audience rules and delivery are not server-verified; do not include confidential patient details.</span></div>
        <div class="grid g2">
          <div class="field"><label>Title *</label><input class="input" name="title" maxlength="160" required placeholder="e.g. Pharmacy stock-take on Friday"></div>
          <div class="field"><label>Severity</label><select class="input" name="severity">
            ${Object.entries(ANNOUNCEMENTS.SEVERITY).map(([k,v])=>`<option value="${esc(k)}">${esc(v.label)}</option>`).join('')}
          </select></div>
        </div>
        <div class="field"><label>Notice *</label><textarea class="input" name="body" rows="4" maxlength="4000" required placeholder="What has changed, what people must do, and by when."></textarea></div>
        <div class="grid g2">
          <div class="field"><label>Audience</label><select class="input" name="audience" data-notice-audience>
            ${Object.entries(ANNOUNCEMENTS.AUDIENCES).map(([k,v])=>`<option value="${esc(k)}">${esc(v.label)}</option>`).join('')}
          </select></div>
          <div class="field" data-notice-detail="county"><label>County office</label><select class="input" name="countyId">
            ${(DB.db.counties||[]).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
        </div>
        <div class="grid g2">
          <div class="field" data-notice-detail="department" style="display:none"><label>Department</label><select class="input" name="departmentId">
            ${(typeof DEPARTMENTS!=='undefined'?DEPARTMENTS:[]).map(d=>`<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></div>
          <div class="field" data-notice-detail="role" style="display:none"><label>Role</label><select class="input" name="roleId">
            ${(typeof ROLES!=='undefined'?ROLES:[]).map(r=>`<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}</select></div>
        </div>
        <div class="field" data-notice-detail="area" style="display:none"><label>Ministry area</label><select class="input" name="areaId">
          ${(DB.db.areas||[]).map(a=>`<option value="${esc(a.id)}">${esc(a.name)} · ${esc(countyName(a.countyId))}</option>`).join('')}</select></div>
        <label class="lg-check" style="margin:6px 0 12px;display:flex;gap:8px;align-items:flex-start">
          <input type="checkbox" name="needsAcknowledgement" value="1">
          <span class="small">Require each person to acknowledge that they have read it.</span></label>
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="notice-publish">${ic('check',14)} Publish to the chosen audience</button>` });
  },
  'notice-publish':()=>{
    const f=document.querySelector('#noticeForm');
    if(!f) return;
    const fd=new FormData(f);
    const res=ANNOUNCEMENTS.publish(DB.db, AUTH.user, {
      title:fd.get('title'), body:fd.get('body'), severity:fd.get('severity'),
      audience:fd.get('audience'), countyId:fd.get('countyId'), departmentId:fd.get('departmentId'),
      roleId:fd.get('roleId'), areaId:fd.get('areaId'),
      needsAcknowledgement: Boolean(fd.get('needsAcknowledgement')),
    });
    if(!res.ok) return toast('Notice not published', res.msg, 'err');
    AUDIT.append({ actor:AUTH.user.id, action:'notice.published', entity:'announcement', entityId:res.rec.id,
      detail:`${res.rec.severity} notice to ${res.rec.audienceLabel} (${res.rec.resolvedCount} of ${res.rec.namedCount || res.rec.resolvedCount} named accounts reached)`
        + (res.rec.exclusionNote ? ` - ${res.rec.exclusionNote}` : '') });
    DB.save(); closeModal(true); render();
    /* The count alone read as "sent". When part of the audience cannot be
       reached the author is told which part, because a notice that quietly
       misses the caregiver holding a whole ministry area is worse than no
       notice: it is recorded as sent. */
    toast(res.rec.exclusionNote ? 'Notice entered - not everyone named can see it' : 'Notice entered',
      `Current audience: ${res.rec.resolvedCount} · ${res.rec.audienceLabel}.`
        + (res.rec.exclusionNote ? ` ${res.rec.exclusionNote}` : '')
        + ' Shared save and delivery are not confirmed; this entry may not be retained.',
      res.rec.exclusionNote ? 'err' : 'warn');
  },
  'notice-open':(d)=>{
    const rec=(DB.db.announcements||[]).find(a=>a.id===d.id);
    if(!rec || !AUTH.user || !ANNOUNCEMENTS.visibleTo(DB.db,AUTH.user).some(a=>a.id===rec.id)) return toast('Not available','This notice is not available to your account.','warn');
    /* Opening a notice is the moment "was this person told" is decided, and it
       was the one receipt that left no trace in the audit: the timestamp was
       written into the notice with no entry to match it, while acknowledging
       and withdrawing both recorded theirs. An inquiry asking who opened a
       safeguarding notice, and when, could not answer from the audit alone. */
    const seen=ANNOUNCEMENTS.markSeen(DB.db, AUTH.user, rec.id, new Date().toISOString(), { pending: hostedAnnouncements() });
    if(seen) AUDIT.append({ actor:AUTH.user.id, action:'notice.opened', entity:'announcement', entityId:rec.id,
      detail:`${rec.severity} notice opened: ${rec.title}` });
    const r=ANNOUNCEMENTS.receipt(DB.db, rec.id);
    const severity=ANNOUNCEMENTS.SEVERITY[rec.severity] || ANNOUNCEMENTS.SEVERITY.info;
    openModal({ title: rec.title, wide:true,
      body:`<div class="alert ${severity.tone}"><b>${esc(severity.label)}</b>
          <span class="small"> · ${esc(rec.audienceLabel)} · published ${fmtDateTime(rec.publishedAt)} by ${esc(rec.authorName)}</span></div>
        <p class="small" style="white-space:pre-wrap">${esc(rec.body)}</p>
        ${rec.authorId===AUTH.user.id ? `<div class="xs muted">Current audience ${r.audience} ${r.audience===1?'person':'people'} · opened by ${r.seen}${r.pendingSeen?` (${r.pendingSeen} awaiting the server)`:''}${rec.needsAcknowledgement?` · acknowledged by ${r.acknowledged}${r.pendingAcknowledged?` (${r.pendingAcknowledged} awaiting the server)`:''}`:''}. Local audience and open/acknowledgement fields are not verified delivery receipts; the audience is re-evaluated on read.</div>` : ''}`,
      footer:`${rec.authorId===AUTH.user.id?`<button class="btn btn-ghost" data-act="notice-withdraw" data-id="${esc(rec.id)}">Withdraw</button>`:''}
        ${rec.needsAcknowledgement && rec.authorId!==AUTH.user.id ? `<button class="btn btn-primary" data-act="notice-ack" data-id="${esc(rec.id)}">${ic('check',14)} I have read this</button>` : ''}
        <button class="btn btn-ghost" data-act="close-modal">Close</button>` });
  },
  'notice-ack':(d)=>{
    const res=ANNOUNCEMENTS.acknowledge(DB.db, AUTH.user, d.id, new Date().toISOString(), { pending: hostedAnnouncements() });
    if(!res.ok) return toast('Not recorded', res.msg, 'err');
    AUDIT.append({ actor:AUTH.user.id, action:'notice.acknowledged', entity:'announcement', entityId:d.id, detail:res.rec.title });
    DB.save(); closeModal(true); render();
    toast('Acknowledgement entered', res.pending
      ? 'It is held on this device and marked as not yet confirmed by the host. It will be sent when the connection returns; it will not be counted as read by others until then.'
      : 'Recorded on this installation. Delivery to people is not confirmed by this entry.','warn');
  },
  'notice-withdraw':(d)=>{
    const res=ANNOUNCEMENTS.withdraw(DB.db, AUTH.user, d.id, 'Withdrawn by the author');
    if(!res.ok) return toast('Not withdrawn', res.msg, 'err');
    AUDIT.append({ actor:AUTH.user.id, action:'notice.withdrawn', entity:'announcement', entityId:d.id, detail:res.rec.title });
    DB.save(); closeModal(true); render();
    toast('Notice withdrawn','It no longer appears for its audience. The record of it being sent is kept.','warn');
  },
  'open-notifications':()=>{
    const notes=(()=>{ try{ return ANNOUNCEMENTS.visibleTo(DB.db, AUTH.user); }catch(_e){ return []; } })();
    const ns=DB.db.notifications.filter(n=>n.userId===AUTH.user.id);
    ns.forEach(n=>n.read=true); DB.save();
    const noticeCards = notes.length ? `<div class="col" style="gap:9px;margin-bottom:12px">
      <div class="xs bold muted" style="text-transform:uppercase;letter-spacing:.06em">Scoped notices (${notes.length})</div>
      ${notes.slice(0,20).map(a=>`<button class="row" style="gap:11px;padding:11px;border:1px solid var(--line);border-radius:10px;align-items:flex-start;width:100%;text-align:left;background:${a.seen&&a.seen[AUTH.user.id]?'transparent':'var(--surface-2)'}" data-act="notice-open" data-id="${esc(a.id)}">
        <span style="color:${ANNOUNCEMENTS.SEVERITY[a.severity].tone==='crit'?'var(--crit)':ANNOUNCEMENTS.SEVERITY[a.severity].tone==='warn'?'var(--warn)':'var(--info)'};flex:0 0 18px">${ic(a.severity==='info'?'info':'alert',16)}</span>
        <span style="flex:1"><span class="small bold">${esc(a.title)}</span>
          <span class="xs muted" style="display:block">${esc(ANNOUNCEMENTS.SEVERITY[a.severity].label)} · ${esc(a.audienceLabel)} · ${esc(fmtDateTime(a.publishedAt))}</span>
          ${a.needsAcknowledgement?`<span class="xs" style="display:block;color:var(--ink-3)">${a.acknowledged&&a.acknowledged[AUTH.user.id]?'Acknowledged':'Acknowledgement requested'}</span>`:''}
        </span></button>`).join('')}
      </div>` : '';
    openModal({title:'Notifications', body: (noticeCards + (ns.length? `<div class="col" style="gap:9px">${ns.slice(0,30).map(n=>`
      <div class="row" style="gap:11px;padding:11px;border:1px solid var(--line);border-radius:10px;align-items:flex-start">
        <div style="color:${n.kind==='warn'?'var(--warn)':'var(--info)'};flex:0 0 18px">${ic(n.kind==='warn'?'alert':'info',16)}</div>
        <div style="flex:1"><div class="small bold">${esc(n.title)}</div><div class="xs muted">${esc(n.body)}</div>
        <div class="xs" style="margin-top:3px;opacity:.6">${fmtDateTime(n.at)}</div></div></div>`).join('')}</div>`
      : (notes.length? '' : emptyState('No notifications','Workflow updates and scoped notices addressed to you appear here.','bell')))),
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>
        <button class="btn btn-primary" data-act="notice-new">${ic('bell',14)} Publish a scoped notice</button>`});
    setTimeout(()=>render(),200);
  }
};}

/* The reliever's screen says, on every page, whose work this is and when the
   authority ends. A handover that is invisible is one a person forgets they are
   acting under. */
function delegationBannerHTML(user){
  try{
    const b = (typeof DELEGATION!=='undefined' && DELEGATION.banner) ? DELEGATION.banner(DB.db, user) : null;
    if(!b) return '';
    return `<div class="alert info no-print" role="status" data-delegation-banner="true" style="margin-bottom:12px">${ic('key',18)}
      <div><b>Covering for ${esc(b.coveringFor)} · until ${esc(b.to)}</b>
      <span class="small">${esc(b.text)} Supervisor: ${esc(b.supervisor)}. Areas: ${b.areas.map(a=>esc(areaName(a))).join(', ')}.</span></div></div>`;
  }catch(_e){ return ''; }
}

function reportActions(){ return {
  generate:(d)=>{
    if(REPORTS.archivePaused())return toast('Report archive paused','No report was saved. Private publication is not yet available.','warn');
    const definition=REPORTS.types().find(t=>t.type===d.type);
    if(!definition||!definition.caps.some(cap=>RBAC.has(AUTH.user,cap)))return toast('Not permitted','This report is not available to your account.','err');
    const county = roleObj(AUTH.user.roleId)?.scope?.geo==='global'? 'all': AUTH.user.countyId;
    const rec=REPORTS.generate(d.type,{countyId:county},AUTH.user);
    toast('Report generated',`${rec.title} · ${rec.periodKey} · v${rec.version}`,'ok');
    go('report',{id:rec.id});
  },
  'preview-report':(d)=>{ go('report',{type:d.type}); },
  'view-report':(d)=>{ go('report',{id:d.id}); },
  'export-report':(d)=>{
    const r=REPORTS.archive(AUTH.user,{}).find(x=>x.id===d.id);
    if(!r) return toast('Report unavailable','This report is not available in your authorised archive.','err');
    /* This CSV is computed from current records, so it is labelled as such in
       its own rows and in its name: a file carrying the issued report's period
       in its name must not be mistaken for the figures that were issued, which
       are in the preserved document only. */
    const basis='Current data at '+dateOnly(todayISO())+' — not the issued report (v'+r.version+', '+(r.periodKey||'')+')';
    if(r.type==='patient_figures'){
      const f=REPORTS.patientFigures(AUTH.user,{countyId:r.countyId==='all'?'all':r.countyId});
      /* The export is the same report in a different container, so it carries
         the same bands. Writing the gated nulls straight out would have put an
         empty cell in every withheld row, which a spreadsheet sums as zero -
         the exact false statement the screen was changed to stop making. */
      const col = (k, label) => ({ label: donorCsvColumnWithheld(f.byArea, k) ? `${label} (some withheld)` : label,
        get:x => donorCsvCell(x.cells && x.cells[k]) });
      const csv=toCSV(f.byArea,[{label:'Basis',get:()=>basis},{label:'Ministry area',get:x=>x.area.name},{label:'Classification',get:x=>x.area.cls},
        col('active','Active'),col('newEnrol','New'),col('discharged','Discharged'),
        col('followup','Follow-up'),col('requests','Requests')]);
      download('LOMAMO-patient-figures-'+r.periodKey+'-current-'+new Date().toISOString().slice(0,10)+'.csv',csv);
    } else {
      download('LOMAMO-'+r.type+'-'+r.periodKey+'-current.csv',
        toCSV([{title:r.title,period:r.periodKey,version:r.version,basis}],
          [{label:'Basis',key:'basis'},{label:'Report',key:'title'},{label:'Period',key:'period'},{label:'Version',key:'version'}]));
    }
    AUDIT.append({actor:AUTH.user.id,action:'report.exported',entity:'report',entityId:r.id,detail:r.title+' · CSV of current data, not the issued figures'});
    DB.save();
  },
  'export-patients':()=>{
    if(!RBAC.assert(AUTH.user,'patient.export',{},false)) return toast('Not permitted','Patient export requires the patient.export capability. The attempt was logged.','err');
    const rows=repo.patientList(AUTH.user,{q:APPX.params.q,areaId:APPX.params.area,status:APPX.params.status});
    const cols=[{label:'Code',key:'code'},{label:'Name',key:'name'},{label:'Area',get:p=>areaName(p.areaId)},
      {label:'County',get:p=>countyName(p.countyId)},{label:'Status',get:p=>WORKFLOW.patient.labels[p.status]||p.status},
      {label:'Intake',get:p=>dateOnly(p.intake)},{label:'Days',get:p=>PAT.days(p)}];
    download('LOMAMO-patients-'+new Date().toISOString().slice(0,10)+'.csv', toCSV(rows,cols));
    AUDIT.append({actor:AUTH.user.id,action:'data.export',entity:'patient',entityId:'register',
      detail:`${rows.length} scoped patient rows exported as CSV`,meta:{county:countyName(AUTH.user.countyId)}});
    DB.save();
    toast('Export prepared', rows.length+' scoped records.','ok');
  },
  'export-audit':()=>{
    const q=REPORTS.dataQuality(AUTH.user);
    download('LOMAMO-audit-findings.csv', toCSV(q,[{label:'Severity',key:'level'},{label:'Finding',key:'text'}]));
  },
  'export-matrix':()=>{
    const rows=ROLES.map(r=>({role:r.name, scope:r.scope.geo+'/'+r.scope.records, caps:RBAC.expandedPerms(r.id).length, perms:RBAC.expandedPerms(r.id).join(' ')}));
    download('LOMAMO-rbac-matrix.csv', toCSV(rows,[{label:'Role',key:'role'},{label:'Scope',key:'scope'},{label:'Capabilities',key:'caps'},{label:'Permissions',key:'perms'}]));
  }
};}

function aiActions(){ return {
  'toggle-ai':()=>{
    APPX.aiOpen=!APPX.aiOpen;
    renderAIDock();
    const target=document.querySelector(APPX.aiOpen?'#aiInput':'.ai-fab'); if(target && target.focus) target.focus();
    if(APPX.aiOpen && AI.ollamaProbe){ AI.ollamaProbe().then(()=>{ if(APPX.aiOpen) renderAIDock(); }).catch(()=>{}); }
  },
  'close-ai':()=>{ APPX.aiOpen=false; renderAIDock(); const target=document.querySelector('.ai-fab'); if(target && target.focus) target.focus(); },
  'ai-toggle-cfg':()=>{ AI.settingsOpen=!AI.settingsOpen; renderAIDock(); },
  'ai-clear-chat':()=>{ AI.history=[]; renderAIDock(); },
  'ai-probe-dock':async ()=>{
    AI.busy=true; renderAIDock();
    const ok = await AI.ollamaProbe();
    AI.busy=false; renderAIDock();
    toast('Online processing paused','Local rule responses are unverified and need review.','warn');
  },
  'ai-save-cfg':()=>toast('Configuration paused','Existing settings were preserved; online processing is paused pending review.','warn'),
  'ai-send':async ()=>{
    const inp=$('#aiInput'); if(!inp||!inp.value.trim()) return;
    const q=inp.value.trim(); inp.value='';
    AI.history.push({role:'user',text:q});
    const baseline = AI.answer(AUTH.user,q);
    AI.history.push({role:'bot',...baseline});
    renderAIDock();
    setTimeout(()=>{ const b=$('#aiBody'); if(b) b.scrollTop=b.scrollHeight; },40);
    if(AI.cfg().mode !== 'offline'){
      try{
        const idx = AI.history.length - 1;
        const enriched = await AI.ask(AUTH.user, q, APPX.view);
        if(enriched && enriched.text && AI.history[idx]){
          AI.history[idx] = { role:'bot', ...enriched };
          renderAIDock();
          setTimeout(()=>{ const b=$('#aiBody'); if(b) b.scrollTop=b.scrollHeight; },40);
        }
      }catch(e){}
    }
  },
  'ai-chip':async (d)=>{
    const q = d.q;
    AI.history.push({role:'user',text:q});
    const baseline = AI.answer(AUTH.user,q);
    AI.history.push({role:'bot',...baseline});
    renderAIDock();
    setTimeout(()=>{ const b=$('#aiBody'); if(b) b.scrollTop=b.scrollHeight; },40);
    if(AI.cfg().mode !== 'offline'){
      try{
        const idx = AI.history.length - 1;
        const enriched = await AI.ask(AUTH.user, q, APPX.view);
        if(enriched && enriched.text && AI.history[idx]){
          AI.history[idx] = { role:'bot', ...enriched };
          renderAIDock();
          setTimeout(()=>{ const b=$('#aiBody'); if(b) b.scrollTop=b.scrollHeight; },40);
        }
      }catch(e){}
    }
  }
};}

/* ---------------- Field building ---------------- */
function field(label, name, type='text', opts={}){
  const id='f_'+name;
  const req = opts.required? ' required':'';
  const val = opts.value!==undefined && opts.value!==null? opts.value:'';
  let input='';
  if(type==='select'){
    input=`<select class="input" id="${id}" name="${name}"${req}>${(opts.options||[]).map(o=>{
      const v=typeof o==='object'?o.v:o, l=typeof o==='object'?o.l:o;
      return `<option value="${esc(v)}" ${String(val)===String(v)?'selected':''}>${esc(l)}</option>`;
    }).join('')}</select>`;
  } else if(type==='textarea'){
    input=`<textarea class="input" id="${id}" name="${name}"${req} placeholder="${esc(opts.placeholder||'')}">${esc(val)}</textarea>`;
  } else if(type==='checkbox'){
    return `<div class="checkline"><input type="checkbox" id="${id}" name="${name}"${req} ${val?'checked':''}><label for="${id}" style="margin:0;font-weight:500">${esc(label)}</label></div>`;
  } else if(type==='file'){
    input=`<input class="input" id="${id}" name="${name}" type="file" accept="${esc(opts.accept||'')}">`;
  } else {
    input=`<input class="input" id="${id}" name="${name}" type="${type}" value="${esc(val)}"${type==='number'?` step="${esc(opts.step??'any')}"`:''}${req} placeholder="${esc(opts.placeholder||'')}" ${opts.min!==undefined?`min="${opts.min}"`:''}>`;
  }
  return `<div class="field"><label for="${id}">${esc(label)}${opts.required?' <span style="color:var(--crit)">*</span>':''}</label>${input}
    ${opts.hint?`<div class="hint">${esc(opts.hint)}</div>`:''}</div>`;
}
function saveSetting(key, value){
  const s=DB.db.settings;
  switch(key){
    case 'accentMode': s.accentMode=value; break;
    case 'density': s.density=value; break;
    case 'animations': s.animations=value; break;
    case 'sounds': s.sounds=value; break;
    case 'mondayEnabled': s.mondayReport.enabled=value; break;
    case 'reportCutoff': s.reportCutoff=value; break;
    case 'aiEnabled': s.ai.enabled=value; break;
    case 'aiProvider': s.ai.provider=value; break;
    case 'ollama': s.ai.ollama=value; break;
    case 'aiModel': s.ai.model=value; break;
    case 'pwMin': s.security.passwordMinLength=+value||12; break;
    case 'idle': s.idleMinutes=+value||20; break;
    case 'sessionLock': s.security.sessionLock=value; break;
    case 'loginAttempts': s.security.loginAttempts=+value||5; break;
  }
  AUDIT.append({actor:AUTH.user.id,action:'settings.changed',entity:'setting',entityId:key,detail:String(value)});
  DB.save(); applyTheme(); render();
}

/* ---------------- Forms ---------------- */
const FORMS = {
  'care-log':(d)=>submitCareLog(d),
  'care-incident':(d)=>submitCareIncident(d),
  'care-incident-close':(d)=>submitCareIncidentClose(d),
  'condition-record':(d)=>submitConditionRecord(d),
  'delegation-issue':(d)=>submitDelegationIssue(d),
  'pdca-complete':(d)=>submitPdcaComplete(d),
  'pdca-extension':(d)=>submitPdcaExtension(d),
  'pdca-review':()=>ACTIONS['submit-pdca-review'](),
  'pdca-reply':()=>ACTIONS['submit-pdca-reply'](),
  'workplan':()=>ACTIONS['submit-workplan']({}),
  'message':(d)=>{
    const thread=d.get('thread'); const text=String(d.get('text')||'').trim();
    if(!text) return;
    const r=MESSAGING.send(AUTH.user,{thread, text});
    if(r.error) return toast('Not sent', r.error, 'err');
    MESSAGING.markRead(AUTH.user, thread);
    render();
  },
  'message-new':()=>ACTIONS['submit-message']({}),
  'enquiry':()=>ACTIONS['submit-enquiry']({}),
  'profile':()=>ACTIONS['submit-profile']({}),
  'enquiry-answer':()=>ACTIONS['submit-enquiry-answer']({}),
  login: async (d)=>{
    const hosted = typeof SYNC !== 'undefined' && SYNC.available && SYNC.available();
    let r;
    if(hosted){
      try{ r = await AUTH.loginOnline(String(d.get('username')||'').trim(), String(d.get('password')||''), 'this device'); }
      catch(e){ r = {ok:false, error:'The shared online source could not be reached.'}; }
    } else {
      r = AUTH.login(d.get('username'),d.get('password'));
    }
    if(!r.ok) return toast('Sign-in failed', r.msg || r.error || 'The online source did not accept that sign-in.','err');
    NAVH.reset(); NAVH.push('home',{}); APPX.view='home'; APPX.params={};
    SESSION.start();
    try{ history.replaceState(null,'','#/home'); }catch(e){}
    render();
    toast('Welcome', r.user.name,'ok');
  },
  unlock: async (d)=>{
    const pw = d.get('password'), context=SYNC.readContext();
    const r = AUTH.online && typeof AUTH.unlockOnline === 'function'
      ? await AUTH.unlockOnline(pw) : AUTH.unlock(pw);
    if(!SYNC.sameReadContext(context))return;
    if(!r.ok) return toast('Unlock not confirmed', r.msg || '', 'err');
    render();
  },
  'create-chief':(d)=>{
    if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated()) return toast('Setup locked', 'This installation is already globally activated.', 'err');
    if(typeof SYNC !== 'undefined' && SYNC.available && SYNC.available()) return toast('Use the shared online setup', 'A hosted client cannot create a separate device-local Chief Administrator.', 'err');
    if(d.get('password')!==d.get('password2')) return toast('Passwords do not match','','err');
    if((d.get('password')||'').length<12) return toast('Password too short','Use at least 12 characters.','err');
    const salt=newSalt();
    DB.db.users.push({ id:'u-chief', name:d.get('name'), username:d.get('username'), roleId:'chief', jobTitle:'Chief System Administrator',
      departmentId:'admin', countyId:'kisumu', areaIds:[], status:'active', created:todayISO(), salt,
      hash:strongHash(d.get('password'),salt), mustChange:false, demo:false });
    DB.db.settings.onboarding.step=3;
    AUDIT.append({actor:'u-chief',action:'system.bootstrap',entity:'user',entityId:'u-chief',detail:'Chief System Administrator created'});
    DB.save();
    const r=AUTH.login(d.get('username'), d.get('password'));
    render(); toast('Administrator created', 'Confirm the organisational structure to finish setup.','ok');
  },
  'change-password':(d)=>{ /* Enter inside the password modal */ if(d && d.get && d.get('current')!==undefined){ ACTIONS['submit-pw'](); } },
  'wf':(d)=>{ if(d && d.get && d.get('kind')) ACTIONS['submit-wf'](); },
  'sync-auth':()=>ACTIONS['sync-auth'](),
  'resolve-concern':()=>{},
  'pdca':()=>{},
  'assessment':()=>{},
  'visit':()=>{},
  'request':()=>{},
  'newpdca':()=>{},
  'upload':async (d)=>{
    if(!FILEVAULT.available()) return toast('Upload unavailable',FILEVAULT.unavailableMessage,'err');
    const pid=d.get('patientId'); const p=repo.patientList(AUTH.user).find(x=>x.id===pid);
    if(!p || !RBAC.has(AUTH.user,'media.upload')) return toast('Not available','This patient or upload action is not available in your current scope.','err');
    const file=d.get('file');
    const doc={id:uid('doc'),patientId:pid,kind:d.get('kind'),classification:d.get('classification'),
      uploadedBy:AUTH.user.id,uploadedAt:todayISO(),consent:p?.consent?.status||'pending',
      publication:d.get('classification')==='story_material'?'pending_review':'not_eligible',
      restricted:!!d.get('restricted'),demo:false,fileStored:false};
    const hasFile=file && typeof file==='object' && file.size>0;
    if(!hasFile) return toast('No file selected','Choose a file; no document record was saved.','warn');
    if(hasFile){
      const r=await FILEVAULT.store(file,{patientId:pid,kind:d.get('kind'),classification:d.get('classification'),
        note:d.get('note')||''});
      if(r.ok){ doc.fileStored=true; doc.fileId=r.id; doc.fileName=r.name; doc.fileBytes=r.bytes; doc.fileSha=r.sha256; doc.retention=r.retention; }
      else {
        /* A rejected or unknown-outcome upload is not a saved document.
           Do not create a misleading metadata row or silently retry. */
        return toast('Upload not confirmed',r.msg+' No document record was saved. If the connection failed, check with the host administrator before retrying.','err');
      }
    }
    DB.db.documents.push(doc);
    AUDIT.append({actor:AUTH.user.id,action:'document.uploaded',entity:'patient',entityId:pid,
      detail:titleCase(d.get('kind'))+(doc.fileStored?` · file ${doc.fileName} · ${doc.fileBytes} bytes · sha ${String(doc.fileSha||'').slice(0,12)}`:' · no file attached')});
    DB.save(); closeModal();
    toast('File accepted by legacy host','The host returned a file receipt. Document metadata may still be pending synchronization; secure sharing is not configured.','warn');
    render();
  },
  'recon':()=>{},
  'expense':()=>{},
  'budget':()=>{},
  'target':()=>{},
  'consent':()=>{},
  'staff':()=>{},
  'editstaff':()=>{},
  'trip':()=>{},
  'area':()=>{},
  'newarea':()=>{},
  'account':()=>{},
  'approveaccount':()=>{},
  'manageuser':()=>{},
  'import':()=>{},
  'care-note':(d, formEl)=>{
    const patientId = (formEl && formEl.dataset && formEl.dataset.id) || '';
    const p = (DB.db.patients||[]).find(x=>x.id===patientId);
    const r = CARE_NOTES.add(p, AUTH.user, { kind:d.get('kind'), body:d.get('body'), corrects:d.get('corrects') });
    if(!r.ok) return toast('Note not saved', r.msg, 'err');
    closeModal(true);
    toast('Note saved', r.msg, 'ok');
    render();
  },
  'visit-material':(d, formEl)=>{
    const patientId = (formEl && formEl.dataset && formEl.dataset.patient) || '';
    const r = VISIT_MATERIALS.record(DB.db, AUTH.user, {
      patientId, visitId:d.get('visitId'), itemId:d.get('itemId'),
      qty:d.get('qty'), note:d.get('note')
    });
    if(!r.ok) return toast('Material not recorded', r.msg, 'err');
    closeModal(true);
    toast('Home-visit material recorded', `${r.row.itemName}${r.row.qty!==null?' × '+r.row.qty:''} against the visit on ${fmtDate(r.row.issuedAt)}.`, 'ok');
    render();
  },
  'tca':(d, formEl)=>{
    const reqId = (formEl && formEl.dataset && formEl.dataset.id) || '';
    const r = CLINIC_APPT_UI.submit(d, reqId, AUTH.user);
    if(!r.ok) return toast('Appointment not saved', r.msg, 'err');
    closeModal(true);
    toast(r.revised?'Appointment moved':'Appointment recorded', r.msg, 'ok');
    render();
  },
  'hosp-followup':(d, formEl)=>{
    const reqId = (formEl && formEl.dataset && formEl.dataset.id) || ($('[data-form="hosp-followup"]')?.dataset?.id) || '';
    const r = HOSP_FOLLOWUP.submit(d, reqId, AUTH.user);
    if(!r.ok) return toast('Follow-up not saved', r.msg, 'err');
    closeModal(true);
    toast('Post-visit follow-up recorded', `${r.entry.clinic} scheduled for ${r.entry.reviewDate}; Hospital Department notified${r.spawnedCode?' ('+r.spawnedCode+' created)':''}.`, 'ok');
    render();
  },
  'dualcheck-new':(d)=>{
    const r = DUALCHECK.submitNewBatch(d, AUTH.user);
    if(!r.ok) return toast('Not saved', r.msg||'Check fields', 'err');
    closeModal(true);
    toast('Comparison batch opened', `${r.batch.code} ready for 2/2 Admin & International Data cross-check.`, 'ok');
    render();
  }
};

/* ---------------- AI dock ---------------- */
function renderAIDock(){
  let dock = $('.ai-dock');
  if(DEMO_PREVIEW.active || !AUTH.user){ if(dock) dock.remove(); return; }
  if(!dock){ dock=document.createElement('div'); dock.className='ai-dock'; document.body.appendChild(dock); }
  if(!RBAC.has(AUTH.user,'ai.use')){ dock.innerHTML=''; dock._aiOwner=null; return; }
  // A background refresh must not discard an in-progress question or move
  // focus. Never carry it into a different signed-in account.
  const oldInput = dock._aiOwner===AUTH.user.id && APPX.aiOpen && dock.querySelector ? dock.querySelector('#aiInput') : null;
  const draft = oldInput ? {value:oldInput.value, focused:document.activeElement===oldInput, start:oldInput.selectionStart, end:oldInput.selectionEnd} : null;
  dock._aiOwner=AUTH.user.id;
  const prof = AI.profileFor ? AI.profileFor(AUTH.user, APPX.view) : { title:'LOMAMO C-DIMS Assistant', badge:'Console AI', summary:'', chips:[] };
  const cfg = AI.cfg ? AI.cfg() : { mode:'auto', ollama:'/api/ai', model:'carelink-online-v6.4' };
  const chipList = (prof.chips && prof.chips.length ? prof.chips : [
    'What is my caseload this week?',
    'Which patients need attention?',
    'Summarise open hospital requests',
    'How is the budget tracking?',
    'Show data quality findings'
  ]).slice(0,5);
  const connLabel = AI.status && AI.status.online
    ? `Ollama Live · ${esc(AI.status.activeModel||cfg.model)} (${esc(AI.status.via)})`
    : 'Local rule responses · unverified';


  dock.innerHTML = `
    ${APPX.aiOpen? `<div class="ai-panel" id="assistant-panel" role="region" aria-label="Assistant">
      <div class="ai-h">
        <div class="av">${ic('sparkles',17)}</div>
        <div>
          <b>${esc(prof.title)} <span class="ai-draft-tag">AI DRAFT</span></b>
          <span>${esc(prof.badge)} · ${esc(roleObj(AUTH.user.roleId)?.name||'')} · local rules; access scope unverified</span>
        </div>
        <button type="button" class="x" data-act="close-ai" aria-label="Close assistant">${ic('x',16)}</button>
      </div>
      <div class="ai-body" id="aiBody">
        <div class="ai-conn-bar">
          <span style="display:inline-flex;align-items:center;gap:6px">
            <span class="pres ${AI.status&&AI.status.online?'online':'recent'}"></span>
            <b>${connLabel}</b>
          </span>
          <span class="row" style="gap:4px">
            ${AI.history.length?`<button type="button" class="btn btn-xs btn-ghost" data-act="ai-clear-chat">Clear</button>`:''}
          </span>
        </div>
        <div class="ai-dept-card">
          <b>${esc(prof.badge)} Specialist</b>
          <div>${esc(prof.title)}</div>
          <span>${esc(prof.summary)}</span>
        </div>
        ${AI.history.length? AI.history.map(m=> m.role==='user'
          ? `<div class="ai-msg user">${esc(m.text)}</div>`
          : `<div class="ai-msg bot">${formatAIText(m.text)}${m.evidence?.length?`<div class="ev">${m.evidence.map(e=>`<span class="ev-tag ${e==='Recorded fact'?'fact':e==='Calculated value'?'calc':e==='Observed trend'?'trend':e==='Recommendation'?'rec':e==='Draft content'?'draft':'ai'}">${esc(e)}</span>`).join('')}</div>`:''}
              <div class="ai-draftline">${ic('info',12)}<span>AI DRAFT · ${esc(m.specialist||prof.title)}. Not a clinical decision or approval; verify every figure against records.</span></div></div>`
        ).join('') : `<div class="ai-msg bot ai-welcome">Good ${new Date().getHours()<12?'morning':new Date().getHours()<17?'afternoon':'evening'}, ${esc(AUTH.user.name.replace(/^Demo - /,'').split(' ')[0])}.

Welcome to <b>${esc(prof.title)}</b> inside <b>${esc(countyName(AUTH.user.countyId))}</b>${(AUTH.user.areaIds||[]).length?' ('+AUTH.user.areaIds.map(areaName).map(esc).join(', ')+')':''}.

Local responses can be incomplete or incorrect. Do not enter confidential patient information; verify every answer against authorized source records. Online processing is paused.</div>`}
      </div>
      <div class="ai-chips">${chipList.map(c=>`<button type="button" class="ai-chip" data-act="ai-chip" data-q="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="ai-in"><input id="aiInput" placeholder="Ask ${esc(prof.badge)} AI..." aria-label="Ask the assistant"><button type="button" data-act="ai-send" aria-label="Send">${ic('chevron',16)}</button></div>
    </div>`:''}
    <button type="button" class="ai-fab" data-act="toggle-ai" aria-label="${APPX.aiOpen?'Close assistant':'Open assistant'}" aria-expanded="${APPX.aiOpen?'true':'false'}" aria-controls="assistant-panel">${ic('sparkles',22)}</button>`;
  const newInput=draft && dock.querySelector ? dock.querySelector('#aiInput') : null;
  if(newInput){
    newInput.value=draft.value;
    if(draft.focused && newInput.focus){ newInput.focus({preventScroll:true}); if(newInput.setSelectionRange && draft.start!==null) newInput.setSelectionRange(draft.start,draft.end); }
  }
}
function formatAIText(t){
  return esc(t).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>');
}

/* ---------------- User menu ---------------- */
function userMenu(){
  const u=AUTH.user; const role=roleObj(u.roleId);
  const demoPreviewAllowed = !(typeof trialEntryActive==='function' && trialEntryActive()) && !(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.isGloballyActivated && PROD_SETUP.isGloballyActivated());
  openModal({title:u.name, sub:`${role.name} · ${deptName(u.departmentId)}`, narrow:true, body:`
    <dl class="dl">
      <dt>Username</dt><dd class="mono">${esc(u.username)}</dd>
      <dt>County office</dt><dd>${esc(countyName(u.countyId))}</dd>
      <dt>Ministry areas</dt><dd>${esc((u.areaIds||[]).map(areaName).join(', ')||'-')}</dd>
      <dt>Data scope</dt><dd>${esc((role.scope||{}).records||'-')}</dd>
      <dt>Capabilities</dt><dd>${RBAC.expandedPerms(u.roleId).length} of ${Object.keys(CAPS).length}</dd>
      <dt>Session started</dt><dd>${AUTH.session?fmtDateTime(AUTH.session.started):'-'}</dd>
    </dl>
    <div class="divider"></div>
    ${(demoPreviewAllowed && (u.demo || DB.db?.meta?.demoSeeded || DB.db?.meta?.seeded==='official') && typeof DEMO_SWITCH!=='undefined') ? `
      <div style="margin-bottom:12px">
        <div class="xs muted" style="text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px">Instant 1-Click Role Switch</div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          ${['director','chief.admin','intl.data','mcm.kisumu','nurse.kisumu','liaison.kisumu','caregiver.nyalenda','finance.kisumu','procurement','media.head']
            .map(un => DB.db.users.find(x=>x.username===un && x.username!==u.username))
            .filter(Boolean)
            .slice(0,8)
            .map(tu => `<button class="btn btn-xs btn-ghost" data-act="confirm-switch-account" data-u="${esc(tu.username)}" data-v="home" data-asset="${esc((roleObj(tu.roleId)?.consoleTitle)||tu.jobTitle||'Console')}">${esc((roleObj(tu.roleId)?.name)||tu.username)}</button>`)
            .join('')}
        </div>
      </div>` : ''}
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <button class="btn btn-sm btn-primary" data-act="open-switch-account">${ic('users',14)} Switch account</button>
      <button class="btn btn-sm btn-ghost" data-act="my-profile">${ic('user',14)} My profile</button>
      <button class="btn btn-sm btn-ghost" data-act="change-password">${ic('lock',14)} Password</button>
      <button class="btn btn-sm btn-ghost" data-act="open-dpa-statement">${ic('shield',14)} Kenya DPA-2019</button>
      <button class="btn btn-sm btn-danger" data-act="logout">${ic('logout',14)} Sign out</button>
    </div>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>`});
}

/* ---------------- Global search ---------------- */
document.addEventListener('keydown', (e)=>{
  if(e.key==='Escape' && modalStack.length){ closeModal(); return; }
  if(e.key==='Escape' && APPX.navOpen){ ACTIONS['nav-close'](); return; }
  if(e.key==='Escape' && APPX.aiOpen){ ACTIONS['close-ai'](); return; }
  if(e.key==='Enter' && e.target && e.target.id==='aiInput'){
    e.preventDefault();
    ACTIONS['ai-send']();
  }
});
document.addEventListener('input',(e)=>{
  if(e.target && e.target.dataset && e.target.dataset.filter==='q' && e.target.dataset.view){
    const viewTarget = e.target.dataset.view;
    const val = e.target.value;
    clearTimeout(window.__qT);
    window.__qT = setTimeout(()=>{
      const params = {...APPX.params, q: val};
      delete params.page;
      go(viewTarget, params);
    }, 320);
    return;
  }
  if(!e.target.matches('[data-search]')) return;
  const q=e.target.value.trim().toLowerCase();
  if(!AUTH.user || q.length<2){ const old=$('#searchPanel'); if(old) old.remove(); return; }
  const hits=repo.search(AUTH.user,q);
  const ps=hits.patients, rs=hits.requests;
  let panel=$('#searchPanel');
  if(!panel){ panel=document.createElement('div'); panel.id='searchPanel';
    panel.style.cssText='position:fixed;top:70px;left:50%;transform:translateX(-50%);width:min(520px,92vw);z-index:80;background:var(--surface);color:var(--ink);border-radius:14px;box-shadow:var(--shadow-lg);border:1px solid var(--line);overflow:hidden';
    document.body.appendChild(panel); }
  panel.innerHTML = `<div style="padding:10px 14px;border-bottom:1px solid var(--line);font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted-2)">Search results</div>
    ${ps.length?`<div style="padding:6px">${ps.map(p=>`<button class="nav-item" style="color:var(--ink);background:transparent" data-act="open-patient" data-id="${esc(p.id)}">
      ${ic('users',15)}<span style="color:var(--ink)">${esc((typeof donorMayNamePatient==='function'&&donorMayNamePatient(AUTH.user,p))?p.name:'A patient you cannot open')}</span><span class="xs muted" style="margin-left:auto">${esc((typeof donorMayNamePatient==='function'&&donorMayNamePatient(AUTH.user,p))?p.code:'withheld')}</span></button>`).join('')}</div>`:''}
    ${rs.length?`<div style="padding:6px;border-top:1px solid var(--line-2)">${rs.map(r=>`<button class="nav-item" style="color:var(--ink);background:transparent" data-act="open-request" data-id="${esc(r.id)}">
      ${ic('hospital',15)}<span style="color:var(--ink)">${esc(r.no)}</span><span class="xs muted" style="margin-left:auto">${esc(r.status)}</span></button>`).join('')}</div>`:''}
    ${(!ps.length&&!rs.length)?`<div class="empty" style="padding:26px"><p class="small muted">No results within your authorised records.</p></div>`:''}`;
  panel.onclick=(ev)=>{ const b=ev.target.closest('[data-act]'); if(b){ panel.remove(); e.target.value=''; } };
});
document.addEventListener('click',(e)=>{
  const p=$('#searchPanel');
  if(p && !e.target.closest('#searchPanel') && !e.target.matches('[data-search]')) p.remove();
  document.querySelectorAll('details.cl-util-menu[open]').forEach(det=>{
    if(!det.contains(e.target) || e.target.closest('.cl-util-item')) det.removeAttribute('open');
  });
});

/* ---------------- Later workspaces ----------------
   The handlers for paper forms, pharmacy, care plans, leave and visit
   planning live in office_actions.js so that this file stays a router. They
   are merged here, after both registries exist, and behave exactly as if
   they had been typed above. */
Object.assign(ACTIONS, FORMS_ACTIONS);
Object.assign(FORMS, FORMS_FORMS);
Object.assign(ACTIONS, {
  'calendar-new-meeting': () => openCalendarMeetingForm(),
  'calendar-join-meeting': (d) => {
    const meeting = (DB.db.calendarEvents || []).find(e => e.id === d.id && e.kind === 'meeting');
    if (!meeting || !(meeting.visibleTo || []).includes(AUTH.user.id) && !canManageCalendarMeetings(AUTH.user))
      return toast('Meeting unavailable', 'This invite is not visible to your account.', 'err');
    try {
      const url = new URL(meeting.meetingUrl);
      if (url.protocol !== 'https:') throw new Error('HTTPS required');
      AUDIT.append({ actor:AUTH.user.id, action:'meeting.join_link_opened', entity:'calendar_event', entityId:meeting.id,
        detail:`Opened ${meeting.mode || 'audio/video'} meeting link for ${meeting.title}` });
      DB.save();
      const opened = window.open(url.href, '_blank', 'noopener,noreferrer');
      if (!opened) toast('Meeting link ready', 'Your browser blocked the new tab; allow pop-ups for the approved meeting provider.', 'warn');
    } catch (_e) { toast('Meeting link rejected', 'Only a valid HTTPS meeting provider URL can be opened.', 'err'); }
  },
});
Object.assign(FORMS, {
  'calendar-meeting-create': (d) => {
    const user = AUTH.user;
    if (!canManageCalendarMeetings(user)) return toast('Not permitted', 'Only Media and County Admin Assistant accounts may schedule meetings.', 'err');
    const title = String(d.get('title') || '').trim().slice(0, 120);
    const mode = String(d.get('mode') || 'video');
    const localAt = String(d.get('at') || '').trim();
    const duration = Number(d.get('duration') || 30);
    const agenda = String(d.get('agenda') || '').trim().slice(0, 1000);
    if (!title || !localAt || ![15,30,45,60,90,120].includes(duration)) return toast('Check meeting details', 'Title, start time and duration are required.', 'err');
    if (d.get('confidentiality') !== 'on' || d.get('approvedProvider') !== 'on')
      return toast('Acknowledgements required', 'Confirm confidentiality/data protection and an approved provider before scheduling.', 'err');
    const urlText = String(d.get('meetingUrl') || '').trim();
    let meetingUrl;
    try { const u = new URL(urlText); if (u.protocol !== 'https:' || u.username || u.password) throw new Error(); meetingUrl = u.href; }
    catch (_e) { return toast('Provider URL invalid', 'Use an approved HTTPS audio/video meeting URL.', 'err'); }
    const parsed = new Date(`${localAt}:00+03:00`);
    if (!Number.isFinite(parsed.getTime()) || parsed.getTime() <= Date.now()) return toast('Start time must be in the future', 'Enter a future Nairobi time.', 'err');
    const usernames = [...new Set(String(d.get('invitees') || '').split(/[\s,;]+/).map(x=>x.trim().toLowerCase()).filter(Boolean))];
    if (!usernames.length || usernames.length > 20) return toast('Invite 1–20 staff', 'Use active CareLink usernames separated by commas or lines.', 'err');
    const users = DB.db.users || [];
    const invitees = usernames.map(name => users.find(u=>String(u.username||'').toLowerCase()===name));
    if (invitees.some(u=>!u || u.active===false || u.status==='inactive')) return toast('Invitee not found', 'Every invitee must be an existing active CareLink account.', 'err');
    const participants = [...new Set([user.id, ...invitees.map(u=>u.id)])];
    DB.db.calendarEvents = DB.db.calendarEvents || [];
    const event = {
      id:uid('meet'), at:parsed.toISOString(), endAt:new Date(parsed.getTime()+duration*60000).toISOString(),
      title, kind:'meeting', mode:mode==='audio'?'audio':'video', meetingUrl, agenda,
      detail:`${mode==='audio'?'Audio':'Video'} meeting · ${duration} minutes · ${participants.length} attendees`,
      createdBy:user.id, createdAt:new Date().toISOString(), participantUserIds:participants, visibleTo:participants,
      status:'scheduled', governance:{ confidentialityAcknowledged:true, approvedProviderAcknowledged:true,
        policy:'LOMAMO confidentiality, data-protection, safeguarding and ethical-storytelling requirements', acknowledgedBy:user.id, acknowledgedAt:new Date().toISOString() },
    };
    DB.db.calendarEvents.push(event);
    AUDIT.append({actor:user.id, action:'meeting.scheduled', entity:'calendar_event', entityId:event.id,
      detail:`Scheduled ${event.mode} meeting '${title}' for ${event.at}; ${participants.length} participants; provider approval and confidentiality acknowledgements recorded.`});
    DB.save(); closeModal(true); toast('Meeting scheduled', 'Invited staff can see the private event in their CareLink calendar.', 'ok'); go('calendar');
  },
});
if(typeof registerCountyUrgentActions === 'function') registerCountyUrgentActions();

/* In the development workspace, show the intended referral workflow in the
   actual role consoles. Hosted clinical services are not redirected here. */
const DEV_REFERRALS = {
  desks(){ DB.db.developmentDesks=DB.db.developmentDesks||{};return DB.db.developmentDesks; },
  rows(){ DB.db.developmentReferrals=DB.db.developmentReferrals||[];return DB.db.developmentReferrals; },
  sameCounty(u, county){return Boolean(u && u.countyId && u.countyId===county);},
  canView(u,r){
    if(!this.sameCounty(u,r.countyId))return false;
    if(u.roleId==='ccc.clinician')return r.createdBy===u.id;
    if(['mcm','countyadmin'].includes(u.roleId))return true;
    if(['caregiver','coordinator','chw'].includes(u.roleId))return r.status==='approved' && (u.areaIds||[]).includes(r.areaId);
    return false;
  },
  render(u){
    if(!DEVELOPMENT_WORKSPACE)return '';
    const desks=this.desks();
    const ccc=(DB.db.users||[]).filter(x=>x.roleId==='ccc.clinician'&&this.sameCounty(u,x.countyId));
    const deskRows=ccc.map(x=>{const d=desks[x.id]||{};return {user:x,...d};});
    const actions=r=>{
      if(u.roleId==='mcm' && r.status==='submitted')return `<button class="btn btn-xs btn-primary" data-act="dev-referral-approve" data-id="${esc(r.id)}">Approve for field follow-up</button>`;
      return '';
    };
    const available=this.rows().filter(r=>this.canView(u,r));
    return pageHead('CCC / PSC referral workflow','Development implementation · MCM review precedes field visibility.',u.roleId==='ccc.clinician'?`<button class="btn btn-sm btn-primary" data-act="dev-referral-new">New referral</button>`:'')+
      (['mcm','countyadmin','ccc.clinician'].includes(u.roleId)?card('Referral desk authorisation',table([
        {label:'Desk',render:x=>esc(x.user.jobTitle||x.user.name)},
        {label:'MCM permission',render:x=>x.permittedBy?'Permitted':'Awaiting MCM'},
        {label:'County administrator',render:x=>x.authorizedBy?'Authorised':'Awaiting authorisation'},
        {label:'Action',render:x=>u.roleId==='mcm'&&!x.permittedBy?`<button class="btn btn-xs btn-primary" data-act="dev-desk-permit" data-id="${esc(x.user.id)}">Permit authorisation</button>`:u.roleId==='countyadmin'&&x.permittedBy&&!x.authorizedBy?`<button class="btn btn-xs btn-primary" data-act="dev-desk-authorize" data-id="${esc(x.user.id)}">Authorise desk</button>`:''}
      ],deskRows)): '')+
      card('Referrals',table([
        {label:'Patient',render:r=>esc((DB.db.patients||[]).find(p=>p.id===r.patientId)?.name||r.patientId)},
        {label:'Facility',render:r=>esc(r.facility)},
        {label:'Area',render:r=>esc(areaName(r.areaId))},
        {label:'Referral notes',render:r=>esc(r.notes)},
        {label:'Status',render:r=>esc(r.status)},
        {label:'Action',render:actions}
      ],available,{emptyMsg:'No referrals visible for this role.'}));
  },
  open(){openModal({title:'CCC / PSC referral workflow',sub:'Referral desk, MCM permission and county authorisation',wide:true,body:this.render(AUTH.user),footer:'<button class="btn btn-ghost" data-act="close-modal">Close</button>'});},
  refresh(){if(closeAllModals()===false)return;this.open();},
};
const DEV_REPORTS = {
  rows(){DB.db.developmentReports=DB.db.developmentReports||[];return DB.db.developmentReports;},
  canSeeDraft(u,r){return r.ownerId===u.id || r.recipientId===u.id;},
  render(u){
    const drafts=this.rows().filter(r=>this.canSeeDraft(u,r));
    const published=this.rows().flatMap(r=>(r.publications||[]).filter(p=>p.ownerId===u.id||p.recipientId===u.id));
    return pageHead('Department reports','Draft, share and publish reports in the development workspace.',`<button class="btn btn-sm btn-primary" data-act="dev-report-edit">New report</button>`)+
      card('Drafts and shared reports',table([
        {label:'Title',render:r=>esc(r.title)}, {label:'Author',render:r=>esc(userName(r.ownerId))},
        {label:'Shared with',render:r=>r.recipientId?esc(userName(r.recipientId)):'Private draft'},
        {label:'Version',render:r=>String(r.version)},
        {label:'',render:r=>`<button class="btn btn-xs btn-ghost" data-act="dev-report-open" data-id="${esc(r.id)}">Open</button>`}
      ],drafts,{emptyMsg:'No reports visible for this account.'}))+
      card('Published snapshots',table([
        {label:'Title',render:r=>esc(r.title)}, {label:'Published by',render:r=>esc(userName(r.ownerId))},
        {label:'Recipient',render:r=>esc(userName(r.recipientId))}, {label:'Version',render:r=>String(r.version)},
        {label:'',render:r=>`<button class="btn btn-xs btn-ghost" data-act="dev-report-snapshot" data-id="${esc(r.id)}">Open snapshot</button>`}
      ],published,{emptyMsg:'No published snapshots visible for this account.'}));
  }
};
const DEVELOPMENT_REQUESTS = [
  ['Paper forms and print previews','forms','In application'],
  ['Live and connection status','home','In application'],
  ['Finance expenditure card','finance','Layout in application; calculations need work'],
  ['Logo, themes and navigation identity','settings','In application'],
  ['Navigation behaviour','home','In application'],
  ['Workspace visual improvements','home','In application'],
  ['Referral, MCM review and account permission','referral-workflow','Development workflow available'],
  ['Department reports and private publication','reports','Development drafts and publication available'],
  ['4,444 patient register','patients','Development register loaded'],
  ['Assessment, care, reviews and discharge','clinicalmcm','Partially implemented'],
  ['Ownership and attribution','devconsole','Further work needed'],
  ['Hospital, pharmacy and TB','pharmacy','Further implementation needed'],
  ['Role-specific usage guidance','home','Initial guide available'],
  ['Location and presence','presence','Further implementation needed'],
  ['Provisioning and accounts','users','Provisional sign-in available'],
  ['Staff welfare','welfare','Further implementation needed'],
  ['Timing and recognition','recognition','Further implementation needed']
];
Object.assign(ACTIONS,{
  'dev-roadmap':()=>{if(!DEVELOPMENT_WORKSPACE)return;openModal({title:'Development roadmap',sub:'The 17 tracked areas and their current application destinations. Access depends on the selected role.',wide:true,body:table([
    {label:'#',render:r=>String(r.index+1)}, {label:'Requested area',render:r=>esc(r.item[0])},
    {label:'Current state',render:r=>esc(r.item[2])},
    {label:'Explore',render:r=>`<button class="btn btn-xs btn-ghost" data-act="dev-roadmap-open" data-v="${esc(r.item[1])}">Open</button>`}
  ],DEVELOPMENT_REQUESTS.map((item,index)=>({item,index}))),footer:'<button class="btn btn-ghost" data-act="close-modal">Close</button>'});},
  'dev-roadmap-open':d=>{if(!DEVELOPMENT_WORKSPACE)return;if(unsubmittedFormPending() || closeAllModals()===false)return toast('Finish the open form','Submit it or deliberately close it before changing pages.','warn');if(d.v==='referral-workflow')DEV_REFERRALS.open();else go(d.v);},
  'dev-report-edit':d=>{
    if(!DEVELOPMENT_WORKSPACE)return;const rec=d.id?DEV_REPORTS.rows().find(r=>r.id===d.id&&r.ownerId===AUTH.user.id):null;if(d.id&&!rec)return;
    const people=(DB.db.users||[]).filter(u=>u.status==='active'&&u.id!==AUTH.user.id);
    openModal({title:rec?'Edit department report':'New department report',sub:'Save privately or select a named recipient.',wide:true,
      body:`<form id="devReportForm"><input type="hidden" name="id" value="${esc(rec?.id||'')}">${field('Title','title','text',{required:true,value:rec?.title||''})}${field('Report content','body','textarea',{required:true,value:rec?.body||''})}${field('Share draft with','recipientId','select',{value:rec?.recipientId||'',options:[{v:'',l:'Private draft'},...people.map(u=>({v:u.id,l:u.name+' · '+u.username}))]})}</form>`,
      footer:'<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="dev-report-save">Save report draft</button>'});
  },
  'dev-report-save':()=>{
    if(!DEVELOPMENT_WORKSPACE)return;const f=document.querySelector('#devReportForm');if(!f||!f.reportValidity())return;const d=new FormData(f);
    let r=d.get('id')?DEV_REPORTS.rows().find(x=>x.id===d.get('id')&&x.ownerId===AUTH.user.id):null;if(d.get('id')&&!r)return;
    if(!r){r={id:uid('dreport'),ownerId:AUTH.user.id,version:0,publications:[]};DEV_REPORTS.rows().unshift(r);}
    r.title=String(d.get('title'));r.body=String(d.get('body'));r.recipientId=String(d.get('recipientId')||'');r.version++;r.updatedAt=todayISO();DB.save();
    const sheet=f.closest && f.closest('.modal-back'); if(sheet) dismissModal(sheet);
    if(!unsubmittedFormPending()) go('reports');
    toast('Draft saved','Report draft recorded in the development workspace.','ok');
  },
  'dev-report-open':d=>{
    if(!DEVELOPMENT_WORKSPACE)return;const r=DEV_REPORTS.rows().find(x=>x.id===d.id&&DEV_REPORTS.canSeeDraft(AUTH.user,x));if(!r)return;
    openModal({title:r.title,sub:'Draft version '+r.version,body:`<p style="white-space:pre-wrap">${esc(r.body)}</p><p class="small">${r.recipientId?'Shared with '+esc(userName(r.recipientId)):'Private draft'}</p>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>${r.ownerId===AUTH.user.id?`<button class="btn btn-ghost" data-act="dev-report-edit" data-id="${esc(r.id)}">Edit</button><button class="btn btn-primary" data-act="dev-report-publish" data-id="${esc(r.id)}">Publish snapshot</button>`:''}`});
  },
  'dev-report-publish':d=>{
    if(!DEVELOPMENT_WORKSPACE)return;
    if(unsubmittedFormPending())return toast('Finish the open form','Submit it or deliberately close it before publishing.','warn');
    const r=DEV_REPORTS.rows().find(x=>x.id===d.id&&x.ownerId===AUTH.user.id);if(!r)return;
    if(!r.recipientId)return toast('Choose a recipient','Edit the draft and choose the recipient before publishing.','warn');
    r.publications=r.publications||[];r.publications.unshift({id:uid('dpub'),ownerId:r.ownerId,recipientId:r.recipientId,title:r.title,body:r.body,version:r.version,publishedAt:todayISO()});DB.save();closeAllModals();go('reports');toast('Snapshot published','A separate copy was recorded for the named recipient.','ok');
  },
  'dev-report-snapshot':d=>{
    if(!DEVELOPMENT_WORKSPACE)return;const p=DEV_REPORTS.rows().flatMap(r=>r.publications||[]).find(x=>x.id===d.id&&(x.ownerId===AUTH.user.id||x.recipientId===AUTH.user.id));if(!p)return;
    openModal({title:p.title,sub:'Published version '+p.version,body:`<p style="white-space:pre-wrap">${esc(p.body)}</p>`,footer:'<button class="btn btn-ghost" data-act="close-modal">Close</button>'});
  },
  'dev-retry-save':()=>{if(!DEVELOPMENT_WORKSPACE)return;if(DEV_WORKSPACE.conflict)return toast('Newer workspace exists','Your changes remain in this tab. Save conflict requires reconciliation; do not refresh.','warn');DEV_WORKSPACE.flush();},
  'dev-referrals':()=>{if(DEVELOPMENT_WORKSPACE)DEV_REFERRALS.open();},
  'dev-desk-permit':d=>{
    if(!DEVELOPMENT_WORKSPACE||AUTH.user.roleId!=='mcm')return;
    const target=DB.db.users.find(u=>u.id===d.id&&u.roleId==='ccc.clinician');
    if(!target||!DEV_REFERRALS.sameCounty(AUTH.user,target.countyId))return;
    const desks=DEV_REFERRALS.desks();if(desks[target.id]?.permittedBy)return;
    desks[target.id]={permittedBy:AUTH.user.id,permittedAt:todayISO()};DB.save();
    /* The desk chain carries a named patient's referral from one named person to
       another. The record keeps who did what, but none of the three steps wrote
       to the audit trail, so a referral could carry an approval that left no
       ordered, hash-chained trace of how it became approved. */
    AUDIT.append({actor:AUTH.user.id,action:'devdesk.permitted',entity:'user',entityId:target.id,
      detail:`CCC desk permitted for ${target.username} (${target.countyId})`});
    DEV_REFERRALS.refresh();
  },
  'dev-desk-authorize':d=>{
    if(!DEVELOPMENT_WORKSPACE||AUTH.user.roleId!=='countyadmin')return;
    const target=DB.db.users.find(u=>u.id===d.id&&u.roleId==='ccc.clinician');const desk=DEV_REFERRALS.desks()[d.id];
    if(!target||!DEV_REFERRALS.sameCounty(AUTH.user,target.countyId)||!desk?.permittedBy||desk.authorizedBy)return;
    desk.authorizedBy=AUTH.user.id;desk.authorizedAt=todayISO();DB.save();
    AUDIT.append({actor:AUTH.user.id,action:'devdesk.authorized',entity:'user',entityId:target.id,
      detail:`CCC desk authorised for ${target.username} (${target.countyId})`});
    DEV_REFERRALS.refresh();
  },
  'dev-referral-new':()=>{
    if(!DEVELOPMENT_WORKSPACE||AUTH.user.roleId!=='ccc.clinician')return;
    if(!DEV_REFERRALS.desks()[AUTH.user.id]?.authorizedBy)return toast('Desk not yet authorised','The MCM permits the county administrator to authorise this desk first.','warn');
    // Every patient in the desk's county is selectable. The old first-200
    // truncation silently made most of the development register unreachable.
    const patients=(DB.db.patients||[]).filter(p=>p.countyId===AUTH.user.countyId);
    openModal({title:'New CCC / PSC referral',sub:'Submitted to the Medical Case Manager for review.',wide:true,
      body:`<form id="devReferralForm">${field('Patient','patientId','select',{required:true,hint:'All patients in this county are listed.',options:patients.map(p=>({v:p.id,l:p.code+' · '+p.name+' · '+areaName(p.areaId)}))})}${field('Facility','facility','text',{required:true,value:AUTH.user.facility||AUTH.user.jobTitle||''})}${field('Referral observations and support requested','notes','textarea',{required:true})}</form>`,
      footer:'<button class="btn btn-ghost" data-act="close-modal">Cancel</button><button class="btn btn-primary" data-act="dev-referral-submit">Submit for MCM review</button>'});
  },
  'dev-referral-submit':()=>{
    if(!DEVELOPMENT_WORKSPACE||AUTH.user.roleId!=='ccc.clinician'||!DEV_REFERRALS.desks()[AUTH.user.id]?.authorizedBy)return;
    const f=document.querySelector('#devReferralForm');if(!f||!f.reportValidity())return;const data=new FormData(f);
    const p=DB.db.patients.find(x=>x.id===data.get('patientId')&&x.countyId===AUTH.user.countyId);if(!p)return;
    DEV_REFERRALS.rows().unshift({id:uid('dref'),patientId:p.id,countyId:p.countyId,areaId:p.areaId,facility:String(data.get('facility')),notes:String(data.get('notes')),createdBy:AUTH.user.id,createdAt:todayISO(),status:'submitted'});
    DB.save();
    AUDIT.append({actor:AUTH.user.id,action:'devreferral.submitted',entity:'patient',entityId:p.id,
      detail:`CCC referral submitted for ${p.code}`,meta:{county:p.countyId,area:p.areaId}});
    const sheet=f.closest && f.closest('.modal-back');if(sheet)dismissModal(sheet);DEV_REFERRALS.open();toast('Referral submitted','Awaiting MCM review.','ok');
  },
  'dev-referral-approve':d=>{
    if(!DEVELOPMENT_WORKSPACE||AUTH.user.roleId!=='mcm')return;
    const r=DEV_REFERRALS.rows().find(x=>x.id===d.id);if(!r||r.status!=='submitted'||!DEV_REFERRALS.sameCounty(AUTH.user,r.countyId))return;
    r.status='approved';r.approvedBy=AUTH.user.id;r.approvedAt=todayISO();DB.save();
    AUDIT.append({actor:AUTH.user.id,action:'devreferral.approved',entity:'patient',entityId:r.patientId,
      detail:`CCC referral approved (${r.id})`,meta:{county:r.countyId}});
    DEV_REFERRALS.refresh();toast('MCM approval recorded','The referral is available to the appropriate field role.','ok');
  }
});

/* ---------------- Start ---------------- */
PAGER.install();
if(typeof document !== 'undefined' && (document.readyState === 'complete' || document.readyState === 'interactive')){
  setTimeout(boot, 0);
} else {
  window.addEventListener('DOMContentLoaded', boot);
}
