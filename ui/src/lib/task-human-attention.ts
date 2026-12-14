import type { Issue, IssueThreadInteraction } from "@soma-adp/shared";

/** A pending historical question alone never means execution needs the viewer. */
export function taskNeedsViewerDecision(issue: Issue | undefined, interactions: IssueThreadInteraction[], viewerId: string | null): boolean {
  if (!issue || !["blocked", "ready_for_review"].includes(issue.status)) return false;
  const pendingForViewer = (id: string, requireHumanPolicy: boolean) => interactions.some((interaction) =>
    interaction.id === id && interaction.status === "pending" && !interaction.addresseeAgentId
    && (!interaction.addresseeUserId || interaction.addresseeUserId === viewerId)
    && (!requireHumanPolicy || interaction.effectiveResolverPolicy === "human_only"));

  // Detail reads supply maintained review paths, not the inbox-only projection.
  // Match the path's concrete ref; unrelated unanswered questions remain history.
  if (issue.status === "ready_for_review" && issue.reviewAttention?.state === "covered") {
    const needsViewer = issue.reviewAttention.paths.some((path) => {
      if (path.kind === "interaction") return Boolean(path.ref && pendingForViewer(path.ref, true));
      if (path.kind === "human_reviewer") return Boolean(viewerId && path.ref === viewerId);
      if (path.kind === "execution_participant") {
        const participant = issue.executionState?.currentParticipant;
        return participant?.type === "user" && Boolean(viewerId && participant.userId === viewerId);
      }
      return path.kind === "approval" && Boolean(path.ref);
    });
    if (needsViewer) return true;
  }

  const attention = issue.blockedInboxAttention;
  if (!attention || attention.state !== "awaiting_decision") return false;
  if (attention.owner.type === "user" && (!viewerId || attention.owner.userId !== viewerId)) return false;
  if (attention.owner.type !== "user" && attention.owner.type !== "board") return false;
  return attention.interactionId
    ? pendingForViewer(attention.interactionId, false)
    : Boolean(attention.approvalId);
}
