import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.resuphi.vibravision',
  appName: 'VibraVision',
  webDir: 'dist',
  android: {
    backgroundColor: '#101311',
    allowMixedContent: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#101311',
    },
  },
};

export default config;
