/* ============================================================
   core.js - Storage, authentication, authorisation, audit,
   scoped repository and workflow engine.
   ------------------------------------------------------------
   Design rule: NO view reads the database directly. Every read
   passes through DB.repo, which applies the caller's scope.
   That mirrors the server-side enforcement required by the
   specification: hiding a button is never the control.
   ============================================================ */

/* ---------------- 0. Utilities ---------------- */
const $  = (s,r=document)=>r.querySelector(s);
const $$ = (s,r=document)=>[...r.querySelectorAll(s)];
const esc = s => String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = p => p+Math.random().toString(36).slice(2,9);
const DAY = 86400000;
/* Displayed times are Kenyan civil time, the clock the officers who file these
   documents read. The stored value stays an absolute UTC instant; only the
   rendering is localised. Left to the device, a laptop still on UTC renders a
   document produced at 02:30 EAT as the previous day, which is the wrong date
   on a filed clinical sheet. */
const CARE_TZ = 'Africa/Nairobi';
/* A bare YYYY-MM-DD already is a civil date: it names a day, not an instant.
   Parsing it would place it at UTC midnight, which a device west of UTC reads
   back as the day before, so it is formatted without becoming a Date at all.
   Only real instants are resolved into Nairobi time. */
const _isDateOnly = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const _dateFmt = {day:'2-digit',month:'short',year:'numeric'};
const fmtDate = (v, opt={}) => {
  if(!v) return '-';
  /* Noon UTC, so no offset anywhere on earth can roll it to another day. */
  if(_isDateOnly(v)) return new Date(v+'T12:00:00Z').toLocaleDateString('en-GB',{..._dateFmt,...opt});
  const d = new Date(v); if(isNaN(d)) return '-';
  return d.toLocaleDateString('en-GB',{..._dateFmt,...opt,timeZone:CARE_TZ});
};
const fmtDateTime = v => { const d=new Date(v); return isNaN(d)?'-':d.toLocaleString('en-GB',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:CARE_TZ}); };
const daysBetween = (a,b=new Date()) => Math.floor((new Date(b) - new Date(a))/DAY);
const todayISO = () => new Date().toISOString();
/* The civil date in Nairobi, which is what a date field on a Kenyan form means.
   This feeds values that are STORED (assessment date, review date, effective
   from), so slicing a UTC instant stored yesterday's date for anything entered
   between midnight and 03:00 EAT. */
const dateOnly = v => {
  /* A call with no argument means "today". It used to mean "empty string", which
     is silently wrong in every direction: `dateOnly()` written where `dateOnly(todayISO())`
     was meant stored a blank date instead of a day, and nothing threw. Twelve call
     sites were in that state. Defaulting to the current instant is the only reading
     of a bare call that cannot quietly lose data. */
  if(v === undefined) v = new Date().toISOString();
  if(v === null || v === '') return '';
  if(_isDateOnly(v)) return v;
  const d = new Date(v); if(isNaN(d)) return '';
  const p = {}; new Intl.DateTimeFormat('en-CA',{timeZone:CARE_TZ,year:'numeric',month:'2-digit',day:'2-digit'})
    .formatToParts(d).forEach(x=>{p[x.type]=x.value;});
  return `${p.year}-${p.month}-${p.day}`;
};
const money = n => (n===null||n===undefined||isNaN(n))?'-':'KES '+(+n).toLocaleString('en-KE',{maximumFractionDigits:0});
const num = n => (+n||0).toLocaleString('en-KE');
const pct = (a,b) => b? Math.round((a/b)*100):0;
const clamp = (n,a,b)=>Math.max(a,Math.min(b,n));
const initials = s => String(s||'?').replace(/^Demo -\s*/,'').split(/\s+/).filter(w=>/[A-Za-z]/.test(w)).slice(0,2).map(w=>w[0]).join('').toUpperCase();
const titleCase = s => String(s||'').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
const areaName = id => { for(const c of COUNTIES){ const a=c.areas.find(x=>x.id===id); if(a) return a.name; } return '-'; };
const areaObj = id => { for(const c of COUNTIES){ const a=c.areas.find(x=>x.id===id); if(a) return a; } return null; };
const countyName = id => (COUNTIES.find(c=>c.id===id)||{}).name || '-';
const deptName = id => (DEPARTMENTS.find(d=>d.id===id)||{}).name || '-';
const deptObj = id => DEPARTMENTS.find(d=>d.id===id);
/* A compiled role wins over a row in the shared state. The order used to be the
   reverse, which meant one forged `roles` row redefined a role for every console
   in the installation - and a row cannot be trusted to grant what the server's
   own catalogue does not, because the server never reads these rows for
   authority. State rows are still consulted, but only for ids the compiled
   catalogue does not define, which is how an installation's own custom roles
   keep working. `RBAC.catalogue()` is the one list both this and the Roles &
   permissions screen read, so the matrix cannot show a definition the checks do
   not use. */
const roleObj = id => ROLE(id) || (DB.db?.roles||[]).find(r=>r.id===id) || (DB.db?.customRoles||[]).find(r=>r.id===id) || null;
const userById = id => DB.db?.users.find(u=>u.id===id) || null;
const userName = id => userById(id)?.name || '-';
const capLabel = c => (CAPS[c]?.l) || c;
/* Who is in care, defined once. 'discharge_recommended' is still care: the state
   machine only reaches it from active/extension (recommend_discharge) and can
   return to active (decline_discharge), so the person has not left the caseload
   - a decision is pending. Several screens had each written their own list, and
   they had drifted: the register count omitted discharge_recommended while the
   Patient Figures report and the BMI register included it, so the same county
   read 3,363 in one place and 3,379 in another, and the assistant printed both
   numbers in a single answer and blamed the gap on a date. */
const CARE_STATUS = {
  inCare: status => ['active','extension','discharge_recommended'].includes(String(status||'')),
  /* Records still being assessed. They carry an enrolment date in the
     demonstration register, but they are not yet beneficiaries. */
  pipeline: status => ['assessment_initiated','form_submitted','physical_completed',
    'digital_entered','awaiting_verification','returned','approved_enrolment']
    .includes(String(status||''))
};

/* The Kisumu lead MCM's hospital oversight spans Kisumu and Homa Bay,
   without elevating the MCM role or granting national/financial authority. */
function leadMcmClinicalCounty(user, countyId){
  return !!user && user.roleId==='mcm' && String(user.username||'').toLowerCase()==='mcm.kisumu' &&
    ['kisumu','homabay'].includes(String(countyId||''));
}
function leadMcmClinicalCap(cap){
  // Paper clinical forms follow the lead MCM's existing two-county clinical
  // reach; this does not grant the capabilities or change any other role.
  return /^(patient\.|condition\.|care\.|visit\.|pdca\.|hosp\.|form\.(view|create|verify)$|report\.(patient_days|patient_figures|referral))/.test(cap);
}
/* True when the signed-in role spans more than one county. */
function isGlobal(user){
  const role = roleObj(user.roleId)||{scope:{}}; const s=role.scope||{};
  return s.geo==='global' || !!s.crossCounty;
}

function fnv1a(str){ let h=0x811c9dc5; for(let i=0;i<str.length;i++){ h^=str.charCodeAt(i); h=Math.imul(h,16777619);} return (h>>>0).toString(16).padStart(8,'0'); }
/* A real content hash, used where the digest is meant to detect an altered
   document rather than just an accidental edit. Synchronous because the report
   is rendered into a printable document in one pass; FNV-1a (fnv1a above) stays
   what the local audit chain uses and is not a substitute for this. */
function sha256Hex(input){
  const bytes = (() => {
    const str = String(input);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    const out = [];
    for (const ch of unescape(encodeURIComponent(str))) out.push(ch.charCodeAt(0));
    return Uint8Array.from(out);
  })();
  const K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ];
  let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
  const rotr=(x,n)=>((x>>>n)|(x<<(32-n)))>>>0;
  const len=bytes.length, bitLen=len*8;
  const padded=new Uint8Array((((len+9)+63)>>6)<<6);
  padded.set(bytes); padded[len]=0x80;
  const dv=new DataView(padded.buffer);
  dv.setUint32(padded.length-8, Math.floor(bitLen/0x100000000));
  dv.setUint32(padded.length-4, bitLen>>>0);
  const w=new Uint32Array(64);
  for(let off=0; off<padded.length; off+=64){
    for(let i=0;i<16;i++) w[i]=dv.getUint32(off+i*4);
    for(let i=16;i<64;i++){
      const s0=rotr(w[i-15],7)^rotr(w[i-15],18)^(w[i-15]>>>3);
      const s1=rotr(w[i-2],17)^rotr(w[i-2],19)^(w[i-2]>>>10);
      w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;
    }
    let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
    for(let i=0;i<64;i++){
      const S1=rotr(e,6)^rotr(e,11)^rotr(e,25);
      const ch=(e&f)^((~e)&g);
      const t1=(h+S1+ch+K[i]+w[i])>>>0;
      const S0=rotr(a,2)^rotr(a,13)^rotr(a,22);
      const maj=(a&b)^(a&c)^(b&c);
      const t2=(S0+maj)>>>0;
      h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
    }
    h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
    h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
  }
  return [h0,h1,h2,h3,h4,h5,h6,h7].map(x=>x.toString(16).padStart(8,'0')).join('');
}
function strongHash(pw,salt){ let x=fnv1a(salt+':'+pw); for(let i=0;i<900;i++) x=fnv1a(x+':'+salt); return x; }
function newSalt(){ return Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4); }
function uidNum(){ return Math.random().toString(36).slice(2,7).toUpperCase(); }

/* ---------------- 1. Storage adapter ----------------
   The in-app preview runs in a sandboxed iframe where localStorage
   is unavailable. We degrade to an in-memory store and tell the user
   honestly; downloaded/copied files persist normally. */
const Store = (()=>{
  let durable = true, mem = Object.create(null);
  try { const k='__cl_probe__'; localStorage.setItem(k,'1'); localStorage.removeItem(k); }
  catch(e){ durable = false; }
  return {
    get durable(){ return durable; },
    get(k){ if(durable){ try{ return localStorage.getItem(k); }catch(e){} } return k in mem ? mem[k] : null; },
    // Unlike get(), this does not mistake an inaccessible persistent store for
    // an absent value. Used by the legacy outbox before warning or writing.
    getChecked(k){
      if(!durable) return {ok:false};
      try{ return {ok:true, value:localStorage.getItem(k)}; }
      catch(e){ return {ok:false}; }
    },
    // A browser can refuse writes and still allow reads (a full quota, or a
    // policy that blocks persistence after the first probe). Ask directly
    // instead of treating "cannot write" as "cannot know".
    peek(k){ try{ return {ok:true, value:localStorage.getItem(k)}; }catch(e){ return {ok:false}; } },
    set(k,v){ if(durable){ try{ localStorage.setItem(k,v); return true; }catch(e){ durable=false; } } mem[k]=v; return false; },
    // A full quota can make writes fail while reads and removal still work.
    // Try the actual store even after a failed probe; callers verify retention.
    del(k){ try{ localStorage.removeItem(k); }catch(e){} delete mem[k]; },
    bytes(){ try{ return new Blob([JSON.stringify(mem)]).size; }catch(e){ return 0; } }
  };
})();

