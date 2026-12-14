import type { Issue, IssueThreadInteraction } from "@soma-adp/shared";
import { describe, expect, it } from "vitest";
import { taskNeedsViewerDecision } from "./task-human-attention";
const interaction = { id: "question", status: "pending", addresseeAgentId: null, addresseeUserId: "viewer-1", effectiveResolverPolicy: "human_only" } as IssueThreadInteraction;
const issue = { status: "ready_for_review", blockedInboxAttention: { state: "awaiting_decision", owner: { type: "user", userId: "viewer-1" }, interactionId: "question" } } as Issue;
describe("taskNeedsViewerDecision", () => {
  it("distinguishes the current viewer's pending decision", () => {
    expect(taskNeedsViewerDecision(issue, [interaction], "viewer-1")).toBe(true);
    expect(taskNeedsViewerDecision(issue, [interaction], "someone-else")).toBe(false);
  });
  it("uses actual detail review paths without an inbox-only projection", () => {
    const detail = { ...issue, blockedInboxAttention: undefined, reviewAttention: {
      state: "covered" as const, reason: null,
      paths: [{ kind: "interaction" as const, ref: "question", responder: "Board", label: "Pending question", since: null }],
    } };
    expect(taskNeedsViewerDecision(detail, [interaction], "viewer-1")).toBe(true);
    expect(taskNeedsViewerDecision(detail, [interaction], "someone-else")).toBe(false);
    expect(taskNeedsViewerDecision(detail, [{ ...interaction, status: "answered" }], "viewer-1")).toBe(false);
    expect(taskNeedsViewerDecision(detail, [{ ...interaction, id: "old-question" }], "viewer-1")).toBe(false);
    expect(taskNeedsViewerDecision(detail, [{ ...interaction, effectiveResolverPolicy: "anyone" }], "viewer-1")).toBe(false);
    expect(taskNeedsViewerDecision(detail, [{ ...interaction, addresseeAgentId: "manager" }], "viewer-1")).toBe(false);
    expect(taskNeedsViewerDecision({ ...detail, status: "in_progress" }, [interaction], "viewer-1")).toBe(false);
  });

  it("recognizes maintained human review and approvals while rejecting agent paths", () => {
    const detail = { ...issue, blockedInboxAttention: undefined, reviewAttention: {
      state: "covered" as const, reason: null,
      paths: [{ kind: "human_reviewer" as const, ref: "viewer-1", responder: "Viewer", label: "Human reviewer", since: null }],
    } };
    expect(taskNeedsViewerDecision(detail, [], "viewer-1")).toBe(true);
    expect(taskNeedsViewerDecision(detail, [], "someone-else")).toBe(false);
    expect(taskNeedsViewerDecision({ ...detail, reviewAttention: { ...detail.reviewAttention, paths: [{ ...detail.reviewAttention.paths[0]!, kind: "approval", ref: "approval-1" }] } }, [], "viewer-1")).toBe(true);
    expect(taskNeedsViewerDecision({ ...detail, reviewAttention: { ...detail.reviewAttention, paths: [{ ...detail.reviewAttention.paths[0]!, kind: "active_run", ref: "run-1" }] } }, [], "viewer-1")).toBe(false);
  });

  it("does not treat historical questions, resolved input or team work as human waits", () => {
    expect(taskNeedsViewerDecision({ ...issue, blockedInboxAttention: null }, [interaction], "viewer-1")).toBe(false);
    expect(taskNeedsViewerDecision(issue, [{ ...interaction, status: "answered" }], "viewer-1")).toBe(false);
    expect(taskNeedsViewerDecision(issue, [{ ...interaction, addresseeAgentId: "manager" }], "viewer-1")).toBe(false);
    expect(taskNeedsViewerDecision({ ...issue, status: "in_progress" }, [interaction], "viewer-1")).toBe(false);
    expect(taskNeedsViewerDecision({ ...issue, status: "complete" }, [interaction], "viewer-1")).toBe(false);
  });
});
