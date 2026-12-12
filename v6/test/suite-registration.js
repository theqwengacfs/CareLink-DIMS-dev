/* Every test file in v6/test that is a suite must be reachable from a script in
   package.json. A suite that nothing runs is worse than no suite: it counts for
   nothing, it rots against code nobody is checking it against, and when it is
   finally run it reports failures that have been true for releases.

   That is not hypothetical here. v51 was failing 54 assertions while
   `npm run test:all` stayed green, because v51.js was never registered. So were
   v41, v43, v52, scoping and workflows. Both negative-control harnesses, which
   exist to prove other suites can fail at all, were unregistered too - a check
   on the checks that nothing checked.

   Helpers and fixtures are not suites and must not be registered. They are named
   here explicitly, so adding a helper is a deliberate edit and adding a suite is
   caught automatically.
*/
const fs = require('node:fs');
const path = require('node:path');

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failures.push(name + (detail ? ` | ${detail}` : '')); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const ROOT = path.join(__dirname, '..', '..');
const TEST_DIR = __dirname;
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const allScripts = Object.values(pkg.scripts || {}).join('\n');

/* Files that are not suites: shared fixtures, harnesses, optional browser
   runners that need Playwright, and the DOM stand-in itself. */
const NOT_SUITES = new Set([
  'dom.js',              // the vm page context every unit suite imports
  'modules.js',          // the module order build.py uses
  'harness.js',          // shared harness for the legacy suites
  'api-host-harness.cjs',// a stand-in host for the API suites
  'device-cookies.cjs',  // browser cookie transport for functional suites
  'kv-primary-read.cjs', // shared fixture for the primary-verified read
  'clinical-api-fixture.mjs',
  'test_privacy_verifier.py', // discovered by test:privacy-verifier, not named
  'browser-console-smoke.cjs',
]);

/* NOTE: patient-executive-recognition-browser, referral-hosted-browser,
   referral-recovery-browser, synthetic-rules-lab-browser and lan_devices used to
   be listed here. They are not helpers - they are suites, and listing them was
   an exemption that hid a real answer: 'nothing runs this'. All five are now
   named in browser-suites.mjs, which is the only thing that runs browser work.
   Every one of them either runs or states plainly that a dependency is missing;
   none of them passes silently because it was never reached. */

/* Optional browser runs are driven by v6/test/browser-suites.mjs, which needs a
   real Chromium. They are suites and they must be registered - but registered by
   name *inside that runner*, not merely by the runner existing.

   The first version of this guard only checked that package.json mentioned
   browser-suites.mjs. That is the same defect the guard exists to catch: a new
   *-browser.mjs suite would have been silently accepted and never run, because
   the runner lists its suites explicitly and the guard never looked at the list.
   So the list itself is read here.

   The runner takes an optional argument for a suite that needs its own server,
   and keeps that one out of the main list deliberately; it is named separately
   and is checked against that second name. */
const BROWSER_RUNNER = path.join(TEST_DIR, 'browser-suites.mjs');
const browserRunnerSrc = fs.existsSync(BROWSER_RUNNER) ? fs.readFileSync(BROWSER_RUNNER, 'utf8') : '';

const files = fs.readdirSync(TEST_DIR).filter((f) => /\.(js|mjs|cjs|py)$/.test(f));
const candidates = files.filter((f) => !NOT_SUITES.has(f));

const unregistered = [];
/* A suite is run only if something that actually runs suites names it. For a
   *-browser.mjs file that must be the runner's list, not any script at all: a
   handful of these also have their own `test:browser:<name>` convenience script,
   so accepting "named in some script" let a suite be quietly dropped from the
   runner while its own script kept the file looking registered. The runner is
   the thing that runs, so the runner is the thing that must name it. */
const BROWSER_SUITE = /-browser\.mjs$/;
for (const f of candidates) {
  const inRunner = browserRunnerSrc.includes(f);
  const named = allScripts.includes(f);
  /* A *-browser.mjs suite must be in the runner's list specifically, because
     that is the only thing that runs browser work. Anything else may be named by
     a script, or - for the one Python suite that drives real devices - listed in
     the runner as well. Either counts; silence does not. */
  if (BROWSER_SUITE.test(f)) { if (!inRunner) unregistered.push(`${f} (not in browser-suites.mjs)`); }
  else if (!named && !inRunner) unregistered.push(f);
}

check('every suite in v6/test is run by something that runs suites',
  unregistered.length === 0,
  unregistered.length ? `${unregistered.length} not run by anything: ${unregistered.slice(0, 12).join(', ')}` : '');
check('the list of non-suite files does not name a file that no longer exists',
  [...NOT_SUITES].every((f) => files.includes(f)),
  [...NOT_SUITES].filter((f) => !files.includes(f)).join(', '));
check('there are suites to check', candidates.length > 100, String(candidates.length));

/* The runner must be reachable from a script, or none of its suites run even
   though every one of them is listed in it. */
check('the browser runner is itself run by a script', allScripts.includes('browser-suites.mjs'));
check('the browser runner exists on disk', fs.existsSync(BROWSER_RUNNER));

/* Every suite the runner names must still exist: a renamed or deleted file left
   in the list makes the runner fail at run time, which is how a browser suite
   stops running without anyone noticing. */
const runnerNamed = [...new Set([...browserRunnerSrc.matchAll(/'v6\/test\/([A-Za-z0-9_.-]+)'/g)].map((m) => m[1]))];
const runnerMissing = runnerNamed.filter((f) => !fs.existsSync(path.join(TEST_DIR, f)));
check('every suite the browser runner names exists', runnerMissing.length === 0, runnerMissing.join(', '));
check('the browser runner names a realistic number of suites', runnerNamed.length > 15, String(runnerNamed.length));

/* test:all must itself be the entry point, and it must not be an empty chain of
   conditional no-ops: every component named in it has to exist on disk. */
const all = pkg.scripts['test:all'] || '';
check('test:all exists and is not empty', all.length > 1000, String(all.length));
const tokens = [...all.matchAll(/(?:node|python3) (v6\/test\/[A-Za-z0-9_.-]+)/g)].map((m) => m[1]);
const missing = [...new Set(tokens)].filter((t) => !fs.existsSync(path.join(ROOT, t)));
check('every file test:all names exists', missing.length === 0, missing.join(', '));
check('test:all names a lot of suites', new Set(tokens).size > 120, String(new Set(tokens).size));

/* The specific rot this file was written for. Each of these was excluded from
   test:all at some point and went stale while the suite stayed green. */
const RECOVERED = ['v41.js', 'v42.js', 'v43.js', 'v51.js', 'v52.js', 'scoping.js', 'workflows.js'];
const stillOut = RECOVERED.filter((f) => !all.includes(f));
check('the suites that had rotted are registered now', stillOut.length === 0, stillOut.join(', '));

const HARNESSES = ['negative-controls-hold-and-resend.py', 'negative-controls-v6118.py'];
const harnessOut = HARNESSES.filter((f) => !allScripts.includes(f));
check('the negative-control harnesses are registered', harnessOut.length === 0, harnessOut.join(', '));

console.log(failures.length ? `\nFAILED:\n  ${failures.join('\n  ')}` : '');
console.log(`\n${passed}/${passed + failures.length} suite-registration checks passed\n`);
process.exit(failures.length ? 1 : 0);