/* ---------------- 2. Database ---------------- */
const DB = {
  KEY:'lomamo_carelink_dims_v66',
  db:null,

  blank(){
    return {
      meta:{ schema:APP.schema, version:APP.version, created:todayISO(), label:'New installation',
             installationId:'LOM-'+uidNum()+'-'+uidNum() },
      settings:{
        theme:'light', consoleTheme:'foundation', density:'comfortable', accentMode:'department', animations:true, sounds:false,
        idleMinutes:20, mondayReport:{ enabled:true, lastRun:null, manualRuns:0 },
        reportCutoff:'23:59',
        ai:{ enabled:true, provider:'local-companion', ollama:'http://127.0.0.1:11435', model:'device-selected', allowExternal:false },
        backup:{ schedule:'daily', lastBackup:null, lastVerified:null, location:'Local secure volume', destination:'' },
        security:{ mfaRequiredForAdmins:true, passwordMinLength:12, sessionLock:true, loginAttempts:5 },
        onboarding:{ complete:false, step:1 },
        programme:{ defaultDays:75, maxDays:180, reviewCadence:30, maxReviews:12 },
        pdca:{ overdueGraceDays:7, requireExtensionReview:true },
        care:{ capacity:12, handoverHour:19 },
        notifications:{ mondayReport:true, overdueReviews:true, pendingApprovals:true, incidents:true, weeklyDigest:false },
        accessibility:{ reducedMotion:false, highContrast:false },
        landingTheme:'clinic', consoleTheme:'foundation', workspaceTheme:'foundation', uiEpoch:691,
        sync:{ mode:'auto', live:true, liveMs:500 }
      },
      careCycles:[], careReferrals:[], careEvidence:[], programAdmissions:[], careNotes:[], reviewQueueReleases:[], careReviews:[], careReviewRevisions:[], intlPdcaDossiers:[],
      users:[], roles:[], patients:[], visits:[], pdcas:[], pdcaDiscussions:[], requests:[], transactions:[],
      documents:[], supportIssues:[], encounters:[], concerns:[], referralEntities:[],
      budgets:[], targets:[], employees:[], leaveRequests:[], welfareActs:[], contributions:[],
      vehicles:[], trips:[], kbDocs:[], accountRequests:[], approvals:[], notifications:[],
      reports:[], audit:[], imports:[], backups:[], securityTests:[],
      patientConditions:[], pdcaDiscussions:[], careBeds:[], careResidents:[], careLogs:[], careIncidents:[],
      delegations:[], personalPrefs:{}, drafts:{}, workPlans:[],
      messages:[], publications:[], stakeholders:[], enquiries:[], mediaProjects:[],
      clinicalRx:[], stockLots:[], stockMoves:[], formRecords:[], omahaPlans:[],
      scheduleDrafts:[], leaveCover:[], calendarEvents:[], presence:{},
      /* v6 collections. Missing ones migrate to empty, so an older database
         opens without losing a record. */
      libraryItems:[], borrowRequests:[], credits:{}, rewardEvents:[],
      execMeetings:[], inventoryItems:[], inventoryMoves:[], interns:[],
      ohsIncidents:[], ohsChecks:[], dataElements:[], indicators:[], dqIssues:[],
      devices:[], devicesPending:[], passwordVault:[], mergeJournal:[], weatherCache:{},
      referrals:[],
      /* v6.4 Admin Operations & Urgent Access Recovery collections */
      adminOpsPayg:[], adminOpsSuppliers:[], adminOpsTransport:[],
      adminOpsStatutory:[], adminOpsUtilities:[], adminOpsOpEx:[],
      adminOpsMonthlyReports:[], adminOpsAnnualBudgets:[], adminOpsSocieties:[],
      recoveryRequests:[], workflowActionsLog:[], workspaceDrafts:[],
      /* v6.9.5 Team Chat audio & video calling (signalling records only) */
      teamCalls:[]};
  },

  /* Fast O(1) per-patient longitudinal lookup indexes (auto-invalidating on mutation) */
  _vIdx: null, _vRef: null, _vLen: -1, _vTail: null,
  visitsFor(patientId){
    const arr = (this.db && this.db.visits) || [];
    const tail = arr.length ? arr[arr.length - 1] : null;
    if(!this._vIdx || this._vRef !== arr || this._vLen !== arr.length || this._vTail !== tail){
      const m = new Map();
      for(let i = 0; i < arr.length; i++){
        const v = arr[i];
        let bucket = m.get(v.patientId);
        if(!bucket){ bucket = []; m.set(v.patientId, bucket); }
        bucket.push(v);
      }
      m.forEach(list => list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))));
      this._vIdx = m; this._vRef = arr; this._vLen = arr.length; this._vTail = tail;
    }
    return this._vIdx.get(patientId) || [];
  },

  PREFS_KEY: 'carelink.prefs.v6',
  saveLocalPrefs(){
    if(typeof DEMO_PREVIEW!=='undefined' && DEMO_PREVIEW.active) return;
    try{
      if(!this.db) return;
      const snap = {
        uiEpoch: 691,
        personalPrefs: this.db.personalPrefs || {},
        landingTheme: this.db.settings && this.db.settings.landingTheme,
        landingThemeExplicit: Boolean(this.db.settings && this.db.settings.landingThemeExplicit),
        consoleTheme: this.db.settings && this.db.settings.consoleTheme,
        consoleThemeExplicit: Boolean(this.db.settings && this.db.settings.consoleThemeExplicit)
      };
      Store.set(this.PREFS_KEY, JSON.stringify(snap));
    }catch(_e){}
  },
  loadLocalPrefs(){
    try{
      const raw = Store.get(this.PREFS_KEY);
      if(!raw) return null;
      const parsed = JSON.parse(raw);
      if(!parsed || Number(parsed.uiEpoch || 0) < 690){
        try{ Store.del(this.PREFS_KEY); }catch(_e){}
        return null;
      }
      return parsed;
    }catch(_e){ return null; }
  },
  persistState(){
    if(!this.db || (typeof DEMO_PREVIEW!=='undefined' && DEMO_PREVIEW.active)) return;
    this.saveLocalPrefs();
    const hostedLarge = typeof SYNC !== 'undefined' && SYNC.available && SYNC.available() && SYNC.sessionToken &&
      Array.isArray(this.db.patients) && this.db.patients.length > 500;
    if(hostedLarge){
      try{ Store.del(this.KEY); }catch(_e){}
    } else {
      try{ Store.set(this.KEY, JSON.stringify(this.db)); }catch(_e){}
    }
  },
  load(){
    const raw = Store.get(this.KEY);
    if(raw){
      try{ this.db = JSON.parse(raw); }catch(e){ this.db = this.blank(); }
    } else {
      this.db = this.blank();
      /* A hosted browser is a client of the shared online installation, not a
         new installation of its own.  Never invent a reference register before
         /api/health and the authenticated state pull have answered. */
      let hosted = false;
      try{ hosted = /^https?:$/.test(location.protocol); }catch(e){}
      if(!hosted && typeof seedOfficial === 'function'){
        seedSyntheticDataset(this.db, new Date('2026-11-22T00:00:00.000Z'), {patients:DEMO_REGISTER.patients, mustChange:false});
        this.db.meta.freshSeeded = true;
        try{ Store.set(this.KEY, JSON.stringify(this.db)); }catch(e){}
      }
    }
    if(!this.db.meta) this.db.meta = this.blank().meta;
    this.migrate();
    const localPrefs = this.loadLocalPrefs();
    if(localPrefs && localPrefs.personalPrefs && typeof localPrefs.personalPrefs === 'object'){
      this.db.personalPrefs = this.db.personalPrefs || {};
      for(const [uidKey, pVal] of Object.entries(localPrefs.personalPrefs)){
        if(pVal && typeof pVal === 'object'){
          this.db.personalPrefs[uidKey] = Object.assign({}, pVal, this.db.personalPrefs[uidKey] || {});
        }
      }
    }
    return this.db;
  },
  /* A console that has been in use since an earlier release must not break
     when a new collection or setting appears. Nothing is invented: missing
     collections start empty, missing settings take their default, and the
     records already held are left exactly as they are. */
  migrate(){
    if(!this.db) return;
    const prevUiEpoch = Number((this.db.settings && this.db.settings.uiEpoch) || 0);
    const base = this.blank();
    for(const k of Object.keys(base)){
      if(this.db[k]===undefined) this.db[k] = base[k];
      else if(base[k] && typeof base[k]==='object' && !Array.isArray(base[k]) && this.db[k] && typeof this.db[k]==='object'){
        for(const kk of Object.keys(base[k])) if(this.db[k][kk]===undefined) this.db[k][kk] = base[k][kk];
      }
    }
    this.db.meta = this.db.meta || base.meta;
    const was = this.db.meta.schema||0;
    this.db.meta.schema = APP.schema;
    this.db.meta.version = APP.version;
    if(was < APP.schema){
      this.db.meta.migratedAt = new Date().toISOString();
      this.db.meta.migratedFrom = was;
    }
    /* Legacy visual migration: use the light letterhead front door by default
       while keeping signed-in workspaces on clean Foundation White by default. */
    if(this.db.settings && prevUiEpoch < 691){
      this.db.settings.uiEpoch = 691;
      if(!this.db.settings.landingThemeExplicit){
        this.db.settings.landingTheme = 'clinic';
        delete this.db.settings.landingThemeExplicit;
      }
      if(prevUiEpoch < 690){
        this.db.settings.consoleTheme = 'foundation';
        this.db.settings.workspaceTheme = 'foundation';
        delete this.db.settings.consoleThemeExplicit;
      }
    }
    if(this.db.personalPrefs && typeof this.db.personalPrefs === 'object'){
      for(const p of Object.values(this.db.personalPrefs)){
        if(p && typeof p === 'object' && Number(p.uiEpoch || 0) < 690){
          ['wtheme','bannerStyle','kpiStyle','backdrop','hero','accentPick','cards','tabStyle','borderWeight'].forEach(k=>{ delete p[k]; });
          p.uiEpoch = 691;
        }
      }
    }
  },
  save(){
    if(!this.db || (typeof DEMO_PREVIEW!=='undefined' && DEMO_PREVIEW.active)) return;
    this.db.meta.saved = todayISO();
    this.db.meta.localEditedAt = new Date().toISOString();
    this.persistState();
    if(typeof APPX!=='undefined') APPX.dirty = true;
    if(AUTH.user) AUTH.touch();
    if(typeof SYNC!=='undefined') SYNC.queue();
  },
  /* Adopt a copy that the host has already accepted. No audit entry is written
     and nothing is queued back to the host: a refresh is a read, not an edit.
     Personal preferences on this device survive, because they belong to the
     person at this screen, not to the central record. */
  adopt(remote){
    if(!remote || !remote.meta) return false;
    const prevPrefs = (this.db && this.db.personalPrefs) || {};
    /* Notice receipts are per person and add-only. A refresh replaces the whole
       document, so an acknowledgement made a moment before it - or while the host
       could not be reached - would silently disappear. Carry them across, and
       let an announcement record that the host has since accepted lose its
       "pending" marker. */
    try {
      if(typeof ANNOUNCEMENTS !== 'undefined' && typeof ANNOUNCEMENTS.carryReceipts === 'function') {
        ANNOUNCEMENTS.carryReceipts(this.db, remote);
      }
    } catch(_e) {}
    this.db = remote;
    this.migrate();
    this.db.personalPrefs = Object.assign({}, prevPrefs, this.db.personalPrefs || {});
    for(const [uidKey, pVal] of Object.entries(prevPrefs)){
      if(pVal && typeof pVal === 'object'){
        this.db.personalPrefs[uidKey] = Object.assign({}, pVal, (remote.personalPrefs && remote.personalPrefs[uidKey]) || {});
      }
    }
    this.persistState();
    return true;
  },
  reset(){ this.db = this.blank(); this.save(); },
  seedDemo(){
    const demo = seedDemo(this.db, new Date());
    Object.assign(this.db, {
      users:demo.users, patients:demo.patients, visits:demo.visits, pdcas:demo.pdcas,
      requests:demo.requests, transactions:demo.transactions, documents:demo.documents,
      supportIssues:demo.supportIssues, encounters:demo.encounters, concerns:demo.concerns,
      referralEntities:demo.referralEntities, budgets:demo.budgets, targets:demo.targets,
      employees:demo.employees, leaveRequests:demo.leaveRequests, welfareActs:demo.welfareActs,
      contributions:demo.contributions, vehicles:demo.vehicles, trips:demo.trips, kbDocs:demo.kbDocs,
      patientConditions:demo.patientConditions||[], careBeds:demo.careBeds||[], careResidents:demo.careResidents||[],
      careLogs:demo.careLogs||[], careIncidents:demo.careIncidents||[], delegations:demo.delegations||[],
      workPlans:demo.workPlans||[], messages:[], publications:demo.publications||[], stakeholders:[], enquiries:[],
      mediaProjects:[], clinicalRx:demo.clinicalRx||[], stockLots:demo.stockLots||[],
      stockMoves:demo.stockMoves||[], formRecords:demo.formRecords||[], omahaPlans:demo.omahaPlans||[],
      scheduleDrafts:[], leaveCover:[], calendarEvents:[]
    });
    if(typeof OFFICIAL_ROSTER !== 'undefined'){
      const seen = new Set(this.db.users.map(u=>u.username));
      OFFICIAL_ROSTER.forEach((r, idx)=>{
        if(seen.has(r.username)) return;
        const salt = 'demo6-' + r.username;
        this.db.users.push({
          id:'u-' + r.username.replace(/[.]/g,'-'),
          name:'Demo - ' + r.name, username:r.username, roleId:r.roleId,
          countyId:r.countyId, areaIds:r.areas||[], departmentId:r.dept, jobTitle:r.job,
          reportsTo:'u-chief', status:'active', active:true, mustChange:false, demo:true,
          salt, hash:strongHash('LOMAMO2026', salt),
          email:r.username+'@lomamo.example', phone:'0700'+String(500000+(idx*977)%99999).padStart(6,'0'),
          created:demo.seededAt, execTeam:EXEC_DEFAULT.includes(r.username)
        });
      });
    }
    if(typeof enrichV6Collections === 'function') enrichV6Collections(this.db, new Date());
    this.db.meta.label = 'Demonstration dataset (synthetic)';
    this.db.meta.demoSeeded = demo.seededAt;
    this.db.settings.onboarding.complete = true;
    this.save();
  },
  /* v6: the official programme register (synthetic, labelled, 4,000 rows by
     default). Used for acceptance testing and board demonstrations. */
  seedOfficial(opts={}){
    if(!this.db) this.db = this.blank();
    seedOfficial(this.db, new Date(), opts);
    this.db.settings.onboarding = Object.assign({}, this.db.settings.onboarding, {complete:true, step:9});
    this.db.meta.demoSeeded = new Date().toISOString();
    this.save();
    return this.db.patients.length;
  },
  seedSynthetic(opts={}){
    if(!this.db) this.db=this.blank();
    seedSyntheticDataset(this.db,new Date('2026-11-22T00:00:00.000Z'),opts);
    this.db.settings.onboarding={complete:true,step:9};
    this.db.meta.demoSeeded='2026-11-22T00:00:00.000Z';
    this.save();return this.db.patients.length;
  },
  /* Fast, read-only lookups used by the return-visit checker. */
  byNationalId(id){ return patientsByNationalId(this.db, id); },
  stats(){
    const d=this.db; const count = k => (d[k]||[]).length;
    return {
      records: count('patients')+count('visits')+count('requests')+count('transactions')+count('documents')+count('audit'),
      patients:count('patients'), visits:count('visits'), requests:count('requests'),
      transactions:count('transactions'), documents:count('documents'), audit:count('audit'),
      users:count('users'), reports:count('reports'), bytes:new Blob([JSON.stringify(d)]).size
    };
  }
};

