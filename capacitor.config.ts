import type { CapacitorConfig } from '@capacitor/cli';

/* ============================================================================
   The checked-in config is the RELEASE config. It has NO `server` block.

   A development server was added here - `server.url` pointing at the Android
   emulator's host loopback over plain HTTP, with `cleartext: true` and a
   wildcard `allowNavigation`. That is reasonable while testing and dangerous to
   ship, because Capacitor honours `server.url` in release builds:

     * the app would load its entire interface over cleartext HTTP, so the
       session token and every patient record on screen crossed the network
       readable;
     * `*.vercel.app` would let the webview navigate to ANY Vercel-hosted page,
       not only this installation - a wildcard in a navigation allowlist is a
       hole, not a convenience.

   The plugin list in `package.json` already carries whatever navigation policy
   the app needs, so the release file states none. For local development use
   `npx cap run android --livereload --external`, or keep a separate
   `capacitor.config.dev.ts`; do not put a dev server in the release config.

   `v6/test/capacitor-android-containment.js` fails if a server block, a
   cleartext flag, a wildcard host or a plain-HTTP origin comes back.
   ============================================================================ */
const config: CapacitorConfig = {
  appId: 'com.lomamofoundation.org',
  appName: 'CareLink',
  webDir: 'public'
};

export default config;
