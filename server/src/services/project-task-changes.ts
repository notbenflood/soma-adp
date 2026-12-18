import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  agents, agentWakeupRequests, approvals, authUsers, companies, companyMemberships,
  heartbeatRuns, issueApprovals, issues, issueThreadInteractions, issueWatchdogs, projects, type Db,
} from "@soma-adp/db";
import {
  proposeProjectTaskChangesSchema, type RequestConfirmationPayload,
} from "@soma-adp/shared";
import { type z } from "zod";
import { conflict, forbidden, notFound, unprocessable } from "../errors.js";
import { persistActivity, type ActivityPublication } from "./activity-log.js";
import { authorizationService, type AuthorizationActor } from "./authorization.js";
import { issueService } from "./issues.js";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Scope = { id: string; companyId: string };
type Change = z.output<typeof proposeProjectTaskChangesSchema>["changes"][number];
type FrozenProposal = NonNullable<RequestConfirmationPayload["projectTaskChanges"]>;
type NativeBoardSource = "session" | "cloud_tenant";
const proposalLifetimeMs = 24 * 60 * 60 * 1000;

export function assertAgentTaskCreationIsChild(parentId: string | null | undefined) {
  if (!parentId) throw forbidden("Agent creation of top-level tasks requires a CEO project task proposal and the requesting human's approval", {
    code: "project_task_change_approval_required",
  });
}

async function assertCurrentCeo(db: Db, scope: Scope, agentId: string, lock: boolean) {
  const query = db.select({ role: agents.role, status: agents.status }).from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.companyId, scope.companyId)));
  const [agent] = await (lock ? query.for("share") : query);
  if (agent?.role !== "ceo" || !["active", "idle", "running"].includes(agent.status)) {
    throw forbidden("An active CEO agent is required to propose project task changes");
  }
}

async function assertCurrentBoardMember(
  db: Db, companyId: string, userId: string, lock: boolean,
) {
  const userQuery = db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.id, userId));
  const membershipQuery = db.select().from(companyMemberships).where(and(
    eq(companyMemberships.companyId, companyId), eq(companyMemberships.principalType, "user"),
    eq(companyMemberships.principalId, userId),
  ));
  const [user] = await (lock ? userQuery.for("share") : userQuery);
  const [membership] = await (lock ? membershipQuery.for("share") : membershipQuery);
  if (!user || membership?.status !== "active" || membership.membershipRole === "viewer") {
    throw forbidden("The requesting human must have active board write access to the company");
  }
}

export async function identifyProjectTaskRequester(db: Db, scope: Scope, actor: AuthorizationActor, lock = false) {
  if (actor.type !== "agent" || actor.source !== "agent_jwt" || actor.companyId !== scope.companyId
    || !actor.agentId || !actor.runId || !actor.onBehalfOfUserId) {
    throw forbidden("A CEO run with a verified human requester is required");
  }
  await assertCurrentCeo(db, scope, actor.agentId, lock);
  // Responsibility alone can be inherited from an assignee, key sponsor, or
  // automation. Require the actual user who initiated this execution as well.
  const [run] = await db.select({
    requestedBy: agentWakeupRequests.requestedByActorId,
  }).from(heartbeatRuns).innerJoin(agentWakeupRequests, and(
    eq(agentWakeupRequests.id, heartbeatRuns.wakeupRequestId),
    eq(agentWakeupRequests.companyId, heartbeatRuns.companyId),
    eq(agentWakeupRequests.agentId, heartbeatRuns.agentId),
    eq(agentWakeupRequests.requestedByActorType, "user"),
  )).where(and(
    eq(heartbeatRuns.id, actor.runId), eq(heartbeatRuns.agentId, actor.agentId),
    eq(heartbeatRuns.companyId, scope.companyId), eq(heartbeatRuns.status, "running"),
    eq(heartbeatRuns.responsibleUserId, actor.onBehalfOfUserId),
    or(eq(heartbeatRuns.issueId, scope.id), eq(heartbeatRuns.nativeIssueId, scope.id)),
  ));
  if (run?.requestedBy !== actor.onBehalfOfUserId) {
    throw forbidden("The current run is not bound to this task and its authenticated human requester");
  }
  await assertCurrentBoardMember(db, scope.companyId, actor.onBehalfOfUserId, lock);
  return { userId: actor.onBehalfOfUserId, agentId: actor.agentId, runId: actor.runId };
}

