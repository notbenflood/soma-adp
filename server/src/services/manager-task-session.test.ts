import { randomUUID } from "node:crypto";
import { activityLog, agents, agentWakeupRequests, applyPendingMigrations, companies, createDb, documentRevisions, documents, heartbeatRuns, issueDocuments, issues, type Db } from "@paperclipai/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { resolveExternalTestDatabaseUrl } from "../__tests__/helpers/external-test-database.js";
import { createHeartbeatRunState, getAdapterSessionCodec } from "./heartbeat/run-state.js";
import { prepareHeartbeatSession } from "./heartbeat/session-preparation.js";
import { attachPaperclipSessionMetadataToSessionParams } from "./heartbeat/workspaces.js";
import { persistNativeStatusWakeIntent } from "./native-runtime/status-decision-committer.js";
import { isManagerTaskSessionExcluded, managerTaskSessionDecisionSchema, readManagerTaskCorrectionDirective, recordManagerTaskSessionDecision } from "./manager-task-session.js";

const externalUrl = resolveExternalTestDatabaseUrl("PAPERCLIP_MANAGER_SESSION_TEST_DATABASE_URL");
const support = externalUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
const describePostgres = support.supported ? describe : describe.skip;
if (!support.supported) console.warn(`Skipping managed session PostgreSQL tests: ${support.reason}`);
const correctionReason = "issue_result_correction_requested";

it("accepts run and flag receipts for session decisions and rejects a caller-supplied session identity", () => {
  const request = { requestId: randomUUID(), expectedStatusVersion: 2, reason: "Exact check contradicted the result" };
  const flag = { ...request, action: "flag", sourceRunId: randomUUID(), evidenceRevisionIds: [randomUUID()] };
  const clear = { ...request, action: "clear", flagActivityId: randomUUID() };
  expect(managerTaskSessionDecisionSchema.safeParse(flag).success).toBe(true);
  expect(managerTaskSessionDecisionSchema.safeParse(clear).success).toBe(true);
  expect(managerTaskSessionDecisionSchema.safeParse({ ...flag, sessionId: randomUUID() }).success).toBe(false);
  expect(managerTaskSessionDecisionSchema.safeParse({ ...flag, evidenceRevisionIds: [] }).success).toBe(false);
  expect(managerTaskSessionDecisionSchema.safeParse({ ...clear, sourceRunId: flag.sourceRunId }).success).toBe(false);
});

