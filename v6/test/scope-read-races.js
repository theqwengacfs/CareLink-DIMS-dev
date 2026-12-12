/* Delayed synthetic reads cannot adopt a former account or geographic scope. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
function context(){
  const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},
    navigator:{onLine:true,userAgent:'synthetic'},performance:{now:()=>Date.now()}});
  c.run(`DB.db=DB.blank();DB.db.patients=[{id:'existing-synthetic'}];
    AUTH.user={id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver',countyId:'kisumu',areaIds:['area-a'],status:'active'};
    AUTH.session={last:1};AUTH.online=true;SYNC.sessionToken='synthetic-token';SYNC.rev=10;SYNC.state='connected';
    SYNC.rebase();APPX.dirty=false;SYNC.available=()=>true;`);
  return c;
}
function change(c,kind){
  c.ctx.__kind=kind;c.run(`if(__kind==='account')AUTH.user={id:'other',username:'synthetic.other',roleId:'caregiver',countyId:'kisumu',areaIds:['area-a']};
    if(__kind==='session')AUTH.session={last:2};
    if(__kind==='token')SYNC.sessionToken='replacement-token';
    if(__kind==='role')AUTH.user.roleId='finance';
    if(__kind==='area')AUTH.user.areaIds=[];
    if(__kind==='legacy-area')AUTH.user.areaId='area-b';
    if(__kind==='status')AUTH.user.status='inactive';
    if(__kind==='online')AUTH.online=false;
    if(__kind==='override')AUTH.user.permOverrides={deny:['clinical.*']};`);
}
(async()=>{
  for(const kind of ['account','session','token','role','area','legacy-area','status','online','override']){
    // A poll must not apply old scoped deltas or advance their revision.
    let c=context();c.run(`SYNC._json=()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
    let pending=c.run('SYNC.tick()');change(c,kind);
    c.run(`__answer({ok:true,body:{rev:11,patches:[{c:'patients',id:'old-scope',set:{id:'old-scope'}}]}})`);
    await pending;assert.equal(c.run('SYNC.rev'),10,kind+' poll revision');
    assert.equal(c.run(`DB.db.patients.some(p=>p.id==='old-scope')`),false,kind+' poll data');

    // Paged/full reads must not replace the workspace after the change either.
    c=context();c.run(`SYNC.server={cloud:false};SYNC._json=()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
    pending=c.run('SYNC.pullFull()');await new Promise(setImmediate);
    assert.equal(c.run('typeof __answer'),'function','full read must be in flight');change(c,kind);
    c.run(`__answer({ok:true,body:{rev:11,saved:'synthetic',db:{meta:{schema:6},patients:[{id:'old-scope'}]}}})`);
    assert.equal(await pending,false,kind+' full read');
    assert.equal(c.run('SYNC.rev'),10);assert.equal(c.run('DB.db.patients[0].id'),'existing-synthetic');

    // Even after the fast pack was fetched, a changed scope before decompression
    // completes must be checked at the actual adoption boundary.
    c=context();c.run(`SYNC.server={cloud:true};SYNC._canDecompressGzip=()=>true;
      SYNC._json=async()=>({ok:true,body:{fastPack:true,part0:'synthetic',totalParts:1,rev:11}});
      SYNC._gunzipBase64Json=()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
    pending=c.run('SYNC.pullFull()');await new Promise(setImmediate);
    assert.equal(c.run('typeof __answer'),'function','fast read must reach decompression');change(c,kind);
    c.run(`__answer({rev:11,db:{meta:{schema:6},patients:[{id:'old-scope'}]}})`);
    assert.equal(await pending,false,kind+' fast read');
    assert.equal(c.run('SYNC.rev'),10);assert.equal(c.run('DB.db.patients[0].id'),'existing-synthetic');

    c=context();c.run(`SYNC._json=()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
    pending=c.run('SYNC._catchUpDeltasSince(10)');change(c,kind);
    c.run(`__answer({ok:true,body:{rev:11,patches:[{c:'patients',id:'old-scope',set:{id:'old-scope'}}]}})`);
    assert.equal(await pending,false,kind+' catch-up');assert.equal(c.run('SYNC.rev'),10);
    assert.equal(c.run(`DB.db.patients.some(p=>p.id==='old-scope')`),false);
  }
  // Catch-up after a new full snapshot normally rebinds the signed-in user to
  // the new directory object. An identical self row must not look like an
  // outside session replacement; but an actual scope change must not be
  // silently accepted as completion of a read made under the old context.
  for(const transport of ['fast','paged']) for(const variant of ['same','scope','removed','ambiguous']){
    const c=context();c.ctx.__transport=transport;c.ctx.__variant=variant;
    c.run(`DB.db.users=[AUTH.user];SYNC.rebase();globalThis.__originalUser=AUTH.user;
      SYNC.server={cloud:__transport==='fast'};SYNC._canDecompressGzip=()=>__transport==='fast';
      const row={...AUTH.user,areaIds:[...AUTH.user.areaIds],name:'Refreshed synthetic name'};
      const snapshot={meta:{schema:6},users:[row],patients:[]};
      SYNC._gunzipBase64Json=async()=>({rev:10,db:snapshot});
      SYNC._json=async url=>{
        if(url.includes('fast=1'))return {ok:true,body:{fastPack:true,part0:'synthetic',totalParts:1,rev:10}};
        if(url.startsWith('api/state/collection'))return {ok:true,body:{name:'patients',records:[{id:'paged-synthetic'}],offset:0,nextOffset:1,done:true,total:1,rev:11}};
        if(url.includes('since='))return {ok:true,body:{rev:11,patches:
          __variant==='scope'?[{c:'users',id:'synthetic-owner',set:{id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver',countyId:'kisumu',areaIds:[],status:'active'}}]:
          __variant==='removed'?[{c:'users',id:'synthetic-owner',del:true}]:
          __variant==='ambiguous'?[{c:'users',id:'synthetic-other',set:{id:'synthetic-other',username:'synthetic.owner',roleId:'caregiver',countyId:'kisumu',areaIds:['area-a'],status:'active'}}]:
          [{c:'patients',id:'catchup-synthetic',set:{id:'catchup-synthetic'}}]}};
        return {ok:true,body:{rev:10,db:snapshot,pagedCollections:[{name:'patients',count:1}]}};
      };`);
    const ok=await c.run('SYNC.pullFull()');
    if(variant!=='same'){
      assert.equal(ok,false,transport+' '+variant+' self must require a new read');
      assert.equal(c.run('SYNC.rev'),10,transport+' '+variant+' cannot advance a stale-context catch-up revision');
      assert.equal(c.run('SYNC.pendingRemote'),true,transport+' '+variant+' requires review');
    }else{
      assert.equal(ok,true,transport+' identical self does not interrupt catch-up');
      assert.equal(c.run('AUTH.user===__originalUser'),true,transport+' retains the same authenticated context');
      assert.equal(c.run('AUTH.user.name'),'Refreshed synthetic name');assert.equal(c.run('SYNC.rev'),11);
    }
  }

  // Poll responses can be patches, legacy partial collections, or full
  // snapshots. A changed/removed/ambiguous self row cannot advance a stale
  // revision. Scope changes require a fresh complete snapshot, not a second
  // delta applied over records from the earlier geographic scope.
  for(const transport of ['patches','partial','full']) for(const variant of ['same','scope','removed','ambiguous']){
    const c=context();c.ctx.__transport=transport;c.ctx.__variant=variant;
    c.run(`DB.db.users=[AUTH.user];DB.db.patients=[{id:'old-area'}];SYNC.rebase();SYNC.server={cloud:false};
      globalThis.__oldUser=AUTH.user;globalThis.__puts=0;globalThis.__reads=0;
      const self={...AUTH.user,areaIds:__variant==='scope'?[]:['area-a']};
      const extra={...self,id:'ambiguous-other'};
      const patches=__variant==='removed'?[{c:'users',id:self.id,del:true}]:
        __variant==='ambiguous'?[{c:'users',id:extra.id,set:extra}]:[{c:'users',id:self.id,set:self}];
      const users=__variant==='removed'?[]:__variant==='ambiguous'?[self,extra]:[self];
      const snapshot={meta:{schema:6},users,patients:[{id:'fresh-scope'}]};
      SYNC._json=async(url,opts={})=>{
        if(opts.method==='PUT'){__puts++;throw Error('must not save stale scope');}
        __reads++;
        if(!url.includes('since='))return {ok:true,body:{ok:true,rev:12,db:snapshot}};
        if(__transport==='patches')return {ok:true,body:{ok:true,rev:11,patches}};
        if(__transport==='partial')return {ok:true,body:{ok:true,rev:11,partial:true,
          collections:{users:__variant==='removed'?[]:__variant==='ambiguous'?[extra]:[self]},
          removed:{users:__variant==='removed'?[self.id]:[]}}};
        return {ok:true,body:{ok:true,rev:11,db:snapshot}};
      };`);
    await c.run('SYNC.tick()');
    if(variant==='same'){
      assert.equal(c.run('SYNC.rev'),11,transport+' identical self can advance');
      assert.equal(c.run('AUTH.user===__oldUser'),true,transport+' retains context reference');
    }else{
      assert.equal(c.run('SYNC.rev'),10,transport+' '+variant+' cannot advance');
      assert.equal(c.run('SYNC._scopeRefreshRequired'),true,transport+' '+variant+' requires a full recheck');
      c.run(`DB.db.visits.push({id:'synthetic-unsent'});APPX.dirty=true;`);
      await c.run('SYNC.push()');assert.equal(c.run('__puts'),0,'new writes cannot run in an unverified scope');
      c.run(`DB.db.visits=[];APPX.dirty=false;`);
      await c.run('SYNC.tick()');
      if(variant==='scope'){
        assert.equal(c.run('SYNC.rev'),12,transport+' scoped full refresh');
        assert.equal(c.run('SYNC._scopeRefreshRequired'),false);
        assert.equal(c.run(`DB.db.patients.some(p=>p.id==='old-area')`),false,'former-area rows were replaced');
      }else{
        assert.equal(c.run('SYNC.rev'),10,transport+' '+variant+' unresolved identity');
        assert.equal(c.run('SYNC._scopeRefreshRequired'),true);
      }
    }
  }

  // Current sanitized user deltas replace the row, rather than merging a
  // removed override or legacy scope field back from the old shadow.
  {
    const c=context();c.run(`AUTH.user.permOverrides={deny:['clinical.*']};AUTH.user.areaId='area-a';DB.db.users=[AUTH.user];SYNC.rebase();SYNC.server={cloud:false};
      const row={...AUTH.user};delete row.permOverrides;delete row.areaId;
      SYNC._json=async url=>url.includes('since=')?{ok:true,body:{rev:11,patches:[{c:'users',id:row.id,set:row,replace:true}]}}:
        {ok:true,body:{rev:12,db:{meta:{schema:6},users:[row],patients:[{id:'fresh-scoped'}]}}};`);
    await c.run('SYNC.tick()');assert.equal(c.run('SYNC.rev'),10,'scope removal requires a complete refresh');
    assert.equal(c.run('SYNC._scopeRefreshRequired'),true);
    assert.equal(c.run('AUTH.user.permOverrides'),undefined);assert.equal(c.run('AUTH.user.areaId'),undefined);
    await c.run('SYNC.tick()');assert.equal(c.run('SYNC.rev'),12);assert.equal(c.run('SYNC._scopeRefreshRequired'),false);
  }

  // Multi-part responses may come from different revisions or deployments.
  // Never combine parts with different effective scopes, or a mix of legacy
  // responses with the new scoped envelope, even at an identical revision.
  for(const transport of ['fast','paged']) for(const mode of ['same','changed','missing-first','missing-later']){
    const c=context();c.ctx.__transport=transport;c.ctx.__mode=mode;
    c.run(`DB.db.users=[AUTH.user];SYNC.rebase();SYNC.server={cloud:__transport==='fast'};SYNC._canDecompressGzip=()=>__transport==='fast';
      const scope={userId:AUTH.user.id,username:AUTH.user.username,roleId:AUTH.user.roleId,countyId:AUTH.user.countyId,areaIds:['area-a']};
      const later=__mode==='changed'?{...scope,areaIds:[]}:scope;
      const firstEnvelope=__mode==='missing-first'?{}:{effectiveScope:scope};
      const laterEnvelope=__mode==='missing-later'?{}:{effectiveScope:later};
      const snapshot={meta:{schema:6},users:[{...AUTH.user}],patients:[{id:'new-scope'}]};
      SYNC._gunzipBase64Json=async()=>({rev:10,db:snapshot});
      SYNC._json=async url=>{
        if(url.includes('fast=1')&&!url.includes('part='))return {ok:true,body:{...firstEnvelope,fastPack:true,part0:'a',totalParts:2,rev:10}};
        if(url.includes('fast=1')&&url.includes('part='))return {ok:true,body:{...laterEnvelope,fastPack:true,data:'b',part:1,totalParts:2,rev:10}};
        if(url.startsWith('api/state/collection'))return {ok:true,body:{...laterEnvelope,name:'patients',records:[{id:'new-scope'}],offset:0,nextOffset:1,done:true,total:1,rev:10}};
        if(url.includes('since='))return {ok:true,body:{...firstEnvelope,unchanged:true,rev:10}};
        return {ok:true,body:{...firstEnvelope,rev:10,db:snapshot,pagedCollections:[{name:'patients',count:1}]}};
      };`);
    const result=await c.run('SYNC.pullFull()');
    if(mode==='same'){
      assert.equal(result,true,transport+' consistent scopes');
      assert.equal(c.run(`DB.db.patients[0].id`),'new-scope');
    }else{
      assert.equal(result,false,transport+' '+mode+' mismatch is not a snapshot');
      assert.equal(c.run('SYNC.rev'),10);assert.equal(c.run(`DB.db.patients[0].id`),'existing-synthetic');
      assert.equal(c.run('SYNC._scopeRefreshRequired'),true);
    }
  }
  // An invalidation received while an unsent form or local edit appears must
  // preserve those entries and must not advance the workspace revision.
  {
    const c=context();c.run(`DB.db.users=[AUTH.user];SYNC.rebase();globalThis.__form=false;unsubmittedFormPending=()=>__form;
      SYNC._json=()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
    const pending=c.run('SYNC.tick()');c.run(`__form=true;DB.db.visits.push({id:'unsent-visit',notes:'Synthetic local entry'});APPX.dirty=true;
      __answer({ok:true,body:{rev:11,patches:[],requiresScopedRefresh:true}});`);
    await pending;assert.equal(c.run('SYNC.rev'),10);assert.equal(c.run('SYNC._scopeRefreshRequired'),true);
    assert.equal(c.run(`DB.db.visits[0].notes`),'Synthetic local entry');
    await c.run('SYNC.tick()');assert.equal(c.run('SYNC.rev'),10,'dirty work blocks replacement');
  }
  // A credential-only account has no directory row to compare. Its changed
  // server scope still requires a full re-read, but a valid credential-only
  // snapshot is not permanently rejected for lacking that row.
  {
    const c=context();c.run(`DB.db.users=[];SYNC.rebase();SYNC.server={cloud:false};
      const changed={userId:AUTH.user.id,username:AUTH.user.username,roleId:AUTH.user.roleId,countyId:AUTH.user.countyId,areaIds:[]};
      SYNC._json=async url=>url.includes('since=')?{ok:true,body:{unchanged:true,rev:10,effectiveScope:changed}}:
        {ok:true,body:{rev:10,effectiveScope:changed,db:{meta:{schema:6},users:[],patients:[{id:'credential-only-fresh'}]}}};`);
    await c.run('SYNC.tick()');assert.equal(c.run('SYNC._scopeRefreshRequired'),true);
    assert.equal(c.run('SYNC._scopeSelfRequired'),false);
    await c.run('SYNC.tick()');assert.equal(c.run('SYNC._scopeRefreshRequired'),false);
    assert.equal(c.run(`DB.db.patients[0].id`),'credential-only-fresh');
  }

  // A self row refused late in a list must restore the rows and shadow that
  // earlier patches in that same list already wrote. Half a read is worse than
  // a refused one: the next diff would treat those rows as the shared truth.
  {
    const c=context();c.run(`DB.db.users=[{id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'},
        {id:'synthetic-duplicate',username:'synthetic.owner',roleId:'caregiver'}];
      DB.db.visits.push({id:'synthetic-existing-visit',notes:'Synthetic unconfirmed note'});SYNC.rebase();APPX.dirty=true;`);
    const before=c.run('JSON.stringify(DB.db)'),shadow=c.run('JSON.stringify(SYNC._shadow)'),
      pending=c.run('JSON.stringify(SYNC.patches())'),user=c.run('JSON.stringify(AUTH.user)');
    // An ambiguous replacement row is rejected, not merged.
    assert.equal(c.run(`SYNC.applyPatchList([{c:'visits',id:'synthetic-existing-visit',set:{notes:'Synthetic remote note'}},
      {c:'patients',id:'synthetic-new-patient',set:{id:'synthetic-new-patient'}},
      {c:'users',id:'synthetic-owner',replace:true,set:{id:'synthetic-owner',username:'synthetic.owner'}}])`),false);
    assert.equal(c.run('JSON.stringify(DB.db)'),before,'earlier rows are rolled back with the refusal');
    assert.equal(c.run('JSON.stringify(SYNC._shadow)'),shadow,'the shadow does not record a refused row');
    assert.equal(c.run('JSON.stringify(SYNC.patches())'),pending,'unsaved local work is unchanged');
    assert.equal(c.run('JSON.stringify(AUTH.user)'),user);
    // The same holds when the refusal comes from the self-row identity check
    // at the end of the list rather than the row shape itself.
    assert.equal(c.run(`SYNC.applyPatchList([{c:'visits',id:'synthetic-existing-visit',set:{notes:'Synthetic remote note'}},
      {c:'users',id:'synthetic-owner',replace:true,set:{id:'synthetic-owner',username:'synthetic.renamed.owner'}}])`),false);
    assert.equal(c.run('JSON.stringify(DB.db)'),before,'a renamed self row cannot leave partial rows behind');
    assert.equal(c.run('JSON.stringify(SYNC._shadow)'),shadow);
    assert.equal(c.run('JSON.stringify(AUTH.user)'),user,'the authenticated principal is not left half-replaced');
    // A refused users patch in a non-users list behaves the same way.
    assert.equal(c.run(`SYNC.applyPatchList([{c:'patients',id:'synthetic-new-patient',set:{id:'synthetic-new-patient'}},
      {c:'users',id:'synthetic-owner',replace:true,del:true}])`),false);
    assert.equal(c.run('JSON.stringify(DB.db)'),before);
    assert.equal(c.run('JSON.stringify(SYNC._shadow)'),shadow);
  }
  // The rollback must not depend on the workspace being small: a scoped read
  // of a large workspace still refuses a late bad row without serializing the
  // whole database first.
  {
    const c=context();c.run(`DB.db.patients=Array.from({length:4000},(_,i)=>({id:'large-patient-'+i,notes:'Synthetic note '+i}));
      DB.db.users=[{id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver'},{id:'synthetic-dup',username:'synthetic.owner'}];
      SYNC.rebase();`);
    const before=c.run('JSON.stringify(DB.db)'),shadow=c.run('JSON.stringify(SYNC._shadow)');
    const t0=Date.now();
    assert.equal(c.run(`SYNC.applyPatchList([{c:'patients',id:'large-patient-7',set:{notes:'Synthetic changed'}},
      {c:'users',id:'synthetic-owner',replace:true,set:{id:'synthetic-owner',username:'synthetic.owner'}}])`),false);
    const ms=Date.now()-t0;
    assert.equal(c.run('JSON.stringify(DB.db)'),before);
    assert.equal(c.run('JSON.stringify(SYNC._shadow)'),shadow);
    assert.ok(ms<400,'a refused read must stay cheap: '+ms+'ms');
  }
  // A valid list still applies in order, so the rollback cannot be a blanket
  // refusal of every user row.
  {
    const c=context();c.run(`SYNC.rebase();`);
    assert.equal(c.run(`SYNC.applyPatchList([{c:'patients',id:'synthetic-new-patient',set:{id:'synthetic-new-patient',notes:'Synthetic fresh'}},
      {c:'users',id:'synthetic-owner',replace:true,set:{id:'synthetic-owner',username:'synthetic.owner',roleId:'caregiver',countyId:'kisumu',areaIds:['area-a'],status:'active'}}])`),true);
    assert.equal(c.run(`DB.db.patients.some(p=>p.id==='synthetic-new-patient')`),true);
    assert.equal(c.run('AUTH.user.id'),'synthetic-owner');
  }
  // A 401 from an old scope must not sign out a newer session sharing the same
  // token; the read context check precedes the usual expiration handling.
  const c=context();c.run(`SESSION.serverExpired=()=>{globalThis.__expired=true;};
    fetch=()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
  const response=c.run(`SYNC._json('api/state')`);change(c,'area');
  c.run(`__answer({status:401,ok:false,json:async()=>({ok:false,error:'Synthetic expiry'})})`);
  const result=await response;assert.equal(result.body.code,'session_changed');
  assert.equal(c.run('SYNC.sessionToken'),'synthetic-token');assert.equal(c.run('globalThis.__expired||false'),false);
  console.log('Scoped-read races: full, fast, poll, catch-up and delayed 401 reject changed account, session, token, role, area and overrides.');
})().catch(e=>{console.error(e);process.exit(1)});
