import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSharedCommunicationPolicy } from "./shared-communication-policy.js";

afterEach(() => vi.unstubAllEnvs());

describe("bundled communication policy", () => {
  it("loads the shipped reply policy with no instance configuration", async () => {
    vi.stubEnv("PAPERCLIP_SHARED_COMMUNICATION_POLICY_PATH", undefined);
    const expected = await readFile(new URL("../../../skills/soma-adp/soma-personality.md", import.meta.url), "utf8");
    const policy = await loadSharedCommunicationPolicy();
    expect(policy).toBe(expected.trim());
    expect(policy).toContain("call the app **Soma** in replies, even if earlier turns or instructions use an older name.");
    expect(policy).toContain("leave the current task's title, ID, and link in the app header");
    expect(policy).toContain("Link a deliverable, decision, or separate task when the recipient needs to open it or asks for the link.");
    expect(policy).toContain("Managers and the CEO speak for the work they own");
    expect(policy).toContain("Keep Worker assignments, corrections, and review evidence in the task record");
    expect(policy).toContain("[Status] Chef —");
    expect(policy).toContain("compact Markdown table");
    expect(policy).toContain("Caveman Normal by default");
    expect(policy).toContain("concise, complete sentences");
  });

  it("uses the bundled policy when an old installer still sets an external path", async () => {
    const bundled = await loadSharedCommunicationPolicy();
    vi.stubEnv("PAPERCLIP_SHARED_COMMUNICATION_POLICY_PATH", "/missing-legacy-policy/AGENTS.md");
    expect(await loadSharedCommunicationPolicy()).toBe(bundled);
  });
});
