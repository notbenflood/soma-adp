import { taskFilterPresetsApi } from "../api/taskFilterPresets";
import { defaultIssueFilterState } from "../lib/issue-filters";
// @vitest-environment jsdom

import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, Issue, Project } from "@soma-adp/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IssuesList,
  issueAgeBucket,
  issueAgeBucketsCrossed,
  issueAgeSeparatorLabel,
} from "./IssuesList";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useShowAgentCreatedTasks } from "../hooks/useShowAgentCreatedTasks";
import { loadSharedTaskView, saveSharedTaskView, taskCollectionPreferencesStorageKey } from "../lib/task-collection-preferences";

const companyState = vi.hoisted(() => ({
  selectedCompanyId: "company-1",
}));

const dialogState = vi.hoisted(() => ({
  openNewIssue: vi.fn(),
}));

const mockIssuesApi = vi.hoisted(() => ({
  get: vi.fn(),
  listAll: vi.fn(),
  list: vi.fn(),
  listLabels: vi.fn(),
}));

const mockKanbanBoard = vi.hoisted(() => vi.fn());
const mockNavigate = vi.hoisted(() => vi.fn());

const mockAuthApi = vi.hoisted(() => ({
  getSession: vi.fn(),
}));

const mockAccessApi = vi.hoisted(() => ({
  listMembers: vi.fn(),
  listUserDirectory: vi.fn(),
}));

const mockExecutionWorkspacesApi = vi.hoisted(() => ({
  list: vi.fn(),
  listSummaries: vi.fn(),
}));

const mockInstanceSettingsApi = vi.hoisted(() => ({
  getExperimental: vi.fn(),
}));

const mockExternalObjectsApi = vi.hoisted(() => ({
  getIssueSummaries: vi.fn(),
}));

vi.mock("../context/CompanyContext", () => ({
  useCompany: () => companyState,
}));

vi.mock("../context/DialogContext", () => ({
  useDialog: () => dialogState,
  useDialogActions: () => dialogState,
}));

vi.mock("@/lib/router", () => ({
  useNavigate: () => mockNavigate,
  Link: ({
    children,
    to,
    state: _state,
    issuePrefetch: _issuePrefetch,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    to: string;
    state?: unknown;
    issuePrefetch?: unknown;
  }) => (
    <a href={to} {...props}>{children}</a>
  ),
}));

vi.mock("../api/issues", () => ({
  issuesApi: {
    ...mockIssuesApi,
    listCompact: mockIssuesApi.list,
  },
}));

vi.mock("../api/auth", () => ({
  authApi: mockAuthApi,
}));

vi.mock("../api/access", () => ({
  accessApi: mockAccessApi,
}));

vi.mock("@/api/access", () => ({
  accessApi: mockAccessApi,
}));

vi.mock("../api/execution-workspaces", () => ({
  executionWorkspacesApi: mockExecutionWorkspacesApi,
}));

vi.mock("../api/instanceSettings", () => ({
  instanceSettingsApi: mockInstanceSettingsApi,
}));

vi.mock("../api/externalObjects", () => ({
  externalObjectsApi: mockExternalObjectsApi,
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

vi.mock("./IssueRow", async (importOriginal) => ({
  ...await importOriginal<typeof import("./IssueRow")>(),
  IssueRow: ({
    issue,
    desktopMetaLeading,
    desktopTrailing,
    titleClassName,
    checklistStepNumber,
    checklistCurrentStep,
    checklistDependencyChips,
    checklistRowId,
    externalObjectSummary,
    presentation,
    leadingControl,
    treeGuides,
    showIdentifier,
    trailingMeta,
  }: {
    issue: Issue;
    desktopMetaLeading?: ReactNode;
    desktopTrailing?: ReactNode;
    titleClassName?: string;
    checklistStepNumber?: number | string | null;
    checklistCurrentStep?: boolean;
    checklistDependencyChips?: ReactNode;
    checklistRowId?: string;
    externalObjectSummary?: { total: number } | null;
    presentation?: "legacy" | "task";
    leadingControl?: ReactNode;
    treeGuides?: number;
    showIdentifier?: boolean;
    trailingMeta?: ReactNode;
  }) => (
    <div
      data-testid="issue-row"
      data-presentation={presentation}
      data-tree-guides={treeGuides ?? 0}
      data-show-identifier={showIdentifier ? "true" : "false"}
      data-trailing-meta={typeof trailingMeta === "string" ? trailingMeta : undefined}
      data-has-desktop-trailing={desktopTrailing ? "true" : "false"}
      id={checklistRowId}
      data-step={checklistStepNumber ?? undefined}
      data-current-step={checklistCurrentStep ? "true" : undefined}
      data-title-class={titleClassName ?? undefined}
    >
      <span>{issue.title}</span>
      {leadingControl}
      {externalObjectSummary ? (
        <span data-testid="external-object-summary">{externalObjectSummary.total}</span>
      ) : null}
      {desktopMetaLeading}
      {desktopTrailing}
      {trailingMeta}
      {checklistDependencyChips}
    </div>
  ),
}));

vi.mock("./KanbanBoard", () => ({
  KANBAN_BOARD_HIGH_VOLUME_THRESHOLD: 100,
  KANBAN_COLD_STATUSES: ["inbox", "complete", "cancelled"],
  KANBAN_COLUMN_DEFAULT_PAGE_SIZE: 10,
  KANBAN_COLUMN_PAGE_SIZE_OPTIONS: [10, 25, 50],
  KanbanBoard: (props: {
    issues: Issue[];
    compactCards?: boolean;
    collapsedStatuses?: string[];
    initialVisibleCount?: number;
    revealIncrement?: number;
  }) => {
    mockKanbanBoard(props);
    return (
      <div data-testid="kanban-board">
        {props.issues.map((issue) => (
          <span key={issue.id}>{issue.title}</span>
        ))}
      </div>
    );
  },
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function createIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: "issue-1",
    identifier: "PAP-1",
    companyId: "company-1",
    projectId: null,
    projectWorkspaceId: null,
    goalId: null,
    parentId: null,
    title: "Issue title",
    description: null,
    status: "up_next",
    priority: "medium",
    reviewPolicy: null,
    assigneeAgentId: null,
    assigneeUserId: null,
    responsibleUserId: null,
    createdByAgentId: null,
    createdByUserId: "person",
    issueNumber: 1,
    requestDepth: 0,
    billingCode: null,
    assigneeAdapterOverrides: null,
    executionWorkspaceId: null,
    executionWorkspacePreference: null,
    executionWorkspaceSettings: null,
    checkoutRunId: null,
    executionRunId: null,
    executionAgentNameKey: null,
    executionLockedAt: null,
    startedAt: null,
    completedAt: null,
    cancelledAt: null,
    hiddenAt: null,
    createdAt: new Date("2026-04-07T00:00:00.000Z"),
    updatedAt: new Date("2026-04-07T00:00:00.000Z"),
    labels: [],
    labelIds: [],
    myLastTouchAt: null,
    lastExternalCommentAt: null,
    lastActivityAt: null,
    isUnreadForMe: false,
    ...overrides,
    workMode: overrides.workMode ?? "standard",
  };
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function flushAnimationFrame() {
  await act(async () => {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    await Promise.resolve();
  });
}

async function waitForAssertion(assertion: () => void, attempts = 20) {
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await flush();
    }
  }

  throw lastError;
}

async function waitForMicrotaskAssertion(assertion: () => void, attempts = 20) {
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  throw lastError;
}

function setDocumentScrollMetrics({
  innerHeight,
  scrollY,
  scrollHeight,
}: {
  innerHeight: number;
  scrollY: number;
  scrollHeight: number;
}) {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight });
  Object.defineProperty(window, "scrollY", { configurable: true, value: scrollY });
  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: scrollHeight });
}

function renderWithQueryClient(node: ReactNode, container: HTMLDivElement) {
  const root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          {node}
        </TooltipProvider>
      </QueryClientProvider>,
    );
  });

  return { root, queryClient };
}

