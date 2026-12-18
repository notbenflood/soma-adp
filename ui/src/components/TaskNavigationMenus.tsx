import { sidebarShortcuts } from "@/lib/sidebar-shortcuts";
import { projectTaskWorkItems } from "@/lib/project-task-navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import { DndContext, MouseSensor, closestCenter, useSensor, useSensors, type Modifier } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useReducedMotion } from "motion/react";
import { useSidebar } from "@/context/SidebarContext";
import type { TaskNavigationModel } from "@soma-adp/plugin-sdk/ui";
import { SidebarSection, SidebarSectionHeader } from "./SidebarSection";
import { SidebarNavItem } from "./SidebarNavItem";
import { ProjectGlyph } from "./ProjectTile";
import { isFullProjectSquare } from "@/lib/project-icons";
import { Collapsible } from "./ui/collapsible";
import { useSidebarSectionOpen } from "@/hooks/useSidebarSectionOpen";
import { Search, CircleCheck, ListChecks, CircleDot, ClipboardCheck, Layers, Target, GitBranch, LayoutGrid, MessagesSquare, ChevronRight, Circle, Check, Ban, Diamond, Play, Pause, Clock, TriangleAlert, LoaderCircle } from "lucide-react";
import { applyTaskTreeControl } from "@/lib/task-tree-actions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ISSUE_STATUSES, type SidebarIssue, type Project } from "@soma-adp/shared";
import { MoreVertical, Pencil, Plus } from "lucide-react";
import { issuesApi } from "@/api/issues";
import { projectsApi } from "@/api/projects";
import { useCompany } from "@/context/CompanyContext";
import { useDialogActions } from "@/context/DialogContext";
import { useHostNavigation } from "@/plugins/bridge";
import { isTerminalTaskStatus, issueStatusLabel } from "@/lib/issue-status";
import { queryKeys } from "@/lib/queryKeys";
import { GLOBAL_TASK_SURFACE_LABEL } from "@/lib/task-views";
import { managedTaskStatusOptions, useTaskReview } from "@/hooks/useTaskReview";
import { applyCompanyPrefix } from "@/lib/company-routes";
import { useActiveCompanyPrefix, useNavigate } from "@/lib/router";
import { TaskRowMenu } from "./TaskRowMenu";
import { TaskForkDialog } from "./TaskForkDialog";
import { TaskTreeControlDialog } from "./TaskTreeControls";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent } from "./ui/dropdown-menu";

