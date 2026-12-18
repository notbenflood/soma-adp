import { sql } from "drizzle-orm";
import type { Db } from "@soma-adp/db";
import { unprocessable } from "../errors.js";

/** Preserve explicit null. A missing project inherits the parent's project. */
export function resolveChildProjectId(parentProjectId: string | null, requestedProjectId?: string | null) {
  if (requestedProjectId !== undefined && (requestedProjectId?.toLowerCase() ?? null) !== parentProjectId) {
    throw unprocessable("A subtask must use its parent's project, including when the parent has no project.", {
      code: "issue_parent_project_mismatch",
    });
  }
  return parentProjectId;
}

/** Lock before taking issue rows in transactions that edit existing hierarchy edges. */
export async function lockIssueTree(tx: Pick<Db, "execute">, companyId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`issue-tree:${companyId}`}, 0))`);
}
