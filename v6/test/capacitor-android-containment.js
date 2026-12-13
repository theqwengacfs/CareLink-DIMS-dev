/* ============================================================================
   capacitor-android-containment.js — safe defaults for the selected wrapper
   --------------------------------------------------------------------------
   `android/` is the Foundation-selected Capacitor project. It is still a
   synthetic-data preview: no native login, secure offline vault, production
   transport or real-device acceptance is implied here.

   This narrow gate prevents two unsafe defaults from quietly reappearing while
   those larger decisions remain open:

     * Android cloud/device backup must not copy browser/cache/held-work data;
     * the wrapper must not accept cleartext HTTP simply because a debug device
       or future plugin happens to request it.

   It also pins the checked Capacitor/Gradle/activity/instrumentation app ID and
   the intentionally small current native surface: Internet only, and a
   non-exported FileProvider whose authority is app-ID scoped. This is not a
   substitute for an Android threat model; it makes accidental source/config
   drift visible before an APK is made.
   ============================================================================ */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const androidRoot = path.join(ROOT, 'android');
const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
const capacitorPath = path.join(ROOT, 'capacitor.config.ts');
const gradlePath = path.join(androidRoot, 'app', 'build.gradle');
const activityPath = path.join(androidRoot, 'app', 'src', 'main', 'java', 'com', 'lomamofoundation', 'org', 'MainActivity.java');
const instrumentationPath = path.join(androidRoot, 'app', 'src', 'androidTest', 'java', 'com', 'getcapacitor', 'myapp', 'ExampleInstrumentedTest.java');
const variablesPath = path.join(androidRoot, 'variables.gradle');
const backupRulesPath = path.join(androidRoot, 'app', 'src', 'main', 'res', 'xml', 'backup_rules.xml');
const dataExtractionRulesPath = path.join(androidRoot, 'app', 'src', 'main', 'res', 'xml', 'data_extraction_rules.xml');
const manifest = fs.readFileSync(manifestPath, 'utf8');
const capacitor = fs.readFileSync(capacitorPath, 'utf8');
const gradle = fs.readFileSync(gradlePath, 'utf8');
const activity = fs.readFileSync(activityPath, 'utf8');
const instrumentation = fs.readFileSync(instrumentationPath, 'utf8');
const variables = fs.readFileSync(variablesPath, 'utf8');
const backupRules = fs.readFileSync(backupRulesPath, 'utf8');
const dataExtractionRules = fs.readFileSync(dataExtractionRulesPath, 'utf8');
const APP_ID = 'com.lomamofoundation.org';
const APP_ID_RE = APP_ID.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let passed = 0;
function ok(name, condition, detail = '') {
  assert.ok(condition, `${name}${detail ? ` — ${detail}` : ''}`);
  passed++;
  console.log(`  ok  ${name}`);
}
function appAttribute(name) {
  const app = manifest.match(/<application\b[\s\S]*?>/);
  assert.ok(app, 'Android manifest must contain an application element');
  const value = app[0].match(new RegExp(`android:${name}="([^"]+)"`));
  return value ? value[1] : null;
}
function excludesRoot(xml, section = xml) {
  return ['root', 'device_root', 'external'].every((domain) =>
    new RegExp(`<exclude\\s+domain="${domain}"\\s+path="\\."\\s*/>`).test(section));
}
function extractionSection(name) {
  const section = dataExtractionRules.match(new RegExp(`<${name}\\b[\\s\\S]*?</${name}>`));
  return section ? section[0] : '';
}

ok('the checked project is the Capacitor wrapper with bundled public assets',
  new RegExp(`appId:\\s*'${APP_ID_RE}'`).test(capacitor) && /webDir:\s*'public'/.test(capacitor));
ok('the Capacitor config, Android application ID, activity and instrumentation test agree on the package',
  new RegExp(`applicationId\\s+["']${APP_ID_RE}["']`).test(gradle) &&
  new RegExp(`namespace\\s*=\\s*["']${APP_ID_RE}["']`).test(gradle) &&
  activity.includes(`package ${APP_ID};`) &&
  instrumentation.includes(`assertEquals("${APP_ID}", appContext.getPackageName());`));
ok('Android backup is explicitly disabled rather than left to a platform default',
  appAttribute('allowBackup') === 'false', `got ${appAttribute('allowBackup')}`);
