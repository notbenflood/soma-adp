import { createHash } from "node:crypto";
import { activityLog, agentWakeupRequests, heartbeatRuns, issues, type Db } from "@paperclipai/db";
import { isUuidLike } from "@paperclipai/shared";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { parseObject } from "../adapters/utils.js";
import { conflict, notFound, unprocessable } from "../errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "./activity-log.js";
import { assertManagerTaskReviewer, assertTaskEvidenceRevisions } from "./manager-task-lifecycle.js";
import { getManagedTaskParent } from "./manager-task-scope.js";
import { TASK_RESULT_READY_ACTION } from "./task-status-reconciliation.js";

const correctionAction = "issue.result_correction_requested";
const correctionWakeReason = "issue_result_correction_requested";
const flagAction = "issue.session_reuse_flagged";
const clearAction = "issue.session_reuse_flag_cleared";
const decisionBase = {
  requestId: z.string().uuid(),
  expectedStatusVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  reason: z.string().trim().min(1).max(4_000),
};

export const managerTaskSessionDecisionSchema = z.discriminatedUnion("action", [
  z.object({
    ...decisionBase,
    action: z.literal("flag"),
    sourceRunId: z.string().uuid(),
    evidenceRevisionIds: z.array(z.string().uuid()).min(1).max(12)
      .refine(ids => new Set(ids).size === ids.length, "Evidence revisions must be distinct"),
  }).strict(),
  z.object({ ...decisionBase, action: z.literal("clear"), flagActivityId: z.string().uuid() }).strict(),
]);

type TaskScope = { companyId: string; issueId: string; agentId: string };
type SessionQueries = Pick<Db, "select">;
type NativeCorrection = {
  activityId: string;
  session: "fresh" | "resume";
  submissionRunId: string | null;
  submittedSessionId: string | null;
};

function uuid(value: unknown) {
  return typeof value === "string" && isUuidLike(value) ? value : null;
}

function sessionKey(id: string) {
  return createHash("sha256").update(id).digest("hex");
}

function activityScope(scope: Pick<TaskScope, "companyId" | "issueId">) {
  return and(eq(activityLog.companyId, scope.companyId),
    eq(activityLog.entityType, "issue"), eq(activityLog.entityId, scope.issueId));
}

function sourceRunScope(scope: TaskScope) {
  return and(eq(heartbeatRuns.companyId, scope.companyId), eq(heartbeatRuns.agentId, scope.agentId),
    sql`coalesce(${heartbeatRuns.nativeIssueId}::text, ${heartbeatRuns.issueId}::text,
      nullif(${heartbeatRuns.contextSnapshot}->>'issueId', ''), nullif(${heartbeatRuns.contextSnapshot}->>'taskId', '')) = ${scope.issueId}`);
}

async function readSourceRun(db: SessionQueries, scope: TaskScope, runId: string) {
  const [run] = await db.select({ sessionIdAfter: heartbeatRuns.sessionIdAfter })
    .from(heartbeatRuns).where(and(eq(heartbeatRuns.id, runId), sourceRunScope(scope))).limit(1);
  return run ?? null;
}

