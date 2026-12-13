import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useHostLocation, useHostNavigation, useTaskNavigation, type NavigationMenuItem } from "@paperclipai/plugin-sdk/ui";
import { sortProjectTasks, taskSignals, taskDot, type Task } from "./tree.js";

import { ProjectDragArea, SortableProjectBlock } from "./project-drag.js";

type Preferences = { expanded: string[]; sort: string; archived: boolean };
const defaults = (): Preferences => ({ expanded: [], sort: "recent", archived: false });

function read(key: string): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved || !Array.isArray(saved.expanded)) return defaults();
    return {
      expanded: saved.expanded.filter((id: unknown) => typeof id === "string" && id.startsWith("project:")),
      sort: saved.sort ?? "recent",
      archived: !!saved.archived,
    };
  } catch {
    return defaults();
  }
}
const style = `
.pct-nav{--pct-row-height:2.5714em;--pct-row-gap:.2143em;display:flex;flex-direction:column;gap:var(--spacing);min-height:0;flex:1;font-family:var(--font-sans);color:var(--sidebar-foreground);font-size:var(--text-compact);line-height:var(--text-compact--line-height,1.5)}
.pct-row-metrics{position:absolute;inset-block-start:0;inset-inline-start:0;width:0;height:calc(var(--pct-row-height) + var(--pct-row-gap));visibility:hidden;pointer-events:none}
.pct-row-icon{display:inline-grid;place-items:center;position:relative;width:calc(var(--spacing)*4);height:calc(var(--spacing)*4);flex-shrink:0}
.pct-project-icon-normal,.pct-project-icon-expand{transition:opacity var(--motion-duration-fast)}
.pct-project-icon-expand{position:absolute;inset-inline-start:0;inset-block:0;display:inline-flex;align-items:center;flex-shrink:0;color:var(--muted-foreground);opacity:0}
.pct-project-icon-expand svg{stroke-width:1.25}
.pct-row:is(:hover,:focus-within) .pct-project-icon-normal{opacity:0}
.pct-row:is(:hover,:focus-within) .pct-project-icon-expand{opacity:1}
@media(hover:none){.pct-project-icon-normal{opacity:0}.pct-project-icon-expand{opacity:1}}
.pct-expanded{transform:rotate(90deg)}
.pct-icon{width:calc(var(--spacing)*4);height:calc(var(--spacing)*4);flex-shrink:0;vertical-align:middle}
.pct-links{display:flex;flex-direction:column;gap:calc(var(--spacing)*.5);padding:0 calc(var(--spacing)*2)}
.pct-projects{display:flex;flex-direction:column;min-height:0;flex:1}.pct-tree{overflow:auto;min-height:0;flex:1;position:relative;padding-inline:calc(var(--spacing)*2)}
.pct-nav [data-slot="task-navigation-links"]{gap:0}
.pct-nav [data-slot="task-navigation-links"] a,.pct-nav [data-slot="task-navigation-links"]>button{min-height:var(--sz-36px)}
.pct-row{display:flex;align-items:center;gap:var(--spacing);height:var(--pct-row-height);padding-inline:calc(var(--spacing)*2) var(--spacing);border-radius:var(--radius-lg)}
.pct-row[aria-selected=true]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.pct-row>a{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-decoration:none;color:inherit}.pct-title{position:relative;display:flex;align-items:center;gap:calc(var(--spacing)*2);min-width:0}.pct-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pct-project-label{font-weight:var(--font-weight-medium)}
.pct-badge{font-size:var(--text-micro);flex-shrink:0;color:var(--muted-foreground);white-space:nowrap}.pct-attention{color:var(--destructive)}.pct-status-dot{display:inline-block;flex-shrink:0;width:calc(var(--spacing)*2);aspect-ratio:1;border-radius:50%}.pct-signals{display:inline-flex;align-items:center;gap:var(--spacing);flex-shrink:0}.pct-signals .pct-icon{width:calc(var(--spacing)*3);height:calc(var(--spacing)*3)}.pct-unread{color:var(--primary)}.pct-unread .pct-icon{stroke-width:8}
.pct-message{padding:var(--spacing) calc(var(--spacing)*3);font-size:var(--text-micro);color:var(--muted-foreground)}
.pct-task-trailing{display:contents}
.pct-task-actions{display:inline-flex;flex-shrink:0;align-items:center}
@media (hover:hover) and (pointer:fine) {
  .pct-task-trailing{display:grid;flex-shrink:0;place-items:center end}
  .pct-task-trailing > *{grid-area:1 / 1}
  .pct-task-actions{visibility:hidden}
  .pct-row:is(:hover,:focus-within,:has(.pct-task-actions [data-state="open"])) .pct-task-actions{visibility:visible}
  .pct-row:is(:hover,:focus-within,:has(.pct-task-actions [data-state="open"])) .pct-task-trailing:has(.pct-task-actions:not(:empty)) .pct-task-time{visibility:hidden}
}
.pct-row:focus-visible{outline:2px solid var(--ring);outline-offset:-2px}.pct-rail .pct-projects{display:none}
@media (prefers-reduced-motion: reduce) {
  .pct-sortable-project{transition:none!important}
}
@media (width < 768px), (pointer: coarse) {
  .pct-nav { --pct-row-height: max(var(--sz-44px), 3.1429em); }
}
@media (width < 768px) {
  [data-mobile-sidebar] .pct-nav [data-slot="task-navigation-links"] :is(a, button) {
    min-height: 2.75rem;
  }

  [data-mobile-sidebar] .pct-row :is(.pct-project-icon-normal, .pct-project-icon-expand) {
    opacity: 1;
  }

  [data-mobile-sidebar] .pct-project-icon-expand {
    position: static;
  }

  [data-mobile-sidebar] [role="treeitem"][aria-selected="true"] {
    background-color: var(--mobile-sidebar-selected, var(--sidebar-accent));
  }
}
`;
function activityAge(value: Date | string): string {
  const elapsed = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(elapsed)) return "";
  if (elapsed < 60) return "now";
  if (elapsed < 3600) return `${Math.floor(elapsed / 60)}m`;
  if (elapsed < 86400) return `${Math.floor(elapsed / 3600)}h`;
  if (elapsed < 604800) return `${Math.floor(elapsed / 86400)}d`;
  if (elapsed < 2592000) return `${Math.floor(elapsed / 604800)}w`;
  return `${Math.floor(elapsed / 2592000)}mo`;
}
function sidebarStatusLabel(task: Task) {
  return task.status === "done" ? "Ready for Review" : task.status.replaceAll("_", " ");
}
function Signals({ task, renderGlyph }: { task: Task; renderGlyph?: ReturnType<typeof useTaskNavigation>["taskStatusGlyph"] }) {
  const signals = taskSignals(task);
  const detail = [`Task: ${sidebarStatusLabel(task)}`, signals.execution ? `Execution: ${signals.execution}` : null, signals.attention.length ? `Waiting for ${signals.attention.join(", ")}` : null, signals.failed ? "Execution failed" : null].filter(Boolean).join(" · ");
  const displayTask = task.status === "done" ? { ...task, status: "in_review" as const } : task;
  if (renderGlyph) return renderGlyph(displayTask, detail);
  const dot = taskDot(displayTask);
  return <span className="pct-status-dot" data-task-status={dot.state} role="img" aria-label={detail} title={detail} style={{ backgroundColor: dot.color }} />;
}