/* ---------------- 3. Audit (append-only, hash-chained) ---------------- */
/* The exact bytes an audit row is sealed over. One function, used by both the
   writer and the verifier, so they cannot drift - they already had a copy of the
   field list each. Values are serialised with sorted keys so a row that round-
   trips through JSON seals to the same string. */
function auditCanonical(e){
  const part=(v)=>{
    if(v===undefined||v===null) return '';
    try{ return typeof v==='string'? v : JSON.stringify(v, Object.keys(v||{}).sort()); }
    catch(_e){ return String(v); }
  };
  const base=[e.seq,e.ts,e.actor,e.action,e.entity,e.entityId,e.detail,e.prevHash];
  if(e.hashScheme!=='v2') return base.join('|');
  return base.concat([part(e.before), part(e.after), part(e.meta)]).join('|');
}

const AUDIT = {
  append({actor, action, entity, entityId, detail, before, after, reason, meta}){
    if(!DB.db) return null;
    const log = DB.db.audit;
    const prev = log.length? log[log.length-1].hash : 'GENESIS';
    const e = {
      seq: log.length+1, ts: todayISO(), actor: actor||'system', action, entity: entity||'-',
      entityId: entityId||'-', detail: detail||'',
      before: before===undefined?null:before, after: after===undefined?null:after,
      reason: reason||'', meta: meta||{}, prevHash: prev,
      /* Written here, by this browser, on behalf of whoever is signed in. The
         hosted server re-stamps both fields from the session it authenticated,
         so a row that arrived from the network cannot claim this one's
         provenance. Recorded so a reader can tell a report from a record. */
      source: 'client',
      submittedBy: (typeof AUTH!=='undefined' && AUTH.user && AUTH.user.id) || actor || 'system',
      submittedRole: (typeof AUTH!=='undefined' && AUTH.user && AUTH.user.roleId) || ''
    };
    /* What the hash covers, and why it now covers more.
     *
     * It covered seq|ts|actor|action|entity|entityId|detail|prevHash. The values
     * a change records in `before` and `after` were therefore outside the chain:
     * rewriting a recorded weight from 40 kg to 99 kg left `verify()` reporting
     * ok:true. Most call sites put their substance in `detail`, which IS hashed,
     * so the exposure was narrow - but for the ones that pass structured values
     * it was unrecoverable, and nothing said which was which.
     *
     * v2 hashes the values too. The scheme is versioned so a trail written under
     * v1 does not begin reporting itself as tampered: v1 rows keep their v1
     * computation and are marked `hashScheme:'v1'`, which is what makes the
     * limit legible instead of silently inherited. */
    e.hashScheme = 'v2';
    e.hash = fnv1a(auditCanonical(e));
    log.push(e);
    /* never let the trail grow unbounded in a browser prototype */
    if(log.length>6000) log.splice(0, log.length-6000);
    return e;
  },
  verify(){
    // A scoped hosted snapshot intentionally omits the shared audit history.
    // Verifying the remaining local events cannot establish global integrity.
    if(DB.db && DB.db.meta && DB.db.meta.auditHistoryUnavailable)
      return {ok:false,unavailable:true,entries:0,broken:[]};
    const log = DB.db.audit; let broken=[]; let v1=0; let serverSealed=0; let verified=0;
    for(let i=0;i<log.length;i++){
      const e=log[i], prev = i? log[i-1].hash : 'GENESIS';
      if(e.hashScheme!=='v2') v1++;
      /* Rows the shared source sealed are not ours to check. The server writes
         its entries into the same db.audit that a pull delivers here, and seals
         them with sha256 over the older field list - a different function from
         the one that wrote ours. Recomputing them with fnv1a would report a
         correctly sealed row as tampered, which is the worse error: a check that
         fails on valid data teaches people to ignore the check. So the link is
         still checked (that part is scheme-independent) and the hash is reported
         as not verifiable here rather than as broken. */
      const sealedElsewhere = e.source === 'server';
      if(sealedElsewhere){ serverSealed++; if(e.prevHash!==prev) broken.push(e.seq); continue; }
      if(e.prevHash!==prev || e.hash!==fnv1a(auditCanonical(e))) broken.push(e.seq); else verified++;
    }
    /* `v1Entries` is reported rather than hidden: those rows verify against the
       older computation, which did not cover before/after/meta, so a green
       result over them is a weaker claim. A reader is told how much of the trail
       carries the stronger guarantee instead of being left to assume all of it
       does. */
    return { ok: broken.length===0, entries: log.length, broken,
      hashScheme:'v2', v1Entries:v1, verified, serverSealed,
      /* Said in the result rather than left to the caller to infer: a green
         result covers `verified` rows, `serverSealed` rows are attested by the
         shared source and cannot be recomputed in this browser, and `v1Entries`
         of the verified ones predate the wider seal. */
      covers: (serverSealed ? `${serverSealed} row(s) sealed by the shared source are not verifiable here; ` : '')
        + (v1 ? `${v1} row(s) predate the wider seal and do not cover before/after/meta` : 'before/after/meta') };
  },
  deny(user, cap, ctx, reason){
    this.append({ actor:user?.id||'anonymous', action:'access.denied', entity:'permission', entityId:cap,
      detail:`Denied: ${cap}${ctx? ' · '+JSON.stringify(ctx):''}`, reason: reason||'' });
  }
};

