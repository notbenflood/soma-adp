import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Shared height for collection search and create controls. */
export const COLLECTION_TOOLBAR_CONTROL_HEIGHT = "h-8";
export const COLLECTION_TOOLBAR_CREATE_CLASS = `${COLLECTION_TOOLBAR_CONTROL_HEIGHT} text-muted-foreground hover:text-foreground`;

export interface CollectionToolbarProps {
  /** Primary context such as tabs, a view title, or a result count. */
  context?: ReactNode;
  /** A canonical create/search cluster for task collection surfaces. */
  primary?: ReactNode;
  /** The collection's canonical search control. */
  search?: ReactNode;
  /** Filter, sort, column, density, and view controls. */
  controls?: ReactNode;
  /** Collection-specific actions such as create or bulk operations. */
  actions?: ReactNode;
  /** Optional second row for active-filter chips or selection feedback. */
  feedback?: ReactNode;
  className?: string;
  ariaLabel?: string;
  compact?: boolean;
}

/**
 * Presentation-only shell for list and board controls.
 *
 * State, queries, and control behavior stay with the consuming surface. Keeping
 * this component slot-based lets Inbox, Tasks, routine runs, and scoped task
 * lists share geometry without coupling their data models.
 * Canonical proposal composition reference: Components / Toolbars / Collection.
 */
export function CollectionToolbar({
  context,
  primary,
  search,
  controls,
  actions,
  feedback,
  className,
  ariaLabel = "Collection controls",
  compact = false,
}: CollectionToolbarProps) {
  return (
    <div
      data-slot="collection-toolbar"
      className={cn("flex flex-col gap-2", className)}
      role="toolbar"
      aria-label={ariaLabel}
    >
      <div className={cn("flex min-w-0 gap-2",compact?"flex-nowrap items-center":primary?"flex-wrap items-center":"flex-col sm:flex-row sm:items-center")}>
        {primary}
        {context ? (
          <div data-slot="collection-toolbar-context" className={cn("min-w-0", compact ? "flex-1" : "shrink-0",!primary && "order-2 sm:order-none")}>
            {context}
          </div>
        ) : null}
        {search ? (
          <div data-slot="collection-toolbar-search" className="order-1 min-w-0 flex-1 sm:order-none">
            {search}
          </div>
        ) : null}
        {(controls || actions) ? (
          <div className={cn("flex min-w-0 items-center gap-1",compact ? "shrink-0 flex-nowrap" : "flex-wrap",primary?"ml-auto":"order-3 sm:order-none sm:ml-auto sm:flex-nowrap")}>
            {controls ? (
              <div data-slot="collection-toolbar-controls" className={cn("flex min-w-0 items-center gap-1", compact ? "flex-nowrap" : "flex-wrap")}>
                {controls}
              </div>
            ) : null}
            {actions ? (
              <div data-slot="collection-toolbar-actions" className="flex shrink-0 items-center gap-1">
                {actions}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {feedback ? (
        <div data-slot="collection-toolbar-feedback" className="min-w-0">
          {feedback}
        </div>
      ) : null}
    </div>
  );
}
