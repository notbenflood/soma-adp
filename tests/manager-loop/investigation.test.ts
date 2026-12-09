import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { agents, agentTaskSessions } from "../../packages/db/src/index.js";
import { startFixture, type Fixture } from "./fixture.js";
import {
  approvePlan, checkpointTurn, issueAssignment, managedTree, ok, startAssignment, submit, writeEvidence,
} from "./managed-fixture.js";
import { issueService } from "../../server/src/services/issues.js";

let fixture: Fixture;
beforeAll(async () => { fixture = await startFixture(); });
afterAll(async () => { await fixture?.close(); });

it("routes a material flag independently and fails the source without releasing its dependent", async () => {
  const { companyId, ceo, manager, engineer, optimizer, optimizationEngineer, child, root, assignmentRevisionId } = await managedTree(fixture);
  const reviewPath = `/issues/${child.id}/manager-review`;
  let sourceEvidence: Awaited<ReturnType<typeof writeEvidence>> | undefined;
  fixture.scripts.set(engineer.id, async turn => {
    const actor = fixture.actorFor(turn);
    sourceEvidence = await writeEvidence(fixture, child.id, actor, "first");
    ok(await submit(fixture, child.id, actor, assignmentRevisionId, sourceEvidence.evidenceRevisionIds));
  });
  await startAssignment(fixture, child);
  const review = ok(await fixture.request("GET", reviewPath));
  expect(review).toMatchObject({ status: "in_review", submission: { activityId: expect.any(String) } });
  const managerTurn = checkpointTurn(fixture, manager.id, "review", child.id, review.submission.activityId);
  const managerActor = fixture.actorFor(managerTurn);
  const source = { expectedStatusVersion: review.statusVersion, submissionActivityId: review.submission.activityId };
  const beforeWakeIds = (await fixture.wakes(companyId, manager.id)).map(wake => wake.id);

  const flagRequest = {
    requestId: randomUUID(), ...source, expected: "The output includes a fixture ID column.",
    observed: "The output omits the fixture ID column.", reason: "Investigate why the required check was missed.",
    evidenceRevisionIds: sourceEvidence?.evidenceRevisionIds,
  };
  const flagPath = `/issues/${child.id}/investigation-flags`;
  const duplicateTitle = await fixture.agent(companyId, "Duplicate title", "manager", ceo.id, "Autonomous Optimization Architect");
  const waiting = await fixture.request("POST", flagPath, { actor: managerActor, body: flagRequest });
  expect(waiting.status, JSON.stringify(waiting.body)).toBe(409);
  expect(waiting.body).toMatchObject({ code: "investigation_manager_unavailable", flagActivityId: expect.any(String), investigationIssueId: null });

  ok(await fixture.request("PATCH", `/companies/${companyId}`, { body: { investigationManagerAgentId: optimizer.id } }));
  await fixture.db.update(agents).set({ title: "Optimization Lead" }).where(eq(agents.id, optimizer.id));
  const flag = ok(await fixture.request("POST", flagPath, { actor: managerActor, body: flagRequest }));
  expect(flag).toMatchObject({ status: "routed", flagActivityId: waiting.body.flagActivityId, investigationIssueId: expect.any(String) });
  expect((await fixture.issue(child.id)).status).toBe("in_review");
  const failure = { action: "fail", requestId: randomUUID(), ...source, reason: "The original export task failed its required check." };
  const failed = ok(await fixture.request("POST", reviewPath, { actor: managerActor, body: failure }));
  expect(failed).toMatchObject({ status: "failed", submissionActivityId: source.submissionActivityId });
  expect(ok(await fixture.request("POST", reviewPath, { actor: managerActor, body: failure }))).toEqual(failed);

  const dependent = ok(await fixture.request("POST", `/companies/${companyId}/issues`, {
    body: { title: "Use the verified CSV", status: "blocked", assigneeAgentId: manager.id, blockedByIssueIds: [child.id] },
  }));
  const readiness = await issueService(fixture.db).getDependencyReadiness(dependent.id);
  expect(readiness.unresolvedBlockerIssueIds).toEqual([child.id]);
  const rejectedLateSubmission = await submit(fixture, child.id, {
    agentId: engineer.id, companyId, runId: review.submission.runId,
  }, assignmentRevisionId, sourceEvidence!.evidenceRevisionIds);
  expect(rejectedLateSubmission.status, JSON.stringify(rejectedLateSubmission.body)).toBe(409);

  await fixture.drain();
  const investigation = await fixture.issue(flag.investigationIssueId);
  expect(investigation).toMatchObject({ parentId: null, assigneeAgentId: optimizer.id, originId: flag.flagActivityId });
  expect(investigation.description).toContain(child.id);
  expect(investigation.description).toContain(sourceEvidence!.artifact);
  expect((await issueService(fixture.db).getDependencyReadiness(investigation.id)).blockerIssueIds).toEqual([]);
  const ownerTurns = fixture.turns.filter(turn => turn.agent.id === optimizer.id);
  expect(ownerTurns).toHaveLength(1);
  expect(fixture.turns.filter(turn => turn.agent.id === duplicateTitle.id)).toHaveLength(0);
  expect(ownerTurns[0]!.context).toMatchObject({ issueId: investigation.id, sourceIssueId: child.id, flagActivityId: flag.flagActivityId });

  const plan = await approvePlan(fixture, investigation);
  await fixture.drain();
  fixture.scripts.set(optimizationEngineer.id, async turn => {
    const actor = fixture.actorFor(turn);
    const issueId = turn.context.issueId as string;
    const binding = turn.context.paperclipTaskRecordBinding as { assignmentRevisionId: string; plan: typeof plan };
    expect(binding).toMatchObject({ assignmentRevisionId: expect.any(String), plan });
    const evidence = await writeEvidence(fixture, issueId, actor, "corrected");
    ok(await submit(fixture, issueId, actor, binding.assignmentRevisionId, evidence.evidenceRevisionIds));
  });
  let delegated: Awaited<ReturnType<typeof issueAssignment>> | undefined;
  fixture.scripts.set(optimizer.id, async turn => {
    fixture.scripts.delete(optimizer.id);
    delegated = await issueAssignment(fixture, investigation, plan.revisionId, [optimizationEngineer.id], fixture.actorFor(turn));
  });
  await fixture.heartbeat.invoke(optimizer.id, "on_demand", { issueId: investigation.id }, "manual");
  await fixture.drain();
  const evidenceTask = delegated?.children[0];
  expect(evidenceTask).toMatchObject({ parentId: investigation.id, assigneeAgentId: optimizationEngineer.id });
  const evidenceReviewPath = `/issues/${evidenceTask!.id}/manager-review`;
  const evidenceReview = ok(await fixture.request("GET", evidenceReviewPath));
  const optimizationTurn = checkpointTurn(fixture, optimizer.id, "review", evidenceTask!.id, evidenceReview.submission.activityId);
  const evidenceVerdict = ok(await fixture.request("POST", evidenceReviewPath, {
    actor: fixture.actorFor(optimizationTurn), body: {
      action: "accept", requestId: randomUUID(), expectedStatusVersion: evidenceReview.statusVersion,
      submissionActivityId: evidenceReview.submission.activityId,
    },
  }));
  expect(evidenceVerdict).toMatchObject({ status: "done", submissionActivityId: evidenceReview.submission.activityId });
  ok(await fixture.request("PATCH", `/issues/${investigation.id}`, {
    actor: fixture.actorFor(optimizationTurn), body: { status: "done", comment: "Investigation findings are verified by the delegated evidence." },
  }));
  expect(ok(await fixture.request("POST", flagPath, { actor: managerActor, body: flagRequest }))).toEqual(flag);
  await fixture.drain();

  expect(await fixture.issue(child.id)).toMatchObject({ status: "failed", parentId: root.id, assigneeAgentId: engineer.id });
  expect(await fixture.issue(investigation.id)).toMatchObject({ status: "done", parentId: null, assigneeAgentId: optimizer.id });
  expect(await fixture.issue(dependent.id)).toMatchObject({ status: "blocked" });
  const newWakes = (await fixture.wakes(companyId, manager.id)).filter(wake => !beforeWakeIds.includes(wake.id));
  expect(newWakes).toMatchObject([{
    reason: "issue_dependencies_blocked", status: "skipped", runId: null, payload: { issueId: dependent.id },
  }]);
  expect(await fixture.events(companyId, child.id, "issue.investigation_flagged")).toHaveLength(1);
  expect(await fixture.events(companyId, child.id, "issue.result_ready")).toHaveLength(1);
  expect(await fixture.events(companyId, child.id, "issue.result_accepted")).toEqual([]);
  const sessions = await fixture.db.select().from(agentTaskSessions).where(and(
    eq(agentTaskSessions.companyId, companyId),
    inArray(agentTaskSessions.agentId, [engineer.id, optimizationEngineer.id]),
  ));
  expect(sessions).toHaveLength(2);
  expect(sessions).toEqual(expect.arrayContaining([
    expect.objectContaining({ agentId: engineer.id, taskKey: child.id, lastRunId: review.submission.runId }),
    expect.objectContaining({ agentId: optimizationEngineer.id, taskKey: evidenceTask!.id, lastRunId: evidenceReview.submission.runId }),
  ]));
  expect(new Set(sessions.map(session => session.sessionDisplayId)).size).toBe(2);
});
