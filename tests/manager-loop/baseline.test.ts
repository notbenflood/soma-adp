import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startFixture, type Fixture } from "./fixture.js";

let fixture: Fixture;
beforeAll(async () => { fixture = await startFixture(); });
afterAll(async () => { await fixture?.close(); });

it("delivers one legacy Ready for Review checkpoint with its exact run and result receipt", async () => {
  const companyId = await fixture.company();
  const manager = await fixture.agent(companyId, "Previously imported CTO", "advisor", undefined, "Chief Technology Officer");
  const engineer = await fixture.agent(companyId, "Previously imported specialist", "advisor", manager.id, "Engineer");
  const parent = await fixture.task(companyId, manager.id, "Legacy engineering task");
  const child = await fixture.task(companyId, engineer.id, "Legacy specialist task", { parentId: parent.id });
  const actor = await fixture.seedRun(child);

  const submitted = await fixture.request("PATCH", `/issues/${child.id}`, {
    actor, body: { status: "ready_for_review", comment: "Legacy fixture checked one export." },
  });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  const retry = await fixture.request("PATCH", `/issues/${child.id}`, { actor, body: { status: "ready_for_review" } });
  expect(retry.status, JSON.stringify(retry.body)).toBe(200);
  await fixture.drain();

  const updated = await fixture.issue(child.id);
  expect(updated).toMatchObject({ status: "ready_for_review", completedAt: null, assigneeAgentId: engineer.id });
  const receipts = await fixture.events(companyId, child.id, "issue.result_ready");
  expect(receipts).toMatchObject([{ runId: actor.runId, details: { statusVersion: updated.statusVersion } }]);
  const wakes = await fixture.wakes(companyId, manager.id);
  const intents = wakes.filter(wake => wake.requestedByActorId === "native-status-committer");
  const deliveries = wakes.filter(wake => wake.requestedByActorId?.startsWith("native-status-wake-dispatch:") && wake.reason === "issue_children_completed");
  expect(intents).toHaveLength(1);
  expect(deliveries).toMatchObject([{
    payload: { completedChildIssueId: child.id, childResultActivityId: receipts[0]!.id },
  }]);
  expect(fixture.turns.filter(turn => turn.agent.id === manager.id).map(turn => turn.runId)).toEqual([deliveries[0]!.runId]);
});

it("a pending legacy question supplies no result checkpoint or parent turn", async () => {
  const companyId = await fixture.company();
  const manager = await fixture.agent(companyId, "Question owner", "advisor");
  const worker = await fixture.agent(companyId, "Question asker", "advisor", manager.id);
  const parent = await fixture.task(companyId, manager.id, "Question parent");
  const child = await fixture.task(companyId, worker.id, "Question task", { parentId: parent.id });
  const actor = await fixture.seedRun(child);

  const response = await fixture.request("POST", `/issues/${child.id}/interactions`, {
    actor,
    body: {
      kind: "ask_user_questions", idempotencyKey: randomUUID(), continuationPolicy: "wake_assignee",
      payload: { version: 1, questions: [{
        id: "format", prompt: "Which fixture format?", selectionMode: "single", required: true,
        options: [{ id: "csv", label: "CSV" }, { id: "json", label: "JSON" }],
      }] },
    },
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  await fixture.drain();
  expect(await fixture.events(companyId, child.id, "issue.result_ready")).toEqual([]);
  const wakes = await fixture.wakes(companyId, manager.id);
  expect(wakes.filter(wake => wake.reason === "issue_children_completed")).toEqual([]);
  expect(fixture.turns.filter(turn => turn.agent.id === manager.id)).toEqual([]);
});
