/* Real Chromium with an isolated synthetic API and KV fixture. A referral
   marker must be noticed outside its desk, including after a page reload. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const f=await clinicalFixture({referralDesk:true}), username='mcm.kisumu', rootKey='carelink_cloud_v66';
process.env.VERCEL_ENV='production';
f.change(s=>{s.db.meta.synthetic=false;s.db.meta.label='Isolated hosted referral browser fixture';
  s.db.referralEntities=[{id:'synthetic-facility',name:'Synthetic facility',county:'Kisumu',active:true,status:'verified'}];});
const payload={id:'fx-referral-clinician',facilityId:'synthetic-facility'},command='desk.permit',requestId='synthetic-referral-session-001';
const fingerprint=crypto.createHash('sha256').update(JSON.stringify([requestId,command,payload])).digest('hex');
// The synthetic provider commits the actual command but loses its answer.
f.loseNextCommitResponse();
let response=await f.call('workspace-flows',{method:'POST',token:f.tokens[username],body:{requestId,command,payload}});
assert.equal(response.status,503,JSON.stringify(response.body));
const receipt=structuredClone(f.state().workspaceFlowLedger.receipts.find(r=>r.id===requestId));
assert.ok(receipt);assert.equal(receipt.recoveryFingerprint,fingerprint);
// Model an evicted/missing receipt without removing the committed decision.
f.change(s=>{s.workspaceFlowLedger.receipts=s.workspaceFlowLedger.receipts.filter(r=>r.id!==requestId);});
assert.equal((await f.call('auth/logout',{method:'POST',token:f.tokens[username]})).status,200);

const errors=[],requests=[];let browser;
const server=http.createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){
      requests.push({url:req.url,method:req.method});
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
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
  await new Promise(resolve=>server.listen(0,'0.0.0.0',resolve));const base='http://127.0.0.1:'+server.address().port;
  const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});
  const cookie=f.jar.cookie,index=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,index),value:cookie.slice(index+1),url:base,httpOnly:true,sameSite:'Lax'}]);
  await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);
  await page.goto(base+'/carelink-v6.html');
  const account=f.accounts.find(a=>a.username===username);
  const marker={account:JSON.stringify([account.id,username]),requestId,command,fingerprint,version:'referral-recovery-v2'};
  await page.evaluate(row=>REFERRAL_RECOVERY.browserStore().add(row),marker);
  await page.reload(); // the desk has not been visited in this page
  await page.locator('[data-act="goto-login"]').first().click();
  const form=page.locator('form[data-form="login6"]');
  await form.locator('[name="username"]').fill(username);await form.locator('[name="password"]').fill(f.passwords[username]);
  await form.locator('[type="submit"]').click();
  await page.waitForFunction(()=>AUTH.user&&APPX.screen==='app'&&HOSTED_REFERRALS.recoveryStatus()?.pending);
  await page.evaluate(()=>{SYNC.stopPolling();SESSION.stop?.();});
  assert.notEqual(await page.evaluate(()=>APPX.view),'cccdesk');
  assert.equal(await page.evaluate(()=>SYNC.settled()),false);
  assert.notEqual(await page.evaluate(()=>SYNC.label()),'Online · all saved');
  assert.notEqual(await page.evaluate(()=>SYNC.tone()),'ok');
  let settled=await page.evaluate(()=>SYNC.settleBeforeLeaving());
  assert.equal(settled.ok,false);assert.equal(settled.reason,'external_action_unconfirmed');
  const beforeControl=requests.filter(r=>r.url==='/api/session/save-control').length;
  await page.evaluate(()=>ACTIONS.logout());
  assert.match(await page.locator('[aria-label="Work is not yet confirmed"]').innerText(),/action or recovery check/i);
  assert.equal(requests.filter(r=>r.url==='/api/session/save-control').length,beforeControl);
  assert.equal(requests.filter(r=>r.url==='/api/auth/logout').length,0);
  await page.evaluate(()=>{closeAllModals(true);openSyncModal();});
  assert.equal(await page.locator('[data-act="sync-check-referral-recovery"]').count(),1,'recovery is reachable outside the desk');
  let unchanged=f.kv.get(rootKey);
  await page.evaluate(()=>ACTIONS['sync-check-referral-recovery']());
  assert.equal(f.kv.get(rootKey),unchanged,'a missing receipt check is read-only');
  assert.equal(await page.evaluate(()=>HOSTED_REFERRALS.recoveryStatus().pending),true);
  assert.deepEqual(await page.evaluate(account=>REFERRAL_RECOVERY.browserStore().get(account),marker.account),marker);
  assert.equal(requests.filter(r=>r.url==='/api/workspace-flows'&&r.method==='POST').length,0,'a missing receipt never replays a command');
  // Restore only the exact typed receipt in the fixture; the check must clear
  // the marker without issuing another command or rewriting server storage.
  f.change(s=>{s.workspaceFlowLedger.receipts.push(receipt);});unchanged=f.kv.get(rootKey);
  await page.evaluate(()=>ACTIONS['sync-check-referral-recovery']());
  assert.equal(f.kv.get(rootKey),unchanged);assert.equal(await page.evaluate(()=>HOSTED_REFERRALS.recoveryStatus().pending),false);
  assert.equal(await page.evaluate(account=>REFERRAL_RECOVERY.browserStore().get(account),marker.account),null);
  assert.equal(requests.filter(r=>r.url==='/api/workspace-flows'&&r.method==='POST').length,0);
  await page.evaluate(()=>closeAllModals(true));
  assert.equal(await page.evaluate(()=>SYNC.settled()),true);

  // An inaccessible IndexedDB is not proof that the account has no marker.
  const unavailable=await page.evaluate(async()=>{
    window.__nativeIdbOpen=indexedDB.open.bind(indexedDB);indexedDB.open=()=>{throw Error('Synthetic storage blocked');};
    const checked=await HOSTED_REFERRALS.watchSession();return {checked,status:HOSTED_REFERRALS.recoveryStatus(),settled:SYNC.settled(),label:SYNC.label(),tone:SYNC.tone()};
  });
  assert.equal(unavailable.checked,false);assert.equal(unavailable.status.state,'unavailable');assert.equal(unavailable.settled,false);assert.notEqual(unavailable.tone,'ok');
  settled=await page.evaluate(()=>SYNC.settleBeforeLeaving());assert.equal(settled.ok,false);assert.equal(settled.reason,'external_action_unconfirmed');
  await page.evaluate(async()=>{indexedDB.open=window.__nativeIdbOpen;await HOSTED_REFERRALS.watchSession();});
  assert.equal(await page.evaluate(()=>SYNC.settled()),true);

  // A marker written after the save-control report is rechecked before logout.
  const control=await page.evaluate(()=>settleThenLeave());assert.equal(control.ok,true,JSON.stringify(control));
  const late={...marker,requestId:'synthetic-referral-session-late'};
  await page.evaluate(row=>REFERRAL_RECOVERY.browserStore().add(row),late);
  const releases=requests.filter(r=>r.url==='/api/auth/logout').length;
  assert.equal(await page.evaluate(()=>SYNC.logout()),false);
  assert.equal(requests.filter(r=>r.url==='/api/auth/logout').length,releases,'a late marker prevents release');
  assert.equal(await page.evaluate(()=>HOSTED_REFERRALS.recoveryStatus().pending),true);
  assert.deepEqual(await page.evaluate(account=>REFERRAL_RECOVERY.browserStore().get(account),late.account),late);
  assert.deepEqual(errors,[]);
  console.log('Referral session safety browser: reload, outside-desk warning/check, missing and exact receipts, blocked storage and late marker before logout passed.');
}finally{
  delete process.env.VERCEL_ENV;
  await browser?.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));
}
