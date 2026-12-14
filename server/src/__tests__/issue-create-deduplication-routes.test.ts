import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agentSessionGoalActions,
  agentTaskSessions,
  agentWakeupRequests,
  agents,
  companies,
  createDb,
  heartbeatRuns,
  issueCreateIdempotencyKeys,
  issues,
} from "@soma-adp/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { actorMiddleware } from "../middleware/auth.js";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";
import {
  ISSUE_CREATE_IDEMPOTENCY_KEY_RETENTION_DAYS,
  issueService,
} from "../services/issues.js";

const { wakeup } = vi.hoisted(() => ({
  wakeup: vi.fn<(agentId: string, options: {
    reason: string;
    contextSnapshot: { issueId: string; goalControlRequestId: string; runnerGoalControl: unknown };
  }) => Promise<{ id: string } | null>>(),
}));
vi.mock("../services/heartbeat.js", async (load) => {
  const actual = await load<typeof import("../services/heartbeat.js")>();
  return {
    ...actual,
    heartbeatService: (...args: Parameters<typeof actual.heartbeatService>) => ({
      ...actual.heartbeatService(...args),
      wakeup,
    }),
  };
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres issue create deduplication route tests on this host: ${
      embeddedPostgresSupport.reason ?? "unsupported environment"
    }`,
  );
}

describeEmbeddedPostgres("issue create deduplication routes", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-issue-create-deduplication-routes-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    wakeup.mockReset();
    await db.delete(agentSessionGoalActions);
    await db.delete(agentTaskSessions);
    await db.delete(activityLog);
    await db.delete(issueCreateIdempotencyKeys);
    await db.delete(issues);
    await db.delete(heartbeatRuns);
    await db.delete(agentWakeupRequests);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  function createApp() {
    const app = express();
    app.use(express.json());
    app.use(actorMiddleware(db, { deploymentMode: "local_trusted" }));
    app.use("/api", issueRoutes(db, {} as any));
    app.use(errorHandler);
    return app;
  }

  async function seedCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Paperclip",
      issuePrefix: `D${companyId.replace(/-/g, "").slice(0, 5).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    return companyId;
  }

  async function seedParent(companyId: string) {
    const [parent] = await db.insert(issues).values({
      companyId,
      title: "Parent issue",
      status: "up_next",
      priority: "medium",
    }).returning();
    return parent;
  }

  it("replays the existing issue for the same company idempotency key", async () => {
    const companyId = await seedCompany();
    const parent = await seedParent(companyId);
    const app = createApp();

    const first = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "Prepare release", idempotencyKey: "run-1:prepare-release" })
      .expect(201);
    const replay = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({
        parentId: parent.id,
        title: "Different retry payload",
        idempotencyKey: "run-1:prepare-release",
        allowDuplicate: true,
      })
      .expect(200);

    expect(replay.body).toMatchObject({
      id: first.body.id,
      title: "Prepare release",
      deduplicated: true,
      deduplicationReason: "idempotency_key",
    });
    expect(await db.select().from(issueCreateIdempotencyKeys)).toHaveLength(1);
  });

  async function initialGoalTask(adapterType: "paperclip_runner" | "codex_local" = "paperclip_runner") {
    const companyId = await seedCompany();
    const [agent] = await db.insert(agents).values({
      companyId, name: "Goal agent", role: "worker", status: "idle", adapterType,
      adapterConfig: { provider: "codex" },
    }).returning();
    const app = createApp();
    const body = {
      title: "Verify release", assigneeAgentId: agent!.id, idempotencyKey: "create-goal",
      initialRunnerGoal: { objective: "Verify the release", tokenBudget: 512 },
    };
    const send = (overrides: Record<string, unknown> = {}) =>
      request(app).post(`/api/companies/${companyId}/issues`).send({ ...body, ...overrides });
    return { app, body, companyId, send };
  }

  it("commits one Goal before waking the assignee and replays the same task", async () => {
    const { app, companyId, body, send } = await initialGoalTask();
    const path = `/api/companies/${companyId}/agents/${body.assigneeAgentId}/runner-goal-capability`;
    const capability = await request(app).get(path).expect(200);
    expect(capability.body).toMatchObject({ availability: "available", verified: false, actions: expect.arrayContaining(["set"]) });

    wakeup.mockImplementation(async (agentId, { contextSnapshot: context }) => {
      const [action] = await db.select().from(agentSessionGoalActions);
      expect(action).toMatchObject({
        status: "delivering", requestId: context.goalControlRequestId,
        payloadJson: { agentId, ...body.initialRunnerGoal, action: "create", expectedRevision: 0 },
      });
      expect(context.runnerGoalControl).toEqual(action!.payloadJson);
      expect(await db.select().from(issues).where(eq(issues.id, context.issueId))).toHaveLength(1);
      return { id: "test-run" };
    });

    const responses = await Promise.all([send(), send()]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const issueId = responses[0].body.id;
    expect(responses[1].body.id).toBe(issueId);
    await send({ initialRunnerGoal: { objective: "Different objective" } }).expect(409);
    expect(wakeup).toHaveBeenCalledExactlyOnceWith(body.assigneeAgentId, expect.objectContaining({ reason: "goal_control" }));
    const projected = await request(app).get(`/api/issues/${issueId}/runner-goal`).expect(200);
    expect(projected.body).toMatchObject({ revision: 1, pendingAction: "starting", goal: null });
    expect(await db.select().from(agentSessionGoalActions)).toHaveLength(1);
  });

  it("accepts a deferred Goal wake once when the task cannot run immediately", async () => {
    const { companyId, send } = await initialGoalTask();
    wakeup.mockImplementationOnce(async (agentId, { contextSnapshot }) => {
      await db.insert(agentWakeupRequests).values({
        companyId, agentId, source: "on_demand", reason: "issue_execution_deferred",
        payload: { _paperclipWakeContext: contextSnapshot }, status: "deferred_issue_execution",
        idempotencyKey: `goal_control:${contextSnapshot.goalControlRequestId}`,
      });
      return null;
    });
    const initial = await send().expect(201);
    const replay = await send().expect(200);
    expect(replay.body.id).toBe(initial.body.id);
    expect(wakeup).toHaveBeenCalledOnce();
    expect(await db.select().from(agentSessionGoalActions)).toMatchObject([{ status: "delivered" }]);
  });

  it("rolls back an unsupported initial Goal without a plain assignment wake", async () => {
    const { send } = await initialGoalTask("codex_local");
    await send().expect(422);
    expect(await db.select().from(issues)).toHaveLength(0);
    expect(await db.select().from(issueCreateIdempotencyKeys)).toHaveLength(0);
    expect(wakeup).not.toHaveBeenCalled();
  });

  it("leaves a committed Goal retryable when the wake is refused", async () => {
    const { send } = await initialGoalTask();
    wakeup.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "test-run" });
    const refused = await send().expect(422);
    expect(refused.body).toMatchObject({ code: "goal_control_wake_skipped", issueId: expect.any(String) });
    expect(await db.select().from(agentSessionGoalActions)).toMatchObject([{ status: "pending" }]);
    const replay = await send().expect(200);
    expect(replay.body.id).toBe(refused.body.issueId);
    expect(await db.select().from(issues)).toHaveLength(1);
    expect(await db.select().from(agentSessionGoalActions)).toHaveLength(1);
  });

  it("retries the saved Goal from the task without the original create request", async () => {
    const { send } = await initialGoalTask();
    wakeup.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "test-run" });
    const refused = await send().expect(422);
    const app = createApp();
    const path = `/api/issues/${refused.body.issueId}/runner-goal`;
    const pending = await request(app).get(path).expect(200);
    expect(pending.body).toMatchObject({ initialGoalRetryable: true, pendingAction: "starting" });
    const retried = await request(app).post(`${path}/retry-initial`).expect(200);
    expect(retried.body).not.toHaveProperty("initialGoalRetryable");
    await request(app).post(`${path}/retry-initial`).expect(409);
    expect(wakeup).toHaveBeenCalledTimes(2);
    expect(await db.select().from(issues)).toHaveLength(1);
    expect(await db.select().from(agentSessionGoalActions)).toMatchObject([{ status: "delivered" }]);
  });

  it("expires old idempotency keys before replay lookup", async () => {
    const companyId = await seedCompany();
    const parent = await seedParent(companyId);
    const app = createApp();
    const oldIssueId = randomUUID();
    const idempotencyKey = "run-1:expired-retry";
    const expiredCreatedAt = new Date(
      Date.now() - (ISSUE_CREATE_IDEMPOTENCY_KEY_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000,
    );
    await db.insert(issues).values({
      id: oldIssueId,
      companyId,
      parentId: parent.id,
      title: "Expired retry target",
      status: "up_next",
      priority: "medium",
    });
    await db.insert(issueCreateIdempotencyKeys).values({
      companyId,
      idempotencyKey,
      issueId: oldIssueId,
      createdAt: expiredCreatedAt,
    });

    const recreated = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "Expired retry creates new work", idempotencyKey })
      .expect(201);

    const rows = await db.select().from(issueCreateIdempotencyKeys);
    expect(recreated.body.id).not.toBe(oldIssueId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      companyId,
      idempotencyKey,
      issueId: recreated.body.id,
    });
  });

  it("returns a recent open sibling whose normalized title matches", async () => {
    const companyId = await seedCompany();
    const parent = await seedParent(companyId);
    const app = createApp();

    const first = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "Create   a single PR" })
      .expect(201);
    const duplicate = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "  create a SINGLE pr  " })
      .expect(200);

    expect(duplicate.body).toMatchObject({
      id: first.body.id,
      deduplicated: true,
      deduplicationReason: "recent_open_title",
    });
  });

  it("serializes keyed and title-only creates for the same issue", async () => {
    const companyId = await seedCompany();
    const parent = await seedParent(companyId);
    const app = createApp();

    const [keyed, titleOnly] = await Promise.all([
      request(app)
        .post(`/api/companies/${companyId}/issues`)
        .send({ parentId: parent.id, title: "Coordinate launch", idempotencyKey: "run-2:coordinate-launch" }),
      request(app)
        .post(`/api/companies/${companyId}/issues`)
        .send({ parentId: parent.id, title: "Coordinate launch" }),
    ]);

    expect([keyed.status, titleOnly.status].sort()).toEqual([200, 201]);
    expect(keyed.body.id).toBe(titleOnly.body.id);
    expect([keyed, titleOnly].find((response) => response.status === 200)?.body).toMatchObject({
      deduplicated: true,
      deduplicationReason: "recent_open_title",
    });
    expect(await db.select().from(issues).where(eq(issues.parentId, parent.id))).toHaveLength(1);
    expect(await db.select().from(issueCreateIdempotencyKeys)).toEqual([
      expect.objectContaining({ issueId: keyed.body.id, idempotencyKey: "run-2:coordinate-launch" }),
    ]);

    const replay = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "Different title", idempotencyKey: "run-2:coordinate-launch" })
      .expect(200);
    expect(replay.body).toMatchObject({
      id: keyed.body.id,
      deduplicated: true,
      deduplicationReason: "idempotency_key",
    });
  });

  it("allows an explicit duplicate create", async () => {
    const companyId = await seedCompany();
    const parent = await seedParent(companyId);
    const app = createApp();

    const first = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "Investigate incident" })
      .expect(201);
    const duplicate = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "Investigate incident", allowDuplicate: true })
      .expect(201);

    expect(duplicate.body.id).not.toBe(first.body.id);
  });

  it("does not apply the route soft guard to internal service creates", async () => {
    const companyId = await seedCompany();
    const parent = await seedParent(companyId);
    const svc = issueService(db);

    const first = await svc.create(companyId, {
      parentId: parent.id,
      title: "System-generated follow-up",
      status: "up_next",
      priority: "medium",
    });
    const second = await svc.create(companyId, {
      parentId: parent.id,
      title: "System-generated follow-up",
      status: "up_next",
      priority: "medium",
    });

    expect(second.id).not.toBe(first.id);
  });

  it("does not let closed or older issues block a recreate", async () => {
    const companyId = await seedCompany();
    const parent = await seedParent(companyId);
    const app = createApp();
    const oldIssueId = randomUUID();
    const closedIssueId = randomUUID();
    await db.insert(issues).values([
      {
        id: oldIssueId,
        companyId,
        parentId: parent.id,
        title: "Retry old work",
        status: "up_next",
        priority: "medium",
        createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000),
      },
      {
        id: closedIssueId,
        companyId,
        parentId: parent.id,
        title: "Retry closed work",
        status: "complete",
        priority: "medium",
      },
    ]);

    const recreatedOld = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "Retry old work" })
      .expect(201);
    const recreatedClosed = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .send({ parentId: parent.id, title: "Retry closed work" })
      .expect(201);

    expect(recreatedOld.body.id).not.toBe(oldIssueId);
    expect(recreatedClosed.body.id).not.toBe(closedIssueId);
  });

  it("stores the request run header on manual creates", async () => {
    const companyId = await seedCompany();
    const parent = await seedParent(companyId);
    const app = createApp();
    const runId = randomUUID();
    const agentId = randomUUID();
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Creating agent",
      role: "worker",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    await db.insert(heartbeatRuns).values({
      id: runId,
      companyId,
      agentId,
      status: "running",
    });

    const response = await request(app)
      .post(`/api/companies/${companyId}/issues`)
      .set("X-Paperclip-Run-Id", runId)
      .send({ parentId: parent.id, title: "Attributed create" })
      .expect(201);
    const [created] = await db.select().from(issues).where(eq(issues.id, response.body.id));

    expect(created.originKind).toBe("manual");
    expect(created.originRunId).toBe(runId);
  });
});
