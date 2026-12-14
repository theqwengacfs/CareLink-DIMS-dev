/* ============================================================
   dev_console6.js — CareLink Development Console, Production
   First-Run SMS Credential Provisioning, DPA First-Login Privacy
   Password Enforcement & Audited Chief Admin Silent Override (v6.4)
   ============================================================ */

/* ---------------- 1. Production Setup & DPA Password Policy ---------------- */
const PROD_SETUP = {
  lastPack: null, /* One-time in-memory credential pack for immediate SMS/WhatsApp export; never stored in DB */
  lastWhatsappSheet: '',

  isGloballyActivated() {
    /* The host flag is authoritative for the online entry point.  Keep the
       local flags as a fail-closed backstop for offline/already-synchronised
       sessions, but never require a demo record to be present locally. */
    if (typeof APPX !== 'undefined' && APPX.host && (APPX.host.globallyActivated || APPX.host.demoDisabled)) return true;
    if (typeof SYNC !== 'undefined' && SYNC.server && (SYNC.server.globallyActivated || SYNC.server.demoDisabled)) return true;
    if (DB.db && DB.db.settings && DB.db.settings.globallyActivated) return true;
    if (DB.db && DB.db.meta && (DB.db.meta.globallyActivated || DB.db.meta.demoDisabled)) return true;
    return false;
  },

  isAwaitingGlobalActivation() {
    if (this.isGloballyActivated()) return false;
    return Boolean(DB.db && DB.db.settings && DB.db.settings.awaitingGlobalActivation);
  },

  defaultPortalUrl() {
    try {
      if (DB.db && DB.db.settings && DB.db.settings.org && DB.db.settings.org.loginUrl) return DB.db.settings.org.loginUrl;
      if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') return location.origin;
    } catch (_e) {}
    return 'https://carelink.lomamo.org';
  },

  defaultEmailDomain() {
    const cfg = DB.db && DB.db.settings && DB.db.settings.org && DB.db.settings.org.emailDomain;
    return String(cfg || OFFICIAL_EMAIL_DOMAIN).replace(/^@+/, '').trim().toLowerCase() || OFFICIAL_EMAIL_DOMAIN;
  },

  hasHostedContext() {
    // A temporarily unavailable hosted workspace must never silently become
    // a device-only credential issuer or unaudited exporter.
    return Boolean((typeof SYNC !== 'undefined' && (SYNC.sessionToken || SYNC.server?.setup)) ||
      (typeof APPX !== 'undefined' && APPX.host?.setup) || this.lastPack?.hostedSource);
  },

  ownsCredentialPack(actor = (typeof AUTH !== 'undefined' ? AUTH.user : null)) {
    const pack = this.lastPack;
    return Boolean(actor && actor.roleId === 'chief' && pack &&
      String(actor.username || '').toLowerCase() === String(pack.chiefUsername || '').toLowerCase());
  },

  requireCredentialPackAccess() {
    if (this.ownsCredentialPack()) return true;
    toast('Confidential credentials restricted', 'Only the Chief System Administrator who generated this pack may view, copy or export it.', 'err');
    return false;
  },

  clearCredentialPack() {
    this.lastPack = null;
    this.lastWhatsappSheet = '';
  },

  /* Step 4 completion of 4-Step Online Setup:
     Establishes system & global organogram structures, configures Chief System Admin
     with mandatory password change on Official Sign-In, and enables "Activate System Globally".

     Commissioning is staged, never destructive. The candidate installation is
     built in a detached document; the live workspace and device storage are not
     rewritten before the request, and a failed or unverified attempt never
     restores an old snapshot over work someone else has since done. On a hosted
     installation the candidate never becomes the local document at all - the
     shared source is the only authority - so there is nothing here to roll back.
     A device-only installation still commissions itself, but writes once, at the
     end, and only if the workspace is unchanged from when it started. */
  /* The unconfirmed outcome is a property of this device, not of the page. It is
     written to durable storage the moment an attempt cannot be verified, so a
     reload, a second tab or a reopened browser cannot offer first-run setup
     again over an installation that may already exist. It is cleared only by a
     confirmed commissioning (or an explicit operator action that is deliberately
     not exposed here). No password, name or patient data is stored in it. */
  setupUnconfirmedKey: 'carelink.setup.unconfirmed.v1',
  setupUnconfirmedRecord() {
    try {
      const raw = (typeof Store !== 'undefined' && Store.get) ? Store.get(this.setupUnconfirmedKey) : null;
      if (!raw) return null;
      const rec = JSON.parse(raw);
      return rec && typeof rec === 'object' && rec.at ? rec : { at: String(raw).slice(0, 40), reason: 'Recorded by an earlier build' };
    } catch (_e) { return { at: '', reason: 'The stored record could not be read; setup stays blocked.' }; }
  },
  markSetupUnconfirmed(reason) {
    this._setupUnconfirmed = true;
    try {
      const rec = { at: new Date().toISOString(), reason: String(reason || '').slice(0, 200) };
      if (typeof Store !== 'undefined' && Store.set) Store.set(this.setupUnconfirmedKey, JSON.stringify(rec));
    } catch (_e) {}
    return this._setupUnconfirmed;
  },
  clearSetupUnconfirmed() {
    this._setupUnconfirmed = false;
    try { if (typeof Store !== 'undefined' && Store.del) Store.del(this.setupUnconfirmedKey); } catch (_e) {}
  },

  async completeFourStepHostSetup({ orgNameVal, orgName, shortNameVal, shortName, emailDomain, loginUrl, portalUrl, primaryCounty, chiefName, chiefUsername, chiefPassword, chiefTempPassword, seedMode }) {
    if(this.isGloballyActivated()) throw new Error('First-run setup is locked after global activation.');
    const hosted = Boolean(typeof SYNC !== 'undefined' && SYNC.available && SYNC.available());
    if(hosted && seedMode !== 'empty'){
      throw new Error('Live Vercel setup must start with an empty patient register. After setup, use Master data import before global activation to upload the complete reference master in verified chunks; the full package exceeds Vercel\'s 4.5 MB Function request limit.');
    }
    if(this._setupBusy) throw new Error('Setup is already pending. Wait for the current attempt to finish; nothing has been sent twice.');
    const persisted = this.setupUnconfirmedRecord();
    if(this._setupUnconfirmed || persisted) throw new Error('An earlier setup outcome is unconfirmed. Check the shared installation before retrying; no new request was sent.');
    const pendingWork = Boolean(
      (typeof AUTH !== 'undefined' && (AUTH.user || AUTH.session || AUTH.online)) || SYNC.sessionToken ||
      (typeof APPX !== 'undefined' && APPX.dirty) || SYNC._inflight || SYNC._pulling || SYNC._clinicalBusy || SYNC._activationBusy ||
      (SYNC.transitionWorkAtRisk && SYNC.transitionWorkAtRisk()) || (SYNC.unconfirmedOutbox && SYNC.unconfirmedOutbox()) || (SYNC.hasPendingLocal && SYNC.hasPendingLocal()));
    if(pendingWork) throw new Error('Setup is paused while a session or pending work exists. Keep device data intact and arrange authorized review; no setup request was sent.');

    const domain = OFFICIAL_EMAIL_DOMAIN;
    const portal = String(loginUrl || portalUrl || this.defaultPortalUrl()).trim();
    const chiefUser = String(chiefUsername || 'chief.admin').trim().toLowerCase();
    const chiefFull = String(chiefName || 'Chief System Administrator').trim();
    /* No default credential: a commissioning password that ships in the source
       is not a password. */
    const effectivePw = String(chiefPassword || chiefTempPassword || '');
    if(!effectivePw) throw new Error('An explicit Chief password is required; no default credential was used.');
    const effectiveOrg = orgNameVal || orgName || 'LOMAMO Foundation Kenya';
    const effectiveShort = shortNameVal || shortName || 'LOMAMO';

    const liveDb = DB.db;
    const initialDb = JSON.stringify(liveDb);
    const initialHost = typeof APPX !== 'undefined' ? APPX.host : null;
    const initialServer = typeof SYNC !== 'undefined' ? SYNC.server : null;
    const initialRev = typeof SYNC !== 'undefined' ? SYNC.rev : undefined;
    const initialUser = typeof AUTH !== 'undefined' ? AUTH.user : null;
    const initialSession = typeof AUTH !== 'undefined' ? AUTH.session : null;
    const initialToken = typeof SYNC !== 'undefined' ? SYNC.sessionToken : null;
    const initialOnline = typeof AUTH !== 'undefined' ? AUTH.online : false;
    const initialDirty = typeof APPX !== 'undefined' ? APPX.dirty : false;
    const initialScreen = typeof APPX !== 'undefined' ? APPX.screen : undefined;
    const unchanged = () => {
      try {
        return DB.db === liveDb && JSON.stringify(DB.db) === initialDb &&
          (typeof APPX === 'undefined' || (APPX.dirty === initialDirty && APPX.host === initialHost && APPX.screen === initialScreen)) &&
          (typeof SYNC === 'undefined' || (SYNC.server === initialServer && SYNC.rev === initialRev && SYNC.sessionToken === initialToken)) &&
          (typeof AUTH === 'undefined' || (AUTH.user === initialUser && AUTH.session === initialSession && AUTH.online === initialOnline)) &&
          !(typeof SYNC !== 'undefined' && (SYNC._inflight || SYNC._pulling || SYNC._clinicalBusy || SYNC._activationBusy)) &&
          !(typeof SYNC !== 'undefined' && SYNC.transitionWorkAtRisk && SYNC.transitionWorkAtRisk()) &&
          !(typeof SYNC !== 'undefined' && SYNC.unconfirmedOutbox && SYNC.unconfirmedOutbox()) &&
          !(typeof SYNC !== 'undefined' && SYNC.hasPendingLocal && SYNC.hasPendingLocal());
      } catch (_e) { return false; }
    };
    const finish = () => {
      if (typeof SYNC !== 'undefined') {
        clearTimeout(SYNC._timer);
        if (SYNC.stopPolling) SYNC.stopPolling();
        if (SYNC.storeToken) SYNC.storeToken(null);
      }
      if (typeof AUTH !== 'undefined' && AUTH.logout) AUTH.logout({persist:!hosted});
      if (typeof APPX !== 'undefined') APPX.dirty = false;
    };

    this._setupBusy = true;
    try {
      /* Build a detached candidate. DB.reset()/DB.save() on the live document is
         what used to rewrite retained storage before the request. */
      const staged = DB.blank();
      /* Hosted commissioning is forced to an empty register above; a device-only
         installation keeps the historical seed choice. Either way it is seeded
         into the detached candidate, never into the live document. */
      seedOfficial(staged, new Date(), { patients: seedMode === 'empty' ? 0 : DEMO_REGISTER.patients, mustChange: true });
      let admin = (staged.users || []).find(u => u && (u.username === chiefUser || u.roleId === 'chief'));
      if (!admin) {
        admin = { id: 'u-chief', username: chiefUser, name: chiefFull, roleId: 'chief',
          departmentId: 'exec', countyId: primaryCounty || 'kisumu', areaIds: [] };
        staged.users.unshift(admin);
      }
      Object.assign(admin, {
        name: chiefFull, username: chiefUser, email: hosted ? '' : `${chiefUser}@lomamo.example`,
        status: 'pending_activation', active: true, mustChange: true, mustChangePassword: true,
        dpaFirstLoginRequired: true, demo: false, execTeam: true
      });
      staged.settings = staged.settings || {};
      staged.settings.security = Object.assign({ loginAttempts: 6, passwordMinLength: 12, sessionLock: true }, staged.settings.security || {});
      staged.settings.idleMinutes = staged.settings.idleMinutes || 30;
      staged.settings.org = {
        name: effectiveOrg, shortName: effectiveShort, county: primaryCounty || 'kisumu',
        primaryCounty: primaryCounty || 'kisumu', emailDomain: domain, loginUrl: portal
      };
      staged.settings.onboarding = { complete: true, step: 4 };
      staged.settings.hostSetupComplete = true;
      staged.settings.awaitingGlobalActivation = true;
      staged.settings.globallyActivated = false;
      staged.meta = Object.assign({}, staged.meta || {}, {
        setupComplete: true, hostCommissionedAt: todayISO(), globallyActivated: false,
        label: 'Host Commissioned · Awaiting Global Activation'
      });

      if (!hosted) {
        /* Device-only commissioning is the only authority on this device, so the
           candidate carries its own credential - but it is installed once, at the
           end, and never over a workspace that changed underneath it. */
        const cSalt = newSalt();
        admin.salt = cSalt;
        admin.hash = strongHash(effectivePw, cSalt);
        if (!unchanged()) throw new Error('Setup paused because the workspace changed. No credential or account was created; keep device data intact.');
        const previousDb = DB.db;
        try {
          DB.db = staged;
          DB.migrate();
          AUDIT.append({
            actor: admin.id,
            action: 'system.host_setup_completed',
            entity: 'system',
            entityId: 'four-step-host-setup',
            detail: `4-Step Online Setup completed for ${effectiveOrg}. Returning to Official Sign-In for Chief Admin (${chiefUser}) password change & Global System Activation.`
          });
          DB.save();
        } catch (e) {
          DB.db = previousDb;
          throw new Error('The commissioning account could not be written on this device. Nothing was replaced; keep device data intact. ' + (e && e.message ? e.message : ''));
        }
        finish();
        return { ok: true, chiefUsername: chiefUser, chiefEmail: admin.email, loginUrl: portal, cloudVerified: false, rev: 0 };
      }

      /* Server-side credential derivation is authoritative; a client-generated
         hash in the candidate is neither needed nor trusted. */
      for (const user of staged.users || []) {
        if (user && typeof user === 'object') { delete user.hash; delete user.salt; }
      }
      const setupBody = JSON.stringify({
        admin: { name: chiefFull, username: chiefUser, email: '', password: effectivePw, countyId: primaryCounty || 'kisumu', mustChange: true },
        org: staged.settings.org,
        awaitingGlobalActivation: true,
        globallyActivated: false,
        db: staged
      });
      const setupBytes = typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(setupBody).length
        : (typeof Blob !== 'undefined' ? new Blob([setupBody]).size : setupBody.length);
      /* Keep a margin below Vercel's 4.5 MB Function limit. This is a
         fail-closed preflight, not permission to split a live installation
         into an unverified series of public setup writes. */
      if (setupBytes > 4 * 1024 * 1024) {
        throw new Error('The setup package exceeds the safe Vercel request-size limit. Choose "Start with an empty patient register"; no setup request was sent and no completion is being claimed.');
      }
      if (!unchanged()) throw new Error('Setup paused because the workspace changed before sending. No setup request was sent.');
      let response;
      try {
        response = await SYNC._json('api/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: setupBody,
          skipAuthHeader: true,
          timeoutMs: 25000
        });
      } catch (_e) {
        this.markSetupUnconfirmed('The setup request could not be completed.');
        throw new Error('The setup outcome is unconfirmed. Keep device data intact and check the shared installation before retrying; no completion is being claimed.');
      }
      if (!response || !response.ok || !response.body || response.body.ok !== true) {
        this.markSetupUnconfirmed((response && response.body && response.body.error) || 'The setup request was refused or answered without a completion.');
        throw new Error((response && response.body && response.body.error) || 'The setup outcome is unconfirmed. Check the shared installation before retrying.');
      }
      if (!unchanged()) {
        this.markSetupUnconfirmed('The API accepted setup but the workspace changed.');
        throw new Error('The API accepted setup, but the workspace changed. Keep local work intact and verify the shared installation before continuing.');
      }
      let health = null;
      if (typeof hostProbe === 'function') {
        for (const ms of [0, 200, 450, 900]) {
          if (ms > 0) await new Promise(r => setTimeout(r, ms));
          health = await hostProbe();
          if (health && health.setup === true && health.globallyActivated !== true) break;
        }
      }
      if (!health || health.setup !== true || health.globallyActivated === true || !unchanged()) {
        this.markSetupUnconfirmed('The API accepted setup but a fresh health read could not verify it.');
        /* The API already acknowledged a KV write, so the installation may well
           be commissioned. Claiming success is wrong; quietly reverting to a
           fresh-looking page that offers setup or demo again is worse. */
        if (typeof APPX !== 'undefined') {
          APPX.host = Object.assign({}, initialHost || health || {}, { setup: true, commissioned: true, demoMode: false, globallyActivated: Boolean(health && health.globallyActivated) });
        }
        if (typeof SYNC !== 'undefined') SYNC.server = typeof APPX !== 'undefined' ? APPX.host : health || { setup: true };
        throw new Error('The API accepted setup, but a fresh health read or unchanged workspace could not verify it. Keep local work intact and check the shared installation before retrying.');
      }
      APPX.host = health;
      SYNC.server = health;
      SYNC.rev = health.rev || response.body.rev || 0;
      /* Confirmed commissioning is the only thing that clears the fence. */
      this.clearSetupUnconfirmed();
      finish();
      return { ok: true, chiefUsername: chiefUser, chiefEmail: '', loginUrl: portal, cloudVerified: true, rev: SYNC.rev };
    } finally {
      this._setupBusy = false;
    }
  },

  /* Chief System Administrator clicks "Activate System Globally":
     Finalizes confirmed roster seats. The hosted API generates single-use,
     expiring temporary passwords; only explicitly attested mailboxes are
     returned. Unconfirmed seats and the Chief credential are never reissued. */
  async activateSystemGlobally(opts = {}) {
    let actor = (typeof SILENT_OVERRIDE !== 'undefined' && SILENT_OVERRIDE.realActor()) || AUTH.user;
    if (!actor || actor.roleId !== 'chief') {
      toast('Chief System Administrator Only', 'Only the Chief System Administrator can Activate System Globally.', 'err');
      return null;
    }
    const domain = OFFICIAL_EMAIL_DOMAIN;
    const portalUrl = String(opts.loginUrl || opts.portalUrl || this.defaultPortalUrl()).trim();
    const roster = (typeof OFFICIAL_ROSTER !== 'undefined' && Array.isArray(OFFICIAL_ROSTER)) ? OFFICIAL_ROSTER : [];
    const hosted = typeof SYNC !== 'undefined' && SYNC.available && SYNC.available();
    if(!hosted && this.hasHostedContext()){
      toast('Global activation paused', 'Reconnect and sign in to the shared source; no device-only activation was performed.', 'err');
      return null;
    }
    if(hosted && !SYNC.sessionToken){
      toast('Sign in required', 'Global activation must be confirmed by the shared online Chief Administrator session.', 'err');
      return null;
    }
    if(hosted && (SYNC._inflight || SYNC._pulling || SYNC._clinicalBusy || SYNC._activationBusy || SYNC.unconfirmedOutbox() || SYNC.hasPendingLocal())){
      toast('Global activation paused', 'The workspace has pending or unconfirmed work. Save it or arrange authorized review before activation; no activation was sent.', 'warn');
      return null;
    }
    const previousRaw = JSON.stringify(DB.db || DB.blank());
    const previousHost = typeof APPX !== 'undefined' ? APPX.host : null;
    const previousServer = typeof SYNC !== 'undefined' ? SYNC.server : null;
    const previousDirty = typeof APPX !== 'undefined' ? APPX.dirty : false;
    const rollback = () => {
      // Hosted staging is isolated; restoring a pre-request snapshot here
      // would discard edits made while the network request was in flight.
      if(hosted) return;
      try{ DB.db = JSON.parse(previousRaw); DB.migrate(); Store.set(DB.KEY, previousRaw); }catch(_e){}
      if(typeof APPX !== 'undefined'){ APPX.host = previousHost; APPX.dirty = previousDirty; }
      if(typeof SYNC !== 'undefined') SYNC.server = previousServer;
    };

    const liveDb=DB.db, stagedDb=hosted?JSON.parse(previousRaw):DB.db;
    if(hosted){
      DB.db=stagedDb;
      actor=(stagedDb.users||[]).find(u=>u && u.id===actor.id) || {...actor};
    }
    const packRows = [];
    try{
    DB.db.users = DB.db.users || [];

    /* Activation never guesses or rewrites the Chief's mailbox. Mailbox
       authority belongs to the separate, authenticated server attestation. */
    actor.demo = false;
    actor.status = 'active';
    actor.active = true;

    /* Provision / finalize every single organogram account (including applicable Secretaries, Deputies & Clerks) */
    for (let i = 0; i < roster.length; i++) {
      const r = roster[i];
      const uname = String(r.username || '').trim().toLowerCase();
      if (!uname || r.roleId==='chief' || uname === String(actor.username || '').toLowerCase()) continue;

      let u = DB.db.users.find(x => String(x.username || '').toLowerCase() === uname);
      const cId = r.countyId !== undefined ? r.countyId : (r.county !== undefined ? r.county : 'kisumu');
      const deptId = r.dept || (roleObj(r.roleId) || {}).dept || 'admin';
      const jobTitle = r.job || r.title || (roleObj(r.roleId) || {}).name || r.roleId;
      const cleanName = String(r.name || (u && u.name) || uname).replace(/^Demo - /, '');
      const officialEmail = hosted ? ((u && u.mailboxConfirmed && u.email) || '') : uname+'@lomamo.example';
      const tempPassword = hosted ? '' : this.generateStrongPassword(12);
      const salt = newSalt();
      const hash = strongHash(tempPassword, salt);

      if (!u) {
        u = {
          id: 'u-' + uname.replace(/[.]/g, '-'),
          username: uname,
          createdAt: todayISO()
        };
        DB.db.users.push(u);
      }
      u.name = cleanName;
      u.username = uname;
      u.email = officialEmail;
      u.roleId = r.roleId;
      u.departmentId = deptId;
      u.countyId = cId;
      u.areaIds = r.areas || u.areaIds || [];
      u.jobTitle = jobTitle;
      u.seatTier = r.seatTier || u.seatTier || 'staff';
      u.unconfirmed = Boolean(r.unconfirmed);
      if (r.permOverrides) u.permOverrides = r.permOverrides;
      u.demo = false;
      u.active = true;
      u.status = 'pending_activation';
      u.mustChange = true;
      u.mustChangePassword = true;
      u.dpaFirstLoginRequired = true;
      u.provisionedAt = todayISO();
      u.loginUrl = portalUrl;
      if(hosted){delete u.salt;delete u.hash;}else{u.salt=salt;u.hash=hash;}
      if(r.unconfirmed){u.status='unconfirmed';u.active=false;u.mustChange=false;u.mustChangePassword=false;continue;}

      const deptLabel = (typeof deptName === 'function' ? deptName(deptId) : deptId) || 'Foundation';
      const countyLabel = cId ? countyName(cId) : 'Head Office (All Counties)';
      const roleLabel = (roleObj(u.roleId) || {}).name || u.roleId;

      packRows.push({
        name: cleanName,
        username: uname,
        email: officialEmail,
        loginUrl: portalUrl,
        tempPassword,
        role: roleLabel,
        department: deptLabel,
        seatTier: u.seatTier,
        county: countyLabel,
        whatsappBlock:
          `*${cleanName}*\n` +
          `• Seat / Role: ${jobTitle} (${countyLabel})\n` +
          `• Portal URL: ${portalUrl}\n` +
          `• Username: \`${uname}\`  |  Mock Email Alias: \`${officialEmail}\`\n` +
          `• Temporary Password: \`${tempPassword}\`\n` +
          `• Activation: Sign in at the Portal URL and set your private 12+ character password to activate your account.`,
        smsText: `CareLink C-DIMS (${portalUrl}): ${cleanName} | Username: ${uname} | Email: ${officialEmail} | Temp Password: ${tempPassword} — Sign in & change password to activate your account.`
      });
    }

    /* Strip any leftover demo flags on non-roster accounts */
    (DB.db.users || []).forEach(u => { u.demo = false; });

    DB.db.settings = DB.db.settings || {};
    DB.db.settings.org = Object.assign({}, DB.db.settings.org || {}, {
      emailDomain: domain,
      loginUrl: portalUrl
    });
    DB.db.settings.globallyActivated = true;
    DB.db.settings.globallyActivatedAt = todayISO();
    DB.db.settings.globallyActivatedBy = actor.username;
    DB.db.settings.awaitingGlobalActivation = false;
    DB.db.meta = Object.assign({}, DB.db.meta || {}, {
      globallyActivated: true,
      globallyActivatedAt: todayISO(),
      demoDisabled: true,
      productionMode: true,
      label: 'Globally Activated Official Production System'
    });
    if (!hosted && typeof APPX !== 'undefined' && APPX.host) {
      APPX.host.globallyActivated = true;
    }

    AUDIT.append({
      actor: actor.id,
      action: 'system.activated_globally',
      entity: 'system',
      entityId: 'global-activation',
      detail: `Chief System Admin (${actor.username}) activated CareLink globally across ${packRows.length + 1} organogram accounts (@${domain}); demo & host-setup screens permanently removed.`
    });
    }finally{
      // Staging is synchronous. Never leave the live workspace pointing at a
      // synthetic request copy across the following asynchronous operations.
      if(hosted)DB.db=liveDb;
    }
    if(!hosted) DB.save();

    /* Activation is not complete until the shared online source has both
       committed the activation and confirmed it on a fresh health read.  The
       same request also provisions every temporary staff password in KV. */
    if(hosted){
      const activationToken=SYNC.sessionToken,activationId=AUTH.user?.id,activationUsername=AUTH.user?.username;
      const sameSession=()=>Boolean(activationToken && SYNC.sessionToken===activationToken && AUTH.user &&
        AUTH.user.id===activationId && AUTH.user.username===activationUsername);
      SYNC._activationBusy=true;
      try{
      let response;
      try{
        response = await SYNC._json('api/setup/activate-global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            minRev: SYNC.rev || 0,
            emailDomain: domain,
            loginUrl: portalUrl,
            activatedBy: actor.username,
            users: stagedDb.users,
            settings: stagedDb.settings,
            meta: stagedDb.meta,
            accounts: packRows.map(row => {
              const u = (stagedDb.users || []).find(x => String(x.username || '').toLowerCase() === row.username);
              return { id:u && u.id, username:row.username, name:row.name, email:row.email,
                roleId:u && u.roleId, countyId:u && u.countyId, areaIds:u && u.areaIds, departmentId:u && u.departmentId };
            })
          })
        });
      }catch(e){
        rollback();
        toast('Global activation not confirmed', 'The shared online source could not be reached. No success is being claimed.', 'err');
        return null;
      }
      if(!sameSession()){
        toast('Activation outcome needs review','The Chief session changed while activation was in flight. No credential sheet is released; the server may have applied the request.','warn');
        return null;
      }
      if(!response || !response.ok || !response.body || response.body.ok !== true || !Array.isArray(response.body.issued)){
        const authoritative = typeof hostProbe === 'function' ? await hostProbe() : null;
        if(!sameSession()){
          toast('Activation outcome needs review','The Chief session changed during the activation check. No credential sheet is released; the server may have applied the request.','warn');
          return null;
        }
        rollback();
        if(authoritative){ APPX.host = authoritative; SYNC.server = authoritative; }
        toast('Global activation not confirmed', (response && response.body && response.body.error) || 'The online source refused activation or credential provisioning.', 'err');
        return null;
      }
      let health = null;
      if (typeof hostProbe === 'function') {
        for (const ms of [0, 200, 450, 900]) {
          if (ms > 0) await new Promise(r => setTimeout(r, ms));
          health = await hostProbe();
          if (health && health.globallyActivated === true) break;
        }
      }
      if(!sameSession()){
        toast('Activation outcome needs review','The Chief session changed while activation was being confirmed. No credential sheet is released; the server may have applied the request.','warn');
        return null;
      }
      if(!health || health.globallyActivated !== true){
        /* The write was acknowledged, so fail closed while the confirming
           read is unavailable.  Do not issue a sheet or report success, but
           also do not reopen demo/setup against an installation that may
           already be active. */
        APPX.host = Object.assign({}, previousHost || {}, health || {}, {
          setup:true, commissioned:true, demoMode:false, globallyActivated:true, demoDisabled:true
        });
        SYNC.server = APPX.host;
        toast('Global activation not confirmed', 'The API accepted activation, but a fresh health read did not confirm it. No credential sheet or success is being issued; verify the shared installation before retrying.', 'err');
        return null;
      }
      APPX.host = health;
      SYNC.server = health;
      // Read the server's projected state rather than treating staged client
      // values as if they were exactly accepted. pullFull refuses replacement
      // if another edit arrived while activation was in flight.
      const refreshed=await SYNC.pullFull({minRev:Math.max(Number(health.rev)||0,Number(response.body.rev)||0)});
      if(!sameSession()){
        toast('Activation outcome needs review','The Chief session changed during workspace refresh. No credential sheet is released; the server may have applied the request.','warn');
        return null;
      }
      if(refreshed && AUTH.user){
        const current=(DB.db.users||[]).find(u=>u && u.id===AUTH.user.id);
        if(current)AUTH.user=current;
      }
      if(!refreshed)toast('Activation confirmed; refresh pending','The server activated the installation, but this workspace was not replaced. Preserve current work and refresh after it is safely resolved.','warn');
      const issuedNames = new Set(response.body.issued.map(x => String(x.username || '').toLowerCase()));
      /* Do not hand out a sheet row for an account the server did not issue.
         In particular, a preserved private password must never be accompanied
         by a newly generated (and therefore invalid) temporary password. */
      for(let i=packRows.length-1;i>=0;i--){
        const uname = String(packRows[i].username || '').toLowerCase();
        if(!issuedNames.has(uname)) packRows.splice(i,1);
      }
      for(const row of packRows){
        const issued=response.body.issued.find(x=>String(x.username||'').toLowerCase()===row.username);
        row.tempPassword=issued.password;row.email=issued.email||'';row.expiresAt=issued.expiresAt;
        row.whatsappBlock=`${row.name}\nUsername: ${row.username}\nConfirmed work email: ${row.email||'not confirmed — use username'}\nLogin: ${portalUrl}\nSingle-use temporary password: ${row.tempPassword}\nExpires: ${row.expiresAt||'per system.config'} — replace privately before opening a workspace.`;
        row.smsText=row.whatsappBlock;
      }
      }finally{SYNC._activationBusy=false;}
    }

    /* Build formatted Team WhatsApp Broadcast Sheet grouped by Department */
    const byDept = {};
    packRows.forEach(r => {
      (byDept[r.department] = byDept[r.department] || []).push(r);
    });
    const orgTitle = (DB.db.settings.org && DB.db.settings.org.name) || 'LOMAMO Foundation Kenya';
    const waLines = [
      `*==================================================*`,
      `*CARELINK C-DIMS — OFFICIAL GLOBAL ACTIVATION SHEET*`,
      `*${orgTitle}*`,
      `*==================================================*`,
      `Portal Login URL: ${portalUrl}`,
      `Activated By: ${actor.name} (${actor.username})`,
      `Date: ${dateOnly(todayISO())}`,
      ``,
      `*HOW EACH STAFF MEMBER ACTIVATES THEIR ACCOUNT:*`,
      `1. Open ${portalUrl} and sign in with your *Username* (or a confirmed work email, if listed) and *Temporary Password* below.`,
      `   New browsers must be approved by the Chief before sign-in can continue. This file is confidential: give each holder only their own row, never the whole pack.`,
      `2. CareLink immediately prompts you to set your own private 12+ character password known ONLY to you.`,
      `3. Once saved, your individual account status becomes *Activated* automatically.`,
      `4. Forgot password or new county staff? Use *Request / Recover* on Sign-In (routed urgently to your County Office Admin).`,
      ``
    ];
    Object.keys(byDept).forEach(dept => {
      waLines.push(`*--------------------------------------------------*`);
      waLines.push(`*DEPARTMENT: ${dept.toUpperCase()} (${byDept[dept].length} accounts)*`);
      waLines.push(`*--------------------------------------------------*`);
      byDept[dept].forEach((r, idx) => {
        waLines.push(`${idx + 1}. ${r.whatsappBlock}`);
        waLines.push(``);
      });
    });

    this.lastWhatsappSheet = waLines.join('\n');
    this.lastPack = {
      ok: true,
      hostedSource: hosted,
      generatedAt: todayISO(),
      chiefUsername: actor.username,
      emailDomain: domain,
      siteUrl: portalUrl,
      count: packRows.length,
      rows: packRows,
      pack: packRows,
      whatsappText: this.lastWhatsappSheet
    };
    return this.lastPack;
  },

  deliverExport(format, rows, deliver) {
    if (typeof SYNC === 'undefined' || !SYNC.available()) {
      if(this.hasHostedContext()){
        toast('Export not released','The shared source is unavailable; no confidential file was downloaded. Reconnect and request an authorised export.','err');
        return false;
      }
      return deliver();
    }
    const pack = this.lastPack && rows===this.lastPack.rows ? this.lastPack : null;
    const actor=AUTH.user && AUTH.user.username,token=SYNC.sessionToken,epoch=ENTRY_ADMIN.epoch;
    if(!token){toast('Export not released','An active Chief session is required.','err');return false;}
    return SYNC._json('api/admin/staff-accounts/export-log',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({format,usernames:rows.map(row=>row.username)})
    }).then(result=>{
      if(!result.ok || !SYNC.available() || !AUTH.user || AUTH.user.username!==actor || AUTH.user.roleId!=='chief' || SYNC.sessionToken!==token || ENTRY_ADMIN.epoch!==epoch || (pack && (this.lastPack!==pack || !this.ownsCredentialPack()))){
        toast('Export not released',result.body?.error||'The Chief session or pack changed. No confidential file was downloaded.','err');return false;
      }
      return deliver();
    }).catch(()=>{toast('Export not released','The host could not record the export audit. Retry online; no file was downloaded.','err');return false;});
  },

  downloadWhatsappTxt() {
    if (!this.requireCredentialPackAccess()) return;
    const p = this.lastPack;
    if (!p || !p.rows.length) return toast('Activate System Globally first', 'Generate the organogram WhatsApp credential sheet first.', 'warn');
    return this.deliverExport('whatsapp-text',p.rows,()=>download('CareLink-Official-WhatsApp-Activation-Sheet-' + todayISO().slice(0, 10) + '.txt', p.whatsappText || this.lastWhatsappSheet, 'text/plain;charset=utf-8'));
  },

  async copyWhatsappSheet() {
    if (!this.requireCredentialPackAccess()) return;
    const txt = (this.lastPack && this.lastPack.whatsappText) || this.lastWhatsappSheet;
    if (!txt) return toast('No WhatsApp sheet in memory', 'Click Activate System Globally first.', 'warn');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        const copied=await this.deliverExport('clipboard',this.lastPack.rows,()=>navigator.clipboard.writeText(txt));
        if(copied===false) return;
        toast('Copied for Team WhatsApp Platform', `${this.lastPack.count} organogram accounts copied — give each person only their own row through a private channel. Never paste the pack in a group.`, 'ok');
        return;
      }
    } catch (_e) {}
    this.downloadWhatsappTxt();
  },

  globalActivationBannerHTML(user) {
    if (!user || user.roleId !== 'chief') return '';
    if (this.isGloballyActivated()) {
      return `<div class="card" style="margin-bottom:14px;padding:12px 16px;border-left:4px solid var(--ok);background:var(--surface)">
        <div class="spread" style="gap:12px;flex-wrap:wrap">
          <div class="row" style="gap:10px">
            ${badge('System Globally Activated', 'b-ok')}
            <span class="small">Official mode locked — all Demo &amp; first-run setup options have been permanently removed from Landing &amp; Sign-In. Individual staff activate their accounts on first login.</span>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn btn-xs btn-primary" data-act="dev-dl-role-directory">${ic('download',12)} Download role account directory (.txt)</button>
            ${this.ownsCredentialPack(user) ? `<button class="btn btn-xs btn-ghost" data-act="dev-dl-credentials">${ic('key',12)} Download confidential credentials (${this.lastPack.count})</button>` : ''}
          </div>
        </div>
      </div>`;
    }
    const patientCount = (DB.db && Array.isArray(DB.db.patients)) ? DB.db.patients.length : 0;
    const masterLoaded = Boolean((DB.db && DB.db.meta && DB.db.meta.referenceMaster) || patientCount >= DEMO_REGISTER.patients);
    const feedingNow = typeof REFERENCE_MASTER !== 'undefined' && (REFERENCE_MASTER.phase === 'loading' || REFERENCE_MASTER.phase === 'uploading');
    return `<div class="card" style="margin-bottom:16px;padding:16px 20px;border:2px solid #D97706;background:linear-gradient(135deg, rgba(245,158,11,.12), rgba(15,118,110,.08))">
      <div class="spread" style="gap:16px;flex-wrap:wrap;align-items:center">
        <div style="flex:1;min-width:260px">
          <div class="xs bold" style="text-transform:uppercase;letter-spacing:.09em;color:#B45309;margin-bottom:4px">${ic('sparkles',13)} Final Commissioning Step · Chief System Administrator Authority</div>
          <div style="font-size:16.5px;font-weight:800;margin-bottom:4px">Ready to Activate CareLink C-DIMS Globally Across All LOMAMO Departments</div>
          <div class="small muted">Issues server-generated, expiring single-use passwords to confirmed roster seats. Unconfirmed seats receive no credentials, and work mail is included only after Chief attestation of an existing mailbox. Every new holder must set a private password before opening a workspace. Demo and setup controls are then locked.</div>
          <div class="xs" style="margin-top:6px">${masterLoaded
            ? `<span style="color:var(--ok);font-weight:700">✓ Complete ${num(DEMO_REGISTER.patients)}-Patient Cloud Dataset Verified in KV (${num(patientCount)} patients · 100% completeness)</span>`
            : `<span class="muted">Patient register currently has <b>${num(patientCount)}</b> records — you can auto-feed the built-in 100%-complete ${num(DEMO_REGISTER.patients)}-patient dataset with zero local file upload before locking activation.</span>`}</div>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          ${!masterLoaded ? `<button class="btn btn-soft" type="button" style="padding:11px 16px;font-weight:700" data-act="auto-feed-cloud-master" ${feedingNow?'disabled':''}>${ic('database',15)} ${feedingNow?`Feeding ${num(DEMO_REGISTER.patients)} Patients…`:`Auto-Feed ${num(DEMO_REGISTER.patients)}-Patient Dataset`}</button>` : ''}
          <button class="btn btn-primary" type="button" style="padding:11px 20px;font-weight:800" data-act="open-global-activate">${ic('shieldcheck',16)} Activate System Globally</button>
        </div>
      </div>
    </div>`;
  },

  openGlobalActivateModal() {
    const actor = (typeof SILENT_OVERRIDE !== 'undefined' && SILENT_OVERRIDE.realActor()) || AUTH.user;
    if (!actor || actor.roleId !== 'chief') return toast('Chief System Administrator Only', '', 'err');
    const pack = this.lastPack;
    const rosterCount = (typeof OFFICIAL_ROSTER !== 'undefined' ? OFFICIAL_ROSTER.length : 0);
    const patientCount = (DB.db && Array.isArray(DB.db.patients)) ? DB.db.patients.length : 0;
    const masterLoaded = Boolean((DB.db && DB.db.meta && DB.db.meta.referenceMaster) || patientCount >= DEMO_REGISTER.patients);
    openModal({
      title: this.isGloballyActivated() ? 'Official Team WhatsApp Activation Sheet' : 'Activate CareLink System Globally',
      sub: `${orgName()} · Complete Organogram Provisioning & Permanent Demo Removal`,
      wide: true,
      body: `<form id="globalActivateForm">
        <div class="grid g2" style="gap:12px;margin-bottom:12px">
          <div class="field"><label>Official Staff Email Domain</label>
            <input class="input mono" name="emailDomain" value="${esc(OFFICIAL_EMAIL_DOMAIN)}" readonly>
            <div class="hint">Sign in with the issued username. An existing <code>@${esc(OFFICIAL_EMAIL_DOMAIN)}</code> mailbox appears only after Chief confirmation in Staff credential export. No mailbox is guessed or provisioned; email/SMS 2FA is deferred to Phase 2.</div>
          </div>
          <div class="field"><label>Official System Login URL *</label>
            <input class="input mono" name="loginUrl" value="${esc(this.defaultPortalUrl())}" required>
            <div class="hint">Included on every staff member's WhatsApp dispatch block.</div>
          </div>
        </div>
        ${!this.isGloballyActivated() ? (masterLoaded
          ? `<div class="alert ok" style="margin-bottom:12px">${ic('check',16)}<div><b>100%-Complete ${num(DEMO_REGISTER.patients)}-Patient Cloud Dataset Ready</b><div class="small">All ${num(patientCount)} complete patient profiles, visits, and PDCA cycles are already committed in Cloud KV and will be shared across all departmental consoles.</div></div></div>`
          : `<label class="row" style="gap:10px;align-items:flex-start;padding:12px 14px;margin-bottom:12px;border-radius:10px;border:1.5px solid var(--brand);background:var(--brand-soft,rgba(15,118,110,.06));cursor:pointer">
              <input type="checkbox" name="autoFeedMaster" value="1" style="margin-top:3px">
              <span class="small"><b>Evaluation only: load ${num(DEMO_REGISTER.patients)} synthetic patients before activation</b><br>
              <span class="muted">Off by default. Select only for an isolated evaluation database. Generates synthetic patients and related records at runtime; leave unchecked for production and never use on an existing live register.</span></span>
            </label>`) : ''}
        <div class="alert info" style="margin-bottom:12px">${ic('shield',16)}<div>
          <b>What happens when you click Activate System Globally:</b>
          <div class="small" style="margin-top:4px">1. The <b>${num(rosterCount)} official roster seats</b> retain their actual names or unconfirmed seat labels. Named staff receive unique, server-generated temporary passwords; the Chief and unconfirmed seats do not. No unconfirmed mailbox is exported.<br>
          2. Each staff member needs an approved registered browser, redeems a temporary password once within its validity period (seven days by default), and sets a private password before accessing staff data.<br>
          3. All Demo tabs, "Explore demo accounts", and "First-run online setup" links are <b>permanently removed</b> from Landing &amp; Sign-In.</div>
        </div></div>
        <div class="alert warn" style="margin-bottom:12px"><div><b>Credential handling</b><div class="small">Temporary passwords are secrets. Download the single confidential account document only to an approved device, then distribute each user’s credentials privately and securely delete the file after dispatch.</div></div></div>
      </form>`,
      footer: `<button class="btn btn-ghost" data-act="close-modal">Close</button>
        ${pack ? `<button class="btn btn-primary" data-act="dev-dl-credentials">${ic('download',14)} Download confidential account document</button>`
        : `<button class="btn btn-primary" data-act="exec-global-activate">${ic('shieldcheck',15)} Confirm &amp; Activate System Globally</button>`}`
    });
  },

  generateStrongPassword(len = 14) {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const syms = '@#%&*+=?';
    const all = upper + lower + digits + syms;
    const rnd = (max) => {
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const a = new Uint32Array(1);
        crypto.getRandomValues(a);
        return a[0] % max;
      }
      return Math.floor(Math.random() * max);
    };
    const chars = [
      upper[rnd(upper.length)],
      upper[rnd(upper.length)],
      lower[rnd(lower.length)],
      lower[rnd(lower.length)],
      digits[rnd(digits.length)],
      digits[rnd(digits.length)],
      syms[rnd(syms.length)],
      syms[rnd(syms.length)]
    ];
    while (chars.length < len) chars.push(all[rnd(all.length)]);
    for (let i = chars.length - 1; i > 0; i--) {
      const j = rnd(i + 1);
      const t = chars[i]; chars[i] = chars[j]; chars[j] = t;
    }
    return chars.join('');
  },

  validatePrivacyPassword(pw, user, currentPw = '') {
    const s = String(pw || '');
    if (s.length < 12) return 'Password must be at least 12 characters long under CareLink Data Protection standards.';
    if (!/[A-Z]/.test(s)) return 'Include at least one uppercase letter (A–Z).';
    if (!/[a-z]/.test(s)) return 'Include at least one lowercase letter (a–z).';
    if (!/[0-9]/.test(s)) return 'Include at least one number (0–9).';
    if (!/[^A-Za-z0-9]/.test(s)) return 'Include at least one special symbol (e.g. @ # % & * ! ?).';
    if (/lomamo2026|password|123456|qwerty|carelink/i.test(s)) return 'Do not use a known default, organisation name or common sequence.';
    if (currentPw && s === currentPw) return 'Your personal password must be completely different from the temporary SMS password.';
    if (user) {
      const uname = String(user.username || '').toLowerCase();
      if (uname && uname.length >= 3 && s.toLowerCase().includes(uname)) {
        return 'Password must not contain your username.';
      }
      const parts = String(user.name || '').toLowerCase().split(/\s+/).filter(p => p.length >= 4);
      for (const p of parts) {
        if (s.toLowerCase().includes(p)) return 'Password must not contain parts of your personal name.';
      }
    }
    return '';
  },

  async provisionProductionPack({ adminName, adminUsername, adminPassword, orgNameVal, shortNameVal, primaryCounty, seedMode }) {
    const roster = (typeof OFFICIAL_ROSTER !== 'undefined' && Array.isArray(OFFICIAL_ROSTER)) ? OFFICIAL_ROSTER : [];
    const chiefUser = String(adminUsername || 'chief.admin').trim().toLowerCase();
    const chiefName = String(adminName || 'Chief System Administrator').trim();

    /* Build fresh or reference DB */
    const db = DB.blank();
    if (seedMode === 'reference' && typeof seedOfficial === 'function') {
      seedSyntheticDataset(db, new Date('2026-11-22T00:00:00.000Z'), { patients: DEMO_REGISTER.patients, mustChange: true });
    }
    db.meta = Object.assign({}, db.meta || {}, {
      setupComplete: true,
      commissionedAt: todayISO(),
      productionMode: true,
      demoSeeded: seedMode === 'reference',
      label: seedMode === 'reference' ? 'Production Commissioned + Reference Dataset' : 'Production Live Register',
      onlineDatabase: true
    });
    db.settings = db.settings || {};
    db.settings.org = {
      name: orgNameVal || 'Loving Hands Management & Medical Organization',
      shortName: shortNameVal || 'LOMAMO',
      county: primaryCounty || 'kisumu',
      primaryCounty: primaryCounty || 'kisumu'
    };
    db.settings.onboarding = { complete: true, step: 9 };
    db.settings.ai = Object.assign({}, db.settings.ai || {}, { enabled: true, provider: 'online' });

    const packRows = [];
    const provisionedUsers = [];

    /* 1. Chief System Administrator (personal password set during setup) */
    const chiefSalt = newSalt();
    const chiefHash = strongHash(adminPassword, chiefSalt);
    const chiefRec = {
      id: 'u-chief',
      username: chiefUser,
      name: chiefName,
      roleId: 'chief',
      departmentId: 'exec',
      countyId: primaryCounty || 'kisumu',
      areaIds: [],
      jobTitle: 'Chief System Administrator',
      status: 'active',
      active: true,
      mustChange: false,
      mustChangePassword: false,
      passwordSetAt: todayISO(),
      salt: chiefSalt,
      hash: chiefHash,
      createdAt: todayISO()
    };
    provisionedUsers.push(chiefRec);

    /* 2. Generate unique strong SMS temporary passwords for every roster account */
    for (let i = 0; i < roster.length; i++) {
      const r = roster[i];
      if (String(r.username || '').toLowerCase() === chiefUser) continue;
      const tempPassword = this.generateStrongPassword(14);
      const salt = newSalt();
      const hash = strongHash(tempPassword, salt);
      const cId = r.countyId !== undefined ? r.countyId : (r.county !== undefined ? r.county : 'kisumu');
      const uRec = {
        id: 'u-' + String(r.username).replace(/[.]/g, '-'),
        username: String(r.username).toLowerCase(),
        name: r.name,
        roleId: r.roleId,
        departmentId: r.dept || (roleObj(r.roleId) || {}).dept || 'admin',
        countyId: cId,
        areaIds: r.areas || [],
        jobTitle: r.job || r.title || (roleObj(r.roleId) || {}).name || r.roleId,
        status: 'active',
        active: true,
        mustChange: true,
        mustChangePassword: true,
        dpaFirstLoginRequired: true,
        provisionedAt: todayISO(),
        salt,
        hash,
        createdAt: todayISO()
      };
      provisionedUsers.push(uRec);
      packRows.push({
        name: uRec.name,
        username: uRec.username,
        tempPassword,
        role: (roleObj(uRec.roleId) || {}).name || uRec.roleId,
        county: uRec.countyId ? countyName(uRec.countyId) : 'Head Office (All Counties)',
        smsText: `CareLink C-DIMS (${db.settings.org.shortName}): Hello ${uRec.name}, your account is ready at ${location.origin}. Username: ${uRec.username} | One-Time Password: ${tempPassword} . On first sign-in you will set your private password known only to you.`
      });
    }

    db.users = provisionedUsers;
    DB.db = db;
    AUDIT.append({
      actor: chiefRec.id,
      action: 'system.production_commissioned',
      entity: 'system',
      entityId: 'first-run',
      detail: `Commissioned Chief System Admin (${chiefUser}) and generated ${packRows.length} unique SMS staff credentials with mandatory first-login privacy password change.`
    });
    DB.save();

    /* Also push credentials & state to the Unified Online Site Database if reachable */
    try {
      const resp = await fetch('api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          admin: { name: chiefName, username: chiefUser, password: adminPassword, countyId: primaryCounty || 'kisumu' },
          org: db.settings.org,
          roster: roster.filter(r => String(r.username || '').toLowerCase() !== chiefUser),
          state: db,
          db
        })
      });
      if (resp.ok) {
        const j = await resp.json().catch(() => ({}));
        if (Array.isArray(j.credentialsPack) && j.credentialsPack.length) {
          packRows.length = 0;
          j.credentialsPack.forEach(cp => {
            const match = db.users.find(u => u.username === String(cp.username).toLowerCase());
            if (match && cp.tempPassword) {
              match.salt = newSalt();
              match.hash = strongHash(cp.tempPassword, match.salt);
            }
            packRows.push({
              name: cp.name,
              username: cp.username,
              tempPassword: cp.tempPassword,
              role: (roleObj(cp.roleId) || {}).name || cp.role || cp.roleId,
              county: cp.countyId ? countyName(cp.countyId) : 'Head Office (All Counties)',
              smsText: cp.smsText || `CareLink C-DIMS: Hello ${cp.name}, sign in at ${location.origin} | Username: ${cp.username} | One-Time Password: ${cp.tempPassword} . Set your own private password on first login.`
            });
          });
          DB.save();
        }
      }
    } catch (_e) { /* Offline/static fallback keeps local salted vault */ }

    this.lastPack = {
      generatedAt: todayISO(),
      chiefUsername: chiefUser,
      siteUrl: location.origin,
      count: packRows.length,
      rows: packRows
    };
    return { chiefRec, pack: this.lastPack };
  },

  pendingPackTargets(actor = (typeof AUTH !== 'undefined' ? AUTH.user : null)) {
    if (!actor || !DB.db) return [];
    return (DB.db.users || []).filter(u => u && u.id !== actor.id && u.roleId !== 'chief' &&
      !u.unconfirmed && !u.archivedByRebuild && u.status !== 'inactive' &&
      !u.privacyPasswordSet && (u.mustChange || u.mustChangePassword || u.demo || !u.lastLogin));
  },

  async regeneratePackForMustChangeUsers() {
    // Legacy bulk issuance mutated the browser before the host confirmed the
    // result and could restore a whole stale snapshot after a failed request.
    // Preserve pending work and do not issue credentials on this path until
    // authority, concurrency and individual handoff are reviewed.
    toast('Bulk credential issue paused','Use the authorised individual account process. No credentials were issued and existing work was not changed.','warn');
    return null;
  },

  openReactivationModal(recover = false) {
    if(!AUTH.user || AUTH.user.roleId !== 'chief') return toast('Chief only', '', 'err');
    openModal({ title: recover ? 'Recover confidential credential pack' : 'Rebuild and reactivate the official hierarchy', narrow:true,
      sub:'Chief System Administrator authorisation',
      body:`<div class="alert warn"><div><b>${recover ? 'Recovery is available for 24 hours' : 'This resets non-Chief accounts'}</b>
        <p class="small">${recover
          ? 'Only temporary passwords that are still valid are included. Personalised passwords cannot be recovered. Changing the Chief password also makes the recovery copy unreadable.'
          : 'All other existing accounts and sessions, including any other Chief accounts, are replaced or deactivated. Only your current Chief sign-in and non-account records are preserved. Named officers receive server-generated single-use passwords. They must replace them privately before accessing a workspace; temporary passwords expire under system.config. Unconfirmed seats remain disabled.'}</p>
        <p class="small">Only explicitly confirmed existing <code>@${esc(OFFICIAL_EMAIL_DOMAIN)}</code> mailboxes are exported. All other officers sign in by assigned username. Distribute each credential privately.</p></div></div>
        <div class="field"><label for="reactivationPassword">Current Chief password</label>
          <input class="input" id="reactivationPassword" type="password" autocomplete="current-password"></div>
        ${recover ? '' : '<div class="field"><label for="reactivationConfirm">Type REBUILD to confirm</label><input class="input" id="reactivationConfirm" autocomplete="off"></div>'}`,
      footer:`<button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button type="button" class="btn ${recover?'btn-primary':'btn-danger'}" data-act="${recover?'dev-recover-reactivation':'dev-confirm-reactivation'}">${recover?'Recover pack':'Rebuild accounts'}</button>` });
  },

  async runReactivation(recover = false) {
    const actor = AUTH.user;
    if(!actor || actor.roleId !== 'chief' || !SYNC.available() || !SYNC.sessionToken) return toast('Chief online session required', '', 'err');
    if(this._reactivating) return;
    const sessionToken=SYNC.sessionToken, epoch=ENTRY_ADMIN.epoch, actorId=actor.id, actorUsername=actor.username;
    const passwordField=document.querySelector('#reactivationPassword');
    const reactivationSheet=passwordField?.closest?.('.modal-back');
    const password = String(passwordField?.value || '');
    const confirmation = String(document.querySelector('#reactivationConfirm')?.value || '');
    if(!password || (!recover && confirmation !== 'REBUILD')) return toast('Confirmation required', 'Enter your password and, when rebuilding, type REBUILD.', 'warn');
    if(!recover && (SYNC._inflight || APPX.dirty)) return toast('Save pending work first', 'Wait for the current save to finish, then retry the rebuild.', 'warn');
    this._reactivating = true;
    clearTimeout(SYNC._timer);
    try {
      const r = await SYNC._json(recover ? 'api/admin/reactivation-pack' : 'api/admin/reactivate', {
        method:'POST', headers:{'Content-Type':'application/json'}, timeoutMs:55000,
        body:JSON.stringify({password, ...(recover ? {} : {confirm:confirmation})})
      });
      if(!SYNC.available() || SYNC.sessionToken!==sessionToken || ENTRY_ADMIN.epoch!==epoch || !AUTH.user || AUTH.user.id!==actorId || AUTH.user.username!==actorUsername || AUTH.user.roleId!=='chief'){
        toast('Result needs review','The Chief session changed. No credential pack was released; the server may have applied the request. Contact an authorised administrator before retrying.','warn');
        return;
      }
      if(!r.ok || !Array.isArray(r.body.issued)) {
        const detail = r.body.error || 'The server did not confirm this operation.';
        toast('Reactivation not confirmed', detail + (r.status >= 500 && !recover ? ' Use Recover recent pack before trying another rebuild.' : ''), 'err');
        return;
      }
      const rows = r.body.issued.map(row=>({ ...row, county:countyName(row.county),
        loginUrl:location.origin, smsText:`CareLink: Sign in at ${location.origin} with username ${row.username}${row.email?' or confirmed work email '+row.email:''}. Your private handoff contains a single-use temporary password, expiring ${row.expiresAt||'under system.config'}. Use an approved registered browser and set a private password before opening a workspace.` }));
      this.lastPack = { kind:recover ? 'recovered-rebuild' : 'official-rebuild', hostedSource:true, generatedAt:todayISO(), chiefUsername:actor.username, siteUrl:location.origin,
        count:rows.length, rows, expiresAt:r.body.expiresAt };
      this.lastWhatsappSheet = '';
      const issuedPack=this.lastPack;
      /* Close only the credential sheet; an unrelated unfinished form can be
         underneath it and must not be dismissed by this response. */
      if(reactivationSheet) dismissModal(reactivationSheet);
      /* Never discard edits made while the rebuild request was in flight. */
      const hasPending = APPX.dirty || SYNC._inflight;
      const refreshed = !hasPending && await SYNC.pullFull({minRev:r.body.rev});
      if(!SYNC.available() || SYNC.sessionToken!==sessionToken || ENTRY_ADMIN.epoch!==epoch || !AUTH.user || AUTH.user.id!==actorId || AUTH.user.username!==actorUsername || AUTH.user.roleId!=='chief' || this.lastPack!==issuedPack){
        if(this.lastPack===issuedPack)this.clearCredentialPack();
        toast('Result needs review','The Chief session changed during refresh. No credential pack was released; the server may have applied the request.','warn');
        return;
      }
      if(!refreshed){
        SYNC.stopPolling();
        toast('Pack ready; refresh needed', hasPending
          ? 'Download the pack. Pending device edits were kept; resolve them before refreshing the rebuilt hierarchy.'
          : 'Download the pack. Reload or sign in again before editing the shared workspace.', 'warn');
      } else {
        AUTH.user = (DB.db.users||[]).find(u=>u.username===actor.username) || actor;
        toast(recover ? 'Credential pack recovered' : 'Hierarchy rebuilt', `${rows.length} named staff received expiring, single-use temporary credentials. Approved browser and private-password replacement are required before workspace access. Download the confidential document now.`, 'ok');
      }
      render();
    } catch(_e) {
      toast('Result not confirmed', 'If the connection dropped, use Recover credential pack before trying another rebuild.', 'err');
    } finally { this._reactivating = false; }
  },

  downloadCredentialDocument() {
    if (!this.requireCredentialPackAccess()) return;
    const p = this.lastPack;
    if (!p || !p.rows.length) return toast('No active pack in memory', 'Generate a credential sheet first.', 'warn');
    const html = v => esc(String(v ?? ''));
    const packDescription = p.kind === 'official-rebuild' ? 'Official hierarchy rebuild — newly issued named officers' : p.kind === 'recovered-rebuild' ? 'Recovered rebuild pack — only still-valid temporary passwords' : 'Pending-account pack — not the full official hierarchy';
    const rows = p.rows.map((r, i) => `<tr>
      <td>${i + 1}</td><td><strong>${html(r.name)}</strong></td><td>${html(r.username)}</td>
      <td>${html(r.email || 'Not confirmed — use username')}</td>
      <td class="password">${html(r.tempPassword)}</td><td>${html(r.role)}</td>
      <td>${html(r.department || '')}</td><td>${html(r.county)}</td>
    </tr>`).join('');
    const document = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Confidential CareLink Account Provisioning</title><style>
      :root{color-scheme:light}body{font:14px/1.5 Arial,sans-serif;color:#172033;margin:32px auto;padding:0 22px;max-width:1200px}
      header{border-bottom:3px solid #0f766e;padding-bottom:14px;margin-bottom:18px}h1{font-size:24px;margin:0 0 4px}
      .notice{border:1px solid #b45309;background:#fff7ed;padding:14px;margin:18px 0;border-radius:8px}
      table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;vertical-align:top}
      th{background:#e8f2f1}tr:nth-child(even){background:#f8fafc}.password{font-family:monospace;font-weight:bold;white-space:nowrap}
      .meta{color:#475569}.footer{margin-top:20px;color:#475569;font-size:12px}@media print{body{margin:12mm;padding:0}.notice{break-inside:avoid}tr{break-inside:avoid}button{display:none}}
      </style></head><body><header><h1>CareLink C-DIMS · Initial Account Provisioning</h1>
      <div>${html((DB.db.settings.org && DB.db.settings.org.name) || 'LOMAMO Foundation Kenya')}</div>
      <div class="meta">${html(packDescription)} · Single-use temporary credentials · Generated ${html(p.generatedAt)} · Portal ${html(p.siteUrl)} · ${p.rows.length} accounts</div></header>
      <section class="notice"><strong>CONFIDENTIAL — ACCOUNT PASSWORDS</strong><br>
      This document contains account credentials. The Chief System Administrator must distribute each account holder’s credentials privately through an approved channel. Never post this file to a shared group, public repository, or unapproved storage. Temporary passwords expire after seven days by default (or the configured system.config period) and can be redeemed once, on an approved registered browser. Every holder must choose a private password before opening a workspace. Securely delete this document after dispatch; retain no reusable password copy. This document is not a substitute for account authorization or access controls.</section>
      <table><thead><tr><th>#</th><th>Account holder / seat</th><th>Username</th><th>Confirmed work mailbox</th><th>Single-use temporary password</th><th>Role</th><th>Department</th><th>Office / county</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="footer">Credential handoff record only. Confirm the recipient’s identity before sharing. Only explicitly confirmed existing work mailboxes may be listed. An empty address is not evidence of a mailbox; use the username. Unconfirmed seats receive no credential.</p>
      </body></html>`;
    return this.deliverExport('html',p.rows,()=>download('CareLink-Confidential-Account-Provisioning-' + todayISO().slice(0, 10) + '.html', document, 'text/html;charset=utf-8'));
  },

  async downloadRoleDirectory() {
    const actor = AUTH && AUTH.user;
    if(!actor || actor.roleId !== 'chief') return toast('Restricted', 'Only the Chief System Administrator may export the account directory.', 'err');
    if(!this.isGloballyActivated()) return toast('Commissioning required', 'The role account directory is available only after global activation.', 'warn');
    try {
      // Never export guessed/legacy DB.users emails or browser-invented people.
      // Online: the same authoritative roster and mailbox attestations as CSV.
      // Offline: roster labels only; no unverified work addresses are released.
      const users = typeof SYNC !== 'undefined' && SYNC.available()
        ? (await ENTRY_ADMIN.request('staff-accounts')).rows
        : OFFICIAL_ROSTER.map(seat=>({...seat,username:seat.roleId==='chief'?actor.username:seat.username,email:'',mailboxConfirmed:false}));
      const clean=value=>String(value||'').replace(/[\r\n]+/g,' ').trim();
      const lines = [
        'CARELINK C-DIMS — COMMISSIONED ROLE ACCOUNT DIRECTORY',
        'Confidential official roster, including unconfirmed seat labels. No passwords or patient information.',
        'Generated: ' + todayISO(),
        'Roster seats: ' + users.length,
        '='.repeat(64),
        ...users.map((u,i) => {
          const role = roleObj(u.roleId);
          const email=u.mailboxConfirmed && /^[a-z0-9._-]+@lomamofoundation\.org$/i.test(u.email||'') ? u.email : 'not confirmed — use username';
          return `${String(i+1).padStart(3,'0')}. ${clean(u.name || u.jobTitle || u.job || u.username)}${u.unconfirmed?' [unconfirmed seat]':''}\n` +
            `     Role: ${clean((role && role.name) || u.roleId || 'Staff')}\n` +
            `     Confirmed official email: ${email}\n` +
            `     Username: ${clean(u.username)}\n`;
        })
      ].join('\n');
      return await this.deliverExport('directory-text',users,()=>{download('CareLink-Commissioned-Role-Account-Directory-' + todayISO() + '.txt', lines, 'text/plain;charset=utf-8');toast('Directory downloaded', `${users.length} actual roster seats listed. No passwords are included.`, 'ok');});
    } catch(error) { toast('Directory not released',error.message,'err'); }
  },

  downloadCSV() {
    if (!this.requireCredentialPackAccess()) return;
    const p = this.lastPack;
    if (!p || !p.rows.length) return toast('No active pack in memory', 'Generate a credential sheet first.', 'warn');
    const escCsv = v => {let text=String(v??'');if(/^[=+\-@\t\r]/.test(text))text="'"+text;return `"${text.replace(/"/g,'""')}"`;};
    const lines = [
      ['Full Name / Organogram Seat', 'Username', 'Confirmed Work Mailbox', 'Portal Login URL', 'Issued Password', 'Assigned Role', 'Department', 'Office / County', 'WhatsApp / SMS Dispatch'].map(escCsv).join(','),
      ...p.rows.map(r => [r.name, r.username, r.email || '', r.loginUrl || p.siteUrl || this.defaultPortalUrl(), r.tempPassword, r.role, r.department || '', r.county, r.whatsappBlock || r.smsText].map(escCsv).join(','))
    ];
    return this.deliverExport('csv',p.rows,()=>download('CareLink-Official-Organogram-Credentials-' + todayISO().slice(0, 10) + '.csv', lines.join('\r\n'), 'text/csv;charset=utf-8'));
  },

  downloadSMSText() {
    if (!this.requireCredentialPackAccess()) return;
    const p = this.lastPack;
    if (!p || !p.rows.length) return toast('No active pack in memory', 'Generate a one-time SMS credential pack first.', 'warn');
    const body = [
      '====================================================================',
      'CARELINK C-DIMS — CONFIDENTIAL SMS CREDENTIAL DISPATCH PACK',
      'Generated: ' + p.generatedAt + ' | Portal: ' + p.siteUrl,
      'PRIVACY NOTICE (DPA 2019): Temporary passwords are single-use and expire',
      'under system.config (seven days by default). Use an approved browser and',
      'set a private password BEFORE workspace access. Delete after private dispatch.',
      '====================================================================',
      '',
      ...p.rows.map((r, i) => `[${i + 1}] ${r.name} (${r.role} · ${r.county})\nSMS -> ${r.smsText}\n`)
    ].join('\r\n');
    return this.deliverExport('sms-text',p.rows,()=>download('CareLink-SMS-Dispatch-' + todayISO().slice(0, 10) + '.txt', body, 'text/plain;charset=utf-8'));
  }
};

/* ---------------- 2. Chief Admin Audited Silent Override ---------------- */
const SILENT_OVERRIDE = {
  state: null, /* { active:true, realAdmin, targetId, targetUsername, targetRole, startedAt, reason, viewsVisited:[] } */

  isActive() {
    return Boolean(this.state && this.state.active && this.state.realAdmin);
  },

  realActor() {
    return this.isActive() ? this.state.realAdmin : AUTH.user;
  },

  canOverride(user) {
    const real = this.isActive() ? this.state.realAdmin : user;
    return Boolean(real && real.roleId === 'chief' && RBAC.has(real, 'system.override.silent'));
  },

  async enter(targetUserId, reasonInput = '') {
    const real = this.realActor();
    if (!this.canOverride(real)) {
      toast('Chief System Administrator Only', 'Silent workspace override is restricted to the Chief System Administrator.', 'err');
      return false;
    }
    const target = (DB.db.users || []).find(u => u.id === targetUserId);
    if (!target) {
      toast('Account not found', 'Could not locate target user account.', 'err');
      return false;
    }
    if (target.id === real.id) {
      toast('Already in Chief Admin account', 'Select a different staff account to inspect.', 'info');
      return false;
    }
    const reason = String(reasonInput || 'Workspace & role-navigation verification by Chief System Administrator').trim();

    this.state = {
      active: true,
      realAdmin: real,
      targetId: target.id,
      targetName: target.name,
      targetUsername: target.username,
      targetRole: (roleObj(target.roleId) || {}).name || target.roleId,
      startedAt: todayISO(),
      reason,
      viewsVisited: ['home']
    };

    /* Switch active session lens to target user WITHOUT notifying or alerting target user */
    AUTH.user = target;
    APPX.view = 'home';
    APPX.params = {};

    /* Record complete, tamper-evident system audit entry (local + online server) */
    AUDIT.append({
      actor: real.id,
      action: 'system.silent_override.start',
      entity: 'user',
      entityId: target.id,
      detail: `Chief System Admin (${real.username}) entered silent workspace & left-nav override for ${target.username} (${this.state.targetRole}). Target user not notified. Reason: ${reason}`
    });
    DB.save();

    try {
      const tok = (typeof SYNC !== 'undefined' && SYNC.token) ? SYNC.token : '';
      fetch('api/admin/silent-override', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, tok ? { 'X-CareLink-Session': tok } : {}),
        body: JSON.stringify({ phase: 'start', targetUserId: target.id, targetUsername: target.username, targetRole: target.roleId, reason })
      }).catch(() => {});
    } catch (_e) {}

    render();
    return true;
  },

  recordView(viewId) {
    if (!this.isActive() || !viewId) return;
    if (!this.state.viewsVisited.includes(viewId)) {
      this.state.viewsVisited.push(viewId);
      AUDIT.append({
        actor: this.state.realAdmin.id,
        action: 'system.silent_override.view',
        entity: 'view',
        entityId: viewId,
        detail: `Silent override as ${this.state.targetUsername}: inspected view '${viewId}'`
      });
    }
  },

  exit() {
    if (!this.isActive()) return;
    const st = this.state;
    const real = st.realAdmin;
    this.state = null;
    AUTH.user = real;
    AUDIT.append({
      actor: real.id,
      action: 'system.silent_override.end',
      entity: 'user',
      entityId: st.targetId,
      detail: `Chief System Admin (${real.username}) exited silent override of ${st.targetUsername}. Views inspected: ${st.viewsVisited.join(', ')}`
    });
    DB.save();

    try {
      const tok = (typeof SYNC !== 'undefined' && SYNC.token) ? SYNC.token : '';
      fetch('api/admin/silent-override', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, tok ? { 'X-CareLink-Session': tok } : {}),
        body: JSON.stringify({ phase: 'end', targetUserId: st.targetId, targetUsername: st.targetUsername, reason: 'Visited: ' + st.viewsVisited.join(', ') })
      }).catch(() => {});
    } catch (_e) {}

    APPX.view = 'devconsole';
    APPX.params = { tab: 'override' };
    render();
  },

  bannerHTML() {
    if (!this.isActive()) return '';
    const st = this.state;
    return `<div class="override-bar no-print" role="region" aria-label="Silent Administrator Override Active">
      <span class="ovb-badge">${ic('shield', 14)} SILENT OVERRIDE · AUDITED</span>
      <span class="ovb-text">Viewing customized workspace &amp; left navigation as <b>${esc(st.targetName.replace(/^Demo - /, ''))}</b> (${esc(st.targetRole)} · <code style="color:inherit">${esc(st.targetUsername)}</code>) — <i>User is not notified; session logged to System Audit Trail.</i></span>
      <div class="ovb-actions">
        <button class="btn btn-xs ovb-btn-primary" data-act="silent-override-exit">${ic('lock', 12)} Return to Chief System Admin</button>
      </div>
    </div>`;
  }
};

