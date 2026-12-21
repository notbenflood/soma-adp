import { childHandbackDuty, registerExecutionControlWork } from "../services/execution-control-work.js";
import { SAVED_WORKSPACE_HANDBACK_APPROVAL_HOLD } from "../services/recovery/origins.js";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agentWakeupRequests, agents, approvals, environmentLeases, companyMemberships, issueApprovals, executionWorkspaces, heartbeatRuns, issueRecoveryActions, issueRelations, issueComments, issueThreadInteractions, issues } from "@soma-adp/db";
import { getServerAdapter } from "../adapters/index.js";
import { createLocalAgentJwt } from "../agent-auth-jwt.js";
import { deliverPendingChildHandbacks, reconcileParkedChildHandbacks } from "../services/recovery/child-run-handback.js";
import { documentService } from "../services/documents.js";
import { hasPendingTaskDecision } from "../services/task-status-reconciliation.js";
import { heartbeatService } from "../services/heartbeat.js";
import * as processIdentity from "../services/hot-restart.js";
import { getExecutionBlocker } from "../services/execution-blocker.js";
import { appendHeartbeatRunEvent } from "../services/heartbeat-run-events.js";
import { PROCESS_IDENTITY_RECORDED } from "../services/native-local-process-stop.js";
import { issueTreeControlService } from "../services/issue-tree-control.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import { startRunnerApiTestServer } from "./helpers/runner-api-server.js";
import { getEmbeddedPostgresTestSupport } from "./helpers/embedded-postgres.js";

const execute = vi.fn(async () => ({
  exitCode: 0, signal: null, timedOut: false, summary: "Fixture worker ran",
}));

