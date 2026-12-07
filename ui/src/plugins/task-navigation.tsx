import { projectTaskWorkItems } from "@/lib/project-task-navigation";
import { arrayMove } from "@dnd-kit/sortable";
import { sortProjectsByStoredOrder } from "@/lib/project-order";
import { PluginSlotOutlet } from "./slots";
import { PluginLauncherOutlet } from "./launchers";
import { reconcileNavigationPages, navigationScopeChanged, type NavigationPage } from "@/lib/task-navigation-cache";
import { instanceSettingsApi } from "@/api/instanceSettings";
import { useAgentChatEnabled } from "@/hooks/useAgentChatEnabled";
import { TASK_NAVIGATION_PAGE_SIZE as PAGE_SIZE, useTaskNavigationFeed } from "@/hooks/useTaskNavigationFeed";
import { buildCompanyUserLabelMap } from "@/lib/company-members";
import { useCompanyLiveEvent, useCompanyLiveConnection } from "@/context/LiveUpdatesProvider";
import type { SidebarIssue } from "@paperclipai/shared";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import type { TaskNavigationModel } from "@paperclipai/plugin-sdk/ui";
import { issuesApi } from "@/api/issues";
import { projectsApi } from "@/api/projects";
import { sidebarPreferencesApi } from "@/api/sidebarPreferences";
import { agentsApi } from "@/api/agents";
import { accessApi } from "@/api/access";
import { useAccountIdentity } from "@/api/companies-query";
import { useCompany } from "@/context/CompanyContext";
import { useDialogActions } from "@/context/DialogContext";
import { useSidebar } from "@/context/SidebarContext";
import { MOBILE_NEW_THREAD_PATH } from "@/lib/mobile-launch";
import { useNavigate } from "@/lib/router";
import { queryKeys } from "@/lib/queryKeys";
import { collectWorkingTaskTreeIds } from "@/lib/liveIssueIds";
import { StatusGlyph } from "@/components/StatusGlyph";
import { NativeTaskNavigationMenu, NativeProjectNavigationMenu, NativeNavigationMenu, NativeTaskNavigationLinks, NativeTaskNavigationHeader, nativeNavigationIcon, nativeNavigationProjectIcon, NativeProjectNewTaskButton, NativeProjectDragArea, NativeProjectSortableRow } from "@/components/TaskNavigationMenus";

