import { useSettingsReturnLocation } from "@/hooks/useSettingsReturnLocation";
import { PROJECT_TASK_SETTINGS_DESTINATIONS } from "@/lib/project-task-navigation";
import { useCompanyNavigationSlot } from "@/plugins/slots";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Archive,
  Cpu,
  Download,
  FlaskConical,
  KeyRound,
  Link2,
  MessageSquare,
  MonitorCog,
  Palette,
  Puzzle,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  UserRoundPen,
  Users,
} from "lucide-react";
import type { PluginRecord } from "@paperclipai/shared";
import { sidebarBadgesApi } from "@/api/sidebarBadges";
import { pluginsApi } from "@/api/plugins";
import { ApiError } from "@/api/client";
import { Navigate, NavLink } from "@/lib/router";
import { INSTANCE_SETTINGS_PATH_PREFIX } from "@/lib/instance-settings";
import { MOBILE_SIDEBAR_PARAM } from "@/lib/mobile-launch";
import { SIDEBAR_SCROLL_RESET_STATE } from "@/lib/navigation-scroll";
import { queryKeys } from "@/lib/queryKeys";
import { useCompany } from "@/context/CompanyContext";
import { useSidebar } from "@/context/SidebarContext";
import { useCloudInstance } from "@/hooks/useCloudInstance";
import { useHiddenSettings } from "@/hooks/useHiddenSettings";
import { usePluginSlots } from "@/plugins/slots";
import { SidebarNavItem } from "./SidebarNavItem";
import { SidebarFrame, SidebarNavigation } from "./ContextualSidebarFrame";
import { primarySidebarStyles } from "./primary-sidebar-styles";
import { MobileSettingsBackLink } from "./MobileSettingsBackLink";
import { MobileThreadHeader } from "./MobileThreadHeader";

/**
 * Sandbox-provider-only plugins (e.g. E2B, exe.dev, Modal) have no per-plugin
 * settings page, so a sidebar entry would lead nowhere useful. Filter them out
 * here. Plugins that mix a sandbox provider with other contributions still
 * appear.
 */
function isSandboxProviderOnly(plugin: PluginRecord): boolean {
  const drivers = plugin.manifestJson.environmentDrivers ?? [];
  if (drivers.length === 0) return false;
  return drivers.every((d) => d.kind === "sandbox_provider");
}

export function MobileSettingsNavigation() {
  const { isMobile } = useSidebar();
  return isMobile ? <CompanySettingsSidebar asPage /> : <Navigate to="/company/settings" replace />;
}

