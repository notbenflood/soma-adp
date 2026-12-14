import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agents, approvals, executionWorkspaces, issues, workspaceOperations } from "../../packages/db/src/index.js";
import { issueService } from "../../server/src/services/issues.js";
import { startFixture, type Actor, type Fixture } from "./fixture.js";
import {
  ACCEPTANCE_CHECK, APPROVED_OUTCOME, APPROVED_REQUIREMENT, DRAFT_OUTCOME, assertNativeDelivery, checkpointTurn,
  approvePlan, issueAssignment, managedTree, ok, startAssignment, submit, writeDocument, writeEvidence,
} from "./managed-fixture.js";

let fixture: Fixture;
beforeAll(async () => { fixture = await startFixture(); });
afterAll(async () => { await fixture?.close(); });

it("keeps a pinned Worker checkpoint and Manager verdict after profile role changes", async () => {
  const companyId = await fixture.company();
  const manager = await fixture.agent(companyId, "Pinned manager", "manager");
  const worker = await fixture.agent(companyId, "Pinned worker", "worker", manager.id);
  const root = await issueService(fixture.db).create(companyId, {
    title: "Pinned plan", assigneeAgentId: manager.id, status: "in_progress",
  });
  const plan = await approvePlan(fixture, root);
  const { children: [child], assignmentRevisionId } = await issueAssignment(fixture, root, plan.revisionId, [worker.id]);
  await fixture.db.update(agents).set({ role: "advisor" }).where(eq(agents.id, manager.id));
  await fixture.db.update(agents).set({ role: "manager" }).where(eq(agents.id, worker.id));

  fixture.scripts.set(worker.id, async turn => {
    const actor = fixture.actorFor(turn);
    const evidence = await writeEvidence(fixture, child!.id, actor, "corrected");
    ok(await submit(fixture, child!.id, actor, assignmentRevisionId, evidence));
  });
  await startAssignment(fixture, child!);
  const path = `/issues/${child!.id}/manager-review`;
  const review = ok(await fixture.request("GET", path));
  const turn = checkpointTurn(fixture, manager.id, "review", child!.id, review.submission.activityId);
  await assertNativeDelivery(fixture, turn);
  expect(ok(await fixture.request("POST", path, {
    actor: fixture.actorFor(turn),
    body: {
      action: "accept", requestId: randomUUID(), expectedStatusVersion: review.statusVersion,
      submissionActivityId: review.submission.activityId,
    },
  }))).toMatchObject({ status: "complete" });
});

