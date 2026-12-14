import { and, eq, sql } from "drizzle-orm";
import { activityLog, agentWakeupRequests, issues, type Db } from "@soma-adp/db";
import { isUuidLike } from "@soma-adp/shared";
import { parseObject } from "../adapters/utils.js";
import { getManagedTaskParent } from "./manager-task-scope.js";

const checkpointActions = {
  review: "issue.result_ready",
  blocked: "issue.blocked",
  correction: "issue.result_correction_requested",
} as const;

export const managerTaskCorrectionWake = "issue_result_correction_requested";

export async function isCurrentManagerTaskWake(
  db: Db,
  input: {
    companyId: string;
    issueId: string;
    agentId: string;
    context: Record<string, unknown>;
  },
) {
  const { context, companyId, issueId, agentId } = input;
  if (!Object.hasOwn(context, "taskRecord")) return true;
  const { activityId, issueId: sourceIssueId, kind } = parseObject(context.taskRecord);
  const intentId = context.nativeStatusWakeIntentId;
  const version = context.managerTaskStatusVersion;
  if (typeof intentId !== "string" || !isUuidLike(intentId) ||
      typeof activityId !== "string" || !isUuidLike(activityId) ||
      typeof sourceIssueId !== "string" || !isUuidLike(sourceIssueId) ||
      (kind !== "review" && kind !== "blocked" && kind !== "correction") ||
      typeof version !== "number" || !Number.isSafeInteger(version)) return false;

  const reason = kind === "correction" ? managerTaskCorrectionWake : "issue_children_completed";
  const key = kind === "correction"
    ? `manager-task-correction:${issueId}:${activityId}`
    : `manager-task-checkpoint:${issueId}:${sourceIssueId}:${version}:${kind}`;
  const [reference] = await db.select({ issue: issues, activityAgentId: activityLog.agentId })
    .from(issues)
    .innerJoin(activityLog, and(
      eq(activityLog.companyId, issues.companyId),
      eq(activityLog.entityType, "issue"),
      sql`${activityLog.entityId} = ${issues.id}::text`,
      eq(activityLog.id, activityId),
      eq(activityLog.action, checkpointActions[kind]),
      sql`${activityLog.details}->>'statusVersion' = ${String(version)}`,
    ))
    .innerJoin(agentWakeupRequests, and(
      eq(agentWakeupRequests.companyId, issues.companyId),
      eq(agentWakeupRequests.id, intentId),
      eq(agentWakeupRequests.agentId, agentId),
      eq(agentWakeupRequests.reason, reason),
      eq(agentWakeupRequests.idempotencyKey, key),
      eq(agentWakeupRequests.requestedByActorType, "system"),
      eq(agentWakeupRequests.requestedByActorId, "native-status-committer"),
      sql`${agentWakeupRequests.payload}->>'issueId' = ${issueId}`,
      sql`${agentWakeupRequests.payload} #>> '{_paperclipWakeContext,taskRecord,activityId}' = ${activityId}`,
    ))
    .where(and(
      eq(issues.companyId, companyId),
      eq(issues.id, sourceIssueId),
      eq(issues.statusVersion, version),
      eq(issues.status, kind === "review" ? "ready_for_review" : kind === "blocked" ? "blocked" : "in_progress"),
    )).limit(1);
  if (!reference) return false;
  const parent = await getManagedTaskParent(db, reference.issue);
  if (!parent) return false;
  if (kind === "correction") {
    return sourceIssueId === issueId && reference.issue.assigneeAgentId === agentId;
  }
  return parent.id === issueId && parent.assigneeAgentId === agentId &&
    (parent.ownerRole === "manager" || parent.ownerRole === "ceo") &&
    !["inbox", "complete", "cancelled", "failed"].includes(parent.status) &&
    (kind === "blocked" || reference.activityAgentId === reference.issue.assigneeAgentId);
}
