import express from "express";
import request from "supertest";
import { issueRoutes } from "../routes/issues.js";
import { errorHandler } from "../middleware/index.js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { activityLog, agents, agentWakeupRequests, companies, createDb, heartbeatRuns, issueComments, issueInboxArchives, issueTreeHolds, issueThreadInteractions, issues } from "@soma-adp/db";
import { issueService } from "../services/issues.js";
import { createHeartbeatQueue } from "../services/heartbeat/queue.js";
import { createHeartbeatQueueTestDependencies } from "./helpers/heartbeat-queue.js";
import { issueTreeControlService, stopIssueTreeForOperator } from "../services/issue-tree-control.js";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | undefined;
let db: ReturnType<typeof createDb>;
const companyId = randomUUID(), agentId = randomUUID(), user = "archive-operator";
beforeAll(async () => {
  const externalUrl = process.env.SOMA_ADP_TEST_DATABASE_URL?.trim();
  if (!externalUrl) database = await startEmbeddedPostgresTestDatabase("archive-policy-");
  db = createDb(externalUrl ?? database!.connectionString);
  await db.insert(companies).values({ id: companyId, name: "Archive policy", issuePrefix: "AP" });
  await db.insert(agents).values({ id: agentId, companyId, name: "Worker" });
});
afterAll(async () => {
  await db?.$client.end({ timeout: 0 });
  await database?.cleanup();
});
async function task(status:string,parentId?:string){const id=randomUUID();await db.insert(issues).values({id,companyId,title:"Policy fixture",status,parentId});return id;}
async function row(id:string){return (await db.select().from(issues).where(eq(issues.id,id)))[0]!;}
async function receipt(id:string){return db.select().from(issueInboxArchives).where(eq(issueInboxArchives.issueId,id));}
it.each(["in_progress","blocked"])("rejects %s with no status or archive write",async status=>{const id=await task(status);await expect(issueService(db).archiveInbox(companyId,id,user)).rejects.toMatchObject({status:409,message:"Change this task’s status before archiving.",details:{code:"archive_status_change_required"}});expect((await row(id)).status).toBe(status);expect(await receipt(id)).toEqual([]);});
it.each([["inbox","inbox"],["up_next","up_next"],["ready_for_review","ready_for_review"],["complete","complete"],["cancelled","cancelled"]])("atomically archives %s as %s",async(status,expected)=>{const id=await task(status);await issueService(db).archiveInbox(companyId,id,user);expect((await row(id)).status).toBe(expected);expect(await receipt(id)).toHaveLength(1);});
it("rejects stale up_next with a live descendant and leaves both tasks unchanged",async()=>{const parent=await task("up_next"),child=await task("up_next",parent);await db.insert(heartbeatRuns).values({id:randomUUID(),companyId,agentId,status:"running",invocationSource:"assignment",issueId:child,contextSnapshot:{issueId:child}});await expect(issueService(db).archiveInbox(companyId,parent,user)).rejects.toMatchObject({status:409});expect((await row(parent)).status).toBe("up_next");expect((await row(child)).status).toBe("up_next");expect(await receipt(parent)).toEqual([]);});
it("checks current locked status after waiting behind another status transaction",async()=>{const id=await task("up_next");let pending!:Promise<unknown>;await db.transaction(async tx=>{await tx.update(issues).set({status:"in_progress"}).where(eq(issues.id,id));pending=issueService(db).archiveInbox(companyId,id,user);void pending.catch(()=>{});await new Promise(resolve=>setTimeout(resolve,20));});await expect(pending).rejects.toMatchObject({status:409});expect(await receipt(id)).toEqual([]);});
it("agent archive preserves review status",async()=>{const id=await task("ready_for_review");await issueService(db).archiveInbox(companyId,id,user,new Date(),{archivedByActorType:"agent",archivedByAgentId:agentId});expect((await row(id)).status).toBe("ready_for_review");expect(await receipt(id)).toHaveLength(1);});
it("holds and confirms worker stop before applying unfinished subtree statuses",async()=>{const root=await task("up_next"),child=await task("blocked",root),done=await task("complete",root),run=randomUUID();await db.insert(heartbeatRuns).values({id:run,companyId,agentId,status:"running",invocationSource:"assignment",issueId:child,contextSnapshot:{issueId:child}});let called=0;const stop=await stopIssueTreeForOperator(db,companyId,root,{actorType:"user",actorId:user,userId:user},async id=>{called++;expect(await issueTreeControlService(db).getActivePauseHoldGate(companyId,child)).not.toBeNull();expect((await row(root)).status).toBe("up_next");await db.update(heartbeatRuns).set({status:"cancelled",finishedAt:new Date()}).where(eq(heartbeatRuns.id,id));return {status:"cancelled"};});expect(called).toBe(1);expect((await row(root)).status).toBe("up_next");await issueTreeControlService(db).cancelIssueStatusesForHold(companyId,root,stop.holdId);expect((await row(root)).status).toBe("cancelled");expect((await row(child)).status).toBe("cancelled");expect((await row(done)).status).toBe("complete");});
it.each(["reject","nonterminal"])("keeps held tasks nonterminal on %s stop receipt",async kind=>{const root=await task("up_next"),child=await task("up_next",root);await db.insert(heartbeatRuns).values({id:randomUUID(),companyId,agentId,status:"running",invocationSource:"assignment",issueId:child,contextSnapshot:{issueId:child}});await expect(stopIssueTreeForOperator(db,companyId,root,{actorType:"user",actorId:user,userId:user},async()=>{if(kind==="reject")throw Error("stop failed");return {status:"running"};})).rejects.toMatchObject({status:409});expect((await row(root)).status).toBe("up_next");expect((await row(child)).status).toBe("up_next");expect(await receipt(root)).toEqual([]);expect(await db.select().from(issueTreeHolds).where(and(eq(issueTreeHolds.companyId,companyId),eq(issueTreeHolds.rootIssueId,root)))).toHaveLength(2);});

