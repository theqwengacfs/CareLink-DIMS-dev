/* Synthetic-only real-browser audit of sampled role workspaces and AI dock. */
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
 await page.route('**/*',r=>/^(file|data):/.test(r.request().url())?r.continue():r.abort());
 await page.goto(pathToFileURL(path.join(root,'public/carelink-v6.html')).href);
 await page.evaluate(()=>{DB.load();DB.seedDemo()});
 for(const [width,height] of [[1440,900],[1024,768],[768,800],[390,844],[320,568]]){
  await page.setViewportSize({width,height});
  for(const role of ['director','countyadmin','assistant','mcm','caregiver','finance','mediahead']) for(const theme of ['foundation','night']){
   const result=await page.evaluate(({role,theme})=>{
    AUTH.user=DB.db.users.find(u=>u.roleId===role);AUTH.mustChange=false;
    DB.db.personalPrefs[AUTH.user.id]={wtheme:theme,navAutoFold:false,uiEpoch:691};
    APPX.screen='app';APPX.view='home';APPX.params={};APPX.navOpen=false;APPX.aiOpen=false;NAVP._tempOpen=false;render();
    const shell=document.querySelector('.app.shell'),header=document.querySelector('.topbar'),content=document.querySelector('#content');
    const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
    const issues=[];
    if(!shell||!content||!header)return {issues:['missing workspace']};
    if(shell.scrollWidth>shell.clientWidth+1)issues.push('shell overflow');
    const controls=[...header.querySelectorAll('button,[data-live],[data-sync-chip]')].filter(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0});
    for(const el of controls){const r=rect(el);if(r.left< -1||r.right>innerWidth+1)issues.push('header outside viewport: '+(el.getAttribute('aria-label')||el.dataset.act||el.className));}
    return {issues,header:rect(header),content:rect(content),title:document.querySelector('.cb-console-name')?.textContent};
   },{role,theme});
   assert.deepEqual(result.issues,[],JSON.stringify({width,role,theme,result}));
   assert.ok(result.header.height>0&&result.content.width>0&&result.title,JSON.stringify({width,role,theme,result}));
  }
 }
 // Exercise every synthetic account's home shell, not just the sampled roles.
 const userCount=await page.evaluate(()=>DB.db.users.length);
 for(const [width,height] of [[1440,900],[320,568]]) for(const theme of ['foundation','night']){
  await page.setViewportSize({width,height});
  for(let index=0;index<userCount;index++){
   const result=await page.evaluate(({index,theme})=>{
    AUTH.user=DB.db.users[index];AUTH.mustChange=false;
    DB.db.personalPrefs[AUTH.user.id]={wtheme:theme,navAutoFold:false,uiEpoch:691};
    APPX.screen='app';APPX.view='home';APPX.params={};APPX.navOpen=false;APPX.aiOpen=false;NAVP._tempOpen=false;render();
    const shell=document.querySelector('.app.shell'),content=document.querySelector('#content'),header=document.querySelector('.topbar');
    if(!shell||!content||!header)return {index,role:AUTH.user.roleId,error:'missing shell'};
    if(shell.scrollWidth>shell.clientWidth+1)return {index,role:AUTH.user.roleId,error:'horizontal shell overflow'};
    for(const e of header.querySelectorAll('button,[data-live],[data-sync-chip]')){
     const s=getComputedStyle(e),r=e.getBoundingClientRect();if(s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0&&(r.left< -1||r.right>innerWidth+1))return {index,role:AUTH.user.roleId,error:'header control outside viewport',control:e.getAttribute('aria-label')||e.dataset.act||e.className};
    }
    return null;
   },{index,theme});
   assert.equal(result,null,JSON.stringify({width,theme,result}));
  }
 }
 for(const [width,height] of [[1440,900],[768,800],[390,844],[320,568],[320,420]]) for(const theme of ['foundation','night']){
  await page.setViewportSize({width,height});
  const result=await page.evaluate(theme=>{
   AUTH.user=DB.db.users.find(u=>u.roleId==='countyadmin');DB.db.personalPrefs[AUTH.user.id]={wtheme:theme,uiEpoch:691};
   APPX.screen='app';APPX.view='home';APPX.aiOpen=true;APPX.navOpen=false;AI.history=[];render();
   const panel=document.querySelector('.ai-panel');if(!panel)return {missing:true};
   const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
   const p=rect(panel),head=rect(panel.querySelector('.ai-h')),body=rect(panel.querySelector('.ai-body')),chips=rect(panel.querySelector('.ai-chips')),input=rect(panel.querySelector('.ai-in'));
   return {p,head,body,chips,input,text:panel.innerText,close:rect(panel.querySelector('[data-act="close-ai"]'))};
  },theme);
  assert.ok(!result.missing,JSON.stringify({width,theme,result}));
  assert.ok(result.p.left>=0&&result.p.right<=width+1&&result.p.top>=0&&result.p.bottom<=height+1,JSON.stringify({width,height,theme,result}));
  assert.ok(result.head.bottom<=result.body.top+1&&result.body.bottom<=result.chips.top+1&&result.chips.bottom<=result.input.top+1&&result.input.bottom<=result.p.bottom+1&&result.body.height>=60,JSON.stringify({width,height,theme,result}));
  assert.match(result.text,/AI DRAFT/);assert.match(result.text,/unverified/);assert.match(result.text,/Do not enter confidential patient information/);
  await page.locator('.ai-panel [data-act="close-ai"]').click();assert.equal(await page.locator('.ai-panel').count(),0);
 }
 // On a real assistant panel, check text on its actual opaque surfaces across
 // the built-in theme catalogue rather than relying on palette tokens alone.
 await page.setViewportSize({width:390,height:844});
 const contrastFailures=await page.evaluate(()=>{
  AUTH.user=DB.db.users.find(u=>u.roleId==='countyadmin');APPX.aiOpen=true;AI.history=[];render();
  const parse=s=>(s.match(/[\d.]+/g)||[]).slice(0,3).map(Number);
  const lum=c=>c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
  const errors=[];
  for(const theme of WTHEMES){
   DB.db.personalPrefs[AUTH.user.id]={wtheme:theme.id,uiEpoch:691};WTHEME.apply(AUTH.user);
   for(const [selector,parent] of [['.ai-dept-card b','.ai-dept-card'],['.ai-dept-card div','.ai-dept-card'],['.ai-dept-card span','.ai-dept-card'],['.ai-chip','.ai-chip'],['.ai-msg.bot','.ai-msg.bot'],['.ai-draft-tag','.ai-draft-tag']]){
    const el=document.querySelector(selector),bg=document.querySelector(parent);const fg=parse(getComputedStyle(el).color),back=parse(getComputedStyle(bg).backgroundColor);
    const a=lum(fg),b=lum(back),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    if(!Number.isFinite(ratio)||ratio<4.5)errors.push({theme:theme.id,selector,fg,back,ratio});
   }
  }
  return errors;
 });
 assert.deepEqual(contrastFailures,[],JSON.stringify(contrastFailures));
 // Preserve unsent text during a background redraw, but never across accounts.
 await page.locator('#aiInput').fill('Synthetic draft');await page.locator('#aiInput').focus();
 await page.evaluate(()=>renderAIDock());
 assert.equal(await page.locator('#aiInput').inputValue(),'Synthetic draft');assert.equal(await page.evaluate(()=>document.activeElement.id),'aiInput');
 await page.evaluate(()=>{AUTH.user=DB.db.users.find(u=>u.roleId==='director');renderAIDock()});
 assert.equal(await page.locator('#aiInput').inputValue(),'');
 await page.locator('#aiInput').focus();await page.keyboard.press('Escape');assert.equal(await page.locator('.ai-panel').count(),0);
 assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('ai-fab')),true);
 console.log(`Workspace visual: seven roles at five viewports, plus ${userCount} synthetic accounts at phone/desktop widths, Foundation/Night themes. AI dock: five viewport sizes, safety labels, computed text contrast across built-in themes, draft focus/account isolation and close/Escape passed.`);
}finally{await browser.close();}
