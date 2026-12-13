import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentWakeupRequests, agents, chatConversations, chatEndpoints, chatMessageLinks, closeRegisteredClients, companies, createDb, heartbeatRuns, issueComments, issues, routineRuns, routines, runIdentityContexts, toolApplications, toolConnections } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { boundRunIssueId, boundRunIssueIdSql } from "../run-task-binding.js";
import { chatRunSourceMessageId } from "./run-origin.js";

const externalTestDatabaseUrl = process.env.PAPERCLIP_TEST_DATABASE_URL?.trim();
const support = externalTestDatabaseUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("channel task provenance", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | undefined;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    if (externalTestDatabaseUrl) {
      db = createDb(externalTestDatabaseUrl);
    } else {
      database = await startEmbeddedPostgresTestDatabase("paperclip-channel-origin-");
      db = createDb(database.connectionString);
    }
  }, 30_000);
  afterAll(async () => {
    if (externalTestDatabaseUrl) await closeRegisteredClients(externalTestDatabaseUrl);
    await database?.cleanup();
  }, 60_000);

  async function fixture() {
    const [company] = await db.insert(companies).values({ name: "Channel continuation", issuePrefix: randomUUID().slice(0, 8) }).returning();
    const [agent] = await db.insert(agents).values({ companyId: company.id, name: "Channel agent", role: "worker", adapterType: "codex_local" }).returning();
    const [issue] = await db.insert(issues).values({ companyId: company.id, title: "Channel task", assigneeAgentId: agent.id }).returning();
    const [source, continued] = await db.insert(heartbeatRuns).values([
      { companyId: company.id, agentId: agent.id, status: "succeeded", contextSnapshot: { issueId: issue.id }, responsibleUserId: "requester" },
      { companyId: company.id, agentId: agent.id, status: "running", nativeIssueId: issue.id, contextSnapshot: {}, responsibleUserId: "requester" },
    ]).returning();
    const messageId = randomUUID();
    const [origin] = await db.insert(runIdentityContexts).values({ companyId: company.id, runId: source.id, revision: 1, responsibleUserId: "requester", messageId, cause: "instruction", correlationId: "message" }).returning();
    const [context] = await db.insert(runIdentityContexts).values({ companyId: company.id, runId: continued.id, revision: 1, responsibleUserId: "requester", parentContextId: origin.id, cause: "monitor", correlationId: "dispatch" }).returning();
    const [run] = await db.update(heartbeatRuns).set({ activeIdentityContextId: context.id }).where(eq(heartbeatRuns.id, continued.id)).returning();
    return { company, agent, issue, source, run, origin, context, messageId };
  }

  it("recovers the accepted message across repeated native and legacy task continuations", async () => {
    const f = await fixture();
    expect(await chatRunSourceMessageId(db, f.run)).toBe(f.messageId);
    const [next] = await db.insert(heartbeatRuns).values({ companyId: f.company.id, agentId: f.agent.id, status: "running", issueId: f.issue.id, responsibleUserId: "requester" }).returning();
    const [context] = await db.insert(runIdentityContexts).values({ companyId: f.company.id, runId: next.id, revision: 1, responsibleUserId: "requester", parentContextId: f.context.id, cause: "retry", correlationId: "dispatch" }).returning();
    const [run] = await db.update(heartbeatRuns).set({ activeIdentityContextId: context.id }).where(eq(heartbeatRuns.id, next.id)).returning();
    expect(await chatRunSourceMessageId(db, run)).toBe(f.messageId);
  });

  it("keeps valid channel authority after more than 100 continuations", async () => {
    const f = await fixture();
    const runs = Array.from({ length: 120 }, () => ({ id: randomUUID(), companyId: f.company.id, agentId: f.agent.id, status: "succeeded", nativeIssueId: f.issue.id, responsibleUserId: "requester" }));
    await db.insert(heartbeatRuns).values(runs);
    const ids = runs.map(() => randomUUID());
    await db.insert(runIdentityContexts).values(runs.map((run, index) => ({ id: ids[index], companyId: f.company.id, runId: run.id, revision: 1, responsibleUserId: "requester", parentContextId: index ? ids[index - 1] : f.context.id, cause: "monitor", correlationId: "dispatch" })));
    const [run] = await db.update(heartbeatRuns).set({ activeIdentityContextId: ids.at(-1)! }).where(eq(heartbeatRuns.id, runs.at(-1)!.id)).returning();
    expect(await chatRunSourceMessageId(db, run)).toBe(f.messageId);
  });

  it("stops at a new accepted message instead of borrowing an earlier person's origin", async () => {
    const f = await fixture();
    const messageId = randomUUID();
    await db.update(runIdentityContexts).set({ messageId, responsibleUserId: "new-requester" }).where(eq(runIdentityContexts.id, f.context.id));
    const [run] = await db.update(heartbeatRuns).set({ responsibleUserId: "new-requester", contextSnapshot: { wakeCommentId: f.messageId } }).where(eq(heartbeatRuns.id, f.run.id)).returning();
    expect(await chatRunSourceMessageId(db, run, { allowLegacyWakeComment: true })).toBe(messageId);
  });

  it("recovers a legacy wake only through a verified same-requester parent run", async () => {
    const f = await fixture();
    await db.update(runIdentityContexts).set({ messageId: null }).where(eq(runIdentityContexts.id, f.origin.id));
    await db.update(heartbeatRuns).set({ contextSnapshot: { issueId: f.issue.id, wakeCommentId: f.messageId } }).where(eq(heartbeatRuns.id, f.source.id));
    expect(await chatRunSourceMessageId(db, f.run)).toBeNull();
    expect(await chatRunSourceMessageId(db, f.run, { allowLegacyWakeComment: true })).toBe(f.messageId);
    await db.update(heartbeatRuns).set({ responsibleUserId: "another-person" }).where(eq(heartbeatRuns.id, f.source.id));
    expect(await chatRunSourceMessageId(db, f.run, { allowLegacyWakeComment: true })).toBeNull();
  });

  it("does not borrow GitHub origin from an earlier requester after a board message", async () => {
    const f = await fixture();
    const [message] = await db.insert(issueComments).values({ companyId: f.company.id, issueId: f.issue.id, authorType: "user", authorUserId: "new-requester", body: "Continue" }).returning();
    await db.update(runIdentityContexts).set({ messageId: message.id, responsibleUserId: "new-requester" }).where(eq(runIdentityContexts.id, f.context.id));
    const [run] = await db.update(heartbeatRuns).set({ responsibleUserId: "new-requester", contextSnapshot: { wakeCommentId: f.messageId } }).where(eq(heartbeatRuns.id, f.run.id)).returning();
    expect(await chatRunSourceMessageId(db, run, { provider: "github", allowLegacyWakeComment: true })).toBeNull();
  });

  it("recovers a legacy GitHub source after a verified same-user board message", async () => {
    const f = await fixture();
    const [message] = await db.insert(issueComments).values({ companyId: f.company.id, issueId: f.issue.id, authorType: "user", authorUserId: "requester", body: "Continue" }).returning();
    await db.update(runIdentityContexts).set({ messageId: null }).where(eq(runIdentityContexts.id, f.origin.id));
    await db.update(heartbeatRuns).set({ contextSnapshot: { issueId: f.issue.id, wakeCommentId: f.messageId } }).where(eq(heartbeatRuns.id, f.source.id));
    await db.update(runIdentityContexts).set({ messageId: message.id }).where(eq(runIdentityContexts.id, f.context.id));
    const [run] = await db.update(heartbeatRuns).set({ contextSnapshot: { wakeCommentId: message.id } }).where(eq(heartbeatRuns.id, f.run.id)).returning();
    expect(await chatRunSourceMessageId(db, run, { provider: "github", allowLegacyWakeComment: true })).toBe(f.messageId);
    await db.update(heartbeatRuns).set({ responsibleUserId: "another-person" }).where(eq(heartbeatRuns.id, f.source.id));
    expect(await chatRunSourceMessageId(db, run, { provider: "github", allowLegacyWakeComment: true })).toBeNull();
  });

  it("starts and resumes a delegated child from its parent's board request without a child comment", async () => {
    const f = await fixture();
    const [parentAgent] = await db.insert(agents).values({ companyId: f.company.id, name: "Parent agent", role: "worker", adapterType: "codex_local" }).returning();
    const [parent] = await db.insert(issues).values({ companyId: f.company.id, title: "Parent task", assigneeAgentId: parentAgent.id }).returning();
    const [message] = await db.insert(issueComments).values({
      companyId: f.company.id, issueId: parent.id, authorType: "user", authorUserId: "requester", body: "Continue the plan",
    }).returning();
    const [parentRun] = await db.insert(heartbeatRuns).values({
      companyId: f.company.id, agentId: parentAgent.id, nativeIssueId: parent.id, status: "succeeded", responsibleUserId: "requester",
    }).returning();
    await db.update(runIdentityContexts).set({ runId: parentRun.id, messageId: message.id }).where(eq(runIdentityContexts.id, f.origin.id));
    await db.update(issues).set({ parentId: parent.id, originIdentityContextId: f.origin.id }).where(eq(issues.id, f.issue.id));

    const options = { provider: "github", allowLegacyWakeComment: true } as const;
    expect(await chatRunSourceMessageId(db, f.run, options)).toBeNull();

    const [reviewer] = await db.insert(agents).values({ companyId: f.company.id, name: "Reviewer", role: "worker", adapterType: "codex_local" }).returning();
    const [reviewTask] = await db.insert(issues).values({
      companyId: f.company.id, title: "Nested review", parentId: f.issue.id, assigneeAgentId: reviewer.id,
    }).returning();
    const [reviewRun] = await db.insert(heartbeatRuns).values({
      companyId: f.company.id, agentId: reviewer.id, nativeIssueId: reviewTask.id, status: "running", responsibleUserId: "requester",
    }).returning();
    const [reviewContext] = await db.insert(runIdentityContexts).values({
      companyId: f.company.id, runId: reviewRun.id, revision: 1, responsibleUserId: "requester", parentContextId: f.context.id,
      cause: "assignment", correlationId: "dispatch",
    }).returning();
    const [activeReview] = await db.update(heartbeatRuns).set({ activeIdentityContextId: reviewContext.id }).where(eq(heartbeatRuns.id, reviewRun.id)).returning();
    expect(await chatRunSourceMessageId(db, activeReview, options)).toBeNull();

    const [resume] = await db.insert(runIdentityContexts).values({
      companyId: f.company.id, runId: parentRun.id, revision: 2, responsibleUserId: "requester", messageId: message.id,
      cause: "instruction", correlationId: "parent-resume",
    }).returning();
    await db.update(runIdentityContexts).set({ parentContextId: resume.id }).where(eq(runIdentityContexts.id, f.context.id));
    expect(await chatRunSourceMessageId(db, f.run, options)).toBeNull();

    await db.update(runIdentityContexts).set({ messageId: null }).where(eq(runIdentityContexts.id, f.origin.id));
    await db.update(runIdentityContexts).set({ parentContextId: f.origin.id }).where(eq(runIdentityContexts.id, resume.id));
    await db.update(heartbeatRuns).set({ contextSnapshot: { wakeCommentId: message.id } }).where(eq(heartbeatRuns.id, parentRun.id));
    expect(await chatRunSourceMessageId(db, f.run, options)).toBeNull();

    const [application] = await db.insert(toolApplications).values({ companyId: f.company.id, applicationKey: randomUUID(), name: "GitHub", type: "chat" }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId: f.company.id, applicationId: application.id, name: "GitHub", uid: randomUUID(), connectionPurpose: "channel", transport: "chat_sdk" }).returning();
    const [endpoint] = await db.insert(chatEndpoints).values({ companyId: f.company.id, connectionId: connection.id, provider: "github", publicId: randomUUID(), assignedAgentId: parentAgent.id, status: "active" }).returning();
    const [conversation] = await db.insert(chatConversations).values({
      companyId: f.company.id, endpointId: endpoint.id, issueId: parent.id, externalConversationId: "repo", externalThreadId: randomUUID(), externalLabel: "Parent repository",
    }).returning();
    const [externalMessage] = await db.insert(issueComments).values({
      companyId: f.company.id, issueId: parent.id, authorType: "user", authorUserId: "requester", body: "External request",
    }).returning();
    await db.insert(chatMessageLinks).values({
      companyId: f.company.id, endpointId: endpoint.id, conversationId: conversation.id, commentId: externalMessage.id,
      providerMessageId: randomUUID(), direction: "inbound",
    });
    await db.update(heartbeatRuns).set({ contextSnapshot: { wakeCommentId: externalMessage.id } }).where(eq(heartbeatRuns.id, parentRun.id));
    await expect(chatRunSourceMessageId(db, f.run, options)).rejects.toMatchObject({ status: 403 });
    await expect(chatRunSourceMessageId(db, activeReview, options)).rejects.toMatchObject({
      status: 403,
      details: { code: "chat_run_provenance_denied" },
    });
    await db.update(runIdentityContexts).set({ messageId: externalMessage.id }).where(eq(runIdentityContexts.id, f.origin.id));
    await db.update(runIdentityContexts).set({ parentContextId: f.origin.id }).where(eq(runIdentityContexts.id, resume.id));
    await expect(chatRunSourceMessageId(db, f.run, options)).rejects.toMatchObject({ status: 403 });
  });

  it("starts a board-requested child continuation without the parent task's GitHub authority", async () => {
    const f = await fixture();
    const [parentAgent] = await db.insert(agents).values({ companyId: f.company.id, name: "Parent agent", role: "worker", adapterType: "codex_local" }).returning();
    const [parent] = await db.insert(issues).values({ companyId: f.company.id, title: "Parent task", assigneeAgentId: parentAgent.id }).returning();
    const [parentRun] = await db.insert(heartbeatRuns).values({
      companyId: f.company.id, agentId: parentAgent.id, nativeIssueId: parent.id, status: "succeeded", responsibleUserId: "requester",
    }).returning();
    await db.update(runIdentityContexts).set({ runId: parentRun.id }).where(eq(runIdentityContexts.id, f.origin.id));

    const [boardMessage] = await db.insert(issueComments).values({ companyId: f.company.id, issueId: f.issue.id, authorType: "user", authorUserId: "requester", body: "Resume the plan" }).returning();
    await db.update(runIdentityContexts).set({ messageId: boardMessage.id }).where(eq(runIdentityContexts.id, f.context.id));

    const options = { provider: "github", allowLegacyWakeComment: true } as const;
    expect(await chatRunSourceMessageId(db, f.run, options)).toBeNull();

    await db.update(issueComments).set({ authorUserId: "different-user" }).where(eq(issueComments.id, boardMessage.id));
    await expect(chatRunSourceMessageId(db, f.run, options)).rejects.toMatchObject({ status: 403 });
  });

  it("requires the original board creation receipt even when the Manager delegates from a later run", async () => {
    const f = await fixture();
    const [manager] = await db.insert(agents).values({
      companyId: f.company.id, name: "Manager", role: "manager", adapterType: "codex_local",
    }).returning();
    const [parent] = await db.insert(issues).values({
      companyId: f.company.id, title: "Native parent", assigneeAgentId: manager!.id,
      createdByUserId: "requester", responsibleUserId: "requester",
    }).returning();
    const [parentRun] = await db.insert(heartbeatRuns).values({
      companyId: f.company.id, agentId: manager!.id, nativeIssueId: parent!.id,
      status: "succeeded", responsibleUserId: "requester", invocationSource: "assignment",
      contextSnapshot: { source: "issue.create" },
    }).returning();
    await db.update(runIdentityContexts).set({ runId: parentRun!.id, messageId: null })
      .where(eq(runIdentityContexts.id, f.origin.id));
    const [continuedRun] = await db.insert(heartbeatRuns).values({
      companyId: f.company.id, agentId: manager!.id, nativeIssueId: parent!.id,
      status: "succeeded", responsibleUserId: "requester", invocationSource: "automation",
    }).returning();
    const [continuedOrigin] = await db.insert(runIdentityContexts).values({
      companyId: f.company.id, runId: continuedRun!.id, revision: 1, parentContextId: f.origin.id,
      responsibleUserId: "requester", cause: "continuation", correlationId: "dispatch",
    }).returning();
    await db.update(runIdentityContexts).set({ parentContextId: continuedOrigin!.id })
      .where(eq(runIdentityContexts.id, f.context.id));
    await db.update(issues).set({ parentId: parent!.id }).where(eq(issues.id, f.issue.id));
    const options = { provider: "github" } as const;
    await expect(chatRunSourceMessageId(db, f.run, options)).rejects.toMatchObject({
      status: 403, details: { code: "chat_run_provenance_denied" },
    });

    const [creationWake] = await db.insert(agentWakeupRequests).values({
      companyId: f.company.id, agentId: manager!.id, runId: parentRun!.id,
      source: "assignment", reason: "issue_assigned", requestedByActorType: "user",
      requestedByActorId: "requester", payload: { issueId: parent!.id, mutation: "create" },
    }).returning();
    await db.update(heartbeatRuns).set({ wakeupRequestId: creationWake!.id }).where(eq(heartbeatRuns.id, parentRun!.id));
    expect(await chatRunSourceMessageId(db, f.run, options)).toBeNull();
  });

  it("starts a routine task's Worker without granting chat authority", async () => {
    const f = await fixture();
    const [manager] = await db.insert(agents).values({
      companyId: f.company.id, name: "Routine manager", role: "manager", adapterType: "codex_local",
    }).returning();
    const [routine] = await db.insert(routines).values({
      companyId: f.company.id, title: "Review fixture results", assigneeAgentId: manager!.id,
      responsibleUserId: "requester",
    }).returning();
    const [parent] = await db.insert(issues).values({
      companyId: f.company.id, title: "Routine task", assigneeAgentId: manager!.id,
      originKind: "routine_execution", originId: routine!.id, responsibleUserId: "requester",
    }).returning();
    const [routineRun] = await db.insert(routineRuns).values({
      companyId: f.company.id, routineId: routine!.id, source: "manual", status: "failed",
      linkedIssueId: parent!.id, responsibleUserId: "requester",
    }).returning();
    await db.update(issues).set({ originRunId: routineRun!.id }).where(eq(issues.id, parent!.id));
    await db.update(issues).set({ parentId: parent!.id }).where(eq(issues.id, f.issue.id));
    const [parentRun] = await db.insert(heartbeatRuns).values({
      companyId: f.company.id, agentId: manager!.id, nativeIssueId: parent!.id,
      status: "succeeded", responsibleUserId: "requester", invocationSource: "assignment",
      contextSnapshot: { source: "routine.dispatch" },
    }).returning();
    const [wake] = await db.insert(agentWakeupRequests).values({
      companyId: f.company.id, agentId: manager!.id, runId: parentRun!.id,
      source: "assignment", reason: "issue_assigned", payload: { issueId: parent!.id, mutation: "create" },
    }).returning();
    await db.update(heartbeatRuns).set({ wakeupRequestId: wake!.id }).where(eq(heartbeatRuns.id, parentRun!.id));
    await db.update(runIdentityContexts).set({ runId: parentRun!.id, messageId: null })
      .where(eq(runIdentityContexts.id, f.origin.id));

    const options = { provider: "github", allowLegacyWakeComment: true } as const;
    expect(await chatRunSourceMessageId(db, f.run, options)).toBeNull();
    await db.update(routineRuns).set({ linkedIssueId: null }).where(eq(routineRuns.id, routineRun!.id));
    await expect(chatRunSourceMessageId(db, f.run, options)).rejects.toMatchObject({
      status: 403, details: { code: "chat_run_provenance_denied" },
    });
  });

  it.each(["task", "agent", "company", "requester", "missing-parent", "pending-parent", "pending-current", "cycle"])(
    "rejects a %s break in inherited authority", async fault => {
      const f = await fixture();
      if (fault === "task") {
        const [other] = await db.insert(issues).values({ companyId: f.company.id, title: "Other task" }).returning();
        const [otherRun] = await db.insert(heartbeatRuns).values({ companyId: f.company.id, agentId: f.agent.id, status: "succeeded", nativeIssueId: other.id }).returning();
        await db.update(runIdentityContexts).set({ runId: otherRun.id }).where(eq(runIdentityContexts.id, f.origin.id));
      }
      if (fault === "agent") {
        const [other] = await db.insert(agents).values({ companyId: f.company.id, name: "Other agent", role: "worker", adapterType: "codex_local" }).returning();
        await db.update(heartbeatRuns).set({ agentId: other.id }).where(eq(heartbeatRuns.id, f.source.id));
      }
      if (fault === "company") {
        const [other] = await db.insert(companies).values({ name: "Other company", issuePrefix: randomUUID().slice(0, 8) }).returning();
        await db.update(runIdentityContexts).set({ companyId: other.id }).where(eq(runIdentityContexts.id, f.origin.id));
      }
      if (fault === "requester") await db.update(runIdentityContexts).set({ responsibleUserId: "another-person" }).where(eq(runIdentityContexts.id, f.origin.id));
      if (fault === "missing-parent") await db.update(runIdentityContexts).set({ parentContextId: randomUUID() }).where(eq(runIdentityContexts.id, f.context.id));
      if (fault === "pending-parent") await db.update(runIdentityContexts).set({ status: "pending" }).where(eq(runIdentityContexts.id, f.origin.id));
      if (fault === "pending-current") await db.update(runIdentityContexts).set({ status: "pending" }).where(eq(runIdentityContexts.id, f.context.id));
      if (fault === "cycle") await db.update(runIdentityContexts).set({ messageId: null, parentContextId: f.context.id }).where(eq(runIdentityContexts.id, f.origin.id));
      await expect(chatRunSourceMessageId(db, f.run)).rejects.toMatchObject({ status: 403 });
    },
  );

  it.each(["native", "issue-column", "legacy-issue", "legacy-task"])("uses the same %s task binding in SQL and runtime authority", async source => {
    const f = await fixture();
    const values = {
      nativeIssueId: source === "native" ? f.issue.id : null,
      issueId: source === "issue-column" ? f.issue.id : null,
      contextSnapshot: source === "legacy-task" ? { issueId: "", taskId: f.issue.id }
        : { issueId: source === "native" ? randomUUID() : source === "issue-column" ? [] : f.issue.id },
    };
    const [run] = await db.update(heartbeatRuns).set(values).where(eq(heartbeatRuns.id, f.run.id)).returning();
    const [projection] = await db.select({ issueId: boundRunIssueIdSql() }).from(heartbeatRuns).where(eq(heartbeatRuns.id, run.id));
    expect(projection.issueId).toBe(f.issue.id);
    expect(boundRunIssueId(run)).toBe(projection.issueId);
  });
});
