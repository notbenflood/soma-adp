import { MobileThreadHeader } from "./MobileThreadHeader";
import { BREADCRUMB_HEADING_CLASS } from "./breadcrumb-heading";
import { Link, useLocation } from "@/lib/router";
import { Menu, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import type { BreadcrumbPanelControl } from "../context/BreadcrumbContext";
import { useSidebar } from "../context/SidebarContext";
import { useCompany } from "../context/CompanyContext";
import { usePanel } from "../context/PanelContext";
import { Button } from "@/components/ui/button";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Fragment, useMemo, type ReactNode } from "react";
import { PluginSlotOutlet, usePluginSlots } from "@/plugins/slots";
import { PluginLauncherOutlet, usePluginLaunchers } from "@/plugins/launchers";
import { cn } from "../lib/utils";
import { MOBILE_SETTINGS_PATH } from "../lib/shell-navigation";
import { MobileSettingsBackLink } from "./MobileSettingsBackLink";

type GlobalToolbarContext = { companyId: string | null; companyPrefix: string | null };

/** Task identifier rendered in gray monospace beside its breadcrumb label. */
function CrumbIdentifier({ identifier }: { identifier?: string }) {
  if (!identifier) return null;
  return (
    <span data-slot="task-title-identifier" className="shrink-0 font-mono text-(length:--text-micro) text-muted-foreground">
      {identifier}
    </span>
  );
}

function GlobalToolbar({
  context,
  pageToolbar,
}: {
  context: GlobalToolbarContext;
  pageToolbar?: ReactNode;
}) {
  const { slots } = usePluginSlots({ slotTypes: ["globalToolbarButton"], companyId: context.companyId });
  const { launchers } = usePluginLaunchers({ placementZones: ["globalToolbarButton"], companyId: context.companyId, enabled: !!context.companyId });
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1 pl-2 empty:hidden">
      {pageToolbar}
      {slots.length > 0 ? (
        <PluginSlotOutlet slotTypes={["globalToolbarButton"]} context={context} className="flex items-center gap-1" />
      ) : null}
      {launchers.length > 0 ? (
        <PluginLauncherOutlet placementZones={["globalToolbarButton"]} context={context} className="flex items-center gap-1" />
      ) : null}
    </div>
  );
}

function DesktopPropertiesToggle({ open, onToggle }: BreadcrumbPanelControl) {
  const label = open ? "Hide properties" : "Show properties";
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="size-9 shrink-0 text-muted-foreground"
      onClick={onToggle}
      aria-label={label}
      title={label}
    >
      {open ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
    </Button>
  );
}

export function DesktopTaskHeaderDetails({ title, identifier, status, actions, properties }: {
  title: string;
  identifier?: string;
  status?: ReactNode;
  actions?: ReactNode;
  properties: BreadcrumbPanelControl;
}) {
  const { selectedCompanyId, selectedCompany } = useCompany();
  return (
    <>
      <GlobalToolbar context={{ companyId: selectedCompanyId ?? null, companyPrefix: selectedCompany?.issuePrefix ?? null }} />
      <h1 className="flex min-w-0 max-w-1/3 items-baseline gap-1.5 text-sm @max-xs/task-header:max-w-none @max-xs/task-header:shrink-0" title={title}>
        {status ? <span className="flex shrink-0 self-center">{status}</span> : null}
        <span className="min-w-0 truncate @max-xs/task-header:sr-only">{title}</span>
        <CrumbIdentifier identifier={identifier} />
      </h1>
      <div className="flex shrink-0 items-center gap-1">
        {actions}
        <DesktopPropertiesToggle {...properties} />
      </div>
    </>
  );
}

