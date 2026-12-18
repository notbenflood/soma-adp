// @vitest-environment jsdom
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaskNavigationModel } from "@soma-adp/plugin-sdk/ui";
import { ProjectTaskNavigation } from "../../../packages/plugins/plugin-superclip/src/ui/project-task-navigation";
const state = vi.hoisted(() => ({
  model: null as unknown as TaskNavigationModel,
  navigate: vi.fn(),
  onActiveProjectChange: undefined as ((id: string | null) => void) | undefined,
}));
vi.mock("../../../packages/plugins/plugin-superclip/src/ui/project-drag", () => ({
  ProjectDragArea: ({ children, onActiveProjectChange }: { children: ReactNode; onActiveProjectChange(id: string | null): void }) => {
    state.onActiveProjectChange = onActiveProjectChange;
    return children;
  },
  SortableProjectBlock: ({ row }: { row: ReactNode }) => row,
}));
vi.mock("@soma-adp/plugin-sdk/ui", () => ({
  useTaskNavigation: () => state.model,
  useHostLocation: () => ({ pathname: "/PAP/issues/task-1" }),
  useHostNavigation: () => ({ linkProps: (path: string) => ({ href: `/PAP${path}`, onClick: (event: MouseEvent) => { event.preventDefault(); state.navigate(path); } }), navigate: state.navigate, resolveHref: (path: string) => `/PAP${path}` }),
}));
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  localStorage.clear();
  state.navigate.mockClear();
  state.onActiveProjectChange = undefined;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  state.model = {
    companyId: "company", userId: "viewer", tasks: [], projects: [], projectPins: [], assignees: {}, workItems: [{ label: "Tasks", href: "/issues" }, { label: "Audit", href: "/work/audit" }],
    extensions: null, loading: false, complete: true, stale: false, error: null, rail: false, canManage: true,
    refresh: vi.fn(), createProject: vi.fn(), createTask: vi.fn(),
    navigation: <a href="/PAP/work/audit">Audit</a>,
    sectionHeader: options => <div><span>{options.label}</span><span className="project-navigation-controls"><button aria-label="New project" onClick={options.create}>Add</button>{options.options}{options.count}</span>{options.collapsible !== false ? <button onClick={() => options.onOpenChange(!options.open)}>{options.open ? "Collapse" : "Expand"}</button> : null}</div>,
    icon: (name, className) => <svg data-native-icon={name} className={className} />,
    projectCreate: project => <button onClick={event => {event.stopPropagation();state.model.createTask(project.id);}}>New task in {project.name}</button>,
    projectIcon: project => <span data-project-icon={project.icon ?? "folder"} />,
    taskMenu: task => <button aria-haspopup="menu">Actions {task.id}</button>, projectMenu: project => <button>Actions {project.name}</button>,
  };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const task = (id: string, parentId: string | null = null) => ({ id, identifier: id, companyId: "company", projectId: "project", parentId, title: id, status: "in_progress", priority: "medium", assigneeAgentId: null, assigneeUserId: null, updatedAt: new Date(0), hiddenAt: null } as const);
