// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Issue, IssueDocument } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  taskPanelAgentTasksTab,
  taskPanelArtifactsTab,
  taskPanelDocumentTab,
  taskPanelPropertiesTab,
  taskPanelSubtasksTab,
  writeTaskSidePanelState,
} from "@/lib/task-side-panel-state";
import { TaskSidePanel } from "./TaskSidePanel";
import { TaskBrowserDialog } from "../task-detail/TaskBrowserDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

(globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;

const browserFixture = vi.hoisted(() => {
  const state = { available: false };
  return {
    state,
    playwrightCurrent: vi.fn(async (_issueId: string, _signal?: AbortSignal) => ({ available: false })),
    playwrightTabs: vi.fn(async () => ({ available: state.available, tabs: state.available ? [{ pageId: "page-1", url: "about:blank", title: "" }] : [] })),
    playwrightAction: vi.fn(async (_issueId: string, input: { action: string }) => {
      if (input.action === "open") state.available = true;
      return { available: true };
    }),
  };
});
vi.mock("@/api/playwright-browser", () => ({ playwrightBrowserApi: { current: browserFixture.playwrightCurrent, tabs: browserFixture.playwrightTabs, action: browserFixture.playwrightAction } }));
const fixture = vi.hoisted(() => ({
  documents: [] as IssueDocument[] | undefined,
  plan: null as IssueDocument | null | undefined,
}));

const routeFixture = vi.hoisted(() => ({
  location: {
    pathname: "/issues/PAP-1",
    search: "",
    hash: "",
    state: null as unknown,
  },
  navigate: vi.fn(),
}));

vi.mock("@/hooks/useIssueDocuments", () => ({
  useIssueDocuments: () => ({ data: fixture.documents }),
}));

vi.mock("@/hooks/useIssuePlanDocument", () => ({
  useIssuePlanDocument: () => ({ data: fixture.plan }),
}));

vi.mock("@/lib/router", () => ({
  useLocation: () => routeFixture.location,
  useNavigate: () => routeFixture.navigate,
}));

vi.mock("@/components/IssueProperties", () => ({
  IssueProperties: ({ tasksSection }: { tasksSection?: { content: ReactNode } }) => (
    <div>Properties content{tasksSection?.content}</div>
  ),
}));

vi.mock("@/components/issue-properties/IssuePropertiesArtifactsTab", () => ({
  IssuePropertiesArtifactsTab: () => <div>Artifacts content</div>,
}));

vi.mock("@/components/issue-properties/IssuePropertiesPlansTab", () => ({
  IssuePropertiesPlansTab: () => <div>Plan content</div>,
}));

vi.mock("@/components/task-detail/TaskDetailRelationsPanel", () => ({
  TaskDetailSubtasksPanel: ({ items }: { items: Issue[] }) => (
    <div>{`Subtasks content: ${items.length}`}</div>
  ),
}));

const agentChat = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useAgentChatEnabled", () => ({
  useAgentChatEnabled: () => ({ enabled: agentChat.enabled, loaded: true }),
}));

vi.mock("@/components/chat/AgentWorkPanels", () => ({
  AgentTasksPanel: ({ agentId, excludeIssueId }: { agentId: string; excludeIssueId?: string }) => (
    <div>{`Agent tasks ${agentId} excluding ${excludeIssueId}`}</div>
  ),
  AgentArtifactsPanel: ({ agentId }: { agentId: string }) => <div>{`Agent artifacts ${agentId}`}</div>,
}));

vi.mock("@/components/WorkspaceFileBrowser", () => ({
  WorkspaceFileBrowser: () => <div>Files browser</div>,
}));

vi.mock("./TaskAttachmentPanel", () => ({ TaskAttachmentPanel: ({ attachmentId }: { attachmentId: string }) => <div>Text file {attachmentId}</div> }));

vi.mock("./TaskDocumentPanel", () => ({
  TaskDocumentPanel: ({ documentKey }: { documentKey: string }) => <div>{`Document ${documentKey}`}</div>,
}));

