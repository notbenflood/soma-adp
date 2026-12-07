import { MOBILE_NEW_THREAD_PATH } from "@/lib/mobile-launch";
import { useNavigate } from "@/lib/router";
import { SidebarFrame, SidebarNavigation } from "./ContextualSidebarFrame";
import { useSidebarSectionOpen } from "../hooks/useSidebarSectionOpen";
import {
  CircleCheck,
  Target,
  LayoutDashboard,
  History,
  Search,
  SquarePen,
  Boxes,
  Repeat,
  Layers,
  GitBranch,
  Package,
  FolderOpen,
  Unplug,
  MessagesSquare,
  MessageCircle,
  LayoutGrid,
  Users,
} from "lucide-react";
import { type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { SidebarSection } from "./SidebarSection";
import { SidebarNavItem } from "./SidebarNavItem";
import { SidebarAgents } from "./SidebarAgents";
import { SidebarStarredProjects } from "./SidebarStarredProjects";
import { useAgentChatEnabled } from "@/hooks/useAgentChatEnabled";
import { SidebarRecentTasks } from "./SidebarRecentTasks";
import { useDialogActions } from "../context/DialogContext";
import { useCompany } from "../context/CompanyContext";
import { useSidebar } from "../context/SidebarContext";
import { heartbeatsApi } from "../api/heartbeats";
import { instanceSettingsApi } from "../api/instanceSettings";
import { queryKeys } from "../lib/queryKeys";
import { useInboxBadge } from "../hooks/useInboxBadge";
import { usePublishSharedQueryData, useSharedPollingQuery } from "../hooks/useSharedPolling";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn, SIDEBAR_RAIL_HIDDEN_LABEL } from "../lib/utils";
import { PluginSlotMount, useCompanyNavigationSlot, PluginSlotOutlet } from "@/plugins/slots";
import { PluginLauncherOutlet } from "@/plugins/launchers";
import { SidebarCompanyMenu } from "./SidebarCompanyMenu";
import { primarySidebarStyles } from "./primary-sidebar-styles";