describePostgres("managed Worker task session", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;

  beforeAll(async () => {
    if (externalUrl) await applyPendingMigrations(externalUrl);
    else database = await startEmbeddedPostgresTestDatabase("manager-task-session-");
    db = createDb(externalUrl ?? database.connectionString);
  });
  afterAll(async () => {
    await db?.$client.end({ timeout: 0 });
    await database?.cleanup();
  });

  async function fixture() {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Review fixture", issuePrefix: `M${companyId.slice(0, 8)}` });
    const [manager, agent] = await db.insert(agents).values([
      { companyId, name: "Manager", role: "manager", adapterType: "codex_local" },
      { companyId, name: "Worker", role: "worker", adapterType: "codex_local" },
    ]).returning();
    const [parent] = await db.insert(issues).values({ companyId, title: "Manager task", assigneeAgentId: manager.id }).returning();
    const [issue, sibling] = await db.insert(issues).values([
      { companyId, parentId: parent.id, title: "Worker correction", assigneeAgentId: agent.id, status: "in_progress", statusVersion: 2 },
      { companyId, parentId: parent.id, title: "Other Worker task", assigneeAgentId: agent.id, status: "in_progress", statusVersion: 2 },
    ]).returning();
    const sessionId = randomUUID();
    const [source] = await db.insert(heartbeatRuns).values({
      companyId, agentId: agent.id, issueId: issue.id, scopeKind: "issue", status: "succeeded", sessionIdAfter: sessionId,
      createdAt: new Date(Date.now() - 60_000),
    }).returning();
    const [document] = await db.insert(documents).values({ companyId, latestBody: "Exact evidence" }).returning();
    await db.insert(issueDocuments).values({ companyId, documentId: document.id, issueId: issue.id, key: "result" });
    const [revision] = await db.insert(documentRevisions).values({
      companyId, documentId: document.id, revisionNumber: 1, body: document.latestBody,
    }).returning();
    const [submission] = await db.insert(activityLog).values({ companyId, entityType: "issue", entityId: issue.id,
      action: "issue.result_ready", actorType: "agent", actorId: agent.id, agentId: agent.id, runId: source.id,
      details: { statusVersion: 1, evidenceRevisionIds: [revision.id] },
    }).returning();
    return { companyId, manager, agent, issue, sibling, sessionId, source, revision, submission,
      scope: { companyId, issueId: issue.id, agentId: agent.id }, state: createHeartbeatRunState(db) };
  }

  async function correction(f: Awaited<ReturnType<typeof fixture>>, session: "fresh" | "resume") {
    return db.transaction(async tx => {
      const [event] = await tx.insert(activityLog).values({
        companyId: f.companyId, entityType: "issue", entityId: f.issue.id, action: "issue.result_correction_requested",
        actorType: "agent", actorId: f.manager.id, agentId: f.manager.id,
        details: { statusVersion: f.issue.statusVersion, session, submissionActivityId: f.submission.id, submissionStatusVersion: 1,
          correction: "Keep the exact source", checkToRerun: "Check pinned bytes" },
      }).returning();
      const taskRecord = { kind: "correction", issueId: f.issue.id, activityId: event.id };
      const contextSnapshot = { taskRecord, managerTaskStatusVersion: f.issue.statusVersion };
      const nativeStatusWakeIntentId = await persistNativeStatusWakeIntent({ tx: tx as unknown as Db, companyId: f.companyId,
        issueId: f.issue.id, agentId: f.agent.id, reason: correctionReason, idempotencyKey: `manager-task-correction:${f.issue.id}:${event.id}`,
        payload: contextSnapshot, contextSnapshot,
      });
      return { ...contextSnapshot, nativeStatusWakeIntentId, wakeReason: correctionReason };
    });
  }

  async function preparation(f: Awaited<ReturnType<typeof fixture>>, context: Record<string, unknown>) {
    const sessionCodec = getAdapterSessionCodec(f.agent.adapterType);
    const taskSession = await f.state.getTaskSession(f.companyId, f.agent.id, f.agent.adapterType, f.issue.id);
    return prepareHeartbeatSession(db, {
      run: { createdAt: new Date() }, agent: f.agent,
      task: { context, issueRef: f.issue, issueContext: f.issue, taskProjectContext: null, workspaceProjectContext: null,
        wakeCommentId: null, acceptedPlanContinuationWake: false, acceptedPlanWakeRoutingDecision: null },
      session: { taskSession, taskSessionDecodedParams: sessionCodec.deserialize(taskSession?.sessionParamsJson ?? null),
        explicitResumeSessionParams: { sessionId: "unbound-context-session" }, explicitResumeSessionDisplayId: "unbound-context-session", sessionCodec },
      config: { runtimeConfig: {}, agentIdentity: undefined, issueAssigneeOverrides: null, originalAiIssueOverrides: null,
        managedAiRuntime: undefined, aiBinding: undefined, requestedAiBinding: undefined, secretManifest: [],
        runtimeSkillEntries: [], routineEnvContext: { env: null } },
      workspace: { requestedExecutionWorkspaceMode: "shared_workspace", effectiveExecutionWorkspaceMode: "shared_workspace",
        projectExecutionWorkspacePolicy: null, issueExecutionWorkspaceSettings: null, executionPolicy: null,
        requestedReusableExecutionWorkspaceConfig: null, reusableExistingExecutionWorkspace: null },
      environment: { environmentResolution: { source: "default", environmentId: "local" },
        selectedEnvironmentId: "local", selectedEnvironmentForConfig: null },
      getLatestAgentConfigRevision: f.state.getLatestAgentConfigRevision,
    });
  }

  async function saveSubmittedSession(f: Awaited<ReturnType<typeof fixture>>) {
    const { sessionConfigMetadata, configuredModel } = await preparation(f, {});
    return f.state.upsertTaskSession({ ...f.scope, taskKey: f.issue.id, adapterType: f.agent.adapterType,
      sessionParamsJson: attachPaperclipSessionMetadataToSessionParams({ sessionId: f.sessionId }, configuredModel, sessionConfigMetadata),
      sessionDisplayId: f.sessionId, lastRunId: f.source.id, lastError: null,
    });
  }

  it.each(["resume", "fresh"] as const)("prepares the exact durable %s choice and ignores a generic session override", async session => {
    const f = await fixture();
    await saveSubmittedSession(f);
    const context = await correction(f, session);
    const prepared = await preparation(f, context);
    expect(prepared.previousSessionParams?.sessionId ?? null).toBe(session === "resume" ? f.sessionId : null);
    expect(prepared.explicitResumeSessionDisplayId).toBeNull();
    expect(prepared.resetTaskSession).toBe(session === "fresh");
    expect(await readManagerTaskCorrectionDirective(db, f.scope, { ...context, nativeStatusWakeIntentId: randomUUID() })).toBeNull();
    await db.update(issues).set({ statusVersion: 3 }).where(eq(issues.id, f.issue.id));
    await expect(preparation(f, context)).rejects.toThrow("no longer identifies the current Worker turn");
  });

  it("flags evidence on one exact task session, denies Worker or foreign evidence, and permits recorded clearance", async () => {
    const f = await fixture();
    await saveSubmittedSession(f);
    const context = await correction(f, "resume");
    const foreign = await fixture();
    const actor = { type: "agent" as const, id: f.manager.id, agentId: f.manager.id };
    const decision = { action: "flag" as const, requestId: randomUUID(), expectedStatusVersion: 2,
      reason: "Pinned check contradicts the result", sourceRunId: f.source.id, evidenceRevisionIds: [f.revision.id] };
    await expect(recordManagerTaskSessionDecision(db, { ...f.scope, actor: { ...actor, agentId: f.agent.id }, decision })).rejects.toThrow("accountable parent");
    await expect(recordManagerTaskSessionDecision(db, { ...f.scope, actor, decision: { ...decision, sourceRunId: foreign.source.id } })).rejects.toThrow("recorded session");
    await expect(recordManagerTaskSessionDecision(db, { ...f.scope, actor, decision: { ...decision, evidenceRevisionIds: [foreign.revision.id] } })).rejects.toThrow("Evidence revisions");
    const flag = await recordManagerTaskSessionDecision(db, { ...f.scope, actor, decision });
    expect(await recordManagerTaskSessionDecision(db, { ...f.scope, actor, decision })).toEqual(flag);
    expect(await isManagerTaskSessionExcluded(db, f.scope, [f.sessionId])).toBe(true);
    expect(await isManagerTaskSessionExcluded(db, { ...f.scope, issueId: f.sibling.id }, [f.sessionId])).toBe(false);
    expect(await isManagerTaskSessionExcluded(db, f.scope, [randomUUID()])).toBe(false);
    expect(await f.state.resolveExplicitResumeSessionOverride(f.agent, { resumeFromRunId: f.source.id }, f.issue.id)).toBeNull();
    expect((await preparation(f, { ...context })).previousSessionParams).toBeNull();
    await recordManagerTaskSessionDecision(db, { ...f.scope, actor, decision: { action: "clear", requestId: randomUUID(),
      expectedStatusVersion: 2, reason: "Corrected evidence attribution", flagActivityId: flag.activityId } });
    expect((await preparation(f, { ...context })).previousSessionParams?.sessionId).toBe(f.sessionId);
    const wakes = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, f.companyId));
    expect(wakes.map(wake => wake.reason)).toEqual([correctionReason]);
    expect(await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(eq(heartbeatRuns.id, f.source.id))).toHaveLength(1);
  });

  it.each(["fresh", "resume"] as const)("keeps a %s correction's replacement slot when the old run writes or clears late", async session => {
    const f = await fixture();
    const old = await saveSubmittedSession(f);
    await correction(f, session);
    const slot = { ...f.scope, taskKey: f.issue.id, adapterType: f.agent.adapterType, lastError: null };
    const sourceWrite = { ...slot, lastRunId: f.source.id, sessionDisplayId: f.sessionId, sessionParamsJson: old!.sessionParamsJson };
    // The submitted turn may finish saving its exact resume anchor before the
    // correction starts. A fresh correction never requires that write.
    expect(Boolean(await f.state.upsertTaskSession(sourceWrite))).toBe(session === "resume");
    const [replacement] = await db.insert(heartbeatRuns).values({
      companyId: f.companyId, agentId: f.agent.id, issueId: f.issue.id, scopeKind: "issue", status: "running",
      startedAt: new Date(Date.now() + 1_000),
    }).returning();
    const replacementSessionId = randomUUID();
    expect(await f.state.upsertTaskSession({ ...slot, lastRunId: replacement.id,
      sessionDisplayId: replacementSessionId, sessionParamsJson: { sessionId: replacementSessionId },
    })).toMatchObject({ sessionDisplayId: replacementSessionId });
    expect(await f.state.upsertTaskSession(sourceWrite)).toBeNull();
    expect(await f.state.clearTaskSessions(f.companyId, f.agent.id, { ...slot, expectedRunId: f.source.id })).toBe(0);
    expect(await f.state.getTaskSession(f.companyId, f.agent.id, f.agent.adapterType, f.issue.id)).toMatchObject({
      sessionDisplayId: replacementSessionId, lastRunId: replacement.id,
    });
  });
});
