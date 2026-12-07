/* Optional Chromium check; all content is fictional and external requests are blocked. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const browserModules=process.env.RULES_LAB_BROWSER_MODULES;
const load=browserModules?createRequire(`${browserModules}/package.json`):require;
const {chromium}=load('playwright-core');
const bundledModule=!process.env.CHROMIUM_PATH&&browserModules?load('@sparticuz/chromium'):null;
const bundled=bundledModule&&(bundledModule.default||bundledModule);
const executablePath=process.env.CHROMIUM_PATH || (bundled?await bundled.executablePath():undefined);
if(!executablePath)throw Error('Set CHROMIUM_PATH or RULES_LAB_BROWSER_MODULES.');
const port=Number(process.env.RULES_LAB_BROWSER_PORT||4174);
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid synthetic lab port');
const origin=`http://127.0.0.1:${port}`;
for(const width of [1280,390]){
 const browser=await chromium.launch({executablePath,headless:true,args:bundled?bundled.args.filter(a=>!['--disable-web-security','--allow-running-insecure-content'].includes(a)):['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width,height:850}});const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{const u=new URL(route.request().url());return u.origin===origin?route.continue():route.abort();});
  const response=await page.goto(origin+'/',{waitUntil:'load'});assert.equal(response.status(),200);
  assert.match(await page.locator('h1').innerText(),/Synthetic rules lab/);
  await page.selectOption('#actor','caregiver');assert.match(await page.locator('#referral').innerText(),/not visible/);
  await page.selectOption('#actor','county');await page.click('[data-action="account.authorize"]');assert.match(await page.locator('#feedback').innerText(),/prior MCM permission/);
  await page.selectOption('#actor','psc');await page.click('[data-action="referral.submit"]');assert.match(await page.locator('#feedback').innerText(),/Submitted for MCM/);
  await page.selectOption('#actor','caregiver');assert.match(await page.locator('#referral').innerText(),/not visible/);
  await page.selectOption('#actor','mcm');await page.click('[data-action="referral.approve"]');await page.click('[data-action="account.approve"]');
  await page.selectOption('#actor','caregiver');assert.match(await page.locator('#referral').innerText(),/approved/);
  await page.selectOption('#actor','county');await page.click('[data-action="account.authorize"]');assert.match(await page.locator('#feedback').innerText(),/no real account/);
  await page.selectOption('#actor','supervisor');assert.match(await page.locator('#report').innerText(),/Draft not visible/);
  await page.selectOption('#actor','author');await page.click('[data-action="report.share"]');await page.click('[data-action="report.publish"]');
  await page.selectOption('#actor','supervisor');assert.match(await page.locator('#report').innerText(),/Published snapshot/);
  await page.selectOption('#actor','pharmacist');await page.click('[data-action="supply.partial"]');assert.match(await page.locator('#supply').innerText(),/remaining: 3/);await page.click('[data-action="supply.complete"]');assert.match(await page.locator('#supply').innerText(),/remaining: 0/);
  await page.selectOption('#actor','alice');assert.match(await page.locator('#welfare').innerText(),/Contributor A/);assert.doesNotMatch(await page.locator('#welfare').innerText(),/Contributor B/);
  await page.click('#reset');await page.selectOption('#actor','caregiver');assert.match(await page.locator('#referral').innerText(),/not visible/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`horizontal overflow at ${width}`);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
console.log('Synthetic rules lab: desktop and phone Chromium interactions, reset and layout passed.');
