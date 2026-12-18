import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agentApiKeys, agents, agentWakeupRequests, authUsers, companyMemberships, heartbeatRuns,
  issueAttachments, issueComments, issueRelations, issues, issueThreadInteractions, projects,
} from "@soma-adp/db";
import { createLocalAgentJwt } from "../agent-auth-jwt.js";
import { lockIssueNumberingCompany } from "../services/issue-numbering.js";
import { issueService } from "../services/issues.js";
import { startRunnerApiTestServer } from "./helpers/runner-api-server.js";
import { getEmbeddedPostgresTestSupport } from "./helpers/embedded-postgres.js";

const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("CEO project task changes", () => {
  let server: Awaited<ReturnType<typeof startRunnerApiTestServer>>;
  const originalSecret = process.env.SOMA_ADP_AGENT_JWT_SECRET;
  const originalApiUrl = process.env.PAPERCLIP_API_URL;

  beforeAll(async () => {
    process.env.SOMA_ADP_AGENT_JWT_SECRET = randomUUID();
    server = await startRunnerApiTestServer({
      resolveSession: async (req) => {
        const id = req.header("x-test-user");
        return id ? { user: { id, name: null, email: null }, session: { id: "fixture-session", userId: id } } : null;
      },
    });
    process.env.PAPERCLIP_API_URL = server.apiUrl;
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    if (originalSecret === undefined) delete process.env.SOMA_ADP_AGENT_JWT_SECRET;
    else process.env.SOMA_ADP_AGENT_JWT_SECRET = originalSecret;
    if (originalApiUrl === undefined) delete process.env.PAPERCLIP_API_URL;
    else process.env.PAPERCLIP_API_URL = originalApiUrl;
  });

  async function setup(role: "ceo" | "manager" | "worker" = "ceo", conversation = true) {
    const f = await server.fixture({ conversation, disableWakeOnDemand: true });
    const userId = f.responsibleUserId ?? randomUUID();
    if (!f.responsibleUserId) {
      await addUser(f.companyId, userId);
      await server.db.update(heartbeatRuns).set({ responsibleUserId: userId }).where(eq(heartbeatRuns.id, f.runId));
    } else {
      await server.db.update(companyMemberships).set({ membershipRole: "owner" }).where(and(
        eq(companyMemberships.companyId, f.companyId), eq(companyMemberships.principalId, userId),
      ));
    }
    await server.db.update(agents).set({ role }).where(eq(agents.id, f.agentId));
    const [wake] = await server.db.insert(agentWakeupRequests).values({
      companyId: f.companyId, agentId: f.agentId, source: "on_demand", status: "claimed", runId: f.runId,
      requestedByActorType: "user", requestedByActorId: userId,
    }).returning();
    await server.db.update(heartbeatRuns).set({ wakeupRequestId: wake!.id }).where(eq(heartbeatRuns.id, f.runId));
    const token = createLocalAgentJwt(f.agentId, f.companyId, "paperclip_runner", f.runId, userId)!;
    const agent = { Authorization: `Bearer ${token}` };
    const board = (id = userId) => ({ "x-test-user": id, Origin: server.apiUrl });
    const base = `/api/issues/${f.issueId}`;
    const proposal = `${base}/project-task-changes`;
    const decide = (card: string, decision = "accept", headers: Record<string, string> = board()) =>
      send(`${base}/interactions/${card}/${decision}`, {}, headers);
    return { ...f, userId, agent, board, proposal, decide, base };
  }

  async function addUser(companyId: string, id = randomUUID()) {
    await server.db.insert(authUsers).values({ id, name: "Fixture operator", email: `${id}@fixture.invalid`,
      emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
    await server.db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: id, status: "active", membershipRole: "owner",
    });
    return id;
  }

  async function send(path: string, body: unknown, headers: Record<string, string>, method = "POST") {
    const response = await fetch(server.apiUrl + path, {
      method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  async function addChildren(companyId: string, projectIds: string[], count: number) {
    const parents = await server.db.insert(issues).values(projectIds.map(projectId => ({
      companyId, projectId, identifier: `P-${randomUUID()}`, title: "Synthetic parent", status: "up_next",
    }))).returning();
    const children = await server.db.insert(issues).values(Array.from({ length: count }, (_, index) => {
      const parent = parents[index < 8 ? 0 : 1]!;
      return {
        companyId, parentId: parent.id, projectId: parent.projectId,
        identifier: `SYN-${companyId.slice(0, 8)}-${index + 1}`, title: `Synthetic child ${index + 1}`, status: "up_next" as const,
      };
    })).returning();
    return children.map((task) => ({
      task, change: { action: "promote", issueId: task.id, expectedParentId: task.parentId!, projectId: task.projectId! },
    }));
  }

  it("moves exactly eight tasks in one project and two in another, in place and once", async () => {
    const f = await setup();
    const [secondProject] = await server.db.insert(projects).values({ companyId: f.companyId, name: "Second synthetic project" }).returning();
    const children = await addChildren(f.companyId, [f.projectId, secondProject!.id], 10);
    const first = children[0]!.task;
    const [comment] = await server.db.insert(issueComments).values({
      companyId: f.companyId, issueId: first.id, authorUserId: f.userId, body: "Retained task history",
    }).returning();
    const [attachment] = await server.db.insert(issueAttachments).values({
      companyId: f.companyId, issueId: first.id, assetId: f.artifactId,
    }).returning();
    const [relation] = await server.db.insert(issueRelations).values({
      companyId: f.companyId, issueId: first.id, relatedIssueId: f.blockerId, type: "blocks",
    }).returning();
    const before = await f.snapshot();
    const input = { requestId: randomUUID(), changes: children.map(({ change }) => change) };

    const [firstProposal, duplicate] = await Promise.all([
      f.authority.execute({ tool: "propose_project_task_changes", callId: "moves", arguments: input }),
      send(f.proposal, input, f.agent),
    ]);
    expect(duplicate.status, JSON.stringify(duplicate.body)).toBe(201);
    const card = duplicate.body;
    expect(firstProposal).toMatchObject({ id: card.id });
    expect(card).toMatchObject({ kind: "request_confirmation", status: "pending", addresseeUserId: f.userId,
      effectiveResolverPolicy: "human_only", effectiveResolverPolicySource: "governed_action", continuationPolicy: "none",
      payload: { acceptLabel: "Approve and move 10 tasks" } });
    for (const { task, change } of children) {
      for (const word of [task.identifier, change.issueId, change.expectedParentId, change.projectId]) {
        expect(card.payload.detailsMarkdown).toContain(word);
      }
    }
    expect((await f.snapshot()).issues.map((task) => [task.id, task.parentId]).sort())
      .toEqual(before.issues.map((task) => [task.id, task.parentId]).sort());

    const decisions = await Promise.all([f.decide(card.id), f.decide(card.id)]);
    for (const decision of decisions) {
      expect(decision.status, JSON.stringify(decision.body)).toBe(200);
      expect(decision.body).toMatchObject({ status: "accepted", resolvedByUserId: f.userId,
        result: { projectTaskChangeIssueIds: children.map(({ task }) => task.id) } });
    }
    expect(await send(f.proposal, input, f.agent)).toMatchObject({ status: 201, body: { id: card.id, status: "accepted" } });
    expect(await send(f.proposal, { ...input, changes: input.changes.slice(1) }, f.agent)).toMatchObject({ status: 409 });
    const after = await f.snapshot();
    expect(after.issues).toHaveLength(before.issues.length);
    for (const { task } of children) {
      expect(after.issues.find((row) => row.id === task.id)).toMatchObject({
        parentId: null, identifier: task.identifier, projectId: task.projectId,
        status: "up_next", assigneeAgentId: null, assigneeUserId: null, createdAt: task.createdAt,
      });
    }
    expect(after.comments).toContainEqual(comment);
    expect(await server.db.select().from(issueAttachments).where(eq(issueAttachments.id, attachment!.id))).toEqual([attachment]);
    expect(await server.db.select().from(issueRelations).where(eq(issueRelations.id, relation!.id))).toEqual([relation]);
    const audit = after.activity.filter((entry) => entry.action === "issue.updated" && entry.details?.interactionId === card.id);
    expect(audit).toHaveLength(10);
    expect(audit.every((entry) => entry.actorId === f.userId && entry.agentId === f.agentId)).toBe(true);
  }, 30_000);

  it("commits a promotion-only approval alongside a new child on the card's task", async () => {
    const f = await setup("ceo", false);
    const [promotion] = await addChildren(f.companyId, [f.projectId], 1);
    const proposed = await send(f.proposal, { requestId: randomUUID(), changes: [promotion!.change] }, f.agent);
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const cardId = proposed.body.id;

    let approval: ReturnType<typeof f.decide> | undefined;
    const child = await server.db.transaction(async (tx) => {
      await lockIssueNumberingCompany(tx, f.companyId);
      const [creator] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      approval = f.decide(cardId);

      await expect.poll(async () => {
        const [row] = await server.db.execute<{ waiting: boolean }>(sql`
          select exists (
            select from pg_stat_activity
            where ${creator!.pid}::int = any(pg_blocking_pids(pid))
          ) as waiting
        `);
        return row?.waiting;
      }, { timeout: 5_000 }).toBe(true);

      // Confirm approval is waiting before it reaches the card's task row.
      // Fail immediately if the row is locked, so the fixture never needs a deadlock.
      const [parent] = await tx.select({ id: issues.id }).from(issues)
        .where(eq(issues.id, f.issueId)).for("update", { noWait: true });
      expect(parent?.id).toBe(f.issueId);
      return issueService(server.db).create(f.companyId, {
        title: "New child during approval", parentId: f.issueId, createdByUserId: f.userId,
      }, tx);
    }).finally(async () => { await approval; });

    const accepted = {
      status: 200,
      body: {
        status: "accepted", resolvedByUserId: f.userId,
        result: { projectTaskChangeIssueIds: [promotion!.task.id] },
      },
    };
    expect(await approval).toMatchObject(accepted);
    expect(await f.decide(cardId)).toMatchObject(accepted);

    const after = await f.snapshot();
    expect(after.issues.find(({ id }) => id === child.id)).toMatchObject({
      parentId: f.issueId, projectId: f.projectId,
    });
    expect(after.issues.find(({ id }) => id === promotion!.task.id)).toMatchObject({
      parentId: null, projectId: f.projectId, identifier: promotion!.task.identifier,
    });
    expect(after.activity.filter((entry) =>
      entry.action === "issue.thread_interaction_accepted" && entry.details?.interactionId === cardId,
    )).toHaveLength(1);
  });

  it("creates the approved unassigned drafts with no run, while other resolvers have no effect", async () => {
    const f = await setup("ceo", false);
    const otherUser = await addUser(f.companyId);
    const [p] = await server.db.insert(projects).values({ companyId: f.companyId, name: "Draft destination" }).returning();
    const changes = [
      { action: "create", projectId: f.projectId, title: "First draft", description: "Keep **literal** text." },
      { action: "create", projectId: p!.id, title: "Second draft", description: null },
    ];
    const input = { requestId: randomUUID(), changes };
    const proposed = await send(f.proposal, input, f.agent);
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const card = proposed.body;
    const attention = await fetch(`${server.apiUrl}/api/companies/${f.companyId}/attention?all=true`, { headers: f.board() });
    expect(attention.status).toBe(200);
    const feed = await attention.json();
    expect(feed.items.find((item: { subject: { id: string } }) => item.subject.id === card.id)).toMatchObject({
      decisionVerbs: [], inlineResolvable: false, subject: { href: expect.stringContaining(`#interaction-${card.id}`) },
    });

    const wakes = await server.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, f.companyId));
    expect(card.payload.detailsMarkdown).toContain("Keep **literal** text.");
    expect(await f.decide(card.id, "accept", f.agent)).toMatchObject({ status: 403 });
    expect(await f.decide(card.id, "accept", f.board(otherUser))).toMatchObject({ status: 403 });
    expect(await send(`${f.base}/interactions`, {
      kind: "request_confirmation", payload: card.payload, addresseeUserId: f.userId,
    }, f.agent)).toMatchObject({ status: 422 });
    expect(await send(`${f.base}/interactions/${card.id}/accept`, { rememberAction: true }, f.board()))
      .toMatchObject({ status: 422 });
    expect((await f.snapshot()).issues).toHaveLength(2);

    const approval = await f.decide(card.id);
    expect(approval.status, JSON.stringify(approval.body)).toBe(200);
    const ids = approval.body.result.projectTaskChangeIssueIds as string[];
    expect(new Set(ids).size).toBe(2);
    const rows = (await f.snapshot()).issues;
    expect(rows).toHaveLength(4);
    for (const [index, draft] of changes.entries()) {
      expect(rows.find((row) => row.id === ids[index])).toMatchObject({
        title: draft.title, description: draft.description, projectId: draft.projectId,
        status: "up_next", parentId: null, assigneeAgentId: null, assigneeUserId: null,
        createdByAgentId: f.agentId, responsibleUserId: f.userId, originId: card.id,
      });
    }
    expect(await f.decide(card.id)).toMatchObject({ status: 200, body: { result: { projectTaskChangeIssueIds: ids } } });
    expect(await server.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, f.companyId))).toEqual(wakes);
  }, 30_000);

  it("rolls back earlier draft writes and leaves the decision pending if a later insert fails", async () => {
    const f = await setup();
    const title = "Synthetic forced failure";
    const proposed = await send(f.proposal, { requestId: randomUUID(), changes: [
      { action: "create", title: "First write rolls back", projectId: f.projectId },
      { action: "create", title, projectId: f.projectId },
    ] }, f.agent);
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    // The constraint belongs only to this disposable fixture database.
    await server.db.execute(sql`alter table issues add constraint test_project_task_changes_rollback check (title <> 'Synthetic forced failure')`);
    try {
      expect(await f.decide(proposed.body.id)).toMatchObject({ status: 500 });
      expect((await f.snapshot()).issues).toHaveLength(2);
      const [stored] = await server.db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, proposed.body.id));
      expect(stored).toMatchObject({ status: "pending", result: null });
    } finally {
      await server.db.execute(sql`alter table issues drop constraint test_project_task_changes_rollback`);
    }
    expect(await f.decide(proposed.body.id)).toMatchObject({ status: 200, body: { status: "accepted" } });
    expect((await f.snapshot()).issues).toHaveLength(4);
  });

  it("fails the whole batch when target state drifts and enforces current CEO and board authority", async () => {
    const f = await setup("ceo", false);
    const children = await addChildren(f.companyId, [f.projectId], 2);
    const moves = children.map(({ change }) => change);
    const input = { requestId: randomUUID(), changes: [
      { action: "create", projectId: f.projectId, title: "Never partially created" }, ...moves,
    ] };
    const proposal = await send(f.proposal, input, f.agent);
    expect(proposal.status, JSON.stringify(proposal.body)).toBe(201);
    const card = proposal.body;
    await server.db.update(agents).set({ role: "manager" }).where(eq(agents.id, f.agentId));
    expect(await f.decide(card.id)).toMatchObject({ status: 403 });
    await server.db.update(agents).set({ role: "ceo" }).where(eq(agents.id, f.agentId));
    const member = and(eq(companyMemberships.companyId, f.companyId), eq(companyMemberships.principalId, f.userId));
    await server.db.update(companyMemberships).set({ membershipRole: "viewer" }).where(member);
    expect(await f.decide(card.id)).toMatchObject({ status: 403 });
    await server.db.update(companyMemberships).set({ membershipRole: "owner" }).where(member);
    await server.db.update(issues).set({ title: "Changed since proposal" }).where(eq(issues.id, moves[1]!.issueId));
    expect(await f.decide(card.id)).toMatchObject({ status: 409 });
    expect((await f.snapshot()).issues).toHaveLength(5);
    expect(await server.db.select({ parentId: issues.parentId }).from(issues).where(inArray(issues.id, moves.map(({ issueId }) => issueId))))
      .toEqual(moves.map(({ expectedParentId }) => ({ parentId: expectedParentId })));
    const [stored] = await server.db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, card.id));
    expect(stored).toMatchObject({ status: "pending", result: null });
  });

  it("rejects foreign and armed tasks, invalid sponsors, expired proposals, and declined or withdrawn cards", async () => {
    const f = await setup();
    const [child] = await addChildren(f.companyId, [f.projectId], 1);
    const make = (changes: unknown[]) => send(f.proposal, { requestId: randomUUID(), changes }, f.agent);
    const draft = { action: "create", title: "Unapplied draft", projectId: f.projectId };
    expect(await make([{ ...draft, projectId: f.foreignProjectId }])).toMatchObject({ status: 404 });
    await server.db.update(issues).set({ monitorNextCheckAt: new Date(Date.now() + 60_000) }).where(eq(issues.id, child!.task.id));
    expect(await make([child!.change])).toMatchObject({ status: 409 });
    await server.db.update(agentWakeupRequests).set({ requestedByActorType: "system" }).where(eq(agentWakeupRequests.runId, f.runId));
    expect(await make([draft])).toMatchObject({ status: 403 });
    await server.db.update(agentWakeupRequests).set({ requestedByActorType: "user" }).where(eq(agentWakeupRequests.runId, f.runId));
    const declined = await make([draft]);
    expect(declined.status, JSON.stringify(declined.body)).toBe(201);
    expect(await f.decide(declined.body.id, "reject")).toMatchObject({ status: 200 });
    expect(await f.decide(declined.body.id)).toMatchObject({ status: 409 });
    const withdrawn = await make([draft]);
    expect(withdrawn.status).toBe(201);
    expect(await f.decide(withdrawn.body.id, "withdraw", f.agent)).toMatchObject({ status: 200 });
    expect(await f.decide(withdrawn.body.id)).toMatchObject({ status: 409 });
    const expired = await make([draft]);
    expect(expired.status).toBe(201);
    await server.db.update(issueThreadInteractions).set({ payload: { ...expired.body.payload,
      projectTaskChanges: { ...expired.body.payload.projectTaskChanges, expiresAt: new Date(0).toISOString() },
    } }).where(eq(issueThreadInteractions.id, expired.body.id));
    expect(await f.decide(expired.body.id)).toMatchObject({ status: 409 });
    expect((await f.snapshot()).issues).toHaveLength(4);
  });

  it.each(["manager", "worker"] as const)("blocks %s proposals and agent root creation through HTTP, project MCP, and native create_task", async (role) => {
    const f = await setup(role);
    expect(await send(f.proposal, { requestId: randomUUID(), changes: [
      { action: "create", projectId: f.projectId, title: "Forbidden root" },
    ] }, f.agent)).toMatchObject({ status: 403 });
    const rootPath = `/api/companies/${f.companyId}/issues`;
    expect(await send(rootPath, { projectId: f.projectId, title: "Forbidden root" }, f.agent)).toMatchObject({ status: 403 });
    const mcp = await send("/api/mcp/project-tools", { jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "create_task", arguments: { projectId: f.projectId, title: "Forbidden root", idempotencyKey: "mcp" },
    } }, f.agent);
    expect(mcp).toMatchObject({ status: 200, body: { result: { isError: true } } });
    await expect(f.authority.execute({ tool: "create_task", callId: "root", arguments: {
      projectId: f.projectId, title: "Forbidden root", idempotencyKey: "native",
    } })).rejects.toThrow(/requires a CEO/);
    expect((await f.snapshot()).issues).toHaveLength(2);
  });

  it("contains task-bridge keys and agent routine runs while preserving scoped child and board routine creation", async () => {
    const f = await setup("manager", false);
    const key = randomUUID();
    await server.db.insert(agentApiKeys).values({
      companyId: f.companyId, agentId: f.agentId, name: "Fixture bridge",
      keyHash: createHash("sha256").update(key).digest("hex"), responsibleUserId: f.userId,
      scopeConfig: { kind: "task_bridge", projectIds: [f.projectId], parentIssueIds: [f.issueId], allowedAssigneeAgentIds: [f.agentId] },
    });
    const bridge = { Authorization: `Bearer ${key}` };
    const taskPath = `/api/companies/${f.companyId}/issues`;
    const draft = { title: "Bridge fixture", projectId: f.projectId };
    expect(await send(taskPath, draft, bridge)).toMatchObject({ status: 403 });
    await server.db.update(issues).set({ projectId: null, projectWorkspaceId: null }).where(eq(issues.id, f.issueId));
    const child = await send(taskPath, { title: draft.title, parentId: f.issueId }, bridge);
    expect(child.status, JSON.stringify(child.body)).toBe(201);
    expect(child.body.parentId).toBe(f.issueId);

    const routinePath = `/api/companies/${f.companyId}/routines`;
    const template = { title: "Independent routine", projectId: f.projectId, assigneeAgentId: f.agentId };
    expect(await send(routinePath, template, f.agent)).toMatchObject({ status: 403 });
    const configured = await send(routinePath, template, f.board());
    expect(configured.status, JSON.stringify(configured.body)).toBe(201);
    const runPath = `/api/routines/${configured.body.id}/run`;
    expect(await send(runPath, {}, f.agent)).toMatchObject({ status: 403 });
    const run = await send(runPath, {}, f.board());
    expect(run.status, JSON.stringify(run.body)).toBe(202);
    expect((await f.snapshot()).issues.some((task) => task.parentId === null && task.originKind === "routine_execution")).toBe(true);
  });

  it("enforces the assigned project through board, scoped agent REST, and native Runner", async () => {
    const f = await setup("manager", false);
    const [otherProject] = await server.db.insert(projects).values({ companyId: f.companyId, name: "Other project" }).returning();
    const tasks = `/api/companies/${f.companyId}/issues`;
    const children = `${f.base}/children`;
    const createRoot = async (title: string, projectId?: string) => {
      const result = await send(tasks, { title, projectId }, f.board());
      expect(result).toMatchObject({ status: 201, body: { parentId: null, projectId: projectId ?? null } });
      return result.body.id as string;
    };
    const root = await createRoot("Same-project root", f.projectId);
    const otherRoot = await createRoot("Other root", otherProject!.id);
    const projectless = await createRoot("Projectless root");

    for (const [index, projectId] of [undefined, f.projectId, f.projectId.toUpperCase()].entries()) {
      expect(await send(tasks, { title: `Board child ${index}`, parentId: root, projectId }, f.board()))
        .toMatchObject({ status: 201, body: { parentId: root, projectId: f.projectId } });
    }
    for (const [index, projectId] of [undefined, null].entries()) {
      expect(await send(tasks, { title: `Projectless child ${index}`, parentId: projectless, projectId }, f.board()))
        .toMatchObject({ status: 201, body: { parentId: projectless, projectId: null } });
    }
    const native = (key: string, projectId?: string | null) => f.authority.execute({
      tool: "create_task", callId: key, arguments: {
        title: `Native child ${key}`, idempotencyKey: key, ...(projectId !== undefined ? { projectId } : {}),
      },
    });
    await expect(native("inherit")).resolves.toMatchObject({ task: { parentId: f.issueId } });
    await expect(native("same", f.projectId)).resolves.toMatchObject({ task: { parentId: f.issueId } });
    const manager = await send(children, { title: "Manager child" }, f.agent);
    expect(manager).toMatchObject({ status: 201, body: { parentId: f.issueId, projectId: f.projectId } });
    const path = `/api/issues/${manager.body.id}`;
    expect(await send(path, { parentId: root }, f.board(), "PATCH")).toMatchObject({
      status: 200, body: { id: manager.body.id, parentId: root, projectId: f.projectId },
    });

    const [foreignIssue] = await server.db.insert(issues).values({
      companyId: f.foreignCompanyId, projectId: f.foreignProjectId, title: "Foreign parent",
    }).returning();
    const snapshot = async () => ({
      issues: (await f.snapshot()).issues.sort((a, b) => a.id.localeCompare(b.id)),
      runs: await server.db.select().from(heartbeatRuns).where(eq(heartbeatRuns.companyId, f.companyId)),
      wakes: await server.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, f.companyId)),
    });
    const state = await snapshot();
    for (const projectId of [null, otherProject!.id]) {
      expect(await send(tasks, { title: "Rejected board child", parentId: root, projectId }, f.board()))
        .toMatchObject({ status: 422 });
      expect(await send(children, { title: "Rejected agent child", projectId }, f.agent))
        .toMatchObject({ status: 422 });
      await expect(native(`rejected-${projectId}`, projectId)).rejects.toThrow(/parent's project/);
    }
    expect(await send(tasks, { title: "Rejected projectless child", parentId: projectless, projectId: f.projectId }, f.board()))
      .toMatchObject({ status: 422 });
    expect(await send(path, { parentId: otherRoot, projectId: otherProject!.id }, f.board(), "PATCH"))
      .toMatchObject({ status: 422 });
    expect(await send(path, { parentId: foreignIssue!.id }, f.board(), "PATCH")).toMatchObject({ status: 404 });
    expect(await send(path, { projectId: null }, f.board(), "PATCH")).toMatchObject({ status: 422 });
    expect(await send(`/api/issues/${root}`, { projectId: otherProject!.id }, f.board(), "PATCH"))
      .toMatchObject({ status: 422, body: { details: { code: "issue_child_project_mismatch" } } });
    expect(await snapshot()).toEqual(state);
  });

  it("preserves board create and move, and ordinary manager delegation", async () => {
    const f = await setup("manager", false);
    const root = await send(`/api/companies/${f.companyId}/issues`, { projectId: f.projectId, title: "Board root" }, f.board());
    expect(root.status, JSON.stringify(root.body)).toBe(201);
    const child = await send(`${f.base}/children`, { title: "Manager child" }, f.agent);
    expect(child.status, JSON.stringify(child.body)).toBe(201);
    expect(child.body.parentId).toBe(f.issueId);
    const path = `/api/issues/${child.body.id}`;
    expect(await send(path, { parentId: null }, f.agent, "PATCH")).toMatchObject({ status: 403 });
    expect(await send(path, { parentId: root.body.id }, f.board(), "PATCH")).toMatchObject({
      status: 200, body: { parentId: root.body.id },
    });
  });
});
