/* Held work must be able to cross a sign-in, and a refusal must never be
   reported as an unknown outcome.

   Reported from production: after a save was refused, the sign-in screen said
   "Sign-in is paused because work from an earlier session may not be confirmed
   ... contact an authorized administrator", and no account could sign in on
   that browser again - not the person's own account, not the chief's. The only
   way out was to close the tab, which is also the one action that could lose the
   work the message was protecting.

   These checks drive the real SYNC object, the real sign-in screen and the real
   LIVE chip with a stubbed transport. Synthetic evidence only. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');

let passed = 0;
function check(name, condition, detail) {
  assert.ok(condition, name);
  passed++;
  console.log(`  ok  ${name}`);
}

function hostedCtx() {
  const values = new Map();
  const session = {
    getItem: (k) => (values.has(k) ? values.get(k) : null),
    setItem: (k, v) => values.set(k, String(v)),
    removeItem: (k) => values.delete(k),
  };
  const c = makeCtx({
    location: { hash: '', protocol: 'https:', origin: 'https://carelink.test', host: 'carelink.test' },
    navigator: { userAgent: 'held-work', onLine: true },
    performance: { now: () => Date.now() },
    sessionStorage: session,
  });
  c.values = values;
  c.box = () => c.ctx.localStorage.getItem('carelink.sync.outbox');
  return c;
}
const FLAG = 'carelink.sync.transition-review';
const signIn = `DB.db=DB.blank();AUTH.user={id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'};AUTH.online=true;
  AUTH.session={token:'synthetic-token'};SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;`;
const refusedPush = `SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body||'{}');return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,merged:0,
  rejected:[{index:0,c:'visits',id:'v1',reason:'clinical_history_retained'}],
  results:b.patches.map((_,index)=>index===0?{index,status:'rejected',reason:'clinical_history_retained'}:{index,status:'processed'})}};};`;
const loginOk = (receiptKnown) => `SYNC.pullFull=async()=>true;globalThis.__recoveryPuts=0;SYNC._json=async(url,opts={})=>{const b=JSON.parse(opts.body||'{}');
  if(String(url).includes('state/receipt'))return {ok:true,status:200,body:{ok:true,known:${receiptKnown},opId:b.opId,
    matches:true,rev:13,applied:b.patches.length,rejected:0,unchangedSinceBase:false}};
  if(String(url)==='api/state'&&opts.method==='PUT'){__recoveryPuts++;return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}};}
  if(String(url)==='api/auth/logout')return {ok:true,status:200,body:{ok:true}};
  return {ok:true,status:200,body:{ok:true,rev:13,token:'synthetic-token-2',username:'caregiver.synthetic',principal:{userId:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'},user:{id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'}}};};`;

(async () => {
  /* ---- a refusal is an answer, not an unknown outcome ------------------- */
  {
    const c = hostedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-REFUSED'});${refusedPush}`);
    await c.run('SYNC.push()');
    check('a refused row is recorded as refused, not as an unknown save outcome',
      c.run(`SYNC.refusedWork()===1 && !SYNC._unknownPushOutcome`));
    check('and it raises no session-transition review',
      c.run(`!SYNC.transitionReviewPending() && !SYNC._transitionWorkPending`), c.run('SYNC.label()'));
    check('the chip says refused rather than unconfirmed',
      c.run(`SYNC.label()==='Refused — not saved' && LIVE.label()==='Changes refused · not saved'`), c.run('SYNC.label()'));
    check('the refused row is still unsaved and still here',
      c.run(`SYNC.patches().length===1 && /refused/.test(SYNC.message)`));
    check('and the held copy is described as a copy, not as a save',
      c.run(`SYNC.heldOutbox()===1 && /does not prove receipt/.test(SYNC.detail())`), c.run('SYNC.detail()'));
    check('the refusal reason is the one the server gave',
      c.run(`/clinical_history_retained/.test(SYNC.message)`));
  }

  /* ---- refused work never shuts the sign-in screen --------------------- */
  {
    const c = hostedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-REFUSED'});${refusedPush}`);
    await c.run('SYNC.push()');
    await c.run(`SESSION.expire('server')`);
    check('involuntary expiry over refused work warns the next session',
      c.values.has(FLAG) && c.run('SYNC.transitionReviewPending()'));
    const before = c.box();
    const blocked = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device')`);
    check('the owner is offered an explicit recovery sign-in',
      blocked.code==='work_recovery_required' && blocked.canResume===true, JSON.stringify(blocked));
    c.run(loginOk('false'));
    const result = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device',{resumeHeldWork:true})`);
    check('the owner can open a scoped workspace with the refused copy still held',
      result.ok && before && c.box()===before && c.run('SYNC.heldOutbox()===1 && __recoveryPuts===0'));
    check('the copy remains identified as refused rather than confirmed',
      c.run('SYNC.loadOutbox().refused===true && SYNC.label()!=="Online · all saved"'), c.run('SYNC.label()'));
  }

  /* ---- an ended session with unsaved work ------------------------------- */
  {
    const c = hostedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-EXPIRED'});`);
    c.ctx.fetch=async()=>({ok:false,status:401,json:async()=>({ok:false,code:'session_expired',error:'Your session ended. Sign in again.'})});
    await c.run('SYNC.push()');
    check('a first-chunk 401 holds work as known unsent',
      c.run(`SYNC.heldOutbox()===1 && SYNC.loadOutbox().authFailed===true && SYNC.loadOutbox().definitelyUnsent===true && !SYNC._unknownPushOutcome`), c.run('SYNC.label()'));
    const before = c.box();
    const blocked = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device')`);
    check('an ended session offers its owner the recovery step',
      blocked.code==='work_recovery_required' && blocked.canResume===true, JSON.stringify(blocked));
    c.run(loginOk('false'));
    const result=await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device',{resumeHeldWork:true})`);
    check('when the revision is not proved unchanged the work remains held exactly as it was',
      result.ok && before && c.box()===before && c.run('__recoveryPuts===0'));
    check('the held copy is not presented as a confirmed save', c.run(`SYNC.label()!=='Online · all saved'`));
  }

  /* ---- genuinely unknown work crosses the sign-in and is checked ------- */
  {
    const c = hostedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-UNKNOWN'});
      SYNC._json=async()=>{throw new Error('the response was lost');};`);
    await c.run('SYNC.push()');
    check('a lost response is an unknown outcome, and is held with that fact',
      c.run(`SYNC._unknownPushOutcome && SYNC.loadOutbox().unknownOutcome===true && SYNC.heldOutbox()===1`));
    await c.run(`SESSION.expire('server')`);
    const blocked = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device')`);
    check('sign-in is paused for work whose fate is genuinely unknown',
      !blocked.ok && blocked.code === 'work_recovery_required' && blocked.canResume === true, JSON.stringify(blocked.code));
    check('the pause says the work is held, so it reads as recoverable rather than lost',
      /nothing will be discarded/i.test(blocked.error), blocked.error);
    check('and it carries no workspace content', !/SYNTHETIC-UNKNOWN/.test(JSON.stringify(blocked)));

    c.run(loginOk('true'));
    const resumed = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device',{resumeHeldWork:true})`);
    check('taking the offered step signs in', resumed.ok === true, JSON.stringify(resumed.code || ''));
    check('a receipt for every chunk clears the duplicate box and the review',
      c.run(`SYNC.heldOutbox()===0 && !SYNC.transitionReviewPending()`), c.run('SYNC.message'));
    check('and it says the work was confirmed without being resent',
      c.run(`/confirmed on the shared source/.test(SYNC.message) && /Nothing was resent/.test(SYNC.message)`), c.run('SYNC.message'));
  }

  /* ---- an unconfirmed receipt keeps both, and still lets people in ------ */
  {
    const c = hostedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1'});
      SYNC._json=async()=>{throw new Error('the response was lost');};`);
    await c.run('SYNC.push()');
    await c.run(`SESSION.expire('server')`);
    c.run(loginOk('false'));
    const resumed = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device',{resumeHeldWork:true})`);
    check('an unconfirmed receipt does not close the sign-in screen again', resumed.ok === true);
    check('the held work and the review are both kept when nothing proves it landed',
      c.run(`SYNC.heldOutbox()===1 && SYNC.transitionReviewPending()`));
    check('the chip reads held and does not claim a confirmed save',
      c.run(`SYNC.label()==='Held on this device'`), c.run('SYNC.label()'));
  }

  /* ---- work that is still in this page --------------------------------- */
  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank();AUTH.user={id:'u-care-2',username:'caregiver.memory',roleId:'caregiver'};
      SYNC.rebase();APPX.dirty=false;DB.db.visits.push({id:'v-memory',patientId:'p1'});`);
    c.values.set(FLAG, '1');
    const blocked = await c.run(`SYNC.login('caregiver.other','synthetic-password','device')`);
    check('unsaved work in this page pauses sign-in until an explicit identity check',
      !blocked.ok && blocked.code === 'work_recovery_required' && blocked.canResume === true, JSON.stringify(blocked.code));
    check('the step cannot destructively hand work to another account',
      /authenticated identity will be verified/.test(blocked.error) && blocked.canHandover === false, blocked.error);
    c.run(`globalThis.__wrongSends=0;SYNC._json=async(url)=>{
      if(url==='api/auth/login')return {ok:true,body:{ok:true,rev:12,token:'wrong-token',username:'caregiver.other',principal:{userId:'u-other',username:'caregiver.other',roleId:'caregiver'},user:{id:'u-other',username:'caregiver.other',roleId:'caregiver'}}};
      if(url==='api/auth/logout')return {ok:true,body:{ok:true}};__wrongSends++;throw Error('must not use another account');};`);
    const refused = await c.run(`SYNC.login('caregiver.other','synthetic-password','device',{resumeHeldWork:true})`);
    check('a different authenticated account cannot take work it did not type',
      !refused.ok && refused.code === 'work_recovery_required' && c.run('__wrongSends===0'), JSON.stringify(refused.code));
    const nonOwnerStep = await c.run(`SYNC.login('caregiver.other','synthetic-password','device')`);
    check('the offered check verifies the canonical account rather than trusting the typed handle',
      nonOwnerStep.canResume === true && /authenticated identity will be verified/.test(nonOwnerStep.error), nonOwnerStep.error);

    const same = await c.run(`SYNC.login('caregiver.memory','synthetic-password','device')`);
    /* The message used to say "Sign in as its owner" even when the owner was
       known, which left the person to work out who that was. It now names the
       account when the browser knows it, and only falls back to "its owner"
       when the owner genuinely cannot be identified. */
    check('the same account is told the step exists rather than that it is shut out, by name',
      same.canResume === true && /Sign in as caregiver\.memory\b/.test(same.error), same.error);

    /* The sign-in now finishes the save itself, so the stub must answer like
       the real host: a PUT carries an acknowledgement with an (empty) refusal
       list. */
    c.run(`SYNC.pullFull=async()=>true;globalThis.__puts=0;SYNC._json=async(url,opts={})=>{
      const b=JSON.parse(opts.body||'{}');
      if(url==='api/state'&&opts.method==='PUT'){__puts++;return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:13,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}};}
      return {ok:true,status:200,body:{ok:true,rev:12,token:'t2',username:'caregiver.memory',principal:{userId:'u-care-2',username:'caregiver.memory',roleId:'caregiver'},user:{id:'u-care-2',username:'caregiver.memory',roleId:'caregiver'}}};};`);
    const resumed = await c.run(`SYNC.login('caregiver.memory','synthetic-password','device',{resumeHeldWork:true})`);
    check('the same account can sign in and finish its own save',
      resumed.ok === true && c.run(`__puts===1 && !SYNC.transitionReviewPending() && !SYNC.hasPendingLocal() && DB.db.visits[0].id==='v-memory'`),
      JSON.stringify(resumed.code || ''));
  }

  /* ---- a stale flag protects nothing ----------------------------------- */
  {
    const c = hostedCtx();
    c.run(`${signIn}`);
    c.values.set(FLAG, '1');
    const result = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device')`);
    check('a review flag with nothing held and nothing pending does not block sign-in',
      result.code !== 'work_recovery_required', JSON.stringify(result.code));
    check('and it is cleared rather than left to block the next person',
      !c.values.has(FLAG) && c.run('!SYNC.transitionReviewPending()'));
    check('the earlier work is reported as unrecovered, not assumed saved',
      c.run(`/could not be recovered/.test(SYNC.transitionNotice)`), c.run('SYNC.transitionNotice'));
  }

  /* ---- a confirmed box closes the review without a sign-in ------------- */
  {
    const c = hostedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1'});
      SYNC._json=async()=>{throw new Error('the response was lost');};`);
    await c.run('SYNC.push()');
    c.values.set(FLAG, '1');
    c.run(`SYNC._json=async(url,opts)=>{const b=JSON.parse(opts.body);return {ok:true,status:200,body:{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}};};`);
    const confirmed = await c.run('SYNC.attemptOutbox()');
    check('a recovery check that finds a receipt for every chunk closes the review by itself',
      confirmed === true && !c.values.has(FLAG) && c.run(`!SYNC.transitionReviewPending() && SYNC.heldOutbox()===0`),
      c.run('SYNC.message'));
  }

  /* ---- the review never outlives its work ------------------------------ */
  {
    const c = hostedCtx();
    c.run(`${signIn}`);
    c.values.set(FLAG, '1');
    const cleared = await c.run('SYNC.attemptOutbox()');
    check('a recovery check with no held box clears the review instead of keeping the browser shut',
      cleared === true && !c.values.has(FLAG) && c.run('!SYNC.transitionReviewPending()'));
  }

  /* ---- another person cannot hand over a pending page ---------------- */
  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank();DB.db.meta={snapshotOwner:'chief.synthetic'};DB.db.audit=[];
      AUTH.user={id:'u-chief',username:'chief.synthetic',roleId:'chief'};AUTH.online=true;AUTH.session={token:'chief-token'};
      SYNC.storeToken('chief-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-CHIEF-WORK'});`);
    await c.run(`SESSION.expire('server')`);
    const before=c.box(), page=c.run('JSON.stringify(DB.db.visits)');
    check('involuntary expiry attempts to retain the chief’s work under its owner',
      before && /"username":"chief.synthetic"/.test(before) && c.run(`SYNC.transitionReviewPending() && SYNC.hasPendingLocal()`));
    c.run(`globalThis.__loginRequests=0;SYNC._json=async()=>{__loginRequests++;return {ok:true,body:{ok:true}};};`);
    const blocked=await c.run(`SYNC.login('coord.synthetic','synthetic-password','device')`);
    check('sign-in pauses for an explicit owner check without an unsafe handover option',
      !blocked.ok && blocked.code==='work_recovery_required' && blocked.canResume===true && blocked.canHandover===false);
    check('the message names no private record content', !JSON.stringify(blocked).includes('SYNTHETIC-CHIEF-WORK'));
    const forced=await c.run(`SYNC.login('coord.synthetic','synthetic-password','device',{handover:true})`);
    check('a stale forced handover cannot bypass the guard or contact the host',
      !forced.ok && forced.code==='work_recovery_required' && c.run('__loginRequests===0'));
    check('the held copy and page are both unchanged', c.box()===before && c.run('JSON.stringify(DB.db.visits)')===page);
    check('the owner can still request a recovery check',
      (await c.run(`SYNC.login('chief.synthetic','synthetic-password','device')`)).canResume===true);
  }

  /* ---- an unknown write and page work cannot be handed over either ----- */
  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank();DB.db.meta={snapshotOwner:'chief.synthetic'};
      AUTH.user={id:'u-chief',username:'chief.synthetic',roleId:'chief'};AUTH.online=true;AUTH.session={token:'chief-token'};
      SYNC.storeToken('chief-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'v1',patientId:'p1'});
      SYNC._json=async()=>{throw new Error('the response was lost');};`);
    await c.run('SYNC.push()');
    await c.run(`SESSION.expire('server')`);
    const before=c.box();
    check('an unknown-fate box and page work are both present',
      c.run(`SYNC.heldOutbox()===1 && SYNC.hasPendingLocal() && SYNC.transitionReviewPending()`));
    c.run(`globalThis.__wrongSends=0;SYNC._json=async(url)=>{
      if(url==='api/auth/login')return {ok:true,body:{ok:true,rev:12,token:'other-token',username:'coord.synthetic',principal:{userId:'u-coord',username:'coord.synthetic',roleId:'coordinator'},user:{id:'u-coord',username:'coord.synthetic',roleId:'coordinator'}}};
      if(url==='api/auth/logout')return {ok:true,body:{ok:true}};__wrongSends++;throw Error('must not send');};`);
    const blocked=await c.run(`SYNC.login('coord.synthetic','synthetic-password','device',{resumeHeldWork:true,handover:true})`);
    check('neither a forced check nor a handover opens another account',
      !blocked.ok && blocked.canResume===false && blocked.canHandover===false && c.box()===before && c.run('__wrongSends===0'));
    check('the owner is still offered the check step',
      (await c.run(`SYNC.login('chief.synthetic','synthetic-password','device')`)).canResume===true);
  }

  /* ---- a conflicting box cannot justify discarding page-only work ------ */
  {
    const c=hostedCtx();
    c.ctx.localStorage.setItem('carelink.sync.outbox',JSON.stringify({username:'someone.else',patches:[{c:'visits',id:'other'}]}));
    const old=c.box();
    c.run(`DB.db=DB.blank();DB.db.meta={snapshotOwner:'chief.synthetic'};
      AUTH.user={id:'u-chief',username:'chief.synthetic',roleId:'chief'};AUTH.online=true;AUTH.session={token:'chief-token'};
      SYNC.storeToken('chief-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'v1',patientId:'p1'});`);
    await c.run(`SESSION.expire('server')`);
    const page=c.run('JSON.stringify(DB.db.visits)');
    check('a different owner’s held box is never overwritten', c.box()===old);
    check('the current owner’s separate attempt is retained only in this page',
      c.run(`SYNC._unretainedAttempt.username==='chief.synthetic' && SYNC._outboxBlocked`));
    const forced=await c.run(`SYNC.login('coord.synthetic','synthetic-password','device',{handover:true})`);
    check('a failed retention cannot be turned into a discarded handover',
      !forced.ok && forced.code==='work_recovery_required' && c.box()===old && c.run('JSON.stringify(DB.db.visits)')===page);
    check('no browser-only handover audit claims a safe departure',
      c.run(`!(DB.db.audit||[]).some(a=>a.action==='sync.device_handover')`));
  }

  /* ---- the sign-in screen offers the step ------------------------------ */
  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank();seedOfficial(DB.db,new Date('2026-11-22T00:00:00Z'),{patients:12});
      APPX.screen='login';LOGIN6.tab='signin';
      LOGIN6.error='Sign-in is paused because work from an earlier session is still held in this browser. Nothing is discarded: sign in to have it checked against the shared source.';
      LOGIN6.recovery={username:'caregiver.synthetic',password:'synthetic-password',canResume:true};
      render();`);
    const html = c.run(`document.querySelector('#root').innerHTML || ''`);
    check('the paused screen offers "Sign in and check held work"',
      /data-act="login-resume-held"/.test(html) && /Sign in and check held work/.test(html));
    c.run(`LOGIN6.recovery={username:'caregiver.synthetic',password:'synthetic-password',canResume:false};render();`);
    const noBtn = c.run(`document.querySelector('#root').innerHTML || ''`);
    check('and offers nothing when the work cannot cross a sign-in',
      !/data-act="login-resume-held"/.test(noBtn));

    c.run(`LOGIN6.recovery={username:'caregiver.synthetic',password:'synthetic-password',canResume:true};
      globalThis.__captured=null;
      AUTH.loginOnline=async(username,password,device,opts)=>{__captured={username,password,opts};return {ok:false,code:'work_recovery_required',error:'still held',canResume:true};};`);
    await c.run(`ACTIONS['login-resume-held']()`);
    check('the step re-posts the same credentials with only the held-work flag',
      c.run(`__captured.username==='caregiver.synthetic' && __captured.password==='synthetic-password' && __captured.opts.resumeHeldWork===true`),
      c.run('JSON.stringify(__captured)'));
    check('the flag does not linger on the form after the attempt',
      c.run(`LOGIN6.resumeHeld===false`));
    check('a refusal of that step offers the step again rather than a dead end',
      c.run(`Boolean(LOGIN6.recovery && LOGIN6.recovery.canResume)`));
    c.run(`LOGIN6.recovery={username:'coord.synthetic',password:'synthetic-password',canResume:false,canHandover:true,owner:'chief.synthetic',held:2};
      LOGIN6.handover={owner:'chief.synthetic',held:2};render();`);
    const paused=c.run(`document.querySelector('#root').innerHTML || ''`);
    check('even a stale recovery result cannot offer the unsafe handover',
      !/data-act="login-handover/.test(paused) && !/Sign in on this device anyway/.test(paused));
    c.run(`globalThis.__handoverCalls=0;
      AUTH.loginOnline=async()=>{__handoverCalls++;return {ok:true};};
      ACTIONS['login-handover']();ACTIONS['login-handover-confirm']();`);
    check('a stale handover action does not submit credentials or replace work',
      c.run(`__handoverCalls===0 && LOGIN6.handover===null && !LOGIN6.handoverFlag`));

  }

  console.log(`held-work-signin: ${passed} checks passed`);
})();
