/* Synthetic retained credentials: no offline authentication, extension or
   deletion until non-destructive authorized device recovery is designed. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
function fixture(){
 const {run,ctx}=makeCtx({setTimeout:()=>0});
 run(`DB.load(); globalThis.__toasts=[]; toast=(title,body,tone)=>__toasts.push({title,body,tone}); render=()=>{};`);
 return {run,ctx,key:run('OFFLINE_SIGNIN.STORE_KEY')};
}
(async()=>{
 const examples=[
  JSON.stringify({sample:{salt:'synthetic-salt',digest:'synthetic-digest',extra:{preserve:1}},other:{unknown:'keep'}}),
  '{broken','null','[]','{"x":1,"x":2}','{ "sample": {"salt":"s","digest":"d"} }','{}'
 ];
 for(const raw of examples){
  const {run,ctx,key}=fixture();ctx.localStorage.setItem(key,raw);
  assert.equal(run("OFFLINE_SIGNIN.touch('sample')"),false);
  assert.equal(run("OFFLINE_SIGNIN.forget('sample')"),false);
  assert.equal(run('OFFLINE_SIGNIN.forgetAll()'),false);
  assert.equal(ctx.localStorage.getItem(key),raw,'existing bytes, including other accounts and malformed data, remain unchanged');
  run("LOGIN6.usernameDraft='sample'; ACTIONS['forget-offline-device']()");
  assert.equal(ctx.localStorage.getItem(key),raw);assert.match(run('__toasts[0].title'),/removal paused/i);
  assert.match(run('__toasts[0].body'),/no stored credential was removed/i);
 }
 {
  const {run,ctx,key}=fixture();ctx.localStorage.setItem(key,'{}');
  assert.equal(run("OFFLINE_SIGNIN.recordFor('__proto__')"),null);
  assert.equal(run("OFFLINE_SIGNIN.forget('__proto__')"),false);
  assert.equal(run("OFFLINE_SIGNIN.touch('__proto__')"),false);
  assert.equal(run('Object.prototype.lastOnlineAt'),undefined);
  assert.equal(ctx.localStorage.getItem(key),'{}');
 }
 {
  const {run,ctx,key}=fixture();const raw=examples[0];ctx.localStorage.setItem(key,raw);
  assert.ok(run("OFFLINE_SIGNIN.recordFor('sample')"),'well-formed retained record is readable, not authorized');
  assert.equal(run("OFFLINE_SIGNIN.availability('sample',DB.db).ok"),false);
  assert.equal((await run("OFFLINE_SIGNIN.attempt('sample','synthetic',{db:DB.db})")).ok,false);
  assert.equal(ctx.localStorage.getItem(key),raw);
 }
 {
  const {run,ctx,key}=fixture();const raw=examples[0];ctx.localStorage.setItem(key,raw);
  ctx.localStorage.setItem=()=>{throw Error('synthetic quota');};
  run("LOGIN6.usernameDraft='sample'; ACTIONS['forget-offline-device']()");
  assert.equal(ctx.localStorage.getItem(key),raw);assert.match(run('__toasts[0].title'),/removal paused/i);
 }
 console.log('Offline credential preservation: authentication, extension and removal paused; malformed and multi-account stores remain intact with honest feedback.');
})().catch(e=>{console.error(e);process.exitCode=1;});
