import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { authUsers, companyMemberships, activityLog, agents, companies, createDb, heartbeatRuns, issues } from "@soma-adp/db";
import { startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { documentService } from "../documents.js";
import { issueService } from "../issues.js";
import { PaperclipRunnerToolAuthority } from "./paperclip-runner-tool-authority.js";

describe("runner inbox task creation", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    temporary = await startEmbeddedPostgresTestDatabase("runner-backlog-");
    db = createDb(temporary.connectionString);
  });
  afterAll(async () => { await temporary?.cleanup(); });

  async function fixture(conversation: boolean) {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID(), runId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Inbox", issuePrefix: `B${companyId.slice(0, 6)}` });
    await db.insert(agents).values({ id: agentId, companyId, name: "Planner", role: "ceo", status: "active", adapterType: "paperclip_runner" });
    await db.insert(issues).values({ id: issueId, companyId, title: "Coordinate", status: "in_progress", assigneeAgentId: agentId, conversationAgentId: conversation ? agentId : null, conversationUserId: conversation ? "operator" : null, conversationState: conversation ? "active" : null });
    await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running", runtimeMode: "native", nativeIssueId: issueId, invocationSource: "assignment", triggerDetail: "system", contextSnapshot: { issueId } });
    await db.update(issues).set({ executionRunId: runId }).where(eq(issues.id, issueId));
    const enqueueWakeup = vi.fn().mockResolvedValue(null);
    const binding = { companyId, agentId, issueId, runId, enqueueWakeup };
    return { companyId, agentId, issueId, runId, binding, enqueueWakeup, authority: new PaperclipRunnerToolAuthority(db, binding) };
  }

  it.each([true, false])("dispatches CEO work to a direct report with the correct parent (conversation=%s)", async conversation => {
    const f = await fixture(conversation);
    const reportId = randomUUID();
    await db.insert(agents).values({
      id: reportId,
      companyId: f.companyId,
      name: "Direct report",
      role: "worker",
      reportsTo: f.agentId,
      status: "active",
      adapterType: "paperclip_runner",
    });
    const result = await f.authority.execute({
      tool: "create_task",
      callId: "delegate",
      arguments: { idempotencyKey: "delegate", title: "Verify the report", assigneeActorId: reportId },
    });
    expect(result).toMatchObject({
      task: { parentId: conversation ? null : f.issueId, assigneeActorId: reportId },
    });
    expect(f.enqueueWakeup).toHaveBeenCalledTimes(1);
    expect(f.enqueueWakeup.mock.calls[0]?.[0]).toBe(reportId);
    const [source] = await db.select().from(issues).where(eq(issues.id, f.issueId));
    expect(source?.assigneeAgentId).toBe(f.agentId);
  });

  it("refuses nested agent delegation before creating or waking another task", async () => {
    const f = await fixture(false);
    const parent = await issueService(db).create(f.companyId, { title: "Owner task" });
    await db.update(issues).set({ parentId: parent.id }).where(eq(issues.id, f.issueId));

    await expect(f.authority.execute({
      tool: "create_task",
      callId: "delegate-again",
      arguments: { idempotencyKey: "delegate-again", title: "Grandchild" },
    })).rejects.toThrow("Child tasks must ask the parent owner to delegate");

    expect(await db.select().from(issues).where(eq(issues.parentId, f.issueId))).toEqual([]);
    expect(f.enqueueWakeup).not.toHaveBeenCalled();

    const manuallyCreated = await issueService(db).create(f.companyId, {
      title: "Human-created grandchild",
      parentId: f.issueId,
      createdByUserId: "operator",
    });
    expect(manuallyCreated.parentId).toBe(f.issueId);
  });

  it("never repeats a completed or uncertain workspace mutation and fences replay", async () => {
    const f = await fixture(false);
    const root = await mkdtemp(join(tmpdir(), "dot-workspace-receipt-"));
    await db.update(agents).set({ adapterConfig: { provider: "openai_dot", dotWorkspaceAccess: true } }).where(eq(agents.id, f.agentId));
    const authority = new PaperclipRunnerToolAuthority(db, { ...f.binding, workspaceRoot: root, workspaceBridge: true });
    try {
      const call = { tool: "workspace_write", callId: "write-once", arguments: { path: "report.txt", text: "first", expectedSha256: null } };
      const receipt = await authority.execute(call);
      await writeFile(join(root, "report.txt"), "later edit");
      expect(await authority.execute(call)).toEqual(receipt);
      expect(await readFile(join(root, "report.txt"), "utf8")).toBe("later edit");
      await expect(authority.execute({ ...call, arguments: { ...call.arguments, text: "changed" } })).rejects.toThrow("reused");

      const uncertain = { tool: "workspace_write", callId: "lost-after-reservation", arguments: { path: "uncertain.txt", text: "must not run", expectedSha256: null } };
      const key = createHash("sha256").update(uncertain.callId).digest("hex");
      const digest = createHash("sha256").update(JSON.stringify({ arguments: { expectedSha256: null, path: uncertain.arguments.path, text: uncertain.arguments.text }, tool: uncertain.tool })).digest("hex");
      const [run] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, f.runId));
      await db.update(heartbeatRuns).set({ resultJson: { ...run!.resultJson, bridgeToolReceipts: { ...((run!.resultJson as any)?.bridgeToolReceipts ?? {}), [key]: { digest, tool: uncertain.tool, state: "pending" } } } }).where(eq(heartbeatRuns.id, f.runId));
      expect(await authority.execute(uncertain)).toMatchObject({ outcome: "unknown" });
      await expect(readFile(join(root, "uncertain.txt"))).rejects.toMatchObject({ code: "ENOENT" });
      await db.update(agents).set({ adapterConfig: { provider: "openai_dot", dotWorkspaceAccess: false } }).where(eq(agents.id, f.agentId));
      await expect(authority.execute(call)).rejects.toThrow("disabled");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("creates human-owned tasks with membership and retry checks and rejects reassignment", async () => {
    const f = await fixture(false), userId = randomUUID();
    await db.insert(authUsers).values({ id: userId, name: "Owner", email: userId + "@test.example", createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companyMemberships).values({ companyId: f.companyId, principalType: "user", principalId: userId, membershipRole: "owner", status: "active" });
    const call = { tool: "create_task", callId: "hello-owner", arguments: { idempotencyKey: "hello-owner", title: "hello", assigneeUserId: userId } };
    const receipt = await f.authority.execute(call) as { task: { id: string } };
    expect(receipt).toMatchObject({ scheduledWakeIds: [], task: { assigneeActorId: null, assigneeUserId: userId } });
    expect(await f.authority.execute(call)).toEqual(receipt);
    expect(f.enqueueWakeup).not.toHaveBeenCalled();
    expect(await f.authority.execute({ tool: "list_people", callId: "people", arguments: {} })).toMatchObject([{ id: userId, name: "Owner", role: "owner" }]);
    await expect(f.authority.execute({ ...call, arguments: { ...call.arguments, idempotencyKey: "foreign", assigneeUserId: "foreign-person" } })).rejects.toThrow();
    await expect(f.authority.execute({ ...call, arguments: { ...call.arguments, assigneeActorId: f.agentId } })).rejects.toThrow("Choose one");
    const [human] = await db.select().from(issues).where(eq(issues.id, receipt.task.id));
    const reassign = { tool: "reassign_task", callId: "back-to-agent", arguments: { taskId: human!.id, assigneeActorId: f.agentId,
      expectedAssigneeActorId: null, expectedAssigneeUserId: userId, expectedStatusVersion: human!.statusVersion, reason: "Agent will help", idempotencyKey: "back-to-agent" } };
    await expect(f.authority.execute(reassign)).rejects.toMatchObject({ status: 409 });
    expect((await db.select().from(issues).where(eq(issues.id, human!.id)))[0]).toMatchObject({
      assigneeAgentId: null,
      assigneeUserId: userId,
      statusVersion: human!.statusVersion,
    });
    expect(f.enqueueWakeup).not.toHaveBeenCalled();
  });

  it.each([false, true])("rejects agent-created Inbox ideas without saving a plan or waking work (conversation=%s)", async conversation => {
    const f = await fixture(conversation);
    const call = { tool: "create_task", callId: "save-later", arguments: { idempotencyKey: "save-later", title: "Plan for later", status: "inbox", initialPlan: "Do this later" } };
    await expect(f.authority.execute(call)).rejects.toThrow("Agents cannot create Inbox ideas");
    expect(await db.select().from(issues).where(eq(issues.companyId, f.companyId))).toHaveLength(1);
    expect(await db.select().from(activityLog).where(and(eq(activityLog.companyId, f.companyId), eq(activityLog.action, "issue.created")))).toHaveLength(0);
    expect(f.enqueueWakeup).not.toHaveBeenCalled();
  });

  it.each(["up_next", "complete"])("creates Up Next work with a %s prerequisite and only wakes ready work", async status => {
    const f = await fixture(true);
    const blockerId = randomUUID();
    await db.insert(issues).values({ id: blockerId, companyId: f.companyId, title: "Prerequisite", status });
    const call = { tool: "create_task", callId: "held", arguments: { idempotencyKey: "held", title: "Held task", status: "up_next", initialPlan: "Verify the prerequisite first", blockedByTaskIds: [blockerId] } };
    const receipt = await f.authority.execute(call) as { task: { id: string } };
    expect(receipt).toMatchObject({ task: { status: status === "complete" ? "up_next" : "blocked" }, scheduledWakeIds: status === "complete" ? [expect.any(String)] : [] });
    expect(await issueService(db).getRelationSummaries(receipt.task.id)).toMatchObject({ blockedBy: [expect.objectContaining({ id: blockerId })] });
    expect(await documentService(db).getIssueDocumentByKey(receipt.task.id, "plan")).toMatchObject({ body: call.arguments.initialPlan });
    expect(f.enqueueWakeup).toHaveBeenCalledTimes(status === "complete" ? 1 : 0);
    expect(await f.authority.execute(call)).toEqual(receipt);
    // Delivery may be retried; the stable wake key makes the queue idempotent.
    expect(f.enqueueWakeup).toHaveBeenCalledTimes(status === "complete" ? 2 : 0);
    if (status === "complete") expect(f.enqueueWakeup.mock.calls[1]).toEqual(f.enqueueWakeup.mock.calls[0]);
  });

  it.each(["in_progress", "complete", "blocked", null])("rejects unsupported initial status %s before mutation", async status => {
    const f = await fixture(true);
    await expect(f.authority.execute({ tool: "create_task", callId: "invalid", arguments: { idempotencyKey: "invalid", title: "Invalid", status } })).rejects.toThrow();
    expect(await db.select().from(issues).where(eq(issues.companyId, f.companyId))).toHaveLength(1);
    expect(f.enqueueWakeup).not.toHaveBeenCalled();
  });
});
