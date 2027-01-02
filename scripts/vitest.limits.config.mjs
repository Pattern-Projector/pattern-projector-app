// The tests' config with limits that can be moved, for limit-check.mjs. See limits.mjs.
import { defineConfig, mergeConfig } from "vitest/config";
import base from "../vitest.config";
import { limitsPlugin } from "./limits.mjs";

export default mergeConfig(base, defineConfig({ plugins: [limitsPlugin()] }));
