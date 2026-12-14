import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { heartbeatRuns, issueThreadInteractions } from "../../packages/db/src/index.js";
import {
  buildIssueBlockersResolvedWakeStateKey,
  findExistingIssueBlockersResolvedWakeForReadyState,
  ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
} from "../../server/src/services/issue-dependency-wakeups.js";
import { issueService } from "../../server/src/services/issues.js";
import { startFixture, type Fixture, type Task } from "./fixture.js";
import { checkpointTurn, managedTree, ok, startAssignment, submit, writeDocument, writeEvidence } from "./managed-fixture.js";

let fixture: Fixture;
let beforeDispatch: ((input: { issueId: string; runId: string }) => Promise<void>) | undefined;
beforeAll(async () => {
  fixture = await startFixture({
    beforeResolvedInteractionContinuationDispatchCheck: async input => beforeDispatch?.(input),
  });
});
afterAll(async () => { await fixture?.close(); });

async function decision(issueId: string, kind: "plan" | "legacy-none" | "question") {
  if (kind === "question") {
    return ok(await fixture.request("POST", `/issues/${issueId}/interactions`, { body: {
      kind: "ask_user_questions", idempotencyKey: randomUUID(), continuationPolicy: "none",
      resolverPolicy: "human_only", addresseeUserId: "local-board",
      payload: { version: 1, questions: [{
        id: "consume", prompt: "Approve use of the revised CSV?", selectionMode: "single", required: true,
        options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
      }] },
    } }));
  }
  const document = await writeDocument(fixture, { issueId, key: "plan", body: "Approve use of the scoped synthetic result." });
  const plan = ok(await fixture.request("POST", `/issues/${issueId}/interactions`, { body: {
    kind: "request_confirmation", idempotencyKey: randomUUID(), continuationPolicy: "none", resolverPolicy: "human_only",
    payload: { version: 1, prompt: "May this consumer continue?", target: {
      type: "issue_document", issueId, documentId: document.id, key: "plan", revisionId: document.latestRevisionId,
    } },
  } }));
  if (kind === "plan") return plan;
  // Existing generic confirmation cards must keep their saved "none" policy.
  // The current create route only offers plan confirmation for this surface.
  const key = "consumer-decision";
  const legacy = await writeDocument(fixture, { issueId, key, body: "Approve without scheduling a continuation." });
  const [card] = await fixture.db.update(issueThreadInteractions).set({
    continuationPolicy: "none",
    payload: { version: 1, prompt: "May this consumer continue?", target: {
      type: "issue_document", issueId, documentId: legacy.id, key, revisionId: legacy.latestRevisionId,
    } },
  }).where(eq(issueThreadInteractions.id, plan.id)).returning();
  return card!;
}

function accept(issueId: string, interactionId: string, answerQuestion = false) {
  return fixture.request("POST", `/issues/${issueId}/interactions/${interactionId}/${answerQuestion ? "respond" : "accept"}`, {
    body: answerQuestion ? { answers: [{ questionId: "consume", optionIds: ["yes"] }] } : {},
  });
}

function turns(issueId: string) {
  return fixture.turns.filter(turn => turn.context.issueId === issueId);
}

function runs(issue: Task) {
  return fixture.db.select().from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, issue.companyId),
    sql`${heartbeatRuns.contextSnapshot}->>'issueId' = ${issue.id}`,
  ));
}

async function dependent(tree: Awaited<ReturnType<typeof managedTree>>, name: string) {
  const agent = await fixture.agent(tree.companyId, name, "worker", tree.manager.id);
  const created = ok(await fixture.request("POST", `/companies/${tree.companyId}/issues`, { body: {
    title: name, parentId: tree.root.id, status: "blocked", assigneeAgentId: agent.id, blockedByIssueIds: [tree.child.id],
  } }));
  return fixture.issue(created.id);
}

async function replayNativeWork(companyId: string) {
  await fixture.heartbeat.dispatchPendingNativeStatusWakeups({ companyId });
  await fixture.heartbeat.resumeQueuedRuns();
  await fixture.drain();
}