vi.mock("./TaskWorkspaceFilePanel", () => ({
  TaskWorkspaceFilePanel: () => <div>Workspace file</div>,
}));

function issue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: "task-1",
    companyId: "company-1",
    title: "Portable tabs",
    workMode: "agent",
    ...overrides,
  } as Issue;
}

function issueDocument(key: string, title: string): IssueDocument {
  return {
    id: `document-${key}`,
    issueId: "task-1",
    key,
    title,
    body: `# ${title}`,
    latestRevisionNumber: 1,
    createdAt: "2026-08-23T12:00:00.000Z",
    updatedAt: "2026-08-23T12:00:00.000Z",
  } as unknown as IssueDocument;
}

describe("TaskSidePanel", () => {
  let root: Root;
  let container: HTMLDivElement;
  let queryClient: QueryClient;

  beforeEach(() => {
    window.localStorage.clear();
    browserFixture.state.available = false;
    browserFixture.playwrightTabs.mockClear();
    browserFixture.playwrightCurrent.mockClear();
    browserFixture.playwrightAction.mockClear();
    fixture.documents = [];
    fixture.plan = null;
    routeFixture.location.search = "";
    window.history.replaceState(null, "", routeFixture.location.pathname);
    routeFixture.navigate.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    Element.prototype.scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollTo = vi.fn();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    queryClient.clear();
    container.remove();
    vi.restoreAllMocks();
  });

  async function render(node: ReactNode) {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>{node}</TooltipProvider>
        </QueryClientProvider>,
      );
    });
  }

  function panel(props: Partial<Parameters<typeof TaskSidePanel>[0]> = {}) {
    return (
      <TaskSidePanel
        issue={issue()}
        accountScope="user-1"
        onUpdate={() => {}}
        fileTabsEnabled={false}
        inline
        {...props}
      />
    );
  }

  it("keeps the upload slot mounted and inert when switching away from Artifacts", async () => {
    await render(panel({ streamlinedTabs: true, artifactsOpenRequestId: 1 }));
    const slot = container.querySelector<HTMLElement>("[data-artifact-upload-slot]");
    expect(slot).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-artifacts")?.click());
    expect(slot?.getAttribute("aria-hidden")).toBe("false");
    expect(slot?.hasAttribute("inert")).toBe(false);
    expect(slot?.className).not.toContain("invisible");

    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-properties")?.click());
    expect(container.querySelector("[data-artifact-upload-slot]")).toBe(slot);
    expect(slot?.getAttribute("aria-hidden")).toBe("true");
    expect(slot?.hasAttribute("inert")).toBe(true);
    expect(slot?.className).toContain("invisible");

    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-artifacts")?.click());
    expect(container.querySelector("[data-artifact-upload-slot]")).toBe(slot);
    expect(slot?.hasAttribute("inert")).toBe(false);
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close Artifacts"]')?.click());
    expect(container.querySelector("[data-artifact-upload-slot]")).toBeNull();
  });

  it("keeps the Browser in a task dialog outside the native sidebar", async () => {
    await render(<>{panel({ streamlinedTabs: true })}<TaskBrowserDialog companyId="company-1" issueId="task-1" /></>);
    const launcher = container.querySelector<HTMLButtonElement>('button[aria-label="Open a new tab"]');
    await act(async () => launcher?.click());
    const options = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'));
    expect(options.some(item => item.textContent?.includes("Browser"))).toBe(false);
    expect(options.some(item => item.textContent?.includes("Artifacts"))).toBe(true);
    expect(browserFixture.playwrightTabs).not.toHaveBeenCalled();
    await act(async () => launcher?.click());

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Open task browser"]')?.click());
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Task browser");
    expect(dialog?.querySelector('input[aria-label="Browser address"]')).not.toBeNull();
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
    expect(browserFixture.playwrightTabs).toHaveBeenCalledWith("task-1");
    await vi.waitFor(() => expect(browserFixture.playwrightAction.mock.calls.map(([, input]) => input.action))
      .toEqual(expect.arrayContaining(["open", "screenshot", "snapshot"])));
  });

  it("opens, deduplicates, switches and closes text attachment tabs", async () => {
    const onAttachmentOpened = vi.fn();
    await render(panel({ openAttachment: { id: "file-1", title: "AGENTS.md", requestId: 1 }, onAttachmentOpened }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("AGENTS.md");
    expect(container.textContent).toContain("Text file file-1");
    expect(onAttachmentOpened).toHaveBeenCalledOnce();
    await render(panel({ openAttachment: { id: "file-2", title: "summary.txt", requestId: 2 } }));
    await render(panel({ openAttachment: { id: "file-1", title: "AGENTS.md", requestId: 3 } }));
    expect(container.querySelectorAll('[data-side-panel-tab-target="attachment:file-1"]')).toHaveLength(1);
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("AGENTS.md");
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close AGENTS.md"]')?.click());
    expect(container.querySelector('[data-side-panel-tab-target="attachment:file-1"]')).toBeNull();
  });

  it("lets an attachment request take focus from a workspace-file route", async () => {
    routeFixture.location.search = "?file=README.md&workspace=project";
    window.history.replaceState(null, "", `${routeFixture.location.pathname}${routeFixture.location.search}`);
    await render(panel({ fileTabsEnabled: true, openAttachment: { id: "file-1", title: "notes.txt", requestId: 1 } }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("notes.txt");
    expect(routeFixture.navigate).toHaveBeenCalledWith(expect.objectContaining({ search: "" }), expect.anything());
  });



  it("opens an agent chat on its native Properties and task history", async () => {
    await render(panel({ issue: issue({ conversationAgentId: "agent-1" }) }));
    const selected = container.querySelector('[role="tab"][aria-selected="true"]');
    expect(selected?.getAttribute("data-side-panel-tab-target")).toBe("properties");
    expect(selected?.textContent).toContain("Properties");
    expect(container.textContent).toContain("Agent tasks agent-1 excluding task-1");
    expect(container.textContent).not.toContain("Artifacts content");
  });

  it("keeps an Artifacts-only layout the user chose", async () => {
    writeTaskSidePanelState("user-1", "company-1", "task-1", {
      state: { tabs: [taskPanelArtifactsTab()], activeTabId: "artifacts" },
      launcherOpen: false,
      userInteracted: true,
      autoPlanHandled: false,
      updatedAt: 1,
    });
    await render(panel({ issue: issue({ conversationAgentId: "agent-1" }) }));
    expect(Array.from(container.querySelectorAll('[role="tab"]')).map((tab) => tab.getAttribute("data-side-panel-tab-target")))
      .toEqual(["artifacts"]);
  });

  it("falls back to Artifacts when Agent Chat is off and only the Tasks tab was saved", async () => {
    agentChat.enabled = false;
    try {
      writeTaskSidePanelState("user-1", "company-1", "task-1", {
        state: { tabs: [taskPanelAgentTasksTab()], activeTabId: "agent-tasks" },
        launcherOpen: false,
        userInteracted: true,
        autoPlanHandled: false,
        updatedAt: 1,
      });
      await render(panel({ issue: issue({ conversationAgentId: "agent-1" }) }));
      expect(container.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-side-panel-tab-target")).toBe("artifacts");
      expect(container.textContent).toContain("Artifacts content");
    } finally {
      agentChat.enabled = true;
    }
  });

  it("moves a chat's stored Artifacts-only default onto the agent's tasks", async () => {
    writeTaskSidePanelState("user-1", "company-1", "task-1", {
      state: { tabs: [taskPanelArtifactsTab()], activeTabId: "artifacts" },
      launcherOpen: false,
      userInteracted: false,
      autoPlanHandled: false,
      updatedAt: 1,
    });
    await render(panel({ issue: issue({ conversationAgentId: "agent-1" }) }));
    expect(Array.from(container.querySelectorAll('[role="tab"]')).map((tab) => tab.getAttribute("data-side-panel-tab-target")))
      .toEqual(["properties"]);
  });

  it("offers the agent's artifacts from the + launcher in an agent chat", async () => {
    await render(panel({ issue: issue({ conversationAgentId: "agent-1" }), streamlinedTabs: true }));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Open a new tab"]')?.click());
    const artifactsItem = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
      .find((item) => item.textContent?.includes("Artifacts"));
    await act(async () => artifactsItem?.click());
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-side-panel-tab-target")).toBe("artifacts");
    expect(container.textContent).toContain("Agent artifacts agent-1");
    expect(container.textContent).not.toContain("Artifacts content");
  });

  it("keeps a chat on the conversation's own Artifacts while Agent Chat is off", async () => {
    agentChat.enabled = false;
    try {
      await render(panel({ issue: issue({ conversationAgentId: "agent-1" }) }));
      expect(container.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-side-panel-tab-target")).toBe("artifacts");
      expect(container.textContent).toContain("Artifacts content");
      expect(container.textContent).not.toContain("Agent tasks");
    } finally {
      agentChat.enabled = true;
    }
  });

  it.each([false, true])("keeps Activity and Related work optional (mobile: %s)", async (mobile) => {
    const props = {
      mobile,
      activityTab: <div>Task timeline</div>,
      relatedWorkTab: <div>Task references</div>,
    };
    const openFromLauncher = async (label: string) => {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open a new tab"]')?.click());
      const option = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
        .find((item) => item.textContent?.includes(label));
      expect(option).toBeDefined();
      await act(async () => option?.click());
    };

    await render(panel(props));
    expect(container.querySelector('[role="tabpanel"]')?.id).toBe("side-panel-content-properties");
    expect(container.textContent).not.toContain("Task timeline");
    expect(container.textContent).not.toContain("Task references");

    await openFromLauncher("Activity");
    expect(container.querySelector("#side-panel-content-activity")?.textContent).toContain("Task timeline");
    await openFromLauncher("Related work");
    expect(container.querySelector("#side-panel-content-related-work")?.textContent).toContain("Task references");

    await render(null);
    await render(panel(props));
    expect(container.querySelector("#side-panel-content-related-work")?.textContent).toContain("Task references");
    if (mobile) {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label^="Switch tabs"]')?.click());
    }
    const close = document.body.querySelector<HTMLButtonElement>('[aria-label="Close Related work"]');
    expect(close).not.toBeNull();
    await act(async () => close?.click());
    expect(container.querySelector("#side-panel-content-related-work")).toBeNull();
  });

  it("opens Activity for continuation summary links", async () => {
    const props = {
      activityTab: <div>Continuation handoff</div>,
      documentDeepLink: { requestId: 1, documentKey: "continuation-summary" },
    };
    await render(panel(props));
    expect(container.querySelector("#side-panel-content-activity")?.textContent).toContain("Continuation handoff");

    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-properties")?.click());
    await render(panel({ ...props, documentDeepLink: { ...props.documentDeepLink } }));
    expect(container.querySelector('[role="tabpanel"]')?.id).toBe("side-panel-content-properties");
  });

  it("opens Properties on first visit", async () => {
    await render(panel());
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
    expect(container.textContent).toContain("Properties content");
  });



  it("adds Artifacts on arrival while preserving the selected tab", async () => {
    await render(panel());
    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-properties")?.click());
    await render(panel({ artifactsOpenRequestId: 1 }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");

    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-properties")?.click());
    fixture.documents = [issueDocument("report", "Updated report")];
    await render(panel({ artifactsOpenRequestId: 1 }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");

    await render(panel({ artifactsOpenRequestId: 2 }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
    expect(container.querySelectorAll('[data-side-panel-tab-target="artifacts"]')).toHaveLength(1);
  });

  it("reopens a dismissed Artifacts tab only for a new arrival", async () => {
    await render(panel({ artifactsOpenRequestId: 1 }));
    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-artifacts")?.click());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close Artifacts"]')?.click());
    await render(panel({ artifactsOpenRequestId: 1 }));
    expect(container.querySelector('[data-side-panel-tab-target="artifacts"]')).toBeNull();
    await render(panel({ artifactsOpenRequestId: 2 }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
  });

  it("acknowledges an arrival so remounting the panel preserves a later manual selection", async () => {
    const onArtifactsOpened = vi.fn();
    await render(panel({ artifactsOpenRequestId: 1, onArtifactsOpened }));
    expect(onArtifactsOpened).toHaveBeenCalledExactlyOnceWith(1);
    await render(panel({ onArtifactsOpened }));
    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-properties")?.click());
    await render(null);
    await render(panel({ onArtifactsOpened }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
    expect(onArtifactsOpened).toHaveBeenCalledTimes(1);
  });

  it("keeps the workspace-file route and selection when an artifact arrives", async () => {
    routeFixture.location.search = "?file=ui%2Fsrc%2FApp.tsx&workspace=project";
    window.history.replaceState(null, "", `${routeFixture.location.pathname}${routeFixture.location.search}`);
    await render(panel({ fileTabsEnabled: true }));
    await render(panel({ fileTabsEnabled: true, artifactsOpenRequestId: 1 }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("App.tsx");
    expect(container.querySelectorAll('[data-side-panel-tab-target="artifacts"]')).toHaveLength(1);
    expect(routeFixture.navigate).not.toHaveBeenCalled();
  });

  it("preserves an explicitly linked document when artifacts arrive", async () => {
    fixture.documents = [issueDocument("agents", "AGENTS.md")];
    const documentDeepLink = { requestId: 1, documentKey: "agents" };
    await render(panel({ documentDeepLink, artifactsOpenRequestId: 1 }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("AGENTS.md");
    expect(container.querySelectorAll('[data-side-panel-tab-target="artifacts"]')).toHaveLength(1);
  });

  it("handles each document link once without overriding later manual selection", async () => {
    fixture.documents = [issueDocument("agents", "AGENTS.md")];
    const documentDeepLink = { requestId: 1, documentKey: "agents" };
    await render(panel({ documentDeepLink }));
    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-properties")?.click());
    fixture.documents = [...fixture.documents, issueDocument("skill", "SKILL.md")];
    await render(panel({ documentDeepLink: { ...documentDeepLink }, artifactsOpenRequestId: 1 }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
    expect(container.querySelectorAll('[data-side-panel-tab-target="artifacts"]')).toHaveLength(1);

    await render(panel({ documentDeepLink: { ...documentDeepLink, requestId: 2 } }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("AGENTS.md");
  });

  it("keeps a document selected when an artifact arrives", async () => {
    fixture.documents = [issueDocument("report", "Report")];
    const documentDeepLink = { documentKey: "report", requestId: 1 };
    await render(panel({ documentDeepLink }));
    await render(panel({ documentDeepLink, artifactsOpenRequestId: 1 }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Report");
    expect(container.querySelectorAll('[data-side-panel-tab-target="artifacts"]')).toHaveLength(1);
    expect(container.textContent).toContain("Document report");
  });

  it("uses compact tabs with icons in the thread sidebar", async () => {
    await render(panel({ streamlinedTabs: true }));
    const propertiesTab = container.querySelector<HTMLElement>('[data-side-panel-tab-target="properties"]');
    expect(propertiesTab?.className).toContain("text-sm");
    expect(propertiesTab?.querySelector(".lucide-sliders-horizontal")).not.toBeNull();
    expect(container.querySelector('[data-side-panel-tab-wrapper="properties"]')?.parentElement?.className).toContain("mx-0.75");
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="Close Properties"]')?.className)
      .toContain("opacity-100");
    const addButton = container.querySelector<HTMLButtonElement>('button[aria-label="Open a new tab"]');
    expect(addButton?.className).toContain("h-(--side-panel-tab-height)");
    expect(addButton?.className).toContain("w-(--side-panel-tab-height)");
    expect(addButton?.className).toContain("hover:bg-accent");
  });

  it("shows an uncounted Subtasks tab only when Streamlined UI has child tasks", async () => {
    const children = [
      issue({ id: "child-1", title: "First child" }),
      issue({ id: "child-2", title: "Second child" }),
    ];
    await render(panel({ childIssues: children, showSubtasksTab: true, streamlinedTabs: true }));

    const propertiesTab = container.querySelector<HTMLElement>('[data-side-panel-tab-target="properties"]');
    const subtasksTab = container.querySelector<HTMLButtonElement>('[data-side-panel-tab-target="subtasks"]');
    expect(propertiesTab?.getAttribute("aria-selected")).toBe("true");
    expect(subtasksTab?.textContent?.trim()).toBe("Subtasks");
    expect(subtasksTab?.getAttribute("aria-label")).toBe("Subtasks");

    await act(async () => subtasksTab?.click());
    expect(container.textContent).toContain("Subtasks content: 2");
  });

  it("adds related tasks without children and preserves the selected plan", async () => {
    fixture.plan = issueDocument("plan", "Plan");
    fixture.documents = [fixture.plan];
    await render(panel({
      showSubtasksTab: true,
      tasksTab: { count: 0, content: <div>No tasks yet</div> },
    }));
    expect(container.querySelector('[data-side-panel-tab-target="subtasks"]')).toBeNull();
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Plan");

    await render(panel({
      showSubtasksTab: true,
      tasksTab: { count: 1, content: <div>Cross-project follow-up</div> },
    }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Plan");
    const tasks = container.querySelector<HTMLButtonElement>('[data-side-panel-tab-target="subtasks"]');
    expect(tasks?.textContent?.trim()).toBe("Tasks");
    await act(async () => tasks?.click());
    expect(container.textContent).toContain("Cross-project follow-up");
    expect(container.textContent).not.toContain("Subtasks content");
  });

  it("offers Tasks in the picker and restores the opened tab when there are no related tasks", async () => {
    const props = {
      showSubtasksTab: true,
      streamlinedTabs: true,
      tasksTab: { count: 0, content: <div>No tasks yet.</div> },
    };
    await render(panel(props));
    expect(container.querySelector('[data-side-panel-tab-target="subtasks"]')).toBeNull();

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Open a new tab"]')?.click());
    const tasks = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
      .find((item) => item.textContent?.includes("Tasks"))!;
    await act(async () => tasks.click());
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Tasks");
    expect(container.textContent).toContain("No tasks yet.");

    await render(null);
    await render(panel(props));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Tasks");
  });

  it("moves a saved Tasks tab into Properties and restores the separate tab in the standard layout", async () => {
    writeTaskSidePanelState("user-1", "company-1", "task-1", {
      state: { tabs: [taskPanelSubtasksTab(), taskPanelArtifactsTab()], activeTabId: "subtasks" },
      launcherOpen: false,
      userInteracted: true,
      autoPlanHandled: false,
      updatedAt: 1,
    });
    const props = {
      showSubtasksTab: true,
      streamlinedTabs: true,
      tasksTab: { count: 1, content: <div>Cross-project follow-up</div> },
    };
    await render(panel({ ...props, tasksInProperties: true }));
    expect(Array.from(container.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent))
      .toEqual(["Properties", "Artifacts"]);
    const selected = container.querySelector('[role="tab"][aria-selected="true"]')!;
    expect(selected.textContent).toBe("Properties");
    const body = container.querySelector('[role="tabpanel"]')!;
    expect(body.textContent).toContain("Properties content");
    expect(body.textContent).toContain("Cross-project follow-up");
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Open a new tab"]')?.click());
    const launcherOptions = Array.from(document.body.querySelectorAll('[role="option"]'));
    expect(launcherOptions.some(option => option.textContent?.includes("Properties"))).toBe(true);
    expect(launcherOptions.some(option => option.textContent?.includes("Tasks"))).toBe(false);

    await render(panel(props));
    expect(Array.from(container.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent))
      .toEqual(["Properties", "Tasks", "Artifacts"]);
  });

  it("migrates the saved Agent Tasks tab to the Properties view", async () => {
    writeTaskSidePanelState("user-1", "company-1", "task-1", {
      state: { tabs: [taskPanelAgentTasksTab()], activeTabId: "agent-tasks" },
      launcherOpen: false,
      userInteracted: true,
      autoPlanHandled: false,
      updatedAt: 1,
    });
    await render(panel({
      issue: issue({ conversationAgentId: "agent-1" }),
      streamlinedTabs: true,
      tasksInProperties: true,
    }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Properties");
    expect(container.textContent).toContain("Agent tasks agent-1 excluding task-1");
    expect(container.textContent).toContain("Properties content");
    expect(container.querySelector('[data-side-panel-tab-target="agent-tasks"]')).toBeNull();
  });

  it("exposes failed task loading even when no task count is available", async () => {
    await render(panel({ showSubtasksTab: true, tasksTab: { count: 0, hasError: true, content: <div role="alert">Could not load all tasks.</div> } }));
    const tasks = container.querySelector<HTMLButtonElement>('[data-side-panel-tab-target="subtasks"]');
    expect(tasks?.textContent?.trim()).toBe("Tasks");
    await act(async () => tasks?.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not load all tasks");
  });

  it("inserts Subtasks after Properties when child tasks load later", async () => {
    await render(panel({ childIssues: [], showSubtasksTab: true, streamlinedTabs: true }));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Open a new tab"]')?.click());
    const artifactsItem = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
      .find((item) => item.textContent?.includes("Artifacts"));
    await act(async () => artifactsItem?.click());

    await render(panel({
      childIssues: [issue({ id: "child-1" })],
      showSubtasksTab: true,
      streamlinedTabs: true,
    }));

    expect(Array.from(container.querySelectorAll('[role="tab"]')).map((tab) => tab.getAttribute("data-side-panel-tab-target")))
      .toEqual(["properties", "subtasks", "artifacts"]);
  });

  it("opens Subtasks automatically only when enabled and child tasks are present", async () => {
    await render(panel({ childIssues: [], showSubtasksTab: true }));
    expect(container.querySelector('[data-side-panel-tab-target="subtasks"]')).toBeNull();

    await render(panel({ childIssues: [issue({ id: "child-1" })], showSubtasksTab: false }));
    expect(container.querySelector('[data-side-panel-tab-target="subtasks"]')).toBeNull();
  });

  it("reopens a closed Subtasks tab from the launcher", async () => {
    await render(panel({
      childIssues: [issue({ id: "child-1" })],
      showSubtasksTab: true,
      streamlinedTabs: true,
    }));

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close Subtasks"]')?.click());
    expect(container.querySelector('[data-side-panel-tab-target="subtasks"]')).toBeNull();

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Open a new tab"]')?.click());
    const launcherItem = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
      .find((item) => item.textContent?.includes("Subtasks"));
    expect(launcherItem).not.toBeUndefined();
    await act(async () => launcherItem?.click());
    expect(container.querySelector('[data-side-panel-tab-target="subtasks"]')).not.toBeNull();
  });

  it("does not create a Plan tab for planning mode before a plan exists", async () => {
    await render(panel({ issue: issue({ workMode: "planning" }) }));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
    expect(container.querySelector('[data-side-panel-tab-target="document:plan"]')).toBeNull();

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Open a new tab"]')?.click());
    expect(Array.from(container.querySelectorAll('[role="option"]')).some((item) => item.textContent?.includes("Plan"))).toBe(false);
  });

  it("opens a newly materialized plan until the user has interacted", async () => {
    await render(panel());
    fixture.plan = issueDocument("plan", "Plan");
    fixture.documents = [fixture.plan];
    await render(panel());
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Plan");
  });

  it("opens a plan deep link without looping while document metadata loads", async () => {
    fixture.documents = undefined;
    fixture.plan = undefined;

    await render(panel({
      issue: issue({ workMode: "planning" }),
      documentDeepLink: { requestId: 1, documentKey: "plan" },
    }));

    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Plan");
  });

  it("does not auto-open a plan after manual tab interaction", async () => {
    await render(panel());
    await act(async () => container.querySelector<HTMLButtonElement>('#side-panel-tab-properties')?.click());
    fixture.plan = issueDocument("plan", "Plan");
    fixture.documents = [fixture.plan];
    await render(panel());
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
    expect(container.querySelector('[data-side-panel-tab-target="document:plan"]')).toBeNull();
  });

  it("lets a persisted intentionally empty state win over defaults", async () => {
    writeTaskSidePanelState("user-1", "company-1", "task-1", {
      state: { tabs: [], activeTabId: null },
      launcherOpen: false,
      userInteracted: true,
      autoPlanHandled: true,
      updatedAt: 1,
    });
    await render(panel({ issue: issue({ workMode: "planning" }) }));
    expect(container.querySelector('[role="tab"]')).toBeNull();
    expect(container.getElementsByTagName("input")[0]?.getAttribute("aria-label")).toBe("Search tabs and resources…");
  });

  it("removes a Plan tab persisted before a plan document existed", async () => {
    writeTaskSidePanelState("user-1", "company-1", "task-1", {
      state: {
        tabs: [taskPanelPropertiesTab(), taskPanelDocumentTab("plan", "Plan")],
        activeTabId: "document:plan",
      },
      launcherOpen: false,
      userInteracted: false,
      autoPlanHandled: false,
      updatedAt: 1,
    });

    await render(panel({ issue: issue({ workMode: "planning" }) }));

    expect(container.querySelector('[data-side-panel-tab-target="document:plan"]')).toBeNull();
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Properties");
  });

  it("opens an ordinary document deep link in a deduplicated document tab", async () => {
    fixture.documents = [issueDocument("brief", "Implementation brief")];
    await render(panel({ documentDeepLink: { requestId: 1, documentKey: "brief" } }));
    expect(container.querySelectorAll('[data-side-panel-tab-target="document:brief"]')).toHaveLength(1);
    expect(container.textContent).toContain("Document brief");
    await render(panel({ documentDeepLink: { requestId: 2, documentKey: "brief" } }));
    expect(container.querySelectorAll('[data-side-panel-tab-target="document:brief"]')).toHaveLength(1);
  });

  it("keeps Files out of the launcher when the experiment is disabled", async () => {
    writeTaskSidePanelState("user-1", "company-1", "task-1", {
      state: { tabs: [], activeTabId: null },
      launcherOpen: false,
      userInteracted: true,
      autoPlanHandled: true,
      updatedAt: 1,
    });
    await render(panel());
    expect(Array.from(container.querySelectorAll('[role="option"]')).some((item) => item.textContent?.includes("Files"))).toBe(false);
  });

  it("restores a persisted Properties tab", async () => {
    writeTaskSidePanelState("user-1", "company-1", "task-1", {
      state: { tabs: [taskPanelPropertiesTab()], activeTabId: "properties" },
      launcherOpen: false,
      userInteracted: true,
      autoPlanHandled: true,
      updatedAt: 1,
    });
    await render(panel({ issue: issue({ workMode: "planning" }) }));
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(container.textContent).toContain("Properties content");
  });

  it("opens a URL-backed workspace file tab outside file-viewer provider ancestry", async () => {
    routeFixture.location.search = "?file=ui%2Fsrc%2FApp.tsx&line=7&workspace=project";
    window.history.replaceState(null, "", `${routeFixture.location.pathname}${routeFixture.location.search}`);
    await render(panel({ fileTabsEnabled: true }));

    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("App.tsx");
    expect(container.textContent).toContain("Workspace file");
  });

  it("clears file-viewer URL state when switching to a non-file tab", async () => {
    routeFixture.location.search = "?file=ui%2Fsrc%2FApp.tsx&line=7&workspace=project";
    window.history.replaceState(null, "", `${routeFixture.location.pathname}${routeFixture.location.search}`);
    await render(panel({ fileTabsEnabled: true }));

    await act(async () => container.querySelector<HTMLButtonElement>("#side-panel-tab-properties")?.click());

    expect(routeFixture.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: "/issues/PAP-1", search: "" }),
      expect.objectContaining({ replace: false }),
    );
  });
});
