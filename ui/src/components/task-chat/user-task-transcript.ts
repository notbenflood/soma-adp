import type { Issue, IssueDocumentSummary } from "@paperclipai/shared";
import type { TaskChatThreadProps } from "../TaskChatThread";
import type { IssueChatComment } from "@/lib/issue-chat-messages";

/** Agent-created children are internal work rooms. User tasks use a single lead. */
export function userTaskTranscriptLeadAgentId(
  issue: Pick<Issue, "conversationAgentId" | "assigneeAgentId" | "parentId" | "createdByAgentId" | "createdByUserId">,
): string | null | undefined {
  if (issue.conversationAgentId) return issue.conversationAgentId;
  if (issue.parentId && issue.createdByAgentId && !issue.createdByUserId) return undefined;
  return issue.assigneeAgentId;
}

export function isUserTaskDocument(document: IssueDocumentSummary, leadAgentId: string | null) {
  if (document.updatedByUserId && !document.updatedByAgentId) return true;
  const agentId = document.updatedByAgentId ?? document.createdByAgentId;
  return !agentId || agentId === leadAgentId;
}

/** Project the reader's conversation. Source records and execution controls keep their own audience. */
export function projectUserTaskTranscript(props: TaskChatThreadProps, leadAgentId: string | null): TaskChatThreadProps {
  const isLead = (agentId: string | null | undefined) => agentId != null && agentId === leadAgentId;
  const inTask = (item: { issueId?: string | null; companyId?: string | null }) =>
    (!props.issueId || !item.issueId || item.issueId === props.issueId) &&
    (!props.companyId || !item.companyId || item.companyId === props.companyId);
  const liveRuns = props.liveRuns?.filter(run => isLead(run.agentId) && inTask(run));
  const activeRun = props.activeRun && isLead(props.activeRun.agentId) && inTask(props.activeRun)
    ? props.activeRun : null;
  const linkedRuns = props.linkedRuns?.filter(run => isLead(run.agentId) && run.taskBound !== false &&
    inTask({ issueId: run.contextIssueId }));
  const leadRunIds = new Set([
    ...(linkedRuns ?? []).map(run => run.runId),
    ...(liveRuns ?? []).map(run => run.id),
    ...(activeRun ? [activeRun.id] : []),
  ]);
  const visibleComment = (comment: IssueChatComment) => {
    if (!inTask(comment)) return false;
    if (comment.authorType === "system" || comment.presentation?.kind === "system_notice") return false;
    const agentId = comment.authorAgentId ?? comment.derivedAuthorAgentId;
    if (agentId) return isLead(agentId);
    if (comment.createdByRunId) return comment.authorType === "agent" &&
      comment.runAgentId === leadAgentId && leadRunIds.has(comment.createdByRunId);
    return comment.authorType === "user";
  };
  const visibleActivity = (event: { actorType: string; actorId: string }) =>
    event.actorType === "user" || (event.actorType === "agent" && isLead(event.actorId));
  return {
    ...props,
    linkedRuns,
    liveRuns,
    activeRun,
    scheduledRetry: props.scheduledRetry && isLead(props.scheduledRetry.agentId) ? props.scheduledRetry : null,
    successfulRunHandoff: props.successfulRunHandoff &&
      isLead(props.successfulRunHandoff.assigneeAgentId) ? props.successfulRunHandoff : null,
    comments: props.comments.filter(visibleComment),
    queuedCommentQueue: props.queuedCommentQueue
      ? { ...props.queuedCommentQueue, entries: props.queuedCommentQueue.entries.filter(entry => visibleComment(entry.comment)) }
      : props.queuedCommentQueue,
    interactions: props.interactions?.flatMap(interaction => {
      if (!inTask(interaction) || interaction.addresseeAgentId ||
          (interaction.createdByAgentId && !isLead(interaction.createdByAgentId)) ||
          (!interaction.createdByAgentId && !interaction.createdByUserId &&
            interaction.sourceRunId && !leadRunIds.has(interaction.sourceRunId))) return [];
      if (interaction.resolvedByAgentId && !isLead(interaction.resolvedByAgentId)) {
        return [{ ...interaction, result: null, resolvedByAgentId: null, resolvedByRunId: null }];
      }
      return [interaction];
    }),
    timelineEvents: props.timelineEvents?.filter(visibleActivity),
    creationActivity: props.creationActivity?.filter(visibleActivity),
    documents: props.documents?.filter(document => inTask(document) && isUserTaskDocument(document, leadAgentId)),
    workProducts: props.workProducts?.filter(product => inTask(product) &&
      (!product.createdByRunId || leadRunIds.has(product.createdByRunId))),
    attachments: props.attachments?.filter(attachment => inTask(attachment) &&
      (attachment.createdByAgentId ? isLead(attachment.createdByAgentId) :
        !attachment.originatingRunId || leadRunIds.has(attachment.originatingRunId))),
  };
}
