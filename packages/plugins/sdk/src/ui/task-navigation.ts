import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import type { SidebarIssue, Project } from "@paperclipai/shared";
import { getSdkUiRuntimeValue } from "./runtime.js";

/** Native navigation menu presentation; callbacks belong to the contributing view. */
export type NavigationMenuItem =
  | { kind: "action"; id: string; label: string; disabled?: boolean; onSelect(): void }
  | { kind: "separator"; id: string }
  | { kind: "submenu"; id: string; label: string; items: NavigationMenuItem[] };

/** Host-owned access checked navigation data and native task dialogs. */
export interface TaskNavigationModel {
  companyId: string | null;
  userId: string | null;
  tasks: SidebarIssue[];
  projects: Project[];
  /** @deprecated Kept for older bundled navigation views. */
  projectPins: string[];
  assignees: Record<string, string>;
  workItems: { label: string; href: string }[];
  extensions: ReactNode;
  navigation?: ReactNode;
  sectionHeader?(options: { count?: ReactNode; options?: ReactNode; collapsible?: boolean; label: string; open: boolean; onOpenChange(open: boolean): void; create?(): void }): ReactNode;
  projectDragArea?(children: ReactNode, projectIds?: string[]): ReactNode;
  projectRow?(project: Project, row: ReactElement<HTMLAttributes<HTMLDivElement>>): ReactNode;
  /** Persist a project’s position in the viewer’s saved sidebar order. */
  moveProject?(projectId: string, targetProjectId: string): void;
  projectCreate?(project: Project): ReactNode;
  projectIcon?(project: Project): ReactNode;
  /** Native status glyph with activity derived from the task's observed run. */
  taskStatusGlyph?(task: SidebarIssue, label: string): ReactNode;
  icon?(name: string, className?: string): ReactNode;
  loading: boolean;
  complete: boolean;
  stale: boolean;
  error: string | null;
  rail: boolean;
  canManage: boolean;
  refresh(): void;
  createProject(): void;
  createTask(projectId?: string, parentId?: string): void;
  navigationMenu?(options: { label: string; items: NavigationMenuItem[] }): ReactNode;
  taskMenu(task: SidebarIssue, personal?: { pinned: boolean; togglePin(): void }): ReactNode;
  projectMenu(project: Project, personal?: { pinned: boolean; togglePin(): void; moveUp?(): void; moveDown?(): void }): ReactNode;
}

export function useTaskNavigation(): TaskNavigationModel {
  return getSdkUiRuntimeValue<() => TaskNavigationModel>("useTaskNavigation")();
}
