import { and, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { issueInboxArchives, issues, type Db } from "@paperclipai/db";
import { ISSUE_SUMMARIES_MAX_IDS } from "@paperclipai/shared";
import { externalConversationStateSql } from "./slack-conversation-state.js";

/** A bounded projection with the columns needed by task-read authorization. */
export async function listIssueSummaries(
  db: Db,
  companyId: string,
  ids: readonly string[],
  readCondition: SQL<boolean>,
  /** When set, rows also report this user's active inbox archive (Recent Tasks hides archived work). */
  archiveUserId?: string | null,
) {
  if (ids.length > ISSUE_SUMMARIES_MAX_IDS) throw new Error("Too many issue summary IDs");
  if (ids.length === 0) return [];
  const rows = await db.select({
    id: issues.id,
    companyId: issues.companyId,
    title: issues.title,
    identifier: issues.identifier,
    status: issues.status,
    updatedAt: issues.updatedAt,
    externalConversationState: externalConversationStateSql(),
    projectId: issues.projectId,
    parentId: issues.parentId,
    assigneeAgentId: issues.assigneeAgentId,
    assigneeUserId: issues.assigneeUserId,
  }).from(issues).where(and(
    eq(issues.companyId, companyId),
    inArray(issues.id, [...ids]),
    isNull(issues.hiddenAt),
    readCondition,
  ));
  const archives = archiveUserId && rows.length
    ? await db.select({ issueId: issueInboxArchives.issueId, archivedAt: issueInboxArchives.archivedAt })
      .from(issueInboxArchives).where(and(
        eq(issueInboxArchives.companyId, companyId),
        eq(issueInboxArchives.userId, archiveUserId),
        inArray(issueInboxArchives.issueId, rows.map((row) => row.id)),
      ))
    : [];
  const archivedAtById = new Map(archives.map((archive) => [archive.issueId, archive.archivedAt]));
  // New activity after the archive brings the task back, as in the inbox.
  const byId = new Map(rows.map((row) => {
    const archivedAt = archivedAtById.get(row.id) ?? null;
    return [row.id, { ...row, archivedAt: archivedAt && archivedAt.getTime() >= row.updatedAt.getTime() ? archivedAt : null }] as const;
  }));
  return [...new Set(ids)].flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}
