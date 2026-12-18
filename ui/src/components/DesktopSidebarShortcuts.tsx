import { Link, matchPath, useActiveCompanyPrefix, useLocation } from "@/lib/router";
import { useCompany } from "@/context/CompanyContext";
import { useDialogActions } from "@/context/DialogContext";
import { useTaskNavigationAccess } from "@/hooks/useTaskNavigationAccess";
import { normalizeCompanyPrefix } from "@/lib/company-routes";
import { SIDEBAR_SCROLL_RESET_STATE } from "@/lib/navigation-scroll";
import { sidebarShortcuts } from "@/lib/sidebar-shortcuts";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { desktopSidebarFooterControl } from "./primary-sidebar-styles";

export function DesktopSidebarShortcuts({ projectNavigation }: { projectNavigation: boolean }) {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const { openNewIssue } = useDialogActions();
  const prefix = useActiveCompanyPrefix();
  const { pathname } = useLocation();
  const canManage = useTaskNavigationAccess(selectedCompanyId, projectNavigation);
  if (!selectedCompanyId || !prefix) return null;

  const canCreate = selectedCompany && prefix === normalizeCompanyPrefix(selectedCompany.issuePrefix)
    && (!projectNavigation || canManage);
  const { newTask, artifacts, audit, routines } = sidebarShortcuts;
  const destinations = [
    artifacts,
    { ...audit, href: projectNavigation ? audit.projectHref : audit.href },
    routines,
  ];
  const matches = (href: string) => matchPath({ path: `/${prefix}${href}`, end: false }, pathname);

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <span>
            <button
              type="button"
              aria-label={newTask.label}
              className={cn(desktopSidebarFooterControl, "disabled:opacity-50")}
              disabled={!canCreate}
              onClick={() => openNewIssue()}
            >
              <newTask.icon className="size-4" aria-hidden="true" />
            </button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{newTask.label}</TooltipContent>
      </Tooltip>
      {destinations.map(({ label, icon: Icon, href }) => {
        const isAudit = href === audit.href || href === audit.projectHref;
        const active = matches(href) || (isAudit && (matches(audit.href) || matches(audit.projectHref)));
        return (
          <Tooltip key={href}>
            <TooltipTrigger asChild>
              <Link
                to={href}
                state={SIDEBAR_SCROLL_RESET_STATE}
                aria-label={label}
                aria-current={active ? "page" : undefined}
                className={cn(desktopSidebarFooterControl, active && "bg-sidebar-accent text-sidebar-accent-foreground")}
              >
                <Icon className="size-4" aria-hidden="true" />
              </Link>
            </TooltipTrigger>
            <TooltipContent side="top">{label}</TooltipContent>
          </Tooltip>
        );
      })}
    </>
  );
}
