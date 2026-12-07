/* Offline credential storage is retained, but cannot authorize an offline session. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
(async () => {
  const { run } = makeCtx({crypto:require('node:crypto').webcrypto, TextEncoder, TextDecoder});
  run('DB.load();DB.seedDemo();');
  run(`localStorage.setItem(OFFLINE_SIGNIN.STORE_KEY, JSON.stringify({sample:{username:'sample',salt:'aa',digest:'bb'}}))`);
  const before=run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)');
  assert.equal(run(`OFFLINE_SIGNIN.availability('sample',DB.db).ok`),false);
  assert.equal((await run(`OFFLINE_SIGNIN.attempt('sample','pw',{db:DB.db})`)).code,'offline_unavailable');
  assert.equal((await run(`OFFLINE_SIGNIN.remember({username:'other'},'pw',{db:DB.db})`)).ok,false);
  assert.equal(run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)'),before);
  run(`LOGIN6.forceOffline=true; AUTH.user=null; APPX.screen='login';`);
  await run(`FORMS.login6({get:k=>k==='username'?'sample':k==='password'?'pw':''})`);
  assert.equal(run('AUTH.user'),null);
  assert.match(run('LOGIN6.error'),/offline sign-in is unavailable/i);
  assert.equal(run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)'),before);
  console.log('offline-signin: paused without deleting legacy credentials');
})().catch(e=>{console.error(e);process.exit(1)});
