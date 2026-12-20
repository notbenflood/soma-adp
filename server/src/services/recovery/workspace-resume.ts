import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import {
  agents, executionWorkspaces, heartbeatRuns, issueComments, issues, projects, type Db,
} from "@soma-adp/db";
import { conflict, forbidden } from "../../errors.js";
import {
  isRecordedLocalTaskSession, parseIssueAssigneeAdapterOverrides,
  parseIssueExecutionWorkspaceSettings, parseProjectExecutionWorkspacePolicy,
} from "../execution-workspace-policy.js";
import { issueRecoveryActionService } from "../issue-recovery-actions.js";
import { parseObject } from "../../adapters/utils.js";

export const WORKSPACE_RESUME_ADMITTED = "Workspace recovery continued through an admitted Manager follow-up.";

type Scope = {
  companyId: string;
  issueId: string;
  managerId: string;
  managerRunId: string | null;
};

async function readWorkspaceRecoveryCandidate(db: Db, scope: Pick<Scope, "companyId" | "issueId">) {
  const [task] = await db.select().from(issues).where(and(
    eq(issues.companyId, scope.companyId), eq(issues.id, scope.issueId),
  ));
  if (!task?.parentId || !task.assigneeAgentId || task.conversationAgentId || task.workspaceBindingRevision !== 0 || task.workspaceSelection ||
      task.executionWorkspacePreference !== "reuse_existing" || !task.executionWorkspaceId ||
      !["blocked", "up_next", "in_progress"].includes(task.status)) return null;
  const settings = parseIssueExecutionWorkspaceSettings(task.executionWorkspaceSettings);
  if (settings?.mode !== "isolated_workspace") return null;

  const recovery = await issueRecoveryActionService(db).getActiveForIssue(task.companyId, task.id);
  if (recovery?.kind !== "workspace_validation" || recovery.cause !== "workspace_validation_failed" ||
      recovery.ownerType !== "board" || recovery.recoveryIssueId ||
      recovery.returnOwnerAgentId !== task.assigneeAgentId) return null;

  const [workspace] = await db.select().from(executionWorkspaces).where(and(
    eq(executionWorkspaces.companyId, task.companyId), eq(executionWorkspaces.id, task.executionWorkspaceId),
  ));
  if (!workspace || workspace.sourceIssueId !== task.parentId || workspace.projectId !== task.projectId ||
      (task.projectWorkspaceId && workspace.projectWorkspaceId !== task.projectWorkspaceId) ||
      workspace.mode !== "isolated_workspace" || !["active", "idle"].includes(workspace.status) ||
      !isRecordedLocalTaskSession(workspace)) return null;

  return { task, recovery, settings, assigneeAgentId: task.assigneeAgentId,
    parentId: task.parentId, executionWorkspaceId: task.executionWorkspaceId };
}

type WorkspaceRecoveryCandidate = NonNullable<Awaited<ReturnType<typeof readWorkspaceRecoveryCandidate>>>;

