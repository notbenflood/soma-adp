import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  activityLog, agents, agentWakeupRequests, authUsers, companyMemberships, companies,
  createDb, heartbeatRuns, issues, issueComments,
} from "@paperclipai/db";
import { startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { issueService } from "../issues.js";
import { PaperclipRunnerToolAuthority } from "./paperclip-runner-tool-authority.js";

const retiredTool = { status: 409, message: "task_owner_permanent: delegate with create_task" };

describe("permanent runner task ownership", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    temporary = await startEmbeddedPostgresTestDatabase("runner-task-owner-");
    db = createDb(temporary.connectionString);
  });
  afterAll(async () => {
    await db?.$client.end();
    await temporary?.cleanup();
  });

  async function fixture(targetStatus = "in_progress") {
    const companyId = randomUUID(), agentId = randomUUID(), nextId = randomUUID();
    const issueId = randomUUID(), targetId = randomUUID(), runId = randomUUID(), targetRunId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Task ownership", issuePrefix: `R${companyId.slice(0, 6)}` });
    await db.insert(agents).values([
      { id: agentId, companyId, name: "Manager", role: "ceo", status: "active", adapterType: "paperclip_runner" },
      { id: nextId, companyId, name: "Engineer", role: "engineer", status: "active", adapterType: "paperclip_runner" },
    ]);
    await db.insert(issues).values([
      { id: issueId, companyId, title: "Coordinate", status: "in_progress", assigneeAgentId: agentId },
      { id: targetId, companyId, title: "Existing work", status: targetStatus, assigneeAgentId: agentId, description: "Keep the existing plan and context" },
    ]);
    await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running", runtimeMode: "native", nativeIssueId: issueId,
      invocationSource: "assignment", triggerDetail: "system", contextSnapshot: { issueId } });
    await db.update(issues).set({ executionRunId: runId, checkoutRunId: runId }).where(eq(issues.id, issueId));
    if (targetStatus === "in_progress") {
      await db.insert(heartbeatRuns).values({ id: targetRunId, companyId, agentId, status: "running", runtimeMode: "native", nativeIssueId: targetId,
        invocationSource: "assignment", triggerDetail: "system", contextSnapshot: { issueId: targetId } });
      await db.update(issues).set({ executionRunId: targetRunId, checkoutRunId: targetRunId }).where(eq(issues.id, targetId));
    }
    const enqueueWakeup = vi.fn().mockResolvedValue({ id: randomUUID() });
    const stopTaskForReassignment = vi.fn(async () => {
      await db.update(heartbeatRuns).set({ status: "cancelled", errorCode: "issue_reassigned" }).where(eq(heartbeatRuns.id, targetRunId));
    });
    const binding = { companyId, agentId, issueId, runId, enqueueWakeup, stopTaskForReassignment };
    const authority = new PaperclipRunnerToolAuthority(db, binding);
    const call = { tool: "reassign_task", callId: "handoff", arguments: {
      taskId: targetId, assigneeActorId: nextId, expectedAssigneeActorId: agentId, expectedStatusVersion: 0,
      reason: "Engineer owns implementation", idempotencyKey: "handoff",
    } };
    const state = async () => ({
      issues: await db.select().from(issues).where(eq(issues.companyId, companyId)).orderBy(issues.id),
      runs: await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.companyId, companyId)).orderBy(heartbeatRuns.id),
      wakes: await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId)).orderBy(agentWakeupRequests.id),
      comments: await db.select().from(issueComments).where(eq(issueComments.companyId, companyId)).orderBy(issueComments.id),
      activity: await db.select().from(activityLog).where(eq(activityLog.companyId, companyId)).orderBy(activityLog.id),
    });
    return { companyId, agentId, nextId, issueId, targetId, runId, targetRunId, authority, binding, call, state };
  }

  it.each(["in_progress", "todo", "blocked", "backlog"])("rejects transfers of %s tasks without stopping work or writing a receipt", async status => {
    const f = await fixture(status);
    const before = await f.state();
    if (status === "in_progress") expect(before.runs.find(run => run.id === f.targetRunId)?.status).toBe("running");
    const names = f.authority.definitions().map(tool => tool.name);
    expect(names).toContain("create_task");
    expect(names).not.toContain("reassign_task");
    await expect(f.authority.execute(f.call)).rejects.toMatchObject(retiredTool);
    await expect(f.authority.execute({ ...f.call, callId: "retry" })).rejects.toMatchObject(retiredTool);
    expect(await f.state()).toEqual(before);
    expect(f.binding.stopTaskForReassignment).not.toHaveBeenCalled();
    expect(f.binding.enqueueWakeup).not.toHaveBeenCalled();
  });

  it("rejects malformed and historical receipt replays before reading the database", async () => {
    const f = await fixture();
    const receipt = { commandId: "legacy", disposition: "applied", stateRevision: 1, entityRefs: [f.targetId], scheduledWakeIds: [] };
    await db.insert(activityLog).values({ companyId: f.companyId, actorType: "agent", actorId: f.agentId,
      action: "issue.reassigned", entityType: "issue", entityId: f.targetId,
      details: { idempotencyKey: f.call.arguments.idempotencyKey, receipt } });
    const before = await f.state();
    const select = vi.spyOn(db, "select");
    const transaction = vi.spyOn(db, "transaction");
    try {
      await expect(f.authority.execute(f.call)).rejects.toMatchObject(retiredTool);
      await expect(f.authority.execute({ ...f.call, arguments: null })).rejects.toMatchObject(retiredTool);
      expect(select).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    } finally {
      select.mockRestore();
      transaction.mockRestore();
    }
    expect(await f.state()).toEqual(before);
    expect(f.binding.stopTaskForReassignment).not.toHaveBeenCalled();
    expect(f.binding.enqueueWakeup).not.toHaveBeenCalled();
  });

  it.each(["agent", "human"])("delegates an idempotent child task to a new %s owner without transferring the parent", async owner => {
    const f = await fixture();
    const person = randomUUID();
    if (owner === "human") {
      await db.insert(authUsers).values({ id: person, name: "Reviewer", email: `${person}@example.test`, createdAt: new Date(), updatedAt: new Date() });
      await db.insert(companyMemberships).values({ companyId: f.companyId, principalType: "user", principalId: person, status: "active", membershipRole: "operator" });
    }
    const assignment = owner === "human" ? { assigneeUserId: person } : { assigneeActorId: f.nextId };
    const expectedOwner = owner === "human" ? { assigneeUserId: person, assigneeAgentId: null } : { assigneeAgentId: f.nextId, assigneeUserId: null };
    const before = await f.state();
    const call = { tool: "create_task", callId: "child", arguments: { title: "Review result", idempotencyKey: "child", ...assignment } };
    const created = await f.authority.execute(call) as { task: { id: string } };
    await expect(f.authority.execute({ ...call, callId: "child-retry" })).resolves.toEqual(created);
    const after = await f.state();
    expect(after.issues.filter(issue => issue.parentId === f.issueId)).toEqual([
      expect.objectContaining({ id: created.task.id, ...expectedOwner }),
    ]);
    const parentBefore = before.issues.find(issue => issue.id === f.issueId)!;
    const parentAfter = after.issues.find(issue => issue.id === f.issueId)!;
    expect(parentAfter).toEqual({ ...parentBefore, childCounter: 1, identifier: expect.any(String), issueNumber: 1 });
    expect(after.issues.find(issue => issue.id === f.targetId)).toEqual(before.issues.find(issue => issue.id === f.targetId));
    expect(after.runs.find(run => run.id === f.targetRunId)).toEqual(before.runs.find(run => run.id === f.targetRunId));
    expect(after.activity.filter(entry => entry.entityId === created.task.id && entry.action === "issue.created")).toEqual([
      expect.objectContaining({ actorType: "agent", actorId: f.agentId, details: expect.objectContaining(expectedOwner) }),
    ]);
    expect(f.binding.stopTaskForReassignment).not.toHaveBeenCalled();
  });

  it("allows first assignment and enforces the permanent owner in both the issue service and database", async () => {
    const f = await fixture();
    const [unowned] = await db.insert(issues).values({ companyId: f.companyId, title: "Unowned task" }).returning();
    await expect(issueService(db).update(unowned.id, { assigneeAgentId: f.nextId })).resolves.toMatchObject({ assigneeAgentId: f.nextId });
    await expect(issueService(db).update(unowned.id, { assigneeAgentId: f.agentId })).rejects.toMatchObject({
      status: 409, message: expect.stringContaining("Task ownership is permanent"),
    });
    await expect(db.update(issues).set({ assigneeAgentId: null }).where(eq(issues.id, unowned.id))).rejects.toMatchObject({
      cause: { code: "23514", constraint_name: "issues_owner_permanent" },
    });
    const [task] = await db.select().from(issues).where(eq(issues.id, unowned.id));
    expect(task).toMatchObject({ assigneeAgentId: f.nextId, assigneeUserId: null });
  });
});
