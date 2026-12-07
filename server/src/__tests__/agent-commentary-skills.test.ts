import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureCodexSkillsInjected, listCodexSkills } from "@paperclipai/adapter-codex-local/server";
import { listClaudeSkills } from "@paperclipai/adapter-claude-local/server";
import { resolveLegacyPaperclipDesiredSkillNames } from "@paperclipai/adapter-utils/server-utils";
import { prepareClaudePromptBundle } from "../../../packages/adapters/claude-local/src/server/prompt-cache.js";
import { stageCodexHomeForSync } from "../../../packages/adapters/codex-local/src/server/codex-home.js";

const coreKey = "paperclipai/paperclip/paperclip";
const optionalKeys = ["paperclipai/paperclip/complain", "paperclipai/paperclip/suggestion-box"];

describe("optional feedback skills are not defaults", () => {
  const cleanup: string[] = [];
  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(cleanup.splice(0).map(root => rm(root, { recursive: true, force: true })));
  });

  it.each([undefined, []])("defaults Codex and Claude to the operational skill only (%s)", async (desiredSkills) => {
    const config = desiredSkills ? { paperclipSkillSync: { desiredSkills } } : {};
    for (const [adapterType, list] of [["codex_local", listCodexSkills], ["claude_local", listClaudeSkills]] as const) {
      const snapshot = await list({ agentId: "agent", companyId: "company", adapterType, config });
      expect(snapshot.desiredSkills).toEqual([coreKey]);
      expect(snapshot.desiredSkills).not.toEqual(expect.arrayContaining(optionalKeys));
    }
  });

  it("retains explicit optional names and mounts only available selected skills", async () => {
    const entries = [
      { key: coreKey, runtimeName: "paperclip", source: fileURLToPath(new URL("../../../skills/paperclip", import.meta.url)) },
    ];
    expect(resolveLegacyPaperclipDesiredSkillNames(
      { paperclipSkillSync: { desiredSkills: optionalKeys } }, entries,
    )).toEqual([coreKey, ...optionalKeys]);

    const root = await mkdtemp(join(tmpdir(), "paperclip-selected-skills-"));
    cleanup.push(root);
    vi.stubEnv("PAPERCLIP_HOME", root);
    const desired = resolveLegacyPaperclipDesiredSkillNames(
      { paperclipSkillSync: { desiredSkills: [] } }, entries,
    );
    const codexHome = join(root, "codex");
    await ensureCodexSkillsInjected(async () => {}, { skillsHome: join(codexHome, "skills"), skillsEntries: entries, desiredSkillNames: desired });
    const claude = await prepareClaudePromptBundle({ companyId: "company", skills: entries, instructionsContents: null, onLog: async () => {} });
    const staged = await stageCodexHomeForSync(codexHome, { runId: "selected-skills-test" });
    cleanup.push(staged);
    for (const skills of [join(codexHome, "skills"), join(claude.addDir, ".claude", "skills"), join(staged, "skills")]) {
      expect(await readFile(join(skills, "paperclip", "SKILL.md"), "utf8")).toContain("# Paperclip Skill");
      const installed = await readdir(skills);
      expect(installed).not.toContain("complain");
      expect(installed).not.toContain("suggestion-box");
    }
  });
});