export function CompanySettingsSidebar({ asPage = false }: { asPage?: boolean }) {
  const { selectedCompanyId } = useCompany();
  const navigationSlot = useCompanyNavigationSlot(selectedCompanyId);
  const returnLocation = useSettingsReturnLocation(Boolean(navigationSlot));
  const { hidden: hiddenSettings } = useHiddenSettings();
  const showPage = (pageKey: string) => !hiddenSettings.has(pageKey);
  const showPlugins = showPage("instance.plugins");
  // Import is floored server-side on cloud-managed instances (403 cloud_managed), so the
  // nav entry is hidden rather than dead-ending. Export stays available.
  const isCloud = Boolean(useCloudInstance());
  const { slots: companySettingsPluginSlots } = usePluginSlots({
    slotTypes: ["companySettingsPage"],
    companyId: selectedCompanyId,
    enabled: !!selectedCompanyId,
  });
  const { data: badges } = useQuery({
    queryKey: selectedCompanyId
      ? queryKeys.sidebarBadges(selectedCompanyId)
      : ["sidebar-badges", "__disabled__"] as const,
    queryFn: async () => {
      try {
        return await sidebarBadgesApi.get(selectedCompanyId!);
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          return null;
        }
        throw error;
      }
    },
    enabled: !!selectedCompanyId,
    retry: false,
    refetchInterval: 15_000,
  });
  const { data: plugins } = useQuery({
    queryKey: queryKeys.plugins.all,
    queryFn: () => pluginsApi.list(),
    // The listing only feeds the per-plugin subtree below; skip it when the
    // operator hides the Plugins surface.
    enabled: showPlugins,
  });
  const sidebarPlugins = (plugins ?? []).filter((plugin) => !isSandboxProviderOnly(plugin));

  const backToApp = returnLocation();
  const sidebarLocation = asPage ? new URL(backToApp, window.location.origin) : null;
  sidebarLocation?.searchParams.set(MOBILE_SIDEBAR_PARAM, "1");
  const detailState = asPage ? { mobileSettingsParent: "settings" } : undefined;

  return (
    <SidebarFrame expanded surface="settings" className={primarySidebarStyles.surface}
      header={asPage ? undefined : <SidebarNavItem to={backToApp} label="Back to app" icon={ArrowLeft} className={primarySidebarStyles.headerAction} />}>
      {sidebarLocation ? (
        <MobileThreadHeader>
          <MobileSettingsBackLink to={`${sidebarLocation.pathname}${sidebarLocation.search}${sidebarLocation.hash}`} parent="sidebar" />
          <h1 className="truncate text-sm font-medium">Settings</h1>
        </MobileThreadHeader>
      ) : null}
      <SidebarNavigation aria-label="Settings" data-slot="contextual-sidebar-nav" className={asPage ? "pb-(--sz-safe-bottom) [&_a]:min-h-11" : undefined}>
        <div data-slot="contextual-sidebar-group" className={primarySidebarStyles.group}>
          <SidebarNavItem state={detailState} to="/company/settings" label="General" icon={SlidersHorizontal} end />
          <SidebarNavItem state={detailState} to="/company/settings/appearance" label="Appearance" icon={Palette} end />
          <SidebarNavItem state={detailState} to="/company/settings/chat" label="Chat" icon={MessageSquare} end />
          {navigationSlot ? PROJECT_TASK_SETTINGS_DESTINATIONS.map(item => <SidebarNavItem state={detailState} key={item.value} to={item.href} label={item.label} icon={item.icon} end />) : null}
          <SidebarNavItem state={detailState} to="/company/settings/archived-chats" label="Archived chats" icon={Archive} end />
          {showPage("instance.profile") && (
            <SidebarNavItem state={detailState}
              to={`${INSTANCE_SETTINGS_PATH_PREFIX}/profile`}
              label="Profile"
              icon={UserRoundPen}
              end
            />
          )}
          {showPage("company.members") && (
            <SidebarNavItem state={detailState}
              to="/company/settings/members"
              label="Members"
              icon={Users}
              badge={badges?.joinRequests ?? 0}
              end
            />
          )}
          <SidebarNavItem state={detailState} to="/company/settings/agent-roles" label="Agent Roles" icon={ShieldCheck} end />
          {companySettingsPluginSlots
            .filter((slot) => slot.routePath)
            .map((slot) => (
              <SidebarNavItem state={detailState}
                key={`${slot.pluginKey}:${slot.id}`}
                to={`/company/settings/${slot.routePath}`}
                label={slot.displayName}
                icon={Puzzle}
                end
              />
            ))}
          {showPage("company.secrets") && (
            <SidebarNavItem state={detailState} to="/company/settings/secrets" label="Secrets" icon={KeyRound} end />
          )}
          {showPage("instance.environments") && (
            <SidebarNavItem state={detailState}
              to={`${INSTANCE_SETTINGS_PATH_PREFIX}/environments`}
              label="Environments"
              icon={MonitorCog}
              end
            />
          )}
          <SidebarNavItem state={detailState} to="/company/settings/connections" label="Connections" icon={Link2} end />
          {showPage("instance.access") && (
            <SidebarNavItem state={detailState}
              to={`${INSTANCE_SETTINGS_PATH_PREFIX}/access`}
              label="Access"
              icon={Shield}
              end
            />
          )}
          {showPage("company.export") && (
            <SidebarNavItem state={detailState} to="/company/export" label="Export" icon={Download} />
          )}
          {!isCloud && showPage("company.import") && (
            <SidebarNavItem state={detailState} to="/company/import" label="Import" icon={Upload} end />
          )}
          {showPage("instance.experimental") && (
            <SidebarNavItem state={detailState}
              to={`${INSTANCE_SETTINGS_PATH_PREFIX}/experimental`}
              label="Experimental"
              icon={FlaskConical}
            />
          )}
          {showPlugins && (
            <SidebarNavItem state={detailState}
              to={`${INSTANCE_SETTINGS_PATH_PREFIX}/plugins`}
              label="Plugins"
              icon={Puzzle}
            />
          )}
          {showPlugins && sidebarPlugins.length > 0 ? (
            <div className="ml-4 mt-1 flex flex-col gap-0.5 border-l border-border/70 pl-3">
              {sidebarPlugins.map((plugin) => (
                <NavLink
                  key={plugin.id}
                  to={`${INSTANCE_SETTINGS_PATH_PREFIX}/plugins/${plugin.id}`}
                  state={detailState ? { ...SIDEBAR_SCROLL_RESET_STATE, ...detailState } : SIDEBAR_SCROLL_RESET_STATE}
                  className={({ isActive }) =>
                    [
                      "rounded-md px-2 py-1.5 text-xs transition-colors",
                      isActive
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    ].join(" ")
                  }
                >
                  {plugin.manifestJson.displayName ?? plugin.packageName}
                </NavLink>
              ))}
            </div>
          ) : null}
          {showPage("instance.adapters") && (
            <SidebarNavItem state={detailState}
              to={`${INSTANCE_SETTINGS_PATH_PREFIX}/adapters`}
              label="Adapters"
              icon={Cpu}
            />
          )}
        </div>
      </SidebarNavigation>
    </SidebarFrame>
  );
}
