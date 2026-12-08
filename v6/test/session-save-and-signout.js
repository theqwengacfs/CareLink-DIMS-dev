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
  AUTH.user={id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'};
  AUTH.session={token:'t1'};
  SYNC.storeToken('t1'); SYNC.rev=12; SYNC.rebase(); APPX.dirty=false;
  SYNC.state='connected'; SYNC.message='Connected to the shared source.';
  SYNC.pullFull=async()=>true;`;

/* A server that acknowledges every push, answers receipts with `known`, and
   releases the session. Counts what the client actually sent. */
const server = (opts = {}) => `globalThis.__puts=0; globalThis.__resends=0; globalThis.__receipts=0;
  SYNC._json=async(url,o)=>{ const u=String(url);
    if(u==='api/state'){ if((o&&o.method)==='PUT'){ globalThis.__puts++; if(globalThis.__armed) globalThis.__resends++; }
      if(globalThis.__loseNext){ globalThis.__loseNext=false; globalThis.__puts--; throw new Error('response lost'); }
      return {ok:true,status:200,body:{ok:true,rev:(globalThis.__rev=(globalThis.__rev||12)+1),merged:0,rejected:[]}}; }
    if(u.indexOf('state/receipt')>=0){ globalThis.__receipts++;
      return {ok:true,status:200,body:{ok:true,${opts.receiptKnown === false ? 'known:false' : 'known:true'}}}; }
    if(u==='api/auth/logout') return {ok:true,status:200,body:{ok:true}};
    return {ok:true,status:200,body:{ok:true,rev:13,token:'t2',username:'caregiver.synthetic',
      user:{id:'u-care-1',username:'caregiver.synthetic',roleId:'caregiver'}}}; };`;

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
    check('signing out after that leaves no review flag behind',
      (await c.run('SYNC.logout()')) === true && c.run('SYNC.transitionReviewPending()===false'));
    const back = await c.run(`SYNC.login('caregiver.synthetic','synthetic','device')`);
    check('so the next sign-in of the same account is accepted, not blocked',
      back && back.ok === true, JSON.stringify(back && { ok: back.ok, error: back.error }));
    check('and it comes up saved rather than unconfirmed',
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
    await c.run('SYNC.logout()');
    check('the person signs out with that held work still on the device',
      c.run('SYNC._transitionWorkPending===true && SYNC.transitionReviewPending()===true'));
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
    c.run('SYNC.clearTransitionReview();');
    check('a reload can leave the box without the in-memory warning',
      c.run('SYNC.heldOutbox()===1 && SYNC.transitionReviewPending()===false'));
    const back = await c.run(`SYNC.login('caregiver.synthetic','synthetic','device')`);
    check('signing in then checks that box before it decides anything',
      back && back.ok === true, JSON.stringify(back && { ok: back.ok, code: back.code }));
    check('so the session opens saved, not carrying an unexplained box',
      c.run(`SYNC.heldOutbox()===0 && SYNC.label()==='Online · all saved'`), c.run('SYNC.label()'));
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

  /* ---- 4. work the server cannot confirm blocks the claim, never the person */
  {
    const c = mk();
    c.run(server({ receiptKnown: false }));
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('an unconfirmable change is reported as unsaved, not as saved',
      r.ok === false && r.held === 1, JSON.stringify(r));
    check('the message says what is left and where it is',
      /held in this browser/.test(r.message) && /not confirmed/.test(r.message), r.message);
    check('nothing was discarded by the attempt', c.run('SYNC.heldOutbox()===1'));
    check('the person is offered a next step of their own, not an administrator',
      c.run(`typeof ACTIONS['logout-save-retry']==='function' && typeof ACTIONS['logout-anyway']==='function' && typeof ACTIONS['logout-stay']==='function'`));
    check('the sign-out panel offers every choice', c.run(`(()=>{ACTIONS['logout']();return true;})()`) === true);
    await new Promise((r2) => setImmediate(r2));
    const panel = c.nodes.map((n) => n.innerHTML || '').join('\n');
    check('the panel names the unsaved work and does not sign out silently',
      panel.includes('data-act="logout-anyway"') && panel.includes('data-act="logout-save-retry"') &&
      panel.includes('data-act="logout-stay"') && /not on the shared source yet/.test(panel),
      panel.replace(/\s+/g, ' ').slice(0, 160));
    check('the session is still open while that choice is pending',
      c.run('Boolean(AUTH.user)===true'));
  }

  /* ---- 4b. a held box on its own is enough to stop the word "saved" ---- */
  {
    /* The page diff is gone (the tab was reloaded, or the snapshot was taken)
       but the box is still there and its fate is unknown. Nothing is pending
       in the page; the box alone must still block the claim. */
    const c = mk();
    c.run(server({ receiptKnown: false }));
    c.run(edit);
    c.run('globalThis.__loseNext=true;');
    await c.run('SYNC.push()');
    c.run('SYNC.rebase(); APPX.dirty=false;');
    check('a reload can leave a held box with nothing in the page diff',
      c.run('SYNC.patches().length===0 && SYNC.heldOutbox()===1'),
      `pending=${c.run('SYNC.patches().length')} held=${c.run('SYNC.heldOutbox()')}`);
    const r = await c.run('SYNC.settleBeforeLeaving()');
    check('and that box alone refuses the saved claim',
      r.ok === false && r.held === 1 && r.pending === 0, JSON.stringify(r));
    check('while the sign-out still does not discard it',
      c.run('SYNC.heldOutbox()===1'));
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
    other.run(`(()=>{const b=SYNC.loadOutbox(); b.username='someone.else';
      Store.set(SYNC_OUTBOX_KEY, JSON.stringify(b)); SYNC._lastReconcile=0;})()`);
    await other.run('SYNC.tick()');
    check('another account is never sent after this one\'s held work',
      other.run('__receipts===0 && SYNC.heldOutbox()===1'),
      `receipts=${other.run('__receipts')}`);
  }

  /* ---- 8. the audit trail records which of the two happened ----------- */
  {
    const c = mk();
    c.run(server());
    c.run(edit);
    await c.run('ACTIONS.logout()');
    await new Promise((r) => setImmediate(r));
    check('a clean sign-out records that the session was saved',
      c.run(`(DB.db.audit||[]).some(a=>a.action==='sync.session_saved')`),
      c.run(`JSON.stringify((DB.db.audit||[]).filter(a=>/session/.test(a.action)).map(a=>a.action))`));
    check('and the person ends up signed out', c.run('!AUTH.user'));

    const d = mk();
    d.run(server({ receiptKnown: false }));
    d.run(edit);
    d.run('globalThis.__loseNext=true;');
    await d.run('SYNC.push()');
    await d.run('ACTIONS.logout()');
    await new Promise((r) => setImmediate(r));
    check('an unsaved sign-out does not sign out on its own',
      d.run('Boolean(AUTH.user)===true'));
    await d.run(`ACTIONS['logout-anyway']()`);
    await new Promise((r) => setImmediate(r));
    check('leaving deliberately is recorded, with what was left',
      d.run(`(DB.db.audit||[]).some(a=>a.action==='auth.logout_unsaved')`),
      d.run(`JSON.stringify((DB.db.audit||[]).filter(a=>/logout_unsaved|leave_unsaved/.test(a.action)).map(a=>a.action))`));
    check('and it did not throw the held work away', d.run('SYNC.heldOutbox()===1'));
  }

  console.log(`\n${passed} checks passed\n`);
})().catch((e) => {
  console.error('\nFAILED:', e && e.message);
  process.exit(1);
});
