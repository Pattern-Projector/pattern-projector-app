import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

// Node 25 and later have their own localStorage, which hides jsdom's. This turns it off where Node knows the flag.
const webStorageFlag = "--no-experimental-webstorage";
const execArgv = process.allowedNodeEnvironmentFlags.has(webStorageFlag) ? [webStorageFlag] : [];

export default mergeConfig(
  viteConfig,
  defineConfig({
    // svg2pdf.js's node build (UMD) looks for jsPDF on the global and fails to load; its ES build is what the app uses.
    resolve: { alias: { "svg2pdf.js": "svg2pdf.js/dist/svg2pdf.es.js" } },
    test: {
      // 'jsdom' mimics a browser environment so you can test DOM elements
      environment: "jsdom",
      globals: true,
      setupFiles: ["./tests/setup.ts"],
      // The tests that try hundreds of random shapes take seconds alone, and several times that when
      // the whole suite is running: longer than the 5 seconds a test gets by default.
      testTimeout: 30_000,
      poolOptions: { forks: { execArgv } },
      // .claude holds git worktrees: other branches' tests, whose "@" imports would load this checkout's code.
      exclude: ["**/node_modules/**", "**/dist/**", "**/*.spec.ts", ".claude/**"],
      coverage: {
        provider: "v8",
        reporter: ["text", "html"],
        include: ["src/**/*.ts"],
        exclude: [
          "src/**/*.spec.ts",
          "src/**/*.test.ts",
          "src/env.d.ts",
          "src/worker/pdf-worker.ts",
        ],
      },
    },
  }),
);