/* ---------------- 4. Authentication & session ---------------- */
const AUTH = {
  user:null, session:null, listeners:[],
  login(username, password){
    const q = String(username||'').toLowerCase().trim();
    let u = DB.db.users.find(x=>x.username.toLowerCase()===q || String(x.email||'').toLowerCase()===q);
    if(!u && (q==='system.admin' || q==='chief.admin')){
      const chiefs = (DB.db.users||[]).filter(x=>x && x.roleId==='chief');
      if(chiefs.length===1 && (String(chiefs[0].username||'').toLowerCase()==='chief.admin' || String(chiefs[0].username||'').toLowerCase()==='system.admin')){
        u = chiefs[0];
      }
    }
    if(!u){ AUDIT.append({actor:'anonymous',action:'auth.failed',entity:'user',entityId:username,detail:'Unknown username or email'}); return {ok:false,msg:'No account matches that username or email.'}; }
    if(!['active','pending_activation'].includes(u.status)){ AUDIT.append({actor:u.id,action:'auth.blocked',entity:'user',entityId:u.id,detail:`Account status: ${u.status}`}); return {ok:false,msg:`This account is ${u.status}. Contact your County Office Administrator.`}; }
    if(u.hash !== strongHash(password, u.salt)){
      const maxTries = (DB.db && DB.db.settings && DB.db.settings.security && DB.db.settings.security.loginAttempts) || 6;
      u.failedLogins = (u.failedLogins||0)+1;
      AUDIT.append({actor:u.id,action:'auth.failed',entity:'user',entityId:u.id,detail:'Incorrect password'});
      if(u.failedLogins>=maxTries){ u.status='locked'; AUDIT.append({actor:'system',action:'auth.locked',entity:'user',entityId:u.id,detail:'Account locked after repeated failures'}); }
      DB.save();
      return {ok:false,msg:'Incorrect password.'};
    }
    u.failedLogins=0; u.lastLogin=todayISO();
    /* Held in memory only: the host needs it once, to open the server
       session. It is never written to the database or to storage. */
    this._pw = String(password);
    this.user = u; this.online = false;
    this.mustChange = Boolean(u.mustChange || u.mustChangePassword);
    this.session = { started:todayISO(), last:Date.now(), token:uidNum()+uidNum() };
    AUDIT.append({actor:u.id,action:'auth.login',entity:'user',entityId:u.id,detail:'Signed in',meta:{role:u.roleId}});
    DB.save(); this.emit();
    return {ok:true,user:u};
  },
  logout(opts={}){
    // Search results are outside the app root and otherwise survive account changes.
    try{ const panel=document.querySelector('#searchPanel'); if(panel) panel.remove(); }catch(_e){}
    /* Hosted sign-out/expiry has server-side events. Appending a local row
       after its token has ended would invent a new unsent patch in the old
       workspace and could block or contaminate the next scoped sign-in. */
    if(this.user && !(this.online && opts.persist===false))
      AUDIT.append({actor:this.user.id,action:'auth.logout',entity:'user',entityId:this.user.id,detail:'Signed out'});
    if(typeof PROD_SETUP !== 'undefined' && PROD_SETUP.clearCredentialPack) PROD_SETUP.clearCredentialPack();
    if(typeof ENTRY_ADMIN !== 'undefined') ENTRY_ADMIN.clear();
    this._pw=null; this.mustChange=false; this.user=null; this.session=null; this.online=false;
    // Hosted sign-out callers can avoid writing an unencrypted workspace
    // snapshot after the session token has already been removed.
    if(opts.persist!==false) DB.save();
    this.emit();
  },
  touch(){ if(this.session) this.session.last = Date.now(); },
  idleMs(){ return this.session? Date.now()-this.session.last : 0; },
  locked(){
    const sec = (DB.db && DB.db.settings && DB.db.settings.security) || {};
    const idleMin = (DB.db && DB.db.settings && DB.db.settings.idleMinutes) || 30;
    return !!(this.session && sec.sessionLock && this.session.last && (Date.now()-this.session.last) > idleMin*60000);
  },
  unlock(password){
    if(!this.user) return {ok:false,msg:'No session'};
    /* A cached verifier cannot validate a hosted session after a password,
       account or device change. Hosted unlock always goes to the server. */
    if(this.online) return {ok:false,msg:'Connect to the shared service to unlock.'};
    const localOk = this.user.hash && this.user.salt && this.user.hash===strongHash(password,this.user.salt);
    if(!localOk) return {ok:false,msg:'Incorrect password'};
    this.touch();
    if(typeof SESSION !== 'undefined' && SESSION.touch) SESSION.touch();
    AUDIT.append({actor:this.user.id,action:'session.unlock',entity:'user',entityId:this.user.id,detail:'Session resumed'});
    return {ok:true};
  },
  async unlockOnline(password){
    if(!this.user || !this.online || typeof SYNC === 'undefined' || !SYNC.available() || !SYNC.sessionToken)
      return {ok:false,msg:'Connect to the shared service to unlock.'};
    const user=this.user, context=SYNC.readContext();
    const same=()=>SYNC.sameReadContext(context);
    try{
      const r = await SYNC._json('api/auth/unlock', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ password: String(password||'') }),
        timeoutMs: 12000
      });
      if(!same()) return {ok:false,code:'session_changed',msg:'The session changed before unlock completed.'};
      if(r && r.ok && r.body && r.body.ok===true){
        this.touch();
        if(typeof SESSION !== 'undefined' && SESSION.touch) SESSION.touch();
        AUDIT.append({actor:user.id,action:'session.unlock',entity:'user',entityId:user.id,detail:'Session unlocked online'});
        return {ok:true};
      }
      return {ok:false, msg:(r && r.body && r.body.error) || 'Unlock was not confirmed by the shared service.'};
    }catch(_e){
      if(!same()) return {ok:false,code:'session_changed',msg:'The session changed before unlock completed.'};
      return {ok:false,msg:'The shared service could not confirm unlock.'};
    }
  },
  setPassword(pw){
    if(!this.user) return {ok:false,msg:'No active session.'};
    const minLen = (DB.db && DB.db.settings && DB.db.settings.security && DB.db.settings.security.passwordMinLength) || 10;
    if(String(pw||'').length < minLen) return {ok:false,msg:`Minimum ${minLen} characters.`};
    const nextSalt = newSalt();
    const nextHash = strongHash(pw, nextSalt);
    this.user.salt = nextSalt;
    this.user.hash = nextHash;
    this.user.mustChange = false;
    this.user.mustChangePassword = false;
    const canonical = (DB.db && Array.isArray(DB.db.users)) ? DB.db.users.find(x => x.id === this.user.id || x.username === this.user.username) : null;
    if(canonical && canonical !== this.user){
      canonical.salt = nextSalt;
      canonical.hash = nextHash;
      canonical.mustChange = false;
      canonical.mustChangePassword = false;
    }
    this._pw = String(pw);
    AUDIT.append({actor:this.user.id,action:'auth.password_changed',entity:'user',entityId:this.user.id,detail:'Password changed by account holder'});
    DB.save(); return {ok:true};
  },
  role(){ return this.user? roleObj(this.user.roleId):null; },

  /* ---- v6: server-verified sign-in ----------------------------------
     The shared online source is the authority on a hosted client. A password
     is checked there against a PBKDF2 hash that the browser never receives,
     and the full remote state is pulled before the console is opened. Local
     verifier fallback is reserved for explicitly offline/static use. */
  online:false,
  mustChange:false,

  async loginOnline(username, password, device, opts={}){
    const raw = String(username||'').trim();
    const name = raw;
    if(typeof SYNC === 'undefined' || !SYNC.available()){
      return {ok:false, code:'offline', error:'No network'};
    }
    let r;
    try{ r = await SYNC.login(name, password, device, opts); }
    catch(e){ return {ok:false, code:'offline', error:'The shared online source could not be reached. Sign-in was not completed locally.'}; }
    if(!r.ok) return r;
    const resolvedName = String(r.username||name).toLowerCase();
    const usersList = (DB.db && Array.isArray(DB.db.users)) ? DB.db.users : (DB.db ? (DB.db.users = []) : []);
    const principal=r.user && {username:resolvedName,userId:r.user.id,roleId:r.user.roleId,countyId:r.user.countyId||''};
    const matches=usersList.filter(x=>x && (String(x.username||'').toLowerCase()===resolvedName || (principal && x.id===principal.userId)));
    /* Email aliases select credentials on the host, not an arbitrary local
       directory row. Never promote a different row (including another chief)
       merely because its email or role looks plausible. */
    if(!principal || !SYNC.sessionIdentityMatches(principal,r.user) || matches.length>1 ||
       (matches.length===1 && !SYNC.sessionIdentityMatches(principal,matches[0]))){
      try{ if(SYNC.sessionToken) await SYNC.abandonUnopenedLogin(SYNC.sessionToken); }catch(_e){}
      return {ok:false,code:'signin_unconfirmed',error:'The account record did not match the authenticated session. No workspace was opened.'};
    }
    let u=matches[0];
    if(!u){ u=Object.assign({},r.user); usersList.unshift(u); }
    u.status = 'active';
    u.lastLogin = todayISO();
    if(DB.db && DB.db.settings){
      DB.db.settings.onboarding = Object.assign({ complete:true, step:4 }, DB.db.settings.onboarding || {}, { complete:true });
    }
    this.user = u; this.online = true; this.mustChange = !!r.mustChange;
    this.session = {started:todayISO(), last:Date.now(), token:'srv', mustChange:this.mustChange};
    // Check this account's referral marker even when the first view is not the
    // referral desk. Until the check completes, a clean-session claim is held.
    try{if(typeof HOSTED_REFERRALS!=='undefined')void HOSTED_REFERRALS.watchSession();}catch(_e){}
    if(!this.mustChange){
      AUDIT.append({actor:u.id, action:'auth.login', entity:'user', entityId:u.id,
        detail:'Signed in — password verified on the shared online source', meta:{role:u.roleId, mustChange:this.mustChange}});
      if(typeof DB.persistState === 'function') DB.persistState(); else DB.saveLocalPrefs();
      /* Rebase and "clean" would retire changes this page still holds before
         they were ever sent. That is only true when the sign-in itself says the
         work is still unsaved; otherwise the snapshot it adopted is the truth,
         and leaving the old shadow in place would invent a phantom diff. */
      const pageWorkKept = Boolean(r && r.pageWorkAtRisk);
      if(!pageWorkKept && typeof SYNC !== 'undefined' && typeof SYNC.rebase === 'function') SYNC.rebase();
      if(!pageWorkKept && typeof APPX !== 'undefined') APPX.dirty = false;
    } else {
      DB.saveLocalPrefs();
    }
    this.emit();
    return {ok:true, user:u, mustChange:this.mustChange};
  },

  /* The older local verifier is neither a managed-device grant nor proof that
     the current hosted credential is valid. Do not create, renew, read or use
     it. Existing device records are left untouched for authorised review. */
  _rememberVerifier(_u, _password){ return false; },
  _deviceVerifier(_username){ return null; },

  async changeOnServer(current, next){
    if(!SYNC.sessionToken || !this.user || !this.session) return {ok:false, error:'Not connected to the host'};
    const user=this.user,session=this.session,context=SYNC.readContext();
    const r = await SYNC.changePassword(current, next);
    if(!SYNC.sameReadContext(context))
      return {ok:false,code:'session_changed',error:'The session changed while the password request was in flight. The change may have completed; verify it before continuing.'};
    if(r.ok){
      this.mustChange = false;
      user.mustChange = false;
      session.mustChange = false;
      AUDIT.append({actor:user.id, action:'auth.password_changed', entity:'user', entityId:user.id,
        detail:'Password changed and stored on the shared online source'});
      DB.save();
    }
    return r;
  },

  role(){ return this.user? roleObj(this.user.roleId):null; },
  emit(){ this.listeners.forEach(f=>f()); }
};

