import { and, desc, eq, exists, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { agents, agentWakeupRequests, heartbeatRuns, issueComments, issueRecoveryActions, issues, type Db } from "@soma-adp/db";
import { HttpError } from "../../errors.js";
import { canActorReadIssuePrivacy } from "../authorization.js";
import { getExecutionBlocker } from "../execution-blocker.js";
import { issueTreeControlService } from "../issue-tree-control.js";
import { issueService } from "../issues.js";
import { hasPendingAgentReview } from "../issue-execution-policy.js";
import { hasPendingTaskDecision } from "../task-status-reconciliation.js";
import type { ChildRunHandbackWake } from "./child-run-handback.js";
import { readSavedWorkspaceRecovery } from "./workspace-resume.js";

import { SAVED_WORKSPACE_HANDBACK_ACTOR, SAVED_WORKSPACE_HANDBACK_APPROVAL_HOLD, SAVED_WORKSPACE_HANDBACK_DENIED, SAVED_WORKSPACE_HANDBACK_SOURCE } from "./origins.js";
const notice = "Inspect your direct children with saved workspace validation failures. For each original " +
  "pre-launch failure whose retained workspace and assignment are still current, use the scoped Manager " +
  "resume in the Soma ADP guide. Use its HTTP task comments API with resume enabled once per eligible child. " +
  "Leave held work and pending decisions in place. Use your parent-task run for this follow-up.";

type Issue = typeof issues.$inferSelect;
export type SavedWorkspaceHandback = { workspaceId: string; workspaceBindingRevision: number; children: { issueId: string; failedRunId: string; actionId: string }[] };

async function isAvailable(db: Db, task: Issue, manager?: { runId?: string }) {
  if (task.hiddenAt || task.harnessKind || task.conversationAgentId || task.assigneeUserId ||
      task.workMode !== "standard" || task.originKind !== "manual" || hasPendingAgentReview(task.executionState) ||
      await issueTreeControlService(db).getActivePauseHoldGate(task.companyId, task.id) ||
      await hasPendingTaskDecision(db, task.companyId, task.id, null, { savedWorkspaceChildRecovery: Boolean(manager) }) ||
      await getExecutionBlocker(db, task.companyId, task.id)) return false;
  const readiness = await issueService(db).listDependencyReadiness(task.companyId, [task.id]);
  if (readiness.get(task.id)?.isDependencyReady === false) return false;
  const [active] = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, task.companyId),
    inArray(heartbeatRuns.status, ["queued", "running", "scheduled_retry"]),
    manager?.runId ? ne(heartbeatRuns.id, manager.runId) : undefined,
    sql`(${heartbeatRuns.id} in (${task.checkoutRunId}::uuid, ${task.executionRunId}::uuid)
      or ${heartbeatRuns.issueId} = ${task.id} or ${heartbeatRuns.nativeIssueId} = ${task.id}
      or ${heartbeatRuns.contextSnapshot}->>'issueId' = ${task.id})`,
  )).limit(1);
  return !active;
}

async function eligibleChild(db: Db, parent: Issue, issueId: string) {
  const saved = await readSavedWorkspaceRecovery(db, { companyId: parent.companyId, issueId }).catch(error => {
    if (error instanceof HttpError && error.status === 409) return null;
    throw error;
  });
  if (!saved || saved.task.status !== "blocked" || saved.task.parentId !== parent.id ||
      saved.task.executionWorkspaceId !== parent.executionWorkspaceId || saved.task.projectId !== parent.projectId ||
      saved.assigneeAgentId === parent.assigneeAgentId || !await isAvailable(db, saved.task) ||
      !await canActorReadIssuePrivacy(db, {
        type: "agent", companyId: parent.companyId, agentId: parent.assigneeAgentId!,
      }, saved.task)) return null;
  return { issueId, failedRunId: saved.failedRunId, actionId: saved.actionId };
}

async function isAvailableManager(db: Db, parent: Issue, runId?: string) {
  if (!parent.assigneeAgentId || !parent.executionWorkspaceId || parent.executionWorkspacePreference === "create_new" ||
      !["in_progress", "blocked"].includes(parent.status) || !await isAvailable(db, parent, { runId })) return false;
  const [agent] = await db.select({ role: agents.role }).from(agents).where(and(
    eq(agents.companyId, parent.companyId), eq(agents.id, parent.assigneeAgentId),
  )).limit(1);
  return agent?.role === "manager";
}

