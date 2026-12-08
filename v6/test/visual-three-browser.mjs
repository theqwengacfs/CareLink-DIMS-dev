/* Synthetic-only Chromium visual / print checks for the three requested items. */
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright-core';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
try{
 await page.route('**/*',r=>/^(file|data):/.test(r.request().url())?r.continue():r.abort());
 await page.goto(pathToFileURL(path.join(root,'public/carelink-v6.html')).href);
 await page.evaluate(()=>{
   DB.db=DB.blank();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='countyadmin');
   APPX.screen='app';APPX.view='home';window.print=()=>{};
   document.querySelector('#root').innerHTML='<div>WORKSPACE PRIVATE MARKER</div>';
 });
 const kinds=await page.evaluate(()=>Object.keys(FORM_KINDS));assert.equal(kinds.length,6);
 for(const width of [1440,768,390,320]){
  await page.setViewportSize({width,height:900});
  for(const kind of kinds){
   await page.evaluate(()=>closeAllModals());await page.waitForTimeout(250);
   await page.evaluate(kind=>ACTIONS['preview-blank-form']({kind}),kind);
   const data=await page.evaluate(()=>{
    const m=document.querySelector('.modal.document-preview'),b=m?.querySelector('.modal-b'),a=m?.querySelector('.print-area'),h=m?.querySelector('.modal-h'),f=m?.querySelector('.modal-f');
    const r=e=>{const x=e.getBoundingClientRect();return {left:x.left,right:x.right,top:x.top,bottom:x.bottom,width:x.width,height:x.height}};
    return {modal:r(m),body:r(b),head:r(h),foot:r(f),area:r(a),bodyScroll:b.scrollHeight>b.clientHeight,areaPosition:getComputedStyle(a).position,areaOverflow:getComputedStyle(a).overflowY,
      horizontal:b.scrollWidth>b.clientWidth+1,sections:a.querySelectorAll('.doc-section').length,last:a.querySelector('.doc-note:last-child')?.textContent,
      buttons:[...f.querySelectorAll('button')].map(x=>x.getBoundingClientRect().height)};
   });
   assert.ok(data.modal.width>=width*(width<641?0.99:0.90),JSON.stringify({width,kind,data}));
   assert.ok(data.modal.height>=840 && data.body.height>=400,JSON.stringify({width,kind,data}));
   assert.equal(data.areaPosition,'static');assert.equal(data.areaOverflow,'visible');assert.equal(data.horizontal,false,JSON.stringify({width,kind,data}));
   assert.ok(data.sections>0&&data.last.includes('Blank template'));assert.ok(data.buttons.every(h=>h>=30));
   await page.locator('.modal.document-preview .modal-b').evaluate(e=>e.scrollTop=e.scrollHeight);
   assert.ok(await page.locator('.modal.document-preview .doc-note').last().isVisible());
   assert.ok(await page.locator('.modal.document-preview [data-act="do-print"]').isVisible());
  }
  console.log(`Blank forms: six templates at ${width}px, scrollable document with reachable controls.`);
 }
 // Short screens and increased text size must still keep preview controls
 // separate and reachable, with a usable document scroller.
 for(const [height,scale] of [[568,'100'],[568,'125'],[420,'100'],[420,'125']]){
  await page.setViewportSize({width:320,height});await page.evaluate(scale=>document.documentElement.setAttribute('data-zoom',scale),scale);
  for(const kind of kinds){
   await page.evaluate(()=>closeAllModals());await page.waitForTimeout(250);
   await page.evaluate(kind=>ACTIONS['preview-blank-form']({kind}),kind);
   const geometry=await page.evaluate(()=>{
    const m=document.querySelector('.modal.document-preview'),h=m.querySelector('.modal-h'),b=m.querySelector('.modal-b'),f=m.querySelector('.modal-f');
    const r=e=>{const x=e.getBoundingClientRect();return {top:x.top,bottom:x.bottom,height:x.height,left:x.left,right:x.right}};
    return {modal:r(m),header:r(h),body:r(b),footer:r(f),horizontal:b.scrollWidth>b.clientWidth+1};
   });
   assert.ok(geometry.modal.top>=-1&&geometry.modal.bottom<=height+1&&geometry.header.bottom<=geometry.body.top+1&&geometry.body.bottom<=geometry.footer.top+1&&geometry.body.height>=80&&!geometry.horizontal,JSON.stringify({height,scale,kind,geometry}));
   assert.ok(await page.locator('.modal.document-preview [data-act="do-print"]').isVisible());
  }
 }
 await page.evaluate(()=>document.documentElement.removeAttribute('data-zoom'));
 console.log('Blank forms: short-phone and 125% text-scale preview controls remain reachable.');
 // Print the actual six blank templates; all sections and their final provenance
 // must appear while unrelated workspace content is excluded.
 await page.setViewportSize({width:1440,height:900});
 for(const kind of kinds){
  await page.evaluate(()=>closeAllModals());await page.waitForTimeout(250);
  const sections=await page.evaluate(kind=>{
   ACTIONS['preview-blank-form']({kind});
   const titles=[...document.querySelectorAll('.modal.document-preview .doc-section h4')].map(e=>e.textContent.trim());
   PRINT_CONTROL.open('document');PRINT_CONTROL.execute('A4','portrait');return titles;
  },kind);
  const file=`/tmp/carelink-blank-${kind}.pdf`;
  await page.pdf({path:file,preferCSSPageSize:true,printBackground:true});
  execFileSync('python3',['-c',`import json,sys,pymupdf\nd=pymupdf.open(sys.argv[1]);t=' '.join(p.get_text() for p in d)\nassert 'Blank template' in t and 'WORKSPACE PRIVATE MARKER' not in t\nassert 'Provenance' in t\nfor title in json.loads(sys.argv[2]):\n assert ' '.join(title.upper().split()) in ' '.join(t.upper().split()), title\nprint(len(d),'pages')`,file,JSON.stringify(sections)],{env:{...process.env,PYTHONPATH:process.env.PDF_PYTHONPATH||'/tmp/carelink-python'},stdio:'pipe'});
  await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 }
 console.log('Blank forms: six A4 PDF previews retain every section and exclude workspace content.');
 // The actual finance card is rendered from synthetic totals; no values are
 // dropped, truncated or visually overlapping in nested narrow containers.
 await page.evaluate(()=>{
  closeAllModals();
  const original=REPORTS.expenditure;
  REPORTS.expenditure=()=>({period:{label:'Synthetic month'},tot:{budget:1130000,paid:63222,committed:0,reconciled:43338,remaining:1066778},flags:[{level:'info'}],rows:[
   {cat:{name:'Food & foodbags (Weekly support)'},budget:100000,paid:18175},{cat:{name:'Staff transport (Daily)'},budget:100,paid:0},
   {cat:{name:'Patient transport'},budget:15000,paid:12955},{cat:{name:'Medication'},budget:7000,paid:6636},
   {cat:{name:'Outpatient expenses'},budget:25000,paid:22329},{cat:{name:'SHIF / SHA contributions'},budget:5000,paid:3127}]});
  const cards=countyAdminHome(AUTH.user,repo.stats(AUTH.user));REPORTS.expenditure=original;
  document.querySelector('#root').innerHTML='<div id="finance-audit" style="margin:0 auto;padding:8px"></div>';
  document.querySelector('#finance-audit').innerHTML=cards.find(x=>x.includes('finance-position'));
 });
 for(const [viewport,width] of [[1440,650],[1440,420],[1024,350],[768,450],[390,358],[320,288]]){
  await page.setViewportSize({width:viewport,height:900});await page.locator('#finance-audit').evaluate((e,width)=>e.style.width=width+'px',width);
  const layout=await page.evaluate(()=>{
   const box=document.querySelector('.finance-position');const errors=[];
   const r=e=>e.getBoundingClientRect();
   for(const e of box.querySelectorAll('.finance-position-summary > div,.finance-position-metrics > div,.finance-position-breakdown li')){
    if(e.scrollWidth>e.clientWidth+1)errors.push('overflow '+e.textContent.slice(0,40));
    const kids=[...e.children].filter(x=>getComputedStyle(x).display!=='none');
    for(let i=0;i<kids.length;i++)for(const c of kids.slice(i+1)){
     const a=r(kids[i]),b=r(c),x=Math.min(a.right,b.right)-Math.max(a.left,b.left),y=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
     if(x>1&&y>1)errors.push('overlap '+e.textContent.slice(0,50));
    }
   }
   return {errors,text:box.innerText,summary:[...box.querySelectorAll('.finance-position-summary strong')].map(e=>e.innerText)};
  });
  assert.deepEqual(layout.errors,[],JSON.stringify({viewport,width,layout}));
  assert.match(layout.text,/reconciled \(included in paid\)/i);assert.match(layout.text,/review flag/);
  assert.match(layout.text,/Food & foodbags \(Weekly support\)/);assert.match(layout.text,/SHIF \/ SHA contributions/);
  assert.deepEqual(layout.summary,['Not verified','Not verified']);
  assert.doesNotMatch(layout.text,/1,066,778|1,130,000/,'unverified monthly budget and balance must not be displayed');
  assert.match(layout.text,/legacy calculation combines stored budget periods and versions/);
  assert.match(layout.text,/63,222/);assert.match(layout.text,/43,338/);
 }
 console.log('Finance card: six nested widths retain complete labels and non-overlapping figures.');
 // Test real status states and accessible computed contrast across light/dark
 // themes, both banners and responsive shells. No remote service is contacted.
 const contrast=({color,background})=>{
  const rgb=s=>s.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4});
  const lum=s=>{const [r,g,b]=rgb(s);return .2126*r+.7152*g+.0722*b};
  const a=lum(color),b=lum(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
 };
 for(const banner of ['solid','glass']) for(const scheme of ['light','dark']){
  await page.evaluate(({banner,scheme})=>{
   DB.db.personalPrefs=DB.db.personalPrefs||{};DB.db.personalPrefs[AUTH.user.id]={wtheme:scheme==='dark'?'night':'foundation',uiEpoch:691};
   WTHEME.apply(AUTH.user);document.documentElement.setAttribute('data-banner',banner);
   if(document.documentElement.getAttribute('data-wmode')!==scheme)throw Error('Theme mode not applied');
   SYNC.unconfirmedOutbox=()=>false;SYNC.outboxReadRisk=()=>false;SYNC.heldOutbox=()=>0;SYNC.offline=()=>false;SYNC.transitionReviewPending=()=>false;
   SYNC._unknownPushOutcome=false;SYNC._outboxStorageFailed=false;SYNC.state='connected';
   LIVE.unconfirmedWork=()=>false;
   document.querySelector('#root').innerHTML=renderShell();
  },{banner,scheme});
  for(const [state,expected] of [['live','rgb(255, 240, 242)'],['connecting','rgb(233, 248, 239)'],['waiting','rgb(255, 245, 217)']]){
   const got=await page.evaluate(state=>{LIVE.state=state;LIVE.paint();const e=document.querySelector('[data-live]');return {background:getComputedStyle(e).backgroundColor,label:e.getAttribute('aria-label'),color:getComputedStyle(e.querySelector('.live-t')).color}},state);
   assert.equal(got.background,expected,JSON.stringify({banner,scheme,state,got}));
   assert.equal(got.label,{live:'Live',connecting:'Connecting',waiting:'Reconnecting'}[state]);
   assert.ok(contrast(got)>=4.5,JSON.stringify({banner,scheme,state,got,ratio:contrast(got)}));
  }
  for(const [scenario,label,tone] of [
   ['connected','Shared online source','b-ok'],['saving','Saving','b-neutral'],['device','Offline/static mode','b-warn'],
   ['offline','Offline on this device','b-warn'],['error','Online save unconfirmed','b-crit'],['held','Held on this device','b-crit'],
   ['transition','Session work unconfirmed','b-crit'],['unknown','Save outcome unconfirmed','b-crit'],['readrisk','Browser work cannot be checked','b-crit'],['storage','Unsaved work at risk','b-crit']]){
   const got=await page.evaluate(scenario=>{
    SYNC.state=['offline','held','transition','unknown','readrisk','storage'].includes(scenario)?'connected':scenario;
    SYNC.offline=()=>scenario==='offline';SYNC.heldOutbox=()=>scenario==='held'?1:0;
    SYNC.outboxReadRisk=()=>scenario==='readrisk';SYNC.transitionReviewPending=()=>scenario==='transition';
    SYNC._unknownPushOutcome=scenario==='unknown';SYNC._outboxStorageFailed=scenario==='storage';
    SYNC.unconfirmedOutbox=()=>['held','transition','unknown','readrisk','storage'].includes(scenario);
    document.querySelector('[data-sync-chip]').outerHTML=SYNC.chip();
    const e=document.querySelector('[data-sync-chip] .badge');return {text:e.innerText,cls:e.className,background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color};
   },scenario);
   assert.equal(got.text,label);assert.ok(got.cls.includes(tone));
   assert.ok(contrast(got)>=4.5,JSON.stringify({banner,scheme,scenario,got,ratio:contrast(got)}));
  }
  const held=await page.evaluate(()=>{LIVE.unconfirmedWork=()=>true;LIVE.state='live';LIVE.paint();return document.querySelector('[data-live]').getAttribute('aria-label')});
  assert.equal(held,'Work unconfirmed');
  // Verify actual app shell rather than an isolated element at phone widths.
  for(const width of [1440,768,390,320]){
   await page.setViewportSize({width,height:900});
   const status=await page.evaluate(()=>{
    const live=document.querySelector('[data-live] .live-t'),chip=document.querySelector('[data-sync-chip]'),badge=chip.querySelector('.badge');
    const visible=e=>{let r=e.getBoundingClientRect(),s=getComputedStyle(e);if(s.display==='none'||s.visibility==='hidden'||r.width<=0||r.height<=0||r.left<0||r.right>innerWidth+1)return false;for(let p=e.parentElement;p;p=p.parentElement){const ps=getComputedStyle(p),pr=p.getBoundingClientRect();if(/hidden|clip|auto|scroll/.test(ps.overflowX)&&(r.left<pr.left-1||r.right>pr.right+1))return false;if(/hidden|clip|auto|scroll/.test(ps.overflowY)&&(r.top<pr.top-1||r.bottom>pr.bottom+1))return false;}return true;};
    return {live:visible(live),chip:visible(chip),badge:visible(badge),liveText:live.innerText,chipText:badge.innerText};
   });
   assert.ok(status.live&&status.chip&&status.badge,JSON.stringify({banner,scheme,width,status}));
  }
 }
 // Check the computed status text contrast across the built-in theme catalogue,
 // including the theme-dependent neutral saving state.
 const themes=await page.evaluate(()=>WTHEMES.map(t=>t.id));
 for(const theme of themes) for(const banner of ['solid','glass']){
  await page.evaluate(({theme,banner})=>{
   DB.db.personalPrefs[AUTH.user.id]={wtheme:theme,uiEpoch:691};WTHEME.apply(AUTH.user);document.documentElement.setAttribute('data-banner',banner);
   SYNC._unknownPushOutcome=false;SYNC._outboxStorageFailed=false;SYNC.heldOutbox=()=>0;SYNC.outboxReadRisk=()=>false;
   SYNC.offline=()=>false;SYNC.transitionReviewPending=()=>false;SYNC.unconfirmedOutbox=()=>false;LIVE.unconfirmedWork=()=>false;
  },{theme,banner});
  for(const state of ['live','connecting','waiting']){
   const got=await page.evaluate(state=>{LIVE.state=state;LIVE.paint();const e=document.querySelector('[data-live]');return {background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e.querySelector('.live-t')).color}},state);
   assert.ok(contrast(got)>=4.5,JSON.stringify({theme,banner,state,got,ratio:contrast(got)}));
  }
  for(const state of ['connected','saving','device','error']){
   const got=await page.evaluate(state=>{SYNC.state=state;document.querySelector('[data-sync-chip]').outerHTML=SYNC.chip();const e=document.querySelector('[data-sync-chip] .badge');return {background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color}},state);
   assert.ok(contrast(got)>=4.5,JSON.stringify({theme,banner,state,got,ratio:contrast(got)}));
  }
 }
 console.log(`Live and sync: labelled states and responsive shell checked; computed contrast passed ${themes.length} built-in themes with solid/glass banners.`);
}finally{await page.close();await browser.close();}