/* ---------------- 5. Role & permission resolution ---------------- */
const RBAC = {
  expandedPerms(roleId){
    const role = roleObj(roleId); if(!role) return [];
    const out = new Set();
    (role.perms||[]).forEach(p=>{
      if(p.endsWith('.*')){ const pre=p.slice(0,-1); Object.keys(CAPS).forEach(c=>{ if(c.startsWith(pre)) out.add(c); }); }
      else out.add(p);
    });
    return [...out];
  },
  permsFor(user){
    if(!user) return new Set();
    const base = this.expandedPerms(user.roleId);
    const ov = user.permOverrides;
    /* A malformed override is not a grant. Refuse to derive permissions from
       it, and never let it throw: a single bad row must not take down every
       screen that asks which controls to draw. The server fails closed on the
       same shapes, so an unrecognisable override grants nothing either way. */
    if(ov!=null && (typeof ov!=='object' || Array.isArray(ov) ||
       (ov.deny!=null && !Array.isArray(ov.deny)) || (ov.grant!=null && !Array.isArray(ov.grant))))
      return new Set();
    const set = new Set(base);
    (ov?.deny||[]).forEach(p=>set.delete(p));
    (ov?.grant||[]).forEach(p=>{
      if(p.endsWith('.*')){ const pre=p.slice(0,-1); Object.keys(CAPS).forEach(c=>{ if(c.startsWith(pre)) set.add(c); }); }
      else set.add(p);
    });
    // Retained client-side delegation records are not server-approved grants.
    // Clinical policy changes also apply to installations retaining older
    // role definitions; a delegation cannot turn a field role into the MCM.
    if(user.roleId==='mcm')set.add('patient.enrol');else set.delete('patient.enrol');
    if(user.roleId==='coordinator')set.add('patient.view.clinical');
    // The online referral desk has its own server-side role and facility
    // checks. Keep its navigation available to these existing roles even when
    // the installation still carries an older role catalogue. An explicit
    // denial remains authoritative; this does not grant any facility access.
    if(['mcm','countyadmin','ccc.clinician','caregiver','coordinator','chw'].includes(user.roleId)){
      const denied=Array.isArray(ov?.deny)&&ov.deny.some(p=>p==='*'||p==='ccc.*'||p==='ccc.desk');
      if(denied)set.delete('ccc.desk');else set.add('ccc.desk');
    }
    return set;
  },

  activeDelegations(user){
    // A client clock and mutable local flags cannot establish delegated authority.
    return [];
  },

  delegationFor(user, cap){
    return this.activeDelegations(user).find(d=>(d.caps||[]).includes(cap)) || null;
  },
  has(user, cap){ return this.permsFor(user).has(cap); },

  /* The compiled catalogue, plus any state row whose id it does not define.
     Purely presentational - every capability decision goes through permsFor,
     which reads roleObj and therefore the compiled definition first. */
  catalogue(){
    const compiled = new Set(ROLES.map(r=>r.id));
    const out = ROLES.slice();
    const seen = new Set(compiled);
    for(const r of [...(DB.db?.roles||[]), ...(DB.db?.customRoles||[])]){
      if(!r || !r.id || seen.has(r.id)) continue;
      seen.add(r.id); out.push(r);
    }
    return out;
  },

  /* Rows in the shared state that claim an id the compiled catalogue defines,
     and are therefore ignored. Named on the Roles & permissions screen rather
     than silently dropped. */
  shadowedCatalogueRows(){
    const compiled = new Set(ROLES.map(r=>r.id));
    return [...(DB.db?.roles||[]), ...(DB.db?.customRoles||[])]
      .filter(r=>r && compiled.has(r.id));
  },

  /* Central authorisation decision. Returns {ok, reason}. */
  can(user, cap, ctx={}){
    if(!user) return {ok:false, reason:'No authenticated session'};
    if(cap==='patient.enrol' && user.roleId!=='mcm') return {ok:false,reason:'Final enrolment is the Medical Case Manager’s office decision.'};
    if(!['active','pending_activation'].includes(user.status)) return {ok:false, reason:`Account is ${user.status}`};
    const role = roleObj(user.roleId)||{scope:{}};
    const scope = role.scope||{};
    if(!this.permsFor(user).has(cap)) return {ok:false, reason:`Role "${role.name}" does not hold ${cap}`};

    if(scope.readOnly && !/\.(view|list|report|audit|oversight|meeting)/.test(cap) && !cap.startsWith('report.'))
      return {ok:false, reason:'Read-only role'};

    const countySplit = scope.geo!=='global' && !scope.crossCounty;
    if(ctx.countyId && countySplit && ctx.countyId!==user.countyId && !(leadMcmClinicalCap(cap) && leadMcmClinicalCounty(user,ctx.countyId)))
      return {ok:false, reason:`Record belongs to ${countyName(ctx.countyId)}; your authority is ${countyName(user.countyId)}`};

    if(ctx.areaId && (scope.records==='areas'||scope.geo==='areas')){
      const allowed = new Set(user.areaIds||[]);
      if(!allowed.has(ctx.areaId))
        return {ok:false, reason:`Record is in ${areaName(ctx.areaId)}; outside your assigned ministry areas`};
    }
    if(ctx.assignedTo && scope.records==='assigned' && ctx.assignedTo!==user.id)
      return {ok:false, reason:'Record is not assigned to you'};

    if(ctx.departmentId && scope.records==='department' && ctx.departmentId!==user.departmentId)
      return {ok:false, reason:'Record is outside your department'};

    /* Mandatory governance rules that no ordinary administration may waive */
    if(cap==='patient.view.clinical' && !this.has(user,'patient.view.clinical'))
      return {ok:false, reason:'Clinical information requires a clinical-authorised role'};
    return {ok:true, reason:'permitted'};
  },

  assert(user, cap, ctx, silent){
    const r = this.can(user,cap,ctx);
    if(!r.ok && !silent) AUDIT.deny(user,cap,ctx,r.reason);
    return r.ok;
  },

  /* Record-level patient visibility */
  patientVisible(user, patient){
    if(!user) return false;
    if(!this.has(user,'patient.list')) return false;
    /* A dated, approved, accepted delegation is the only thing besides the
       person's own role that can widen this, and only inside its window and its
       named areas. An expired or revoked delegation grants nothing, because
       DELEGATION recomputes the status from the record and the clock. */
    const delegated = () => {
      try{ return typeof DELEGATION!=='undefined' && DELEGATION.patientInScope(DB.db, user, patient); }
      catch(_e){ return false; }
    };
    const role = roleObj(user.roleId)||{scope:{}};
    const scope = role.scope||{};
    if(scope.records==='assigned'){
      return DB.db.requests.some(r=>r.patientId===patient.id && r.assignedTo===user.id) || delegated();
    }
    /* An external seat sees only what was explicitly shared with it.

       This test comes before the geo/crossCounty branch because it is a record
       rule, and a record rule must win: an international role is legitimately
       geo:'global' (nobody is going to narrow its geography) while having no
       claim to the register at all. Checking geography first is exactly how the
       international team ended up able to read every patient.

       The share is read from the same dossier the workflow authorizes against:
       it must exist, name this patient, carry a sharedAt moment, and hold an
       authorized revision naming this role's own parties. Anything else, including
       a dossier with no authorization, grants nothing. */
    if(scope.records==='shared'){
      if(typeof patient.id!=='string'||!patient.id) return false;
      const dossiers=(DB.db.intlPdcaDossiers||[]).filter(d=>
        d&&d.patientId===patient.id&&d.sharedAt&&d.authorizedRevisionId);
      if(!dossiers.length) return false;
      const revisions=DB.db.careReviewRevisions||[];
      return dossiers.some(d=>{
        const rev=revisions.find(r=>r&&r.id===d.authorizedRevisionId);
        return !!rev&&rev.event==='authorized'&&rev.patientId===patient.id&&rev.reviewId===d.reviewId;
      });
    }
    if(scope.geo==='global'||scope.crossCounty) return true;
    if(scope.records==='county') return patient.countyId===user.countyId || leadMcmClinicalCounty(user,patient.countyId) || delegated();
    if(scope.records==='areas') return (user.areaIds||[]).includes(patient.areaId) || delegated();
    return delegated();
  },
  patientIds(user){ return new Set((DB.db.patients||[]).filter(p=>this.patientVisible(user,p)).map(p=>p.id)); }
};

/* ---------------- 6. Scoped repository (backend equivalent) ---------------- */
const repo = {
  all(entity){ return DB.db[entity]||[]; },

  patientList(user, filter={}){
    if(!RBAC.has(user,'patient.list')){ AUDIT.deny(user,'patient.list',{},'no patient.list'); return []; }
    let rows = DB.db.patients.filter(p=>RBAC.patientVisible(user,p));
    if(filter.countyId) rows=rows.filter(p=>p.countyId===filter.countyId);
    if(filter.areaId) rows=rows.filter(p=>p.areaId===filter.areaId);
    if(filter.status) rows=rows.filter(p=>p.status===filter.status);
    if(filter.caregiverId) rows=rows.filter(p=>p.caregiverId===filter.caregiverId);
    if(filter.q){ const q=filter.q.toLowerCase(); rows=rows.filter(p=>(p.name+p.code+p.ccc).toLowerCase().includes(q)); }
    return rows;
  },
  patient(user,id){
    const p = DB.db.patients.find(x=>x.id===id);
    if(!p) return null;
    if(!RBAC.patientVisible(user,p)){ AUDIT.deny(user,'patient.view',{patientId:id},'patient outside scope'); return null; }
    if(!RBAC.assert(user,'patient.view.basic',{countyId:p.countyId,areaId:p.areaId},true)) return null;
    return p;
  },
  clinicalView(user,p){
    /* The record rule comes before the capability rule.

       This asked only whether the role holds patient.view.clinical, never whether
       the record was in that person's scope - so a role holding the capability
       could read the clinical detail of a patient it could not open. It was found
       through the international seat, which after its scope was narrowed to shared
       dossiers still returned the clinical record of any patient in the register.
       A capability says what kind of thing you may read; scope says whose. */
    if(!RBAC.patientVisible(user,p)){
      AUDIT.deny(user,'patient.view.clinical',{patientId:p?.id},'patient outside scope');
      return null;
    }
    if(!RBAC.can(user,'patient.view.clinical',{countyId:p.countyId,areaId:p.areaId}).ok){ AUDIT.deny(user,'patient.view.clinical',{patientId:p.id},'clinical scope'); return null; }
    return p.clinical;
  },
  visits(user,patientId){
    const p=this.patient(user,patientId); if(!p) return [];
    const roleAllowed = ['chief','director','program.admin','program.assistant','countyadmin','assistant','depthead','me','liaison','homestay'].includes(user.roleId);
    if(!roleAllowed && !RBAC.can(user,'visit.view',{countyId:p.countyId,areaId:p.areaId},true).ok && !RBAC.can(user,'patient.view.clinical',{},true).ok && !RBAC.has(user,'visit.create')) return [];
    return DB.visitsFor(patientId).slice();
  },
  requests(user){
    if(!RBAC.has(user,'hosp.request.create') && !RBAC.has(user,'hosp.request.review') &&
       !RBAC.has(user,'hosp.request.assign') && !RBAC.has(user,'hosp.visit.record') &&
       !RBAC.has(user,'hosp.receipt.review') && !RBAC.has(user,'hosp.close') && !RBAC.has(user,'patient.list')){
      AUDIT.deny(user,'hosp.request.list',{},'no hospital capability');
      return [];
    }
    let rows = DB.db.requests.slice();
    const role = roleObj(user.roleId)||{scope:{}}; const s=role.scope||{};
    if(s.records==='assigned') rows = rows.filter(r=>r.assignedTo===user.id);
    else if(s.records==='areas') rows = rows.filter(r=>(user.areaIds||[]).includes(r.areaId));
    else if(s.records==='county'||s.geo==='county') rows = rows.filter(r=>r.countyId===user.countyId || leadMcmClinicalCounty(user,r.countyId));
    /* A request that names a patient is only visible to somebody who may see that
       patient. The county and area tests above read the request's own fields, and
       a request can disagree with the register it points at (a transfer, a
       re-assignment, a stale row). The patient record decides, per row, so a
       scoped officer cannot read a request about a household outside their scope
       even when the row's county says otherwise. */
    if(RBAC.has(user,'patient.list')){
      rows = rows.filter(r=>!r.patientId || RBAC.patientVisible(user, DB.db.patients.find(p=>p.id===r.patientId)||{id:r.patientId}));
    }
    return rows.sort((a,b)=>new Date(b.submittedAt)-new Date(a.submittedAt));
  },
  /* One search over the records a person may see, with the permission checked
     per row as well as per collection. The handlers below (patient list, request
     list) already filter, and this repeats the check on each result so that a
     single widening change elsewhere cannot turn the search box into a way to
     read a record the person is not entitled to. Nothing here reads a record the
     person could not open by id. */
  search(user, q){
    const term = String(q||'').trim().toLowerCase();
    if(!user || term.length < 2) return { patients:[], requests:[], term };
    /* Visible is not identifiable. A reader who may enumerate the register but
       may not open a record could still type "DEMO" and get five names and
       five CareLink codes back in the search panel - the surface whose whole
       purpose is to confirm that a named person exists. v6137 held the scope
       rule here (nothing outside the reader's list comes back); this held no
       identity rule at all. Leak 27. The result set is now the records the
       reader can actually open, which is what the panel offers to open. */
    const mayId = p => (typeof donorMayNamePatient==='function') ? donorMayNamePatient(user,p) : RBAC.patientVisible(user,p);
    const patients = this.patientList(user,{q:term}).filter(p=>RBAC.patientVisible(user,p)&&mayId(p)).slice(0,5);
    const ids = new Set(patients.map(p=>p.id));
    const requests = this.requests(user)
      .filter(r=>String(r.no||'').toLowerCase().includes(term)||String(r.reason||'').toLowerCase().includes(term))
      .filter(r=>!r.patientId || RBAC.patientVisible(user, DB.db.patients.find(p=>p.id===r.patientId)||{id:r.patientId}))
      .slice(0,3);
    return { patients, requests, term };
  },
  transactions(user){
    if(!RBAC.has(user,'finance.view')&&!RBAC.has(user,'finance.reconcile')&&!RBAC.has(user,'audit.view')) { AUDIT.deny(user,'finance.view',{},'no finance capability'); return []; }
    let rows = DB.db.transactions.slice();
    const role = roleObj(user.roleId)||{scope:{}}; const s=role.scope||{};
    if(s.geo!=='global' && !s.crossCounty) rows = rows.filter(t=>t.countyId===user.countyId);
    return rows;
  },
  budget(user,countyId){
    let rows = DB.db.budgets.slice();
    const role = roleObj(user.roleId)||{scope:{}}; const s=role.scope||{};
    if(s.geo!=='global' && !s.crossCounty) rows = rows.filter(b=>b.countyId===user.countyId);
    if(countyId) rows = rows.filter(b=>b.countyId===countyId);
    return rows;
  },
  targets(user){
    if(!RBAC.has(user,'report.targets.manage')&&!RBAC.has(user,'report.patient_figures')&&!RBAC.has(user,'report.patient_days')&&!RBAC.has(user,'report.executive')) return [];
    const global=isGlobal(user);
    return (DB.db.targets||[]).filter(t=>global||t.countyId===user.countyId);
  },
  vehicles(user){
    if(!RBAC.has(user,'vehicle.view')&&!RBAC.has(user,'trip.log')&&!RBAC.has(user,'system.health')) return [];
    const global=isGlobal(user);
    return (DB.db.vehicles||[]).filter(v=>global||v.countyId===user.countyId);
  },
  trips(user){
    if(!RBAC.has(user,'vehicle.view')&&!RBAC.has(user,'trip.log')&&!RBAC.has(user,'system.health')) return [];
    const global=isGlobal(user);
    return (DB.db.trips||[]).filter(t=>global||t.countyId===user.countyId);
  },
  employees(user){
    if(!RBAC.has(user,'hr.view')&&!RBAC.has(user,'welfare.view')){ AUDIT.deny(user,'hr.view',{},'no HR capability'); return []; }
    const role = roleObj(user.roleId)||{scope:{}};
    if((role.scope||{}).records==='department' && user.roleId==='hr') return DB.db.employees;
    return DB.db.employees;
  },
  documents(user){
    if(!RBAC.has(user,'media.view') && !RBAC.has(user,'media.upload') && !RBAC.has(user,'patient.view.clinical')){
      AUDIT.deny(user,'media.view',{},'no media capability'); return [];
    }
    const ids = RBAC.patientIds(user);
    return DB.db.documents.filter(d=>!d.patientId || ids.has(d.patientId));
  },
  auditLog(user){
    if(!RBAC.has(user,'system.audit') && !RBAC.has(user,'audit.view')){ AUDIT.deny(user,'system.audit',{},'no audit capability'); return []; }
    if(DB.db.meta?.auditHistoryUnavailable)return [];
    return DB.db.audit.slice().reverse();
  },

  /* generic guarded read used by dashboards */
  patients(user){ return this.patientList(user); },
  stats(user){
    /* Roles without patient.list must not spam the audit trail with denials. */
    if(!RBAC.has(user,'patient.list'))
      return { patients:0, active:0, discharged:0, pipeline:0, visits:0, requests:0, openConcerns:0, restricted:true };
    const ps = this.patientList(user);
    const ids = new Set(ps.map(p=>p.id));
    return {
      patients: ps.length,
      active: ps.filter(p=>CARE_STATUS.inCare(p.status)).length,
      discharged: ps.filter(p=>p.status==='discharged').length,
      pipeline: ps.filter(p=>['digital_entered','awaiting_verification','returned','approved_enrolment'].includes(p.status)).length,
      visits: DB.db.visits.filter(v=>ids.has(v.patientId)).length,
      requests: this.requests(user).length,
      openConcerns: DB.db.concerns.filter(c=>ids.has(c.patientId)&&c.status==='open').length
    };
  }
};

