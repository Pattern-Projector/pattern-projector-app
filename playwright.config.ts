import { defineConfig, devices } from "@playwright/test";

const isDocker = process.env.NODE_ENV === "docker" || !!process.env.CI;

export default defineConfig({
  testDir: "./src",
  testMatch: /.*\.spec\.ts/,
  timeout: 30000,
  fullyParallel: true,
  workers: process.env.CI ? 1 : "50%",
  reporter: "html",
  use: {
    baseURL: "http://127.0.0.1:4487",
    actionTimeout: 5000,
    trace: "on-first-retry",
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://127.0.0.1:4487",
          localStorage: [
            {
              name: "has-seen-auto-fullscreen-modal",
              value: "true",
            },
            // Skip the suggestion to use extended mode before calibrating.
            {
              name: "extend-prompt-off",
              value: "true",
            },
            // Skip the new-user button labels so snapshots stay stable.
            {
              name: "label-intro-done",
              value: "true",
            },
          ],
        },
      ],
    },
  },
  // This starts your Vite preview server (production build) before tests run
  webServer: {
    command: isDocker
      ? "npm run build && npm run preview -- --host 0.0.0.0 --port 4487"
      : "./node_modules/.bin/vite build && ./node_modules/.bin/vite preview --host 127.0.0.1 --port 4487",
    url: "http://127.0.0.1:4487",
    reuseExistingServer: !isDocker,
    stdout: "pipe",
    timeout: 120000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    // iOS lays some things out differently from Chromium: the rail is checked there too.
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
      testMatch: /rail\.spec\.ts/,
    },
  ],
  expect: {
    toHaveScreenshot: { animations: "allow" },
  },
});