export function hashProjectTaskRequest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function assertAccess(db: Db, scope: Scope, actor: AuthorizationActor,
  action: "project:read" | "issue:read" | "issue:mutate", id: string,
) {
  const [placement] = action === "project:read" ? [] : await db.select({
    projectId: issues.projectId, parentIssueId: issues.parentId,
    assigneeAgentId: issues.assigneeAgentId, assigneeUserId: issues.assigneeUserId, status: issues.status,
  }).from(issues).where(and(eq(issues.id, id), eq(issues.companyId, scope.companyId)));
  if (action !== "project:read" && !placement) throw notFound("Task not found");
  const decision = await authorizationService(db).decide({
    actor, action,
    resource: action === "project:read"
      ? { type: "project", companyId: scope.companyId, projectId: id }
      : { type: "issue", companyId: scope.companyId, issueId: id, ...placement },
  });
  if (!decision.allowed) throw notFound("Project or task not found");
}

async function loadChangeTargets(db: Db, scope: Scope, changes: Change[], lock: boolean) {
  const projectQuery = db.select({ id: projects.id, name: projects.name, revision: sql<string>`${projects}.xmin::text` }).from(projects).where(and(
    eq(projects.companyId, scope.companyId), eq(projects.visibility, "open"), isNull(projects.archivedAt),
    inArray(projects.id, changes.map((change) => change.projectId)),
  )).orderBy(projects.id);
  const projectRows = await (lock ? projectQuery.for("share") : projectQuery);
  const moves = changes.filter((change) => change.action === "promote");
  const projectById = new Map(projectRows.map((row) => [row.id, row]));
  if (changes.some((change) => !projectById.has(change.projectId))) throw notFound("Project not found");
  const taskQuery = db.select({
    task: issues, revision: sql<string>`${issues}.xmin::text`,
  }).from(issues).where(and(
    eq(issues.companyId, scope.companyId),
    inArray(issues.id, moves.flatMap((change) => [change.issueId, change.expectedParentId])),
  )).orderBy(issues.id);
  const taskRows = moves.length ? await (lock ? taskQuery.for("update") : taskQuery) : [];
  const taskById = new Map(taskRows.map((row) => [row.task.id, row]));
  const moveIds = moves.map((change) => change.issueId);
  if (moveIds.length) {
    const [children, runs, pendingCards, watchdogs, pendingApprovals] = await Promise.all([
      db.select({ id: issues.id }).from(issues).where(and(eq(issues.companyId, scope.companyId), inArray(issues.parentId, moveIds))).limit(1),
      db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
        eq(heartbeatRuns.companyId, scope.companyId),
        inArray(heartbeatRuns.status, ["queued", "running", "scheduled_retry"]),
        or(inArray(heartbeatRuns.issueId, moveIds), inArray(heartbeatRuns.nativeIssueId, moveIds)),
      )).limit(1),
      db.select({ id: issueThreadInteractions.id }).from(issueThreadInteractions).where(and(
        eq(issueThreadInteractions.companyId, scope.companyId),
        inArray(issueThreadInteractions.issueId, moveIds), eq(issueThreadInteractions.status, "pending"),
      )).limit(1),
      db.select({ id: issueWatchdogs.id }).from(issueWatchdogs).where(and(
        eq(issueWatchdogs.companyId, scope.companyId), inArray(issueWatchdogs.issueId, moveIds),
        eq(issueWatchdogs.status, "active"),
      )).limit(1),
      db.select({ id: approvals.id }).from(issueApprovals).innerJoin(approvals, and(
        eq(approvals.id, issueApprovals.approvalId), eq(approvals.companyId, issueApprovals.companyId),
      )).where(and(
        eq(issueApprovals.companyId, scope.companyId), inArray(issueApprovals.issueId, moveIds),
        inArray(approvals.status, ["pending", "revision_requested"]),
      )).limit(1),
    ]);
    if (children.length || runs.length || pendingCards.length || watchdogs.length || pendingApprovals.length) {
      throw conflict("A task in this batch has child work, armed execution, or a pending decision");
    }
  }

  return changes.map((change) => {
    const { name: projectName, revision: projectRevision } = projectById.get(change.projectId)!;
    if (change.action === "create") return { change, frozen: { ...change, projectName, projectRevision }, task: null } as const;
    const row = taskById.get(change.issueId);
    const parent = taskById.get(change.expectedParentId)?.task;
    if (!row || !parent || row.task.visibility !== "open" || parent.visibility !== "open") {
      throw notFound("Task or parent not found");
    }
    const { task } = row;
    if (task.parentId !== change.expectedParentId || task.projectId !== change.projectId) {
      throw conflict("A task's parent or project no longer matches the proposal");
    }
    // Assigned work retains its owner and managing review route. Only parked,
    // unassigned manual leaves may move, including when the parent is active.
    if (task.id === scope.id || !["inbox", "up_next"].includes(task.status)
      || task.assigneeAgentId || task.assigneeUserId || task.startedAt || task.checkoutRunId
      || task.executionRunId || task.executionLockedAt || task.monitorNextCheckAt
      || task.monitorWakeRequestedAt || task.executionPolicy?.monitor
      || task.reviewPolicy || task.hiddenAt || task.harnessKind || task.conversationAgentId
      || task.sourceTrust || task.originKind !== "manual") {
      throw conflict("Only unassigned, inactive manual tasks without armed work or review can move");
    }
    return { change, frozen: { ...change, projectName, projectRevision, taskRevision: row.revision }, task, parent } as const;
  });
}

