import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agentWakeupRequests, agents, companyMemberships, executionWorkspaces, heartbeatRuns, issueRecoveryActions, issueRelations, issues } from "@soma-adp/db";
import { getServerAdapter } from "../adapters/index.js";
import { createLocalAgentJwt } from "../agent-auth-jwt.js";
import { heartbeatService } from "../services/heartbeat.js";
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
        status: "failed", errorCode: "workspace_validation_failed", processStartedAt: null,
        resultJson: { workspaceValidation: { reason: "git_worktree_base_not_git_checkout", configurationReason: "local_path_requires_git_checkout" } },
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

  it("continues both saved worker assignments once through scoped resume", async () => {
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
