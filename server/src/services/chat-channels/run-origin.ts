import { and, eq, isNull, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  agentWakeupRequests, chatConversations, chatEndpoints, chatMessageLinks, heartbeatRuns,
  issueComments, issues, routineRuns, runIdentityContexts, type Db,
} from "@soma-adp/db";
import type { ChatProvider } from "@soma-adp/shared";
import { forbidden } from "../../errors.js";
import { readAddressedInteractionWake } from "../addressed-interaction-wake.js";
import { boundRunIssueId, boundRunIssueIdSql } from "../run-task-binding.js";
import { readTaskRetryIntent } from "../task-retry.js";

export const CHAT_RUN_PROVENANCE_DENIED = "chat_run_provenance_denied";

function chatRunProvenanceDenied(message: string) {
  return forbidden(message, { code: CHAT_RUN_PROVENANCE_DENIED });
}

type Run = Pick<typeof heartbeatRuns.$inferSelect,
  "id" | "companyId" | "agentId" | "responsibleUserId" | "activeIdentityContextId" | "nativeIssueId" | "issueId" | "contextSnapshot">;
type Context = typeof runIdentityContexts.$inferSelect;
const parentIssue = alias(issues, "delegating_issue");
const retryIntent = alias(agentWakeupRequests, "native_task_retry_intent");

type Options = {
  context?: Context | null;
  allowLegacyWakeComment?: boolean;
  provider?: ChatProvider;
  rejectExternalOrigin?: boolean;
};

export function chatRunSourceMessageId(db: Db, run: Run, options: Options = {}): Promise<string | null> {
  return resolveChatRunSourceMessageId(db, run, options, new Set(), false);
}

async function hasNativeTaskCreationOrigin(db: Db, run: Run, originRunId: string): Promise<boolean> {
  const issueId = boundRunIssueId(run);
  const userId = run.responsibleUserId;
  if (!issueId || !userId) return false;

  const [receipt] = await db.select({ id: agentWakeupRequests.id })
    .from(heartbeatRuns)
    .innerJoin(agentWakeupRequests, and(
      eq(agentWakeupRequests.id, heartbeatRuns.wakeupRequestId),
      eq(agentWakeupRequests.runId, heartbeatRuns.id),
      eq(agentWakeupRequests.companyId, heartbeatRuns.companyId),
      eq(agentWakeupRequests.agentId, heartbeatRuns.agentId),
    ))
    .innerJoin(issues, and(
      eq(issues.id, issueId),
      eq(issues.companyId, heartbeatRuns.companyId),
      isNull(issues.originIdentityContextId),
    ))
    .leftJoin(routineRuns, and(
      sql`${routineRuns.id}::text = ${issues.originRunId}`,
      sql`${routineRuns.routineId}::text = ${issues.originId}`,
      eq(routineRuns.linkedIssueId, issues.id),
      eq(routineRuns.companyId, issues.companyId),
      eq(routineRuns.responsibleUserId, userId),
    ))
    .where(and(
      eq(heartbeatRuns.id, originRunId),
      eq(heartbeatRuns.companyId, run.companyId),
      eq(heartbeatRuns.agentId, run.agentId),
      eq(heartbeatRuns.responsibleUserId, userId),
      eq(boundRunIssueIdSql(), issueId),
      eq(heartbeatRuns.invocationSource, "assignment"),
      eq(agentWakeupRequests.source, "assignment"),
      eq(agentWakeupRequests.reason, "issue_assigned"),
      or(
        and(
          eq(issues.originKind, "manual"),
          eq(issues.createdByUserId, userId),
          isNull(issues.createdByAgentId),
          sql`${heartbeatRuns.contextSnapshot}->>'source' = 'issue.create'`,
          eq(agentWakeupRequests.requestedByActorType, "user"),
          eq(agentWakeupRequests.requestedByActorId, userId),
        ),
        and(
          eq(issues.originKind, "routine_execution"),
          sql`${heartbeatRuns.contextSnapshot}->>'source' = 'routine.dispatch'`,
          sql`${routineRuns.id} is not null`,
        ),
      ),
      sql`${agentWakeupRequests.payload}->>'issueId' = ${issueId}`,
      sql`${agentWakeupRequests.payload}->>'mutation' = 'create'`,
      sql`${agentWakeupRequests.payload}->>'wakeCommentId' is null`,
    )).limit(1);

  return receipt !== undefined;
}

