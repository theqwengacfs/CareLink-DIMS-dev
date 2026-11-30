/* ============================================================
   navpane.js - Console navigation pane (v5.1)

   One pane per console. It is built from navModel(), which already lists
   only the pages this person's capabilities allow, so the pane can never
   show a page the role may not open, and opening one still goes through
   the same checks as before. The pane only changes ORDER and PRESENTATION:

     - the groups a department works in most come first
     - every page navModel() returns appears exactly once, never added to,
       never removed
     - groups fold, and the whole pane folds to an icon rail
     - on a narrow screen the pane is a drawer opened from the sheet

   Layout choice is personal ('pane' or 'tabs') so the earlier tab sheet
   stays available to anyone who prefers it.
   ============================================================ */

const CONSOLE_FOCUS = {
  exec:     ['Overview','Leadership','Reporting','Finance & procurement','Partner & referral','Patients & field','People','Assurance','Department life'],
  admin:    ['Overview','Patients & field','Finance & procurement','Hospital operations','People','Reporting','System','Fleet & transport','Assurance','Department life'],
  medical:  ['Overview','Patients & field','Clinical & pharmacy','Hospital operations','Care centre','Reporting','Media & governance','Ministry & teams','Partner & referral','Department life'],
  ministry: ['Overview','Patients & field','Ministry & teams','Hospital operations','Care centre','Clinical & pharmacy','Reporting','People','Department life'],
  media:    ['Overview','Media & governance','Reporting','Department life','People'],
  finance:  ['Overview','Finance & procurement','Reporting','Hospital operations','Department life','People'],
  procure:  ['Overview','Finance & procurement','Reporting','Department life','People'],
  me:       ['Overview','Reporting','Assurance','Patients & field','Partner & referral','Ministry & teams','Department life'],
  audit:    ['Overview','Assurance','Reporting','Finance & procurement','People','Department life'],
  hr:       ['Overview','People','Reporting','System','Department life'],
  welfare:  ['Overview','People','Reporting','Department life'],
  vehicle:  ['Overview','Fleet & transport','Department life','People'],
  pr:       ['Overview','Media & governance','Reporting','Department life','People'],
  hospital: ['Overview','Partner & referral','Hospital operations','Patients & field','Clinical & pharmacy','Reporting','Department life'],
  pharmacy: ['Overview','Clinical & pharmacy','Patients & field','Reporting','Department life'],
  it:       ['Overview','System','Assurance','Reporting','Department life'],
  intldata: ['Overview','Assurance','Reporting','Clinical & pharmacy','Patients & field','Department life'],
  homestay: ['Overview','Care centre','Patients & field','Hospital operations','Reporting','Department life']
};

const ROLE_FOCUS = {
  chief:      ['Overview','System','Assurance','Reporting','Finance & procurement','Patients & field','People','Department life'],
  director:   ['Overview','Leadership','Reporting','Finance & procurement','Partner & referral','Patients & field','People','Assurance','Hospital operations','Clinical & pharmacy','Department life'],
  president:  ['Overview','Leadership','Reporting','Partner & referral','Finance & procurement','People','Assurance','Department life'],
  'program.admin': ['Overview','Leadership','Reporting','Patients & field','Finance & procurement','People','Assurance','Department life'],
  'program.assistant': ['Overview','Reporting','Finance & procurement','Patients & field','People','Department life'],
  assistant:  ['Overview','Patients & field','Finance & procurement','Hospital operations','Reporting','Department life'],
  liaison:    ['Overview','Hospital operations','Patients & field','Care centre','Reporting','Department life'],
  'ccc.clinician': ['Overview','Partner & referral','Hospital operations','Reporting'],
  'gov.partner':   ['Overview','Partner & referral','Reporting'],
  'intl.medical':  ['Overview','Clinical & pharmacy','Patients & field','Reporting','Department life']
};

const NAV_GROUP_ICON = {
  'Overview':'home', 'Patients & field':'users', 'Partner & referral':'hospital', 'Clinical & pharmacy':'package', 'Hospital operations':'hospital',
  'Care centre':'bed', 'Reporting':'file', 'Finance & procurement':'wallet', 'Media & governance':'image',
  'People':'idcard', 'Fleet & transport':'car', 'Assurance':'shieldcheck', 'System':'settings', 'Leadership':'chart',
  'Ministry & teams':'route', 'Department life':'book'
};

/* Below this width the pane is a drawer and the tab sheet is shown. */
const NAV_PANE_MIN = 1000;

