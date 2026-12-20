import { reconcileSavedWorkspaceHandbacks, type SavedWorkspaceHandback } from "./saved-workspace-handback.js";
import { agents, agentWakeupRequests, heartbeatRuns, issueComments, issues, nativeRunResults, statusDecisions, workAssessments, type Db } from "@soma-adp/db";
import { and, asc, eq, exists, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../delivery-work-notifications.js";
import { parseObject } from "../../adapters/utils.js";
import { canActorReadIssuePrivacy } from "../authorization.js";
import { getManagedTaskParent } from "../manager-task-scope.js";

type Run = typeof heartbeatRuns.$inferSelect;
export type ChildRunHandbackWake = (agentId: string, opts?: {
  source?: "timer" | "assignment" | "on_demand" | "automation";
  triggerDetail?: "manual" | "ping" | "callback" | "system";
  reason?: string | null;
  payload?: Record<string, unknown> | null;
  idempotencyKey?: string | null;
  requestedByActorType?: "user" | "agent" | "system";
  requestedByActorId?: string | null;
  contextSnapshot?: Record<string, unknown>;
  issueStateGuard?: { statuses: string[]; assigneeAgentId: string; statusVersion?: number };
  savedWorkspaceHandback?: SavedWorkspaceHandback;
}) => Promise<Run | null>;

function text(value: unknown) { return typeof value === "string" && value.trim() ? value : null; }

/**
 * Whether a run's terminal outcome should be reported to its parent issue's
 * owner the moment the run ends, with no scheduler tick involved. A failed or
 * timed-out run always qualifies. A cancelled run qualifies only for a plain
 * stop (`errorCode === "cancelled"`); every other cancellation code is a
 * control-plane transition (reassignment, pause, dependency block, queued
 * message) after which the work continues elsewhere and the parent must not be
 * told it failed. Interrupted runs (e.g. server shutdown) are resumed. A
 * successful direct run can leave a child open and still owe a handback.
 */
export function shouldHandBackChildRunAtTerminal(run: {
  status: string;
  errorCode?: string | null;
  runtimeMode?: string | null;
}) {
  if (run.status === "succeeded") return run.runtimeMode === "legacy";
  if (run.status === "failed" || run.status === "timed_out") return true;
  return run.status === "cancelled" && (run.errorCode ?? "cancelled") === "cancelled";
}

const AUTOMATIC_CHILD_MODEL_REASONS = [
  "issue_disposition_repair", "transient_failure", "max_turns_continuation",
  "native_provider_overloaded", "native_safe_replacement",
];
const automaticChildModelReason = sql`coalesce(${heartbeatRuns.scheduledRetryReason}, ${heartbeatRuns.contextSnapshot}->>'retryReason') in (${sql.join(AUTOMATIC_CHILD_MODEL_REASONS.map(reason => sql`${reason}`), sql`, `)})`;
const sourceRunIdentity = sql`coalesce(${heartbeatRuns.retryOfRunId}::text, ${heartbeatRuns.contextSnapshot}->>'retryOfRunId')`;

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Lookup only: callers may use this inside their existing transaction. */
export async function resolveChildRunParent(db: Db | DbTransaction, input: { id: string; companyId: string }) {
  const [run] = await db.select().from(heartbeatRuns).where(and(eq(heartbeatRuns.id, input.id), eq(heartbeatRuns.companyId, input.companyId))).limit(1);
  if (!run) return null;
  const context = parseObject(run.contextSnapshot);
  const issueId = run.nativeIssueId ?? (run.scopeKind === "issue" ? run.issueId : text(context.issueId) ?? text(context.taskId));
  if (!issueId) return null;
  const [child] = await db.select().from(issues).where(and(eq(issues.id, issueId), eq(issues.companyId, run.companyId))).limit(1);
  // Legacy context is usable only when its persisted assignee is this runner.
  if (!child?.parentId) return null;
  if (!run.nativeIssueId && run.scopeKind !== "issue" && child.assigneeAgentId !== run.agentId) return null;
  if (await getManagedTaskParent(db as Db, child)) return { child, parent: null, managed: true };
  if (["complete", "cancelled", "failed"].includes(child.status)) return { child, parent: null, managed: false };
  const [parent] = await db.select().from(issues).where(and(eq(issues.id, child.parentId), eq(issues.companyId, child.companyId))).limit(1);
  if (!parent?.assigneeAgentId || parent.id === child.id || ["complete", "cancelled", "failed", "inbox"].includes(parent.status)) return { child, parent: null, managed: false };
  const [owner] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.id, parent.assigneeAgentId), eq(agents.companyId, child.companyId))).limit(1);
  if (!owner || !(await canActorReadIssuePrivacy(db, { type: "agent", agentId: owner.id, companyId: child.companyId }, child))) return { child, parent: null, managed: false };
  return { child, parent, managed: false };
}

