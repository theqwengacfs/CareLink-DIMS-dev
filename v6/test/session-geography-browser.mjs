/* Real Chromium, isolated mock KV: login and resume use the effective scope. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const f=await clinicalFixture(),username='caregiver.nairobird';
assert.equal((await f.call('auth/logout',{method:'POST',token:f.tokens[username]})).status,200);
f.change(s=>{
  // The directory alone is wider than the current credential. The self row
  // visible to the application must not advertise the directory's old scope.
  s.creds[username].areaIds=[];
  const user=s.db.users.find(u=>u.username===username);user.areaIds=['nairobird'];user.areaId='nairobird';
});
const requests=[],errors=[];let browser;
const server=http.createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){
      requests.push(req.url);const chunks=[];for await(const chunk of req)chunks.push(chunk);
      req.body=chunks.length?JSON.parse(Buffer.concat(chunks).toString('utf8')):{};
      return await f.handler(req,res);
    }
    const pathname=new URL(req.url,'http://fixture').pathname;
    const file=path.resolve(root,'public',pathname==='/'?'carelink-v6.html':pathname.slice(1));
    if(!file.startsWith(root+'/public/')||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
    res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.png')?'image/png':'application/json');
    res.end(fs.readFileSync(file));
  }catch(error){res.writeHead(500);res.end('Synthetic fixture error: '+error.message);}
});
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
  const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});
  const cookie=f.jar.cookie,index=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,index),value:cookie.slice(index+1),url:base,httpOnly:true,sameSite:'Lax'}]);
  await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(30000);
  await page.goto(base+'/carelink-v6.html');await page.locator('[data-act="goto-login"]').first().click();
  const form=page.locator('form[data-form="login6"]');
  await form.locator('[name="username"]').fill(username);await form.locator('[name="password"]').fill(f.passwords[username]);
  await form.locator('[type="submit"]').click();
  const opened=()=>page.waitForFunction(()=>AUTH.user?.username==='caregiver.nairobird'&&APPX.screen==='app'&&!SYNC._openingLoginToken,null,{timeout:45000});
  const assertEffective=async phase=>{
    const value=await page.evaluate(()=>({areas:AUTH.user.areaIds,legacyArea:AUTH.user.areaId||null,
      self:(DB.db.users||[]).find(u=>u.id===AUTH.user.id),patient:(DB.db.patients||[]).some(p=>p.id==='long')}));
    assert.deepEqual(value.areas,[],phase+' effective areas');assert.equal(value.legacyArea,null,phase+' legacy field');
    assert.deepEqual(value.self.areaIds,[],phase+' self directory projection');assert.equal(value.patient,false,phase+' scoped patient');
  };
  await opened();await assertEffective('inline login');
  await page.evaluate(()=>{SYNC.stopPolling();SESSION.stop();clearTimeout(SYNC._timer);});
  await page.waitForFunction(()=>!SYNC._pulling&&!SYNC._inflight&&!SYNC.hasPendingLocal()&&!SYNC.commandActionPending());
  // A credential-only geographic change can leave both the directory row and
  // revision unchanged. A real poll must notice the new authenticated scope,
  // then replace the whole old scoped workspace before reporting it current.
  const originalRev=await page.evaluate(()=>SYNC.rev);
  f.change(s=>{s.creds[username].areaIds=['nairobird'];});
  await page.evaluate(()=>SYNC.tick());
  assert.equal(await page.evaluate(()=>SYNC._scopeRefreshRequired),true,'unchanged poll detects widened credential scope');
  assert.equal(await page.evaluate(()=>SYNC.rev),originalRev);
  // A newly relevant legacy single-area field can itself require a second
  // clean read, and each new context rechecks the referral marker first.
  for(let i=0;i<4 && await page.evaluate(()=>SYNC._scopeRefreshRequired);i++){
    await page.waitForFunction(()=>!SYNC.commandActionPending());
    await page.evaluate(()=>SYNC.tick());
  }
  const widened=await page.evaluate(()=>({pending:SYNC._scopeRefreshRequired,state:SYNC.state,message:SYNC.message,
    dirty:SYNC.hasPendingLocal(),referral:SYNC.commandActionPending(),token:!!SYNC.sessionToken,scope:SYNC.userScope(AUTH.user),
    form:unsubmittedFormPending(),outbox:SYNC.unconfirmedOutbox(),pulling:SYNC._pulling,ticking:SYNC._ticking,
    self:SYNC.userScope((DB.db.users||[]).find(u=>u.id===AUTH.user.id))}));
  assert.equal(widened.pending,false,'widened scope was fully reloaded: '+JSON.stringify(widened));
  assert.equal(await page.evaluate(()=>DB.db.patients.some(p=>p.id==='long')),true);
  // A patient's area can change while the account scope remains identical.
  // The server withholds the hidden delta and asks for a full scoped view;
  // entering scope likewise must not install a partial patient record.
  for(const [next,visible] of [['manyatta',false],['nairobird',true]]){
    const previous=await page.evaluate(()=>SYNC.rev);
    f.change(s=>{
      s.db.patients.find(p=>p.id==='long').areaId=next;s.rev=previous+1;
      s.deltas=[{rev:s.rev,patches:[{c:'patients',id:'long',set:{areaId:next},before:{areaId:next==='manyatta'?'nairobird':'manyatta'}}]}];
    });
    await page.evaluate(()=>SYNC.tick());
    assert.equal(await page.evaluate(()=>SYNC._scopeRefreshRequired),true,'patient move invalidates cached scoped view');
    assert.equal(await page.evaluate(()=>SYNC.rev),previous,'patient move cannot advance before scoped replacement');
    for(let i=0;i<4 && await page.evaluate(()=>SYNC._scopeRefreshRequired);i++){
      await page.waitForFunction(()=>!SYNC.commandActionPending());await page.evaluate(()=>SYNC.tick());
    }
    assert.equal(await page.evaluate(()=>SYNC._scopeRefreshRequired),false);
    assert.equal(await page.evaluate(()=>DB.db.patients.some(p=>p.id==='long')),visible,'fresh patient visibility after '+next);
    if(visible)assert.match(await page.evaluate(()=>DB.db.patients.find(p=>p.id==='long').name),/Synthetic clinical case/,'newly visible row is complete');
  }
  f.change(s=>{s.creds[username].areaIds=[];});
  await page.evaluate(()=>SYNC.tick());
  assert.equal(await page.evaluate(()=>SYNC._scopeRefreshRequired),true,'unchanged poll detects narrowed credential scope');
  for(let i=0;i<4 && await page.evaluate(()=>SYNC._scopeRefreshRequired);i++){
    await page.waitForFunction(()=>!SYNC.commandActionPending());
    await page.evaluate(()=>SYNC.tick());
  }
  await assertEffective('narrowed poll');
  assert.equal(await page.evaluate(()=>SYNC._scopeRefreshRequired),false);
  await page.waitForLoadState('networkidle');
  const before=requests.length;await page.reload();await opened();await assertEffective('resume');
  assert(requests.slice(before).some(url=>url.startsWith('/api/session/whoami')),'resume verifies the token');
  assert(requests.slice(before).some(url=>url.startsWith('/api/state')),'resume loads a scoped snapshot');
  assert.deepEqual(errors,[]);
  console.log('Session geography browser: credential/directory intersection is reflected by the active user after inline login and verified resume.');
}finally{await browser?.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
