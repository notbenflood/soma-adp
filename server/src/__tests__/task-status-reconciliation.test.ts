import { readFile } from "node:fs/promises";
import {caseHandoffDeliveryService} from "../services/case-handoff-delivery.js";
import {instanceSettingsService} from "../services/instance-settings.js";
import {hasNormalizedReviewRecoveryLineage} from "../services/recovery/review-path-recovery-escalation.js";
import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,it} from "vitest";
import {eq, sql} from "drizzle-orm";
import {authUsers,companyMemberships,companies,agents,issues,heartbeatRuns,issueThreadInteractions,issueRecoveryActions,issueRelations,approvals,issueApprovals,activityLog,caseHandoffs,cases,createDb} from "@soma-adp/db";
import {reconcileTaskStatus,reconciledTaskStatus,isTaskGoalComplete,assertNoUnfinishedDescendants,assertTaskCompletionAllowed,TASK_RESULT_READY_ACTION} from "../services/task-status-reconciliation.js";
import {issueThreadInteractionService} from "../services/issue-thread-interactions.js";
import {issueService} from "../services/issues.js";
import {startEmbeddedPostgresTestDatabase} from "./helpers/embedded-postgres.js";
let database:Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>,db:ReturnType<typeof createDb>;
const companyId=randomUUID(),agentId=randomUUID();
beforeAll(async()=>{database=await startEmbeddedPostgresTestDatabase("task-status-");db=createDb(database.connectionString);await db.insert(companies).values({id:companyId,name:"Fixture",issuePrefix:"REC"});await db.insert(agents).values({id:agentId,companyId,name:"Worker",role:"worker",adapterType:"claude_local"});await db.insert(authUsers).values({id:"fixture-user",name:"Fixture",email:"fixture@example.invalid",createdAt:new Date(),updatedAt:new Date()});await db.insert(companyMemberships).values({companyId,principalId:"fixture-user",principalType:"user",membershipRole:"operator",status:"active"});},90000);
afterAll(async()=>{await db?.$client.end({timeout:0});await database?.cleanup();});
async function task(status="up_next",parentId:string|null=null){const id=randomUUID();await db.insert(issues).values({id,companyId,title:"Fixture",status,parentId,responsibleUserId:"fixture-user"});return id;}
async function reviewTask(status = "ready_for_review") {
 const id = await task(status);
 await db.update(issues).set({ assigneeAgentId: agentId }).where(eq(issues.id, id));
 return id;
}
async function status(id:string){return (await db.select().from(issues).where(eq(issues.id,id)))[0]!.status;}
it("preserves a started task when its descendant run succeeds",async()=>{
 const root=await task("in_progress"),middle=await task("complete",root),child=await task("up_next",middle);
 const runId=randomUUID();await db.insert(heartbeatRuns).values({id:runId,companyId,agentId,issueId:child,status:"running"});
 await reconcileTaskStatus(db,companyId,child);expect(await status(root)).toBe("in_progress");
 await db.update(heartbeatRuns).set({status:"succeeded"}).where(eq(heartbeatRuns.id,runId));
 await reconcileTaskStatus(db,companyId,child);expect(await status(root)).toBe("in_progress");expect(await status(middle)).toBe("complete");
});

it.each(["in_progress", "blocked", "ready_for_review"])(
  "keeps legacy %s work out of Up Next after a successful run without startedAt",
  async (originalStatus) => {
    const id = await reviewTask(originalStatus);
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({
      id: runId, companyId, agentId, contextSnapshot: { taskId: id }, status: "running",
    });
    await db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, runId));
    expect((await row(id)).startedAt).toBeNull();

    await reconcileTaskStatus(db, companyId, id);
    expect(await status(id)).toBe(originalStatus === "ready_for_review" ? originalStatus : "in_progress");
  },
);