async function verifyPreLaunchRecovery(db: Db, candidate: WorkspaceRecoveryCandidate) {
  const { task, recovery, settings, assigneeAgentId } = candidate;
  const [run] = await db.select().from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, task.companyId),
    or(eq(heartbeatRuns.issueId, task.id),
      and(isNull(heartbeatRuns.issueId), isNull(heartbeatRuns.nativeIssueId),
        sql`${heartbeatRuns.contextSnapshot}->>'issueId' = ${task.id}`)),
  )).orderBy(desc(heartbeatRuns.createdAt), desc(heartbeatRuns.id)).limit(1);
  const validation = parseObject(run?.resultJson?.workspaceValidation);
  if (!run || run.id !== recovery.evidence.latestRunId ||
      run.agentId !== task.assigneeAgentId || run.runtimeMode !== "legacy" ||
      run.status !== "failed" || run.errorCode !== "workspace_validation_failed" ||
      (run.executionStage && run.executionStage !== "preparing") ||
      run.processStartedAt || run.processPid || run.processGroupId || run.exitCode !== null ||
      run.signal || parseObject(run.resultJson?.executionRecovery).providerWorkStarted === true ||
      validation.reason !== "git_worktree_base_not_git_checkout") {
    throw conflict("Workspace recovery requires the original pre-launch validation failure.");
  }

  const [worker] = await db.select().from(agents).where(and(
    eq(agents.companyId, task.companyId), eq(agents.id, assigneeAgentId),
  ));
  const [project] = task.projectId ? await db.select().from(projects).where(and(
    eq(projects.companyId, task.companyId), eq(projects.id, task.projectId),
  )) : [];
  if (worker?.adapterType !== "codex_local" || settings.workspaceStrategy ||
      parseObject(worker.adapterConfig).workspaceStrategy ||
      parseIssueAssigneeAdapterOverrides(task.assigneeAdapterOverrides)?.adapterConfig?.workspaceStrategy ||
      parseProjectExecutionWorkspacePolicy(project?.executionWorkspacePolicy)?.workspaceStrategy) {
    throw conflict("Repair the explicit workspace configuration before continuing this task.");
  }
  return { actionId: recovery.id, failedRunId: run.id, assigneeAgentId };
}

export async function readSavedWorkspaceRecovery(db: Db, scope: Pick<Scope, "companyId" | "issueId">) {
  const candidate = await readWorkspaceRecoveryCandidate(db, scope);
  if (!candidate) return null;
  return { task: candidate.task, ...await verifyPreLaunchRecovery(db, candidate) };
}

export async function findManagerWorkspaceRecovery(db: Db, scope: Scope) {
  const candidate = await readWorkspaceRecoveryCandidate(db, scope);
  if (!candidate) return null;
  const { task, parentId, executionWorkspaceId } = candidate;
  if (!scope.managerRunId) throw forbidden("Workspace recovery requires the assigned Manager’s parent-task run.");
  const [parent] = await db.select({ id: issues.id }).from(issues)
    .innerJoin(heartbeatRuns, and(eq(heartbeatRuns.companyId, issues.companyId),
      eq(heartbeatRuns.id, scope.managerRunId), eq(heartbeatRuns.agentId, scope.managerId),
      or(eq(heartbeatRuns.issueId, issues.id), eq(heartbeatRuns.nativeIssueId, issues.id),
        and(isNull(heartbeatRuns.issueId), isNull(heartbeatRuns.nativeIssueId),
          sql`${heartbeatRuns.contextSnapshot}->>'issueId' = ${issues.id}::text`))))
    .where(and(eq(issues.companyId, task.companyId), eq(issues.id, parentId),
      eq(issues.assigneeAgentId, scope.managerId), eq(issues.executionWorkspaceId, executionWorkspaceId)));
  if (!parent || task.assigneeAgentId === scope.managerId)
    throw forbidden("Workspace recovery requires the assigned Manager’s parent-task run.");

  return verifyPreLaunchRecovery(db, candidate);
}

export async function findAdmittedWorkspaceResumeComment(db: Db, scope: Scope, body: string, actionId?: string) {
  if (!scope.managerRunId) return null;
  const [receipt] = await db.select({ comment: issueComments }).from(heartbeatRuns)
    .innerJoin(issueComments, and(
      eq(issueComments.companyId, heartbeatRuns.companyId), eq(issueComments.issueId, heartbeatRuns.issueId),
      sql`${issueComments.id}::text = ${heartbeatRuns.contextSnapshot}->>'wakeCommentId'`,
    )).where(and(
      eq(heartbeatRuns.companyId, scope.companyId), eq(heartbeatRuns.issueId, scope.issueId),
      eq(issueComments.createdByRunId, scope.managerRunId), eq(issueComments.authorAgentId, scope.managerId),
      eq(issueComments.body, body),
      actionId
        ? sql`${heartbeatRuns.contextSnapshot}->>'managerWorkspaceRecoveryActionId' = ${actionId}`
        : sql`${heartbeatRuns.contextSnapshot} ? 'managerWorkspaceRecoveryActionId'`,
    )).limit(1);
  return receipt?.comment ?? null;
}
