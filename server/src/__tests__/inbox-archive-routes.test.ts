import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agentWakeupRequests,
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  heartbeatRuns,
  issueComments,
  issueInboxArchives,
  issueThreadInteractions,
  issues,
  principalPermissionGrants,
  userInboxAgentPolicies,
} from "@soma-adp/db";
import { LOW_TRUST_REVIEW_PRESET } from "@soma-adp/shared";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";
import { issueService } from "../services/issues.js";
import { heartbeatService } from "../services/heartbeat.js";
import { subscribeCompanyLiveEvents } from "../services/live-events.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("inbox archive routes", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-inbox-archive-routes-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.execute(sql`truncate table ${companies}, ${authUsers} cascade`);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  function appFor(actor: Express.Request["actor"]) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = actor;
      next();
    });
    app.use("/api", issueRoutes(db, {} as never));
    app.use(errorHandler);
    return app;
  }

  async function seed(input: { lowTrust?: boolean; issueStatus?: string } = {}) {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const runId = randomUUID();
    const issueId = randomUUID();
    const responsibleUserId = `user-${randomUUID()}`;
    const targetUserId = `user-${randomUUID()}`;
    const now = new Date();
    await db.insert(companies).values({
      id: companyId,
      name: `Inbox ${companyId}`,
      issuePrefix: `IA${companyId.replaceAll("-", "").slice(0, 6).toUpperCase()}`,
    });
    await db.insert(authUsers).values([
      {
        id: responsibleUserId,
        name: "Responsible",
        email: `${responsibleUserId}@example.com`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: targetUserId,
        name: "Target",
        email: `${targetUserId}@example.com`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await db.insert(companyMemberships).values([
      {
        companyId,
        principalType: "user",
        principalId: responsibleUserId,
        status: "active",
        membershipRole: "operator",
      },
      {
        companyId,
        principalType: "user",
        principalId: targetUserId,
        status: "active",
        membershipRole: "operator",
      },
    ]);
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "InboxAgent",
      role: "worker",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: input.lowTrust
        ? {
            trustPreset: LOW_TRUST_REVIEW_PRESET,
            authorizationPolicy: {
              trustBoundary: { mode: LOW_TRUST_REVIEW_PRESET, companyId, rootIssueId: issueId },
            },
          }
        : {},
    });
    // The actor's live run supplies identity/audit context, but must not be
    // executing the task being archived. Live target work is fenced separately.
    const identitySourceIssueId = randomUUID();
    await db.insert(issues).values({
      id: identitySourceIssueId, companyId, title: "Identity source task",
      status: "in_progress", assigneeAgentId: agentId,
    });
    await db.insert(heartbeatRuns).values({
      id: runId,
      companyId,
      agentId,
      status: "running",
      invocationSource: "assignment",
      responsibleUserId,
      // Archiving refuses a task with a live run (task status model), so the actor's run is not bound to the issue.
      contextSnapshot: {},
    });
    await db.insert(issues).values({
      id: issueId,
      companyId,
      title: "Archive me",
      status: input.issueStatus ?? "up_next",
      priority: "medium",
      createdByUserId: responsibleUserId,
      responsibleUserId,
    });
    return { companyId, agentId, runId, issueId, responsibleUserId, targetUserId };
  }

  function agentActor(seed: Awaited<ReturnType<typeof seed>>): Express.Request["actor"] {
    return {
      type: "agent",
      source: "agent_jwt",
      agentId: seed.agentId,
      companyId: seed.companyId,
      runId: seed.runId,
      onBehalfOfUserId: seed.responsibleUserId,
      onBehalfOfMemberships: [{
        companyId: seed.companyId,
        membershipRole: "operator",
        status: "active",
      }],
    };
  }

  it.each([["ready_for_review", "complete"], ["cancelled", "cancelled"]])(
    "archives a %s root and marks its waiting child %s",
    async (issueStatus, expectedStatus) => {
      const seeded = await seed({ issueStatus });
      const childId = randomUUID();
      const cancelledId = randomUUID();
      await db.insert(issues).values([
        { id: childId, companyId: seeded.companyId, parentId: seeded.issueId, title: "Waiting child", status: "ready_for_review" },
        { id: cancelledId, companyId: seeded.companyId, parentId: seeded.issueId, title: "Cancelled child", status: "cancelled" },
      ]);
      const app = appFor({
        type: "board", source: "session", userId: seeded.responsibleUserId, companyIds: [seeded.companyId],
        memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
      });
      await request(app).post(`/api/issues/${seeded.issueId}/inbox-archive`).send({}).expect(200);
      const tree = new Map((await db.select().from(issues)).map(issue => [issue.id, issue.status]));
      expect(tree.get(seeded.issueId)).toBe(expectedStatus);
      expect(tree.get(childId)).toBe(expectedStatus);
      expect(tree.get(cancelledId)).toBe("cancelled");
      expect(await db.select().from(issueInboxArchives)).toHaveLength(3);
    },
  );

  it("keeps the whole tree open when a child run is queued", async () => {
    const seeded = await seed({ issueStatus: "ready_for_review" });
    const childId = randomUUID();
    await db.insert(issues).values({
      id: childId, companyId: seeded.companyId, parentId: seeded.issueId, title: "Queued child", status: "up_next",
    });
    await db.update(heartbeatRuns).set({ issueId: childId, status: "queued" }).where(eq(heartbeatRuns.id, seeded.runId));
    const app = appFor({
      type: "board", source: "session", userId: seeded.responsibleUserId, companyIds: [seeded.companyId],
      memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
    });
    await request(app).post(`/api/issues/${seeded.issueId}/inbox-archive`).send({}).expect(409);
    const tree = new Map((await db.select().from(issues)).map(issue => [issue.id, issue.status]));
    expect(tree.get(seeded.issueId)).toBe("ready_for_review");
    expect(tree.get(childId)).toBe("up_next");
    expect(await db.select().from(issueInboxArchives)).toHaveLength(0);
  });

  it("preserves board idempotency and returns the resolved user", async () => {
    const seeded = await seed();
    const app = appFor({
      type: "board",
      source: "session",
      userId: seeded.responsibleUserId,
      companyIds: [seeded.companyId],
      memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
      isInstanceAdmin: false,
    });

    const sidebar = `/api/companies/${seeded.companyId}/issues?view=sidebar&archiveState=all&ids=${seeded.issueId}`;
    const before = await request(app).get(sidebar).expect(200);
    expect(before.body).toHaveLength(1);
    expect(before.body[0].archivedAt).toBeFalsy();

    const first = await request(app).post(`/api/issues/${seeded.issueId}/inbox-archive`).send({}).expect(200);
    const second = await request(app).post(`/api/issues/${seeded.issueId}/inbox-archive`).send({}).expect(200);
    expect(first.body).toMatchObject({ userId: seeded.responsibleUserId, archivedByActorType: "user" });
    expect(second.body.id).toBe(first.body.id);
    expect(await db.select().from(issueInboxArchives)).toHaveLength(1);

    const archived = await request(app).get(sidebar).expect(200);
    expect(archived.body[0].archivedAt).toBe(second.body.archivedAt);

    await request(app).delete(`/api/issues/${seeded.issueId}/inbox-archive`).send({}).expect(200);
    const restored = await request(app).get(sidebar).expect(200);
    expect(restored.body[0].archivedAt).toBeFalsy();

    await request(app)
      .delete(`/api/issues/${seeded.issueId}/inbox-archive`)
      .send({})
      .expect(200)
      .expect(({ body }) => expect(body).toEqual({ ok: true, userId: seeded.responsibleUserId }));
  });

  it.each([false, true])("allows manual archive during human completion (existing archive: %s)", async (alreadyArchived) => {
    const seeded = await seed();
    const svc = issueService(db);
    if (alreadyArchived) {
      await svc.archiveInbox(seeded.companyId, seeded.issueId, seeded.responsibleUserId);
    }
    const app = appFor({
      type: "board",
      source: "session",
      userId: seeded.responsibleUserId,
      companyIds: [seeded.companyId],
      memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
      isInstanceAdmin: false,
    });
    let manualArchive: Promise<{ status: number }> | undefined;
    let completed: Awaited<ReturnType<typeof svc.update>>;
    let manualStatus: number | undefined;
    try {
      completed = await db.transaction(async (tx) => {
        await tx.execute(sql`set local statement_timeout = '5s'`);
        // Human completion locks the issue before it writes the archive.
        await tx.select({ id: issues.id }).from(issues).where(eq(issues.id, seeded.issueId)).for("update");
        const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        manualArchive = request(app).post(`/api/issues/${seeded.issueId}/inbox-archive`).send({}).then((response) => response);
        await expect.poll(async () => {
          const blocked = await db.execute(sql`
            select 1 from pg_stat_activity
            where datname = current_database() and ${pid} = any(pg_blocking_pids(pid))
          `);
          return blocked.length;
        }, { timeout: 3_000 }).toBeGreaterThan(0);

        // The manual request is now waiting on our parent row. Previously it
        // already owned the archive insert, so this completion formed a cycle.
        return svc.update(seeded.issueId, {
          status: "complete",
          actorUserId: seeded.responsibleUserId,
          archiveInCompletingUsersInbox: "status_transition",
          companyGuard: seeded.companyId,
        }, tx, []);
      });
    } finally {
      // Do not leave an in-flight route writing into the next test's fixture.
      if (manualArchive) manualStatus = (await manualArchive).status;
    }
    expect(manualStatus).toBe(200);
    expect(completed!.status).toBe("complete");
    const archives = await db.select().from(issueInboxArchives);
    expect(archives).toHaveLength(1);
    expect(archives[0]).toMatchObject({
      companyId: seeded.companyId,
      issueId: seeded.issueId,
      userId: seeded.responsibleUserId,
      archivedByActorType: "user",
      archivedByAgentId: null,
      archivedByRunId: null,
    });
    const audits = await db.select().from(activityLog).where(eq(activityLog.action, "issue.inbox_archived"));
    expect(audits).toHaveLength(2);
    expect(audits.some((audit) => audit.details?.source === "issue_status_done")).toBe(true);
    expect(archives[0].archivedAt.getTime()).toBeGreaterThanOrEqual(completed!.completedAt!.getTime());
    // The status route records this activity after the completion transaction.
    await db.insert(activityLog).values({
      companyId: seeded.companyId,
      actorType: "user",
      actorId: seeded.responsibleUserId,
      action: "issue.updated",
      entityType: "issue",
      entityId: seeded.issueId,
      details: { status: "complete", _previous: { status: "up_next" } },
    });
    await request(app).get(`/api/companies/${seeded.companyId}/issues`)
      .query({ touchedByUserId: seeded.responsibleUserId, inboxArchivedByUserId: seeded.responsibleUserId, status: "complete" })
      .expect(200)
      .expect(({ body }) => expect(body.map((issue: { id: string }) => issue.id)).not.toContain(seeded.issueId));
  });

  it("keeps caller rollback atomic without blocking a different user's archive", async () => {
    const seeded = await seed({ issueStatus: "complete" });
    const svc = issueService(db);
    const rollback = new Error("Roll back the first user's archive");
    await expect(db.transaction(async (tx) => {
      await svc.archiveInbox(seeded.companyId, seeded.issueId, seeded.responsibleUserId, new Date(), undefined, tx);
      // An exclusive parent lock would unnecessarily serialize these users.
      await db.transaction(async (otherTx) => {
        await otherTx.execute(sql`set local statement_timeout = '3s'`);
        await svc.archiveInbox(seeded.companyId, seeded.issueId, seeded.targetUserId, new Date(), undefined, otherTx);
      });
      throw rollback;
    })).rejects.toBe(rollback);
    const archives = await db.select().from(issueInboxArchives);
    expect(archives).toHaveLength(1);
    expect(archives[0].userId).toBe(seeded.targetUserId);
  });

  it.each([-1, 0, 1])("keeps the newest archive time and matching attribution (offset: %s)", async (offset) => {
    const seeded = await seed({ issueStatus: "complete" });
    const svc = issueService(db);
    const firstTime = new Date("2000-01-02T00:00:00.000Z");
    const nextTime = new Date(firstTime.getTime() + offset * 1_000);
    const first = await svc.archiveInbox(seeded.companyId, seeded.issueId, seeded.responsibleUserId, firstTime, {
      archivedByActorType: "agent",
      archivedByAgentId: seeded.agentId,
      archivedByRunId: seeded.runId,
    });
    const next = await svc.archiveInbox(seeded.companyId, seeded.issueId, seeded.responsibleUserId, nextTime);
    expect(next.id).toBe(first.id);
    expect(next).toMatchObject(offset < 0 ? first : {
      archivedAt: nextTime,
      archivedByActorType: "user",
      archivedByAgentId: null,
      archivedByRunId: null,
    });
    expect(await db.select().from(issueInboxArchives)).toEqual([next]);

    await svc.unarchiveInbox(seeded.companyId, seeded.issueId, seeded.responsibleUserId);
    const afterUndo = await svc.archiveInbox(seeded.companyId, seeded.issueId, seeded.responsibleUserId, nextTime);
    expect(afterUndo).toMatchObject({ archivedAt: nextTime, archivedByActorType: "user" });
    expect(afterUndo.id).not.toBe(first.id);
  });

  it("holds the issue company stable until its archive transaction ends", async () => {
    const seeded = await seed();
    const otherCompany = await seed();
    const svc = issueService(db);
    let move: Promise<unknown> | undefined;
    try {
      await db.transaction(async (tx) => {
        await svc.archiveInbox(seeded.companyId, seeded.issueId, seeded.responsibleUserId, new Date(), undefined, tx);
        const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        move = db.update(issues).set({ companyId: otherCompany.companyId })
          .where(eq(issues.id, seeded.issueId)).then((rows) => rows);
        await expect.poll(async () => {
          const blocked = await db.execute(sql`
            select 1 from pg_stat_activity
            where datname = current_database() and ${pid} = any(pg_blocking_pids(pid))
          `);
          return blocked.length;
        }, { timeout: 3_000 }).toBeGreaterThan(0);
        const [stillOwned] = await tx.select().from(issues).where(eq(issues.id, seeded.issueId));
        expect(stillOwned.companyId).toBe(seeded.companyId);
      });
    } finally {
      await move;
    }
    const [moved] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
    expect(moved.companyId).toBe(otherCompany.companyId);
  });

  it("rejects missing and cross-company issues before archiving", async () => {
    const seeded = await seed();
    const svc = issueService(db);
    const otherCompany = await seed();
    for (const [companyId, issueId] of [
      [otherCompany.companyId, seeded.issueId],
      [seeded.companyId, randomUUID()],
    ]) {
      await expect(svc.archiveInbox(companyId, issueId, seeded.responsibleUserId))
        .rejects.toMatchObject({ status: 404, message: "Issue not found" });
    }
    expect(await db.select().from(issueInboxArchives)).toHaveLength(0);
  });

  it("archives human completion in the completing operator’s Inbox only", async () => {
    const seeded = await seed();
    const app = appFor({
      type: "board",
      source: "session",
      userId: seeded.targetUserId,
      companyIds: [seeded.companyId],
      memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
      isInstanceAdmin: false,
    });

    await request(app)
      .patch(`/api/issues/${seeded.issueId}`)
      .send({ status: "complete" })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({
        id: seeded.issueId,
        status: "complete",
        archivedAt: expect.any(String),
      }));

    const archives = await db.select().from(issueInboxArchives);
    expect(archives).toMatchObject([{
      issueId: seeded.issueId,
      userId: seeded.targetUserId,
      archivedByActorType: "user",
    }]);

    const [archiveAudit] = await db.select().from(activityLog)
      .where(eq(activityLog.action, "issue.inbox_archived"));
    expect(archiveAudit).toMatchObject({
      actorId: seeded.targetUserId,
      entityId: seeded.issueId,
      details: { userId: seeded.targetUserId, source: "issue_status_done" },
    });

    await request(app).get(`/api/companies/${seeded.companyId}/issues`)
      .query({ touchedByUserId: seeded.targetUserId, inboxArchivedByUserId: seeded.targetUserId, status: "complete" })
      .expect(200)
      .expect(({ body }) => expect(body.map((issue: { id: string }) => issue.id)).not.toContain(seeded.issueId));

    await request(app).delete(`/api/issues/${seeded.issueId}/inbox-archive`).send({}).expect(200);
    await request(app).patch(`/api/issues/${seeded.issueId}`).send({ status: "complete" }).expect(200);
    expect(await db.select().from(issueInboxArchives)).toHaveLength(0);
  });

  it("archives manual Done for a task left in review after work acceptance retired", async () => {
    const seeded = await seed({ issueStatus: "ready_for_review" });
    const cardId = randomUUID();
    await db.insert(issueThreadInteractions).values({
      id: cardId, companyId: seeded.companyId, issueId: seeded.issueId,
      kind: "request_confirmation", status: "cancelled", continuationPolicy: "none",
      result: { version: 1, outcome: "withdrawn", reason: "work_acceptance_retired" },
      idempotencyKey: `task-acceptance:${randomUUID()}`,
      createdByAgentId: seeded.agentId, addresseeUserId: seeded.responsibleUserId,
      payload: { version: 1, prompt: "Review work", acceptLabel: "Accept work", rejectLabel: "Request changes" },
    });
    const app = appFor({
      type: "board", source: "session", userId: seeded.responsibleUserId,
      companyIds: [seeded.companyId],
      memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
      isInstanceAdmin: false,
    });

    await request(app).patch(`/api/issues/${seeded.issueId}`).send({ status: "complete" })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ status: "complete", archivedAt: expect.any(String) }));
    const [card] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, cardId));
    expect(card.status).toBe("cancelled");
    const [archive] = await db.select().from(issueInboxArchives).where(eq(issueInboxArchives.issueId, seeded.issueId));
    expect(archive.userId).toBe(seeded.responsibleUserId);
    await request(app).get(`/api/companies/${seeded.companyId}/issues`)
      .query({ touchedByUserId: seeded.responsibleUserId, inboxArchivedByUserId: seeded.responsibleUserId, status: "complete" })
      .expect(200)
      .expect(({ body }) => expect(body.map((issue: { id: string }) => issue.id)).not.toContain(seeded.issueId));
  });

  it("wakes the parent on Ready for Review while the child remains open", async () => {
    const seeded = await seed();
    const parentAgentId = randomUUID();
    await db.insert(agents).values({ id: parentAgentId, companyId: seeded.companyId, name: "Parent owner", status: "idle", adapterType: "process", adapterConfig: { command: "/usr/bin/true" } });
    await db.update(issues).set({ assigneeAgentId: parentAgentId }).where(eq(issues.id, seeded.issueId));
    const childId = randomUUID();
    await db.insert(issues).values({
      id: childId, companyId: seeded.companyId, title: "Agent subtask",
      parentId: seeded.issueId, status: "in_progress", assigneeAgentId: seeded.agentId,
      responsibleUserId: seeded.responsibleUserId, createdByUserId: seeded.responsibleUserId,
    });
    await db.update(heartbeatRuns).set({ issueId: childId }).where(eq(heartbeatRuns.id, seeded.runId));

    await request(appFor(agentActor(seeded))).patch(`/api/issues/${childId}`)
      .send({ status: "ready_for_review", comment: "Verified the subtask result." })
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe("ready_for_review"));
    expect(await db.select().from(issueInboxArchives)).toHaveLength(0);
    const [submitted] = await db.select({ status: issues.status, version: issues.statusVersion }).from(issues).where(eq(issues.id, childId));
    const receipts = await db.select({ details: activityLog.details, runId: activityLog.runId }).from(activityLog).where(eq(activityLog.action, "issue.result_ready"));
    expect(submitted?.status).toBe("ready_for_review");
    expect(receipts).toMatchObject([{ details: { statusVersion: submitted?.version }, runId: seeded.runId }]);
    await request(appFor(agentActor(seeded))).patch(`/api/issues/${childId}`)
      .send({ status: "ready_for_review" }).expect(200);
    expect(await db.select({ details: activityLog.details, runId: activityLog.runId }).from(activityLog)
      .where(eq(activityLog.action, "issue.result_ready"))).toEqual(receipts);
    const wakes = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.reason, "issue_children_completed"));
    const intents = wakes.filter(wake => wake.requestedByActorId === "native-status-committer");
    const delivered = wakes.filter(wake => wake.requestedByActorId?.startsWith("native-status-wake-dispatch:"));
    expect(intents).toHaveLength(1);
    expect(delivered).toEqual([expect.objectContaining({
      agentId: parentAgentId,
      runId: expect.any(String),
      payload: expect.objectContaining({ completedChildIssueId: childId }),
    })]);
    await heartbeatService(db).waitForRunExecutionDrain(delivered[0]!.runId!);
    const [child] = await db.select().from(issues).where(eq(issues.id, childId));
    expect(child.completedAt).toBeNull();

    const app = appFor({
      type: "board", source: "session", userId: seeded.responsibleUserId,
      companyIds: [seeded.companyId],
      memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
      isInstanceAdmin: false,
    });
    await request(app).get(`/api/companies/${seeded.companyId}/issues`)
      .query({ touchedByUserId: seeded.responsibleUserId, inboxArchivedByUserId: seeded.responsibleUserId, status: "ready_for_review" })
      .expect(200)
      .expect(({ body }) => expect(body.map((issue: { id: string }) => issue.id)).toContain(childId));
    await db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, seeded.runId));
    await request(app).patch(`/api/issues/${childId}`).send({ status: "up_next" }).expect(200);
    const [reopened] = await db.select().from(issues).where(eq(issues.id, childId));
    expect(reopened.status).toBe("up_next");
  });

  it("rolls back human completion if its Inbox archive audit cannot be written", async () => {
    const seeded = await seed();
    const liveEvents: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const unsubscribe = subscribeCompanyLiveEvents(seeded.companyId, (event) => liveEvents.push(event));
    const app = appFor({
      type: "board",
      source: "session",
      userId: seeded.responsibleUserId,
      companyIds: [seeded.companyId],
      memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
      isInstanceAdmin: false,
    });

    await db.execute(sql`
      alter table activity_log
      add constraint reject_done_inbox_archive_audit
      check (action <> 'issue.inbox_archived')
    `);
    try {
      await request(app)
        .patch(`/api/issues/${seeded.issueId}`)
        .send({ status: "complete" })
        .expect(500);
      expect(liveEvents).not.toContainEqual(expect.objectContaining({
        type: "activity.logged",
        payload: expect.objectContaining({ action: "issue.inbox_archived" }),
      }));
    } finally {
      unsubscribe();
      await db.execute(sql`
        alter table activity_log
        drop constraint reject_done_inbox_archive_audit
      `);
    }

    const [issue] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
    expect(issue.status).toBe("up_next");
    expect(await db.select().from(issueInboxArchives)).toHaveLength(0);
  });

  it("keeps agent-completed work in the inbox without a review card", async () => {
    const seeded = await seed();
    await db.update(issues).set({ assigneeAgentId: seeded.agentId }).where(eq(issues.id, seeded.issueId));
    const app = appFor(agentActor(seeded));
    await request(app).patch(`/api/issues/${seeded.issueId}`).send({ requestWorkAcceptance: true }).expect(400);
    await request(app).patch(`/api/issues/${seeded.issueId}`).send({
      status: "complete", comment: "Verified the requested work.",
    }).expect(200).expect(({ body }) => expect(body.status).toBe("ready_for_review"));
    const [issue] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
    expect(issue.status).toBe("ready_for_review");
    expect(await db.select().from(issueInboxArchives)).toHaveLength(0);
    expect(await db.select().from(issueThreadInteractions)).toHaveLength(0);
  });

  it("archives for the responsible user with agent/run attribution and resurfaces after new activity", async () => {
    const seeded = await seed({ issueStatus: "complete" });
    const app = appFor(agentActor(seeded));

    await request(app)
      .post(`/api/issues/${seeded.issueId}/inbox-archive`)
      .send({})
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({
        userId: seeded.responsibleUserId,
        archivedByActorType: "agent",
        archivedByAgentId: seeded.agentId,
        archivedByRunId: seeded.runId,
      }));

    const [audit] = await db.select().from(activityLog);
    expect(audit).toMatchObject({
      action: "issue.inbox_archived",
      actorType: "agent",
      agentId: seeded.agentId,
      runId: seeded.runId,
      details: {
        userId: seeded.responsibleUserId,
        targetResolvedFrom: "responsible_user",
        policyMode: "open",
      },
    });

    const archivedList = await request(app)
      .get(`/api/companies/${seeded.companyId}/issues`)
      .query({ touchedByUserId: seeded.responsibleUserId })
      .expect(200);
    expect(archivedList.body[0]).toMatchObject({
      id: seeded.issueId,
      archivedByActorType: "agent",
      archivedByAgentId: seeded.agentId,
      archivedByRunId: seeded.runId,
    });

    const boardApp = appFor({
      type: "board",
      source: "session",
      userId: seeded.responsibleUserId,
      companyIds: [seeded.companyId],
      memberships: [{ companyId: seeded.companyId, membershipRole: "operator", status: "active" }],
      isInstanceAdmin: false,
    });
    await request(boardApp)
      .get(`/api/issues/${seeded.issueId}`)
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({
        id: seeded.issueId,
        archivedAt: expect.any(String),
        archivedByActorType: "agent",
        archivedByAgentId: seeded.agentId,
        archivedByRunId: seeded.runId,
      }));

    await db.insert(issueComments).values({
      companyId: seeded.companyId,
      issueId: seeded.issueId,
      authorUserId: seeded.targetUserId,
      body: "New work arrived",
      createdAt: new Date(Date.now() + 1000),
      updatedAt: new Date(Date.now() + 1000),
    });
    const resurfaced = await request(app)
      .get(`/api/companies/${seeded.companyId}/issues`)
      .query({
        touchedByUserId: seeded.responsibleUserId,
        inboxArchivedByUserId: seeded.responsibleUserId,
      })
      .expect(200);
    expect(resurfaced.body[0]).toMatchObject({ id: seeded.issueId });
    expect(resurfaced.body[0].archivedByAgentId).toBeUndefined();
    await request(boardApp)
      .get(`/api/issues/${seeded.issueId}`)
      .expect(200)
      .expect(({ body }) => expect(body.archivedByAgentId).toBeUndefined());
  });

  it("returns stable typed denials for unresolved, disabled, allowlist, and low-trust actors", async () => {
    const unresolved = await seed({ issueStatus: "complete" });
    const unresolvedActor = agentActor(unresolved);
    unresolvedActor.onBehalfOfUserId = null;
    unresolvedActor.onBehalfOfMemberships = [];
    await request(appFor(unresolvedActor))
      .post(`/api/issues/${unresolved.issueId}/inbox-archive`)
      .send({})
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe("inbox_target_user_unresolved"));

    const disabled = await seed({ issueStatus: "complete" });
    await db.insert(userInboxAgentPolicies).values({
      companyId: disabled.companyId,
      userId: disabled.responsibleUserId,
      mode: "disabled",
    });
    await request(appFor(agentActor(disabled)))
      .post(`/api/issues/${disabled.issueId}/inbox-archive`)
      .send({})
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe("inbox_management_disabled"));

    const allowlist = await seed({ issueStatus: "complete" });
    await db.insert(userInboxAgentPolicies).values({
      companyId: allowlist.companyId,
      userId: allowlist.responsibleUserId,
      mode: "allowlist",
      allowedAgentIds: [],
    });
    await request(appFor(agentActor(allowlist)))
      .post(`/api/issues/${allowlist.issueId}/inbox-archive`)
      .send({})
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe("inbox_agent_not_allowed"));
    await db
      .update(userInboxAgentPolicies)
      .set({ allowedAgentIds: [allowlist.agentId] })
      .where(eq(userInboxAgentPolicies.companyId, allowlist.companyId));
    await request(appFor(agentActor(allowlist)))
      .post(`/api/issues/${allowlist.issueId}/inbox-archive`)
      .send({})
      .expect(200);

    const lowTrust = await seed({ lowTrust: true });
    await db.update(issues).set({ assigneeAgentId: lowTrust.agentId }).where(eq(issues.id, lowTrust.issueId));
    await request(appFor(agentActor(lowTrust)))
      .post(`/api/issues/${lowTrust.issueId}/inbox-archive`)
      .send({})
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe("inbox_agent_not_allowed"));
  });

  it("requires a scoped grant for cross-user archive and unarchive", async () => {
    const seeded = await seed({ issueStatus: "complete" });
    const app = appFor(agentActor(seeded));

    await request(app)
      .post(`/api/issues/${seeded.issueId}/inbox-archive`)
      .send({ userId: seeded.targetUserId })
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe("inbox_cross_user_grant_required"));

    await db.insert(companyMemberships).values({
      companyId: seeded.companyId,
      principalType: "agent",
      principalId: seeded.agentId,
      status: "active",
      membershipRole: "member",
    });
    await db.insert(principalPermissionGrants).values({
      companyId: seeded.companyId,
      principalType: "agent",
      principalId: seeded.agentId,
      permissionKey: "inbox:manage",
      scope: { userIds: [seeded.targetUserId] },
    });
    await db.insert(userInboxAgentPolicies).values({
      companyId: seeded.companyId,
      userId: seeded.targetUserId,
      mode: "disabled",
    });

    await request(app)
      .post(`/api/issues/${seeded.issueId}/inbox-archive`)
      .send({ userId: seeded.targetUserId })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ userId: seeded.targetUserId }));
    await request(app)
      .delete(`/api/issues/${seeded.issueId}/inbox-archive`)
      .send({ userId: seeded.targetUserId })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ userId: seeded.targetUserId }));

    const auditRows = await db.select().from(activityLog);
    expect(auditRows.find((row) => row.action === "issue.inbox_unarchived")).toMatchObject({
      actorType: "agent",
      agentId: seeded.agentId,
      runId: seeded.runId,
    });
    expect(auditRows.map((row) => row.details)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        userId: seeded.targetUserId,
        targetResolvedFrom: "explicit",
        policyMode: "grant_override",
      }),
    ]));
  });

  it("honors the target user's allowlist for explicit archive and unarchive", async () => {
    const seeded = await seed({ issueStatus: "complete" });
    const app = appFor(agentActor(seeded));
    await db.insert(userInboxAgentPolicies).values({
      companyId: seeded.companyId,
      userId: seeded.targetUserId,
      mode: "allowlist",
      allowedAgentIds: [seeded.agentId],
    });

    await request(app)
      .post(`/api/issues/${seeded.issueId}/inbox-archive`)
      .send({ userId: seeded.targetUserId })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ userId: seeded.targetUserId }));
    await request(app)
      .delete(`/api/issues/${seeded.issueId}/inbox-archive`)
      .send({ userId: seeded.targetUserId })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ userId: seeded.targetUserId }));

    const auditRows = await db.select().from(activityLog);
    expect(auditRows.map((row) => row.details)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        userId: seeded.targetUserId,
        targetResolvedFrom: "explicit",
        policyMode: "allowlist",
      }),
    ]));
  });
});