/** A child outcome returns to its persisted task parent, never a timed self-retry. */
export async function handBackChildRun(db: Db, input: {
  issueId?: string | null;
  runId: string;
  enqueueWakeup: ChildRunHandbackWake;
  atTerminal?: boolean;
}): Promise<"not_child" | "handled"> {
  // This lock serializes the notification and dispatch receipt for one source
  // outcome. It is not an execution lease and does not run the child again.
  const lockKey = `child-run-handback:${input.runId}`;
  const prepared = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
    const [run] = await tx.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, input.runId)).limit(1);
    if (!run || !["succeeded", "failed", "timed_out", "interrupted", "cancelled"].includes(run.status)) return null;
    const target = await resolveChildRunParent(tx, run);
    if (!target || (input.issueId && input.issueId !== target.child.id)) return null;
    const { child, parent, managed } = target;
    // Successful direct runs can finish a turn while they still have active
    // children. Let those tasks hand back first, then report a settled open task.
    if (input.atTerminal && run.status === "succeeded") {
      if (!["up_next", "blocked"].includes(child.status)) return null;
      const [unfinishedChild] = await tx.select({ id: issues.id }).from(issues).where(and(
        eq(issues.companyId, child.companyId),
        eq(issues.parentId, child.id),
        sql`${issues.status} not in ('complete', 'cancelled', 'failed')`,
      )).limit(1);
      if (unfinishedChild) return null;
    }
    // Retire only never-started known automatic model successors of this exact
    // child outcome. Explicit follows, timers and active execution are untouched.
    const retired = await tx.update(heartbeatRuns).set({ status: "cancelled", errorCode: "child_parent_handoff", finishedAt: new Date(), updatedAt: new Date() }).where(and(
      eq(heartbeatRuns.companyId, child.companyId), eq(heartbeatRuns.agentId, run.agentId),
      inArray(heartbeatRuns.status, ["scheduled_retry", "queued"]), isNull(heartbeatRuns.startedAt),
      automaticChildModelReason,
      sql`${sourceRunIdentity} = ${run.id}`,
      sql`(${heartbeatRuns.nativeIssueId} = ${child.id} or ${heartbeatRuns.issueId} = ${child.id} or ${heartbeatRuns.contextSnapshot}->>'issueId' = ${child.id} or ${heartbeatRuns.contextSnapshot}->>'taskId' = ${child.id})`,
      sql`coalesce(${heartbeatRuns.contextSnapshot}->>'followUpRequested', 'false') <> 'true'`,
      sql`coalesce(${heartbeatRuns.contextSnapshot}->>'resumeIntent', '') in ('', 'false')`,
      sql`coalesce(jsonb_typeof(${heartbeatRuns.contextSnapshot}->'explicitUserContinuation'), 'null') <> 'object' and coalesce(${heartbeatRuns.contextSnapshot}->>'explicitUserContinuation', 'false') <> 'true'`,
    )).returning({ id: heartbeatRuns.id, wakeupRequestId: heartbeatRuns.wakeupRequestId });
    for (const row of retired) {
      if (row.wakeupRequestId) await tx.update(agentWakeupRequests).set({ status: "skipped", finishedAt: new Date(), error: "child_parent_handoff" }).where(and(eq(agentWakeupRequests.id,row.wakeupRequestId),eq(agentWakeupRequests.companyId,child.companyId)));
      await tx.update(issues).set({executionRunId:null}).where(and(eq(issues.id,child.id),eq(issues.executionRunId,row.id)));
    }
    if (managed) {
      await tx.update(heartbeatRuns).set({
        resultJson: sql`jsonb_set(${heartbeatRuns.resultJson}, '{childRunHandback,state}', '"suppressed_for_managed_task"')`,
      }).where(and(
        eq(heartbeatRuns.id, run.id),
        eq(heartbeatRuns.companyId, run.companyId),
        sql`${heartbeatRuns.resultJson}->'childRunHandback'->>'state' = 'pending'`,
      ));
      return { handled: true as const };
    }
    if (["complete", "cancelled", "failed"].includes(child.status)) return { handled: true as const };
    if (!parent) {
      await tx.update(heartbeatRuns).set({
        resultJson: sql`coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb) || ${JSON.stringify({ childRunHandback: { sourceRunId: run.id, state: "waiting_for_parent_owner" } })}::jsonb`,
      }).where(eq(heartbeatRuns.id, run.id));
      return { handled: true as const };
    }
    const previous = parseObject(parseObject(run.resultJson).childRunHandback);
    if (previous.parentIssueId === parent.id && previous.commentId && previous.sourceRunId === run.id) {
      return { handled: true as const, parent, childId: child.id, runId: run.id, commentId: String(previous.commentId), status: run.status, errorCode: run.errorCode };
    }
    const [comment] = await tx.insert(issueComments).values({
      companyId: parent.companyId, issueId: parent.id, authorType: "system",
      body: run.status === "succeeded"
        ? "A child run succeeded, but its task remains open. Review the result and either send explicit follow-up work or wait. Soma will not automatically rerun the child."
        : `A child run ended with status ${run.status}. Review its authorized result and either send explicit follow-up work or wait. Soma will not automatically rerun the child.`,
      createdByRunId: run.id,
    }).returning({ id: issueComments.id });
    await notifyDeliveryWork(tx, DELIVERY_QUEUES.childHandbacks, run.id);
    const marker = { sourceRunId: run.id, parentIssueId: parent.id, parentAgentId: parent.assigneeAgentId, commentId: comment!.id, outcomeStatus: run.status, state: "pending" };
    await tx.update(heartbeatRuns).set({
      resultJson: sql`coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb) || ${JSON.stringify({ childRunHandback: marker })}::jsonb`,
      updatedAt: new Date(),
    }).where(eq(heartbeatRuns.id, run.id));
    return { handled: true as const, parent, childId: child.id, runId: run.id, commentId: comment!.id, status: run.status, errorCode: run.errorCode };
  });
  if (!prepared) return "not_child";
  if (!("parent" in prepared) || !prepared.parent) return "handled";

  const parent = prepared.parent;
  // Commit the comment before dispatch so the parent can read it immediately.
  // Reacquire the source lock around dispatch; a crash after enqueue is detected
  // by its durable normal wake receipt instead of issuing a second parent turn.
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
    const idempotencyKey = `child-run-handback:${input.runId}`;
    // A receipt for a skipped/failed/cancelled wake does not establish that
    // the terminal outcome was accepted by the parent queue. Match the exact
    // post-terminal comment and outcome, not an earlier progress wake.
    // Native finalization persists its wake before projecting heartbeat status.
    // Accept the existing native intent only when the applied decision's
    // accepted terminal result proves this exact current outcome. This also
    // recognizes pre-upgrade native receipts which lack childRunStatus.
    const acceptedNativeOutcome = and(
      eq(agentWakeupRequests.requestedByActorType, "system"),
      or(eq(agentWakeupRequests.requestedByActorId, "native-status-committer"),
        sql`${agentWakeupRequests.requestedByActorId} like 'native-status-wake-dispatch:%'`),
      exists(tx.select({ id: statusDecisions.id }).from(statusDecisions)
        .innerJoin(workAssessments, and(eq(workAssessments.id, statusDecisions.assessmentId),
          eq(workAssessments.companyId, statusDecisions.companyId)))
        .innerJoin(nativeRunResults, and(eq(nativeRunResults.id, workAssessments.resultId),
          eq(nativeRunResults.companyId, workAssessments.companyId),
          eq(nativeRunResults.runId, workAssessments.runId), eq(nativeRunResults.issueId, workAssessments.issueId)))
        .where(and(eq(statusDecisions.companyId, parent.companyId), eq(statusDecisions.issueId, prepared.childId),
          eq(statusDecisions.runId, input.runId), eq(statusDecisions.applicationState, "applied"),
          eq(nativeRunResults.schemaStatus, "accepted"),
          sql`${statusDecisions.id}::text = ${agentWakeupRequests.payload}->>'nativeDecisionId'`,
          sql`${nativeRunResults.resultJson}->'terminal'->>'runTerminalState' = ${prepared.status}`))),
    );
    const acceptedReceipt = and(
      eq(agentWakeupRequests.companyId, parent.companyId),
      eq(agentWakeupRequests.agentId, parent.assigneeAgentId!),
      eq(agentWakeupRequests.idempotencyKey, idempotencyKey),
      inArray(agentWakeupRequests.status, ["queued", "claimed", "running", "completed", "coalesced", "deferred_issue_execution"]),
      sql`${agentWakeupRequests.payload}->>'commentId' = ${prepared.commentId}`,
      sql`${agentWakeupRequests.payload}->>'childIssueId' = ${prepared.childId}`,
      sql`${agentWakeupRequests.payload}->>'childRunId' = ${input.runId}`,
      or(sql`${agentWakeupRequests.payload}->>'childRunStatus' = ${prepared.status}`, acceptedNativeOutcome),
    );
    const [prior] = await tx.select({ id: agentWakeupRequests.id, status: agentWakeupRequests.status, runId: agentWakeupRequests.runId, requestedByActorId: agentWakeupRequests.requestedByActorId }).from(agentWakeupRequests).where(acceptedReceipt).limit(1);
    const markDelivered = () => tx.update(heartbeatRuns).set({
      resultJson: sql`jsonb_set(coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb), '{childRunHandback,state}', '"dispatched"'::jsonb)`,
      updatedAt: new Date(),
    }).where(eq(heartbeatRuns.id, input.runId));
    if (prior) {
      // A native committer receipt is an intent, not scheduler admission. Its
      // existing dispatcher owns bridging it; never acknowledge or duplicate it.
      if (prior.requestedByActorId === "native-status-committer" && !prior.runId &&
          ["queued", "claimed"].includes(prior.status)) return;
      await markDelivered();
      return;
    }
    // Access may change after the notification commits. Re-resolve both the
    // child audience and the current management owner before privileged delivery.
    const target = await resolveChildRunParent(tx, { id: input.runId, companyId: parent.companyId });
    const current = target?.parent;
    if (current?.id !== parent.id || !current?.assigneeAgentId || current.assigneeAgentId !== parent.assigneeAgentId || ["complete", "cancelled", "inbox"].includes(current.status)) {
      await tx.update(heartbeatRuns).set({
        resultJson: sql`jsonb_set(coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb), '{childRunHandback,state}', '"waiting_for_parent_owner"'::jsonb)`,
        updatedAt:new Date(),
      }).where(eq(heartbeatRuns.id,input.runId));
      return;
    }
    await input.enqueueWakeup(current.assigneeAgentId, {
      source: "automation", triggerDetail: "system", reason: "issue_commented", idempotencyKey,
      requestedByActorType: "system", requestedByActorId: null,
      payload: { issueId: current.id, commentId: prepared.commentId, childIssueId: prepared.childId, childRunId: input.runId, childRunStatus: prepared.status, childRunErrorCode: prepared.errorCode },
      contextSnapshot: { issueId: current.id, taskId: current.id, wakeCommentId: prepared.commentId, childIssueId: prepared.childId, childRunId: input.runId, childRunStatus: prepared.status, childRunErrorCode: prepared.errorCode, source: "issue.child_run_handback" },
      issueStateGuard: { statuses: [current.status], assigneeAgentId: current.assigneeAgentId },
    });
    const [receipt] = await tx.select({id:agentWakeupRequests.id}).from(agentWakeupRequests).where(acceptedReceipt).limit(1);
    if (receipt) await markDelivered();
  });
  return "handled";
}

