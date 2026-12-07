import { activityService } from "./activity.js";
import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, agentTaskSessions, companies, createDb, heartbeatRuns, issues, activityLog, environmentLeases, companyMemberships, companySecrets, toolApplications, toolConnections, connectionGrants, toolConnectionInstalls, aiProviderDefaults } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { codexHistoryPointerRepair } from "./codex-history-pointer-repair.js";
import type { withVerifiedCodexHistoryCheckpoint } from "@paperclipai/adapter-codex-local/server";
const support = await getEmbeddedPostgresTestSupport();
describe.skipIf(!support.supported)("explicit Codex history pointer repair", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>, db: ReturnType<typeof createDb>;
  beforeAll(async () => { database = await startEmbeddedPostgresTestDatabase("history-pointer-"); db = createDb(database.connectionString); }, 90_000);
  afterAll(async () => { await database?.cleanup(); });
  async function fixture() {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID(), sourceId = randomUUID(), failureId = randomUUID();
    const oldId = randomUUID(), newId = randomUUID();
    const scope: unknown[] = [companyId, agentId, issueId, "/work/example", [null, null, null, null, null], null, "current-metadata-identity"];
    const scopeId = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
    await db.insert(companies).values({ id: companyId, name: "Pointer fixture", issuePrefix: `P${companyId.slice(0, 6)}` });
    await db.insert(agents).values({ id: agentId, companyId, name: "CLI", adapterType: "codex_local", status: "idle", adapterConfig: { engine: "cli" } });
    await db.insert(issues).values({ id: issueId, companyId, title: "Existing work", identifier: `PTR-${companyId}`, status: "in_progress", assigneeAgentId: agentId });
    await db.insert(heartbeatRuns).values([{ id: sourceId, companyId, agentId, status: "succeeded", runtimeMode: "legacy", sessionIdAfter: newId,
      createdAt: new Date("2026-11-05T01:00:00Z"), finishedAt: new Date("2026-11-05T01:01:00Z"), contextSnapshot: { issueId },
      resultJson: { configFreshness: { session: { nextFingerprint: "same-config" } } } },
    { id: failureId, companyId, agentId, status: "failed", errorCode: "codex_history_unavailable", createdAt: new Date("2026-11-05T02:00:00Z"),
      finishedAt: new Date("2026-11-05T02:01:00Z"), contextSnapshot: { issueId }, resultJson: { codexHistoryFailure: { phase: "prepare_or_restore" } } }]);
    const params = { sessionId: oldId, codexHistoryScope: scopeId, cwd: "/work/example", __paperclipConfigFingerprint: "same-config",
      paperclipAiCredentialIdentity: "current-metadata-identity", codexHome: "/old/ephemeral/home", extra: { preserve: true } };
    await db.insert(agentTaskSessions).values({ companyId, agentId, adapterType: "codex_local", taskKey: issueId,
      sessionParamsJson: params, sessionDisplayId: oldId, lastRunId: failureId, lastError: "History unavailable" });
    let verifiedId = newId;
    const verify = (async (input: { sessionId: string }, operation: (v: unknown) => Promise<unknown>) => {
      if (input.sessionId !== verifiedId) throw new Error("checkpoint mismatch");
      return operation({ receiptHash: "verified-receipt", scope, sessionId: verifiedId });
    }) as typeof withVerifiedCodexHistoryCheckpoint;
    let currentIdentity = params.paperclipAiCredentialIdentity;
    const repair = codexHistoryPointerRepair(db, { verify, identity: async () => currentIdentity });
    return { companyId, agentId, issueId, identifier: `PTR-${companyId}`, sourceId, failureId, oldId, newId, params, repair, verify, scope, actorId: "board", changeCheckpoint: () => { verifiedId = randomUUID(); }, changeIdentity: () => { currentIdentity = "changed-epoch"; }, remoteScope: () => { scope[5] = { transport: "ssh" }; } };
  }
  it("advertises the task's repair candidate only while its session still points to the failed run", async () => {
    const f = await fixture();
    const getCandidate = async () => (await activityService(db).runsForIssue(f.companyId, f.issueId))
      .find(run => run.runId === f.failureId)?.codexHistoryRepairCandidate;
    expect(await getCandidate()).toBe(true);
    await db.update(issues).set({ status: "done" }).where(eq(issues.id, f.issueId));
    expect(await getCandidate()).toBe(false);
    await db.update(issues).set({ status: "in_progress" }).where(eq(issues.id, f.issueId));
    const preview = await f.repair(f);
    await f.repair({ ...f, expectedToken: preview.token });
    expect(await getCandidate()).toBe(false);
  });

  it.each(["shared", "responsible_user"] as const)("uses the real runtime %s binding with absent adapter binding and no credential materialization", async mode => {
    const f = await fixture(), applicationId = randomUUID(), connectionId = randomUUID(), grantId = randomUUID(), secretId = randomUUID();
    await db.insert(companyMemberships).values({ companyId: f.companyId, principalType: "user", principalId: "board", status: "active", membershipRole: "owner" });
    await db.insert(toolApplications).values({ id: applicationId, companyId: f.companyId, name: "Metadata fixture", type: "rest_api" });
    await db.insert(toolConnections).values({ id: connectionId, companyId: f.companyId, applicationId, name: "Saved account", uid: randomUUID(),
      connectionPurpose: "ai", transport: "runtime_auth", status: "active", enabled: true, healthStatus: "ok", config: { ai: { provider: "openai", method: "subscription" }, aiIsolatedSubscription: true } });
    // Metadata only: deliberately no secret-version payload exists. Any
    // credential materializer would fail; the repair may read only this epoch.
    await db.insert(companySecrets).values({ id: secretId, companyId: f.companyId, key: "metadata_only", name: "Metadata only", aiSessionEpoch: 0 });
    await db.insert(connectionGrants).values({ id: grantId, companyId: f.companyId, connectionId,
      kind: mode === "shared" ? "organization" : "user", subjectUserId: mode === "shared" ? null : "board",
      credentialSecretRefs: [{ configPath: "ai.credential", secretId, versionSelector: "latest" }] });
    await db.insert(toolConnectionInstalls).values({ companyId: f.companyId, connectionId, targetType: "agent", targetId: f.agentId });
    if (mode === "responsible_user") await db.insert(aiProviderDefaults).values({ companyId: f.companyId, userId: "board", provider: "openai", grantId });
    const binding = mode === "shared" ? { mode, provider: "openai", method: "subscription", connectionId, grantId }
      : { mode, provider: "openai", method: "subscription" };
    await db.update(agents).set({ runtimeConfig: { aiConnection: binding }, adapterConfig: { engine: "cli", model: "gpt-6.1-sol" } }).where(eq(agents.id, f.agentId));
    await db.update(heartbeatRuns).set({ responsibleUserId: "board" }).where(eq(heartbeatRuns.id, f.sourceId));
    const identity = `${grantId}:board:${secretId}:0`;
    f.params.paperclipAiCredentialIdentity = identity; f.scope[6] = identity;
    f.params.codexHistoryScope = createHash("sha256").update(JSON.stringify(f.scope)).digest("hex");
    await db.update(agentTaskSessions).set({ sessionParamsJson: f.params }).where(eq(agentTaskSessions.agentId, f.agentId));
    const repair = codexHistoryPointerRepair(db, { verify: f.verify });
    const preview = await repair(f);
    expect(preview).toMatchObject({ repaired: false, sessionId: f.newId });
    await db.update(companySecrets).set({ aiSessionEpoch: 1 }).where(eq(companySecrets.id, secretId));
    await expect(repair({ ...f, expectedToken: preview.token })).rejects.toThrow();
    expect((await db.select().from(agentTaskSessions).where(eq(agentTaskSessions.agentId, f.agentId)))[0]?.sessionParamsJson?.sessionId).toBe(f.oldId);
    await db.update(companySecrets).set({ aiSessionEpoch: 0 }).where(eq(companySecrets.id, secretId));
    expect(await repair({ ...f, expectedToken: preview.token })).toMatchObject({ repaired: true, sessionId: f.newId });
    // Restore this synthetic stale row to reach the default selector's own
    // fail-closed branches, rather than failing earlier on an already-fixed row.
    await db.update(agentTaskSessions).set({ sessionParamsJson: f.params, sessionDisplayId: f.oldId, lastRunId: f.failureId }).where(eq(agentTaskSessions.agentId, f.agentId));
    for (const runtimeConfig of [{}, { aiConnection: { mode: "router", connectionId: randomUUID() } }]) {
      await db.update(agents).set({ runtimeConfig }).where(eq(agents.id, f.agentId));
      await expect(repair(f)).rejects.toMatchObject({ status: 409, details: { code: "codex_history_pointer_repair_identity_unavailable" } });
    }
  });

  it.each(["result", "usage"])("previews without writes and repairs only the exact existing pointer without starting work (%s)", async metadata => {
    const f = await fixture();
    if (metadata === "usage") await db.update(heartbeatRuns).set({ resultJson: {}, usageJson: { configFreshness: { session: { nextFingerprint: "same-config" } } } }).where(eq(heartbeatRuns.id, f.sourceId));
    const preview = await f.repair(f);
    const [before] = await db.select().from(agentTaskSessions).where(eq(agentTaskSessions.agentId, f.agentId));
    expect(before.sessionParamsJson).toEqual(f.params);
    expect(await db.select().from(activityLog).where(eq(activityLog.companyId, f.companyId))).toHaveLength(0);
    expect(await f.repair({ ...f, expectedToken: preview.token })).toMatchObject({ repaired: true, sessionId: f.newId });
    const [after] = await db.select().from(agentTaskSessions).where(eq(agentTaskSessions.id, before.id));
    expect(after.sessionParamsJson).toEqual({ ...f.params, sessionId: f.newId });
    expect(after).toMatchObject({ lastRunId: f.sourceId, sessionDisplayId: f.newId, lastError: null });
    expect(await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.companyId, f.companyId))).toHaveLength(2);
    expect(await db.select().from(activityLog).where(eq(activityLog.companyId, f.companyId))).toHaveLength(1);
  });
  it.each(["stale", "foreign_source", "current_mismatch", "active", "lease", "owner", "override", "identity", "remote", "alias", "live_process", "remote_lease"])("refuses changed or unsafe %s", async kind => {
    const f = await fixture(); const preview = await f.repair(f);
    if (kind === "stale") await db.update(agentTaskSessions).set({ lastError: "changed", updatedAt: new Date() }).where(eq(agentTaskSessions.agentId, f.agentId));
    if (kind === "foreign_source") await db.update(heartbeatRuns).set({ contextSnapshot: { issueId: randomUUID() } }).where(eq(heartbeatRuns.id, f.sourceId));
    if (kind === "current_mismatch") f.changeCheckpoint();
    if (kind === "active") await db.insert(heartbeatRuns).values({ companyId: f.companyId, agentId: f.agentId, status: "running", issueId: f.issueId });
    if (kind === "lease") await db.insert(environmentLeases).values({ companyId: f.companyId, heartbeatRunId: f.sourceId, provider: "local", status: "active" });
    if (kind === "identity") f.changeIdentity();
    if (kind === "remote") f.remoteScope();
    if (kind === "alias") await db.insert(agentTaskSessions).values({ companyId: f.companyId, agentId: f.agentId, adapterType: "codex_local", taskKey: f.identifier, sessionParamsJson: f.params });
    if (kind === "live_process") await db.update(heartbeatRuns).set({ processPid: process.pid }).where(eq(heartbeatRuns.id, f.sourceId));
    if (kind === "remote_lease") await db.insert(environmentLeases).values({ companyId: f.companyId, heartbeatRunId: f.sourceId, provider: "daytona", status: "released", releasedAt: new Date(), cleanupStatus: "success" });
    // Ownership is permanent once set; use the conversation-owner guard (another
    // disjunct in the same safety check) to exercise the "owner" unsafe case.
    if (kind === "owner") await db.update(issues).set({ conversationAgentId: f.agentId, conversationUserId: "owner-check", conversationState: "active" }).where(eq(issues.id, f.issueId));
    if (kind === "override") await db.update(issues).set({ assigneeAdapterOverrides: { adapterConfig: { engine: "acp" } } }).where(eq(issues.id, f.issueId));
    await expect(f.repair({ ...f, expectedToken: preview.token })).rejects.toThrow();
    const [saved] = await db.select().from(agentTaskSessions).where(and(eq(agentTaskSessions.agentId, f.agentId), eq(agentTaskSessions.taskKey, f.issueId)));
    expect(saved.sessionParamsJson).toEqual(f.params);
  });
});