it("uses the previous-status audit record after a block even without run history", async () => {
  const id = await reviewTask("blocked");
  await db.insert(activityLog).values({
    companyId, actorType: "system", actorId: "task_status_reconciliation",
    entityType: "issue", entityId: id, action: "issue.updated",
    details: { status: "blocked", previousStatus: "in_progress" },
  });
  await reconcileTaskStatus(db, companyId, id);
  expect(await status(id)).toBe("in_progress");
});

it("keeps a started task blocked until its prerequisite completes", async () => {
  const id = await reviewTask("blocked");
  const blocker = await task();
  await db.update(issues).set({ startedAt: new Date() }).where(eq(issues.id, id));
  await db.insert(issueRelations).values({ companyId, issueId: blocker, relatedIssueId: id, type: "blocks" });
  await reconcileTaskStatus(db, companyId, id);
  expect(await status(id)).toBe("blocked");
  await db.update(issues).set({ status: "complete" }).where(eq(issues.id, blocker));
  await reconcileTaskStatus(db, companyId, id);
  expect(await status(id)).toBe("in_progress");
});

it("keeps a legacy blocked parent waiting for a running linked child result", async () => {
  const parent = await reviewTask("blocked");
  const child = await task("in_progress", parent);
  const runId = randomUUID();
  const unblockDescriptor = { owner: { agentId }, action: "Submit the verified child result for review." };
  await db.update(issues).set({ unblockDescriptor }).where(eq(issues.id, parent));
  await db.insert(activityLog).values({
    companyId, actorType: "system", actorId: "task_status_reconciliation",
    entityType: "issue", entityId: parent, action: "issue.updated",
    details: { status: "blocked", previousStatus: "in_progress" },
  });
  await db.insert(issueRelations).values({ companyId, issueId: child, relatedIssueId: parent, type: "blocks" });
  await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, issueId: child, status: "running" });
  const original = await row(parent);
  expect(original.startedAt).toBeNull();

  await reconcileTaskStatus(db, companyId, child);
  expect(await row(parent)).toMatchObject({
    status: "blocked", statusVersion: original.statusVersion, startedAt: null, unblockDescriptor,
  });

  await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, runId));
  await reconcileTaskStatus(db, companyId, child);
  expect(await status(parent)).toBe("blocked");

  const [review] = await db.update(issues).set({ status: "ready_for_review" }).where(eq(issues.id, child)).returning();
  await reconcileTaskStatus(db, companyId, child);
  const svc = issueService(db);
  expect(await svc.getDependencyReadiness(parent)).toMatchObject({ unresolvedBlockerIssueIds: [child] });
  expect(await status(parent)).toBe("blocked");

  await db.insert(activityLog).values({
    companyId, actorType: "agent", actorId: agentId, runId, entityType: "issue", entityId: child,
    action: TASK_RESULT_READY_ACTION, details: { statusVersion: review.statusVersion },
  });
  expect(await svc.getDependencyReadiness(parent)).toMatchObject({ isDependencyReady: true });
  await reconcileTaskStatus(db, companyId, child);
  expect(await status(parent)).toBe("in_progress");
  expect(await status(child)).toBe("ready_for_review");
});

it("keeps the parent's current result checkpoint across run settlement and unrelated child work", async () => {
  const parent = await reviewTask();
  const child = await task("in_progress", parent);
  const runId = randomUUID();
  await db.insert(heartbeatRuns).values([
    { id: runId, companyId, agentId, issueId: parent, status: "running" },
    { companyId, agentId, issueId: child, status: "running" },
  ]);
  const { statusVersion } = await row(parent);
  await db.insert(activityLog).values({
    companyId, actorType: "agent", actorId: agentId, runId, entityType: "issue", entityId: parent,
    action: TASK_RESULT_READY_ACTION, details: { statusVersion },
  });

  await reconcileTaskStatus(db, companyId, parent);
  expect(await row(parent)).toMatchObject({ status: "ready_for_review", statusVersion });
  await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, runId));
  await reconcileTaskStatus(db, companyId, parent);
  expect(await row(parent)).toMatchObject({ status: "ready_for_review", statusVersion });
});