export async function isCurrentSavedWorkspaceHandback(
  db: Db, scope: { companyId: string; id: string }, handback: SavedWorkspaceHandback,
) {
  const [parent] = await db.select().from(issues).where(and(
    eq(issues.companyId, scope.companyId), eq(issues.id, scope.id),
  ));
  if (!parent || parent.executionWorkspaceId !== handback.workspaceId ||
      parent.workspaceBindingRevision !== handback.workspaceBindingRevision || !await isAvailableManager(db, parent)) return false;
  for (const child of handback.children) {
    const current = await eligibleChild(db, parent, child.issueId);
    if (current?.failedRunId !== child.failedRunId || current.actionId !== child.actionId) return false;
  }
  return handback.children.length > 0;
}

export async function readSavedWorkspaceHandbackReceipt(db: Db, run: Pick<typeof heartbeatRuns.$inferSelect, "id" | "companyId" | "agentId" | "wakeupRequestId">, issueId?: string) {
  if (!run.wakeupRequestId) return null;
  const [receipt] = await db.select({ payload: agentWakeupRequests.payload }).from(agentWakeupRequests).where(and(
    eq(agentWakeupRequests.id, run.wakeupRequestId), eq(agentWakeupRequests.companyId, run.companyId),
    eq(agentWakeupRequests.agentId, run.agentId), eq(agentWakeupRequests.runId, run.id),
    eq(agentWakeupRequests.requestedByActorType, "system"), eq(agentWakeupRequests.requestedByActorId, SAVED_WORKSPACE_HANDBACK_ACTOR),
    issueId ? sql`${agentWakeupRequests.payload}->>'issueId' = ${issueId}` : undefined,
  )).limit(1);
  return receipt?.payload ?? null;
}

export async function isSavedWorkspaceHandbackParentCurrent(
  db: Db, input: { companyId: string; agentId: string; runId: string }, receipt: Record<string, unknown>,
) {
  if (typeof receipt.issueId !== "string") return false;
  const [parent] = await db.select().from(issues).where(and(
    eq(issues.companyId, input.companyId), eq(issues.id, receipt.issueId),
    eq(issues.assigneeAgentId, input.agentId),
  ));
  return Boolean(parent && parent.executionWorkspaceId === receipt.workspaceId &&
    parent.workspaceBindingRevision === receipt.workspaceBindingRevision &&
    await isAvailableManager(db, parent, input.runId));
}

/** Ordinary agent auth still governs reads and the admitted comment route. */
export async function authorizeSavedWorkspaceHandbackComment(
  db: Db, run: { companyId: string; agentId: string; runId: string }, receipt: Record<string, unknown>,
  request: { method: string; path: string; body?: unknown },
) {
  const issueId = request.method === "POST" && /^\/api\/issues\/([a-f0-9-]{36})\/comments$/.exec(request.path)?.[1];
  if (!issueId || !request.body || typeof request.body !== "object") return null;
  const body = request.body as Record<string, unknown>;
  if (body.resume !== true || typeof body.body !== "string" || Object.keys(body).length !== 2) return null;
  if (!Array.isArray(receipt.children) || !await isSavedWorkspaceHandbackParentCurrent(db, run, receipt)) return null;
  return (receipt.children as SavedWorkspaceHandback["children"]).find(child =>
    child?.issueId === issueId && typeof child.actionId === "string" && typeof child.failedRunId === "string") ?? null;
}

function settledApprovalHold() {
  return and(
    eq(heartbeatRuns.status, "failed"),
    sql`${heartbeatRuns.resultJson} #>> '{executionRecovery,providerWorkStarted}' = 'false'`,
    eq(heartbeatRuns.errorCode, SAVED_WORKSPACE_HANDBACK_APPROVAL_HOLD),
    eq(heartbeatRuns.executionStage, "settled"),
    isNull(heartbeatRuns.processStartedAt), isNull(heartbeatRuns.processPid), isNull(heartbeatRuns.processGroupId),
  );
}

function linkedHandbackRun() {
  return and(
    eq(heartbeatRuns.id, agentWakeupRequests.runId),
    eq(heartbeatRuns.wakeupRequestId, agentWakeupRequests.id),
    eq(heartbeatRuns.companyId, agentWakeupRequests.companyId),
    eq(heartbeatRuns.agentId, agentWakeupRequests.agentId),
  );
}