/** One access-checked company feed; no detail request per row or repeated per-project scans. */
export function useTaskNavigation(): TaskNavigationModel {
  const { selectedCompanyId: companyId, selectedCompany } = useCompany();
  const { userId, settled } = useAccountIdentity();
  const { collapsed, peeking, isMobile } = useSidebar();
  const navigate = useNavigate();
  const dialogs = useDialogActions();
  const client = useQueryClient();
  const currentCompany = useRef(companyId);
  currentCompany.current = companyId;
  const scopeKey = `${companyId ?? ""}:${userId ?? ""}`;
  const currentScope = useRef(scopeKey); currentScope.current = scopeKey;
  const priorCompany = useRef(scopeKey);
  useEffect(() => {
    if (priorCompany.current !== scopeKey) {
      dialogs.closeNewProject(); dialogs.closeNewIssue();
      priorCompany.current = scopeKey;
    }
  }, [scopeKey, dialogs]);
  const connected = useCompanyLiveConnection();
  const [eventError, setEventError] = useState<string | null>(null);
  type Page = NavigationPage;
  const { query: tasks, queryKey: navigationKey, rows, complete } = useTaskNavigationFeed(companyId, userId, settled);
  const projects = useQuery({ queryKey: [...queryKeys.projects.list(companyId ?? ""), "navigation"],
    queryFn: () => projectsApi.list(companyId!, { includeArchived: true }), enabled: !!companyId && settled });
  const projectOrderKey = queryKeys.sidebarPreferences.projectOrder(companyId ?? "__none__", userId ?? "__anon__");
  const projectOrder = useQuery({
    queryKey: projectOrderKey,
    queryFn: () => sidebarPreferencesApi.getProjectOrder(companyId!),
    enabled: !!companyId && !!userId,
  });
  const saveProjectOrder = useMutation({
    mutationFn: ({ companyId, orderedIds }: { companyId: string; userId: string; orderedIds: string[] }) =>
      sidebarPreferencesApi.updateProjectOrder(companyId, { orderedIds }),
    onSuccess: (preference, { companyId, userId }) => {
      client.setQueryData(queryKeys.sidebarPreferences.projectOrder(companyId, userId), preference);
    },
  });
  const agents = useQuery({ queryKey: queryKeys.agents.list(companyId ?? ""),
    queryFn: () => agentsApi.list(companyId!), enabled: !!companyId && settled });
  const access = useQuery({ queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(), enabled: settled, retry: false });
  const directory = useQuery({ queryKey: ["company-user-directory", companyId], queryFn: () => accessApi.listUserDirectory(companyId!), enabled: !!companyId && settled });
  const { enabled: chatEnabled } = useAgentChatEnabled();
  const experimental = useQuery({ queryKey: queryKeys.instance.experimentalSettings, queryFn: () => instanceSettingsApi.getExperimental() });
  const workItems = projectTaskWorkItems([
    ...(chatEnabled ? [{ label: "Chat", href: "/chats" }] : []),
    { label: "Audit", href: "/work/audit" },
    { label: "Routines", href: "/routines" }, { label: "Artifacts", href: "/artifacts" },
    ...(experimental.data?.enableCases ? [{ label: "Cases", href: "/cases" }] : []),
    ...(experimental.data?.enableGoalsSidebarLink ? [{ label: "Goals", href: "/goals" }] : []),
    ...(experimental.data?.enableIsolatedWorkspaces ? [{ label: "Workspaces", href: "/workspaces" }] : []),
    ...(experimental.data?.enableStatusCards ? [{ label: "Status", href: "/status" }] : []),
    ...(experimental.data?.enableConferenceRoomChat ? [{ label: "Conference Room", href: "/board-chat" }] : []),
  ]);
  const canManage = !!companyId && !!access.data?.companyIds?.includes(companyId);
  const dirty = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eventRequest = useRef<AbortController | null>(null);
  const reconcilingScope = useRef(false);
  const reconcileAgain = useRef(false);
  const rowsRef = useRef(rows); rowsRef.current = rows;
  async function flushEvents() {
    if (!companyId || currentCompany.current !== companyId || !complete || reconcilingScope.current || eventRequest.current) return;
    const ids = [...dirty.current].slice(0, PAGE_SIZE);
    if (!ids.length) return;
    for (const id of ids) dirty.current.delete(id);
    const controller = new AbortController(); eventRequest.current = controller;
    try {
      const fresh = await issuesApi.listSidebar(companyId, { ids, limit: PAGE_SIZE, archiveState: "all", includeAgentCreatedTasks: true, includeBlockedBy: true, includeBlockedInboxAttention: true }, { signal: controller.signal });
      if (controller.signal.aborted || currentCompany.current !== companyId) return;
      client.setQueryData<InfiniteData<Page>>(navigationKey, data => data ? { ...data, pages: reconcileNavigationPages(data.pages, ids, fresh) } : data);
      setEventError(null);
    } catch (error) { if (!controller.signal.aborted) setEventError(error instanceof Error ? error.message : "Task updates unavailable"); }
    finally { if (eventRequest.current === controller) eventRequest.current = null; if (dirty.current.size && currentCompany.current === companyId) timer.current = setTimeout(() => void flushEvents(), 150); }
  }
  useCompanyLiveEvent(event => {
    if (event.companyId !== companyId) return;
    const payload = event.payload;
    if (event.type === "activity.logged") {
      if (navigationScopeChanged(payload)) {
        dirty.current.clear(); eventRequest.current?.abort();
        const privacySensitive = !String(payload.action ?? "").includes("tree_hold");
        if (reconcilingScope.current && !privacySensitive) reconcileAgain.current = true;
        else { reconcilingScope.current = true; reconcileAgain.current = false; void client.resetQueries({ queryKey: navigationKey }); }
        if (privacySensitive) void client.resetQueries({ queryKey: queryKeys.projects.list(companyId!) });
        return;
      }
      if (payload.entityType === "project") void client.invalidateQueries({ queryKey: queryKeys.projects.list(companyId!) });
      if (payload.entityType !== "issue") return;
    } else if (event.type !== "heartbeat.run.queued" && event.type !== "heartbeat.run.status") return;
    const id = typeof payload.issueId === "string" ? payload.issueId : payload.entityType === "issue" && typeof payload.entityId === "string" ? payload.entityId : rowsRef.current.find(row => row.activeRun?.id === payload.runId)?.id;
    if (!id) return;
    dirty.current.add(id);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flushEvents(), 150);
  });
  useEffect(() => {
    if (!complete || tasks.isFetching) return;
    if (reconcileAgain.current) { reconcileAgain.current = false; void client.resetQueries({ queryKey: navigationKey }); return; }
    reconcilingScope.current = false;
    if (dirty.current.size) void flushEvents();
  }, [complete, tasks.isFetching]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); eventRequest.current?.abort(); dirty.current.clear(); reconcilingScope.current = false; reconcileAgain.current = false; }, [companyId, userId]);
  const parentIds = useMemo(() => new Set(rows.flatMap(row => row.parentId ? [row.parentId] : [])), [rows]);
  const workingTaskIds = useMemo(() => collectWorkingTaskTreeIds(rows), [rows]);
  const scoped = (action: () => void) => {
    if (!companyId || currentCompany.current !== companyId || currentScope.current !== scopeKey) return;
    action();
  };
  const savingCurrentProjectOrder = saveProjectOrder.variables?.companyId === companyId
    && saveProjectOrder.variables?.userId === userId;
  const pendingOrder = savingCurrentProjectOrder && saveProjectOrder.isPending
    ? saveProjectOrder.variables?.orderedIds
    : undefined;
  const orderedProjects = useMemo(() => {
    if (projectOrder.isLoading) return [];
    const byCreation = [...(projects.data ?? [])].sort((a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id.localeCompare(b.id),
    );
    return sortProjectsByStoredOrder(byCreation, pendingOrder ?? projectOrder.data?.orderedIds ?? []);
  }, [projects.data, pendingOrder, projectOrder.data?.orderedIds, projectOrder.isLoading]);
  const moveProject = (id: string, targetId: string) => scoped(() => {
    if (!companyId || !userId || projectOrder.isError || (savingCurrentProjectOrder && saveProjectOrder.isPending)) return;
    const ids = orderedProjects.map(project => project.id);
    const from = ids.indexOf(id);
    const to = ids.indexOf(targetId);
    if (from >= 0 && to >= 0 && from !== to) {
      saveProjectOrder.mutate({ companyId, userId, orderedIds: arrayMove(ids, from, to) });
    }
  });
  const projectsLoading = projects.isPending || projectOrder.isLoading;
  return {
    companyId, userId, tasks: projectsLoading ? [] : rows, projects: orderedProjects, projectPins: [],
    assignees: { ...Object.fromEntries((agents.data ?? []).map(agent => [agent.id, agent.name])), ...Object.fromEntries(buildCompanyUserLabelMap(directory.data?.users)) },
    workItems, navigation: createElement(NativeTaskNavigationLinks, { model: { companyId, workItems, canManage, createTask: () => scoped(() => {
      if (!canManage) return;
      if (isMobile) navigate(MOBILE_NEW_THREAD_PATH);
      else dialogs.openNewIssue({ navigateOnCreate: true });
    }) } }),
    sectionHeader: options => createElement(NativeTaskNavigationHeader, options),
    projectDragArea: (children, ids = orderedProjects.map(project => project.id)) =>
      createElement(NativeProjectDragArea, { key: scopeKey, ids, move: moveProject, children }),
    projectRow: (project, row) => createElement(NativeProjectSortableRow, { key: project.id, project, row }),
    moveProject: isMobile ? undefined : moveProject,
    projectCreate: project => createElement(NativeProjectNewTaskButton, { project, disabled: !canManage, create: () => scoped(() => { if (canManage) dialogs.openNewIssue({ projectId: project.id, navigateOnCreate: true }); }) }),
    projectIcon: nativeNavigationProjectIcon, icon: nativeNavigationIcon,
    taskStatusGlyph: (task, label) => {
      const working = workingTaskIds.has(task.id);
      return createElement(StatusGlyph, {
        status: working ? "in_progress" : task.status,
        unread: task.isUnreadForMe,
        working,
        title: working ? `${label} · Work in progress` : label,
      });
    },
    extensions: <div className="flex flex-col gap-2 px-2">
      <PluginSlotOutlet errorBehavior="hidden" slotTypes={["sidebar", "sidebarPanel"]} context={{ companyId, companyPrefix: selectedCompany?.issuePrefix }} />
      <PluginLauncherOutlet errorBehavior="hidden" placementZones={["sidebar"]} context={{ companyId, companyPrefix: selectedCompany?.issuePrefix }} />
    </div>,
    loading: tasks.isPending || projectsLoading, complete: complete && !projectsLoading,
    stale: connected === false || !!eventError || tasks.isError || tasks.isRefetching,
    error: eventError ?? tasks.error?.message ?? projects.error?.message ?? projectOrder.error?.message ?? (savingCurrentProjectOrder && saveProjectOrder.isError ? "Could not save project order" : null) ?? (connected === false ? "Live updates disconnected" : null),
    rail: collapsed && !peeking, canManage,
    refresh: () => {
      setEventError(null);
      if (savingCurrentProjectOrder && saveProjectOrder.isError) saveProjectOrder.reset();
      void tasks.refetch();
      void projects.refetch();
      if (companyId && userId) void projectOrder.refetch();
    },
    createProject: () => scoped(() => { if (canManage) dialogs.openNewProject(); }),
    createTask: (projectId, parentId) => scoped(() => { if (canManage) dialogs.openNewIssue({ projectId, parentId, navigateOnCreate: true }); }),
    navigationMenu: options => createElement(NativeNavigationMenu, options),
    taskMenu: task => createElement(NativeTaskNavigationMenu, {
      key: `${companyId}:${task.id}`, task, tasks: rows, projects: orderedProjects,
      canManage, quickArchive: true, scope: complete && !parentIds.has(task.id) ? "leaf" : "subtree",
    }),
    projectMenu: project => createElement(NativeProjectNavigationMenu, { key: `${companyId}:${project.id}`, project, canManage }),
  };
}