it("archive preflight refuses active work without creating any hold",async()=>{const root=await task("up_next"),child=await task("up_next",root);await db.insert(heartbeatRuns).values({id:randomUUID(),companyId,agentId,status:"running",invocationSource:"assignment",issueId:child,contextSnapshot:{issueId:child}});let stopped=false;await expect(stopIssueTreeForOperator(db,companyId,root,{actorType:"user",actorId:user,userId:user},async()=>{stopped=true;return {status:"cancelled"};},true)).rejects.toMatchObject({status:409,details:{code:"archive_status_change_required"}});expect(stopped).toBe(false);expect(await db.select().from(issueTreeHolds).where(eq(issueTreeHolds.rootIssueId,root))).toEqual([]);expect(await receipt(root)).toEqual([]);});

function app(){const result=express();result.use(express.json());result.use((req,_res,next)=>{req.actor={type:"board",source:"local_implicit",userId:user,isInstanceAdmin:true};next();});result.use("/api",issueRoutes(db,{} as never));result.use(errorHandler);return result;}
it("archive API completes a blocked task with no active run",async()=>{const id=await task("blocked");const response=await request(app()).post(`/api/issues/${id}/inbox-archive`).send({});expect(response.status,response.text).toBe(200);expect((await row(id)).status).toBe("complete");expect(await receipt(id)).toHaveLength(1);expect(await db.select().from(issueTreeHolds).where(eq(issueTreeHolds.rootIssueId,id))).toEqual([]);});
it("archive API completes unfinished descendants without changing completed history",async()=>{const id=await task("up_next"),child=await task("blocked",id),done=await task("complete",id);const response=await request(app()).post(`/api/issues/${id}/inbox-archive`).send({});expect(response.status,response.text).toBe(200);expect((await row(id)).status).toBe("complete");expect((await row(child)).status).toBe("complete");expect((await row(done)).status).toBe("complete");expect(await issueTreeControlService(db).getActivePauseHoldGate(companyId,child)).toBeNull();});
it("archives children and grandchildren for the current user and restores only that group", async () => {
  const parent = await task("complete");
  const child = await task("complete", parent);
  const grandchild = await task("up_next", child);
  const archivedChild = await task("cancelled", parent);
  const unrelated = await task("complete");
  const svc = issueService(db);
  const prior = await svc.archiveInbox(companyId, archivedChild, user);
  const otherUsersArchive = await svc.archiveInbox(companyId, child, "another-user");
  const [otherUsersGrandchild] = await receipt(grandchild);
  expect(otherUsersGrandchild.parentArchiveId).toBe(otherUsersArchive.id);

  const response = await request(app()).post(`/api/issues/${parent}/inbox-archive`).send({}).expect(200);
  const groupId = response.body.id;
  expect(await receipt(child)).toEqual(expect.arrayContaining([
    expect.objectContaining({ userId: user, parentArchiveId: groupId }),
    otherUsersArchive,
  ]));
  expect(await receipt(grandchild)).toEqual(expect.arrayContaining([
    expect.objectContaining({ userId: user, parentArchiveId: groupId }),
    otherUsersGrandchild,
  ]));
  expect(await receipt(archivedChild)).toEqual([prior]);
  expect(await receipt(unrelated)).toEqual([]);
  expect((await row(grandchild)).status).toBe("complete");
  const activeDescendants = () => svc.list(companyId, {
    descendantOf: parent, archiveState: "active", archiveUserId: user,
  });
  expect(await activeDescendants()).toEqual([]);

  await request(app()).delete(`/api/issues/${parent}/inbox-archive`).expect(200);
  expect(await receipt(parent)).toEqual([]);
  expect(await receipt(child)).toEqual([otherUsersArchive]);
  expect(await receipt(grandchild)).toEqual([otherUsersGrandchild]);
  expect(await receipt(archivedChild)).toEqual([prior]);
  expect((await activeDescendants()).map(({ id }) => id).sort()).toEqual([child, grandchild].sort());
});