export function BreadcrumbBar({ taskDetailLayout = false, mobileSettingsDetail = false }: {
  taskDetailLayout?: boolean;
  mobileSettingsDetail?: boolean;
}) {
  const {
    breadcrumbs,
    breadcrumbHeader,
    breadcrumbToolbar,
    breadcrumbPanelControl,
    mobileToolbar,
  } = useBreadcrumbs();
  const location = useLocation();
  const { toggleSidebar, isMobile } = useSidebar();
  const { panelVisible, togglePanelVisible } = usePanel();
  const { selectedCompanyId, selectedCompany } = useCompany();
  const taskPanelOpen = breadcrumbPanelControl?.open ?? panelVisible;
  const toggleTaskPanel = breadcrumbPanelControl?.onToggle ?? togglePanelVisible;

  const globalToolbarSlotContext = useMemo(
    () => ({
      companyId: selectedCompanyId ?? null,
      companyPrefix: selectedCompany?.issuePrefix ?? null,
    }),
    [selectedCompanyId, selectedCompany?.issuePrefix],
  );

  const globalToolbarSlots = (
    <GlobalToolbar
      context={globalToolbarSlotContext}
      pageToolbar={isMobile || taskDetailLayout ? null : breadcrumbToolbar}
    />
  );

  const customHeader = breadcrumbHeader && breadcrumbHeader.companyId === selectedCompanyId && breadcrumbHeader.pathname === location.pathname
    ? breadcrumbHeader.node
    : null;

  if (isMobile) {
    const sidebarButton = mobileSettingsDetail ? (
      <MobileSettingsBackLink to={MOBILE_SETTINGS_PATH} parent="settings" />
    ) : (
      <Button variant="ghost" size="icon" className="size-11 shrink-0" onClick={toggleSidebar} aria-label="Open sidebar">
        <Menu className="size-5" />
      </Button>
    );
    if (mobileToolbar) return <MobileThreadHeader>{sidebarButton}{mobileToolbar}</MobileThreadHeader>;

    const currentCrumb = breadcrumbs.at(-1);
    return (
      <MobileThreadHeader>
        {sidebarButton}
        {customHeader ?? (currentCrumb ? (
          <h1 className="flex min-w-0 flex-1 items-baseline gap-1.5 text-sm font-medium">
            {currentCrumb.leading ? <span className="flex shrink-0 items-center self-center">{currentCrumb.leading}</span> : null}
            <span className="min-w-0 truncate" title={currentCrumb.label}>{currentCrumb.label}</span>
            <CrumbIdentifier identifier={currentCrumb.identifier} />
          </h1>
        ) : null)}
        {globalToolbarSlots}
        {breadcrumbPanelControl ? (
          <Button variant="ghost" size="icon" className="size-11 shrink-0"
            onClick={toggleTaskPanel} aria-label={taskPanelOpen ? "Hide properties" : "Show properties"}
            title={taskPanelOpen ? "Hide properties" : "Show properties"}>
            {taskPanelOpen ? <PanelRightClose className="size-5" /> : <PanelRightOpen className="size-5" />}
          </Button>
        ) : null}
      </MobileThreadHeader>
    );
  }

  if (customHeader) {
    return <div data-slot="breadcrumb-project-header" className="min-h-(--sz-60px) shrink-0 flex items-center border-b border-border px-4 py-1 md:px-6">
      {customHeader}{globalToolbarSlots}
    </div>;
  }

  if (breadcrumbs.length === 0) {
    return (
      <div className="h-(--sz-60px) shrink-0 flex items-center justify-end border-b border-border px-4 md:px-6">
        {globalToolbarSlots}
      </div>
    );
  }

  const breadcrumbTrail = (
    <div className="min-w-0 overflow-hidden flex-1">
      <Breadcrumb className="min-w-0 overflow-hidden">
        <BreadcrumbList className="flex-nowrap">
          {breadcrumbs.map((crumb, i) => {
            const isLast = i === breadcrumbs.length - 1;
            return (
              <Fragment key={i}>
                {i > 0 && <BreadcrumbSeparator />}
                <BreadcrumbItem className={isLast ? "min-w-0" : "shrink-0"}>
                  {isLast || !crumb.href ? (
                    crumb.leading || crumb.identifier ? (
                      <BreadcrumbPage className={cn("flex min-w-0 gap-1.5", crumb.trailing ? "items-center" : "items-baseline")}>
                        {crumb.leading && (
                          <span className="flex shrink-0 items-center self-center">{crumb.leading}</span>
                        )}
                        {!taskDetailLayout ? <CrumbIdentifier identifier={crumb.identifier} /> : null}
                        <span className="min-w-0 truncate">{crumb.label}</span>
                        {taskDetailLayout && isLast ? <CrumbIdentifier identifier={crumb.identifier} /> : null}
                      </BreadcrumbPage>
                    ) : (
                      <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>
                    )
                  ) : (
                    <BreadcrumbLink asChild>
                      {crumb.leading || crumb.identifier ? (
                        <Link
                          to={crumb.href} onClick={crumb.onClick}
                          className={cn(
                            "flex min-w-0 items-baseline gap-1.5",
                            i === 0 && "font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {crumb.leading && (
                            <span className="flex shrink-0 items-center self-center">{crumb.leading}</span>
                          )}
                          {!taskDetailLayout ? <CrumbIdentifier identifier={crumb.identifier} /> : null}
                          <span className="min-w-0 truncate">{crumb.label}</span>
                          {taskDetailLayout && isLast ? <CrumbIdentifier identifier={crumb.identifier} /> : null}
                        </Link>
                      ) : (
                        <Link
                          to={crumb.href} onClick={crumb.onClick}
                          className={cn(
                            "min-w-0 truncate",
                            i === 0 && "font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {crumb.label}
                        </Link>
                      )}
                    </BreadcrumbLink>
                  )}
                  {crumb.trailing && <span className="flex shrink-0 items-center">{crumb.trailing}</span>}
                </BreadcrumbItem>
              </Fragment>
            );
          })}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );

  // Task details use the same breadcrumb typography even with one item.
  // Other single-crumb pages keep their existing page-title presentation.
  if (breadcrumbs.length === 1 && !taskDetailLayout) {
    return (
      <div className="h-(--sz-60px) shrink-0 flex items-center border-b border-border px-4 md:px-6">
        <div className="min-w-0 overflow-hidden flex-1">
          {breadcrumbs[0].leading || breadcrumbs[0].identifier ? (
            <h1 className={`flex items-baseline gap-1.5 ${BREADCRUMB_HEADING_CLASS}`}>
              {breadcrumbs[0].leading && (
                <span className="flex shrink-0 items-center self-center">{breadcrumbs[0].leading}</span>
              )}
              <CrumbIdentifier identifier={breadcrumbs[0].identifier} />
              <span className="truncate">{breadcrumbs[0].label}</span>
            </h1>
          ) : (
            <h1 className={`${BREADCRUMB_HEADING_CLASS} truncate`}>
              {breadcrumbs[0].label}
            </h1>
          )}
        </div>
        {globalToolbarSlots}
      </div>
    );
  }

  // Multiple breadcrumbs = breadcrumb trail
  return (
    <div
      className={cn(
        "relative shrink-0 flex items-center border-b border-border",
        taskDetailLayout ? "h-(--side-panel-header-height)" : "h-(--sz-60px)",
        "px-4 md:px-6",
      )}
    >
      {breadcrumbTrail}
      {globalToolbarSlots}
      {taskDetailLayout ? (
        <div className="ml-5 flex shrink-0 items-center gap-1">
          {breadcrumbToolbar}
          <DesktopPropertiesToggle open={taskPanelOpen} onToggle={toggleTaskPanel} />
        </div>
      ) : null}
    </div>
  );
}
