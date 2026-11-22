import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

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
      exclude: ["**/node_modules/**", "**/dist/**", "**/*.spec.ts"],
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
