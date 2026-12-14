import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  activityLog,
  documents,
  documentRevisions,
  issueDocuments,
  issuePlanDecompositions,
  issues,
  type Db,
} from "@soma-adp/db";
import {
  isUuidLike,
  taskAcceptanceCriterionSchema,
  taskCheckKindSchema,
  taskCheckReportsSchema,
  type TaskAcceptanceCriterion,
  type TaskCheckRequirement,
} from "@soma-adp/shared";
import { parseObject } from "../adapters/utils.js";
import { redactQuarantinedBodyForHigherTrust } from "./source-trust.js";
import { TASK_RESULT_READY_ACTION } from "./task-status-reconciliation.js";
import { getApprovedTaskPlan, taskMarkdownSections, type TaskPlanRevisionRef } from "./task-plan-context.js";

const ASSIGNMENT_ISSUED = "issue.assignment_issued";
const RESULT_ACCEPTED = "issue.result_accepted";
const CORRECTION_REQUESTED = "issue.result_correction_requested";
const BLOCKED = "issue.blocked";

type TaskScope = {
  db: Pick<Db, "select">;
  companyId: string;
  issueId: string;
  exposeLowTrustRaw?: boolean;
};

export type TaskRecordWake = {
  kind: "review" | "blocked" | "correction";
  issueId: string;
  activityId: string;
};

export type IssuedTaskAssignment = {
  revisionId: string;
  plan: TaskPlanRevisionRef | null;
  outcome: string | null;
  scopeAndConstraints: string | null;
  startingPoint: string | null;
  acceptanceChecks: string[];
  requiredChecks: TaskCheckRequirement[];
};

export function taskCheckRequirements(criteria: readonly TaskAcceptanceCriterion[]): TaskCheckRequirement[] {
  return criteria.map((criterion, index) => ({
    checkIndex: index + 1,
    description: typeof criterion === "string" ? criterion : criterion.description,
    kind: typeof criterion === "string" ? null : criterion.kind,
  }));
}

export function readTaskRecordWake(context: Record<string, unknown>): TaskRecordWake | null {
  const record = parseObject(context.taskRecord);
  if (context.taskRecord === undefined) {
    const issueId = uuid(context.completedChildIssueId);
    const activityId = uuid(context.childResultActivityId);
    return issueId && activityId ? { kind: "review", issueId, activityId } : null;
  }
  const { kind } = record;
  const issueId = uuid(record.issueId);
  const activityId = uuid(record.activityId);
  if (kind !== "review" && kind !== "blocked" && kind !== "correction") return null;
  return issueId && activityId ? { kind, issueId, activityId } : null;
}

function uuid(value: unknown) {
  return typeof value === "string" && isUuidLike(value) ? value.trim() : null;
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

function strings(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => text(item) !== null) : [];
}

function planRef(value: unknown): TaskPlanRevisionRef | null {
  const ref = parseObject(value);
  const issueId = uuid(ref.issueId);
  const revisionId = uuid(ref.revisionId);
  return issueId && revisionId ? { issueId, revisionId } : null;
}

function taskActivityScope(input: TaskScope) {
  return and(
    eq(activityLog.companyId, input.companyId),
    eq(activityLog.entityType, "issue"),
    eq(activityLog.entityId, input.issueId),
  );
}

function withoutEmbeddedChecks(body: string | null) {
  if (!body) return null;
  const sections = taskMarkdownSections(body, ["Acceptance Criteria", "Acceptance Checks"]);
  return sections.reduce((scope, section) => scope.replace(section, ""), body).trim() || null;
}

