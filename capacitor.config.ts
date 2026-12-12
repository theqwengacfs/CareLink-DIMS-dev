import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.lomamofoundation.org',
  appName: 'CareLink',
  webDir: 'public',
  server: {
    androidScheme: 'https',
    allowNavigation: [
      'care-link-dims-dev-three.vercel.app',
      '*.vercel.app',
      'localhost',
      '127.0.0.1'
    ]
  }
};

export default config;
