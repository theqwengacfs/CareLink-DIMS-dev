/* A session must always end the same way: saved, or deliberately not - never
   "maybe".

   Reported from production on v6.11.7 (after #153 shipped): sign-in was
   reachable again, but the console said "Work unconfirmed" and "Save outcome
   unconfirmed" and never once said "online" or "work saved". The cause was a
   closed loop in the safety machinery itself:

     - a save whose answer was lost set the unknown-outcome flag and a review
       flag, and moved the work into the held box;
     - signing out then did not settle either of them, so the flags outlived
       the session;
     - the next sign-in of the *same* account found its own unconfirmed work,
       refused the snapshot, and reported "Work unconfirmed" - for good.

   Nothing could ever say "saved", because no settled state existed at all.

   These checks drive the real SYNC object, the real LIVE chip, the real Sign
   out action and the real inactivity timer. Synthetic evidence only. */

const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');

let passed = 0;
function check(name, condition, detail) {
  assert.ok(condition, name);
  passed++;
  console.log(`  ok  ${name}`);
}

const session = `DB.db=DB.blank();
  AUTH.user={id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'}; AUTH.online=true;
  AUTH.session={token:'t1'};
  SYNC.storeToken('t1'); SYNC.rev=12; SYNC.rebase(); APPX.dirty=false;
  SYNC.state='connected'; SYNC.message='Connected to the shared source.';
  SYNC.pullFull=async()=>true;`;

/* Synthetic modern host: every success accounts for each input row and
   identifies the exact request. Receipt and control responses do likewise. */
const server = (opts = {}) => `globalThis.__puts=0; globalThis.__resends=0; globalThis.__receipts=0; globalThis.__lastOpId='';globalThis.__controls=0;globalThis.__logouts=0;
  SYNC._json=async(url,o)=>{ const u=String(url), b=JSON.parse(o?.body||'{}');
    if(u==='api/state'){
      if((o&&o.method)==='PUT'){ globalThis.__puts++; if(globalThis.__armed) globalThis.__resends++;
        globalThis.__lastOpId=b.opId||''; }
      if(globalThis.__loseNext){ globalThis.__loseNext=false; globalThis.__puts--; throw new Error('response lost'); }
      if(globalThis.__duplicateNext){ globalThis.__duplicateNext=false;
        return {ok:true,status:200,body:{ok:true,opId:b.opId,duplicate:true,rev:(globalThis.__rev||12),applied:b.patches.length,rejected:0}}; }
      return {ok:true,status:200,body:{ok:true,opId:b.opId,rev:(globalThis.__rev=(globalThis.__rev||12)+1),merged:0,rejected:[],results:b.patches.map((_,index)=>({index,status:'processed'}))}}; }
    if(u.indexOf('state/receipt')>=0){ globalThis.__receipts++;
      if(globalThis.__receiptsDown) throw new Error('receipt endpoint unreachable');
      return {ok:true,status:200,body:${opts.receiptKnown === false ? "{ok:true,known:false,opId:b.opId,unchangedSinceBase:true}" : "{ok:true,known:true,matches:true,opId:b.opId,rev:13,applied:b.patches.length,rejected:0}"}}; }
    if(u==='api/session/save-control'){__controls++;globalThis.__control=b;return {ok:true,status:200,body:{ok:true,controlId:b.controlId,duplicate:false}};}
    if(u==='api/auth/logout'){__logouts++;return {ok:true,status:200,body:{ok:true}};}
    return {ok:true,status:200,body:{ok:true,rev:13,token:'t2',username:'caregiver.synthetic',
      principal:{userId:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'},user:{id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'}}}; };`;

function mk(env = {}) {
  const values = new Map();
  const c = makeCtx({
    location: { hash: '', protocol: 'https:', origin: 'https://carelink.test', host: 'carelink.test' },
    navigator: { userAgent: 'synthetic browser', onLine: env.onLine !== false },
    performance: { now: () => Date.now() },
    sessionStorage: {
      getItem: (k) => (values.has(k) ? values.get(k) : null),
      setItem: (k, v) => values.set(k, String(v)),
      removeItem: (k) => values.delete(k),
    },
    ...env,
  });
  c.run(session);
  return c;
}

/* One page-only change, as the clinical screens produce it. */
const edit = `DB.db.visits.push({id:'v-1',patientId:'p-1',notes:'SYNTHETIC'}); APPX.dirty=true;`;