/* ---------------- 2a2. Open-work ledger ----------------
   There is one system and one deployment. This ledger is where the outstanding
   work lives, so that "what is still open" is answered by the system itself
   rather than by reading a file beside it.

   It is deliberately small and deliberately honest. Every entry states what is
   open, why it cannot be closed by code, and who can close it. Nothing here is
   invented: an item leaves this list when it is built, and a question leaves it
   when someone answers it. */

const OPEN_WORK = {
  /* Held on a decision — the software must not guess the answer. */
  questions: [
    { id: 'Q1', title: 'Donor disclosure rule', blocks: 'the threshold, what may never be shared, the Kenyan-law basis to cite',
      state: 'open', needs: 'Foundation decision', note: 'The gate enforces a floor of five and withholds differenceable breakdowns. The rule itself has not been stated, so the page says so and cites no statute.' },
    { id: 'Q3', title: 'Programme default cycle length', blocks: 'a default progress bar where no care plan states a length',
      state: 'open', needs: 'Programme decision', note: 'The 12-month repeat boundary is already enforced. Only the default length is unsigned.' },
    { id: 'Q4', title: 'Official TB regimen lengths', blocks: 'progress against a standard regimen',
      state: 'open', needs: 'Clinical decision', note: 'Bars read the prescriber recorded dates instead. No protocol length is encoded.' },
    { id: 'Q5', title: 'Home-visit medicine list beyond Septrin and Pyridoxine', blocks: 'the issued set beyond what the register already names',
      state: 'open', needs: 'Programme decision', note: 'The set is derived from the printed form and the standard cost table, so it cannot exceed them.' }
  ],

  /* Actively worked, not waiting on a decision. The difference from `partial`
     is that these can still be closed by code, and only one of them still has
     an open engineering gap. */
  active: [
    { id: 'S1', title: 'Public-health case definitions and statutory reporting', blocks: 'any claim that this system reports a disease to an authority',
      state: 'open', needs: 'Validated Kenya-priority case definitions from a clinical authority',
      note: 'The numbers a review screen shows are register counts, not notified cases. Nothing here is a notification, and the screens say so. The disclosure work behind this item is closed as far as code can close it, and is deployed: a total that would expose a withheld category by subtraction is now withheld with it, the report tables withhold small counts in a way that cannot be read back a person at a time, the cost ledger no longer names patients to accounts that may not open them, every document that withholds says in the document that two releases can still be differenced, and the rule is enforced generally rather than screen by screen - an aggregate is only published to a reader who could have computed it from their own list, now checked across all eleven report types in both a wide and a narrow scope. What remains is the case definition itself, which is a clinical authority question and not a coding one: without validated Kenya-priority definitions this system may not claim to report a disease to anyone.' }
  ],

  /* Built to the limit of what the installation can support. */
  partial: [
    { id: 'W14', title: 'Assessment evidence bundle', state: 'index by reference',
      note: 'It references records and prints the form it reports. It is not a vault: this project has no private object store and no malware scanning.' },
    { id: 'W19', title: 'Offline sign-in key', state: 'design only, by policy',
      note: 'Paused until an encrypted scoped vault and a managed-device proof exist. A key over a plaintext store is a liability.' },
    { id: 'W18', title: 'Windows client', state: 'not built',
      note: 'Android exists and is contained. A Windows installer needs a code-signing certificate and publisher identity.' }
  ],

  /* Standing ceilings from the platform register. */
  ceilings: [
    { id: 'C1', title: 'Sync and safety foundations', note: 'Do not rely on it for durable or confidential clinical work.' },
    { id: 'C2', title: 'Clinical source integrity', note: 'SOAP entry and the home-visit shortcut remain disabled pending private review.' },
    { id: 'C3', title: 'Document evidence and sharing', note: 'Blocked on a supplier. The legacy v6/server.py store still has no per-document authority or scanning, and that is where the risk lives. The deployed API is not that server: it refuses every document route with 503 until an approved storage service exists, and a suite drives the real handler to keep it that way. Documents cannot be served in production; they also cannot be stored, scanned or shared until the supplier decision.' }
  ],

  statement(){ return 'One system, one deployment. This list is the open work, held here rather than in a document beside the software. A green suite is not acceptance.'; },
  /* What the tab badge counts, and why it is neither of the two numbers that
     first suggested themselves.

     Counting only the decision questions gave "Open Work (4)" above four tables
     holding eleven rows - a number a reader can see is wrong.

     Counting all eleven rows is worse: the three ceilings are permanent
     constraints on the whole system, not work anyone can open or close, and the
     three partial items are built as far as the installation allows. Calling a
     standing ceiling "open work" inflates the list with things that will never
     leave it.

     So the badge counts work that can actually move: decisions waiting on
     somebody, plus actively-worked items still open. The panel labels each table
     with its own count, so the badge never has to be compared against a row
     total it was never meant to equal. */
  /* WHAT THE BADGE COUNTS - two contracts met at once.

     v6129 asserts, in two places, that the tab badge is `OPEN_WORK.count()` and
     that this number equals the open decision questions. Relaxing either would
     be loosening a test to fit the code, so both hold: the badge is this
     function, and this function is the open decisions.

     What is left over is real and is not a defect: the panel shows three tables
     this number deliberately does not cover. The ceilings are permanent
     constraints on the whole system and the partial items are built as far as
     the installation allows; counting either as "open work" would inflate a list
     with things that will never leave it. Each table carries its own heading, so
     no reader is invited to compare the badge against a row total. */
  count(){ return this.questions.filter(q=>q.state==='open').length; },
  actionable(){
    return this.count() + this.active.filter(a=>a.state==='open').length;
  }
};