it("leaves a pre-execution cancellation and a different company's history eligible for Up Next", async () => {
  const otherCompanyId = randomUUID();
  await db.insert(companies).values({ id: otherCompanyId, name: "Other", issuePrefix: "OTHER" });
  const id = await reviewTask("blocked");
  await db.insert(heartbeatRuns).values({ companyId, agentId, contextSnapshot: { issueId: id }, status: "cancelled" });
  await db.insert(activityLog).values({
    companyId: otherCompanyId, actorType: "system", actorId: "history",
    entityType: "issue", entityId: id, action: "issue.updated",
    details: { status: "in_progress" },
  });
  await reconcileTaskStatus(db, companyId, id);
  expect(await status(id)).toBe("up_next");
});

it("releases a legacy checkout without moving the task to Up Next", async () => {
  const id = await reviewTask("in_progress");
  const runId = randomUUID();
  await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, issueId: id, status: "succeeded" });
  await db.update(issues).set({ checkoutRunId: runId, executionRunId: runId }).where(eq(issues.id, id));
  await expect(issueService(db).release(id, agentId, runId)).resolves.toMatchObject({
    status: "in_progress", assigneeAgentId: agentId, checkoutRunId: null, executionRunId: null,
  });
});

it("active child work keeps the parent working while a question is pending",async()=>{
 const root=await task(),child=await task("up_next",root),runId=randomUUID(),card=randomUUID();
 await db.insert(heartbeatRuns).values({id:runId,companyId,agentId,issueId:child,status:"running"});
 await db.insert(issueThreadInteractions).values({id:card,companyId,issueId:child,kind:"ask_user_questions",payload:{version:1,questions:[]},addresseeUserId:"fixture-user"});
 await reconcileTaskStatus(db,companyId,root);expect(await status(root)).toBe("in_progress");expect((await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id,runId)))[0]!.status).toBe("running");
 await db.update(issueThreadInteractions).set({addresseeUserId:null,addresseeAgentId:agentId}).where(eq(issueThreadInteractions.id,card));
 await reconcileTaskStatus(db,companyId,root);expect(await status(root)).toBe("in_progress");
});
it("preserves user Inbox and explicit terminal status",()=>{
 for(const status of ["inbox","complete","cancelled"])expect(reconciledTaskStatus({status,active:true,humanInput:true,agentReview:false})).toBe(status);
 expect(reconciledTaskStatus({status:"ready_for_review",active:false,humanInput:false,agentReview:false})).toBe("up_next");
 expect(reconciledTaskStatus({status:"up_next",active:false,humanInput:false,agentReview:false,ready:true})).toBe("ready_for_review");
});
it("parent relay repeats once per blocked cycle, never duplicates same cycle",async()=>{
 const root=await task(),child=await task("blocked",root),svc=issueService(db);
 const cycle=new Date();await db.update(issues).set({blockedTransitionAt:cycle,updatedAt:cycle}).where(eq(issues.id,child));
 const row=await svc.getById(child);expect(await svc.addStopRelayCommentIfNeeded(row!)).not.toBeNull();expect(await svc.addStopRelayCommentIfNeeded(row!)).toBeNull();
 const next=new Date(cycle.getTime()+1000);await db.update(issues).set({blockedTransitionAt:next,updatedAt:next}).where(eq(issues.id,child));
 expect(await svc.addStopRelayCommentIfNeeded((await svc.getById(child))!)).not.toBeNull();
});

