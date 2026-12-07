/* Optional browser check of the dedicated development workspace. */
import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {mkdtemp,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createTeamPreviewServer} from '../experimental/team-preview/server.mjs';
const modules=process.env.RULES_LAB_BROWSER_MODULES,load=modules?createRequire(`${modules}/package.json`):createRequire(import.meta.url);
const {chromium}=load('playwright-core'),bundled=modules?load('@sparticuz/chromium'):null;
const executablePath=process.env.CHROMIUM_PATH||(bundled?await bundled.executablePath():undefined);if(!executablePath)throw Error('Set CHROMIUM_PATH or RULES_LAB_BROWSER_MODULES.');
const patientCount=Number(process.env.DEVELOPMENT_TEST_PATIENTS||80);
const dir=await mkdtemp(path.join(os.tmpdir(),'carelink-dev-browser-'));const server=await createTeamPreviewServer({stateFile:path.join(dir,'state.json'),seedPatients:patientCount});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath,headless:true,args:bundled?bundled.args.filter(a=>!['--disable-web-security','--allow-running-insecure-content'].includes(a)):['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:Number(process.env.DEVELOPMENT_TEST_WIDTH||1280),height:850}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 const wait=async(fn,arg)=>{for(let i=0;i<150;i++){try{if(await page.evaluate(fn,arg))return;}catch(_e){}await new Promise(r=>setTimeout(r,200));}throw Error('Timed out waiting for development state');};
 const saved=async()=>{for(let i=0;i<150;i++){if(await page.evaluate(()=>DEV_WORKSPACE.generation===DEV_WORKSPACE.acknowledged&&!DEV_WORKSPACE.busy&&!DEV_WORKSPACE.conflict))return;await new Promise(r=>setTimeout(r,200));}throw Error('Development save did not complete');};
 async function signIn(user){
  if(await page.locator('[data-act="goto-login"]').count())await page.locator('[data-act="goto-login"]').first().click();
  await page.locator('[data-form="login6"] [name="username"]').fill(user);await page.locator('[data-form="login6"] [name="password"]').fill('LOMAMO2026');await page.locator('[data-form="login6"]').evaluate(f=>f.requestSubmit());
  await wait(u=>AUTH.user?.username===u,user);await saved();
 }
 async function signOut(){if(await page.locator('.modal-back').count()){await page.keyboard.press('Escape');await page.locator('.modal-back').first().waitFor({state:'detached'});}await page.locator('[data-act="toggle-user-menu"]').click();await page.locator('[data-act="logout"]').click();await saved();}
 await page.goto(base+'/',{waitUntil:'load'});await wait(()=>DB.db && DB.db.patients);assert.equal(await page.evaluate(()=>DB.db.patients.length),patientCount);
 await signIn('mcm.kisumu');await page.locator('[data-act="dev-referrals"]').first().click();await page.locator('[data-act="dev-desk-permit"][data-id="u-ccc-jootrh"]').click();await saved();await page.reload();await wait(()=>AUTH.user?.username==='mcm.kisumu');assert.equal(await page.evaluate(()=>!!DEV_REFERRALS.desks()['u-ccc-jootrh']?.permittedBy),true);await signOut();
 await signIn('kisumu.admin');await page.locator('[data-act="dev-referrals"]').first().click();await page.locator('[data-act="dev-desk-authorize"][data-id="u-ccc-jootrh"]').click();await saved();await signOut();
 await signIn('ccc.jootrh');await page.locator('[data-act="dev-referrals"]').first().click();await page.locator('[data-act="dev-referral-new"]').first().click();
 const countyPatientIds=await page.evaluate(()=>DB.db.patients.filter(p=>p.countyId===AUTH.user.countyId).map(p=>p.id));
 if(patientCount>=520)assert.ok(countyPatientIds.length>200,'the large fixture must exercise the former 200-patient limit');
 const shownIds=await page.locator('#devReferralForm [name="patientId"] option').evaluateAll(options=>options.map(o=>o.value));
 assert.deepEqual(shownIds,countyPatientIds,'referral form must list the full scoped register, not only its first 200');
 const lastPatient=countyPatientIds.at(-1);await page.locator('#devReferralForm [name="patientId"]').selectOption(lastPatient);
 await page.locator('#devReferralForm [name="facility"]').fill('Development clinic');await page.locator('#devReferralForm [name="notes"]').fill('Example support request');await page.locator('[data-act="dev-referral-submit"]').click();await saved();const id=await page.evaluate(()=>DEV_REFERRALS.rows()[0].id);assert.equal(await page.evaluate(id=>DEV_REFERRALS.rows().find(r=>r.id===id).status,id),'submitted');assert.equal(await page.evaluate(id=>DEV_REFERRALS.rows().find(r=>r.id===id).patientId,id),lastPatient);await signOut();
 await signIn('mcm.kisumu');await page.locator('[data-act="dev-referrals"]').first().click();await page.locator(`[data-act="dev-referral-approve"][data-id="${id}"]`).click();await saved();await page.reload();await wait(id=>DEV_REFERRALS.rows().find(r=>r.id===id)?.status==='approved',id);
 await page.locator('[data-act="go"][data-v="reports"]').last().click();await page.locator('[data-act="dev-report-edit"]').first().click();
 await page.locator('#devReportForm [name="title"]').fill('Department update');await page.locator('#devReportForm [name="body"]').fill('Original report text');await page.locator('#devReportForm [name="recipientId"]').selectOption('u-kisumu-admin');await page.locator('[data-act="dev-report-save"]').click();await saved();
 const reportId=await page.evaluate(()=>DEV_REPORTS.rows()[0].id);await page.locator(`[data-act="dev-report-open"][data-id="${reportId}"]`).click();await page.locator(`[data-act="dev-report-publish"][data-id="${reportId}"]`).click();await saved();
 await page.locator(`[data-act="dev-report-open"][data-id="${reportId}"]`).click();await page.locator(`.modal-back [data-act="dev-report-edit"][data-id="${reportId}"]`).click();await page.locator('#devReportForm [name="body"]').fill('Updated draft text');await page.locator('[data-act="dev-report-save"]').click();await saved();
 assert.equal(await page.evaluate(id=>DEV_REPORTS.rows().find(r=>r.id===id).publications[0].body,reportId),'Original report text');await signOut();await signIn('kisumu.admin');await page.locator('[data-act="go"][data-v="reports"]').last().click();await page.locator(`[data-act="dev-report-open"][data-id="${reportId}"]`).waitFor();assert.equal(await page.locator('[data-act="dev-report-snapshot"]').count(),1);
 assert.deepEqual(errors,[]);console.log('Development app: provisional logins, shared persistence, referral approval, report sharing and immutable publication snapshots passed.');
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