const targetSdk = Number((variables.match(/targetSdkVersion\s*=\s*(\d+)/) || [])[1]);
ok('the selected wrapper targets Android 12+ and declares both backup policy resources',
  targetSdk >= 31 && appAttribute('fullBackupContent') === '@xml/backup_rules' &&
  appAttribute('dataExtractionRules') === '@xml/data_extraction_rules', `target SDK ${targetSdk || 'missing'}`);
ok('legacy full-backup rules exclude every application storage root',
  /<full-backup-content>/.test(backupRules) && excludesRoot(backupRules));
ok('Android 12+ cloud backup excludes every application storage root',
  excludesRoot(dataExtractionRules, extractionSection('cloud-backup')));
ok('Android 12+ device transfer excludes every application storage root',
  excludesRoot(dataExtractionRules, extractionSection('device-transfer')));
ok('the wrapper explicitly refuses cleartext HTTP transport',
  appAttribute('usesCleartextTraffic') === 'false', `got ${appAttribute('usesCleartextTraffic')}`);

/* SUPERSEDED IN PLACE, deliberately, with the reason recorded here.

   This check used to assert `permissions.length === 1 && permissions[0] ===
   'android.permission.INTERNET'` — "only Internet permission", under the title
   "the current wrapper requests only Internet permission".

   That was true of the wrapper when the check was written. It stopped being true
   in 381a9d7 ("resolve build and signing issues for release APK"), which added
   ten permissions in one hunk: camera, media read, storage (both capped by
   maxSdkVersion), coarse and fine location, biometrics, notifications, vibrate
   and network state.

   Loosening the old assertion to "these permissions are fine" would have deleted
   the only thing that notices a manifest growing, so it is replaced rather than
   relaxed. The narrow claim is kept — the INTERNET permission must be present —
   and the wide claim is made *visible*: the granted set is enumerated, and adding
   to it fails until somebody writes the new permission into the reviewed list
   below. A permission list that changes silently is an app that one day reads the
   camera or the location of a health worker without anyone deciding to.

   What this cannot do: decide whether the added permissions are appropriate. That
   is a product and privacy review, and it is tracked as an open item — the review
   has not happened. This check only guarantees the decision is not silent. */

/* Reviewed and accepted, with no judgement here about whether they should be:
   the release APK (381a9d7) requests these. Order-independent. */
const REVIEWED_PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.CAMERA',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.USE_BIOMETRIC',
  'android.permission.VIBRATE',
];

/* Each <uses-permission> element in full, so maxSdkVersion can be read per
   permission rather than inferred from a whole-file regex. */
