import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.transapp.erp',
  appName: 'TransApp ERP',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
  },
};

export default config;