function settledProjectMcpStartupFailure() {
  // Direct Codex emits thread.started before it sends turn/start. Require the
  // entire captured protocol output to be the single bootstrap failure event.
  // The flattened error or dispatch stage alone is not evidence of pre-work.
  const transport = "Send message error Transport [codex_rmcp_client::tool_list_changes::ToolListChanges<" +
    "codex_rmcp_client::rmcp_client::session_expiry_transport::SessionExpiryTransport<" +
    "codex_rmcp_client::event_notification_transport::EventNotificationTransport<" +
    "rmcp::transport::worker::WorkerTransport<rmcp::transport::streamable_http_client::StreamableHttpClientWorker<" +
    "codex_rmcp_client::http_client_adapter::StreamableHttpClientAdapter>>>>>] error: Client error: " +
    `unexpected server response: HTTP 403: ${JSON.stringify({ error: SAVED_WORKSPACE_HANDBACK_DENIED })}, when send initialize request`;
  const error = "error creating thread: Fatal error: Failed to initialize session: required MCP servers failed to initialize: " +
    `paperclip-projects: handshaking with MCP server failed: ${transport}: ${transport}`;
  const stdout = JSON.stringify({ type: "turn.failed", error: { message: error } }) + "\n";
  return and(
    eq(heartbeatRuns.status, "failed"), eq(heartbeatRuns.runtimeMode, "legacy"),
    eq(heartbeatRuns.invocationSource, "automation"), eq(heartbeatRuns.triggerDetail, "system"),
    eq(heartbeatRuns.errorCode, "adapter_failed"), eq(heartbeatRuns.error, error),
    eq(heartbeatRuns.executionStage, "dispatching"), eq(heartbeatRuns.exitCode, 1), isNull(heartbeatRuns.signal),
    isNotNull(heartbeatRuns.processStartedAt), isNotNull(heartbeatRuns.finishedAt),
    sql`${heartbeatRuns.runnerProfileJson} #>> '{adapterDispatch,adapterType}' = 'codex_local'`,
    sql`${heartbeatRuns.contextSnapshot}->>'source' = ${SAVED_WORKSPACE_HANDBACK_SOURCE}`,
    sql`coalesce(${heartbeatRuns.nativeIssueId}::text, ${heartbeatRuns.issueId}::text,
      ${heartbeatRuns.contextSnapshot}->>'issueId') = ${agentWakeupRequests.payload}->>'issueId'`,
    sql`${heartbeatRuns.resultJson}->>'stdout' = ${stdout}`,
    sql`not (${agentWakeupRequests.payload} ? 'startupReplacementOfRunId')`,
  );
}