export function NativeTaskNavigationMenu({
  task, tasks, projects, canManage, scope, triggerTabIndex = -1, onOpenChange, parentTasksLoading, quickArchive,
}: {
  task: SidebarIssue;
  tasks: SidebarIssue[];
  projects: Project[];
  canManage: boolean;
  scope: "leaf" | "subtree";
  triggerTabIndex?: number;
  onOpenChange?: (open: boolean) => void;
  parentTasksLoading?: boolean;
  quickArchive?: boolean;
}) {
  const { selectedCompanyId } = useCompany();
  const companyRef = useRef(selectedCompanyId); companyRef.current = selectedCompanyId;
  useEffect(() => () => { companyRef.current = null; }, []);
  const companyPrefix = useActiveCompanyPrefix();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [fork, setFork] = useState(false);
  const [editParent, setEditParent] = useState(false);
  const [parentMenuOpen, setParentMenuOpen] = useState(false);
  const [parentSearch, setParentSearch] = useState("");
  const parentSearchInput = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [mode, setMode] = useState<"resume" | "restore" | null>(null);
  const [wake, setWake] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const current = selectedCompanyId === task.companyId;
  useEffect(() => { if (!current) { setFork(false); setEditParent(false); setMode(null); } }, [current]);
  const detail = useQuery({ queryKey: queryKeys.issues.detail(task.id), queryFn: () => issuesApi.get(task.id), enabled: current && fork });
  useEffect(() => {
    if (fork && detail.error && !detail.isFetching) { setError(detail.error.message); setFork(false); }
  }, [fork, detail.error, detail.isFetching]);
  const terminal = isTerminalTaskStatus(task.status);
  const review = useTaskReview(task, current && opened && canManage);
  const statusOptions = managedTaskStatusOptions(task.status, review)
    ?? ISSUE_STATUSES.filter(status => status !== "failed");
  const state = useQuery({
    queryKey: ["issues", "tree-control-state", task.id],
    queryFn: () => issuesApi.getTreeControlState(task.id),
    enabled: current && opened && canManage && !!task.navigationPaused,
    retry: false,
  });
  const cancelHolds = useQuery({
    queryKey: ["issues", "tree-holds", task.id, "active-cancel"],
    queryFn: () => issuesApi.listTreeHolds(task.id, { status: "active", mode: "cancel" }),
    enabled: current && opened && canManage && terminal,
  });
  const preview = useQuery({ queryKey: ["issues", "tree-control-preview", task.id, mode], queryFn: () => issuesApi.previewTreeControl(task.id, { mode: mode! }), enabled: current && !!mode && canManage, retry: false });
  const href = applyCompanyPrefix(`/issues/${task.identifier ?? task.id}`, companyPrefix);
  async function run(operation: () => Promise<unknown>) {
    if (!current || !canManage || busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await operation();
      setEditParent(false);
      setMode(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Task action failed");
    } finally {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["issues"] }),
        client.invalidateQueries({ queryKey: ["task-navigation", task.companyId] }),
      ]);
      busy.current = false;
      setPending(false);
    }
  }
  async function control(controlMode: "resume" | "restore") {
    await run(async () => {
      const fresh = await issuesApi.get(task.id);
      if (fresh.companyId !== companyRef.current) throw new Error("Company changed. Reopen this task.");
      const result = await applyTaskTreeControl(task.id, { mode: controlMode, scope, wakeAgents: wake, isCurrent: () => companyRef.current === task.companyId });
      if (result.kind === "release" && result.hold.wakeFailures?.length) throw new Error(`Pause released, but ${result.hold.wakeFailures.length} tasks could not start. Check the affected agents.`);
      return result;
    });
  }
  async function moveUnder(parentId: string | null) {
    const parent = parentId ? await issuesApi.get(parentId) : null;
    if (parent && (parent.companyId !== task.companyId || parent.id === task.id)) {
      throw new Error("Choose another task in this company.");
    }
    if (parent && parent.projectId !== task.projectId) throw new Error("Choose a parent task in the same project as this task.");
    if (companyRef.current !== task.companyId) throw new Error("Company changed. Reopen this task.");
    return issuesApi.update(task.id, { parentId: parent?.id ?? null });
  }

  const parentQuery = parentSearch.trim().toLowerCase();
  const unavailableParents = useMemo(() => {
    const excluded = new Set([task.id]);
    if (!opened || !parentMenuOpen) return excluded;
    const childrenByParent = new Map<string, string[]>();
    for (const candidate of tasks) {
      if (!candidate.parentId) continue;
      const children = childrenByParent.get(candidate.parentId) ?? [];
      children.push(candidate.id);
      childrenByParent.set(candidate.parentId, children);
    }
    for (const id of excluded) {
      for (const child of childrenByParent.get(id) ?? []) excluded.add(child);
    }
    return excluded;
  }, [opened, parentMenuOpen, task.id, tasks]);
  const parentOptions = opened && parentMenuOpen ? tasks.filter(candidate => {
    if (candidate.companyId !== task.companyId || candidate.projectId !== task.projectId || unavailableParents.has(candidate.id) ||
        candidate.id === task.parentId || candidate.hiddenAt) return false;
    if (parentQuery) {
      return `${candidate.identifier ?? candidate.id} ${candidate.title}`.toLowerCase().includes(parentQuery);
    }
    return !candidate.parentId && !candidate.archivedAt &&
      !isTerminalTaskStatus(candidate.status);
  }).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, parentQuery ? 20 : 5) : [];

  return <>
    <TaskRowMenu issue={task} href={href} archiveLabel="Archive" triggerTabIndex={triggerTabIndex} quickArchive={quickArchive} onOpenChange={open => {
      setOpened(open);
      if (!open) setParentMenuOpen(false);
      onOpenChange?.(open);
    }} onFork={() => { setError(null); setFork(true); }}>
      {canManage && current ? <>
        <DropdownMenuSeparator />
        {statusOptions.length > 0 && <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={pending}>Status</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {statusOptions.map(status => <DropdownMenuItem key={status} disabled={task.status === status} onSelect={() => void run(() => issuesApi.update(task.id, { status }))}>
              {issueStatusLabel(status)}{task.status === status ? " ✓" : ""}
            </DropdownMenuItem>)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={pending || Boolean(task.parentId)} title={task.parentId ? "Subtasks use their parent's project" : undefined}>Move to project</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem disabled={!task.projectId} onSelect={() => void run(() => issuesApi.update(task.id, { projectId: null }))}>No project</DropdownMenuItem>
            {projects.filter(project => !project.archivedAt).map(project => <DropdownMenuItem key={project.id} disabled={project.id === task.projectId} onSelect={() => void run(() => issuesApi.update(task.id, { projectId: project.id }))}>{project.name}</DropdownMenuItem>)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub open={parentMenuOpen && opened} onOpenChange={open => {
          setParentMenuOpen(open);
          if (!open) setParentSearch("");
        }}>
          <DropdownMenuSubTrigger disabled={pending} onKeyDown={event => {
            if (event.key === "ArrowRight" || event.key === "Enter" || event.key === " ") {
              requestAnimationFrame(() => parentSearchInput.current?.focus());
            }
          }}>Move under task</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-64">
            <div className="p-1">
              <Input
                ref={parentSearchInput}
                aria-label="Search parent tasks"
                placeholder="Search by title or task ID"
                value={parentSearch}
                onChange={event => setParentSearch(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Escape" || event.key === "Tab") return;
                  event.stopPropagation();
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    event.currentTarget.closest('[role="menu"]')
                      ?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
                  }
                }}
              />
            </div>
            {parentOptions.map(parent => <DropdownMenuItem key={parent.id} onSelect={() => void run(() => moveUnder(parent.id))}>
              {parentQuery && parent.identifier ? <span className="text-muted-foreground">{parent.identifier}</span> : null}
              <span className="truncate">{parent.title}</span>
            </DropdownMenuItem>)}
            {parentTasksLoading ? (
              <div role="status" className="px-2 py-1.5 text-sm text-muted-foreground">Loading tasks…</div>
            ) : parentQuery && !parentOptions.length ? (
              <div className="px-2 py-1.5 text-sm text-muted-foreground">No matching tasks</div>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => { setError(null); setValue(""); setEditParent(true); }}>Enter task ID…</DropdownMenuItem>
            {task.parentId ? <DropdownMenuItem onSelect={() => void run(() => moveUnder(null))}>Make top-level</DropdownMenuItem> : null}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {task.navigationPaused && state.data?.activePauseHold?.isRoot ? <DropdownMenuItem onSelect={() => { setError(null); setWake(false); setMode("resume"); }}>{scope === "leaf" ? "Resume work…" : "Resume subtree…"}</DropdownMenuItem> : null}
        {terminal && cancelHolds.data?.length ? <DropdownMenuItem onSelect={() => { setError(null); setWake(false); setMode("restore"); }}>Restore subtree…</DropdownMenuItem> : null}
      </> : null}
    </TaskRowMenu>
    {error ? <span role="alert" className="text-xs text-destructive">{error}</span> : null}
    {fork && detail.isFetching && !detail.data ? <span role="status" className="text-xs text-muted-foreground">Loading task…</span> : null}
    {detail.data && current ? <TaskForkDialog issue={detail.data} href={href} open={fork} onOpenChange={setFork} onCreated={created => {
      navigate(`/issues/${created.identifier ?? created.id}`);
    }} /> : null}
    <Dialog open={editParent && current} onOpenChange={open => { if (!pending && !open) setEditParent(false); }}>
      <DialogContent>
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          const parentId = value.trim();
          if (parentId) void run(() => moveUnder(parentId));
        }}>
          <DialogHeader><DialogTitle>Move under task</DialogTitle><DialogDescription>Enter the ID of the new parent task.</DialogDescription></DialogHeader>
          <Input aria-label="Parent task" value={value} onChange={event => setValue(event.target.value)} disabled={pending} />
          {error ? <p role="alert">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditParent(false)} disabled={pending}>Cancel</Button>
            <Button disabled={pending || !value.trim()} type="submit">Move task</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <TaskTreeControlDialog open={!!mode && current} onOpenChange={open => { if (!open) setMode(null); }} mode={mode ?? "resume"} scope={scope} affectedCount={preview.data?.totals.affectedIssues ?? 0} affectedAgentCount={preview.data?.totals.affectedAgents ?? 0} loading={preview.isFetching} error={error ?? preview.error?.message} pending={pending} valid={!!preview.data && !preview.error} wakeAgents={wake} onWakeAgentsChange={setWake} onRetry={() => { setError(null); void preview.refetch(); }} onApply={() => { if (mode) void control(mode); }} />
  </>;
}

