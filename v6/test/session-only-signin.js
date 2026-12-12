/* A browser may reject writes while still allowing old device keys to be read.
   Test this separately from unreadable storage: failure to read is never proof
   that an older copy is absent. These are synthetic browser-state checks. */

const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');

let passed = 0;
function check(name, condition, detail) {
  assert.ok(condition, name);
  passed++;
  console.log(`  ok  ${name}`);
}

/* A write-blocked browser whose device keys can still be enumerated and read. */
function blockedCtx() {
  const values = new Map();
  const deny = () => { throw new Error('storage blocked'); };
  const c = makeCtx({
    location: { hash: '', protocol: 'https:', origin: 'https://carelink.test', host: 'carelink.test' },
    navigator: { userAgent: 'locked webview', onLine: true },
    performance: { now: () => Date.now() },
    localStorage: { length:0, key:()=>null, getItem:()=>null, setItem:deny, removeItem:deny },
    sessionStorage: {
      getItem: (k) => (values.has(k) ? values.get(k) : null),
      setItem: (k, v) => values.set(k, String(v)),
      removeItem: (k) => values.delete(k),
    },
  });
  c.values = values;
  return c;
}

/* The stronger case: nothing at all can be kept - not even for this tab. That
   is the browser that must be told the page is the only copy. */
function denyAllCtx() {
  const deny = () => { throw new Error('storage blocked'); };
  const c = makeCtx({
    location: { hash: '', protocol: 'https:', origin: 'https://carelink.test', host: 'carelink.test' },
    navigator: { userAgent: 'sandboxed preview', onLine: true },
    performance: { now: () => Date.now() },
    localStorage: { length:0, key:()=>null, getItem:()=>null, setItem:deny, removeItem:deny },
    sessionStorage: { getItem:()=>null, setItem:deny, removeItem:deny },
  });
  return c;
}

/* The same tab, reloaded: a fresh page with the tab's own storage still there.
   This is the accident that actually loses a visit, so it is worth proving. */
function reloadOf(source) {
  const c = makeCtx({
    location: { hash: '', protocol: 'https:', origin: 'https://carelink.test', host: 'carelink.test' },
    navigator: { userAgent: 'locked webview', onLine: true },
    performance: { now: () => Date.now() },
    localStorage: { length:0, key:()=>null, getItem:()=>null, setItem:()=>{throw Error('storage blocked');}, removeItem:()=>{throw Error('storage blocked');} },
    sessionStorage: {
      getItem: (k) => (source.has(k) ? source.get(k) : null),
      setItem: (k, v) => source.set(k, String(v)),
      removeItem: (k) => source.delete(k),
    },
  });
  return c;
}

const signIn = `DB.db=DB.blank();AUTH.user={id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'};
  SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;`;
const goodAck = `SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body||'{}');
  if(String(url)==='api/state/receipt') return {ok:true,status:200,body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}};
  if(String(url)==='api/state'){globalThis.__puts=(globalThis.__puts||0)+1;return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,merged:0,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}};}
  return {ok:true,status:200,body:{ok:true}}; };`;