async function render() { await act(async () => root.render(<ProjectTaskNavigation />)); }
it("replaces recents/org with project navigation and uses the native project launcher", async () => {
  await render();
  expect(host.textContent).not.toMatch(/Recent Tasks|Organization/);
  expect(host.querySelector('a[href="/PAP/work/audit"]')?.textContent).toBe("Audit");
  await act(async () => (host.querySelector('[aria-label="New project"]') as HTMLButtonElement).click());
  expect(state.model.createProject).toHaveBeenCalledOnce();
});
it("omits project and section counts while loading and after loading", async () => {
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = [{ ...task("complete"), status: "complete" }, task("active")];
  state.model.complete = false;
  await render();
  expect(host.textContent).toContain("Loading task tree");
  expect(host.querySelector(".pct-progress")).toBeNull();
  state.model.complete = true;
  await render();
  expect(host.textContent).not.toContain("1/2");
  expect(host.querySelector(".pct-progress")).toBeNull();
});
it("updates project visibility after archival without showing a stale-indicators banner", async () => {
  const project = { id: "project", name: "Archive me", companyId: "company" } as TaskNavigationModel["projects"][number];
  state.model.projects = [project, { ...project, id: "other", name: "Keep me" }];
  await render();
  expect(host.querySelector('a[href="/PAP/projects/project"]')).not.toBeNull();

  state.model.stale = true;
  await render();
  expect(host.querySelector('[role="status"]')).toBeNull();

  state.model.projects = [{ ...project, archivedAt: new Date() }, state.model.projects[1]];
  await render();
  expect(host.querySelector('a[href="/PAP/projects/project"]')).toBeNull();
  expect(host.querySelector('a[href="/PAP/projects/other"]')).not.toBeNull();
  expect(host.querySelector('[role="status"]')).toBeNull();

  state.model.error = "Task updates unavailable";
  await render();
  const alert = host.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Task updates unavailable");
  await act(async () => alert?.querySelector("button")?.click());
  expect(state.model.refresh).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="status"]')).toBeNull();
});
it.each([
  ["inbox", "Inbox"], ["in_progress", "In Progress"],
  ["blocked", "Blocked"], ["ready_for_review", "Ready for Review"], ["complete", "Complete"],
  ["cancelled", "Cancelled"], ["failed", "Failed"],
] as const)("shows %s tasks as %s and leaves archives out of the active sidebar", async (status, label) => {
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = [{ ...task(status), status }, { ...task("archived"), archivedAt: new Date() }];
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company", JSON.stringify({ expanded: ["project:project"] }));
  await render();
  const link = host.querySelector(`a[href="/PAP/issues/${status}"]`);
  expect(link?.getAttribute("title")).toContain(`\n${label} ·`);
  expect(link?.querySelector("[data-task-status]")?.getAttribute("data-task-status")).toBe(status);
  expect(host.querySelector('a[href="/PAP/issues/archived"]')).toBeNull();
});
it("bounds mounted task rows for 10,000 visible tasks", async () => {
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = Array.from({ length: 10_000 }, (_, index) => task(`task-${index}`));
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company", JSON.stringify({ expanded: ["project:project"], pins: [], hidden: [], sort: "name", open: true, archived: false }));
  await render();
  expect(host.querySelectorAll('[role="treeitem"]').length).toBeLessThan(40);
});

it("does not reopen the selected top-level task's project on unrelated live refresh", async () => {
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = [task("task-1")];
  await render();
  const project = host.querySelector('[role="treeitem"]') as HTMLElement;
  expect(project.getAttribute("aria-expanded")).toBe("true");
  await act(async () => project.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  state.model.tasks = state.model.tasks.map(row => ({ ...row }));
  await render();
  expect(project.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelectorAll('[role="treeitem"]')).toHaveLength(1);
});

it("ignores the old hidden-task view preference", async () => {
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = [{ ...task("hidden"), hiddenAt: new Date() }, task("visible")];
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company", JSON.stringify({
    expanded: ["project:project"], hiddenTasks: true,
  }));
  await render();
  expect(host.querySelector('a[href="/PAP/issues/visible"]')).not.toBeNull();
  expect(host.querySelector('a[href="/PAP/issues/hidden"]')).toBeNull();
});
it("never shows child tasks, including pinned, cross-project, or currently selected children", async () => {
  let expandAll = () => {};
  state.model.navigationMenu = ({ items }) => {
    const action = items.find(item => item.id === "expand");
    if (action?.kind === "action") expandAll = action.onSelect;
    return null;
  };
  state.model.projects = [{ id: "project", name: "Parent project", companyId: "company" }, { id: "other", name: "Child project", companyId: "company" }] as never;
  state.model.tasks = [
    task("ancestor"),
    task("task-1", "ancestor"),
    { ...task("cross-project-child", "ancestor"), projectId: "other" },
    task("child-with-unavailable-parent", "unavailable"),
    task("grandchild", "task-1"),
  ];
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company", JSON.stringify({
    expanded: ["project:project", "ancestor", "task-1"],
    pins: ["task-1", "cross-project-child"],
  }));
  await render();
  await act(async () => expandAll());
  const taskRows = [...host.querySelectorAll('[aria-level="2"]')];
  expect(taskRows).toHaveLength(1);
  expect(taskRows[0].querySelector('a[href="/PAP/issues/ancestor"]')).not.toBeNull();
  expect(taskRows[0].hasAttribute("aria-expanded")).toBe(false);
  expect(host.querySelector('[aria-label="Pinned tasks"]')).toBeNull();
  for (const { id } of state.model.tasks.slice(1)) {
    expect(host.querySelector(`a[href="/PAP/issues/${id}"]`)).toBeNull();
  }

  state.model.tasks = state.model.tasks.map(row => row.id === "ancestor" ? { ...row, parentId: "new-parent" } : row);
  await render();
  expect(host.querySelector('[aria-level="2"]')).toBeNull();
});

