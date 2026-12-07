import { afterEach, describe, expect, it, vi } from "vitest";
import { localPlaywrightAdapterToken, playwrightToolRoot } from "./playwright-browser-runtime.js";

describe("shared Playwright service location", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("is unavailable until PAPERCLIP_PLAYWRIGHT_TOOL_ROOT is set", async () => {
    vi.stubEnv("PAPERCLIP_PLAYWRIGHT_TOOL_ROOT", "");
    expect(playwrightToolRoot()).toBeNull();
    await expect(localPlaywrightAdapterToken()).rejects.toMatchObject({ status: 503, message: "Shared Playwright service is not configured" });
  });

  it("reads the configured tool root", () => {
    expect(playwrightToolRoot({ PAPERCLIP_PLAYWRIGHT_TOOL_ROOT: " /opt/example/playwright " })).toBe("/opt/example/playwright");
  });
});
