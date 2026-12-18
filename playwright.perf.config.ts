import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

/**
 * Performance runs of the edit view (perf/*.perf.ts): one at a time, so timings and process
 * memory aren't shared with another test, against the production build.
 */
export default defineConfig({
  testDir: "./perf",
  testMatch: /.*\.perf\.ts/,
  timeout: 15 * 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    ...base.use,
    actionTimeout: 120_000,
    viewport: { width: 1180, height: 820 },
  },
  // Profiling: unminified, so the profile names the functions.
  webServer: {
    ...(base.webServer as object),
    command: `./node_modules/.bin/vite build${process.env.PERF_PROFILE === "1" ? " --minify false" : ""} && ./node_modules/.bin/vite preview --host 127.0.0.1 --port 4487`,
    reuseExistingServer: false,
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // The installed Chrome (PERF_CHANNEL=chromium for Playwright's own, once installed).
        channel: process.env.PERF_CHANNEL ?? "chrome",
        viewport: { width: 1180, height: 820 },
        launchOptions: { args: ["--enable-precise-memory-info", "--js-flags=--expose-gc"] },
      },
    },
  ],
});
