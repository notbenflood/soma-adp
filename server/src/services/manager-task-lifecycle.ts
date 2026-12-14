import { createHash } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { activityLog, documentRevisions, heartbeatRuns, issueDocuments, issues, type Db } from "@soma-adp/db";
import { z } from "zod";
import { taskCheckReportsSchema } from "@soma-adp/shared";
import { parseObject } from "../adapters/utils.js";
import { conflict, forbidden, unprocessable } from "../errors.js";
import type { ReviewScope } from "./manager-task-scope.js";
import { getApprovedTaskPlan } from "./task-plan-context.js";
import { resolveIssuedTaskAssignment } from "./task-record-context.js";
import { TASK_RESULT_READY_ACTION } from "./task-status-reconciliation.js";
import { managerReviewCheckNumbersMatchAssignment } from "./manager-task-evidence.js";

const statusVersion = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const evidenceRevisionIds = z.array(z.string().uuid()).min(1).max(12)
  .refine(ids => new Set(ids).size === ids.length, "Evidence revisions must be distinct");
const explanation = z.string().trim().min(1).max(4_000);

export const managerTaskSubmissionSchema = z.object({
  expectedStatusVersion: statusVersion,
  assignmentRevisionId: z.string().uuid(),
  evidenceRevisionIds,
  artifactRevisionId: z.string().uuid().optional(),
  checks: taskCheckReportsSchema.optional(),
}).strict();

const reviewRequest = z.object({
  requestId: z.string().uuid(),
  expectedStatusVersion: statusVersion,
});
const submissionActivityId = z.string().uuid();
export const managerTaskReviewSchema = z.discriminatedUnion("action", [
  reviewRequest.extend({ action: z.literal("start"), submissionActivityId }).strict(),
  reviewRequest.extend({
    action: z.literal("accept"), submissionActivityId, verification: taskCheckReportsSchema.optional(),
  }).strict(),
  reviewRequest.extend({
    action: z.literal("return_for_correction"),
    submissionActivityId,
    correction: explanation,
    checkToRerun: explanation,
    session: z.enum(["resume", "fresh"]),
  }).strict(),
  reviewRequest.extend({ action: z.literal("cancel"), submissionActivityId: submissionActivityId.optional(), reason: explanation }).strict(),
  reviewRequest.extend({ action: z.literal("fail"), submissionActivityId: submissionActivityId.optional(), reason: explanation }).strict(),
]);

export const managerTaskInvestigationSchema = reviewRequest.extend({
  submissionActivityId: submissionActivityId.optional(),
  expected: explanation,
  observed: explanation,
  evidenceRevisionIds,
  reason: explanation,
}).strict();

export type ManagerTaskReview = z.infer<typeof managerTaskReviewSchema>;
export type ManagerTaskSubmission = z.infer<typeof managerTaskSubmissionSchema>;
type Task = typeof issues.$inferSelect;
export function isManagerTaskReviewer(
  parent: ReviewScope,
  actor: { type: "agent" | "board"; agentId?: string | null },
) {
  return actor.type === "board" || (Boolean(actor.agentId) && actor.agentId === parent.assigneeAgentId &&
    (parent.ownerRole === "manager" || parent.ownerRole === "ceo"));
}

export function assertManagerTaskReviewer(
  parent: ReviewScope,
  actor: Parameters<typeof isManagerTaskReviewer>[1],
) {
  if (!isManagerTaskReviewer(parent, actor)) {
    throw forbidden("Only the accountable parent task owner can review this Worker result.");
  }
}

