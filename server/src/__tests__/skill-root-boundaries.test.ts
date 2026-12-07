import { afterEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@paperclipai/db";
import { companySkillService } from "../services/company-skills.js";
import { skillSourceService, type SkillSourceContext } from "../services/skill-sources.js";
import { applyConnectorSkills } from "../services/connector-runtime.js";

afterEach(() => vi.unstubAllEnvs());

describe("configured single-root policy entry points", () => {
  it("rejects remote discovery/import/refresh before database, authorization or provider access", async () => {
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", "/configured/shared/skills");
    const db = new Proxy({}, { get() { throw new Error("Unexpected database access"); } }) as Db;
    const source = skillSourceService(db);
    const read = vi.fn();
    const authorize = vi.fn();
    const context = { read, authorize, audit: vi.fn(), actor: { type: "user", userId: "board" } } as SkillSourceContext;
    const repositoryUrl = "https://github.com/example/skills";
    for (const operation of [
      () => source.discover({ repositoryUrl }, context),
      () => source.preview({ repositoryUrl, path: "SKILL.md" }, context),
      () => source.create("company", { repositoryUrl, selectedPaths: [] }, context),
      () => source.refresh("company", "source", context),
      () => source.importFromUrl("company", repositoryUrl, context),
    ]) {
      await expect(operation()).rejects.toThrow("only PAPERCLIP_SKILLS_ROOT");
    }
    const skills = companySkillService(db);
    await expect(skills.importFromSource("company", repositoryUrl)).rejects.toThrow("only PAPERCLIP_SKILLS_ROOT");
    await expect(skills.browseProjectWorkspace("company", { projectId: "project", workspaceId: "workspace" })).rejects.toThrow("only PAPERCLIP_SKILLS_ROOT");
    await expect(skills.scanProjectWorkspaces("company")).rejects.toThrow("only PAPERCLIP_SKILLS_ROOT");
    await expect(skills.installFromCatalog("company", { catalogSkillId: "catalog" })).rejects.toThrow("only PAPERCLIP_SKILLS_ROOT");
    expect(read).not.toHaveBeenCalled();
    expect(authorize).not.toHaveBeenCalled();
  });

  it("does not silently supply an application-local connector skill when the shared entry is missing", async () => {
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", "/configured/shared/skills");
    await expect(applyConnectorSkills({}, [], [{
      key: "slack", label: "Slack", skillKey: "paperclipai/paperclip/slack", resources: [], tools: [],
    }])).rejects.toMatchObject({ code: "ENOENT" });
  });
});