(async () => {
  /* Read denial is different from a known empty, write-blocked store. */
  {
    const deny=()=>{throw Error('synthetic storage access denied');};
    const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://carelink.test',host:'carelink.test'},
      navigator:{onLine:true},localStorage:{getItem:deny,setItem:deny,removeItem:deny}});
    c.run(`${signIn}DB.db.visits.push({id:'synthetic-unreadable'});APPX.dirty=true;
      globalThis.__puts=0;SYNC._json=async()=>{__puts++;throw Error('must not send');};`);
    await c.run('SYNC.push()');
    check('unreadable storage is not treated as an absent outbox',c.run(`SYNC.readOutbox().status==='unavailable' && SYNC.outboxReadRisk()`));
    check('a new write cannot pass an unreadable older copy',c.run(`__puts===0 && SYNC.patches().length===1 && SYNC.label()==='Browser work cannot be checked'`));
    check('an unreadable copy cannot be deleted',c.run('SYNC.dropOutbox()===false'));
  }
  /* ---- the state itself ------------------------------------------------ */
  {
    const c = denyAllCtx();
    c.run(`${signIn}`);
    check('a browser that cannot keep a copy is not reported as an unreadable box',
      c.run(`Store.durable===false && SYNC.readOutbox().status==='nopersist'`), c.run('SYNC.readOutbox().status'));
    check('so nothing is claimed to be held, unknown or at risk',
      c.run(`!SYNC.outboxReadRisk() && !SYNC.unconfirmedOutbox() && SYNC.heldOutbox()===0`));
    check('the chip says what is true rather than "cannot be checked"',
      c.run(`SYNC.label()==='Session-only saving' && SYNC.tone()==='warn'`), c.run('SYNC.label()'));
    check('and the explanation names the browser and the save, not an administrator',
      c.run(`/this browser will not keep a copy/i.test(SYNC.detail()) && /retry now/i.test(SYNC.detail()) && !/authorized administrator/i.test(SYNC.detail())`),
      c.run('SYNC.detail()'));
  }

  /* ---- a browser that keeps nothing durable still keeps the tab -------- */
  {
    const c = blockedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-SESSION-ONLY'});
      SYNC._json=async()=>{throw new Error('the response was lost');};`);
    await c.run('SYNC.push()');
    /* v6.11.9: this browser refuses persistent storage, so the copy is kept in
       the tab. A reload keeps it; closing the tab does not. Saying "the page is
       the only copy" was true of the machinery, not of the browser. */
    check('work that cannot be persisted is still kept for this tab',
      c.run(`SYNC.heldOutbox()===1 && SYNC.tabOnlyHeld()===true`), c.run('SYNC.label()'));
    check('the chip says where it is, not that it is unconfirmed',
      c.run(`SYNC.label()==='Held in this tab'`), c.run('SYNC.label()'));
    check('and the explanation promises a reload, not a lasting copy',
      c.run(`/reload keeps it/.test(SYNC.message) && !/authorized administrator/i.test(SYNC.message + SYNC.detail())`),
      c.run('SYNC.message'));
    const reopened = reloadOf(c.values);
    reopened.run(`${signIn}`);
    check('a reload of that tab still has the work',
      reopened.run(`SYNC.heldOutbox()===1 && (SYNC.loadOutbox()||{}).username==='caregiver.synthetic'`),
      reopened.run('SYNC.label()'));
    check('and it is still attributed to the person who typed it',
      reopened.run(`(SYNC.loadOutbox()||{}).username==='caregiver.synthetic'`));
    c.run(goodAck);
    /* The remedy for a held box is to send it, not to press retry on a page
       diff that is no longer the thing that needs saving. */
    const sent = await c.run('SYNC.resendHeldWork()');
    check('sending the held work again saves it', sent.ok === true, JSON.stringify(sent));
    /* v6.11.8: once the save is confirmed, the chip says so. "Session-only
       saving" described a state, not an outcome, and left the person unsure
       whether their work had landed - the complaint that started this work. */
    check('the exact receipt clears the held copy and the chip reports the lack of a device copy',
      c.run(`SYNC.patches().length===0 && SYNC.label()==='Online · saved (no device copy)' && SYNC.tone()==='ok' && !APPX.dirty`), c.run('SYNC.label()'));
    check('a matching receipt avoids a second write', c.run('(globalThis.__puts||0)===0'), String(c.run('globalThis.__puts')));
    check('and the tab copy is gone with it', c.run('SYNC.heldOutbox()===0'));
  }

  /* ---- holding is not pretended ---------------------------------------- */
  {
    const c = denyAllCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v2',patientId:'p1'});`);
    const kept = c.run('SYNC.holdWork()');
    check('when neither store can write, the only copy is tracked in the open page',
      kept === 0 && c.run(`SYNC.heldOutbox()===1 && SYNC.pageOnlyHeld()`), String(kept));
    check('it does not claim durable retention or an unknown network outcome',
      c.run(`!SYNC._outboxStorageFailed && !SYNC._outboxBlocked && !SYNC._unknownPushOutcome`));
    check('the message says where the work is and what to do',
      c.run(`/in this page only/.test(SYNC.message) && /retry now/i.test(SYNC.message)`), c.run('SYNC.message'));
    check('the page copy remains unconfirmed until the host accounts for it',
      c.run('SYNC.unconfirmedOutbox()===true && !SYNC._outboxBlocked'));
    c.run(`globalThis.__puts=0;SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body||'{}');
      if(url==='api/state/receipt')return {ok:true,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
      __puts++;return {ok:true,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}};};`);
    const saved=await c.run('SYNC.resendHeldWork()');
    check('independently unsent page work may be sent once at its unchanged revision',saved.ok===true && c.run('__puts===1 && SYNC.heldOutbox()===0'));
  }

  /* ---- the review flag cannot outlive its purpose ---------------------- */
  {
    const c = blockedCtx();
    c.run(`${signIn}`);
    c.values.set('carelink.sync.transition-review', '1');
    check('a review with nothing in the page is settled instead of blocking sign-in',
      c.run('SYNC.resolveStaleTransition()===true && !SYNC.transitionReviewPending()'));
    check('and it says the earlier work was not saved rather than assumed',
      c.run(`/will not keep a copy/.test(SYNC.transitionNotice)`), c.run('SYNC.transitionNotice'));
    const d = blockedCtx();
    d.run(`${signIn}DB.db.visits.push({id:'v3',patientId:'p1'});`);
    d.values.set('carelink.sync.transition-review', '1');
    check('but a review that still protects work in this page is kept',
      d.run('SYNC.resolveStaleTransition()===false && SYNC.transitionReviewPending()'));

    /* A box the shared source already refused is not an open question: no
       receipt can exist for it. The page may start again, provided it says the
       earlier work was not applied and was not discarded. */
    const r = blockedCtx();
    r.run(`${signIn}`);
    r.run(`SYNC.holdWork(true, null, false);`);
    r.values.set('carelink.sync.transition-review', '1');
    check('a box the source already refused does not hold the page shut',
      r.run('SYNC.transitionReviewPending() ? SYNC.resolveStaleTransition()===true : true'),
      `pending=${r.run('SYNC.transitionReviewPending()')}`);
    check('and it says the earlier work was not saved rather than assumed kept',
      r.run(`/Nothing was saved on their behalf/.test(SYNC.transitionNotice)`) &&
      r.run(`/check the records you were editing/.test(SYNC.transitionNotice)`),
      String(r.run('SYNC.transitionNotice')));
  }

  /* ---- signing in is how the work gets saved --------------------------- */
  {
    const c = blockedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v4',patientId:'p1',notes:'SYNTHETIC-RESUMED'});
      SYNC._json=async()=>{throw new Error('lost');};`);
    await c.run('SYNC.push()');
    await c.run('SYNC._json=async()=>({ok:true,status:200,body:{ok:true}});SYNC.logout()');
    const other = await c.run(`SYNC.login('caregiver.other','synthetic-password','device')`);
    check('another account cannot hand over or inherit unsaved page work',
      !other.ok && other.code === 'work_recovery_required' && other.canHandover === false &&
      !/authorized administrator/i.test(other.error), other.error);
    c.run(`SYNC._json=async(url,opts)=>{
        const u=String(url), b=JSON.parse(opts?.body||'{}');
        if(u==='api/state' && opts?.method==='PUT'){globalThis.__puts=(globalThis.__puts||0)+1;throw Error('must not replay');}
        if(u==='api/state/receipt') return {ok:true,status:200,body:{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}};
        const db=DB.blank();
        return {ok:true,status:200,body:{ok:true,rev:13,token:'synthetic-token-2',username:'caregiver.synthetic',
          principal:{userId:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'},user:{id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'},inlineState:{db,rev:13}}};
      };`);
    const resumed = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device',{resumeHeldWork:true})`);
    check('the owner can open a fresh scoped snapshot while the exact tab copy is held',
      resumed.ok === true, JSON.stringify(resumed.code || ''));
    check('a missing receipt does not cause an unknown write to be replayed',
      c.run(`(globalThis.__puts||0)===0 && SYNC.heldOutbox()===1 && SYNC._unknownPushOutcome`));
    check('the review remains open until the work is resolved',
      c.run('SYNC.transitionReviewPending()') && c.values.has('carelink.sync.transition-review'));
    check('the previous cached workspace is not reopened as the current scope',
      c.run(`DB.db.visits.length===0`));
  }

  /* ---- a refused row stay a refusal, and never a wall ------------------- */
  {
    const c = blockedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v5',patientId:'p1'});
      SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,merged:0,
        rejected:[{index:0,c:'visits',id:'v5',reason:'clinical_history_retained'}],results:[{index:0,status:'rejected',reason:'clinical_history_retained'}]}};};`);
    await c.run('SYNC.push()');
    check('a refused row is named as refused in a session-only browser too',
      c.run(`SYNC.label()==='Refused — not saved' && SYNC.refusedWork()===1`), c.run('SYNC.label()'));
    check('and the reason is the one the server gave, with no dead end',
      c.run(`/clinical_history_retained/.test(SYNC.message) && !/authorized administrator/i.test(SYNC.message)`), c.run('SYNC.message'));
  }

  /* ---- the panel offers the remedy it keeps recommending --------------- */
  {
    const c = blockedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v6',patientId:'p1'});
      SYNC._json=async()=>{throw new Error('lost');};`);
    await c.run('SYNC.push()');
    try { c.run('openSyncModal()'); } catch (_e) {}
    const html = c.nodes.map(n => n && n._html || '').join('\n');
    check('the sync panel renders with the honest label',
      /Held in this tab|Session-only saving|Unsaved — this page only/.test(html), html.slice(0, 120));
    check('the panel offers the save that can actually fix it',
      /sync-save-now/.test(html) && /Save this page's changes again/.test(html));
    check('and no administrator is offered as the remedy',
      !/authorized administrator/i.test(html));
  }

  /* ---- the same promise in a browser that can keep a box, with nothing
       in it: the review must not stop the person finishing their own save -- */
  {
    const values = new Map();
    const c = makeCtx({
      location: { hash: '', protocol: 'https:', origin: 'https://carelink.test', host: 'carelink.test' },
      navigator: { userAgent: 'shop tablet', onLine: true },
      performance: { now: () => Date.now() },
      sessionStorage: {
        getItem: (k) => (values.has(k) ? values.get(k) : null),
        setItem: (k, v) => values.set(k, String(v)),
        removeItem: (k) => values.delete(k),
      },
    });
    c.run(`${signIn}DB.db.visits.push({id:'v8',patientId:'p1',notes:'SYNTHETIC-RESUME-NOBOX'});APPX.dirty=true;`);
    values.set('carelink.sync.transition-review', '1');
    check('a durable browser with pending work and no box is paused, not unlocked',
      c.run(`!SYNC.sessionOnly() && SYNC.unconfirmedOutbox()===true && SYNC.transitionReviewPending()===true`));
    c.run(`SYNC.pullFull=async()=>true;
      SYNC._json=async(url,opts)=>{
        if(String(url)==='api/state'){ const b=JSON.parse(opts.body);globalThis.__puts=(globalThis.__puts||0)+1;
          return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,merged:0,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}}; }
        return {ok:true,status:200,body:{ok:true,rev:13,token:'synthetic-token-3',username:'caregiver.synthetic',
          principal:{userId:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'},user:{id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'}}};
      };`);
    const resumed = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device',{resumeHeldWork:true})`);
    check('and that same person can still sign in and save that work',
      resumed.ok === true && c.run(`SYNC.patches().length===0 && (globalThis.__puts||0)===1`),
      `ok=${resumed.ok} pending=${c.run('SYNC.patches().length')} puts=${c.run('globalThis.__puts')}`);
    check('after which the review is closed rather than left behind',
      c.run('!SYNC.transitionReviewPending()') && !values.has('carelink.sync.transition-review'));
  }

  /* ---- signing in must not quietly retire unsaved page work ------------ */
  {
    const c = blockedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v7',patientId:'p1',notes:'SYNTHETIC-KEEP-TRACKED'});APPX.dirty=true;
      /* The real login returns this when it signs someone in while work in the
         page is still unsaved. */
      SYNC.login=async()=>({ok:true,pageWorkAtRisk:true,username:'caregiver.synthetic',principal:{userId:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'},user:{id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'}});`);
    const r = await c.run(`AUTH.loginOnline('caregiver.synthetic','synthetic-password','device')`);
    check('the sign-in succeeds', r.ok === true, JSON.stringify(r.code || ''));
    check('and the page still knows it has work to send',
      c.run(`APPX.dirty===true && SYNC.patches().some(p=>p.c==='visits'&&p.id==='v7')`),
      `pending=${c.run('SYNC.patches().length')} dirty=${c.run('APPX.dirty')}`);
  }

  console.log(`\nsession-only-signin: ${passed} checks passed`);
})().catch((e) => { console.error('\n' + (e && e.stack || e)); process.exit(1); });