const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("Manager workspace recovery over the native API", () => {
  let server: Awaited<ReturnType<typeof startRunnerApiTestServer>>;
  beforeAll(async () => {
    vi.stubEnv("SOMA_ADP_AGENT_JWT_SECRET", randomUUID());
    vi.spyOn(getServerAdapter("codex_local"), "execute").mockImplementation(execute);
    server = await startRunnerApiTestServer({
      resolveSession: async (req) => {
        const id = req.header("x-test-user");
        return id ? { user: { id, name: null, email: null }, session: { id: "fixture-session", userId: id } } : null;
      },
    });
    await instanceSettingsService(server.db).updateExperimental({ enableIsolatedWorkspaces: true });
  }, 60_000);
  afterAll(async () => {
    try {
      if (server) await heartbeatService(server.db).drainActiveRunExecutions();
    } finally {
      await server?.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  async function setup() {
    const parent = await server.fixture({ agentRole: "manager", responsibleUser: true });
    const { db } = server;
    await db.update(agents).set({ adapterType: "codex_local" }).where(eq(agents.id, parent.agentId));
    await db.update(heartbeatRuns).set({ runtimeMode: "legacy", issueId: parent.issueId, nativeIssueId: null })
      .where(eq(heartbeatRuns.id, parent.runId));
    const [workspace] = await db.insert(executionWorkspaces).values({
      companyId: parent.companyId, projectId: parent.projectId, projectWorkspaceId: parent.projectWorkspaceId,
      sourceIssueId: parent.issueId, cwd: parent.workspace, name: "Retained task directory",
      status: "active", mode: "isolated_workspace", strategyType: "project_primary",
      providerType: "local_fs", metadata: { source: "task_session" },
    }).returning();
    const binding = {
      projectId: parent.projectId, projectWorkspaceId: parent.projectWorkspaceId,
      executionWorkspaceId: workspace!.id, executionWorkspacePreference: "reuse_existing" as const,
      executionWorkspaceSettings: { mode: "isolated_workspace" as const },
    };
    await db.update(issues).set(binding).where(eq(issues.id, parent.issueId));
    const token = createLocalAgentJwt(parent.agentId, parent.companyId, "codex_local", parent.runId, parent.responsibleUserId)!;
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    async function createChild(name: string, status: "up_next" | "blocked" = "blocked") {
      const [worker] = await db.insert(agents).values({
        companyId: parent.companyId, name, reportsTo: parent.agentId, status: "idle", adapterType: "codex_local",
        runtimeConfig: { heartbeat: { wakeOnDemand: true } },
      }).returning();
      const [child] = await db.insert(issues).values({
        ...binding, companyId: parent.companyId, parentId: parent.issueId, status,
        workspaceBindingRevision: 0, title: name, assigneeAgentId: worker!.id,
      }).returning();
      return { child: child!, worker: worker! };
    }

    async function seedChild(name: string) {
      const { child, worker } = await createChild(name);
      const [failed] = await db.insert(heartbeatRuns).values({
        companyId: parent.companyId, agentId: worker.id, issueId: child.id,
        invocationSource: "assignment", triggerDetail: "system", contextSnapshot: { issueId: child.id },
        status: "failed", runtimeMode: "legacy", executionStage: "preparing",
        errorCode: "workspace_validation_failed", processStartedAt: null,
        resultJson: {
          workspaceValidation: { reason: "git_worktree_base_not_git_checkout", configurationReason: "local_path_requires_git_checkout" },
          executionRecovery: { providerWorkStarted: false },
        },
        finishedAt: new Date(),
      }).returning();
      const [action] = await db.insert(issueRecoveryActions).values({
        companyId: parent.companyId, sourceIssueId: child.id, ownerType: "board",
        kind: "workspace_validation", cause: "workspace_validation_failed", fingerprint: randomUUID(),
        previousOwnerAgentId: worker.id, returnOwnerAgentId: worker.id,
        evidence: { latestRunId: failed!.id },
        nextAction: "Board operator: repair the source task workspace link, project workspace cwd, or git checkout, then explicitly retry or reassign.",
      }).returning();
      return { child: child!, action: action!, failed: failed!, worker: worker! };
    }
    const post = (path: string, body: unknown, auth: Record<string, string> = headers) =>
      fetch(server.apiUrl + path, {
        method: "POST", headers: { "Content-Type": "application/json", ...auth }, body: JSON.stringify(body),
      });
    return { parent, workspace: workspace!, createChild, seedChild, post };
  }

  async function seedRootPlan(parent: Awaited<ReturnType<typeof setup>>["parent"]) {
    const { db } = server;
    const { document: plan } = await documentService(db).upsertIssueDocument({
      issueId: parent.issueId, key: "plan", title: "Private Launcher plan", format: "markdown",
      body: "Pending separate approval for Launcher implementation.",
      createdByAgentId: parent.agentId, createdByRunId: parent.runId,
    });
    const decision = {
      companyId: parent.companyId, issueId: parent.issueId, kind: "request_confirmation",
      status: "pending", continuationPolicy: "wake_assignee_on_accept",
      requestedResolverPolicy: "human_only" as const, effectiveResolverPolicy: "human_only" as const,
      effectiveResolverPolicySource: "requested" as const, resolverPolicyProvenance: "explicit" as const,
      sourceRunId: parent.runId, createdByAgentId: parent.agentId, addresseeUserId: parent.responsibleUserId,
      dismissedAt: new Date(), dismissedByUserId: parent.responsibleUserId,
      payload: {
        version: 1 as const, prompt: "Approve the Launcher plan?",
        target: { type: "issue_document" as const, issueId: parent.issueId, documentId: plan.id,
          key: "plan", revisionId: plan.latestRevisionId, revisionNumber: plan.latestRevisionNumber },
      },
    };
    const [confirmation] = await db.insert(issueThreadInteractions).values(decision).returning();
    return { confirmation: confirmation!, decision, plan };
  }

  it("reconstructs one scoped wake for both saved failures after a recycled local process group", async () => {
    const { parent, workspace, seedChild, post } = await setup();
    const { db } = server;
    const heartbeat = heartbeatService(db);
    const { confirmation, decision, plan } = await seedRootPlan(parent);
    expect(await hasPendingTaskDecision(db, parent.companyId, parent.issueId, null)).toBe(true);

    const children = await Promise.all([seedChild("Saved QA"), seedChild("Saved deployment")]);
    for (const { child, action } of children) {
      await db.insert(issueComments).values({ companyId: child.companyId, issueId: child.id,
        authorType: "system", body: action.nextAction!, createdAt: new Date(0) });
    }
    const [paused, dependent, approvalGated, outOfScope] = await Promise.all([
      seedChild("Paused"), seedChild("Dependency"), seedChild("Approval"), seedChild("Unrelated"),
    ]);
    await issueTreeControlService(db).createHold(parent.companyId, paused.child.id, {
      mode: "pause", actor: { actorType: "user", actorId: parent.responsibleUserId! },
    });
    await db.insert(issueRelations).values({
      companyId: parent.companyId, issueId: parent.blockerId, relatedIssueId: dependent.child.id, type: "blocks",
    });
    await db.insert(issueApprovals).values({
      companyId: parent.companyId, issueId: approvalGated.child.id, approvalId: parent.approvalId,
    });
    await db.update(issues).set({ parentId: null }).where(eq(issues.id, outOfScope.child.id));

    const managerCalls = vi.fn();
    let managerError: unknown;
    const adapter = vi.mocked(getServerAdapter("codex_local").execute);
    adapter.mockImplementation(async input => {
      if (input.agent.id === parent.agentId) {
        try {
          const run = await heartbeat.getRun(input.runId);
          expect(run?.contextSnapshot?.paperclipWorkspace).toMatchObject({ cwd: parent.workspace });
          expect(input.authToken).toBeTruthy();
          expect(input.context.paperclipWakeComment).toMatchObject({ body: expect.stringContaining("scoped Manager") });
          const auth = { Authorization: `Bearer ${input.authToken}` };
          const projectMcp = "/api/mcp/project-tools";
          const initialize = { jsonrpc: "2.0", id: 0, method: "initialize", params: {
            protocolVersion: "2025-06-18", capabilities: { elicitation: { form: {}, url: {} } },
            clientInfo: { name: "codex-mcp-client", title: "Codex", version: "0.177.4" },
          } };
          const initialized = await post(projectMcp, initialize, auth);
          expect(initialized.status, await initialized.clone().text()).toBe(200);
          expect(await initialized.json()).toMatchObject({ jsonrpc: "2.0", id: 0, result: {
            protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } },
          } });
          const notification = await post(projectMcp, { jsonrpc: "2.0", method: "notifications/initialized" }, auth);
          expect(notification.status).toBe(202);
          expect(await notification.text()).toBe("");
          const listed = await post(projectMcp, { jsonrpc: "2.0", id: 1, method: "tools/list",
            params: { _meta: { progressToken: 0 } } }, auth);
          expect(await listed.json()).toEqual({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
          const call = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "set-task-introduction" } };
          for (const invalid of [call, [initialize, call], [initialize], { ...initialize, jsonrpc: undefined },
            { ...initialize, id: undefined }, { ...initialize, method: "ping" },
            { jsonrpc: "2.0", id: 4, method: "notifications/initialized" }]) {
            expect((await post(projectMcp, invalid, auth)).status).toBe(403);
          }
          for (const alternate of [`${projectMcp}/`, `${projectMcp}?extra=1`, "/api/mcp/Project-tools"]) {
            expect((await post(alternate, initialize, auth)).status).toBe(403);
          }
          expect((await fetch(server.apiUrl + projectMcp, { method: "DELETE", headers: auth })).status).toBe(403);
          const foreignToken = createLocalAgentJwt(parent.agentId, randomUUID(), "codex_local", input.runId)!;
          expect((await post(projectMcp, initialize, { Authorization: `Bearer ${foreignToken}` })).status).toBe(401);
          const savedResult = run?.resultJson ?? null;
          await db.update(heartbeatRuns).set({ resultJson: { ...savedResult, executionCancellation: { state: "requested" } } })
            .where(eq(heartbeatRuns.id, input.runId));
          try {
            const revoked = await post(projectMcp, initialize, auth);
            expect(revoked.status).toBe(403);
            expect(await revoked.json()).toMatchObject({ code: "agent_run_cancelled" });
          } finally {
            await db.update(heartbeatRuns).set({ resultJson: savedResult }).where(eq(heartbeatRuns.id, input.runId));
          }
          const denied = await post(`/api/agents/${children[0]!.worker.id}/wakeup`, {
            source: "on_demand", triggerDetail: "manual", reason: "retry_failed_run", failedRunId: children[0]!.failed.id,
          }, auth);
          expect(denied.status, await denied.text()).toBe(403);
          const decisionAttempt = await post(`/api/issues/${parent.issueId}/interactions/${confirmation!.id}/accept`, {}, auth);
          expect(decisionAttempt.status, await decisionAttempt.text()).toBe(403);
          for (const path of [
            `/api/issues/${parent.issueId}/comments`,
            `/api/issues/${outOfScope.child.id}/comments`,
            `/api/issues/${approvalGated.child.id}/comments`,
          ]) {
            const blocked = await post(path, { body: "Continue implementation.", resume: true }, auth);
            expect(blocked.status, await blocked.text()).toBe(403);
          }
          for (const { child } of children) {
            const resume = () => post(`/api/issues/${child.id}/comments`, {
              body: "Continue in the retained task directory.", resume: true,
            }, auth);
            for (const response of await Promise.all([resume(), resume()])) {
              expect(response.status, await response.text()).toBe(201);
            }
            await vi.waitFor(async () => {
              const [saved] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.sourceIssueId, child.id));
              expect(saved?.status).toBe("resolved");
            });
            const replay = await resume();
            expect(replay.status, await replay.text()).toBe(201);
            const changed = await post(`/api/issues/${child.id}/comments`, {
              body: "An unrelated new instruction.", resume: true,
            }, auth);
            expect(changed.status, await changed.text()).toBe(403);
          }
          managerCalls();
        } catch (error) {
          managerError = error;
          throw error;
        }
      }
      return execute();
    });
    const pid = 424242;
    const startedAt = new Date("2025-01-02T05:07:06Z");
    const finishedAt = new Date("2025-01-02T05:13:21Z");
    const replacementStartedAt = "2025-01-02T22:11:19.000Z";
    const originalKill = process.kill;
    let pidProbeError: string | undefined;
    let groupProbeError: string | undefined;
    const probe = vi.spyOn(process, "kill").mockImplementation((target, signal) => {
      if (Math.abs(target) !== pid) return originalKill(target, signal);
      expect(signal).toBe(0);
      const code = target > 0 ? pidProbeError : groupProbeError;
      if (code) throw Object.assign(new Error(code), { code });
      return true;
    });
    const readStart = vi.spyOn(processIdentity, "readProcessStartedAt").mockResolvedValue(replacementStartedAt);
    const readLeader = vi.spyOn(processIdentity, "readDarwinProcessGroupLeader").mockResolvedValue(replacementStartedAt);
    const held = async () => expect(await getExecutionBlocker(db, parent.companyId, parent.issueId))
      .toMatchObject({ runId: parent.runId, cause: "execution_owner_active" });
    try {
      const reconcile = () => reconcileParkedChildHandbacks(db, heartbeat.wakeup);
      await reconcile();
      expect(await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, parent.agentId))).toHaveLength(0);
      await db.update(heartbeatRuns).set({ status: "cancelled", errorCode: "operator_interrupted", finishedAt,
        processPid: pid, processGroupId: pid, processStartedAt: startedAt,
        runnerProfileJson: { adapterDispatch: { adapterType: "codex_local" } },
      })
        .where(eq(heartbeatRuns.id, parent.runId));
      await db.update(issues).set({
        executionRunId: null, status: "blocked", executionWorkspacePreference: "reuse_existing", workspaceBindingRevision: 8,
        responsibleUserId: parent.responsibleUserId,
      }).where(eq(issues.id, parent.issueId));
      // A dismissed confirmation with a tool action, even on the same plan,
      // still gates the root and must prevent the recovery turn from enqueueing.
      const [toolGate] = await db.insert(issueThreadInteractions).values({
        ...decision, payload: { ...decision.payload, toolAction: {
          version: 1, actionRequestId: randomUUID(), invocationId: randomUUID(), toolName: "launch",
          toolDisplayName: "Launch", connectionId: null, applicationId: null, appDisplayName: null,
          risk: "write", previewMarkdown: "Start implementation", argumentsSummaryJson: "{}",
          argumentsHash: "fixture", expiresAt: new Date(Date.now() + 60_000).toISOString(),
        } },
      }).returning();
      await reconcile();
      expect(await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, parent.agentId))).toHaveLength(0);
      await db.update(issueThreadInteractions).set({ status: "cancelled" }).where(eq(issueThreadInteractions.id, toolGate!.id));
      await held(); // Historical rows without a source receipt stay conservative.
      const recordIdentity = (targetKind: string, hostname: string, processGroupId = pid) =>
        appendHeartbeatRunEvent(db, {
          companyId: parent.companyId, runId: parent.runId, agentId: parent.agentId,
          eventType: PROCESS_IDENTITY_RECORDED, stream: "system", level: "info", message: "Fixture process identity",
          payload: { targetKind, hostname, processPid: pid, processGroupId, processStartedAt: startedAt.toISOString() },
        });
      await recordIdentity("remote", os.hostname());
      await held();
      await recordIdentity("local", "another-host");
      await held();
      await recordIdentity("local", os.hostname(), pid + 1);
      await held();
      await recordIdentity("local", os.hostname());

      const [lease] = await db.insert(environmentLeases).values({
        companyId: parent.companyId, heartbeatRunId: parent.runId, provider: "local",
      }).returning();
      await held();
      await db.update(environmentLeases).set({ releasedAt: finishedAt, status: "expired" })
        .where(eq(environmentLeases.id, lease!.id));

      readStart.mockResolvedValueOnce(null);
      await held(); // Individual birth is unavailable.
      readStart.mockResolvedValueOnce(startedAt.toISOString());
      await held(); // The original leader still exists.
      pidProbeError = "ESRCH";
      await held(); // Leader exited, but descendants still own the group.
      pidProbeError = "EPERM";
      await held();
      pidProbeError = undefined;
      groupProbeError = "EPERM";
      await held();
      groupProbeError = undefined;
      readLeader.mockResolvedValueOnce(null);
      await held(); // The replacement PID is not established as this group leader.
      readLeader.mockRejectedValueOnce(new Error("ps failed"));
      await held();
      readLeader.mockResolvedValueOnce("2025-01-02T05:12:59.000Z");
      await held(); // Conflicting or overlapping birth evidence leaves the hold.

      await deliverPendingChildHandbacks(db, heartbeat.wakeup, heartbeat.dispatchPendingNativeStatusWakeups);
      expect(await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, parent.agentId))).toHaveLength(0);
      const startup = childHandbackDuty(db, heartbeat.wakeup, heartbeat.dispatchPendingNativeStatusWakeups);
      await startup.run();
      const admitted = await db.select({ status: agentWakeupRequests.status, reason: agentWakeupRequests.reason,
        error: agentWakeupRequests.error, runId: agentWakeupRequests.runId }).from(agentWakeupRequests)
        .where(eq(agentWakeupRequests.agentId, parent.agentId));
      expect(admitted).toEqual([expect.objectContaining({ runId: expect.any(String) })]);
      await vi.waitFor(async () => {
        if (managerError) throw managerError;
        expect(managerCalls).toHaveBeenCalledTimes(1);
        for (const { child, worker, action, failed } of children) {
          const runs = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId, child.id));
          expect(runs).toHaveLength(2);
          expect(runs.find(run => run.id !== failed.id)).toMatchObject({
            status: "succeeded", agentId: worker.id, retryOfRunId: null,
            contextSnapshot: { executionWorkspaceId: workspace.id, paperclipWorkspace: { cwd: parent.workspace } },
          });
          const [saved] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, action.id));
          expect(saved).toMatchObject({ status: "resolved" });
          const [task] = await db.select().from(issues).where(eq(issues.id, child.id));
          expect(task).toMatchObject({ assigneeAgentId: worker.id, executionWorkspaceId: workspace.id });
        }
      }, { timeout: 8_000 });
      await reconcile();
      const wakes = await db.select().from(agentWakeupRequests).where(and(
        eq(agentWakeupRequests.companyId, parent.companyId), eq(agentWakeupRequests.agentId, parent.agentId),
      ));
      expect(wakes).toHaveLength(1);
      expect(wakes[0]).toMatchObject({ requestedByActorType: "system", payload: { issueId: parent.issueId } });
      expect(wakes[0]?.payload).toMatchObject({
        workspaceId: workspace.id, workspaceBindingRevision: 8,
        failedRunIds: expect.arrayContaining(children.map(({ failed }) => failed.id)),
        children: expect.arrayContaining(children.map(({ child, action, failed }) => ({
          issueId: child.id, actionId: action.id, failedRunId: failed.id,
        }))),
      });
      expect(wakes[0]?.payload?.children).toHaveLength(2);
      const [root] = await db.select().from(issues).where(eq(issues.id, parent.issueId));
      expect(root).toMatchObject({ assigneeAgentId: parent.agentId, executionWorkspaceId: workspace.id,
        executionWorkspacePreference: "reuse_existing", workspaceBindingRevision: 8 });
      for (const control of [paused, dependent, approvalGated, outOfScope]) {
        const runs = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(eq(heartbeatRuns.issueId, control.child.id));
        expect(runs).toEqual([{ id: control.failed.id }]);
        const [action] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, control.action.id));
        expect(action?.status).toBe("active");
      }
      const [stillPending] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, confirmation!.id));
      expect(stillPending).toEqual(confirmation);
      expect(await hasPendingTaskDecision(db, parent.companyId, parent.issueId, null)).toBe(true);
      expect(await documentService(db).getIssueDocumentByKey(parent.issueId, "plan")).toMatchObject({
        latestRevisionId: plan.latestRevisionId, body: plan.body,
      });
      const managerRuns = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.agentId, parent.agentId));
      expect(managerRuns).toHaveLength(2);
      expect(managerRuns.find(run => run.id !== parent.runId)).toMatchObject({ id: wakes[0]?.runId, issueId: parent.issueId });
      const [approval] = await db.select().from(approvals).where(eq(approvals.id, parent.approvalId));
      expect(approval?.status).toBe("pending");
    } finally {
      probe.mockRestore();
      readStart.mockRestore();
      readLeader.mockRestore();
      adapter.mockImplementation(execute);
    }
  }, 30_000);

  it.each(["startup reconciliation", "delivery on the running app"])(
    "re-arms only eligible saved children after native approval release via %s",
    async delivery => {
      const { parent, workspace, seedChild, post } = await setup();
      const { db } = server;
      const heartbeat = heartbeatService(db);
      const { confirmation, plan } = await seedRootPlan(parent);
      const { action, child, failed, worker } = await seedChild("Saved before approval");
      const stillHeld = await seedChild("Saved child with its own pending approval");
      await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() })
        .where(eq(heartbeatRuns.id, parent.runId));
      await db.update(issues).set({ status: "blocked", executionRunId: null })
        .where(eq(issues.id, parent.issueId));
      await db.update(companyMemberships).set({ membershipRole: "owner" }).where(and(
        eq(companyMemberships.companyId, parent.companyId), eq(companyMemberships.principalId, parent.responsibleUserId!),
      ));

      execute.mockClear();
      const adapter = vi.mocked(getServerAdapter("codex_local").execute);
      let managerError: unknown;
      adapter.mockImplementation(async input => {
        if (input.agent.id === parent.agentId) {
          try {
            const response = await post(`/api/issues/${child.id}/comments`, {
              body: "Continue staging in your saved workspace.", resume: true,
            }, { Authorization: `Bearer ${input.authToken}` });
            expect(response.status, await response.text()).toBe(201);
          } catch (error) {
            managerError = error;
            throw error;
          }
        }
        return execute();
      });

      heartbeat.startTaskDrain();
      try {
        const reconcile = () => reconcileParkedChildHandbacks(db, heartbeat.wakeup);
        const managerWakes = () => db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, parent.agentId));
        await reconcile();
        const [firstWake] = await managerWakes();
        expect(firstWake?.runId).toBeTruthy();
        expect(await heartbeat.getRun(firstWake!.runId!)).toMatchObject({ status: "queued" });
        await db.insert(issueApprovals).values([parent.issueId, stillHeld.child.id].map(issueId => ({
          companyId: parent.companyId, issueId, approvalId: parent.approvalId,
        })));
        heartbeat.stopTaskDrain();
        await heartbeat.resumeQueuedRuns();
        await vi.waitFor(async () => {
          expect(await heartbeat.getRun(firstWake!.runId!)).toMatchObject({
            status: "failed", errorCode: SAVED_WORKSPACE_HANDBACK_APPROVAL_HOLD,
            executionStage: "settled", processStartedAt: null,
          });
        }, { timeout: 8_000 });
        expect(execute).not.toHaveBeenCalled();
        const [beforeRelease] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, action.id));
        expect(beforeRelease?.status).toBe("active");

        if (delivery === "delivery on the running app") {
          await registerExecutionControlWork(server.deliveryWork, [
            childHandbackDuty(db, heartbeat.wakeup, heartbeat.dispatchPendingNativeStatusWakeups),
          ]).ready;
        }
        expect(await managerWakes()).toHaveLength(1);
        const release = () => fetch(`${server.apiUrl}/api/issues/${parent.issueId}/approvals/${parent.approvalId}`, {
          method: "DELETE", headers: { "x-test-user": parent.responsibleUserId!, Origin: server.apiUrl },
        });
        for (const response of await Promise.all([release(), release()])) {
          expect(response.status, await response.text()).toBe(200);
        }
        if (delivery === "startup reconciliation") {
          // The release notification had no listener. Startup must reconstruct
          // eligibility from the durable gate and terminal receipt alone.
          expect(await managerWakes()).toHaveLength(1);
          await reconcile();
        }

        await vi.waitFor(async () => {
          if (managerError) throw managerError;
          const wakes = await managerWakes();
          expect(wakes).toHaveLength(2);
          const rearmed = wakes.find(wake => wake.id !== firstWake!.id)!;
          expect(rearmed.idempotencyKey).not.toBe(firstWake!.idempotencyKey);
          expect(rearmed.payload).toMatchObject({ failedRunIds: [failed.id], workspaceId: workspace.id });
          expect(await heartbeat.getRun(rearmed.runId!)).toMatchObject({ status: "succeeded" });
          const runs = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId, child.id));
          expect(runs).toHaveLength(2);
          expect(runs.find(run => run.id !== failed.id)).toMatchObject({
            status: "succeeded", agentId: worker.id,
            contextSnapshot: { executionWorkspaceId: workspace.id, paperclipWorkspace: { cwd: parent.workspace } },
          });
        }, { timeout: 22_000 });

        await reconcile();
        expect(await managerWakes()).toHaveLength(2);
        const [afterRelease] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, action.id));
        expect(afterRelease).toMatchObject({ status: "resolved", outcome: "restored" });
        const [approval] = await db.select().from(approvals).where(eq(approvals.id, parent.approvalId));
        expect(approval?.status).toBe("pending");
        const [planDecision] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, confirmation.id));
        expect(planDecision).toEqual(confirmation);
        expect(await documentService(db).getIssueDocumentByKey(parent.issueId, "plan")).toMatchObject({
          latestRevisionId: plan.latestRevisionId, body: plan.body,
        });
        const [heldAction] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, stillHeld.action.id));
        expect(heldAction?.status).toBe("active");
        const heldRuns = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(eq(heartbeatRuns.issueId, stillHeld.child.id));
        expect(heldRuns).toEqual([{ id: stillHeld.failed.id }]);
      } finally {
        heartbeat.stopTaskDrain();
        adapter.mockImplementation(execute);
      }
    },
    40_000,
  );

  it("replaces only the release-selected handback once through startup and resumes both original children", async () => {
    const { parent, workspace, seedChild, post } = await setup();
    const { db } = server;
    const heartbeat = heartbeatService(db);
    const { confirmation } = await seedRootPlan(parent);
    const children = await Promise.all([seedChild("Original QA"), seedChild("Original deployment")]);
    const [heldChild, unrelated] = await Promise.all([seedChild("Still awaiting approval"), seedChild("Outside Manager scope")]);
    await db.insert(issueApprovals).values({
      companyId: parent.companyId, issueId: heldChild.child.id, approvalId: parent.approvalId,
    });
    await db.update(issues).set({ parentId: null }).where(eq(issues.id, unrelated.child.id));
    const [unrelatedWake] = await db.insert(agentWakeupRequests).values({
      companyId: parent.companyId, agentId: unrelated.worker.id, source: "on_demand",
      triggerDetail: "system", reason: "fixture_unrelated", payload: { issueId: unrelated.child.id },
    }).returning();
    await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, parent.runId));
    await db.update(issues).set({ status: "blocked", executionRunId: null, workspaceBindingRevision: 8 })
      .where(eq(issues.id, parent.issueId));
    await db.update(companyMemberships).set({ membershipRole: "owner" }).where(and(
      eq(companyMemberships.companyId, parent.companyId), eq(companyMemberships.principalId, parent.responsibleUserId!),
    ));

    const transport = "Send message error Transport [codex_rmcp_client::tool_list_changes::ToolListChanges<codex_rmcp_client::rmcp_client::session_expiry_transport::SessionExpiryTransport<codex_rmcp_client::event_notification_transport::EventNotificationTransport<rmcp::transport::worker::WorkerTransport<rmcp::transport::streamable_http_client::StreamableHttpClientWorker<codex_rmcp_client::http_client_adapter::StreamableHttpClientAdapter>>>>>] error: Client error: unexpected server response: HTTP 403: {\"error\":\"This Manager recovery run may only resume its admitted child assignments.\"}, when send initialize request";
    const error = `error creating thread: Fatal error: Failed to initialize session: required MCP servers failed to initialize: paperclip-projects: handshaking with MCP server failed: ${transport}: ${transport}`;
    const stdout = JSON.stringify({ type: "turn.failed", error: { message: error } }) + "\n";
    expect(stdout).toHaveLength(1417);
    const historicalFailure = {
      status: "failed", errorCode: "adapter_failed", error, exitCode: 1, signal: null,
      executionStage: "dispatching", processStartedAt: new Date(), finishedAt: new Date(),
      runnerProfileJson: { adapterDispatch: { adapterType: "codex_local" } },
      resultJson: { stdout },
    };
    const wakes = () => db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, parent.agentId));
    const startup = (reviewedRunId?: string, wakeup = heartbeat.wakeup) =>
      childHandbackDuty(db, wakeup, heartbeat.dispatchPendingNativeStatusWakeups, reviewedRunId).run();
    const adapter = vi.mocked(getServerAdapter("codex_local").execute);
    let managerError: unknown;
    adapter.mockImplementation(async input => {
      if (input.agent.id === parent.agentId) {
        try {
          expect((await heartbeat.getRun(input.runId))?.contextSnapshot).toMatchObject({
            executionWorkspaceId: workspace.id, paperclipWorkspace: { cwd: parent.workspace },
          });
          const auth = { Authorization: `Bearer ${input.authToken}` };
          for (const { child } of children) {
            const response = await post(`/api/issues/${child.id}/comments`, {
              body: "Continue in the original workspace.", resume: true,
            }, auth);
            expect(response.status, await response.text()).toBe(201);
          }
        } catch (error) {
          managerError = error;
          throw error;
        }
      }
      return execute();
    });
    heartbeat.startTaskDrain();
    try {
      await startup();
      const [first] = await wakes();
      const predecessor = first!.runId!;
      const selected = () => startup(predecessor);
      const [otherManager] = await db.insert(agents).values({
        companyId: parent.companyId, name: "Replacement Manager", role: "manager", status: "idle", adapterType: "codex_local",
      }).returning();
      // The current schema prevents reassigning an owned task. Model imported
      // history from before that constraint by seeding the prior run and wake under a different Manager.
      const setHistoricalManager = (agentId: string, historical: typeof first) => db.transaction(async tx => {
        await tx.update(heartbeatRuns).set({ agentId }).where(eq(heartbeatRuns.id, historical!.runId!));
        await tx.update(agentWakeupRequests).set({ agentId }).where(eq(agentWakeupRequests.id, historical!.id));
      });
      expect(await heartbeat.getRun(first!.runId!)).toMatchObject({ status: "queued" });
      await selected();
      expect(await wakes()).toHaveLength(1);
      const setFirst = (patch: Partial<typeof heartbeatRuns.$inferInsert>) =>
        db.update(heartbeatRuns).set(patch).where(eq(heartbeatRuns.id, first!.runId!));
      await setFirst({ status: "succeeded", finishedAt: new Date() });
      await selected();
      expect(await wakes()).toHaveLength(1);
      await setFirst(historicalFailure);
      await startup();
      expect(await wakes()).toHaveLength(1);
      await startup(randomUUID());
      expect(await wakes()).toHaveLength(1);
      // No diagnostic text qualifies an unlinked or unselected predecessor.
      await setFirst({ wakeupRequestId: null });
      await selected();
      expect(await wakes()).toHaveLength(1);
      await setFirst({ wakeupRequestId: first!.id, error: null, resultJson: null });
      await deliverPendingChildHandbacks(db, heartbeat.wakeup, heartbeat.dispatchPendingNativeStatusWakeups);
      expect(await wakes()).toHaveLength(1);
      await db.update(issues).set({ workspaceBindingRevision: 9 }).where(eq(issues.id, parent.issueId));
      await selected();
      expect(await wakes()).toHaveLength(1);
      await db.update(issues).set({ workspaceBindingRevision: 8 }).where(eq(issues.id, parent.issueId));
      await setHistoricalManager(otherManager!.id, first);
      await selected();
      expect(await wakes()).toHaveLength(0);
      await setHistoricalManager(parent.agentId, first);
      const originalAction = children[0]!.action;
      await db.update(issueRecoveryActions).set({ status: "resolved" }).where(eq(issueRecoveryActions.id, originalAction.id));
      await selected();
      expect(await wakes()).toHaveLength(1);
      await db.update(issueRecoveryActions).set({ status: "active" }).where(eq(issueRecoveryActions.id, originalAction.id));
      const priorChild = children[0]!;
      const [priorSuccessor] = await db.insert(heartbeatRuns).values({
        companyId: parent.companyId, agentId: priorChild.worker.id, issueId: priorChild.child.id, scopeKind: "issue",
        status: "succeeded", retryOfRunId: priorChild.failed.id, finishedAt: new Date(),
      }).returning({ id: heartbeatRuns.id });
      await selected();
      expect(await wakes()).toHaveLength(1);
      await db.delete(heartbeatRuns).where(eq(heartbeatRuns.id, priorSuccessor!.id));
      const [previousComment] = await db.insert(issueComments).values({
        companyId: parent.companyId, issueId: children[0]!.child.id, body: "Prior child action",
        authorType: "agent", authorAgentId: parent.agentId, createdByRunId: predecessor, deletedAt: new Date(),
      }).returning();
      await selected();
      expect(await wakes()).toHaveLength(1);
      await db.delete(issueComments).where(eq(issueComments.id, previousComment!.id));
      const loseAcknowledgement: typeof heartbeat.wakeup = async (agentId, options) => {
        expect(await heartbeat.wakeup(agentId, options)).toMatchObject({ status: "queued" });
        throw new Error("Simulated acknowledgement loss after commit");
      };
      const admission = await Promise.allSettled([
        startup(predecessor, loseAcknowledgement), startup(predecessor, loseAcknowledgement),
      ]);
      expect(admission).toEqual(expect.arrayContaining([
        expect.objectContaining({ status: "fulfilled" }),
        { status: "rejected", reason: expect.objectContaining({ message: "Simulated acknowledgement loss after commit" }) },
      ]));
      const replacement = (await wakes()).find(wake => wake.id !== first!.id)!;
      expect(await wakes()).toHaveLength(2);
      expect(replacement.payload).toMatchObject({
        ...first!.payload, startupReplacementOfRunId: first!.runId,
      });
      expect(await heartbeat.getRun(replacement.runId!)).toMatchObject({ status: "queued", agentId: parent.agentId });
      const setReplacement = (patch: Partial<typeof heartbeatRuns.$inferInsert>) =>
        db.update(heartbeatRuns).set(patch).where(eq(heartbeatRuns.id, replacement.runId!));
      for (const status of ["failed", "cancelled", "succeeded"]) {
        await setReplacement({ ...historicalFailure, status });
        await selected();
        expect(await wakes()).toHaveLength(2);
      }
      await setReplacement({
        ...historicalFailure, status: "failed", processStartedAt: null,
        errorCode: SAVED_WORKSPACE_HANDBACK_APPROVAL_HOLD, executionStage: "settled",
        resultJson: { executionRecovery: { providerWorkStarted: false } },
      });
      await deliverPendingChildHandbacks(db, heartbeat.wakeup, heartbeat.dispatchPendingNativeStatusWakeups);
      await selected();
      expect(await wakes()).toHaveLength(2);
      // Simulate an accepted wake whose run ID has not yet been recorded.
      await db.update(agentWakeupRequests).set({ runId: null }).where(eq(agentWakeupRequests.id, replacement.id));
      await selected();
      expect(await wakes()).toHaveLength(2);
      await setHistoricalManager(otherManager!.id, first);
      await setHistoricalManager(otherManager!.id, replacement);
      await selected();
      expect(await wakes()).toHaveLength(0);
      await setHistoricalManager(parent.agentId, first);
      await setHistoricalManager(parent.agentId, replacement);
      await db.update(agentWakeupRequests).set({ runId: replacement.runId }).where(eq(agentWakeupRequests.id, replacement.id));
      await setReplacement({ status: "queued", finishedAt: null, processStartedAt: null, exitCode: null, error: null,
        errorCode: null, executionStage: null, resultJson: null });

      heartbeat.stopTaskDrain();
      await heartbeat.resumeQueuedRuns();
      await vi.waitFor(async () => {
        if (managerError) throw managerError;
        expect(await heartbeat.getRun(replacement.runId!)).toMatchObject({ status: "succeeded" });
        for (const { child, failed, worker, action } of children) {
          const runs = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId, child.id));
          expect(runs).toHaveLength(2);
          expect(runs.find(run => run.id !== failed.id)).toMatchObject({
            status: "succeeded", agentId: worker.id, contextSnapshot: { executionWorkspaceId: workspace.id },
          });
          const [saved] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, action.id));
          expect(saved).toMatchObject({ status: "resolved", outcome: "restored" });
        }
      }, { timeout: 12_000 });
      await selected();
      expect(await wakes()).toHaveLength(2);
      for (const control of [heldChild, unrelated]) {
        expect(await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(eq(heartbeatRuns.issueId, control.child.id)))
          .toEqual([{ id: control.failed.id }]);
      }
      const [pending] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, confirmation.id));
      expect(pending).toEqual(confirmation);
      const [stillQueued] = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.id, unrelatedWake!.id));
      expect(stillQueued).toEqual(unrelatedWake);
      const fresh = await seedChild("Independent child incident on the same parent");
      heartbeat.startTaskDrain();
      await selected();
      const freshWake = (await wakes()).find(wake => wake.id !== first!.id && wake.id !== replacement.id);
      expect(freshWake?.payload).toMatchObject({ failedRunIds: [fresh.failed.id], children: [{
        issueId: fresh.child.id, failedRunId: fresh.failed.id, actionId: fresh.action.id,
      }] });
      expect(freshWake?.payload).not.toHaveProperty("startupReplacementOfRunId");
    } finally {
      heartbeat.stopTaskDrain();
      adapter.mockImplementation(execute);
    }
  }, 40_000);

  it("continues both saved worker assignments once through scoped resume", async () => {
    execute.mockClear();
    const { parent, workspace, seedChild, post } = await setup();
    const { db } = server;
    for (const name of ["QA", "Deployment"]) {
      const { child, action, failed, worker } = await seedChild(name);
      const resume = () => post(`/api/issues/${child.id}/comments`, {
        body: "Workspace preparation corrected. Continue staging checks.", resume: true,
      });
      const responses = await Promise.all([resume(), resume()]);
      for (const response of responses) expect(response.status, await response.text()).toBe(201);
      await vi.waitFor(async () => {
        const successors = await db.select().from(heartbeatRuns).where(and(
          eq(heartbeatRuns.companyId, parent.companyId), eq(heartbeatRuns.issueId, child.id),
        ));
        expect(successors).toHaveLength(2);
        expect(successors.find(run => run.id !== failed!.id)).toMatchObject({
          status: "succeeded", agentId: worker.id, retryOfRunId: null,
          contextSnapshot: { executionWorkspaceId: workspace!.id, paperclipWorkspace: { cwd: parent.workspace } },
        });
      }, { timeout: 8_000 });
      const [saved] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, action!.id));
      expect(saved).toMatchObject({ status: "resolved", outcome: "restored" });
      const repeated = await resume();
      expect(repeated.status, await repeated.text()).toBe(201);
      const heartbeat = heartbeatService(db);
      const successors = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId, child.id));
      expect(successors).toHaveLength(2);
      await heartbeat.waitForRunExecutionDrain(successors.find(run => run.id !== failed!.id)!.id);
      const [task] = await db.select().from(issues).where(eq(issues.id, child.id));
      expect(task).toMatchObject({ assigneeAgentId: worker.id, executionWorkspaceId: workspace!.id });
    }
    const companyRuns = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.companyId, parent.companyId));
    expect(companyRuns).toHaveLength(5);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(await readFile(join(parent.workspace, "sample.txt"), "utf8")).toBe("API escape hatch fixture\n");
  }, 30_000);

  it("uses the same continuation for a newly parked pre-launch failure", async () => {
    const { parent, workspace, createChild, post } = await setup();
    const { db } = server;
    const { child, worker } = await createChild("Fresh workspace recovery", "up_next");
    await db.update(agents).set({ adapterConfig: { workspaceStrategy: { type: "git_worktree" } } })
      .where(eq(agents.id, worker.id));
    const heartbeat = heartbeatService(db);
    const original = await heartbeat.wakeup(worker.id, {
      source: "assignment", triggerDetail: "system", reason: "issue_assigned",
      contextSnapshot: { issueId: child.id },
    });
    expect(original).toBeTruthy();
    await vi.waitFor(async () => {
      expect(await heartbeat.getRun(original!.id)).toMatchObject({
        status: "failed", processStartedAt: null, errorCode: "workspace_validation_failed",
      });
      const [incident] = await db.select().from(issueRecoveryActions)
        .where(eq(issueRecoveryActions.sourceIssueId, child.id));
      expect(incident).toMatchObject({
        status: "active", ownerType: "board", evidence: { latestRunId: original!.id },
      });
      expect(incident?.nextAction).toContain("scoped resume comment");
    }, { timeout: 8_000 });
    await heartbeat.waitForRunExecutionDrain(original!.id);
    await db.update(agents).set({ adapterConfig: {} }).where(eq(agents.id, worker.id));

    const response = await post(`/api/issues/${child.id}/comments`, {
      body: "Removed the unintended Git worktree strategy. Continue in the retained task directory.", resume: true,
    });
    expect(response.status, await response.text()).toBe(201);
    const successor = await vi.waitFor(async () => {
      const runs = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId, child.id));
      expect(runs).toHaveLength(2);
      const run = runs.find(run => run.id !== original!.id);
      expect(run).toMatchObject({
        status: "succeeded", agentId: worker.id, retryOfRunId: null,
        contextSnapshot: { executionWorkspaceId: workspace.id, paperclipWorkspace: { cwd: parent.workspace } },
      });
      const [incident] = await db.select().from(issueRecoveryActions)
        .where(eq(issueRecoveryActions.sourceIssueId, child.id));
      expect(incident).toMatchObject({ status: "resolved", outcome: "restored" });
      return run!;
    }, { timeout: 8_000 });
    await heartbeat.waitForRunExecutionDrain(successor.id);
  });

  it("preserves pause, dependency, strategy, started-work, and actor gates", async () => {
    const { parent, seedChild, post } = await setup();
    const { db } = server;
    const scenarios = ["dependency", "explicit strategy", "started", "unrelated", "pause"] as const;
    for (const scenario of scenarios) {
      const { child, action, failed } = await seedChild(scenario);
      let auth: Record<string, string> | undefined;
      if (scenario === "dependency") {
        await db.insert(issueRelations).values({
          companyId: parent.companyId, issueId: parent.blockerId, relatedIssueId: child.id, type: "blocks",
        });
      } else if (scenario === "explicit strategy") {
        await db.update(issues).set({
          executionWorkspaceSettings: { mode: "isolated_workspace", workspaceStrategy: { type: "git_worktree" } },
        }).where(eq(issues.id, child.id));
      } else if (scenario === "started") {
        await db.update(heartbeatRuns).set({ processStartedAt: new Date() }).where(eq(heartbeatRuns.id, failed.id));
      } else if (scenario === "unrelated") {
        const [outsider] = await db.insert(agents).values({
          companyId: parent.companyId, name: "Unrelated worker", role: "worker",
          status: "idle", adapterType: "codex_local",
        }).returning();
        const [run] = await db.insert(heartbeatRuns).values({
          companyId: parent.companyId, agentId: outsider!.id, issueId: parent.blockerId,
          status: "running", invocationSource: "assignment", triggerDetail: "system",
          contextSnapshot: { issueId: parent.blockerId },
        }).returning();
        auth = { Authorization: `Bearer ${createLocalAgentJwt(outsider!.id, parent.companyId, "codex_local", run!.id)}` };
      } else {
        await issueTreeControlService(db).createHold(parent.companyId, parent.issueId, {
          mode: "pause", actor: { actorType: "user", actorId: parent.responsibleUserId! },
        });
      }
      const response = await post(`/api/issues/${child.id}/comments`, {
        body: "Continue staging checks.", resume: true,
      }, auth);
      const body = await response.text();
      if (scenario === "unrelated") expect([403, 404], body).toContain(response.status);
      else expect(response.status, body).toBe(409);
      const [saved] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, action.id));
      expect(saved?.status).toBe("active");
      expect(await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId, child.id))).toHaveLength(1);
    }
  });

  it("leaves recovery active when the wake is refused before admission", async () => {
    const { seedChild, post } = await setup();
    const { db } = server;
    const { child, worker, action } = await seedChild("Wake disabled");
    await db.update(agents).set({ runtimeConfig: { heartbeat: { wakeOnDemand: false } } })
      .where(eq(agents.id, worker.id));
    const response = await post(`/api/issues/${child.id}/comments`, {
      body: "Workspace preparation corrected. Continue staging checks.", resume: true,
    });
    expect(response.status, await response.text()).toBe(201);
    await vi.waitFor(async () => {
      const [wake] = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, worker.id));
      expect(wake).toMatchObject({ status: "skipped", reason: "heartbeat.wakeOnDemand.disabled", runId: null });
    });
    const [saved] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, action.id));
    const [task] = await db.select().from(issues).where(eq(issues.id, child.id));
    expect(saved?.status).toBe("active");
    expect(task?.status).toBe("blocked");
    expect(await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId, child.id))).toHaveLength(1);
  });

  it("keeps exact failed-run Retry with the Board actor", async () => {
    const { parent, seedChild, post } = await setup();
    const { db } = server;
    const { child, worker, failed } = await seedChild("Exact retry");
    const path = `/api/agents/${worker.id}/wakeup`;
    const body = { source: "on_demand", triggerDetail: "manual", reason: "retry_failed_run", failedRunId: failed.id };
    const denied = await post(path, body);
    expect(denied.status, await denied.text()).toBe(409);
    expect(await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId, child.id))).toHaveLength(1);
    await db.update(companyMemberships).set({ membershipRole: "owner" }).where(and(
      eq(companyMemberships.companyId, parent.companyId), eq(companyMemberships.principalId, parent.responsibleUserId!),
    ));
    const allowed = await post(path, body, { "x-test-user": parent.responsibleUserId!, Origin: server.apiUrl });
    const run = await allowed.json();
    expect(allowed.status, JSON.stringify(run)).toBe(202);
    expect(run).toMatchObject({ retryOfRunId: failed.id, agentId: worker.id, issueId: child.id });
    const heartbeat = heartbeatService(db);
    await vi.waitFor(async () => {
      expect((await heartbeat.getRun(run.id))?.status).toBe("succeeded");
    }, { timeout: 8_000 });
    await heartbeat.waitForRunExecutionDrain(run.id);
  });
});
