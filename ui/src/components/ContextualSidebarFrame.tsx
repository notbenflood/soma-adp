import { ChevronLeft, type LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useCompany } from "@/context/CompanyContext";
import { useNavigate } from "@/lib/router";
import {
  readContextualSidebarOrigin,
  type ContextualSidebarSurface,
} from "@/lib/shell-navigation";
import { cn } from "@/lib/utils";
import { SidebarNavExpandedProvider } from "./SidebarNavItem";
import { primarySidebarStyles } from "./primary-sidebar-styles";

/** One native container/header owner for app and Settings navigation. */
export function SidebarFrame({ header, expanded = false, surface, className, children }: {
  header?: ReactNode;
  expanded?: boolean;
  surface?: ContextualSidebarSurface;
  className?: string;
  children: ReactNode;
}) {
  const content = (
    <aside data-sidebar-layer="base" data-contextual-sidebar={surface}
      className={cn("flex h-full min-h-0 w-full flex-col", className)}>
      {header ? <div data-sidebar-frame-header="" className={primarySidebarStyles.header}>{header}</div> : null}
      {children}
    </aside>
  );
  return expanded ? <SidebarNavExpandedProvider>{content}</SidebarNavExpandedProvider> : content;
}

export function SidebarNavigation({ className, ...props }: ComponentProps<"nav">) {
  return <nav className={cn(primarySidebarStyles.nav, className)} {...props} />;
}

export function ContextualSidebarFrame({
  surface,
  title,
  icon: Icon,
  fallbackTo = "/dashboard",
  showHeader = true,
  className,
  children,
}: {
  surface: ContextualSidebarSurface;
  title: string;
  icon?: LucideIcon;
  fallbackTo?: string;
  showHeader?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const { selectedCompany } = useCompany();

  function goBack() {
    navigate(readContextualSidebarOrigin({
      surface,
      companyPrefix: selectedCompany?.issuePrefix,
      fallbackTo,
    }));
  }

  return (
    <SidebarFrame expanded surface={surface} className={cn("bg-muted", className)}>
        {showHeader ? (
          <div className="flex shrink-0 flex-col gap-1 px-3 py-3">
            <button
              type="button"
              onClick={goBack}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Back from ${title}`}
            >
              <ChevronLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{selectedCompany?.name ?? "Organization"}</span>
            </button>
            <div className="flex min-w-0 items-center gap-2 px-2 py-1">
              {Icon ? <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-foreground">{title}</span>
            </div>
          </div>
        ) : null}
        {children}
    </SidebarFrame>
  );
}