async function row(id:string){return (await db.select().from(issues).where(eq(issues.id,id)))[0]!;}
it("keeps completion unavailable while a goal is active or a goal change is pending", () => {
 expect(isTaskGoalComplete(null)).toBe(true);
 expect(isTaskGoalComplete({ goal: null, pendingAction: "starting" })).toBe(false);
 expect(isTaskGoalComplete({ goal: { status: "active" }, pendingAction: null })).toBe(false);
 expect(isTaskGoalComplete({ goal: { status: "complete" }, pendingAction: "replacing" })).toBe(false);
 expect(isTaskGoalComplete({ goal: { status: "complete" }, pendingAction: null })).toBe(true);
});
it("retires legacy completion cards while preserving review and unrelated confirmations", async () => {
  const id = await reviewTask();
  const planIssueId = await task();
  const planCardId = randomUUID();
  await db.insert(issueThreadInteractions).values([
    { id: planCardId, companyId, issueId: planIssueId, kind: "request_confirmation",
      addresseeUserId: "fixture-user", payload: { version: 1, prompt: "Review the current plan" } },
    { companyId, issueId: id, kind: "request_confirmation", idempotencyKey: "task-acceptance:legacy",
      addresseeUserId: "fixture-user", payload: { version: 1, prompt: "Review completed work" } },
    { companyId, issueId: id, kind: "request_confirmation", status: "accepted",
      addresseeUserId: "fixture-user", payload: { version: 1, prompt: "Approve the plan" } },
  ]);
  const migration = await readFile(new URL(
    "../../../packages/db/src/migrations/0378_retire_work_acceptance.sql", import.meta.url,
  ), "utf8");
  await db.execute(sql.raw(migration));
  await db.execute(sql.raw(migration));
  const [plan] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, planCardId));
  expect(plan.status).toBe("pending");
  await reconcileTaskStatus(db, companyId, id);
  expect(await status(id)).toBe("ready_for_review");
  const reviewAttention = await issueService(db).listReviewAttention(companyId, [await row(id)]);
  expect(reviewAttention.get(id)?.state).toBe("none");
  expect(await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.issueId, id)))
    .toEqual(expect.arrayContaining([
      expect.objectContaining({ idempotencyKey: "task-acceptance:legacy", status: "cancelled", resolvedAt: expect.any(Date) }),
      expect.objectContaining({ idempotencyKey: null, status: "accepted" }),
    ]));
  expect(await issueThreadInteractionService(db).listForIssue(id)).toEqual([
    expect.objectContaining({ status: "accepted" }),
  ]);
  await issueService(db).update(id, { status: "up_next" });
  await reconcileTaskStatus(db, companyId, id);
  expect(await status(id)).toBe("up_next");
});

it("refuses to complete tasks with unfinished children", async () => {
  const id = await reviewTask();
  await task("up_next", id);
  await expect(assertNoUnfinishedDescendants(db, companyId, id)).rejects.toThrow(/child work/);
});

it.each(["running", "queued"])("refuses manual completion with a %s descendant run", async runStatus => {
  const id = await reviewTask();
  const child = await task("complete", id);
  await db.insert(heartbeatRuns).values({ companyId, agentId, issueId: child, status: runStatus });
  await expect(assertTaskCompletionAllowed(db, companyId, id)).rejects.toThrow();
  expect(await status(id)).toBe("ready_for_review");
});

it("prevents agent Inbox creation and checkout while defaulting new agent work to Up Next",async()=>{
 const svc=issueService(db);
 await expect(svc.create(companyId,{title:"Agent Inbox",createdByAgentId:agentId,status:"inbox"})).rejects.toThrow("Agents cannot create Inbox ideas");
 const created=await svc.create(companyId,{title:"Agent assigned work",createdByAgentId:agentId});expect(created.status).toBe("up_next");
 const id=await task("inbox");
 await expect(svc.checkout(id,agentId,["inbox"],null)).rejects.toThrow("Promote Inbox work");
 expect(await status(id)).toBe("inbox");
});

