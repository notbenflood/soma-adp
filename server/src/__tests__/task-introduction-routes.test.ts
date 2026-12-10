import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { activityLog, heartbeatRuns, issues } from "@paperclipai/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLocalAgentJwt } from "../agent-auth-jwt.js";
import { startRunnerApiTestServer } from "./helpers/runner-api-server.js";

describe("task introduction", () => {
  let server: Awaited<ReturnType<typeof startRunnerApiTestServer>>;

  beforeAll(async () => {
    vi.stubEnv("PAPERCLIP_AGENT_JWT_SECRET", randomUUID());
    server = await startRunnerApiTestServer();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    vi.unstubAllEnvs();
  });

  type Fixture = Awaited<ReturnType<typeof server.fixture>>;

  async function mcp(fixture: Fixture, method: string, params?: unknown, runId = fixture.runId) {
    const token = createLocalAgentJwt(fixture.agentId, fixture.companyId, "codex_local", runId, fixture.responsibleUserId)!;
    const response = await fetch(`${server.apiUrl}/api/mcp/project-tools`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return { status: response.status, body: await response.json() };
  }

  const share = (fixture: Fixture, args: unknown, runId?: string) =>
    mcp(fixture, "tools/call", { name: "set_task_introduction", arguments: args }, runId);

  it("lists the four optional arguments and keeps the first submission through retries and a new run", async () => {
    const fixture = await server.fixture();
    const listed = await mcp(fixture, "tools/list");
    const tool = listed.body.result.tools.find(({ name }: { name: string }) => name === "set_task_introduction");
    expect(Object.keys(tool.inputSchema.properties)).toEqual(["name", "pronouns", "emoji", "emojiReason"]);
    const intro = { name: "Fern", pronouns: "they/them", emoji: "🧑🏽‍🚀", emojiReason: "I like the view." };
    const [first, retry] = await Promise.all([share(fixture, intro), share(fixture, intro)]);
    const receipt = { saved: true, introduction: intro };
    expect(first.body.result.structuredContent).toEqual(receipt);
    expect(retry.body.result.structuredContent).toEqual(receipt);

    const nextRunId = randomUUID();
    await server.db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, fixture.runId));
    await server.db.insert(heartbeatRuns).values({
      id: nextRunId, companyId: fixture.companyId, agentId: fixture.agentId,
      status: "running", nativeIssueId: fixture.issueId, contextSnapshot: { issueId: fixture.issueId },
    });
    await server.db.update(issues).set({ executionRunId: nextRunId }).where(eq(issues.id, fixture.issueId));
    expect((await share(fixture, { name: "New name" }, nextRunId)).body.result.structuredContent).toEqual(receipt);

    const token = createLocalAgentJwt(fixture.agentId, fixture.companyId, "codex_local", nextRunId, fixture.responsibleUserId)!;
    const read = await fetch(`${server.apiUrl}/api/issues/${fixture.issueId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ taskIntroduction: intro, title: "Verify runner API tools" });
    const audit = await server.db.select().from(activityLog).where(and(
      eq(activityLog.entityId, fixture.issueId),
      eq(activityLog.action, "issue.introduction_saved"),
    ));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorId: fixture.agentId, runId: fixture.runId });
  });

  it("accepts a partial introduction and rejects malformed or out-of-scope writes", async () => {
    const fixture = await server.fixture();
    for (const input of [{}, { emoji: "🪁🚀" }, { emoji: "a" }, { issueId: randomUUID(), name: "Fern" }]) {
      expect((await share(fixture, input)).body.result.isError).toBe(true);
    }
    const [before] = await server.db.select().from(issues).where(eq(issues.id, fixture.issueId));
    expect(before.taskIntroduction).toBeNull();

    const otherTask = await server.fixture({ connectionScenario: "stale_owner" });
    expect((await share(otherTask, { emoji: "🪁" })).body.result.isError).toBe(true);
    expect((await share(fixture, { emoji: "🪁" }, otherTask.runId)).status).toBe(403);
    expect((await share(fixture, { emoji: "🪁" })).body.result.structuredContent).toEqual({
      saved: true, introduction: { emoji: "🪁" },
    });
  });
});
