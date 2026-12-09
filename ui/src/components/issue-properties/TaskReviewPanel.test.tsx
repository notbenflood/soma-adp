// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Issue } from "@paperclipai/shared";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import type { TaskReviewSnapshot } from "@/api/issues";
import { IssueRelatedWorkPanel } from "@/components/IssueRelatedWorkPanel";
import { IssuePropertiesPlansTab } from "./IssuePropertiesPlansTab";
import { TaskReviewPanel } from "./TaskReviewPanel";

const api = vi.hoisted(() => ({
  reviewTaskResult: vi.fn(),
  flagTaskInvestigation: vi.fn(),
  submitTaskResult: vi.fn(),
  getDocumentRevision: vi.fn(),
  getTaskDependencyContext: vi.fn(),
  getTaskReview: vi.fn(),
  listDocuments: vi.fn(),
  listAcceptedPlanDecompositions: vi.fn(),
  listInteractions: vi.fn(),
}));
const store = vi.hoisted(() => ({ planDocument: null as unknown, activity: vi.fn() }));
vi.mock("@/api/issues", () => ({ issuesApi: api }));
vi.mock("@/api/activity", () => ({ activityApi: { forIssue: store.activity } }));
vi.mock("@/hooks/useIssuePlanDocument", () => ({ useIssuePlanDocument: () => ({ data: store.planDocument }) }));
vi.mock("@/components/MarkdownBody", () => ({ MarkdownBody: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/IssueDocumentAnnotations", () => ({
  DocumentAnnotationsCountChip: () => null,
  IssueDocumentAnnotations: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/router", () => ({
  Link: ({ children, to, ...props }: ComponentProps<"a"> & { to: string }) => <a href={to} {...props}>{children}</a>,
  useLocation: () => ({ hash: "" }),
}));

const task = {
  id: "worker-task", parentId: "manager-task", assigneeAgentId: "worker",
  statusVersion: 9, status: "in_review", workMode: "standard",
} as Issue;
const review: TaskReviewSnapshot = {
  status: "in_review",
  statusVersion: 9,
  issuedAssignmentRevisionId: "assignment",
  allowedActions: ["start", "accept", "return_for_correction", "cancel", "fail", "investigate"],
  submission: {
    activityId: "submission-9",
    statusVersion: 9,
    assignmentRevisionId: "assignment",
    plan: { issueId: "manager-task", revisionId: "approved-plan" },
    evidenceRevisionIds: ["handoff-1", "checks-1"],
    evidence: [{ key: "handoff", revisionId: "handoff-1" }, { key: "checks", revisionId: "checks-1" }],
  },
};

