import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.lomamofoundation.org',
  appName: 'CareLink',
  webDir: 'public',
  server: {
    url: 'https://care-link-dims-dev-three.vercel.app',
    cleartext: true,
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
