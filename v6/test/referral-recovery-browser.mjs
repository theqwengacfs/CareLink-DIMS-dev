/* Optional Chromium test: a real IndexedDB survives reload, without a server or
   production data. Requires RULES_LAB_BROWSER_MODULES and Chromium libraries. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const modules=process.env.RULES_LAB_BROWSER_MODULES,load=modules?createRequire(`${modules}/package.json`):createRequire(import.meta.url);
const {chromium}=load('playwright-core'),bundledModule=!process.env.CHROMIUM_PATH&&modules?load('@sparticuz/chromium'):null,bundled=bundledModule&&(bundledModule.default||bundledModule);
const executablePath=process.env.CHROMIUM_PATH||(bundled?await bundled.executablePath():undefined);
if(!executablePath)throw Error('Set CHROMIUM_PATH or RULES_LAB_BROWSER_MODULES.');
const browser=await chromium.launch({executablePath,headless:true,args:bundled?bundled.args.filter(a=>!['--disable-web-security','--allow-running-insecure-content'].includes(a)):['--no-sandbox']});
try{
 const page=await browser.newPage();
 await page.route('**/*',route=>route.request().url()==='https://carelink-referral.invalid/'?route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Synthetic recovery</title>'}):route.abort());
 await page.goto('https://carelink-referral.invalid/');
 await page.addScriptTag({path:new URL('../src/referral_recovery.js',import.meta.url).pathname});
 const marker=await page.evaluate(async()=>{
  const store=REFERRAL_RECOVERY.browserStore();
  const r=REFERRAL_RECOVERY.create({store,crypto,account:'synthetic-account',sameSession:()=>true,post:async()=>{throw Error('Synthetic lost reply');}});
  const result=await r.send('referral.submit',{patientId:'synthetic-patient',facility:'Synthetic facility',notes:'Synthetic private note'});
  return {result,marker:await r.pending()};
 });
 assert.equal(marker.result.code,'unconfirmed');assert.ok(marker.marker.requestId);
 assert.doesNotMatch(JSON.stringify(marker.marker),/synthetic-patient|Synthetic private note|Synthetic facility/);
 await page.reload();await page.addScriptTag({path:new URL('../src/referral_recovery.js',import.meta.url).pathname});
 const result=await page.evaluate(async requestId=>{
  const store=REFERRAL_RECOVERY.browserStore();
  const r=REFERRAL_RECOVERY.create({store,crypto,account:'synthetic-account',sameSession:()=>true,receipt:async id=>({ok:true,body:{ok:true,found:true,requestId:id,command:'referral.submit'}})});
  const before=await r.pending(),checked=await r.check();return {before,checked,after:await r.pending()};
 },marker.marker.requestId);
 assert.equal(result.before.requestId,marker.marker.requestId);assert.equal(result.checked.found,true);assert.equal(result.after,null);
 console.log('Chromium: IndexedDB recovery marker survived reload and resolved against the matching receipt.');
}finally{await browser.close();}
