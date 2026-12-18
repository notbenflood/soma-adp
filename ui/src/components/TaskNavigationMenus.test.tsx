// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { Project, SidebarIssue } from "@soma-adp/shared";
import { expect, it, vi } from "vitest";
import { issuesApi } from "@/api/issues";
import { NativeTaskNavigationMenu } from "./TaskNavigationMenus";
import { TaskThreadActions } from "./task-detail/TaskThreadActions";

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company" }) }));
vi.mock("@/context/SidebarContext", () => ({
  useSidebar: () => ({ isMobile: false, setSidebarOpen: vi.fn() }),
}));
vi.mock("@/api/companies-query", () => ({
  useAccountIdentity: () => ({ userId: "user", settled: true }),
}));
vi.mock("@/api/issues", async original => {
  const actual = await original<typeof import("@/api/issues")>();
  return {
    ...actual,
    issuesApi: {
      ...actual.issuesApi,
      get: vi.fn(async () => parent),
      listSidebar: vi.fn(async () => [task, parent, otherParent]),
      update: vi.fn(async () => ({})),
      archiveFromInbox: vi.fn(async () => ({})),
    },
  };
});

const task = { id: "task", companyId: "company", projectId: "project", title: "Task", status: "up_next" } as SidebarIssue;
const parent = { ...task, id: "parent", title: "Parent", updatedAt: new Date() };
const otherParent = { ...parent, id: "other", identifier: "PAP-19", projectId: "another", title: "Cross-project task" };
const project = { id: "another", name: "Another project", companyId: "company" } as Project;

function keyDown(element: Element, key: string) {
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

it.each([
  ["Status", "Blocked", { status: "blocked" }],
  ["Move to project", "Another project", { projectId: "another" }],
  ["Move under task", "Parent", { parentId: "parent" }],
])("opens %s outside the scrolling task menu and applies the selection", async (label, option, update) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <NativeTaskNavigationMenu task={task} tasks={[task, parent, otherParent]} projects={[project]} canManage scope="subtree" />
        </MemoryRouter>
      </QueryClientProvider>,
    ));
    await act(async () => keyDown(host.querySelector('button[aria-label="Actions for task"]')!, "ArrowDown"));
    const menu = document.querySelector('[data-slot="dropdown-menu-content"]')!;
    expect([...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual([
      "Rename", "Archive", "Fork", "Copy ID", "Copy deeplink", "Copy Markdown", "Mark unread",
      "Status", "Move to project", "Move under task",
    ]);
    const trigger = [...menu.querySelectorAll('[data-slot="dropdown-menu-sub-trigger"]')]
      .find(item => item.textContent === label)!;
    await act(async () => keyDown(trigger, "ArrowRight"));
    const flyout = document.querySelector('[data-slot="dropdown-menu-sub-content"]')!;
    expect(flyout).toBeTruthy();
    expect(menu.contains(flyout)).toBe(false);
    if (label === "Move under task") {
      const search = flyout.querySelector<HTMLInputElement>('input[aria-label="Search parent tasks"]')!;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setValue.call(search, "PAP-19");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(flyout.textContent).toContain("No matching tasks");
      expect(flyout.textContent).not.toContain("Cross-project task");
      await act(async () => {
        setValue.call(search, "");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    const action = [...flyout.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find(item => item.textContent === option)!;
    await act(async () => action.click());
    expect(issuesApi.update).toHaveBeenLastCalledWith("task", update);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

it("archives a sidebar task with the quick action", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <div role="tree" tabIndex={-1}>
            <NativeTaskNavigationMenu task={task} tasks={[task]} projects={[]} canManage scope="leaf" quickArchive />
          </div>
        </MemoryRouter>
      </QueryClientProvider>,
    ));
    const quickArchive = host.querySelector<HTMLButtonElement>('[aria-label="Archive task"]')!;
    expect(quickArchive.tabIndex).toBe(-1);
    await act(async () => quickArchive.click());
    expect(document.activeElement).toBe(host.querySelector('[role="tree"]'));
    expect(issuesApi.archiveFromInbox).toHaveBeenCalledWith("task");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

it("puts the same actions in the thread header and fetches parent options when opened", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TaskThreadActions task={{ ...task, archivedAt: new Date() }} projects={[project]} canManage />
        </MemoryRouter>
      </QueryClientProvider>,
    ));
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Actions for task"]')!;
    expect(trigger.tabIndex).toBe(0);
    expect(issuesApi.listSidebar).not.toHaveBeenCalled();
    await act(async () => keyDown(trigger, "ArrowDown"));
    const menu = document.querySelector('[data-slot="dropdown-menu-content"]')!;
    expect([...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual([
      "Rename", "Restore to inbox", "Fork", "Copy ID", "Copy deeplink", "Copy Markdown", "Mark unread",
      "Status", "Move to project", "Move under task",
    ]);
    expect(issuesApi.listSidebar).toHaveBeenCalledOnce();
    const moveUnder = [...menu.querySelectorAll('[data-slot="dropdown-menu-sub-trigger"]')]
      .find(item => item.textContent === "Move under task")!;
    await act(async () => keyDown(moveUnder, "ArrowRight"));
    expect(document.querySelector('[data-slot="dropdown-menu-sub-content"]')?.textContent).toContain("Parent");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});