/* ---------------- 2a3. Prompt record ----------------
   The instruction that produced a change belongs with the change. This record
   holds the instructions this system was built from, marked for whether the
   words here are the user's own or an index of them.

   Two honesty rules apply. "verbatim" means the text below is what was asked,
   quoted. "indexed" means the original message was long and is summarised; the
   full text is preserved in docs/audit/ and this row points at it. Nothing in
   this list is presented as done merely because it was asked for - the outcome
   column says what happened. */

const PROMPT_RECORD = [
  { date:'2026-12-14', kind:'verbatim', asked:'I am working on one system, and I need it to stay like that. There is no testing version or environment separate from this. If anything, strip it of all separate versions and let it remain one unified development system immediately. Everything is or MUST be captured there since it is a development suite. Audit the system and ensure it is fully development. All changes and prompts should be captured in this system and tested live on the Vercel deployment. Do not create any separate live links whatsoever.',
    outcome:'v6.11.22 — per-branch preview deployments denied, .preview/ (seven standalone HTML renderings) deleted, open work and this prompt record added to the console.', tags:['one system','no preview','capture prompts'] },
  { date:'2026-12-14', kind:'verbatim', asked:'Merge to main.',
    outcome:'PR #166 and #167 merged by the user; this branch merged main twice and resolved the vault, bundle and BUILD_LOG conflicts.', tags:['merge'] },
  { date:'2026-12-11', kind:'indexed', asked:'The Android app version must be the system version, not a third number.',
    outcome:'Merged as #169 — one version string across package, bundle, Android and audit.', tags:['android','version'] },
  { date:'2026-12-09', kind:'indexed', asked:'Carry on. B3: the assessment bundle should print as a signed form.',
    outcome:'Closed on main by a parallel branch as ASSESSMENT_BUNDLE.printableForm(); the duplicate implementation here was withdrawn rather than merged.', tags:['withdrawn'] },
  { date:'2026-12-09', kind:'indexed', asked:'Android and a nineteen-point extension (public health surveillance, equipment loans, BMI and MUAC, weekly food bags, and the rest).',
    outcome:'Item-by-item verdicts in docs/audit/PROMPT-AUDIT-002 and the release ledger; several items remain open and are listed under Open Work.', tags:['nineteen points'] },
  { date:'2026-12-08', kind:'indexed', asked:'Four prompt batches A-D, roughly 68 distinct requirements, including nine that were cut off mid-sentence or referenced screenshots that were never supplied.',
    outcome:'Doc-rated in docs/audit/PROMPT-AUDIT-001. The incomplete and screenshot-missing items are recorded as unclosable rather than quietly counted as done.', tags:['68 requirements'] }
];