it.each([
  { session: "resume", exclude: false },
  { session: "fresh", exclude: false },
  { session: "resume", exclude: true },
] as const)("reviews, corrects and accepts the exact replacement (session $session, exclusion $exclude)", async ({ session, exclude }) => {
  const tree = await managedTree(fixture);
  const { companyId, manager, engineer, root, child, plan, assignmentRevisionId } = tree;
  const reviewPath = `/issues/${child.id}/manager-review`;
  const managerTurnsBefore = fixture.turns.filter(turn => turn.agent.id === manager.id).length;
  const correction = "Add the missing fixture ID column.";
  let first: Awaited<ReturnType<typeof writeEvidence>> | undefined;
  let replacement: Awaited<ReturnType<typeof writeEvidence>> | undefined;

  await writeDocument(fixture, {
    issueId: root.id, key: "plan", baseRevisionId: plan.revisionId,
    body: `## Outcome\n${DRAFT_OUTCOME}\n\n## Requirements\nDraft only.`,
  });
  fixture.scripts.set(engineer.id, async (turn) => {
    const actor = fixture.actorFor(turn);
    if (!first) {
      first = await writeEvidence(fixture, child.id, actor, "first");
      ok(await submit(fixture, child.id, actor, assignmentRevisionId, first));
      return;
    }
    expect(turn.context.taskRecord).toMatchObject({ kind: "correction", issueId: child.id });
    replacement = await writeEvidence(fixture, child.id, actor, "corrected", first);
    ok(await submit(fixture, child.id, actor, assignmentRevisionId, replacement));
  });
  await startAssignment(fixture, child);

  const firstReview = ok(await fixture.request("GET", reviewPath));
  expect(firstReview).toMatchObject({
    status: "ready_for_review",
    submission: { activityId: expect.any(String), assignmentRevisionId, plan, evidenceRevisionIds: first?.evidenceRevisionIds, agentId: engineer.id },
  });
  const firstManagerTurn = checkpointTurn(fixture, manager.id, "review", child.id, firstReview.submission.activityId);
  await assertNativeDelivery(fixture, firstManagerTurn);
  expect(firstManagerTurn.prompt).toContain(APPROVED_OUTCOME);
  expect(firstManagerTurn.prompt).toContain(APPROVED_REQUIREMENT);
  expect(firstManagerTurn.prompt).toContain(first?.artifact);
  expect(firstManagerTurn.taskMarkdown).not.toContain(DRAFT_OUTCOME);
  const managerActor = fixture.actorFor(firstManagerTurn);
  const pinnedPlan = ok(await fixture.request("GET", `/issues/${root.id}/documents/plan/revisions/${plan.revisionId}`, { actor: managerActor }));
  expect(pinnedPlan.body).toContain(APPROVED_OUTCOME);
  expect(pinnedPlan.body).not.toContain(DRAFT_OUTCOME);

  const firstReceipt = { expectedStatusVersion: firstReview.statusVersion, submissionActivityId: firstReview.submission.activityId };
  const firstWorkerTurn = fixture.turns.find(turn => turn.runId === firstReview.submission.runId)!;
  expect(firstWorkerTurn.context.paperclipTaskRecordBinding).toEqual({ assignmentRevisionId, plan });
  expect(firstWorkerTurn.taskMarkdown).toContain(APPROVED_REQUIREMENT);
  expect(firstWorkerTurn.taskMarkdown).not.toContain(DRAFT_OUTCOME);
  if (exclude) {
    const flagRequest = {
      action: "flag", requestId: randomUUID(), expectedStatusVersion: firstReview.statusVersion,
      sourceRunId: firstWorkerTurn.runId, reason: "Do not reuse the session that submitted the mismatched CSV.",
      evidenceRevisionIds: first!.evidenceRevisionIds,
    };
    const flagPath = `/issues/${child.id}/session-reuse-flags`;
    const flag = ok(await fixture.request("POST", flagPath, { actor: managerActor, body: flagRequest }));
    expect(ok(await fixture.request("POST", flagPath, { actor: managerActor, body: flagRequest }))).toEqual(flag);
    expect(await fixture.events(companyId, child.id, "issue.session_reuse_flagged")).toHaveLength(1);
  }
  const parentStatusBeforeReview = (await fixture.issue(root.id)).status;
  const start = ok(await fixture.request("POST", reviewPath, {
    actor: managerActor, body: { action: "start", requestId: randomUUID(), ...firstReceipt },
  }));
  expect(start).toMatchObject({ status: "ready_for_review", statusVersion: firstReview.statusVersion });
  expect((await fixture.issue(root.id)).status).toBe(parentStatusBeforeReview);

  const correctionRequest = {
    action: "return_for_correction", requestId: randomUUID(), ...firstReceipt,
    correction, checkToRerun: ACCEPTANCE_CHECK, session,
  };
  const returned = ok(await fixture.request("POST", reviewPath, { actor: managerActor, body: correctionRequest }));
  expect(returned).toMatchObject({ status: "in_progress", submissionActivityId: firstReceipt.submissionActivityId });
  const retried = ok(await fixture.request("POST", reviewPath, { actor: managerActor, body: correctionRequest }));
  expect(retried).toEqual(returned);
  await fixture.drain();

  const correctedTurn = checkpointTurn(fixture, engineer.id, "correction", child.id, returned.activityId);
  await assertNativeDelivery(fixture, correctedTurn);
  expect(correctedTurn.prompt).toContain(correction);
  expect(correctedTurn.prompt).toContain(ACCEPTANCE_CHECK);
  expect(correctedTurn.prompt).toContain(first?.artifact);
  expect(correctedTurn.taskMarkdown).not.toContain(DRAFT_OUTCOME);
  expect(correctedTurn.runtime.sessionId).toBe(session === "resume" && !exclude ? firstWorkerTurn.runtime.sessionId ?? `fixture-${firstWorkerTurn.runId}` : null);

  const secondReview = ok(await fixture.request("GET", reviewPath));
  expect(secondReview).toMatchObject({
    status: "ready_for_review",
    submission: { assignmentRevisionId, plan, runId: correctedTurn.runId, evidenceRevisionIds: replacement?.evidenceRevisionIds },
  });
  expect(secondReview.submission.activityId).not.toEqual(firstReceipt.submissionActivityId);
  const secondManagerTurn = checkpointTurn(fixture, manager.id, "review", child.id, secondReview.submission.activityId);
  await assertNativeDelivery(fixture, secondManagerTurn);
  expect(secondManagerTurn.prompt).toContain(replacement?.artifact);
  expect(secondManagerTurn.prompt).toContain("Passed");
  const originalArtifact = ok(await fixture.request("GET", `/issues/${child.id}/documents/csv-artifact/revisions/${first?.artifact}`, { actor: fixture.actorFor(secondManagerTurn) }));
  const correctedArtifact = ok(await fixture.request("GET", `/issues/${child.id}/documents/csv-artifact/revisions/${replacement?.artifact}`, { actor: fixture.actorFor(secondManagerTurn) }));
  expect(originalArtifact).toMatchObject({ id: first?.artifact, body: "name\nfixture" });
  expect(correctedArtifact).toMatchObject({ id: replacement?.artifact, body: "name,fixture-id\nfixture,14" });

  const stale = await fixture.request("POST", reviewPath, {
    actor: managerActor, body: { action: "accept", requestId: randomUUID(), ...firstReceipt },
  });
  expect(stale.status, JSON.stringify(stale.body)).toBe(409);
  expect(await fixture.events(companyId, child.id, "issue.result_accepted")).toEqual([]);
  const verdictBody = {
    action: "accept", requestId: randomUUID(), expectedStatusVersion: secondReview.statusVersion,
    submissionActivityId: secondReview.submission.activityId,
  };
  const verdictActor = fixture.actorFor(secondManagerTurn);
  const verdict = ok(await fixture.request("POST", reviewPath, { actor: verdictActor, body: verdictBody }));
  expect(verdict).toMatchObject({ status: "complete", submissionActivityId: secondReview.submission.activityId });
  expect(ok(await fixture.request("POST", reviewPath, { actor: verdictActor, body: verdictBody }))).toEqual(verdict);
  await fixture.drain();

  expect(await fixture.events(companyId, child.id, "issue.result_accepted")).toMatchObject([{
    id: verdict.activityId, agentId: manager.id, runId: secondManagerTurn.runId,
    details: { submissionActivityId: secondReview.submission.activityId, evidenceRevisionIds: replacement?.evidenceRevisionIds },
  }]);
  expect(fixture.turns.filter(turn => turn.agent.id === manager.id)).toHaveLength(managerTurnsBefore + 2);
  expect(fixture.turns.filter(turn => turn.agent.id === engineer.id)).toHaveLength(2);
  expect(await fixture.issue(child.id)).toMatchObject({ assigneeAgentId: engineer.id, parentId: root.id, status: "complete" });
});