export async function buildProjectTaskChangeCard(
  db: Db, scope: Scope, actor: AuthorizationActor, userId: string, changes: Change[], requestHash: string,
): Promise<RequestConfirmationPayload> {
  const human = { type: "board" as const, userId, source: "session" as const, ignoreInstanceAdmin: true };
  for (const change of changes) {
    await assertAccess(db, scope, actor, "project:read", change.projectId);
    await assertAccess(db, scope, human, "project:read", change.projectId);
    if (change.action === "promote") {
      for (const id of [change.issueId, change.expectedParentId]) {
        await assertAccess(db, scope, actor, "issue:read", id);
        await assertAccess(db, scope, human, "issue:read", id);
      }
    }
  }
  const targets = await loadChangeTargets(db, scope, changes, false);
  const projectTaskChanges: FrozenProposal = {
    version: 1,
    requestHash,
    expiresAt: new Date(Date.now() + proposalLifetimeMs).toISOString(),
    changes: targets.map((target) => target.frozen),
  };
  const display = targets.map(({ change, frozen, task, parent }, index) => {
    const project = `${JSON.stringify(frozen.projectName)} (${change.projectId})`;
    if (change.action === "create") {
      return `${index + 1}. Create an unassigned top-level task in Up Next in ${project}\nTitle: ${JSON.stringify(change.title)}\nDescription: ${JSON.stringify(change.description)}`;
    }
    return `${index + 1}. Move ${task?.identifier ?? ""} ${JSON.stringify(task?.title)} (${change.issueId})\nFrom: ${parent?.identifier ?? ""} ${JSON.stringify(parent?.title)} (${change.expectedParentId})\nTo: Top level in ${project}`;
  }).join("\n\n");
  // A list rendered as literal text keeps task text from adding formatting,
  // links or instructions to the approval card.
  const fence = "`".repeat(Math.max(2, ...Array.from(display.matchAll(/`+/g), ([run]) => run.length)) + 1);
  const detailsMarkdown = `${fence}text\n${display}\n${fence}`;
  if (detailsMarkdown.length > 20_000) throw unprocessable("The project task change list is too long to review");
  const count = changes.length;
  const action = changes.every((change) => change.action === "create") ? "Create"
    : changes.every((change) => change.action === "promote") ? "Move" : "Apply";
  return {
    version: 1,
    prompt: `Approve all ${count} project task changes? The list shows each task and its project. Approval applies the full list in one step. Select Reject to leave all tasks as they are.`,
    acceptLabel: `${action === "Apply" ? "Apply" : `Approve and ${action.toLowerCase()}`} ${count} ${action === "Apply" ? "changes" : count === 1 ? "task" : "tasks"}`,
    allowDeclineReason: false,
    detailsMarkdown,
    projectTaskChanges,
  };
}

export async function applyProjectTaskChanges(
  tx: Transaction,
  interaction: typeof issueThreadInteractions.$inferSelect,
  proposal: FrozenProposal,
  actor: { userId?: string | null; nativeProjectDecisionSource?: NativeBoardSource; agentId?: string | null; systemId?: string | null },
  publications: ActivityPublication[],
) {
  const { userId, nativeProjectDecisionSource } = actor;
  if (!nativeProjectDecisionSource || !userId || actor.agentId || actor.systemId
    || userId !== interaction.addresseeUserId || !interaction.createdByAgentId || !interaction.sourceRunId) {
    throw forbidden("Only the requesting human can approve this change from the native task card");
  }
  if (Date.parse(proposal.expiresAt) <= Date.now()) throw conflict("This project task proposal has expired");
  const scope = { id: interaction.issueId, companyId: interaction.companyId };
  const db = tx as unknown as Db;
  const [company] = await tx.select({ status: companies.status }).from(companies)
    .where(eq(companies.id, scope.companyId)).for("no key update");
  if (company?.status !== "active") throw conflict("The company is no longer active");
  await assertCurrentCeo(db, scope, interaction.createdByAgentId, true);
  await assertCurrentBoardMember(db, scope.companyId, userId, true);
  const human = { type: "board" as const, userId, source: nativeProjectDecisionSource, ignoreInstanceAdmin: true };
  const proposer = { type: "agent" as const, agentId: interaction.createdByAgentId, companyId: scope.companyId,
    runId: interaction.sourceRunId, source: "agent_jwt" as const, onBehalfOfUserId: userId };
  await assertAccess(db, scope, human, "issue:mutate", scope.id);
  const targets = await loadChangeTargets(db, scope, proposal.changes, true);
  for (const [index, { change, frozen }] of targets.entries()) {
    const expected = proposal.changes[index]!;
    if (frozen.projectRevision !== expected.projectRevision || (frozen.action === "promote"
      && expected.action === "promote" && frozen.taskRevision !== expected.taskRevision)) {
      throw conflict("A task or project changed after the proposal was requested");
    }
    await assertAccess(db, scope, human, "project:read", change.projectId);
    await assertAccess(db, scope, proposer, "project:read", change.projectId);
    if (change.action === "promote") {
      await assertAccess(db, scope, proposer, "issue:read", change.issueId);
      await assertAccess(db, scope, proposer, "issue:read", change.expectedParentId);
      await assertAccess(db, scope, human, "issue:mutate", change.issueId);
      await assertAccess(db, scope, human, "issue:read", change.expectedParentId);
    }
  }
  const svc = issueService(db);
  const applied: string[] = [];
  for (const { change } of targets) {
    const task = change.action === "promote" ? await svc.update(change.issueId, {
      parentId: null, actorUserId: userId, companyGuard: scope.companyId,
    }, tx, publications) : await svc.create(scope.companyId, {
      title: change.title, description: change.description, projectId: change.projectId,
      parentId: null, status: "up_next", workMode: "standard", priority: "medium",
      createdByAgentId: interaction.createdByAgentId, responsibleUserId: userId,
      trustExplicitResponsibleUserId: true, originKind: "approved_project_task",
      originId: interaction.id, originRunId: interaction.sourceRunId,
      originIdentityContextId: interaction.sourceIdentityContextId,
      workspaceSelectionActor: human, skipExecutionWorkspaceInheritance: true,
    }, tx);
    if (!task || task.parentId !== null || task.projectId !== change.projectId) {
      throw conflict("The approved project task change could not be applied");
    }
    applied.push(task.id);
    const { publication } = await persistActivity(db, {
      companyId: scope.companyId, actorType: "user", actorId: userId,
      agentId: interaction.createdByAgentId,
      action: change.action === "promote" ? "issue.updated" : "issue.created",
      entityType: "issue", entityId: task.id, issueId: task.id,
      details: {
        interactionId: interaction.id, proposalIssueId: interaction.issueId, projectId: change.projectId,
        ...(change.action === "promote" ? { parentId: null, previousParentId: change.expectedParentId } : {}),
      },
    });
    publications.push(publication);
  }
  return applied;
}