export async function assertTaskEvidenceRevisions(
  db: Pick<Db, "select">,
  task: Pick<Task, "companyId" | "id">,
  revisionIds: string[],
) {
  const revisions = await db.select({
    id: documentRevisions.id,
    documentId: documentRevisions.documentId,
    key: issueDocuments.key,
    createdByAgentId: documentRevisions.createdByAgentId,
    createdByRunId: documentRevisions.createdByRunId,
  }).from(documentRevisions).innerJoin(issueDocuments, and(
    eq(issueDocuments.documentId, documentRevisions.documentId),
    eq(issueDocuments.companyId, documentRevisions.companyId),
  )).where(and(
    eq(issueDocuments.issueId, task.id),
    eq(documentRevisions.companyId, task.companyId),
    inArray(documentRevisions.id, revisionIds),
  )).for("share");
  const byId = new Map(revisions.map(revision => [revision.id, revision]));
  return revisionIds.map(id => {
    const revision = byId.get(id);
    if (!revision) throw unprocessable("Evidence revisions must belong to this task.");
    return revision;
  });
}

export async function resolveManagedSubmissionDetails(db: Db, task: Task, submission: ManagerTaskSubmission, runId: string | null) {
  if (!runId || !task.assigneeAgentId) throw conflict("Only the current Worker run can submit this result.");
  const [run] = await db.select({ context: heartbeatRuns.contextSnapshot }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.id, runId),
    eq(heartbeatRuns.companyId, task.companyId),
    eq(heartbeatRuns.agentId, task.assigneeAgentId),
    sql`coalesce(${heartbeatRuns.nativeIssueId}::text, ${heartbeatRuns.issueId}::text,
      ${heartbeatRuns.contextSnapshot}->>'issueId', ${heartbeatRuns.contextSnapshot}->>'taskId') = ${task.id}`,
  )).limit(1);
  const binding = parseObject(run?.context?.paperclipTaskRecordBinding);
  const assignment = await resolveIssuedTaskAssignment({ db, companyId: task.companyId, issueId: task.id });
  if (!assignment || assignment.revisionId !== submission.assignmentRevisionId ||
      binding.assignmentRevisionId !== assignment.revisionId) {
    throw conflict("The result must refer to the current issued assignment.");
  }
  const planRef = z.object({ issueId: z.string().uuid(), revisionId: z.string().uuid() }).nullable().safeParse(binding.plan);
  if (!planRef.success || (planRef.data && (
    (planRef.data.issueId !== task.parentId && planRef.data.issueId !== task.id) ||
    !await getApprovedTaskPlan({ db, companyId: task.companyId, ...planRef.data })
  ))) {
    throw conflict("The Worker run must reference its exact approved plan revision.");
  }
  const revisions = await assertTaskEvidenceRevisions(db, task, submission.evidenceRevisionIds);
  const [handoff] = revisions;
  if (handoff?.createdByAgentId !== task.assigneeAgentId ||
      (handoff.createdByRunId && handoff.createdByRunId !== runId)) {
    throw unprocessable("The first evidence revision must be the assigned Worker's result handoff.");
  }
  if (submission.artifactRevisionId && !revisions.some(revision =>
    revision.id === submission.artifactRevisionId && revision.documentId !== handoff.documentId)) {
    throw unprocessable("The submitted artifact must be a pinned task revision distinct from the result handoff.");
  }
  if (!managerReviewCheckNumbersMatchAssignment(submission.checks ?? [], assignment)) {
    throw unprocessable("Report only acceptance checks from the exact issued assignment.");
  }
  return {
    previousStatusVersion: task.statusVersion,
    parentIssueId: task.parentId,
    assignmentRevisionId: assignment.revisionId,
    plan: planRef.data,
    originalAssignmentPlan: assignment.plan,
    evidenceRevisionIds: submission.evidenceRevisionIds,
    ...(submission.artifactRevisionId ? { artifactRevisionId: submission.artifactRevisionId } : {}),
    ...(submission.checks ? { checks: submission.checks } : {}),
  };
}

