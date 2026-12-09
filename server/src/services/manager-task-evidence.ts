import { and, eq, inArray } from "drizzle-orm";
import { activityLog, documentRevisions, issueDocuments, issues, type Db } from "@paperclipai/db";
import {
  taskCheckReportSchema,
  taskCheckReportsSchema,
  type TaskAcceptanceReview,
  type TaskCheckReport,
  type TaskCheckRequirement,
  type TaskCheckReview,
} from "@paperclipai/shared";
import { z } from "zod";
import type { IssuedTaskAssignment } from "./task-record-context.js";

type Task = Pick<typeof issues.$inferSelect, "companyId" | "id">;
type Submission = Pick<typeof activityLog.$inferSelect, "id" | "createdAt" | "agentId" | "runId" | "details">;
type Reviewer = { actorType: string; actorId: string };
const revisionIdSchema = z.string().uuid();
const evidenceHeader = /^<!-- paperclip-check-evidence (\{[^\r\n]*\}) -->\r?\n/;
const executionEvidenceSchema = z.object({
  artifactRevisionId: revisionIdSchema,
  submissionActivityId: revisionIdSchema.optional(),
  checks: z.array(taskCheckReportSchema.pick({ checkIndex: true, outcome: true, executedCount: true }).strict())
    .min(1).max(20).refine(checks => new Set(checks.map(check => check.checkIndex)).size === checks.length),
}).strict();

export async function readManagerEvidenceRevisions(
  db: Pick<Db, "select">,
  task: Task,
  revisionIds: readonly string[],
  lock: boolean,
) {
  if (!revisionIds.length) return [];
  const query = db.select({
    id: documentRevisions.id,
    documentId: documentRevisions.documentId,
    key: issueDocuments.key,
    body: documentRevisions.body,
    createdByAgentId: documentRevisions.createdByAgentId,
    createdByUserId: documentRevisions.createdByUserId,
    createdByRunId: documentRevisions.createdByRunId,
    createdAt: documentRevisions.createdAt,
  }).from(documentRevisions).innerJoin(issueDocuments, and(
    eq(issueDocuments.documentId, documentRevisions.documentId),
    eq(issueDocuments.companyId, documentRevisions.companyId),
  )).where(and(
    eq(issueDocuments.issueId, task.id),
    eq(documentRevisions.companyId, task.companyId),
    inArray(documentRevisions.id, revisionIds),
  ));
  return lock ? query.for("share") : query;
}

type EvidenceRevision = Awaited<ReturnType<typeof readManagerEvidenceRevisions>>[number];

function executionEvidence(body: string) {
  const header = body.match(evidenceHeader);
  if (!header || !body.slice(header[0].length).trim()) return null;
  try {
    return executionEvidenceSchema.safeParse(JSON.parse(header[1]!)).data ?? null;
  } catch {
    return null;
  }
}

function matchesAuthor(evidence: EvidenceRevision, submission: Submission, reviewer: Reviewer | undefined) {
  if (reviewer) return reviewer.actorType === "agent"
    ? evidence.createdByAgentId === reviewer.actorId
    : reviewer.actorType === "user" && evidence.createdByUserId === reviewer.actorId;
  return !!submission.runId && evidence.createdByRunId === submission.runId &&
    evidence.createdByAgentId === submission.agentId && evidence.createdAt <= submission.createdAt;
}

function requiredMethod(requirement: TaskCheckRequirement) {
  return requirement.kind === "test" ? "execution" : requirement.kind;
}

function reportedMethod(report: TaskCheckReport) {
  if (report.executedCount !== undefined) return "execution";
  return report.method ?? (report.outcome === "not_run" ? "execution" : undefined);
}

function checkState(input: {
  requirement: TaskCheckRequirement;
  report: TaskCheckReport | null;
  artifact: EvidenceRevision | undefined;
  handoff: EvidenceRevision | undefined;
  evidence: EvidenceRevision | undefined;
  submission: Submission;
  reviewer?: Reviewer;
  priorExecution?: boolean;
  priorTestCount?: boolean;
}): TaskCheckReview["state"] {
  const { requirement, report, artifact, handoff, evidence, submission, reviewer, priorExecution, priorTestCount } = input;
  if (!report || !artifact) return "missing";
  if (report.artifactRevisionId !== artifact.id) return "wrong_revision";
  if (report.outcome !== "passed") return report.outcome;
  if (report.executedCount === 0) return "zero_executed";
  const expected = priorExecution ? "execution" : requiredMethod(requirement);
  const reported = reportedMethod(report);
  const method = expected ?? reported;
  if (!method) return "missing";
  if ((reported && reported !== method) || (report.method && report.method !== method)) return "invalid_evidence";
  const output = evidence && executionEvidence(evidence.body);
  const observed = output?.checks.find(check => check.checkIndex === report.checkIndex);
  if (method === "inspection") {
    if (!report.observation) return "missing";
    if (!report.evidenceRevisionId || report.evidenceRevisionId === artifact.id) return "passed";
  }
  if (!report.evidenceRevisionId) return "missing";
  if (!evidence || evidence.documentId === handoff?.documentId || evidence.documentId === artifact.documentId ||
    !matchesAuthor(evidence, submission, reviewer)) return "invalid_evidence";
  if (method === "inspection" && !observed) return "passed";
  if (!output) return "invalid_evidence";
  if (output.artifactRevisionId !== artifact.id ||
    (reviewer && output.submissionActivityId !== submission.id) ||
    (!reviewer && output.submissionActivityId && output.submissionActivityId !== submission.id)) return "wrong_revision";
  if (!observed) return "invalid_evidence";
  if (observed.outcome !== "passed") return observed.outcome;
  if (observed.executedCount === 0) return "zero_executed";
  if (method !== "execution" || report.executedCount !== observed.executedCount) return "invalid_evidence";
  return (requirement.kind === "test" || priorTestCount) && observed.executedCount === undefined
    ? "missing" : "passed";
}

