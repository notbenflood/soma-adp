import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: ".",
  testMatch: "task-rename.spec.ts",
  workers: 1,
  timeout: 45_000,
  use: {
    headless: true,
    serviceWorkers: "block",
    launchOptions: process.env.PAPERCLIP_PLAYWRIGHT_EXECUTABLE
      ? { executablePath: process.env.PAPERCLIP_PLAYWRIGHT_EXECUTABLE }
      : undefined,
  },
  outputDir: "./test-results/task-rename",
  reporter: "list",
});
