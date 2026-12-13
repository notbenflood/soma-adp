import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect, useRef } from "react";
import {
  Activity,
  BadgeDollarSign,
  BookOpenText,
  History,
  KeyRound,
  Library,
  MessageSquare,
  PlayCircle,
  ReceiptText,
  Settings2,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { usePluginSlots } from "@/plugins/slots";
import { agentsApi } from "@/api/agents";
import { useCompany } from "@/context/CompanyContext";
import { queryKeys } from "@/lib/queryKeys";
import { useLocation } from "@/lib/router";
import { ContextualSidebarFrame } from "./ContextualSidebarFrame";
import { SidebarNavExpandedProvider, SidebarNavItem } from "./SidebarNavItem";
import { contextualSidebarStyles } from "./contextual-sidebar-styles";
import {
  AGENT_DETAIL_NAVIGATION,
  agentDetailHref,
  agentScopedAuditHref,
  type AgentLocalDetailView,
} from "@/pages/agent-detail-navigation";

const localIcons = {
  overview: Sparkles,
  instructions: BookOpenText,
  skills: Library,
  runtime: Settings2,
  secrets: ShieldCheck,
  tools: Wrench,
  channels: MessageSquare,
  permissions: ShieldCheck,
  "api-keys": KeyRound,
  revisions: History,
} satisfies Record<AgentLocalDetailView, typeof Sparkles>;

const auditItems = [
  { section: "activity", label: "Activity", icon: Activity },
  { section: "runs", label: "Runs", icon: PlayCircle },
  { section: "costs", label: "Costs", icon: ReceiptText },
  { section: "budgets", label: "Budgets", icon: BadgeDollarSign },
] as const;

export function AgentContextualSidebar({
  agentRef,
  agentId,
  agentName,
  inline = false,
  labels = { secrets: "Secrets & variables" },
}: {
  agentRef: string;
  agentId?: string;
  agentName?: string;
  inline?: boolean;
  labels?: Partial<Record<AgentLocalDetailView, string>>;
}) {
  const { selectedCompanyId } = useCompany();
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const shouldResolveAgent = !agentId || !agentName;
  const { data: resolvedAgent } = useQuery({
    queryKey: [...queryKeys.agents.detail(agentRef), selectedCompanyId ?? null, "contextual-sidebar"],
    queryFn: () => agentsApi.get(agentRef, selectedCompanyId ?? undefined),
    enabled: shouldResolveAgent && Boolean(agentRef && selectedCompanyId),
  });
  const resolvedId = agentId ?? resolvedAgent?.id;
  const { slots: pluginTabs } = usePluginSlots({ slotTypes: ["detailTab"], entityType: "agent", companyId: resolvedAgent?.companyId ?? selectedCompanyId, enabled: Boolean(resolvedId) });
  const resolvedName = agentName ?? resolvedAgent?.name ?? "Agent";

  useLayoutEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector('[aria-current="page"]');
    if (!nav || !current) return;
    const navBounds = nav.getBoundingClientRect();
    const linkBounds = current.getBoundingClientRect();
    if (linkBounds.left < navBounds.left || linkBounds.right > navBounds.right) {
      // Center an offscreen section so neighboring links are visible on either side.
      nav.scrollLeft += linkBounds.left - navBounds.left + (linkBounds.width - navBounds.width) / 2;
    }
  }, [inline, pathname, resolvedId, pluginTabs.length]);

  const sections = AGENT_DETAIL_NAVIGATION.map((section) => ({
    label: section.label,
    items: section.items.map((item) => ({
      to: agentDetailHref(agentRef, item.value),
      label: labels?.[item.value] ?? item.label,
      icon: localIcons[item.value],
    })),
  }));
  if (pluginTabs.length > 0) {
    sections.push({
      label: "Apps",
      items: pluginTabs.map((slot) => ({
        to: `/agents/${encodeURIComponent(agentRef)}/${encodeURIComponent(`plugin:${slot.pluginKey}:${slot.id}`)}`,
        label: slot.displayName,
        icon: Wrench,
      })),
    });
  }
  if (resolvedId || !inline) {
    sections.push({
      label: "Audit",
      items: resolvedId ? auditItems.map((item) => ({
        to: agentScopedAuditHref(resolvedId, item.section),
        label: item.label,
        icon: item.icon,
      })) : [],
    });
  }

  const navigation = (
    <nav
      ref={inline ? navRef : undefined}
      aria-label={`${resolvedName} navigation`}
      data-slot="contextual-sidebar-nav"
      data-mobile-agent-sections={inline ? "" : undefined}
      className={inline
        ? "flex min-w-0 items-center divide-x divide-border overflow-x-auto border-b border-border px-4 py-1 scrollbar-auto-hide"
        : contextualSidebarStyles.nav}
    >
      {sections.map((section) => (
        <div
          key={section.label}
          data-slot="contextual-sidebar-section"
          className={inline ? "shrink-0 px-2 first:pl-0 last:pr-0" : contextualSidebarStyles.section}
        >
          <p
            data-slot="contextual-sidebar-section-label"
            className={inline ? "sr-only" : contextualSidebarStyles.sectionLabel}
          >
            {section.label}
          </p>
          <div data-slot="contextual-sidebar-group" className={inline ? "flex gap-1" : contextualSidebarStyles.group}>
            {section.items.map((item) => (
              <SidebarNavItem
                key={item.to}
                to={item.to}
                label={item.label}
                icon={item.icon}
                className={inline ? "mx-0 min-h-11 shrink-0 gap-2 whitespace-nowrap px-3" : undefined}
              />
            ))}
            {section.items.length === 0 ? <p className="px-2 py-1.5 text-xs text-muted-foreground">Loading audit links…</p> : null}
          </div>
        </div>
      ))}
    </nav>
  );

  return inline ? (
    <SidebarNavExpandedProvider>{navigation}</SidebarNavExpandedProvider>
  ) : (
    <ContextualSidebarFrame
      surface="agent"
      title={resolvedName}
      fallbackTo="/agents/all"
      showHeader={false}
      className="border-r border-border bg-background"
    >
      {navigation}
    </ContextualSidebarFrame>
  );
}