const NAVP = {
  /* Reorders groups for a department. Pure: same pages in, same pages out. */
  ordered(groups, deptId, roleId){
    const focus = (roleId && ROLE_FOCUS[roleId]) || CONSOLE_FOCUS[deptId] || [];
    const rank = g => { const i = focus.indexOf(g.label); return i<0? 1000 : i; };
    return groups.map((g,i)=>({g,i})).sort((a,b)=> (rank(a.g)-rank(b.g)) || (a.i-b.i)).map(x=>x.g);
  },
  groups(user){
    if(!user) return [];
    const role = roleObj(user.roleId) || {};
    return NAVP.ordered(navModel(user), role.dept || user.departmentId, user.roleId);
  },

  prefs(user){
    const p = (DB.db && DB.db.personalPrefs && DB.db.personalPrefs[user.id]) || {};
    return {
      layout: p.navLayout==='tabs'? 'tabs' : 'pane',
      rail: p.navRail===true,
      autoFold: p.navAutoFold!==false,
      railExplicit: p.navRailExplicit===true,
      groups: (p.navGroups && typeof p.navGroups==='object')? p.navGroups : {}
    };
  },
  enabled(user){ return !!user && NAVP.prefs(user).layout==='pane'; },
  narrow(){ try{ return (window.innerWidth||1280) < NAV_PANE_MIN; }catch(e){ return false; } },

  /* Runtime auto-fold tracking: a rail selection holds the pane open across
     redraws and programmatic scroll restoration until deliberate scrolling or
     an explicit fold. The preference can pin it open. */
  _tempOpen: false,
  _workspaceEngaged: false,
  _listenersBound: false,

  /* The icon rail may be selected initially on compact screens or modules;
     selecting a destination holds it open until a deliberate workspace scroll. */
  effectiveRail(user, view){
    if(!user) return false;
    const pr = NAVP.prefs(user);
    if(NAVP._tempOpen) return false;
    if(pr.rail) return true;
    if(pr.railExplicit && !pr.rail && !pr.autoFold) return false;
    if(!pr.autoFold) return false;
    if(NAVP._workspaceEngaged) return true;
    const curView = view || (typeof APPX!=='undefined' && APPX.view) || 'home';
    const isTab = (typeof DEVICE!=='undefined' && DEVICE.isTablet && DEVICE.isTablet());
    let compactDesktop = false;
    try{ const w = window.innerWidth||1366; compactDesktop = (w >= NAV_PANE_MIN && w <= 1260); }catch(e){}
    if(isTab || compactDesktop) return true;
    return curView !== 'home';
  },

  /* Synchronise live DOM classes in-place so auto-folding during scroll or form
     typing never steals focus, never resets scrollTop, and expands #content
     immediately to full widescreen width. */
  syncDomRail(railOn){
    if(typeof document==='undefined' || !document.querySelector) return;
    const shell = document.querySelector('.app.shell.has-pane');
    const npane = document.querySelector('#npane');
    const cbar  = document.querySelector('.topbar.cbar');
    if(shell){
      if(railOn){
        if(shell.classList && shell.classList.add) shell.classList.add('np-rail');
        if(shell.classList && shell.classList.remove) shell.classList.remove('np-open');
        if(shell.setAttribute) shell.setAttribute('data-widescreen', '1');
      } else {
        if(shell.classList && shell.classList.remove) shell.classList.remove('np-rail');
        if(shell.removeAttribute) shell.removeAttribute('data-widescreen');
      }
    }
    if(npane && npane.setAttribute) npane.setAttribute('data-rail', railOn ? '1' : '0');
    if(cbar && cbar.classList){
      if(railOn){
        if(cbar.classList.add) cbar.classList.add('cbar-rail');
        if(cbar.classList.remove) cbar.classList.remove('cbar-open');
      } else {
        if(cbar.classList.remove) cbar.classList.remove('cbar-rail');
        if(cbar.classList.add) cbar.classList.add('cbar-open');
      }
    }
    const foldBtn = document.querySelector('.cb-fold-btn');
    if(foldBtn && foldBtn.setAttribute){
      const lbl = railOn ? 'Expand navigation pane' : 'Fold navigation pane';
      foldBtn.setAttribute('aria-label', lbl);
      foldBtn.setAttribute('title', lbl);
    }
    const colBtn = document.querySelector('.np-collapse');
    if(colBtn && colBtn.setAttribute){
      colBtn.setAttribute('aria-pressed', railOn ? 'true' : 'false');
      colBtn.setAttribute('title', railOn ? 'Expand navigation pane' : 'Fold the pane to icons');
      colBtn.setAttribute('aria-label', railOn ? 'Expand navigation pane' : 'Fold navigation pane');
      const sp = colBtn.querySelector && colBtn.querySelector('.np-l');
      if(sp) sp.textContent = railOn ? 'Expand' : 'Fold';
    }
  },

  /* Automatically fold the left navigation panel on workspace scrolling. */
  foldForWorkspace(reason){
    // Workspace actions and focus must not fold the pane. Only an actual
    // workspace scroll gesture (or the explicit fold control) may do so.
    if(!['scroll','wheel','touch-scroll','keyboard-scroll','scrollbar','rail-btn'].includes(reason)) return false;
    // Navigation can restore scroll position programmatically. A held-open pane
    // closes on a deliberate scroll gesture, not that synthetic restoration.
    if(NAVP._tempOpen && reason==='scroll') return false;
    if(NAVP._hoveringPane && reason !== 'rail-btn') return false;
    const user = (typeof AUTH!=='undefined' && AUTH.user) ? AUTH.user : null;
    if(!user || !NAVP.enabled(user) || NAVP.narrow()) return false;
    const pr = NAVP.prefs(user);
    if(!pr.autoFold && reason !== 'rail-btn') return false;
    if(!NAVP._tempOpen && NAVP._workspaceEngaged && NAVP.effectiveRail(user)) return false;
    NAVP._tempOpen = false;
    NAVP._workspaceEngaged = true;
    if(typeof APPX!=='undefined' && APPX.navOpen) APPX.navOpen = false;
    NAVP.syncDomRail(true);
    return true;
  },

  expandTemporarily(){
    NAVP._tempOpen = true;
    NAVP._workspaceEngaged = false;
    NAVP.syncDomRail(false);
  },

  installAutoFoldListeners(){
    if(NAVP._listenersBound || typeof document==='undefined' || !document.addEventListener) return;
    NAVP._listenersBound = true;

    const isInsideNavOrModal = (t) => {
      if(!t || typeof t.closest !== 'function') return false;
      return Boolean(t.closest('#npane') || t.closest('.cbar') || t.closest('.modal') || t.closest('.ai-dock') || t.closest('#user-menu') || t.closest('.cl-util-menu'));
    };

    /* Keep pointer hover inside #npane completely protected from accidental workspace auto-fold */
    NAVP._hoveringPane = false;
    document.addEventListener('pointerover', (e)=>{
      const t = e && e.target;
      NAVP._hoveringPane = Boolean(t && t.closest && t.closest('#npane'));
    }, { capture:true, passive:true });

    /* 1. Capture scroll events on #content or document (ignoring .np-scroll inside #npane) */
    document.addEventListener('scroll', (e)=>{
      if(NAVP._hoveringPane) return;
      const t = e && e.target;
      if(!t) return;
      if(t.closest && (t.closest('#npane') || t.closest('.modal'))) return;
      const isContent = (t.id === 'content') || (t.classList && t.classList.contains('content'));
      const isDoc = (t === document || t === document.documentElement || t === document.body);
      if(!isContent && !isDoc) return;
      const top = isContent ? (t.scrollTop || 0) : ((typeof window!=='undefined' && window.scrollY) || document.documentElement?.scrollTop || 0);
      if(top > 6) NAVP.foldForWorkspace('scroll');
    }, { capture:true, passive:true });

    /* 2. Wheel & touch scrolling on #content immediately triggers widescreen fold */
    document.addEventListener('wheel', (e)=>{
      const t = e && e.target;
      if(!t || isInsideNavOrModal(t) || NAVP._hoveringPane) return;
      if(t.closest && t.closest('#content') && Math.abs(e.deltaY || 0) > 4){
        NAVP.foldForWorkspace('wheel');
      }
    }, { capture:true, passive:true });

    document.addEventListener('touchmove', (e)=>{
      const t = e && e.target;
      if(!t || isInsideNavOrModal(t)) return;
      if(t.closest && t.closest('#content')){
        NAVP.foldForWorkspace('touch-scroll');
      }
    }, { capture:true, passive:true });

    document.addEventListener('keydown', (e)=>{
      const t=e && e.target;
      if(!t || isInsideNavOrModal(t) || !t.closest || !t.closest('#content')) return;
      // Space and arrow keys operate controls as well as scrolling. Do not
      // collapse the pane while someone is using a control or custom widget.
      if(e.defaultPrevented || t.closest('input,textarea,select,button,a,summary,[contenteditable]:not([contenteditable="false"]),[role="button"],[role="slider"],[role="tab"],[role="menuitem"],[role="listbox"]')) return;
      if(['PageDown','PageUp','ArrowDown','ArrowUp','Home','End',' '].includes(e.key)) NAVP.foldForWorkspace('keyboard-scroll');
    }, {capture:true});
    document.addEventListener('pointerdown', (e)=>{
      const t=e && e.target;
      if(!t || isInsideNavOrModal(t) || !t.closest) return;
      const scroller=t.closest('#content');
      if(!scroller || t!==scroller || !scroller.getBoundingClientRect) return;
      const rect=scroller.getBoundingClientRect();
      if(scroller.scrollHeight>scroller.clientHeight && scroller.offsetWidth>scroller.clientWidth && e.clientX>=rect.left+scroller.clientWidth) NAVP.foldForWorkspace('scrollbar');
    }, {capture:true,passive:true});
    // Workspace clicks, typing and focus do not fold the pane.
  },

  setPref(user, key, value){
    DB.db.personalPrefs = DB.db.personalPrefs || {};
    DB.db.personalPrefs[user.id] = DB.db.personalPrefs[user.id] || {};
    DB.db.personalPrefs[user.id][key] = value;
    DB.save();
  },
  /* Open by default: the first two groups for the role. Anything the person folds or opens is remembered. */
  isOpen(user, label, index, active){
    if(active) return true;
    const g = NAVP.prefs(user).groups;
    return Object.prototype.hasOwnProperty.call(g,label)? g[label]===true : index<2;
  },
  toggleGroup(user, label, index){
    const groups = Object.assign({}, NAVP.prefs(user).groups);
    groups[label] = !NAVP.isOpen(user, label, index, false);
    NAVP.setPref(user, 'navGroups', groups);
  },
  toggleRail(user){
    const next = !NAVP.prefs(user).rail;
    NAVP.setPref(user, 'navRail', next);
    if(next){ NAVP._tempOpen = false; }
  },
  enableAutoFold(user){
    const nextAuto = !NAVP.prefs(user).autoFold;
    DB.db.personalPrefs = DB.db.personalPrefs || {};
    const p = DB.db.personalPrefs[user.id] = DB.db.personalPrefs[user.id] || {};
    Object.assign(p, {navAutoFold:nextAuto, navRailExplicit:!nextAuto, navRail:false});
    DB.save(); // One persistence operation rather than three full-store saves.
    NAVP._tempOpen = false;
    if(!nextAuto) NAVP._workspaceEngaged = false;
  },

  /* The pane. `here(id)` says whether a page is the one on screen. */
  html(user, here){
    const pr = NAVP.prefs(user);
    const curView = (typeof APPX!=='undefined' && APPX.view) || 'home';
    const effRail = NAVP.effectiveRail(user, curView);
    const autoActive = pr.autoFold !== false;
    const groups = NAVP.groups(user);
    const role = roleObj(user.roleId) || {};
    const dept = deptObj(user.departmentId) || { accent:'#C8102E' };
    const total = groups.reduce((n,g)=>n+g.items.length,0);
    const body = groups.map((g,gi)=>{
      const active = g.items.some(i=>here(i.id));
      const open = NAVP.isOpen(user, g.label, gi, active);
      const gcount = g.items.reduce((n,i)=>n+(Number(i.count)||0),0);
      return `<section class="np-g ${open?'open':''}" data-g="${esc(g.label)}">
        <button class="np-gh" data-act="nav-group" data-g="${esc(g.label)}" data-i="${gi}" aria-expanded="${open}" title="${esc(g.displayLabel||g.label)}">
          <span class="np-gi">${ic(NAV_GROUP_ICON[g.label]||'layers',16)}</span><span class="np-gt">${esc(g.displayLabel||g.label)}</span>
          ${(!open && gcount)?`<span class="tcount np-gc">${gcount}</span>`:''}<span class="np-chev">${ic('chevron',14)}</span>
        </button>
        <div class="np-items" role="group" aria-label="${esc(g.displayLabel||g.label)}">
          ${g.items.map(i=>`<button class="np-i ${here(i.id)?'on':''}" data-act="go" data-v="${esc(i.id)}" title="${esc(i.label)}" aria-label="${esc(i.label)}" ${here(i.id)?'aria-current="page"':''}>
            ${ic(i.icon,18)}<span class="np-l">${esc(i.label)}</span>${i.count?`<span class="tcount ${i.tone==='crit'?'crit':''}">${i.count}</span>`:''}
          </button>`).join('')}
        </div>
      </section>`;
    }).join('');
    return `<nav class="npane" id="npane" aria-label="Pages in this console" data-rail="${effRail?1:0}" data-autofold="${autoActive?1:0}">
      <div class="np-brand">
        ${(()=>{
          /* Three stacked bands, each one owning its own row. Before this the
             coloured tag was a FLEX SIBLING of the logo and the identity text,
             so on a 300px pane it stole ~120px from the title column and
             "Ministry Area Console" collapsed to "Ministry Area ...". The tag
             now has its own strip, the identity gets the full width, and the
             signed-in band gets a row of
             its own instead of being squeezed under the title. */
          const tag = (dept && (dept.short || dept.name)) || role.dept || 'Console';
          const tagFull = String(dept && dept.name || tag);
          return `<div class="np-brand-top">
            <span class="np-corr-tag" title="${esc(tagFull)} · ${esc(String(role.consoleTitle||role.name||''))}">${ic('building',10)}<span>${esc(String(tag))}</span></span>
            <button type="button" class="np-close" data-act="nav-close" aria-label="Close navigation">Close</button>
          </div>`;
        })()}
        <div class="np-brand-id">
          <img src="${window.LOGO||''}" alt="LOMAMO Foundation">
          <div class="np-id">
            <div class="np-os">CareLink OS</div>
            <b>${esc(role.consoleTitle||role.name||'Console')}</b>
            <span class="np-role-name"><i class="np-dot" aria-hidden="true" style="background:${esc(dept.accent)}"></i><span>${esc(role.name||'')}</span></span>
          </div>
        </div>
        <div class="np-account-name">${ic('user',14)}<span><small>Signed in as</small><strong>${esc(user.name.replace(/^Demo - /,''))}</strong></span></div>
      </div>
      <div class="np-scroll">${body}</div>
      <div class="np-foot">
        <div class="np-foot-grid">
          <button class="np-i np-foot-btn" data-act="wtheme-open" title="Workspace theme & studio" aria-label="Workspace theme and studio">${ic('palette',16)}<span class="np-l">Theme</span></button>
          <button class="np-i np-foot-btn" data-act="go" data-v="settings" title="Preferences" aria-label="Preferences">${ic('settings',16)}<span class="np-l">Prefs</span></button>
          <button class="np-i np-foot-btn" data-act="nav-autofold" title="Toggle automatic folding when scrolling the workspace" aria-label="Automatic navigation folding" aria-pressed="${autoActive}">${ic('sparkles',16)}<span class="np-l">Auto ${autoActive?'ON':'OFF'}</span></button>
          <button class="np-i np-foot-btn np-collapse" data-act="nav-rail" title="${effRail?'Expand navigation pane':'Fold the pane to icons'}" aria-label="${effRail?'Expand navigation pane':'Fold navigation pane'}" aria-pressed="${effRail}">${ic('panel',16)}<span class="np-l">${effRail?'Expand':'Fold'}</span></button>
          <button class="np-i np-foot-btn np-guide" data-act="workspace-tips" title="Workspace guide" aria-label="Workspace guide">${ic('info',16)}<span class="np-l">Guide</span></button>
        </div>
        <div class="np-meta">${total} modules · v${esc((typeof APP!=='undefined'&&APP.version)||'6.8.0')}</div>
      </div>
    </nav>`;
  },

  _lastView: null,
  /* Keep the pane's scroll position across a redraw; only auto-reveal the active item when the view itself changed. */
  scrollState(){
    const el = document.querySelector && document.querySelector('.np-scroll');
    return el? el.scrollTop : null;
  },
  restoreScroll(top){
    const el = document.querySelector && document.querySelector('.np-scroll');
    if(!el) return;
    const curView = (typeof APPX!=='undefined' && APPX.view) ? APPX.view : '';
    const viewChanged = NAVP._lastView !== curView;
    NAVP._lastView = curView;
    if(top!==null && top!==undefined) el.scrollTop = top;
    if(viewChanged){
      const on = el.querySelector && el.querySelector('.np-i.on');
      if(on && on.offsetTop!==undefined){
        const vis0 = el.scrollTop, vis1 = vis0 + el.clientHeight;
        if(on.offsetTop < vis0 || on.offsetTop + on.offsetHeight > vis1) el.scrollTop = Math.max(0, on.offsetTop - 80);
      }
    }
  }
};
