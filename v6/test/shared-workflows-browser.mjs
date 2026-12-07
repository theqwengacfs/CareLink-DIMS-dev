/* Optional headless test of the normal application against an in-memory API fixture.
   No external host, deployed account, or provider KV is contacted. */
import assert from 'node:assert/strict';import http from 'node:http';import {readFile} from 'node:fs/promises';import {createRequire} from 'node:module';import {clinicalFixture} from './clinical-api-fixture.mjs';
const modules=process.env.RULES_LAB_BROWSER_MODULES,load=modules?createRequire(`${modules}/package.json`):createRequire(import.meta.url);
const {chromium}=load('playwright-core'),bundledModule=!process.env.CHROMIUM_PATH&&modules?load('@sparticuz/chromium'):null,bundled=bundledModule&&(bundledModule.default||bundledModule);
const executablePath=process.env.CHROMIUM_PATH||(bundled?await bundled.executablePath():undefined);if(!executablePath)throw Error('Set CHROMIUM_PATH or RULES_LAB_BROWSER_MODULES.');
const f=await clinicalFixture();process.env.VERCEL_ENV='production';const ccc='synthetic-homa-assistant.localtest',welfare='synthetic-assistant.localtest',board='synthetic-director.localtest',nurse='synthetic-intl.localtest';
for(const user of ['chief','mcm.kisumu','kisumu.admin',ccc,welfare,board,nurse,'caregiver.nairobird','synthetic-finance.localtest'])await f.call('auth/logout',{method:'POST',token:f.tokens[user]});
f.change(s=>{for(const [name,role,county] of [[ccc,'ccc.clinician','kisumu'],[welfare,'welfare','kisumu'],[board,'board.member','kisumu'],[nurse,'nurse','kisumu']]){const u=s.db.users.find(x=>x.username===name),c=s.creds[name];u.roleId=c.roleId=role;u.countyId=c.countyId=county;u.areaIds=c.areaIds=[];}});
const html=await readFile(new URL('../../public/carelink-v6.html',import.meta.url));
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/api/')){
   let raw='';for await(const chunk of req)raw+=chunk;
   let body={};if(raw)body=JSON.parse(raw);
   const r=await f.call(url.pathname.slice(5)+url.search,{method:req.method,body,token:req.headers['x-carelink-session']||''});
   res.writeHead(r.status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(r.body));return;
  }
  if(url.pathname==='/'||url.pathname==='/carelink-v6.html'){res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});res.end(html);return;}
  res.writeHead(404);res.end();
 }catch(e){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
try{
 let page;const pages=new Map(),errors=[];
 async function switchTo(user){
  if(pages.has(user)){page=pages.get(user);return;}
  page=await browser.newPage({viewport:{width:1280,height:850}});pages.set(user,page);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  await page.goto(base+'/',{waitUntil:'load'});await page.waitForFunction(()=>typeof AUTH!=='undefined'&&typeof APPX!=='undefined');
  assert.equal(await page.evaluate(()=>DEVELOPMENT_WORKSPACE),false);
  if(await page.locator('[data-act="goto-login"]').count())await page.locator('[data-act="goto-login"]').first().click();
  await page.locator('[data-form="login6"] [name="username"]').fill(user);await page.locator('[data-form="login6"] [name="password"]').fill(f.passwords[user==='chief.admin'?'chief':user]);await page.locator('[data-form="login6"]').evaluate(el=>el.requestSubmit());
  await page.waitForFunction(u=>AUTH.user?.username===u&&AUTH.online,user,{timeout:30000});
 }
 async function open(action){const view={'shared-reports-open':'sharedreports','shared-referrals-open':'sharedreferrals','shared-welfare-open':'sharedwelfare'}[action];await page.locator(`[data-act="${action}"]`).first().click();await page.waitForFunction(v=>APPX.view===v&&SHARED_REPORTS.current()?.data&&!SHARED_REPORTS.current()?.busy,view,{timeout:30000});}
 async function openEquipment(allowPending=false){
  if(await page.locator('.modal-back:not(.is-closing):visible').count())await page.locator('.modal-back:not(.is-closing):visible [data-act="close-modal"]').first().click();
  const dest=page.locator('[data-act="go"][data-v="equipmentloans"]').first();
  if(!await dest.isVisible())await page.locator('section[data-g="Department life"] [data-act="nav-group"]').click();
  await dest.click();await page.waitForFunction(allow=>APPX.view==='equipmentloans'&&!EQUIPMENT_LOANS_UI.current()?.busy&&(EQUIPMENT_LOANS_UI.current()?.data||(allow&&EQUIPMENT_LOANS_UI.current()?.pending)),allowPending,{timeout:30000});
 }
 await switchTo('mcm.kisumu');
 // Example order and partial quantities are shared through the ordinary
 // signed-in app, with only synthetic data and no real prescription/stock.
 const mcmPharmacy=page.locator('[data-act="go"][data-v="pharmacy"]').first();if(!await mcmPharmacy.isVisible())await page.locator('section[data-g="Clinical & pharmacy"] [data-act="nav-group"]').click();await mcmPharmacy.click();await page.waitForFunction(()=>APPX.view==='pharmacy'&&!SHARED_REPORTS.current()?.busy);await page.locator('[data-act="shared-supply-search-open"]').click();
 await page.locator('#sharedSupplySearchForm [name="query"]').fill('long');await page.locator('[data-act="shared-supply-search"]').click();await page.locator('[data-act="shared-supply-patient"][data-id="long"]').click();
 await page.locator('#sharedSupplyOrderForm [name="item"]').fill('Synthetic example item');await page.locator('#sharedSupplyOrderForm [name="reference"]').fill('Synthetic reference');await page.locator('#sharedSupplyOrderForm [name="quantity"]').fill('6');await page.locator('#sharedSupplyOrderForm [name="unit"]').fill('units');await page.locator('#sharedSupplyOrderForm [name="confirmSynthetic"]').check();await page.locator('[data-act="shared-supply-save"]').click();
 await page.waitForFunction(()=>SHARED_REPORTS.current()?.data?.supply?.some(r=>r.item==='Synthetic example item'));
 await switchTo(nurse);const nurseSupply=page.locator('[data-act="go"][data-v="pharmacy"]').first();if(!await nurseSupply.isVisible())await page.locator('section[data-g="Clinical & pharmacy"] [data-act="nav-group"]').click();await nurseSupply.click();await page.waitForFunction(()=>APPX.view==='pharmacy'&&!SHARED_REPORTS.current()?.busy&&SHARED_REPORTS.current()?.data?.supply?.some(r=>r.item==='Synthetic example item'));
 await page.locator('[data-act="shared-supply-open"]').first().click();await page.locator('#sharedSupplyPortionForm [name="quantity"]').fill('2');await page.locator('#sharedSupplyPortionForm [name="note"]').fill('Synthetic portion');await page.locator('#sharedSupplyPortionForm [name="confirmSynthetic"]').check();await page.locator('[data-act="shared-supply-portion"]').click();await page.waitForFunction(()=>!SHARED_REPORTS.current()?.busy&&SHARED_REPORTS.current()?.data?.supply?.some(r=>r.events.some(e=>e.quantity===2)));
 // A hash/deep-link change must load the shared pharmacy view too, not only
 // clicks on a sidebar item. Clear only the in-memory read cache, not data.
 await page.evaluate(()=>{location.hash='#/home';});await page.waitForFunction(()=>APPX.view==='home');
 await page.evaluate(()=>{SHARED_REPORTS.current().data=null;location.hash='#/pharmacy';});
 await page.waitForFunction(()=>APPX.view==='pharmacy'&&!SHARED_REPORTS.current()?.busy&&SHARED_REPORTS.current()?.data?.supply?.some(r=>r.events.some(e=>e.quantity===2)));
 await switchTo('kisumu.admin');
 await open('shared-reports-open');await page.locator('[data-act="shared-report-edit"]').click();await page.locator('#sharedReportForm [name="title"]').fill('Synthetic department report');await page.locator('#sharedReportForm [name="body"]').fill('Synthetic report content');await page.locator('#sharedReportForm [name="peopleQuery"]').fill('caregiver');await page.locator('#sharedReportForm [data-act="shared-people-search"]').click();await page.waitForFunction(()=>document.querySelector('#sharedReportForm [name="recipientId"] option[value="fx-caregiver"]'));await page.locator('#sharedReportForm [name="recipientId"]').selectOption('fx-caregiver');await page.locator('[data-act="shared-report-save"]').click();
 await page.waitForFunction(()=>!SHARED_REPORTS.current()?.busy&&SHARED_REPORTS.current()?.data?.reports.some(r=>r.title==='Synthetic department report'));await page.locator('[data-act="shared-report-view"]').first().click();await page.locator('[data-act="shared-report-publish"]').click();await page.waitForFunction(()=>!SHARED_REPORTS.current()?.busy&&!SHARED_REPORTS.current()?.pending&&SHARED_REPORTS.current()?.data?.reports.some(r=>r.publications?.length));
 await page.locator('.modal-back').first().waitFor({state:'hidden'});
 await page.locator('[data-act="shared-report-edit"]').first().click();await page.locator('#sharedReportForm [name="title"]').fill('Synthetic board report');await page.locator('#sharedReportForm [name="body"]').fill('Synthetic board content');await page.locator('#sharedReportForm [name="peopleQuery"]').fill('director');await page.locator('#sharedReportForm [data-act="shared-people-search"]').click();await page.waitForFunction(()=>document.querySelector('#sharedReportForm [name="recipientId"] option[value="fx-director"]'));await page.locator('#sharedReportForm [name="recipientId"]').selectOption('fx-director');await page.locator('[data-act="shared-report-save"]').click();await page.waitForFunction(()=>SHARED_REPORTS.current()?.data?.reports.some(r=>r.title==='Synthetic board report'));await page.locator('tr').filter({hasText:'Synthetic board report'}).locator('[data-act="shared-report-view"]').click();await page.locator('[data-act="shared-report-publish"]').click();await page.waitForFunction(()=>!SHARED_REPORTS.current()?.busy&&SHARED_REPORTS.current()?.data?.reports.some(r=>r.title==='Synthetic board report'&&r.publications.length));
 await switchTo(ccc);await page.evaluate(()=>go('cccdesk'));await page.waitForFunction(()=>APPX.view==='cccdesk');
 // Switching activated accounts in the same tab must not be blocked by
 // permission denials generated merely by rendering the CCC console.
 await page.waitForFunction(()=>!SYNC._inflight&&!SYNC._pulling&&!SYNC.hasPendingLocal(),null,{timeout:15000});
 await page.locator('[data-act="toggle-user-menu"]').click();await page.locator('[data-act="logout"]').click();await page.waitForFunction(()=>!AUTH.user);
 await page.locator('[data-act="goto-login"]').first().click();await page.locator('[data-form="login6"] [name="username"]').fill('synthetic-finance.localtest');await page.locator('[data-form="login6"] [name="password"]').fill(f.passwords['synthetic-finance.localtest']);await page.locator('[data-form="login6"]').evaluate(el=>el.requestSubmit());await page.waitForFunction(()=>AUTH.user?.username==='synthetic-finance.localtest'&&AUTH.online,null,{timeout:30000});
 // Abort the first synthetic command before it reaches the in-memory server.
 // Sign-out must stay on this account until the exact request is retried.
 await open('shared-reports-open');await page.locator('[data-act="shared-report-edit"]').click();
 await page.locator('#sharedReportForm [name="title"]').fill('Synthetic retry report');await page.locator('#sharedReportForm [name="body"]').fill('Retry content');
 let readsWhilePending=0;const failedRoute=async route=>{if(route.request().method()==='POST')await route.abort();else{readsWhilePending++;await route.continue();}};
 await page.route('**/api/workspace-flows/team',failedRoute);await page.locator('[data-act="shared-report-save"]').click();
 await page.waitForFunction(()=>SHARED_REPORTS.current()?.pending&&!SHARED_REPORTS.current()?.busy);const heldId=await page.evaluate(()=>SHARED_REPORTS.current().pending.requestId);
 const readsBeforeNavigation=readsWhilePending;await page.evaluate(()=>{location.hash='#/home';});await page.waitForFunction(()=>APPX.view==='home');
 await page.evaluate(()=>{location.hash='#/sharedreports';});await page.waitForFunction(()=>APPX.view==='sharedreports');
 assert.equal(readsWhilePending,readsBeforeNavigation,'returning to a view must not automatically refresh over an unconfirmed action');
 assert.equal(await page.evaluate(()=>SHARED_REPORTS.current()?.pending?.requestId),heldId);
 assert.equal(await page.evaluate(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;}),true);
 await page.locator('[data-act="toggle-user-menu"]').click();await page.locator('[data-act="logout"]').click();
 assert.equal(await page.evaluate(()=>AUTH.user?.username),'synthetic-finance.localtest');assert.equal(await page.evaluate(()=>SHARED_REPORTS.current()?.pending?.requestId),heldId);
 await page.locator('.modal-back [data-act="close-modal"]').first().click();
 await page.unroute('**/api/workspace-flows/team',failedRoute);await page.locator('[data-act="shared-reports-retry"]').click();
 await page.waitForFunction(()=>!SHARED_REPORTS.current()?.pending&&!SHARED_REPORTS.current()?.busy&&SHARED_REPORTS.current()?.data?.reports.some(r=>r.title==='Synthetic retry report'));
 await switchTo(welfare);await open('shared-welfare-open');await page.locator('[data-act="shared-welfare-create"]').click();await page.locator('#sharedWelfareForm [name="peopleQuery"]').fill('caregiver');await page.locator('#sharedWelfareForm [data-act="shared-people-search"]').click();await page.waitForFunction(()=>document.querySelector('#sharedWelfareForm [name="ownerId"] option[value="fx-caregiver"]'));await page.locator('#sharedWelfareForm [name="ownerId"]').selectOption('fx-caregiver');await page.locator('#sharedWelfareForm [name="type"]').fill('Synthetic contribution');await page.locator('#sharedWelfareForm [name="amount"]').fill('12.29');await page.locator('#sharedWelfareForm [name="currency"]').fill('KES');await page.locator('#sharedWelfareForm [name="reference"]').fill('Synthetic receipt');await page.locator('[data-act="shared-welfare-save"]').click();await page.waitForFunction(()=>SHARED_REPORTS.current()?.data?.welfare.some(r=>r.reference==='Synthetic receipt'));
 await switchTo('caregiver.nairobird');await open('shared-welfare-open');await page.getByText('Synthetic receipt',{exact:true}).waitFor();
 await open('shared-reports-open');assert.equal(await page.locator('[data-act="shared-report-snapshot"]').count(),1);await page.locator('[data-act="shared-report-snapshot"]').click();await page.getByText('Synthetic report content',{exact:true}).waitFor();
 await page.locator('[data-act="shared-report-print"]').click();const reportPreview=page.locator('.modal-back:not(.is-closing) .document-preview');await reportPreview.getByText('Synthetic report content',{exact:true}).waitFor();await reportPreview.getByText('Snapshot ID',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.getElementById('printRoot')?.textContent||''),'','opening a document must not retain a hidden print copy');
 await reportPreview.locator('[data-act="do-print"]').click();await page.locator('#print-settings').waitFor();assert.equal(await page.evaluate(()=>document.getElementById('printRoot')?.textContent||''),'','opening print settings must not retain a hidden copy');
 await page.locator('.modal-back:not(.is-closing) [data-act="close-modal"]').last().click();
 await switchTo(board);assert.equal(await page.evaluate(()=>navModel(AUTH.user).flatMap(g=>g.items).some(i=>i.id==='sharedreports')),true);assert.equal(await page.evaluate(()=>navModel(AUTH.user).flatMap(g=>g.items).some(i=>i.id==='sharedwelfare')),true);
 await open('shared-reports-open');await page.getByText('Synthetic board report',{exact:true}).waitFor();assert.equal(await page.getByText('Synthetic department report',{exact:true}).count(),0);
 await open('shared-welfare-open');assert.equal(await page.getByText('Synthetic receipt',{exact:true}).count(),0);
 // The normal equipment endpoint is enabled for synthetic development, with
 // an explicit chief appointment and no legacy inventory import.
 await switchTo('chief.admin');await openEquipment();await page.locator('[data-act="equipment-loans-appoint"]').click();
 await page.locator(' .modal-back:not(.is-closing) form[data-form="equipment-loans-appoint"] [name="userId"]').selectOption('fx-assistant');await page.locator(' .modal-back:not(.is-closing) form[data-form="equipment-loans-appoint"] [name="confirm"]').check();await page.locator('.modal-back:not(.is-closing) button[form^="loan-form-equipment-loans-appoint-"]').click();
 await page.waitForFunction(()=>!EQUIPMENT_LOANS_UI.current()?.busy&&EQUIPMENT_LOANS_UI.current()?.data?.approvers.some(a=>a.userId==='fx-assistant'&&a.active));
 await switchTo(welfare);await openEquipment();await page.locator('[data-act="equipment-loans-register"]').click();await page.locator(' .modal-back:not(.is-closing) form[data-form="equipment-loans-register"] [name="name"]').fill('Synthetic laptop');await page.locator(' .modal-back:not(.is-closing) form[data-form="equipment-loans-register"] [name="count"]').fill('1');await page.locator(' .modal-back:not(.is-closing) form[data-form="equipment-loans-register"] [name="confirm"]').check();await page.locator('.modal-back:not(.is-closing) button[form^="loan-form-equipment-loans-register-"]').click();await page.waitForFunction(()=>!EQUIPMENT_LOANS_UI.current()?.busy&&EQUIPMENT_LOANS_UI.current()?.data?.assets.some(a=>a.name==='Synthetic laptop'));
 await switchTo('caregiver.nairobird');await openEquipment();await page.locator('[data-act="equipment-loans-request"]').first().click();await page.locator(' .modal-back:not(.is-closing) form[data-form="equipment-loans-request"] [name="dueDate"]').fill('2099-01-01');await page.locator(' .modal-back:not(.is-closing) form[data-form="equipment-loans-request"] [name="purpose"]').fill('Synthetic exercise');
 const loanFailure=async route=>{if(route.request().method()==='POST')await route.abort();else await route.continue();};await page.route('**/api/equipment-loans',loanFailure);
 await page.locator('.modal-back:not(.is-closing) button[form^="loan-form-equipment-loans-request-"]').click();await page.waitForFunction(()=>EQUIPMENT_LOANS_UI.current()?.pending&&!EQUIPMENT_LOANS_UI.current()?.busy);
 const loanRequest=await page.evaluate(()=>EQUIPMENT_LOANS_UI.current().pending.requestId);await page.evaluate(()=>{location.hash='#/home';});await page.waitForFunction(()=>APPX.view==='home');
 await page.getByText('Equipment action unconfirmed',{exact:true}).waitFor();await page.locator('[data-act="equipment-loans-review"]').first().click();await page.locator('.modal-back:not(.is-closing)').getByText(/Synthetic exercise/).waitFor();await page.locator('.modal-back:not(.is-closing) [data-act="close-modal"]').first().click();
 assert.equal(await page.evaluate(()=>EQUIPMENT_LOANS_UI.current()?.pending?.requestId),loanRequest);await page.unroute('**/api/equipment-loans',loanFailure);await openEquipment(true);await page.locator('[data-act="equipment-loans-retry"]').click();
 await page.waitForFunction(()=>!EQUIPMENT_LOANS_UI.current()?.busy&&!EQUIPMENT_LOANS_UI.current()?.pending&&EQUIPMENT_LOANS_UI.current()?.data?.loans.some(l=>l.purpose==='Synthetic exercise'));
 await switchTo(welfare);await page.locator('[data-act="equipment-loans-refresh"]').click();await page.waitForFunction(()=>!EQUIPMENT_LOANS_UI.current()?.busy&&EQUIPMENT_LOANS_UI.current()?.data?.loans.some(l=>l.purpose==='Synthetic exercise'));
 for(const [command,status] of [['approve','approved'],['issue','issued'],['return','returned']]){
  await page.locator(`[data-act="equipment-loans-transition"][data-cmd="${command}"]`).click();await page.locator('.modal-back:not(.is-closing) button[form^="loan-form-equipment-loans-transition-"]').click();await page.waitForFunction(status=>!EQUIPMENT_LOANS_UI.current()?.busy&&EQUIPMENT_LOANS_UI.current()?.data?.loans.some(l=>l.purpose==='Synthetic exercise'&&l.status===status),status,{timeout:30000});
 }
 assert.deepEqual(errors,[]);console.log('Normal application browser: synthetic role sign-ins, shared reports, welfare, supply examples and equipment loans passed.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