it("archives a resurfaced child again and preserves a subsequent explicit child archive on restore", async () => {
  const parent = await task("complete");
  const child = await task("complete", parent);
  const svc = issueService(db);
  await svc.archiveInbox(companyId, child, user, new Date("2000-01-01T00:00:00Z"));
  await db.insert(issueComments).values({
    companyId, issueId: child, authorUserId: "another-user", authorType: "user",
    body: "Follow-up that returns the task to the inbox",
  });
  const rootArchive = await svc.archiveInbox(companyId, parent, user);
  expect(await receipt(child)).toEqual([expect.objectContaining({
    archivedAt: rootArchive.archivedAt,
    parentArchiveId: rootArchive.id,
  })]);
  const independent = await svc.archiveInbox(companyId, child, user);
  await svc.unarchiveInbox(companyId, parent, user);
  expect(await receipt(child)).toEqual([expect.objectContaining({
    id: independent.id,
    parentArchiveId: null,
  })]);
});

it("manual status cancellation uses subtree cancellation and releases only the stop fence",async()=>{const id=await task("in_progress"),child=await task("up_next",id);const response=await request(app()).patch(`/api/issues/${id}`).send({status:"cancelled"});expect(response.status,response.text).toBe(200);expect((await row(id)).status).toBe("cancelled");expect((await row(child)).status).toBe("cancelled");expect(await issueTreeControlService(db).getActivePauseHoldGate(companyId,child)).toBeNull();});