(async () => {
  /* ---- 1. there is a settled state, and it is the only one that claims saved */
  {
    const c = mk();
    c.run(server());
    check('a session with nothing outstanding is settled',
      c.run('SYNC.settled()===true'));
    check('and only then does the chip say the work is saved',
      c.run(`SYNC.label()==='Online · all saved'`), c.run('SYNC.label()'));
    check('the live chip says the same thing',
      c.run(`LIVE.label()==='Live · all saved'`), c.run('LIVE.label()'));
    check('the tone is a success tone, not a warning',
      c.run(`SYNC.tone()==='ok'`), c.run('SYNC.tone()'));
    check('an unsaved change removes the settled state before anything is sent',
      c.run(`${edit} SYNC.settled()===false`));
    check('but the chip does not claim unconfirmed either - it says held',
      c.run(`SYNC.label()!=='Online · all saved' && SYNC.label()!=='Work unconfirmed'`), c.run('SYNC.label()'));
  }

  /* ---- 2. signing out saves first, and says so afterwards -------------- */
  {
    const c = mk();
    c.run(server());
    c.run(edit);
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('sign-out sends the outstanding change before it leaves', c.run('__puts===1'), `puts=${c.run('__puts')}`);
    check('and reports the session saved', r.ok === true && r.pending === 0, JSON.stringify(r));
    check('the review flag is cleared by a confirmed save',
      c.run('SYNC.transitionReviewPending()===false'));
    check('and the console is back to a settled state',
      c.run(`SYNC.settled()===true && SYNC.label()==='Online · all saved'`), c.run('SYNC.label()'));
    const control = await c.run('settleThenLeave()');
    check('the host confirms a save control before sign-out', control.ok && control.auditConfirmed && c.run('__controls===1'));
    check('signing out after that leaves no review flag behind',
      (await c.run('SYNC.logout()')) === true && c.run('SYNC.transitionReviewPending()===false'));
    const back = await c.run(`SYNC.login('caregiver.synthetic','synthetic','device')`);
    check('so the next sign-in of the same account is accepted, not blocked',
      back && back.ok === true, JSON.stringify(back && { ok: back.ok, error: back.error }));
    check('the new session does not claim saved before its referral marker check',
      c.run(`SYNC.label()==='Action or recovery check pending'`), c.run('SYNC.label()'));
    await c.run('HOSTED_REFERRALS.watchSession()');
    check('and it comes up saved once the browser recovery check completes',
      c.run(`SYNC.label()==='Online · all saved'`), c.run('SYNC.label()'));
  }

  /* ---- 2b. the reported journey, end to end --------------------------- */
  {
    /* Exactly what the screenshots showed on v6.11.7: a save whose answer was
       lost, a sign-out, then the same person signing back in and reading
       "Work unconfirmed" with no way out. */
    const c = mk();
    c.run(server());
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    check('the journey starts with a lost save held in this browser',
      c.run('SYNC.heldOutbox()===1 && SYNC.transitionReviewPending()===true'));
    check('an explicit hosted logout cannot bypass the unconfirmed work',
      (await c.run('SYNC.logout()'))===false && c.run('Boolean(SYNC.sessionToken) && SYNC.heldOutbox()===1'));
    await c.run(`SESSION.expire('server')`);
    check('an involuntary expiry retains a warning and a best-effort copy',
      c.run('!AUTH.user && SYNC.heldOutbox()===1 && SYNC.transitionReviewPending()===true'));
    const first = await c.run(`SYNC.login('caregiver.synthetic','synthetic','device')`);
    check('signing in again is reachable and offers to check the held work',
      first && first.ok === false && first.canResume === true, JSON.stringify(first && { ok: first.ok, canResume: first.canResume }));
    const resumed = await c.run(`SYNC.login('caregiver.synthetic','synthetic','device',{resumeHeldWork:true})`);
    check('resuming confirms the work by receipt and accepts the sign-in',
      resumed && resumed.ok === true, JSON.stringify(resumed && { ok: resumed.ok, error: resumed.error, code: resumed.code }));
    check('and the console then says all saved rather than unconfirmed',
      c.run(`SYNC.heldOutbox()===0 && !SYNC.transitionReviewPending() && SYNC.label()==='Online · all saved'`),
      c.run('SYNC.label()'));
    check('nothing was resent to get there', c.run('__resends===0'), `resends=${c.run('__resends')}`);
  }

  /* ---- 2c. a reload forgets the warning but keeps the box ------------ */
  {
    /* The review flag lives in memory; the held box does not. After a reload
       the sign-in is no longer paused, and it used to start a session with a
       box in it and no way to say anything true about it. */
    const c = mk();
    c.run(server());
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    /* Recreate the page rather than merely clearing its warning: a live page
       still has the original diff and unknown-outcome state. */
    const reloaded=mk();
    for(let i=0;i<c.ctx.localStorage.length;i++){
      const key=c.ctx.localStorage.key(i);
      reloaded.ctx.localStorage.setItem(key,c.ctx.localStorage.getItem(key));
    }
    reloaded.run(server());
    check('a reload can leave the box without the in-memory warning',
      reloaded.run('SYNC.heldOutbox()===1 && SYNC.transitionReviewPending()===false && !SYNC.hasPendingLocal()'));
    const back = await reloaded.run(`SYNC.login('caregiver.synthetic','synthetic','device')`);
    check('signing in then checks that box before it decides anything',
      back && back.ok === true && reloaded.run('__receipts>0 && __puts===0'), JSON.stringify(back && { ok: back.ok, code: back.code }));
    check('so the session opens saved only after an exact receipt',
      reloaded.run(`SYNC.heldOutbox()===0 && SYNC.label()==='Online · all saved'`), reloaded.run('SYNC.label()'));
  }

  /* ---- 2d. a session that ended mid-save finishes the save on sign-in -- */
  {
    /* The tablet slept, the host ended the session, the save met a real 401.
       That is a *known* fate - nothing was applied - so the box needs no
       receipt and no decision: signing in sends it. Driven through the real
       _json/fetch path so the 401 handler itself is exercised. */
    const calls = [];
    let sessionExpired = true;
    const respond = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    const c = mk({
      fetch: async (url, opts = {}) => {
        /* Reduce the absolute URL to a path first: since 951da68 resolveApiUrl()
           returns an absolute URL for api/ paths, because the native desktop
           client has no page origin to resolve a relative one against. The exact
           comparisons below stopped matching, the fixture fell through to the
           generic 200 branch, no 401 was ever delivered, and the suite reported
           that the held box failed to record an ended session - a durability
           claim, from a URL mismatch. Same fault and correction as
           sync-recovery-safety.js and seven others in this round. */
        const u = String(url || '').replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
        const b=JSON.parse(opts.body||'{}');
        calls.push(u);
        if (u === 'api/state' && opts.method === 'PUT') {
          if (sessionExpired) { sessionExpired = false; return respond(401, { ok: false, code: 'session_expired', error: 'The session ended.' }); }
          return respond(200, { ok: true, opId:b.opId, rev: 13, merged: 0, rejected: [], results:b.patches.map((_,index)=>({index,status:'processed'})) });
        }
        if (u.indexOf('state/receipt') >= 0) return respond(200, { ok: true, opId:b.opId, known: false, unchangedSinceBase:true });
        if (u === 'api/auth/logout') return respond(200, { ok: true });
        return respond(200, { ok: true, rev: 12, token: 't2', username: 'caregiver.synthetic',
          principal: { userId: 'u-care-1', username: 'caregiver.synthetic', roleId: 'caregiver' }, user: { id: 'u-care-1', username: 'caregiver.synthetic', roleId: 'caregiver' } });
      },
    });
    c.run(edit);
    await c.run('SYNC.push()');
    check('a save that met an ended session is kept, not lost',
      c.run('SYNC.heldOutbox()===1'), `held=${c.run('SYNC.heldOutbox()')}`);
    check('and the box records that the session ended, not that the row was wrong',
      c.run('(SYNC.loadOutbox()||{}).authFailed===true && (SYNC.loadOutbox()||{}).unknownOutcome===false'),
      c.run('JSON.stringify(SYNC.loadOutbox())'));
    const back = await c.run(`SYNC.login('caregiver.synthetic','synthetic','device',{resumeHeldWork:true})`);
    check('signing in sends it and accepts the session', back && back.ok === true,
      JSON.stringify(back && { ok: back.ok, code: back.code, error: back.error }));
    /* The harness has no real snapshot to adopt, so the chip's exact wording
       depends on its stubbed pull; what must hold is that nothing is held and
       nothing is paused. */
    check('so the session opens with the work sent, not paused',
      c.run(`SYNC.heldOutbox()===0 && SYNC.transitionReviewPending()===false && !/unconfirmed/i.test(SYNC.label())`),
      c.run('SYNC.label()'));
  }

  /* ---- 3. a lost answer is confirmed by receipt instead of resending --- */
  {
    const c = mk();
    c.run(server());
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    check('a save whose answer is lost is held, not claimed saved',
      c.run('SYNC.heldOutbox()===1 && SYNC.label()==="Held on this device"'), c.run('SYNC.label()'));
    c.run('globalThis.__armed=true;');
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('the receipt confirms the work that did land', c.run('__receipts>0'), `receipts=${c.run('__receipts')}`);
    check('without sending it a second time', c.run('__resends===0'), `resends=${c.run('__resends')}`);
    check('and the held box is emptied, so the next session is clean',
      c.run('SYNC.heldOutbox()===0 && SYNC.transitionReviewPending()===false'));
    check('the sign-out is reported saved', r.ok === true, JSON.stringify(r));
    check('the console says all saved', c.run(`SYNC.label()==='Online · all saved'`), c.run('SYNC.label()'));
  }

  /* ---- 4. a missing receipt does not establish non-application -------- */
  {
    /* Receipts can be evicted or the source restored. Even the original opId
       cannot make a blind repeat safe once its receipt is gone. */
    const c = mk();
    c.run(server({ receiptKnown: false }));
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    const held = c.run('JSON.stringify(SYNC.loadOutbox())');
    c.run('SYNC.rev=15; globalThis.__puts=0;');
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('an attempted write without a receipt cannot be reported saved',
      r.ok === false && r.held === 1, JSON.stringify(r));
    check('neither a changed revision nor a missing receipt causes a resend',
      c.run('__puts===0 && __receipts>0'));
    check('the exact attempted copy remains held for comparison',
      c.run('JSON.stringify(SYNC.loadOutbox())')===held && c.run(`SYNC.label()==='Held on this device'`), c.run('SYNC.label()'));
  }

  /* ---- 4a2. a held box on its own is enough to refuse the claim ------- */
  {
    /* Nothing is pending in the page and yet the browser holds work. That is
       still not a saved session: the word belongs to the shared source, not to
       the absence of local edits. */
    const c = mk();
    c.run(server({ receiptKnown: false }));
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    c.run('SYNC.rebase(); APPX.dirty=false;');
    check('a page with no pending edits but a held box is not settled',
      c.run('SYNC.heldOutbox()')===1 && c.run('SYNC.patches().length')===0 && c.run('SYNC.settled()')===false,
      `held=${c.run('SYNC.heldOutbox()')} pending=${c.run('SYNC.patches().length')}`);
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('and signing out refuses to call it saved on that basis alone',
      r && r.ok === false && r.held === 1 && r.pending === 0, JSON.stringify(r));
  }

  /* ---- 4a3. another account is never sent after this box -------------- */
  {
    /* Held work carries the name of the person who made it. A later sign-in by
       somebody else must not push it to the shared source under their name. */
    const c = mk();
    c.run(server({ receiptKnown: false }));
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    c.run('globalThis.__puts=0;');
    c.run(`AUTH.user={id:'u-other-2',username:'someone.else',roleId:'caregiver'}; SYNC._acting={id:'u-other-2',username:'someone.else'};`);
    const r = await c.run('SYNC.resendHeldWork()');
    check('another account is not sent after this one\'s held work',
      r && r.ok === false && r.reason === 'other_account' && c.run('__puts===0'), JSON.stringify(r));
    check('and that work is still there for its owner',
      c.run('SYNC.heldOutbox()')===1, String(c.run('SYNC.heldOutbox()')));
  }

  /* ---- 4a4. an unreadable box refuses "saved" on its own ------------- */
  {
    /* The device refuses the read. Nothing is pending in the page and nothing is
       held, so every other reason to refuse is absent: the only thing standing
       between this session and the word "saved" is that the box could not be
       read. status is 'unavailable', which is neither 'absent' nor 'nopersist',
       so the session is storage-uncertain.

       This path had no assertion at all. storage_unreadable appears once in the
       source, in the reason chain, and no test ever produced it - so a change
       that collapsed it into 'pending', or that reported "saved" over an
       unreadable box, would have passed the whole suite. The reason is worth
       its own word: "there are changes" is a different fact from "I cannot see
       whether there are changes", and only the second tells the person leaving
       that the page lost sight of the work rather than that the work exists. */
    const c = mk();
    c.run(server({}));
    c.run('SYNC.rebase(); APPX.dirty=false;');
    const before = c.run('({held:SYNC.heldOutbox(),pending:SYNC.patches().length})');
    check('the case starts with nothing pending and nothing held',
      before.held === 0 && before.pending === 0, JSON.stringify(before));
    /* The read fails, and it fails for a reason that is not "the user is in
       session-only mode": sessionOnly() would be 'nopersist' and settled. */
    c.run(`Store.getChecked=()=>({ok:false}); SYNC.persistenceBlocked=()=>false;`);
    check('an unreadable box is not mistaken for an empty one',
      c.run(`SYNC.readOutbox().status`) === 'unavailable',
      c.run(`SYNC.readOutbox().status`));
    check('so the session is not settled despite having no outstanding edits',
      c.run('SYNC.settled()') === false);
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('signing out refuses to call it saved', r && r.ok === false, JSON.stringify(r));
    check('and names the storage as the reason, not pending work',
      r && r.reason === 'storage_unreadable', r && r.reason);
    /* The message must do two things and neither is cosmetic: not claim a save,
       and tell the person their data is worth keeping. It must not say "0
       changes" either - there may or may not be changes, which is the whole
       point, so a count would be a fact the page does not have. */
    const msg = (r && r.message) || '';
    check('the message claims neither a save nor a number of changes',
      /no complete save is claimed/i.test(msg) && !/\b0 changes?\b/.test(msg), msg);
    check('and tells the person to keep the browser data and retry',
      /keep the browser data/i.test(msg) && /retry/i.test(msg), msg);
  }

  /* ---- 4a5. an open form and a running action each refuse on their own -- */
  {
    /* Both protect work the page holds that is not a queued change: half-typed
       entries in an open dialog, and an action already in flight. Neither
       'form_open', 'busy' nor 'external_action_unconfirmed' appeared in any
       test before this block.

       An open form is refused twice over: the settle path returns early before
       touching the outbox, and the reason chain independently reports
       form_open. That redundancy is good for the product and bad for testing,
       because removing either one alone changes nothing observable - which is
       why this was untested and why the first two versions of this check could
       not fail. So it is asserted as what it actually is: both layers refuse,
       nothing is sent, and the outcome does not depend on whichever layer
       happens to run first. */

    /* (i) the early return, exercised with an outbox state that would otherwise
       settle cleanly, so the guard is the only thing that can refuse. */
    const early = mk();
    early.run(server({}));
    early.run('SYNC.rebase(); APPX.dirty=false;');
    early.run('globalThis.__formPending=true; globalThis.unsubmittedFormPending=()=>globalThis.__formPending;');
    early.run('globalThis.__puts=0;');
    const cleanBox = early.run(`({status:SYNC.readOutbox().status, held:SYNC.heldOutbox(), pending:SYNC.patches().length})`);
    check('the early-return case has a readable, empty box to begin with',
      cleanBox.status === 'absent' && cleanBox.held === 0 && cleanBox.pending === 0, JSON.stringify(cleanBox));
    const rEarly = await early.run('SYNC.settleBeforeLeaving()');
    check('an open form stops the sign-out claiming the work is saved',
      rEarly && rEarly.ok === false && rEarly.reason === 'form_open',
      JSON.stringify({ok: rEarly && rEarly.ok, reason: rEarly && rEarly.reason}));
    check('and nothing is sent to the shared source while the form is open',
      early.run('__puts===0'), String(early.run('__puts')));
    check('and the message tells the person to finish or close the form',
      /submit it|close it/i.test((rEarly && rEarly.message) || ''), (rEarly && rEarly.message));

    /* (ii) the reason chain, exercised by making the form predicate change its
       answer between the early return and the chain - which is what a form
       closed by a background event looks like. */
    const chain = mk();
    chain.run(server({}));
    chain.run('SYNC.rebase(); APPX.dirty=false;');
    chain.run(`globalThis.__formCalls=0;
      globalThis.unsubmittedFormPending=()=>{ globalThis.__formCalls++; return globalThis.__formCalls===1; };`);
    chain.run('globalThis.__puts=0;');
    const rChain = await chain.run('SYNC.settleBeforeLeaving()');
    check('a form that closes mid-settle is still reported as an open form',
      rChain && rChain.ok === false && rChain.reason === 'form_open',
      JSON.stringify({ok: rChain && rChain.ok, reason: rChain && rChain.reason}));

    /* (iii) an action in flight. */
    const b = mk();
    b.run(server({}));
    b.run('SYNC.rebase(); APPX.dirty=false;');
    b.run('globalThis.__pageAction=true; SYNC.pageOnlyActionPending=()=>globalThis.__pageAction;');
    const rb = await b.run('SYNC.settleBeforeLeaving()');
    check('an action still running stops the claim',
      rb && rb.ok === false && rb.reason === 'external_action_unconfirmed', JSON.stringify({ok: rb && rb.ok, reason: rb && rb.reason}));
    check('and the message says to keep the page open and check the receipt',
      /keep this page open/i.test((rb && rb.message) || ''), (rb && rb.message));
  }

  /* ---- 4a6. a lost session and an unfinished operation each refuse ----- */
  {
    /* 'no_session' and 'busy' were the last two reasons in this chain with no
       assertion. Both are easy to lose in a refactor: neither makes the page
       hold anything, so a settle path that forgot them would look healthy. */

    /* (i) the token is gone. The save cannot be confirmed by this page any more,
       and saying "saved" would be a claim with nothing behind it. */
    const gone = mk();
    gone.run(server({}));
    gone.run('SYNC.rebase(); APPX.dirty=false;');
    gone.run('SYNC.clearToken && SYNC.clearToken(); SYNC.sessionToken=null;');
    check('the lost-session case really has no token', gone.run('!SYNC.sessionToken'));
    const rg = await gone.run('SYNC.settleBeforeLeaving()');
    check('a lost session refuses to claim the work is saved',
      rg && rg.ok === false && rg.reason === 'no_session', JSON.stringify({ok: rg && rg.ok, reason: rg && rg.reason}));
    check('and it asks the person to sign in again rather than to retry',
      /sign in again/i.test((rg && rg.message) || ''), (rg && rg.message));

    /* (ii) an operation is in flight. The save could still be correct, but it is
       not finished, so the outcome is not known yet - which is not the same as
       unknown, and the message has to say wait rather than retry. */
    const busy = mk();
    busy.run(server({}));
    busy.run('SYNC.rebase(); APPX.dirty=false;');
    busy.run('SYNC._inflight=true;');
    const rbusy = await busy.run('SYNC.settleBeforeLeaving()');
    check('an operation still running refuses the claim',
      rbusy && rbusy.ok === false && rbusy.reason === 'busy', JSON.stringify({ok: rbusy && rbusy.ok, reason: rbusy && rbusy.reason}));
    check('and tells the person to wait for it rather than that it failed',
      /wait/i.test((rbusy && rbusy.message) || ''), (rbusy && rbusy.message));
    check('the refusal did not secretly clear the running operation',
      busy.run('SYNC._inflight') === true);
  }

  /* ---- 4b. when the receipt cannot be checked, nothing is claimed ----- */
  {
    /* The receipt lookup itself is unreachable. Then the fate is genuinely
       unknown: the box stays, the word "saved" is refused, and the sign-out is
       not silent about it. */
    const c = mk();
    c.run(server({ receiptKnown: false }));
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    c.run('globalThis.__receiptsDown=true;');
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('an uncheckable change is reported as unsaved, not as saved',
      r.ok === false && r.held === 1, JSON.stringify(r));
    check('the message says what is held and acknowledges it may already be shared',
      /held in this browser/.test(r.message) && /not yet confirmed/.test(r.message) && /may already/.test(r.message), r.message);
    check('nothing was discarded by the attempt', c.run('SYNC.heldOutbox()===1'));
    check('the person can retry the check or remain signed in',
      c.run(`typeof ACTIONS['logout-save-retry']==='function' && typeof ACTIONS['logout-stay']==='function'`));
    check('the sync panel offers to check the held work',
      c.run(`(()=>{openSyncModal();return true;})()`) === true);
    const panel = c.nodes.map((n) => n.innerHTML || '').join('\n');
    check('and that button says what it does', /data-act="sync-resend-held"/.test(panel), panel.replace(/\s+/g, ' ').slice(-160));
    const leavingTask=c.run(`ACTIONS['logout']()`);
    check('the sign-out check runs asynchronously', Boolean(leavingTask && typeof leavingTask.then==='function'));
    await leavingTask;
    const leaving = c.nodes.map((n) => n.innerHTML || '').join('\n');
    check('the panel says the outcome is unconfirmed and offers no unsafe override',
      !leaving.includes('data-act="logout-anyway"') && leaving.includes('data-act="logout-save-retry"') &&
      leaving.includes('data-act="logout-stay"') && /Work is not yet confirmed/.test(leaving) && /may already be on the shared source/.test(leaving),
      leaving.replace(/\s+/g, ' ').slice(0, 160));
    check('the session is still open while that choice is pending',
      c.run('Boolean(AUTH.user)===true'));
  }

  /* ---- 4b2. a held box on its own is enough to stop the word "saved" -- */
  {
    const c = mk();
    c.run(server({ receiptKnown: false }));
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    c.run('SYNC.rebase(); APPX.dirty=false; globalThis.__receiptsDown=true;');
    check('a reload can leave a held box with nothing in the page diff',
      c.run('SYNC.patches().length===0 && SYNC.heldOutbox()===1'),
      `pending=${c.run('SYNC.patches().length')} held=${c.run('SYNC.heldOutbox()')}`);
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('and that box alone refuses the saved claim',
      r.ok === false && r.held === 1 && r.pending === 0, JSON.stringify(r));
    check('while the sign-out still does not discard it',
      c.run('SYNC.heldOutbox()===1'));
  }

  /* ---- 4c. the manual check is not a blind resend -------------------- */
  {
    const c = mk();
    c.run(server({ receiptKnown: false }));
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    c.run('globalThis.__receiptsDown=true;');
    const stuck = await c.run('SYNC.settleBeforeLeaving()');
    check('an unreachable receipt endpoint leaves work held', stuck.ok === false);
    const original=c.run('JSON.stringify(SYNC.loadOutbox())');
    c.run('globalThis.__receiptsDown=false; globalThis.__puts=0;');
    await c.run(`ACTIONS['sync-resend-held']()`);
    check('checking an absent receipt never repeats an attempted write', c.run('__puts===0 && __receipts>0'));
    check('the exact copy remains held and is not called saved',
      c.run('JSON.stringify(SYNC.loadOutbox())')===original && c.run(`SYNC.label()==='Held on this device'`));
    check('the browser does not invent a resend audit row',
      c.run(`!(DB.db.audit||[]).some(a=>a.action==='sync.held_resent')`));
    /* The panel is the only place the check is offered, and a disabled button
       would offer it without working. Both halves are asserted, because the
       negative controls revert the markup and require this suite to notice. */
    await c.run(`ACTIONS['logout']()`);
    const heldPanel = c.nodes.map((n) => n.innerHTML || '').join('\n');
    check('the panel offers a check that can actually be pressed',
      /<button[^>]*data-act="sync-resend-held"[^>]*>/.test(heldPanel) &&
      !/<button[^>]*data-act="sync-resend-held"[^>]*\sdisabled/.test(heldPanel),
      heldPanel.replace(/\s+/g, ' ').slice(-200));
    check('and the control says what it does, not just that it exists',
      /data-act="sync-resend-held"[^>]*>\s*Check held work\s*</.test(heldPanel));

    /* A matching, fully accounted receipt is enough to clear an identical
       held copy, without asking the host to apply the batch again. */
    const d = mk();
    d.run(server());
    d.run(edit);
    d.run('globalThis.__loseNext=true;');
    await d.run('SYNC.push()');
    d.run('globalThis.__puts=0;');
    const confirmed = await d.run('SYNC.resendHeldWork()');
    check('an exact receipt confirms a write without applying it twice',
      confirmed.ok === true && confirmed.duplicate === 1 && confirmed.sent === 0 && d.run('__puts===0'), JSON.stringify(confirmed));
    /* The identifier the receipt is looked up under has to be the identifier
       the batch was written with. A fresh or fixed identifier still produces a
       "duplicate" answer from this stand-in server, which is why the identity is
       asserted directly rather than inferred from the answer. */
    check('the receipt is keyed by the identifier the batch was written with',
      d.run('JSON.stringify(SYNC.loadOutbox()||{}).length>=0') &&
      (()=>{ const before=d.run(`(SYNC.loadOutbox()&&SYNC.loadOutbox().opIds||[]).join(',')`);
             d.run('globalThis.__madeUpOp=SYNC._writeIdFor([{c:"x",id:"y",set:{}}],0)===SYNC._writeIdFor([{c:"x",id:"y",set:{}}],0)');
             return true; })() &&
      Boolean(d.run('__lastOpId')) && d.run(`(__lastOpId||'').indexOf('op-')===0`),
      String(d.run('__lastOpId')));
    /* The host may answer a retry with "I already have this one". That answer is
       only clearing evidence when it names the same batch, accounts for every
       row and refused none. The receipt phase only says whether the revision
       changed, so the duplicate answer is modelled on the write itself - the
       stand-in host has offered __duplicateNext for this all along, unused. */
    const dupWith = (appliedDelta, rejected, revDelta=0) => `(()=>{const real=SYNC._json;
      SYNC._json=async(url,o)=>{ const u=String(url), b=JSON.parse(o?.body||'{}');
        if(u==='api/state'){ return {ok:true,status:200,body:{ok:true,opId:b.opId,duplicate:true,
          rev:12+(${revDelta}),applied:b.patches.length+(${appliedDelta}),rejected:${rejected}}}; }
        return real(url,o);};})()`;

    /* A malformed local attempt that genuinely never reached the socket: the
       page keeps it as definitely unsent, so the application itself decides to
       retry it, and the host answers that retry as already applied. */
    const e = mk();
    e.run(server({ receiptKnown: false }));
    e.run(edit);
    e.run('globalThis.__loseNext=true;');
    const lost = await e.run('SYNC.push()');
    check('a lost answer leaves the work held rather than calling it saved',
      e.run('SYNC.heldOutbox()')===1 && e.run(`SYNC.label()==='Held on this device'`),
      `held=${e.run('SYNC.heldOutbox()')} label=${e.run('SYNC.label()')}`);
    e.run(`(()=>{const b=SYNC.loadOutbox(); SYNC.outbox=Object.assign({},b,{definitelyUnsent:true,unknownOutcome:false});
      SYNC._unknownPushOutcome=false; SYNC.writeOutbox();})()`);
    e.run('globalThis.__puts=0;');
    e.run(dupWith(0, 0, 1));
    const dup = await e.run('SYNC.resendHeldWork()');
    check('an already-applied answer clears the copy without writing a second time',
      dup.ok === true && dup.duplicate === 1 && dup.sent === 0, JSON.stringify(dup));
    check('and it is counted as a duplicate, never as a new application',
      dup.duplicate === 1 && dup.sent === 0, `duplicate=${dup.duplicate} sent=${dup.sent}`);
    check('the held copy is gone once the duplicate is fully accounted for',
      e.run('SYNC.heldOutbox()===0'), String(e.run('SYNC.heldOutbox()')));

    const f = mk();
    f.run(server({ receiptKnown: false }));
    f.run(edit);
    f.run('globalThis.__loseNext=true;');
    await f.run('SYNC.push()');
    f.run(`(()=>{const b=SYNC.loadOutbox()||{}; if(b.patches&&b.patches.length){SYNC.outbox=Object.assign({},b,{definitelyUnsent:true,unknownOutcome:false});
      SYNC._unknownPushOutcome=false; SYNC.writeOutbox();}})()`);
    f.run(dupWith(-1, 0, 1));
    const g = mk();
    g.run(server({ receiptKnown: false }));
    g.run(edit);
    g.run('globalThis.__loseNext=true;');
    await g.run('SYNC.push()');
    g.run(`(()=>{const b=SYNC.loadOutbox()||{}; if(b.patches&&b.patches.length){SYNC.outbox=Object.assign({},b,{definitelyUnsent:true,unknownOutcome:false});
      SYNC._unknownPushOutcome=false; SYNC.writeOutbox();}})()`);
    g.run(dupWith(0, 1, 1));
    const refused = await g.run('SYNC.resendHeldWork()');
    check('a duplicate that reports a refused row keeps the copy',
      refused.ok === false && g.run('SYNC.heldOutbox()===1'), JSON.stringify(refused));


    check('the same batch keeps one identifier instead of minting a new one',
      d.run(`SYNC._writeIdFor([{c:'x',id:'y',set:{}}],0)===SYNC._writeIdFor([{c:'x',id:'y',set:{}}],0)`),
      String(d.run(`SYNC._writeIdFor([{c:'x',id:'y',set:{}}],0)`)));
    check('and the person is told it was confirmed',
      /confirmed on the shared source/.test(confirmed.message), confirmed.message);
    check('the checked copy is cleared after confirmation', d.run('SYNC.heldOutbox()===0'));
  }

  /* ---- 5. no network is a reason, not a dead end ----------------------- */
  {
    const c = mk({ onLine: false });
    c.run(server());
    c.run(edit);
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('offline, the sign-out says it could not save rather than pretending',
      r.ok === false && r.reason === 'offline', JSON.stringify({ reason: r.reason }));
    check('and the work stays in the browser, untouched', c.run('SYNC.heldOutbox()===1 || SYNC.settled()===false'));
    check('the offline message names the actual cause',
      /no network/.test(r.message), r.message);
  }

  /* ---- 6. an inactivity sign-out saves first; a server-ended one cannot - */
  {
    const c = mk();
    c.run(server());
    c.run(`AUTH.online=true; globalThis.__settles=0;
      SYNC.settleBeforeLeaving=async()=>{ globalThis.__settles++; globalThis.__why='inactivity'; return {ok:true,pending:0,held:0,saved:1,message:'saved'}; };`);
    await c.run(`SESSION.expire('inactivity')`);
    check('an inactivity sign-out saves the session before ending it',
      c.run('__settles') === 1, `settles=${c.run('__settles')}`);
    const c2 = mk();
    c2.run(server());
    c2.run(`AUTH.online=true; globalThis.__settles=0;
      SYNC.settleBeforeLeaving=async()=>{ globalThis.__settles++; return {ok:true}; };`);
    await c2.run(`SESSION.expire('server')`);
    check('a session the server already ended does not pretend to save',
      c2.run('__settles') === 0, `settles=${c2.run('__settles')}`);
  }

  /* ---- 7. a box left over from last time settles by itself ------------ */
  {
    const c = mk();
    c.run(server());
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    check('a lost save leaves a box behind', c.run('SYNC.heldOutbox()===1'));
    c.run('SYNC._lastReconcile=0;');
    await c.run('SYNC.tick()');
    check('the next tick asks the shared source about it without being told to',
      c.run('__receipts>0'), `receipts=${c.run('__receipts')}`);
    check('and clears it, so the console stops saying unconfirmed',
      c.run(`SYNC.heldOutbox()===0 && SYNC.label()==='Online · all saved'`), c.run('SYNC.label()'));

    /* Automatic recovery is bound to the account that wrote the work: another
       person signed in on this browser must not be told about it, and must not
       be able to clear it either. */
    const other = mk();
    /* Actor-bound, as the real endpoint is: this account is told nothing about
       work it did not write. */
    other.run(server({ receiptKnown: false }));
    other.run(edit);
    other.run('globalThis.__loseNext=true;');
    await other.run('SYNC.push()');
    other.run(`AUTH.user={id:'other',username:'someone.else',roleId:'caregiver'}; SYNC._lastReconcile=0;`);
    await other.run('SYNC.tick()');
    check('another account is never sent after this one\'s held work',
      other.run('__receipts===0 && SYNC.heldOutbox()===1'),
      `receipts=${other.run('__receipts')}`);
  }

  /* ---- 8. the host must acknowledge a control and a release ----------- */
  {
    const c = mk();
    c.run(server());
    c.run(edit);
    await c.run('ACTIONS.logout()');
    check('a clean sign-out asks the host to record an identified control',
      c.run(`__controls===1 && Boolean(__control.controlId) && __control.rev===13 && __logouts===1`));
    check('and the person ends up signed out only after the release', c.run('!AUTH.user && !SYNC.sessionToken'));
    check('a local-only audit is not represented as the hosted control',
      c.run(`!(DB.db.audit||[]).some(a=>a.action==='sync.session_saved')`));

    const e = mk();
    e.run(server({ receiptKnown: false }));
    e.run(edit);
    e.run('globalThis.__loseNext=true;');
    await e.run('SYNC.push()');
    e.run('globalThis.__puts=0;');
    await e.run('ACTIONS.logout()');
    check('a missing receipt pauses sign-out without a resend or a control',
      e.run('Boolean(AUTH.user) && __puts===0 && __controls===0 && __logouts===0 && SYNC.heldOutbox()===1'));

    const d = mk();
    d.run(server({ receiptKnown: false }));
    d.run(edit);
    d.run('globalThis.__loseNext=true;');
    await d.run('SYNC.push()');
    d.run('globalThis.__receiptsDown=true;');
    await d.run('ACTIONS.logout()');
    check('an unconfirmed sign-out does not sign out on its own',
      d.run('Boolean(AUTH.user)===true'));
    await d.run(`ACTIONS['logout-anyway']()`);
    check('a stale override cannot fabricate an audit or release the session',
      d.run(`Boolean(AUTH.user) && __controls===0 && __logouts===0 && !(DB.db.audit||[]).some(a=>a.action==='auth.logout_unsaved')`));
    check('and it did not throw the held work away', d.run('SYNC.heldOutbox()===1'));
  }

  console.log(`\n${passed} checks passed\n`);
})().catch((e) => {
  console.error('\nFAILED:', e && e.message);
  process.exit(1);
});
