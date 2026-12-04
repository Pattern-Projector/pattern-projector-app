import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.patternprojector.app',
  appName: 'Pattern Projector',
  webDir: 'dist',
  ios: {
    // Lets Safari's Develop menu on a Mac inspect the app, even in a TestFlight build. For
    // finding why PDFs don't open on an iPad that Xcode can't run on. Turn off before an App
    // Store release.
    webContentsDebuggingEnabled: true,
  },
};

export default config;
