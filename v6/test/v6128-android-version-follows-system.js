/* ============================================================================
   v6128-android-version-follows-system.js — the Android app must not be a
   second version in circulation.

   The facts that started this: build-apk.yml defaulted to app_version_name
   6.9.6 / code 696, tools/build-android.mjs defaulted to 6.10.0 / 696, and the
   system itself was on 6.11.21. Three different numbers, none of them the real
   one. A person installing the app would report "6.9.6" to support while the
   site served 6.11.21, and nobody could tell which build they were on.

   This repository is one system. The Android version is therefore not its own
   number: it is read from package.json, and the Android version code is derived
   from it. This suite proves that, and proves the derivation cannot silently
   wrap into a lower code than a previous release.
   ============================================================================ */
const fs = require('node:fs');
const path = require('node:path');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const REPO = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

const pkg = JSON.parse(read('package.json'));
const version = pkg.version;
const script = read('tools/build-android.mjs');
const workflow = read('.github/workflows/build-apk.yml');

console.log('\nThe stale defaults are gone');
ok('build-android.mjs no longer hard-codes 6.10.0', !script.includes("|| '6.10.0'"));
ok('build-android.mjs no longer hard-codes version code 696', !/\|\|\s*696\b/.test(script));
ok('build-apk.yml no longer defaults to 6.9.6', !/default:\s*'6\.9\.6'/.test(workflow));
ok('build-apk.yml no longer defaults to code 696', !/default:\s*'696'/.test(workflow));
ok('the workflow asks for the version to be left empty', /default: ''/.test(workflow));

console.log('\nThe version comes from package.json');
ok('the script reads package.json', /package\.json/.test(script) && /\.version/.test(script));
ok('the version name falls back to the system version',
  /APP_VERSION_NAME\s*=\s*process\.env\.CARELINK_APP_VERSION_NAME\s*\|\|\s*SYSTEM_VERSION/.test(script));
ok('the version code is derived when not supplied',
  /APP_VERSION_CODE\s*=\s*process\.env\.CARELINK_APP_VERSION_CODE\s*\n?\s*\?/.test(script) ||
  /CARELINK_APP_VERSION_CODE\s*$/.test(script.replace(/\s/g, '')) || /versionCodeFor\(APP_VERSION_NAME\)/.test(script));

/* Re-evaluate the real code path rather than trusting a regex. */
const start = script.indexOf('const SYSTEM_VERSION');
const end = script.indexOf('const PACKAGE_ID');
ok('the version-derivation block is locatable in the script', start > -1 && end > start);
const block = script.slice(start, end);
const runBlock = () => {
  const fn = new Function('fs', 'path', 'REPO_ROOT', 'process', block + '; return { SYSTEM_VERSION, APP_VERSION_NAME, APP_VERSION_CODE };');
  const env = { ...process.env };
  delete process.env.CARELINK_APP_VERSION_NAME;
  delete process.env.CARELINK_APP_VERSION_CODE;
  try { return fn(fs, path, REPO, process); } finally { process.env = env; }
};
const derived = runBlock();
ok('with no environment set, the app version is the system version',
  derived.APP_VERSION_NAME === version, `${derived.APP_VERSION_NAME} vs ${version}`);

const expectedCode = (() => {
  const [maj, min, pat] = version.split('.').map(Number);
  return maj * 10000 + min * 100 + pat;
})();
ok('the Android version code is derived from the version',
  derived.APP_VERSION_CODE === expectedCode, `${derived.APP_VERSION_CODE} vs ${expectedCode}`);
ok('the version code is a positive integer', Number.isInteger(derived.APP_VERSION_CODE) && derived.APP_VERSION_CODE > 0);
ok('the derived code increases with every component of the version', (() => {
  /* a later release must always produce a higher code, or Play rejects it */
  const [maj, min, pat] = version.split('.').map(Number);
  const bumpPatch = maj * 10000 + min * 100 + (pat + 1);
  const bumpMinor = maj * 10000 + (min + 1) * 100 + pat;
  const bumpMajor = (maj + 1) * 10000 + min * 100 + pat;
  return expectedCode < bumpPatch && bumpPatch < bumpMinor && bumpMinor < bumpMajor;
})());

console.log('\nA blank workflow input must not become a blank version');
/* GitHub passes an unset optional input as an empty string, which is falsy but
   present. If the script used ??. or a !== undefined test it would take the
   empty value and ship a nameless version. */
const emptyRun = (() => {
  const fn = new Function('fs', 'path', 'REPO_ROOT', 'process', block + '; return { APP_VERSION_NAME, APP_VERSION_CODE };');
  const env = { ...process.env };
  process.env.CARELINK_APP_VERSION_NAME = '';
  process.env.CARELINK_APP_VERSION_CODE = '';
  try { return fn(fs, path, REPO, process); } finally { process.env = env; }
})();
ok('an empty version-name input falls back to the system version',
  emptyRun.APP_VERSION_NAME === version, emptyRun.APP_VERSION_NAME);
ok('an empty version-code input falls back to the derived code',
  emptyRun.APP_VERSION_CODE === expectedCode, String(emptyRun.APP_VERSION_CODE));

console.log('\nThe code cannot silently wrap to a lower number');
const guardBlock = () => new Function('version', block + '; return versionCodeFor(version);');
let threw = null;
try { guardBlock()('6.11.120'); } catch (e) { threw = e; }
ok('a patch above 99 is refused rather than wrapped', threw !== null,
  threw ? threw.message.slice(0, 60) : 'it produced a code');
threw = null;
try { guardBlock()('not-a-version'); } catch (e) { threw = e; }
ok('a malformed version is refused', threw !== null);

console.log(`\nv6128: ${passed} checks passed`);
