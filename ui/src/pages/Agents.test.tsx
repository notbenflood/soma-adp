// @vitest-environment jsdom

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, Environment, EnvironmentCapabilities } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../context/ToastContext";
import type { BuiltInAgentState } from "../api/builtInAgents";
import { Agents, filterAgents, filterOrgTree } from "./Agents";
import { queryKeys } from "../lib/queryKeys";
import type { AgentOrgChainHealth } from "@paperclipai/shared";

const mockRouterState = vi.hoisted(() => ({
  pathname: "/agents/all",
  navigate: vi.fn(),
}));

const mockAgentsApi = vi.hoisted(() => ({
  list: vi.fn(),
  org: vi.fn(),
  get: vi.fn(),
  terminate: vi.fn(),
  update: vi.fn(),
}));

const mockBuiltInAgentsApi = vi.hoisted(() => ({
  list: vi.fn(),
  provision: vi.fn(),
  reset: vi.fn(),
}));

const mockAdaptersApi = vi.hoisted(() => ({ list: vi.fn() }));

const mockEnvironmentsApi = vi.hoisted(() => ({
  list: vi.fn(),
  capabilities: vi.fn(),
}));

const mockHeartbeatsApi = vi.hoisted(() => ({
  liveRunsForCompany: vi.fn(),
}));

const mockInstanceSettingsApi = vi.hoisted(() => ({
  get: vi.fn(),
}));

const mockResourceMembershipsApi = vi.hoisted(() => ({
  listMine: vi.fn(),
  updateAgent: vi.fn(),
}));

const mockOpenNewAgent = vi.hoisted(() => vi.fn());
const mockSetBreadcrumbs = vi.hoisted(() => vi.fn());
const mockSidebarState = vi.hoisted(() => ({ isMobile: false }));

vi.mock("@/lib/router", () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>{children}</a>
  ),
  useLocation: () => ({ pathname: mockRouterState.pathname, search: "", hash: "", state: null }),
  useNavigate: () => mockRouterState.navigate,
}));

vi.mock("../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1" }),
}));

vi.mock("../context/DialogContext", () => ({
  useDialogActions: () => ({ openNewAgent: mockOpenNewAgent }),
}));

vi.mock("../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: mockSetBreadcrumbs }),
}));

vi.mock("../context/SidebarContext", () => ({
  useSidebar: () => ({ isMobile: mockSidebarState.isMobile }),
}));

vi.mock("../api/ai-connections", () => ({ aiConnectionsApi: { list: vi.fn(async () => ({ currentUserId: "board", canManageConnections: true, connections: [] })) } }));

vi.mock("../api/adapters", () => ({ adaptersApi: mockAdaptersApi }));

vi.mock("../api/agents", () => ({
  agentsApi: mockAgentsApi,
}));

vi.mock("../api/builtInAgents", () => ({
  builtInAgentsApi: mockBuiltInAgentsApi,
}));

vi.mock("../api/environments", () => ({
  environmentsApi: mockEnvironmentsApi,
}));

vi.mock("../api/heartbeats", () => ({
  heartbeatsApi: mockHeartbeatsApi,
}));

vi.mock("../api/instanceSettings", () => ({
  instanceSettingsApi: mockInstanceSettingsApi,
}));

vi.mock("../api/resourceMemberships", () => ({
  resourceMembershipsApi: mockResourceMembershipsApi,
}));