it("retains a validated human unblock action and relays it to the parent",async()=>{
 const root=await task(),child=await task("blocked",root);
 await db.update(issues).set({unblockDescriptor:{owner:"board",action:"Supply the missing source file"}}).where(eq(issues.id,child));
 await reconcileTaskStatus(db,companyId,child);
 expect(await status(child)).toBe("blocked");expect(await status(root)).toBe("blocked");
 await db.update(issues).set({unblockDescriptor:{owner:{agentId},action:"Repair the fixture"}}).where(eq(issues.id,child));
 await reconcileTaskStatus(db,companyId,child);
 expect(await status(child)).toBe("up_next");expect(await status(root)).toBe("up_next");
});

it("allows explicit completion of inactive work while preserving archive and live-run gates",async()=>{
 const id=await task("in_progress"),svc=issueService(db);
 await expect(svc.assertInboxArchivable(companyId,id,db)).rejects.toThrow(/status before archiving/);
 await expect(assertTaskCompletionAllowed(db,companyId,id)).resolves.toBeUndefined();
 await db.insert(heartbeatRuns).values({companyId,agentId,issueId:id,status:"running"});
 await expect(assertTaskCompletionAllowed(db,companyId,id)).rejects.toThrow();
 expect(await status(id)).toBe("in_progress");
});

it("keeps a delivered conversation waiting for the next user turn", async()=>{
 const id=await task("ready_for_review");
 await db.update(issues).set({conversationAgentId:agentId,assigneeAgentId:agentId,conversationUserId:"fixture-user",conversationState:"waiting"}).where(eq(issues.id,id));
 await reconcileTaskStatus(db,companyId,id);expect(await status(id)).toBe("ready_for_review");
 await db.update(issues).set({conversationState:"active"}).where(eq(issues.id,id));
 // Conversation lifecycle owns its status; work-task reconciliation must not reset it.
 await reconcileTaskStatus(db,companyId,id);expect(await status(id)).toBe("ready_for_review");
});
it("keeps human-owned recovery blocked and returns resolved recovery to Up Next",async()=>{
 const root=await task(),child=await task("blocked",root),recoveryId=randomUUID();
 await db.insert(issueRecoveryActions).values({id:recoveryId,companyId,sourceIssueId:child,kind:"workspace_validation",cause:"workspace_validation_failed",fingerprint:recoveryId,ownerType:"board",nextAction:"Choose the correct branch"});
 await reconcileTaskStatus(db,companyId,child);expect(await status(child)).toBe("blocked");expect(await status(root)).toBe("blocked");
 await db.update(issueRecoveryActions).set({status:"resolved"}).where(eq(issueRecoveryActions.id,recoveryId));
 await reconcileTaskStatus(db,companyId,child);expect(await status(child)).toBe("up_next");expect(await status(root)).toBe("up_next");
});

it("does not let idle external chat override human attention, actual execution or explicit review",()=>{
 const idle={status:"in_progress",humanInput:false,active:false,agentReview:false,externalWait:true};
 expect(reconciledTaskStatus(idle)).toBe("in_progress");
 expect(reconciledTaskStatus({...idle,humanInput:true})).toBe("blocked");
 expect(reconciledTaskStatus({...idle,status:"ready_for_review",active:true})).toBe("in_progress");
 expect(reconciledTaskStatus({...idle,ready:true})).toBe("ready_for_review");
 expect(reconciledTaskStatus({...idle,status:"ready_for_review",agentReview:true})).toBe("up_next");
});

