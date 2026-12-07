/* Offline credential storage is retained, but cannot authorize an offline session.
   The store is one shared localStorage document, so the tests also pin what this
   client must NOT do to it: extend a paused credential's life, rewrite a document
   it could not read, or accept a malformed record as a credential. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
(async () => {
  const { run } = makeCtx({crypto:require('node:crypto').webcrypto, TextEncoder, TextDecoder});
  run('DB.load();DB.seedDemo();');

  /* ---- the pause itself ---- */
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

  /* ---- a paused credential must not renew itself ---- */
  run(`localStorage.setItem(OFFLINE_SIGNIN.STORE_KEY, JSON.stringify({sample:{username:'sample',salt:'aa',digest:'bb',lastOnlineAt:'2020-01-01T00:00:00.000Z'}}))`);
  const frozen=run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)');
  assert.equal(run(`OFFLINE_SIGNIN.touch('sample')`),false);
  assert.equal(run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)'),frozen,'touch rewrote the store');
  assert.match(run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)'),/2020-01-01/,'the shelf life moved');

  /* ---- only a real record is offered to the sign-in path ---- */
  const shapes = {
    'a truthy number digest': "{a:{digest:7,salt:8}}",
    'an empty digest': "{a:{digest:'',salt:'s'}}",
    'a missing salt': "{a:{digest:'d'}}",
    'an array record': "{a:[]}",
    'a string record': "{a:'digest'}",
  };
  for (const [name, doc] of Object.entries(shapes)) {
    run(`localStorage.setItem(OFFLINE_SIGNIN.STORE_KEY, ${JSON.stringify(doc)})`);
    assert.equal(run(`OFFLINE_SIGNIN.recordFor('a')`),null,`accepted ${name}`);
  }
  run(`localStorage.setItem(OFFLINE_SIGNIN.STORE_KEY, JSON.stringify({a:{digest:'d',salt:'s'}}))`);
  assert.notEqual(run(`OFFLINE_SIGNIN.recordFor('a')`),null,'a well-formed record must still read');

  /* ---- erasure removes one account, and never rewrites what it cannot read ---- */
  run(`localStorage.setItem(OFFLINE_SIGNIN.STORE_KEY, JSON.stringify({a:{digest:'d',salt:'s'},b:{digest:'e',salt:'t'}}))`);
  assert.equal(run(`OFFLINE_SIGNIN.forget('a')`),true);
  assert.deepEqual(JSON.parse(run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)')),{b:{digest:'e',salt:'t'}});
  assert.equal(run(`OFFLINE_SIGNIN.forget('a')`),false,'forgetting an absent account reported success');

  for (const [name, raw] of Object.entries({'invalid JSON':'{not json','a JSON array':'["a"]','a bare string':'"credential"'})) {
    run(`localStorage.setItem(OFFLINE_SIGNIN.STORE_KEY, ${JSON.stringify(raw)})`);
    assert.equal(run(`OFFLINE_SIGNIN.recordFor('a')`),null,`${name} was treated as a record map`);
    assert.equal(run(`OFFLINE_SIGNIN.forget('a')`),false,`forget rewrote ${name}`);
    assert.equal(run(`OFFLINE_SIGNIN.forgetAll()`),false,`forgetAll rewrote ${name}`);
    assert.equal(run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)'),raw,`${name} was overwritten`);
  }
  run(`localStorage.setItem(OFFLINE_SIGNIN.STORE_KEY, JSON.stringify({a:{digest:'d',salt:'s'}}))`);
  assert.equal(run(`OFFLINE_SIGNIN.forgetAll()`),true);
  assert.equal(run('localStorage.getItem(OFFLINE_SIGNIN.STORE_KEY)'),'{}');

  console.log('offline-signin: paused without deleting or renewing legacy credentials');
})().catch(e=>{console.error(e);process.exit(1)});