it("delivers one review while a sibling is active and fences concurrent and stale submissions", async () => {
  const { companyId, ceo, manager, engineer, child, sibling, root, assignmentRevisionId } = await managedTree(fixture, true);
  expect(sibling).toBeDefined();
  await startAssignment(fixture, sibling!);
  const managerTurnsBefore = fixture.turns.filter(turn => turn.agent.id === manager.id).length;
  const siblingRun = await fixture.seedRun(await fixture.issue(sibling!.id));
  let sourceActor: Actor | undefined;
  let submission: object | undefined;
  fixture.scripts.set(engineer.id, async (turn) => {
    sourceActor = fixture.actorFor(turn);
    const evidence = await writeEvidence(fixture, child.id, sourceActor, "first");
    submission = {
      status: "ready_for_review",
      submission: { expectedStatusVersion: (await fixture.issue(child.id)).statusVersion, assignmentRevisionId,
        evidenceRevisionIds: evidence.evidenceRevisionIds, artifactRevisionId: evidence.artifact, checks: evidence.checks },
    };
    const post = () => fixture.request("PATCH", `/issues/${child.id}`, { actor: sourceActor, body: submission });
    const concurrent = await Promise.all([post(), post()]);
    expect(concurrent.some(response => response.status === 200)).toBe(true);
    for (const response of concurrent) expect([200, 409], JSON.stringify(response.body)).toContain(response.status);
    ok(await post());
  });
  await startAssignment(fixture, child);

  const receipts = await fixture.events(companyId, child.id, "issue.result_ready");
  expect(receipts).toMatchObject([{ runId: sourceActor?.runId }]);
  await assertNativeDelivery(fixture, checkpointTurn(fixture, manager.id, "review", child.id, receipts[0]!.id));
  expect((await fixture.heartbeat.getRun(siblingRun.runId))?.status).toBe("running");

  const staleOtherRun = await fixture.seedRun(await fixture.issue(child.id));
  const replay = await fixture.request("PATCH", `/issues/${child.id}`, { actor: staleOtherRun, body: submission });
  expect(replay.status, JSON.stringify(replay.body)).toBe(409);
  const unrelated = await fixture.agent(companyId, "Other Reviewer", "advisor", ceo.id);
  const unrelatedRoot = await fixture.task(companyId, unrelated.id, "Separate work");
  const unrelatedActor = await fixture.seedRun(unrelatedRoot);
  const verdict = async () => fixture.request("POST", `/issues/${child.id}/manager-review`, {
    actor: unrelatedActor,
    body: { action: "accept", requestId: randomUUID(), expectedStatusVersion: (await fixture.issue(child.id)).statusVersion, submissionActivityId: receipts[0]!.id },
  });
  expect([403, 404]).toContain((await verdict()).status);
  const promotion = await fixture.request("PATCH", `/agents/${unrelated.id}`, { body: { role: "manager" } });
  expect(promotion).toMatchObject({ status: 200, body: { id: unrelated.id, role: "manager", reportsTo: ceo.id } });
  expect([403, 404]).toContain((await verdict()).status);
  await fixture.drain();
  expect(await fixture.events(companyId, child.id, "issue.result_ready")).toHaveLength(1);
  expect(await fixture.events(companyId, child.id, "issue.result_accepted")).toEqual([]);
  expect(fixture.turns.filter(turn => turn.agent.id === manager.id)).toHaveLength(managerTurnsBefore + 1);
  expect(await fixture.issue(child.id)).toMatchObject({ status: "ready_for_review", parentId: root.id });
});