it.each(["plan", "legacy-none", "question"] as const)("holds dependency wakes during a %s decision while provisional work starts", async kind => {
  const correction = kind !== "plan";
  const tree = await managedTree(fixture);
  const { child, companyId, engineer, manager, assignmentRevisionId } = tree;
  const preview = await dependent(tree, "May inspect the provisional CSV");
  const consumer = await dependent(tree, "Requires an explicit consumer decision");
  // The original E22 targets the plan. Native plan acceptance deliberately
  // carries its own continuation. Generic confirmations and explicit question
  // responses keep their distinct native behavior.
  const gate = await decision(consumer.id, kind);
  expect(gate).toMatchObject({
    status: "pending", effectiveResolverPolicy: "human_only",
    continuationPolicy: correction ? "none" : "wake_assignee_on_accept",
  });

  let evidence: Awaited<ReturnType<typeof writeEvidence>> | undefined;
  let releaseCorrection: () => void;
  const correctionMaySubmit = new Promise<void>(resolve => { releaseCorrection = resolve; });
  let submittedCount = 0;
  fixture.scripts.set(engineer.id, async turn => {
    const actor = fixture.actorFor(turn);
    if (++submittedCount > 1) await correctionMaySubmit;
    const next = await writeEvidence(fixture, child.id, actor, correction && !evidence ? "first" : "corrected", evidence);
    evidence = next;
    ok(await submit(fixture, child.id, actor, assignmentRevisionId, next));
  });
  await startAssignment(fixture, child);
  const reviewPath = `/issues/${child.id}/manager-review`;
  const read = () => fixture.request("GET", reviewPath).then(ok);
  const first = await read();
  const verdict = (review: typeof first, body: Record<string, unknown>) => fixture.request("POST", reviewPath, {
    actor: fixture.actorFor(checkpointTurn(fixture, manager.id, "review", child.id, review.submission.activityId)),
    body: { requestId: randomUUID(), expectedStatusVersion: review.statusVersion, submissionActivityId: review.submission.activityId, ...body },
  }).then(ok);

  expect(await issueService(fixture.db).getDependencyReadiness(consumer.id)).toMatchObject({ isDependencyReady: true });
  const readiness = ok(await fixture.request("GET", `/issues/${consumer.id}/task-dependency-context`));
  expect(readiness.pendingDecision).toBe(true);
  expect(turns(preview.id)).toHaveLength(1);
  await replayNativeWork(companyId);
  expect(await runs(consumer)).toEqual([]);
  expect(turns(consumer.id)).toEqual([]);
  const blockedWakes = await fixture.wakes(companyId, consumer.assigneeAgentId!);
  expect(blockedWakes).toEqual(expect.arrayContaining([
    expect.objectContaining({ status: "skipped", reason: "issue_waiting_for_response", runId: null }),
  ]));
  expect(await findExistingIssueBlockersResolvedWakeForReadyState(fixture.db, {
    companyId, dependentIssueId: consumer.id, blockerIssueIds: [child.id], blockedTransitionAt: consumer.blockedTransitionAt,
  })).toBeNull();

  if (correction) {
    try {
      await verdict(first, { action: "return_for_correction", correction: "Fill the fixture ID.", checkToRerun: "One CSV assertion.", session: "resume" });
      await fixture.heartbeat.dispatchPendingNativeStatusWakeups({ companyId });
      expect(await issueService(fixture.db).getDependencyReadiness(consumer.id)).toMatchObject({ isDependencyReady: false });
      expect(await runs(consumer)).toEqual([]);
    } finally {
      releaseCorrection!();
    }
    await replayNativeWork(companyId);
    expect(submittedCount).toBe(2);
  }
  await verdict(await read(), { action: "accept" });
  await replayNativeWork(companyId);
  expect(await runs(consumer)).toEqual([]);
  expect(turns(consumer.id)).toEqual([]);

  const resolved = ok(await accept(consumer.id, gate.id, kind === "question"));
  expect(resolved.continuationPolicy).toBe(gate.continuationPolicy);
  await replayNativeWork(companyId);
  if (kind === "legacy-none") {
    // A true "none" resolution records a decision. The board starts the task.
    expect(await runs(consumer)).toEqual([]);
    ok(await fixture.request("POST", `/agents/${consumer.assigneeAgentId}/wakeup`, {
      body: { source: "on_demand", payload: { issueId: consumer.id } },
    }));
    await fixture.drain();
  } else {
    expect(turns(consumer.id)[0]?.context).toMatchObject({
      interactionId: gate.id, wakeReason: "issue_commented", interactionStatus: kind === "question" ? "answered" : "accepted",
    });
  }
  await accept(consumer.id, gate.id, kind === "question");
  await replayNativeWork(companyId);
  expect(await runs(consumer)).toHaveLength(1);
  expect(turns(consumer.id)).toHaveLength(1);
});

