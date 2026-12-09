import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import {
  documentRevisions,
  documents,
  issueDocuments,
  issueThreadInteractions,
  issues,
  type Db,
} from "@paperclipai/db";
import { isUuidLike } from "@paperclipai/shared";
import { redactQuarantinedBodyForHigherTrust } from "./source-trust.js";

type TaskPlanInput = {
  db: Pick<Db, "select">;
  companyId: string;
  issueId: string;
  exposeLowTrustRaw?: boolean;
};

export type TaskPlanRevisionRef = { issueId: string; revisionId: string };

function taskPlanRevisions(input: TaskPlanInput, revisionCondition?: SQL, includeApproval = false) {
  return input.db
    .select({
      documentId: documents.id,
      revisionId: documentRevisions.id,
      revisionNumber: documentRevisions.revisionNumber,
      title: documentRevisions.title,
      body: documentRevisions.body,
      sourceTrust: documents.sourceTrust,
      approvalId: includeApproval
        ? sql<string | null>`${issueThreadInteractions.id}`
        : sql<string | null>`null`,
    })
    .from(issueDocuments)
    .innerJoin(issues, eq(issues.id, issueDocuments.issueId))
    .innerJoin(documents, eq(documents.id, issueDocuments.documentId))
    .innerJoin(
      documentRevisions,
      and(
        eq(documentRevisions.documentId, documents.id),
        revisionCondition,
      ),
    )
    .where(
      and(
        eq(issues.id, input.issueId),
        eq(issues.companyId, input.companyId),
        eq(issueDocuments.companyId, input.companyId),
        eq(documents.companyId, input.companyId),
        eq(documentRevisions.companyId, input.companyId),
        eq(issueDocuments.key, "plan"),
        isNull(issues.conversationAgentId),
      ),
    ).$dynamic();
}

function safePlan<T extends { body: string; sourceTrust: typeof documents.$inferSelect.sourceTrust }>(
  input: TaskPlanInput,
  rows: readonly T[],
) {
  const plan = rows[0];
  if (!plan) return null;
  return input.exposeLowTrustRaw ? plan : redactQuarantinedBodyForHigherTrust(plan);
}

export async function readTaskPlanRevision(input: TaskPlanInput & { revisionId: string }) {
  if (!isUuidLike(input.revisionId)) return null;
  return safePlan(input, await taskPlanRevisions(input, eq(documentRevisions.id, input.revisionId)).limit(1));
}

export async function getTaskPlanContext(input: TaskPlanInput & { approvedRevisionId?: string | null }) {
  return input.approvedRevisionId
    ? readTaskPlanRevision({ ...input, revisionId: input.approvedRevisionId })
    : safePlan(input, await taskPlanRevisions(input, eq(documentRevisions.id, documents.latestRevisionId)).limit(1));
}

export async function getApprovedTaskPlan(input: TaskPlanInput & {
  revisionId?: string;
  interactionId?: string;
}) {
  if (input.revisionId !== undefined && !isUuidLike(input.revisionId)) return null;
  if (input.interactionId !== undefined && !isUuidLike(input.interactionId)) return null;
  const interaction = issueThreadInteractions;
  const rows = await taskPlanRevisions(
    input,
    input.revisionId === undefined ? undefined : eq(documentRevisions.id, input.revisionId),
    true,
  ).innerJoin(interaction, and(
    eq(interaction.companyId, input.companyId),
    eq(interaction.issueId, input.issueId),
    eq(interaction.kind, "request_confirmation"),
    eq(interaction.status, "accepted"),
    input.interactionId === undefined ? undefined : eq(interaction.id, input.interactionId),
    sql`${interaction.payload} #>> '{target,type}' = 'issue_document'`,
    sql`${interaction.payload} #>> '{target,key}' = 'plan'`,
    sql`coalesce(nullif(${interaction.payload} #>> '{target,issueId}', ''), ${issues.id}::text) = ${issues.id}::text`,
    sql`coalesce(nullif(${interaction.payload} #>> '{target,documentId}', ''), ${documents.id}::text) = ${documents.id}::text`,
    sql`${interaction.payload} #>> '{target,revisionId}' = ${documentRevisions.id}::text`,
  )).orderBy(
    sql`${interaction.resolvedAt} desc nulls last`,
    desc(interaction.createdAt),
    desc(interaction.id),
  ).limit(1);
  const plan = safePlan(input, rows);
  return plan && { ...plan, issueId: input.issueId, sections: taskMarkdownSections(plan.body, ["Outcome", "Requirements"]) };
}

export function taskMarkdownSections(body: string, names: readonly string[]): string[] {
  const requested = new Set(names.map(name => name.toLowerCase()));
  const headers: { start: number; level: number; text: string }[] = [];
  let fence: string | null = null;
  for (const match of body.matchAll(/[^\r\n]+/g)) {
    const line = match[0];
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker && fence && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
      fence = null;
      continue;
    }
    if (fence) continue;
    if (marker) {
      fence = marker[1];
      continue;
    }
    const header = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/.exec(line);
    if (header) headers.push({ start: match.index, level: header[1].length, text: header[2].toLowerCase() });
  }
  const minimumLevels = new Map<string, number>();
  for (const header of headers) {
    if (requested.has(header.text)) {
      minimumLevels.set(header.text, Math.min(header.level, minimumLevels.get(header.text) ?? Infinity));
    }
  }
  return headers.flatMap((header, index) => {
    if (header.level !== minimumLevels.get(header.text)) return [];
    const next = headers.slice(index + 1).find(candidate => candidate.level <= header.level);
    return [body.slice(header.start, next?.start)];
  });
}

export type ApprovedTaskPlan = NonNullable<Awaited<ReturnType<typeof getApprovedTaskPlan>>>;