export function NativeProjectNavigationMenu({ project, canManage }: { project: Project; canManage: boolean }) {
  const { selectedCompanyId } = useCompany();
  const { openNewIssue } = useDialogActions();
  const navigation = useHostNavigation();
  const client = useQueryClient();
  const [rename, setRename] = useState(false), [name, setName] = useState(project.name), [error, setError] = useState<string | null>(null), [pending, setPending] = useState(false);
  const current = project.companyId === selectedCompanyId;
  return <><DropdownMenu><DropdownMenuTrigger itemActions asChild><Button aria-label={`Actions for ${project.name}`} tabIndex={-1} size="icon" variant="ghost" className={headerControlClass}><MoreVertical className="h-3.5 w-3.5" /></Button></DropdownMenuTrigger><DropdownMenuContent>
    <DropdownMenuItem onSelect={() => navigation.navigate(`/projects/${project.id}/configuration`)}><Pencil />Edit project</DropdownMenuItem>
    {canManage && current ? <><DropdownMenuItem onSelect={() => openNewIssue({ projectId: project.id })}><Plus aria-hidden="true" />New task</DropdownMenuItem><DropdownMenuItem onSelect={() => { setError(null); setName(project.name); setRename(true); }}>Rename project…</DropdownMenuItem><DropdownMenuItem disabled={pending} onSelect={async () => {
      if (!current) return; setPending(true); setError(null);
      try { await projectsApi.update(project.id, { archivedAt: project.archivedAt ? null : new Date().toISOString() }, project.companyId); await client.invalidateQueries({ queryKey: queryKeys.projects.list(project.companyId) }); }
      catch (failure) { setError(failure instanceof Error ? failure.message : "Project archive failed"); }
      finally { setPending(false); }
    }}>{project.archivedAt ? "Restore project" : "Archive project"}</DropdownMenuItem></> : null}
  </DropdownMenuContent></DropdownMenu>
  {error && !rename ? <span role="alert" className="text-xs text-destructive">{error}</span> : null}
  <Dialog open={rename && current} onOpenChange={open => { if (!pending) setRename(open); }}><DialogContent><form className="grid gap-4" onSubmit={async event => { event.preventDefault(); setPending(true); setError(null); try { await projectsApi.update(project.id, { name: name.trim() }, project.companyId); await client.invalidateQueries({ queryKey: queryKeys.projects.list(project.companyId) }); setRename(false); } catch (failure) { setError(failure instanceof Error ? failure.message : "Project update failed"); } finally { setPending(false); } }}><DialogHeader><DialogTitle>Rename project</DialogTitle></DialogHeader><Input aria-label="Project name" value={name} onChange={event => setName(event.target.value)} disabled={pending} />{error ? <p role="alert">{error}</p> : null}<DialogFooter><Button type="button" variant="outline" disabled={pending} onClick={() => setRename(false)}>Cancel</Button><Button type="submit" disabled={pending || !name.trim()}>Save</Button></DialogFooter></form></DialogContent></Dialog></>;
}

