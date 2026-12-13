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
    allowNavigation: [
      'care-link-dims-dev-three.vercel.app',
      '*.vercel.app',
      'localhost',
      '127.0.0.1',
      '10.0.2.2'
    ]
  }
};

export default config;