it.each(["complete", "cancelled"])("clears timer and claim fields when a monitored task becomes %s",async(nextStatus)=>{
 const id=await task("ready_for_review"),nextCheck=new Date(Date.now()+60000);
 await db.update(issues).set({monitorNextCheckAt:nextCheck,monitorWakeRequestedAt:new Date(),monitorAttemptCount:2,monitorNotes:"Retained history"}).where(eq(issues.id,id));
 await issueService(db).update(id,{status:nextStatus,monitorNextCheckAt:nextCheck});
 const [row]=await db.select().from(issues).where(eq(issues.id,id));
 expect(row).toMatchObject({status:nextStatus,monitorNextCheckAt:null,monitorWakeRequestedAt:null,monitorAttemptCount:2,monitorNotes:"Retained history"});
});
it("retains a usable scheduled review and preserves the schedule on ordinary edits",async()=>{
 const id=await task("ready_for_review"),nextCheck=new Date(Date.now()+60000);
 await db.update(issues).set({assigneeAgentId:agentId,monitorNextCheckAt:nextCheck}).where(eq(issues.id,id));
 await issueService(db).update(id,{title:"Still waiting for the check"});
 await reconcileTaskStatus(db,companyId,id);expect(await status(id)).toBe("ready_for_review");
 const [row]=await db.select().from(issues).where(eq(issues.id,id));expect(row.monitorNextCheckAt).toEqual(nextCheck);
});

async function reviewRepairFixture(){
 const id=await task("in_progress"),runId=randomUUID(),startedAt=new Date(Date.now()-1000);
 await db.update(issues).set({assigneeAgentId:agentId}).where(eq(issues.id,id));
 await db.insert(heartbeatRuns).values({id:runId,companyId,agentId,issueId:id,status:"succeeded",startedAt,finishedAt:new Date(),contextSnapshot:{issueId:id,reviewPathLost:true,reviewPathConsumedRef:"consumed-confirmation"}});
 const [row]=await db.select().from(issues).where(eq(issues.id,id));
 const [run]=await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id,runId));
 return {id,row,run};
}
it("projects only validated review classification and retains real monitor, interaction and approval paths",async()=>{
 const f=await reviewRepairFixture(),svc=issueService(db),options={recoveryReviewIssueIds:new Set([f.id])};
 expect(await hasNormalizedReviewRecoveryLineage(db,f.run,f.row)).toBe(true);
 expect((await svc.listReviewAttention(companyId,[f.row])).get(f.id)?.state).toBe("none");
 expect((await svc.listReviewAttention(companyId,[f.row],db,options)).get(f.id)?.state).toBe("stalled");
 await db.update(issues).set({monitorNextCheckAt:new Date(Date.now()+60000)}).where(eq(issues.id,f.id));
 expect((await svc.listReviewAttention(companyId,[f.row],db,options)).get(f.id)).toMatchObject({state:"covered",paths:expect.arrayContaining([expect.objectContaining({kind:"monitor"})])});
 await db.update(issues).set({monitorNextCheckAt:null}).where(eq(issues.id,f.id));
 const card=randomUUID();await db.insert(issueThreadInteractions).values({id:card,companyId,issueId:f.id,kind:"ask_user_questions",payload:{version:1,questions:[]},addresseeUserId:"fixture-user"});
 expect((await svc.listReviewAttention(companyId,[f.row],db,options)).get(f.id)).toMatchObject({state:"covered",paths:expect.arrayContaining([expect.objectContaining({kind:"interaction"})])});
 await db.update(issueThreadInteractions).set({status:"answered"}).where(eq(issueThreadInteractions.id,card));
 const approvalId=randomUUID();await db.insert(approvals).values({id:approvalId,companyId,type:"hire_agent",payload:{}});await db.insert(issueApprovals).values({companyId,issueId:f.id,approvalId});
 expect((await svc.listReviewAttention(companyId,[f.row],db,options)).get(f.id)).toMatchObject({state:"covered",paths:expect.arrayContaining([expect.objectContaining({kind:"approval"})])});
 expect((await db.select().from(issues).where(eq(issues.id,f.id)))[0].status).toBe("in_progress");
});
it("does not recover stale lineage over newer work, explicit disposition or human ownership",async()=>{
 const f=await reviewRepairFixture();
 for(const nextStatus of ["up_next","blocked","complete","cancelled"])expect(await hasNormalizedReviewRecoveryLineage(db,f.run,{...f.row,status:nextStatus})).toBe(false);
 expect(await hasNormalizedReviewRecoveryLineage(db,f.run,{...f.row,assigneeUserId:"fixture-user"})).toBe(false);
 await db.insert(activityLog).values({companyId,actorType:"user",actorId:"fixture-user",action:"issue.updated",entityType:"issue",entityId:f.id,details:{status:"in_progress"}});
 expect(await hasNormalizedReviewRecoveryLineage(db,f.run,f.row)).toBe(false);
 const newer=await reviewRepairFixture();
 await db.insert(heartbeatRuns).values({id:randomUUID(),companyId,agentId,issueId:newer.id,status:"succeeded",createdAt:new Date(Date.now()+1000)});
 expect(await hasNormalizedReviewRecoveryLineage(db,newer.run,newer.row)).toBe(false);
});

