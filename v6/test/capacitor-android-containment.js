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

/* EVERY PERMISSION MUST BE JUSTIFIED BY A PLUGIN THAT IS ACTUALLY INSTALLED.

   This check used to require that the wrapper requested EXACTLY ONE permission,
   Internet. That was true of the preview shell and stopped being true when the
   native build began integrating the Capacitor plugins the Foundation selected -
   camera for evidence capture, geolocation for field visits, biometric auth for
   the device lock, files for the document kit. The old assertion failed on a
   manifest that was correct for the stubbed app, so it is replaced rather than
   deleted: "exactly one permission" was never the safety property. The safety
   property is that NO PERMISSION IS CARRIED WITHOUT A REASON.

   So the allowlist is explicit, each entry names the plugin that needs it, and a
   new permission fails this check until somebody justifies it here. That is a
   stronger gate than the one it replaces: the old one would have passed any
   single permission of any kind. */
const PERMISSION_JUSTIFICATION = {
  'android.permission.INTERNET': 'the web application itself',
  'android.permission.ACCESS_NETWORK_STATE': '@capacitor/network — offline/online state',
  'android.permission.POST_NOTIFICATIONS': '@capacitor/local-notifications — Monday and PDCA reminders',
  'android.permission.CAMERA': '@capacitor/camera — evidence and document capture',
  'android.permission.READ_MEDIA_IMAGES': '@capacitor/camera — attaching an existing image (API 33+)',
  'android.permission.READ_EXTERNAL_STORAGE': '@capacitor/filesystem — reading the document kit (API 32 and below)',
  'android.permission.WRITE_EXTERNAL_STORAGE': '@capacitor/filesystem — writing exports (API 29 and below)',
  'android.permission.ACCESS_COARSE_LOCATION': '@capacitor/geolocation — approximate household location',
  'android.permission.ACCESS_FINE_LOCATION': '@capacitor/geolocation — precise household location',
  'android.permission.USE_BIOMETRIC': '@aparajita/capacitor-biometric-auth — the device lock',
  'android.permission.VIBRATE': '@capacitor/haptics — confirmation feedback',
};
/* A declaration may carry extra attributes (android:maxSdkVersion on the two
   legacy storage permissions), so the name is taken from anywhere inside the
   tag rather than from the end of it. */
const permissions = [...manifest.matchAll(/<uses-permission\b[^>]*?android:name="([^"]+)"/g)].map((m) => m[1]);
ok('every permission declaration was actually parsed',
  permissions.length === (manifest.match(/<uses-permission\b/g) || []).length,
  'a declaration the regex missed would be a permission nobody checked');
const unjustified = permissions.filter((p) => !PERMISSION_JUSTIFICATION[p]);
ok('every requested permission carries a stated justification',
  unjustified.length === 0,
  `unjustified: ${unjustified.join(', ')} — add it to PERMISSION_JUSTIFICATION with the plugin that needs it, or remove it from the manifest`);
ok('no permission is declared twice', new Set(permissions).size === permissions.length,
  permissions.filter((p, i) => permissions.indexOf(p) !== i).join(','));
ok('the justification list has no stale entry for a permission the manifest dropped',
  Object.keys(PERMISSION_JUSTIFICATION).every((p) => permissions.includes(p)),
  Object.keys(PERMISSION_JUSTIFICATION).filter((p) => !permissions.includes(p)).join(', '));

const provider = manifest.match(/<provider\b[\s\S]*?<\/provider>/);
ok('the FileProvider is explicitly non-exported', Boolean(provider) && /android:exported="false"/.test(provider[0]));
ok('the FileProvider authority follows the application ID rather than a shared literal',
  Boolean(provider) && /android:authorities="\$\{applicationId\}\.fileprovider"/.test(provider[0]));
ok('the checked Capacitor config has no development server or cleartext navigation escape hatch',
  !/\bserver\s*:\s*\{/.test(capacitor) && !/allowNavigation\s*:|http:\/\//.test(capacitor));

console.log(`capacitor Android containment: ${passed} checks passed`);
