import type { RequestConfirmationInteraction } from "@soma-adp/shared";
import { pendingRequestConfirmationInteraction } from "./issueThreadInteractionFixtures";

const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

export function projectTaskChangeConfirmationFixture(
  action: "promote" | "create",
  status: "pending" | "accepted" | "rejected" = "pending",
): RequestConfirmationInteraction {
  const parentId = id(21);
  const drafts = [{
    action: "create" as const,
    projectId: id(32),
    projectName: "Field Notes",
    projectRevision: "80",
    title: "Write the launch checklist",
    description: "List the five handoff checks. Preserve **literal** task text.",
  }];
  const moves = Array.from({ length: 10 }, (_, index) => ({
    action: "promote" as const,
    issueId: id(index + 1),
    expectedParentId: parentId,
    projectId: index < 8 ? id(31) : id(32),
    projectName: index < 8 ? "Workshop" : "Field Notes",
    projectRevision: "80",
    taskRevision: "81",
  }));
  const changes = action === "promote" ? moves : drafts;
  const lines = changes.map((change, index) => {
    const project = `${JSON.stringify(change.projectName)} (${change.projectId})`;
    if (change.action === "create") {
      return `1. Create an unassigned top-level task in Up Next in ${project}\nTitle: ${JSON.stringify(change.title)}\nDescription: ${JSON.stringify(change.description)}`;
    }
    return `${index + 1}. Move SYN-${index + 1} "Synthetic task ${index + 1}" (${change.issueId})\nFrom: SYN-21 "Synthetic parent" (${parentId})\nTo: Top level in ${project}`;
  });
  return {
    ...pendingRequestConfirmationInteraction,
    id: id(40),
    title: "Project task changes",
    status,
    continuationPolicy: "none",
    resolverPolicy: "human_only",
    requestedResolverPolicy: "human_only",
    effectiveResolverPolicy: "human_only",
    effectiveResolverPolicySource: "governed_action",
    addresseeUserId: "requesting-user",
    resolvedByUserId: status === "pending" ? null : "requesting-user",
    resolvedAt: status === "pending" ? null : "2026-12-18T03:31:00Z",
    payload: {
      version: 1,
      prompt: `Approve all ${changes.length} project task changes?`,
      acceptLabel: action === "promote" ? "Approve and move 10 tasks" : "Approve and create 1 task",
      allowDeclineReason: false,
      detailsMarkdown: `\`\`\`text\n${lines.join("\n\n")}\n\`\`\``,
      projectTaskChanges: {
        version: 1,
        expiresAt: "2026-12-19T03:31:00Z",
        requestHash: "a".repeat(64),
        changes,
      },
    },
    result: status === "accepted" ? {
      version: 1,
      outcome: "accepted",
      projectTaskChangeIssueIds: action === "promote" ? moves.map((move) => move.issueId) : [id(77)],
    } : status === "rejected" ? { version: 1, outcome: "rejected" } : null,
  };
}
