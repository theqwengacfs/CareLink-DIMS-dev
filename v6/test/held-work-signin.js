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
const signIn = `DB.db=DB.blank();AUTH.user={id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'};
  SYNC.storeToken('synthetic-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;`;
const refusedPush = `SYNC._json=async()=>({ok:true,status:200,body:{rev:13,merged:0,rejected:[{index:0,c:'visits',id:'v1',reason:'clinical_history_retained'}]}});`;
const loginOk = (receiptKnown) => `SYNC.pullFull=async()=>true;SYNC._json=async(url)=>String(url).includes('state/receipt')
  ? {ok:true,status:200,body:{ok:true,known:${receiptKnown}}}
  : {ok:true,status:200,body:{ok:true,rev:13,token:'synthetic-token-2',username:'caregiver.synthetic',user:{id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'}}};`;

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
    await c.run(`SYNC._json=async()=>({ok:true,status:200,body:{ok:true}});SYNC.logout()`);
    check('signing out over refused work still warns the next session',
      c.values.has(FLAG) && c.run('SYNC.transitionReviewPending()'));
    const before = c.box();
    const result = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device')`);
    check('but that warning does not block the sign-in it was raised for',
      result.code !== 'work_recovery_required', JSON.stringify(result.code));
    check('the refused work is still held, byte for byte, after the sign-in',
      before && c.box() === before && c.run('SYNC.heldOutbox()===1'));
    check('and the person is told it was not applied, not that it may be confirmed',
      c.run(`/not applied by the shared source/.test(SYNC.transitionNotice)`) &&
      !c.run(`/may not be confirmed/.test(SYNC.transitionNotice)`), c.run('SYNC.transitionNotice'));
  }

  /* ---- an ended session with unsaved work ------------------------------- */
  {
    const c = hostedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-EXPIRED'});
      SYNC._json=async()=>({ok:false,status:401,body:{ok:false,code:'session_expired',error:'Your session ended. Sign in again.'}});`);
    await c.run('SYNC.push()');
    check('a save that ends the session holds the work and knows it was not applied',
      c.run(`SYNC.heldOutbox()===1 && SYNC.loadOutbox().refused===true && !SYNC._unknownPushOutcome && !SYNC.transitionReviewPending()`), c.run('SYNC.label()'));
    await c.run(`SYNC._json=async()=>({ok:true,status:200,body:{ok:true}});SYNC.logout()`);
    const before = c.box();
    const result = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device')`);
    check('an ended session does not shut the browser out of its own account',
      result.code !== 'work_recovery_required', JSON.stringify(result.code));
    check('the work is still held exactly as it was', before && c.box() === before);
    check('and it is described as not applied, not as possibly saved',
      c.run(`/not applied by the shared source/.test(SYNC.transitionNotice)`), c.run('SYNC.transitionNotice'));
  }

  /* ---- genuinely unknown work crosses the sign-in and is checked ------- */
  {
    const c = hostedCtx();
    c.run(`${signIn}DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-UNKNOWN'});
      SYNC._json=async()=>{throw new Error('the response was lost');};`);
    await c.run('SYNC.push()');
    check('a lost response is an unknown outcome, and is held with that fact',
      c.run(`SYNC._unknownPushOutcome && SYNC.loadOutbox().unknownOutcome===true && SYNC.heldOutbox()===1`));
    await c.run(`SYNC._json=async()=>({ok:true,status:200,body:{ok:true}});SYNC.logout()`);
    const blocked = await c.run(`SYNC.login('caregiver.synthetic','synthetic-password','device')`);
    check('sign-in is paused for work whose fate is genuinely unknown',
      !blocked.ok && blocked.code === 'work_recovery_required' && blocked.canResume === true, JSON.stringify(blocked.code));
    check('the pause says the work is held, so it reads as recoverable rather than lost',
      /still held in this browser/.test(blocked.error), blocked.error);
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
    await c.run(`SYNC._json=async()=>({ok:true,status:200,body:{ok:true}});SYNC.logout()`);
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
    check('unsaved work in this page still pauses a sign-in to a different account',
      !blocked.ok && blocked.code === 'work_recovery_required' && blocked.canResume === false, JSON.stringify(blocked.code));
    check('and says why another account cannot take it',
      /cannot be carried to another account/.test(blocked.error), blocked.error);

    const refused = await c.run(`SYNC.login('caregiver.other','synthetic-password','device',{resumeHeldWork:true})`);
    check('a different account cannot use the step to take work it did not type',
      !refused.ok && refused.code === 'work_recovery_required', JSON.stringify(refused.code));
    const nonOwnerStep = await c.run(`SYNC.login('caregiver.other','synthetic-password','device')`);
    check('the pause offers the step to the account the work belongs to',
      /still in this page/.test(nonOwnerStep.error) === false && nonOwnerStep.canResume === false);

    const same = await c.run(`SYNC.login('caregiver.memory','synthetic-password','device')`);
    check('the same account is told the step exists rather than that it is shut out',
      same.canResume === true && /still in this page/.test(same.error), same.error);

    c.run(`SYNC.pullFull=async()=>true;SYNC._json=async()=>({ok:true,status:200,body:{ok:true,rev:13,token:'t2',username:'caregiver.memory',user:{id:'u-care-2',username:'caregiver.memory',roleId:'caregiver'}}});`);
    const resumed = await c.run(`SYNC.login('caregiver.memory','synthetic-password','device',{resumeHeldWork:true})`);
    check('the same account can sign in and finish its own save',
      resumed.ok === true && c.run(`!SYNC.transitionReviewPending() && DB.db.visits[0].id==='v-memory'`),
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
    c.run(`SYNC._json=async()=>({ok:true,status:200,body:{ok:true,known:true}});`);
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
  }

  console.log(`held-work-signin: ${passed} checks passed`);
})();
