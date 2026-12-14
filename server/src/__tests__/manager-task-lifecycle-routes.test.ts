import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog, agentWakeupRequests, agents, companies, createDb, documentRevisions, documents,
  heartbeatRuns, issueDocuments, issueThreadInteractions, issues, companyMemberships, principalPermissionGrants,
} from "@soma-adp/db";
import { issueRoutes } from "../routes/issues.js";
import { accessService } from "../services/access.js";
import { errorHandler } from "../middleware/index.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

const plainWake = vi.hoisted(() => vi.fn(async (_agentId: string, _wake: unknown) => null));
vi.mock("../services/heartbeat.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../services/heartbeat.js")>();
  return {
    ...actual,
    heartbeatService: (...args: Parameters<typeof actual.heartbeatService>) => ({
      ...actual.heartbeatService(...args),
      dispatchPendingNativeStatusWakeups: vi.fn(async () => ({ dispatched: 0, recovered: 0, deferred: 0 })),
      wakeup: plainWake,
      cancelRun: vi.fn(async () => null),
    }),
  };
});

const fixturePort = process.env.SOMA_ADP_MANAGER_TASK_LIFECYCLE_FIXTURE_PORT;
if (fixturePort !== undefined && (!/^\d{1,5}$/.test(fixturePort) || Number(fixturePort) < 1 || Number(fixturePort) > 65_535)) {
  throw new Error("Invalid local lifecycle fixture port");
}
const support = fixturePort ? { supported: true } : await getEmbeddedPostgresTestSupport();