it("uses scoped native-style controls and SVG icons without overriding host buttons", async () => {
  await render();
  expect(host.querySelector('input[aria-label="Search project tasks"]')).toBeNull();

  expect(host.querySelector("style")?.textContent).not.toContain(".pct-nav button{");
  expect(host.textContent).not.toMatch(/⚙|▤|⌕|▱/);
  expect(host.querySelector('[aria-label="Sort tasks"]')).toBeNull();
});

it("places the accordion chevron after the project name in the row link", async () => {
  state.model.projects = [{id: "project", name: "Configured project", icon: "rocket", companyId: "company"} as never];
  await render();
  const row = host.querySelector('[role="treeitem"]')!;
  expect(row.querySelector('[data-project-icon="rocket"]')).not.toBeNull();
  const label = row.querySelector(".pct-project-label")!;
  const chevron = label.nextElementSibling!;
  expect(chevron.querySelector('[data-native-icon="chevron"]')).not.toBeNull();
  expect(chevron.getAttribute("aria-hidden")).toBe("true");
  expect(row.querySelector('button[aria-label="Expand Configured project"]')).toBeNull();
  expect(host.textContent).toContain("Projects");
  expect(host.textContent).not.toContain("Projects and tasks");
});

it("ignores old collapsed section preferences and keeps Projects static", async () => {
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company",JSON.stringify({expanded:[],pins:[],hidden:[],sort:"recent",open:false}));
  await render();
  expect(host.querySelector('[role="tree"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="New project"]')).not.toBeNull();
  expect([...host.querySelectorAll("button")].some(button => button.textContent === "Expand" || button.textContent === "Collapse")).toBe(false);
});

it("toggles an entire project row/title/icon once and leaves nested action buttons alone", async () => {
 state.model.projects=[{id:"project",name:"Click project",icon:"rocket",companyId:"company"} as never];
 state.model.tasks=[task("active")];await render();
 const row=host.querySelector('[role="treeitem"]') as HTMLElement;
 await act(async () => (row.querySelector("a") as HTMLElement).click());expect(row.getAttribute("aria-expanded")).toBe("true");
 await act(async () => (row.querySelector('[data-project-icon]') as HTMLElement).click());expect(row.getAttribute("aria-expanded")).toBe("false");
 expect(state.navigate).not.toHaveBeenCalled();
 await act(async () => (row.querySelector("button") as HTMLElement).click());expect(row.getAttribute("aria-expanded")).toBe("false");
 await act(async () => row.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})));expect(row.getAttribute("aria-expanded")).toBe("true");
 expect(row.lastElementChild?.className).toBe("project-navigation-controls");
 expect(row.lastElementChild?.children[1].className).toBe("inline-flex items-center justify-center");
 expect(row.lastElementChild?.children).toHaveLength(2);
});

it("keeps the supplied project order when names change or old pin preferences exist", async () => {
  state.model.projects = [
    { id: "b", name: "B", companyId: "company" },
    { id: "a", name: "A", companyId: "company" },
  ] as never;
  state.model.tasks = [{ ...task("legacy-pin"), projectId: "b" }];
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company", JSON.stringify({
    expanded: ["project:b"], pins: ["a", "legacy-pin"],
  }));
  await render();
  const projectNames = () => [...host.querySelectorAll('[role="treeitem"][aria-level="1"] .pct-project-label')]
    .map(row => row.textContent);
  expect(projectNames()).toEqual(["B", "A"]);
  expect(host.querySelector('[aria-label="Pinned tasks"], [data-native-icon="star"]')).toBeNull();

  state.model.projects = state.model.projects.map(project => project.id === "b" ? { ...project, name: "Z" } : project);
  await render();
  expect(projectNames()).toEqual(["Z", "A"]);
});