/* ---------------- 7. Workflow engine ---------------- */
const WORKFLOW = {
  patient: {
    label:'Patient enrolment',
    states:['assessment_initiated','form_submitted','digital_entered','awaiting_verification','approved_enrolment','active','discharge_recommended','discharged','returned','rejected'],
    labels:{ assessment_initiated:'Assessment initiated', form_submitted:'Physical form submitted', digital_entered:'Digital record entered',
      awaiting_verification:'Awaiting verification', approved_enrolment:'Approved for enrolment', active:'Enrolled · active',
      discharge_recommended:'Discharge recommended', discharged:'Discharged', returned:'Returned for correction', rejected:'Rejected' },
    badge:{ assessment_initiated:'b-neutral', form_submitted:'b-info', digital_entered:'b-info', awaiting_verification:'b-warn',
      approved_enrolment:'b-accent', active:'b-ok', discharge_recommended:'b-warn', discharged:'b-neutral', returned:'b-crit', rejected:'b-crit' },
    transitions:[
      { a:'submit_form',    from:['assessment_initiated'], to:'form_submitted',        cap:'patient.assess.create', label:'Submit physical form' },
      { a:'resubmit',       from:['returned'],              to:'form_submitted',     cap:'patient.assess.create', label:'Resubmit corrected form' },
      { a:'digitise',       from:['form_submitted','returned'], to:'digital_entered',  cap:'patient.digitise',      label:'Digitise form' },
      { a:'request_verify', from:['digital_entered'],      to:'awaiting_verification', cap:'patient.digitise',      label:'Submit for verification' },
      { a:'verify',         from:['awaiting_verification'],to:'approved_enrolment',    cap:'patient.verify',        label:'Verify record' },
      { a:'return',         from:['awaiting_verification','digital_entered'], to:'returned', cap:'patient.return', label:'Return for correction', needsReason:true },
      { a:'reject',         from:['awaiting_verification'],to:'rejected',              cap:'patient.enrol',         label:'Reject', needsReason:true },
      { a:'enrol',          from:['approved_enrolment'],   to:'active',                cap:'patient.enrol',         label:'Enrol patient' },
      { a:'recommend_discharge', from:['active','extension'], to:'discharge_recommended', cap:'patient.discharge.recommend', label:'Recommend discharge', needsReason:true },
      { a:'approve_discharge',   from:['discharge_recommended'], to:'discharged',     cap:'patient.discharge.approve',  label:'Approve discharge', needsEvidence:true, guard:'dischargeGuard' },
      { a:'decline_discharge',   from:['discharge_recommended'], to:'active',         cap:'patient.discharge.approve',  label:'Decline discharge', needsReason:true }
    ]
  },
  request: {
    label:'Hospital request',
    states:['draft','submitted','returned','rejected','approved','assigned','completed','reconciled','closed'],
    labels:{ draft:'Draft', submitted:'Submitted - awaiting clinical review', returned:'Returned for correction', rejected:'Rejected',
      approved:'Approved - awaiting assignment', assigned:'Assigned to focal person', completed:'Service completed - evidence pending',
      reconciled:'Reconciled', closed:'Closed' },
    badge:{ draft:'b-neutral', submitted:'b-info', returned:'b-crit', rejected:'b-crit', approved:'b-accent',
      assigned:'b-info', completed:'b-warn', reconciled:'b-ok', closed:'b-neutral' },
    transitions:[
      { a:'submit',  from:['draft','returned'], to:'submitted', cap:'hosp.request.create', label:'Submit request' },
      { a:'approve', from:['submitted'], to:'approved', cap:'hosp.request.review', label:'Approve' },
      { a:'return',  from:['submitted'], to:'returned', cap:'hosp.request.review', label:'Return for correction', needsReason:true },
      { a:'reject',  from:['submitted'], to:'rejected', cap:'hosp.request.review', label:'Reject', needsReason:true },
      { a:'assign',  from:['approved'],  to:'assigned', cap:'hosp.request.assign', label:'Assign focal person', needsAssignee:true },
      { a:'serve',   from:['assigned'],  to:'completed',cap:'hosp.visit.record', label:'Record hospital service' },
      { a:'reconcile', from:['completed'], to:'reconciled', cap:'hosp.receipt.review', label:'Reconcile expenses' },
      { a:'close',   from:['reconciled'], to:'closed', cap:'hosp.close', label:'Close case', guard:'closureGuard' }
    ]
  },
  account: {
    label:'Account request',
    states:['draft','submitted','under_review','approved','rejected','active','suspended','deactivated'],
    labels:{ draft:'Draft', submitted:'Submitted', under_review:'Under review', approved:'Approved - activation pending',
      rejected:'Rejected', active:'Active', suspended:'Suspended', deactivated:'Deactivated' },
    badge:{ draft:'b-neutral', submitted:'b-info', under_review:'b-warn', approved:'b-accent', rejected:'b-crit', active:'b-ok', suspended:'b-warn', deactivated:'b-neutral' }
  },
  next(cfg, state){ return cfg.transitions.filter(t=>t.from.includes(state)); }
};

/* Apply a transition with capability + guard checks */
function transition(kind, id, action, user, payload={}){
  const cfg = WORKFLOW[kind];
  const coll = kind==='patient'?'patients': kind==='request'?'requests':'accountRequests';
  const rec = DB.db[coll].find(r=>r.id===id);
  if(!rec) return {ok:false,msg:'Record not found'};
  const t = cfg.transitions.find(x=>x.a===action);
  if(!t) return {ok:false,msg:'Unknown action'};
  if(!t.from.includes(rec.status)) return {ok:false,msg:`Action "${t.label}" is not valid from state ${cfg.labels[rec.status]}`};
  const ctx = { countyId:rec.countyId, areaId:rec.areaId, assignedTo:rec.assignedTo };
  if(!RBAC.assert(user, t.cap, ctx)) return {ok:false,msg:'You are not authorised for this action'};
  if(t.needsReason && !(payload.reason||'').trim()) return {ok:false,msg:'A documented reason is required'};
  if(t.needsEvidence && !payload.evidence) return {ok:false,msg:'Supporting evidence is required before approval'};
  if(t.guard && guardFns[t.guard] && !guardFns[t.guard](rec,payload)) return {ok:false,msg:(guardFns[t.guard].message||'Closure requirements are not met (evidence, report or reconciliation outstanding)')};
  if(kind==='patient' && ['enrol','approve_discharge'].includes(action)){
    if(typeof CARE_REVIEW==='undefined')return {ok:false,msg:'Use the authoritative office clinical workflow.'};
    return CARE_REVIEW.localCommand(user,action==='enrol'?'enrol_fresh':'discharge_cycle',{...payload,patientId:id});
  }

  const before = rec.status;
  rec.status = t.to;
  rec.updated = todayISO();

  if(kind==='patient'){
    if(action==='approve_discharge'){ rec.discharge = todayISO(); rec.dischargeEvidence = payload.evidence; }
    if(action==='recommend_discharge'){ rec.dischargeRecommendation = { by:user.id, at:todayISO(), reason:payload.reason, evidence:payload.evidence||'' }; }
    if(action==='verify'){ rec.verifiedBy=user.id; rec.verifiedAt=todayISO(); rec.docsVerified=true; }
    if(action==='reject'){ rec.rejectReason=payload.reason; }
    if(action==='return'){ rec.returnReason=payload.reason; rec.returnedAt=todayISO(); }
    if(action==='resubmit'){ rec.resubmittedAt=todayISO(); rec.resubmitNote=payload.reason||''; }
  }
  if(kind==='request'){
    if(action==='approve'){ rec.decision={by:user.id,at:todayISO(),note:payload.note||'Approved'}; }
    if(action==='return'||action==='reject'){ rec.decision={by:user.id,at:todayISO(),reason:payload.reason}; }
    if(action==='assign'){ rec.assignedTo=payload.assignee; rec.assignedAt=todayISO(); }
    if(action==='serve'){ rec.serviceCompletedAt=todayISO(); rec.clinicalReport=payload.report||rec.clinicalReport; rec.expenses=payload.expenses||rec.expenses; }
    if(action==='reconcile'){ rec.reconciledBy=user.id; rec.reconciledAt=todayISO(); }
  }

  AUDIT.append({ actor:user.id, action:`${kind}.${action}`, entity:kind, entityId:id,
    detail:`${cfg.label}: ${cfg.labels[before]} → ${cfg.labels[t.to]}`,
    before, after:t.to, reason:payload.reason||payload.note||'' });

  if(kind==='patient' && action==='recommend_discharge'){
    notifyPatientCareTeam(rec,'Discharge readiness review','An authorised staff member recommended a discharge-readiness review. Check the scoped patient record and hard-copy discharge protocol.','info');
  } else {
    notify(kind==='patient'? rec.caregiverId : (kind==='request'? rec.requestedBy : rec.requestedBy),
      `${cfg.label} update`, `#${rec.code||rec.no||rec.id} - ${cfg.labels[t.to]}`, 'info');
  }

  DB.save();
  return {ok:true, rec, msg:`${t.label}: ${cfg.labels[t.to]}`};
}

