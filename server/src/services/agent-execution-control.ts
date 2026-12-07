import type { Db } from "@paperclipai/db";
import { agents, issues } from "@paperclipai/db";
import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import { forbidden } from "../errors.js";
import { assertCompanyAccess } from "../routes/authz.js";

type Agent = { id: string; companyId: string; reportsTo: string | null };
type Issue = { id: string; companyId: string; parentId: string | null; assigneeAgentId: string | null };

// Task delegation and the reporting tree are independent ways to establish a
// parent. Neither a role title nor a caller-supplied parent ID grants control.
export async function canControlAgentExecution(input: {
  actorAgentId: string;
  companyId: string;
  targetAgentId: string;
  issueId?: string | null;
  getAgent: (id: string) => Promise<Agent | null>;
  getIssue: (id: string) => Promise<Issue | null>;
}): Promise<boolean> {
  const actor = await input.getAgent(input.actorAgentId);
  const target = await input.getAgent(input.targetAgentId);
  if (!actor || !target || actor.companyId !== input.companyId || target.companyId !== input.companyId) return false;
  if (actor.id === target.id) return true;
  const visited = new Set<string>([target.id]);
  let parent = target.reportsTo;
  let manager = false;
  while (parent) {
    if (visited.has(parent) || visited.size >= 100) return false;
    visited.add(parent);
    const row = await input.getAgent(parent);
    if (!row || row.companyId !== input.companyId) return false;
    manager ||= row.id === actor.id;
    parent = row.reportsTo;
  }
  if (manager) return true;
  if (!input.issueId) return false;
  const issue = await input.getIssue(input.issueId);
  if (!issue || issue.companyId !== input.companyId || issue.assigneeAgentId !== target.id) return false;
  const ancestors = new Set<string>([issue.id]);
  let parentIssue = issue.parentId;
  let taskParent = false;
  while (parentIssue) {
    if (ancestors.has(parentIssue) || ancestors.size >= 100) return false;
    ancestors.add(parentIssue);
    const row = await input.getIssue(parentIssue);
    if (!row || row.companyId !== input.companyId) return false;
    taskParent ||= row.assigneeAgentId === actor.id;
    parentIssue = row.parentId;
  }
  return taskParent;
}

export async function assertAgentExecutionControl(
  db: Db,
  req: Request,
  target: { id: string; companyId: string },
  issueId?: string | null,
) {
  assertCompanyAccess(req, target.companyId);
  if (req.actor.type !== "agent" || !req.actor.agentId) throw forbidden("Agent execution control required");
  if (req.actor.agentId === target.id) return;
  const allowed = await canControlAgentExecution({
    actorAgentId: req.actor.agentId,
    companyId: target.companyId,
    targetAgentId: target.id,
    issueId,
    getAgent: async id => db.select({ id: agents.id, companyId: agents.companyId, reportsTo: agents.reportsTo })
      .from(agents).where(and(eq(agents.id, id), eq(agents.companyId, target.companyId))).then(rows => rows[0] ?? null),
    getIssue: async id => db.select({ id: issues.id, companyId: issues.companyId, parentId: issues.parentId, assigneeAgentId: issues.assigneeAgentId })
      .from(issues).where(and(eq(issues.id, id), eq(issues.companyId, target.companyId))).then(rows => rows[0] ?? null),
  });
  if (!allowed) throw forbidden("Only the agent or its reporting/task parent can continue its execution");
}