export function ProjectTaskNavigation() {
  const model = useTaskNavigation();
  const navigation = useHostNavigation();
  const location = useHostLocation();
  const key = `paperclip.projectTaskTree:v1:${model.userId ?? "board"}:${model.companyId ?? "none"}`;
  return <Navigation key={key} model={model} navigation={navigation} pathname={location.pathname} storageKey={key} />;
}
function Navigation({ model, navigation, pathname, storageKey }: { model: ReturnType<typeof useTaskNavigation>; navigation: ReturnType<typeof useHostNavigation>; pathname: string; storageKey: string }) {
  const icon = model.icon ?? (() => null);
  const [preferences, setPreferences] = useState(() => read(storageKey));
  const [scrollTop, setScrollTop] = useState(0);
  const [draggedProjectId, setDraggedProjectId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const rowMetrics = useRef<HTMLSpanElement>(null);
  const lastFocusedIndex = useRef(0);
  const keyboardArchiveId = useRef<string | null>(null);
  const [height, setHeight] = useState(480);
  const [rowStride, setRowStride] = useState(37);
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch {} }, [preferences, storageKey]);
  useLayoutEffect(() => {
    const element = viewport.current;
    const metrics = rowMetrics.current;
    if (!element || !metrics) return;
    const measure = () => {
      setHeight(element.clientHeight);
      const stride = metrics.getBoundingClientRect().height;
      if (stride > 0) setRowStride(stride);
    };
    // Keep virtualization and keyboard scrolling aligned with the rendered rows.
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(metrics);
    return () => observer.disconnect();
  }, []);
  const expanded = useMemo(() => new Set(preferences.expanded), [preferences.expanded]);
  const toggleProject = (id: string) => setPreferences(previous => ({
    ...previous,
    expanded: previous.expanded.includes(id)
      ? previous.expanded.filter(value => value !== id)
      : [...previous.expanded, id],
  }));
  const visibleTasks = useMemo(() => model.tasks.filter(task => task.parentId == null && !task.hiddenAt && !task.archivedAt), [model.tasks]);
  const projectRef = pathname.split("/projects/")[1]?.split("/")[0];
  const selectedProject = projectRef ? model.projects.find(project => project.id === projectRef || project.urlKey === projectRef) : undefined;
  const taskRef = pathname.split("/issues/")[1]?.split("/")[0];
  const selected = taskRef ? visibleTasks.find(task => task.identifier === taskRef || task.id === taskRef) : undefined;
  const selectedGroupKey = selected?.projectId
    ? `project:${model.projects.some(project => project.id === selected.projectId) ? selected.projectId : "unavailable"}`
    : null;
  useEffect(() => {
    if (!selectedGroupKey) return;
    setPreferences(previous => previous.expanded.includes(selectedGroupKey)
      ? previous
      : { ...previous, expanded: [...previous.expanded, selectedGroupKey] });
  }, [selected?.id, selectedGroupKey]);
  type Row = { kind: "project"; id: string; name: string; project: typeof model.projects[number] | null }
    | { kind: "task"; id: string; task: Task; groupId: string };
  const knownProjects = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (model.loading) return;
    const current = new Set(model.projects.map(project => project.id));
    if (knownProjects.current) {
      const added = model.projects.filter(project => !knownProjects.current!.has(project.id));
      if (added.length) setPreferences(previous => ({ ...previous, expanded: [...new Set([...previous.expanded, ...added.map(project => `project:${project.id}`)])] }));
    }
    knownProjects.current = current;
  }, [model.projects, model.loading]);
  const rows = useMemo(() => {
    const result: Row[] = [];
    const buckets = new Map<string, Task[]>();
    const projectIds = new Set(model.projects.map(project => project.id));
    for (const task of visibleTasks) { const group = !task.projectId ? "none" : projectIds.has(task.projectId) ? task.projectId : "unavailable"; const bucket = buckets.get(group) ?? []; bucket.push(task); buckets.set(group, bucket); }
    const projects = model.projects.filter(project => preferences.archived || !project.archivedAt);
    const sections = [...projects.map(project => ({ id: project.id, name: `${project.name}${project.archivedAt ? " (archived)" : ""}`, project })), ...(buckets.has("unavailable") ? [{ id: "unavailable", name: "Other accessible tasks", project: null }] : [])];
    for (const section of sections) {
      const tasks = buckets.get(section.id) ?? [];
      result.push({ kind: "project", ...section });
      if (expanded.has(`project:${section.id}`)) {
        for (const task of sortProjectTasks(tasks, preferences.sort)) {
          result.push({ kind: "task", id: task.id, task, groupId: section.id });
        }
      }
    }
    return result;
  }, [visibleTasks, model.projects, preferences.sort, preferences.archived, expanded]);
  useEffect(() => {
    if (!model.complete || model.loading) return;
    const expandedKnown = new Set([...model.projects.map(project => `project:${project.id}`), "project:unavailable"]);
    setPreferences(previous => {
      const expanded = previous.expanded.filter(id => expandedKnown.has(id));
      return expanded.length === previous.expanded.length ? previous : { ...previous, expanded };
    });
  }, [model.complete, model.loading, model.projects]);
  const groups = useMemo(() => {
    const result: Array<{ header: Extract<Row, { kind: "project" }>; start: number; end: number }> = [];
    for (const [index, row] of rows.entries()) {
      if (row.kind === "project") {
        result.push({ header: row, start: index, end: index + 1 });
      } else {
        result[result.length - 1].end = index + 1;
      }
    }
    return result;
  }, [rows]);
  const draggedGroup = groups.find(group => group.header.id === draggedProjectId);
  // Sorting can shift neighboring projects by the full height of the dragged project.
  const dragPadding = draggedGroup ? draggedGroup.end - draggedGroup.start : 0;
  const treeHeight = rows.length * rowStride;
  const visibleScrollTop = Math.min(scrollTop, Math.max(0, treeHeight - height));
  const start = Math.max(0, Math.floor(visibleScrollTop / rowStride) - 8);
  const end = Math.min(rows.length, Math.ceil((visibleScrollTop + height) / rowStride) + 8);
  useLayoutEffect(() => {
    if (scrollTop === visibleScrollTop) return;
    if (viewport.current) viewport.current.scrollTop = visibleScrollTop;
    setScrollTop(visibleScrollTop);
  }, [scrollTop, visibleScrollTop]);
  useLayoutEffect(() => {
    if (!keyboardArchiveId.current || model.loading || !model.complete || rows.some(row => row.kind === "task" && row.id === keyboardArchiveId.current)) return;
    keyboardArchiveId.current = null;
    const element = viewport.current;
    if (element && rows.length && (document.activeElement === element || element.contains(document.activeElement))) {
      focusRow(Math.min(lastFocusedIndex.current, rows.length - 1));
    }
  }, [rows, model.loading, model.complete]);
  const mounted = rows.slice(start, end);
  const focusIndex = start + Math.max(0, mounted.findIndex(row => row.id === (focusedId ?? selected?.id ?? selectedProject?.id)));
  function focusRow(index: number) {
    const target = Math.max(0, Math.min(rows.length - 1, index));
    const element = viewport.current;
    if (!element) return;
    element.scrollTop = Math.max(0, target * rowStride - element.clientHeight / 2);
    requestAnimationFrame(() => element.querySelector<HTMLElement>(`[data-tree-index="${target}"]`)?.focus());
  }
  function keyboard(event: KeyboardEvent<HTMLDivElement>, index: number) {
    if (event.target !== event.currentTarget) return;
    const row = rows[index]; if (!row) return;
    if (["ArrowDown", "ArrowUp", "Home", "End", "ArrowLeft", "ArrowRight", "Enter", " ", "ContextMenu"].includes(event.key) || event.key === "F10" && event.shiftKey) event.preventDefault();
    if (!event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "a" && row.kind === "task") {
      event.preventDefault();
      const action = event.currentTarget.querySelector<HTMLButtonElement>(".pct-quick-archive");
      if (action && !action.disabled) { keyboardArchiveId.current = row.id; action.click(); }
    }
    if (event.key === "ArrowDown") focusRow(index + 1);
    if (event.key === "ArrowUp") focusRow(index - 1);
    if (event.key === "Home") focusRow(0);
    if (event.key === "End") focusRow(rows.length - 1);
    if (row.kind === "project") {
      const key = `project:${row.id}`;
      const open = expanded.has(key);
      if (event.key === "ArrowRight") {
        if (!open) toggleProject(key);
        else if (rows[index + 1]?.kind === "task") focusRow(index + 1);
      }
      if (event.key === "ArrowLeft" && open) toggleProject(key);
      if (event.key === "Enter" || event.key === " ") toggleProject(key);
    } else {
      if (event.key === "ArrowLeft") {
        const groupIndex = rows.findIndex(candidate => candidate.kind === "project" && candidate.id === row.groupId);
        if (groupIndex >= 0) focusRow(groupIndex);
      }
      if (event.key === "Enter") navigation.navigate(`/issues/${row.task.identifier ?? row.id}`);
    }
    if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) event.currentTarget.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click();
  }

  const options = {
    setSort: (sort: string) => setPreferences(previous => ({ ...previous, sort })),
    expandAll: () => setPreferences(previous => ({ ...previous, expanded: [...model.projects.map(project => `project:${project.id}`), "project:unavailable"] })),
    collapseAll: () => setPreferences(previous => ({ ...previous, expanded: [] })),
    toggleArchived: () => setPreferences(previous => ({ ...previous, archived: !previous.archived })),
  };
  const menuItems: NavigationMenuItem[] = [
    { kind: "submenu", id: "sort", label: "Sort tasks", items: ["recent", "name", "status"].map(value => ({ kind: "action", id: value, label: `${value === preferences.sort ? "✓ " : ""}${value === "recent" ? "Recent" : value === "name" ? "Name" : "Status"}`, onSelect: () => options.setSort(value) })) },
    { kind: "action", id: "expand", label: "Expand all", onSelect: options.expandAll },
    { kind: "action", id: "collapse", label: "Collapse all", onSelect: options.collapseAll },
    { kind: "separator", id: "visibility" },
    { kind: "action", id: "archived", label: preferences.archived ? "Hide archived projects" : "Show archived projects", onSelect: options.toggleArchived },
  ];
  const optionsMenu = model.navigationMenu?.({ label: "Tree options", items: menuItems });
  const visibleProjects = groups.filter(group => group.header.project).map(group => group.header.id);
  const renderStart = Math.max(0, start - dragPadding);
  const renderEnd = Math.min(rows.length, end + dragPadding);
  const body = <div className={`pct-nav ${model.rail ? "pct-rail" : ""}`}><style>{style}</style>
    {model.navigation}
    <section className="pct-projects">{model.sectionHeader?.({ label: "Projects", options: optionsMenu, collapsible: false, open: true, onOpenChange: () => {}, create: model.canManage ? model.createProject : undefined })}
    <>
    {model.error ? <div role="alert" className="pct-message">{model.error}<button onClick={model.refresh}>Retry</button></div> : null}{model.loading || !model.complete ? <div role="status" className="pct-message">Loading task tree…</div> : null}
    <div ref={viewport} className="pct-tree" data-project-tree-scrollport="" tabIndex={-1} role="tree" aria-label="Projects and tasks" onScroll={event => setScrollTop(event.currentTarget.scrollTop)} onKeyDown={event => {
      if (event.target !== event.currentTarget || !rows.length) return;
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      if (keyboardArchiveId.current) {
        const action = event.currentTarget.querySelector<HTMLButtonElement>(`[data-tree-index="${lastFocusedIndex.current}"] .pct-quick-archive`);
        if (action?.disabled) return;
        keyboardArchiveId.current = null;
      }
      focusRow(event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : Math.min(lastFocusedIndex.current, rows.length - 1));
    }}><span ref={rowMetrics} className="pct-row-metrics" aria-hidden="true" /><div style={{ height: treeHeight, position: "relative" }}>{groups.map(group => {
      const isActiveDrag = group === draggedGroup;
      const first = isActiveDrag ? group.start : Math.max(group.start, renderStart);
      const last = isActiveDrag ? group.end : Math.min(group.end, renderEnd);
      if (first >= last) return null;

      const groupKey = `project:${group.header.id}`;
      const block = <div key={groupKey} role="presentation" style={{ position: "absolute", top: group.start * rowStride, left: 0, right: 0, height: (group.end - group.start) * rowStride }}>
        {rows.slice(first, last).map((row, offset) => {
          const index = first + offset, project = row.kind === "project", key = project ? groupKey : row.id, open = expanded.has(key), active = project ? !!row.project && selectedProject?.id === row.id : selected?.id === row.id;
          const element = <div key={key} data-tree-index={index} data-item-actions role="treeitem" tabIndex={index === focusIndex ? 0 : -1} aria-level={project ? 1 : 2} aria-expanded={project ? open : undefined} aria-selected={active} className="pct-row transition-colors text-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" style={{ position: "absolute", top: (index - group.start) * rowStride, left: 0, right: 0 }} onClick={event => { if (!project || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || (event.target as Element).closest("button,input,select,[role=menuitem]")) return; event.preventDefault(); toggleProject(key); }} onFocus={event => { if (event.target === event.currentTarget) { lastFocusedIndex.current = index; setFocusedId(row.id); } }} onKeyDown={event => keyboard(event, index)}>

            <a draggable={project ? false : undefined} {...(project ? { href: navigation.resolveHref(row.project ? `/projects/${row.id}` : "/issues") } : navigation.linkProps(`/issues/${row.task.identifier ?? row.id}`))} tabIndex={-1} title={project ? row.name : `${row.task.identifier ?? ""} ${row.task.title}\n${sidebarStatusLabel(row.task)} · ${model.assignees[row.task.assigneeAgentId ?? row.task.assigneeUserId ?? ""] ?? (row.task.assigneeUserId ? "Assigned person" : row.task.assigneeAgentId ? "Assigned agent" : "Unassigned")}\nUpdated ${row.task.updatedAt}`}>
              <span className="pct-title">
                <span className="pct-row-icon">
                  {project ? (
                    <span className="pct-project-icon-normal">{row.project ? model.projectIcon?.(row.project) : null}</span>
                  ) : <Signals task={row.task} renderGlyph={model.taskStatusGlyph} />}
                </span>
                <span className={`pct-label ${project ? "pct-project-label" : ""}`}>{project ? row.name : row.task.title}</span>
                {project ? <span className="pct-project-icon-expand" aria-hidden="true">{icon("chevron", open ? "pct-expanded" : "")}</span> : null}
              </span>
            </a>
            {project ? <span className="project-navigation-controls">{row.project ? model.projectCreate?.(row.project) ?? <span /> : <span />}<span className="inline-flex items-center justify-center">{row.project ? model.projectMenu(row.project) : null}</span></span> : <span className="pct-task-trailing"><time className="pct-badge pct-task-time" dateTime={new Date(row.task.lastActivityAt ?? row.task.updatedAt).toISOString()} title="Last activity">{activityAge(row.task.lastActivityAt ?? row.task.updatedAt)}</time><span className="pct-task-actions">{model.taskMenu(row.task)}</span></span>}
          </div>;
          return project && row.project && !model.moveProject && model.projectRow
            ? model.projectRow(row.project, element)
            : element;
        })}
      </div>;
      if (!group.header.project) return block;
      if (model.moveProject) {
        return <SortableProjectBlock key={groupKey} projectId={group.header.project.id} row={block} />;
      }
      return block;
    })}</div></div>{model.complete && !rows.length ? <p className="pct-message">No projects or tasks.</p> : null}</></section>
    {model.extensions}
  </div>;
  if (model.moveProject) {
    return <ProjectDragArea ids={visibleProjects} move={model.moveProject} onActiveProjectChange={setDraggedProjectId}>
      {body}
    </ProjectDragArea>;
  }
  return model.projectDragArea ? model.projectDragArea(body, visibleProjects) : body;
}