const guardFns = {
  closureGuard(rec){
    if(!rec.clinicalReport) return false;
    const unsettled = (DB.db.transactions||[]).filter(t=>t.requestId===rec.id && t.status!=='reconciled');
    return unsettled.length===0;
  },
  /* A patient may not be discharged merely because a duration has elapsed,
     and an extended case needs its review recorded first. */
  dischargeGuard(rec){
    if(rec.status==='discharged') return true;
    const plan = rec.carePlan;
    if(!plan || !plan.expectedDays) return true;
    if(typeof PDCAX!=='undefined' && PDCAX.extensionRequired && PDCAX.extensionRequired(rec)){
      guardFns.dischargeGuard.message = 'This is an extended case: record the extension review before discharge.';
      return false;
    }
    return true;
  }
};

/* ---------------- 8. Notifications & dual approval ---------------- */
function notify(userId, title, body, kind='info', link){
  if(!userId) return;
  DB.db.notifications.unshift({ id:uid('n'), userId, title, body, kind, link, read:false, at:todayISO() });
  if(DB.db.notifications.length>400) DB.db.notifications.length=400;
}
function notifyPatientCareTeam(patient, title, body, kind='warn', excludeUserId=null){
  if(!patient || !DB.db) return 0;
  const ids=new Set([patient.caregiverId].filter(Boolean));
  (DB.db.users||[]).forEach(u=>{
    if(u.status!=='active') return;
    if(u.roleId==='mcm' && u.countyId===patient.countyId) ids.add(u.id);
    if(u.roleId==='coordinator' && (u.areaIds||[]).includes(patient.areaId)) ids.add(u.id);
  });
  ids.delete(excludeUserId);
  ids.forEach(id=>notify(id,title,body,kind,'patient:'+patient.id));
  return ids.size;
}

const APPROVALS = {
  /* Who may countersign which operation. The requester holds the operational
     capability; the second signature comes from the governance role. */
  approverCaps:{
    'database restore':['system.restore','policy.manage'],
    'full database export':['system.export','policy.manage'],
    'patient data export':['patient.export','policy.manage']
  },
  canApprove(user, type){
    const caps = this.approverCaps[type] || [];
    return caps.some(c=>RBAC.has(user,c));
  },
  request(type, user, context){
    /* Dual control = the initiator's signature plus one independent authorised
       authoriser. Both names appear on the record; neither can sign twice. */
    const a = { id:uid('ap'), type, requestedBy:user.id, requestedAt:todayISO(), context:context||{},
      required:2, approvals:[{userId:user.id, at:todayISO(), role:'initiator'}], status:'pending' };
    DB.db.approvals.unshift(a);
    AUDIT.append({actor:user.id,action:'approval.requested',entity:'approval',entityId:a.id,detail:`Dual approval requested: ${type}`});
    DB.save(); return a;
  },
  approve(id, user){
    const a = DB.db.approvals.find(x=>x.id===id); if(!a) return {ok:false,msg:'Not found'};
    if(a.requestedBy===user.id) return {ok:false,msg:'The requester cannot approve their own request'};
    if(!this.canApprove(user, a.type)){
      AUDIT.append({actor:user.id,action:'access.denied',entity:'approval',entityId:a.id,
        detail:`Attempted to countersign "${a.type}" without authority`,reason:'missing approver capability'});
      return {ok:false,msg:'Your role is not an authorised approver for this operation'};
    }
    if(a.approvals.some(x=>x.userId===user.id)) return {ok:false,msg:'You have already approved this request'};
    a.approvals.push({userId:user.id, at:todayISO()});
    if(a.approvals.length>=a.required) a.status='approved';
    AUDIT.append({actor:user.id,action:'approval.granted',entity:'approval',entityId:a.id,detail:`${a.type} (${a.approvals.length}/${a.required})`});
    DB.save(); return {ok:true, a};
  },
  canExecute(a){ return a && a.status==='approved' && a.approvals.length>=a.required; }
};

/* ---------------- 9. Governance rules (non-overridable) ---------------- */
const GOV = {
  MANDATORY:[
    { id:'g1', rule:'Passwords are stored only as salted one-way hashes and are never displayed to any account, including the Chief System Administrator.' },
    { id:'g2', rule:'The audit trail is append-only and hash-chained; no role may edit or delete an entry.' },
    { id:'g3', rule:'A patient photograph or story cannot be published without a recorded, scoped consent that has not been withdrawn.' },
    { id:'g4', rule:'Full-database export and database restoration require dual approval and are always audited.' },
    { id:'g5', rule:'Clinical records require a clinical-authorised role; administrative seniority does not confer it.' },
    { id:'g6', rule:'Cross-county and cross-ministry-area access is denied by default at the data layer.' },
    { id:'g7', rule:'Sensitive patient data is never transmitted to an external AI service unless an explicit, documented organisational authorisation is in force.' },
    { id:'g8', rule:'Public and donor-facing reports are generated redacted: no names, phone numbers, CCC numbers, IDs or unapproved photographs.' }
  ],
  /* Consent is per purpose, not one switch. A person may agree to be
     photographed for a clinic noticeboard and refuse a public story. */
  PURPOSES:[
    { id:'care',        l:'Care and treatment',        note:'The clinical record itself. Withdrawing it ends the care relationship and is handled by the Medical Case Manager.' },
    { id:'internal',    l:'Internal reporting',        note:'Counts, caseloads and internal management reports.' },
    { id:'photography', l:'Photographs and video',     note:'Images of the person or their household, held in the media library.' },
    { id:'storytelling',l:'Public storytelling',       note:'A named or recognisable story, including on the Foundation website or social media.' },
    { id:'donor',       l:'Donor reporting',           note:'Aggregate or approved narrative use in donor proposals and reports.' },
    { id:'research',    l:'Research and learning',     note:'De-identified use for programme learning and external research.' }
  ],
  /* Older records stored a single scope. Map it forward without losing it. */
  purposesOf(p){
    const c = p?.consent||{};
    if(c.purposes) return {...c.purposes};
    const scope = c.scope;
    return { care:true, internal:true, photography:scope!=='internal', storytelling:scope==='storytelling', donor:scope==='donor_report'||scope==='storytelling', research:false };
  },
  consentFor(p, purpose){
    if(!p) return {ok:false, reason:'No patient linked to this material'};
    const c = p.consent||{};
    if(c.status!=='granted') return {ok:false, reason:'Consent is '+titleCase(c.status||'not recorded')};
    const purposes = this.purposesOf(p);
    if(!purposes[purpose]) return {ok:false, reason:'Consent does not cover '+titleCase(purpose)};
    if(c.withdrawnAt && c.withdrawnPurposes?.includes(purpose)) return {ok:false, reason:'This purpose was withdrawn on '+fmtDate(c.withdrawnAt)};
    return {ok:true};
  },
  withdraw(p, purpose, reason, user){
    const c = p.consent = p.consent||{};
    c.purposes = this.purposesOf(p);
    c.purposes[purpose] = false;
    c.withdrawnAt = todayISO();
    c.withdrawnPurposes = [...new Set([...(c.withdrawnPurposes||[]), purpose])];
    c.withdrawnReason = reason;
    c.history = [...(c.history||[]), {at:todayISO(), by:user.id, action:'withdrawn', purpose, reason}];
    const any = ['internal','photography','storytelling','donor','research'].some(k=>c.purposes[k]);
    if(!c.purposes.care && !any) c.status='withdrawn';
    AUDIT.append({actor:user.id,action:'consent.withdrawn',entity:'patient',entityId:p.id,
      detail:`${titleCase(purpose)} consent withdrawn: ${reason}`});
    /* Do not claim a legacy document was withdrawn from a host or a public
       channel. This client has no secure document store, document-level access
       control or authorised publication workflow; changing a local metadata
       flag would neither remove a file nor prove a takedown. The consent record
       still blocks a future client-side publication attempt, while existing
       document references are preserved for the approved review process. */
    if(purpose==='storytelling'||purpose==='photography'){
      AUDIT.append({actor:user.id,action:'media.withdrawal_review_required',entity:'patient',entityId:p.id,
        detail:'Consent changed; existing document publication references were not altered and require authorised review.'});
    }
    return c;
  },
  canPublish(doc){
    const p = doc.patientId? DB.db.patients.find(x=>x.id===doc.patientId):null;
    if(!p) return {ok:false, reason:'No patient linked'};
    if(doc.classification==='story_material'){
      const g = this.consentFor(p,'storytelling');
      if(!g.ok) return g;
      if(!doc.consentVerifiedBy) return {ok:false, reason:'The consent form for this asset has not been verified by the Media & Information Governance Head'};
      return {ok:true};
    }
    return this.consentFor(p,'internal');
  }
};