describe("managed task review", () => {
  let client: QueryClient;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.resetAllMocks();
    store.planDocument = null;
    store.activity.mockResolvedValue([]);
    api.getDocumentRevision.mockImplementation(async (issueId, key, id) => ({
      issueId, key, id, title: null, format: "markdown", body: `Exact body for ${id}`, revisionNumber: 1,
    }));
    api.listAcceptedPlanDecompositions.mockResolvedValue([]);
    api.listInteractions.mockResolvedValue([]);
    api.reviewTaskResult.mockResolvedValue({ activityId: "verdict", statusVersion: 10 });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });

  async function render(node: ReactNode) {
    await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  }

  async function click(label: string, element: ParentNode = container) {
    const button = Array.from(element.querySelectorAll("button")).find(item => item.textContent?.trim() === label);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  }

  function setField(name: string, value: string) {
    const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
    input.value = value;
  }

  it("reads the exact evidence revision and hides write controls from read-only viewers", async () => {
    await render(<TaskReviewPanel issue={task} review={{ ...review, allowedActions: [] }} />);
    await vi.waitFor(() => expect(container.textContent).toContain("Exact body for handoff-1"));
    expect(api.getDocumentRevision).toHaveBeenCalledWith(task.id, "handoff", "handoff-1");
    expect(container.textContent).not.toContain("Accept result");
    expect(container.textContent).not.toContain("Flag for investigation");
  });

  it("returns a correction with the exact submission, requested check and fresh choice", async () => {
    await render(<TaskReviewPanel issue={task} review={review} />);
    await click("Return for correction");
    setField("correction", "Attach the actual test output.");
    setField("checkToRerun", "Run the CSV acceptance check.");
    setField("session", "fresh");
    await click("Return for correction", document.querySelector('[role="dialog"]')!);
    await vi.waitFor(() => expect(api.reviewTaskResult).toHaveBeenCalledWith(task.id, {
      action: "return_for_correction",
      expectedStatusVersion: 9,
      submissionActivityId: "submission-9",
      correction: "Attach the actual test output.",
      checkToRerun: "Run the CSV acceptance check.",
      session: "fresh",
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    }));
  });

  it("keeps an already opened verdict bound to its original result", async () => {
    await render(<TaskReviewPanel issue={task} review={review} />);
    await click("Accept result");
    const latest = { ...review, statusVersion: 10, submission: { ...review.submission!, activityId: "submission-10", statusVersion: 10 } };
    await render(<TaskReviewPanel issue={{ ...task, statusVersion: 10 }} review={latest} />);
    expect(document.querySelector('[role="dialog"] button[type="submit"]')).toHaveProperty("disabled", true);
    await click("Accept result", document.querySelector('[role="dialog"]')!);
    expect(api.reviewTaskResult).not.toHaveBeenCalled();
  });

  it.each([["Cancel task", "cancel"], ["Mark failed", "fail"]])("records %s as its own verdict", async (label, action) => {
    await render(<TaskReviewPanel issue={task} review={review} />);
    await click(label);
    setField("reason", "The scoped attempt has ended.");
    await click(label, document.querySelector('[role="dialog"]')!);
    await vi.waitFor(() => expect(api.reviewTaskResult).toHaveBeenCalledWith(task.id, {
      action, requestId: expect.any(String), expectedStatusVersion: 9,
      submissionActivityId: "submission-9", reason: "The scoped attempt has ended.",
    }));
  });

  it("keeps terminal disposition distinct and retries the same investigation intent", async () => {
    api.flagTaskInvestigation.mockRejectedValueOnce(new ApiError("Investigation Manager unavailable", 409, null))
      .mockResolvedValueOnce({ investigationIssueId: "investigation" });
    await render(<TaskReviewPanel issue={task} review={review} />);
    expect(container.textContent).toContain("Cancel task");
    expect(container.textContent).toContain("Mark failed");
    await click("Flag for investigation");
    setField("expected", "At least one test should run.");
    setField("observed", "Zero tests ran.");
    setField("reason", "Check why a zero-test run passed.");
    const dialog = document.querySelector('[role="dialog"]')!;
    await click("Flag for investigation", dialog);
    await vi.waitFor(() => expect(dialog.textContent).toContain("Investigation Manager unavailable"));
    await click("Flag for investigation", dialog);
    await vi.waitFor(() => expect(container.querySelector('a[href="/issues/investigation"]')).not.toBeNull());
    expect(api.flagTaskInvestigation).toHaveBeenCalledTimes(2);
    expect(api.flagTaskInvestigation.mock.calls[0]).toEqual(api.flagTaskInvestigation.mock.calls[1]);
    expect(api.reviewTaskResult).not.toHaveBeenCalled();
  });

  it("submits saved evidence with the handoff revision first and the issued assignment bound", async () => {
    api.listDocuments.mockResolvedValue([
      { key: "checks", title: "Checks", latestRevisionId: "checks-2", latestRevisionNumber: 2 },
      { key: "handoff", title: "Result handoff", latestRevisionId: "handoff-2", latestRevisionNumber: 2 },
    ]);
    api.submitTaskResult.mockResolvedValue({ status: "in_review" });
    await render(<TaskReviewPanel
      issue={{ ...task, status: "in_progress" }}
      review={{ ...review, status: "in_progress", submission: null, allowedActions: ["submit"] }} />);
    await click("Submit for review");
    const dialog = document.querySelector('[role="dialog"]')!;
    await vi.waitFor(() => expect(dialog.textContent).toContain("Revision 2"));
    await act(async () => {
      const select = dialog.querySelector("select")!;
      select.value = "handoff-2";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    });
    await click("Submit for review", dialog);
    await vi.waitFor(() => expect(api.submitTaskResult).toHaveBeenCalledWith(task.id, {
      expectedStatusVersion: 9, assignmentRevisionId: "assignment", evidenceRevisionIds: ["handoff-2", "checks-2"],
    }));
    expect(api.reviewTaskResult).not.toHaveBeenCalled();
  });

  it("loads the pinned parent plan and preserves the ordinary latest draft", async () => {
    api.getTaskReview.mockResolvedValue(review);
    store.planDocument = { body: "Later local plan draft", latestRevisionId: "newer-plan", latestRevisionNumber: 2, updatedAt: new Date() };
    await render(<IssuePropertiesPlansTab issue={task} />);
    await vi.waitFor(() => expect(container.textContent).toContain("Exact body for approved-plan"));
    expect(api.getDocumentRevision).toHaveBeenCalledWith("manager-task", "plan", "approved-plan");
    expect(container.textContent).toContain("Approved plan for this submission");
    expect(container.textContent).toContain("Later local plan draft");
  });

  it("uses native readiness for prerequisite and dependent labels", async () => {
    const taskEntry = (id: string, label: string, pendingDecision = false) => ({
      id, label, pendingDecision, waitingOn: [], waitingForWorkspace: [],
    });
    api.getTaskDependencyContext.mockResolvedValue({
      waitingOn: ["prerequisite"], waitingForWorkspace: ["workspace"], pendingDecision: false,
      canStart: [taskEntry("ready", "Ready child")], held: [taskEntry("held", "Held child", true)],
      wouldUnlock: [taskEntry("unlocks", "Dependent child")], truncated: false,
    });
    await render(<IssueRelatedWorkPanel issueId={task.id} externalObjectsEnabled={false} />);
    await vi.waitFor(() => expect(container.textContent).toContain("Would unlock"));
    expect(api.getTaskDependencyContext).toHaveBeenCalledWith(task.id);
    expect(container.textContent).toContain("Workspace finalization pending");
    expect(container.textContent).toContain("Decision pending");
    expect(container.querySelector('a[href="/issues/ready"]')?.textContent).toBe("Ready child");
  });
});