async function hasNativeTaskRetryOrigin(db: Db, run: Run, originRunId: string): Promise<boolean> {
  const issueId = boundRunIssueId(run);
  const userId = run.responsibleUserId;
  if (!issueId || !userId) return false;

  const [receipt] = await db.select({
    intentId: retryIntent.id,
    payload: retryIntent.payload,
    previousRunId: sql<string | null>`${heartbeatRuns.contextSnapshot}->>'previousRunId'`,
  }).from(heartbeatRuns)
    .innerJoin(agentWakeupRequests, and(
      eq(agentWakeupRequests.id, heartbeatRuns.wakeupRequestId),
      eq(agentWakeupRequests.runId, heartbeatRuns.id),
      eq(agentWakeupRequests.companyId, heartbeatRuns.companyId),
      eq(agentWakeupRequests.agentId, heartbeatRuns.agentId),
    ))
    .innerJoin(retryIntent, and(
      eq(retryIntent.runId, heartbeatRuns.id),
      eq(retryIntent.companyId, heartbeatRuns.companyId),
      eq(retryIntent.agentId, heartbeatRuns.agentId),
      eq(retryIntent.status, "coalesced"),
      eq(retryIntent.reason, "task_retry"),
      eq(retryIntent.requestedByActorType, "user"),
      eq(retryIntent.requestedByActorId, userId),
      sql`${retryIntent.payload}->>'issueId' = ${issueId}`,
      sql`${retryIntent.id}::text = ${heartbeatRuns.contextSnapshot}->>'taskRetryRequestId'`,
      sql`${agentWakeupRequests.idempotencyKey} = 'task-retry-dispatch:' || ${retryIntent.id}::text`,
    ))
    .innerJoin(issues, and(
      eq(issues.id, issueId),
      eq(issues.companyId, heartbeatRuns.companyId),
      eq(issues.assigneeAgentId, heartbeatRuns.agentId),
      eq(issues.originKind, "manual"),
      isNull(issues.createdByAgentId),
      isNull(issues.originIdentityContextId),
      isNull(issues.conversationAgentId),
    ))
    .where(and(
      eq(heartbeatRuns.id, originRunId),
      eq(heartbeatRuns.companyId, run.companyId),
      eq(heartbeatRuns.agentId, run.agentId),
      eq(heartbeatRuns.responsibleUserId, userId),
      eq(boundRunIssueIdSql(), issueId),
      eq(heartbeatRuns.invocationSource, "on_demand"),
      eq(heartbeatRuns.triggerDetail, "manual"),
      eq(agentWakeupRequests.source, "on_demand"),
      eq(agentWakeupRequests.reason, "task_retry"),
      eq(agentWakeupRequests.requestedByActorType, "user"),
      eq(agentWakeupRequests.requestedByActorId, userId),
      sql`${agentWakeupRequests.payload}->>'issueId' = ${issueId}`,
      notExists(db.select({ id: chatConversations.id }).from(chatConversations).where(and(
        eq(chatConversations.companyId, run.companyId),
        eq(chatConversations.issueId, issueId),
      ))),
    )).limit(1);

  const intent = readTaskRetryIntent(receipt?.payload);
  return Boolean(receipt && intent && intent.generationId === receipt.intentId &&
    intent.actorId === userId && intent.sourceRunId === receipt.previousRunId &&
    !intent.canonicalIntentId && !intent.chatActionId);
}

