/* Synthetic first-password gate: delayed replies cannot operate on a new session. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
function context(){
 const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},
   navigator:{onLine:true,userAgent:'synthetic'},performance:{now:()=>Date.now()}});
 c.run(`DB.db=DB.blank();AUTH.user={id:'old-user',username:'synthetic.owner',name:'Synthetic Owner',roleId:'caregiver',countyId:'kisumu',areaIds:['a'],mustChange:true};
 AUTH.session={last:1,mustChange:true};AUTH.online=true;AUTH.mustChange=true;SYNC.sessionToken='old-token';SYNC._passwordBeforeWorkspace=true;
 SYNC.available=()=>true;globalThis.__renders=0;render=()=>{__renders++};toast=()=>{};
 SESSION.start=()=>{};globalThis.__form={current:'Temporary#Old2030!',password:'Orchid#Velvet2032!Xyz',password2:'Orchid#Velvet2032!Xyz'};
 globalThis.__fd={get:k=>__form[k]||''};`);
 return c;
}
function replace(c,kind){
 c.ctx.__kind=kind;c.run(`if(__kind==='account')AUTH.user={id:'new-user',username:'synthetic.new',roleId:'caregiver',countyId:'kisumu',areaIds:['b'],mustChange:true};
 if(__kind==='session')AUTH.session={last:2,mustChange:true};
 if(__kind==='token')SYNC.sessionToken='new-token';
 if(__kind==='scope')AUTH.user.areaIds=[];`);
}
(async()=>{
 for(const kind of ['account','session','token','scope'])for(const stage of ['password','pull','release','identity-release']){
  const c=context();c.ctx.__stage=stage;
  c.run(`globalThis.__calls=0;
   AUTH.changeOnServer=async()=>{__calls++;if(__stage==='password')return await new Promise(resolve=>{globalThis.__answer=resolve});return {ok:true,rev:11};};
   SYNC.pullFull=async()=>{if(__stage==='pull')return await new Promise(resolve=>{globalThis.__answer=resolve});return __stage!=='release';};
   SYNC.scopedIdentityMatches=()=>__stage!=='identity-release';
   SYNC.logout=async()=>new Promise(resolve=>{globalThis.__answer=resolve});
   SYNC.abandonUnopenedLogin=async()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
  const pending=c.run('FORMS.mustchange6(__fd)');await new Promise(setImmediate);
  assert.equal(c.run('typeof __answer'),'function',kind+' '+stage+' reached the delayed operation');
  // A second submit while the first password operation is pending cannot send again.
  await c.run('FORMS.mustchange6(__fd)');assert.equal(c.run('__calls'),1);
  const renders=c.run('__renders');replace(c,kind);
  c.run(`__answer(__stage==='password'?{ok:true,rev:11}:true)`);await pending;
  assert.equal(c.run('AUTH.mustChange'),true,kind+' '+stage+' must not activate the replacement');
  assert(c.run('AUTH.user'),kind+' '+stage+' must not log out the replacement');
  assert.equal(c.run('AUTH.user.mustChange'),true,kind+' '+stage+' must not mutate replacement user');
  assert.equal(c.run('__renders'),renders,kind+' '+stage+' must not redraw the replacement');
 }
 console.log('First-password races: duplicate submission and delayed password, scoped pull and release cannot activate or sign out a replacement session.');
})().catch(e=>{console.error(e);process.exit(1)});
