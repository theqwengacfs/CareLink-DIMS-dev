/* Optional synthetic Chromium check of the actual bundled referral UI.
   All network requests are intercepted; no hosted account or data is touched. */
import assert from 'node:assert/strict';import fs from 'node:fs';import {createRequire} from 'node:module';
const modules=process.env.RULES_LAB_BROWSER_MODULES,load=modules?createRequire(`${modules}/package.json`):createRequire(import.meta.url);
const {chromium}=load('playwright-core'),bundledModule=!process.env.CHROMIUM_PATH&&modules?load('@sparticuz/chromium'):null,bundled=bundledModule&&(bundledModule.default||bundledModule);
const executablePath=process.env.CHROMIUM_PATH||(bundled?await bundled.executablePath():undefined);if(!executablePath)throw Error('Set CHROMIUM_PATH or RULES_LAB_BROWSER_MODULES.');
const browser=await chromium.launch({executablePath,headless:true,args:bundled?bundled.args.filter(a=>!['--disable-web-security','--allow-running-insecure-content'].includes(a)):['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1280,height:850}});
 const html=fs.readFileSync(new URL('../../public/carelink-v6.html',import.meta.url));
 await page.route('**/*',route=>route.request().url()==='https://carelink-referral.invalid/'?route.fulfill({status:200,contentType:'text/html',body:html}):route.abort());
 await page.goto('https://carelink-referral.invalid/',{waitUntil:'load'});
 await page.evaluate(()=>{
  DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='ccc.clinician');
  SYNC.sessionToken='synthetic-token';APPX.view='cccdesk';
  window.syntheticPosts=[];window.syntheticReferrals=[];window.syntheticDesk={id:AUTH.user.id,name:'Synthetic clinician',countyId:'kisumu',facilityId:'synthetic-facility',facilityName:'Synthetic facility',permittedBy:'synthetic-mcm',authorizedBy:'synthetic-admin',currentlyAuthorized:true};
  SYNC._json=async(url,options={})=>{
   if(url.includes('/patients?'))return {ok:true,body:{ok:true,patients:[{id:'synthetic-patient',name:'Synthetic patient',code:'S-1'}],nextOffset:null}};
   if(options.method==='POST'){
    const p=JSON.parse(options.body);window.syntheticPosts.push(p);
    if(p.command==='desk.permit')Object.assign(window.syntheticDesk,{facilityId:p.payload.facilityId,facilityName:'Synthetic facility',permittedBy:AUTH.user.id});
    if(p.command==='desk.authorize')window.syntheticDesk.authorizedBy=AUTH.user.id;
    if(p.command==='referral.submit')window.syntheticReferrals=[{id:'synthetic-ref',patientId:p.payload.patientId,facility:'Synthetic facility',status:'submitted',notes:p.payload.notes,feedback:[]}];
    if(p.command==='referral.feedback')window.syntheticReferrals[0].feedback.push({id:'synthetic-feedback',roleId:AUTH.user.roleId,at:'2030-01-01',text:p.payload.text});
    return {ok:true,body:{ok:true,id:'synthetic-ref',rev:1}};
   }
   return {ok:true,body:{ok:true,desks:[window.syntheticDesk],referrals:window.syntheticReferrals,facilities:AUTH.user.roleId==='mcm'?[{id:'synthetic-facility',name:'Synthetic facility',countyId:'kisumu'}]:[]}};
  };
  render();
 });
 await page.locator('[data-act="hosted-referrals-load"]').first().click();
 await page.locator('[data-form="hosted-referral-search"] [name="query"]').fill('synthetic');
 await page.locator('[data-form="hosted-referral-search"]').evaluate(f=>f.requestSubmit());
 await page.locator('[data-act="hosted-referral-new"][data-id="synthetic-patient"]').click();
 assert.equal(await page.locator('[data-form="hosted-referral-submit"] [name="facilityId"]').inputValue(),'synthetic-facility');
 await page.locator('[data-form="hosted-referral-submit"] [name="notes"]').fill('Synthetic referral details');
 await page.locator('[data-form="hosted-referral-submit"]').evaluate(f=>f.requestSubmit());
 await page.waitForFunction(()=>window.syntheticPosts.length===1);
 const sent=await page.evaluate(()=>window.syntheticPosts[0]);assert.equal(sent.command,'referral.submit');assert.equal(sent.payload.patientId,'synthetic-patient');
 await page.waitForFunction(()=>!document.querySelector('[data-form="hosted-referral-submit"]'));
 await page.locator('[data-act="hosted-referral-feedback"][data-id="synthetic-ref"]').click();
 await page.locator('[data-form="hosted-referral-feedback"] [name="text"]').fill('Synthetic follow-up message');
 await page.locator('[data-form="hosted-referral-feedback"]').evaluate(f=>f.requestSubmit());
 await page.waitForFunction(()=>window.syntheticPosts.length===2);await page.waitForFunction(()=>!document.querySelector('[data-form="hosted-referral-feedback"]'));
 assert.equal((await page.evaluate(()=>window.syntheticPosts[1])).command,'referral.feedback');
 await page.getByText('Synthetic follow-up message',{exact:false}).first().waitFor();
 await page.evaluate(()=>{delete window.syntheticDesk.permittedBy;delete window.syntheticDesk.authorizedBy;delete window.syntheticDesk.facilityId;delete window.syntheticDesk.facilityName;
  AUTH.user=DB.db.users.find(u=>u.roleId==='mcm'&&u.countyId==='kisumu');SYNC.sessionToken='synthetic-mcm-token';APPX.view='cccdesk';render();});
 await page.locator('[data-act="hosted-referrals-load"]').first().click();
 await page.locator('[data-act="hosted-desk-permit"]').first().click();
 await page.locator('[data-form="hosted-desk-permit"] [name="facilityId"]').selectOption('synthetic-facility');
 await page.locator('[data-form="hosted-desk-permit"] [name="confirm"]').check();
 await page.locator('[data-form="hosted-desk-permit"]').evaluate(f=>f.requestSubmit());
 await page.waitForFunction(()=>window.syntheticPosts.length===3);await page.waitForFunction(()=>!document.querySelector('[data-form="hosted-desk-permit"]'));
 assert.equal((await page.evaluate(()=>window.syntheticPosts[2])).payload.facilityId,'synthetic-facility');
 await page.evaluate(()=>{AUTH.user=DB.db.users.find(u=>u.roleId==='countyadmin'&&u.countyId==='kisumu');SYNC.sessionToken='synthetic-admin-token';APPX.view='cccdesk';render();});
 await page.locator('[data-act="hosted-referrals-load"]').first().click();
 await page.locator('[data-act="hosted-desk-authorize"]').first().click();
 await page.locator('[data-form="hosted-desk-authorize"] [name="confirm"]').check();
 await page.locator('[data-form="hosted-desk-authorize"]').evaluate(f=>f.requestSubmit());
 await page.waitForFunction(()=>window.syntheticPosts.length===4);await page.waitForFunction(()=>!document.querySelector('[data-form="hosted-desk-authorize"]'));
 const authorization=await page.evaluate(()=>window.syntheticPosts[3]);assert.equal(authorization.command,'desk.authorize');assert.equal(authorization.payload.facilityId,'synthetic-facility');
 console.log('Chromium: bundled clinician referral and feedback, MCM facility permission and county authorization reached the mocked server.');
}finally{await browser.close();}
