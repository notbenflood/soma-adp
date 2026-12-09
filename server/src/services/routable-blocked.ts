import type { IssueUnblockDescriptor } from "@paperclipai/shared";

export const ROUTABLE_BLOCKED_ROLLOUT_AT = new Date("2026-07-23T18:13:03.000Z");

type RoutableBlockedIssue = {
  id: string;
  status: string;
  unblockDescriptor?: IssueUnblockDescriptor | null;
  blockedTransitionAt?: Date | null;
  blockedOwnerNotifiedAt?: Date | null;
};

type ProspectiveBlockedIssue = RoutableBlockedIssue & {
  status: "blocked";
  blockedTransitionAt: Date;
};

export function isProspectiveBlockedTransition(issue: RoutableBlockedIssue): issue is ProspectiveBlockedIssue {
  return issue.status === "blocked" &&
    Boolean(issue.blockedTransitionAt && issue.blockedTransitionAt >= ROUTABLE_BLOCKED_ROLLOUT_AT);
}

type TaskRoot = {
  parentId: string | null;
  originKind: string;
  conversationAgentId: string | null;
};

export function isManualTaskRoot(issue: TaskRoot) {
  return issue.originKind === "manual" && !issue.parentId && !issue.conversationAgentId;
}

export function isOperatorCheckpointRoot(
  issue: TaskRoot & { hiddenAt: Date | null; harnessKind: string | null },
) {
  return !issue.hiddenAt && !issue.harnessKind && (isManualTaskRoot(issue) ||
    (issue.originKind === "manager_task_investigation" && !issue.parentId && !issue.conversationAgentId));
}

export function rootOperatorBlocker(issue: RoutableBlockedIssue & Parameters<typeof isOperatorCheckpointRoot>[0]) {
  if (!isOperatorCheckpointRoot(issue) || !isProspectiveBlockedTransition(issue)) return null;
  const descriptor = issue.unblockDescriptor;
  if (!descriptor || (descriptor.owner !== "board" && !("userId" in descriptor.owner))) return null;
  return { owner: descriptor.owner, action: descriptor.action, enteredAt: issue.blockedTransitionAt };
}

export async function deliverAgentUnblockNotification(input: {
  issue: RoutableBlockedIssue;
  wakeup: (agentId: string, options: {
    source: "automation";
    triggerDetail: "system";
    reason: "issue_unblock_requested";
    idempotencyKey: string;
    payload: { issueId: string; action: string };
    contextSnapshot: { wakeReason: "issue_unblock_requested"; issueId: string; taskId: string };
  }) => Promise<unknown>;
  markNotified: (notifiedAt: Date) => Promise<unknown>;
  now?: () => Date;
}) {
  const { issue } = input;
  if (!isProspectiveBlockedTransition(issue) || !issue.unblockDescriptor || issue.blockedOwnerNotifiedAt) {
    return false;
  }

  const owner = issue.unblockDescriptor.owner;
  if (owner === "board" || !("agentId" in owner)) return false;

  await input.wakeup(owner.agentId, {
    source: "automation",
    triggerDetail: "system",
    reason: "issue_unblock_requested",
    idempotencyKey: `issue-unblock:${issue.id}:${issue.blockedTransitionAt.toISOString()}`,
    payload: { issueId: issue.id, action: issue.unblockDescriptor.action },
    contextSnapshot: { wakeReason: "issue_unblock_requested", issueId: issue.id, taskId: issue.id },
  });
  await input.markNotified((input.now ?? (() => new Date()))());
  return true;
}
