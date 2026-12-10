/* Actual-Chromium session recovery checks against a synthetic, in-memory API.
   The browser may reach this fixture only; no real account or host is used. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const fixture=await clinicalFixture(), username='caregiver.nairobird', firstUser='mcm.kisumu', alias='synthetic.owner@example.invalid';
for(const name of [username,firstUser]){
  const result=await fixture.call('auth/logout',{method:'POST',token:fixture.tokens[name]});
  assert.equal(result.status,200);
}
fixture.change(s=>{s.creds[username].email=alias;s.db.users.find(u=>u.username===username).email=alias;});
const server=http.createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){
      const parts=[];for await(const p of req)parts.push(p);
      req.body=parts.length?JSON.parse(Buffer.concat(parts).toString('utf8')):{};
      return await fixture.handler(req,res);
    }
    let target=new URL(req.url,'http://fixture').pathname.replace(/^\//,'');
    if(!target || target==='carelink-v6.html')target='public/carelink-v6.html';
    if(!fs.existsSync(path.join(root,target)))target='public/'+target;
    const file=path.resolve(root,target);
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
    res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.png')?'image/png':'application/json');
    return res.end(fs.readFileSync(file));
  }catch(error){console.error(error);res.writeHead(500);res.end();}
});
let browser;
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  let stripInline=true, blockState=true, failRelease=true, failWhoami=false, corruptSnapshot=false, holdWhoami=false;
  let whoStartedResolve, releaseWhoami;
  const whoStarted=new Promise(resolve=>{whoStartedResolve=resolve;});
  const events=[];
  await context.route('**/*',async route=>{
    const request=route.request(), address=request.url();
    if(address.startsWith('blob:')||address.startsWith('data:'))return route.continue();
    if(!address.startsWith(base+'/'))return route.abort();
    const url=new URL(address), method=request.method();
    if(url.pathname==='/api/auth/login'&&method==='POST'){
      events.push('login');
      const response=await route.fetch(), body=await response.json();
      if(stripInline)delete body.inlineState;
      return route.fulfill({response,json:body});
    }
    if(url.pathname==='/api/auth/logout'&&method==='POST'){
      events.push('logout');
      if(failRelease)return route.abort('failed');
    }
    if(url.pathname==='/api/session/whoami'){
      events.push('whoami');
      if(holdWhoami){whoStartedResolve();await new Promise(resolve=>{releaseWhoami=resolve;});}
      if(failWhoami)return route.fulfill({status:503,json:{ok:false,error:'Synthetic identity service unavailable'}});
    }
    if(method==='GET' && (url.pathname==='/api/state'||url.pathname==='/api/state/collection')){
      events.push('state');
      if(blockState || (corruptSnapshot && url.searchParams.has('fast')))
        return route.fulfill({status:503,json:{ok:false,error:'Synthetic state unavailable'}});
      if(corruptSnapshot && url.pathname==='/api/state' && !url.searchParams.has('since')){
        const response=await route.fetch(),body=await response.json();
        const row=body.db?.users?.find(u=>u.username===username || u.username===firstUser);
        if(row)row.id='synthetic-conflicting-id';
        return route.fulfill({response,json:body});
      }
    }
    return route.continue();
  });
  const page=await context.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const openLogin=async()=>{
    if(!(await page.locator('form[data-form="login6"]').count()))await page.locator('[data-act="goto-login"]').first().click();
  };
  const submitLogin=async(name,password)=>{
    await openLogin();const form=page.locator('form[data-form="login6"]');
    await form.locator('[name="username"]').fill(name);await form.locator('[name="password"]').fill(password);
    await form.locator('[type="submit"]').click();
  };
  const openWorkspace=async()=>page.waitForFunction(()=>AUTH.user?.username==='caregiver.nairobird'&&APPX.screen==='app'&&!SYNC._openingLoginToken,null,{timeout:30000});
  // Allow the previous page's scheduled boot pull and login callbacks to
  // settle before attributing requests to the next navigation.
  const quiesce=async()=>{
    await page.waitForTimeout(1000);
    await page.evaluate(()=>{SESSION.stop();SYNC.stopPolling();clearTimeout(SYNC._timer);});
    await page.waitForFunction(()=>!SYNC._pulling&&!SYNC._inflight,null,{timeout:30000});
    await page.waitForLoadState('networkidle',{timeout:30000});
  };
  const count=name=>events.filter(e=>e===name).length;
  await page.goto(base+'/carelink-v6.html');
  await submitLogin(username,fixture.passwords[username]);
  await page.waitForFunction(()=>!LOGIN6.busy&&Boolean(LOGIN6.error)&&SYNC.unopenedLoginPending(),null,{timeout:45000});
  assert.equal(await page.evaluate(()=>AUTH.user),null);
  assert.equal(await page.evaluate(()=>SYNC.sessionToken),null,'a release-only token must not be an active session');
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('carelink.session.unopened')),'1');
  const beforeReload={state:count('state'),who:count('whoami')};
  await page.reload();await page.waitForTimeout(800);
  assert.equal(await page.evaluate(()=>AUTH.user),null);
  assert.equal(await page.evaluate(()=>SYNC.sessionToken),null);
  assert.equal(count('state'),beforeReload.state,'reload must not open the failed scoped snapshot');
  assert.equal(count('whoami'),beforeReload.who,'reload must not resume a release-only token');
  failRelease=false;blockState=false;stripInline=false;
  let from=events.length;
  await submitLogin(username,fixture.passwords[username]);await openWorkspace();
  assert.deepEqual(events.slice(from).filter(e=>e==='logout'||e==='login').slice(0,2),['logout','login'],'release retry precedes a new sign-in');
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('carelink.session.unopened')),null);

  // A normal reload still resumes, but only after whoami and a fresh scoped read.
  await quiesce();from=events.length;
  await page.reload();await openWorkspace();
  assert(events.slice(from).includes('whoami'));assert(events.slice(from).includes('state'));
  assert(events.slice(from).indexOf('whoami')<events.slice(from).indexOf('state'));

  // Hold the real whoami response in flight. Public health checks can proceed,
  // but ordinary state calls, retry and polling cannot use the saved token.
  await quiesce();holdWhoami=true;from=events.length;
  await page.reload();await whoStarted;
  const blocked=await page.evaluate(async()=>{
    const direct=await SYNC._json('api/state');await SYNC.tick();await SYNC.retryNow();
    return {direct,opening:Boolean(SYNC._openingLoginToken),user:AUTH.user};
  });
  assert.equal(blocked.opening,true);assert.equal(blocked.user,null);
  assert.equal(blocked.direct.body.code,'signin_in_progress');
  assert(!events.slice(from).includes('state'),'unverified resume cannot issue a state read');
  holdWhoami=false;releaseWhoami();await openWorkspace();

  // The mutable tab username is never evidence of the token's principal.
  // A failed release remains release-only across this real browser reload.
  await quiesce();
  await page.evaluate(()=>{sessionStorage.setItem('carelink.lastUser','synthetic.other');});
  failRelease=true;from=events.length;
  await page.reload();
  await page.waitForFunction(()=>!AUTH.user&&!SYNC.sessionToken&&SYNC.unopenedLoginPending(),null,{timeout:30000});
  assert(events.slice(from).includes('whoami'));
  assert(!events.slice(from).includes('state'),'a mismatched username must fail before the scoped read');
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('carelink.session.unopened')),'1');
  failRelease=false;from=events.length;
  await submitLogin(username,fixture.passwords[username]);await openWorkspace();
  assert.deepEqual(events.slice(from).filter(e=>e==='logout'||e==='login').slice(0,2),['logout','login']);

  // If whoami is temporarily unavailable, no background boot pull may use
  // the unverified token. A lost release is retried before explicit sign-in.
  await quiesce();
  failWhoami=true;failRelease=true;from=events.length;
  await page.reload();
  await page.waitForFunction(()=>!AUTH.user&&!SYNC.sessionToken&&SYNC.unopenedLoginPending()&&/not.*verified|could not be verified/i.test(SYNC.message),null,{timeout:30000});
  await page.waitForTimeout(900);
  assert(events.slice(from).includes('whoami'));
  assert(!events.slice(from).includes('state'),'background startup cannot read state after an unavailable identity check: '+JSON.stringify(events.slice(from)));
  failWhoami=false;failRelease=false;from=events.length;
  await submitLogin(username,fixture.passwords[username]);await openWorkspace();
  assert.deepEqual(events.slice(from).filter(e=>e==='logout'||e==='login').slice(0,2),['logout','login']);

  // A malformed scoped directory is not allowed to replace the authenticated
  // identity during resume. Keep the release marker if its response is lost.
  await quiesce();
  corruptSnapshot=true;failRelease=true;from=events.length;
  await page.reload();
  await page.waitForFunction(()=>!AUTH.user&&!SYNC.sessionToken&&SYNC.unopenedLoginPending(),null,{timeout:45000});
  assert(events.slice(from).includes('whoami'));assert(events.slice(from).includes('state'));
  assert.equal(await page.evaluate(()=>AUTH.user),null);
  corruptSnapshot=false;failRelease=false;
  await submitLogin(username,fixture.passwords[username]);await openWorkspace();

  // Recover real in-page work through the account's email alias. The typed
  // handle differs from the canonical owner; only the server's principal can
  // authorize the retained copy and its known-unsent retry.
  await quiesce();
  await page.evaluate(async()=>{
    SYNC.queue=()=>{};
    DB.db.visits.push({id:'synthetic-alias-recovery',patientId:'long',notes:'Synthetic alias recovery'});APPX.dirty=true;
    const released=await SYNC._json('api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if(!released.ok||released.body?.ok!==true)throw Error('Synthetic expiry setup could not release the session');
    await SESSION.expire('server');
  });
  assert.equal(await page.evaluate(()=>SYNC.loadOutbox()?.ownerId),'fx-caregiver');
  await submitLogin(alias,fixture.passwords[username]);
  await page.locator('[data-act="login-resume-held"]').waitFor({timeout:30000});
  await page.locator('[data-act="login-resume-held"]').click();await openWorkspace();
  assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),0);
  assert(fixture.state().db.visits.some(v=>v.id==='synthetic-alias-recovery'));
  assert.equal(await page.evaluate(()=>AUTH.user.username),username);

  // A credential-only migrated account is synthesized only from the verified
  // host's response, then rebased under its real ID on a later reload.
  await quiesce();
  fixture.change(s=>{s.db.users=s.db.users.filter(u=>u.username!==username);});
  from=events.length;await page.reload();await openWorkspace();
  assert(events.slice(from).includes('whoami'));assert(events.slice(from).includes('state'));
  assert.equal(await page.evaluate(()=>AUTH.user.id),'fx-caregiver');
  assert.equal(await page.evaluate(()=>SYNC._pageOwnerId),'fx-caregiver');
  assert.equal(await page.evaluate(()=>SYNC.hasPendingLocal()),false,'the credential-only user must not create a phantom patch');
  assert.deepEqual(errors,[]);
  await context.close();

  // On first password change, a post-change scoped row with a different ID
  // must not be silently substituted for the authenticated temporary account.
  fixture.change(s=>{s.creds[firstUser].mustChange=true;const u=s.db.users.find(x=>x.username===firstUser);u.mustChange=true;u.mustChangePassword=true;});
  const firstContext=await browser.newContext({viewport:{width:1280,height:800}});
  const firstErrors=[];
  await firstContext.route('**/*',async route=>{
    const request=route.request(), address=request.url();
    if(address.startsWith('blob:')||address.startsWith('data:'))return route.continue();
    if(!address.startsWith(base+'/'))return route.abort();
    const url=new URL(address);
    if(request.method()==='GET'&&url.pathname==='/api/state'){
      if(url.searchParams.has('fast'))return route.fulfill({status:503,json:{ok:false,error:'Synthetic fast read unavailable'}});
      const response=await route.fetch(),body=await response.json();
      const row=body.db?.users?.find(u=>u.username===firstUser);if(row)row.id='synthetic-conflicting-id';
      return route.fulfill({response,json:body});
    }
    return route.continue();
  });
  const firstPage=await firstContext.newPage();firstPage.on('pageerror',e=>firstErrors.push(e.message));
  await firstPage.goto(base+'/carelink-v6.html');await firstPage.locator('[data-act="goto-login"]').first().click();
  const form=firstPage.locator('form[data-form="login6"]');
  await form.locator('[name="username"]').fill(firstUser);await form.locator('[name="password"]').fill(fixture.passwords[firstUser]);
  await form.locator('[type="submit"]').click();
  const gate=firstPage.locator('form[data-form="mustchange6"]');await gate.waitFor({timeout:30000});
  await gate.locator('[name="current"]').fill(fixture.passwords[firstUser]);
  await gate.locator('[name="password"]').fill('Orchid#Velvet2032!Xyz');await gate.locator('[name="password2"]').fill('Orchid#Velvet2032!Xyz');
  await gate.locator('[type="submit"]').click();
  await firstPage.waitForFunction(()=>!AUTH.user&&!LOGIN6.mustChangeBusy&&/scoped account did not match/i.test(LOGIN6.error),null,{timeout:45000});
  assert.equal(await firstPage.evaluate(()=>SYNC.sessionToken),null);
  assert.equal(await firstPage.evaluate(()=>sessionStorage.getItem('carelink.session.unopened')),null);
  assert.deepEqual(firstErrors,[]);
  console.log('Session boundary browser: unopened release/reload, verified resume, unavailable identity, scoped mismatch and first-password identity passed.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
