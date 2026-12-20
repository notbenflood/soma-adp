import { sql, type SQLWrapper } from "drizzle-orm";
import { issues, type Db } from "@soma-adp/db";

type TaskStartFields = Pick<typeof issues.$inferSelect, "id" | "companyId" | "status" | "startedAt">;

// Some old writers projected In Progress without setting started_at. Read
// only evidence for this task and company, including legacy status receipts.
function taskStartHistoryCondition(companyId: SQLWrapper | string, issueId: SQLWrapper | string) {
  return sql<boolean>`(
    exists (
      select 1 from activity_log history
      where history.company_id = ${companyId} and history.entity_type = 'issue'
        and history.entity_id = ${issueId}::text
        and (history.action = 'issue.checked_out' or (
          history.action in ('issue.created', 'issue.updated', 'issue.status_changed', 'issue.reassigned',
            'issue.released', 'issue.status_decision_recorded', 'issue.stalled_review_decided', 'issue.recovery_action_resolved')
          and 'in_progress' in (history.details->>'status', history.details->>'previousStatus',
            history.details->>'fromStatus', history.details->>'toStatus', history.details#>>'{_previous,status}',
            history.details#>>'{changes,status,from}', history.details#>>'{changes,status,to}', history.details->>'reopenedFrom',
            history.details->>'sourceIssueStatus')
        ))
    ) or exists (
      select 1 from heartbeat_runs run
      where run.company_id = ${companyId}
        and (run.started_at is not null or run.status in ('running', 'succeeded'))
        and (run.issue_id = ${issueId}::uuid or (run.issue_id is null and (
          run.native_issue_id = ${issueId}::uuid or (run.native_issue_id is null and (
            run.context_snapshot->>'issueId' = ${issueId}::text or (
              run.context_snapshot->>'issueId' is null and run.context_snapshot->>'taskId' = ${issueId}::text
            )
          ))
        )))
    ) or exists (
      select 1 from native_run_results result
      where result.company_id = ${companyId} and result.issue_id = ${issueId}::uuid
        and result.schema_status = 'accepted'
    )
  )`;
}

/** Call under the issue row lock when making a status decision. */
export async function taskHasStarted(db: Pick<Db, "execute">, issue: TaskStartFields) {
  if (issue.startedAt || issue.status === "in_progress") return true;
  const [history] = await db.execute<{ started: boolean }>(sql`
    select ${taskStartHistoryCondition(issue.companyId, issue.id)} as started
  `);
  return history?.started === true;
}

/** For set-based restoration, evaluate against the row being updated. */
export function taskResumeStatus() {
  return sql<string>`case
    when ${issues.startedAt} is not null or ${issues.status} = 'in_progress'
      or ${taskStartHistoryCondition(issues.companyId, issues.id)} then 'in_progress'
    else 'up_next'
  end`;
}
