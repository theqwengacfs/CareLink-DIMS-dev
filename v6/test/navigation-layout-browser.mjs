/* Synthetic-only actual-browser navigation branding, behavior and keyboard audit. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1366,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
 await page.route('**/*',route=>/^(file|data):/.test(route.request().url())?route.continue():route.abort());
 await page.goto(pathToFileURL(path.join(root,'public/carelink-v6.html')).href);
 await page.evaluate(()=>{
  DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='chief');
  APPX.screen='app';APPX.view='home';DB.db.personalPrefs[AUTH.user.id]={navRail:true,navAutoFold:true,navRailExplicit:true,uiEpoch:691};
  NAVP._tempOpen=false;NAVP._workspaceEngaged=false;render();
 });
 const folded=async()=>page.locator('.app.shell').evaluate(el=>el.classList.contains('np-rail'));
 assert.equal(await folded(),true);
 const navLogo=await page.locator('.np-brand img').getAttribute('src');
 assert.ok(navLogo.startsWith('data:image/png;base64,'));
 assert.deepEqual(Buffer.from(navLogo.split(',')[1],'base64'),fs.readFileSync(path.join(root,'v6/assets/lomamo-logo.png')),'rail embeds the original logo bytes');
 assert.equal(await page.locator('.np-brand img').getAttribute('alt'),'LOMAMO Foundation');
 for(const theme of ['foundation','night']){
  await page.evaluate(theme=>{DB.db.personalPrefs[AUTH.user.id].wtheme=theme;WTHEME.apply(AUTH.user);},theme);
  const info=await page.locator('.np-brand').evaluate(e=>({image:e.querySelector('img').getBoundingClientRect().width,visible:[...e.querySelectorAll('.np-brand-top,.np-id,.np-account-name')].filter(x=>getComputedStyle(x).display!=='none').length,background:getComputedStyle(e).backgroundImage,oldX:e.querySelectorAll('.np-x').length}));
  assert.ok(info.image>=40);assert.equal(info.visible,0);assert.equal(info.oldX,0);
 }
 // A rail destination expands the pane immediately and stays open through
 // redraws, other destinations, focus/clicks, and programmatic restoration.
 await page.locator('#npane [data-act="go"][data-v="devconsole"]').click();
 await page.waitForFunction(()=>APPX.view==='devconsole');
 assert.equal(await folded(),false);
 await page.evaluate(()=>render());assert.equal(await folded(),false);
 await page.locator('#content').click({position:{x:20,y:20}});assert.equal(await folded(),false);
 await page.evaluate(()=>{const b=document.createElement('button');b.type='button';b.id='synthetic-keyboard-control';b.textContent='Synthetic control';document.querySelector('#content').prepend(b)});
 await page.locator('#synthetic-keyboard-control').focus();await page.keyboard.press('Space');assert.equal(await folded(),false,'keyboard control activation is not a scroll');
 await page.evaluate(()=>{const c=document.querySelector('#content');c.scrollTop=100;});await page.waitForTimeout(150);assert.equal(await folded(),false,'programmatic restore should not fold');
 await page.locator('#npane [data-act="go"][data-v="home"]').click();await page.waitForFunction(()=>APPX.view==='home');assert.equal(await folded(),false,'another navigation keeps expansion');
 // Test the asynchronous View Transition path: callback runs after click returns.
 await page.evaluate(()=>{viewTransitionAllowed=()=>true;document.startViewTransition=fn=>{let done=new Promise(resolve=>setTimeout(()=>{fn();resolve()},30));return {finished:done}}});
 await page.locator('#npane [data-act="go"][data-v="devconsole"]').click();await page.waitForFunction(()=>APPX.view==='devconsole');assert.equal(await folded(),false,'asynchronous transitions preserve hold');
 await page.locator('#content').hover({position:{x:20,y:20}});await page.mouse.wheel(0,180);await page.waitForFunction(()=>document.querySelector('.app.shell').classList.contains('np-rail'));
 // Explicit rail preference must expand and fold correctly too.
 await page.locator('.cb-fold-btn').click();assert.equal(await folded(),false);
 await page.locator('.cb-fold-btn').click();assert.equal(await folded(),true);
 await page.locator('.cb-fold-btn').click();assert.equal(await folded(),false);
 await page.locator('#npane [data-act="nav-autofold"]').click();
 assert.equal(await page.evaluate(()=>NAVP.prefs(AUTH.user).autoFold),false);
 await page.locator('#content').hover({position:{x:20,y:20}});await page.mouse.wheel(0,180);await page.waitForTimeout(100);assert.equal(await folded(),false,'pinned pane survives wheel');
 await page.locator('.cb-fold-btn').click();assert.equal(await folded(),true,'explicit fold works while pinned');
 await page.locator('.cb-fold-btn').click();assert.equal(await folded(),false,'explicit expand works while pinned');
 // Phone drawer has a working labelled close, backdrop, Escape and focus return.
 for(const width of [768,390,320]){
  await page.setViewportSize({width,height:800});
  await page.evaluate(()=>{APPX.navOpen=false;render();});
  const opener=page.locator('.sheet-all');await opener.click();
  assert.equal(await opener.getAttribute('aria-expanded'),'true');
  assert.equal(await page.locator('.np-close').isVisible(),true);
  assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains('np-close')),true);
  await page.keyboard.press('Escape');assert.equal(await page.locator('.app.shell').evaluate(e=>e.classList.contains('np-open')),false);
  assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains('sheet-all')),true);
  await page.locator('.sheet-all').click();
  const group=page.locator('#npane [data-act="nav-group"]').last();
  const groupName=await group.getAttribute('data-g');await group.focus();await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>document.activeElement?.dataset.act),'nav-group');
  assert.equal(await page.evaluate(()=>document.activeElement?.dataset.g),groupName);
  await page.locator('.np-close').click();
  assert.equal(await page.locator('.app.shell').evaluate(e=>e.classList.contains('np-open')),false);
  await page.locator('.sheet-all').click();await page.locator('.np-scrim').click({position:{x:width-8,y:400},force:true});
  assert.equal(await page.locator('.app.shell').evaluate(e=>e.classList.contains('np-open')),false);
 }
 // Emulated touch: tablet workspace swipe and phone drawer taps. This is not
 // a substitute for acceptance on physical hardware.
 const touch=await browser.newContext({viewport:{width:1280,height:800},hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
 try{
  const p=await touch.newPage();await p.route('**/*',r=>/^(file|data):/.test(r.request().url())?r.continue():r.abort());
  await p.goto(pathToFileURL(path.join(root,'public/carelink-v6.html')).href);
  await p.evaluate(()=>{DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='chief');APPX.screen='app';APPX.view='home';DB.db.personalPrefs[AUTH.user.id]={navRail:true,navAutoFold:true,uiEpoch:691};NAVP._tempOpen=false;NAVP._workspaceEngaged=false;render();});
  await p.locator('#npane [data-act="go"][data-v="devconsole"]').tap();await p.waitForFunction(()=>APPX.view==='devconsole');
  assert.equal(await p.locator('.app.shell').evaluate(e=>e.classList.contains('np-rail')),false);
  const cdp=await touch.newCDPSession(p);const r=await p.locator('#content').boundingBox(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-100}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await p.waitForFunction(()=>document.querySelector('.app.shell').classList.contains('np-rail'));
  await p.setViewportSize({width:390,height:844});await p.evaluate(()=>{APPX.navOpen=false;render()});
  await p.locator('.sheet-all').tap();assert.equal(await p.locator('.np-close').isVisible(),true);
  await p.locator('.np-close').tap();assert.equal(await p.locator('.app.shell').evaluate(e=>e.classList.contains('np-open')),false);
 }finally{await touch.close()}
 console.log('Navigation: rail branding, held expansion, asynchronous transition, wheel folding, pin/manual control, keyboard/focus, and emulated touch at desktop/tablet/phone widths passed.');
}finally{await browser.close();}
