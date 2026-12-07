// @vitest-environment jsdom

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Project } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../context/ToastContext";
import { Projects } from "./Projects";

const mockProjectsApi = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
}));

const mockResourceMembershipsApi = vi.hoisted(() => ({
  listMine: vi.fn(),
  updateProject: vi.fn(),
}));

const mockAccess = vi.hoisted(() => ({ allowed: true }));
vi.mock("../api/access", () => ({ accessApi: { getCurrentBoardAccess: async () => ({ companyIds: mockAccess.allowed ? ["company-1"] : [] }) } }));
const mockOpenNewProject = vi.hoisted(() => vi.fn());
const mockSetBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/lib/router", () => ({
  Link: ({ children, to, ...props }: { children?: ReactNode; to: string }) => (
    <a href={to} {...props}>{children}</a>
  ),
}));

vi.mock("../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1" }),
}));

vi.mock("../context/DialogContext", () => ({
  useDialogActions: () => ({ openNewProject: mockOpenNewProject }),
}));

vi.mock("../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: mockSetBreadcrumbs }),
}));

vi.mock("../api/projects", () => ({
  projectsApi: mockProjectsApi,
}));

vi.mock("../api/resourceMemberships", () => ({
  resourceMembershipsApi: mockResourceMembershipsApi,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (!globalThis.PointerEvent) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).PointerEvent = MouseEvent;
}

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

function makeProject(overrides: Partial<Project>): Project {
  return {
    id: "project-a",
    companyId: "company-1",
    urlKey: "alpha",
    goalId: null,
    goalIds: [],
    goals: [],
    name: "Alpha",
    description: null,
    status: "in_progress",
    leadAgentId: null,
    targetDate: null,
    color: "#ef4444",
    icon: null,
    env: null,
    pauseReason: null,
    pausedAt: null,
    executionWorkspacePolicy: null,
    codebase: {
      workspaceId: null,
      repoUrl: null,
      repoRef: null,
      defaultRef: null,
      repoName: null,
      localFolder: null,
      managedFolder: "/tmp/project-a",
      effectiveLocalFolder: "/tmp/project-a",
      origin: "local_folder",
    },
    workspaces: [],
    primaryWorkspace: null,
    managedByPlugin: null,
    archivedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

async function flushReact() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

describe("Projects", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null;
  let queryClient: QueryClient;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    mockAccess.allowed = true;
    mockProjectsApi.list.mockResolvedValue([
      makeProject({
        id: "project-c",
        urlKey: "charlie",
        name: "Charlie",
        updatedAt: new Date("2026-01-10T00:00:00Z"),
      }),
      makeProject({
        id: "project-b",
        urlKey: "bravo",
        name: "Bravo",
        updatedAt: new Date("2026-01-05T00:00:00Z"),
      }),
      makeProject({
        id: "project-a",
        urlKey: "alpha",
        name: "Alpha",
        description: "First project",
        updatedAt: new Date("2026-01-01T00:00:00Z"),
      }),
    ]);
    mockResourceMembershipsApi.listMine.mockResolvedValue({
      projectMemberships: { "project-b": "left" },
      agentMemberships: {},
      updatedAt: null,
    });
    mockResourceMembershipsApi.updateProject.mockResolvedValue({
      resourceType: "project",
      resourceId: "project-b",
      state: "joined",
      updatedAt: new Date("2026-01-05T00:00:00Z"),
    });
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

  async function renderProjects() {
    const currentRoot = createRoot(container);
    root = currentRoot;

    await act(async () => {
      currentRoot.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <Projects />
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushReact();
    await flushReact();
  }

  async function openSortMenu() {
    const trigger = container.querySelector<HTMLButtonElement>('button[title="Sort"]');
    expect(trigger).not.toBeNull();

    await act(async () => {
      trigger?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      trigger?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushReact();
  }

  async function chooseSortField(label: string) {
    const item = Array.from(document.body.querySelectorAll("button"))
      .find((element) => element.textContent?.includes(label));
    expect(item).toBeTruthy();

    await act(async () => {
      item?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushReact();
  }

  it("groups joined projects above left projects and defaults sorting by name", async () => {
    await renderProjects();

    const content = container.textContent ?? "";
    expect(container.querySelector('button[title="Sort"]')?.textContent).toContain("Sort: Name");
    expect(content.indexOf("My Projects")).toBeLessThan(content.indexOf("Alpha"));
    expect(content.indexOf("Alpha")).toBeLessThan(content.indexOf("Charlie"));
    expect(content.indexOf("Charlie")).toBeLessThan(content.indexOf("Other Projects"));
    expect(content.indexOf("Other Projects")).toBeLessThan(content.indexOf("Bravo"));
    expect(content).toContain("in progress");
  });

  it("searches projects and clears back to the grouped list", async () => {
    await renderProjects();
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search projects"]')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "charlie");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("Charlie");
    expect(container.textContent).not.toContain("Alpha");
    expect(container.textContent).not.toContain("Bravo");
    await act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!.click());
    expect(container.textContent).toContain("Alpha");
    expect(container.textContent).toContain("Bravo");
  });

  it("sorts grouped projects by the selected field", async () => {
    await renderProjects();
    await openSortMenu();
    await chooseSortField("Updated");

    const content = container.textContent ?? "";
    expect(content.indexOf("My Projects")).toBeLessThan(content.indexOf("Charlie"));
    expect(content.indexOf("Charlie")).toBeLessThan(content.indexOf("Alpha"));
    expect(content.indexOf("Alpha")).toBeLessThan(content.indexOf("Other Projects"));
  });

  it("reserves description line height for projects without descriptions", async () => {
    await renderProjects();

    const bravoLink = Array.from(container.querySelectorAll<HTMLAnchorElement>("a")).find((link) =>
      link.textContent?.includes("Bravo"),
    );
    const hiddenDescriptionLine = bravoLink?.querySelector("p[aria-hidden='true']");

    expect(hiddenDescriptionLine).not.toBeNull();
    expect(hiddenDescriptionLine?.className).toContain("min-h-4");
  });
  it.each([["house", "House"], ["tree-palm", "Palm tree"], ["triangle", "Triangle"], ["dog", "Dog face"], ["comet", "Comet"], ["plane", "Plane"], ["sailboat", "Sailboat"], ["hard-hat", "Hard hat"], ["utensils", "Fork and knife"], ["sun", "Sun"], ["moon", "Moon"]])("searches and saves %s with detail-cache consistency and denied-save feedback", async (icon, label) => {
    queryClient.setQueryData(["projects", "detail", "alpha"], makeProject({ id: "project-a", icon: "folder" }));
    mockProjectsApi.update.mockImplementation(async (id, patch) => makeProject({ id, ...patch }));
    await renderProjects();
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Change project icon and color"]')!;
    expect(trigger.className).toContain("bg-transparent");
    await act(async () => trigger.click());
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Search icons..."]') ?? document.querySelector('input[placeholder="Search icons..."]')).not.toBeNull());
    const search = document.querySelector<HTMLInputElement>('input[placeholder="Search icons..."]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, label);
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const option = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    expect(option).not.toBeNull();
    await act(async () => option.click());
    await vi.waitFor(() => expect(mockProjectsApi.update).toHaveBeenCalled());
    const [id] = mockProjectsApi.update.mock.calls[0];
    await vi.waitFor(() => expect(queryClient.getQueryData<Project>(["projects", "detail", id])?.icon).toBe(icon));
    expect(queryClient.getQueryData<Project>(["projects", "detail", "alpha"])?.icon).toBe(icon);
    mockProjectsApi.update.mockRejectedValue(new Error("Permission denied"));
    await act(async () => option.click());
    await vi.waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain("Permission denied"));
  });

  it("uses gradient swatches with the existing icon picker and preserves the shape when changing color", async () => {
    let project = makeProject({ icon: "rocket" });
    mockProjectsApi.list.mockImplementation(async () => [project]);
    mockProjectsApi.update.mockImplementation(async (_id, patch) => {
      project = { ...project, ...patch };
      return project;
    });
    await renderProjects();
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Change project icon and color"]')!;
    const option = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    async function choose(label: string) {
      await vi.waitFor(() => expect(option(label)?.disabled).toBe(false));
      await act(() => option(label).click());
    }

    await act(() => trigger.click());
    expect(option("rocket").getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelectorAll('[aria-label="Gradient colors"] button')).toHaveLength(20);
    expect(document.querySelector('[aria-label="Solid colors"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Project appearance mode"]')).toBeNull();

    await choose("Ocean blue");
    expect(mockProjectsApi.update).toHaveBeenLastCalledWith("project-a", { icon: "image:ocean-blue:rocket" }, "company-1");
    await vi.waitFor(() => expect(trigger.querySelector('image[href="/project-images/ocean-blue.jpg"]')).not.toBeNull());

    await choose("Lavender and honey");
    expect(mockProjectsApi.update).toHaveBeenLastCalledWith("project-a", { icon: "image:lavender-honey:rocket" }, "company-1");
    await vi.waitFor(() => expect(option("Lavender and honey").getAttribute("aria-pressed")).toBe("true"));

    await choose("Full square");
    expect(mockProjectsApi.update).toHaveBeenLastCalledWith("project-a", { icon: "image:lavender-honey" }, "company-1");
    await vi.waitFor(() => expect(trigger.querySelector('img[src="/project-images/lavender-honey.jpg"]')).not.toBeNull());

    await act(() => trigger.click());
    await act(() => trigger.click());
    expect(option("Full square").getAttribute("aria-pressed")).toBe("true");
    expect(option("Lavender and honey").getAttribute("aria-pressed")).toBe("true");

    await choose("Reset to neutral gray");
    expect(mockProjectsApi.update).toHaveBeenLastCalledWith("project-a", { color: null, icon: "square" }, "company-1");
    await vi.waitFor(() => expect(trigger.querySelector("span.bg-current")).not.toBeNull());
    expect(option("Full square").getAttribute("aria-pressed")).toBe("true");

    await choose("rocket");
    expect(mockProjectsApi.update).toHaveBeenLastCalledWith("project-a", { icon: "rocket" }, "company-1");
  });

  it("keeps viewer icons plain without exposing edit controls", async () => {
    mockAccess.allowed = false;
    await renderProjects();
    expect(container.querySelector('[aria-label="Change project icon and color"]')).toBeNull();
    expect(mockProjectsApi.update).not.toHaveBeenCalled();
  });

});