vi.mock("../adapters/adapter-display-registry", async (importOriginal) => ({
  ...await importOriginal<typeof import("../adapters/adapter-display-registry")>(),
  getAdapterLabel: (type: string) => type,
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

function makeAgent(overrides: Partial<Agent>): Agent {
  return {
    id: "agent-1",
    companyId: "company-1",
    name: "Alpha",
    urlKey: "alpha",
    role: "engineer",
    title: null,
    icon: null,
    status: "active",
    reportsTo: null,
    capabilities: null,
    adapterType: "codex_local",
    adapterConfig: {},
    runtimeConfig: {},
    budgetMonthlyCents: 0,
    spentMonthlyCents: 0,
    pauseReason: null,
    pausedAt: null,
    permissions: { canCreateAgents: false },
    lastHeartbeatAt: null,
    metadata: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeBuiltInAgentState(overrides: Partial<BuiltInAgentState> = {}): BuiltInAgentState {
  return {
    definition: {
      key: "briefs",
      displayName: "Briefs Agent",
      featureKeys: ["Briefs"],
      shortPurpose: "Generates briefs.",
      defaultInstructions: "You are Paperclip's built-in Briefs agent.",
      defaultRole: "engineer",
    },
    status: "ready",
    agentId: "built-in-agent",
    agent: null,
    pauseReason: null,
    ...overrides,
  };
}

function makeEnvironment(overrides: Partial<Environment>): Environment {
  return {
    id: "env-1",
    name: "Daytona Sandbox",
    description: null,
    driver: "sandbox",
    status: "active",
    config: { provider: "daytona" },
    envVars: {},
    metadata: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

const environmentCapabilities: EnvironmentCapabilities = {
  adapters: [],
  drivers: {
    local: "supported",
    ssh: "supported",
    sandbox: "supported",
    plugin: "supported",
  },
  sandboxProviders: {
    fake: {
      status: "supported",
      supportsSavedProbe: true,
      supportsUnsavedProbe: true,
      supportsRunExecution: true,
      supportsReusableLeases: true,
      supportsInteractiveSetup: false,
      interactiveSetupConnectionTypes: [],
      supportsTemplateCapture: false,
      supportsTemplateDelete: false,
      supportsLoginPty: false,
      displayName: "Fake",
      source: "builtin",
    },
    daytona: {
      status: "supported",
      supportsSavedProbe: true,
      supportsUnsavedProbe: true,
      supportsRunExecution: true,
      supportsReusableLeases: true,
      supportsInteractiveSetup: true,
      interactiveSetupConnectionTypes: ["ssh"],
      supportsTemplateCapture: true,
      supportsTemplateDelete: true,
      supportsLoginPty: true,
      displayName: "Daytona",
      source: "plugin",
    },
  },
};

function makeInstanceSettings({
  defaultEnvironmentId = null,
  enableEnvironments = true,
  enableBuiltInAgents = false,
}: {
  defaultEnvironmentId?: string | null;
  enableEnvironments?: boolean;
  enableBuiltInAgents?: boolean;
} = {}) {
  return {
    id: "instance-settings-1",
    defaultEnvironmentId,
    general: {
      censorUsernameInLogs: true,
      feedbackDataSharingPreference: "prompt",
      backupRetention: {
        dailyDays: 7,
        weeklyWeeks: 4,
        monthlyMonths: 1,
      },
      executionMode: "any",
    },
    experimental: {
      enableEnvironments,
      enableIsolatedWorkspaces: true,
      enableStreamlinedLeftNavigation: false,
      enableAgentChat: false,
      enableConferenceRoomChat: false,
      enableIssuePlanDecompositions: true,
      enableExperimentalFileViewer: false,
      enableExternalObjects: false,
      enableBuiltInAgents,
      autoRestartDevServerWhenIdle: false,
    },
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

const invalidOrgChainHealth: AgentOrgChainHealth = {
  status: "invalid_org_chain",
  reason: "terminated_ancestor",
  fullChain: [
    {
      id: "agent-1",
      companyId: "company-1",
      name: "Alpha",
      status: "active",
      reportsTo: "manager-1",
      depth: 0,
      relation: "self",
    },
    {
      id: "manager-1",
      companyId: "company-1",
      name: "Terminated Manager",
      status: "terminated",
      reportsTo: null,
      depth: 1,
      relation: "ancestor",
    },
  ],
  firstInvalidAncestor: { id: "manager-1", name: "Terminated Manager", status: "terminated" },
  invalidAncestors: [{ id: "manager-1", name: "Terminated Manager", status: "terminated" }],
  repairGuidance: "Alpha reports through terminated ancestor Terminated Manager.",
};

async function flushReact() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

function findAgentRow(container: HTMLElement, agentName: string): HTMLElement | null {
  return Array.from(container.querySelectorAll("a")).find((row) => row.textContent?.includes(agentName)) ?? null;
}

describe("agent search", () => {
  it("combines case-insensitive name, title and role words with status and built-in filters", () => {
    const alpha = makeAgent({ id: "alpha", name: "Alpha", role: "engineer", status: "active", title: "Connector engineer" });
    const beta = makeAgent({ id: "beta", name: "Beta", role: "designer", status: "paused", title: "Design reviewer" });
    const hidden = makeAgent({ id: "hidden", name: "Beta", status: "terminated" });
    const agents = [alpha, beta, hidden];
    expect(filterAgents(agents, "all", new Set(), " BETA   design ")).toEqual([beta]);
    expect(filterAgents(agents, "active", new Set(), "beta")).toEqual([]);
    expect(filterAgents(agents, "paused", new Set(), "reviewer")).toEqual([beta]);
    expect(filterAgents(agents, "builtin", new Set([alpha.id]), "connector")).toEqual([alpha]);
    expect(filterAgents(agents, "all", new Set(), "   ")).toEqual([alpha, beta]);
  });

  it("retains the hierarchy above a matching report and promotes reports of hidden agents", () => {
    const child = { id: "child", name: "Designer", role: "designer", status: "paused", reports: [] };
    const root = { id: "root", name: "CEO", role: "ceo", status: "active", reports: [child] };
    expect(filterOrgTree([root], "all", new Set(), undefined, new Set([child.id]))).toEqual([child]);
    expect(filterOrgTree([root], "all", new Set(), new Set([child.id]))).toEqual([root]);
    expect(filterOrgTree([root], "all", new Set(), new Set())).toEqual([]);
    expect(filterOrgTree([{ ...root, status: "terminated" }], "all", new Set(), new Set([child.id]))).toEqual([child]);
  });
});
function renderAgentsView(root: ReturnType<typeof createRoot> | null, queryClient: QueryClient) {
  root!.render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Agents />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

async function openBulkMenu(container: HTMLElement) {
  const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Bulk actions"] button')!;
  await act(async () => { trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
}

async function chooseBulkAction(container: HTMLElement, label: string) {
  await openBulkMenu(container);
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(option => option.textContent === label)!;
  await act(async () => item.click());
}

describe("Agents", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null;
  let queryClient: QueryClient;

  beforeEach(() => {
    localStorage.clear();
    mockRouterState.pathname = "/agents/all";
    mockRouterState.navigate.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        adapterConfig: { model: "gpt-5.4" },
        // Old enough that relativeTime() falls back to an absolute date string.
        lastHeartbeatAt: new Date("2026-01-15T00:00:00Z"),
      }),
    ]);
    mockAgentsApi.org.mockResolvedValue([
      {
        id: "agent-1",
        name: "Alpha",
        role: "engineer",
        status: "active",
        reports: [],
      },
    ]);
    mockBuiltInAgentsApi.list.mockResolvedValue([]);
    mockEnvironmentsApi.list.mockResolvedValue([
      makeEnvironment({ id: "env-daytona" }),
    ]);
    mockEnvironmentsApi.capabilities.mockResolvedValue(environmentCapabilities);
    mockInstanceSettingsApi.get.mockResolvedValue(makeInstanceSettings());
    mockHeartbeatsApi.liveRunsForCompany.mockResolvedValue([]);
    mockResourceMembershipsApi.listMine.mockResolvedValue({
      projectMemberships: {},
      agentMemberships: {},
      updatedAt: null,
    });
    mockResourceMembershipsApi.updateAgent.mockResolvedValue({
      resourceType: "agent",
      resourceId: "agent-1",
      state: "left",
      updatedAt: new Date("2026-01-02T00:00:00Z"),
    });
    mockSidebarState.isMobile = false;
  });

  afterEach(async () => {
    const currentRoot = root;
    if (currentRoot) {
      await act(async () => {
        currentRoot.unmount();
      });
    }
    queryClient.clear();
    container.remove();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  it("filters the rendered roster and clears search without changing its status route", async () => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({ id: "alpha", name: "Alpha", role: "engineer" }),
      makeAgent({ id: "beta", name: "Beta", role: "designer" }),
    ]);
    root = createRoot(container);
    await act(async () => root!.render(<QueryClientProvider client={queryClient}><ToastProvider><Agents /></ToastProvider></QueryClientProvider>));
    await flushReact();
    await flushReact();
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search agents"]')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "beta");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(findAgentRow(container, "Beta")).not.toBeNull();
    expect(findAgentRow(container, "Alpha")).toBeNull();
    await act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!.click());
    expect(findAgentRow(container, "Alpha")).not.toBeNull();
    expect(mockRouterState.navigate).not.toHaveBeenCalled();
  });

  it.each([["streamlined", Agents], ["production", Agents]] as const)("searches the %s roster by name and capability", async (_mode, AgentList) => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({ id: "alpha", name: "Alpha", capabilities: "Invoice reconciliation" }),
      makeAgent({ id: "beta", name: "Beta", capabilities: "Browser testing", reportsTo: "alpha" }),
    ]);
    root = createRoot(container);
    await act(async () => root!.render(<QueryClientProvider client={queryClient}><ToastProvider><AgentList /></ToastProvider></QueryClientProvider>));
    await flushReact(); await flushReact();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="List view"]')!.click());
    const search = container.querySelector<HTMLInputElement>('[aria-label="Search agents"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "invoice");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushReact();
    expect(findAgentRow(container, "Alpha")).not.toBeNull();
    expect(findAgentRow(container, "Beta")).toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const chooseTier = async (label: string) => {
      await act(async () => { container.querySelector<HTMLElement>('[aria-label="Agent tier"]')!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
      const item = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(option => option.textContent === label);
      await act(async () => item!.click());
    };
    await chooseTier("Team leads (CEO’s direct reports)");
    await flushReact();
    expect(findAgentRow(container, "Beta")).not.toBeNull();
    expect(findAgentRow(container, "Alpha")).toBeNull();
    await chooseTier("CEO + team leads");
    await flushReact();
    expect(findAgentRow(container, "Alpha")).not.toBeNull();
    expect(findAgentRow(container, "Beta")).not.toBeNull();
  });

  it.each([
    ["streamlined", Agents],
    ["production", Agents],
  ] as const)("omits the action bar from %s agent list rows", async (_mode, AgentList) => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({ name: "Alpha", status: "active" }),
      makeAgent({ id: "agent-paused", name: "Paused agent", status: "paused" }),
    ]);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <AgentList />
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushReact();
    await flushReact();
    const listToggle = container.querySelector<HTMLButtonElement>('button[aria-label="List view"]');
    await act(async () => { listToggle?.click(); });
    await flushReact();

    for (const name of ["Alpha", "Paused agent"]) {
      const row = findAgentRow(container, name);
      expect(row).not.toBeNull();
      expect(row?.getAttribute("href")).toMatch(/^\/agents\//);
      expect(row?.querySelector('button[aria-label^="Open actions for"]')).toBeNull();
      const buttons = Array.from(row?.querySelectorAll("button") ?? []).map((button) => button.textContent);
      expect(buttons).not.toEqual(expect.arrayContaining([expect.stringMatching(/Assign Task|Run Heartbeat|Run with provider trace|Pause|Resume/)]));
    }
  });

  it("shows the configured model beside the adapter on the all agents page", async () => {
    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).toContain("codex_local");
    expect(container.textContent).toContain("gpt-5.4");

    // The heartbeat cell must render on a single line so full dates like
    // "Apr 30, 2026" never wrap (PAP-85 defect #2).
    const heartbeatCell = container.querySelector('[title="Last heartbeat"]');
    expect(heartbeatCell).not.toBeNull();
    expect(heartbeatCell?.textContent).not.toContain("\n");
  });

  it("shows saved roles with direct managers and ignores retired department filters", async () => {
    const key = "paperclip:agent-roster:v1:company-1:u1";
    localStorage.setItem(key, JSON.stringify({ departmentIds: ["engineering"], view: "list" }));
    queryClient.setQueryDefaults(queryKeys.auth.session, { staleTime: Infinity });
    queryClient.setQueryData(queryKeys.auth.session, { user: { id: "u1" } });
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({ id: "ceo", name: "Chief", role: "ceo", reportsTo: null }),
      makeAgent({ id: "engineering", name: "Engineering", role: "manager", title: "Chief Technology Officer", reportsTo: "ceo" }),
      makeAgent({ id: "worker", name: "Delivery", role: "worker", title: "Release Engineer", reportsTo: "engineering" }),
      makeAgent({ id: "helper", name: "Helper", role: "designer", reportsTo: "worker" }),
    ]);
    root = createRoot(container);
    await act(async () => root!.render(<QueryClientProvider client={queryClient}><ToastProvider><Agents /></ToastProvider></QueryClientProvider>));
    await flushReact();
    await flushReact();
    expect(container.querySelector("th:last-child")?.textContent).toBe("Reports to");
    for (const [name, role, manager] of [
      ["Chief", "CEO", "—"],
      ["Engineering", "Manager - Chief Technology Officer", "Chief"],
      ["Delivery", "Worker - Release Engineer", "Engineering"],
      ["Helper", "Designer", "Delivery"],
    ]) {
      const row = findAgentRow(container, name)?.closest("tr");
      expect(row?.cells[1]?.textContent).toContain(role);
      expect(row?.lastElementChild?.textContent).toBe(manager);
    }
    expect(container.querySelector('[aria-label="Filter by department"]')).toBeNull();
  });


  it("groups by direct manager, sorts within groups and filters without losing selections", async () => {
    queryClient.setQueryDefaults(queryKeys.auth.session, { staleTime: Infinity });
    queryClient.setQueryData(queryKeys.auth.session, { user: { id: "u1" } });
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({ id: "chief", name: "Chief", role: "ceo", reportsTo: null }),
      makeAgent({ id: "lead", name: "Lead", role: "engineer", reportsTo: "chief" }),
      makeAgent({ id: "alpha", name: "Alpha", role: "qa", reportsTo: "lead" }),
      makeAgent({ id: "beta", name: "Beta", role: "designer", reportsTo: "lead" }),
    ]);
    root = createRoot(container);
    await act(async () => { renderAgentsView(root, queryClient); });
    await flushReact();
    await flushReact();

    const click = async (button: HTMLElement) => {
      await act(async () => button.click());
    };
    const option = (name: string) => Array.from(document.querySelectorAll<HTMLElement>('[data-slot="popover-content"] button'))
      .find(button => button.textContent?.trim().startsWith(name))!;
    const groupControl = container.querySelector<HTMLElement>('button[aria-label="Group"]')!;
    const sortControl = container.querySelector<HTMLElement>('button[aria-label="Sort"]')!;
    await click(container.querySelector<HTMLElement>('button[aria-label="Select Alpha"]')!);
    await click(groupControl);
    await click(option("Reports to"));
    await click(groupControl);

    const leadGroup = Array.from(container.querySelectorAll("tbody")).find(group => group.querySelector('th[scope="rowgroup"]')?.textContent?.trim() === "Lead")!;
    expect(Array.from(leadGroup.querySelectorAll("tr td:nth-child(2) a")).map(row => row.textContent)).toEqual([
      expect.stringContaining("Alpha"), expect.stringContaining("Beta"),
    ]);
    await click(sortControl);
    await click(option("Name"));
    expect(Array.from(leadGroup.querySelectorAll("tr td:nth-child(2) a")).map(row => row.textContent)).toEqual([
      expect.stringContaining("Beta"), expect.stringContaining("Alpha"),
    ]);
    await click(sortControl);

    await click(container.querySelector<HTMLElement>('button[aria-label="Filter agents"]')!);
    const filter = Array.from(document.querySelectorAll<HTMLSelectElement>('[aria-label="Agent filters"] select'))
      .find(select => Array.from(select.options).some(item => item.text === "Designer"))!;
    await act(async () => {
      filter.value = "designer";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(findAgentRow(container, "Beta")).not.toBeNull();
    expect(findAgentRow(container, "Alpha")).toBeNull();
    expect(container.querySelector('[aria-label="Bulk actions"]')?.textContent).toContain("1 hidden by filters");
    await click(option("Clear all"));
    expect(container.querySelector('[aria-label="Select Alpha"]')?.getAttribute("aria-checked")).toBe("true");
    await click(container.querySelector<HTMLElement>('button[aria-label="Filter agents"]')!);

    await click(sortControl);
    await click(option("Role"));
    await click(option("Role"));
    expect(JSON.parse(localStorage.getItem("paperclip:agent-roster:v1:company-1:u1")!)).toMatchObject({
      groupBy: "manager", sort: { field: "role", direction: "desc" },
    });

    await act(async () => root!.unmount());
    root = createRoot(container);
    await act(async () => { renderAgentsView(root, queryClient); });
    await flushReact();
    const restoredGroup = Array.from(container.querySelectorAll("tbody"))
      .find(group => group.querySelector('th[scope="rowgroup"]')?.textContent?.trim() === "Lead")!;
    expect(Array.from(restoredGroup.querySelectorAll("tr td:nth-child(2) a")).map(row => row.textContent)).toEqual([
      expect.stringContaining("Alpha"), expect.stringContaining("Beta"),
    ]);
    await click(container.querySelector<HTMLElement>('button[aria-label="Sort"]')!);
    expect(option("Role").getAttribute("aria-pressed")).toBe("true");
  });

  it.each([Agents])("explicit status URLs replace saved tab without changing search/tier/view (%s)", async Component => {
    const key = "paperclip:agent-roster:v1:company-1:u1";
    localStorage.setItem(key, JSON.stringify({ search: "Alpha", tier: "all", statusTab: "paused", view: "list" }));
    queryClient.setQueryDefaults(queryKeys.auth.session, { staleTime: Infinity });
    queryClient.setQueryData(queryKeys.auth.session, { user: { id: "u1" } });
    root = createRoot(container);
    const render = async () => { await act(async () => root!.render(<QueryClientProvider client={queryClient}><ToastProvider><Component /></ToastProvider></QueryClientProvider>)); await flushReact(); };
    mockRouterState.pathname = "/agents/error"; await render();
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ statusTab: "error", search: "Alpha", tier: "all", view: "list" });
    mockRouterState.pathname = "/agents/all"; await render();
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ statusTab: "all", search: "Alpha", tier: "all", view: "list" });
  });

  it.each([Agents])("disabled builtin follows All without leaving an unusable remembered tab (%s)", async Component => {
    const key = "paperclip:agent-roster:v1:company-1:u1";
    localStorage.setItem(key, JSON.stringify({ statusTab: "paused", search: "Alpha", tier: "leadership", view: "list" }));
    queryClient.setQueryDefaults(queryKeys.auth.session, { staleTime: Infinity }); queryClient.setQueryData(queryKeys.auth.session, { user: { id: "u1" } });
    mockInstanceSettingsApi.get.mockResolvedValue(makeInstanceSettings({ enableBuiltInAgents: false }));
    mockRouterState.pathname = "/agents/builtin";
    root = createRoot(container);
    const render = async () => { await act(async () => root!.render(<QueryClientProvider client={queryClient}><ToastProvider><Component /></ToastProvider></QueryClientProvider>)); await flushReact(); await flushReact(); };
    await render(); expect(mockRouterState.navigate).toHaveBeenCalledWith("/agents/all", { replace: true });
    // Follow the router's redirect, rather than treating its request as completion.
    mockRouterState.pathname = "/agents/all"; await render();
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ statusTab: "all", search: "Alpha", tier: "leadership", view: "list" });
  });

  it("restores a chosen org view on a fresh roster mount", async () => {
    queryClient.setQueryDefaults(queryKeys.auth.session, { staleTime: Infinity }); queryClient.setQueryData(queryKeys.auth.session, { user: { id: "u1" } });
    root = createRoot(container);
    const render = async () => { await act(async () => root!.render(<QueryClientProvider client={queryClient}><ToastProvider><Agents /></ToastProvider></QueryClientProvider>)); await flushReact(); };
    await render(); await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Org chart view"]')!.click());
    await act(async () => root!.unmount()); root = createRoot(container); await render();
    expect(container.querySelector('button[aria-label="Org chart view"]')?.getAttribute("aria-pressed")).toBe("true");
  });

  it("switches between the preserved list and the interactive org chart with icon buttons", async () => {
    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();

    const listToggle = container.querySelector<HTMLButtonElement>('button[aria-label="List view"]');
    const orgToggle = container.querySelector<HTMLButtonElement>('button[aria-label="Org chart view"]');
    expect(listToggle?.getAttribute("aria-pressed")).toBe("true");
    expect(orgToggle?.getAttribute("aria-pressed")).toBe("false");
    expect(orgToggle?.querySelector(".lucide-network")).not.toBeNull();
    expect(orgToggle?.querySelector(".lucide-git-branch")).toBeNull();
    expect(container.querySelector('[data-testid="org-chart-viewport"]')).toBeNull();

    await act(async () => {
      orgToggle?.click();
    });
    await flushReact();
    await flushReact();

    expect(mockAgentsApi.org).toHaveBeenCalledWith("company-1");
    expect(orgToggle?.getAttribute("aria-pressed")).toBe("true");
    const orgViewport = container.querySelector('[data-testid="org-chart-viewport"]');
    expect(orgViewport).not.toBeNull();
    expect(orgViewport?.parentElement?.classList.contains("flex-1")).toBe(true);
    expect(orgViewport?.parentElement?.classList.contains("md:min-h-0")).toBe(true);
    expect(orgViewport?.parentElement?.classList.contains("h-(--sz-calc-38)")).toBe(false);
    expect(orgViewport?.parentElement?.parentElement?.classList.contains("min-h-0")).toBe(true);
    expect(container.querySelector('[aria-label="Zoom in"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Zoom out"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Fit chart to screen"]')).not.toBeNull();

    await act(async () => {
      listToggle?.click();
    });
    await flushReact();
    expect(container.querySelector('[data-testid="org-chart-viewport"]')).toBeNull();
    expect(container.textContent).toContain("gpt-5.4");
  });

  it("gives mobile agent names the full row width after the leading status indicator", async () => {
    mockSidebarState.isMobile = true;
    mockResourceMembershipsApi.listMine.mockResolvedValue({
      projectMemberships: {},
      agentMemberships: {
        "agent-mobile": "left",
      },
      starredProjectIds: [],
      starredAgentIds: [],
      projectStarredAt: {},
      agentStarredAt: {},
      updatedAt: new Date("2026-01-02T00:00:00Z"),
    });
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        id: "agent-mobile",
        name: "Paperclip Engineer With A Much Longer Display Name",
        title: "Software Engineer With A Much Longer Specialty Title",
        urlKey: "paperclip-engineer-long",
      }),
    ]);

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    const row = findAgentRow(container, "Paperclip Engineer With A Much Longer Display Name");
    expect(row).not.toBeNull();
    expect(row?.querySelector(".sm\\:hidden")).toBeNull();
    expect(row?.querySelector(".hidden.sm\\:flex")).not.toBeNull();

    expect(row?.classList.contains("text-foreground/55")).toBe(false);
    expect(row?.classList.contains("sm:text-foreground/55")).toBe(false);
    const name = row?.querySelector("span[title='Paperclip Engineer With A Much Longer Display Name']");
    const subtitle = Array.from(row?.querySelectorAll("p") ?? []).find((node) =>
      node.textContent?.includes("Software Engineer With A Much Longer Specialty Title"),
    );
    expect(name?.classList.contains("truncate")).toBe(true);
    expect(subtitle).toBeDefined();
    expect(subtitle?.classList.contains("truncate")).toBe(true);
    const actions = row?.querySelector('button[aria-label="Open actions for Paperclip Engineer With A Much Longer Display Name"]');
    expect(actions).toBeNull();
    expect(row?.textContent).not.toContain("Assign Task");
    expect(row?.textContent).not.toContain("Run Heartbeat");
    expect(row?.textContent).not.toContain("Run with provider trace");
    expect(row?.textContent).not.toContain("Pause");
  });


  it("shows effective environment and sandbox provider beside agents", async () => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        defaultEnvironmentId: "env-daytona",
      }),
    ]);
    mockEnvironmentsApi.list.mockResolvedValue([
      makeEnvironment({
        id: "env-local",
        name: "Local",
        driver: "local",
        config: {},
      }),
      makeEnvironment({ id: "env-daytona" }),
    ]);

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).toContain("Daytona Sandbox");
    expect(container.textContent).toContain("Daytona sandbox provider");
  });

  it("uses configured names for local-driver environments", async () => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        defaultEnvironmentId: "env-local",
      }),
    ]);
    mockEnvironmentsApi.list.mockResolvedValue([
      makeEnvironment({
        id: "env-local",
        name: "Dev Laptop",
        driver: "local",
        config: {},
      }),
      makeEnvironment({ id: "env-daytona" }),
    ]);

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).toContain("Dev Laptop");
    expect(container.textContent).toContain("Paperclip host");
  });

  it("reserves the environment column while environment metadata is loading", async () => {
    let resolveEnvironments: (environments: Environment[]) => void = () => {};
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        defaultEnvironmentId: "env-daytona",
      }),
    ]);
    mockEnvironmentsApi.list.mockReturnValue(new Promise((resolve) => {
      resolveEnvironments = resolve;
    }));

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).toContain("Loading environment");

    await act(async () => {
      resolveEnvironments([
        makeEnvironment({
          id: "env-local",
          name: "Local",
          driver: "local",
          config: {},
        }),
        makeEnvironment({ id: "env-daytona" }),
      ]);
    });
    await flushReact();

    expect(container.textContent).toContain("Daytona Sandbox");
    expect(container.textContent).not.toContain("Loading environment");
  });

  it("hides the environment column when there is only one configured environment", async () => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        defaultEnvironmentId: "env-daytona",
      }),
    ]);

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).not.toContain("Daytona Sandbox");
    expect(container.textContent).not.toContain("Daytona sandbox provider");
  });

  it("hides the environment column when environments are experimentally disabled", async () => {
    mockInstanceSettingsApi.get.mockResolvedValue(makeInstanceSettings({ enableEnvironments: false }));
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        id: "agent-local",
        name: "Local Agent",
        urlKey: "local-agent",
        defaultEnvironmentId: null,
      }),
      makeAgent({
        id: "agent-sandbox",
        name: "Sandbox Agent",
        urlKey: "sandbox-agent",
        defaultEnvironmentId: "env-daytona",
      }),
    ]);
    mockAgentsApi.org.mockResolvedValue([
      {
        id: "agent-local",
        name: "Local Agent",
        role: "engineer",
        status: "active",
        reports: [],
      },
      {
        id: "agent-sandbox",
        name: "Sandbox Agent",
        role: "engineer",
        status: "active",
        reports: [],
      },
    ]);
    mockEnvironmentsApi.list.mockResolvedValue([
      makeEnvironment({
        id: "env-local",
        name: "Local",
        driver: "local",
        config: {},
      }),
      makeEnvironment({ id: "env-daytona" }),
    ]);

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).not.toContain("Daytona Sandbox");
    expect(container.textContent).not.toContain("Daytona sandbox provider");
    expect(mockEnvironmentsApi.list).not.toHaveBeenCalled();
    expect(mockEnvironmentsApi.capabilities).not.toHaveBeenCalled();
  });

  it("uses the instance default environment unless the agent overrides it", async () => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        id: "agent-fallback",
        name: "Fallback Agent",
        urlKey: "fallback-agent",
        defaultEnvironmentId: null,
      }),
      makeAgent({
        id: "agent-override",
        name: "Override Agent",
        urlKey: "override-agent",
        defaultEnvironmentId: "env-override",
      }),
    ]);
    mockAgentsApi.org.mockResolvedValue([
      {
        id: "agent-fallback",
        name: "Fallback Agent",
        role: "engineer",
        status: "active",
        reports: [],
      },
      {
        id: "agent-override",
        name: "Override Agent",
        role: "engineer",
        status: "active",
        reports: [],
      },
    ]);
    mockEnvironmentsApi.list.mockResolvedValue([
      makeEnvironment({
        id: "env-default",
        name: "Instance Default",
        config: { provider: "daytona" },
      }),
      makeEnvironment({
        id: "env-override",
        name: "Agent Override",
        config: { provider: "daytona" },
      }),
    ]);
    mockInstanceSettingsApi.get.mockResolvedValue(makeInstanceSettings({ defaultEnvironmentId: "env-default" }));

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    const fallbackRow = findAgentRow(container, "Fallback Agent");
    const overrideRow = findAgentRow(container, "Override Agent");
    expect(fallbackRow?.textContent).toContain("Instance Default");
    expect(overrideRow?.textContent).toContain("Agent Override");
    expect(overrideRow?.textContent).not.toContain("Instance Default");
  });

  it("falls back to the raw sandbox provider config when capabilities omit a display name", async () => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({
        defaultEnvironmentId: "env-custom",
      }),
    ]);
    mockEnvironmentsApi.list.mockResolvedValue([
      makeEnvironment({
        id: "env-local",
        name: "Local",
        driver: "local",
        config: {},
      }),
      makeEnvironment({
        id: "env-custom",
        name: "Custom Sandbox",
        config: { provider: "acme_sandbox" },
      }),
    ]);
    mockEnvironmentsApi.capabilities.mockResolvedValue({
      ...environmentCapabilities,
      sandboxProviders: {},
    });

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).toContain("Custom Sandbox");
    expect(container.textContent).toContain("acme_sandbox sandbox provider");
  });

  it("does not show environment filter or grouping controls yet", async () => {
    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.querySelector('select[aria-label="Filter by environment"]')).toBeNull();
    expect(container.querySelector('select[aria-label="Group agents"]')).toBeNull();
  });

  it.each([
    { mode: "streamlined", AgentList: Agents },
    { mode: "production", AgentList: Agents },
  ].flatMap(layout => ["active", "paused", "error", "builtin"].map(tab => ({ ...layout, tab }))))("redirects legacy /agents/$tab to the full $mode roster", async ({ tab, AgentList }) => {
    mockRouterState.pathname = `/agents/${tab}`;
    mockSidebarState.isMobile = true;
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({}), makeAgent({ id: "paused-agent", name: "Paused", status: "paused" }),
      makeAgent({ id: "error-agent", name: "Error", status: "error" }),
    ]);

    root = createRoot(container);
    await act(async () => {
      root!.render(<QueryClientProvider client={queryClient}><ToastProvider><AgentList /></ToastProvider></QueryClientProvider>);
    });
    await flushReact();
    await flushReact();

    expect(mockBuiltInAgentsApi.list).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Built-in");
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(mockRouterState.navigate).toHaveBeenCalledWith("/agents/all", { replace: true });
  });

  it("redirects the legacy built-in URL to all agents while loading enabled built-in metadata", async () => {
    mockRouterState.pathname = "/agents/builtin";
    mockInstanceSettingsApi.get.mockResolvedValue(makeInstanceSettings({ enableBuiltInAgents: true }));
    const builtInAgent = makeAgent({
      id: "built-in-agent",
      name: "Briefs Agent",
      urlKey: "briefs-agent",
    });
    const regularAgent = makeAgent({
      id: "regular-agent",
      name: "Regular Agent",
      urlKey: "regular-agent",
    });
    mockAgentsApi.list.mockResolvedValue([builtInAgent, regularAgent]);
    mockAgentsApi.org.mockResolvedValue([
      {
        id: "built-in-agent",
        name: "Briefs Agent",
        role: "engineer",
        status: "active",
        reports: [],
      },
      {
        id: "regular-agent",
        name: "Regular Agent",
        role: "engineer",
        status: "active",
        reports: [],
      },
    ]);
    mockBuiltInAgentsApi.list.mockResolvedValue([
      makeBuiltInAgentState({ agentId: "built-in-agent", agent: builtInAgent }),
    ]);

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(mockBuiltInAgentsApi.list).toHaveBeenCalledWith("company-1");
    expect(container.textContent).toContain("Briefs Agent");
    expect(container.textContent).toContain("Regular Agent");
    expect(container.querySelector('[title="Ships with Paperclip"]')).toBeNull();
    expect(mockRouterState.navigate).toHaveBeenCalledWith("/agents/all", { replace: true });
  });

  it("applies a role to selected agents and retains only the failed selection", async () => {
    const alpha = makeAgent({ id: "alpha", name: "Alpha" });
    const beta = makeAgent({ id: "beta", name: "Beta" });
    mockAgentsApi.list.mockResolvedValue([alpha, beta]);
    mockAgentsApi.update.mockResolvedValueOnce({ ...alpha, role: "worker" }).mockRejectedValueOnce(new Error("Agent edit denied"));
    root = createRoot(container);
    await act(async () => renderAgentsView(root, queryClient));
    await flushReact();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Select all visible editable agents"]')!.click());
    await chooseBulkAction(container, "Change role…");
    const role = document.querySelector<HTMLSelectElement>('[role="dialog"] select')!;
    await act(async () => { role.value = "worker"; role.dispatchEvent(new Event("change", { bubbles: true })); });
    const apply = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Apply")!;
    await act(async () => apply.click());
    expect(mockAgentsApi.update).toHaveBeenCalledWith("alpha", { role: "worker" }, "company-1");
    expect(mockAgentsApi.update).toHaveBeenCalledWith("beta", { role: "worker" }, "company-1");
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent ?? "").toContain("Beta: Agent edit denied"));
    expect(container.querySelector('[aria-label="Select Alpha"]')?.getAttribute("aria-checked")).toBe("false");
    expect(container.querySelector('[aria-label="Select Beta"]')?.getAttribute("aria-checked")).toBe("true");
  });

  it("applies live search only to supported selected agents", async () => {
    const codex = makeAgent({ id: "codex", name: "Codex", adapterType: "codex_local" });
    const claude = makeAgent({ id: "claude", name: "Claude", adapterType: "claude_local" });
    mockAgentsApi.list.mockResolvedValue([codex, claude]);
    mockAgentsApi.get.mockResolvedValue(codex);
    mockAgentsApi.update.mockResolvedValue({ ...codex, adapterConfig: { search: true } });
    root = createRoot(container);
    await act(async () => renderAgentsView(root, queryClient));
    await flushReact();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Select all visible editable agents"]')!.click());
    await chooseBulkAction(container, "Enable web search…");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("1 selected agent will be skipped");
    const apply = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Apply")!;
    await act(async () => apply.click());
    expect(mockAgentsApi.update).toHaveBeenCalledExactlyOnceWith("codex", { adapterConfig: { search: true } }, "company-1");
    expect(container.querySelector('[aria-label="Select Claude"]')?.getAttribute("aria-checked")).toBe("true");
  });

  it("excludes selected branches and changes the reporting relationship through the agent endpoint", async () => {
    const lead = makeAgent({ id: "lead", name: "Lead" });
    const report = makeAgent({ id: "report", name: "Report", reportsTo: "lead" });
    const chief = makeAgent({ id: "chief", name: "Chief", role: "ceo" });
    mockAgentsApi.list.mockResolvedValue([lead, report, chief]);
    mockAgentsApi.update.mockResolvedValue({ ...lead, reportsTo: "chief" });
    root = createRoot(container);
    await act(async () => renderAgentsView(root, queryClient));
    await flushReact();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Select Lead"]')!.click());
    await chooseBulkAction(container, "Change reports to…");
    const picker = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Choose manager…")!;
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    try {
      await act(async () => picker.click());
      const candidates = [...document.querySelectorAll<HTMLElement>('[data-slot="popover-content"] [cmdk-item]')];
      expect(candidates.map(item => item.textContent)).toEqual(["No manager", "ChiefCEO"]);
      await act(async () => candidates[1].click());
    } finally {
      vi.unstubAllGlobals();
    }
    const apply = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Apply")!;
    await act(async () => apply.click());
    expect(mockAgentsApi.update).toHaveBeenCalledExactlyOnceWith("lead", { reportsTo: "chief" }, "company-1");
  });

  it("uses available harnesses and preserves shared configuration when switching", async () => {
    const alpha = makeAgent({ id: "alpha", name: "Alpha", adapterType: "codex_local", adapterConfig: { model: "gpt-6.2-sol", search: true, cwd: "/workspace" } });
    mockAgentsApi.list.mockResolvedValue([alpha]);
    mockAgentsApi.get.mockResolvedValue(alpha);
    mockAgentsApi.update.mockResolvedValue({ ...alpha, adapterType: "claude_local" });
    mockAdaptersApi.list.mockResolvedValue([
      { type: "claude_local", source: "builtin", loaded: true, disabled: false },
      { type: "gemini_local", source: "builtin", loaded: true, disabled: true },
    ]);
    root = createRoot(container);
    await act(async () => renderAgentsView(root, queryClient));
    await flushReact();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Select Alpha"]')!.click());
    await chooseBulkAction(container, "Change harness…");
    await flushReact();
    const select = document.querySelector<HTMLSelectElement>('[role="dialog"] select')!;
    expect([...select.options].map(option => option.value)).toEqual(["", "claude_local"]);
    await act(async () => { select.value = "claude_local"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    const apply = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Apply")!;
    await act(async () => apply.click());
    expect(mockAgentsApi.update).toHaveBeenCalledExactlyOnceWith("alpha", {
      adapterType: "claude_local", runner: "auto", replaceAdapterConfig: true, adapterConfig: { cwd: "/workspace" },
    }, "company-1");
  });

  it("requires confirmation and uses the agent lifecycle endpoint for termination", async () => {
    const alpha = makeAgent({ id: "alpha", name: "Alpha" });
    mockAgentsApi.list.mockResolvedValue([alpha]);
    mockAgentsApi.get.mockResolvedValue(alpha);
    mockAgentsApi.terminate.mockResolvedValue({ ...alpha, status: "terminated" });
    root = createRoot(container);
    await act(async () => renderAgentsView(root, queryClient));
    await flushReact();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Select Alpha"]')!.click());
    await chooseBulkAction(container, "Terminate agents…");
    expect(mockAgentsApi.terminate).not.toHaveBeenCalled();
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Terminate 1 agent")!;
    await act(async () => confirm.click());
    expect(mockAgentsApi.terminate).toHaveBeenCalledWith("alpha", "company-1");
  });

  it("selects visible agents without navigating and exposes the harness edit action", async () => {
    root = createRoot(container);
    await act(async () => { renderAgentsView(root, queryClient); });
    await flushReact();
    await flushReact();
    const checkbox = container.querySelector<HTMLButtonElement>('[aria-label="Select Alpha"]');
    expect(checkbox).not.toBeNull();
    await act(async () => { checkbox!.click(); });
    expect(container.querySelector('[aria-label="Bulk actions"]')?.textContent).toContain("1 selected");
    await openBulkMenu(container);
    expect([...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual([
      "Change harness…", "Change default model…", "Change connection…", "Change reasoning effort…",
      "Enable web search…", "Change role…", "Change reports to…", "Terminate agents…",
    ]);
    expect(mockRouterState.navigate).not.toHaveBeenCalled();
    expect(Array.from(container.querySelectorAll("th")).map(cell => cell.textContent)).toEqual(["", "Agent", "Harness", "Connection", "Default model", "Reasoning effort", "Reports to"]);
  });

  it.each([
    ["streamlined", Agents],
    ["production", Agents],
  ] as const)("omits star and leave/join actions from %s agent index list and org views", async (_mode, AgentList) => {
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <AgentList />
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushReact();
    await flushReact();

    // Explicitly select the list view and assert the row renders there.
    const listToggle = container.querySelector<HTMLButtonElement>('button[aria-label="List view"]');
    expect(listToggle).not.toBeNull();
    await act(async () => {
      listToggle!.click();
    });
    await flushReact();
    const listRow = findAgentRow(container, "Alpha");
    expect(listRow).not.toBeNull();
    expect(container.querySelector('[aria-label="Leave Alpha"]')).toBeNull();
    expect(container.querySelector('[aria-label="Join Alpha"]')).toBeNull();
    expect(container.querySelector('[aria-label="Star Alpha"]')).toBeNull();

    // Explicitly select the org view and assert no membership actions there.
    const orgToggle = container.querySelector<HTMLButtonElement>('button[aria-label="Org chart view"]');
    expect(orgToggle).not.toBeNull();
    await act(async () => {
      orgToggle!.click();
    });
    await flushReact();
    await flushReact();
    expect(container.textContent).toContain("Alpha");
    expect(container.querySelector('[aria-label="Leave Alpha"]')).toBeNull();
    expect(container.querySelector('[aria-label="Join Alpha"]')).toBeNull();
    expect(container.querySelector('[aria-label="Star Alpha"]')).toBeNull();
  });

  it.each([
    { mode: "streamlined", AgentList: Agents, isMobile: false },
    { mode: "streamlined", AgentList: Agents, isMobile: true },
    { mode: "production", AgentList: Agents, isMobile: false },
    { mode: "production", AgentList: Agents, isMobile: true },
  ])("keeps paused and left-membership agent names readable in $mode (mobile: $isMobile)", async ({ AgentList, isMobile }) => {
    mockSidebarState.isMobile = isMobile;
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({ status: "paused", pausedAt: new Date("2026-01-02T00:00:00Z") }),
    ]);
    mockResourceMembershipsApi.listMine.mockResolvedValue({
      projectMemberships: {},
      agentMemberships: {
        "agent-1": "left",
      },
      starredProjectIds: [],
      starredAgentIds: [],
      projectStarredAt: {},
      agentStarredAt: {},
      updatedAt: new Date("2026-01-02T00:00:00Z"),
    });

    root = createRoot(container);
    await act(async () => {
      root!.render(<QueryClientProvider client={queryClient}><ToastProvider><AgentList /></ToastProvider></QueryClientProvider>);
    });
    await flushReact();
    await flushReact();
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="List view"]')?.click(); });
    await flushReact();

    const row = findAgentRow(container, "Alpha");
    expect(row).not.toBeNull();
    expect(row?.classList.contains("text-foreground/55")).toBe(false);
    expect(row?.classList.contains("sm:text-foreground/55")).toBe(false);
    expect(row?.classList.contains("opacity-50")).toBe(false);
    expect(row?.querySelector(".sm\\:hidden")?.textContent).toContain("paused");
  });

  it("keeps invalid-org-chain agents visible with a warning marker", async () => {
    mockAgentsApi.list.mockResolvedValue([
      makeAgent({ orgChainHealth: invalidOrgChainHealth }),
    ]);

    root = createRoot(container);
    await act(async () => {
      renderAgentsView(root, queryClient);
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).toContain("Alpha");
    expect(container.querySelector('[aria-label="Invalid reporting chain"]')).not.toBeNull();
  });
});