/** Startup repair of old parked child model successor rows; never dispatches a child. */
export async function reconcileParkedChildHandbacks(
  db: Db, enqueueWakeup: ChildRunHandbackWake, reviewedHandbackPredecessorRunId?: string,
) {
  let inspected = 0;
  let handled = 0;
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (;;) {
    // Advance across roots, malformed lineage and preserved explicit follows,
    // not only the rows handback retires; none may starve a later child.
    const parked = await db.select({ id: heartbeatRuns.id, companyId: heartbeatRuns.companyId,
      context: heartbeatRuns.contextSnapshot, retryOfRunId: heartbeatRuns.retryOfRunId })
      .from(heartbeatRuns).where(and(
        inArray(heartbeatRuns.status, ["scheduled_retry", "queued"]),
        isNull(heartbeatRuns.startedAt), automaticChildModelReason,
        cursor ? gt(heartbeatRuns.id, cursor) : undefined,
      )).orderBy(asc(heartbeatRuns.id)).limit(200);
    if (!parked.length) break;
    inspected += parked.length;
    cursor = parked[parked.length - 1]!.id;
    for (const row of parked) {
      const runId = row.retryOfRunId ?? text(parseObject(row.context).retryOfRunId);
      if (!runId || !/^[0-9a-f-]{36}$/i.test(runId) || seen.has(runId)) continue;
      seen.add(runId);
      const [source] = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.id, runId), eq(heartbeatRuns.companyId, row.companyId))).limit(1);
      if (source && await handBackChildRun(db, { runId, enqueueWakeup }) === "handled") handled += 1;
    }
  }
  await reconcileSavedWorkspaceHandbacks(db, enqueueWakeup, { reviewedHandbackPredecessorRunId });
  return { inspected, handled };
}

