import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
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

import { heartbeatService } from "../services/heartbeat.js";
import { isCurrentManagerTaskWake } from "../services/manager-task-wake.js";
import { heartbeatRunEvents, authUsers, issueComments } from "@soma-adp/db";
const dispatch = vi.hoisted(() => vi.fn(async (_input:any) => ({exitCode:0,signal:null,timedOut:false,summary:"fixture reply"})));
vi.mock("../adapters/index.js", async original => { const m = await original<any>(); return {...m, getServerAdapter:(type:string)=>({...m.getServerAdapter(type),execute:dispatch})}; });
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
      status: "running", runtimeMode:"legacy", scopeKind:"issue", responsibleUserId:"board", startedAt: new Date(),
      contextSnapshot: { issueId, paperclipTaskRecordBinding: { assignmentRevisionId, plan: null } },
    });
    await db.update(issues).set({ checkoutRunId: id, executionRunId: id }).where(eq(issues.id, issueId));
    return id;
  }


  it("valid checkpoint then acceptance preserves two queued replies", async () => {
    const f = await fixture();
    await db.insert(authUsers).values({id:"board",name:"Fixture board",email:"board@example.test",emailVerified:true,createdAt:new Date(),updatedAt:new Date()});
    await db.insert(companyMemberships).values({companyId:f.companyId,principalType:"user",principalId:"board",status:"active",membershipRole:"member"});
    await db.update(companies).set({defaultResponsibleUserId:"board"}).where(eq(companies.id,f.companyId));
    await db.update(issues).set({responsibleUserId:"board"}).where(eq(issues.companyId,f.companyId));
    await db.update(agents).set({status:"running",runtimeConfig:{heartbeat:{maxConcurrentRuns:1}}}).where(eq(agents.id,f.managerId));
    const cwd=await mkdtemp(join(tmpdir(),"checkpoint-files-"));
    await writeFile(join(cwd,"retained.txt"),"saved task work");
    await db.update(agents).set({adapterConfig:{cwd}}).where(eq(agents.id,f.managerId));
    const heartbeat = heartbeatService(db);
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => { entered = resolve; });
    dispatch.mockImplementationOnce(async (input: any) => {
      await input.onCancellationReady();
      input.onDispatch();
      // Match the owned adapter contract: only settle after Stop actually
      // aborts this invocation. Releasing from the caller races run-control's
      // asynchronous persistence and can turn a clean exit into unproved Stop.
      const stopped = new Promise<void>((resolve) => {
        if (input.signal.aborted) resolve();
        else input.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      entered();
      await stopped;
      expect(input.signal.aborted).toBe(true);
      return {
        exitCode: 0, signal: null, timedOut: false,
        summary: "Interrupted fixture", sessionId: "saved-session",
        sessionParams: { sessionId: "saved-session", cwd },
        resultJson: {
          executionCancellation: { state: "acknowledged", forced: false },
          executionRecovery: {
            kind: "interrupted", providerStopped: true,
            sessionPreserved: true, actionOutcomes: "settled",
          },
        },
      };
    });
    const initial=await heartbeat.wakeup(f.managerId,{source:"on_demand",reason:"issue_commented",requestedByActorType:"user",requestedByActorId:"board",payload:{issueId:f.parentId},contextSnapshot:{issueId:f.parentId}});
    const held=initial!.id;
    await enteredPromise;
    const result = await f.submit((await f.snapshot()).statusVersion);
    await heartbeat.dispatchPendingNativeStatusWakeups({companyId:f.companyId});
    const wakes = await f.wakeIntents();
    const checkpoint = wakes[0]!;
    const context = {...(checkpoint.payload as any)._paperclipWakeContext, nativeStatusWakeIntentId:checkpoint.id};
    expect(await isCurrentManagerTaskWake(db,{companyId:f.companyId,issueId:f.parentId,agentId:f.managerId,context})).toBe(true);
    const intents=await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId,f.managerId));
    expect(intents.some(w=>w.status==="deferred_issue_execution"),JSON.stringify(intents.map(w=>({status:w.status,error:w.error})))).toBe(true);
    expect(await isCurrentManagerTaskWake(db,{companyId:f.companyId,issueId:f.parentId,agentId:f.managerId,context:{...context,nativeStatusWakeIntentId:randomUUID()}})).toBe(false);
    const invalid=await heartbeat.wakeup(f.managerId,{source:"automation",reason:"issue_children_completed",requestedByActorType:"agent",requestedByActorId:f.workerId,payload:{issueId:f.parentId},contextSnapshot:{...context,nativeStatusWakeIntentId:randomUUID()}});
    expect(invalid).toBeNull();
    const ids:string[]=[];
    for(const body of ["first reply", "second reply"]){
      const [comment] = await db.insert(issueComments).values({companyId:f.companyId,issueId:f.parentId,authorUserId:"board",body}).returning(); ids.push(comment.id);
      await heartbeat.wakeup(f.managerId,{source:"automation",reason:"issue_commented",requestedByActorType:"user",requestedByActorId:"board",payload:{issueId:f.parentId,commentId:comment.id},contextSnapshot:{issueId:f.parentId,commentId:comment.id,wakeReason:"issue_commented"}});
    }
    const verdict={action:"accept",requestId:randomUUID(),expectedStatusVersion:result.statusVersion,submissionActivityId:result.activityId};
    expect((await f.worker.post(f.review).send(verdict)).status).toBe(403);
    const accepted=await f.agent(f.managerId).post(f.review).send(verdict);
    expect(accepted.status,JSON.stringify(accepted.body)).toBe(200);
    expect(await isCurrentManagerTaskWake(db,{companyId:f.companyId,issueId:f.parentId,agentId:f.managerId,context})).toBe(false);
    const [queued]= (await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId,f.managerId))).filter(w=>w.status==="deferred_issue_execution" && (w.payload as any)._paperclipWakeContext.wakeCommentIds?.length);
    expect((queued.payload as any)._paperclipWakeContext.wakeCommentIds).toEqual(ids);
    const cancellation = heartbeat.cancelRun(held,"queued-message interruption",{errorCode:"operator_interrupted",suppressImmediateRecovery:true,resultJson:{operatorInterrupted:true,queuedCommentInterruptQueueId:queued.id,executionCancellation:{state:"acknowledged"},executionRecovery:{kind:"interrupted",providerStopped:true,sessionPreserved:true,actionOutcomes:"settled"}}});
    const cancelled = await cancellation;
    expect(cancelled).toMatchObject({
      status: "cancelled",
      resultJson: { executionCancellation: { state: "acknowledged" } },
    });
    await heartbeat.drainActiveRunExecutions();
    const runs=await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.issueId,f.parentId));

    const delivered=runs.filter(r=>r.id!==held && r.startedAt && ids.every(id=>((r.contextSnapshot as any)?.wakeCommentIds??[]).includes(id)));
    expect(delivered).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect((dispatch.mock.calls[1] as any)[0].context.wakeCommentIds).toEqual(ids);
    expect(await readFile(join(cwd,"retained.txt"),"utf8")).toBe("saved task work");
    const invocation=(dispatch.mock.calls[1] as any)[0];
    expect(invocation.runtime).toMatchObject({sessionId:"saved-session",sessionParams:{sessionId:"saved-session",cwd},taskKey:f.parentId});
    expect(invocation.config.cwd).toBe(cwd);
    expect(invocation.context.taskRecord).toBeUndefined();
    expect(delivered[0].responsibleUserId).toBe("board");
    expect(runs.filter(r=>r.errorCode==="issue_checkpoint_superseded")).toHaveLength(1);

    await heartbeat.resumeQueuedRuns(); await heartbeat.drainActiveRunExecutions();
    expect(dispatch).toHaveBeenCalledTimes(2);
  });
});