/** A correction's mode and source come from the server's durable intent and exact submission. */
export async function readManagerTaskCorrectionDirective(db: Db, scope: TaskScope, context: Record<string, unknown>): Promise<NativeCorrection | null> {
  const record = parseObject(context.taskRecord);
  const intentId = uuid(context.nativeStatusWakeIntentId);
  const activityId = uuid(record.activityId);
  const version = context.managerTaskStatusVersion;
  if (!intentId || !activityId || record.kind !== "correction" || record.issueId !== scope.issueId ||
    typeof version !== "number" || !Number.isSafeInteger(version)) return null;

  const [correction] = await db.select({ details: activityLog.details }).from(activityLog)
    .innerJoin(issues, and(eq(issues.id, scope.issueId), eq(issues.companyId, scope.companyId),
      eq(issues.assigneeAgentId, scope.agentId), eq(issues.status, "in_progress"),
      isNull(issues.conversationAgentId), isNull(issues.hiddenAt), isNull(issues.harnessKind),
      eq(issues.statusVersion, version), sql`${activityLog.details}->>'statusVersion' = ${String(version)}`))
    .innerJoin(agentWakeupRequests, and(eq(agentWakeupRequests.id, intentId),
      eq(agentWakeupRequests.companyId, scope.companyId), eq(agentWakeupRequests.agentId, scope.agentId),
      eq(agentWakeupRequests.reason, correctionWakeReason), eq(agentWakeupRequests.requestedByActorType, "system"),
      eq(agentWakeupRequests.requestedByActorId, "native-status-committer"),
      eq(agentWakeupRequests.idempotencyKey, `manager-task-correction:${scope.issueId}:${activityId}`),
      sql`${agentWakeupRequests.payload}->'taskRecord' = ${JSON.stringify({ kind: "correction", issueId: scope.issueId, activityId })}::jsonb`))
    .where(and(activityScope(scope), eq(activityLog.id, activityId), eq(activityLog.action, correctionAction))).limit(1);
  const session = correction?.details?.session;
  const submissionId = uuid(correction?.details?.submissionActivityId);
  const submissionVersion = correction?.details?.submissionStatusVersion;
  if (!submissionId || typeof submissionVersion !== "number" || !Number.isSafeInteger(submissionVersion) ||
    (session !== "fresh" && session !== "resume")) return null;

  const [submission] = await db.select({ runId: activityLog.runId }).from(activityLog)
    .where(and(activityScope(scope), eq(activityLog.id, submissionId),
      eq(activityLog.action, TASK_RESULT_READY_ACTION), eq(activityLog.agentId, scope.agentId),
      sql`${activityLog.details}->>'statusVersion' = ${String(submissionVersion)}`)).limit(1);
  if (!submission) return null;
  const source = session === "resume" && submission.runId ? await readSourceRun(db, scope, submission.runId) : null;
  return { activityId, session, submissionRunId: submission.runId, submittedSessionId: source?.sessionIdAfter ?? null };
}

async function readActiveFlag(db: SessionQueries, scope: TaskScope, condition: ReturnType<typeof sql>) {
  const [flag] = await db.select({ id: activityLog.id }).from(activityLog).where(and(
    activityScope(scope), eq(activityLog.action, flagAction),
    sql`${activityLog.details}->>'workerAgentId' = ${scope.agentId}`, condition,
    sql`not exists (select 1 from activity_log clearance where clearance.company_id = ${scope.companyId}
      and clearance.entity_type = 'issue' and clearance.entity_id = ${scope.issueId}
      and clearance.action = ${clearAction} and clearance.details->>'flagActivityId' = ${activityLog.id}::text)`,
  )).limit(1);
  return flag ?? null;
}

export async function isManagerTaskSessionExcluded(db: SessionQueries, scope: TaskScope, sessionIds: readonly (string | null | undefined)[]) {
  const keys = [...new Set(sessionIds.filter((id): id is string => Boolean(id)).map(sessionKey))];
  return keys.length > 0 && Boolean(await readActiveFlag(db, scope,
    inArray(sql<string>`${activityLog.details}->>'sessionKey'`, keys)));
}

/** An earlier turn may settle its run history after a correction; its task session slot must stay current. */
export async function isManagerTaskSessionWriteSuperseded(db: SessionQueries, scope: TaskScope, runId: string) {
  const isSubmittedRun = sql`exists (
    select 1 from activity_log result where result.company_id = ${scope.companyId}
      and result.entity_type = 'issue' and result.entity_id = ${scope.issueId}
      and result.action = ${TASK_RESULT_READY_ACTION} and result.run_id = ${runId}::uuid
      and result.id::text = ${activityLog.details}->>'submissionActivityId'
  )`;
  const [newerCorrection] = await db.select({ superseded: sql<boolean>`not (
    ${activityLog.details}->>'session' = 'resume' and ${isSubmittedRun} and not exists (
      select 1 from heartbeat_runs successor where successor.company_id = ${scope.companyId}
        and successor.agent_id = ${scope.agentId} and successor.issue_id = ${scope.issueId}::uuid
        and successor.id <> ${runId}::uuid
        and successor.started_at > ${activityLog.createdAt}
    ))` }).from(activityLog)
    .innerJoin(heartbeatRuns, and(eq(heartbeatRuns.id, runId), sourceRunScope(scope),
      sql`(${activityLog.createdAt} >= ${heartbeatRuns.createdAt} or ${isSubmittedRun})`))
    .where(and(activityScope(scope), eq(activityLog.action, correctionAction)))
    .orderBy(desc(activityLog.createdAt)).limit(1);
  return newerCorrection != null && newerCorrection.superseded !== false;
}