it("allows user archive of child Ready for Review without a root acceptance card",async()=>{const parent=await task("up_next"),child=await task("ready_for_review",parent);const response=await request(app()).post(`/api/issues/${child}/inbox-archive`).send({});expect(response.status,response.text).toBe(200);expect((await row(child)).status).toBe("ready_for_review");expect(await receipt(child)).toHaveLength(1);});
it("retry reuses its stopping pause fence instead of leaving an older fence behind",async()=>{const root=await task("up_next"),child=await task("up_next",root),run=randomUUID();await db.insert(heartbeatRuns).values({id:run,companyId,agentId,status:"running",invocationSource:"assignment",issueId:child,contextSnapshot:{issueId:child}});await expect(stopIssueTreeForOperator(db,companyId,root,{actorType:"user",actorId:user,userId:user},async()=>{throw Error("stop uncertain");})).rejects.toMatchObject({status:409});const before=await issueTreeControlService(db).getActivePauseHoldGate(companyId,child);const stopped=await stopIssueTreeForOperator(db,companyId,root,{actorType:"user",actorId:user,userId:user},async id=>{await db.update(heartbeatRuns).set({status:"cancelled",finishedAt:new Date()}).where(eq(heartbeatRuns.id,id));return {status:"cancelled"};});expect(stopped.pauseHoldId).toBe(before?.holdId);});

it.each(["issueId","nativeIssueId","taskId"])("stops workers linked only through %s, without legacy context",async association=>{const root=await task("up_next"),child=await task("up_next",root),run=randomUUID();await db.insert(heartbeatRuns).values({id:run,companyId,agentId,status:association === "taskId" ? "queued" : "running",invocationSource:"assignment",...(association === "taskId" ? {} : {[association]:child}),contextSnapshot:association === "taskId" ? {taskId:child} : {}});let calls=0;await stopIssueTreeForOperator(db,companyId,root,{actorType:"user",actorId:user,userId:user},async id=>{calls++;await db.update(heartbeatRuns).set({status:"cancelled",finishedAt:new Date()}).where(eq(heartbeatRuns.id,id));return {status:"cancelled"};});expect(calls).toBe(1);});

it("archive guard recognizes a running legacy taskId-only association",async()=>{const root=await task("up_next"),child=await task("up_next",root);await db.insert(heartbeatRuns).values({id:randomUUID(),companyId,agentId,status:"running",invocationSource:"assignment",contextSnapshot:{taskId:child}});await expect(issueService(db).archiveInbox(companyId,root,user)).rejects.toMatchObject({status:409});expect(await receipt(root)).toEqual([]);});

it("root Ready for Review archive cannot accept unfinished descendants even without a card",async()=>{const root=await task("ready_for_review"),child=await task("up_next",root);await issueService(db).archiveInbox(companyId,root,user);expect((await row(root)).status).toBe("ready_for_review");expect((await row(child)).status).toBe("up_next");expect(await receipt(root)).toHaveLength(1);});

it("child Ready for Review archive preserves unfinished grandchildren",async()=>{const parent=await task("up_next"),child=await task("ready_for_review",parent),grandchild=await task("up_next",child);await issueService(db).archiveInbox(companyId,child,user);expect((await row(child)).status).toBe("ready_for_review");expect((await row(grandchild)).status).toBe("up_next");expect(await receipt(child)).toHaveLength(1);});

it("archiving Ready for Review completes the root and expires its pending work card",async()=>{const id=await task("ready_for_review");await db.update(issues).set({responsibleUserId:user}).where(eq(issues.id,id));const card=randomUUID();await db.insert(issueThreadInteractions).values({id:card,companyId,issueId:id,kind:"request_confirmation",status:"pending",continuationPolicy:"none",idempotencyKey:`task-acceptance:${randomUUID()}`,createdByAgentId:agentId,addresseeUserId:user,payload:{version:1,prompt:"Review work",acceptLabel:"Accept work",rejectLabel:"Request changes"}});const response=await request(app()).post(`/api/issues/${id}/inbox-archive`).send({});expect(response.status,response.text).toBe(200);expect((await row(id)).status).toBe("complete");expect(await receipt(id)).toHaveLength(1);const [settled]=await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id,card));expect(settled?.status).toBe("expired");});