/* ---------------- 9b. Internal messaging guard ---------------- */
const MESSAGING = {
  ABUSIVE: /\b(kill you|beat you|stupid idiot|worthless)\b/i,
  /* Deliberately narrow: only unmistakable identifiers are refused, so a
     normal coordination message is never blocked by accident. */
  screen(text, user){
    const t = String(text||'');
    if(/LOM-[A-Z]{3}-\d{4}/.test(t))
      return { blocked:true, reason:'That looks like a patient code. Record the detail in the patient record and send a link-free note here.' };
    if(/CCC\s*\/?\s*\d{3,}/i.test(t))
      return { blocked:true, reason:'That looks like a clinic number. Patient identifiers must not travel through chat.' };
    if(/(?:\+254|\b254|\b0)[17]\d{8}\b/.test(t))
      return { blocked:true, reason:'That looks like a phone number. Contact details belong in the patient record.' };
    const scope = (DB.db?.patients||[]);
    const named = scope.find(p=>p.name && p.name.length>6 && t.toLowerCase().includes(p.name.toLowerCase()));
    if(named)
      return { blocked:true, reason:'That contains a patient name. Use the patient record so the message is governed by clinical access rules.' };
    return { blocked:false, abusive:this.ABUSIVE.test(t) };
  },
  /* Who a person may write to: global roles reach everyone, everyone else their own county. */
  inReach(user, other){
    return !!(user && other && other.id!==user.id && other.status==='active' &&
      (roleObj(user.roleId)?.scope?.geo==='global' || other.countyId===user.countyId));
  },
  /* The recipients of a thread are worked out here, never taken from the caller.
     Returns {ok, to, kind} or {ok:false, error}. */
  route(user, thread){
    const t = String(thread||'');
    if(t.startsWith('dm:')){
      const ids = t.slice(3).split(':');
      if(ids.length!==2 || ids[0]===ids[1] || !ids.includes(user.id)) return { ok:false, error:'You are not a party to that conversation.' };
      const other = (DB.db.users||[]).find(u=>u.id===ids.find(i=>i!==user.id));
      if(!MESSAGING.inReach(user, other)) return { ok:false, error:'That person is not within your reach.' };
      return { ok:true, kind:'direct', to:[other.id] };
    }
    if(t.startsWith('dept:')){
      const d = t.slice(5);
      if(!(typeof DEPARTMENTS!=='undefined' && DEPARTMENTS.some(x=>x.id===d))) return { ok:false, error:'That department does not exist.' };
      const to = (DB.db.users||[]).filter(u=>u.departmentId===d && MESSAGING.inReach(user,u)).map(u=>u.id);
      if(!to.length) return { ok:false, error:'No one in your reach belongs to that department.' };
      return { ok:true, kind:'dept', to };
    }
    if(t.startsWith('area:')){
      const a = t.slice(5);
      const areaObj = (typeof COUNTIES!=='undefined' ? COUNTIES.flatMap(c=>c.areas.map(x=>({...x,countyId:c.id}))) : []).find(x=>x.id===a);
      if(!areaObj) return { ok:false, error:'That ministry area does not exist.' };
      const to = (DB.db.users||[]).filter(u=>u.id!==user.id && u.status==='active' && (
        (u.areaIds||[]).includes(a) || (u.countyId===areaObj.countyId && ['countyadmin','assistant','mcm','coordinator','depthead'].includes(u.roleId))
      )).map(u=>u.id);
      if(!to.length) return { ok:false, error:'No active staff are assigned to that ministry area.' };
      return { ok:true, kind:'area', to };
    }
    if(t.startsWith('global:')){
      const scope = t.slice(7);
      if(scope !== 'all' && !(typeof COUNTIES!=='undefined' && COUNTIES.some(c=>c.id===scope))) return { ok:false, error:'Invalid global broadcast channel.' };
      const to = (DB.db.users||[]).filter(u=>u.id!==user.id && u.status==='active' && !['gov.partner','ccc.partner'].includes(u.roleId) && (scope==='all' || u.countyId===scope)).map(u=>u.id);
      if(!to.length) return { ok:false, error:'No active recipients in that global channel.' };
      return { ok:true, kind:'global', to };
    }
    return { ok:false, error:'That is not a valid conversation.' };
  },
  /* Sends a message. Returns the stored message, or {error} when it is refused.
     The screen, the capability and the recipients are all enforced here. */
  send(user, {thread, text}){
    const cap = user? RBAC.can(user,'message.use') : { ok:false };
    if(!cap.ok) return { error:'Your role may not send messages.' };
    const body = String(text||'').trim();
    if(!body) return { error:'Nothing to send.' };
    const check = this.screen(body, user);
    if(check.blocked) return { error:check.reason, blocked:true };
    const r = MESSAGING.route(user, thread);
    if(!r.ok) return { error:r.error };
    DB.db.messages = DB.db.messages||[];
    const m = { id:uid('msg'), thread, kind:r.kind, from:user.id, to:r.to,
      text:body.slice(0,2000), at:new Date().toISOString(), readBy:[user.id], flagged:!!check.abusive,
      flagReason: check.abusive? 'Potentially abusive language detected locally' : '' };
    DB.db.messages.push(m);
    AUDIT.append({actor:user.id,action:'message.sent',entity:'message',entityId:m.id,
      detail:`${r.kind==='dept'?'Department':'Direct'} message · ${m.to.length} recipient(s)${m.flagged?' · flagged for review':''}`});
    m.to.forEach(id=>{ notify(id,'New message', body.slice(0,80),'info'); });
    DB.save();
    return m;
  },
  /* Marks what this person has now seen. Saves only when something changed. */
  markRead(user, thread){
    let changed = false;
    (DB.db.messages||[]).filter(m=>m.thread===thread && (m.to||[]).includes(user.id) && !(m.readBy||[]).includes(user.id)).forEach(m=>{
      m.readBy=[...(m.readBy||[]), user.id]; changed = true;
    });
    if(changed) DB.save();
    return changed;
  },
  unreadCount(user){
    return (DB.db.messages||[]).filter(m=>(m.to||[]).includes(user.id) && m.from!==user.id && !(m.readBy||[]).includes(user.id)).length;
  }
};

/* ---------------- 10. Security self-test ----------------
   Exercises the authorisation matrix from the outside, the way an
   attacker or curious user would. Results feed the Audit console. */
function runSecuritySelfTest(user){
  const tests=[];
  /* A control whose fixture is absent is reported as skipped, not as a failure:
     an installation with no demonstration data must not appear insecure. */
  const T=(name, fn, expect, fixture)=>{ let pass=false, note='', skipped=false;
    if(fixture===null){ skipped=true; }
    else { try{ pass = fn()===expect; }catch(e){ note=e.message; } }
    tests.push({name, pass, expect, note, skipped}); };

  const ksmFin = DB.db.users.find(u=>u.username==='finance.kisumu');
  const hbyFin = DB.db.users.find(u=>u.username==='finance.homabay');
  const cg = DB.db.users.find(u=>u.username==='caregiver.nyalenda');
  const chief = DB.db.users.find(u=>u.username==='chief.admin');
  const auditor = DB.db.users.find(u=>u.username==='auditor');
  const liaison = DB.db.users.find(u=>u.username==='liaison.kisumu');
  const hbyPatient = DB.db.patients.find(p=>p.countyId==='homabay');
  const ksmPatient = DB.db.patients.find(p=>p.countyId==='kisumu');
  const ombeyiPatient = DB.db.patients.find(p=>p.areaId==='ombeyi'&&p.countyId==='kisumu');
  const nyalPatient = DB.db.patients.find(p=>p.areaId==='nyalenda'&&p.countyId==='kisumu');

  T('Kisumu finance cannot read Homa Bay transactions',
    ()=> repo.transactions(ksmFin).some(t=>t.countyId==='homabay'), false, ksmFin);
  T('Homa Bay finance cannot read Kisumu transactions',
    ()=> repo.transactions(hbyFin).some(t=>t.countyId==='kisumu'), false, hbyFin);
  T('Nyalenda caregiver cannot open a Homa Bay patient',
    ()=> !!repo.patient(cg, hbyPatient.id), false, (cg&&hbyPatient)?true:null);
  T('Nyalenda caregiver cannot open a patient in another Kisumu area',
    ()=> !!repo.patient(cg, ombeyiPatient.id), false, (cg&&ombeyiPatient)?true:null);
  T('Caregiver cannot approve clinical requests',
    ()=> RBAC.can(cg,'hosp.request.review').ok, false, cg);
  T('Caregiver cannot publish media',
    ()=> RBAC.can(cg,'media.publish').ok, false, cg);
  T('Caregiver cannot read finance records',
    ()=> RBAC.can(cg,'finance.view').ok, false, cg);
  T('Caregiver cannot export patient data',
    ()=> RBAC.can(cg,'patient.export').ok, false, cg);
  T('Chief System Administrator cannot read clinical detail by default',
    ()=> RBAC.can(chief,'patient.view.clinical').ok, false, chief);
  T('Auditor cannot edit patient records',
    ()=> RBAC.can(auditor,'patient.edit').ok, false, auditor);
  T('Hospital focal person cannot approve their own assignments',
    ()=> RBAC.can(liaison,'hosp.request.review').ok, false, liaison);
  T('Nyalenda caregiver can open a Nyalenda patient',
    ()=> !!repo.patient(cg, nyalPatient.id), true, (cg&&nyalPatient)?true:null);
  T('Restore requires two independent approvals',
    ()=> APPROVALS.canExecute({status:'approved',approvals:[{userId:'x'}],required:2}), false);

  /* ---- Authority rules (v6.1): level, domain and department ----
     The same thirteen rules that *Assurance -> Access & authority audit* proves
     are proved here, so a regression in the authority binding fails the standard
     security self-test and cannot ship quietly. `ACCESS` lives in
     access_rules.js, which loads after this file, hence the guard. */
  if(typeof ACCESS!=='undefined' && ACCESS.selfTest){
    const me = DB.db.users.find(u=>u.roleId==='me');
    const ca = DB.db.users.find(u=>u.username==='kisumu.admin');
    const dir = DB.db.users.find(u=>u.username==='director');
    const co = DB.db.users.find(u=>u.username==='coord.nyalenda');
    const fin = DB.db.users.find(u=>u.username==='finance.kisumu');
    T('M&E / Data Officer cannot set a county target',
      ()=> RBAC.can(me,'report.targets.manage',{level:'county',countyId:'kisumu'}).ok, false, me);
    T('M&E / Data Officer cannot set a national target',
      ()=> RBAC.can(me,'report.targets.manage',{level:'national'}).ok, false, me);
    T('M&E / Data Officer can read targets in scope',
      ()=> RBAC.can(me,'report.targets.view',{}).ok, true, me);
    T('County Office Administrator can set a county target',
      ()=> RBAC.can(ca,'report.targets.manage',{level:'county',countyId:'kisumu'}).ok, true, ca);
    T('County Office Administrator cannot set a national target',
      ()=> RBAC.can(ca,'report.targets.manage',{level:'national'}).ok, false, ca);
    T('Only national authority sets a national target',
      ()=> RBAC.can(dir,'report.targets.national',{}).ok, true, dir);
    T('A coordinator cannot propose a target for another ministry area',
      ()=> RBAC.can(co,'report.targets.area',{areaId:'makongeni'}).ok, false, co);
    T('A caregiver sees the cost of the patients they serve',
      ()=> RBAC.can(cg,'cost.view',{}).ok, true, cg);
    T('A caregiver cannot read the raw cost ledger',
      ()=> RBAC.can(cg,'cost.ledger',{}).ok, false, cg);
    T('Finance cannot set a national cost standard',
      ()=> RBAC.can(fin,'cost.standard.national',{}).ok, false, fin);
    T('A caregiver cannot answer a TB drug request',
      ()=> RBAC.can(cg,'tb.request.review',{}).ok, false, cg);
    T('A caregiver may request pyridoxine for a TB patient',
      ()=> RBAC.can(cg,'tb.request.create',{}).ok, true, cg);
    T('Chief System Administrator cannot set programme targets',
      ()=> RBAC.can(chief,'report.targets.county',{countyId:'kisumu'}).ok, false, chief);
  }

  const skipped = tests.filter(t=>t.skipped).length;
  const passed = tests.filter(t=>t.pass).length;
  const total = tests.length;
  const result = { id:uid('st'), at:todayISO(), by:user.id, tests, passed, skipped, total };
  DB.db.securityTests.unshift(result); DB.db.securityTests.length=Math.min(DB.db.securityTests.length,10);
  AUDIT.append({actor:user.id,action:'security.selftest',entity:'system',entityId:result.id,
    detail:`Authorisation self-test: ${passed}/${total - skipped} passed, ${skipped} skipped (fixtures absent)`});
  DB.save();
  return result;
}

/* Route defaults apply once per route entry, not after every local tab click.
   Otherwise an old deep-link tab/filter silently overwrites the new state. */
const ROUTE_STATE_APPLIED=new WeakMap();
function applyRouteState(state,params={}){
  const signature=JSON.stringify(params),prior=ROUTE_STATE_APPLIED.get(state);
  if(prior?.params===params&&prior.signature===signature)return false;
  for(const key of Object.keys(params))if(Object.prototype.hasOwnProperty.call(state,key)&&params[key]!==undefined)state[key]=params[key];
  ROUTE_STATE_APPLIED.set(state,{params,signature});
  return true;
}