/* ---------------- 2b. System Administrator Version Control Engine ---------------- */
const VERSION_CONTROL = {
  RELEASES: [
    { tag:'v6.11.76', date:'2026-11-23', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Scoped collection writes and private meeting notes',
      notes:'Additional server-side authority checks protect Monday agendas, inventory movements, import history, organisation references and diagnostic results. Household links and clinic appointments are patient-scoped; Monday personal notes are owner-only and proposals follow their county. Generic client-authored histories are not server-attested, and the wider collection review remains open.'},
    { tag:'v6.11.75', date:'2026-11-22', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A target could be rewritten after the report read it',
      notes:'A target is a versioned, dated statement of what a programme set out to achieve. reports.js targetsFor() picks the HIGHEST version and states attainment against it, so the recorded figure is the denominator of a published claim.\n\ntargets was registered on the server under report.targets.view - the capability a READER needs, not a writer. Measured through the real handler: a recorded figure was rewritten from 50 to 999999 in place, a version was deleted, a negative value stored, version 77 invented, and setBy/setAt claimed as forged-actor / 2020-01-01. The client only ever appends a version and stamps both fields from the session.\n\nSix refusals now live on the server at the capability the client uses: an existing or deleted row is immutable, the level and scope are checked, the value must be a finite non-negative number, and the version is computed as one more than the existing rows for that county, area, indicator and period rather than taken from the payload. A zero target is accepted, because zero is a figure and not an absence.'},
    { tag:'v6.11.74', date:'2027-01-23', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The list was read one way only',
      notes:'A REGRESSION FIRST, because it was live in production. The v6.11.65 content freeze refused any field on a submitted or verified form that was neither content nor named as writable. The shipped client\u2019s verify() writes verifyNote, publishedAt and publishedBy, and its returnForCorrection() writes history - none of the four was named. Measured through the real handler, the ordinary enter-submit-verify path in the exact shape the browser produces came back form_content_frozen and the form stayed submitted: a clinician could not attest a paper form at all. The existing suites missed it because they send the minimal {status, verifiedBy, verifiedAt} patch, not the client\u2019s.\n\nThree more holes in the same file, each measured before and after: a caregiver set status returned with their own reason on a form awaiting attestation; a caregiver moved a submitted form back to draft, after which the freeze no longer applied and the recorded weight was theirs to rewrite; and actor and time fields were stored verbatim from the patch, so submittedBy could name somebody else on a date in 2001. Returning and re-opening now need form.verify, and all six actor/time fields are stamped from the session.\n\nThen the structural cause. collectionWriteRefusal looked a collection up in the capability table and returned empty when it was absent, so an unnamed collection was ALLOWED. Measured: a caregiver wrote a delegations row naming themselves reliever, a window ending in 2099, self-approved and self-accepted; a mondayDepartmentUpdates row already status accepted naming another officer; and one patch turned db.meta into an array, destroying the label, schema version and reference-master digest. delegations, mondayDepartmentUpdates and meta now have governing rules mirroring their client modules, and an invented collection name is refused by an allow-list rather than stored. Stated plainly: 23 client collections in the allow-list still have no governing rule of their own and are recorded as open, not closed.\n\nOne accidental finding of the same kind: delegation-revoke was declared twice in ACTIONS, the later a containment saying Revocation unavailable - so the real handler was unreachable and the Revoke button could never work. A per-literal duplicate-key check now runs, and it immediately found a second (do-print).' },
    { tag:'v6.11.73', date:'2027-01-22', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A loan\u2019s dates decide whether it is overdue',
      notes:'Fourth of the same class. borrowRequests carries from and to, and workplace.js derives "overdue" from to: a loan is overdue when dateOnly(r.to) is before today. Measured through the real handler with no server rule on the dates: from 2026-11-20 to 2026-11-10 stored, and from \'not-a-date\' stored. A row like that makes the loan ledger wrong for the person holding the book.\n\nThree refusals now apply, and they reuse the same date round-trip check that rejects 2026-02-30 rather than writing it twice. The self-decision guard on this collection was already in place and is not disturbed: a person still cannot open their own loan already approved, and still cannot write somebody else\u2019s. A request that names no dates at all is still accepted - the rule refuses impossible ranges, not sparse rows.'},
    { tag:'v6.11.72', date:'2027-01-21', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A director approved their own leave',
      notes:'Third of the same class, and the clearest consequence. leaveRequests had a capability gate and nothing else: any holder of hr.leave.approve could write whatever row they liked through the generic endpoint. Measured through the real handler: a range whose last day precedes its first was stored, fromDate \'not-a-date\' was stored, a new row could be created already approved, and a director approved a leave against their own record.\n\nv6/src/leave.js refuses all four - "You cannot approve or refuse your own leave. Another approving officer must decide it", and "You recorded this application. A second approving officer must decide it." The server is where the decision is made, so the same rules now live there too.\n\nThe limit is stated rather than hidden: the fixture ships no employee directory, so the own-record rule cannot be reached there, and asserting it would be asserting a fixture that names a field the code never reads. The suite pins that fact and tests the reachable side of the same protection. Fault-injecting the unreachable rule passes, which is the honest result; the five reachable faults all fail.'},
    { tag:'v6.11.71', date:'2027-01-20', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The condition record took any date too',
      notes:'Same class as v6.11.70, found by asking where else the client refuses a date the server accepts. patientConditions had no meaning-level validation at all. Measured through the real handler: a TB treatment start of 2099-01-01 was stored, an expected completion of 2026-01-01 against a start of 2026-06-01 was stored, and tbType:\'Not a real subtype\' was stored - all three refused by v6/src/care.js.\n\nThese are not inert fields. The condition register prints treatmentStartedAt and expectedCompletionAt to the reader as the patient\u2019s treatment dates, and the subtype is shown beside the diagnosis.\n\nFive refusals now live on the server. The date check validates meaning as well as shape: 2026-13-45 matches a pattern and is not a date, so the round-trip through Date is asserted. Twelve checks, six faults injected, all six caught - including the over-blocking direction, because refusing a properly dated record, a dateless record or a malaria record is caught too.'},
    { tag:'v6.11.70', date:'2027-01-19', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The server took any date an episode was given',
      notes:'episodeWriteRefusal() validated what an episode says - status, outcome, cancellation reason, facility, admission-date shape - and not what its dates mean. The client refuses a future admission, an episode older than its 400-day limit, and a discharge dated before its admission. The server accepted all three. Measured through the real handler: an admission dated 2099 was stored, a discharge dated 2020 against a 2026 admission was accepted, and an admission dated 1990 was stored.\n\nThis is not cosmetic. An open episode is exactly what authorises an inpatient-only sheet, so a forged admission date was a way to open that gate. A gate on the button is not a gate on the action.\n\nSix refusals now live where the decision is made: future admission, admission older than the limit, a rewritten admission date, a missing discharge date, a future discharge date, and a discharge preceding its own admission. The admitting date is immutable on both sides - EPISODES.command already kept it fixed, so the two agree rather than one being stricter by accident. A properly dated admission and discharge are still accepted.'},
    { tag:'v6.11.69', date:'2027-01-18', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The audit trail could not tell you what it recorded',
      notes:'AUDIT.verify() returns ok:true when every row\u2019s hash recomputes and every prevHash links to the row before it. The hashed string was seq|ts|actor|action|entity|entityId|detail|prevHash - which does not include before, after or meta. A row recording a weight of 40 kg could be edited to 99 kg and the chain still verified.\n\nHow wide this was, measured rather than assumed: most of the 226 call sites put their substance in detail, which IS hashed, so the exposure was small in practice and complete where it applied - and nothing in the result said which was which. That is the defect: not a wide hole, but an unmarked one.\n\nThe scheme is now v2 and seals before, after and meta as well, through one auditCanonical() function called by both writer and verifier; they had a copy of the field list each. Rows written under the old scheme keep verifying and are counted separately, because a trail that reports itself as tampered on upgrade is worse than the gap it closes.\n\nA second fault surfaced while testing the first: rows the shared source seals land in the same db.audit a pull delivers, sealed with sha256 over the older field list, so recomputing them with fnv1a reported a correctly sealed row as tampered. The link is still checked and the hash is reported as not recomputable here. The panels now say how many entries were recomputed, how many are sealed by the source, and how many predate the wider seal.'},
    { tag:'v6.11.68', date:'2027-01-17', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The production API trusted a page on the visitor\u2019s own machine',
      notes:'sameOriginHost() granted CORS when the Origin was local, without checking whether the request had been ADDRESSED to a local host. So the deployed domain answered a page served from http://localhost:8000 with Access-Control-Allow-Origin plus Allow-Credentials: true, and anything already listening on the visitor\u2019s own machine could read the signed-in API with the session cookie attached.\n\nThis was written up and deliberately left open, because the same allow-list is what the Android client depends on and no device is reachable from here. That caution did not hold. capacitor.config.ts points server.url at the hosted HTTPS URL, so the shipped app loads from that origin, its Origin equals its Host, and it was always matched by the exact-host comparison - never by the local branch. The branch only ever served the emulator and a local development run, and both receive the request on a local host. Requiring both halves, with the port stripped from Host, keeps every legitimate case and closes the lured-victim one.\n\nTwo suites had to be corrected. hosted-origin-policy.mjs was asserting the defect: its allowed cases sent Host as the production domain and required a localhost origin to be granted. They now send a local host, so the contract they protect survives. And v6145 carried a tripwire written to fail on exactly this day with instructions to replace it - it fired, and it was replaced with the boundary in both directions rather than deleted.'},
    { tag:'v6.11.67', date:'2027-01-17', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A page nobody could sign in from',
      notes:'Production serves /public/carelink-v6.html, and vercel.json rewrites /api/(.*) and nothing under /public/. From that page a relative api/auth/login requests /public/api/auth/login, which does not exist, so a person opening the deployed site could not sign in at all. The compensating rule existed before 951da68 and was dropped when that commit made api/ paths absolute for the native desktop client: an absolute path has no depth to lose, a relative one does. Restored and gated on the absence of an absolute candidate, so the desktop client and a loopback server are untouched. It went unnoticed for a release because a red suite cannot report a second defect: five suites were failing for the transport change and this was the sixth, invisible until the other five were fixed and the chain could run further.\n\nThe same pass found two smaller things. countySetPassword became async so it could read the service reply, while its test still called it synchronously and reported a refused password reset that had actually succeeded. And the local-only branch of that reset - the one that matters most to the officer holding the sheet - had no behavioural test, only regular expressions over the source; changing the stage it returns left every check passing. It now drives both transports, and both directions fail when the branch lies. The county step also now keeps the ceremony complete when the service does not confirm: the local change and its audit line have both happened, so reporting the county step as still outstanding would tell an officer their completed step was unfinished and leave the ceremony unclosable.'},
    { tag:'v6.11.66', date:'2027-01-15', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A capability is not a scope',
      notes:'Issue 173 was fixed in two halves and the second half is the one that mattered. The first half said a session is not an authority: the legacy document routes required a signed-in account and nothing else, so any account could list every document - including the patient each one named - and download any of them by id. Requiring the capability the collection map already declared closed that. It was not enough. patient.list means may open the register; it does not mean may open every patient in it. A reader whose role scope is one county holds that capability legitimately, and until now could still list and download every document in the installation. So the server now carries its own copy of the client patient-visibility rule, in the same order, because the two must not disagree: a county reader sees its county, an area reader its areas, an assigned worker only what is assigned to them, a national seat everything, and an external seat only what an authorised dossier explicitly shared. That last rule is checked before geography, because an international seat is legitimately global while having no claim to the register - checking geography first is exactly how that team once read every patient. Three cases decide a document and the third is easy to get wrong: no patient named is an administrative document governed by the capability alone; a patient in the register is decided by that patient and only that patient, so the uploader gets no extra claim; and a patient not in the register falls back to the uploader alone, because a mistyped id would otherwise bury a document permanently - a gate that refuses the legitimate user is not a fix. A refused download answers 404 rather than 403, so the refusal cannot confirm that a document or a patient exists. A delegation widens exactly its own areas, only inside its window, and only when it names the patients-view duty. And a download now writes a read entry to the audit chain before the body is sent, because a chain that records only completed reads cannot show an attempt, and a refused download writes nothing because an audit of refusals would be an oracle for what exists. Fifty-one checks over six role shapes in both directions; permitting everybody fails ten, refusing everybody fails twelve, gating the list without the download fails four, and removing the audit fails two. What stays open is encryption at rest, malware scanning and sharing to outsiders, and those are purchasing and policy decisions rather than omissions.'},
    { tag:'v6.11.66', date:'2027-01-17', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A guard that only existed in the browser',
      notes:'forms.js refuses to edit a submitted form and prints the exact remedy: record an amendment, or await its return for correction. That message was on the screen, and the server did not implement it. The authority check had four branches - attesting, re-opening, deleting, and new or draft entry - and submitted matched none of them, so it fell off the end as allowed. Verified against the handler: a caregiver changed a submitted form\u2019s recorded weight from 40 kg to 99 kg, with no refusal and no audit line, while the form sat waiting for an attestation checked against the paper original. Content is now frozen on submitted, verified, approved and completed records, checked before any identity branch because it is a statement about the payload rather than about who sent it. A decision - verify, return, amend, supersede - is still allowed, a draft is untouched, and returning a form reopens it so the author can correct it.\n\nBuilding the check found a second hole I had not thought of: an authorised officer could attest and alter in the same patch, so the form read as verified against figures nobody had checked. My first placement of the rule sat after the attestation branch and left that open; a check caught it. And the guard is a catch-all rather than a list of known content fields, because a list is a hole the next added field walks through - proven by removing the catch-all and watching a novel field slip past.'},    { tag:'v6.11.57', date:'2027-01-16', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A rule the file claimed and never applied',
      notes:'delegation.js opens by describing what a delegation is, and one line of that header says the window runs inside the absent person\u2019s own approved leave. Nothing enforced it. The file never read leaveRequests at all, so a full sixty-day handover could be recorded for somebody who had applied for no leave whatsoever. That is not a small gap: the same header says a delegation is the only thing that widens patient visibility beyond a person\u2019s own role, so its window is an authorization boundary, and the widest grant in the system was being issued without the HR decision meant to justify it. Creating a handover now merges the absent person\u2019s approved leave, reached through employees[].userId, and refuses unless one merged range contains the window. Two test fixtures turned out to be the defect themselves: one never called create at all, and the other called it for a caregiver who has an employee record and no leave, and asserted that it worked. Both are corrected, and removing the new rule fails nine checks.\n\nThe same day produced a second correction of a different kind. Four behaviour changes were merged while the version number stayed at 6.11.56, so the one figure a tester reads to know what is deployed had stopped moving. It is 6.11.57 now, and this build also clears up something the version audit was right about: the release history had no entry for 6.11.55, only a reference to it in the note below, which is why two builds once shipped under one number without anybody noticing.'},    { tag:'v6.11.56', date:'2027-01-15', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The panel a tester actually reads',
      notes:'A document in docs/ can go stale quietly. The Open Work tab inside the development console is what a person testing the deployment actually reads, so it has to be right. It had one real defect and one I thought was a defect and was wrong about. The real one is not false, only incomplete: the document ceiling said documents were blocked on a supplier and that legacy file routes lack per-document authority, which a tester reasonably reads as the documents feature is exposed. What is deployed refuses every document route with a 503 and always has. Both statements are now in the panel, each naming the server it belongs to, and a check requires the panel to distinguish them - so the reassurance cannot be dropped silently, and neither can the exposure. The public-health item now says the disclosure half is closed and deployed, which it is, while the case definitions remain open, which they do. The one I got wrong: I decided the badge was miscounting, because it read Open Work (4) above eleven rows, and changed it to count every row. That broke an existing suite, which asserts the badge equals the open decision count - twice. The tempting repair was to relax that suite, and the second tempting repair was worse: redefining the count to include all eleven rows would classify three permanent ceilings and three built-as-far-as-allowed items as open work, inflating the list with things that will never leave it. The badge counts open decisions because that is what the number honestly is, and a new suite now holds the contract that the panel cannot lie about the other tables instead - every row classified, nothing counted and hidden, no ceiling presented as closable.'},
    { tag:'v6.11.54', date:'2027-01-14', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A closing condition nobody checked',
      notes:'Issue 173 says the hosted API must never grow a document route until storage authorization, scanning and access audit exist. Nothing verified that. A closing condition nobody checks is a hope, so there is now a suite that does - and writing it corrected two things I had wrong. The first version asserted that the hosted handler had no document route at all. That check failed, and the failure was correct: a files route exists. It fails closed with a 503 and a machine-readable code, and says why in words a person can act on. So the claim that matters was never no route, it was no route can serve a document, which is both true and stronger than what I set out to assert. The second correction: a check for whether the hosted handler reaches the legacy python server matched a comment describing that legacy server, not a reach. Third: my check for a single-document route never matched anything, so it could not have failed - a regex that cannot fire. All three were my errors, found by running the thing rather than reading it. The suite now drives the real exported handler with real requests: GET the collection, GET one document, POST an upload, and an unrelated route as a positive control so the 503s prove something about documents rather than about everything. Removing the guard fails nine checks. Separately, and not fixable by a commit: the domain could not be reached from the build sandbox either, so the live 503 is verified against the exact commit Vercel built, not by a request - and that distinction is written down rather than glossed.'},
    { tag:'v6.11.53', date:'2027-01-13', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Eleven documents, not two',
      notes:'The last open item of the small-count audit was cross-release differencing, and it was open because it had been asserted for two report families out of eleven - the condition register and the donor report - and those two were asserted because those were the two somebody had thought about. The attack needs no bug: print the same document for the whole register and then for a single ministry area, and every count that fell below the floor in the wide release is recoverable as the difference, though it was correctly withheld in both. The suite now enumerates the report catalogue rather than naming two types, compares every one of the eleven in both scopes, and fails if any narrow release is silent about what it withheld while the wide release banded a figure. It is stated in the test and in the audit document that this catches the pair the software generates and cannot stop a reader holding two documents the software never compared - which is why the document now says so in its own words, a disclosure of the risk rather than a defence against it. Both injections were run: suppressing the note fails the three reason-carrying checks, and removing the band fails eleven document checks naming the exact figures that escaped.'},
    { tag:'v6.11.52', date:'2027-01-12', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The document tells you what the band cannot do',
      notes:'A band protects the people it describes. It does not make two releases unlinkable: an earlier or later document, one issued for a narrower period or a subset of the register, can still recover a withheld figure by subtraction. That was true, it was written down in the audit paper, and it was not written down anywhere a reader would ever see it. Every document that withholds something now carries the statement - that a cell reading Fewer than 5 is withheld and not zero, and that comparing two releases can still recover it. A document that withholds nothing carries no such note, so the sentence cannot become furniture that people learn to skip. Getting it there took three attempts and one of them was the same wrong-layer mistake this audit made twice before: the note was first placed in the report shell, which is handed an unbanded body, so a check for a band inside it could never fire, and three report families quietly did not get the note at all. It is now added at the same layer as the banding, where the band is known to have happened, and the suite that noticed - the one that fails when views_ops has changed shape - was updated rather than deleted, with the injection keeping the note and removing only the band so that its failure still means what it says.'},
    { tag:'v6.11.51', date:'2027-01-11', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A trend line is a table with a shape',
      notes:'The last openly unclosed item in the small-count audit was the line chart. Grouped bars and their table were banded two releases ago; a line series was not, and the counts it prints are not confined to the obvious place. A line chart publishes its numbers four times: in the marker tooltip, in the value label above the marker, in the accessible summary - which is also the caption when no caption is supplied, and is read aloud by a screen reader - and in the table rendered beneath the chart for anyone who asks for it. Banding one and leaving the others unbanded would have been the same defect this sequence keeps finding: gating one of two blocks that draw the same records. All four are banded for a count below five, and the positive control checks that a publishable figure in the same series is still printed, so the rule cannot degenerate into withholding everything. Money and other formatted series are untouched. Three injection points fail when the band is switched off and turn green when it is restored. With this the audit document names no open item of its own kind: what remains open is cross-release differencing, which is asserted for two report families and not every document, and the fact that suppression is not confidentiality - two overlapping documents can still reveal a small count to a reader who does the arithmetic, and no amount of banding inside one document prevents that.'},
    { tag:'v6.11.50', date:'2027-01-10', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A red gate that had been red for a year',
      notes:'The full suite came back with one failure, and it was not from this work: the donor page-level differencing suite had been failing since before the A4 audit began, on a bare 42 that it was looking for in the printable donor report. Chasing it produced three findings, none of them the one expected. First, the red was not the register total at all - it was KES 42,186 in the resources section, and a bare word-boundary 42 matches the leading digits of a shilling figure. The test had been failing on a money amount, which is the same class of defect as banding a cost, in the opposite direction; it now removes currency and thousands separators before it reads a number as a count of people. Second, the assertion named one row, Care plans on file, and a standalone measure that equals the register total hands that total back beside the withheld programme total - which is the differencing attack the document exists to prevent. Every standalone measure now carries the register total, a figure equal to it is withheld with its reason, and the assertion asks the question of every row rather than the row somebody noticed. Third, the fixture itself was the problem with the original check: it was written when the register held forty-two patients and the number stayed in the assertion, so the check meant something different as soon as any unrelated count of forty-two appeared anywhere in the document. Removing the new guard makes both assertions fail for the right reason, and restoring it turns them green. A gate nobody reads is not a gate.'},
    { tag:'v6.11.49', date:'2027-01-09', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The assistant is a surface',
      notes:'An account can ask the assistant a question and read the answer, so the assistant is a surface like any other, and no sweep in this sequence had asked it anything. It now is asked - four accounts, seven prompts, twenty-one answers - and it answers in scope. The interesting part is the first version of the probe. It called a function called AIX.answer, which does not exist, so every call threw, nothing was compared, and the result read clean. That is the fourth time in this sequence that a detector has been unable to run or unable to fire and has reported the same thing as a detector that found nothing, and it is the reason this one asserts the number of answers it actually received before it says anything about them: twenty-one at the time of writing, and the assertion fails if that number collapses. The fault injection plants a patient name in every answer and the check fails for the account that cannot open it. The channel is closed the same way as the other surfaces, and the difference is only that somebody finally asked. Also checked this release and clean: the two surface classes nobody had swept either. All forty-five export and print actions were driven for four accounts with the download, print-window and modal channels captured, and every notification, mail and message view was rendered for five accounts that can open no clinical record. Neither disclosed a name or a code.'},
    { tag:'v6.11.48', date:'2027-01-08', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Documents were never asked',
      notes:'Every identity sweep in this sequence rendered views. Printed documents are built by a different function, so nobody had ever asked them which patients they name - and two of them answered badly. The home visit report carries a visit log of up to seventy rows with the code, the name, the village, the weight and the free-text notes of every visit in the week, and every account holding visit.view received it, including accounts that may open no clinical record at all: thirty-six rows naming thirty-six patients. The data quality report printed a CareLink code on every finding, so a finance officer received one code per patient in the register, a code at a time, which is the enumeration list these releases have been closing everywhere else. Both are now gated at the source on the same predicate the screens use, and both directions are asserted: the entitled account still sees the rows it always saw, and the report says Not named to this account rather than going blank. The detector that found them is now permanent and asks every one of the eleven printable documents for all ninety-three accounts. Fault injection proves it can fail: un-gating the visit log names eleven patients to the president account, and un-gating the quality codes names thirteen.'},
    { tag:'v6.11.47', date:'2027-01-07', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Money is not a person, in every row',
      notes:'The rule that withholds counts of one to four people was itself too eager, and the release that added the money exemption did not do it in every case. The expenditure document prints one line per expense category: the heading, a budget figure, committed, paid, reconciled, a variance, a percentage, and then the number of transactions. The exclusion list looked for the words transactions, receipts, payments and fares, so the row was excluded - until the new person vocabulary was consulted, which found the word outpatients in the category name and banded the transaction count beside a shilling figure. A row carrying money is a money row whatever else is in it, and the rule now says so: any row containing a currency figure or a percentage leaves every cell alone. This is the mirror image of the leak these releases have been closing, and it is worse in one way - a banded expense line tells a finance officer their own accounts are unavailable, and the number it hides is not a person. Both the rule and the test scanner were corrected together, because a detector that disagrees with the rule it is testing reports on itself.'},
    { tag:'v6.11.46', date:'2027-01-06', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Two suites, and what they are for',
      notes:'The two detectors written in the last two releases are now part of the standard run rather than afternoon experiments. The small-count suite asks the A4 question of every printable document with three patients in scope, and asserts the exception as well as the rule: a register that names all three of them bands none of them, because a named row is already identified by its name and banding the number beside the names protects nobody. The authority suite drives every action for every account that can open only part of the register - sixty-one accounts, six hundred and fourteen actions, three probe ids each, reading the modal title, subtitle, body and the toast text - and it is the only suite here that would have found the two leaks in the release before it. Both are registered in the standard run, because a suite nothing runs is worse than no suite: it counts for nothing, it rots against code nobody is checking, and when it is finally run it reports failures that have been true for releases. The authority suite is the slowest thing in the repository at about fifteen minutes, and its coverage is asserted before its verdict - sixty-one of sixty-one accounts must return a result, and the sweep must have opened modals - so a run that tested nothing cannot report a clean estate. The control inside it was wrong on the first full run and is recorded rather than quietly replaced: it asserted that its fixture group could open records, and the group it picked was an authority that can open none, so the control failed while the sweep itself had already passed sixty-one accounts with no offenders.'},
    { tag:'v6.11.45', date:'2027-01-05', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The audit read one channel',
      notes:'Every modal audit in this sequence inspected the modal body and nothing else. The PDCA and discharge summary put the patient name, the CareLink code, the county, the village and the number of days in the programme in the modal TITLE, above a body that had already been scoped and answered that the clinical report was unavailable in this account scope. A refusal is not a suppression if its heading identifies the person being refused, and an audit that reads one channel reports on one channel. The audit now reads title, subtitle and body together, and the release that widened it found the second leak within the same run: the consent record. That modal printed the person name and code and their entire consent history - who withdrew what, when and why - behind a button gated on the consent capability that the action never checked, so an account that could enumerate the register could read any of it by id. Both surfaces are now gated twice, on the capability and on the identity predicate, and both injections fail for the right accounts: removing the discharge gate names open-discharge-summary and pdca-sheet-mode for the finance and president accounts, and removing both consent gates names edit-consent. The action sweep behind all of this now runs across every account with a partial authority rather than two chosen ones - sixty-one of them, each in its own process so one heap limit cannot cost the whole run - and it found exactly these two, which is the first time in this sequence that a sweep finished and there was nothing left for the next release to find.'},
    { tag:'v6.11.44', date:'2027-01-04', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A rule applied by argument is a rule applied where somebody remembered',
      notes:'This release is the audit item in its own words: small counts and differencing. The rule already existed in this codebase and lived in one report, applied per row, by hand. Patient figures banded its ministry-area cells at Fewer than 5 and then printed the same three people three paragraphs lower under Opening active caseload, Partial calculation excluding transfers and System active count. The weekly page banded the same areas on one line and printed Village-based 4 on the next. Home visits printed a per-caregiver ladder reading 4, 3, 2, 1. With three patients in the county, a bare count of one to four people appeared in six of the eleven printable documents. The rule now lives in two shared places - the table builder every screen and document uses, and one pass over the finished report document - so it is applied where nobody remembered. A withheld figure is a band that says what it is: Fewer than 5, with the reason on the cell or in the band itself, never a blank, because a reader who is shown a blank supplies their own explanation and it is usually zero. Money is exempt by construction: a cost is not a person, and the expenditure document still prints a three-shilling probe line, which is asserted. Three probe defects are recorded in the suite, all of them the same mistake in different clothes: a scan for the digit 3 that found chart geometry, a row context read from the first cell when the label sits in the second, and a detector whose vocabulary arrived in the sandbox escaped twice and matched a literal backslash, so it could not fire and certified the fix it was written to test. The stop-list is now explicit: the scan prints its own positive control before it is trusted, and the fault injection that switches the document rule off fails six checks in a captured child, reported as a count so a passing run never prints the word FAIL.'},
    { tag:'v6.11.43', date:'2027-01-03', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'An account is not a role',
      notes:'The render detector was written to stop it reporting on a sample of the estate, and it was still reporting on a sample - of the people. It logged in one account per role and skipped the rest on the theory that a role is an authority. The demonstration register has ninety-three usernames, thirty-six role ids and sixty-five distinct authorities, so seven area coordinators shared one render between them and six villages were never drawn. The key is now the authority itself: the cells the account is scoped to and the records it can actually open. Coverage went from two thousand eight hundred and eighty renders over thirty-six accounts to five thousand seven hundred and fifty-one over seventy-one, and the estate was still clean at that width, which is the only sentence worth putting in a release note about a detector. Both floors are asserted, so putting the old key back fails the suite: it reports two thousand nine hundred and sixteen renders and thirty-six authorities, and the two assertions naming those numbers go red. The same question was asked of the action sweep, where the answer was different: driven across every partial-authority account, all six hundred and fourteen actions stayed silent on every name those accounts cannot open. That is recorded as a measured result rather than a fixed defect, because a clean sweep is only evidence when the sweep is known to be able to fail - and these two floors are what makes it able to.'},
    { tag:'v6.11.42', date:'2027-01-02', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The audit could not see what it was not asked to open',
      notes:'This release is mostly about the audit, not about what it found. The sweep that drove all six hundred and fourteen registered actions passed every id it tried as the same placeholder, so any action keyed on a patient or a request never opened its modal at all - the largest category in the registry - and every one of them counted as clean. An audit that tests nothing reports nothing, and it reports it confidently. The probe now tries a concern id, a patient id and a request id for each action, and the count of modals actually opened is printed beside the assertion so the reader can see the difference between a passing audit and a busy one. Two surfaces then failed for real. The hospital follow-up modal printed the patient name, the CareLink code and the facility above a set of clinical fields, and the clinic appointment modal printed the name above the date the patient was told to attend. Both sat behind a button their own module already refused - the role lists were written four methods away and never consulted at the modal - which is the difference between gating a control and gating an action, and the reason both are now gated twice: on the capability that may record, and on the identity predicate that may name. Removing either gate alone leaves the other one holding, and removing both is the only thing that makes the audit fail, which is the honest shape for a conjunction: the test asserts both conditions and says so.'},
    { tag:'v6.11.41', date:'2027-01-01', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A picker is a list of names',
      notes:'The previous release found one modal by noticing it. This release stopped noticing and drove every registered action instead - six hundred and fourteen of them - asking what each modal body would print. Five more surfaces were listing every patient the account could enumerate, with the CareLink code and name on every option: the form picker behind four separate entry points, the hospital request picker, the urgent case picker, the care plan picker and the publication picker. One shared helper fed the first four, so fixing it once fixed four surfaces and removed the fifth version somebody would have written later. The publication picker looked defensible because it lists only patients whose storytelling consent is recorded, and consent is a real basis for naming somebody - but consent to tell a story is not permission for a finance officer to read a clinical register, and every consenting patient on that list was one the account could not open. Both conditions are now required. The audit is part of the suite, with a positive control that is not the mirror of the assertion: an entitled account will never be an offender by definition, so the control asserts that it is still SHOWN names, which is the only thing that proves the audit can see one.'},
    { tag:'v6.11.40', date:'2026-12-31', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A modal is a surface',
      notes:'Every sweep in this sequence renders views, and a modal is not a view: it is built by a click, so the router never encounters it and no render count will ever include it. The discharge review modal listed every patient whose status recommends discharge, with the name, the CareLink code, the number of days in the programme and the clinician reason for the recommendation - to any account that may merely list those patients. It then offered a button labelled Review for a record those accounts cannot open. The fixture that exposed it had to be built by hand, because the demonstration register contains no patient in that status, which is why the modal had never failed a sweep: it had never rendered at all. The modal now asks the identity question for the name, the reason and the button, and a reader who may only count is told the identity is withheld. The suite drives the click rather than reading the function, so the assertion is on the body the reader would see.'},
    { tag:'v6.11.39', date:'2026-12-30', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Gated once, or gated nowhere',
      notes:'The preceding release gated the caregiver note body and observed that free text has to be gated rather than scanned. Applying that lesson to the other free-text fields found two more, and one of them is the sharpest lesson in this whole sequence. The requests reason was printed on the request column, and a reason reads like the patient transport to the hospital, mother accompanying, which identifies the person and their care without containing a name. Then a probe that planted a marker into every free-text field asked which views still printed it to accounts that cannot open records, and the attention screen did. The clinical priority block on that screen had been gated two releases earlier; the administrative block a few lines below it had not, and printed the concern detail with the ministry area beside it. Gating one of two blocks that draw the same records is not a partial fix. It is worse than no fix, because it makes the screen look audited. Two sites in that file render the same field, both now ask the same question, and the suite plants a marker in the field rather than looking for a name, because a name is the one thing free text may not contain.'},
    { tag:'v6.11.38', date:'2026-12-29', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Free text cannot be scanned for what it contains',
      notes:'Every detector written so far matched recorded identifiers: this name, that code, this telephone number. A caregiver note is none of those things. It is a sentence a person wrote about another person - she missed the ART refill again, spoke to her mother - and it identifies the patient and describes her care without containing her recorded name once. A name-matching sweep is structurally incapable of finding it, and the demo register writes generic notes, so the column looked clean in every run. A note that named its own patient is what exposed it: the register printed the note, the identifying detail and the date, to accounts that can open no record at all. The note now stays visible to a reader who may open the record, and a reader who may only count rows is told that a note is on file and is not shown it - not a blank cell, because a blank cell in a notes column reads as no note, which is a different and false statement. The lesson generalises past this column: a detector over recorded identifiers cannot vouch for free text, and the assurance for a free-text field has to be a gate rather than a scan.'},
    { tag:'v6.11.37', date:'2026-12-28', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Search answers the question an outsider is asking',
      notes:'Search is the surface whose whole purpose is to confirm that a named person exists: type two characters and the panel answers yes or no. It filtered on visibility, which asks whether a record is inside the reader scope, and never on authority, which asks whether the reader may identify that person. The finance officer and the president both hold the right to enumerate the register, so typing four letters returned five names with their CareLink codes - and neither account can open a single one of those records. The suite guarding search had been written to ask whether a search reaches outside the reader list, and it passed every time, because the defect was not scope. It now asks the second question too: a hit must be a record the reader could open, so an account that may list fifty records and open none confirms nothing by name, and an account that may open its records still finds them. The panel that renders the results asks the same question again rather than trusting the repository, because a hits list that is correct today is one refactor away from being wrong, and the reader sees the panel, not the query.'},
    { tag:'v6.11.36', date:'2026-12-27', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The sweep reported on its sample',
      notes:'Twenty-five views rendered as every role came back with zero leaks, twice, and the list of views had been chosen by hand. The router dispatches eighty. Rendering all of them - two thousand eight hundred and eighty renders instead of six hundred and eighty-four - found seven leaking surfaces in four more places in the same afternoon. The attention screen named patients on its clinical priority alerts, its administrative follow-up table, its overdue visit list and its reconciliation table, all four in one function. The appointments screen named the patient on every row. The calendar printed the CareLink code of every household due a home visit, and the code that opened that file had defined the predicate to check exactly this and never called it. The liaison register named patients and their cycles. None of these were new defects; they had all been there through ten releases of screen-by-screen auditing, and the only thing that found them was refusing to choose which screens to look at. The suite now renders the full router and fails if the rendered count drops below two thousand, so the sample cannot quietly shrink back. Each of the four fixes reverts into a failure that names the surface and the patient.'},
    { tag:'v6.11.35', date:'2026-12-26', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The advisory named the patient it warns about',
      notes:'A retained discharge advisory is the most sensitive name on any screen: it does not merely say a person exists, it says a concern is recorded about them. That card asked only whether the reader could list patients, so the finance officer and the president - neither of whom can open a single record - were shown the name and the code of a patient carrying an advisory, while the button to open that record was correctly withheld beside it. The banner above the summary card had the same defect and a worse shape: it was assembled from a search result that had already been scoped, and then printed the name without asking the identity question at all, because the caller never passed the reader. Both now ask the same question as opening a record, and the caller must pass who is asking. Neither the flag nor the safety sentence is suppressed, because a reader who cannot identify a patient may still need to know an advisory exists before they act on that record; what is withheld is the name, and the card says so. This surface was outside the view list the sweep rendered, which is why a sweep of six hundred and eighty-four renders reported zero while this card printed a name - the list now covers the returning-patient surface, and the fixture that proves both branches builds its own state instead of assuming a clean register, because the very act of rendering that view seeds an advisory of its own.'},
    { tag:'v6.11.34', date:'2026-12-25', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Counting and naming are two different entitlements',
      notes:'The render sweep cannot see the assistant. Its answers are generated prose rather than a view, so twenty-five screens could be clean while the assistant answered a finance officer visit plan and highest risk with five patient names each, and the same to the president - two accounts that can open no patient record at all. The gate was patient.list, which is permission to enumerate, and both accounts hold it legitimately for reconciliation. Three places printed a name through that gate and now ask a second question: may this account identify, which is the question opening a record asks. The first attempt at the fix gated the counts as well, and this is the defect the previous releases kept making: the finance officer was told that patient records were not within its authority and lost the thirty-six records behind its own reconciliation figures, which it is plainly entitled to. A count is not an identity, and a name withheld from someone entitled to it teaches them the tool lies - so does a count withheld with the same excuse. Figures are gated on the enumeration grant, names on the identity grant, and the answer states that the households are not named to this account rather than going blank. Both directions are asserted, and reverting either one fails the suite, naming twenty leaked names in one case and the vanished counts in the other.'},
    { tag:'v6.11.33', date:'2026-12-24', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A code in a sentence is still an identifier',
      notes:'The sweep in the previous release matched patient names, and it came back clean on a screen that was printing twenty-five CareLink codes to an account that could open none of those records. The identifier was in prose: a finding reads that a record has no assessment intake date, and the record was named by its code inside the sentence, so a detector looking for names saw nothing. Identity is not only the name. It is the code, the telephone number, the CCC number, the national identifier - each one names a person to anyone holding a list. The sweep now asks the same question of every identifier the register holds, and the three kinds come back clean. Two producers format those sentences and neither is allowed to decide identity for itself any more: both ask one helper, which returns the code for a reader who could open the record and a plain statement for a reader who could not. The finding is still counted, and the count is asserted to be identical across the two accounts, because withholding an identifier may change what is printed and must never change what is found. A duplicate-CCC finding also stops printing the shared number to an account that cannot open either record: the collision is reported, the number is not. Reverting the formatter fails the suite naming twenty-five codes.'},
    { tag:'v6.11.32', date:'2026-12-23', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The detector stopped naming screens',
      notes:'Every leak fixed so far had been found screen by screen, and each fix was correct on its own screen. So the question changed from where else is the name printed to which accounts can open which records, and the estate was rendered wholesale: eighteen views as every role, six hundred and eighty-four renders, each asked one question - are the names on this page exactly the patients this account can open. It found five surfaces in the same account, and the leak was worse than a name. The finance office may enumerate the patient register for reconciliation and may not open a case at all. It was shown the name, the CareLink code, a telephone number, a village, household coordinates, a weight and a height for thirty-six people it could open none of, with seventy-two Open buttons that lead to a refusal. The visits log and the requests page had the same defect, and a clinic appointment panel printed the name while withholding the button beside it. All five now ask one shared predicate rather than answering the question inline, which is how the five came to disagree. The page states that thirty-six rows are listed without identity and why, because a register that lists a county and withholds every name is a reconciliation view rather than a case list and the reader is entitled to know which one they are looking at. Suppression never means blank. The detector asserts both directions and is now a suite, because the sweep found what a screen-by-screen audit had missed for ten releases, and five separate fault injections each fail it naming the surface and the patients.'},
    { tag:'v6.11.31', date:'2026-12-22', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'One account, two financial surfaces, two different answers',
      notes:'Found by turning the previous release equivalence into a sweep: for every account, the names a financial surface shows must be exactly the patients that account can open. The finance officer reconciliation queue printed patient names straight out of the register, while the cost ledger beside it withheld the same seven patients names - one account, two surfaces on the same home screen, disagreeing about what that account is entitled to. A rule enforced on one screen and not on its neighbour is not a rule; it is a habit. The queue now states that the identity is not shown rather than printing it, and an administrator who may open those records still sees the names. Both directions are asserted for three surfaces across six accounts, because both directions have now been wrong at least once each, and reverting the single column fails the suite and names the three patients that reappeared. The predicate lives in one place instead of being answered inline, which is how the two surfaces came to disagree in the first place.'},
    { tag:'v6.11.30', date:'2026-12-21', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A name may not appear where the record would be refused',
      notes:'The identity rule for the cost ledger had been written twice and wrong both times, in opposite directions, and both errors were found by asserting the mirror image of the leak - which no earlier pass had thought to do. First, over-suppression: the predicate asked a cost ledger capability question, and a read-only role is refused every capability outside a small read pattern, so the auditor - which may list patients and can open every record - was shown four thousand ledger lines with no name against any of them, while the country director saw ninety-two. A name withheld from someone entitled to it is a defect of its own: it teaches the reader that the screen is unreliable, and the next time it is right they may not believe it. Second, a real leak introduced by the fix for the first: dropping to patient listing plus visibility let the finance office name patients it cannot open, because the finance office may enumerate the register and may not open a record at all, and visibility alone is true for it. The predicate now asks exactly what opening a record asks, in the same order, so a name cannot appear where the record would be refused. The suite asserts that equivalence for every account holding the ledger: the names shown equal the records it can open, no more and no less. Two of the suite own assertions were wrong and are corrected in place with the reason kept, rather than deleted.'},
    { tag:'v6.11.29', date:'2026-12-20', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Search must not confirm a person it will not show',
      notes:'Search is the surface where a system confirms someone exists without ever showing them. A reader who types a name and gets a hit has learnt that this person is in the register, which is a disclosure even when every field on the result is withheld, and it is the exact kind of answer an outsider is looking for: is she a patient here. The rule is that a search run by a reader may only confirm patients that reader could open, and it is now held by a suite that searches every patient name as every role - thirty-six roles, twenty-one of which successfully confirm patients they hold, none confirming a patient outside their own list. Three corrections were needed before the result meant anything. The probe first read the wrong return shape, treating an object as an array, so every query returned nothing and the estate looked clean because nothing was being measured. The first fault injection then proved nothing: removing the search function own visibility filter changed no result, because the patient list underneath already enforces the same rule - defence in depth working, not a hole, but it means a test of that filter alone tests nothing. Bypassing the gate where the gate actually lives fails the suite twenty-seven times, naming the accounts and the patients. And the clean result needed a control: a zero only means something if searches succeed elsewhere, so the suite requires that most accounts holding patients do get their own hits back, and prints both counts.'},
    { tag:'v6.11.28', date:'2026-12-19', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A document may only name a patient its reader can open',
      notes:'The count sweep asks screens whether they publish a figure to someone who could not have computed it. This asks the companion question of the documents, which are worse: a screen is read once by one person while signed in, whereas a document is forwarded, printed, attached to a funding report and read years later by people who were never in the room. The rule is the same - a document may only name a patient the reader could open, and anything else has taken that person record out of the system and put it in a file. The estate was swept end to end: 396 documents across 36 roles, 33 of them naming patients, none naming a patient its reader cannot open. Because a passing result here cannot be proven by reverting a fix that does not exist, the fault was injected instead - one out-of-scope patient added to the data quality report - and the suite named the accounts and the patients. Both directions are asserted: empty because every report is denied would be a clean result that means the reports are broken for everyone, so the document count is asserted and printed and a count of zero fails. The probe first reported a clean estate and was in fact measuring nothing, because it asked for report types that do not exist and got an empty string from all 36 accounts; two thresholds were also asserted from memory rather than measurement and failed on a correct estate. Both are now facts about the fixture, checked before they are relied on.'},
    { tag:'v6.11.27', date:'2026-12-18', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A count of people is not a sum of money',
      notes:'The rule from the previous release was applied by name - a list of aggregates, each checked - which only ever covers surfaces somebody remembered to list. The new suite does not need the list: it asks every registered surface for every distinct role and reads what comes back, is there a number next to the word patients, and can this reader enumerate patients at all. That is 252 renders across 36 roles, and a screen added next month is covered the moment it renders. It immediately found a leak the named list had missed: the cost console told a stores clerk and a procurement officer that two thousand and ten patients have a recorded cost, while neither can open a single patient record. The expenditure beside that figure is legitimately theirs - a procurement officer is entitled to know what the programme spends - but the number of people behind it is a fact about people, and no arithmetic on the expenditure yields it. The distinction the earlier passes had missed is that these are two different kinds of number on one screen, so they are now treated differently: every money figure stays exactly as it was, while the count of patients, the patient-days, the average per patient and the per-category patient columns are withheld from accounts without patient listing, stated as withheld with the reason rather than left blank, and the cost-per-patient-day figure says it needs a count of patients instead of printing a rate divided by a hidden denominator. Accounts that can list patients see all of it, unchanged. The detector had to be taught to see first: its initial pattern counted an indicator identifier as a figure and reported five leaks that did not exist, so the suite now plants a count and asserts the pattern catches it, plants an identifier and asserts it does not, and counts what it inspected.'},
    { tag:'v6.11.26', date:'2026-12-17', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The rule behind the suppression work, written as a test instead of argued screen by screen',
      notes:'Every suppression decision in this audit was made one surface at a time - is this table floor low enough, does this pivot need a band, does this ledger need a name. Each argument was sound and each was local, which is why nothing stopped the next aggregate from publishing a figure its reader could not have reached. The rule they were all groping for is shorter: an aggregate may only be published to a reader who could compute it themselves. If you can list the patients, a count of them tells you nothing you did not already have, and suppressing it makes the screen contradict its own data; if you cannot list them, any figure you did not have before is a disclosure. A new suite applies that rule to every aggregate surface and every account in the register at once, so a new surface joins the audit by existing rather than by someone remembering to argue about it. It found no new leak - the point is that the rule holds and now something proves it each run. It also pins the two settled cases as executable statements: the analytics pivot is sound because no account receives a grid it could not have built from its own list, measured across every account in the register, and the cost ledger needed a rule of its own because its audience genuinely includes accounts that cannot enumerate. The check caught a flaw in itself on the way: the first version asserted a flag was false, and passed against a reverted build because the pre-fix code has no flag at all. It now searches the rows for the patient real name and real code, and against the old ledger it fails nine times.'},
    { tag:'v6.11.25', date:'2026-12-16', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'The cost ledger stops naming patients to accounts that may not open them',
      notes:'A different defect class from the suppression work, found by following the CSV exports of the reports that had just been gated. The cost ledger is readable by finance, procurement, audit and stores roles, and several of those hold the ledger capability with no patient.list at all - they may not open a single patient record. The ledger gave them a patient name, a patient code, a ministry area and a per-visit amount on every line, and the export wrote all of it to a file that leaves the building: 2,010 identifiable patients, each with their spend, to an account that could not open one of them. The access rules already said a financial record belongs to the patient it belongs to and may not be read outside that patient scope, but the ledger never passed a patient context, so nothing reached the rule. It now lives in one function used by the console, the printable report and the export together. A reader who may open the record keeps the name; a reader who may not gets the cost with the identity removed, stated as such rather than left blank. The expenditure itself is untouched - a procurement officer is entitled to know what the programme spends; only who it was spent on is withheld. The report CSV export also wrote the withheld figures as empty cells, which a spreadsheet sums as zero, so it now writes the band and marks the column in its header. The analytics pivot was examined and deliberately left alone: every role that can reach it can already enumerate the records it counts. 25 checks in v6133, proven load-bearing.'},
    { tag:'v6.11.24', date:'2026-12-15', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Report tables that cannot be read back a person at a time',
      notes:'Four printed report surfaces were leaking small counts, and the fixes to two of them created two more leaks in the same arithmetic. The executive report printed a county office figure of 1 beside partner-facing labels with no suppression wording anywhere in the document. The Monday planning page printed a ministry area holding one patient as 1 beside neighbours holding hundreds, and the patient-figures planning report printed the same row shape. Each now goes through the shared small-number gate and prints the band Fewer than 5 with the reason, and says that a withheld cell is not zero. Fixing those exposed the arithmetic that suppression alone does not stop: the area rows add up to the programme totals printed directly above them, so a withheld row could be recovered by subtracting the visible ones - 1574 in scope minus 1573 visible rows is the one person the rule had just hidden. The programme figures, the separate category totals at the top of the same table, and the patient-figures caseload count now withhold together and say why, because withholding one side of a partition and publishing the other is the same disclosure in a different column. A withheld total was briefly being added into its category as zero and charted as a zero-height bar - a hidden 1 printed as a visible 0 - so withheld figures now leave the sum and the chart entirely rather than contributing nothing. The master-workbook analysis, which reproduces the worksheet\'s rows 152-160 live, printed a one-patient ministry area as 1 in eleven columns and then summed that row as zero into a totals row the hidden figure could be subtracted from; the block now bands the row, withholds every derived share, and withholds the column totals, because a total over a withheld cell publishes that cell back. The slum/village split - which partitions the register - is withheld on both sides together, and is labelled as withheld by partition rather than as a band, since a figure that may be thousands must not be described as small. A bug in the first version of that fix dropped the withheld area from the list entirely, which hid the very case it was meant to flag. A director holds ministry authority, so the weekly report prints the recorded-decision count and the blank count exactly - and those two add up to the in-programme figure above them; that figure is now withheld for the authorised reader, who keeps both halves and loses only the total they are halves of. The earlier suite that asserted the old behaviour is superseded in place rather than deleted. The expenditure report, which carries a patients-served column of its own, is gated the same way - money is left alone, because money is not a count of people. Rebuilding also exposed a load-order dependency the bundle had been getting away with: reports.js now calls the donor gate, and the partial-bundle harness did not load it. The gate module is moved ahead of the reports module in all three manifests so the dependency is declared rather than incidental. 79 checks in v6132, proven load-bearing by reverting the fixes and watching 21 of them fail. The suite pins both directions, because suppressing too much is also a failure: an earlier version of the workbook fix nulled a whole row when a single cell was withheld, and an older suite caught it.'},
    { tag:'v6.11.23', date:'2026-12-14', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A floor that cannot be lowered, and a total that cannot be subtracted from',
      notes:'Three defects, each found by probing the running code rather than by reading a document. First, the public statistics page read its suppression floor out of a stored setting and trusted it: a stored value of 0, -1 or the string 0 disabled suppression entirely, and a released figure published a count of three people. The floor is now a minimum - a stored value may raise it but never lower it, an unusable value falls back to five, and the response states which value it refused and what it ran at. Second, the internal public-health review published the number of patients in scope beside its condition categories, so two correctly suppressed category counts could be subtracted from it to recover how many patients carry none of them; the total is now withheld when two or more categories carry a number, and the page says so instead of only warning that suppression is imperfect. Third, the same rule was missing from the printable condition summary, which returned the scoped total beside sixteen numeric rows. A sign-out whose audit row failed to write was also silent: the failure is now recorded as session.expiry_audit_failure rather than swallowed. 34 checks in v6130 and v6131, each proven load-bearing by reverting the fix and watching them fail.'},
    { tag:'v6.11.22', date:'2026-12-14', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'One system, one deployment, and the open work inside it',
      notes:'There is one system and one deployment, so the platform is configured to stop producing parallel ones. Every branch is now denied a preview deployment, which removes the per-branch live links that made the same application appear in several places at once; production still deploys from main, so the one link survives. The local .preview folder is gone - it held seven standalone HTML renderings of the application, including a stale v6.11.4 snapshot, and a second rendering of a system that must remain one is exactly what should not exist beside it. Outstanding work is now captured inside the system rather than in a document next to it: the development console gains an Open Work tab listing the four questions still held on a decision (Q1 donor disclosure rule, Q3 programme default cycle, Q4 regimen lengths, Q5 medicine list), the three items built only as far as the installation allows (W14 index by reference, W19 paused by policy, W18 not built), and the three standing ceilings from the platform register, each in the register own words - including that the sync foundations must not be relied on for durable or confidential clinical work. Every entry states who can close it, and none is waiting on a test. The same console now also carries the prompt record - the instructions this system was built from, each marked as either the user own words or an index of a longer message, together with what actually happened to it, including the request that was withdrawn as a duplicate and the ones still open. The preview deployments that already existed were then deleted live - eight of them, which config alone would not have removed, since disabling new previews does not silence links already answering. 39 checks.'},
    { tag:'v6.11.21', date:'2026-12-11', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'The weekly planning report stopped publishing a restricted figure one subtraction away. A reader without ministry authority was shown "Restricted" against the recorded-decision count, and then the exact blank count directly below it, beside the exact programme total: blank subtracted from the programme was the restricted count, to the person. The panel called the blank count the figure an audit could act on, which was true of the arithmetic and false of the restriction. A reader without the capability now gets a band - none, fewer than five, five to nine, ten or more - and neither side of the split; the band is deliberately not invertible. A reader who holds the capability still receives both exact counts, which the suite asserts, so the fix cannot have been made by suppressing the field for everyone. The earlier test that required a field role to receive the blank count is superseded, not deleted: it now requires the band.'},
    { tag:'v6.11.19', date:'2026-12-10', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'The donor summary no longer contradicts itself. It used to withhold the programme total because one care state was too small to publish, and then publish the ministry-area breakdown directly beneath it, whose figures add up to that same total: subtract the care states on the page and the withheld one came back. It said no hidden figure could be recovered by subtraction while supplying the arithmetic to do it. Both the screen and the printable report now withhold that breakdown, and say which total it would have reproduced, whenever publishing it would give the hidden figure back.'},
    { tag:'v6.11.18', date:'2026-12-10', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'Printing a form is now a read, and is authorised like one. The print action used to look a form up by its identifier and print whatever it found, so a link or a stale tab was enough to print another patient\'s record; authority now lives in one function that both the record page and the print action call. The assessment evidence bundle can finally print the signed form it says is present, under the reader\'s own authority, and says plainly when the record is still a draft. Public statistics no longer leak a small group by subtraction: when a released breakdown of the same people would let a withheld figure be recovered from a released total, the smaller headline figure is withheld instead and the page says why.'},
    { tag:'v6.11.17', date:'2026-12-10', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'The donor summary no longer says more than it does. Every donor-facing figure now passes one gate: a figure resting on fewer than five people is withheld with a reason, a breakdown containing one is withheld in full because the visible cells plus the total would hand back the hidden one, and the programme total is published only when the three care states account for the whole register. The report used to publish raw counts while its own text said no patient was identifiable; a reader scoped to one ministry area received a single small cell describing a small community. The classification now states what the gate did instead of claiming approval it had not been given.'},
            { tag:'v6.11.16', date:'2026-12-11', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'A mark is a mark, and an index is not a vault',
      notes:'W15 signature gate: an assessment carries a signature record in three states - signed, draft, unsignable. An unsigned assessment is a draft and is not deliberated, and the refusal says so rather than returning false. The gate records how the mark was made - stylus, touch, or a typed name - and copies the ink record method verbatim. A typed name is stored as evidence that a paper form was signed; it is not itself a signature, and the panel says so. Nothing is compared with a reference, no handwriting analysis runs, and no confidence score exists; verification stays a separate named act. A signature presented against another patient record is refused, and nothing is recorded. Re-signing adds a row naming the mark it replaces; no signature is ever overwritten. W14 assessment evidence bundle: six sections indexed by reference, each present, absent or unreadable with a reason when empty. The installation has a key-value store and Redis and no object store and no scanning service, so the bundle is an index and says on every render that it is not a backup, does not hold copies, and cannot restore. The index hash detects change in the listing; it does not prove a file exists. 74 checks.'},
            { tag:'v6.11.15', date:'2026-12-10', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'How far along, and how that is known',
      notes:'W8 progress bars: TB treatment against the regimen the prescriber recorded, and the programme cycle against the care plan own planned length. No protocol length is encoded, because official regimen lengths have not been stated. A missing date means no bar and a stated reason, never an assumed regimen; overdue is a day count, not a rounded 100%; interrupted treatment reads as interrupted. A coverage panel counts how much of the cohort the bars actually describe. W9 home-visit materials: the issued set is derived from the printed visit form and the standard cost table, each entry stating its source; an issue hangs off a real visit, is attributed, additive, and flags nothing without evidence. 84 checks.'},
{ tag:'v6.11.14', date:'2026-12-09', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      title:'Where the work waits, an honest forecast, and a blind copy that stays blind',
      notes:'W6 performance index: timeliness, completion and capture, each with its definition, denominator and record count. It holds no per-person field and no combined score, and the suite checks that mechanically. W17 budget projection: burn rate and month end from recorded spend, refusing to project under three elapsed days or with no registered amount. W16 inbox: To, CC and BCC stored apart, so a CC cannot read what a BCC was sent; attachments by reference, read through the document store. 98 checks.'},
{ tag:'v6.11.13', date:'2026-12-09', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      notes:'Completeness is checked per condition, attributed to the record that should hold the value and never scored against a person; caregivers can write attributed notes on the area register; the clinical review queue is ordered by submission with only the oldest actionable.'},
    { tag:'v6.11.12', date:'2026-12-09', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      notes:'Hospital attendance is reported only from records that prove a visit; a clinic date (TCA) is recorded once and read by every desk; caregiver reminders are built from those dates and never invented.'},
    { tag:'v6.11.11', date:'2026-12-09', channel:'Development', schema:6, author:'CareLink OS Core Engineering',
      notes:'Work is autosaved to an account-bound device draft while you type; a paused sign-in states whose work is held and how much; a master import writes patients in enrollment order per ministry area.'},
    { tag:'v6.11.10', date:'2026-12-09', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'A save that is still being sent can no longer be claimed twice. Every push carries the identity of the workspace it started from, so an answer that arrives after the account, session, token, role, geography or scope changed is kept as a warning instead of being written into someone else\'s session. A read that is refused part-way now leaves the register exactly as it was, a heartbeat cannot carry an old token into a new session, and a screen that was left mid-action can be signed out of honestly once its work is saved. An account activated across the whole foundation now receives the clinical records it was granted, instead of an empty area list that denied every one of them.'},
    { tag:'v6.11.9', date:'2026-12-11', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'Held work is no longer a dead end. Work the shared source says it never received is sent again under the identifier it was first written with, so a save finishes without a duplicate row; a session that ended mid-save is finished by signing in, not by an administrator; a browser that refuses lasting storage still keeps the work for its own tab, across a reload; and the sync panel offers "Send held work again" wherever a held copy exists.'},
    { tag:'v6.11.8', date:'2026-12-10', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'A session ends saved, or it does not end. Signing out - by button, by inactivity, or by switching account - saves first and tells you the result; a save whose answer was lost is confirmed by server receipt instead of being left as an unexplained warning; a box left by an earlier session clears itself within twenty seconds; and the chip now finally says "Online - all saved" when that is true, including "Saved - this page only" where the browser keeps no copy.'},
    { tag:'v6.11.7', date:'2026-12-09', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'A browser that will not keep a copy is no longer confused with a browser holding an unreadable box. In an in-app preview, a private window or a locked-down webview, saving, the sync chip and sign-in now say what is true - the shared source is the only record - instead of pausing everything until an administrator appears. Signing in also finishes a save the person came back for, and a sign-in no longer retires unsaved page work.'},
    { tag:'v6.11.6', date:'2026-12-08', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'Sign-in is never a dead end: work left in the page by one account no longer locks the machine for everybody else. The paused screen offers a recorded handover that names the earlier account, keeps what it can under that account, counts and audits what it must discard, and starts the next person from the shared record.'},
    { tag:'v6.11.5', date:'2026-11-30', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'Dates name the day they mean: a Kenyan civil date is no longer shifted by the device clock or by parsing a bare date as UTC, and a form filled after midnight no longer stores yesterday. A replayed delete says nothing was lost, long tables repeat their headings on every printed page, and the public header reflows at 400% zoom.'},
    { tag:'v6.11.4', date:'2026-11-28', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'The identity block is three bands, so a role name is never cut to "Ministry Area ..."; wide tables, registers and reports say when they slide and show how much is off-screen.'},
    { tag:'v6.11.3', date:'2026-11-27', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'Text on a tinted panel gets its own solved ink; Foundation White keeps its default with a coloured corner tab and a scrolling banner; the fifteen institutional themes carry their own palettes.'},
    { tag:'v6.11.2', date:'2026-11-27', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      notes:'Selected tabs take their fill and the ink on that fill from one solved pair; the audit resolves the real cascade over 18,720 theme x scheme x signature pages.'},
    { tag:'v6.11.0', date:'2026-11-27', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Adds the Monday Procurement Protocol — the 180-patient weekly envelope, the alternate Bag 1 / Bag 2 issue, and an item-level foodbag budget the Procurement Office buys against — fixes a colour clash that made the current role chip unreadable on a dark console, and makes sign-in latency attributable instead of guessed at.',
      changes:['Monday Procurement Protocol (new workspace): every Monday the Active Programme Register is counted after discharges, deaths and completions, taken off the 180-patient weekly envelope, and the remainder is that week\'s new-intake target; household and headcount are shown side by side because a couple household takes one Bag 2 rather than two Bag 1s',
        'Alternate bag issue: Bag 1 and Bag 2 are bought and issued every week but each patient alternates, so no patient receives the same bag twice running; a patient in a hospital ward takes the bedside pack (milk and oranges) instead of a dry household bag',
        'Item-level foodbag budget: per-bag item quantities multiplied by bags to issue, priced per unit, with both household baskets bought each week; a line reads "working" until Procurement keys the verified quotation price, and the sheet says which figures are which',
        'Monday weeks can be closed and frozen, so a later price change cannot rewrite what was ordered; reopening is explicit and audited',
        'Colour fix: a filled surface now takes both its fill and its ink from one solved pair (--console-cN-fill / --console-cN-ink), so the current role chip, the selected navigation tile, the "all" sheet chip, the quick button and the workspace mode segment can no longer end up with dark text on a dark highlight; three Admin Ops index badges were moved above 4.5:1 as well',
        'Sign-in latency is now attributed: the server counts KV round-trips per request and reports stage timings for /api/auth/login when asked (?timing=1), so a slow sign-in can be measured rather than guessed at',
        'A device that already holds the current document at the host revision no longer re-downloads the whole workspace on sign-in; the owner check makes sure another account\'s document is never reused',
        'Admission no longer reconstructs an entire sharded workspace merely to read the device register',
        'Phone layout: inner pages were drawing two role-tab rows (the banner\'s and the context strip\'s); the strip now owns the only tab row, and the Layout chip can no longer clip its own label',
        'Tablet tier verified as its own layout rather than a stretched phone: one-column introduction, 2x2 metrics, 44px targets and no double-tap zoom between 760px and 1000px',
        'Measured on the wire at the contractual 4,000-patient register: the sign-in response is 1.1 KB, the workspace it then needs is 0.04 MB compressed (90.8% smaller than the plain snapshot), and an already-current device downloads 0.1 KB instead of the register'] },
    { tag:'v6.10.0', date:'2026-11-22', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Restored the console banner to its pre-6.9 height and finished the colour system it sits in: the role-tab strip is navigation below the banner again instead of content inside it, every accent is drawn from the console\'s own signature rather than a second fixed palette, and page changes, sheets and switches now animate.',
      changes:['The coloured introduction card ends after the greeting, the actions and the quick metrics; the role tabs and the Layout control are a tab bar directly below it, so the gradient stops at the line under the copy exactly as it did before the strip was folded in',
        'Desktop card padding is stated once (the base .ws67-hero 18px 22px 14px) with a 10px gap to the strip: a later breathing-room block had been re-imposing 26px 28px 22px over the compact value, which is what actually grew the banner; phone and short-screen variants follow the same rule, and no stylesheet is allowed to paint the strip back into the band',
        'Colour coherence: the light-mode block that pinned its own hex tints onto the metric cards and role chips, the fixed five-colour Foundation feature palette, the mauve page sheet, the blue-to-mauve sheet header and the three fixed navigation-tile fills now all derive from the console signature (--console-c1..c6 and --console-hero-1..3)',
        'Status, alert, warning and critical colours keep their semantic palettes; only navigation and identity colour is derived',
        'Role chips below the banner carry their own signature hue with a filled current chip, and the header pills, Layout summary and active shortcut follow the signature too',
        'Motion: page changes use the browser View Transition where available with a short CSS fade-and-lift fallback; sheets fade and scale in and play a closing frame before removal, with removal guaranteed by a timer; switches, segmented controls and tabs animate colour and transform only',
        'All motion is removed for prefers-reduced-motion, for the Interface animation switch and under @media print, and no rule animates width, height, margin, padding or font size',
        'New suite v6100-banner-height-motion-and-scheme-coherence (25 checks) pins the card boundary, the strip placement, the signature-derived palette and every motion guard'],
      highlights:['B3'] },
    { tag:'v6.9.9', date:'2026-11-26', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Corrected the public statistics endpoint on the deployed architecture: a commissioned installation that keeps the register as a verified reference master was reporting every programme total as zero.',
      changes:['GET api/public/statistics no longer assumes the patient rows are in the process answering the request; a commissioned host holds the register as a verified reference master in KV, so reading the rows alone reported 0 patients discharged and 0 active caseload on a live installation',
        'The endpoint now states which source answered (register rows or register metadata) and returns the register size it can see',
        'Programme totals the register cannot support for a request are withheld with an explanation, never reported as a number, so a public page can no longer say "0 patients discharged" while the programme is running',
        'Organisational structure (2 county offices, 10 ministry areas, 16 departments) is described once the installation is commissioned, and left at zero before that, because reporting the product defaults as the Foundation organisation would be an invented figure',
        'departmentsOperating is now read from the generated official structure rather than from a database collection that does not hold departments',
        'New checks in public-statistics-governance (29 total) cover the commissioned-with-no-rows shape as well as the rows-in-hand shape'],
      highlights:['B5'] },
    { tag:'v6.9.8', date:'2026-11-22', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Closed the six unbuilt requirements from the verbatim prompt audit: governed public statistics, scoped announcements, stylus handwriting capture, offline sign-in, the PDCA pattern review and the Bible reference registry.',
      changes:['Public portal statistics now come from the central database through a governance gate (GET api/public/statistics): every figure carries its basis, reviewer and disclosure state, counts below five are suppressed, and the portal can print only figures a named reviewer has released',
        'Announcements can be addressed to everyone, a county, a department, an area, a role or named people, with read and acknowledgement receipts; an audience a role cannot reach is refused rather than silently widened',
        'Handwriting capture records pressure-aware strokes from a stylus, finger or mouse, and is always labelled a captured stroke, never a verified signature; typed names are captioned as typed',
        'Offline sign-in is opt-in per account, created only after a successful online sign-in, stored as a PBKDF2-SHA256 record with its own salt and 210,000 iterations, and expires after the configured number of days without an online sign-in; an offline session never claims work is saved centrally',
        'The PDCA review engine learns the fill pattern of the closed cycles in the register and reads a new cycle against it, naming the field, the reason and the basis; it is advisory only and never approves',
        'A Bible reference registry reads references as people write them, offers seven translations with their permission state recorded, and shows the reference rather than copying text the licence does not allow',
        'New suites: public-statistics-governance (20), scoped-announcements (37), stylus-handwriting (38), offline-signin (30), pdca-review-engine (26), scripture-registry (36), devotion-fairness (12) and workspace-tab-reveal (14)'],
      highlights:['B5','D21','D19','C1','D17','A6','A5','B4'] },
    { tag:'v6.9.7', date:'2026-11-26', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Reconciled the verbatim Foundation prompt set against the code, corrected the report period labelling across every document family and added the issuing department to every report.',
      changes:['Every report family now states the period it actually covers: weekly reports by 52-week number and Monday-Friday span, monthly reports by month, leadership summaries by quarter',
        'No printed document still carries the rolling "7 days to" window',
        'Every report names the department that issued it, read from the org chart',
        'New tests/report-period-labels.js (26 checks) pins the mapping, the 52-week clamp and the Mon/Fri bounds',
        'docs/audit/PROMPT-SOURCE-OF-TRUTH.md records the verbatim prompt set; docs/audit/PROMPT-AUDIT-001.md records per-line verdicts and evidence against ~68 requirements'] },
    { tag:'v6.9.7', date:'2026-11-22', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Hardened the installed application (install button, offline and new-version notices, a bounded navigation fallback), measured every department palette against the contrast rule it is drawn with, and added the weekly planning page and the report gaps the usage trial report names.',
      changes:['Install button is now actually attached on every host; an offline strip, a new-version reload notice and an "Offline on this device" status chip were added',
        'Held work is replayed the moment the network returns, not at the next poll',
        'Every department palette reviewed: banner contrast corrected stop by stop and badge tints corrected, with the department identity preserved',
        'Weekly Planning Indicators report: 16 named figures, bags by code, villages versus slums, and a not-recorded count that is never counted as a decision',
        'Reports now carry the period they actually cover (ISO week, month, quarter, registry month) and one list drives both the report centre and the archive',
        'New capability patient.ministry.view gates the recorded-decision count',
        'Demonstration support issues now use the register\u2019s own seven items and are dated along the programme'] },
    { tag:'v6.9.5', date:'2026-11-22', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Rebuilt the demonstration register to the Foundation specification (4,000 patients, ages 5–75, 40% in the day 60–80 window, 50/50 Kisumu–Homa Bay, three-weekly weights) and added team audio and video calling.',
      changes:['Fixed 4,000-patient board register with an exact 40% day 60–80 window and an even county split','Every patient carries at least 12 recorded contacts on a 21-day home-visit rhythm and three or more weights','Reference master, API validation and operator screens now state one register size instead of a scattered number','Team Chat audio and video calling with invitation, ringing, answer, decline and audited call records'] },
    { tag:'v6.9.4', date:'2026-11-22', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Refined role workspace banners and navigation, balanced the public front door, and updated the fresh-install roster with the supplied county and department instructions.' },
    { tag:'v6.9.3', date:'2026-11-22', channel:'Production', schema:6, author:'CareLink OS Core Engineering',
      summary:'Refined the LOMAMO black, white, grey and red front door and sign-in; clarified commissioning status and secure account recovery.',
      changes:['Logo-inspired neutral front door with restrained red accents','Clear distinction between fresh setup and an already commissioned installation','Updated application, API and build version identifiers'] },
    { tag:'v6.9.2', date:'2026-10-29', channel:'Production Stable', schema:63, author:'CareLink OS Core Engineering',
      summary:'Restored the Heritage Sapphire blue sign-in identity with deep sapphire brand panel, subtle radial depth, and blue-white access console while preserving readable white sign-in forms.',
      changes:['Deep sapphire gradient and radial depth on desktop sign-in brand panel','Blue-white sign-in canvas, refined card shadows and mobile sign-in treatment','Preserved accessible white sign-in form controls and Foundation White role consoles'] },
    { tag:'v6.9.1', date:'2026-10-29', channel:'Production Stable', schema:63, author:'CareLink OS Core Engineering',
      summary:'Write-once non-expiring KV shard architecture + automatic Shard 2 self-healing recovery, Heritage Sapphire blue front-door landing page & layered topology graphic restored, and Quiet Precision white workspace consoles.',
      changes:['Write-once immutable KV shard keys + automatic degraded shard self-healing','Lightweight manifest-head login/logout commits (zero shard rewrites)','Restored Heritage Sapphire blue front/landing page & layered radial-beam topology graphic','Preserved Quiet Precision Foundation White signed-in workspace consoles'] },
    { tag:'v6.9.0', date:'2026-10-29', channel:'Production Stable', schema:63, author:'CareLink OS Core Engineering',
      summary:'Quiet Precision Architectural White Redesign: Monochrome + Single Sapphire Palette, Clean Light Landing Architecture Diagram, Zero Colored Stripes/Rainbow KPIs, Single-Tier Console Header, Automatic uiEpoch=690 Legacy Cache Reset, and Streamlined 29-Role Consoles.' },
    { tag:'v6.8.0', date:'2026-10-29', channel:'Production', schema:63, author:'CareLink OS Core Engineering',
      summary:'Global Luminous Pearl-White Default Theme (Landing, Sign-In, Glass Command Topbar, White Chrome & Specular Top-Bar KPIs), 100% Elimination of Hardcoded White-Fill Visibility Bugs Across All 30 Themes, Decongested Shell & Compact 2x2 Sidebar Dock, and 29 Bespoke Departmental & Geographic-Scope Console Workbenches.' },
    { tag:'v6.7.0', date:'2026-10-27', channel:'Production', schema:63, author:'CareLink OS Core Engineering',
      summary:'Strategic Plan (2027–2031) Live Alignment (7× Caseload Scale-Up to 3,703 Active, Sub-County Sequence & Alumni Network), 9-Part Confidentiality & Ethical Storytelling Policy (22-Point Pre-Pub Gate & 5-Layer Consent) + Kenya DPA (2019) HIV/Health Safeguards, Decongested 6-Archetype Departmental Consoles, 100% Zero White-Out Text/Tabs, 5-Tier Banner Typography & Seamless Online-Safe Account Switching.' },
    { tag:'v6.6.8', date:'2026-10-25', channel:'Production', schema:63, author:'CareLink OS Core Engineering',
      summary:'Restored Heritage Sapphire Royal Blue Landing Page, bumped APP.version v6.6.8, Upstash root POST + Native Redis RESP2 TCP/TLS Failover, Exact Host/Body 403 Diagnostics, 30 Workspace Themes (Foundation White console default) & Strict 29-Role Scoped Left Navigation.' },
    { tag:'v6.6.0', date:'2026-10-24', channel:'Production', schema:63, author:'CareLink OS Core Engineering',
      summary:'Official CareLink C-DIMS PDCA 120-Day & Discharge Engine, AI Monday Meeting Processor & Secretary Desk, Baseline-Anchored Charts, Dominant Dept Banners, Installable Font/Theme Packs, Tablet Foundation Default & System Admin Version Control.' },
    { tag:'v6.5.0', date:'2026-10-23', channel:'Production', schema:63, author:'CareLink OS Core Engineering',
      summary:'Global System Activation & WhatsApp Credential Sheet, Urgent County Sign-In Routing, CareLink AI Workflow Engine, Executive Sitting Console, C-DIMS Coins & Expenditure-vs-Budget Boards.' },
    { tag:'v6.4.0', date:'2026-10-22', channel:'Production', schema:63, author:'CareLink OS Core Engineering',
      summary:'County Admin Daily PAYG, Weekly Suppliers, 9th Statutory Deductions, Operational Expenses, Kisumu HQ Kenya Reports, Dedicated Dev Console & Audited Silent Override.' },
    { tag:'v6.3.0', date:'2026-10-21', channel:'Production', schema:63, author:'CareLink OS Core Engineering',
      summary:`${DEMO_REGISTER.patients.toLocaleString('en-GB')} Complete Beneficiary Longitudinal Records (12+ visits), Child Growth Curves, MCM SOAP Console, Hard-Copy Intake Scans, Monday Meeting & 4-Tier Procurement.` },
    { tag:'v6.0.0', date:'2026-10-15', channel:'Foundation Baseline', schema:60, author:'LOMAMO Foundation ICT',
      summary:'Unified CareLink C-DIMS Operating System across 10 Ministry Areas, Kisumu & Homa Bay County Offices, and PBKDF2-SHA256 Zero-Knowledge Vault.' }
  ],

  ensureStore(){
    if(!DB.db) return;
    DB.db.versionControl = DB.db.versionControl || { snapshots: [] };
    if(!Array.isArray(DB.db.versionControl.snapshots)) DB.db.versionControl.snapshots = [];
    if(!DB.db.versionControl.snapshots.length){
      DB.db.versionControl.snapshots.push({
        id: 'vcs-init-660',
        tag: `v${APP.version}-baseline`,
        category: 'System Release Baseline',
        message: `Initial CareLink v${APP.version} verified configuration & RBAC baseline checkpoint.`,
        author: 'Chief System Administrator',
        createdAt: todayISO(),
        checksum: this.computeChecksum(),
        counts: this.captureCounts(),
        configSnapshot: this.captureConfig()
      });
    }
  },

  captureConfig(){
    const s = (DB.db && DB.db.settings) || {};
    return JSON.parse(JSON.stringify({
      consoleTheme: s.consoleTheme || 'foundation',
      consoleThemeExplicit: Boolean(s.consoleThemeExplicit),
      density: s.density || 'comfortable',
      accentMode: s.accentMode || 'department',
      programme: s.programme || { defaultDays: 90, maxDays: 120, reviewCadence: 30 },
      security: s.security || { loginAttempts: 6, passwordMinLength: 12, sessionLock: true },
      installedVisualPacks: s.installedVisualPacks || [],
      customRoles: (DB.db && DB.db.customRoles) || []
    }));
  },

  captureCounts(){
    const db = DB.db || {};
    return {
      users: (db.users||[]).length,
      patients: (db.patients||[]).length,
      visits: (db.visits||[]).length,
      customRoles: (db.customRoles||[]).length,
      visualPacks: (db.settings && db.settings.installedVisualPacks || []).length,
      auditEntries: (db.audit||[]).length
    };
  },

  computeChecksum(){
    const raw = JSON.stringify(this.captureConfig());
    let h = 2166136261;
    for(let i=0;i<raw.length;i++){
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'sha-' + (h >>> 0).toString(16).padStart(8,'0');
  },

  commitSnapshot({ tag, category, message }, actor){
    this.ensureStore();
    const cleanTag = String(tag || `v${APP.version}-cp${DB.db.versionControl.snapshots.length+1}`).trim();
    const snap = {
      id: uid('vcs'),
      tag: cleanTag,
      category: category || 'Configuration Checkpoint',
      message: String(message || 'System Administrator configuration checkpoint').trim(),
      author: (actor && actor.name ? actor.name.replace(/^Demo - /,'') : 'Chief System Administrator'),
      createdAt: new Date().toISOString(),
      checksum: this.computeChecksum(),
      counts: this.captureCounts(),
      configSnapshot: this.captureConfig()
    };
    DB.db.versionControl.snapshots.unshift(snap);
    AUDIT.append({
      actor: (actor && actor.id) || 'system',
      action: 'system.vcs.checkpoint_created',
      entity: 'version_control',
      entityId: snap.tag,
      detail: `[${snap.category}] ${snap.message} (checksum ${snap.checksum})`
    });
    DB.save();
    return snap;
  },

  diffAgainstLive(snapId){
    this.ensureStore();
    const snap = DB.db.versionControl.snapshots.find(s=>s.id===snapId);
    if(!snap) return [];
    const live = this.captureConfig();
    const old = snap.configSnapshot || {};
    const keys = ['consoleTheme','density','accentMode','programme','security','customRoles','installedVisualPacks'];
    return keys.map(k=>{
      const a = JSON.stringify(old[k]);
      const b = JSON.stringify(live[k]);
      return { key:k, changed: a !== b, snapshotVal: a, liveVal: b };
    });
  },

  rollbackConfig(snapId, actor){
    this.ensureStore();
    const snap = DB.db.versionControl.snapshots.find(s=>s.id===snapId);
    if(!snap || !snap.configSnapshot) return { ok:false, msg:'Checkpoint snapshot not found.' };
    const cfg = JSON.parse(JSON.stringify(snap.configSnapshot));
    DB.db.settings = DB.db.settings || {};
    DB.db.settings.consoleTheme = cfg.consoleTheme || 'foundation';
    DB.db.settings.consoleThemeExplicit = Boolean(cfg.consoleThemeExplicit);
    DB.db.settings.density = cfg.density || 'comfortable';
    DB.db.settings.accentMode = cfg.accentMode || 'department';
    if(cfg.programme) DB.db.settings.programme = cfg.programme;
    if(cfg.security) DB.db.settings.security = cfg.security;
    DB.db.settings.installedVisualPacks = cfg.installedVisualPacks || [];
    DB.db.customRoles = cfg.customRoles || [];
    AUDIT.append({
      actor: (actor && actor.id) || 'system',
      action: 'system.vcs.rollback_executed',
      entity: 'version_control',
      entityId: snap.tag,
      detail: `Restored configuration & role state from checkpoint ${snap.tag} (${snap.checksum}). Patient clinical data preserved untouched.`
    });
    DB.save();
    if(typeof applyTheme === 'function') applyTheme();
    return { ok:true, snap };
  }
};

/* ---------------- 3. Dedicated Development Console ---------------- */
const DEV_CONSOLE_STATE = {
  tab: 'telemetry',
  cloudStatus: null,
  probing: false,
  searchUser: '',
  overrideReason: 'Routine workspace & role-navigation audit verification'
};

const DEV_CONSOLE = {
  canAccess(user) {
    const real = SILENT_OVERRIDE.realActor() || user;
    return Boolean(real && RBAC.has(real, 'dev.console'));
  },

  async probeCloud() {
    DEV_CONSOLE_STATE.probing = true;
    render();
    const out = { checkedAt: todayISO(), bootstrapOk: false, storageMode: 'browser-indexeddb', rev: DB.db?.meta?.rev || 1, aiOk: false, aiProvider: 'offline-fallback', aiModel: '-' };
    try {
      const r = await fetch('api/bootstrap', { cache: 'no-store' });
      if (r.ok) {
        const j = await r.json();
        out.bootstrapOk = true;
        out.storageMode = j.storageMode || (j.onlineDatabase ? 'online-site-db' : 'lan-sqlite-wal');
        out.rev = j.rev ?? out.rev;
        out.accounts = j.accounts ?? (DB.db.users || []).length;
        out.setup = Boolean(j.setup);
      }
    } catch (_e) {}
    try {
      const a = await AI.probe();
      out.aiOk = Boolean(a.ok);
      out.aiProvider = a.provider || (a.ok ? 'online-cloud' : 'deterministic-summary');
      out.aiModel = a.pick || (a.models && a.models[0]) || '-';
    } catch (_e) {}
    DEV_CONSOLE_STATE.cloudStatus = out;
    DEV_CONSOLE_STATE.probing = false;
    render();
  },

  render(user, params = {}) {
    if (!this.canAccess(user)) return deniedPanel('dev.console');
    applyRouteState(DEV_CONSOLE_STATE,params);
    const tab = DEV_CONSOLE_STATE.tab;
    const real = SILENT_OVERRIDE.realActor() || user;
    const isChief = real.roleId === 'chief';
    const cs = DEV_CONSOLE_STATE.cloudStatus;
    const users = DB.db.users || [];
    const personalised = users.filter(u => !u.mustChangePassword && !u.demo).length;
    const awaitingFirstLogin = users.filter(u => u.mustChangePassword).length;
    const pendingPackCount = PROD_SETUP.pendingPackTargets(real).length;
    const namedRosterCount = typeof OFFICIAL_ROSTER !== 'undefined' ? OFFICIAL_ROSTER.filter(r=>!r.unconfirmed && r.roleId!=='chief').length : 0;
    const overrideLogs = AUDIT.verify().unavailable?[]:(DB.db.audit || []).filter(a => String(a.action || '').startsWith('system.silent_override')).slice(-30).reverse();

    VERSION_CONTROL.ensureStore();
    const vcsSnaps = DB.db.versionControl.snapshots || [];
    const liveChecksum = VERSION_CONTROL.computeChecksum();

    const tabs = [
      ['vcs', `Version Control (${vcsSnaps.length})`],
      ['openwork', `Open Work (${OPEN_WORK.count()})`],
      ['prompts', `Prompt Record (${PROMPT_RECORD.length})`],
      ['telemetry', 'Online Site Database & Shared AI'],
      ['provisioning', 'First-Run Setup & SMS Credential Pack'],
      ...(isChief ? [['override', 'Chief Admin Silent Override']] : []),
      ['diagnostics', 'RBAC Matrix, Schema & Layout Diagnostics']
    ];

    const devUtil = (typeof utilMenu === 'function') ? utilMenu('Admin Utilities', [
      { label:'Commit Version Checkpoint', icon:'save', act:'dev-vcs-commit-modal' },
      { label:'Export Release & VCS Ledger (.json)', icon:'download', act:'dev-vcs-export' },
      { divider:true },
      { label:'Probe Online DB & AI', icon:'refresh', act:'dev-probe-cloud' },
      ...(isChief ? [{ label:'Launch First-Run Setup Wizard', icon:'sparkles', act:'goto-onboard' }] : [])
    ], { icon:'settings' }) : '';

    const head = pageHead(
      'CareLink Development Console · Version Control & Cloud Governance',
      `CareLink C-DIMS v${APP.version} (Build ${window.BUILD_STAMP || APP.build}) · System Administrator Version Control, Unified Online Site Database, Shared Intelligence & Audited Silent Override.`,
      `<div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn btn-sm btn-primary" data-act="dev-vcs-commit-modal">${ic('save', 14)} Commit Checkpoint</button>
        <button class="btn btn-sm btn-ghost" data-act="dev-probe-cloud">${ic('refresh', 14)} ${DEV_CONSOLE_STATE.probing ? 'Probing...' : 'Probe Cloud'}</button>
        ${devUtil}
      </div>`
    );

    const kpis = `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Active System Release', `v${APP.version}`, `Schema v${APP.schema} · Checksum ${liveChecksum}`, 'ok', 'flow')}
      ${kpi('Site Database Engine', cs ? cs.storageMode : ((typeof SYNC !== 'undefined' && SYNC.online) ? 'Online Synced DB' : 'Unified Site DB Ready'), `${num(users.length)} accounts · ${num((DB.db.patients||[]).length)} patients`, 'info', 'database')}
      ${kpi('DPA Password Privacy', `${num(personalised)} private`, `${num(awaitingFirstLogin)} awaiting 1st-login change`, 'ok', 'lock')}
      ${kpi('VCS Checkpoints & Audit', `${num(vcsSnaps.length)} tags`, AUDIT.verify().unavailable?'Shared audit history withheld':`${num(overrideLogs.length)} local override logs`, 'info', 'shieldcheck')}
    </div>`;

    const tabBar = `<div class="tabs" role="tablist" style="margin-bottom:16px">
      ${tabs.map(([id, label]) => `<button class="tab ${tab === id ? 'active' : ''}" role="tab" data-act="dev-tab" data-tab="${id}">${esc(label)}</button>`).join('')}
    </div>`;

    let body = '';

    if (tab === 'vcs') {
      body = `<div class="grid g2" style="margin-bottom:16px">
        ${card('Active Release Build & Configuration Integrity', `
          <div class="dl">
            <dt>Release Tag</dt><dd><b class="mono">CareLink C-DIMS v${esc(APP.version)}</b> ${badge('Production Active','b-ok',false)}</dd>
            <dt>Database Schema</dt><dd class="mono">Schema v${esc(String(APP.schema))} (backward-compatible LWW merge)</dd>
            <dt>Build Timestamp</dt><dd class="mono">${esc(window.BUILD_STAMP || APP.build || todayISO())}</dd>
            <dt>Live Config Checksum</dt><dd class="mono bold">${esc(liveChecksum)}</dd>
            <dt>Custom Roles &amp; Visual Packs</dt><dd>${num((DB.db.customRoles||[]).length)} custom role(s) &middot; ${num((DB.db.settings?.installedVisualPacks||[]).length)} custom pack(s)</dd>
          </div>
          <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
            <button class="btn btn-xs btn-primary" data-act="dev-vcs-commit-modal">${ic('plus',12)} Create Checkpoint Tag</button>
            <button class="btn btn-xs btn-ghost" data-act="dev-vcs-export">${ic('download',12)} Export VCS Manifest (.json)</button>
          </div>
        `)}
        ${card('System Administrator Checkpoint Snapshots', table([
          { label:'Tag & Checksum', render:s=>`<b class="mono">${esc(s.tag)}</b><div class="xs mono muted">${esc(s.checksum)}</div>` },
          { label:'Commit Summary', render:s=>`<b>${esc(s.category)}</b><div class="xs muted">${esc(s.message)}</div><div class="xs muted">By ${esc(s.author)} &middot; ${esc(fmtDateTime(s.createdAt))}</div>` },
          { label:'Actions', cls:'right', render:s=>`<div class="row" style="gap:6px;justify-content:flex-end">
            <button class="btn btn-xs btn-ghost" data-act="dev-vcs-diff" data-id="${esc(s.id)}">Diff</button>
            ${isChief ? `<button class="btn btn-xs btn-soft" data-act="dev-vcs-rollback" data-id="${esc(s.id)}">Restore</button>` : ''}
          </div>` }
        ], vcsSnaps), { sub:'Snapshots preserve configuration, roles, security thresholds & visual packs while never overwriting clinical patient charts.' })}
      </div>`
      + card('Institutional Release History & Changelog Ledger', table([
        { label:'Release', cls:'mono', render:r=>`<b>${esc(r.tag)}</b><div class="xs muted">${esc(r.date)}</div>` },
        { label:'Channel', render:r=>badge(r.channel, r.tag==='v'+APP.version?'b-ok':'b-neutral', false) },
        { label:'Schema', cls:'mono', render:r=>`v${r.schema}` },
        { label:'Engineering & Governance Deliverables', render:r=>`<span class="small">${esc(r.summary)}</span>` }
      ], VERSION_CONTROL.RELEASES));
    }

    if (tab === 'telemetry') {
      const colCounts = Object.keys(DB.db || {}).filter(k => Array.isArray(DB.db[k])).map(k => ({ name: k, count: DB.db[k].length }));
      body = `<div class="grid g2" style="margin-bottom:16px">
        ${card('Unified Online Site Database (`/api/*`)', `<div class="dl">
          <dt>Architecture</dt><dd><b>Single Shared Online Site Database</b> (replaces local Wi-Fi-only storage)</dd>
          <dt>Active Endpoint</dt><dd class="mono">${esc(location.origin)}/api/state</dd>
          <dt>Storage Backend</dt><dd class="mono">${esc(cs?.storageMode || ((typeof SYNC !== 'undefined' && SYNC.online) ? 'Connected Online Host' : 'Serverless KV / Persistent Vault'))}</dd>
          <dt>Password Vault Protection</dt><dd>${badge('PBKDF2-SHA256 · 160,000 rounds · Hashes stripped from client sync', 'b-ok', 'nodot')}</dd>
          <dt>Field-Level Merge</dt><dd>Concurrent multi-account edits merged by record timestamp + append-only audit log</dd>
        </div>
        <div style="margin-top:12px" class="row">
          <button class="btn btn-xs btn-primary" data-act="dev-probe-cloud">${ic('refresh', 12)} Run Live Endpoint Probe</button>
          ${typeof SYNC !== 'undefined' ? `<button class="btn btn-xs btn-ghost" data-act="open-sync">${ic('database', 12)} Online Sync Status</button>` : ''}
        </div>`)}
        ${card('Assistant processing paused', `<div class="alert warn"><div><b>Online model processing is unavailable pending review.</b><span class="small">Local rule-based responses are unvalidated. Scope, redaction and processor protections have not been independently established.</span></div></div>
        <button class="btn btn-xs btn-ghost" data-act="toggle-ai">${ic('sparkles', 12)} Open assistant</button>`)}
      </div>`
      + card('Live Database Collections Inventory', table([
        { label: 'Collection Key', render: r => `<span class="mono bold">${esc(r.name)}</span>` },
        { label: 'Records in Shared Store', cls: 'num', render: r => `<b class="mono">${num(r.count)}</b>` },
        { label: 'Sync Policy', render: r => badge(r.name === 'audit' ? 'Append-only hash chain' : 'Field-level LWW merge', 'b-neutral', 'nodot') }
      ], colCounts));
    }

    if (tab === 'provisioning') {
      const pack = PROD_SETUP.ownsCredentialPack(real) ? PROD_SETUP.lastPack : null;
      body = `<div class="alert info" style="margin-bottom:16px">${ic('shield', 18)}<div>
        <b>Production First-Run &amp; Strict Privacy Password Architecture (Kenya Data Protection Act, 2019)</b>
        <span class="small">Pending-account bulk issuance is paused. The separate hierarchy rebuild is destructive and must not be used as a workaround. Confirm individual account status through the authorised online process; do not share a credential pack or patient data.</span>
      </div></div>`
      + (isChief && PROD_SETUP.isGloballyActivated() ? card('Rebuild the official hierarchy', `<p class="small">Reconcile the Kisumu and Homa Bay roster and issue ${num(namedRosterCount)} named officers single-use temporary passwords; they expire under system.config and must be replaced privately on an approved browser before work. Only confirmed existing work mailboxes are included. Unconfirmed seats stay disabled. Your current Chief sign-in and non-account records are retained; all other legacy accounts, including any other Chief accounts, are replaced or deactivated.</p>
          <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn btn-danger" data-act="dev-open-reactivation">Rebuild &amp; reactivate</button>
          <button class="btn btn-ghost" data-act="dev-open-recover-reactivation">Recover recent pack</button></div>
          <p class="hint">The Chief password is required. If the response is interrupted, recover the encrypted pack within 24 hours before retrying.</p>`) : '')
      + `<div class="grid g2" style="margin-bottom:16px">
        ${card('Pending accounts only — not the full roster', `<p class="small muted" style="margin-top:0">Bulk issue is paused pending an authority, concurrency and private-handoff review. Use the authorised individual account process; do not rebuild accounts as a workaround. Local pending counts do not prove active account status.</p>
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">
            <button class="btn btn-sm btn-ghost" data-act="goto-onboard">${ic('sparkles', 14)} Open First-Run Setup Wizard</button>
          </div>
          ${pack ? `<div class="divider"></div>
            <div class="alert ok" style="margin-top:10px">${ic('check', 16)}<div>
              <b>${pack.kind === 'official-rebuild' ? 'Official rebuild' : pack.kind === 'recovered-rebuild' ? 'Recovered rebuild (still-valid only)' : 'Pending accounts only'} credential pack ready (${num(pack.count)} accounts)</b>
              <span class="small">Generated ${fmtDateTime(pack.generatedAt)}. Passwords may have expired or been used; downloaded files contain readable credentials and require controlled private handling.</span>
            </div></div>
            <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
              ${isChief ? `<button class="btn btn-sm btn-primary" data-act="dev-dl-credentials">${ic('download', 14)} Download Confidential Account Document</button>` : ''}
            </div>` : ''}`)}
        ${card('First-Login Privacy Password Standard', `<div class="dl">
          <dt>Minimum Length</dt><dd><b>12 characters</b> (enforced on first sign-in)</dd>
          <dt>Character Classes</dt><dd>Uppercase + Lowercase + Digit + Special Symbol</dd>
          <dt>Identity Check</dt><dd>Rejects username, personal name parts &amp; previous temporary password</dd>
          <dt>Credential storage</dt><dd>Salted PBKDF2-HMAC-SHA256 is used for stored password verifiers. Downloaded packs contain readable temporary passwords and need separate protection.</dd>
        </div>`)}
      </div>`;
    }

    if (tab === 'override' && isChief) {
      const q = (DEV_CONSOLE_STATE.searchUser || '').toLowerCase().trim();
      const candidates = users.filter(u => u.id !== real.id && (!q || `${u.name} ${u.username} ${u.roleId} ${u.countyId || ''}`.toLowerCase().includes(q)));
      body = `<div class="alert warn" style="margin-bottom:16px">${ic('shield', 18)}<div>
        <b>Chief System Administrator — Silent Workspace &amp; Left-Navigation Override</b>
        <span class="small">Inspect any account's live role-scoped workspace and customized left-panel navigation <b>silently without notifying or interrupting the user</b>. Every override start, view visited, and exit is permanently recorded in the hash-chained System Audit Log.</span>
      </div></div>`
      + card('Launch Audited Silent Override', `
        <div class="grid g2" style="margin-bottom:12px">
          <div class="field"><label>Filter Staff / Role / County</label>
            <input class="input" placeholder="Search name, username, role (e.g. homabay, media, clinician)..." value="${esc(DEV_CONSOLE_STATE.searchUser)}" oninput="DEV_CONSOLE_STATE.searchUser=this.value;render()">
          </div>
          <div class="field"><label>Mandatory Audit Log Reason</label>
            <input class="input" id="silentOverrideReason" value="${esc(DEV_CONSOLE_STATE.overrideReason)}" oninput="DEV_CONSOLE_STATE.overrideReason=this.value" placeholder="Reason recorded in System Audit Log">
          </div>
        </div>`
        + table([
          { label: 'Account', render: u => `<div class="cellname">${esc(u.name.replace(/^Demo - /, ''))}<span class="sm mono">${esc(u.username)}</span></div>` },
          { label: 'Role', render: u => badge((roleObj(u.roleId) || {}).name || u.roleId, 'b-neutral', 'nodot') },
          { label: 'Department & Office', render: u => `<span class="small">${esc(deptName(u.departmentId))} · ${esc(u.countyId ? countyName(u.countyId) : 'Head Office')}</span>` },
          { label: 'Password State', render: u => badge(u.mustChangePassword ? 'Awaiting 1st Login' : 'Private Set', u.mustChangePassword ? 'b-warn' : 'b-ok', 'nodot') },
          { label: '', cls: 'act', render: u => `<button class="btn btn-xs btn-primary" data-act="silent-override-start" data-id="${esc(u.id)}">${ic('eye', 12)} Silent Override</button>` }
        ], candidates.slice(0, 30)))
      + `<div style="margin-top:16px">${card('Silent Override Audit Log (`system.silent_override.*`)', table([
          { label: 'Seq', cls: 'num', render: a => `<span class="mono xs">${a.seq}</span>` },
          { label: 'Timestamp', render: a => `<span class="xs">${fmtDateTime(a.ts)}</span>` },
          { label: 'Event', render: a => badge(a.action, 'b-info', 'nodot') },
          { label: 'Target', render: a => `<span class="mono xs">${esc(a.entity)}:${esc(a.entityId)}</span>` },
          { label: 'Audit Detail', render: a => `<span class="small">${esc(a.detail)}</span>` },
          { label: 'Chain Hash', render: a => `<span class="mono xs muted">${esc(a.hash)}</span>` }
        ], overrideLogs, { emptyMsg: AUDIT.verify().unavailable?'Shared audit history is withheld; prior sessions are unknown.':'No local silent override sessions are shown.' }))}</div>`;
    }

    if (tab === 'openwork') {
      body = card('What is still open in this system', `
        <p class="small muted" style="margin:0 0 12px">${esc(OPEN_WORK.statement())}</p>
        <h4 style="margin:14px 0 6px">Held on a decision</h4>
        ${table([
          { label:'Item', render:r=>`<b class="mono">${esc(r.id)}</b>` },
          { label:'What is open', render:r=>`<b class="small">${esc(r.title)}</b><span class="xs muted" style="display:block">${esc(r.note)}</span>` },
          { label:'Blocks', render:r=>`<span class="xs">${esc(r.blocks)}</span>` },
          { label:'Needs', render:r=>badge(r.needs,'b-warn','nodot') }
        ], OPEN_WORK.questions, { compact:true })}
        <h4 style="margin:16px 0 6px">Work in hand, where an engineering gap remains</h4>
        ${table([
          { label:'Item', render:r=>`<b class="mono">${esc(r.id)}</b>` },
          { label:'What is open', render:r=>`<b class="small">${esc(r.title)}</b><span class="xs muted" style="display:block">${esc(r.note)}</span>` },
          { label:'Blocks', render:r=>`<span class="xs">${esc(r.blocks)}</span>` },
          { label:'Needs', render:r=>badge(r.needs,'b-warn','nodot') }
        ], OPEN_WORK.active, { compact:true })}
        <h4 style="margin:16px 0 6px">Built only as far as the installation allows</h4>
        ${table([
          { label:'Item', render:r=>`<b class="mono">${esc(r.id)}</b>` },
          { label:'State', render:r=>badge(r.state,'b-neutral','nodot') },
          { label:'Why', render:r=>`<span class="xs muted">${esc(r.note)}</span>` }
        ], OPEN_WORK.partial, { compact:true })}
        <h4 style="margin:16px 0 6px">Standing ceilings on the whole system</h4>
        ${table([
          { label:'Item', render:r=>`<b class="mono">${esc(r.id)}</b>` },
          { label:'Ceiling', render:r=>`<b class="small">${esc(r.title)}</b>` },
          { label:'In the register\'s own words', render:r=>`<span class="xs">${esc(r.note)}</span>` }
        ], OPEN_WORK.ceilings, { compact:true })}
        <div class="note" style="margin-top:14px">Nothing in this list is waiting on a test. Each entry is waiting on a person, a certificate or a decision — and the software refuses to invent any of the three.</div>
      `);
    }

    if (tab === 'prompts') {
      body = card('The instructions this system was built from', `
        <p class="small muted" style="margin:0 0 12px">A change without the instruction that asked for it cannot be judged later. Each row is either the words as supplied (<b>verbatim</b>) or an index of a longer message whose full text is preserved in <span class="mono">docs/audit/</span>. The outcome column records what happened, including where nothing was built.</p>
        ${table([
          { label:'Date', render:r=>`<span class="mono xs">${esc(r.date)}</span>` },
          { label:'Basis', render:r=>badge(r.kind, r.kind==='verbatim'?'b-ok':'b-neutral','nodot') },
          { label:'What was asked', render:r=>`<span class="small">${esc(r.asked)}</span>` },
          { label:'What happened', render:r=>`<span class="xs muted">${esc(r.outcome)}</span>` }
        ], PROMPT_RECORD, { compact:true })}
        <div class="note" style="margin-top:14px">An instruction being recorded is not evidence that it was obeyed. Where a request could not be met — a certificate that does not exist, a decision nobody has made, a screenshot never supplied — the outcome says so.</div>
      `);
    }

    if (tab === 'diagnostics') {
      const checks = [
        { name: 'Returning Patient Checker hidden from Media Department', pass: !RBAC.has({ roleId: 'media', status: 'active' }, 'patient.view.basic') && !RBAC.has({ roleId: 'media', status: 'active' }, 'intake.create') },
        { name: 'Clinical Assessment & Discharge hidden from HR Department', pass: !RBAC.has({ roleId: 'hr', status: 'active' }, 'patient.view.clinical') && !RBAC.has({ roleId: 'hr', status: 'active' }, 'clinical.assess') },
        { name: 'Homa Bay Kenya Reports restricted to Kisumu Head Office Admin', pass: ADMIN_OPS.canPrepareKenyaReport({ roleId: 'countyadmin', countyId: 'kisumu', status: 'active' }) && !ADMIN_OPS.canPrepareKenyaReport({ roleId: 'countyadmin', countyId: 'homabay', status: 'active' }) },
        { name: 'Silent Override restricted exclusively to Chief System Administrator', pass: SILENT_OVERRIDE.canOverride({ roleId: 'chief', status: 'active' }) && !SILENT_OVERRIDE.canOverride({ roleId: 'director', status: 'active' }) && !SILENT_OVERRIDE.canOverride({ roleId: 'it', status: 'active' }) },
        { name: 'Workspace Non-Zoom Fixed Shell (`--zoom: 1`)', pass: typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--zoom').trim() !== '0.9' : true },
        { name: 'Audit Trail Hash-Chain Integrity', pass: AUDIT.verify().unavailable?null:AUDIT.verify().ok }
      ];
      body = card('Live Architecture, Privacy & UI Invariant Checks', table([
        { label: 'Invariant Check', render: c => `<b>${esc(c.name)}</b>` },
        { label: 'Verification', render: c => badge(c.pass===null?'UNAVAILABLE':c.pass?'PASS':'FAIL', c.pass===null?'b-warn':c.pass?'b-ok':'b-crit') }
      ], checks), {
        actions: `<button class="btn btn-xs btn-ghost" data-act="run-security-test">${ic('play', 12)} Run Full RBAC Self-Test</button>`
      });
    }

    return head + kpis + tabBar + body;
  }
};

Object.assign(ACTIONS, {
  'dev-tab': d => { DEV_CONSOLE_STATE.tab = d.tab || 'telemetry'; render(); revealLanding(landingTarget(APPX.view)); },
  'dev-probe-cloud': () => DEV_CONSOLE.probeCloud(),
  'dev-open-reactivation': () => PROD_SETUP.openReactivationModal(false),
  'dev-open-recover-reactivation': () => PROD_SETUP.openReactivationModal(true),
  'dev-confirm-reactivation': () => PROD_SETUP.runReactivation(false),
  'dev-recover-reactivation': () => PROD_SETUP.runReactivation(true),
  'dev-gen-sms-pack': async () => {
    const pack = await PROD_SETUP.regeneratePackForMustChangeUsers();
    if (pack) { toast('SMS Credential Pack Generated', `${pack.count} unique strong passwords ready for SMS export.`, 'ok'); render(); }
  },
  'dev-dl-credentials': () => PROD_SETUP.downloadCredentialDocument(),
  'dev-dl-role-directory': () => PROD_SETUP.downloadRoleDirectory(),
  'dev-dl-sms-csv': () => PROD_SETUP.downloadCSV(),
  'dev-dl-sms-txt': () => PROD_SETUP.downloadSMSText(),
  'dl-whatsapp-txt': () => PROD_SETUP.downloadWhatsappTxt(),
  'copy-whatsapp-pack': () => PROD_SETUP.copyWhatsappSheet(),
  'open-global-activate': () => PROD_SETUP.openGlobalActivateModal(),
  'exec-global-activate': async () => {
    const f = document.querySelector('#globalActivateForm');
    const fd = f ? new FormData(f) : null;
    const emailDomain = fd ? fd.get('emailDomain') : PROD_SETUP.defaultEmailDomain();
    const loginUrl = fd ? fd.get('loginUrl') : PROD_SETUP.defaultPortalUrl();
    const wantAutoFeed = Boolean(fd && fd.get('autoFeedMaster'));
    const patientCount = (DB.db && Array.isArray(DB.db.patients)) ? DB.db.patients.length : 0;
    if (wantAutoFeed && patientCount < DEMO_REGISTER.patients && typeof REFERENCE_MASTER !== 'undefined' && typeof REFERENCE_MASTER.autoFeedFromCloud === 'function') {
      toast(`Feeding ${DEMO_REGISTER.patients.toLocaleString('en-GB')}-Patient Cloud Dataset…`, 'Verifying and committing the 100%-complete dataset into Cloud KV before Global Activation.', 'info');
      const fed = await REFERENCE_MASTER.autoFeedFromCloud({ silent: true });
      if (!fed || !fed.ok) {
        return toast('Cloud Dataset Auto-Feed Halted', (fed && fed.error) || `Could not auto-feed the ${DEMO_REGISTER.patients.toLocaleString('en-GB')}-patient dataset before activation.`, 'crit');
      }
    }
    const pack = await PROD_SETUP.activateSystemGlobally({ emailDomain, loginUrl });
    if (pack) {
      toast('CareLink System Activated Globally', `${pack.count} organogram accounts generated for WhatsApp dispatch. Demo & setup prompts permanently removed.`, 'ok');
      PROD_SETUP.openGlobalActivateModal();
      render();
    }
  },
  'silent-override-start': d => {
    const reasonEl = $('#silentOverrideReason');
    const reason = reasonEl ? reasonEl.value : DEV_CONSOLE_STATE.overrideReason;
    SILENT_OVERRIDE.enter(d.id, reason);
  },
  'silent-override-exit': () => SILENT_OVERRIDE.exit(),

  'dev-vcs-commit-modal': () => {
    VERSION_CONTROL.ensureStore();
    const nextNum = (DB.db.versionControl.snapshots || []).length + 1;
    openModal({
      title: 'Commit System Version Control Checkpoint',
      sub: 'Records a tagged configuration, custom-role & visual-pack snapshot with deterministic checksum.',
      wide: false,
      body: `<form id="vcsCommitForm">
        <div class="grid g2">
          <div class="field"><label>Version / Checkpoint Tag *</label>
            <input class="input mono" name="tag" value="v${esc(APP.version)}-cp${nextNum}" required>
          </div>
          <div class="field"><label>Change Category</label>
            <select class="input" name="category">
              <option>Configuration Checkpoint</option>
              <option>Roles &amp; Permissions Update</option>
              <option>Theme &amp; Font Pack Release</option>
              <option>Pre-Maintenance Safety Tag</option>
            </select>
          </div>
        </div>
        <div class="field"><label>Commit message / change notes *</label>
          <textarea class="input" name="message" rows="3" required placeholder="Describe the system configuration, role customisation or policy adjustment captured in this checkpoint..."></textarea>
        </div>
      </form>`,
      footer: `<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="dev-vcs-commit-save">${ic('save',14)} Commit Tag &amp; Snapshot</button>`
    });
  },

  'dev-vcs-commit-save': () => {
    const f = document.querySelector('#vcsCommitForm');
    if(!f) return;
    const fd = new FormData(f);
    const msg = String(fd.get('message')||'').trim();
    if(!msg) return toast('Commit message required','Describe what this checkpoint captures.','err');
    const actor = SILENT_OVERRIDE.realActor() || AUTH.user;
    const snap = VERSION_CONTROL.commitSnapshot({
      tag: fd.get('tag'),
      category: fd.get('category'),
      message: msg
    }, actor);
    closeModal(true);
    DEV_CONSOLE_STATE.tab = 'vcs';
    toast('Version Checkpoint Committed', `Tag ${snap.tag} (${snap.checksum}) saved to Version Control.`, 'ok');
    render();
  },

  'dev-vcs-diff': (d={}) => {
    const diffs = VERSION_CONTROL.diffAgainstLive(d.id);
    const snap = (DB.db.versionControl?.snapshots||[]).find(x=>x.id===d.id);
    if(!snap) return;
    openModal({
      title: `Compare Checkpoint ${snap.tag} vs Live System`,
      sub: `Snapshot taken ${fmtDateTime(snap.createdAt)} · Checksum ${snap.checksum}`,
      wide: true,
      body: table([
        { label:'Configuration Domain', cls:'mono', render:r=>`<b>${esc(r.key)}</b>` },
        { label:'Status', render:r=>badge(r.changed?'Modified Since Tag':'Identical', r.changed?'b-warn':'b-ok', false) },
        { label:'Checkpoint Value', render:r=>`<code class="xs mono" style="word-break:break-all">${esc(String(r.snapshotVal||'').slice(0,120))}</code>` },
        { label:'Live Value', render:r=>`<code class="xs mono" style="word-break:break-all">${esc(String(r.liveVal||'').slice(0,120))}</code>` }
      ], diffs),
      footer: `<button class="btn btn-ghost" data-act="close-modal">Close</button>`
    });
  },

  'dev-vcs-rollback': (d={}) => {
    const actor = SILENT_OVERRIDE.realActor() || AUTH.user;
    if(!actor || actor.roleId !== 'chief') return toast('Chief System Administrator Only','Only the Chief System Administrator may restore a configuration checkpoint.','err');
    const r = VERSION_CONTROL.rollbackConfig(d.id, actor);
    if(!r.ok) return toast('Restore failed', r.msg, 'err');
    toast('Checkpoint Restored', `Configuration restored to ${r.snap.tag} (${r.snap.checksum}) and logged in System Audit.`, 'ok');
    render();
  },

  'dev-vcs-export': () => {
    VERSION_CONTROL.ensureStore();
    const payload = {
      exportedAt: new Date().toISOString(),
      activeVersion: APP.version,
      schema: APP.schema,
      liveChecksum: VERSION_CONTROL.computeChecksum(),
      releases: VERSION_CONTROL.RELEASES,
      snapshots: DB.db.versionControl.snapshots
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type:'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `CareLink-VCS-Manifest-v${APP.version}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 4000);
    toast('VCS Manifest Exported', `Downloaded ${a.download}.`, 'ok');
  }
});
