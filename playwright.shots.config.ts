import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Store screenshots: `npm run shots`. One project per store size; each walks through the app with
 * the demo pattern and saves a PNG at each step to marketing/shots/out/<project>/.
 *
 * The screen size times the pixel density is the image size the store asks for. iPhone and iPad
 * shots use WebKit (Safari's engine, as in the iOS app): `npx playwright install webkit` once.
 * SHOTS_CHROMIUM=1 uses Chromium for those too.
 */
const DEVICES = [
  { name: "iphone-6.9", width: 440, height: 956, scale: 3, ios: true }, // 1320 × 2868
  { name: "ipad-13", width: 1032, height: 1376, scale: 2, ios: true }, // 2064 × 2752
  { name: "android-phone", width: 360, height: 640, scale: 3, ios: false }, // 1080 × 1920
  { name: "android-7in", width: 600, height: 960, scale: 2, ios: false }, // 1200 × 1920
  { name: "android-10in", width: 800, height: 1280, scale: 2, ios: false }, // 1600 × 2560
];

const chromiumOnly = process.env.SHOTS_CHROMIUM === "1";
const chromePath = process.env.CHROME_PATH;

export default defineConfig({
  testDir: "./marketing/shots",
  testMatch: /shots\.spec\.ts/,
  timeout: 240000,
  fullyParallel: true,
  workers: process.env.SHOTS_WORKERS ? Number(process.env.SHOTS_WORKERS) : 2,
  reporter: "list",
  use: {
    baseURL: base.use?.baseURL,
    actionTimeout: 20000,
  },
  webServer: base.webServer,
  projects: DEVICES.map((d) => ({
    name: d.name,
    use: {
      browserName: d.ios && !chromiumOnly ? "webkit" : "chromium",
      viewport: { width: d.width, height: d.height },
      deviceScaleFactor: d.scale,
      hasTouch: true,
      ...(chromePath && (!d.ios || chromiumOnly) ? { launchOptions: { executablePath: chromePath } } : {}),
    },
  })),
});
