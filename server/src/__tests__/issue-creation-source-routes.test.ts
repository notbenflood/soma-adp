import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activityLog, agents, companies, createDb, documents, documentRevisions, heartbeatRuns, issueDocuments, issueThreadInteractions, issues } from "@soma-adp/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { issueRoutes } from "../routes/issues.js";
import { errorHandler } from "../middleware/index.js";

const support = await getEmbeddedPostgresTestSupport();
const describePostgres = support.supported ? describe : describe.skip;

describePostgres("agent-created follow-ups: parent links and creation source", () => {
  let db: ReturnType<typeof createDb>;
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const qaAgentId = randomUUID();
  const engineerAgentId = randomUUID();
  const foreignAgentId = randomUUID();
  const sourceId = randomUUID();
  const conversationId = randomUUID();
  const privateSourceId = randomUUID();
  const protectedSourceId = randomUUID();
  const foreignSourceId = randomUUID();
  const runOnSource = randomUUID();
  const runOnConversation = randomUUID();
  const runOnPrivate = randomUUID();
  const runOnProtected = randomUUID();
  const foreignRun = randomUUID();
  const legacyRun = randomUUID();

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-creation-source-");
    db = createDb(database.connectionString);
    await db.insert(companies).values([
      { id: companyId, name: "Paperclip", issuePrefix: "PAP", defaultResponsibleUserId: "board-user", requireBoardApprovalForNewAgents: false },
      { id: otherCompanyId, name: "Other", issuePrefix: "OTH", defaultResponsibleUserId: "board-user", requireBoardApprovalForNewAgents: false },
    ]);
    await db.insert(agents).values([
      { id: qaAgentId, companyId, name: "Paperclip QA", role: "worker", adapterType: "codex_local", status: "active" },
      { id: engineerAgentId, companyId, name: "Engineer", role: "worker", adapterType: "codex_local", status: "active" },
      { id: foreignAgentId, companyId: otherCompanyId, name: "Other QA", role: "worker", adapterType: "codex_local", status: "active" },
    ]);
    await db.insert(issues).values([
      { id: sourceId, companyId, title: "Verify Tailscale fix", identifier: "PAP-168", issueNumber: 168, status: "in_progress", assigneeAgentId: qaAgentId, createdByAgentId: engineerAgentId },
      { id: conversationId, companyId, title: "Chat with QA", identifier: "PAP-170", issueNumber: 170, status: "ready_for_review", assigneeAgentId: qaAgentId, conversationAgentId: qaAgentId, conversationUserId: "board-user", conversationState: "waiting" },
      { id: privateSourceId, companyId, title: "Private finding", identifier: "PAP-171", issueNumber: 171, status: "in_progress", visibility: "private", privacyRootIssueId: privateSourceId, assigneeAgentId: qaAgentId },
      { id: protectedSourceId, companyId, title: "Protected task", identifier: "PAP-172", issueNumber: 172, status: "in_progress", assigneeAgentId: qaAgentId, executionPolicy: { authorizationPolicy: { assignmentPolicy: { mode: "protected" } } } },
      { id: foreignSourceId, companyId: otherCompanyId, title: "Foreign source", identifier: "OTH-1", issueNumber: 1 },
    ]);
    await db.insert(heartbeatRuns).values([
      { id: runOnSource, companyId, agentId: qaAgentId, scopeKind: "issue", issueId: sourceId, nativeIssueId: sourceId, status: "running", contextSnapshot: { issueId: sourceId } },
      { id: runOnConversation, companyId, agentId: qaAgentId, scopeKind: "issue", issueId: conversationId, status: "running", contextSnapshot: { issueId: conversationId } },
      { id: runOnPrivate, companyId, agentId: qaAgentId, scopeKind: "issue", issueId: privateSourceId, status: "running", contextSnapshot: { issueId: privateSourceId } },
      { id: runOnProtected, companyId, agentId: qaAgentId, scopeKind: "issue", issueId: protectedSourceId, status: "running", contextSnapshot: { issueId: protectedSourceId } },
      { id: foreignRun, companyId: otherCompanyId, agentId: foreignAgentId, scopeKind: "issue", issueId: foreignSourceId, status: "running" },
      { id: legacyRun, companyId, agentId: qaAgentId, status: "succeeded", contextSnapshot: { taskKey: "PAP-168" } },
    ]);
  }, 30_000);
  afterAll(async () => { await database?.cleanup(); });

  const boardActor = { type: "board", userId: "board-user", source: "local_implicit", isInstanceAdmin: true } as Express.Request["actor"];
  function agentActor(agentId: string, runId?: string): Express.Request["actor"] {
    return { type: "agent", companyId, agentId, runId, source: "agent_jwt", onBehalfOfUserId: null, onBehalfOfMemberships: [] } as Express.Request["actor"];
  }
  function app(actor: Express.Request["actor"]) {
    const instance = express();
    instance.use(express.json());
    instance.use((req, _res, next) => { req.actor = actor; next(); });
    instance.use("/api", issueRoutes(db, {} as never));
    instance.use(errorHandler);
    return instance;
  }
  async function createdActivity(issueId: string) {
    const [row] = await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, issueId), eq(activityLog.action, "issue.created")));
    return row ?? null;
  }

  it("parents an ordinary delegated follow-up under the run's task when parentId is omitted", async () => {
    const created = await request(app(agentActor(qaAgentId, runOnSource)))
      .post(`/api/companies/${companyId}/issues`)
      .send({ title: "Fix regression found during verification" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.parentId).toBe(sourceId);
    expect(created.body.originRunId).toBe(runOnSource);
    expect(created.body.blockedBy ?? []).toEqual([]);
    const activity = await createdActivity(created.body.id);
    expect(activity?.details).toMatchObject({ parentId: sourceId, parentDefaultedFromRunIssue: true });

    const detail = await request(app(boardActor)).get(`/api/issues/${created.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.createdFrom).toEqual({
      issue: { id: sourceId, identifier: "PAP-168", title: "Verify Tailscale fix", status: "in_progress" },
      run: { id: runOnSource, agentId: qaAgentId },
      agent: { id: qaAgentId, name: "Paperclip QA" },
    });
  });

  it("keeps explicit null beneath the authenticated execution task", async () => {
    const created = await request(app(agentActor(qaAgentId, runOnSource)))
      .post(`/api/companies/${companyId}/issues`)
      .send({ title: "Attempted standalone follow-up", parentId: null });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.parentId).toBe(sourceId);
  });

  it("never parents conversation handoffs or board-created tasks", async () => {
    const handoff = await request(app(agentActor(qaAgentId, runOnConversation)))
      .post(`/api/companies/${companyId}/issues`)
      .send({ title: "Execution task from chat" });
    expect(handoff.status, JSON.stringify(handoff.body)).toBe(201);
    expect(handoff.body.parentId).toBeNull();

    const manual = await request(app(boardActor))
      .post(`/api/companies/${companyId}/issues`)
      .send({ title: "Board task" });
    expect(manual.status, JSON.stringify(manual.body)).toBe(201);
    expect(manual.body.parentId).toBeNull();
    const detail = await request(app(boardActor)).get(`/api/issues/${manual.body.id}`);
    expect(detail.body.createdFrom).toBeNull();
  });

  it("rejects a delegation cycle instead of escaping to standalone", async () => {
    const created = await request(app(agentActor(qaAgentId, runOnSource)))
      .post(`/api/companies/${companyId}/issues`)
      .send({ title: "Bug for the engineer who delegated to QA", assigneeAgentId: engineerAgentId });
    expect(created.status, JSON.stringify(created.body)).toBe(409);
  });

  it("retains protected-parent assignment permissions", async () => {
    for (const parentId of [undefined, null, protectedSourceId]) {
      const created = await request(app(agentActor(qaAgentId, runOnProtected)))
        .post(`/api/companies/${companyId}/issues`)
        .send({ title: "Follow-up from protected task", parentId });
      expect(created.status, JSON.stringify(created.body)).toBe(403);
    }
  });

  it("rejects alternate parents through both create endpoints", async () => {
    const [other] = await db.insert(issues).values({ companyId, title: "Another parent", status: "up_next" }).returning();
    const actor = agentActor(qaAgentId, runOnSource);
    const ordinary = await request(app(actor)).post(`/api/companies/${companyId}/issues`)
      .send({ title: "Alternate parent", parentId: other!.id });
    expect(ordinary.status).toBe(403);
    const alternateChild = await request(app(actor)).post(`/api/issues/${other!.id}/children`)
      .send({ title: "Alternate child" });
    expect(alternateChild.status).toBe(403);
    const alternatePlan = await request(app(actor)).post(`/api/issues/${other!.id}/accepted-plan-decompositions`)
      .send({ acceptedPlanRevisionId: randomUUID(), children: [{ title: "Alternate plan child" }] });
    expect(alternatePlan.status).toBe(403);
    const validChild = await request(app(actor)).post(`/api/issues/${sourceId}/children`)
      .send({ title: "Actual implementation child" });
    expect(validChild.status, JSON.stringify(validChild.body)).toBe(201);
    expect(validChild.body.parentId).toBe(sourceId);
  });

  it("applies assignment and cycle checks to accepted-plan decomposition and permits valid implementation", async () => {
    async function acceptedPlan(issueId: string) {
      const documentId = randomUUID(); const revisionId = randomUUID();
      await db.insert(documents).values({ id: documentId, companyId, title: "Plan", format: "markdown", latestBody: "Implement", latestRevisionId: revisionId, latestRevisionNumber: 1, createdByAgentId: qaAgentId, updatedByAgentId: qaAgentId });
      await db.insert(documentRevisions).values({ id: revisionId, companyId, documentId, revisionNumber: 1, title: "Plan", format: "markdown", body: "Implement", createdByAgentId: qaAgentId });
      await db.insert(issueDocuments).values({ companyId, issueId, documentId, key: "plan" });
      await db.insert(issueThreadInteractions).values({ companyId, issueId, kind: "request_confirmation", status: "accepted", continuationPolicy: "wake_assignee", payload: { version: 1, prompt: "Accept?", target: { type: "issue_document", issueId, documentId, key: "plan", revisionId, revisionNumber: 1 } }, result: { version: 1, outcome: "accepted" }, resolvedAt: new Date(), createdByUserId: "board-user", resolvedByUserId: "board-user" });
      return revisionId;
    }
    const protectedPlan = await acceptedPlan(protectedSourceId);
    const denied = await request(app(agentActor(qaAgentId, runOnProtected)))
      .post(`/api/issues/${protectedSourceId}/accepted-plan-decompositions`)
      .send({ acceptedPlanRevisionId: protectedPlan, children: [{ title: "Unassigned protected plan child" }] });
    expect(denied.status, JSON.stringify(denied.body)).toBe(403);
    const acceptedPlanRevisionId = await acceptedPlan(sourceId);
    const cycle = await request(app(agentActor(qaAgentId, runOnSource)))
      .post(`/api/issues/${sourceId}/accepted-plan-decompositions`)
      .send({ acceptedPlanRevisionId, children: [{ title: "Plan delegation cycle", assigneeAgentId: engineerAgentId }] });
    expect(cycle.status, JSON.stringify(cycle.body)).toBe(409);
    const valid = await request(app(agentActor(qaAgentId, runOnSource)))
      .post(`/api/issues/${sourceId}/accepted-plan-decompositions`)
      .send({ acceptedPlanRevisionId, children: [{ title: "Valid implementation from accepted plan", status: "up_next" }] }); // an agent must ask for Up Next explicitly here; see the status table test below
    expect(valid.status, JSON.stringify(valid.body)).toBe(200);
    const [created] = await db.select().from(issues).where(and(eq(issues.companyId, companyId), eq(issues.title, "Valid implementation from accepted plan")));
    expect(created?.parentId).toBe(sourceId);
  });

  it("fails closed without a matching company/agent/task run", async () => {
    for (const actor of [agentActor(qaAgentId), agentActor(qaAgentId, foreignRun), agentActor(engineerAgentId, runOnSource)]) {
      const result = await request(app(actor)).post(`/api/companies/${companyId}/issues`)
        .send({ title: "Unbound standalone" });
      expect(result.status, JSON.stringify(result.body)).toBe(403);
    }
    const foreignAssignee = await request(app(agentActor(qaAgentId, runOnSource)))
      .post(`/api/companies/${companyId}/issues`).send({ title: "Foreign worker", assigneeAgentId: foreignAgentId });
    expect(foreignAssignee.status).toBeGreaterThanOrEqual(400);
  });

  it("blocks agent detach/reparent while preserving ordinary metadata updates and board organization", async () => {
    const [child] = await db.insert(issues).values({ companyId, title: "Implementation child", parentId: sourceId, status: "up_next", assigneeAgentId: qaAgentId }).returning();
    const actor = agentActor(qaAgentId, runOnSource);
    for (const parentId of [null, protectedSourceId]) {
      const changed = await request(app(actor)).patch(`/api/issues/${child!.id}`).send({ parentId });
      expect(changed.status, JSON.stringify(changed.body)).toBe(403);
    }
    const metadata = await request(app(actor)).patch(`/api/issues/${child!.id}`).send({ title: "Renamed implementation child" });
    expect(metadata.status, JSON.stringify(metadata.body)).toBe(200);
    const board = await request(app(boardActor)).patch(`/api/issues/${child!.id}`).send({ parentId: null });
    expect(board.status, JSON.stringify(board.body)).toBe(200);
    expect(board.body.parentId).toBeNull();
  });

  it("resolves historical provenance from the creation activity's run", async () => {
    const historicalId = randomUUID();
    await db.insert(issues).values({ id: historicalId, companyId, title: "Historical follow-up", status: "up_next", createdByAgentId: qaAgentId });
    await db.insert(activityLog).values({ companyId, actorType: "agent", actorId: qaAgentId, runId: legacyRun, action: "issue.created", entityType: "issue", entityId: historicalId });
    const detail = await request(app(boardActor)).get(`/api/issues/${historicalId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.createdFrom).toMatchObject({ issue: { id: sourceId, identifier: "PAP-168" }, run: { id: legacyRun } });
  });

  it("returns same-company provenance and omits missing or foreign origins", async () => {
    const orphanId = randomUUID();
    const fromPrivateId = randomUUID();
    const fromForeignId = randomUUID();
    await db.insert(issues).values([
      { id: orphanId, companyId, title: "No provenance", status: "up_next", createdByAgentId: qaAgentId },
      { id: fromPrivateId, companyId, title: "Created from a private task", status: "up_next", originRunId: runOnPrivate, createdByAgentId: qaAgentId },
      { id: fromForeignId, companyId, title: "Origin run in another company", status: "up_next", originRunId: foreignRun },
    ]);
    await db.insert(activityLog).values({ companyId, actorType: "agent", actorId: qaAgentId, runId: null, action: "issue.created", entityType: "issue", entityId: orphanId });

    const orphan = await request(app(boardActor)).get(`/api/issues/${orphanId}`);
    expect(orphan.body.createdFrom).toBeNull();

    const foreign = await request(app(boardActor)).get(`/api/issues/${fromForeignId}`);
    expect(foreign.status).toBe(200);
    expect(foreign.body.createdFrom).toBeNull();

    const asOutsider = await request(app(agentActor(engineerAgentId))).get(`/api/issues/${fromPrivateId}`);
    expect(asOutsider.status, JSON.stringify(asOutsider.body)).toBe(200);
    expect(asOutsider.body.createdFrom).toMatchObject({ issue: { id: privateSourceId, identifier: "PAP-171" }, run: { id: runOnPrivate } });

    const asParticipant = await request(app(agentActor(qaAgentId))).get(`/api/issues/${fromPrivateId}`);
    expect(asParticipant.status).toBe(200);
    expect(asParticipant.body.createdFrom).toMatchObject({ issue: { id: privateSourceId, identifier: "PAP-171" } });
  });

  // Inbox (`inbox`) is reserved for user ideas; agents create Up Next (`up_next`) work.
  describe("initial status: Inbox for user ideas, Up Next for agent work", () => {
    const statusOf = async (id: string) => (await db.select({ status: issues.status }).from(issues).where(eq(issues.id, id)))[0]?.status;
    const inboxRejection = /Inbox is reserved for user ideas|Agents cannot create Inbox ideas/;

    it("board create: unassigned defaults to Inbox, assigned to Up Next, explicit status is kept", async () => {
      const unassigned = await request(app(boardActor)).post(`/api/companies/${companyId}/issues`).send({ title: "Board idea" });
      expect(unassigned.status, JSON.stringify(unassigned.body)).toBe(201);
      expect(unassigned.body.status).toBe("inbox");
      const assigned = await request(app(boardActor)).post(`/api/companies/${companyId}/issues`)
        .send({ title: "Board work", assigneeAgentId: engineerAgentId });
      expect(assigned.body.status).toBe("up_next");
      const explicit = await request(app(boardActor)).post(`/api/companies/${companyId}/issues`)
        .send({ title: "Board explicit inbox", status: "inbox", assigneeAgentId: engineerAgentId });
      expect(explicit.status, JSON.stringify(explicit.body)).toBe(201);
      expect(explicit.body.status).toBe("inbox");
    });

    it("agent create: omitted status is Up Next with or without an assignee; explicit Inbox is a 422", async () => {
      const unassigned = await request(app(agentActor(qaAgentId, runOnSource))).post(`/api/companies/${companyId}/issues`)
        .send({ title: "Agent unassigned default" });
      expect(unassigned.status, JSON.stringify(unassigned.body)).toBe(201);
      expect(unassigned.body.status).toBe("up_next");
      const assigned = await request(app(agentActor(qaAgentId, runOnSource))).post(`/api/companies/${companyId}/issues`)
        .send({ title: "Agent assigned default", assigneeAgentId: qaAgentId });
      expect(assigned.body.status).toBe("up_next");
      const explicit = await request(app(agentActor(qaAgentId, runOnSource))).post(`/api/companies/${companyId}/issues`)
        .send({ title: "Agent asks for Inbox", status: "inbox" });
      expect(explicit.status).toBe(422);
      expect(JSON.stringify(explicit.body)).toMatch(inboxRejection);
      expect(await db.select({ id: issues.id }).from(issues).where(eq(issues.title, "Agent asks for Inbox"))).toHaveLength(0);
    });

    it("children: board default follows the assignee, agent default is Up Next, agent explicit Inbox is a 422", async () => {
      const board = await request(app(boardActor)).post(`/api/issues/${sourceId}/children`).send({ title: "Board child idea" });
      expect(board.status, JSON.stringify(board.body)).toBe(201);
      expect(board.body.status).toBe("inbox");
      const agent = await request(app(agentActor(qaAgentId, runOnSource))).post(`/api/issues/${sourceId}/children`)
        .send({ title: "Agent child default" });
      expect(agent.status, JSON.stringify(agent.body)).toBe(201);
      expect(agent.body.status).toBe("up_next");
      const explicit = await request(app(agentActor(qaAgentId, runOnSource))).post(`/api/issues/${sourceId}/children`)
        .send({ title: "Agent child asks for Inbox", status: "inbox" });
      expect(explicit.status).toBe(422);
    });

    it("defaults agent-created accepted-plan children to Up Next and rejects explicit Inbox", async () => {
      async function acceptedPlan(issueId: string) {
        const documentId = randomUUID(); const revisionId = randomUUID();
        await db.insert(documents).values({ id: documentId, companyId, title: "Plan", format: "markdown", latestBody: "Implement", latestRevisionId: revisionId, latestRevisionNumber: 1, createdByAgentId: qaAgentId, updatedByAgentId: qaAgentId });
        await db.insert(documentRevisions).values({ id: revisionId, companyId, documentId, revisionNumber: 1, title: "Plan", format: "markdown", body: "Implement", createdByAgentId: qaAgentId });
        await db.insert(issueDocuments).values({ companyId, issueId, documentId, key: "plan" });
        await db.insert(issueThreadInteractions).values({ companyId, issueId, kind: "request_confirmation", status: "accepted", continuationPolicy: "wake_assignee", payload: { version: 1, prompt: "Accept?", target: { type: "issue_document", issueId, documentId, key: "plan", revisionId, revisionNumber: 1 } } });
        return revisionId;
      }
      let sequence = 900;
      // Each case gets its own plan source and run so decompositions never collide.
      const decompose = async (kind: "agent" | "board", child: Record<string, unknown>) => {
        sequence += 1;
        const [planSource] = await db.insert(issues).values({ companyId, title: `Plan source ${sequence}`, status: "in_progress", assigneeAgentId: qaAgentId, identifier: `PAP-${sequence}`, issueNumber: sequence }).returning();
        const planRun = randomUUID();
        await db.insert(heartbeatRuns).values({ id: planRun, companyId, agentId: qaAgentId, scopeKind: "issue", issueId: planSource!.id, nativeIssueId: planSource!.id, status: "running", contextSnapshot: { issueId: planSource!.id } });
        const acceptedPlanRevisionId = await acceptedPlan(planSource!.id);
        const response = await request(app(kind === "agent" ? agentActor(qaAgentId, planRun) : boardActor))
          .post(`/api/issues/${planSource!.id}/accepted-plan-decompositions`)
          .send({ acceptedPlanRevisionId, children: [child] });
        const [row] = await db.select({ status: issues.status }).from(issues).where(and(eq(issues.parentId, planSource!.id), eq(issues.title, String(child.title))));
        return { http: response.status, status: row?.status ?? null, error: response.body?.error as string | undefined };
      };
      // Observed behavior, identical to the previous build's code path.
      expect(await decompose("agent", { title: "Plan child unassigned" })).toMatchObject({ http: 200, status: "up_next" });
      expect(await decompose("agent", { title: "Plan child assigned", assigneeAgentId: engineerAgentId })).toMatchObject({ http: 200, status: "up_next" });
      expect(await decompose("agent", { title: "Plan child explicit inbox", status: "inbox", assigneeAgentId: engineerAgentId })).toMatchObject({ http: 422, status: null, error: "Agents cannot create Inbox ideas" });
      expect(await decompose("board", { title: "Board plan child unassigned" })).toMatchObject({ http: 200, status: "inbox" });
    });

    it("the service itself defaults agent-created work to Up Next and rejects explicit Inbox", async () => {
      const { issueService } = await import("../services/issues.js");
      const svc = issueService(db);
      const created = await svc.create(companyId, { title: "Service agent default", createdByAgentId: qaAgentId });
      expect(await statusOf(created.id)).toBe("up_next");
      await expect(svc.create(companyId, { title: "Service agent inbox", createdByAgentId: qaAgentId, status: "inbox" })).rejects.toThrow("Agents cannot create Inbox ideas");
      const userIdea = await svc.create(companyId, { title: "Service user idea", createdByUserId: "board-user" });
      expect(await statusOf(userIdea.id)).toBe("inbox");
    });
  });
});
