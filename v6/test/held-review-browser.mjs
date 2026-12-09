/* Optional synthetic end-to-end held-work review in Chromium. The API uses an
   in-memory KV fixture and the browser cannot contact any external origin. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const fixture=await clinicalFixture();
const username='caregiver.nairobird';
let response=await fixture.call('auth/logout',{method:'POST',token:fixture.tokens[username]});
assert.equal(response.status,200,JSON.stringify(response.body));
const server=http.createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){
      const parts=[];for await(const p of req) parts.push(p);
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
  }catch(e){console.error(e);res.writeHead(500);res.end();}
});
let browser;
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  await context.route('**/*',route=>{
    const url=route.request().url();
    return url.startsWith(base+'/')||url.startsWith('blob:')||url.startsWith('data:')?route.continue():route.abort();
  });
  const page=await context.newPage(),errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url()===base+'/api/state'&&r.method()==='PUT')writes.push(JSON.parse(r.postData()||'{}'));});
  await page.goto(base+'/carelink-v6.html');
  await page.waitForSelector('[data-act="goto-login"]');
  await page.locator('[data-act="goto-login"]').first().click();
  const form=page.locator('form[data-form="login6"]');
  await form.locator('[name="username"]').fill(username);
  await form.locator('[name="password"]').fill(fixture.passwords[username]);
  await form.locator('[type="submit"]').click();
  await page.waitForFunction(()=>AUTH.user?.username==='caregiver.nairobird'&&APPX.screen==='app',{timeout:30000});
  await page.evaluate(async()=>{SYNC.stopPolling();clearTimeout(SYNC._timer);await SYNC.push();});
  assert(await page.evaluate(()=>DB.db.visits.some(x=>x.id==='fx-old-visit')),'fixture visit must be in this account’s scope');
  const install=async(value,opts={})=>page.evaluate(({value,opts})=>{
    const box={username:AUTH.user.username,ownerId:AUTH.user.id,rev:SYNC.rev,patches:[{c:'visits',id:'fx-old-visit',set:{notes:value},before:{}}],
      opIds:[],unknownOutcome:!opts.refused,refused:!!opts.refused};
    if(opts.refused){DB.db.visits.find(v=>v.id==='fx-old-visit').notes=opts.corrected;APPX.dirty=true;}
    Store.set(SYNC_OUTBOX_KEY,JSON.stringify(box));
    SYNC._unknownPushOutcome=!opts.refused;SYNC.markTransitionReview();SYNC.state='error';
  },{value,opts});
  const compare=async()=>{
    await page.evaluate(()=>openSyncModal());
    await page.locator('[data-act="sync-review-held"]').last().click();
    await page.waitForSelector('input#sync-review-apply-confirm, input#sync-review-confirm',{timeout:15000});
  };
  const accept=async()=>{
    await page.locator('#sync-review-confirm').check();
    await page.locator('[data-act="sync-review-confirm"]').click();
    await page.waitForFunction(()=>SYNC.heldOutbox()===0&&!SYNC.unconfirmedOutbox()&&!SYNC._heldReviewWrite,{timeout:15000});
  };

  // Legacy copy has no receipt identifier. It stays held; the person can see
  // the actual scoped values and explicitly request a new, conditional update.
  await install('Synthetic reviewed proposed value');
  const before=writes.length;
  assert.equal(await page.evaluate(()=>SYNC.retryNow()),false);
  assert.equal(writes.length,before,'a missing identifier must not cause an automatic replay');
  await compare();
  assert.match(await page.locator('body').innerText(),/Synthetic reviewed proposed value/);
  assert.match(await page.locator('body').innerText(),/Synthetic caregiver history/);
  await page.locator('[data-act="sync-review-apply"]').click();
  assert.equal(writes.length,before,'new update requires explicit confirmation');

  // Another write between comparison and the button must make the new update
  // fail, rather than overwrite a value that the person never reviewed.
  const concurrent=await page.evaluate(async()=>{
    const opId='synthetic-concurrent-review-00001';
    return SYNC._json('api/state',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({opId,baseRev:SYNC.rev,
      patches:[{c:'visits',id:'fx-old-visit',set:{notes:'Synthetic intervening value'},before:{}}]})});
  });
  assert.equal(concurrent.ok,true);assert.equal(concurrent.body.rejected.length,0);
  await page.locator('#sync-review-apply-confirm').check();
  await page.locator('[data-act="sync-review-apply"]').click();
  await page.waitForSelector('[data-act="sync-review-held"]',{timeout:15000});
  assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),1);
  assert.equal(fixture.state().db.visits.find(v=>v.id==='fx-old-visit').notes,'Synthetic intervening value');
  await page.locator('[data-act="sync-review-held"]').last().click();
  await page.waitForSelector('#sync-review-apply-confirm');
  assert.match(await page.locator('body').innerText(),/Synthetic intervening value/);
  await page.locator('#sync-review-apply-confirm').check();
  await page.locator('[data-act="sync-review-apply"]').click();
  await page.waitForSelector('#sync-review-confirm',{timeout:15000});
  assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),1,'new update alone must not silently erase the held copy');
  await accept();
  assert.equal(fixture.state().db.visits.find(v=>v.id==='fx-old-visit').notes,'Synthetic reviewed proposed value');
  assert(fixture.state().audit.some(a=>a.action==='sync.held_reviewed_update'&&a.source==='server'));
  assert(fixture.state().audit.some(a=>a.action==='sync.held_matches_reviewed'&&a.source==='server'));

  // If the reviewed update commits but the response is lost, a new comparison
  // can accept the current match without issuing that write a second time.
  await page.waitForFunction(()=>!SYNC._inflight&&!SYNC._pulling);
  await install('Synthetic lost review update');
  await compare();
  let lost=false;
  await page.route('**/api/state',async route=>{
    if(!lost&&route.request().method()==='PUT'){
      lost=true;const upstream=await route.fetch();assert.equal((await upstream.json()).rejected.length,0);
      return route.abort('failed');
    }
    return route.continue();
  });
  await page.locator('#sync-review-apply-confirm').check();
  await page.locator('[data-act="sync-review-apply"]').click();
  await page.waitForSelector('[data-act="sync-review-held"]',{timeout:15000});
  assert.equal(lost,true);assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),1);
  await page.unroute('**/api/state');
  const afterLost=writes.length;
  await page.locator('[data-act="sync-review-held"]').last().click();
  await page.waitForSelector('#sync-review-confirm',{timeout:15000});
  await accept();
  assert.equal(writes.length,afterLost,'matching comparison must not replay a lost reviewed update');
  assert.equal(fixture.state().db.visits.find(v=>v.id==='fx-old-visit').notes,'Synthetic lost review update');

  // A definite refusal can be corrected in the live page and reviewed as the
  // corrected diff, instead of permanently resending the refused version.
  await page.waitForFunction(()=>!SYNC._inflight&&!SYNC._pulling);
  await install('Synthetic refused old value',{refused:true,corrected:'Synthetic corrected value'});
  await compare();
  assert.match(await page.locator('body').innerText(),/corrections currently in this page/i);
  assert.match(await page.locator('body').innerText(),/Synthetic corrected value/);
  await page.locator('#sync-review-apply-confirm').check();
  await page.locator('[data-act="sync-review-apply"]').click();
  await page.waitForSelector('#sync-review-confirm',{timeout:15000});
  await accept();
  assert.equal(fixture.state().db.visits.find(v=>v.id==='fx-old-visit').notes,'Synthetic corrected value');

  // The server has already ended a session before the first chunk is sent.
  // Its 401 is a known refusal, not a lost commit. The new sign-in returns an
  // inline snapshot from before the recovery write, which must not be adopted
  // over that just-accepted update.
  await page.waitForFunction(()=>!SYNC._inflight&&!SYNC._pulling);
  const ended=await page.evaluate(async()=>SYNC._json('api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}));
  assert.equal(ended.ok,true);
  await page.evaluate(async()=>{
    SYNC.stopPolling();clearTimeout(SYNC._timer);
    DB.db.visits.find(v=>v.id==='fx-old-visit').notes='Synthetic first-401 recovery';APPX.dirty=true;
    await SYNC.push();
  });
  assert.equal(await page.evaluate(()=>Boolean(AUTH.user)),false);
  assert.equal(await page.evaluate(()=>SYNC.loadOutbox().definitelyUnsent),true);
  assert.equal(await page.evaluate(()=>Boolean(SYNC._unknownPushOutcome)),false);
  const recovered=await page.evaluate(({username,password})=>AUTH.loginOnline(username,password,'synthetic-device',{resumeHeldWork:true}),
    {username,password:fixture.passwords[username]});
  assert.equal(recovered.ok,true,JSON.stringify(recovered));
  assert.equal(fixture.state().db.visits.find(v=>v.id==='fx-old-visit').notes,'Synthetic first-401 recovery');
  assert.equal(await page.evaluate(()=>DB.db.visits.find(v=>v.id==='fx-old-visit').notes),'Synthetic first-401 recovery',
    'the pre-save inline snapshot must not replace the recovered value');
  assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),0);

  // The same person's access may narrow before a recovery sign-in. Preserve
  // the held edit, but never reopen the formerly scoped cached workspace.
  await page.waitForFunction(()=>!SYNC._inflight&&!SYNC._pulling);
  let aborted=false;
  await page.route('**/api/state',async route=>{
    if(!aborted&&route.request().method()==='PUT'){aborted=true;return route.abort('failed');}
    return route.continue();
  });
  await page.evaluate(async()=>{
    SYNC.stopPolling();clearTimeout(SYNC._timer);
    DB.db.visits.find(v=>v.id==='fx-old-visit').notes='Synthetic private held after scope change';APPX.dirty=true;
    await SYNC.push();
  });
  assert.equal(aborted,true);assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),1);
  await page.unroute('**/api/state');
  const release=await page.evaluate(async()=>{
    const r=await SYNC._json('api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    await SESSION.expire('server');return r.ok;
  });
  assert.equal(release,true);
  fixture.change(state=>{state.db.patients.find(p=>p.id==='return').areaId='manyatta';state.rev=(state.rev||0)+1;});
  const resumed=await page.evaluate(({username,password})=>AUTH.loginOnline(username,password,'synthetic-device',{resumeHeldWork:true}),
    {username,password:fixture.passwords[username]});
  assert.equal(resumed.ok,true,JSON.stringify(resumed));
  assert.equal(await page.evaluate(()=>DB.db.patients.some(p=>p.id==='return')),false,'the old patient is no longer in scope');
  assert.equal(await page.evaluate(()=>DB.db.visits.some(v=>v.id==='fx-old-visit')),false,'the old cached visit is not reopened');
  assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),1,'the unconfirmed edit remains held');
  const scoped=await page.evaluate(()=>SYNC.reviewHeldWork());
  assert.equal(scoped.ok,true);assert.equal(scoped.comparison.reviewable[0],false);
  assert.equal(scoped.comparison.details[0],null);assert.equal(scoped.comparison.canAccept,false);
  assert.deepEqual(errors,[]);
  console.log('Held review browser: scoped values, conditional updates, concurrent changes, lost responses, audited acceptance and recovery after scope narrowing passed.');
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