it("parks an operator-archived routine tree until restored, without accepting its work", async () => {
  const svc = issueService(db);
  const root = await task("up_next");
  const child = await task("up_next", root);
  await db.update(issues).set({ originKind: "routine_execution", responsibleUserId: user })
    .where(eq(issues.id, root));
  await db.update(issues).set({ assigneeAgentId: agentId }).where(eq(issues.id, child));
  const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
  const dependencies = createHeartbeatQueueTestDependencies(db);
  dependencies.getAgent.mockResolvedValue(agent!);
  dependencies.instanceSettings.getExperimental.mockResolvedValue(
    {} as Awaited<ReturnType<typeof dependencies.instanceSettings.getExperimental>>,
  );
  const queue = createHeartbeatQueue(db, dependencies);

  await svc.archiveInbox(companyId, root, "another-viewer");
  const [existing] = await db.insert(heartbeatRuns).values({
    companyId, agentId, status: "queued", invocationSource: "assignment",
    issueId: child, contextSnapshot: { issueId: child },
  }).returning();
  await request(app()).post(`/api/issues/${root}/inbox-archive`).send({}).expect(409);
  await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, existing!.id));

  const archived = await request(app()).post(`/api/issues/${root}/inbox-archive`).send({}).expect(200);
  expect((await row(root)).status).toBe("up_next");
  expect((await row(child)).status).toBe("up_next");
  await db.update(issues).set({ updatedAt: new Date(Date.parse(archived.body.archivedAt) + 5000) }).where(eq(issues.id, root));
  expect(await svc.getActiveInboxArchiveFields(await row(root), user)).toMatchObject({ archivedByActorType: "user" });
  await db.insert(activityLog).values({
    companyId, entityId: root, entityType: "issue", action: "issue.updated",
    actorType: "system", actorId: "archive-test", details: { status: "ready_for_review" },
    createdAt: new Date(Date.parse(archived.body.archivedAt) + 5000),
  });
  expect(await svc.list(companyId, { archiveUserId: user, archiveState: "archived" }))
    .toEqual(expect.arrayContaining([expect.objectContaining({ id: root }), expect.objectContaining({ id: child })]));
  expect((await svc.list(companyId, { archiveUserId: user, archiveState: "active" })).map(task => task.id))
    .not.toContain(root);

  // An old build could persist this wake after archiving. Drain it without running it.
  const [queued] = await db.insert(heartbeatRuns).values({
    companyId, agentId, status: "queued", invocationSource: "assignment",
    issueId: child, contextSnapshot: { issueId: child },
  }).returning();
  expect(await queue.claimQueuedRun(queued!)).toBeNull();
  expect(dependencies.setRunStatus).toHaveBeenCalledWith(queued!.id, "cancelled",
    expect.objectContaining({ errorCode: "issue_routine_task_archived" }));
  const idempotencyKey = `archive-policy:${root}`;
  expect(await queue.enqueueWakeup(agentId, {
    source: "assignment", reason: "issue_assigned", idempotencyKey,
    payload: { issueId: child }, contextSnapshot: { issueId: child },
  })).toBeNull();
  const [skipped] = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.idempotencyKey, idempotencyKey));
  expect(skipped).toMatchObject({ status: "skipped", reason: "issue_routine_task_archived" });
  await expect(svc.unarchiveInbox(companyId, root, user, "agent")).rejects.toMatchObject({ status: 409 });
  await expect(svc.archiveInbox(companyId, root, user, new Date(), {
    archivedByActorType: "agent", archivedByAgentId: agentId,
  })).rejects.toMatchObject({ status: 409 });

  await request(app()).delete(`/api/issues/${root}/inbox-archive`).expect(200);
  expect((await receipt(root)).map(receipt => receipt.userId)).toEqual(["another-viewer"]);
  expect((await receipt(child)).map(receipt => receipt.userId)).toEqual(["another-viewer"]);
  const [resumed] = await db.insert(heartbeatRuns).values({
    companyId, agentId, status: "queued", invocationSource: "assignment",
    issueId: child, contextSnapshot: { issueId: child },
  }).returning();
  expect(await queue.claimQueuedRun(resumed!)).toMatchObject({ status: "running" });
});