it("retires a deferred dependency signal while leaving the authorized plan continuation deliverable", async () => {
  const companyId = await fixture.company();
  const worker = await fixture.agent(companyId, "Consumer with active work", "worker");
  const source = await fixture.task(companyId, worker.id, "Finished input", { status: "complete" });
  const consumer = ok(await fixture.request("POST", `/companies/${companyId}/issues`, { body: {
    title: "Active consumer", status: "blocked", blockedByIssueIds: [source.id],
  } }));
  await fixture.db.$client`update issues set assignee_agent_id = ${worker.id} where id = ${consumer.id}`;
  let finish: () => void;
  const firstTurnMayFinish = new Promise<void>(resolve => { finish = resolve; });
  fixture.scripts.set(worker.id, async turn => {
    if (turn.context.issueId === consumer.id && !turn.context.interactionId) await firstTurnMayFinish;
  });
  try {
    await fixture.heartbeat.invoke(worker.id, "on_demand", { issueId: consumer.id }, "manual");
    await vi.waitFor(() => expect(turns(consumer.id)).toHaveLength(1));
    const key = buildIssueBlockersResolvedWakeStateKey({
      dependentIssueId: consumer.id, blockerIssueIds: [source.id], blockedTransitionAt: consumer.blockedTransitionAt,
    });
    await fixture.heartbeat.wakeup(worker.id, {
      reason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON, source: "automation", triggerDetail: "system", requestedByActorType: "system",
      payload: { issueId: consumer.id, blockerIssueIds: [source.id], resolvedBlockerIssueId: source.id }, idempotencyKey: key,
    });
    const receipt = async () => (await fixture.wakes(companyId, worker.id)).find(wake => wake.idempotencyKey === key);
    expect(await receipt()).toMatchObject({ status: "deferred_issue_execution", runId: null });
    const gate = await decision(consumer.id, "plan");
    finish!();
    await replayNativeWork(companyId);
    expect(await receipt()).toMatchObject({ status: "skipped", runId: null });
    expect(turns(consumer.id)).toHaveLength(1);
    ok(await accept(consumer.id, gate.id));
    await replayNativeWork(companyId);
    expect(turns(consumer.id)).toHaveLength(2);
    expect(turns(consumer.id)[1]!.context).toMatchObject({ interactionId: gate.id, interactionStatus: "accepted" });
  } finally {
    finish!();
  }
});

it.each(["queued", "pre-dispatch"] as const)("rechecks a newly pending decision on an already %s dependency wake", async phase => {
  const companyId = await fixture.company();
  const worker = await fixture.agent(companyId, "Consumer", "worker");
  const source = await fixture.task(companyId, worker.id, "Already finished input", { status: "complete" });
  const created = ok(await fixture.request("POST", `/companies/${companyId}/issues`, { body: {
    title: "Dependency consumer", status: "blocked", blockedByIssueIds: [source.id],
  } }));
  const consumer = await fixture.issue(created.id);
  // Bind the synthetic consumer without the assignment route sending its
  // own wake. Admit the dependency reason through the real heartbeat queue.
  await fixture.db.$client`update issues set assignee_agent_id = ${worker.id} where id = ${consumer.id}`;
  const idempotencyKey = buildIssueBlockersResolvedWakeStateKey({
    dependentIssueId: consumer.id, blockerIssueIds: [source.id], blockedTransitionAt: consumer.blockedTransitionAt,
  });
  const enqueue = () => fixture.heartbeat.wakeup(worker.id, {
    reason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON, source: "automation", triggerDetail: "system", requestedByActorType: "system",
    payload: { issueId: consumer.id, blockerIssueIds: [source.id], resolvedBlockerIssueId: source.id }, idempotencyKey,
  });

  const busy = phase === "queued" ? await fixture.task(companyId, worker.id, "Unrelated active turn") : null;
  let finishBusy: (() => void) | undefined;
  let gate: Awaited<ReturnType<typeof decision>>;
  if (busy) {
    const held = new Promise<void>(resolve => { finishBusy = resolve; });
    fixture.scripts.set(worker.id, async turn => { if (turn.context.issueId === busy.id) await held; });
    await fixture.heartbeat.invoke(worker.id, "on_demand", { issueId: busy.id }, "manual");
    await vi.waitFor(() => expect(turns(busy.id)).toHaveLength(1));
  } else {
    beforeDispatch = async ({ issueId }) => {
      if (issueId === consumer.id && !gate) gate = await decision(issueId, "plan");
    };
  }
  try {
    const wake = await enqueue();
    expect(wake).toBeTruthy();
    if (busy) {
      expect(await fixture.heartbeat.getRun(wake!.id)).toMatchObject({ status: "queued", startedAt: null });
      gate = await decision(consumer.id, "plan");
      finishBusy!();
    }
    await fixture.drain();
    expect(gate).toMatchObject({ status: "pending" });
    expect(await fixture.heartbeat.getRun(wake!.id)).toMatchObject({ status: "cancelled", errorCode: "issue_waiting_for_response" });
    expect(turns(consumer.id)).toEqual([]);
    await fixture.heartbeat.resumeQueuedRunsForAgent(companyId, worker.id);
    await fixture.drain();
    expect(turns(consumer.id)).toEqual([]);
    expect(await findExistingIssueBlockersResolvedWakeForReadyState(fixture.db, {
      companyId, dependentIssueId: consumer.id, blockerIssueIds: [source.id], blockedTransitionAt: consumer.blockedTransitionAt,
    })).toBeNull();
    ok(await accept(consumer.id, gate.id));
    await replayNativeWork(companyId);
    await accept(consumer.id, gate.id);
    await replayNativeWork(companyId);
    expect(turns(consumer.id)).toHaveLength(1);
    expect(turns(consumer.id)[0]!.context).toMatchObject({ interactionId: gate.id, interactionStatus: "accepted" });
    expect((await runs(consumer)).map(run => run.status).sort()).toEqual(["cancelled", "succeeded"]);
  } finally {
    finishBusy?.();
    beforeDispatch = undefined;
  }
});
