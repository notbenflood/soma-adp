import { and, eq, inArray, ne, notInArray, or, sql } from "drizzle-orm";
import { environmentLeases, environments, executionWorkspaces, executionWorkspaceRuntimeLeases,
  heartbeatRuns, issues, projectWorkspaces, workspaceOperations, workspaceRuntimeServices, type Db } from "@paperclipai/db";
import { conflict } from "../errors.js";
import { readExecutionWorkspaceLifecycleGeneration } from "./execution-workspaces.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type PersistentLocalLeaseSnapshot = { id: string; updatedAt: string; generation: number;
  cwd: string; projectId: string; projectWorkspaceId: string; workspaceHash: string };
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const emptyArray = (value: unknown) => Array.isArray(value) && value.length === 0;
const noCommands = (value: unknown) => {
  const raw = object(value);
  const allowed = new Set(["provisionCommand", "runtimeProvisionCommand", "teardownCommand", "cleanupCommand", "workspaceRuntime"]);
  return Object.keys(raw).every(key => allowed.has(key) || ["environmentId", "desiredState", "serviceStates"].includes(key))
    && ["provisionCommand", "runtimeProvisionCommand", "teardownCommand", "cleanupCommand", "workspaceRuntime"]
    .every(key => raw[key] === null);
};

/** Only the existing local driver's project-primary bookkeeping shape qualifies.
 * Its default `copy` label does not copy files: local.realizeWorkspace returns the
 * input cwd. The exact roots and empty restore list, not that label, are authority.
 * This guard never changes the workspace or invokes its cleanup lifecycle. */