/** Render contributed view actions with the native portal and keyboard behavior. */
export function NativeNavigationMenu({ label, items }: { label: string; items: import("@soma-adp/plugin-sdk/ui").NavigationMenuItem[] }) {
  function render(entries: import("@soma-adp/plugin-sdk/ui").NavigationMenuItem[]): ReactNode {
    return entries.map(item => item.kind === "separator" ? <DropdownMenuSeparator key={item.id} />
      : item.kind === "submenu" ? <DropdownMenuSub key={item.id}><DropdownMenuSubTrigger>{item.label}</DropdownMenuSubTrigger><DropdownMenuSubContent>{render(item.items)}</DropdownMenuSubContent></DropdownMenuSub>
      : <DropdownMenuItem key={item.id} disabled={item.disabled} onSelect={item.onSelect}>{item.label}</DropdownMenuItem>);
  }
  return <DropdownMenu><DropdownMenuTrigger itemActions asChild><Button variant="ghost" size="icon" className={headerControlClass} aria-label={label} title={label}><MoreVertical className="h-3.5 w-3.5" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">{render(items)}</DropdownMenuContent></DropdownMenu>;
}

const headerControlClass = "h-5 w-5 shrink-0 border-0 bg-transparent text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground";
const navigationIcons = { Tasks: CircleCheck, Audit: sidebarShortcuts.audit.icon, Approvals: ClipboardCheck, Routines: sidebarShortcuts.routines.icon, Artifacts: sidebarShortcuts.artifacts.icon, Cases: Layers, Goals: Target, Workspaces: GitBranch, Decisions: ListChecks, Status: LayoutGrid, "Conference Room": MessagesSquare, Chat: MessagesSquare };
export function NativeTaskNavigationLinks({ model }: { model: Pick<TaskNavigationModel, "companyId" | "workItems"> }) {
  const { isMobile } = useSidebar();
  const [open, setOpen] = useSidebarSectionOpen("work", model.companyId);
  if (isMobile) return null;
  const workItems = projectTaskWorkItems(model.workItems).filter(({ href }) =>
    href !== sidebarShortcuts.artifacts.href
    && href !== sidebarShortcuts.audit.projectHref
    && href !== sidebarShortcuts.routines.href,
  );
  return <div data-slot="task-navigation-links" className="flex flex-col gap-0.5">
    <SidebarNavItem to="/search" label="Search" icon={Search} />
    <SidebarNavItem to="/issues" label={GLOBAL_TASK_SURFACE_LABEL} icon={CircleCheck} />
    {workItems.length > 0 && <SidebarSection label="Work" controlsPosition="end" caretAlwaysVisible collapsible={{ open, onOpenChange: setOpen }}>
      {workItems.map(item => <SidebarNavItem key={item.href} to={item.href} label={item.label} icon={navigationIcons[item.label as keyof typeof navigationIcons] ?? CircleDot} />)}
    </SidebarSection>}
    </div>;
}
export function NativeTaskNavigationHeader(options: Parameters<NonNullable<TaskNavigationModel["sectionHeader"]>>[0]) {
  if (options.collapsible === false) return <SidebarSectionHeader label={options.label} controlsPosition="end" trailingControls={<span className="project-navigation-controls">{options.create ? <Button variant="ghost" size="icon-xs" className={headerControlClass} aria-label="New project" onClick={options.create}><Plus className="h-3.5 w-3.5" /></Button> : <span />}{options.options ?? <span />}</span>} />;
  return <Collapsible open={options.open} onOpenChange={options.onOpenChange}><SidebarSectionHeader label={options.label} controlsPosition="end" collapsible={{ open: options.open, onOpenChange: options.onOpenChange }} headerAction={options.create ? { ariaLabel: "New project", icon: Plus, onClick: options.create } : undefined} /></Collapsible>;
}
export function nativeNavigationProjectIcon(project: Project) {
  return (
    <ProjectGlyph
      icon={project.icon}
      className="h-4 w-4 shrink-0"
      style={isFullProjectSquare(project.icon) && project.color ? { color: project.color } : undefined}
    />
  );
}
const treeIcons = { chevron: ChevronRight, circle: Circle, check: Check, blocked: Ban, review: Diamond, play: Play, pause: Pause, clock: Clock, alert: TriangleAlert, dot: Circle, running: LoaderCircle, search: Search };
export function nativeNavigationIcon(name: string, className?: string) {
  const Icon = treeIcons[name as keyof typeof treeIcons] ?? Circle;
  return <Icon className={`pct-icon ${className ?? ""}`} aria-hidden="true" />;
}

