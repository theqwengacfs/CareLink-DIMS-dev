/* Optional full-stack Chromium regression. All accounts, data and storage are
   synthetic; the browser is prevented from reaching anything but this fixture.
   Install playwright-core and @sparticuz/chromium (or set CHROMIUM_PATH). */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {chromium} from 'playwright-core';
import {isSnapshotRead, conditionalPrimaryRead} from './kv-primary-read.cjs';

const require=createRequire(import.meta.url);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const kv=new Map();
const reply=(result,status=200)=>({ok:status>=200&&status<300,status,json:async()=>({result})});
// The API's only outbound traffic is a fake Redis REST service in memory.
globalThis.fetch=async(input,init={})=>{
  const url=new URL(String(input));
  assert.equal(url.origin,'https://sync-browser-fixture.test','fixture must never reach a real provider');
  if(url.pathname.startsWith('/del/')){kv.delete(decodeURIComponent(url.pathname.slice(5)));return reply(1);}
  const [op,...a]=JSON.parse(init.body||'[]');
  if(op==='GET') return reply(kv.get(a[0])??null);
  if(op==='EXISTS') return reply(kv.has(a[0])?1:0);
  if(op==='SET'){
    if(a.includes('NX')&&kv.has(a[0])) return reply(null);
    kv.set(a[0],String(a[1]));return reply('OK');
  }
  if(op==='EVAL'){
    const [script,count,key,...args]=a;assert.equal(Number(count),1);
    if(isSnapshotRead(script)) return reply(conditionalPrimaryRead(kv,key,args[0]));
    if(script==="return redis.call('GET', KEYS[1])") return reply(kv.get(key)??null);
    if(script.includes('redis.sha1hex')){
      const old=kv.get(key),digest=old===undefined?'missing':crypto.createHash('sha1').update(old).digest('hex');
      if(digest!==args[0]) return reply(old===args[1]?2:0);
      kv.set(key,args[1]);return reply(1);
    }
    if(kv.get(key)!==String(args[0])) return reply(0);
    if(script.includes('DEL')) kv.delete(key);
    return reply(1);
  }
  throw Error('Unexpected synthetic Redis operation: '+op);
};
for(const key of Object.keys(process.env)) if(/^(?:CARELINK_|KV_|REDIS_|UPSTASH_|STORAGE_)/.test(key)) delete process.env[key];
process.env.KV_REST_API_URL='https://sync-browser-fixture.test';
process.env.KV_REST_API_TOKEN='synthetic-sync-browser-fixture';
const {default:handler}=await import('../../api/index.js');
const server=http.createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){
      const parts=[];for await(const part of req) parts.push(part);
      req.body=parts.length?JSON.parse(Buffer.concat(parts).toString('utf8')):{};
      await handler(req,res);return;
    }
    const pathname=new URL(req.url,'http://fixture').pathname;
    let target=pathname==='/'?'index.html':pathname.replace(/^\//,'');
    if(target==='carelink-v6.html') target='public/carelink-v6.html';
    if(!fs.existsSync(path.join(root,target))) target='public/'+target;
    const file=path.resolve(root,target);
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
    res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.png')?'image/png':'application/json');
    res.end(fs.readFileSync(file));
  }catch(error){res.writeHead(500);res.end('Synthetic fixture error');console.error(error);}
});
const readState=()=>{
  const doc=JSON.parse(kv.get('carelink_cloud_v66'));
  if(doc.format==='carelink-cloud-gzip-v1') return JSON.parse(zlib.gunzipSync(Buffer.from(doc.data,'base64')));
  if(doc.format==='carelink-cloud-gzip-sharded-v1'){
    const encoded=doc.shardKeys.map(k=>kv.get(k)).join('');
    return JSON.parse(zlib.gunzipSync(Buffer.from(encoded,'base64')));
  }
  return doc;
};
let browser;
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  await context.route('**/*',route=>{
    const url=route.request().url();
    return url.startsWith(base+'/')||url.startsWith('blob:')||url.startsWith('data:') ? route.continue() : route.abort();
  });
  const {run}=require('./dom.js').makeCtx();
  run(`DB.db=DB.blank();seedSyntheticDataset(DB.db,new Date('2026-11-22T00:00:00.000Z'),{patients:12});DB.db.meta.demoMode=false;DB.db.meta.synthetic=true;DB.db.meta.label='Synthetic isolated browser fixture';`);
  const fixture=JSON.parse(run('JSON.stringify(DB.db)'));
  const password='Synthetic#BrowserChief2029!';
  const setup=await context.request.post(base+'/api/setup',{data:{admin:{username:'chief.admin',password,name:'Synthetic Browser Chief'},db:fixture}});
  assert.equal(setup.status(),200,await setup.text());
  const page=await context.newPage(),errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',request=>{
    if(request.url()===base+'/api/state'&&request.method()==='PUT'){
      try{writes.push(JSON.parse(request.postData()||'{}'));}catch{}
    }
  });
  await page.goto(base+'/carelink-v6.html');
  await page.waitForSelector('[data-act="goto-login"]');
  await page.locator('[data-act="goto-login"]').first().click();
  const form=page.locator('form[data-form="login6"]');
  await form.locator('[name="username"]').fill('chief.admin');
  await form.locator('[name="password"]').fill(password);
  await form.locator('[type="submit"]').click();
  await page.waitForFunction(()=>AUTH.user?.roleId==='chief'&&APPX.screen==='app',{timeout:30000});
  await page.waitForFunction(()=>SYNC.sessionToken&&!SYNC._inflight&&!SYNC._pulling);
  // Settle any automatic first-login preferences before creating the mixed
  // batch, so its two outcomes are the ones this test is exercising.
  await page.evaluate(async()=>{SYNC.stopPolling();clearTimeout(SYNC._timer);await SYNC.push();});

  // The host really commits one row, rejects another and stores the mixed
  // outcome; the browser loses only the HTTP response, not the commit.
  let lost=false,mixed=null;
  await page.route('**/api/state',async route=>{
    if(!lost&&route.request().method()==='PUT'){
      lost=true;const response=await route.fetch();mixed=await response.json();await route.abort('failed');return;
    }
    await route.continue();
  });
  await page.evaluate(async()=>{
    SYNC.stopPolling();
    DB.db.syntheticRows=[{id:'synthetic-mixed-accepted',value:'fixture only'}];
    DB.db.stateWriteReceipts=[{id:'synthetic-forbidden',value:'fixture only'}];
    APPX.dirty=true;
    await SYNC.push();
  });
  assert.equal(lost,true);
  assert.equal(mixed.rejected.length,1,'the real host returns one per-row refusal');
  assert.equal((await page.evaluate(()=>SYNC.heldOutbox())),2);
  const original=await page.evaluate(()=>Store.get(SYNC_OUTBOX_KEY));
  const recovery=await page.evaluate(()=>SYNC.attemptOutbox());
  assert.equal(recovery,false,'a receipt recording a refusal must never be treated as a complete save');
  assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),2,'all mixed-outcome work remains held');
  assert.notEqual(await page.evaluate(()=>SYNC.label()),'Online · all saved');
  // Explicit resend also receives the actual duplicate response, in which
  // `rejected` is a number, not the array used by older mock tests.
  await page.evaluate(raw=>{Store.set(SYNC_OUTBOX_KEY,raw);SYNC._unknownPushOutcome=true;},original);
  const duplicate=await page.evaluate(()=>SYNC.resendHeldWork());
  assert.equal(duplicate.ok,false,'a duplicate of a partly refused write is not a success');
  assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),2);

  // Remove the intentionally invalid synthetic fixture only, then exercise the
  // real sign-out handler and inspect the server copy, not the browser array.
  await page.unroute('**/api/state');
  await page.evaluate(()=>{
    SYNC.dropOutbox();delete DB.db.stateWriteReceipts;SYNC._unknownPushOutcome=false;
    SYNC._outboxBlocked=false;SYNC._outboxStorageFailed=false;SYNC._refusedRows=0;
    SYNC.clearTransitionReview();SYNC.rebase();APPX.dirty=false;SYNC.state='connected';
  });

  // A completely accepted save whose reply is lost is confirmed by its real
  // receipt and must settle without a second write.
  let completeLost=false;
  await page.route('**/api/state',async route=>{
    if(!completeLost&&route.request().method()==='PUT'){
      completeLost=true;const response=await route.fetch();assert.equal((await response.json()).rejected.length,0);
      await route.abort('failed');return;
    }
    await route.continue();
  });
  await page.evaluate(async()=>{ DB.db.syntheticRows.push({id:'synthetic-complete-lost',value:'fixture only'});APPX.dirty=true;await SYNC.push(); });
  assert.equal(completeLost,true);assert.equal(await page.evaluate(()=>SYNC.heldOutbox()),1);
  const writeCount=writes.length;
  await page.unroute('**/api/state');
  assert.equal(await page.evaluate(()=>SYNC.retryNow()),true,'retry checks the exact receipt and reaches a settled state');
  assert.equal(writes.length,writeCount,'receipt recovery must not send the already accepted work again');
  assert.equal(await page.evaluate(()=>SYNC.label()),'Online · all saved');

  // Neither local nor tab storage can hold the outbox. The original attempt
  // must still be checked in memory while this page remains open.
  await page.evaluate(()=>{
    const proto=Storage.prototype; window.__storageSet=proto.setItem;
    proto.setItem=function(k,v){if(k===SYNC_OUTBOX_KEY || String(k).startsWith(SYNC_OUTBOX_COPY_PREFIX)) throw new Error('synthetic storage denied'); return window.__storageSet.call(this,k,v);};
  });
  let pageOnlyLost=false;
  await page.route('**/api/state',async route=>{
    if(!pageOnlyLost&&route.request().method()==='PUT'){
      pageOnlyLost=true;const response=await route.fetch();assert.equal((await response.json()).rejected.length,0);
      await route.abort('failed');return;
    }
    await route.continue();
  });
  await page.evaluate(async()=>{ DB.db.syntheticRows.push({id:'synthetic-page-only-lost',value:'fixture only'});APPX.dirty=true;await SYNC.push(); });
  assert.equal(pageOnlyLost,true);
  const pageOnlyState=await page.evaluate(()=>({pageOnly:SYNC.pageOnlyHeld(),read:SYNC.readOutbox().status,box:SYNC.outbox,durable:Store.durable,message:SYNC.message}));
  assert.equal(pageOnlyState.pageOnly,true,JSON.stringify(pageOnlyState));
  await page.unroute('**/api/state');
  assert.equal(await page.evaluate(()=>SYNC.retryNow()),true,'page-only lost responses still use the frozen receipt');
  assert.equal(await page.evaluate(()=>SYNC.label()),'Online · saved (no device copy)');
  await page.evaluate(()=>{Storage.prototype.setItem=window.__storageSet;});

  // The direct low-level logout path must not bypass the save control.
  await page.evaluate(()=>{DB.db.syntheticRows.push({id:'synthetic-signout-work',value:'fixture only'});APPX.dirty=true;});
  assert.equal(await page.evaluate(()=>SYNC.logout()),false,'direct logout cannot leave unsaved work behind');
  assert.ok(await page.evaluate(()=>SYNC.sessionToken));
  // The host commits sign-out, but its HTTP answer is lost. The same browser
  // must keep its token and retry the release without writing another control.
  let lostLogout=false;
  const auditBefore=await page.evaluate(()=>(DB.db.audit||[]).filter(a=>a.action==='auth.logout').length);
  await page.route('**/api/auth/logout',async route=>{
    if(!lostLogout){lostLogout=true;const upstream=await route.fetch();assert.equal((await upstream.json()).ok,true);return route.abort('failed');}
    return route.continue();
  });
  await page.evaluate(()=>ACTIONS.logout());
  assert.equal(lostLogout,true);
  assert.ok(await page.evaluate(()=>AUTH.user&&SYNC.sessionToken&&SYNC._logoutReleasePending),'an unconfirmed release remains retryable');
  await page.unroute('**/api/auth/logout');
  await page.evaluate(()=>ACTIONS.logout());
  await page.waitForFunction(()=>!AUTH.user&&APPX.screen==='landing',{timeout:30000});
  assert.equal(await page.evaluate(()=>(DB.db.audit||[]).filter(a=>a.action==='auth.logout').length),auditBefore,
    'hosted sign-out does not append an unsent local logout event');
  const stored=readState();
  assert.equal(stored.audit.filter(a=>a.source==='server'&&a.action==='auth.logout'&&a.actor===stored.creds['chief.admin'].id).length,1,
    'lost sign-out response and retry create only one server logout event');
  assert.equal(stored.audit.filter(a=>a.source==='server'&&a.action==='sync.session_saved'&&a.actor===stored.creds['chief.admin'].id).length,1,
    'retrying the release does not create another save-control event');
  assert.ok(stored.db.syntheticRows.some(x=>x.id==='synthetic-signout-work'),'work was stored before the session ended');
  const audit=stored.db.audit.find(a=>a.action==='sync.session_saved');
  assert.ok(audit,'the session-save control audit reached the host, not just the browser');
  assert.equal(audit.source,'server');
  assert.equal(audit.actor,stored.creds['chief.admin'].id,'the host attributes the report to the authenticated session');
  assert.match(audit.detail,/browser reported/i,'the host records a client report, not an independent attestation');
  assert.ok(audit.meta?.controlId,'the host retained the retry-safe control identifier');
  assert.deepEqual(errors,[]);

  // Two actual tabs share device storage but have separate session storage.
  // If one arrives second, its different work stays in that page; if writes
  // interleave, the per-attempt device copies preserve both.
  const tabA=await context.newPage(),tabB=await context.newPage();
  await Promise.all([tabA.goto(base+'/carelink-v6.html'),tabB.goto(base+'/carelink-v6.html')]);
  const prepare=async(tab,name,id)=>tab.evaluate(({name,id})=>{
    SESSION.stop();SYNC.stopPolling();clearTimeout(SYNC._timer);SYNC.queue=()=>{};
    DB.db=DB.blank();AUTH.user={id:name,username:name,roleId:'caregiver'};AUTH.online=true;
    SYNC.storeToken('synthetic-'+name);SYNC.rev=12;SYNC.rebase();APPX.dirty=false;
    DB.db.visits.push({id,notes:'Synthetic tab work'});APPX.dirty=true;
  },{name,id});
  await prepare(tabA,'synthetic.tab-a','synthetic-tab-a-visit');
  await prepare(tabB,'synthetic.tab-b','synthetic-tab-b-visit');
  await Promise.all([tabA.evaluate(()=>SYNC.holdWork()),tabB.evaluate(()=>SYNC.holdWork())]);
  const retained=await Promise.all([tabA,tabB].map(tab=>tab.evaluate(()=>({
    keys:Object.keys(localStorage).filter(k=>k===SYNC_OUTBOX_KEY||k.startsWith(SYNC_OUTBOX_COPY_PREFIX)),
    values:Object.keys(localStorage).filter(k=>k===SYNC_OUTBOX_KEY||k.startsWith(SYNC_OUTBOX_COPY_PREFIX)).map(k=>JSON.parse(localStorage.getItem(k))),
    page:SYNC._unretainedAttempt,label:SYNC.label()
  }))));
  const ids=new Set(retained.flatMap(x=>[...x.values,...(x.page?[x.page]:[])].flatMap(b=>b.patches.map(p=>p.id))));
  assert.ok(ids.has('synthetic-tab-a-visit')&&ids.has('synthetic-tab-b-visit'),'neither tab loses its attempt');
  assert.ok(retained.every(x=>x.label!=='Online · all saved'));
  // Force the distinct-copy state regardless of OS scheduling and check both
  // tabs fail closed rather than choosing the last value of the legacy key.
  const inject=await tabB.evaluate(()=>{
    const candidate=SYNC._unretainedAttempt || SYNC.loadOutbox();
    const other=Object.assign({},candidate,{storageId:'synthetic-browser-copy-00001',sessionOnly:false,tabOnly:false,
      patches:[{c:'visits',id:'synthetic-extra-copy',set:{notes:'Synthetic extra'}}]});
    localStorage.setItem(SYNC_OUTBOX_COPY_PREFIX+other.storageId,JSON.stringify(other));return true;
  });
  assert.equal(inject,true);
  assert.equal(await tabA.evaluate(()=>SYNC.readOutbox().status),'unavailable');
  assert.equal(await tabB.evaluate(()=>SYNC.readOutbox().status),'unavailable');
  assert.equal(await tabA.evaluate(()=>SYNC.dropOutbox()),false);
  await tabA.close();await tabB.close();
  console.log('Sync browser: synthetic hosted recovery, server-audited sign-out, page-only retention and two-tab conflicting-copy guards passed.');
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
