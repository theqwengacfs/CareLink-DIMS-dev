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
const manifest = fs.readFileSync(manifestPath, 'utf8');
const capacitor = fs.readFileSync(capacitorPath, 'utf8');
const gradle = fs.readFileSync(gradlePath, 'utf8');
const activity = fs.readFileSync(activityPath, 'utf8');
const instrumentation = fs.readFileSync(instrumentationPath, 'utf8');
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

ok('the checked project is the Capacitor wrapper with bundled public assets',
  new RegExp(`appId:\\s*'${APP_ID_RE}'`).test(capacitor) && /webDir:\s*'public'/.test(capacitor));
ok('the Capacitor config, Android application ID, activity and instrumentation test agree on the package',
  new RegExp(`applicationId\\s+["']${APP_ID_RE}["']`).test(gradle) &&
  new RegExp(`namespace\\s*=\\s*["']${APP_ID_RE}["']`).test(gradle) &&
  activity.includes(`package ${APP_ID};`) &&
  instrumentation.includes(`assertEquals("${APP_ID}", appContext.getPackageName());`));
ok('Android backup is explicitly disabled rather than left to a platform default',
  appAttribute('allowBackup') === 'false', `got ${appAttribute('allowBackup')}`);
ok('the wrapper explicitly refuses cleartext HTTP transport',
  appAttribute('usesCleartextTraffic') === 'false', `got ${appAttribute('usesCleartextTraffic')}`);

const permissions = [...manifest.matchAll(/<uses-permission\s+android:name="([^"]+)"\s*\/?\s*>/g)].map((m) => m[1]);
ok('the current wrapper requests only Internet permission',
  permissions.length === 1 && permissions[0] === 'android.permission.INTERNET', permissions.join(','));

const provider = manifest.match(/<provider\b[\s\S]*?<\/provider>/);
ok('the FileProvider is explicitly non-exported', Boolean(provider) && /android:exported="false"/.test(provider[0]));
ok('the FileProvider authority follows the application ID rather than a shared literal',
  Boolean(provider) && /android:authorities="\$\{applicationId\}\.fileprovider"/.test(provider[0]));
ok('the checked Capacitor config has no development server or cleartext navigation escape hatch',
  !/\bserver\s*:\s*\{/.test(capacitor) && !/allowNavigation\s*:|http:\/\//.test(capacitor));

console.log(`capacitor Android containment: ${passed} checks passed`);
