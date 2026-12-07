import { and, asc, eq, gt, sql, type SQL } from "drizzle-orm";
import { activityLog, cases, type Db } from "@paperclipai/db";
import type { AuthorizationActor } from "./authorization.js";
import { caseReadSqlCondition, filterCasesForActor } from "./case-access.js";

/** Keep case-derived audit content behind the same boundary as the case itself. */
export async function caseActivityReadSqlCondition(db: Db, actor: AuthorizationActor): Promise<SQL<boolean>> {
  const companyReadable = await caseReadSqlCondition(db, actor);
  let readable = companyReadable;
  if (actor.type === "agent") {
    const readableIds: string[] = [];
    if (actor.companyId) {
      // Apply the same authorization checks as case detail before the activity
      // or audit query paginates, without loading case or event contents.
      let afterId: string | undefined;
      for (;;) {
        const candidates: { id: string }[] = await db.select({ id: cases.id }).from(cases)
          .where(and(
            eq(cases.companyId, actor.companyId),
            companyReadable,
            afterId ? gt(cases.id, afterId) : undefined,
          ))
          .orderBy(asc(cases.id))
          .limit(250);
        const visible = await filterCasesForActor(db, actor, candidates);
        readableIds.push(...visible.map(({ id }) => id));
        if (candidates.length < 250) break;
        afterId = candidates.at(-1)!.id;
      }
    }
    readable = readableIds.length
      ? sql<boolean>`(${companyReadable} and ${cases.id} = any(string_to_array(${readableIds.join(",")}, ',')::uuid[]))`
      : sql<boolean>`false`;
  }
  return sql<boolean>`(${activityLog.entityType} <> 'case' or exists (
    select 1 from ${cases} where ${cases.id}::text = ${activityLog.entityId}
      and ${cases.companyId} = ${activityLog.companyId} and ${readable}
  ))`;
}
