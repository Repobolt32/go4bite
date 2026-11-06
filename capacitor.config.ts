import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: process.env.CAPACITOR_APP_ID || 'com.resto.rider',
  appName: process.env.NEXT_PUBLIC_RESTO_NAME || 'Restaurant Rider',
  webDir: 'out',
  server: {
    url: process.env.CAPACITOR_SERVER_URL || 'http://localhost:3000/rider',
    cleartext: false,
  },
  plugins: {
    CapacitorHttp: {
      enabled: false,
    },
    SplashScreen: {
      launchAutoHide: false,
    },
  },
};

export default config;
