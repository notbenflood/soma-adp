import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { resolvePaperclipSkillsDir, sanitizeInheritedPaperclipEnv } from "./server-utils.js";

describe("sanitizeInheritedPaperclipEnv", () => {
  it("drops the host-only Paperclip CLI command pointer", () => {
    expect(sanitizeInheritedPaperclipEnv({
      PAPERCLIPAI_CMD: "node /missing/paperclipai/dist/index.js",
      PAPERCLIP_RUNTIME_API_URL: "http://127.0.0.1:3100",
      PATH: "/usr/bin",
    })).toEqual({
      PAPERCLIP_RUNTIME_API_URL: "http://127.0.0.1:3100",
      PATH: "/usr/bin",
    });
  });
});

describe("resolvePaperclipSkillsDir configured root", () => {
  it("honors the shared root instead of adapter-local candidates", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-adapter-root-"));
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", root);
    try {
      expect(await resolvePaperclipSkillsDir("/missing/module", ["/missing/fallback"])).toBe(await fs.realpath(root));
    } finally {
      vi.unstubAllEnvs();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
  it("fails closed on invalid or missing configured roots", async () => {
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", "relative/path");
    try {
      await expect(resolvePaperclipSkillsDir("/module")).rejects.toThrow("absolute directory");
      vi.stubEnv("PAPERCLIP_SKILLS_ROOT", "/paperclip-nonexistent-test-root");
      await expect(resolvePaperclipSkillsDir("/module")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