it("launches the native project-targeted composer without expanding or dragging the row",async()=>{
 state.model.projects=[{id:"project",name:"Project",companyId:"company"} as never];await render();
 const row=host.querySelector('[role="treeitem"]')!;await act(async()=>[...row.querySelectorAll("button")].find(button=>button.textContent==="New task in Project")!.click());
 expect(state.model.createTask).toHaveBeenCalledWith("project");expect(row.getAttribute("aria-expanded")).toBe("false");
 expect(host.querySelectorAll(".project-navigation-controls").length).toBeGreaterThanOrEqual(2);
});

it("never renders the projectless sidebar bucket",async()=>{
 state.model.tasks=[{...task("projectless"),projectId:null}];await render();expect(host.querySelectorAll('[role="treeitem"]')).toHaveLength(0);expect(host.querySelector('a[href="/PAP/issues/projectless"]')).toBeNull();
});

it("composes view menu choices in the plugin and persists selection without mutations", async () => {
  let entries: import("@soma-adp/plugin-sdk/ui").NavigationMenuItem[] = [];
  state.model.navigationMenu = options => { entries = options.items; return <button>{options.label}</button>; };
  await render();
  expect(entries.map(item => item.id)).toEqual(["sort", "expand", "collapse", "visibility", "archived"]);
  const sort = entries[0];
  if (sort.kind !== "submenu") throw new Error("Missing sort submenu");
  expect(sort.items[0]).toMatchObject({ label: "✓ Recent" });
  const name = sort.items[1];
  if (name.kind !== "action") throw new Error("Missing name action");
  await act(async () => name.onSelect());
  const updated = entries[0];
  expect(updated.kind === "submenu" && updated.items[1]).toMatchObject({ label: "✓ Name" });
  expect(state.model.createTask).not.toHaveBeenCalled();
  expect(state.model.createProject).not.toHaveBeenCalled();
});

it("attaches drag sorting to visible project rows, excluding task rows", async () => {
  state.model.projects = [
    { id: "project", name: "Project", companyId: "company" } as never,
    { id: "other", name: "Other", companyId: "company" } as never,
    { id: "archived", name: "Archived", companyId: "company", archivedAt: new Date() } as never,
  ];
  state.model.tasks = [task("task-1")];
  state.model.projectDragArea = vi.fn(children => children);
  state.model.projectRow = vi.fn((_project, row) => row);

  await render();

  expect(state.model.projectDragArea).toHaveBeenLastCalledWith(expect.anything(), ["project", "other"]);
  expect(state.model.projectRow).toHaveBeenCalledWith(state.model.projects[0], expect.anything());
  expect(state.model.projectRow).toHaveBeenCalledWith(state.model.projects[1], expect.anything());
  expect(state.model.projectRow).not.toHaveBeenCalledWith(state.model.projects[2], expect.anything());
  expect(host.querySelector('a[href="/PAP/issues/task-1"]')).not.toBeNull();
  expect(host.querySelector('a[href="/PAP/projects/project"]')?.getAttribute("draggable")).toBe("false");
});


it("uses the plugin drag block when the host provides project ordering", async () => {
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = Array.from({ length: 60 }, (_, index) => task(index === 0 ? "task-1" : `thread-${index}`));
  state.model.moveProject = vi.fn();
  state.model.projectRow = vi.fn((_project, row) => row);
  state.model.projectDragArea = vi.fn(children => children);
  const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 0, 47));
  try {
    await render();
  } finally {
    measure.mockRestore();
  }

  const project = host.querySelector('a[href="/PAP/projects/project"]')!;
  const thread = host.querySelector('a[href="/PAP/issues/task-1"]')!;
  const block = project.closest('[role="presentation"]') as HTMLElement;
  expect(block.contains(thread)).toBe(true);
  expect(block.style.height).toBe(`${61 * 47}px`);
  expect((thread.closest('[role="treeitem"]') as HTMLElement).style.top).toBe("47px");
  expect(project.querySelector(".pct-row-icon [data-project-icon]")).not.toBeNull();
  expect(thread.querySelector(".pct-row-icon [data-task-status]")).not.toBeNull();
  expect(state.model.projectRow).not.toHaveBeenCalled();
  expect(state.model.projectDragArea).not.toHaveBeenCalled();

  expect(host.querySelectorAll('[aria-level="2"]').length).toBeLessThan(60);
  await act(async () => state.onActiveProjectChange?.("project"));
  expect(block.querySelectorAll('[aria-level="2"]')).toHaveLength(60);
  await act(async () => state.onActiveProjectChange?.(null));
  expect(block.querySelectorAll('[aria-level="2"]').length).toBeLessThan(60);
});

