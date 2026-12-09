/* Synthetic referral-marker watcher races; no external service or real data. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const tick=()=>new Promise(setImmediate);
function fixture(){
  const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},
    navigator:{onLine:true,userAgent:'synthetic'},performance:{now:()=>Date.now()}});
  c.run(`DB.db=DB.blank();AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'mcm',countyId:'kisumu',areaIds:['a'],status:'active'};
    AUTH.session={last:1};AUTH.online=true;SYNC.sessionToken='synthetic-token';SYNC.state='connected';
    SYNC.rebase();APPX.dirty=false;SYNC.bump=()=>{};APPX.view='home';
    globalThis.__reads=[];globalThis.__posts=0;
    REFERRAL_RECOVERY.create=()=>({pending:()=>new Promise(resolve=>__reads.push(resolve)),
      send:async()=>{__posts++;return {ok:false,code:'unconfirmed'};},
      check:async()=>({ok:true,found:false,pending:true}),cancelPending:async()=>({ok:false})});
    globalThis.__oldState=HOSTED_REFERRALS.current();`);
  return c;
}
function change(c,kind){
  c.ctx.__kind=kind;c.run(`
    if(__kind==='account')AUTH.user={id:'other',username:'synthetic.other',roleId:'mcm',countyId:'kisumu',areaIds:['a']};
    if(__kind==='user-reference')AUTH.user={...AUTH.user};
    if(__kind==='session')AUTH.session={last:2};
    if(__kind==='token')SYNC.sessionToken='replacement-token';
    if(__kind==='role')AUTH.user.roleId='finance';
    if(__kind==='area')AUTH.user.areaIds=[];
    if(__kind==='legacy-area')AUTH.user.areaId='b';
    if(__kind==='status')AUTH.user.status='inactive';
    if(__kind==='online')AUTH.online=false;
    if(__kind==='opening')SYNC._openingLoginToken='synthetic-opening';
    if(__kind==='scope-flag')SYNC._scopeRefreshRequired=true;
    if(__kind==='acting')SYNC._acting={id:'other',username:'synthetic.other'};`);
}
(async()=>{
  for(const kind of ['account','user-reference','session','token','role','area','legacy-area','status','online','opening','scope-flag','acting']){
    const c=fixture(),task=c.run('HOSTED_REFERRALS.watchSession()');await tick();
    assert.equal(c.run('__reads.length'),1,kind+' old check started');change(c,kind);
    c.run(`HOSTED_REFERRALS.current();__reads[0]({requestId:'synthetic-stale-marker'})`);
    assert.equal(await task,false,kind+' old check cannot finish the new context');
    assert.equal(c.run('__oldState.pending'),null,kind+' stale marker was not adopted');
    assert.notEqual(c.run(`HOSTED_REFERRALS.current().recoveryState`),'ready',kind+' replacement still needs a check');
  }

  // The older read must not win even when a newer check for the same account
  // has already started. The new check is allowed to publish its own marker.
  {
    const c=fixture(),first=c.run('HOSTED_REFERRALS.watchSession()');await tick();
    change(c,'area');c.run('HOSTED_REFERRALS.current()');
    const second=c.run('HOSTED_REFERRALS.watchSession()');await tick();
    assert.equal(c.run('__reads.length'),2);
    c.run(`__reads[0]({requestId:'synthetic-old-marker'})`);assert.equal(await first,false);
    assert.equal(c.run('__oldState.recoveryState'),'checking');assert.equal(c.run('__oldState.pending'),null);
    c.run(`__reads[1]({requestId:'synthetic-current-marker'})`);assert.equal(await second,true);
    assert.equal(c.run('__oldState.pending.requestId'),'synthetic-current-marker');assert.equal(c.run('__oldState.recoveryState'),'ready');
  }
  // Even if no caller happened to refresh the state during a change, a stale
  // answer must leave the watcher able to start a fresh check, not stuck.
  {
    const c=fixture(),first=c.run('HOSTED_REFERRALS.watchSession()');await tick();
    change(c,'online');c.run(`__reads[0](null)`);assert.equal(await first,false);
    assert.equal(c.run('__oldState.recoveryState'),'unchecked');c.run('AUTH.online=true');
    const next=c.run('HOSTED_REFERRALS.watchSession()');await tick();c.run('__reads[1](null)');
    assert.equal(await next,true);assert.equal(c.run('__oldState.recoveryState'),'ready');
  }

  // A failed or inaccessible storage read is not proof of an empty marker.
  // In particular a synchronous exception must not strand the promise.
  {
    const c=fixture();c.run(`REFERRAL_RECOVERY.create=()=>({pending:()=>{throw Error('Synthetic storage failure')}})`);
    assert.equal(await c.run('HOSTED_REFERRALS.watchSession()'),false);
    assert.equal(c.run('__oldState.recoveryState'),'unavailable');assert.equal(c.run('__oldState.recoveryPromise'),null);
    assert.equal(c.run('SYNC.settled()'),false);assert.notEqual(c.run('SYNC.label()'),'Online · all saved');
    c.run(`REFERRAL_RECOVERY.create=()=>({pending:async()=>null})`);
    assert.equal(await c.run('HOSTED_REFERRALS.watchSession()'),true);
    assert.equal(c.run('__oldState.recoveryState'),'ready');assert.equal(c.run('SYNC.settled()'),true);
  }

  // Desk load, command, receipt check and cancellation all read the marker
  // asynchronously. They may not publish an old answer into a new scope.
  for(const action of ['load','send','check','cancelPending']){
    const c=fixture();c.run(`__oldState.data={desks:[],referrals:[],facilities:[]};__oldState.recoveryState='ready'`);
    const task=c.run(action==='send'?`HOSTED_REFERRALS.send('desk.permit',{id:'synthetic-action'})`:`HOSTED_REFERRALS.${action}()`);
    await tick();assert.equal(c.run('__reads.length'),1,action+' marker read started');
    change(c,'session');c.run(`HOSTED_REFERRALS.current();__reads[0]({requestId:'synthetic-stale-marker'})`);
    await task;assert.equal(c.run('__oldState.pending'),null,action+' must not publish a stale answer');
    if(action==='send')assert.equal(c.run('__oldState.memory.command'),'desk.permit',action+' retains uncertain in-page work');
  }

  // The scope gate prevents a new desk write, but a confirmation-only check
  // remains available for the current account and does not clear the flag.
  {
    const c=fixture();c.run(`SYNC._scopeRefreshRequired=true;const s=HOSTED_REFERRALS.current();
      s.data={desks:[],referrals:[],facilities:[]};s.recoveryState='ready';s.pending={requestId:'synthetic-old'};
      REFERRAL_RECOVERY.create=()=>({pending:async()=>null,send:async()=>{__posts++;return {ok:true}},
        check:async()=>{globalThis.__receiptChecks=(globalThis.__receiptChecks||0)+1;return {ok:true,found:true,pending:false}}});`);
    assert.equal((await c.run(`HOSTED_REFERRALS.send('referral.feedback',{id:'synthetic-new'})`)).code,'scope_unverified');
    assert.equal(c.run('__posts'),0);
    await c.run('HOSTED_REFERRALS.check()');assert.equal(c.run('__receiptChecks'),1);
    assert.equal(c.run('SYNC._scopeRefreshRequired'),true);assert.equal(c.run('__posts'),0);
  }
  // If storage is later empty or inaccessible, preserve the only in-page copy
  // across scope/account changes and do not let a new action replace it.
  {
    const c=fixture();c.run(`__oldState.memory={command:'desk.permit',payload:{id:'synthetic-uncertain'}};
      REFERRAL_RECOVERY.create=()=>({pending:async()=>null,check:async()=>({ok:true,found:false,pending:false}),
        send:async()=>{__posts++;return {ok:true}}});
      AUTH.session={last:2};HOSTED_REFERRALS.current();__oldState.data={desks:[],referrals:[],facilities:[]};__oldState.recoveryState='ready';`);
    await c.run('HOSTED_REFERRALS.check()');
    assert.equal(c.run('__oldState.memory.payload.id'),'synthetic-uncertain');
    const refused=await c.run(`HOSTED_REFERRALS.send('referral.feedback',{id:'synthetic-new'})`);
    assert.equal(refused.code,'recovery_pending');assert.equal(c.run('__posts'),0);
    assert.equal(c.run('__oldState.memory.command'),'desk.permit');
    change(c,'account');c.run('HOSTED_REFERRALS.current()');
    assert.equal(c.run('__oldState.memory.payload.id'),'synthetic-uncertain');assert.equal(c.run('HOSTED_REFERRALS.hasUnconfirmed()'),true);
  }
  console.log('Referral session safety: stale checks and actions, unavailable storage, changed contexts and in-page uncertainty passed.');
})().catch(e=>{console.error(e);process.exit(1)});