const ProjectDragContext = createContext({ suppressClickUntil: { current: 0 } });
// Dnd Kit measures the sortable row's parent (the virtual list spacer) and
// its nearest scrollport. Keep the row within their visible intersection.
const constrainProjectDrag: Modifier = ({ transform, draggingNodeRect, activeNodeRect, containerNodeRect, scrollableAncestorRects }) => {
  const node = draggingNodeRect ?? activeNodeRect;
  const bounds = [containerNodeRect, scrollableAncestorRects[0]].filter(rect => rect != null);
  const constrained = { ...transform, x: 0, y: 0, scaleX: 1, scaleY: 1 };
  if (!node || !bounds.length) return constrained;
  const top = Math.max(...bounds.map(rect => rect.top));
  const bottom = Math.min(...bounds.map(rect => rect.bottom));
  const minY = top - node.top, maxY = bottom - node.bottom;
  if (maxY < minY) return constrained;
  return { ...constrained, y: Math.min(maxY, Math.max(minY, transform.y)) };
};
const projectDragModifiers = [constrainProjectDrag];
export function NativeProjectDragArea({ ids, move, children }: {
  ids: string[];
  move(id: string, target: string): void;
  children: ReactNode;
}) {
  const suppressClickUntil = useRef(0);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 8 } }));
  return (
    <ProjectDragContext.Provider value={{ suppressClickUntil }}>
      <DndContext
        sensors={sensors}
        modifiers={projectDragModifiers}
        collisionDetection={closestCenter}
        autoScroll={{ canScroll: element => element.hasAttribute("data-project-tree-scrollport") }}
        onDragStart={() => { suppressClickUntil.current = Infinity; }}
        onDragCancel={() => { suppressClickUntil.current = Date.now() + 250; }}
        onDragEnd={({ active, over }) => {
          suppressClickUntil.current = Date.now() + 250;
          if (over && active.id !== over.id) move(String(active.id), String(over.id));
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
      </DndContext>
    </ProjectDragContext.Provider>
  );
}

export function NativeProjectSortableRow({ project, row }: {
  project: Project;
  row: ReactElement<HTMLAttributes<HTMLDivElement>>;
}) {
  const { isMobile } = useSidebar();
  const { setNodeRef, listeners, isDragging, transform, transition } = useSortable({ id: project.id, disabled: isMobile });
  const reducedMotion = useReducedMotion();
  const { suppressClickUntil } = useContext(ProjectDragContext);
  return (
    <div
      {...row.props}
      ref={setNodeRef}
      data-project-dragging={isDragging || undefined}
      className={`${row.props.className ?? ""}${isDragging ? " bg-sidebar-accent cursor-grabbing" : ""}`}
      style={{
        ...row.props.style,
        transform: CSS.Transform.toString(transform),
        transition: reducedMotion ? "none" : transition,
        zIndex: isDragging ? "var(--z-1)" : row.props.style?.zIndex,
      }}
      onMouseDown={event => {
        if ((event.target as Element).closest('button,input,select,[role="menuitem"]')) return;
        listeners?.onMouseDown?.(event);
      }}
      onClickCapture={event => {
        if (Date.now() < suppressClickUntil.current) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        row.props.onClickCapture?.(event);
      }}
    />
  );
}

export function NativeProjectNewTaskButton({ project, create, disabled }: { project: Project; create(): void; disabled: boolean }) {
 const {selectedCompanyId}=useCompany();
 return <Button type="button" variant="ghost" size="icon-xs" className={headerControlClass} disabled={disabled || project.companyId !== selectedCompanyId} aria-label={`New task in ${project.name}`} title={`New task in ${project.name}`} onClick={event=>{event.stopPropagation();if(project.companyId===selectedCompanyId)create();}}><Plus className="h-3.5 w-3.5" aria-hidden="true" /></Button>;
}
