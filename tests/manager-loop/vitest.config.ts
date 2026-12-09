import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vitest/config";
import serverConfig from "../../server/vitest.config.js";

const root = resolve(import.meta.dirname, "../..");
const output = process.env.PASEO_CHAT_OUTPUT_DIR;
if (!output) throw new Error("Set PASEO_CHAT_OUTPUT_DIR to the isolated test output directory.");

const config = mergeConfig(serverConfig, defineConfig({
  root,
  cacheDir: resolve(output, "manager-loop-vite-cache"),
  resolve: {
    alias: [
      { find: /^express$/, replacement: resolve(root, "server/node_modules/express/index.js") },
      { find: /^drizzle-orm$/, replacement: resolve(root, "server/node_modules/drizzle-orm/index.js") },
    ],
  },
  test: {
    name: "manager-loop",
    hookTimeout: 90_000,
    testTimeout: 60_000,
    teardownTimeout: 30_000,
  },
}));

export default defineConfig({
  ...config,
  test: {
    ...config.test,
    include: ["tests/manager-loop/*.test.ts"],
    setupFiles: ["tests/manager-loop/setup.ts"],
  },
});
