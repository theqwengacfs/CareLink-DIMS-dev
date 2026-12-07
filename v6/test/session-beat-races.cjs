/* Synthetic asynchronous session-beat fencing. Not a real browser or KV. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
function fixture(){
  const storage = new Map();
  const c = makeCtx({sessionStorage:{getItem:k=>storage.get(k)??null,
    setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}});
  c.run(`globalThis.__beats=[];
    SYNC._json=()=>new Promise((resolve,reject)=>__beats.push({resolve,reject}));
    SYNC.storeToken('synthetic-original');
    DB.db=DB.blank();DB.db.patients=[{id:'synthetic-retained'}];APPX.dirty=true;
    localStorage.setItem(SYNC_OUTBOX_KEY,'SYNTHETIC_RETAINED_OUTBOX');`);
  return c;
}
const patients=c=>JSON.stringify(JSON.parse(c.run('JSON.stringify(DB.db.patients)')));
(async()=>{
  {
    const c=fixture(), before=patients(c), p=c.run('SYNC.beat()');
    c.run(`__beats[0].resolve({ok:true,body:{expiresIn:900,token:'synthetic-renewed'}})`);
    assert.equal(await p,900);assert.equal(c.run('SYNC.sessionToken'),'synthetic-renewed');
    assert.equal(c.run("sessionStorage.getItem('carelink.session')"),'synthetic-renewed');
    assert.equal(patients(c),before);assert.equal(c.run('APPX.dirty'),true);
    assert.equal(c.run('localStorage.getItem(SYNC_OUTBOX_KEY)'),'SYNTHETIC_RETAINED_OUTBOX');
  }
  for(const replacement of ['synthetic-new-account',null]){
    const c=fixture(),before=patients(c),p=c.run('SYNC.beat()');
    c.ctx.__replacement=replacement;c.run('SYNC.storeToken(__replacement)');
    c.run(`__beats[0].resolve({ok:true,body:{expiresIn:900,token:'synthetic-stale-renewal'}})`);
    assert.equal(await p,null);assert.equal(c.run('SYNC.sessionToken'),replacement);
    assert.equal(c.run("sessionStorage.getItem('carelink.session')"),replacement);
    assert.equal(patients(c),before);assert.equal(c.run('APPX.dirty'),true);
    assert.equal(c.run('localStorage.getItem(SYNC_OUTBOX_KEY)'),'SYNTHETIC_RETAINED_OUTBOX');
  }
  {
    const c=fixture(),a=c.run('SYNC.beat()'),b=c.run('SYNC.beat()');
    c.run(`__beats[1].resolve({ok:true,body:{expiresIn:900,token:'synthetic-later'}})`);
    assert.equal(await b,900);
    c.run(`__beats[0].resolve({ok:true,body:{expiresIn:900,token:'synthetic-older'}})`);
    assert.equal(await a,null);assert.equal(c.run('SYNC.sessionToken'),'synthetic-later');
    assert.equal(c.run("sessionStorage.getItem('carelink.session')"),'synthetic-later');
  }
  for(const outcome of ['refused','lost']){
    const c=fixture(),p=c.run('SYNC.beat()');
    c.run(outcome==='refused'?`__beats[0].resolve({ok:false,body:{error:'synthetic'}})`:`__beats[0].reject(new Error('synthetic network loss'))`);
    assert.equal(await p,null);assert.equal(c.run('SYNC.sessionToken'),'synthetic-original');
    assert.equal(c.run("sessionStorage.getItem('carelink.session')"),'synthetic-original');
  }
  console.log('Session beat races: synthetic late replies preserve replacement/logout and work; newest accepted beat wins.');
})().catch(e=>{console.error(e);process.exitCode=1;});