export async function guardPersistentLocalLease(tx: Tx, lease: typeof environmentLeases.$inferSelect,
  expected: PersistentLocalLeaseSnapshot | undefined, runId: string, issueId: string) {
  const deny = () => conflict("The persistent workspace changed or still has active ownership. Inspect it before checking this stopped lease.");
  if (!expected || expected.id !== lease.executionWorkspaceId) throw deny();
  // Never wait for a lifecycle lock after issue/run/lease locks: archive/reopen
  // can acquire these in another order. Busy means refuse, never form a cycle.
  const lock = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtextextended(${`execution_workspace_lifecycle:${expected.id}`}, 0)) as acquired`);
  if (lock[0]?.acquired !== true) throw deny();
  const [workspace] = await tx.select().from(executionWorkspaces).where(and(
    eq(executionWorkspaces.id, expected.id), eq(executionWorkspaces.companyId, lease.companyId),
  )).for("update", { noWait: true });
  if (!workspace || workspace.mode !== "shared_workspace" || workspace.strategyType !== "project_primary"
    || workspace.status !== "active" || workspace.providerType !== "local_fs" || workspace.providerRef
    || workspace.derivedFromExecutionWorkspaceId || workspace.closedAt || workspace.cleanupEligibleAt || workspace.cleanupReason
    || workspace.sourceIssueId !== issueId || workspace.cwd !== expected.cwd || workspace.projectId !== expected.projectId
    || workspace.projectWorkspaceId !== expected.projectWorkspaceId || workspace.updatedAt.toISOString() !== expected.updatedAt
    || readExecutionWorkspaceLifecycleGeneration(workspace.metadata) !== expected.generation) throw deny();
  const metadata = object(workspace.metadata);
  const allowed = new Set(["config", "source", "createdByRuntime", "configFingerprint", "_issuePrivacySources",
    "workspaceRealization", "workspaceRealizationRequest", "lifecycleGeneration"]);
  const fingerprint = object(metadata.configFingerprint);
  const config = object(metadata.config);
  if (Object.keys(metadata).some(key => !allowed.has(key)) || metadata.source !== "project_primary"
    || metadata.createdByRuntime !== false
    || (metadata.lifecycleGeneration !== undefined && (!Number.isInteger(metadata.lifecycleGeneration) || Number(metadata.lifecycleGeneration) < 0))
    || typeof fingerprint.workspaceHash !== "string"
    || fingerprint.workspaceHash !== expected.workspaceHash || !expected.workspaceHash
    || !noCommands(config) || config.desiredState !== null || config.serviceStates !== null
    || config.environmentId !== lease.environmentId) throw deny();
  const [projectWorkspace] = await tx.select().from(projectWorkspaces).where(and(
    eq(projectWorkspaces.id, expected.projectWorkspaceId), eq(projectWorkspaces.companyId, lease.companyId),
    eq(projectWorkspaces.projectId, expected.projectId),
  )).for("share", { noWait: true });
  const [environment] = lease.environmentId ? await tx.select().from(environments).where(eq(environments.id, lease.environmentId)).for("share", { noWait: true }) : [];
  if (!projectWorkspace || projectWorkspace.cwd !== workspace.cwd || projectWorkspace.sourceType !== "local_path"
    || projectWorkspace.remoteProvider || projectWorkspace.remoteWorkspaceRef || projectWorkspace.setupCommand || projectWorkspace.cleanupCommand
    || !environment || environment.driver !== "local") throw deny();
  const request = object(metadata.workspaceRealizationRequest), source = object(request.source);
  const realization = object(metadata.workspaceRealization), local = object(realization.local), remote = object(realization.remote);
  const rebuild = object(realization.rebuild), rebuildMetadata = object(rebuild.metadata);
  if (request.version !== 1 || request.companyId !== lease.companyId || request.environmentId !== lease.environmentId
    || request.executionWorkspaceId !== workspace.id || request.issueId !== issueId || request.heartbeatRunId !== runId
    || request.requestedMode !== "shared_workspace" || !noCommands(request.runtimeOverlay)
    || source.kind !== "project_primary" || source.strategy !== "project_primary" || source.localPath !== workspace.cwd
    || source.projectId !== workspace.projectId || source.projectWorkspaceId !== workspace.projectWorkspaceId || source.worktreePath !== null
    || (request.additionalSources !== undefined && !emptyArray(request.additionalSources))
    || realization.version !== 1 || !["copy", "in_place"].includes(String(realization.mode))
    || realization.provider !== "local" || realization.environmentId !== lease.environmentId || realization.leaseId !== lease.id
    || realization.providerLeaseId !== null || realization.authoritativeRoot !== workspace.cwd
    || local.path !== workspace.cwd || local.source !== "project_primary" || local.strategy !== "project_primary"
    || local.projectId !== workspace.projectId || local.projectWorkspaceId !== workspace.projectWorkspaceId || local.worktreePath !== null
    || !emptyArray(realization.outboundRestorePaths) || !emptyArray(realization.pathAliases)
    || (realization.additional !== undefined && !emptyArray(realization.additional))
    || Object.entries(remote).some(([key, value]) => key !== "path" || value !== null)
    || object(realization.bootstrap).command !== null || rebuild.executionWorkspaceId !== workspace.id
    || rebuild.mode !== "shared_workspace" || rebuild.localPath !== workspace.cwd || rebuild.remotePath !== null || rebuild.providerLeaseId !== null
    || object(rebuildMetadata.source).kind !== "project_primary" || object(rebuildMetadata.source).strategy !== "project_primary"
    || object(rebuildMetadata.source).localPath !== workspace.cwd || object(rebuildMetadata.source).worktreePath !== null
    || rebuildMetadata.environmentDriver !== "local" || rebuildMetadata.provider !== "local" || !noCommands(rebuildMetadata.runtimeOverlay)
    || Object.keys(object(rebuildMetadata.providerMetadata)).length) throw deny();
  // No writes to workspace resources, even when another task shares the cwd.
  // These conservative snapshots reject known competitors; exact run/lease CAS
  // remains the write boundary and cannot release a newly inserted lease.
  const [otherLease] = await tx.select({ id: environmentLeases.id }).from(environmentLeases).where(and(
    eq(environmentLeases.executionWorkspaceId, workspace.id), ne(environmentLeases.id, lease.id),
    inArray(environmentLeases.status, ["active", "retained", "pending_cleanup"]),
  )).limit(1);
  const [otherRun] = await tx.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
    ne(heartbeatRuns.id, runId), inArray(heartbeatRuns.status, ["running", "queued", "scheduled_retry"]),
    or(sql`${heartbeatRuns.contextSnapshot}->>'executionWorkspaceId' = ${workspace.id}`,
      sql`exists (select 1 from ${issues} where ${issues.executionWorkspaceId} = ${workspace.id}
        and ${issues.id}::text = coalesce(${heartbeatRuns.issueId}::text, ${heartbeatRuns.nativeIssueId}::text, ${heartbeatRuns.contextSnapshot}->>'issueId'))`),
  )).limit(1);
  const [operation] = await tx.select({ id: workspaceOperations.id }).from(workspaceOperations).where(and(
    eq(workspaceOperations.executionWorkspaceId, workspace.id), notInArray(workspaceOperations.status, ["succeeded", "failed", "cancelled", "interrupted"]),
  )).limit(1);
  const [service] = await tx.select({ id: workspaceRuntimeServices.id }).from(workspaceRuntimeServices).where(and(
    eq(workspaceRuntimeServices.executionWorkspaceId, workspace.id), ne(workspaceRuntimeServices.status, "stopped"),
  )).limit(1);
  const [runtimeLease] = await tx.select().from(executionWorkspaceRuntimeLeases).where(eq(executionWorkspaceRuntimeLeases.executionWorkspaceId, workspace.id)).limit(1);
  if (otherLease || otherRun || operation || service || runtimeLease) throw deny();
  return { id: workspace.id, updatedAt: expected.updatedAt, generation: expected.generation, workspaceHash: expected.workspaceHash };
}