export async function resolveIssuedTaskAssignment(input: TaskScope & {
  revisionId?: string;
}): Promise<IssuedTaskAssignment | null> {
  const { db, companyId, issueId, revisionId } = input;
  if (revisionId !== undefined && !uuid(revisionId)) return null;
  const [issued] = await db.select({ id: activityLog.id, details: activityLog.details })
    .from(activityLog).where(and(
      taskActivityScope(input),
      eq(activityLog.action, ASSIGNMENT_ISSUED),
      revisionId === undefined ? undefined : eq(activityLog.id, revisionId),
    )).orderBy(desc(activityLog.createdAt), desc(activityLog.id)).limit(1);
  if (issued) {
    const details = parseObject(issued.details);
    const acceptanceChecks = strings(details.acceptanceChecks);
    const kinds = Array.isArray(details.acceptanceCheckKinds) ? details.acceptanceCheckKinds : [];
    const requiredChecks = taskCheckRequirements(acceptanceChecks.map((description, index) => {
      const kind = taskCheckKindSchema.safeParse(kinds[index]).data;
      return kind ? { description, kind } : description;
    }));
    return {
      revisionId: issued.id,
      plan: planRef(details.plan),
      outcome: text(details.outcome),
      scopeAndConstraints: acceptanceChecks.length
        ? withoutEmbeddedChecks(text(details.scopeAndConstraints)) : text(details.scopeAndConstraints),
      startingPoint: text(details.startingPoint),
      acceptanceChecks,
      requiredChecks,
    };
  }
  const decomposition = issuePlanDecompositions;
  const [batch] = await db.select({
    id: decomposition.id,
    sourceIssueId: decomposition.sourceIssueId,
    planRevisionId: decomposition.acceptedPlanRevisionId,
    children: decomposition.requestedChildren,
    childIds: decomposition.childIssueIds,
  }).from(decomposition).innerJoin(issues, and(
    eq(issues.id, issueId),
    eq(issues.companyId, companyId),
    eq(issues.parentId, decomposition.sourceIssueId),
  )).where(and(
    eq(decomposition.companyId, companyId),
    sql`${decomposition.childIssueIds} ? ${issueId}`,
    revisionId === undefined ? undefined : eq(decomposition.id, revisionId),
  )).orderBy(desc(decomposition.createdAt), desc(decomposition.id)).limit(1);
  if (!batch || !Array.isArray(batch.childIds) || !Array.isArray(batch.children)) return null;
  const child = parseObject(batch.children[batch.childIds.indexOf(issueId)]);
  if (!Object.keys(child).length) return null;
  const requiredChecks = taskCheckRequirements(Array.isArray(child.acceptanceCriteria)
    ? child.acceptanceCriteria.flatMap(value => {
        if (typeof value === "string") return value.trim() ? [value] : [];
        const criterion = taskAcceptanceCriterionSchema.safeParse(value);
        return criterion.success ? [criterion.data] : [];
      })
    : []);
  const acceptanceChecks = requiredChecks.map(check => check.description);
  const description = text(child.description);
  return {
    revisionId: batch.id,
    plan: { issueId: batch.sourceIssueId, revisionId: batch.planRevisionId },
    outcome: text(child.title),
    scopeAndConstraints: acceptanceChecks.length ? withoutEmbeddedChecks(description) : description,
    startingPoint: null,
    acceptanceChecks,
    requiredChecks,
  };
}

export async function readTaskEvidenceRevisions(input: TaskScope & {
  revisionIds: readonly string[];
}) {
  const revisionIds = [...new Set(input.revisionIds)];
  if (revisionIds.length === 0 || revisionIds.length > 20 || revisionIds.some(id => !uuid(id))) return [];
  const rows = await input.db.select({
    id: documentRevisions.id,
    documentId: documents.id,
    key: issueDocuments.key,
    title: documentRevisions.title,
    body: documentRevisions.body,
    format: documentRevisions.format,
    number: documentRevisions.revisionNumber,
    authorAgentId: documentRevisions.createdByAgentId,
    sourceTrust: documents.sourceTrust,
  }).from(issueDocuments).innerJoin(documents, and(
    eq(documents.id, issueDocuments.documentId),
    eq(documents.companyId, input.companyId),
  )).innerJoin(documentRevisions, and(
    eq(documentRevisions.documentId, documents.id),
    eq(documentRevisions.companyId, input.companyId),
  )).where(and(
    eq(issueDocuments.companyId, input.companyId),
    eq(issueDocuments.issueId, input.issueId),
    inArray(documentRevisions.id, revisionIds),
  ));
  const byId = new Map(rows.map(row => [row.id, row]));
  return revisionIds.flatMap(id => {
    const row = byId.get(id);
    return row ? [input.exposeLowTrustRaw ? row : redactQuarantinedBodyForHigherTrust(row)] : [];
  });
}

async function readTaskActivity(input: TaskScope, activityId: string, action: string) {
  const [row] = await input.db.select().from(activityLog).where(and(
    taskActivityScope(input),
    eq(activityLog.id, activityId),
    eq(activityLog.action, action),
  )).limit(1);
  return row ?? null;
}

async function readTaskResult(input: TaskScope, activityId: string) {
  const receipt = await readTaskActivity(input, activityId, TASK_RESULT_READY_ACTION);
  if (!receipt) return null;
  const assignmentRevisionId = uuid(receipt.details?.assignmentRevisionId);
  const evidenceIds = strings(receipt.details?.evidenceRevisionIds);
  const [assignment, evidence] = await Promise.all([
    assignmentRevisionId ? resolveIssuedTaskAssignment({ ...input, revisionId: assignmentRevisionId }) : null,
    readTaskEvidenceRevisions({ ...input, revisionIds: evidenceIds }),
  ]);
  const plan = receipt.details && Object.hasOwn(receipt.details, "plan")
    ? planRef(receipt.details.plan) : assignment?.plan ?? null;
  return {
    activityId,
    statusVersion: receipt.details?.statusVersion,
    agentId: receipt.agentId,
    runId: receipt.runId,
    assignmentRevisionId,
    artifactRevisionId: uuid(receipt.details?.artifactRevisionId),
    checks: taskCheckReportsSchema.safeParse(receipt.details?.checks).data ?? [],
    assignment,
    planReference: plan,
    plan: plan ? await getApprovedTaskPlan({ ...input, ...plan }) : null,
    handoff: evidence.find(item => item.id === evidenceIds[0]) ?? null,
    evidence: evidence.map(({ id, key, title, number }) => ({ id, key, title, number })),
  };
}

