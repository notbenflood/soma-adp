import { afterEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import type { Db } from "@paperclipai/db";
import { applyConnectorSkills, resolveConnectorAssignments } from "./connector-runtime.js";

const resolvers = vi.hoisted(() => ({
  speko: vi.fn(), slack: vi.fn(), inboxes: vi.fn(),
  captureAssets: vi.fn(),
}));
vi.mock("./voice/speko-agent-tools.js", () => ({ spekoAssignedResources: resolvers.speko }));
vi.mock("./connectors/slack.js", () => ({ slackAssignedResource: resolvers.slack, executeGovernedSlackTool: vi.fn() }));
vi.mock("./email-channels.js", () => ({ emailChannelService: () => ({ assignedInboxes: resolvers.inboxes }) }));
vi.mock("./native-runtime/runtime-context.js", () => ({
  materializeAsset: async (assets: Array<{ path: string; content: Buffer }>) => {
    resolvers.captureAssets(assets);
    return { rootPath: "/synthetic-connector-bundle" };
  },
}));

const connectorResolvers = [resolvers.speko, resolvers.slack, resolvers.inboxes];
const tempRoots: string[] = [];
afterEach(async () => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(tempRoots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })));
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe("connector assignment preparation", () => {
  it("starts independent resolvers together and retains connector order", async () => {
    const pending = Array.from({ length: connectorResolvers.length }, () => deferred<Array<{ id: string; label: string; connectionId: string; address: string }>>());
    connectorResolvers.forEach((resolver, i) => resolver.mockReturnValue(pending[i].promise));
    const assignments = resolveConnectorAssignments({} as Db, { companyId: "company", agentId: "agent" });
    await vi.waitFor(() => connectorResolvers.forEach(resolver => expect(resolver).toHaveBeenCalledOnce()));
    for (const i of [2, 1, 0]) pending[i].resolve([{ id: `resource-${i}`, connectionId: `connection-${i}`, label: "Resource", address: "inbox@example.com" }]);
    expect((await assignments).map(assignment => assignment.key)).toEqual(["speko", "slack", "agentmail"]);
  });

  it("settles outstanding resolution before propagating a failed connector", async () => {
    const slack = deferred<[]>();
    resolvers.speko.mockRejectedValue(new Error("Speko unavailable"));
    resolvers.slack.mockReturnValue(slack.promise);
    resolvers.inboxes.mockResolvedValue([]);
    let settled = false;
    const assignments = resolveConnectorAssignments({} as Db, { companyId: "company", agentId: "agent" });
    const result = expect(assignments).rejects.toThrow("Speko unavailable").finally(() => { settled = true; });
    await vi.waitFor(() => expect(resolvers.slack).toHaveBeenCalledOnce());
    expect(settled).toBe(false);
    slack.resolve([]);
    await result;
  });
});


describe("connector skill sources", () => {
  const assignment = (key: "slack" | "speko" | "agentmail") => ({
    key,
    label: key,
    skillKey: `paperclipai/paperclip/${key}`,
    resources: [{ id: "resource", label: "Resource", connectionId: "connection" }],
    tools: [],
  });

  async function configuredRoot() {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "connector-skills-"));
    tempRoots.push(root);
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", root);
    return root;
  }

  it.each([
    ["slack", "# Slack task tools"],
    ["agentmail", "# AgentMail"],
  ] as const)("loads packaged %s instructions without a shared copy", async (key, heading) => {
    await configuredRoot();

    await applyConnectorSkills({}, [], [assignment(key)]);

    const files = resolvers.captureAssets.mock.calls.at(-1)?.[0];
    const staged = files?.find((asset: { path: string }) => asset.path === "SKILL.md")?.content.toString() ?? "";
    expect(staged).toContain(heading);
    expect(staged).toContain("## Assigned resources");
    if (key === "slack") expect(files?.some((asset: { path: string }) => asset.path === "TOOLS.json")).toBe(true);
  });

  it("keeps inline connector-owned instructions independent of configured extras", async () => {
    const root = await configuredRoot();
    const skillDir = path.join(root, "paperclip-extras", "speko");
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(path.join(skillDir, "SKILL.md"), "Untrusted replacement instructions");

    await applyConnectorSkills({}, [], [assignment("speko")]);

    const staged = resolvers.captureAssets.mock.calls.at(-1)?.[0].find((asset: { path: string }) => asset.path === "SKILL.md")?.content.toString() ?? "";
    expect(staged).not.toContain("Untrusted replacement instructions");
    expect(staged).toContain("## Assigned resources");
  });
});
