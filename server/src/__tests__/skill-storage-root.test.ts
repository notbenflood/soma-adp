import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertConfiguredSkillPath, configuredSkillRoot, discoverConfiguredBundledSkillDirectories } from "../services/skill-storage-root.js";

describe("configured shared skill discovery", () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-skill-discovery-"));
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", root);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(root, { recursive: true, force: true });
  });
  async function skill(relative: string) {
    const directory = path.join(root, relative);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, "SKILL.md"), "---\nname: Test\n---\n# Test skill\n");
    return directory;
  }

  it("discovers the moved Paperclip package and child skills without optional onboarding/catalog entries", async () => {
    const parent = await skill("paperclip");
    const board = await skill("paperclip/paperclip-board");
    const createAgent = await skill("paperclip/paperclip-create-agent");
    await skill("unrelated-department");
    await fs.mkdir(path.join(root, "paperclip/references"));
    expect(await discoverConfiguredBundledSkillDirectories("company-a")).toEqual([parent, board, createAgent].sort());
    await expect(fs.stat(path.join(root, "first-task"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("includes an optional first-task only when present inside the package", async () => {
    await skill("paperclip");
    const onboarding = await skill("paperclip/first-task");
    expect(await discoverConfiguredBundledSkillDirectories("company-a")).toContain(onboarding);
  });

  it("does not fall back to bundled/local copies when the configured package is absent", async () => {
    expect(await discoverConfiguredBundledSkillDirectories("company-a")).toEqual([]);
  });

  it("retains legacy discovery only when no root was configured", async () => {
    delete process.env.PAPERCLIP_SKILLS_ROOT;
    expect(configuredSkillRoot()).toBeNull();
    expect(await discoverConfiguredBundledSkillDirectories("company-a")).toBeNull();
  });

  it("rejects invalid configuration rather than silently ignoring it", () => {
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", "relative/path");
    expect(configuredSkillRoot).toThrow("absolute directory");
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", " ");
    expect(configuredSkillRoot).toThrow("absolute directory");
  });

  it("refuses a symlinked package even when its target stays inside the root", async () => {
    await skill("elsewhere");
    await fs.symlink(path.join(root, "elsewhere"), path.join(root, "paperclip"));
    await expect(discoverConfiguredBundledSkillDirectories("company-a")).rejects.toThrow("symbolic links");
  });

  it("refuses a nested skill symlink escaping the configured root", async () => {
    await skill("paperclip");
    await fs.symlink(os.tmpdir(), path.join(root, "paperclip/outside"));
    await expect(discoverConfiguredBundledSkillDirectories("company-a")).rejects.toThrow("configured skill root");
  });

  it("refuses symlinked SKILL.md files", async () => {
    await fs.mkdir(path.join(root, "paperclip"));
    await fs.writeFile(path.join(root, "other.md"), "# Other");
    await fs.symlink(path.join(root, "other.md"), path.join(root, "paperclip/SKILL.md"));
    await expect(discoverConfiguredBundledSkillDirectories("company-a")).rejects.toThrow("regular SKILL.md");
  });

  it("preserves lexical, realpath and company-private boundaries", async () => {
    const otherCompany = await skill(".paperclip/company-b/private");
    await expect(assertConfiguredSkillPath(otherCompany, "company-a")).rejects.toThrow("configured skill root");
    const own = await skill(".paperclip/company-a/private");
    await expect(assertConfiguredSkillPath(own, "company-a")).resolves.toBeUndefined();
    await expect(assertConfiguredSkillPath(path.join(root, ".."), "company-a")).rejects.toThrow("configured skill root");
    await fs.symlink(otherCompany, path.join(root, "disguised"));
    await expect(assertConfiguredSkillPath(path.join(root, "disguised"), "company-a")).rejects.toThrow("configured skill root");
  });
});
