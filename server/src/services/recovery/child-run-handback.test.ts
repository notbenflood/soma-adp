import { randomUUID } from "node:crypto";
import { agents, agentWakeupRequests, companies, createDb, heartbeatRuns, issueComments, issueThreadInteractions, issues } from "@soma-adp/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { handBackChildRun, reconcileParkedChildHandbacks, deliverPendingChildHandbacks, shouldHandBackChildRunAtTerminal } from "./child-run-handback.js";
const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("child run handback", () => {
  let db: ReturnType<typeof createDb>;
  let instance: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  beforeAll(async () => { instance = await startEmbeddedPostgresTestDatabase("child-handback-"); db = createDb(instance.connectionString); }, 20000);
  afterEach(async () => { await db.execute(sql`truncate companies cascade`); });
  afterAll(async () => { await instance?.cleanup(); });
  // Task ownership is permanent (paperclip_keep_task_owner trigger): any
  // non-default owner or identifier must be set here at insert time, since
  // an UPDATE after creation is now rejected by the database.
  async function seed(status = "succeeded", runtimeMode = "legacy", overrides: {
    parentAssigneeAgentId?: string | null; childAssigneeAgentId?: string; childIdentifier?: string;
  } = {}) {
    const companyId = randomUUID(), owner = randomUUID(), worker = randomUUID(), parentId = randomUUID(), childId = randomUUID(), runId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Handback", issuePrefix: `H${companyId.slice(0,6)}` });
    await db.insert(agents).values([owner,worker].map(id => ({id,companyId,name:id,role:"worker",status:"active",adapterType:"codex_local"})));
    await db.insert(issues).values({id:parentId,companyId,title:"Parent",status:"blocked",assigneeAgentId:"parentAssigneeAgentId" in overrides ? overrides.parentAssigneeAgentId : owner});
    await db.insert(issues).values({id:childId,companyId,title:"Child",status:"in_progress",assigneeAgentId:overrides.childAssigneeAgentId ?? worker,parentId,...(overrides.childIdentifier ? {identifier:overrides.childIdentifier} : {})});
    await db.insert(heartbeatRuns).values({id:runId,companyId,agentId:worker,scopeKind:"issue",issueId:childId,status,runtimeMode,resultJson:{privateSummary:"SECRET"}});
    const enqueue = vi.fn(async (agentId,opts) => { await db.insert(agentWakeupRequests).values({companyId,agentId,source:opts.source,reason:opts.reason,idempotencyKey:opts.idempotencyKey,payload:opts.payload}); return null; });
    return {companyId,owner,worker,parentId,childId,runId,enqueue};
  }
  it.each([["succeeded","legacy"],["failed","native"],["timed_out","legacy"],["interrupted","legacy"],["cancelled","legacy"]])("hands back %s %s exactly once under concurrent callers", async (status,mode) => {
    const x = await seed(status,mode);
    expect(await Promise.all([1,2].map(() => handBackChildRun(db,{issueId:x.childId,runId:x.runId,enqueueWakeup:x.enqueue})))).toEqual(["handled","handled"]);
    expect(x.enqueue).toHaveBeenCalledTimes(1);
    expect(x.enqueue.mock.calls[0][0]).toBe(x.owner);
    expect(x.enqueue.mock.calls[0][1]).toMatchObject({reason:"issue_commented",issueStateGuard:{statuses:["blocked"],assigneeAgentId:x.owner}});
    const comments = await db.select().from(issueComments);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ issueId: x.parentId, authorType: "system", authorAgentId: null });
    expect(comments[0].body).not.toContain("SECRET");
    expect(await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.companyId, x.companyId))).toEqual([]);
    expect(comments[0].body).toContain(status === "succeeded" ? "succeeded, but its task remains open" : `status ${status}`);
    expect(x.enqueue.mock.calls[0][1].contextSnapshot).toMatchObject({childIssueId:x.childId, childRunId:x.runId, childRunStatus:status});
    expect(await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.companyId, x.companyId))).toHaveLength(1);
  });
  it.each(["complete", "cancelled"])("does not notify for a %s child", async status => {
    const x=await seed(); await db.update(issues).set({status}).where(eq(issues.id,x.childId));
    expect(await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue})).toBe("handled");
    expect(x.enqueue).not.toHaveBeenCalled(); expect(await db.select().from(issueComments)).toHaveLength(0);
  });
  it.each(["up_next", "blocked", "in_progress"])("hands back a settled legacy success from a %s child", async status => {
    const x = await seed();
    await db.update(issues).set({ status }).where(eq(issues.id, x.childId));
    await handBackChildRun(db, { runId: x.runId, enqueueWakeup: x.enqueue, atTerminal: true });
    expect(x.enqueue).toHaveBeenCalledTimes(status === "in_progress" ? 0 : 1);
  });

  it("lets an unfinished nested task settle before notifying the parent", async () => {
    const x = await seed();
    await db.update(issues).set({ status: "blocked" }).where(eq(issues.id, x.childId));
    await db.insert(issues).values({
      companyId: x.companyId, parentId: x.childId, title: "Nested work",
      status: "in_progress", assigneeAgentId: x.owner,
    });
    await handBackChildRun(db, { runId: x.runId, enqueueWakeup: x.enqueue, atTerminal: true });
    expect(x.enqueue).not.toHaveBeenCalled();
  });

  it("passes actual failure code in authorized wake without exposing it in the parent comment", async () => {
    const x=await seed("failed"); await db.update(heartbeatRuns).set({errorCode:"provider_overloaded"}).where(eq(heartbeatRuns.id,x.runId));
    await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue});
    expect(x.enqueue.mock.calls[0][1].contextSnapshot).toMatchObject({childRunStatus:"failed",childRunErrorCode:"provider_overloaded"});
    const [comment]=await db.select().from(issueComments); expect(comment.body).not.toContain("provider_overloaded");
  });
  it.each(["succeeded", "failed"])("does not mistake a previously delivered parent progress comment for a %s terminal result", async status => {
    const x=await seed(status);
    const [comment]=await db.insert(issueComments).values({companyId:x.companyId,issueId:x.parentId,authorType:"agent",authorAgentId:x.worker,createdByRunId:x.runId,body:"Progress"}).returning();
    await db.insert(agentWakeupRequests).values({companyId:x.companyId,agentId:x.owner,source:"automation",reason:"issue_commented",status:"completed",payload:{issueId:x.parentId,commentId:comment.id}});
    await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue});
    expect(x.enqueue).toHaveBeenCalledTimes(1);
    expect(await db.select().from(issueComments)).toHaveLength(2);
  });
  it("preserves a visible handback for an open child with no result", async () => {
    const x=await seed(); await db.update(heartbeatRuns).set({resultJson:null}).where(eq(heartbeatRuns.id,x.runId));
    await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue});
    const [comment]=await db.select().from(issueComments); expect(comment.body).toContain("task remains open");
    expect(x.enqueue).toHaveBeenCalledTimes(1);
  });
  it("does not collapse distinct source runs", async () => {
    const x=await seed(); const second=randomUUID();
    await db.insert(heartbeatRuns).values({id:second,companyId:x.companyId,agentId:x.worker,scopeKind:"issue",issueId:x.childId,status:"failed"});
    await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue});
    await handBackChildRun(db,{runId:second,enqueueWakeup:x.enqueue});
    expect(x.enqueue).toHaveBeenCalledTimes(2); expect(await db.select().from(issueComments)).toHaveLength(2);
  });
  it("retires an exact parked disposition successor but preserves explicit queued work", async () => {
    const x=await seed();
    const automatic=randomUUID(), explicit=randomUUID();
    await db.insert(heartbeatRuns).values([
      {id:automatic,companyId:x.companyId,agentId:x.worker,scopeKind:"issue",issueId:x.childId,status:"scheduled_retry",contextSnapshot:{issueId:x.childId,retryReason:"issue_disposition_repair",retryOfRunId:x.runId}},
      {id:explicit,companyId:x.companyId,agentId:x.worker,scopeKind:"issue",issueId:x.childId,status:"queued",contextSnapshot:{issueId:x.childId}},
    ]);
    await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue});
    const rows=await db.select().from(heartbeatRuns);
    expect(rows.find(r=>r.id===automatic)?.status).toBe("cancelled");
    expect(rows.find(r=>r.id===explicit)?.status).toBe("queued");
  });
  // Privacy controls are retired (every issue is open within its company);
  // legacy "private" visibility must no longer suppress the parent handback.
  it("delivers a child outcome to the parent even with legacy private visibility set", async () => {
    const x=await seed(); await db.update(issues).set({visibility:"private"}).where(eq(issues.id,x.childId));
    expect(await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue})).toBe("handled");
    expect(x.enqueue).toHaveBeenCalledTimes(1); expect(await db.select().from(issueComments)).toHaveLength(1);
  });
  it("reconciles both parked child fixtures once without launching a child", async () => {
    const first=await seed(), second=await seed();
    for (const x of [first,second]) await db.insert(heartbeatRuns).values({companyId:x.companyId,agentId:x.worker,scopeKind:"issue",issueId:x.childId,status:"scheduled_retry",contextSnapshot:{issueId:x.childId,retryReason:"issue_disposition_repair",retryOfRunId:x.runId}});
    const enqueue=vi.fn(async (agentId,opts) => {
      const x=agentId===first.owner ? first : second;
      return x.enqueue(agentId,opts);
    });
    expect(await reconcileParkedChildHandbacks(db,enqueue)).toEqual({inspected:2,handled:2});
    expect(await reconcileParkedChildHandbacks(db,enqueue)).toEqual({inspected:0,handled:0});
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(await db.select().from(issueComments)).toHaveLength(2);
  });
  it.each(["transient_failure","max_turns_continuation","native_provider_overloaded","native_safe_replacement"])("retires old %s model successors while preserving admission waits and started work", async reason => {
    const x=await seed("failed"); const parked=randomUUID(), busy=randomUUID(), active=randomUUID(), explicit=randomUUID();
    await db.insert(heartbeatRuns).values([
      {id:parked,companyId:x.companyId,agentId:x.worker,status:"scheduled_retry",scheduledRetryReason:reason,retryOfRunId:x.runId,contextSnapshot:{issueId:x.childId}},
      {id:busy,companyId:x.companyId,agentId:x.worker,status:"scheduled_retry",scheduledRetryReason:"workspace_busy",retryOfRunId:x.runId,contextSnapshot:{issueId:x.childId}},
      {id:active,companyId:x.companyId,agentId:x.worker,status:"queued",startedAt:new Date(),scheduledRetryReason:reason,contextSnapshot:{issueId:x.childId,retryOfRunId:x.runId}},
      {id:explicit,companyId:x.companyId,agentId:x.worker,status:"scheduled_retry",scheduledRetryReason:"user_schedule",retryOfRunId:x.runId,contextSnapshot:{issueId:x.childId}},
    ]);
    expect(await reconcileParkedChildHandbacks(db,x.enqueue)).toEqual({inspected:1,handled:1});
    const rows=await db.select().from(heartbeatRuns);
    expect(rows.find(r=>r.id===parked)?.status).toBe("cancelled");
    expect(rows.find(r=>r.id===busy)?.status).toBe("scheduled_retry");
    expect(rows.find(r=>r.id===active)?.status).toBe("queued");
    expect(rows.find(r=>r.id===explicit)?.status).toBe("scheduled_retry");
  });
  // Ownership is permanent now, so the child can no longer be reassigned
  // away from the run's agent after creation; this keeps the identifier-leak
  // coverage that case exercised.
  it("keeps saved comments generic regardless of the child's human-readable identifier", async () => {
    const x=await seed("succeeded","legacy",{childIdentifier:"PRIVATE-123"});
    expect(await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue})).toBe("handled");
    expect(x.enqueue).toHaveBeenCalledTimes(1);
    const [comment]=await db.select().from(issueComments); expect(comment.body).not.toContain("PRIVATE-123"); expect(comment.body).not.toContain(x.childId);
  });
  it("delivers a child outcome even when legacy visibility flips to private mid-transaction", async () => {
    const x=await seed(); let transactions=0;
    const wrapped=new Proxy(db,{get(target,key){
      if(key!=="transaction") return Reflect.get(target,key);
      return async (...args: Parameters<typeof db.transaction>) => {
        const result=await db.transaction(...args);
        if(++transactions===1) await db.update(issues).set({visibility:"private"}).where(eq(issues.id,x.childId));
        return result;
      };
    }});
    expect(await handBackChildRun(wrapped,{runId:x.runId,enqueueWakeup:x.enqueue})).toBe("handled");
    expect(x.enqueue).toHaveBeenCalledTimes(1);
    const [comment]=await db.select().from(issueComments); expect(comment.body).not.toContain(x.childId);
  });
  it("preserves a coalesced parent followup on an old automatic row while handing source outcome back", async () => {
    const x=await seed(); const pending=randomUUID();
    await db.insert(heartbeatRuns).values({id:pending,companyId:x.companyId,agentId:x.worker,status:"scheduled_retry",scheduledRetryReason:"transient_failure",retryOfRunId:x.runId,contextSnapshot:{taskId:x.childId,resumeIntent:"continue",commentIds:["retained-comment"]}});
    await reconcileParkedChildHandbacks(db,x.enqueue);
    const [row]=await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id,pending));
    expect(row.status).toBe("scheduled_retry"); expect(row.contextSnapshot).toMatchObject({commentIds:["retained-comment"]});
    expect(x.enqueue).toHaveBeenCalledTimes(1);
  });
  it.each(["skipped", "failed"])("does not certify a %s wake as terminal-result dispatch and recovers once", async status => {
    const x=await seed();
    const reject=vi.fn(async (agentId,opts) => {
      await db.insert(agentWakeupRequests).values({companyId:x.companyId,agentId,source:opts.source,reason:opts.reason,idempotencyKey:opts.idempotencyKey,payload:opts.payload,status});
      return null;
    });
    await handBackChildRun(db,{runId:x.runId,enqueueWakeup:reject});
    let [run]=await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id,x.runId));
    expect(run.resultJson?.childRunHandback).toMatchObject({state:"pending",outcomeStatus:"succeeded"});
    expect(await deliverPendingChildHandbacks(db,x.enqueue)).toEqual({inspected:1,handled:1});
    expect(await deliverPendingChildHandbacks(db,x.enqueue)).toEqual({inspected:0,handled:0});
    [run]=await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id,x.runId));
    expect(run.resultJson?.childRunHandback).toMatchObject({state:"dispatched"});
    expect(x.enqueue).toHaveBeenCalledTimes(1); expect(await db.select().from(issueComments)).toHaveLength(1);
  });
  it("recovers pending parent notification after last parked row was retired and enqueue failed", async () => {
    const x=await seed();
    await db.insert(heartbeatRuns).values({companyId:x.companyId,agentId:x.worker,status:"scheduled_retry",scheduledRetryReason:"transient_failure",retryOfRunId:x.runId,contextSnapshot:{issueId:x.childId}});
    const fail=vi.fn(async()=>{throw new Error("queue unavailable");});
    await expect(reconcileParkedChildHandbacks(db,fail)).rejects.toThrow("queue unavailable");
    expect((await db.select().from(heartbeatRuns)).filter(r=>r.status==="scheduled_retry")).toHaveLength(0);
    expect(await deliverPendingChildHandbacks(db,x.enqueue)).toEqual({inspected:1,handled:1});
    expect(await deliverPendingChildHandbacks(db,x.enqueue)).toEqual({inspected:0,handled:0});
    expect(x.enqueue).toHaveBeenCalledTimes(1); expect(await db.select().from(issueComments)).toHaveLength(1);
    const [source]=await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id,x.runId));
    expect(source.resultJson?.childRunHandback).toMatchObject({state:"dispatched"});
  });
  it("settles pending marker from an existing durable receipt after enqueue acknowledgement failed", async () => {
    const x=await seed();
    await expect(handBackChildRun(db,{runId:x.runId,enqueueWakeup:async (id,opts)=>{await x.enqueue(id,opts);throw new Error("ack lost");}})).rejects.toThrow("ack lost");
    expect(await deliverPendingChildHandbacks(db,x.enqueue)).toEqual({inspected:1,handled:1});
    expect(x.enqueue).toHaveBeenCalledTimes(1);
    expect(await deliverPendingChildHandbacks(db,x.enqueue)).toEqual({inspected:0,handled:0});
  });
  it("records owner wait without inventing human fallback", async () => {
    const x=await seed("succeeded","legacy",{parentAssigneeAgentId:null});
    expect(await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue})).toBe("handled");
    expect(x.enqueue).not.toHaveBeenCalled();
    const [run]=await db.select().from(heartbeatRuns); expect(run.resultJson?.childRunHandback).toMatchObject({state:"waiting_for_parent_owner"});
  });
  it("rejects mismatching supplied issue and foreign legacy context", async () => {
    const x=await seed();
    expect(await handBackChildRun(db,{issueId:x.parentId,runId:x.runId,enqueueWakeup:x.enqueue})).toBe("not_child");
    await db.update(heartbeatRuns).set({scopeKind:"company",issueId:null,agentId:x.owner,contextSnapshot:{issueId:x.childId}}).where(eq(heartbeatRuns.id,x.runId));
    expect(await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue})).toBe("not_child"); expect(x.enqueue).not.toHaveBeenCalled();
  });
  it("reuses committed notification after enqueue failure", async () => {
    const x=await seed(); const fail=vi.fn(async()=>{throw new Error("queue unavailable");});
    await expect(handBackChildRun(db,{runId:x.runId,enqueueWakeup:fail})).rejects.toThrow("queue unavailable");
    await handBackChildRun(db,{runId:x.runId,enqueueWakeup:x.enqueue});
    expect(await db.select().from(issueComments)).toHaveLength(1); expect(x.enqueue).toHaveBeenCalledTimes(1);
  });
  it("migrates beyond a full page of root retries without starving a later child", async () => {
    const x = await seed("failed");
    const rootSourceId = randomUUID();
    await db.insert(heartbeatRuns).values({ id: rootSourceId, companyId: x.companyId,
      agentId: x.owner, scopeKind: "issue", issueId: x.parentId, status: "failed" });
    await db.insert(heartbeatRuns).values(Array.from({ length: 201 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      companyId: x.companyId, agentId: x.owner, scopeKind: "issue" as const, issueId: x.parentId,
      status: "scheduled_retry", scheduledRetryReason: "transient_failure", retryOfRunId: rootSourceId,
    })));
    const childRetryId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    await db.insert(heartbeatRuns).values({ id: childRetryId, companyId: x.companyId,
      agentId: x.worker, scopeKind: "issue", issueId: x.childId, status: "scheduled_retry",
      scheduledRetryReason: "transient_failure", retryOfRunId: x.runId });
    expect(await reconcileParkedChildHandbacks(db, x.enqueue)).toEqual({ inspected: 202, handled: 1 });
    expect(x.enqueue).toHaveBeenCalledTimes(1);
    const rows = await db.select().from(heartbeatRuns);
    expect(rows.find(row => row.id === childRetryId)?.status).toBe("cancelled");
    expect(rows.filter(row => row.status === "scheduled_retry")).toHaveLength(201);
  });
});

describe("shouldHandBackChildRunAtTerminal", () => {
  it("hands back successful direct runs and leaves native success to native status delivery", () => {
    expect(shouldHandBackChildRunAtTerminal({ status: "succeeded", runtimeMode: "legacy" })).toBe(true);
    expect(shouldHandBackChildRunAtTerminal({ status: "succeeded", runtimeMode: "native" })).toBe(false);
  });

  it.each([
    ["failed", null, true],
    ["failed", "setup_failed", true],
    ["timed_out", "timeout", true],
    ["cancelled", "cancelled", true],
    ["cancelled", null, true],
    ["cancelled", "issue_reassigned", false],
    ["cancelled", "issue_assignee_changed", false],
    ["cancelled", "operator_interrupted", false],
    ["cancelled", "agent_paused", false],
    ["cancelled", "issue_dependencies_blocked", false],
    ["cancelled", "child_parent_handoff", false],
    ["interrupted", "server_shutdown_interrupted", false],
    ["succeeded", null, false],
    ["running", null, false],
  ])("%s / %s -> %s", (status, errorCode, expected) => {
    expect(shouldHandBackChildRunAtTerminal({ status, errorCode })).toBe(expected);
  });




});