/** Startup reconstructs saved incidents. Delivery events revisit only proven pre-launch holds. */
export async function reconcileSavedWorkspaceHandbacks(
  db: Db, enqueueWakeup: ChildRunHandbackWake, options?: { approvalReleaseOnly: boolean },
) {
  const candidates = await db.selectDistinct({ parentId: issues.parentId, companyId: issues.companyId })
    .from(issueRecoveryActions).innerJoin(issues, and(eq(issues.companyId, issueRecoveryActions.companyId),
      eq(issues.id, issueRecoveryActions.sourceIssueId)))
    .where(and(eq(issueRecoveryActions.kind, "workspace_validation"), eq(issueRecoveryActions.status, "active"),
      eq(issues.status, "blocked"), isNotNull(issues.parentId),
      options?.approvalReleaseOnly ? exists(db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
        .innerJoin(agentWakeupRequests, linkedHandbackRun())
        .where(and(settledApprovalHold(),
          eq(agentWakeupRequests.companyId, issues.companyId),
          eq(agentWakeupRequests.requestedByActorType, "system"),
          eq(agentWakeupRequests.requestedByActorId, SAVED_WORKSPACE_HANDBACK_ACTOR),
          sql`${agentWakeupRequests.payload}->>'issueId' = ${issues.parentId}::text`))) : undefined));

  for (const { companyId, parentId } of candidates) {
    if (!parentId) continue;
    await db.transaction(async tx => {
      // Queue admission uses its own transaction. Serialize reconcilers through
      // that write and use its committed receipt to recover from interruption.
      const lockKey = `${SAVED_WORKSPACE_HANDBACK_ACTOR}:${companyId}:${parentId}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
      const [parent] = await tx.select().from(issues).where(and(
        eq(issues.companyId, companyId), eq(issues.id, parentId),
      ));
      if (!parent || !await isAvailableManager(db, parent)) return;
      const agentId = parent.assigneeAgentId!;
      const attempts = await tx.select({
        payload: agentWakeupRequests.payload, runId: agentWakeupRequests.runId,
        approvalHeld: sql<boolean>`coalesce(${settledApprovalHold()}, false)`,
        projectMcpStartupFailed: options?.approvalReleaseOnly ? sql<boolean>`false`
          : sql<boolean>`coalesce(${settledProjectMcpStartupFailure()}, false)`,
      }).from(agentWakeupRequests).leftJoin(heartbeatRuns, linkedHandbackRun()).where(and(
        eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, agentId),
        eq(agentWakeupRequests.requestedByActorType, "system"), eq(agentWakeupRequests.requestedByActorId, SAVED_WORKSPACE_HANDBACK_ACTOR),
        sql`${agentWakeupRequests.payload}->>'issueId' = ${parent.id}`,
        isNotNull(agentWakeupRequests.runId),
      )).orderBy(desc(agentWakeupRequests.createdAt), desc(agentWakeupRequests.id));
      const parked = await tx.select({ id: issues.id }).from(issues).where(and(
        eq(issues.companyId, companyId), eq(issues.parentId, parent.id), eq(issues.status, "blocked"),
      )).orderBy(issues.id);
      const eligible: SavedWorkspaceHandback["children"] = [];
      for (const row of parked) {
        const child = await eligibleChild(db, parent, row.id);
        if (child) eligible.push(child);
      }
      const coveringAttempts = (failedRunId: string) => attempts.filter(({ payload }) =>
        Array.isArray(payload?.failedRunIds) && payload.failedRunIds.includes(failedRunId));
      const matchesChild = (payload: Record<string, unknown>, child: SavedWorkspaceHandback["children"][number]) =>
        Array.isArray(payload.children) && (payload.children as SavedWorkspaceHandback["children"]).some(
          member => member?.issueId === child.issueId && member.failedRunId === child.failedRunId && member.actionId === child.actionId);

      let children: SavedWorkspaceHandback["children"] = [];
      let priorAttemptId: string | null = null;
      let startupReplacementOfRunId: string | null = null;
      for (const attempt of attempts) {
        const { payload } = attempt;
        if (!attempt.projectMcpStartupFailed || !attempt.runId || !payload ||
            payload.workspaceId !== parent.executionWorkspaceId ||
            payload.workspaceBindingRevision !== parent.workspaceBindingRevision ||
            !Array.isArray(payload.children) || !Array.isArray(payload.failedRunIds) ||
            !payload.children.length || payload.children.length !== payload.failedRunIds.length) continue;
        const failedRunIds = payload.failedRunIds;
        const original = eligible.filter(child => matchesChild(payload, child) && failedRunIds.includes(child.failedRunId));
        if (original.length !== payload.children.length || original.some(child => {
          const covering = coveringAttempts(child.failedRunId);
          // Earlier approval holds have already released. Any newer receipt,
          // including a held replacement, consumes this bootstrap recovery.
          return covering[0] !== attempt || covering.slice(1).some(prior => !prior.approvalHeld);
        })) continue;
        children = original;
        priorAttemptId = startupReplacementOfRunId = attempt.runId;
        break;
      }
      for (const child of startupReplacementOfRunId ? [] : eligible) {
        const covering = coveringAttempts(child.failedRunId);
        if (covering.some(attempt => !attempt.approvalHeld)) continue;
        const previous = covering[0];
        if (previous) {
          const payload = previous.payload;
          if (payload?.workspaceId !== parent.executionWorkspaceId ||
              payload.workspaceBindingRevision !== parent.workspaceBindingRevision ||
              !matchesChild(payload, child)) continue;
          priorAttemptId ??= previous.runId;
        } else if (options?.approvalReleaseOnly) continue;
        children.push(child);
      }
      if (!children.length) return;
      const failedRunIds = children.map(child => child.failedRunId);
      const [existing] = await db.select({ id: issueComments.id }).from(issueComments).where(and(
        eq(issueComments.companyId, companyId), eq(issueComments.issueId, parent.id),
        eq(issueComments.authorType, "system"), eq(issueComments.body, notice), isNull(issueComments.deletedAt),
      )).limit(1);
      const workspaceId = parent.executionWorkspaceId!;
      const workspaceBindingRevision = parent.workspaceBindingRevision;
      const comment = existing ?? (await db.insert(issueComments).values({
        companyId, issueId: parent.id, authorType: "system", body: notice,
      }).returning({ id: issueComments.id }))[0]!;
      await enqueueWakeup(agentId, {
        source: "automation", triggerDetail: "system", reason: "issue_commented",
        requestedByActorType: "system", requestedByActorId: SAVED_WORKSPACE_HANDBACK_ACTOR,
        payload: { issueId: parent.id, commentId: comment.id, failedRunIds, children, workspaceId, workspaceBindingRevision,
          ...(startupReplacementOfRunId ? { startupReplacementOfRunId } : {}) },
        contextSnapshot: { issueId: parent.id, wakeCommentId: comment.id, source: SAVED_WORKSPACE_HANDBACK_SOURCE },
        idempotencyKey: `${lockKey}:${failedRunIds[0]}${priorAttemptId ? `:${priorAttemptId}` : ""}`,
        issueStateGuard: { statuses: [parent.status], statusVersion: parent.statusVersion, assigneeAgentId: agentId },
        savedWorkspaceHandback: { workspaceId, workspaceBindingRevision, children },
      });
    });
  }
}
