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
  'patient-executive-recognition-browser.mjs',
  'referral-hosted-browser.mjs',
  'referral-recovery-browser.mjs',
  'synthetic-rules-lab-browser.mjs',
  'lan_devices.py',      // needs Playwright and several real devices
]);

/* Optional browser runs are registered through test:browser:all, which needs
   Playwright. They are suites, and they must be registered, but they are found
   by directory rather than by name in that script, so naming is not required. */
const BROWSER_FOUND = /v6\/test\/browser-suites\.mjs/;

const files = fs.readdirSync(TEST_DIR).filter((f) => /\.(js|mjs|cjs|py)$/.test(f));
const candidates = files.filter((f) => !NOT_SUITES.has(f));

const unregistered = [];
for (const f of candidates) {
  const named = allScripts.includes(f);
  const byDirectory = BROWSER_FOUND.test(allScripts) && /browser/i.test(f) && /\.mjs$/.test(f);
  if (!named && !byDirectory) unregistered.push(f);
}

check('every suite in v6/test is reachable from a package.json script',
  unregistered.length === 0,
  unregistered.length ? `${unregistered.length} not run by anything: ${unregistered.slice(0, 12).join(', ')}` : '');
check('the list of non-suite files does not name a file that no longer exists',
  [...NOT_SUITES].every((f) => files.includes(f)),
  [...NOT_SUITES].filter((f) => !files.includes(f)).join(', '));
check('there are suites to check', candidates.length > 100, String(candidates.length));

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