it("shows last activity instead of assignee initials beside a thread", async () => {
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = [{ ...task("active"), assigneeAgentId: "agent", lastActivityAt: new Date(Date.now() - 120_000) }];
  state.model.assignees = { agent: "Test Worker" };
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company", JSON.stringify({ expanded: ["project:project"] }));
  await render();
  const row = host.querySelector('[aria-level="2"]')!;
  expect(row.querySelector("time")?.textContent).toBe("2m");
  expect(row.textContent).not.toContain("Test Worker");
  expect(row.querySelector(".pct-task-actions button")).not.toBeNull();
});


it("archives a focused tree row with the keyboard shortcut", async () => {
  const archive = vi.fn();
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = [task("active")];
  state.model.taskMenu = () => <button className="pct-quick-archive" tabIndex={-1} onClick={archive}>Archive</button>;
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company", JSON.stringify({ expanded: ["project:project"] }));
  await render();
  const row = host.querySelector<HTMLElement>('[aria-level="2"]')!;
  expect(row.querySelector("button")?.tabIndex).toBe(-1);
  await act(async () => row.focus());
  await act(async () => row.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true })));
  expect(archive).toHaveBeenCalledOnce();
  const tree = host.querySelector<HTMLElement>('[role="tree"]')!;
  tree.focus();
  await act(async () => tree.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })));
  await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(document.activeElement).toBe(row);
});


it("keeps tree focus while archive is pending and moves it to a surviving row", async () => {
  function PendingAction() {
    const [pending, setPending] = useState(false);
    return <button className="pct-quick-archive" tabIndex={-1} disabled={pending} onClick={event => { setPending(true); event.currentTarget.closest<HTMLElement>('[role="tree"]')?.focus(); }}>Archive</button>;
  }
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  state.model.tasks = [task("active")];
  state.model.taskMenu = () => <PendingAction />;
  localStorage.setItem("paperclip.projectTaskTree:v1:viewer:company", JSON.stringify({ expanded: ["project:project"] }));
  await render();
  const row = host.querySelector<HTMLElement>('[aria-level="2"]')!;
  await act(async () => row.focus());
  await act(async () => row.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true })));
  const tree = host.querySelector<HTMLElement>('[role="tree"]')!;
  await act(async () => tree.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })));
  expect(document.activeElement).toBe(tree);
  state.model.tasks = [];
  await render();
  await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(document.activeElement).toBe(host.querySelector('[aria-level="1"]'));
});

it("omits assigned and unassigned Up Next tasks and follows status changes on the active route", async () => {
  state.model.projects = [{ id: "project", name: "Project", companyId: "company" } as never];
  const active = task("task-1");
  state.model.tasks = [
    { ...active, status: "up_next", assigneeAgentId: "agent" },
    { ...task("unassigned"), status: "up_next" },
    { ...task("blocked"), status: "blocked" },
    { ...task("review"), status: "ready_for_review" },
    task("child", active.id),
  ];
  await render();
  const link = (id: string) => host.querySelector(`a[href="/PAP/issues/${id}"]`);
  expect(host.querySelector('[role="treeitem"]')?.getAttribute("aria-expanded")).toBe("false");

  await act(async () => host.querySelector('[role="treeitem"]')?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  ));
  for (const id of ["task-1", "unassigned", "child"]) expect(link(id)).toBeNull();
  expect(link("blocked")).not.toBeNull();
  expect(link("review")).not.toBeNull();

  state.model.tasks = [active, ...state.model.tasks.slice(1)];
  await render();
  expect(link(active.id)).not.toBeNull();
  state.model.tasks = [{ ...active, status: "up_next" }, ...state.model.tasks.slice(1)];
  await render();
  expect(link(active.id)).toBeNull();
  expect(link("child")).toBeNull();
});
