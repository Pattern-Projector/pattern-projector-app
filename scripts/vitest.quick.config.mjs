// The tests' config, for `npm run corpus-check -- --quick`.
import { defineConfig, mergeConfig } from "vitest/config";
import base from "../vitest.config";

export default mergeConfig(base, defineConfig({ test: { setupFiles: ["./scripts/quick-setup.mjs"] } }));
