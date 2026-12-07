import type { SidebarIssue } from "@paperclipai/shared";
export type NavigationPage = { rows: SidebarIssue[]; next: string | undefined };
/** Fresh access-checked subset replaces requested rows; absent IDs are removed without disturbing page cursors. */
export function reconcileNavigationPages(pages: NavigationPage[], requestedIds: readonly string[], fresh: SidebarIssue[]): NavigationPage[] {
  const requested = new Set(requestedIds), replacements = new Map(fresh.map(row => [row.id, row]));
  const seen = new Set(pages.flatMap(page => page.rows.map(row => row.id)));
  const additions = fresh.filter(row => !seen.has(row.id));
  return pages.map((page, index) => ({ ...page,
    rows: [...(index === 0 ? additions : []), ...page.rows.flatMap(row => requested.has(row.id) ? replacements.has(row.id) ? [replacements.get(row.id)!] : [] : [row])],
  }));
}

/** Structural changes can affect descendants which have no separate activity event. */
export function navigationScopeChanged(payload: Record<string, unknown>): boolean {
  const action = typeof payload.action === "string" ? payload.action : "";
  if (payload.entityType === "project" || /(?:access|membership|member|permission|privacy|visibility|tree_hold)/.test(action)) return true;
  const details = payload.details && typeof payload.details === "object" ? payload.details as Record<string, unknown> : {};
  const changes = details.changes && typeof details.changes === "object" ? details.changes as Record<string, unknown> : {};
  return payload.entityType === "issue" && (["parentId", "projectId", "visibility", "hiddenAt"].some(field => field in details || field in changes) || details.status === "cancelled");
}