export function Sidebar({ children, showCompanyMenu = true }: { children?: ReactNode; showCompanyMenu?: boolean }) {
  const { openNewIssue } = useDialogActions();
  const { enabled: agentChatEnabled } = useAgentChatEnabled();
  // Every labeled section is collapsible (persisted per company/user, default open) —
  // one policy across static nav groups and the data-driven sections.
  const { selectedCompanyId, selectedCompany } = useCompany();
  const [workOpen, setWorkOpen] = useSidebarSectionOpen("work", selectedCompanyId);
  const [organizationOpen, setOrganizationOpen] = useSidebarSectionOpen("organization", selectedCompanyId);
  const { collapsed, peeking, isMobile } = useSidebar();
  const navigate = useNavigate();

  const projectNavigation = (
    <>
      <SidebarNavItem to="/projects" label="Projects" icon={FolderOpen} />
      <SidebarStarredProjects />
    </>
  );
  const rail = collapsed && !peeking;
  const inboxBadge = useInboxBadge(selectedCompanyId);
  const { data: experimentalSettings } = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  const liveRunsQueryKey = queryKeys.liveRuns(selectedCompanyId!);
  const sharedLiveRuns = useSharedPollingQuery({
    companyId: selectedCompanyId,
    resourceKey: "live-runs",
    queryKey: liveRunsQueryKey,
    enabled: !!selectedCompanyId,
    // Event-sourced via LiveUpdatesProvider (GitHub issue 9627) + reconnect reconcile — no
    // interval poll needed. Polling here also re-armed React Query's timer on
    // every live-event cache write, a major source of steady-state churn.
    refetchInterval: false,
    leaderOnly: true,
  });
  const { data: liveRuns, dataUpdatedAt: liveRunsUpdatedAt } = useQuery({
    queryKey: liveRunsQueryKey,
    queryFn: () => heartbeatsApi.liveRunsForCompany(selectedCompanyId!),
    enabled: sharedLiveRuns.enabled,
    refetchInterval: sharedLiveRuns.refetchInterval,
  });
  usePublishSharedQueryData(sharedLiveRuns, liveRuns, liveRunsUpdatedAt);
  const liveRunCount = liveRuns?.length ?? 0;
  const liveIssueIds = new Set(
    (liveRuns ?? []).flatMap((run) => run.issueId ? [run.issueId] : []),
  );
  const chatRail = agentChatEnabled;
  const showWorkspacesLink = !chatRail && experimentalSettings?.enableIsolatedWorkspaces === true;
  const showStatusCards = experimentalSettings?.enableStatusCards === true;
  const goalsLinkPending = experimentalSettings === undefined;
  const showGoalsLink = experimentalSettings?.enableGoalsSidebarLink === true;
  const showCases = experimentalSettings?.enableCases === true;
  // Conference Room Chat flag (PAP-136/PAP-137): the Conference Room nav item
  // is a new surface, hidden entirely while the flag is off (same no-flash
  // pattern as showWorkspacesLink above).
  const conferenceRoomChatEnabled = experimentalSettings?.enableConferenceRoomChat === true;

  const navigationSlot = useCompanyNavigationSlot(selectedCompanyId);
  const pluginContext = {
    companyId: selectedCompanyId,
    companyPrefix: selectedCompany?.issuePrefix ?? null,
  };

  const stockNavigation = (
      <SidebarNavigation>
        <div className={primarySidebarStyles.group}>
          {/* New Task button aligned with nav items */}
          {(() => {
            const newTaskButton = (
              <button
                onClick={() => isMobile ? navigate(MOBILE_NEW_THREAD_PATH) : openNewIssue()}
                data-slot="icon-button"
                aria-label={rail ? "New Task" : undefined}
                className={cn(
                  "flex items-center gap-2.5 mx-2 rounded-lg px-2 py-1.5 pointer-coarse:py-1 text-(length:--text-compact) font-medium text-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                <SquarePen className="h-4 w-4 shrink-0" />
                <span className={rail ? SIDEBAR_RAIL_HIDDEN_LABEL : "truncate"}>New Task</span>
              </button>
            );
            return rail ? (
              <Tooltip>
                <TooltipTrigger asChild>{newTaskButton}</TooltipTrigger>
                <TooltipContent side="right">New Task</TooltipContent>
              </Tooltip>
            ) : (
              newTaskButton
            );
          })()}
          {/* Search moved out of the header so the workspace name keeps the
              width; a nav row also keeps search reachable from the
              collapsed rail, where the old header icon was dropped entirely.
              Cmd/Ctrl+K remains the keyboard path (command palette). */}
          <SidebarNavItem to="/search" label="Search" icon={Search} />
          <SidebarNavItem to="/dashboard" label="Dashboard" icon={LayoutDashboard} liveCount={liveRunCount} />
          {agentChatEnabled && !chatRail ? <SidebarNavItem to="/chats" label="Chat" icon={MessageCircle} /> : null}
          {showStatusCards ? (
            <SidebarNavItem to="/status" label="Status" icon={LayoutGrid} textBadge="beta" />
          ) : null}
          {conferenceRoomChatEnabled ? (
            <SidebarNavItem to="/board-chat" label="Conference Room" icon={MessagesSquare} />
          ) : null}
        </div>

        {isMobile ? projectNavigation : (
          <SidebarSection label="Work" collapsible={{ open: workOpen, onOpenChange: setWorkOpen }}>
            {/* Agent Chat: Chat leads the Work group as a single row — the
                agents you talk to live in the Chat surface's own secondary rail
                (ChatContextualSidebar), not in the primary nav. */}
            {chatRail ? (
              <SidebarNavItem to="/chats" label="Chat" icon={MessageCircle} />
            ) : null}
            {/* Combined Inbox + Task List: Inbox is a view inside Tasks, so the
                unread/failed-run badge rides on Tasks. */}
            {(
              <SidebarNavItem
                to="/issues"
                label="Tasks"
                icon={CircleCheck}
                badge={inboxBadge.inbox}
                badgeLabel="unread"
                badgeTone="default"
                alert={false}
              />
            )}
            {projectNavigation}
            <SidebarNavItem to="/routines" label="Routines" icon={Repeat} />
            <SidebarNavItem to="/artifacts" label="Artifacts" icon={Package} />
            {showCases ? (
              <SidebarNavItem to="/cases" label="Cases" icon={Layers} textBadge="beta" />
            ) : null}
            {showGoalsLink ? (
              <SidebarNavItem to="/goals" label="Goals" icon={Target} />
            ) : goalsLinkPending ? (
              <div
                data-testid="sidebar-goals-placeholder"
                className="h-8 pointer-coarse:h-7"
                aria-hidden="true"
              />
            ) : null}
            {showWorkspacesLink ? (
              <SidebarNavItem to="/workspaces" label="Workspaces" icon={GitBranch} />
            ) : null}
            <PluginSlotOutlet
              errorBehavior="hidden"
              slotTypes={["sidebar"]}
              context={pluginContext}
              className="flex flex-col gap-0.5"
              itemClassName="text-(length:--text-compact) font-medium"
              missingBehavior="placeholder"
            />
            <PluginLauncherOutlet
              errorBehavior="hidden"
              placementZones={["sidebar"]}
              context={pluginContext}
              className="flex flex-col gap-0.5"
              itemClassName="text-(length:--text-compact) font-medium"
            />
          </SidebarSection>
        )}

        {(
          <SidebarSection
            label="Org"
            collapsible={{ open: organizationOpen, onOpenChange: setOrganizationOpen }}
          >
            <SidebarNavItem to="/agents" label="Agents" icon={Users} />
            <SidebarNavItem to="/skills" label="Skills" icon={Boxes} />
            <SidebarNavItem to="/apps" label="Connectors" icon={Unplug} />
            <SidebarNavItem to="/activity" label="Audit" icon={History} />
          </SidebarSection>
        )}

        {children ?? (<SidebarAgents streamlined />)}

        {(
          <SidebarRecentTasks companyId={selectedCompanyId} liveIssueIds={liveIssueIds} />
        )}

        <PluginSlotOutlet
          errorBehavior="hidden"
          slotTypes={["sidebarPanel"]}
          context={pluginContext}
          className="flex flex-col gap-3"
          itemClassName="rounded-lg border border-border p-3"
          missingBehavior="placeholder"
        />
      </SidebarNavigation>
  );

  return (
    <SidebarFrame header={showCompanyMenu ? <SidebarCompanyMenu /> : undefined} className={primarySidebarStyles.surface}>
      {navigationSlot ? <PluginSlotMount slot={navigationSlot} context={pluginContext}
        className="min-h-0 flex-1 flex flex-col" fallback={stockNavigation} /> : stockNavigation}
    </SidebarFrame>
  );
}