it.each(["running","queued","scheduled_retry"])("rejects a stale terminal caller when the same source run is now %s",async(nextStatus)=>{
 const f=await reviewRepairFixture();
 await db.update(heartbeatRuns).set({status:nextStatus}).where(eq(heartbeatRuns.id,f.run.id));
 expect(await hasNormalizedReviewRecoveryLineage(db,f.run,f.row)).toBe(false);
});


it.each(["awaiting_release", "pending_dispatch"] as const)("preserves an accepted %s case handoff's task version while ordinary status repair runs",async(state)=>{
 const id=await task(state==="awaiting_release" ? "in_progress" : "up_next"),caseId=randomUUID(),handoffId=randomUUID();
 await db.update(issues).set({assigneeAgentId:agentId}).where(eq(issues.id,id));
 const [before]=await db.select().from(issues).where(eq(issues.id,id));
 await db.insert(cases).values({id:caseId,companyId,workIssueId:id,caseNumber:state==="awaiting_release"?1001:1002,
  identifier:`HANDOFF-${caseId}`,caseType:"work",title:"Accepted handoff",handoffVersion:1});
 await db.insert(caseHandoffs).values({id:handoffId,companyId,caseId,issueId:id,version:1,
  fromAgentId:agentId,toAgentId:agentId,destinationKind:"agent",phase:"implementation",instructions:"Continue this exact task",
  actorType:"system",actorId:"handoff-regression",responsibleUserId:"fixture-user",
  expectedIssueStatusVersion:before.statusVersion,appliedIssueStatusVersion:state==="pending_dispatch"?before.statusVersion:null,
  wakeupRequestId:randomUUID(),idempotencyKey:randomUUID(),inputFingerprint:randomUUID(),state});
 if(state==="pending_dispatch")await db.insert(heartbeatRuns).values({companyId,agentId,issueId:id,status:"running"});
 await reconcileTaskStatus(db,companyId,id);
 const [preserved]=await db.select().from(issues).where(eq(issues.id,id));
 expect(preserved).toMatchObject({status:before.status,statusVersion:before.statusVersion,assigneeAgentId:agentId});
 expect((await db.select().from(caseHandoffs).where(eq(caseHandoffs.id,handoffId)))[0].state).toBe(state);
 // An explicit block is authoritative immediately. The normal delivery worker
 // observes its new generation and cancels the stale intent before dispatch.
 await issueService(db).update(id,{status:"blocked",unblockDescriptor:{owner:"board",action:"Inspect the task"}});
 const settings=instanceSettingsService(db),previous=await settings.getExperimental();
 let dispatches=0;
 try {
  await settings.updateExperimental({enableCases:true});
  await caseHandoffDeliveryService(db,{heartbeat:{wakeup:async()=>{dispatches+=1;return null;}}}).sweepPending();
  expect(dispatches).toBe(0);
  expect((await db.select().from(caseHandoffs).where(eq(caseHandoffs.id,handoffId)))[0].state).toBe("cancelled");
  await reconcileTaskStatus(db,companyId,id);expect(await status(id)).toBe(state === "pending_dispatch" ? "in_progress" : "blocked");
 } finally {await settings.updateExperimental({enableCases:previous.enableCases});}
});
