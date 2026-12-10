/* Synthetic hosted unlock and password-race checks. No real account or network. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const require=createRequire(import.meta.url),{makeCtx}=require('./dom');
const f=await clinicalFixture(), name='caregiver.nairobird', token=f.tokens[name], oldPassword=f.passwords[name];
const c=makeCtx({location:{hash:'',protocol:'https:',origin:'https://fixture.invalid',host:'fixture.invalid'},
  navigator:{onLine:true,userAgent:'synthetic'},performance:{now:()=>Date.now()}});
c.ctx.__user=structuredClone(f.accounts.find(u=>u.username===name));c.ctx.__token=token;c.ctx.__oldPassword=oldPassword;
let outage=false, calls=0;
c.ctx.fetch=async(url,opts={})=>{
  calls++;
  if(outage)throw new Error('synthetic offline');
  const result=await f.call(String(url).replace(/^.*?api\//,''),{method:opts.method||'GET',
    token:opts.headers?.['X-CareLink-Session']||'',body:opts.body?JSON.parse(opts.body):{}});
  return {status:result.status,ok:result.status>=200&&result.status<300,json:async()=>result.body};
};
c.run(`DB.db=DB.blank();AUTH.user=__user;AUTH.online=true;AUTH.user.salt='old-salt';AUTH.user.hash=strongHash(__oldPassword,'old-salt');
 AUTH.session={last:Date.now()-3600000,token:'synthetic-session'};SESSION.last=AUTH.session.last;
 SYNC.sessionToken=__token;SYNC.available=()=>true;SYNC.rebase();APPX.dirty=false;
 SESSION.serverExpired=()=>{globalThis.__expired=(globalThis.__expired||0)+1;};
 localStorage.setItem('lomamo.auth.v6',JSON.stringify({legacy:{username:AUTH.user.username,salt:'old-salt',hash:AUTH.user.hash}}));`);
const verifier=c.run(`localStorage.getItem('lomamo.auth.v6')`), last=c.run('AUTH.session.last');
assert.equal(c.run('AUTH.locked()'),true);
assert.equal(c.run('AUTH.unlock(__oldPassword).ok'),false,'hosted direct unlock cannot use a cached verifier');
let result=await c.run(`AUTH.unlockOnline('wrong-synthetic-password')`);
assert.equal(result.ok,false);assert.match(result.msg,/incorrect/i);
assert.equal(c.run('SYNC.sessionToken'),token,'a wrong password is not a server session expiry');
assert.equal(c.run('globalThis.__expired||0'),0);assert.equal(c.run('AUTH.session.last'),last);
assert.equal(c.run('AUTH.locked()'),true);
outage=true;result=await c.run('AUTH.unlockOnline(__oldPassword)');outage=false;
assert.equal(result.ok,false);assert.equal(c.run('AUTH.session.last'),last);
assert.equal(c.run('AUTH.locked()'),true);assert.equal(c.run('SYNC.sessionToken'),token);
result=await c.run('AUTH.unlockOnline(__oldPassword)');
assert.equal(result.ok,true);assert.equal(c.run('AUTH.locked()'),false);assert(calls>=3);
assert.equal(c.run(`localStorage.getItem('lomamo.auth.v6')`),verifier,'hosted unlock neither deletes nor refreshes an old verifier');
assert.equal(c.run('AUTH._rememberVerifier(AUTH.user,__oldPassword)'),false);
assert.equal(c.run(`localStorage.getItem('lomamo.auth.v6')`),verifier);

// The formerly valid cached password is no longer a way back in after the
// actual shared credential changes. The new password works only online.
const next='Synthetic#Updated2035!Secure';
assert.equal((await f.call('auth/change-password',{method:'POST',token,body:{current:oldPassword,password:next}})).status,200);
c.ctx.__next=next;c.run('AUTH.session.last=Date.now()-3600000;SESSION.last=AUTH.session.last');
assert.equal((await c.run('AUTH.unlockOnline(__oldPassword)')).ok,false);
assert.equal(c.run('AUTH.locked()'),true);assert.equal(c.run('SYNC.sessionToken'),token);
assert.equal((await c.run('AUTH.unlockOnline(__next)')).ok,true);

const payload=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
for(const kind of ['credential','device','directory']){
  f.change(s=>{
    if(kind==='credential')s.creds[name].revokedAt='synthetic-revoked';
    if(kind==='device')s.devices[payload.d].status='revoked';
    if(kind==='directory'){const u=s.db.users.find(x=>x.username===name);u.status='inactive';u.active=false;}
  });
  c.run('SYNC.sessionToken=__token;AUTH.session.last=Date.now()-3600000;SESSION.last=AUTH.session.last');
  result=await c.run('AUTH.unlockOnline(__next)');
  assert.equal(result.ok,false,kind);assert.equal(c.run('AUTH.locked()'),true,kind);
  assert.equal(c.run('SYNC.sessionToken'),null,kind+' invalidates the hosted session');
  f.change(s=>{
    delete s.creds[name].revokedAt;s.devices[payload.d].status='approved';
    const u=s.db.users.find(x=>x.username===name);u.status='active';u.active=true;
  });
}

// A successful HTTP response must explicitly confirm unlock. A delayed answer
// cannot touch a new account, token, session or a changed in-place scope.
c.run(`SYNC._json=async()=>({ok:true,status:200,body:{}});SYNC.sessionToken=__token;AUTH.session.last=Date.now()-3600000;`);
assert.equal((await c.run('AUTH.unlockOnline(__next)')).ok,false);
for(const kind of ['account','token','session','scope','legacy-area','status','online','acting']){
  c.ctx.__kind=kind;
  c.run(`AUTH.user={...__user,areaIds:['nairobird']};AUTH.session={last:1000};AUTH.online=true;SYNC.sessionToken=__token;SYNC._acting=null;
    SYNC._json=()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
  const promise=c.run('AUTH.unlockOnline(__next)');
  c.run(`if(__kind==='account')AUTH.user={id:'other',username:'synthetic.other',roleId:'caregiver',areaIds:[]};
    if(__kind==='token')SYNC.sessionToken='another-token';
    if(__kind==='session')AUTH.session={last:1000};
    if(__kind==='scope')AUTH.user.areaIds=[];
    if(__kind==='legacy-area')AUTH.user.areaId='another-area';
    if(__kind==='status')AUTH.user.status='inactive';
    if(__kind==='online')AUTH.online=false;
    if(__kind==='acting')SYNC._acting={id:'another',username:'another'};
    __answer({ok:true,status:200,body:{ok:true}});`);
  result=await promise;assert.equal(result.ok,false,kind);assert.equal(result.code,'session_changed',kind);
  assert.equal(c.run('AUTH.session.last'),1000,kind+' cannot unlock the replacement session');
}

// A password response must not advance the replacement revision, activate a
// replacement user or write a local verifier after the originating context changed.
for(const kind of ['account','token','session','scope','legacy-area','status','online','acting']){
  c.ctx.__kind=kind;
  c.run(`AUTH.user={...__user,areaIds:['nairobird'],mustChange:true};AUTH.session={last:1000,mustChange:true};
    AUTH.mustChange=true;AUTH.online=true;SYNC._acting=null;SYNC.sessionToken=__token;SYNC.rev=10;globalThis.__saved=0;DB.save=()=>{__saved++};
    SYNC._json=()=>new Promise(resolve=>{globalThis.__answer=resolve});`);
  const promise=c.run('AUTH.changeOnServer(__oldPassword,__next)');
  c.run(`if(__kind==='account')AUTH.user={id:'other',username:'synthetic.other',roleId:'caregiver',mustChange:true,areaIds:[]};
    if(__kind==='token')SYNC.sessionToken='another-token';
    if(__kind==='session')AUTH.session={last:1000,mustChange:true};
    if(__kind==='scope')AUTH.user.areaIds=[];
    if(__kind==='legacy-area')AUTH.user.areaId='another-area';
    if(__kind==='status')AUTH.user.status='inactive';
    if(__kind==='online')AUTH.online=false;
    if(__kind==='acting')SYNC._acting={id:'another',username:'another'};
    __answer({ok:true,status:200,body:{ok:true,rev:99}});`);
  result=await promise;assert.equal(result.ok,false,kind);assert.equal(result.code,'session_changed',kind);
  assert.equal(c.run('SYNC.rev'),10,kind+' cannot advance a replacement workspace');
  assert.equal(c.run('AUTH.mustChange'),true);assert.equal(c.run('AUTH.user.mustChange'),true);
  assert.equal(c.run('__saved'),0);assert.equal(c.run(`localStorage.getItem('lomamo.auth.v6')`),verifier);
}

// Local standalone unlock remains available for its own locally stored hash.
c.run(`AUTH.online=false;AUTH.user={id:'local-user',username:'local',salt:'local-salt',hash:strongHash('local-password','local-salt')};
 AUTH.session={last:Date.now()-3600000};SESSION.last=AUTH.session.last;`);
assert.equal(c.run(`AUTH.unlock('wrong').ok`),false);
assert.equal(c.run(`AUTH.unlock('local-password').ok`),true);assert.equal(c.run('AUTH.locked()'),false);
console.log('Hosted unlock: stale verifier, wrong/new password, outage, revoked device/account, delayed identities and password races; standalone unlock passed.');
