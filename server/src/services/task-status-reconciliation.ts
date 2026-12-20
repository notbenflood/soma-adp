import { applicableCaseHandoff } from "../agent-run-cancellation.js";
import { hasScheduledIssueMonitorPath } from "./recovery/issue-graph-liveness.js";
import { and, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";
import { agentWakeupRequests, caseHandoffs, issues, type Db } from "@soma-adp/db";
import type { RunnerGoalPendingAction, RunnerGoalSnapshot } from "@soma-adp/shared";
import { hasPendingAgentReview, parseIssueExecutionState } from "./issue-execution-policy.js";
import { logActivity, publishActivity, type ActivityPublication } from "./activity-log.js";
import { activeIssueInteractionCondition } from "./issue-question-context.js";
import { taskHasStarted } from "./task-start-history.js";
import { managerTaskCorrectionWake } from "./manager-task-wake.js";

/** Legacy review remains passive at the status revision that retired its card. */
export function retiredTaskReviewCondition(
  companyId: SQLWrapper | string,
  issueId: SQLWrapper | string,
  statusVersion: SQLWrapper | number,
) {
  return sql<boolean>`exists (
    select 1 from issue_thread_interactions legacy_review
    where legacy_review.company_id = ${companyId}
      and legacy_review.issue_id = ${issueId}
      and legacy_review.status = 'cancelled'
      and legacy_review.idempotency_key like 'task-acceptance:%'
      and legacy_review.result->>'reason' = 'work_acceptance_retired'
      and legacy_review.result->>'retiredAtStatusVersion' = ${statusVersion}::text
  )`;
}

export const TASK_RESULT_READY_ACTION = "issue.result_ready";
export const TASK_RESULT_READY_REASON = "task_result_ready_for_review";

// Review can also mean a pending question or approval. Only an actual
// submitted result at the current status revision resolves delegated work.
export function taskResultReadyCondition(
  companyId: SQLWrapper | string,
  issueId: SQLWrapper | string,
  statusVersion: SQLWrapper | number,
  reportedByRunId?: string | null,
) {
  return sql<boolean>`exists (
    select 1 from activity_log result
    where result.company_id = ${companyId}
      and result.entity_type = 'issue'
      and result.entity_id = ${issueId}::text
      and result.action = ${TASK_RESULT_READY_ACTION}
      and result.details->>'statusVersion' = ${statusVersion}::text
      and (${reportedByRunId === undefined ? sql`false` : sql`result.run_id is not distinct from ${reportedByRunId}::uuid`} or not exists (
        select 1 from heartbeat_runs successor
        where successor.company_id = result.company_id
          and coalesce(successor.issue_id::text, successor.native_issue_id::text,
            successor.context_snapshot->>'issueId', successor.context_snapshot->>'taskId') = result.entity_id
          and successor.id is distinct from result.run_id
          and successor.started_at > result.created_at
      ))
  )`;
}

export function taskResultAvailableCondition(
  companyId: SQLWrapper, issueId: SQLWrapper, status: SQLWrapper, statusVersion: SQLWrapper,
) {
  return sql<boolean>`(${status} = 'complete' or
    (${status} = 'ready_for_review' and ${taskResultReadyCondition(companyId, issueId, statusVersion)}))`;
}

/** Status describes work/attention, never grants dispatch or cancels a process. */
export function reconciledTaskStatus(input: {
  status: string; humanInput: boolean; active: boolean; agentReview: boolean; ready?: boolean; externalWait?: boolean; started?: boolean;
}) {
  if (["inbox", "complete", "cancelled", "failed"].includes(input.status)) return input.status;
  if (input.active) return "in_progress";
  if (input.humanInput) return "blocked";
  if (input.ready && !input.agentReview) return "ready_for_review";
  // Provider publication owns idle chat status, never an explicit agent review.
  if (input.externalWait && !input.agentReview && ["in_progress", "ready_for_review"].includes(input.status)) return input.status;
  if (input.status === "in_progress") return "in_progress";
  // An explicit board reset can leave a previously started task in Up Next.
  if (input.status !== "up_next" && input.started) {
    return input.status === "ready_for_review" && !input.agentReview ? "ready_for_review" : "in_progress";
  }
  return "up_next";
}

/** Run after the triggering transaction commits. Lock one task at a time;
 * ancestors are revisited with fresh evidence, without holding child locks. */
export async function reconcileTaskStatus(db: Db, companyId: string, issueId: string): Promise<boolean> {
  let changed = false;
  const ancestors = await db.execute<{ id: string }>(sql`with recursive parents as (
    select id, parent_id, array[id] as visited from issues where id=${issueId} and company_id=${companyId}
    union all select i.id, i.parent_id, p.visited || i.id from issues i join parents p on i.id=p.parent_id
    where i.company_id=${companyId} and not i.id=any(p.visited)
  ) select id from parents`);
  for (const { id } of ancestors) {
    const publications: ActivityPublication[] = [];
    await db.transaction(async tx => {
      const [issue] = await tx.select().from(issues).where(and(eq(issues.id,id),eq(issues.companyId,companyId))).for("update");
      if (!issue || ["inbox", "complete", "cancelled", "failed"].includes(issue.status)) return;
      // A chat conversation uses its own waiting/review states; it is not a work task.
      if (issue.conversationAgentId) return;
      if (issue.status === "blocked" || issue.status === "in_progress") {
        const [checkpoint] = await tx.execute<{ pending: boolean }>(issue.status === "blocked"
          ? sql`select exists (
              select 1 from activity_log
              where company_id = ${companyId} and entity_type = 'issue' and entity_id = ${id}
                and action = 'issue.blocked' and details->>'statusVersion' = ${String(issue.statusVersion)}
                and length(trim(details->>'action')) > 0
            ) as pending`
          : sql`select exists (
              select 1 from agent_wakeup_requests
              where company_id = ${companyId} and agent_id = ${issue.assigneeAgentId}::uuid
                and status in ('queued', 'claimed', 'deferred_issue_execution', 'running')
                and payload #>> '{_paperclipWakeContext,wakeReason}' = ${managerTaskCorrectionWake}
                and payload #>> '{_paperclipWakeContext,taskRecord,issueId}' = ${id}
                and payload #>> '{_paperclipWakeContext,managerTaskStatusVersion}' = ${String(issue.statusVersion)}
                and requested_by_actor_type = 'system'
                and (requested_by_actor_id = 'native-status-committer'
                  or requested_by_actor_id like 'native-status-wake-dispatch:%')
            ) as pending`);
        if (checkpoint?.pending) return;
      }
      // An accepted case handoff owns this task's next transition. Generic
      // attention repair must not change the status version its release and
      // dispatch guards captured; explicit task mutations retain those guards.
      const [handoff] = await tx.select({ id: caseHandoffs.id }).from(caseHandoffs).where(and(
        eq(caseHandoffs.companyId, companyId), eq(caseHandoffs.issueId, issue.id),
        eq(caseHandoffs.destinationKind, "agent"),
        applicableCaseHandoff, inArray(caseHandoffs.state, ["awaiting_release", "pending_dispatch"]),
      )).limit(1);
      if (handoff) return;
      // Legacy internal-review rows already in review keep the status the review-path recovery keys on.
      if (issue.status === "ready_for_review" && hasPendingAgentReview(issue.executionState)) return;
      if (issue.status === "blocked") {
        // A running prerequisite is progress on the blocker, not on this task.
        // Use the same result and workspace gates as dependency wake admission.
        const { issueService } = await import("./issues.js");
        const readiness = (await issueService(db).listDependencyReadiness(companyId, [id], tx)).get(id);
        if (readiness && !readiness.isDependencyReady) return;
      }
      const [evidence] = await tx.execute<{ active: boolean; human_input: boolean; ready: boolean; result_ready: boolean; external_wait: boolean }>(sql`with recursive tree as (
        select id, array[id] as visited from issues where id=${id} and company_id=${companyId}
        union all select i.id, t.visited || i.id from issues i join tree t on i.parent_id=t.id
        where i.company_id=${companyId} and not i.id=any(t.visited)
      ) select exists(select 1 from heartbeat_runs r join agents a on a.id=r.agent_id
        where r.company_id=${companyId} and r.status='running' 
        and coalesce(r.issue_id::text,r.native_issue_id::text,r.context_snapshot->>'issueId',r.context_snapshot->>'taskId') in (select id::text from tree)) as active,
      exists(select 1 from issue_thread_interactions x where x.company_id=${companyId} and x.status='pending'
        and x.addressee_agent_id is null and x.issue_id in (select id from tree))
        or exists(select 1 from issue_approvals l join approvals a on a.id=l.approval_id where l.company_id=${companyId} and a.status='pending' and l.issue_id in(select id from tree))
        or exists(select 1 from decisions d where d.company_id=${companyId} and d.status='open' and (d.expires_at is null or d.expires_at>now()) and d.origin_issue_id in(select id from tree))
        or exists(select 1 from issue_recovery_actions r where r.company_id=${companyId} and r.status in ('active','escalated')
          and (r.status='escalated' or r.owner_type in ('board','user')) and r.source_issue_id in(select id from tree))
        or exists(select 1 from issues h where h.company_id=${companyId} and h.id in(select id from tree)
          and h.status='blocked' and length(trim(coalesce(h.unblock_descriptor->>'action','')))>0
          and (h.unblock_descriptor->'owner'='"board"'::jsonb
            or length(trim(coalesce(h.unblock_descriptor->'owner'->>'userId','')))>0)) as human_input,
      ${retiredTaskReviewCondition(companyId, id, issue.statusVersion)} and ${issue.status}='ready_for_review' as ready,
      ${taskResultReadyCondition(companyId, id, issue.statusVersion)} and ${issue.status}='ready_for_review' as result_ready,
      exists(select 1 from chat_conversations c join chat_endpoints e on e.id=c.endpoint_id and e.company_id=c.company_id
        join lateral (select r.* from heartbeat_runs r where r.company_id=${companyId}
          and coalesce(r.issue_id::text,r.native_issue_id::text,r.context_snapshot->>'issueId',r.context_snapshot->>'taskId')=${id}::text
          order by r.created_at desc,r.id desc limit 1) r on true
        where c.company_id=${companyId} and c.issue_id=${id} and c.state in ('active','waiting')
          and e.status in ('active','verifying') and e.assigned_agent_id=${issue.assigneeAgentId}
          and (e.provider='slack' or (e.provider='speko' and ${issue.originId}=e.id::text))
          and r.agent_id=${issue.assigneeAgentId} and r.status='succeeded' and r.scheduled_retry_at is null
          and (r.context_snapshot->>'source' like 'chat:%' or r.context_snapshot->>'externalChatContinuation'='true')) as external_wait`);
      const reviewState = parseIssueExecutionState(issue.executionState);
      const projection = {status:issue.status, active:evidence?.active===true && !evidence.result_ready,
        humanInput:evidence?.human_input===true, externalWait:issue.originKind === "chat_channel" && !issue.conversationAgentId && !["pending","changes_requested"].includes(reviewState?.status ?? "") && evidence?.external_wait===true, ready:evidence?.result_ready===true || evidence?.ready===true || hasScheduledIssueMonitorPath(issue, Date.now()) || Boolean(issue.conversationAgentId && issue.conversationUserId && issue.conversationState === "waiting") || (reviewState?.status === "pending" && reviewState.currentParticipant?.type === "user"), agentReview:hasPendingAgentReview(issue.executionState)};
      let next = reconciledTaskStatus(projection);
      if (next === "up_next" && next !== issue.status && await taskHasStarted(tx, issue)) {
        next = reconciledTaskStatus({ ...projection, started: true });
      }
      if (next === issue.status) return;
      const now = new Date();
      await tx.update(issues).set({
        status: next, updatedAt: now,
        ...(!issue.startedAt && (next === "in_progress" || issue.status === "in_progress") ? { startedAt: now } : {}),
      }).where(and(eq(issues.companyId, companyId), eq(issues.id, id)));
      await logActivity(tx as unknown as Db,{companyId,actorType:"system",actorId:"task_status_reconciliation",action:"issue.updated",entityType:"issue",entityId:id,
        details:{status:next,previousStatus:issue.status,source:"task_status_reconciliation"}},publications);
      changed = true;
    });
    for(const publication of publications) publishActivity(publication);
  }
  return changed;
}

/** Existing periodic maintenance calls this pure repair: no wake/provider dispatch. */
export async function reconcileCompanyTaskStatuses(db: Db, companyId: string) {
  const rows=await db.select({id:issues.id}).from(issues).where(and(eq(issues.companyId,companyId),inArray(issues.status,["up_next","in_progress","blocked","ready_for_review"])));
  for(const row of rows) await reconcileTaskStatus(db,companyId,row.id);
}

export async function reconcileAllTaskStatuses(db: Db) {
 const companies=await db.selectDistinct({companyId:issues.companyId}).from(issues).where(inArray(issues.status,["up_next","in_progress","blocked","ready_for_review"]));
 for(const {companyId} of companies) await reconcileCompanyTaskStatuses(db,companyId);
}

export function isTaskGoalComplete(projection: {
  pendingAction: RunnerGoalPendingAction | null;
  goal: Pick<RunnerGoalSnapshot, "status"> | null;
} | null): boolean {
  return !projection?.pendingAction && (!projection?.goal || projection.goal.status === "complete");
}

/** A follow-up already queued for the owner belongs to its own turn. */
export async function hasPendingTaskCompletionFollowUp(db: Db, input: {
  companyId: string;
  issueId: string;
  agentId: string;
  runId: string;
}) {
  const w = agentWakeupRequests;
  const [waiting] = await db.select({ id: w.id }).from(w).where(and(
    eq(w.companyId, input.companyId),
    eq(w.agentId, input.agentId),
    eq(w.requestedByActorType, "user"),
    inArray(w.status, ["queued", "claimed", "deferred_issue_execution"]),
    sql`${w.payload}->>'issueId' = ${input.issueId}`,
    sql`coalesce(${w.payload} #>> '{_paperclipWakeContext,wakeReason}', ${w.reason}) in ('issue_commented', 'issue_reopened_via_comment')`,
    sql`${w.runId} is distinct from ${input.runId}`,
  )).limit(1);
  return Boolean(waiting);
}

function pendingLinkedApprovalCondition(companyId: string, issueId: string) {
  return sql`exists (
    select 1 from issue_approvals linked
    join approvals approval on approval.id = linked.approval_id
      and approval.company_id = linked.company_id
    where linked.company_id = ${companyId} and linked.issue_id = ${issueId}
      and approval.status in ('pending', 'revision_requested')
  )`;
}

export async function hasPendingLinkedTaskApproval(db: Db, companyId: string, issueId: string) {
  const [row] = await db.execute<{ waiting: boolean }>(sql`select ${pendingLinkedApprovalCondition(companyId, issueId)} as waiting`);
  return row?.waiting === true;
}

export async function hasPendingTaskDecision(
  db: Db, companyId: string, issueId: string, runId: string | null,
  options?: { savedWorkspaceChildRecovery?: boolean },
) {
  // This exception belongs only to the receipt-scoped Manager turn. A
  // dismissed document confirmation remains active for ordinary task work.
  const unrelatedPlanConfirmation = options?.savedWorkspaceChildRecovery
    ? sql`and not (
      kind = 'request_confirmation'
      and effective_resolver_policy = 'human_only'
      and effective_resolver_policy_source = 'requested'
      and continuation_policy = 'wake_assignee_on_accept'
      and dismissed_at is not null and addressee_agent_id is null
      and coalesce(payload #>> '{target,type}', '') = 'issue_document'
      and coalesce(payload #>> '{target,key}', '') = 'plan'
      and coalesce(payload #>> '{target,issueId}', issue_id::text) = issue_id::text
      and nullif(payload #>> '{target,revisionId}', '') is not null
      and not (payload ?| array['toolAction', 'secretProposal', 'projectTaskChanges', 'connectionAuthorization'])
    )`
    : sql``;
  const [pending] = await db.execute<{ waiting: boolean }>(sql`select (
    exists (
      select 1 from issue_thread_interactions
      where company_id = ${companyId} and issue_id = ${issueId} and status = 'pending'
        and ${activeIssueInteractionCondition({ runId })}
        ${unrelatedPlanConfirmation}
    ) or ${pendingLinkedApprovalCondition(companyId, issueId)}
  ) as waiting`);
  return pending?.waiting === true;
}

export async function assertNoPendingTaskDecision(
  db: Db, companyId: string, issueId: string, runId: string | null,
) {
  if (await hasPendingTaskDecision(db, companyId, issueId, runId)) {
    const { conflict } = await import("../errors.js");
    throw conflict("Resolve the pending task decision before submitting a result.");
  }
}

/** A manual root completion must leave no live work behind. */
export async function assertTaskCompletionAllowed(db: Db, companyId:string, issueId:string) {
  const { issueService } = await import("./issues.js");
  await issueService(db).assertInboxArchivable(companyId, issueId, db, { allowStatusChange: true });
  await assertNoUnfinishedDescendants(db, companyId, issueId);
}

export async function hasUnfinishedDescendants(db: Db, companyId: string, issueId: string) {
  const [row] = await db.execute<{ unfinished: boolean }>(sql`with recursive tree as (
    select id, status, status_version, array[id] as visited from issues where id=${issueId} and company_id=${companyId}
    union all select i.id, i.status, i.status_version, t.visited || i.id from issues i join tree t on i.parent_id=t.id
    where i.company_id=${companyId} and not i.id=any(t.visited)
  ) select exists(select 1 from tree where id<>${issueId} and status not in ('complete','cancelled','failed','inbox')
      and not (status='ready_for_review' and ${taskResultReadyCondition(companyId, sql`tree.id`, sql`tree.status_version`)})) as unfinished`);
  return row?.unfinished === true;
}

export async function assertNoUnfinishedDescendants(db: Db, companyId: string, issueId: string) {
  if (await hasUnfinishedDescendants(db, companyId, issueId)) {
    const { conflict } = await import("../errors.js");
    throw conflict("Finish planned child work before marking this task Complete");
  }
}
