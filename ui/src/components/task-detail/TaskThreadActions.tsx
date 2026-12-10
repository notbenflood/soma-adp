import { useState } from "react";
import type { Project, SidebarIssue } from "@paperclipai/shared";
import { useAccountIdentity } from "@/api/companies-query";
import { useTaskNavigationFeed } from "@/hooks/useTaskNavigationFeed";
import { NativeTaskNavigationMenu } from "../TaskNavigationMenus";
import { TaskBrowserDialog } from "./TaskBrowserDialog";

export function TaskThreadActions({ task, projects, canManage, hasChildren }: {
  task: SidebarIssue;
  projects: Project[];
  canManage: boolean;
  hasChildren?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { userId, settled } = useAccountIdentity();
  const { rows, complete, query } = useTaskNavigationFeed(task.companyId, userId, open && canManage && settled);
  const hasSubtree = hasChildren === true || rows.some(row => row.parentId === task.id);
  const scope = hasSubtree || (!complete && hasChildren === undefined) ? "subtree" : "leaf";

  return (
    <div className="flex items-center gap-1">
      <TaskBrowserDialog companyId={task.companyId} issueId={task.id} />
      <NativeTaskNavigationMenu
        task={task}
        tasks={rows}
        projects={projects}
        canManage={canManage}
        scope={scope}
        triggerTabIndex={0}
        onOpenChange={setOpen}
        parentTasksLoading={open && canManage && !complete && !query.isError}
      />
    </div>
  );
}