it.each(["question", "approval"] as const)("keeps progress and a pending %s out of the parent checkpoint channel", async gate => {
  const { companyId, manager, engineer, child, assignmentRevisionId } = await managedTree(fixture);
  const beforeWakes = await fixture.wakes(companyId, manager.id);
  const beforeTurns = fixture.turns.filter(turn => turn.agent.id === manager.id).length;
  fixture.scripts.set(engineer.id, async turn => {
    const actor = fixture.actorFor(turn);
    const evidence = await writeEvidence(fixture, child.id, actor, "corrected");
    ok(await fixture.request("PATCH", `/issues/${child.id}`, { actor, body: { comment: "Synthetic progress on the CSV." } }));
    if (gate === "question") {
      ok(await fixture.request("POST", `/issues/${child.id}/interactions`, {
        actor, body: {
          kind: "ask_user_questions", addresseeUserId: "local-board", idempotencyKey: randomUUID(),
          payload: { version: 1, questions: [{
            id: "format", prompt: "Which fixture format?", selectionMode: "single", required: true,
            options: [{ id: "csv", label: "CSV" }, { id: "json", label: "JSON" }],
          }] },
        },
      }));
    } else {
      const [approval] = await fixture.db.insert(approvals).values({
        companyId, type: "fixture_plan_decision", status: "pending", payload: { revisionId: evidence.artifact },
      }).returning({ id: approvals.id });
      ok(await fixture.request("POST", `/issues/${child.id}/approvals`, { body: { approvalId: approval!.id } }));
    }

    const denied = await submit(fixture, child.id, actor, assignmentRevisionId, evidence);
    expect(denied.status, JSON.stringify(denied.body)).toBe(409);
  });
  await startAssignment(fixture, child);
  const review = ok(await fixture.request("GET", `/issues/${child.id}/manager-review`));
  expect(review.submission).toBeNull();
  expect(await fixture.events(companyId, child.id, "issue.result_ready")).toEqual([]);
  expect(await fixture.wakes(companyId, manager.id)).toEqual(beforeWakes);
  expect(fixture.turns.filter(turn => turn.agent.id === manager.id)).toHaveLength(beforeTurns);
});

