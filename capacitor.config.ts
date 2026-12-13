import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.lomamofoundation.org',
  appName: 'CareLink',
  webDir: 'public',
  server: {
    /* Production URL is https, so cleartext transport is refused here to match
       android:usesCleartextTraffic="false" in the manifest. `cleartext: true` was
       introduced for the local emulator over http://10.0.2.2:8000 in af427da and
       left behind when 9f830e7 pointed this at production. An http emulator run
       must set it back locally; it must not ship on. */
    url: 'https://care-link-dims-dev-three.vercel.app',
    cleartext: false,

    /* ONLY THE INSTALLATION'S OWN HOST.

       This list is what the webview may navigate to while still being
       considered inside the app. It previously carried `*.vercel.app`, which
       is not one host but every Vercel-hosted site on the internet: a page at
       any of them would have been treated as an allowed destination for a
       webview holding a signed session and the app's storage.

       `localhost` and `127.0.0.1` were here for a local emulator run. A local
       run should use its own config (or `npx cap run android --livereload
       --external`), because a loopback host in a shipped allowlist is a
       redirect target, not a development convenience: anything that can bind
       a port on the device answers to those names.

       `v6/test/capacitor-android-containment.js` fails if a wildcard host or a
       plain-HTTP origin comes back, and `hosted-origin-policy.mjs` pins the
       matching server-side rule. */
    allowNavigation: [
      'care-link-dims-dev-three.vercel.app'
    ]
  }
};

export default config;
