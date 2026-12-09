import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { authUsers, companyMemberships, heartbeatRuns, issues } from "../../packages/db/src/index.js";
import { attentionService } from "../../server/src/services/attention.js";
import { startFixture, type Fixture } from "./fixture.js";
import { ok } from "./managed-fixture.js";

let fixture: Fixture;
beforeAll(async () => { fixture = await startFixture(); });
afterAll(async () => { await fixture?.close(); });

async function additionalUser(companyId: string, membershipRole: "operator" | "viewer") {
  const userId = randomUUID();
  await fixture.db.insert(authUsers).values({
    id: userId, name: membershipRole, email: `${userId}@example.invalid`, emailVerified: true,
    createdAt: new Date(), updatedAt: new Date(),
  });
  await fixture.db.insert(companyMemberships).values({
    companyId, principalType: "user", principalId: userId, membershipRole, status: "active",
  });
  return userId;
}

async function operatorItems(companyId: string, issueId: string, userId: string) {
  const feed = await attentionService(fixture.db).list(companyId, {
    userId,
    actor: { type: "board", userId, source: userId === "local-board" ? "local_implicit" : "session" },
  });
  return feed.items.filter(item => item.subject.id === issueId && item.dedupKey.startsWith("blocked-owner:"));
}

it("persists one root operator checkpoint across concurrent replay and inbox reload", async () => {
  const companyId = await fixture.company();
  const manager = await fixture.agent(companyId, "Engineering Manager", "manager");
  const root = await fixture.task(companyId, manager.id, "Decide the export format");
  const actor = await fixture.seedRun(root);
  const otherOperator = await additionalUser(companyId, "operator");
  const path = `/issues/${root.id}`;
  const action = "Choose CSV or JSON for the approved export.";
  const wakeIds = (await fixture.wakes(companyId, manager.id)).map(wake => wake.id);

  ok(await fixture.request("PATCH", path, { actor, body: { comment: "Routine progress." } }));
  expect(await operatorItems(companyId, root.id, "local-board")).toEqual([]);

  const block = (owner: "board" | { userId: string }) => fixture.request("PATCH", path, {
    actor, body: { status: "blocked", unblockDescriptor: { owner, action } },
  });
  for (const response of await Promise.all([block("board"), block({ userId: "local-board" })])) {
    expect(ok(response)).toMatchObject({ status: "blocked", unblockDescriptor: { owner: { userId: "local-board" }, action } });
  }
  const blocked = await fixture.issue(root.id);
  expect(blocked).toMatchObject({ parentId: null, assigneeAgentId: manager.id, blockedTransitionAt: expect.any(Date) });
  expect(await fixture.events(companyId, root.id, "issue.blocked")).toMatchObject([{
    agentId: manager.id, runId: actor.runId,
    details: { statusVersion: blocked.statusVersion, action, unblockDescriptor: blocked.unblockDescriptor },
  }]);
  const items = await operatorItems(companyId, root.id, "local-board");
  expect(items).toMatchObject([{
    sourceKind: "blocker_attention", whyNow: action,
    dedupKey: `blocked-owner:${root.id}:${blocked.blockedTransitionAt!.toISOString()}`,
    relatedIssue: null, detail: { kind: "blocker", blockingIssue: null },
  }]);
  expect(await operatorItems(companyId, root.id, otherOperator)).toEqual([]);

  ok(await fixture.request("PATCH", path, { actor, body: { title: "Export format decision" } }));
  const afterEdit = await fixture.issue(root.id);
  ok(await block({ userId: "local-board" }));
  expect(await fixture.issue(root.id)).toMatchObject({
    status: "blocked", statusVersion: blocked.statusVersion, updatedAt: afterEdit.updatedAt,
  });
  expect(await fixture.events(companyId, root.id, "issue.blocked")).toHaveLength(1);
  const reloaded = await operatorItems(companyId, root.id, "local-board");
  expect(reloaded.map(item => item.id)).toEqual(items.map(item => item.id));
  expect((await fixture.wakes(companyId, manager.id)).map(wake => wake.id)).toEqual(wakeIds);
  expect(fixture.turns.filter(turn => turn.agent.id === manager.id)).toEqual([]);

  await fixture.db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, actor.runId));
  ok(await fixture.request("PATCH", path, { body: { status: "todo" } }));
  expect(await operatorItems(companyId, root.id, "local-board")).toEqual([]);
});

it("limits the checkpoint to the eligible operator bound to the root task", async () => {
  const companyId = await fixture.company();
  const manager = await fixture.agent(companyId, "Engineering Manager", "manager");
  const root = await fixture.task(companyId, manager.id, "Review the export");
  const actor = await fixture.seedRun(root);
  const otherOperator = await additionalUser(companyId, "operator");
  const viewer = await additionalUser(companyId, "viewer");
  const block = (userId: string) => fixture.request("PATCH", `/issues/${root.id}`, {
    actor, body: {
      status: "blocked",
      unblockDescriptor: { owner: { userId }, action: "Confirm the export format." },
    },
  });
  expect((await block(otherOperator)).status).toBe(403);
  await fixture.db.update(issues).set({ responsibleUserId: viewer }).where(eq(issues.id, root.id));
  expect((await block(viewer)).status).toBe(422);
  expect(await fixture.events(companyId, root.id, "issue.blocked")).toEqual([]);
  expect((await fixture.issue(root.id)).status).toBe("in_progress");
  expect(await operatorItems(companyId, root.id, otherOperator)).toEqual([]);
  expect(await operatorItems(companyId, root.id, viewer)).toEqual([]);

  await fixture.db.update(issues).set({ responsibleUserId: otherOperator }).where(eq(issues.id, root.id));
  ok(await block(otherOperator));
  expect(await operatorItems(companyId, root.id, otherOperator)).toMatchObject([{
    whyNow: "Confirm the export format.",
  }]);
  expect(await operatorItems(companyId, root.id, "local-board")).toEqual([]);
});