async function resolveChatRunSourceMessageId(
  db: Db,
  run: Run,
  options: Options,
  seen: Set<string>,
  requireBoardOrigin: boolean,
): Promise<string | null> {
  let legacyMessageId = options.allowLegacyWakeComment && typeof run.contextSnapshot?.wakeCommentId === "string"
    ? run.contextSnapshot.wakeCommentId : null;
  if (!run.activeIdentityContextId) {
    return legacyMessageId;
  }
  let origin = options.context ?? (await db.select().from(runIdentityContexts).where(and(
    eq(runIdentityContexts.id, run.activeIdentityContextId),
    eq(runIdentityContexts.runId, run.id),
    eq(runIdentityContexts.companyId, run.companyId),
    eq(runIdentityContexts.status, "accepted"),
  )).limit(1))[0];
  if (!origin || origin.id !== run.activeIdentityContextId || origin.runId !== run.id ||
      origin.companyId !== run.companyId || origin.status !== "accepted" ||
      origin.responsibleUserId !== run.responsibleUserId) {
    throw chatRunProvenanceDenied("Chat requester provenance changed");
  }
  let verifiedBoardMessageSeen = false;
  while (true) {
    if (origin.messageId) {
      if (!options.provider) return origin.messageId;
      const [link] = await db.select({ issueId: chatConversations.issueId, provider: chatEndpoints.provider }).from(chatMessageLinks)
        .innerJoin(chatConversations, and(eq(chatConversations.id, chatMessageLinks.conversationId), eq(chatConversations.companyId, run.companyId)))
        .innerJoin(chatEndpoints, and(eq(chatEndpoints.id, chatConversations.endpointId), eq(chatEndpoints.companyId, run.companyId)))
        .where(and(eq(chatMessageLinks.companyId, run.companyId), eq(chatMessageLinks.commentId, origin.messageId), eq(chatMessageLinks.direction, "inbound"))).limit(1);
      if (link) {
        if (options.rejectExternalOrigin) throw chatRunProvenanceDenied("Chat tools cannot be inherited by an addressed interaction");
        if (link.issueId !== boundRunIssueId(run)) throw chatRunProvenanceDenied("Chat request belongs to another task");
        if (link.provider !== options.provider) {
          if (requireBoardOrigin) throw chatRunProvenanceDenied("Chat tools cannot be inherited by another task");
          return null;
        }
        return origin.messageId;
      }
      const [message] = await db.select({ authorUserId: issueComments.authorUserId }).from(issueComments).where(and(
        eq(issueComments.id, origin.messageId), eq(issueComments.companyId, run.companyId),
        eq(issueComments.issueId, boundRunIssueId(run) ?? "00000000-0000-0000-0000-000000000000"),
        or(eq(issueComments.authorType, "user"), and(isNull(issueComments.authorType), isNull(issueComments.authorAgentId))),
        isNull(issueComments.deletedAt),
      )).limit(1);
      if (!run.responsibleUserId || message?.authorUserId !== run.responsibleUserId) throw chatRunProvenanceDenied("Chat requester provenance changed");
      // This verified board message may continue its same-user channel history,
      // but its own wake metadata is not the earlier channel request.
      verifiedBoardMessageSeen = true;
      legacyMessageId = null;
    }
    if (!origin.parentContextId) {
      if (requireBoardOrigin && !verifiedBoardMessageSeen) {
        // Native task creation and an admitted Board Retry can start an
        // identity chain without a message. The receipts establish task
        // authority only and cannot supply a channel message to a child.
        if (legacyMessageId !== null || !(
          await hasNativeTaskCreationOrigin(db, run, origin.runId) ||
          await hasNativeTaskRetryOrigin(db, run, origin.runId)
        )) {
          throw chatRunProvenanceDenied("Chat tools cannot be inherited by another task");
        }
        return null;
      }
      return legacyMessageId;
    }
    if (seen.has(origin.id)) throw chatRunProvenanceDenied("Chat source provenance could not be verified");
    seen.add(origin.id);
    const [parent] = await db.select().from(runIdentityContexts).where(and(
      eq(runIdentityContexts.id, origin.parentContextId),
      eq(runIdentityContexts.companyId, run.companyId),
      eq(runIdentityContexts.status, "accepted"),
    )).limit(1);
    if (!parent) throw chatRunProvenanceDenied("Chat requester provenance changed");
    if (parent.responsibleUserId !== run.responsibleUserId) {
      if (verifiedBoardMessageSeen) return null;
      throw chatRunProvenanceDenied("Chat requester provenance changed");
    }
    const [sourceRun] = await db.select({
      issueId: boundRunIssueIdSql(),
      agentId: heartbeatRuns.agentId,
      responsibleUserId: heartbeatRuns.responsibleUserId,
      contextSnapshot: heartbeatRuns.contextSnapshot,
      wakeCommentId: sql<unknown>`${heartbeatRuns.contextSnapshot}->'wakeCommentId'`,
    }).from(heartbeatRuns).where(and(
      eq(heartbeatRuns.id, parent.runId),
      eq(heartbeatRuns.companyId, run.companyId),
    )).limit(1);
    const issueId = boundRunIssueId(run);
    // A verified board request on this task can run independently of chat
    // authority carried by its originating task.
    if (verifiedBoardMessageSeen && issueId && sourceRun?.issueId && sourceRun.issueId !== issueId) {
      return null;
    }
    if (options.provider === "github" && !requireBoardOrigin && issueId && sourceRun?.issueId === issueId &&
        sourceRun.agentId !== run.agentId && run.responsibleUserId && sourceRun.responsibleUserId === run.responsibleUserId) {
      const interaction = await readAddressedInteractionWake(db, {
        runId: run.id, companyId: run.companyId, issueId, agentId: run.agentId,
      });
      if (interaction?.sourceRunId === parent.runId && interaction.sourceIdentityContextId === parent.id) {
        // Confirm the creator's origin without granting its channel authority to the recipient.
        const sourceMessageId = await resolveChatRunSourceMessageId(db, {
          id: parent.runId,
          companyId: run.companyId,
          agentId: sourceRun.agentId,
          responsibleUserId: sourceRun.responsibleUserId,
          activeIdentityContextId: parent.id,
          nativeIssueId: issueId,
          issueId,
          contextSnapshot: sourceRun.contextSnapshot,
        }, { ...options, context: parent, rejectExternalOrigin: true }, seen, false);
        if (sourceMessageId) {
          const [externalOrigin] = await db.select({ id: chatMessageLinks.id }).from(chatMessageLinks)
            .where(and(eq(chatMessageLinks.companyId, run.companyId),
              eq(chatMessageLinks.commentId, sourceMessageId), eq(chatMessageLinks.direction, "inbound"))).limit(1);
          if (externalOrigin) throw chatRunProvenanceDenied("Chat tools cannot be inherited by an addressed interaction");
        }
        return null;
      }
    }

    if (options.provider === "github" && issueId && sourceRun?.issueId && sourceRun.issueId !== issueId &&
        run.responsibleUserId && sourceRun.responsibleUserId === run.responsibleUserId) {
      const [delegation] = await db.select({ id: issues.id }).from(issues)
        .innerJoin(parentIssue, and(
          eq(parentIssue.id, issues.parentId),
          eq(parentIssue.companyId, issues.companyId),
          eq(parentIssue.assigneeAgentId, sourceRun.agentId),
        ))
        .where(and(
          eq(issues.id, issueId),
          eq(issues.companyId, run.companyId),
          eq(issues.parentId, sourceRun.issueId),
        )).limit(1);

      if (delegation) {
        // Check the accepted origin at the time of delegation. A later board
        // follow-up on the parent must not hide earlier GitHub sponsorship.
        const parentChatSource = await resolveChatRunSourceMessageId(db, {
          id: parent.runId,
          companyId: run.companyId,
          agentId: sourceRun.agentId,
          responsibleUserId: sourceRun.responsibleUserId,
          activeIdentityContextId: parent.id,
          nativeIssueId: sourceRun.issueId,
          issueId: sourceRun.issueId,
          contextSnapshot: sourceRun.contextSnapshot,
        }, { ...options, context: parent, allowLegacyWakeComment: true, provider: "github" }, seen, true);
        if (parentChatSource === null) return null;
        // Legacy wake metadata can contain any comment ID. Only an inbound
        // message on a GitHub endpoint carries GitHub chat authority.
        const [githubSource] = await db.select({ id: chatMessageLinks.id }).from(chatMessageLinks)
          .innerJoin(chatEndpoints, and(
            eq(chatEndpoints.id, chatMessageLinks.endpointId),
            eq(chatEndpoints.companyId, run.companyId),
            eq(chatEndpoints.provider, "github"),
          ))
          .where(and(
            eq(chatMessageLinks.companyId, run.companyId),
            eq(chatMessageLinks.commentId, parentChatSource),
            eq(chatMessageLinks.direction, "inbound"),
          )).limit(1);
        if (!githubSource) return null;
      }
    }
    if (!sourceRun || !issueId || sourceRun.issueId !== issueId || sourceRun.agentId !== run.agentId) {
      throw chatRunProvenanceDenied("Chat tools cannot be inherited by another task");
    }
    if (options.allowLegacyWakeComment && sourceRun.responsibleUserId === run.responsibleUserId &&
        typeof sourceRun.wakeCommentId === "string") legacyMessageId ??= sourceRun.wakeCommentId;
    origin = parent;
  }
}
