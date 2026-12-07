/* Runner for the optional real-Chromium suites. It does not install a browser
   and never contacts a hosted installation: set CHROMIUM_PATH (or provide
   @sparticuz/chromium) plus the playwright-core module path. Each suite below
   serves only local fixtures or the bundled HTML from this checkout. */
import {spawn,spawnSync} from 'node:child_process';
import {createRulesLabServer} from '../experimental/rules-lab/server.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const suites=[
  'v6/test/v6103-entry-browser.mjs',
  'v6/test/isolated-trial-browser.mjs',
  'v6/test/navigation-layout-browser.mjs',
  'v6/test/patient-tabs-browser.mjs',
  'v6/test/policy-layout-browser.mjs',
  'v6/test/chart-layout-browser.mjs',
  'v6/test/workspace-visual-browser.mjs',
  'v6/test/account-identity-browser.mjs',
  'v6/test/patient-executive-recognition-browser.mjs',
  'v6/test/visual-three-browser.mjs',
  'v6/test/clinical-browser.mjs',
  'v6/test/report-print-browser.mjs',
  'v6/test/referral-hosted-browser.mjs',
  'v6/test/referral-recovery-browser.mjs',
  'v6/test/integration-team-browser.mjs',
  'v6/test/shared-workflows-browser.mjs',
  'v6/test/team-preview-browser.mjs',
];
const needsRulesLab='v6/test/synthetic-rules-lab-browser.mjs';
if(!process.env.CHROMIUM_PATH && !process.env.RULES_LAB_BROWSER_MODULES){
  console.error('Browser suites skipped: set CHROMIUM_PATH (and, for the referral suites, RULES_LAB_BROWSER_MODULES) — no browser is installed by this repository.');
  process.exit(0);
}
let failed=0;
for(const suite of suites){
  const result=spawnSync(process.execPath,[suite],{cwd:root,stdio:'inherit',env:process.env});
  if(result.status!==0){ failed++; console.error(`FAILED ${suite}`); }
}
if(process.env.RUN_RULES_LAB_BROWSER==='1'){
  // An in-process server on an ephemeral loopback port avoids both a blocking
  // spawnSync of the server and accidental contact with an existing service.
  const lab=createRulesLabServer();
  await new Promise((resolve,reject)=>{lab.once('error',reject);lab.listen(0,'127.0.0.1',resolve);});
  try{
    const status=await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,[needsRulesLab],{cwd:root,stdio:'inherit',env:{...process.env,RULES_LAB_BROWSER_PORT:String(lab.address().port)}});
      child.once('error',reject);child.once('close',resolve);
    });
    if(status!==0){ failed++; console.error(`FAILED ${needsRulesLab}`); }
  }finally{ await new Promise(resolve=>lab.close(resolve)); }
}
if(failed){ console.error(`${failed} browser suite(s) failed.`); process.exit(1); }
console.log('Browser suites passed.');
