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

function taskReads(companyId: string, issueId: string, filter: string, boardUserId?: string) {
  const query = new URLSearchParams({ attention: "blocked", q: filter });
  const options = { boardUserId };
  return Promise.all([
    fixture.request("GET", `/issues/${issueId}`, options),
    fixture.request("GET", `/companies/${companyId}/issues?${query}`, options),
    fixture.request("GET", `/companies/${companyId}/issues/count?${query}`, options),
  ]).then(responses => responses.map(response => ok(response)));
}

it("persists one root operator checkpoint across concurrent replay and task reload", async () => {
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

  const projectedBlocker = {
    reason: "operator_action_required",
    owner: { type: "user", userId: "local-board" },
    action: { label: "Unblock", detail: action },
  };
  const [detail, rows, count] = await taskReads(companyId, root.id, root.title);
  expect(detail).toMatchObject({ blockedInboxAttention: projectedBlocker });
  expect(rows).toMatchObject([{ id: root.id, blockedInboxAttention: projectedBlocker }]);
  expect(count).toEqual({ count: 1 });

  ok(await fixture.request("PATCH", path, { actor, body: { title: "Export format decision" } }));
  const afterEdit = await fixture.issue(root.id);
  ok(await block({ userId: "local-board" }));
  expect(await fixture.issue(root.id)).toMatchObject({
    status: "blocked", statusVersion: blocked.statusVersion, updatedAt: afterEdit.updatedAt,
  });
  expect(await fixture.events(companyId, root.id, "issue.blocked")).toHaveLength(1);
  const reloaded = await operatorItems(companyId, root.id, "local-board");
  expect(reloaded.map(item => item.id)).toEqual(items.map(item => item.id));
  const [reloadedDetail, reloadedRows] = await taskReads(companyId, root.id, "Export format decision");
  expect(reloadedDetail).toMatchObject({ blockedInboxAttention: projectedBlocker });
  expect(reloadedRows).toMatchObject([{ id: root.id, blockedInboxAttention: projectedBlocker }]);
  expect((await fixture.wakes(companyId, manager.id)).map(wake => wake.id)).toEqual(wakeIds);
  expect(fixture.turns.filter(turn => turn.agent.id === manager.id)).toEqual([]);

  await fixture.db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, actor.runId));
  ok(await fixture.request("PATCH", path, { body: { status: "up_next" } }));
  expect(await operatorItems(companyId, root.id, "local-board")).toEqual([]);
  const [clearedDetail, clearedRows, clearedCount] = await taskReads(companyId, root.id, "Export format decision");
  expect(clearedDetail).toMatchObject({ status: "up_next", unblockDescriptor: null });
  expect(clearedDetail).not.toHaveProperty("blockedInboxAttention");
  expect(clearedRows).toEqual([]);
  expect(clearedCount).toEqual({ count: 0 });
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
  const [detail, rows, count] = await taskReads(companyId, root.id, root.title, otherOperator);
  expect(detail).toMatchObject({ blockedInboxAttention: {
    owner: { type: "user", userId: otherOperator },
    action: { detail: "Confirm the export format." },
  } });
  expect(rows).toMatchObject([{ id: root.id, blockedInboxAttention: { reason: "operator_action_required" } }]);
  expect(count).toEqual({ count: 1 });
  for (const userId of [undefined, viewer]) {
    const [otherDetail, otherRows, otherCount] = await taskReads(companyId, root.id, root.title, userId);
    expect(otherDetail).toMatchObject({ unblockDescriptor: null });
    expect(otherDetail).not.toHaveProperty("blockedInboxAttention");
    expect(otherRows).toMatchObject([{ id: root.id, blockedInboxAttention: { reason: "blocked_chain_stalled" } }]);
    expect(JSON.stringify(otherRows)).not.toContain("Confirm the export format.");
    expect(otherCount).toEqual({ count: 1 });
    const [, privateMatches, privateCount] = await taskReads(companyId, root.id, "Confirm the export format.", userId);
    expect(privateMatches).toEqual([]);
    expect(privateCount).toEqual({ count: 0 });
    const ordinaryList = ok(await fixture.request("GET", `/companies/${companyId}/issues?status=blocked`, { boardUserId: userId }));
    expect(ordinaryList).toMatchObject([{ id: root.id, unblockDescriptor: null }]);
  }
});

it("preserves the distinct dependency-only reason in the Blocked projection", async () => {
  const companyId = await fixture.company();
  const manager = await fixture.agent(companyId, "Engineering Manager", "manager");
  const root = await fixture.task(companyId, manager.id, "Wait for the prerequisite");
  const prerequisite = await fixture.task(companyId, manager.id, "Parked prerequisite", { status: "inbox" });
  ok(await fixture.request("PATCH", `/issues/${root.id}`, { body: {
    status: "blocked",
    blockedByIssueIds: [prerequisite.id],
  } }));
  const [detail, rows, count] = await taskReads(companyId, root.id, root.title);
  expect(detail).toMatchObject({ unblockDescriptor: null, blockedBy: [{ id: prerequisite.id }] });
  expect(detail).not.toHaveProperty("blockedInboxAttention");
  expect(rows).toMatchObject([{ id: root.id, blockedInboxAttention: { reason: "blocked_by_assigned_backlog_issue" } }]);
  expect(count).toEqual({ count: 1 });
});