/** Mechanical delivery recovery only: a parent event, never another child run. */
export async function deliverPendingChildHandbacks(
  db: Db,
  enqueueWakeup: ChildRunHandbackWake,
  dispatchNativeStatusWakeups?: (input: { companyId: string; idempotencyKey: string }) => Promise<unknown>,
) {
  const pending = await db.select({id:heartbeatRuns.id, companyId:heartbeatRuns.companyId}).from(heartbeatRuns).where(and(
    inArray(heartbeatRuns.status,["succeeded","failed","timed_out","interrupted","cancelled"]),
    sql`${heartbeatRuns.resultJson}->'childRunHandback'->>'state' = 'pending'`,
  )).limit(200);
  let handled = 0;
  for (const row of pending) {
    if (dispatchNativeStatusWakeups) {
      // Exact intent only: scheduler-off recovery must not admit unrelated roots.
      await dispatchNativeStatusWakeups({ companyId: row.companyId, idempotencyKey: `child-run-handback:${row.id}` });
    }
    if (await handBackChildRun(db,{runId:row.id,enqueueWakeup}) === "handled") handled += 1;
  }
  await reconcileSavedWorkspaceHandbacks(db, enqueueWakeup, { approvalReleaseOnly: true });
  return {inspected:pending.length,handled};
}