const permissionElements = [...manifest.matchAll(/<uses-permission\b[^>]*>/g)].map((m) => m[0]);
const permissions = permissionElements.map(
  (el) => (el.match(/android:name="([^"]+)"/) || [])[1]).filter(Boolean);
const permissionElementFor = (name) =>
  permissionElements.find((el) => el.includes(`"${name}"`)) || '';
const granted = [...new Set(permissions)].sort();
const reviewed = [...REVIEWED_PERMISSIONS].sort();

ok('the wrapper still requests the Internet permission',
  permissions.includes('android.permission.INTERNET'), permissions.join(','));

ok('the requested permission set is exactly the reviewed set',
  granted.length === reviewed.length && granted.every((p, i) => p === reviewed[i]),
  'unreviewed: ' + granted.filter((p) => !reviewed.includes(p)).join(',') +
  ' | missing: ' + reviewed.filter((p) => !granted.includes(p)).join(','));

ok('each permission is declared once, not duplicated across merges',
  permissions.length === granted.length,
  permissions.length + ' declarations for ' + granted.length + ' permissions');

/* Read/write external storage are capped rather than open-ended. An uncapped
   WRITE_EXTERNAL_STORAGE on a clinical device is a different risk from one that
   stops applying at API 29. */
ok('legacy storage permissions are version-capped rather than open-ended',
  /maxSdkVersion="32"/.test(permissionElementFor('android.permission.READ_EXTERNAL_STORAGE')) &&
  /maxSdkVersion="29"/.test(permissionElementFor('android.permission.WRITE_EXTERNAL_STORAGE')),
  'READ=' + permissionElementFor('android.permission.READ_EXTERNAL_STORAGE') +
  ' WRITE=' + permissionElementFor('android.permission.WRITE_EXTERNAL_STORAGE'));

const provider = manifest.match(/<provider\b[\s\S]*?<\/provider>/);
ok('the FileProvider is explicitly non-exported', Boolean(provider) && /android:exported="false"/.test(provider[0]));
ok('the FileProvider authority follows the application ID rather than a shared literal',
  Boolean(provider) && /android:authorities="\$\{applicationId\}\.fileprovider"/.test(provider[0]));
/* ALSO SUPERSEDED IN PLACE, and this one was a real finding rather than a
   product decision.

   The old assertion forbade `server: { ... }` and `allowNavigation:` in the
   Capacitor config outright. Both were then added on purpose:
     - 7ae47ef added `server.allowNavigation` so the native app may reach the
       Vercel backend at all (a WebView defaults to staying on its own origin);
     - af427da and 9f830e7 added `server.url`, first pointing at the local
       emulator, then at the production deployment.
   Deleting the assertion would have thrown away the property it was protecting.
   What that property actually was: *the wrapper must not ship a development
   escape hatch*. So it is restated as exactly that, and each half is asserted
   separately so a failure says which half broke.

   The real defect this found: `server.cleartext` was `true`, left behind from the
   af427da local-emulator configuration, while `server.url` was https AND the
   manifest declares `android:usesCleartextTraffic="false"`. A cleartext-enabled
   WebView pointed at an https URL is not a hole by itself, but it is the setting
   that makes one possible the moment somebody points `url` at http again — and
   it contradicted the manifest. Now false; an http emulator run must opt in
   locally. */
/* Comments are stripped before inspection. Without this the check reads its own
   explanation: the note added above says why `cleartext: true` was wrong, and a
   regex over the raw file finds the phrase and reports the defect it is
   describing. A check that fires on its own documentation is a check that will be
   deleted by whoever is woken up by it. */
const capacitorCode = capacitor
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
const serverBlock = (capacitorCode.match(/server\s*:\s*\{[\s\S]*?\n\s*\},?/) || [''])[0];

ok('the Capacitor server URL is the production https deployment, not a development host',
  /url\s*:\s*'https:\/\/[^']+'/.test(serverBlock) &&
  !/url\s*:\s*'http:\/\//.test(serverBlock),
  serverBlock.replace(/\s+/g, ' ').slice(0, 160));

ok('cleartext transport is not enabled on a build pointed at https',
  !/cleartext\s*:\s*true/.test(serverBlock),
  'server.cleartext is true while server.url is https');

/* STRICTER THAN IT WAS, because the version above missed the case that shipped.

   This check tested for `['*']` and `'**'`, and the allowlist actually carried
   `*.vercel.app` - a wildcard in the middle of a hostname, which admits every
   Vercel-hosted site on the internet. A list is only as good as the wildcard it
   fails to notice, so the test is now "no entry contains a wildcard anywhere",
   plus "every entry is the installation host", which is the property that
   actually matters. */
/* Read the allowNavigation ARRAY specifically. Scanning every quoted string in
   the server block also picks up `url:` - an https origin - which is not a
   navigation entry and would fail the host check for the wrong reason. */
const navigationArray = (serverBlock.match(/allowNavigation\s*:\s*\[([\s\S]*?)\]/) || [])[1] || '';
const navigationEntries = [...navigationArray.matchAll(/'([^']*)'/g)].map((m) => m[1]);
ok('no navigation allowlist entry contains a wildcard, anywhere in the host',
  !navigationEntries.some((h) => h.includes('*')),
  `wildcard hosts: ${navigationEntries.filter((h) => h.includes('*')).join(', ')} — '*.example.com' admits every subdomain, which is the case this check used to miss`);
ok('no navigation allowlist entry is a loopback or emulator host',
  !navigationEntries.some((h) => ['localhost', '127.0.0.1', '10.0.2.2'].includes(h)),
  `loopback in a shipped allowlist is a redirect target: ${navigationEntries.join(', ')}`);
ok('every navigation allowlist entry is the installation host itself',
  navigationEntries.length === 0 || navigationEntries.every((h) => h === 'care-link-dims-dev-three.vercel.app'),
  navigationEntries.join(', '));

console.log(`capacitor Android containment: ${passed} checks passed`);
