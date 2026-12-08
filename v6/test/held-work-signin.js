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
    check('and says the work belongs to another account, with the handover offered',
      /belongs to another account/.test(blocked.error) && blocked.canHandover === true, blocked.error);

    const refused = await c.run(`SYNC.login('caregiver.other','synthetic-password','device',{resumeHeldWork:true})`);
    check('a different account cannot use the step to take work it did not type',
      !refused.ok && refused.code === 'work_recovery_required', JSON.stringify(refused.code));
    const nonOwnerStep = await c.run(`SYNC.login('caregiver.other','synthetic-password','device')`);
    check('and no check-held-work step is offered to the account that did not type it',
      nonOwnerStep.canResume === false && /belongs to another account/.test(nonOwnerStep.error), nonOwnerStep.error);

    const same = await c.run(`SYNC.login('caregiver.memory','synthetic-password','device')`);
    check('the same account is told the step exists rather than that it is shut out',
      same.canResume === true && /still in this page/.test(same.error), same.error);

    /* The sign-in now finishes the save itself, so the stub must answer like
       the real host: a PUT carries an acknowledgement with an (empty) refusal
       list. */
    c.run(`SYNC.pullFull=async()=>true;SYNC._json=async()=>({ok:true,status:200,body:{ok:true,rev:13,merged:0,rejected:[],token:'t2',username:'caregiver.memory',user:{id:'u-care-2',username:'caregiver.memory',roleId:'caregiver'}}});`);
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

  /* ---- a shared device changes hands ----------------------------------- */
  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank();DB.db.meta={snapshotOwner:'chief.synthetic'};DB.db.audit=[];
      AUTH.user={id:'u-chief',username:'chief.synthetic',roleId:'chief'};AUTH.online=true;
      SYNC.storeToken('chief-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'v1',patientId:'p1',notes:'SYNTHETIC-CHIEF-WORK'});
      SYNC._json=async()=>({ok:true,status:200,body:{ok:true}});SYNC.logout();`);
    c.run('AUTH.user=null;');
    check('the device is left with unsaved work from the chief and no held copy',
      c.run(`SYNC.transitionReviewPending() && SYNC.heldOutbox()===0 && SYNC.hasPendingLocal() && SYNC.pageWorkOwner()==='chief.synthetic'`));

    const blocked = await c.run(`SYNC.login('coord.synthetic','synthetic-password','device')`);
    check('a coordinator on that device is told what is happening, and is offered the handover',
      !blocked.ok && blocked.code === 'work_recovery_required' && blocked.canResume === false &&
      blocked.canHandover === true && blocked.owner === 'chief.synthetic', JSON.stringify(blocked).slice(0, 200));
    check('the pause names the owner rather than an administrator who cannot reach the browser',
      /belongs to another account/.test(blocked.error) && !/contact an authorized administrator/.test(blocked.error), blocked.error);
    check('and it does not leak the held content', !/SYNTHETIC-CHIEF-WORK/.test(JSON.stringify(blocked)));

    c.run(`SYNC.pullFull=async()=>true;SYNC._json=async()=>({ok:true,status:200,body:{ok:true,rev:13,token:'coord-token',username:'coord.synthetic',user:{id:'u-coord',username:'coord.synthetic',roleId:'coordinator'}}});`);
    const handed = await c.run(`SYNC.login('coord.synthetic','synthetic-password','device',{handover:true})`);
    check('the handover signs the next person in', handed.ok === true, JSON.stringify(handed.code || ''));
    const box = c.box() || '';
    check("the chief's work is kept in this browser under the chief's account",
      /"username":"chief.synthetic"/.test(box) && /SYNTHETIC-CHIEF-WORK/.test(box), box.slice(0, 120));
    check('and it is recorded as not applied rather than possibly saved',
      /"refused":true/.test(box));
    check('the handover is written into the audit trail with what was left',
      c.run(`JSON.stringify((DB.db.audit||[]).filter(a=>a.action==='sync.device_handover').map(a=>a.detail))`).includes('chief.synthetic'),
      c.run(`JSON.stringify((DB.db.audit||[]).filter(a=>a.action==='sync.device_handover').map(a=>a.detail))`));
    check('the new session starts from the shared record, not the previous page',
      c.run(`(DB.db.visits||[]).length===0 && JSON.stringify(SYNC.handoverRecord).includes('"kept":1')`));
    check('the review is closed now that the page no longer holds that work',
      c.run(`!SYNC.transitionReviewPending()`));
    check('and the summary says nothing was discarded when it was all kept',
      c.run(`SYNC.handoverRecord.discarded===0 && /nothing discarded/.test((DB.db.audit||[]).filter(a=>a.action==='sync.device_handover')[0].detail)`));
  }

  /* ---- a box plus page work belonging to somebody else ------------------ */
  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank();DB.db.meta={snapshotOwner:'chief.synthetic'};
      AUTH.user={id:'u-chief',username:'chief.synthetic',roleId:'chief'};SYNC.storeToken('chief-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'v1',patientId:'p1'});
      SYNC._json=async()=>{throw new Error('the response was lost');};`);
    await c.run('SYNC.push()');
    await c.run(`SYNC._json=async()=>({ok:true,status:200,body:{ok:true}});SYNC.logout();AUTH.user=null;`);
    check('an unknown-fate box and page work are both present',
      c.run(`SYNC.heldOutbox()===1 && SYNC.hasPendingLocal() && SYNC.transitionReviewPending()`));
    const blocked = await c.run(`SYNC.login('coord.synthetic','synthetic-password','device')`);
    check('another account cannot use the check step to walk past work it did not type',
      !blocked.ok && blocked.canResume === false && blocked.canHandover === true, JSON.stringify(blocked).slice(0, 160));
    const resumedByOther = await c.run(`SYNC.login('coord.synthetic','synthetic-password','device',{resumeHeldWork:true})`);
    check('and forcing that step does not open the door either',
      !resumedByOther.ok && resumedByOther.code === 'work_recovery_required');
    const owner = await c.run(`SYNC.login('chief.synthetic','synthetic-password','device')`);
    check('the owner is still offered the check step for their own box',
      owner.canResume === true, JSON.stringify(owner.canResume));
  }

  /* ---- a handover that cannot keep the page's work says so ------------- */
  {
    const c = hostedCtx();
    c.run(`DB.db=DB.blank();DB.db.meta={snapshotOwner:'chief.synthetic'};DB.db.audit=[];
      AUTH.user={id:'u-chief',username:'chief.synthetic',roleId:'chief'};SYNC.storeToken('chief-token');SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
      DB.db.visits.push({id:'v1',patientId:'p1'});SYNC._json=async()=>({ok:true,status:200,body:{ok:true}});SYNC.logout();AUTH.user=null;`);
    /* A box that belongs to somebody else cannot be replaced; the page's work
       then has nowhere to go, and that must be counted, not glossed. */
    c.ctx.localStorage.setItem('carelink.sync.outbox', JSON.stringify({ username:'someone.else', patches:[{c:'visits',id:'other'}] }));
    c.run(`SYNC.pullFull=async()=>true;SYNC._json=async()=>({ok:true,status:200,body:{ok:true,rev:13,token:'coord-token',username:'coord.synthetic',user:{id:'u-coord',username:'coord.synthetic',roleId:'coordinator'}}});`);
    const handed = await c.run(`SYNC.login('coord.synthetic','synthetic-password','device',{handover:true})`);
    check('a handover still goes through when the box cannot take the work', handed.ok === true);
    check('the other account\'s box is untouched', /someone\.else/.test(c.box() || ''));
    check('and the discarded work is counted in the record and the audit',
      c.run(`SYNC.handoverRecord.discarded===1 && /could not be kept and were discarded/.test((DB.db.audit||[]).filter(a=>a.action==='sync.device_handover')[0].detail)`),
      c.run('JSON.stringify(SYNC.handoverRecord)'));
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
      LOGIN6.handover=null;render();`);
    const paused = c.run(`document.querySelector('#root').innerHTML || ''`);
    check('a device whose work belongs to another account offers the handover, not a dead end',
      /data-act="login-handover"/.test(paused) && /Sign in on this device anyway/.test(paused));
    c.run(`ACTIONS['login-handover']();`);
    const panel = c.run(`document.querySelector('#root').innerHTML || ''`);
    check('the panel names the owner and what is held before anything is replaced',
      /data-act="login-handover-confirm"/.test(panel) && /chief\.synthetic/.test(panel) && /2 changes are already held/.test(panel),
      String(panel.match(/data-login-handover[\s\S]{0,220}/)));
    check('and it says the next session starts from the shared record',
      /starts from the shared record/.test(panel));
    c.run(`ACTIONS['login-handover-cancel']();`);
    check('cancelling leaves the sign-in where it was', c.run(`LOGIN6.handover===null && !LOGIN6.handoverFlag`));

    c.run(`globalThis.__handoverOpts=null;
      AUTH.loginOnline=async(username,password,device,opts)=>{__handoverOpts={username,opts};return {ok:false,code:'work_recovery_required',error:'x',canHandover:true};};
      LOGIN6.recovery={username:'coord.synthetic',password:'synthetic-password',canResume:false,canHandover:true,owner:'chief.synthetic',held:2};
      ACTIONS['login-handover']();`);
    await c.run(`ACTIONS['login-handover-confirm']()`);
    check('the confirm step re-posts the same credentials with only the handover flag',
      c.run(`__handoverOpts.username==='coord.synthetic' && __handoverOpts.opts.handover===true && __handoverOpts.opts.resumeHeldWork===false`),
      c.run('JSON.stringify(__handoverOpts)'));
    check('the flag does not linger on the form', c.run(`LOGIN6.handoverFlag===false`));
  }

  console.log(`held-work-signin: ${passed} checks passed`);
})();
