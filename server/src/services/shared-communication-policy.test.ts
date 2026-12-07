import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extractSharedCommunicationPolicy, loadSharedCommunicationPolicy } from "./shared-communication-policy.js";

vi.mock("node:fs/promises", () => ({ readFile: vi.fn() }));
const source = "# Shared policy\n## Communicating with the user\nUse plain language. Start with Done. Say who owns the next step.\n\nLeave a blank line between paragraphs.\n\n## Task lifecycle\nTask lifecycle policy.\n\n## Other policy\nDo not inject me.\n";
const entrypoint = (reference = "/canonical/skills/shared-guidance.md") =>
  `# Site policy\n## Communicating with the user\nRead \`${reference}\` for the single maintained communication and execution guidance. This root remains the canonical entrypoint.\n\n## Other policy\nDo not inject root policy.\n`;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
afterEach(() => vi.resetAllMocks());
describe("shared canonical communication policy", () => {
  it("reads all writing paragraphs with source identity and revision", () => {
    const policy = extractSharedCommunicationPolicy(source, "/canonical/AGENTS.md");
    expect(policy).toContain("Use plain language.");
    expect(policy).toContain("/canonical/AGENTS.md");
    expect(policy).toMatch(/revision sha256:[a-f0-9]{64}/);
    expect(policy).toContain("Leave a blank line between paragraphs.");
    expect(policy).not.toContain("Task lifecycle policy");
    expect(policy).not.toContain("Do not inject me");
  });
  it("accepts any Communicating-with heading and addresses the user neutrally", () => {
    const policy = extractSharedCommunicationPolicy(source.replace("with the user", "with Alex"), "/canonical/AGENTS.md");
    expect(policy).toContain("Use plain language.");
    expect(policy).toContain("Leave a blank line between paragraphs.");
    expect(policy).not.toContain("Alex");
  });
  it("defaults to no site policy and never reads a guessed host path", async () => {
    expect(await loadSharedCommunicationPolicy("")).toBe("");
    expect(readFile).not.toHaveBeenCalled();
  });
  it("rereads the canonical source for existing as well as new workers", async () => {
    vi.mocked(readFile).mockResolvedValueOnce(source).mockResolvedValueOnce(source.replace("Start with Done", "Start with Working"));
    expect(await loadSharedCommunicationPolicy("/canonical/AGENTS.md")).toContain("Start with Done");
    expect(await loadSharedCommunicationPolicy("/canonical/AGENTS.md")).toContain("Start with Working");
    expect(readFile).toHaveBeenCalledTimes(2);
  });
  it.each(["/canonical/skills/shared-guidance.md", "skills/shared-guidance.md"])("loads actual presentation through the canonical reference %s with both revisions", async reference => {
    const root = entrypoint(reference);
    vi.mocked(readFile).mockResolvedValueOnce(root).mockResolvedValueOnce(source);
    const policy = await loadSharedCommunicationPolicy("/canonical/AGENTS.md");
    expect(policy).toContain("Use plain language. Start with Done.");
    expect(policy).toContain(`Source: "/canonical/AGENTS.md"; revision sha256:${digest(root)}`);
    expect(policy).toContain(`Guidance: "/canonical/skills/shared-guidance.md"; revision sha256:${digest(source)}`);
    expect(policy).not.toContain("This root remains");
    expect(policy).not.toContain("Task lifecycle policy");
    expect(policy).not.toContain("Do not inject");
    expect(readFile).toHaveBeenNthCalledWith(1, "/canonical/AGENTS.md", "utf8");
    expect(readFile).toHaveBeenNthCalledWith(2, "/canonical/skills/shared-guidance.md", "utf8");
  });
  it("refreshes both entrypoint and guidance for each later execution", async () => {
    const first = entrypoint(), next = first.replace("This root remains", "The root remains");
    const revisedGuidance = source.replace("Start with Done", "Start with Working");
    vi.mocked(readFile).mockResolvedValueOnce(first).mockResolvedValueOnce(source)
      .mockResolvedValueOnce(next).mockResolvedValueOnce(revisedGuidance);
    expect(await loadSharedCommunicationPolicy("/canonical/AGENTS.md")).toContain("Start with Done");
    const policy = await loadSharedCommunicationPolicy("/canonical/AGENTS.md");
    expect(policy).toContain("Start with Working");
    expect(policy).toContain(digest(next));
    expect(policy).toContain(digest(revisedGuidance));
    expect(readFile).toHaveBeenCalledTimes(4);
  });
  it.each(["/elsewhere/shared-guidance.md", "private.md", "skills/../../private.md"])("refuses unrelated reference %s before reading it", async reference => {
    vi.mocked(readFile).mockResolvedValueOnce(entrypoint(reference));
    await expect(loadSharedCommunicationPolicy("/canonical/AGENTS.md")).rejects.toThrow("shared_communication_policy_reference_invalid");
    expect(readFile).toHaveBeenCalledTimes(1);
  });
  it("reports an unreadable guidance document without exposing its read error", async () => {
    vi.mocked(readFile).mockResolvedValueOnce(entrypoint()).mockRejectedValueOnce(new Error("private provider detail"));
    const failure = loadSharedCommunicationPolicy("/canonical/AGENTS.md");
    await expect(failure).rejects.toThrow("shared_communication_policy_reference_unreadable");
    await expect(failure).rejects.not.toThrow("private provider detail");
  });
  it("refuses a second reference and does not recursively load policies", async () => {
    vi.mocked(readFile).mockResolvedValueOnce(entrypoint()).mockResolvedValueOnce(entrypoint());
    await expect(loadSharedCommunicationPolicy("/canonical/AGENTS.md")).rejects.toThrow("shared_communication_policy_reference_nested");
    expect(readFile).toHaveBeenCalledTimes(2);
  });
  it("reports configured unreadable and malformed sources distinctly", async () => {
    vi.mocked(readFile).mockRejectedValueOnce(new Error("private provider detail"));
    await expect(loadSharedCommunicationPolicy("/canonical/AGENTS.md")).rejects.toThrow("shared_communication_policy_unreadable");
    expect(() => extractSharedCommunicationPolicy("# Wrong file", "/canonical/AGENTS.md")).toThrow("shared_communication_policy_section_missing");
  });
});
