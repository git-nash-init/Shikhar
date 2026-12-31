import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.gitnashinit.shikhar',
  appName: 'Shikhar',
  webDir: 'dist',
  backgroundColor: '#0b1016',
  android: {
    allowMixedContent: false,
  },
  plugins: {
    // Built into Capacitor 9: hide both system bars and let the game draw under
    // any cut-out, passing the safe-area sizes to CSS.
    SystemBars: {
      hidden: true,
      style: 'DARK',
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