describe("IssuesList", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    dialogState.openNewIssue.mockReset();
    mockKanbanBoard.mockReset();
    mockNavigate.mockReset();
    mockIssuesApi.list.mockReset();
    mockIssuesApi.listLabels.mockReset();
    mockAuthApi.getSession.mockReset();
    mockAccessApi.listMembers.mockReset();
    mockAccessApi.listUserDirectory.mockReset();
    mockExecutionWorkspacesApi.list.mockReset();
    mockExecutionWorkspacesApi.listSummaries.mockReset();
    mockInstanceSettingsApi.getExperimental.mockReset();
    mockExternalObjectsApi.getIssueSummaries.mockReset();
    mockIssuesApi.list.mockResolvedValue([]);
    mockIssuesApi.listAll.mockResolvedValue([]);
    mockIssuesApi.listLabels.mockResolvedValue([]);
    mockAuthApi.getSession.mockResolvedValue({ user: null, session: null });
    mockAccessApi.listMembers.mockResolvedValue({ members: [], access: {} });
    mockAccessApi.listUserDirectory.mockResolvedValue({ users: [] });
    mockExecutionWorkspacesApi.list.mockResolvedValue([]);
    mockExecutionWorkspacesApi.listSummaries.mockResolvedValue([]);
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({
      enableIsolatedWorkspaces: false,
      enableExternalObjects: false,

    });
    setDocumentScrollMetrics({ innerHeight: 600, scrollY: 0, scrollHeight: 2400 });
    mockExternalObjectsApi.getIssueSummaries.mockResolvedValue({ summaries: {} });
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    container.remove();
  });

  it.each([true])("shows the project icon to the left of the task group name (streamlined=%s)", async (streamlined) => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    saveSharedTaskView("company-1", { groupBy: "project" });
    const project = { id: "project-1", name: "Atlas", icon: "rocket" } as Project;
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue({ projectId: project.id })]}
        agents={[]}
        projects={[project]}
        viewStateKey="paperclip:issues-view"
        onUpdateIssue={() => undefined}
      />,
      container,
    );
    try {
      await waitForAssertion(() => {
        const group = [...container.querySelectorAll("button[aria-expanded]")]
          .find((button) => button.textContent === "Atlas");
        const tile = group?.lastElementChild?.previousElementSibling;
        expect(tile?.querySelector(".lucide-rocket")).toBeTruthy();
        expect(tile?.getAttribute("aria-hidden")).toBe("true");
      });
    } finally {
      act(() => root.unmount());
    }
  });


  it.each([{ initialStatuses: [] }, { initialStatuses: ["up_next", "in_progress", "ready_for_review", "blocked"] }])(
    "restores changed status filters after remounting a preset view (%j)",
    async ({ initialStatuses }) => {
      const issues = [
        createIssue({ id: "up_next", title: "Open task", status: "up_next" }),
        createIssue({ id: "blocked", title: "Attention task", status: "blocked" }),
      ];
      const list = (
        <IssuesList issues={issues} agents={[]} projects={[]}
          viewStateKey="paperclip:test-issues" initialStatuses={initialStatuses}
          onUpdateIssue={() => undefined} />
      );
      const first = renderWithQueryClient(list, container);
      await waitForAssertion(() => {
        expect(container.textContent).toContain("Open task");
      });
      const filterButton = Array.from(container.querySelectorAll("button"))
        .find((button) => /^(Filter|Filters)/.test(button.title || button.textContent || ""));
      expect(filterButton).toBeDefined();
      await act(() => filterButton!.click());
      const doneButton = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot="popover-content"] button'))
        .find(button => button.textContent === "Blocked");
      expect(doneButton).toBeDefined();
      await act(() => doneButton!.click());
      await waitForAssertion(() => {
        expect(container.textContent).not.toContain("Open task");
        expect(container.textContent).toContain("Attention task");
      });
      await act(() => first.root.unmount());
      // A new root models navigation away and back, or a reload.
      const second = renderWithQueryClient(list, container);
      await waitForAssertion(() => {
        expect(container.textContent).not.toContain("Open task");
        expect(container.textContent).toContain("Attention task");
      });
      await act(() => second.root.unmount());
    },
  );

  it("seeds a new preset view but restores an explicitly cleared saved status filter", async () => {
    const issues = [
      createIssue({ id: "up_next", title: "Open task", status: "up_next" }),
      createIssue({ id: "complete", title: "Completed task", status: "complete" }),
    ];
    const list = (
      <IssuesList issues={issues} agents={[]} projects={[]}
        viewStateKey="paperclip:test-issues:active" initialStatuses={["up_next"]}
        onUpdateIssue={() => undefined} />
    );
    const first = renderWithQueryClient(list, container);
    await waitForAssertion(() => {
      expect(container.textContent).toContain("Open task");
      expect(container.textContent).not.toContain("Completed task");
    });
    await act(() => first.root.unmount());
    localStorage.setItem("paperclip:test-issues:active:company-1", JSON.stringify({ statuses: [] }));
    const second = renderWithQueryClient(list, container);
    await waitForAssertion(() => {
      expect(container.textContent).toContain("Open task");
      expect(container.textContent).toContain("Completed task");
    });
    await act(() => second.root.unmount());
  });

  it("keeps saved filters separate when switching between Tasks view collections", async () => {
    localStorage.setItem("paperclip:issues-view:company-1", JSON.stringify({ statuses: ["done"] }));
    const issues = [
      createIssue({ id: "up_next", title: "Open task", status: "up_next" }),
      createIssue({ id: "complete", title: "Completed task", status: "complete" }),
    ];
    for (const collection of ["all", "active", "all"]) {
      const { root } = renderWithQueryClient(
        <IssuesList issues={issues} agents={[]} projects={[]}
          viewStateKey={collection === "all" ? "paperclip:issues-view" : "paperclip:issues-view:active"}
          initialStatuses={collection === "all" ? [] : ["up_next"]}
          onUpdateIssue={() => undefined} />,
        container,
      );
      await waitForAssertion(() => {
        expect(container.textContent).toContain(collection === "all" ? "Completed task" : "Open task");
        expect(container.textContent).not.toContain(collection === "all" ? "Open task" : "Completed task");
      });
      await act(() => root.unmount());
    }
  });

  it("lets an explicit assignee link show completed tasks despite a status preset", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue({ title: "Assigned completed task", status: "complete", assigneeAgentId: "agent-1" })]}
        agents={[]} projects={[]} viewStateKey="paperclip:test-issues"
        initialStatuses={["up_next"]} initialAssignees={["agent-1"]}
        onUpdateIssue={() => undefined} />,
      container,
    );
    await waitForAssertion(() => {
      expect(container.textContent).toContain("Assigned completed task");
    });
    await act(() => root.unmount());
  });

  it("forwards external-object summaries into issue rows", async () => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({
      enableIsolatedWorkspaces: false,
      enableExternalObjects: true,
    });
    mockExternalObjectsApi.getIssueSummaries.mockResolvedValue({
      summaries: {
        "issue-1": {
          total: 2,
          byStatusCategory: { failed: 1, succeeded: 1 },
          byLiveness: { fresh: 2 },
          highestSeverity: "danger",
          staleCount: 0,
          authRequiredCount: 0,
          unreachableCount: 0,
          objects: [],
        },
      },
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockExternalObjectsApi.getIssueSummaries).toHaveBeenCalledWith("company-1", ["issue-1"]);
      expect(container.querySelector("[data-testid='external-object-summary']")?.textContent).toBe("2");
    });

    act(() => {
      root.unmount();
    });
  });

  it("keeps the canonical task-row presentation opt in per collection", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const row = container.querySelector("[data-testid='issue-row']");
      expect(row?.getAttribute("data-presentation")).toBe("task");
      expect(row?.getAttribute("data-show-identifier")).toBe("true");
      expect(row?.getAttribute("data-trailing-meta")).toMatch(/\S/);
      expect(row?.getAttribute("data-trailing-meta")).not.toContain("Updated");
      expect(row?.getAttribute("data-has-desktop-trailing")).toBe("false");
      expect(row?.querySelector('[data-slot="task-row-disclosure-spacer"]')).not.toBeNull();
    });

    act(() => root.unmount());
  });

  it("reserves a disclosure column after each ancestor guide in canonical task trees", async () => {
    localStorage.setItem("paperclip:test-issues:company-1", JSON.stringify({ showChildTasks: true }));
    const parent = createIssue({ id: "parent", identifier: "PAP-1", title: "Parent task" });
    const child = createIssue({ id: "child", identifier: "PAP-2", parentId: parent.id, title: "Child task" });
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[parent, child]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const rows = Array.from(container.querySelectorAll('[data-testid="issue-row"]'));
      const parentRow = rows.find((row) => row.textContent?.includes("Parent task"));
      const childRow = rows.find((row) => row.textContent?.includes("Child task"));
      expect(parentRow?.getAttribute("data-tree-guides")).toBe("0");
      expect(parentRow?.querySelector('button[aria-label="Collapse sub-tasks"]')).not.toBeNull();
      expect(childRow?.getAttribute("data-tree-guides")).toBe("1");
      expect(childRow?.querySelector('[data-slot="task-row-disclosure-spacer"]')).not.toBeNull();
    });

    act(() => root.unmount());
  });

  it("keeps the shared collection toolbar opt in per surface", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const column = container.querySelector(".task-reading-column");
      expect(column?.querySelector("[role='toolbar'][aria-label='Task controls']")).not.toBeNull();
      expect(column?.querySelector("[data-issue-row-id]")).not.toBeNull();
    });

    act(() => root.unmount());
  });

  it("does not load external-object summaries when the experimental flag is disabled", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockInstanceSettingsApi.getExperimental).toHaveBeenCalled();
      expect(container.querySelector("[data-testid='issue-row']")).not.toBeNull();
    });
    expect(mockExternalObjectsApi.getIssueSummaries).not.toHaveBeenCalled();

    act(() => {
      root.unmount();
    });
  });

  it("filters issue rows by external-object status summaries", async () => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({
      enableIsolatedWorkspaces: false,
      enableExternalObjects: true,
    });
    const failedIssue = createIssue({ id: "issue-failed", identifier: "PAP-10", title: "Failed external object" });
    const freshIssue = createIssue({ id: "issue-fresh", identifier: "PAP-11", title: "Fresh external object" });
    const noObjectIssue = createIssue({ id: "issue-none", identifier: "PAP-12", title: "No external object" });
    localStorage.setItem("paperclip:test-issues:company-1", JSON.stringify({ externalObjectStatuses: ["failed"] }));
    mockExternalObjectsApi.getIssueSummaries.mockResolvedValue({
      summaries: {
        "issue-failed": {
          total: 1,
          byStatusCategory: { failed: 1 },
          byLiveness: { fresh: 1 },
          highestSeverity: "danger",
          staleCount: 0,
          authRequiredCount: 0,
          unreachableCount: 0,
          objects: [],
        },
        "issue-fresh": {
          total: 1,
          byStatusCategory: { succeeded: 1 },
          byLiveness: { fresh: 1 },
          highestSeverity: "success",
          staleCount: 0,
          authRequiredCount: 0,
          unreachableCount: 0,
          objects: [],
        },
      },
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[failedIssue, freshIssue, noObjectIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockExternalObjectsApi.getIssueSummaries).toHaveBeenCalledWith(
        "company-1",
        ["issue-failed", "issue-fresh", "issue-none"],
      );
      expect(container.textContent).toContain("Failed external object");
      expect(container.textContent).not.toContain("Fresh external object");
      expect(container.textContent).not.toContain("No external object");
    });

    act(() => {
      root.unmount();
    });
  });

  it("renders server search results instead of filtering the full issue list locally", async () => {
    const localIssue = createIssue({ id: "issue-local", identifier: "PAP-1", title: "Local issue" });
    const serverIssue = createIssue({ id: "issue-server", identifier: "PAP-2", title: "Server result" });

    mockIssuesApi.list.mockResolvedValue([serverIssue]);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[localIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        initialSearch="server"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockIssuesApi.list).toHaveBeenCalledWith("company-1", {
        q: "server",
        archiveState: "active",
        projectId: undefined,
        limit: 200,
      }, { signal: expect.any(AbortSignal) });
      expect(container.textContent).toContain("Server result");
      expect(container.textContent).not.toContain("Local issue");
    });

    act(() => {
      root.unmount();
    });
  });

  it("keeps server-side search scoped to the provided parent issue filters", async () => {
    const localIssue = createIssue({ id: "issue-local", identifier: "PAP-1", title: "Local issue" });
    const serverIssue = createIssue({ id: "issue-server", identifier: "PAP-2", title: "Server result" });

    mockIssuesApi.list.mockResolvedValue([serverIssue]);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[localIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        initialSearch="server"
        searchFilters={{ parentId: "parent-1" }}
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockIssuesApi.list).toHaveBeenCalledWith("company-1", {
        q: "server",
        archiveState: "active",
        projectId: undefined,
        parentId: "parent-1",
        limit: 200,
      }, { signal: expect.any(AbortSignal) });
      expect(container.textContent).toContain("Server result");
      expect(container.textContent).not.toContain("Local issue");
    });

    act(() => {
      root.unmount();
    });
  });

  it("uses the supplied create defaults and label for sub-issue lists", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        baseCreateIssueDefaults={{ parentId: "parent-1", projectId: "project-1" }}
        createIssueLabel="Sub-issue"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const button = Array.from(container.querySelectorAll("button")).find(
        (candidate) => candidate.textContent?.includes("New Sub-issue"),
      );
      expect(button).not.toBeUndefined();
    });

    await act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find(
        (candidate) => candidate.textContent?.includes("New Sub-issue"),
      );
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(dialogState.openNewIssue).toHaveBeenCalledWith({
      parentId: "parent-1",
      projectId: "project-1",
    });

    act(() => {
      root.unmount();
    });
  });

  it("uses workspace group defaults when creating an issue from a grouped section", async () => {
    localStorage.setItem(
      "paperclip:test-issues:company-1",
      JSON.stringify({ groupBy: "workspace", sortField: "updated", sortDir: "desc" }),
    );
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({ enableIsolatedWorkspaces: true });
    mockExecutionWorkspacesApi.listSummaries.mockResolvedValue([
      {
        id: "execution-workspace-1",
        name: "Feature Branch",
        mode: "isolated_workspace",
        projectWorkspaceId: "project-workspace-1",
      },
    ]);

    const issue = createIssue({
      id: "issue-workspace",
      projectId: "project-1",
      projectWorkspaceId: "project-workspace-1",
      executionWorkspaceId: "execution-workspace-1",
    });
    const project = {
      id: "project-1",
      name: "Paperclip App",
      color: null,
      workspaces: [{ id: "project-workspace-1", name: "Primary workspace" }],
      primaryWorkspace: { id: "project-workspace-1" },
      executionWorkspacePolicy: { defaultProjectWorkspaceId: "project-workspace-1" },
    } as Project;

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[issue]}
        agents={[]}
        projects={[project]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const button = container.querySelector<HTMLButtonElement>('button[aria-label="New task in Feature Branch"]');
      expect(button).not.toBeNull();
    });

    await act(async () => {
      const button = container.querySelector<HTMLButtonElement>('button[aria-label="New task in Feature Branch"]');
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(dialogState.openNewIssue).toHaveBeenCalledWith({
      executionWorkspaceId: "execution-workspace-1",
      executionWorkspaceMode: "reuse_existing",
      projectId: "project-1",
      projectWorkspaceId: "project-workspace-1",
    });

    act(() => {
      root.unmount();
    });
  });

  it("renders the opt-in sub-issue progress summary with workflow next-up linking", async () => {
    const doneIssue = createIssue({
      id: "issue-done",
      identifier: "PAP-1",
      title: "Completed setup",
      status: "complete",
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });
    const nextIssue = createIssue({
      id: "issue-next",
      identifier: "PAP-2",
      title: "Implement next slice",
      status: "up_next",
      createdAt: new Date("2026-04-02T00:00:00.000Z"),
      blockedBy: [{
        id: "issue-done",
        identifier: "PAP-1",
        title: "Completed setup",
        status: "complete",
        priority: "medium",
        assigneeAgentId: null,
        assigneeUserId: null,
      }],
    });
    const blockedIssue = createIssue({
      id: "issue-blocked",
      identifier: "PAP-3",
      title: "Blocked follow-up",
      status: "blocked",
      createdAt: new Date("2026-04-03T00:00:00.000Z"),
    });
    const cancelledIssue = createIssue({
      id: "issue-cancelled",
      identifier: "PAP-4",
      title: "Cancelled follow-up",
      status: "cancelled",
      createdAt: new Date("2026-04-04T00:00:00.000Z"),
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[cancelledIssue, blockedIssue, nextIssue, doneIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        showProgressSummary
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const progress = container.querySelector('[role="progressbar"]');
      expect(progress).not.toBeNull();
      expect(progress?.getAttribute("aria-valuenow")).toBe("1");
      expect(progress?.getAttribute("aria-valuemax")).toBe("3");
      expect(container.textContent).toContain("1/3 done");
      expect(container.textContent).toContain("0 in progress");
      expect(container.textContent).toContain("1 blocked");
      expect(container.textContent).not.toContain("Done 1");
      expect(container.textContent).toContain("Next up");
      const link = container.querySelector('a[href="/issues/PAP-2"]');
      expect(link?.textContent).toContain("Implement next slice");
      expect(container.querySelector('[title="Cancelled: 1"]')).toBeNull();
    });

    act(() => {
      root.unmount();
    });
  });

  it("adds checklist affordances for workflow-sorted sub-issue lists", async () => {
    const issueDone = createIssue({
      id: "issue-done",
      identifier: "PAP-1",
      title: "Done first",
      status: "complete",
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });
    const issueBlocked = createIssue({
      id: "issue-blocked",
      identifier: "PAP-2",
      title: "Blocked issue",
      status: "blocked",
      blockedBy: [{ id: "issue-active", identifier: "PAP-3", title: "Active blocker", status: "up_next", priority: "medium", assigneeAgentId: null, assigneeUserId: null }],
      createdAt: new Date("2026-04-02T00:00:00.000Z"),
    });
    const issueActive = createIssue({
      id: "issue-active",
      identifier: "PAP-3",
      title: "Active blocker",
      status: "up_next",
      createdAt: new Date("2026-04-03T00:00:00.000Z"),
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[issueBlocked, issueActive, issueDone]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        defaultSortField="workflow"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const rows = Array.from(container.querySelectorAll('[data-testid="issue-row"]'));
      expect(rows).toHaveLength(3);
      expect(rows.map((row) => row.getAttribute("data-step"))).toEqual(["1", "2", "3"]);
      expect(container.textContent?.replace(/\s+/g, "")).toContain("1.PAP-1");
      expect(container.textContent?.replace(/\s+/g, "")).toContain("2.PAP-3");
      expect(rows.filter((row) => row.getAttribute("data-current-step") === "true")).toHaveLength(1);
      expect(rows.find((row) => row.textContent?.includes("Active blocker"))?.getAttribute("data-current-step")).toBe("true");
      expect(rows.find((row) => row.textContent?.includes("Done first"))?.getAttribute("data-title-class")).toContain("text-muted-foreground");
      expect(container.textContent).toContain("blocked by PAP-3 · step 2");
    });

    act(() => {
      root.unmount();
    });
  });

  it("hides the Priority option from the Sort and Group menus while priority UI is off (PAP-411)", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue({ id: "issue-1", identifier: "PAP-1", title: "Task one" })]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="issue-row"]').length).toBeGreaterThan(0);
    });

    const sortButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.getAttribute("title") === "Sort",
    );
    expect(sortButton).toBeTruthy();
    act(() => {
      sortButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await waitForAssertion(() => {
      const labels = Array.from(document.body.querySelectorAll("button")).map((b) => b.textContent ?? "");
      // Status sort option renders, but the Priority option is gated off (PAP-411).
      expect(labels.some((text) => text.includes("Status"))).toBe(true);
      expect(labels.some((text) => text.includes("Priority"))).toBe(false);
    });

    const groupButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.getAttribute("title") === "Group",
    );
    expect(groupButton).toBeTruthy();
    act(() => {
      groupButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await waitForAssertion(() => {
      const labels = Array.from(document.body.querySelectorAll("button")).map((b) => b.textContent ?? "");
      expect(labels.some((text) => text.includes("Status"))).toBe(true);
      expect(labels.some((text) => text.includes("Priority"))).toBe(false);
    });

    act(() => {
      root.unmount();
    });
  });

  it("hides the workflow blocker chip when a sub-issue is blocked only by its previous sibling", async () => {
    localStorage.setItem("paperclip:test-issues:company-1", JSON.stringify({ showChildTasks: true, sortField: "workflow", sortDir: "asc" }));
    const firstChild = createIssue({
      id: "issue-first-child",
      identifier: "PAP-1",
      parentId: "issue-parent",
      title: "First child",
      status: "up_next",
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });
    const secondChild = createIssue({
      id: "issue-second-child",
      identifier: "PAP-2",
      parentId: "issue-parent",
      title: "Second child",
      status: "blocked",
      blockedBy: [
        {
          id: "issue-first-child",
          identifier: "PAP-1",
          title: "First child",
          status: "up_next",
          priority: "medium",
          assigneeAgentId: null,
          assigneeUserId: null,
        },
      ],
      createdAt: new Date("2026-04-02T00:00:00.000Z"),
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[secondChild, firstChild]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        defaultSortField="workflow"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const rows = Array.from(container.querySelectorAll('[data-testid="issue-row"]'));
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.getAttribute("data-step"))).toEqual(["1", "2"]);
      expect(container.textContent).not.toContain("blocked by PAP-1");
    });

    act(() => {
      root.unmount();
    });
  });

  it("collapses multiple workflow blocker chips to the first blocker and a count", async () => {
    const issueDone = createIssue({
      id: "issue-done",
      identifier: "PAP-1",
      title: "Done first",
      status: "complete",
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });
    const firstBlocker = createIssue({
      id: "issue-first-blocker",
      identifier: "PAP-2",
      title: "First blocker",
      status: "up_next",
      createdAt: new Date("2026-04-02T00:00:00.000Z"),
    });
    const secondBlocker = createIssue({
      id: "issue-second-blocker",
      identifier: "PAP-3",
      title: "Second blocker",
      status: "up_next",
      createdAt: new Date("2026-04-03T00:00:00.000Z"),
    });
    const thirdBlocker = createIssue({
      id: "issue-third-blocker",
      identifier: "PAP-4",
      title: "Third blocker",
      status: "up_next",
      createdAt: new Date("2026-04-04T00:00:00.000Z"),
    });
    const issueBlocked = createIssue({
      id: "issue-blocked",
      identifier: "PAP-5",
      title: "Blocked issue",
      status: "blocked",
      blockedBy: [
        {
          id: "issue-first-blocker",
          identifier: "PAP-2",
          title: "First blocker",
          status: "up_next",
          priority: "medium",
          assigneeAgentId: null,
          assigneeUserId: null,
        },
        {
          id: "issue-second-blocker",
          identifier: "PAP-3",
          title: "Second blocker",
          status: "up_next",
          priority: "medium",
          assigneeAgentId: null,
          assigneeUserId: null,
        },
        {
          id: "issue-third-blocker",
          identifier: "PAP-4",
          title: "Third blocker",
          status: "up_next",
          priority: "medium",
          assigneeAgentId: null,
          assigneeUserId: null,
        },
      ],
      createdAt: new Date("2026-04-05T00:00:00.000Z"),
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[issueBlocked, thirdBlocker, secondBlocker, firstBlocker, issueDone]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        defaultSortField="workflow"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("blocked by PAP-2");
      expect(container.textContent).toContain("... and 2 more");
      expect(container.textContent).not.toContain("blocked by PAP-3");
      expect(container.textContent).not.toContain("blocked by PAP-4");
      const blockerButtons = Array.from(container.querySelectorAll("button"))
        .filter((button) => button.textContent?.includes("blocked by"));
      expect(blockerButtons).toHaveLength(1);
      expect(blockerButtons[0]?.textContent).toBe("blocked by PAP-2 · step 2 ... and 2 more");
    });

    act(() => {
      root.unmount();
    });
  });

  it("uses hierarchical checklist step numbers when nested rows render inline", async () => {
    localStorage.setItem("paperclip:test-issues:company-1", JSON.stringify({ showChildTasks: true, sortField: "workflow", sortDir: "asc" }));
    const firstRoot = createIssue({
      id: "issue-first-root",
      identifier: "PAP-1",
      title: "First root",
      status: "complete",
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });
    const parent = createIssue({
      id: "issue-parent",
      identifier: "PAP-2",
      title: "Parent slice",
      status: "up_next",
      createdAt: new Date("2026-04-02T00:00:00.000Z"),
    });
    const nextRoot = createIssue({
      id: "issue-next-root",
      identifier: "PAP-3",
      title: "Next root",
      status: "up_next",
      createdAt: new Date("2026-04-03T00:00:00.000Z"),
    });
    const grandchild = createIssue({
      id: "issue-grandchild",
      identifier: "PAP-4",
      title: "Nested cancelled cleanup",
      status: "cancelled",
      parentId: "issue-parent",
      createdAt: new Date("2026-04-04T00:00:00.000Z"),
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[grandchild, nextRoot, firstRoot, parent]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        defaultSortField="workflow"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const rows = Array.from(container.querySelectorAll('[data-testid="issue-row"]'));
      expect(rows).toHaveLength(4);
      expect(rows.map((row) => row.textContent)).toEqual([
        expect.stringContaining("First root"),
        expect.stringContaining("Parent slice"),
        expect.stringContaining("Nested cancelled cleanup"),
        expect.stringContaining("Next root"),
      ]);
      expect(rows.map((row) => row.getAttribute("data-step"))).toEqual(["1", "2", "2.1", "3"]);
    });

    act(() => {
      root.unmount();
    });
  });

  it("hides the sub-issue progress summary unless it is enabled with multiple sub-issues", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        showProgressSummary
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.querySelector('[role="progressbar"]')).toBeNull();
    });

    act(() => {
      root.unmount();
    });
  });

  it("shows waiting on blockers when every remaining sub-issue is blocked", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[
          createIssue({
            id: "issue-done",
            identifier: "PAP-1",
            title: "Completed setup",
            status: "complete",
            createdAt: new Date("2026-04-01T00:00:00.000Z"),
          }),
          createIssue({
            id: "issue-blocked",
            identifier: "PAP-2",
            title: "Blocked follow-up",
            status: "blocked",
            createdAt: new Date("2026-04-02T00:00:00.000Z"),
          }),
        ]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        showProgressSummary
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Waiting on blockers");
      const link = container.querySelector('a[href="/issues/PAP-2"]');
      expect(link?.textContent).toContain("Blocked follow-up");
    });

    act(() => {
      root.unmount();
    });
  });

  it.each([true])("restores typed project search without leaking to another project (streamlined=%s)", async streamlined => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    const list = (projectId: string, initialSearch?: string) => <IssuesList issues={[]} agents={[]} projects={[]}
      projectId={projectId} viewStateKey="paperclip:project-issues-view" initialSearch={initialSearch} onUpdateIssue={() => undefined} />;
    const first = renderWithQueryClient(list("p1"), container);
    await waitForMicrotaskAssertion(() => expect(first.queryClient.getQueryState(["auth", "session"])?.status).toBe("success"));
    // Settle the shell flag before typing: an async switch replaces the list.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => { setter.call(input, "Engineering"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    await act(async () => first.root.unmount());
    const second = renderWithQueryClient(list("p1"), container);
    await waitForAssertion(() => expect(container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')?.value).toBe("Engineering"));
    await act(async () => second.root.unmount());
    const other = renderWithQueryClient(list("p2"), container);
    await waitForAssertion(() => expect(container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')?.value).toBe(""));
    await act(async () => other.root.unmount());
    const clear = renderWithQueryClient(list("p1", ""), container);
    await waitForMicrotaskAssertion(() => expect(clear.queryClient.getQueryState(["auth", "session"])?.status).toBe("success"));
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')?.value).toBe("");
    await act(async () => clear.root.unmount());
    const cleared = renderWithQueryClient(list("p1"), container);
    await waitForAssertion(() => expect(container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')?.value).toBe(""));
    await act(async () => cleared.root.unmount());
  });

  it.each([true])("drops a pending search draft when project scope changes before debounce (streamlined=%s)", async streamlined => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    const list = (projectId: string) => <IssuesList issues={[]} agents={[]} projects={[]}
      projectId={projectId} viewStateKey="paperclip:project-issues-view" onUpdateIssue={() => undefined} />;
    const first = renderWithQueryClient(list("p1"), container);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => { setter.call(input, "Engineering"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => first.root.render(<QueryClientProvider client={first.queryClient}><TooltipProvider>{list("p2")}</TooltipProvider></QueryClientProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')?.value).toBe("");
    await act(async () => first.root.unmount());
    const restored = renderWithQueryClient(list("p2"), container);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')?.value).toBe("");
    await act(async () => restored.root.unmount());
  });

  it.each([true])("an explicit empty URL search supersedes a pending draft without losing focus (streamlined=%s)", async streamlined => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    const list = (initialSearch?: string) => <IssuesList issues={[]} agents={[]} projects={[]}
      viewStateKey="paperclip:test-issues" initialSearch={initialSearch} onUpdateIssue={() => undefined} />;
    const first = renderWithQueryClient(list(), container);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => { input.focus(); setter.call(input, "Engineering"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => first.root.render(<QueryClientProvider client={first.queryClient}><TooltipProvider>{list("")}</TooltipProvider></QueryClientProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(container.querySelector('input[aria-label="Search tasks"]')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("");
    await act(async () => first.root.unmount());
    const restored = renderWithQueryClient(list(), container);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')?.value).toBe("");
    await act(async () => restored.root.unmount());
  });

  it("debounces search updates so typing does not notify the page on every keystroke", async () => {
    vi.useFakeTimers();

    const onSearchChange = vi.fn();
    const localIssue = createIssue({ id: "issue-local", identifier: "PAP-1", title: "Local issue" });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[localIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onSearchChange={onSearchChange}
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    const input = container.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    expect(valueSetter).toBeTypeOf("function");

    act(() => {
      if (!input || !valueSetter) return;
      valueSetter.call(input, "a");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      valueSetter.call(input, "ab");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(onSearchChange).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(249);
    });

    expect(onSearchChange).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
    });

    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith("ab");

    act(() => {
      root.unmount();
    });
  });

  it("shows a refinement hint when search results hit the live search cap", async () => {
    const serverIssues = Array.from({ length: 200 }, (_, index) =>
      createIssue({
        id: `issue-${index + 1}`,
        identifier: `PAP-${index + 1}`,
        title: `Server result ${index + 1}`,
      }),
    );

    localStorage.setItem(
      "paperclip:test-issues:company-1",
      JSON.stringify({ statuses: ["complete"] }),
    );
    mockIssuesApi.list.mockResolvedValue(serverIssues);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        initialSearch="server"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Showing up to 200 matches. Refine the search to narrow further.");
    });

    act(() => {
      root.unmount();
    });
  }, 10_000);

  it("loads board issues with a separate result limit for each status column", async () => {
    localStorage.setItem(
      "paperclip:test-issues:company-1",
      JSON.stringify({ viewMode: "board" }),
    );

    const parentIssue = createIssue({
      id: "issue-parent-total-limit",
      title: "Parent total-limited issue",
      status: "up_next",
    });
    const backlogIssue = createIssue({
      id: "issue-backlog",
      title: "Backlog column issue",
      status: "inbox",
    });
    const doneIssue = createIssue({
      id: "issue-done",
      title: "Done column issue",
      status: "complete",
    });

    mockIssuesApi.list.mockImplementation((_companyId, filters) => {
      if (filters?.status === "inbox") return Promise.resolve([backlogIssue]);
      if (filters?.status === "complete") return Promise.resolve([doneIssue]);
      return Promise.resolve([]);
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[parentIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        enableAgentCreatedVisibilityFilter
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockIssuesApi.list).toHaveBeenCalledWith("company-1", expect.objectContaining({
        status: "inbox",
        limit: 200,
        includeRoutineExecutions: true,
        includeAgentCreatedTasks: false,
      }), { signal: expect.any(AbortSignal) });
      expect(mockIssuesApi.list).toHaveBeenCalledWith("company-1", expect.objectContaining({
        status: "complete",
        limit: 200,
        includeRoutineExecutions: true,
        includeAgentCreatedTasks: false,
      }), { signal: expect.any(AbortSignal) });
      expect(mockKanbanBoard).toHaveBeenLastCalledWith(expect.objectContaining({
        issues: expect.arrayContaining([
          expect.objectContaining({ id: "issue-backlog" }),
          expect.objectContaining({ id: "issue-done" }),
        ]),
      }));
      expect(container.textContent).toContain("Backlog column issue");
      expect(container.textContent).toContain("Done column issue");
      expect(container.textContent).not.toContain("Parent total-limited issue");
    });

    act(() => {
      root.unmount();
    });
  });

  it("uses compact cards and collapsed cold lanes for high-volume boards", async () => {
    localStorage.setItem(
      "paperclip:test-issues:company-1",
      JSON.stringify({ viewMode: "board" }),
    );

    const backlogIssues = Array.from({ length: 101 }, (_, index) =>
      createIssue({
        id: `issue-backlog-${index + 1}`,
        identifier: `PAP-${index + 1}`,
        title: `Backlog issue ${index + 1}`,
        status: "inbox",
      }),
    );

    mockIssuesApi.list.mockImplementation((_companyId, filters) => {
      if (filters?.status === "inbox") return Promise.resolve(backlogIssues);
      return Promise.resolve([]);
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockKanbanBoard).toHaveBeenLastCalledWith(expect.objectContaining({
        compactCards: true,
        collapsedStatuses: expect.arrayContaining(["inbox", "complete", "cancelled"]),
        initialVisibleCount: 10,
        revealIncrement: 10,
      }));
    });

    act(() => {
      root.unmount();
    });
  });

  it("lets board users choose the per-column page size", async () => {
    localStorage.setItem(
      "paperclip:test-issues:company-1",
      JSON.stringify({ viewMode: "board" }),
    );

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue({ id: "issue-page-size", title: "Page size issue" })]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockKanbanBoard).toHaveBeenLastCalledWith(expect.objectContaining({
        initialVisibleCount: 10,
        revealIncrement: 10,
      }));
    });

    const pageSizeButton = Array.from(container.querySelectorAll("button")).find((button) =>
      button.getAttribute("title") === "Cards per column",
    );
    expect(pageSizeButton).toBeTruthy();

    act(() => {
      pageSizeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    let option25: HTMLButtonElement | undefined;
    await waitForAssertion(() => {
      option25 = Array.from(document.body.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("25 per column"),
      );
      expect(option25).toBeTruthy();
    });

    act(() => {
      option25?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitForAssertion(() => {
      expect(mockKanbanBoard).toHaveBeenLastCalledWith(expect.objectContaining({
        initialVisibleCount: 25,
        revealIncrement: 25,
      }));
    });

    expect(localStorage.getItem("paperclip:test-issues:company-1")).toContain("\"boardColumnPageSize\":25");

    act(() => {
      root.unmount();
    });
  });

  it("shows a refinement hint when a board column hits its server cap", async () => {
    localStorage.setItem(
      "paperclip:test-issues:company-1",
      JSON.stringify({ viewMode: "board" }),
    );

    const cappedBacklogIssues = Array.from({ length: 200 }, (_, index) =>
      createIssue({
        id: `issue-backlog-${index + 1}`,
        identifier: `PAP-${index + 1}`,
        title: `Backlog issue ${index + 1}`,
        status: "inbox",
      }),
    );

    mockIssuesApi.list.mockImplementation((_companyId, filters) => {
      if (filters?.status === "inbox") return Promise.resolve(cappedBacklogIssues);
      return Promise.resolve([]);
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Some board columns are showing up to 200 tasks. Refine filters or search to reveal the rest.");
    });

    act(() => {
      root.unmount();
    });
  });

  it("caps the first paint for large issue lists", async () => {
    const manyIssues = Array.from({ length: 220 }, (_, index) =>
      createIssue({
        id: `issue-${index + 1}`,
        identifier: `PAP-${index + 1}`,
        title: `Issue ${index + 1}`,
      }),
    );

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={manyIssues}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="issue-row"]')).toHaveLength(100);
      expect(container.textContent).toContain("Rendering 100 of 220 tasks");
    });

    act(() => {
      root.unmount();
    });
  });

  it.each([true])("retains loaded context while revealing a large automated tree (streamlined=%s)", async (streamlined) => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    const parent = createIssue({ id: "human-root", createdByUserId: "person", originKind: "manual" });
    const children = Array.from({ length: 250 }, (_, index) => createIssue({
      id: `automated-child-${index}`, title: `Automated child ${index}`,
      parentId: parent.id, createdByUserId: null, createdByAgentId: "agent", originKind: "manual",
    }));
    let holdNextRead = false;
    let releaseRead: (() => void) | undefined;
    mockIssuesApi.list.mockImplementation(async (_companyId, filters) => {
      if (filters.parentId !== parent.id) return [];
      const rows = children.slice(filters.offset ?? 0, (filters.offset ?? 0) + filters.limit);
      if (holdNextRead) {
        holdNextRead = false;
        return new Promise<Issue[]>((resolve) => { releaseRead = () => resolve(rows); });
      }
      return rows;
    });
    const list = (projectId: string, issues: Issue[]) => (
      <IssuesList issues={issues.map((issue) => ({ ...issue, projectId }))} agents={[]} projects={[]}
        viewStateKey="paperclip:project-issues-view" projectId={projectId}
        enableAgentCreatedVisibilityFilter onUpdateIssue={() => undefined} />
    );
    const { root } = renderWithQueryClient(
      list("project-1", [parent]),
      container,
    );
    await waitForAssertion(() => expect(container.querySelectorAll("[data-testid='issue-row']")).toHaveLength(1));
    expect(mockIssuesApi.list.mock.calls.some(([, filters]) => filters.parentId === parent.id)).toBe(false);
    const filterButton = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => /^(Filter|Filters)/.test(button.title || button.textContent || ""),
    );
    expect(filterButton).toBeDefined();
    await act(async () => filterButton!.click());
    const childToggle = Array.from(document.body.querySelectorAll("label")).find((label) => label.textContent?.includes("Show child tasks"));
    expect(childToggle).toBeDefined();
    await act(async () => childToggle!.click());
    expect(loadSharedTaskView("company-1").filters?.showChildTasks).toBe(true);
    await waitForAssertion(() => expect(container.querySelectorAll("[data-testid='issue-row']")).toHaveLength(100));
    holdNextRead = true;
    act(() => {
      setDocumentScrollMetrics({ innerHeight: 600, scrollY: 1500, scrollHeight: 2000 });
      window.dispatchEvent(new Event("scroll"));
    });
    await flushAnimationFrame();
    await waitForAssertion(() => {
      expect(releaseRead).toBeDefined();
      expect(container.querySelectorAll("[data-testid='issue-row']").length).toBeGreaterThanOrEqual(100);
    });
    await act(async () => releaseRead!());
    await waitForAssertion(() => {
      expect(container.querySelectorAll("[data-testid='issue-row']")).toHaveLength(251);
      expect(container.textContent).toContain("Automated child 249");
    }, 60);
    act(() => root.unmount());

    const secondParent = createIssue({ id: "second-root", title: "Second project root" });
    const secondChild = createIssue({ id: "second-child", parentId: secondParent.id, title: "Second project child" });
    const second = renderWithQueryClient(list("project-2", [secondParent, secondChild]), container);
    await waitForAssertion(() => expect(container.textContent).toContain("Second project child"));
    act(() => second.root.unmount());
  }, 15_000);

  it("keeps rendering local issue batches while the user stays near the bottom", async () => {
    const manyIssues = Array.from({ length: 420 }, (_, index) =>
      createIssue({
        id: `issue-${index + 1}`,
        identifier: `PAP-${index + 1}`,
        title: `Issue ${index + 1}`,
      }),
    );

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={manyIssues}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="issue-row"]')).toHaveLength(100);
    });

    await flush();

    act(() => {
      setDocumentScrollMetrics({ innerHeight: 600, scrollY: 1500, scrollHeight: 2000 });
      window.dispatchEvent(new Event("scroll"));
    });
    await flushAnimationFrame();

    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="issue-row"]')).toHaveLength(250);
      expect(container.textContent).toContain("Rendering 250 of 420 tasks");
    });

    act(() => {
      root.unmount();
    });
  });

  it("waits for the desktop main scroll container before rendering more local rows", async () => {
    const manyIssues = Array.from({ length: 120 }, (_, index) =>
      createIssue({
        id: `issue-${index + 1}`,
        identifier: `PAP-${index + 1}`,
        title: `Issue ${index + 1}`,
      }),
    );
    const main = document.createElement("main");
    main.id = "main-content";
    main.style.overflowY = "auto";
    document.body.appendChild(main);
    main.appendChild(container);
    Object.defineProperty(main, "clientHeight", { configurable: true, value: 600 });
    Object.defineProperty(main, "scrollHeight", { configurable: true, value: 2000 });
    Object.defineProperty(main, "scrollTop", { configurable: true, writable: true, value: 0 });
    setDocumentScrollMetrics({ innerHeight: 600, scrollY: 0, scrollHeight: 600 });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={manyIssues}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="issue-row"]')).toHaveLength(100);
    });

    await flush();
    await flush();
    expect(container.querySelectorAll('[data-testid="issue-row"]')).toHaveLength(100);

    act(() => {
      main.scrollTop = 1500;
      main.dispatchEvent(new Event("scroll"));
    });
    await flushAnimationFrame();

    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="issue-row"]').length).toBeGreaterThan(100);
    });

    act(() => {
      root.unmount();
    });
  });

  it("requests more server issues after scrolling past the rendered rows", async () => {
    const visibleIssues = Array.from({ length: 100 }, (_, index) =>
      createIssue({
        id: `issue-${index + 1}`,
        identifier: `PAP-${index + 1}`,
        title: `Issue ${index + 1}`,
      }),
    );
    const onLoadMoreIssues = vi.fn();
    setDocumentScrollMetrics({ innerHeight: 2000, scrollY: 0, scrollHeight: 1000 });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={visibleIssues}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        hasMoreIssues
        onLoadMoreIssues={onLoadMoreIssues}
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="issue-row"]')).toHaveLength(100);
    });
    await waitForAssertion(() => {
      expect(onLoadMoreIssues).toHaveBeenCalledTimes(1);
    });
    await flush();
    expect(onLoadMoreIssues).toHaveBeenCalledTimes(1);

    act(() => {
      setDocumentScrollMetrics({ innerHeight: 600, scrollY: 1500, scrollHeight: 2000 });
      window.dispatchEvent(new Event("scroll"));
    });
    await flushAnimationFrame();

    await waitForAssertion(() => {
      expect(onLoadMoreIssues).toHaveBeenCalledTimes(2);
    });

    act(() => {
      root.unmount();
    });
  });

  it("skips deferred row sizing for expanded parent rows with visible children", async () => {
    localStorage.setItem("paperclip:test-issues:company-1", JSON.stringify({ showChildTasks: true }));
    const parentIssue = createIssue({
      id: "issue-parent",
      identifier: "PAP-1",
      title: "Parent issue",
    });
    const childIssue = createIssue({
      id: "issue-child",
      identifier: "PAP-2",
      title: "Child issue",
      parentId: "issue-parent",
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[parentIssue, childIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const rows = Array.from(container.querySelectorAll('[data-testid="issue-row"]'));
      const parentRow = rows.find((row) => row.textContent?.includes("Parent issue"));
      const childRow = rows.find((row) => row.textContent?.includes("Child issue"));
      expect(parentRow).not.toBeUndefined();
      expect(childRow).not.toBeUndefined();
      expect((parentRow?.parentElement as HTMLDivElement | null)?.style.contentVisibility).toBe("");
      expect((parentRow?.parentElement as HTMLDivElement | null)?.style.containIntrinsicSize).toBe("");
      expect((childRow?.parentElement as HTMLDivElement | null)?.style.contentVisibility).toBe("auto");
      expect((childRow?.parentElement as HTMLDivElement | null)?.style.containIntrinsicSize).toBe("44px");
    });

    act(() => {
      root.unmount();
    });
  });

  it("uses context-scoped persisted column visibility", async () => {
    localStorage.setItem("paperclip:test-issues:company-1:issue-columns", JSON.stringify(["id", "assignee"]));

    const assignedIssue = createIssue({
      id: "issue-assigned",
      identifier: "PAP-9",
      title: "Assigned issue",
      assigneeAgentId: "agent-1",
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[assignedIssue]}
        agents={[{ id: "agent-1", name: "Agent One" }]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const columnsButton = Array.from(document.body.querySelectorAll("button")).find(
        (button) => button.getAttribute("title") === "Columns",
      );
      expect(columnsButton).not.toBeUndefined();
      expect(container.textContent).toContain("PAP-9");
      expect(container.textContent).toContain("Agent One");
      expect(container.textContent).not.toContain("Updated");
    });

    act(() => {
      root.unmount();
    });
  });

  it("shows human assignee names from company member profiles", async () => {
    localStorage.setItem("paperclip:test-issues:company-1:issue-columns", JSON.stringify(["id", "assignee"]));
    mockAccessApi.listUserDirectory.mockResolvedValue({
      users: [
        {
          principalId: "user-2",
          status: "active",
          user: {
            id: "user-2",
            name: "Jordan Lee",
            email: "jordan@example.com",
            image: "https://example.com/jordan.png",
          },
        },
      ],
    });

    const assignedIssue = createIssue({
      id: "issue-human",
      identifier: "PAP-12",
      title: "Human assigned issue",
      assigneeUserId: "user-2",
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[assignedIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Jordan Lee");
    });

    act(() => {
      root.unmount();
    });
  });

  it("preserves stored grouping across refresh when initial assignees are applied", async () => {
    localStorage.setItem(
      "paperclip:test-issues:company-1",
      JSON.stringify({ groupBy: "status", sortField: "updated", sortDir: "desc" }),
    );

    const todoIssue = createIssue({ id: "issue-todo", title: "Alpha", status: "up_next", assigneeAgentId: "agent-1" });
    const doneIssue = createIssue({ id: "issue-done", title: "Beta", status: "complete", assigneeAgentId: "agent-1" });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[todoIssue, doneIssue]}
        agents={[{ id: "agent-1", name: "Agent One" }]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        initialAssignees={["agent-1"]}
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Up Next");
      expect(container.textContent).toContain("Complete");
      expect(container.textContent).toContain("Alpha");
      expect(container.textContent).toContain("Beta");
    });

    act(() => {
      root.unmount();
    });
  });

  it("filters the list to a single workspace when a workspace name is clicked", async () => {
    localStorage.setItem("paperclip:test-issues:company-1:issue-columns", JSON.stringify(["id", "workspace"]));
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({ enableIsolatedWorkspaces: true });
    mockExecutionWorkspacesApi.listSummaries.mockResolvedValue([
      {
        id: "workspace-alpha",
        name: "Alpha",
        mode: "isolated_workspace",
        status: "active",
        projectWorkspaceId: null,
      },
      {
        id: "workspace-beta",
        name: "Beta",
        mode: "isolated_workspace",
        status: "active",
        projectWorkspaceId: null,
      },
    ]);

    const alphaIssue = createIssue({
      id: "issue-alpha",
      identifier: "PAP-20",
      title: "Alpha issue",
      executionWorkspaceId: "workspace-alpha",
    });
    const betaIssue = createIssue({
      id: "issue-beta",
      identifier: "PAP-21",
      title: "Beta issue",
      executionWorkspaceId: "workspace-beta",
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[alphaIssue, betaIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Alpha issue");
      expect(container.textContent).toContain("Beta issue");
      const workspaceButton = Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent === "Alpha",
      );
      expect(workspaceButton).not.toBeUndefined();
    });

    await act(async () => {
      const workspaceButton = Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent === "Alpha",
      );
      workspaceButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Alpha issue");
      expect(container.textContent).not.toContain("Beta issue");
    });

    act(() => {
      root.unmount();
    });
  });

  it("ignores a saved workspace filter when the page address has no workspace query", async () => {
    localStorage.setItem(
      taskCollectionPreferencesStorageKey({
        companyId: "company-1",
        collectionKey: "paperclip:test-issues",
      }),
      JSON.stringify({
        version: 1,
        companyId: "company-1",
        collectionKey: "paperclip:test-issues",
        viewState: {
          workspaces: ["workspace-alpha"],
        },
        columns: ["id"],
      }),
    );
    const alphaIssue = createIssue({
      id: "issue-alpha",
      identifier: "PAP-40",
      title: "Alpha issue",
      executionWorkspaceId: "workspace-alpha",
    });
    const betaIssue = createIssue({
      id: "issue-beta",
      identifier: "PAP-41",
      title: "Beta issue",
      executionWorkspaceId: "workspace-beta",
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[alphaIssue, betaIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Alpha issue");
      expect(container.textContent).toContain("Beta issue");
    });

    act(() => {
      root.unmount();
    });
  });

  it("applies an initial workspace filter from the issues URL state", async () => {
    const alphaIssue = createIssue({
      id: "issue-alpha",
      identifier: "PAP-30",
      title: "Alpha issue",
      executionWorkspaceId: "workspace-alpha",
    });
    const betaIssue = createIssue({
      id: "issue-beta",
      identifier: "PAP-31",
      title: "Beta issue",
      executionWorkspaceId: "workspace-beta",
    });

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[alphaIssue, betaIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        initialWorkspaces={["workspace-alpha"]}
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Alpha issue");
      expect(container.textContent).not.toContain("Beta issue");
    });

    act(() => {
      root.unmount();
    });
  });

  it.each([true])("keeps visibility controls and fetching preferences synchronized (streamlined=%s)", async (streamlined) => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    function PreferenceProbe() {
      const included = useShowAgentCreatedTasks("company-1", "paperclip:test-issues");
      return <span data-testid="creation-preference">{String(included)}</span>;
    }
    const manualIssue = createIssue({
      id: "issue-manual",
      identifier: "PAP-10",
      title: "Manual issue",
      createdByUserId: "person",
      originKind: "manual",
    });
    const routineIssue = createIssue({
      id: "issue-routine",
      identifier: "PAP-11",
      title: "Routine issue",
      originKind: "routine_execution",
    });

    const { root } = renderWithQueryClient(
      <><PreferenceProbe /><IssuesList
        issues={[manualIssue, routineIssue]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        enableAgentCreatedVisibilityFilter
        onUpdateIssue={() => undefined}
      /></>,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Manual issue");
      expect(container.textContent).not.toContain("Routine issue");
    });

    await act(async () => {
      const filterButton = Array.from(document.body.querySelectorAll("button")).find(
        (button) => button.getAttribute("title") === "Filter",
      );
      filterButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    await waitForAssertion(() => {
      const toggle = Array.from(document.body.querySelectorAll("label")).find(
        (label) => label.textContent?.includes("show agent-created tasks"),
      );
      expect(toggle).not.toBeUndefined();
    });

    await act(async () => {
      const toggle = Array.from(document.body.querySelectorAll("label")).find(
        (label) => label.textContent?.includes("show agent-created tasks"),
      );
      toggle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Routine issue");
      expect(container.querySelector("[data-testid='creation-preference']")?.textContent).toBe("true");
    });
    const preferenceKey = taskCollectionPreferencesStorageKey({ companyId: "company-1", collectionKey: "paperclip:test-issues" });
    const envelope = JSON.parse(localStorage.getItem(preferenceKey)!);
    await act(async () => {
      localStorage.setItem(preferenceKey, JSON.stringify({ ...envelope, viewState: { ...envelope.viewState, showAgentCreatedTasks: false } }));
      window.dispatchEvent(new StorageEvent("storage", { key: preferenceKey }));
    });
    await waitForAssertion(() => {
      expect(container.textContent).not.toContain("Routine issue");
      expect(container.querySelector("[data-testid='creation-preference']")?.textContent).toBe("false");
      const label = Array.from(document.body.querySelectorAll("label")).find((element) => element.textContent?.includes("show agent-created tasks"));
      const checkbox = label?.querySelector("[role='checkbox'], input[type='checkbox']");
      expect(checkbox).not.toBeNull();
      expect(checkbox instanceof HTMLInputElement ? checkbox.checked : checkbox?.getAttribute("aria-checked") === "true").toBe(false);
    });
    act(() => root.unmount());
  });

  it.each([
    { streamlined: true, project: false }, { streamlined: false, project: false },
    { streamlined: true, project: true }, { streamlined: false, project: true },
  ])("remembers positive child visibility independently of nesting and preserves status/search (%j)", async ({ streamlined, project }) => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    const collectionKey = project ? "paperclip:project-issues-view" : "paperclip:test-issues";
    const savedView = { statuses: ["up_next"], nestingEnabled: false, viewMode: "list" };
    localStorage.setItem(`${collectionKey}:company-1`, JSON.stringify(savedView));
    localStorage.setItem(taskCollectionPreferencesStorageKey({ companyId: "company-1", collectionKey }), JSON.stringify({ version: 1, companyId: "company-1", collectionKey, viewState: savedView, columns: [] }));
    const tasks = [
      createIssue({ id: "root", title: "Matching root", status: "up_next", parentId: null }),
      createIssue({ id: "child", title: "Matching orphan child", status: "up_next", parentId: "missing-parent" }),
      createIssue({ id: "grandchild", title: "Matching grandchild", status: "up_next", parentId: "child" }),
      createIssue({ id: "done-root", title: "Matching done root", status: "complete", parentId: null }),
    ];
    const list = <IssuesList issues={project ? tasks.map(task => ({...task,projectId:"p1"})) : tasks} agents={[]} projects={[]} projectId={project ? "p1" : undefined}
      viewStateKey={collectionKey} initialSearch="Matching" searchWithinLoadedIssues onUpdateIssue={() => undefined} />;
    const toggle = async () => {
      const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(button => /^(Filter|Filters)/.test(button.title || button.textContent || ""));
      expect(button).toBeDefined(); await act(async () => button!.click());
      const label = Array.from(document.body.querySelectorAll("label")).find(label => label.textContent?.includes("Show child tasks"));
      expect(label).toBeDefined(); await act(async () => label!.click());
    };
    const first = renderWithQueryClient(list, container);
    await waitForAssertion(() => expect(container.textContent).toContain("Matching root"));
    expect(container.textContent).not.toContain("Matching orphan child");
    await toggle();
    await waitForAssertion(() => {
      expect(container.textContent).toContain("Matching root");
      expect(container.textContent).toContain("Matching orphan child");
      expect(container.textContent).toContain("Matching grandchild");
      expect(container.textContent).not.toContain("Matching done root");
    });
    await act(async () => first.root.unmount());
    const restored = renderWithQueryClient(list, container);
    await waitForAssertion(() => {
      expect(container.textContent).toContain("Matching root");
      expect(container.textContent).toContain("Matching orphan child");
      expect(container.textContent).not.toContain("Matching done root");
      expect(container.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]')?.value).toBe("Matching");
    });
    await toggle();
    await waitForAssertion(() => expect(container.textContent).not.toContain("Matching orphan child"));
    await act(async () => restored.root.unmount());
    const cleared = renderWithQueryClient(list, container);
    await waitForAssertion(() => expect(container.textContent).not.toContain("Matching orphan child"));
    await act(async () => cleared.root.unmount());
  });

  it.each([true])("hides archived tasks by default and remembers explicit archive visibility (%s)", async streamlined => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    const tasks = [createIssue({ id: "active-task", title: "Visible active task" }), createIssue({ id: "archived-task", title: "Archived conversation task", archivedAt: new Date() })];
    const list = <IssuesList issues={tasks} agents={[]} projects={[]} viewStateKey="paperclip:archive-test" searchWithinLoadedIssues onUpdateIssue={() => undefined} />;
    const first = renderWithQueryClient(list, container);
    await waitForAssertion(() => expect(container.textContent).toContain("Visible active task"));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(container.textContent).not.toContain("Archived conversation task");
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(button => /^(Filter|Filters)/.test(button.title || button.textContent || ""));
    await act(async () => button!.click());
    const archivedCheckbox = Array.from(document.body.querySelectorAll<HTMLLabelElement>('[data-filter-section="Status"] label'))
      .find(label => label.textContent === "Archived")?.querySelector<HTMLButtonElement>('[role="checkbox"]');
    expect(archivedCheckbox).toBeDefined();
    await act(async () => archivedCheckbox!.click());
    await waitForAssertion(() => {
      expect(container.textContent).toContain("Archived conversation task");
      expect(container.textContent).toContain("Visible active task");
    });
    await act(async () => first.root.unmount());
    const restored = renderWithQueryClient(list, container);
    await waitForAssertion(() => {
      expect(container.textContent).toContain("Archived conversation task");
      expect(container.textContent).toContain("Visible active task");
    });
    await act(async () => restored.root.unmount());
  });

  it.each([true])("applies a chosen default before opening Filters and after company hydration (streamlined=%s)", async streamlined => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    mockAuthApi.getSession.mockResolvedValue({user:{id:"u1"}});
    const preset = vi.spyOn(taskFilterPresetsApi, "list").mockImplementation(async company => ({presets:[{id:"custom",name:"Default",filters:{...defaultIssueFilterState,statuses:[company === "company-1" ? "up_next" : "blocked"]}}],defaultPresetId:"custom"}));
    const list = <IssuesList issues={[createIssue({id:"up_next",title:"Default todo",status:"up_next"}),createIssue({id:"blocked",title:"Default blocked",status:"blocked"})]} agents={[]} viewStateKey="preset-test" onUpdateIssue={()=>undefined} />;
    const {root,queryClient} = renderWithQueryClient(list, container);
    try {
      await waitForAssertion(()=>{expect(container.textContent).toContain("Default todo");expect(container.textContent).not.toContain("Default blocked");});
      companyState.selectedCompanyId="company-2";
      await act(async()=>root.render(<QueryClientProvider client={queryClient}><TooltipProvider>{list}</TooltipProvider></QueryClientProvider>));
      await waitForAssertion(()=>{expect(container.textContent).toContain("Default blocked");expect(container.textContent).not.toContain("Default todo");});
    } finally {await act(async()=>root.unmount());queryClient.clear();preset.mockRestore();companyState.selectedCompanyId="company-1";}
  });

  it("blurs the search input on Enter without clearing the query", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        initialSearch="bug"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const input = container.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement | null;
      expect(input).not.toBeNull();
      input?.focus();
      expect(document.activeElement).toBe(input);
    });

    const input = container.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement;
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
      }));
    });

    expect(document.activeElement).not.toBe(input);
    expect(input.value).toBe("bug");

    act(() => {
      root.unmount();
    });
  });

  it("blurs the search input on Escape once the field is empty", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        initialSearch=""
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const input = container.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement | null;
      expect(input).not.toBeNull();
      input?.focus();
      expect(document.activeElement).toBe(input);
    });

    const input = container.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement;
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
      }));
    });

    expect(document.activeElement).not.toBe(input);

    act(() => {
      root.unmount();
    });
  });

  it("uses workspace summaries instead of the full workspace list on the issues page", async () => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({ enableIsolatedWorkspaces: true });
    mockExecutionWorkspacesApi.listSummaries.mockResolvedValue([]);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue()]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(mockExecutionWorkspacesApi.listSummaries).toHaveBeenCalledWith("company-1");
      expect(mockExecutionWorkspacesApi.list).not.toHaveBeenCalled();
    });

    act(() => {
      root.unmount();
    });
  });

  // Run 3 review (Jul 8) reversed PAP-243's lg enlargement: task rows in the
  // list and inbox standardize on md (16px). The live list always supplies its
  // own `statusSlot` (the PAP-246 slot-override gotcha), so assert the real
  // slot size here.
  it("renders the desktop row status glyph at md (16px)", async () => {
    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[createIssue({ status: "in_progress" })]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const glyphs = Array.from(container.querySelectorAll("svg")).filter(
        (svg) => svg.getAttribute("width") === "16" && svg.getAttribute("height") === "16",
      );
      expect(glyphs.length).toBeGreaterThan(0);
      // No 20px (lg) status glyph should leak through from the list's slot.
      const lgGlyphs = Array.from(container.querySelectorAll("svg")).filter(
        (svg) => svg.getAttribute("width") === "20" && svg.getAttribute("height") === "20",
      );
      expect(lgGlyphs.length).toBe(0);
    });

    act(() => {
      root.unmount();
    });
  });

  it("draws local-calendar separators between date-sorted rows", async () => {
    const now = new Date();
    const hourAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    const threeDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3, 12);
    const tenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 10, 12);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[
          createIssue({ id: "issue-recent", identifier: "PAP-1", title: "Just updated", updatedAt: hourAgo }),
          createIssue({ id: "issue-mid", identifier: "PAP-2", title: "A few days old", updatedAt: threeDaysAgo }),
          createIssue({ id: "issue-old", identifier: "PAP-3", title: "Over a week old", updatedAt: tenDaysAgo }),
        ]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const separators = Array.from(container.querySelectorAll("[data-issues-date-separator]"));
      const labels = separators.map((el) => el.getAttribute("aria-label"));
      expect(labels).toEqual(["Today", "Earlier"]);
      expect(separators.every((separator) => (
        separator.querySelectorAll("[data-date-group-rule]").length === 2
      ))).toBe(true);
      expect(separators.every((separator) => (
        separator.querySelector("[data-date-group-label]")?.classList.contains("text-muted-foreground/70")
      ))).toBe(true);
    });

    act(() => {
      root.unmount();
    });
  });

  it("can hide date group separators from the persisted Columns option", async () => {
    const collectionKey = "paperclip:test-issues";
    localStorage.setItem(
      taskCollectionPreferencesStorageKey({
        companyId: "company-1",
        collectionKey,
      }),
      JSON.stringify({
        version: 1,
        companyId: "company-1",
        collectionKey,
        viewState: { showDateGroupSeparators: false },
        columns: ["status", "id", "updated"],
      }),
    );
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    const threeDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3, 12);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[
          createIssue({ id: "issue-recent", title: "Just updated", updatedAt: today }),
          createIssue({ id: "issue-old", title: "Earlier task", updatedAt: threeDaysAgo }),
        ]}
        agents={[]}
        projects={[]}
        viewStateKey={collectionKey}
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Earlier task");
      expect(container.querySelector("[data-issues-date-separator]")).toBeNull();
    });

    act(() => {
      root.unmount();
    });
  });

  it("does not synthesize an empty Yesterday group", async () => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    const tenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 10, 12);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[
          createIssue({ id: "issue-recent", identifier: "PAP-1", title: "Just updated", updatedAt: today }),
          createIssue({ id: "issue-old", identifier: "PAP-2", title: "Over a week old", updatedAt: tenDaysAgo }),
        ]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const labels = Array.from(container.querySelectorAll("[data-issues-date-separator]"))
        .map((el) => el.getAttribute("aria-label"));
      expect(labels).toEqual(["Today", "Earlier"]);
    });

    act(() => {
      root.unmount();
    });
  });

  it("places separators around expanded nested rows in visible order", async () => {
    localStorage.setItem("paperclip:test-issues:company-1", JSON.stringify({ showChildTasks: true }));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    const threeDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3, 12);
    const tenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 10, 12);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[
          createIssue({ id: "issue-parent", identifier: "PAP-1", title: "Recent parent", updatedAt: today }),
          createIssue({ id: "issue-child", identifier: "PAP-2", parentId: "issue-parent", title: "Older child", updatedAt: threeDaysAgo }),
          createIssue({ id: "issue-old", identifier: "PAP-3", title: "Old root", updatedAt: tenDaysAgo }),
        ]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      const visibleOrder = Array.from(
        container.querySelectorAll("[data-testid='issue-row'], [data-issues-date-separator]"),
      ).map((element) => element.getAttribute("aria-label") ?? element.firstElementChild?.textContent);
      expect(visibleOrder).toEqual([
        "Today",
        "Recent parent",
        "Earlier",
        "Older child",
        "Old root",
      ]);
    });

    act(() => {
      root.unmount();
    });
  });

  it("emits one Today heading when all rows share today's calendar group", async () => {
    const now = new Date();
    const todayMorning = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9);
    const todayNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);

    const { root } = renderWithQueryClient(
      <IssuesList
        issues={[
          createIssue({ id: "issue-a", identifier: "PAP-1", title: "One", updatedAt: todayNoon }),
          createIssue({ id: "issue-b", identifier: "PAP-2", title: "Two", updatedAt: todayMorning }),
        ]}
        agents={[]}
        projects={[]}
        viewStateKey="paperclip:test-issues"
        rowPresentation="task"
        onUpdateIssue={() => undefined}
      />,
      container,
    );

    await waitForAssertion(() => {
      expect(container.querySelector("[data-testid='issue-row']")).not.toBeNull();
    });
    expect(Array.from(container.querySelectorAll("[data-issues-date-separator]"))
      .map((element) => element.getAttribute("aria-label"))).toEqual(["Today"]);

    act(() => {
      root.unmount();
    });
  });
  it.each([{streamlined:true,project:true},{streamlined:true,project:false}])("locks project scopes and hides only their redundant controls (%j)",async({streamlined,project})=>{
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
    const key="paperclip:scope-proof";const saved={projects:project?["other"]:[],groupBy:"project",viewMode:"list",statuses:[]};
    localStorage.setItem(`${key}:company-1`,JSON.stringify(saved));
    const {root}=renderWithQueryClient(<IssuesList issues={[createIssue({id:"inside",title:"Inside target project",projectId:"target"}),createIssue({id:"outside",title:"Outside other project",projectId:"other"})]} projects={[{id:"target",name:"Target"},{id:"other",name:"Other"}] as Project[]} agents={[]} projectId={project?"target":undefined} viewStateKey={key} onUpdateIssue={()=>undefined}/>,container);
    await waitForAssertion(()=>expect(container.textContent).toContain("Inside target project"));
    expect(container.textContent?.includes("Outside other project")).toBe(!project);
    const newTask=[...container.querySelectorAll("button")].find(button=>button.textContent?.trim()==="New Task");expect(newTask?.querySelector(".lucide-square-pen")).not.toBeNull();
    expect(newTask?.classList.contains("h-8")).toBe(true);expect(newTask?.classList.contains("text-muted-foreground")).toBe(true);expect(newTask?.classList.contains("hover:text-foreground")).toBe(true);expect(container.querySelector('[aria-label="Search tasks"]')?.classList.contains("h-8")).toBe(true);
    const sort=container.querySelector('[title="Sort"]') as HTMLElement;
    if(sort){await act(async()=>sort.click());expect([...document.body.querySelectorAll("button")].some(button=>button.querySelector("span")?.textContent==="Project")).toBe(false);}
    const filters=[...container.querySelectorAll<HTMLButtonElement>("button")].find(button=>/^(Filter|Filters)/.test(button.title||button.textContent||""))!;
    await act(async()=>filters.click());expect(!!document.body.querySelector('[data-filter-section="Projects"]')).toBe(!project);
    await act(async()=>(container.querySelector('[title="Group"]') as HTMLElement).click());
    const projectGroup=[...document.body.querySelectorAll("button")].find(button=>button.querySelector("span")?.textContent==="Project");expect(!!projectGroup).toBe(!project);
    const columns=container.querySelector('[title="Columns"]') as HTMLElement;
    await act(async()=>{columns.dispatchEvent(new MouseEvent("pointerdown",{bubbles:true,button:0}));});
    const projectColumn=[...document.body.querySelectorAll('[role="menuitemcheckbox"]')].find(item=>item.textContent?.startsWith("Project"));expect(!!projectColumn).toBe(!project);
    await act(async()=>root.unmount());
  });
  it.each([true])("keeps project search scope ahead of conflicting runtime filters (streamlined=%s)",async streamlined=>{
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({});mockIssuesApi.list.mockResolvedValue([createIssue({id:"inside",title:"Inside scoped search",projectId:"target"}),createIssue({id:"outside",title:"Outside scoped search",projectId:"other"})]);
    const {root}=renderWithQueryClient(<IssuesList issues={[]} agents={[]} projects={[]} projectId="target" viewStateKey="paperclip:project-scope-search" initialSearch="scope" searchFilters={{projectId:"other"} as never} onUpdateIssue={()=>undefined}/>,container);
    await waitForAssertion(()=>expect(mockIssuesApi.list).toHaveBeenCalledWith("company-1",expect.objectContaining({projectId:"target"}),expect.anything()));
    await waitForAssertion(()=>expect(container.textContent).toContain("Inside scoped search"));expect(container.textContent).not.toContain("Outside scoped search");await act(async()=>root.unmount());
  });

 it.each([true])("uses the shared Inbox zero presentation on project task emptiness (streamlined=%s)",async streamlined=>{
  mockInstanceSettingsApi.getExperimental.mockResolvedValue({});
  const {root}=renderWithQueryClient(<IssuesList issues={[]} projects={[]} agents={[]} projectId="project" viewStateKey="paperclip:empty-project" onUpdateIssue={()=>undefined}/>,container);
  await waitForAssertion(()=>expect(container.textContent).toContain("Inbox zero."));expect(container.querySelector(".lucide-inbox")?.parentElement?.className).toContain("bg-transparent");expect(container.textContent).not.toContain("No tasks match");expect(container.textContent).not.toContain("Create Task");await act(async()=>root.unmount());
 });

});

describe("legacy issue age separators", () => {
  const now = new Date("2026-04-10T12:00:00.000Z").getTime();

  it("retains the rolling day and week boundaries used by the legacy list", () => {
    expect(issueAgeBucket(new Date(now - 60 * 60 * 1000), now)).toBe(0);
    expect(issueAgeBucket(new Date(now - 3 * 24 * 60 * 60 * 1000), now)).toBe(1);
    expect(issueAgeBucket(new Date(now - 10 * 24 * 60 * 60 * 1000), now)).toBe(2);
    expect(issueAgeSeparatorLabel(1)).toBe("Older than a day");
    expect(issueAgeSeparatorLabel(2)).toBe("Older than a week");
    expect(issueAgeBucketsCrossed(0, 2)).toEqual([1, 2]);
  });
});