export async function getCurrentManagerTaskSubmission(
  db: Db,
  task: Pick<Task, "id" | "companyId" | "status" | "statusVersion" | "assigneeAgentId" | "parentId">,
) {
  if (task.status !== "ready_for_review" || !task.assigneeAgentId || !task.parentId) return null;
  const [receipt] = await db.select().from(activityLog).where(and(
    eq(activityLog.companyId, task.companyId),
    eq(activityLog.entityType, "issue"),
    eq(activityLog.entityId, task.id),
    eq(activityLog.action, TASK_RESULT_READY_ACTION),
    eq(activityLog.agentId, task.assigneeAgentId),
    sql`${activityLog.details}->>'statusVersion' = ${String(task.statusVersion)}`,
    sql`${activityLog.details}->>'parentIssueId' = ${task.parentId}`,
    sql`jsonb_typeof(${activityLog.details}->'evidenceRevisionIds') = 'array'`,
    sql`not exists (
      select 1 from ${heartbeatRuns} successor
      where successor.company_id = ${task.companyId}
        and coalesce(successor.issue_id::text, successor.native_issue_id::text,
          successor.context_snapshot->>'issueId', successor.context_snapshot->>'taskId') = ${task.id}
        and successor.id is distinct from ${activityLog.runId}
        and successor.started_at > ${activityLog.createdAt}
    )`,
  )).orderBy(desc(activityLog.createdAt), desc(activityLog.id)).limit(1);
  return receipt ?? null;
}

export const managerTaskReviewActions = {
  start: "issue.result_review_started",
  accept: "issue.result_accepted",
  return_for_correction: "issue.result_correction_requested",
  cancel: "issue.result_cancelled",
  fail: "issue.result_failed",
} as const;

export const managerTaskInvestigationAction = "issue.investigation_flagged";
export const managerTaskBlockedAction = "issue.blocked";

export async function getManagerTaskInvestigationSource(db: Db, task: Task) {
  const submission = await getCurrentManagerTaskSubmission(db, task);
  if (submission) return { submissionActivityId: submission.id, sourceRunId: submission.runId };
  const closingAction = task.status === "failed" ? managerTaskReviewActions.fail
    : task.status === "cancelled" ? managerTaskReviewActions.cancel
    : task.status === "complete" ? managerTaskReviewActions.accept : null;
  const [verdict] = closingAction ? await db.select({ details: activityLog.details }).from(activityLog).where(and(
    eq(activityLog.companyId, task.companyId),
    eq(activityLog.entityType, "issue"),
    eq(activityLog.entityId, task.id),
    eq(activityLog.action, closingAction),
    sql`${activityLog.details}->>'statusVersion' = ${String(task.statusVersion)}`,
  )).limit(1) : [];
  return {
    submissionActivityId: verdict?.details?.submissionActivityId ?? null,
    sourceRunId: verdict?.details?.sourceRunId ?? task.executionRunId ?? task.checkoutRunId,
  };
}

export function managerTaskRequestFingerprint(request: z.infer<typeof managerTaskInvestigationSchema> | ManagerTaskReview) {
  // Validation returns the schema's field order independently of JSON key order.
  return createHash("sha256").update(JSON.stringify(request)).digest("hex");
}

export async function getManagerTaskRequestReceipt(
  db: Db,
  task: Pick<Task, "id" | "companyId">,
  requestId: string,
  fingerprint: string,
  actor: { actorType: string; actorId: string },
) {
  const [receipt] = await db.select().from(activityLog).where(and(
    eq(activityLog.companyId, task.companyId),
    eq(activityLog.entityType, "issue"),
    eq(activityLog.entityId, task.id),
    inArray(activityLog.action, [managerTaskInvestigationAction, ...Object.values(managerTaskReviewActions)]),
    sql`${activityLog.details}->>'requestId' = ${requestId}`,
  )).limit(1);
  if (receipt && (receipt.actorType !== actor.actorType || receipt.actorId !== actor.actorId ||
      receipt.details?.requestFingerprint !== fingerprint)) {
    throw conflict("The request ID was already used for another task action.");
  }
  return receipt ?? null;
}
