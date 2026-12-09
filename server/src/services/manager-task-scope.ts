import { and, eq } from "drizzle-orm";
import { agents, issues, type Db } from "@paperclipai/db";

type Task = typeof issues.$inferSelect;
export type ReviewScope = Pick<Task, "id" | "companyId" | "status" | "assigneeAgentId" | "assigneeUserId" | "conversationAgentId"> & {
  ownerRole: string | null;
};

export async function getManagedTaskParent(db: Pick<Db, "select">, task: Pick<Task, "companyId" | "parentId" | "assigneeAgentId" | "originKind" | "conversationAgentId"> & Partial<Pick<Task, "hiddenAt" | "harnessKind">>): Promise<ReviewScope | null> {
  if (task.hiddenAt || task.harnessKind) return null;
  if (task.originKind !== "manual" || task.conversationAgentId || !task.parentId || !task.assigneeAgentId) return null;
  const [parent] = await db.select({
    id: issues.id,
    companyId: issues.companyId,
    status: issues.status,
    assigneeAgentId: issues.assigneeAgentId,
    assigneeUserId: issues.assigneeUserId,
    conversationAgentId: issues.conversationAgentId,
    ownerRole: agents.role,
  }).from(issues).leftJoin(agents, and(
    eq(agents.id, issues.assigneeAgentId),
    eq(agents.companyId, task.companyId),
  )).where(and(eq(issues.id, task.parentId), eq(issues.companyId, task.companyId)));
  if (!parent || parent.conversationAgentId) return null;
  const [worker] = await db.select({ id: agents.id }).from(agents).where(and(
    eq(agents.id, task.assigneeAgentId),
    eq(agents.companyId, task.companyId),
    eq(agents.role, "worker"),
  ));
  return worker ? parent : null;
}
