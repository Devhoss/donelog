import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.donelog.app',
  appName: 'DoneLog',
  webDir: 'dist',
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_donelog',
      iconColor: '#0A84FF'
    }
  }
};

export default config;