export async function readAcceptedTaskResult(input: TaskScope) {
  const [verdict] = await input.db.select({
    id: activityLog.id,
    details: activityLog.details,
  }).from(activityLog).innerJoin(issues, and(
    eq(issues.companyId, input.companyId),
    eq(issues.id, input.issueId),
    eq(issues.status, "complete"),
    sql`${issues.statusVersion}::text = ${activityLog.details}->>'statusVersion'`,
  )).where(and(
    taskActivityScope(input),
    eq(activityLog.action, RESULT_ACCEPTED),
    isNull(issues.hiddenAt),
    isNull(issues.harnessKind),
  )).orderBy(desc(activityLog.createdAt), desc(activityLog.id)).limit(1);
  if (!verdict) return null;
  const submissionId = uuid(verdict?.details?.submissionActivityId);
  const result = submissionId ? await readTaskResult(input, submissionId) : null;
  if (!result?.handoff) return null;
  const verification = taskCheckReportsSchema.safeParse(verdict.details?.verification).data ?? [];
  const originalEvidence = new Set(result.evidence.map(evidence => evidence.id));
  const addedEvidence = await readTaskEvidenceRevisions({
    ...input,
    revisionIds: verification.flatMap(check =>
      check.evidenceRevisionId && !originalEvidence.has(check.evidenceRevisionId) ? [check.evidenceRevisionId] : []),
  });
  return {
    verdictId: verdict.id,
    result,
    verification,
    verificationEvidence: addedEvidence.map(({ id, key, title, number }) => ({ id, key, title, number })),
  };
}

export async function readTaskCheckpoint(input: TaskScope & {
  agentId: string;
  wake: TaskRecordWake | null;
}) {
  const { db, companyId, issueId, agentId, wake } = input;
  const sourceId = wake?.issueId ?? issueId;
  const correction = wake === null || wake.kind === "correction";
  if (correction !== (sourceId === issueId)) return null;
  const source = { ...input, issueId: sourceId };
  const task = await db.select({
    title: issues.title,
    identifier: issues.identifier,
    status: issues.status,
    statusVersion: issues.statusVersion,
    assigneeAgentId: issues.assigneeAgentId,
  }).from(issues).where(and(
    eq(issues.companyId, companyId),
    eq(issues.id, sourceId),
    isNull(issues.conversationAgentId),
    isNull(issues.hiddenAt),
    isNull(issues.harnessKind),
    correction ? eq(issues.assigneeAgentId, agentId) : eq(issues.parentId, issueId),
  )).limit(1).then(rows => rows[0] ?? null);
  if (!task) return null;
  if (!correction) {
    const [owner] = await db.select({ id: issues.id }).from(issues).where(and(
      eq(issues.companyId, companyId),
      eq(issues.id, issueId),
      eq(issues.assigneeAgentId, agentId),
    )).limit(1);
    if (!owner) return null;
  }
  const label = task.identifier ?? task.title;
  if (wake?.kind === "review") {
    if (task.status !== "ready_for_review") return null;
    const result = await readTaskResult(source, wake.activityId);
    if (!result || result.agentId !== task.assigneeAgentId || result.statusVersion !== task.statusVersion) return null;
    return { kind: "review" as const, issueId: sourceId, label, result };
  }
  if (wake?.kind === "blocked") {
    if (task.status !== "blocked") return null;
    const event = await readTaskActivity(source, wake.activityId, BLOCKED);
    if (!event || event.details?.statusVersion !== task.statusVersion) return null;
    return {
      kind: "blocked" as const,
      issueId: sourceId,
      label,
      activityId: event.id,
      action: text(parseObject(event.details?.unblockDescriptor).action),
      summary: text(event.details?.summary),
    };
  }
  if (["ready_for_review", "complete", "cancelled", "failed"].includes(task.status)) return null;
  const [event] = await db.select().from(activityLog).where(and(
    taskActivityScope(source),
    eq(activityLog.action, CORRECTION_REQUESTED),
    sql`not exists (
      select 1 from activity_log newer
      where newer.company_id = ${companyId} and newer.entity_type = 'issue' and newer.entity_id = ${issueId}
        and newer.action = ${TASK_RESULT_READY_ACTION}
        and newer.created_at > ${activityLog.createdAt}
    )`,
  )).orderBy(desc(activityLog.createdAt), desc(activityLog.id)).limit(1);
  if (!event || (wake && (event.id !== wake.activityId || event.details?.statusVersion !== task.statusVersion))) return null;
  const submissionId = uuid(event.details?.submissionActivityId);
  const result = submissionId ? await readTaskResult(source, submissionId) : null;
  if (!result) return null;
  return {
    kind: "correction" as const,
    issueId: sourceId,
    label,
    activityId: event.id,
    correction: text(event.details?.correction),
    checkToRerun: text(event.details?.checkToRerun),
    result,
  };
}

export type TaskCheckpoint = NonNullable<Awaited<ReturnType<typeof readTaskCheckpoint>>>;
export type AcceptedTaskResult = NonNullable<Awaited<ReturnType<typeof readAcceptedTaskResult>>>;