(support.supported ? describe : describe.skip)("manager task lifecycle routes", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | undefined;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    if (fixturePort) {
      db = createDb(`postgres://manager_loop_fixture@127.0.0.1:${fixturePort}/manager_loop_lifecycle_test`);
      return;
    }
    database = await startEmbeddedPostgresTestDatabase("paperclip-manager-task-lifecycle-");
    db = createDb(database.connectionString);
  }, 30_000);

  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
  });

  function app(actor: express.Request["actor"]) {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => { req.actor = actor; next(); });
    server.use("/api", issueRoutes(db, {} as Parameters<typeof issueRoutes>[1]));
    server.use(errorHandler);
    return request(server);
  }

  async function fixture(reviewer: "manager" | "ceo" = "manager") {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Manager lifecycle", issuePrefix: `M${companyId.slice(0, 6)}` });
    const ceoId = randomUUID();
    const managerId = randomUUID();
    const workerId = randomUUID();
    await db.insert(agents).values([
      { id: ceoId, companyId, name: "CEO", role: "ceo", adapterType: "codex_local" },
      { id: managerId, companyId, name: "Engineering Manager", role: "manager", reportsTo: ceoId, adapterType: "codex_local" },
      { id: workerId, companyId, name: "Engineer", role: "worker", reportsTo: reviewer === "manager" ? managerId : ceoId, adapterType: "codex_local" },
    ]);
    const reviewerId = reviewer === "manager" ? managerId : ceoId;
    const parentId = randomUUID();
    const childId = randomUUID();
    const siblingId = randomUUID();
    await db.insert(issues).values([
      { id: parentId, companyId, title: "Parent", status: "in_progress", assigneeAgentId: reviewerId },
      { id: childId, companyId, title: "Deliverable", status: "in_progress", assigneeAgentId: workerId, parentId },
      { id: siblingId, companyId, title: "Independent sibling", status: "in_progress", assigneeAgentId: workerId, parentId },
    ]);
    const assignmentRevisionId = randomUUID();
    await db.insert(activityLog).values({
      id: assignmentRevisionId, companyId, agentId: reviewerId, actorType: "agent", actorId: reviewerId,
      entityType: "issue", entityId: childId, action: "issue.assignment_issued",
      details: { outcome: "Deliverable", acceptanceChecks: ["Run unit checks"], acceptanceCheckKinds: ["test"] },
    });
    const documentId = randomUUID();
    await db.insert(documents).values({
      id: documentId, companyId, title: "Result", latestBody: "Worker checks",
    });
    await db.insert(issueDocuments).values({ companyId, issueId: childId, documentId, key: "result" });
    const resultRevisionId = randomUUID();
    await db.insert(documentRevisions).values({
      id: resultRevisionId, companyId, documentId, revisionNumber: 1, createdByAgentId: workerId,
      body: "## What changed\nDeliverable\n## Submitted revision\nRevision 1\n## Checks and evidence\nPassed unit checks\n## Open items\nNone",
    });
    const runId = await startRun(companyId, childId, workerId, assignmentRevisionId);
    const artifactDocumentId = randomUUID();
    const outputDocumentId = randomUUID();
    const artifactRevisionId = randomUUID();
    await db.insert(documents).values([
      { id: artifactDocumentId, companyId, title: "Artifact", latestBody: "Unit under test" },
      { id: outputDocumentId, companyId, title: "Check output", latestBody: "One assertion passed" },
    ]);
    await db.insert(issueDocuments).values([
      { companyId, issueId: childId, documentId: artifactDocumentId, key: "artifact" },
      { companyId, issueId: childId, documentId: outputDocumentId, key: "check-output" },
    ]);
    await db.insert(documentRevisions).values({
      id: artifactRevisionId, companyId, documentId: artifactDocumentId, revisionNumber: 1,
      createdByAgentId: workerId, body: "Unit under test",
    });
    const check = { checkIndex: 1, outcome: "passed", executedCount: 1 } as const;
    const saveCheckOutput = async (workerRunId: string, revisionNumber: number) => {
      const id = randomUUID();
      const header = JSON.stringify({ artifactRevisionId, checks: [check] });
      await db.insert(documentRevisions).values({
        id, companyId, documentId: outputDocumentId, revisionNumber, createdByAgentId: workerId,
        createdByRunId: workerRunId, body: `<!-- paperclip-check-evidence ${header} -->\nOne assertion passed`,
      });
      return id;
    };
    const outputRevisionId = await saveCheckOutput(runId, 1);
    const agent = (id: string, currentRunId?: string) => app({
      type: "agent", source: currentRunId ? "agent_jwt" : "agent_key", companyId, agentId: id,
      ...(currentRunId ? { runId: currentRunId } : {}),
    });
    const board = app({ type: "board", source: "local_implicit", userId: "board", companyIds: [companyId], isInstanceAdmin: true });
    const child = `/api/issues/${childId}`;
    const review = `${child}/manager-review`;
    const worker = agent(workerId, runId);
    const snapshot = () => db.select().from(issues).where(eq(issues.id, childId)).then(rows => rows[0]!);
    const wakeIntents = () => db.select().from(agentWakeupRequests).where(and(
      eq(agentWakeupRequests.companyId, companyId),
      eq(agentWakeupRequests.requestedByActorId, "native-status-committer"),
    ));
    const submit = async (statusVersion: number, client = worker, handoffRevisionId = resultRevisionId, checkOutputId = outputRevisionId) => {
      const response = await client.patch(child).send({
        status: "ready_for_review",
        submission: {
          expectedStatusVersion: statusVersion, assignmentRevisionId, artifactRevisionId,
          evidenceRevisionIds: [handoffRevisionId, artifactRevisionId, checkOutputId],
          checks: [{ ...check, artifactRevisionId, evidenceRevisionId: checkOutputId }],
        },
      });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const state = await client.get(review);
      expect(state.status).toBe(200);
      expect(state.body.submission).toBeTruthy();
      return state.body.submission as { activityId: string; statusVersion: number; evidenceRevisionIds: string[] };
    };
    return {
      companyId, ceoId, managerId, workerId, reviewerId, parentId, childId, siblingId, runId, documentId,
      resultRevisionId, assignmentRevisionId, child, review, worker, agent, board, snapshot, wakeIntents, submit, saveCheckOutput,
    };
  }

  async function startRun(companyId: string, issueId: string, agentId: string, assignmentRevisionId: string | null) {
    const id = randomUUID();
    await db.insert(heartbeatRuns).values({
      id, companyId, issueId, agentId, invocationSource: "assignment", triggerDetail: "system",
      status: "running", startedAt: new Date(),
      contextSnapshot: { issueId, paperclipTaskRecordBinding: { assignmentRevisionId, plan: null } },
    });
    await db.update(issues).set({ checkoutRunId: id, executionRunId: id }).where(eq(issues.id, issueId));
    return id;
  }

  it("submits once with an active sibling and restricts acceptance to the accountable parent owner", async () => {
    const f = await fixture();
    const version = (await f.snapshot()).statusVersion;
    const result = await f.submit(version);
    expect(await f.submit(version)).toEqual(result);
    const [wake] = await f.wakeIntents();
    expect(await f.wakeIntents()).toHaveLength(1);
    expect(wake).toMatchObject({
      agentId: f.managerId, reason: "issue_children_completed",
      payload: { issueId: f.parentId, taskRecord: { kind: "review", issueId: f.childId, activityId: result.activityId } },
    });
    const allowed = await f.agent(f.managerId).get(f.review);
    expect(allowed.body).toMatchObject({
      allowedActions: expect.arrayContaining(["start", "accept", "return_for_correction", "cancel", "fail", "investigate"]),
      canManageSessionReuse: true,
      issuedAssignmentRevisionId: f.assignmentRevisionId,
      submission: { evidence: expect.arrayContaining([expect.objectContaining({ key: "result", revisionId: f.resultRevisionId })]) },
    });
    const outsideScope = await f.agent(f.ceoId).get(f.review);
    expect(outsideScope.body).toMatchObject({ allowedActions: [], canManageSessionReuse: false });
    const pinned = await f.agent(f.managerId).get(`${f.child}/documents/result/revisions/${f.resultRevisionId}`);
    expect(pinned.body).toMatchObject({ id: f.resultRevisionId, issueId: f.childId, revisionNumber: 1 });

    const verdict = {
      action: "accept", requestId: randomUUID(), expectedStatusVersion: result.statusVersion,
      submissionActivityId: result.activityId,
    };
    expect((await f.agent(f.ceoId).post(f.review).send(verdict)).status).toBe(403);
    expect((await f.worker.post(f.review).send(verdict)).status).toBe(403);
    expect((await f.agent(f.managerId).patch(f.child).send({ status: "complete" })).status).toBeGreaterThanOrEqual(400);

    const manager = f.agent(f.managerId);
    const start = await manager.post(f.review).send({ ...verdict, action: "start", requestId: randomUUID() });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(await f.snapshot()).toMatchObject({ status: "ready_for_review", statusVersion: result.statusVersion });
    const accepted = await manager.post(f.review).send(verdict);
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect((await manager.post(f.review).send(verdict)).body).toEqual(accepted.body);
    expect(await f.snapshot()).toMatchObject({ status: "complete", assigneeAgentId: f.workerId });
    expect(await f.wakeIntents()).toHaveLength(1);
    const [receipt] = await db.select().from(activityLog).where(eq(activityLog.id, accepted.body.activityId));
    expect(receipt).toMatchObject({
      action: "issue.result_accepted", agentId: f.managerId,
      details: { submissionActivityId: result.activityId, evidenceRevisionIds: result.evidenceRevisionIds },
    });
  });

  it("returns the exact submission once, rejects the old run, and accepts a new CEO-scoped submission", async () => {
    const f = await fixture("ceo");
    const submitted = await f.submit((await f.snapshot()).statusVersion);
    const ceo = f.agent(f.ceoId);
    const correction = {
      action: "return_for_correction", requestId: randomUUID(), expectedStatusVersion: submitted.statusVersion,
      submissionActivityId: submitted.activityId, correction: "Add coverage for empty input",
      checkToRerun: "Run unit checks", session: "fresh",
    };
    const returned = await ceo.post(f.review).send(correction);
    expect(returned.status, JSON.stringify(returned.body)).toBe(200);
    expect((await ceo.post(f.review).send(correction)).body).toEqual(returned.body);
    const continuation = (await f.wakeIntents()).filter(wake => wake.agentId === f.workerId);
    expect(continuation).toHaveLength(1);
    expect(continuation[0]).toMatchObject({
      reason: "issue_result_correction_requested",
      payload: { taskRecord: { kind: "correction", issueId: f.childId, activityId: returned.body.activityId } },
    });
    expect(await f.snapshot()).toMatchObject({ status: "in_progress", assigneeAgentId: f.workerId });

    const newRunId = await startRun(f.companyId, f.childId, f.workerId, f.assignmentRevisionId);
    const newVersion = (await f.snapshot()).statusVersion;
    const stale = await f.worker.patch(f.child).send({
      status: "ready_for_review",
      submission: { expectedStatusVersion: newVersion, assignmentRevisionId: f.assignmentRevisionId, evidenceRevisionIds: [f.resultRevisionId] },
    });
    expect(stale.status).toBe(409);

    const newRevisionId = randomUUID();
    await db.insert(documentRevisions).values({
      id: newRevisionId, companyId: f.companyId, documentId: f.documentId, revisionNumber: 2,
      createdByAgentId: f.workerId, body: "Verified empty input",
    });
    const correctedOutputId = await f.saveCheckOutput(newRunId, 2);
    const revised = await f.submit(newVersion, f.agent(f.workerId, newRunId), newRevisionId, correctedOutputId);
    expect(revised.evidenceRevisionIds[0]).toBe(newRevisionId);
    expect(revised.evidenceRevisionIds).toContain(correctedOutputId);
    expect((await ceo.post(f.review).send({
      action: "accept", requestId: randomUUID(), expectedStatusVersion: revised.statusVersion,
      submissionActivityId: submitted.activityId,
    })).status).toBe(409);
    expect((await ceo.post(f.review).send({
      action: "accept", requestId: randomUUID(), expectedStatusVersion: revised.statusVersion,
      submissionActivityId: revised.activityId,
    })).status).toBe(200);
    expect((await f.wakeIntents()).filter(wake => wake.agentId === f.ceoId)).toHaveLength(2);
  });

  it.each(["CTO", "Architect"])("keeps the %s Engineer's work and tool grant while denying delegation", async () => {
    const f = await fixture();
    const otherWorkerId = randomUUID();
    await db.insert(agents).values({
      id: otherWorkerId, companyId: f.companyId, name: "Another Worker", role: "worker",
      reportsTo: f.managerId, adapterType: "codex_local",
    });
    await db.insert(companyMemberships).values({
      companyId: f.companyId, principalType: "agent", principalId: f.workerId, membershipRole: "member", status: "active",
    });
    await db.insert(principalPermissionGrants).values([
      { companyId: f.companyId, principalType: "agent", principalId: f.workerId, permissionKey: "tasks:assign" },
      { companyId: f.companyId, principalType: "agent", principalId: f.workerId, permissionKey: "tools:use" },
    ]);
    const managerRunId = await startRun(f.companyId, f.parentId, f.managerId, null);
    const manager = f.agent(f.managerId, managerRunId);
    const assigned = await manager.post(`/api/issues/${f.parentId}/children`).send({
      title: "Another assignment", assigneeAgentId: f.workerId,
    });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);
    expect(assigned.body.assigneeAgentId).toBe(f.workerId);
    const delegated = await f.worker.post(`${f.child}/children`).send({
      title: "Unauthorized delegation", assigneeAgentId: otherWorkerId,
    });
    expect(delegated.status, JSON.stringify(delegated.body)).toBe(403);
    expect(delegated.body.error).toContain("Agent delegation requires the Manager or CEO role");
    await expect(accessService(db).hasPermission(f.companyId, "agent", f.workerId, "tools:use")).resolves.toBe(true);
    const submitted = await f.submit((await f.snapshot()).statusVersion);
    expect(submitted.activityId).toBeTruthy();
  });

  it("keeps pending decisions out of submission and distinguishes blocked, failed, and cancelled actions", async () => {
    const f = await fixture();
    plainWake.mockClear();
    const question = await f.worker.post(`${f.child}/interactions`).send({
      kind: "ask_user_questions", addresseeUserId: "local-board", idempotencyKey: randomUUID(),
      payload: { version: 1, questions: [{
        id: "format", prompt: "Which fixture format?", selectionMode: "single", required: true,
        options: [{ id: "csv", label: "CSV" }, { id: "json", label: "JSON" }],
      }] },
    });
    expect(question.status, JSON.stringify(question.body)).toBe(201);
    expect(plainWake.mock.calls.some(([agentId]) => agentId === f.managerId)).toBe(false);
    const waiting = await f.worker.patch(f.child).send({
      status: "ready_for_review",
      submission: { expectedStatusVersion: (await f.snapshot()).statusVersion, assignmentRevisionId: f.assignmentRevisionId, evidenceRevisionIds: [f.resultRevisionId] },
    });
    expect(waiting.status).toBe(409);
    expect(await f.wakeIntents()).toHaveLength(0);
    await db.delete(issueThreadInteractions).where(eq(issueThreadInteractions.id, question.body.id));

    const blocked = { status: "blocked", unblockDescriptor: { owner: { agentId: f.workerId }, action: "Confirm required input" } };
    for (const body of [blocked, blocked, { title: "Edited title" }]) {
      const response = await f.worker.patch(f.child).send(body);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
    }
    const [checkpoint] = await f.wakeIntents();
    expect(await f.wakeIntents()).toHaveLength(1);
    expect(checkpoint?.payload).toMatchObject({ taskRecord: { kind: "blocked", issueId: f.childId } });

    const failed = await f.agent(f.managerId).post(f.review).send({
      action: "fail", requestId: randomUUID(), expectedStatusVersion: (await f.snapshot()).statusVersion, reason: "Required input unavailable",
    });
    expect(failed.status, JSON.stringify(failed.body)).toBe(200);
    expect(await f.snapshot()).toMatchObject({ status: "failed", assigneeAgentId: f.workerId });
    expect(await f.wakeIntents()).toHaveLength(1);
    const cancelled = await f.board.post(`/api/issues/${f.siblingId}/manager-review`).send({
      action: "cancel", requestId: randomUUID(), expectedStatusVersion: 0, reason: "Scope removed",
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(await f.wakeIntents()).toHaveLength(1);
  });

  it("retains a flag when routing is unavailable and creates one independent investigation after configuration", async () => {
    const f = await fixture();
    const result = await f.submit((await f.snapshot()).statusVersion);
    const manager = f.agent(f.managerId);
    const failed = await manager.post(f.review).send({
      action: "fail", requestId: randomUUID(), expectedStatusVersion: result.statusVersion,
      submissionActivityId: result.activityId, reason: "The check ran zero tests",
    });
    expect(failed.status, JSON.stringify(failed.body)).toBe(200);

    const flag = {
      requestId: randomUUID(), expectedStatusVersion: failed.body.statusVersion,
      submissionActivityId: result.activityId, expected: "An assertion executes",
      observed: "Zero executed tests", evidenceRevisionIds: [f.resultRevisionId],
      reason: "Verify the shared test command",
    };
    const endpoint = `${f.child}/investigation-flags`;
    const pending = await manager.post(endpoint).send(flag);
    expect(pending.status, JSON.stringify(pending.body)).toBe(409);
    expect(pending.body.code).toBe("investigation_manager_unavailable");
    const architectId = randomUUID();
    await db.insert(agents).values({
      id: architectId, companyId: f.companyId, name: "Configured optimization Manager",
      title: "Independent verification", role: "manager", reportsTo: f.ceoId, adapterType: "codex_local",
    });
    await db.update(companies).set({ investigationManagerAgentId: architectId }).where(eq(companies.id, f.companyId));
    const routed = await manager.post(endpoint).send(flag);
    expect(routed.status, JSON.stringify(routed.body)).toBe(201);
    expect(routed.body.flagActivityId).toBe(pending.body.flagActivityId);
    const replay = await manager.post(endpoint).send(flag);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(routed.body);
    const [investigation] = await db.select().from(issues).where(eq(issues.id, routed.body.investigationIssueId));
    expect(investigation).toMatchObject({
      assigneeAgentId: architectId, parentId: null, originId: pending.body.flagActivityId, status: "up_next",
    });
    expect(investigation?.description).toContain(f.resultRevisionId);
    expect(await f.snapshot()).toMatchObject({ status: "failed", assigneeAgentId: f.workerId });
    expect((await f.wakeIntents()).map(wake => wake.agentId).sort()).toEqual([architectId, f.managerId].sort());
  });
});
