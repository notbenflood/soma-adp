import { and, eq, sql } from "drizzle-orm";
import { agents, issueAgentRolePins, issues, type Db } from "@paperclipai/db";

type Task = typeof issues.$inferSelect;
export type ReviewScope = Pick<Task, "id" | "companyId" | "status" | "assigneeAgentId" | "assigneeUserId" | "conversationAgentId"> & {
  ownerRole: string | null;
};

const assignedRole = sql<string | null>`coalesce(
  case when ${issueAgentRolePins.snapshot}->'version' = '1'::jsonb then ${issueAgentRolePins.snapshot}->>'role' end,
  ${agents.role}
)`;

export async function getManagedTaskParent(db: Pick<Db, "select">, task: Pick<Task, "id" | "companyId" | "parentId" | "assigneeAgentId" | "originKind" | "conversationAgentId"> & Partial<Pick<Task, "hiddenAt" | "harnessKind">>): Promise<ReviewScope | null> {
  if (task.hiddenAt || task.harnessKind) return null;
  if (task.originKind !== "manual" || task.conversationAgentId || !task.parentId || !task.assigneeAgentId) return null;
  const [parent] = await db.select({
    id: issues.id,
    companyId: issues.companyId,
    status: issues.status,
    assigneeAgentId: issues.assigneeAgentId,
    assigneeUserId: issues.assigneeUserId,
    conversationAgentId: issues.conversationAgentId,
    ownerRole: assignedRole,
  }).from(issues).leftJoin(agents, and(
    eq(agents.id, issues.assigneeAgentId),
    eq(agents.companyId, task.companyId),
  )).leftJoin(issueAgentRolePins, and(
    eq(issueAgentRolePins.issueId, issues.id),
    eq(issueAgentRolePins.companyId, issues.companyId),
    eq(issueAgentRolePins.agentId, agents.id),
  )).where(and(eq(issues.id, task.parentId), eq(issues.companyId, task.companyId)));
  if (!parent || parent.conversationAgentId) return null;
  const [worker] = await db.select({ id: agents.id }).from(agents).leftJoin(issueAgentRolePins, and(
    eq(issueAgentRolePins.issueId, task.id),
    eq(issueAgentRolePins.companyId, agents.companyId),
    eq(issueAgentRolePins.agentId, agents.id),
  )).where(and(
    eq(agents.id, task.assigneeAgentId),
    eq(agents.companyId, task.companyId),
    eq(assignedRole, "worker"),
  ));
  return worker ? parent : null;
}
