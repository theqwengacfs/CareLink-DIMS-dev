/* Runner for the optional real-Chromium suites. It does not install a browser
   and never contacts a hosted installation: set CHROMIUM_PATH (or provide
   @sparticuz/chromium) plus the playwright-core module path. Each suite below
   serves only local fixtures or the bundled HTML from this checkout. */
import {spawnSync} from 'node:child_process';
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
  'v6/test/async-form-safety-browser.mjs',
  'v6/test/form-transition-browser.mjs',
  'v6/test/session-geography-browser.mjs',
  'v6/test/session-boundary-browser.mjs',
  'v6/test/sync-recovery-browser.mjs',
  'v6/test/held-review-browser.mjs',
  'v6/test/referral-session-safety-browser.mjs',
  'v6/test/team-preview-browser.mjs',
];
const needsRulesLab='v6/test/synthetic-rules-lab-browser.mjs';
if(!process.env.CHROMIUM_PATH && !process.env.RULES_LAB_BROWSER_MODULES){
  console.error('Browser suites skipped: set CHROMIUM_PATH or RULES_LAB_BROWSER_MODULES; this repository does not install a browser. Set REQUIRE_BROWSER=1 to make this a failure.');
  process.exit(process.env.REQUIRE_BROWSER==='1'?1:0);
}
let failed=0;
for(const suite of suites){
  const result=spawnSync(process.execPath,[suite],{cwd:root,stdio:'inherit',env:process.env});
  if(result.status!==0){ failed++; console.error(`FAILED ${suite}`); }
}
if(process.env.RUN_RULES_LAB_BROWSER==='1'){
  const lab=spawnSync(process.execPath,['v6/experimental/rules-lab/server.mjs'],{cwd:root,detached:true,stdio:'ignore'});
  await new Promise(resolve=>setTimeout(resolve,600));
  try{
    const result=spawnSync(process.execPath,[needsRulesLab],{cwd:root,stdio:'inherit',env:process.env});
    if(result.status!==0){ failed++; console.error(`FAILED ${needsRulesLab}`); }
  }finally{ try{ process.kill(-lab.pid); }catch(_e){} }
}
if(failed){ console.error(`${failed} browser suite(s) failed.`); process.exit(1); }
console.log('Browser suites passed.');
