import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, companies, createDb, environmentLeases, environments, executionWorkspaces, heartbeatRuns, issues,
  projects, projectWorkspaces, workspaceOperations } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { reconcileStoppedLocalLeases } from "../services/stopped-local-lease-reconciliation.js";

const support = await getEmbeddedPostgresTestSupport();
describe.skipIf(!support.supported)("explicit stopped local lease reconciliation", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => { database = await startEmbeddedPostgresTestDatabase("local-orphan-lease-"); db = createDb(database.connectionString); }, 30000);
  afterAll(async () => { await database?.cleanup(); });
  async function seed() {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID(), runId = randomUUID(), leaseId = randomUUID();
    const now = new Date();
    await db.insert(companies).values({ id: companyId, name: "Local lease test", issuePrefix: `T${companyId.slice(0, 6)}` });
    await db.insert(agents).values({ id: agentId, companyId, name: "Worker", role: "engineer", status: "active", adapterType: "codex_local" });
    await db.insert(issues).values({ id: issueId, companyId, title: "Preserved task", status: "blocked", assigneeAgentId: agentId });
    await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, invocationSource: "manual", status: "cancelled",
      runtimeMode: "legacy", runtimeModeResolvedAt: now, startedAt: now, finishedAt: now,
      controllerBootId: randomUUID(), controllerLeaseExpiresAt: new Date(now.getTime() - 60000),
      processPid: 9999999, processGroupId: 9999999, contextSnapshot: { issueId },
      resultJson: { cancellation: { expected: true, source: "operator", initiator: { type: "user", id: "operator" }, reason: "Stopped", recordedAt: now.toISOString() } },
    });
    await db.insert(environmentLeases).values({ id: leaseId, companyId, heartbeatRunId: runId, issueId,
      status: "active", provider: "local", leasePolicy: "ephemeral", metadata: { runtimeOverlay: { cleanupCommand: null, teardownCommand: null, provisionCommand: null } } });
    return { companyId, agentId, issueId, runId, leaseId };
  }
  const safe = { actorId: "operator", localInstanceEvidence: "Verified exact local server run log and migration record",
    hasRuntimeOwner: () => false, processMayExist: () => false };
  const check = (f: { runId: string; leaseId: string }, extra = {}) => reconcileStoppedLocalLeases(db, f.runId, {
    ...safe, expected: { processPid: 9999999, processGroupId: 9999999, leaseIds: [f.leaseId] }, ...extra,
  });
  it("releases bookkeeping only and preserves task/run/history; repeated repair is idempotent", async () => {
    const f = await seed();
    const beforeRun = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, f.runId));
    const beforeTask = await db.select().from(issues).where(eq(issues.id, f.issueId));
    expect(await check(f)).toEqual({ runId: f.runId, releasedLeaseIds: [f.leaseId] });
    expect(await check(f)).toEqual({ runId: f.runId, releasedLeaseIds: [] });
    const [lease] = await db.select().from(environmentLeases).where(eq(environmentLeases.id, f.leaseId));
    expect(lease).toMatchObject({ status: "released", cleanupStatus: "success", heartbeatRunId: f.runId });
    expect(lease.metadata?.localOrphanReconciliation).toMatchObject({ actorId: "operator", proof: "recorded_process_and_group_absent" });
    expect(await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, f.runId))).toEqual(beforeRun);
    expect(await db.select().from(issues).where(eq(issues.id, f.issueId))).toEqual(beforeTask);
  });
  it.each(["process", "group", "runtimeOwner"])("retains the hold for %s ownership", async kind => {
    const f = await seed();
    await expect(check(f, {
      hasRuntimeOwner: () => kind === "runtimeOwner", processMayExist: pid => kind === "process" ? pid > 0 : kind === "group" && pid < 0,
    })).rejects.toThrow("cannot safely release");
    expect((await db.select().from(environmentLeases).where(eq(environmentLeases.id, f.leaseId)))[0]?.status).toBe("active");
  });
  it.each(["running", "native", "missingPid", "missingGroup", "restore", "unknownStop"])("refuses %s run without changing the lease", async kind => {
    const f = await seed();
    await db.update(heartbeatRuns).set(kind === "running" ? { status: "running" } : kind === "native" ? { runtimeMode: "native" }
      : kind === "missingPid" ? { processPid: null } : kind === "missingGroup" ? { processGroupId: null }
        : kind === "restore" ? { resultJson: { workspaceRestoreRecovery: {} } } : { resultJson: {} }).where(eq(heartbeatRuns.id, f.runId));
    await expect(check(f)).rejects.toThrow("cannot safely release");
    expect((await db.select().from(environmentLeases).where(eq(environmentLeases.id, f.leaseId)))[0]?.status).toBe("active");
  });
  it.each(["remote", "resource", "reusable", "workspace", "command", "cleanup", "otherIssue"])("refuses %s lease without partial release", async kind => {
    const f = await seed();
    const [second] = await db.insert(environmentLeases).values({ companyId: f.companyId, heartbeatRunId: f.runId,
      issueId: kind === "otherIssue" ? null : f.issueId, status: "active", provider: kind === "remote" ? "daytona" : "local",
      leasePolicy: kind === "reusable" ? "reuse_by_environment" : "ephemeral", providerLeaseId: kind === "resource" ? "resource" : null,
      cleanupStatus: kind === "cleanup" ? "failed" : null,
      metadata: kind === "workspace" ? { workspaceRestoreRecovery: {} } : kind === "command" ? { runtimeOverlay: { cleanupCommand: "do cleanup" } } : {},
    }).returning({ id: environmentLeases.id });
    await expect(check(f, { expected: { processPid: 9999999, processGroupId: 9999999, leaseIds: [f.leaseId, second!.id] } })).rejects.toThrow("cannot safely release");
    expect((await db.select().from(environmentLeases).where(and(eq(environmentLeases.heartbeatRunId, f.runId), eq(environmentLeases.status, "released"))))).toHaveLength(0);
  });
  it("refuses a successor and serializes concurrent repairs", async () => {
    const f = await seed();
    const results = await Promise.all([check(f), check(f)]);
    expect(results.flatMap(result => result.releasedLeaseIds)).toEqual([f.leaseId]);
    const g = await seed();
    await db.insert(heartbeatRuns).values({ companyId: g.companyId, agentId: g.agentId, invocationSource: "manual", status: "queued", scopeKind: "issue", issueId: g.issueId, contextSnapshot: {} });
    await expect(check(g)).rejects.toThrow("cannot safely release");
  });
  it("refuses missing local evidence, unexpired controller, or changed target identifiers", async () => {
    const f = await seed();
    await expect(check(f, { localInstanceEvidence: "" })).rejects.toThrow("cannot safely release");
    await expect(check(f, { expected: { processPid: 111, processGroupId: 9999999, leaseIds: [f.leaseId] } })).rejects.toThrow("cannot safely release");
    await expect(check(f, { expected: { processPid: 9999999, processGroupId: 9999999, leaseIds: [randomUUID()] } })).rejects.toThrow("cannot safely release");
    await db.update(heartbeatRuns).set({ controllerLeaseExpiresAt: new Date(Date.now() + 60000) }).where(eq(heartbeatRuns.id, f.runId));
    await expect(check(f)).rejects.toThrow("cannot safely release");
  });
  async function persistentFixture() {
    const f = await seed();
    const projectId = randomUUID(), projectWorkspaceId = randomUUID(), workspaceId = randomUUID();
    const [localEnvironment] = await db.select().from(environments).where(eq(environments.driver, "local"));
    const environmentId = localEnvironment!.id;
    const cwd = "/existing/canonical/source", now = new Date();
    await db.insert(projects).values({ id: projectId, companyId: f.companyId, name: "Canonical project" });
    await db.insert(projectWorkspaces).values({ id: projectWorkspaceId, projectId, companyId: f.companyId,
      name: "Canonical repository", sourceType: "local_path", cwd });
    const runtimeOverlay = { cleanupCommand: null, provisionCommand: null, runtimeProvisionCommand: null, teardownCommand: null, workspaceRuntime: null };
    const source = { kind: "project_primary", strategy: "project_primary", localPath: cwd, projectId, projectWorkspaceId, worktreePath: null };
    const realization = { version: 1, mode: "copy", authoritativeRoot: cwd, provider: "local", providerLeaseId: null,
      environmentId, leaseId: f.leaseId, local: { path: cwd, source: "project_primary", strategy: "project_primary", projectId, projectWorkspaceId, worktreePath: null },
      outboundRestorePaths: [], pathAliases: [], additional: [], remote: { path: null }, bootstrap: { command: null },
      rebuild: { executionWorkspaceId: workspaceId, mode: "shared_workspace", localPath: cwd, remotePath: null, providerLeaseId: null,
        metadata: { source, runtimeOverlay, provider: "local", environmentDriver: "local", providerMetadata: {} } },
    };
    const metadata = { source: "project_primary", createdByRuntime: false,
      config: { ...runtimeOverlay, environmentId, desiredState: null, serviceStates: null },
      configFingerprint: { version: 1, workspaceHash: "frozen-workspace-hash", categoryFingerprints: { lifecycleCommands: "hash-only" } },
      workspaceRealization: realization, workspaceRealizationRequest: { version: 1, companyId: f.companyId, environmentId,
        executionWorkspaceId: workspaceId, issueId: f.issueId, heartbeatRunId: f.runId, requestedMode: "shared_workspace", source, runtimeOverlay },
    };
    await db.insert(executionWorkspaces).values({ id: workspaceId, companyId: f.companyId, projectId, projectWorkspaceId,
      sourceIssueId: f.issueId, mode: "shared_workspace", strategyType: "project_primary", name: "Preserve source",
      status: "active", providerType: "local_fs", cwd, metadata, updatedAt: now });
    await db.update(environmentLeases).set({ environmentId, executionWorkspaceId: workspaceId,
      metadata: { driver: "local", executionWorkspaceMode: "shared_workspace", workspaceRealization: realization },
    }).where(eq(environmentLeases.id, f.leaseId));
    const workspace = { id: workspaceId, projectId, projectWorkspaceId, cwd, updatedAt: now.toISOString(), generation: 0, workspaceHash: "frozen-workspace-hash" };
    return { ...f, workspace, metadata };
  }
  const persistentCheck = (f: Awaited<ReturnType<typeof persistentFixture>>) => check(f, {
    expected: { processPid: 9999999, processGroupId: 9999999, leaseIds: [f.leaseId], workspace: f.workspace },
  });
  it("releases only the canonical local lease; preserves workspace/config/hash metadata byte-for-byte", async () => {
    const f = await persistentFixture();
    const before = await db.select().from(executionWorkspaces).where(eq(executionWorkspaces.id, f.workspace.id));
    expect((await persistentCheck(f)).releasedLeaseIds).toEqual([f.leaseId]);
    expect(await db.select().from(executionWorkspaces).where(eq(executionWorkspaces.id, f.workspace.id))).toEqual(before);
    expect((await persistentCheck(f)).releasedLeaseIds).toEqual([]);
  });
  it.each(["copyback", "command", "changedHash", "changedCwd", "generation", "unknownMarker", "worktree"])("keeps persistent hold for %s", async kind => {
    const f = await persistentFixture();
    const metadata = structuredClone(f.metadata) as Record<string, any>;
    if (kind === "copyback") metadata.workspaceRealization.outboundRestorePaths = ["/copyback"];
    if (kind === "command") metadata.config.cleanupCommand = "cleanup";
    if (kind === "changedHash") metadata.configFingerprint.workspaceHash = "new";
    if (kind === "generation") metadata.lifecycleGeneration = 1;
    if (kind === "unknownMarker") metadata.workspaceRestoreRecovery = {};
    if (kind === "worktree") metadata.workspaceRealizationRequest.source.worktreePath = "/temporary";
    await db.update(executionWorkspaces).set({ metadata, ...(kind === "changedCwd" ? { cwd: "/other" } : {}) }).where(eq(executionWorkspaces.id, f.workspace.id));
    await expect(persistentCheck(f)).rejects.toThrow();
    expect((await db.select().from(environmentLeases).where(eq(environmentLeases.id, f.leaseId)))[0]?.status).toBe("active");
  });
  it("refuses a competing workspace lease or active operation without releasing either", async () => {
    const f = await persistentFixture();
    await db.insert(environmentLeases).values({ companyId: f.companyId, executionWorkspaceId: f.workspace.id, status: "active", provider: "local" });
    await expect(persistentCheck(f)).rejects.toThrow();
    const g = await persistentFixture();
    await db.insert(workspaceOperations).values({ companyId: g.companyId, executionWorkspaceId: g.workspace.id, phase: "test", status: "running" });
    await expect(persistentCheck(g)).rejects.toThrow();
  });
  it("fails fast under a concurrent lifecycle lock, then permits metadata repair after it releases", async () => {
    const f = await persistentFixture();
    let acquired!: () => void, release!: () => void;
    const ready = new Promise<void>(resolve => { acquired = resolve; });
    const finish = new Promise<void>(resolve => { release = resolve; });
    const owner = db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`execution_workspace_lifecycle:${f.workspace.id}`}, 0))`);
      acquired(); await finish;
    });
    await ready;
    try { await expect(persistentCheck(f)).rejects.toThrow(); } finally { release(); await owner; }
    expect((await persistentCheck(f)).releasedLeaseIds).toEqual([f.leaseId]);
  });
  it("does not release another run or company's leases", async () => {
    const a = await seed(), b = await seed();
    await check(a);
    expect((await db.select().from(environmentLeases).where(eq(environmentLeases.id, b.leaseId)))[0]?.status).toBe("active");
  });
});
