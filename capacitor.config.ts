import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ir.pasargad.messenger',
  appName: 'پاسارگاد',
  webDir: 'dist',
  backgroundColor: '#101d2b',
  android: {
    allowMixedContent: false,
  },
};

export default config;