it("delivers one actionable Blocked checkpoint and ignores edits to the same blocked state", async () => {
  const { companyId, manager, engineer, child } = await managedTree(fixture);
  const action = "Confirm the export column name before I can finish the fixture.";
  fixture.scripts.set(engineer.id, async turn => {
    const actor = fixture.actorFor(turn);
    const body = { status: "blocked", unblockDescriptor: { owner: { agentId: engineer.id }, action } };
    const update = () => fixture.request("PATCH", `/issues/${child.id}`, { actor, body });
    ok(await update());
    ok(await update());
  });
  await startAssignment(fixture, child);
  const blocked = await fixture.issue(child.id);
  expect(blocked.status).toBe("blocked");
  const receipts = await fixture.events(companyId, child.id, "issue.blocked");
  expect(receipts).toMatchObject([{ details: { statusVersion: blocked.statusVersion, action } }]);
  const turn = checkpointTurn(fixture, manager.id, "blocked", child.id, receipts[0]!.id);
  expect(turn.prompt).toContain(action);
  await assertNativeDelivery(fixture, turn);
});

it("preserves the existing dependency rule across workspace finalization", async () => {
  const { companyId, manager, engineer, child, assignmentRevisionId } = await managedTree(fixture);
  fixture.scripts.set(engineer.id, async turn => {
    const actor = fixture.actorFor(turn);
    const evidence = await writeEvidence(fixture, child.id, actor, "corrected");
    ok(await submit(fixture, child.id, actor, assignmentRevisionId, evidence));
  });
  await startAssignment(fixture, child);
  const reviewPath = `/issues/${child.id}/manager-review`;
  const review = ok(await fixture.request("GET", reviewPath));
  const reviewActor = fixture.actorFor(checkpointTurn(fixture, manager.id, "review", child.id, review.submission.activityId));
  const [workspace] = await fixture.db.insert(executionWorkspaces).values({
    companyId, mode: "isolated", strategyType: "directory", name: "Synthetic execution workspace", sourceIssueId: child.id,
  }).returning({ id: executionWorkspaces.id });
  const executionWorkspaceId = workspace!.id;
  await fixture.db.update(issues).set({ executionWorkspaceId }).where(eq(issues.id, child.id));
  const operation = { companyId, issueId: child.id, executionWorkspaceId, heartbeatRunId: review.submission.runId };
  await fixture.db.insert(workspaceOperations).values({ ...operation, phase: "workspace_prepare", status: "succeeded" });

  const dependent = ok(await fixture.request("POST", `/companies/${companyId}/issues`, {
    body: { title: "Consume the finalized CSV", status: "blocked", blockedByIssueIds: [child.id] },
  }));
  const readiness = () => issueService(fixture.db).getDependencyReadiness(dependent.id);
  expect(await readiness()).toMatchObject({ isDependencyReady: false, pendingFinalizeBlockerIssueIds: [child.id] });
  const accept = () => fixture.request("POST", reviewPath, { actor: reviewActor, body: {
    action: "accept", requestId: randomUUID(), expectedStatusVersion: review.statusVersion, submissionActivityId: review.submission.activityId,
  } });
  const held = await accept();
  expect(held.status, JSON.stringify(held.body)).toBe(409);
  expect(await fixture.events(companyId, child.id, "issue.result_accepted")).toEqual([]);

  await fixture.db.insert(workspaceOperations).values({ ...operation, phase: "workspace_finalize", status: "succeeded" });
  expect(await readiness()).toMatchObject({ isDependencyReady: true, pendingFinalizeBlockerIssueIds: [] });
  expect((await fixture.issue(child.id)).status).toBe("ready_for_review");
  expect(ok(await accept())).toMatchObject({ status: "complete", submissionActivityId: review.submission.activityId });
});
