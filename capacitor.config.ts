import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.resuphi.vibravision',
  appName: 'VibraVision',
  webDir: 'dist',
  android: {
    backgroundColor: '#F6F6F3',
    allowMixedContent: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#F6F6F3',
    },
  },
};

export default config;
