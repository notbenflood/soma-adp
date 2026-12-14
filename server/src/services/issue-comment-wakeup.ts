export function shouldWakeAssigneeForIssueComment(input: {
  agentComment: boolean;
  selfComment: boolean;
  humanFollowUpOnDoneIssue?: boolean;
  resumeRequested: boolean;
  commentCreatedByRunId?: string | null;
  issueAtCommentStart: {
    checkoutRunId?: string | null;
    executionRunId?: string | null;
  };
  reopened: boolean;
  currentStatus: string | null | undefined;
}) {
  if (input.agentComment && !input.resumeRequested && !input.reopened) {
    return false;
  }
  const sourceRunId = input.commentCreatedByRunId;
  const commentIsFromCurrentIssueRun = Boolean(
    sourceRunId &&
    (sourceRunId === input.issueAtCommentStart.checkoutRunId ||
      sourceRunId === input.issueAtCommentStart.executionRunId),
  );
  if (
    input.selfComment &&
    (!input.resumeRequested || commentIsFromCurrentIssueRun)
  ) {
    return false;
  }
  return (
    input.reopened ||
    (input.humanFollowUpOnDoneIssue === true && input.currentStatus === "complete" && !sourceRunId) ||
    (input.currentStatus !== "complete" && input.currentStatus !== "cancelled")
  );
}