export function evaluateManagerTaskEvidence(input: {
  submission: Submission;
  assignment: IssuedTaskAssignment | null;
  revisions: EvidenceRevision[];
  verification?: { reviewer: Reviewer; reports: TaskCheckReport[] };
}): TaskAcceptanceReview {
  const { submission, assignment, revisions, verification } = input;
  const pinnedIds = z.array(revisionIdSchema).min(1).max(12).safeParse(submission.details?.evidenceRevisionIds).data ?? [];
  const workerReports = taskCheckReportsSchema.safeParse(submission.details?.checks).data ?? [];
  const artifactRevisionId = revisionIdSchema.safeParse(submission.details?.artifactRevisionId).data ?? null;
  const byId = new Map(revisions.map(revision => [revision.id, revision]));
  const handoff = byId.get(pinnedIds[0] ?? "");
  const candidate = artifactRevisionId && pinnedIds.includes(artifactRevisionId) ? byId.get(artifactRevisionId) : undefined;
  const artifact = candidate?.documentId !== handoff?.documentId ? candidate : undefined;
  const byWorker = new Map(workerReports.map(report => [report.checkIndex, report]));
  const byManager = new Map(verification?.reports.map(report => [report.checkIndex, report]));
  const checks: TaskCheckReview[] = (assignment?.requiredChecks ?? []).map(requirement => {
    const managerReport = byManager.get(requirement.checkIndex);
    const workerReport = byWorker.get(requirement.checkIndex) ?? null;
    const workerEvidenceId = workerReport?.evidenceRevisionId;
    const workerEvidence = workerEvidenceId && pinnedIds.includes(workerEvidenceId) ? byId.get(workerEvidenceId) : undefined;
    const common = { requirement, artifact, handoff, submission };
    const workerState = checkState({ ...common, report: workerReport, evidence: workerEvidence });
    const workerOutput = workerEvidence && executionEvidence(workerEvidence.body)?.checks.find(check => check.checkIndex === requirement.checkIndex);
    const report = managerReport ?? workerReport;
    return {
      ...requirement,
      report,
      source: managerReport ? "manager" : report ? "worker" : null,
      state: managerReport ? checkState({
        ...common, report: managerReport, reviewer: verification?.reviewer,
        evidence: managerReport.evidenceRevisionId ? byId.get(managerReport.evidenceRevisionId) : undefined,
        priorExecution: requirement.kind === null && Boolean(workerReport &&
          (reportedMethod(workerReport) === "execution" || workerOutput)),
        priorTestCount: workerReport?.executedCount !== undefined || workerOutput?.executedCount !== undefined,
      }) : workerState,
    };
  });
  let reason: string | undefined;
  if (!assignment || submission.details?.assignmentRevisionId !== assignment.revisionId) {
    reason = "The current submission must reference its issued assignment.";
  } else if (!handoff || pinnedIds.some(id => !byId.has(id))) {
    reason = "The submitted handoff or a pinned evidence revision is unavailable.";
  } else if ((checks.length || artifactRevisionId) && !artifact) {
    reason = "The submission needs a distinct pinned artifact revision.";
  } else if (checks.some(check => check.state !== "passed")) {
    reason = "Every issued check needs passing evidence on the submitted artifact revision.";
  }
  return { artifactRevisionId: artifact?.id ?? null, checks, ...(reason ? { reason } : {}) };
}

export function managerReviewCheckNumbersMatchAssignment(reports: TaskCheckReport[], assignment: IssuedTaskAssignment | null) {
  const issuedNumbers = new Set(assignment?.requiredChecks.map(check => check.checkIndex));
  return reports.every(report => issuedNumbers.has(report.checkIndex));
}
