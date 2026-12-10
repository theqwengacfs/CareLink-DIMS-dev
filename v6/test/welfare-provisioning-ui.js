/* Synthetic-only containment tests. These do not establish live authorisation. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
(async()=>{
 const {run}=makeCtx({location:{protocol:'https:',hostname:'synthetic.test',origin:'https://synthetic.test',hash:''},navigator:{userAgent:'synthetic'}});
 run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='chief');
  DB.db.welfareActs=[{id:'synthetic',title:'SYNTHETIC-PRIVATE',status:'open'}];
  DB.db.contributions=[{id:'synthetic-contribution',amount:123,status:'received'}];
  globalThis.saved=0;DB.save=()=>saved++;globalThis.__toast='';toast=(title,body)=>__toast=title+' '+body;
  SYNC.available=()=>false;SYNC.sessionToken='synthetic-chief-token';APPX.host={setup:true};`);
 const before=run('JSON.stringify(DB.db)');
 assert.equal(await run('PROD_SETUP.regeneratePackForMustChangeUsers()'),null);
 assert.equal(await run('PROD_SETUP.activateSystemGlobally({})'),null);
 assert.equal(run('JSON.stringify(DB.db)'),before);assert.equal(run('saved'),0);
 run(`PROD_SETUP.lastPack={chiefUsername:AUTH.user.username,hostedSource:true,rows:[{username:'synthetic-holder',tempPassword:'SYNTHETIC-SECRET'}]};globalThis.delivered=false;`);
 assert.equal(run("PROD_SETUP.deliverExport('csv',PROD_SETUP.lastPack.rows,()=>{delivered=true})"),false);
 assert.equal(run('delivered'),false);
 // An audit acknowledgement arriving after the pack is cleared cannot release it.
 run(`SYNC.available=()=>true;SYNC._json=()=>new Promise(resolve=>{globalThis.reply=resolve});`);
 const exportResult=run("PROD_SETUP.deliverExport('csv',PROD_SETUP.lastPack.rows,()=>{delivered=true})");
 run(`PROD_SETUP.clearCredentialPack();reply({ok:true,body:{}});`);
 assert.equal(await exportResult,false);assert.equal(run('delivered'),false);
 // A rebuild response arriving after a session change must not release a pack.
 run(`globalThis.reply=null;SYNC._json=()=>new Promise(resolve=>{globalThis.reply=resolve});
  document.querySelector=s=>s==='#reactivationPassword'?{value:'Synthetic-Chief'}:{value:'REBUILD'};APPX.dirty=false;`);
 const rebuild=run('PROD_SETUP.runReactivation(false)');
 run(`SYNC.sessionToken='other-session';reply({ok:true,body:{issued:[{username:'synthetic-holder',tempPassword:'SYNTHETIC-SECRET'}],rev:1}});`);
 await rebuild;assert.equal(run('PROD_SETUP.lastPack'),null);assert.match(run('__toast'),/session changed/i);
 // A logout during the post-rebuild refresh must not resurrect the old Chief.
 run(`SYNC.sessionToken='synthetic-chief-token';SYNC._json=async()=>({ok:true,body:{issued:[{username:'synthetic-holder',tempPassword:'SYNTHETIC-SECRET'}],rev:1}});
  SYNC.pullFull=()=>new Promise(resolve=>{globalThis.refreshReply=resolve});closeAllModals=()=>{};`);
 const refreshRace=run('PROD_SETUP.runReactivation(false)');
 await Promise.resolve();
 assert.ok(run('!!PROD_SETUP.lastPack'));
 run(`AUTH.user=null;SYNC.sessionToken=null;ENTRY_ADMIN.epoch++;PROD_SETUP.clearCredentialPack();refreshReply(true);`);
 await refreshRace;assert.equal(run('AUTH.user'),null);assert.equal(run('PROD_SETUP.lastPack'),null);
 run(`AUTH.user=DB.db.users.find(u=>u.roleId==='chief');`);
 const welfare=run(`renderWelfare(DB.db.users.find(u=>u.roleId==='welfare'))`);
 assert.match(welfare,/Welfare records unavailable/);assert.doesNotMatch(welfare,/SYNTHETIC-PRIVATE|123/);
 const home=run(`peopleHome(DB.db.users.find(u=>u.roleId==='welfare')).join('')`);
 assert.match(home,/Welfare records/);assert.match(home,/Unavailable/);assert.doesNotMatch(home,/SYNTHETIC-PRIVATE/);
 const spec=run(`JSON.stringify(ROLE_CONSOLES_68.specFor(DB.db.users.find(u=>u.roleId==='welfare')))`);
 assert.match(spec,/unavailable pending review/i);assert.doesNotMatch(spec,/SYNTHETIC-PRIVATE/);
 const ai=await run(`AI.ask(AUTH.user,'welfare')`);assert.match(ai.text,/unavailable pending privacy/i);assert.doesNotMatch(ai.text,/SYNTHETIC-PRIVATE|support actions recorded/);
 console.log('Provisioning and welfare UI: offline and session-change gates, retained local data, unavailable labels and no secret preview passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