export async function recordManagerTaskSessionDecision(db: Db, input: {
  companyId: string;
  issueId: string;
  actor: { type: "agent" | "board"; id: string; agentId?: string | null; runId?: string | null };
  decision: z.infer<typeof managerTaskSessionDecisionSchema>;
}) {
  const { companyId, issueId, actor, decision } = input;
  const actorType = actor.type === "board" ? "user" : "agent";
  const fingerprint = createHash("sha256").update(JSON.stringify(decision)).digest("hex");
  const publications: ActivityPublication[] = [];
  const receipt = await db.transaction(async tx => {
    const taskDb = tx as unknown as Db;
    const [task] = await tx.select().from(issues).where(and(eq(issues.companyId, companyId),
      eq(issues.id, issueId))).for("update");
    if (!task || task.hiddenAt || task.harnessKind) throw notFound("Task not found");
    const parent = await getManagedTaskParent(taskDb, task);
    if (!parent || !task.assigneeAgentId) throw unprocessable("Task has no managed Worker session");
    assertManagerTaskReviewer(parent, actor);
    const scope = { companyId, issueId, agentId: task.assigneeAgentId };
    const [prior] = await tx.select({ id: activityLog.id, action: activityLog.action, actorId: activityLog.actorId,
      actorType: activityLog.actorType, details: activityLog.details }).from(activityLog).where(and(
        activityScope(scope), inArray(activityLog.action, [flagAction, clearAction]),
        sql`${activityLog.details}->>'requestId' = ${decision.requestId}`,
      )).limit(1);
    if (prior) {
      if (prior.actorId !== actor.id || prior.actorType !== actorType || prior.details?.requestFingerprint !== fingerprint) {
        throw conflict("The request ID was already used for another session decision");
      }
      return { activityId: prior.id, action: prior.action };
    }
    if (task.statusVersion !== decision.expectedStatusVersion) throw conflict("Task changed before the session decision");

    const details = { ...decision, requestFingerprint: fingerprint, workerAgentId: scope.agentId };
    let flagDetails: { sessionKey?: string } = {};
    if (decision.action === "flag") {
      const source = await readSourceRun(tx, scope, decision.sourceRunId);
      if (!source?.sessionIdAfter) throw unprocessable("Source run must identify a recorded session on this Worker task");
      await assertTaskEvidenceRevisions(taskDb, task, decision.evidenceRevisionIds);
      flagDetails = { sessionKey: sessionKey(source.sessionIdAfter) };
      if (await isManagerTaskSessionExcluded(tx, scope, [source.sessionIdAfter])) {
        throw conflict("This task session is already flagged against reuse");
      }
    } else if (!await readActiveFlag(tx, scope, eq(activityLog.id, decision.flagActivityId))) {
      throw conflict("The session flag is unavailable or already cleared");
    }
    const action = decision.action === "flag" ? flagAction : clearAction;
    const activity = await logActivity(taskDb, { companyId, actorType, actorId: actor.id,
      agentId: actor.agentId, runId: actor.runId, action, entityType: "issue", entityId: issueId,
      details: { ...details, ...flagDetails },
    }, publications);
    return { activityId: activity.id, action };
  });
  for (const publication of publications) publishActivity(publication);
  return receipt;
}
