import { randomUUID } from "node:crypto";
import express from "express";
import { and, eq } from "drizzle-orm";
import {
  agents, companies, companyMemberships, companySkillPolicies, createDb, heartbeatRuns,
  issueAgentRolePins, issues, principalPermissionGrants,
} from "@soma-adp/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEmbeddedPostgresTestDatabase, getEmbeddedPostgresTestSupport } from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/error-handler.js";
import { companyRoutes } from "../routes/companies.js";
import { listAgentRoles, loadActorRolePin } from "../services/agent-roles.js";
import { createAgentLifecycle } from "../services/agent-lifecycle.js";
import { authorizationService, boardApprovedAgentMutationScope, type AuthorizationActor } from "../services/authorization.js";
import { companySkillPolicyService } from "../services/company-skill-policy.js";
import { issueService } from "../services/issues.js";
import { resolveAndRetainRunTrustPreset } from "../services/run-trust-preset.js";

const support = await getEmbeddedPostgresTestSupport();

describe.skipIf(!support.supported)("Agent Roles with persisted task identity", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-agent-role-pins-");
    db = createDb(database.connectionString);
  }, 90_000);
  afterAll(async () => {
    await database?.cleanup();
  }, 60_000);

  async function company() {
    const id = randomUUID();
    await db.insert(companies).values({ id, name: id, issuePrefix: id.slice(0, 8) });
    return id;
  }

  async function agent(companyId: string, role: string, options: {
    permissions?: Record<string, unknown>; reportsTo?: string; activeMembership?: boolean;
  } = {}) {
    const { activeMembership, ...config } = options;
    const [row] = await db.insert(agents).values({ companyId, role, name: randomUUID(), ...config }).returning();
    if (activeMembership) {
      await db.insert(companyMemberships).values({ companyId, principalType: "agent", principalId: row.id, status: "active" });
    }
    return row.id;
  }

  const getPin = (issueId: string) => db.select().from(issueAgentRolePins)
    .where(eq(issueAgentRolePins.issueId, issueId)).then(rows => rows[0] ?? null);

  const task = (companyId: string, assigneeAgentId?: string) => issueService(db).create(companyId, {
    title: randomUUID(), status: "up_next", assigneeAgentId,
  });

  async function run(companyId: string, agentId: string, issueId: string): Promise<AuthorizationActor> {
    const [row] = await db.insert(heartbeatRuns).values({
      companyId, agentId, issueId, scopeKind: "issue", status: "running", contextSnapshot: { issueId },
    }).returning({ id: heartbeatRuns.id });
    return { type: "agent", source: "agent_jwt", companyId, agentId, runId: row.id };
  }

  it("reports matching relative scopes, policy conflicts, missing baselines, and reporting fixes", async () => {
    const companyId = await company();
    const managerA = await agent(companyId, "manager", { activeMembership: true });
    const managerB = await agent(companyId, "manager", { activeMembership: true });
    const worker = await agent(companyId, "worker");
    for (const principalId of [managerA, managerB]) {
      await db.insert(principalPermissionGrants).values({
        companyId, principalType: "agent", principalId,
        permissionKey: "tasks:assign_scope", scope: { subtreeRootAgentId: principalId },
      });
    }
    const roles = () => listAgentRoles(db, companyId);
    const initial = await roles();
    expect(initial.find(role => role.role === "manager")).toMatchObject({
      baseline: { canDelegate: true, grants: [{ permissionKey: "tasks:assign_scope", selfSubtree: true, scope: {} }] },
      members: expect.arrayContaining([expect.objectContaining({ id: managerA, reportingMismatch: { expected: "ceo", current: null } })]),
    });
    expect(initial.find(role => role.role === "worker")?.members).toEqual([
      expect.objectContaining({ id: worker, reportingMismatch: { expected: "manager", current: null } }),
    ]);
    expect(initial.find(role => role.role === "ceo")).toMatchObject({ members: [], conflicts: [], baseline: null });

    // This is an absolute reference to the other manager, not B's self scope.
    await db.update(principalPermissionGrants).set({ scope: { subtreeRootAgentId: managerA } })
      .where(and(eq(principalPermissionGrants.companyId, companyId), eq(principalPermissionGrants.principalId, managerB)));
    await db.update(agents).set({ permissions: { canCreateAgents: true, canCreateSkills: false } }).where(eq(agents.id, managerB));
    expect((await roles()).find(role => role.role === "manager")).toMatchObject({
      baseline: null, conflicts: ["delegation", "hiring", "skills"],
    });
    const conflictTask = await task(companyId, managerA);
    expect(await getPin(conflictTask.id)).toBeNull();
    const actor = await run(companyId, managerA, conflictTask.id);
    const decision = () => authorizationService(db).decide({ actor, action: "tasks:assign",
      resource: { type: "issue", companyId, assigneeAgentId: worker } });
    expect(await decision()).toMatchObject({ allowed: true });
    await db.update(agents).set({ role: "advisor" }).where(eq(agents.id, managerA));
    expect(await decision()).toMatchObject({ allowed: false });
  });

  it("only serves role settings to a board actor in the company, via GET", async () => {
    const companyId = await company();
    const otherCompanyId = await company();
    await agent(companyId, "worker", { permissions: { canCreateAgents: false } });
    const app = express();
    app.use((req, _res, next) => {
      req.actor = req.header("x-fixture-agent") ? {
        type: "agent", source: "agent_key", companyId, agentId: randomUUID(),
      } : {
        type: "board", source: "session", userId: "operator", companyIds: [companyId],
      };
      next();
    });
    app.use("/api/companies", companyRoutes(db));
    app.use(errorHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test server address");
    const url = (id: string) => `http://127.0.0.1:${address.port}/api/companies/${id}/agent-roles`;
    try {
      const response = await fetch(url(companyId));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(await listAgentRoles(db, companyId));
      expect((await fetch(url(otherCompanyId))).status).toBe(403);
      expect((await fetch(url(companyId), { headers: { "x-fixture-agent": "true" } })).status).toBe(403);
      expect((await fetch(url(companyId), { method: "PATCH" })).status).toBe(404);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  it("settles assignment once across concurrent update and checkout, and never backfills old work", async () => {
    const companyId = await company();
    const first = await agent(companyId, "worker");
    const second = await agent(companyId, "worker");
    const fresh = await task(companyId);
    const svc = issueService(db);
    const winners = await Promise.allSettled([
      svc.update(fresh.id, { assigneeAgentId: first }),
      svc.checkout(fresh.id, second, ["up_next"], null),
    ]);
    expect(winners.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    const current = await svc.getById(fresh.id);
    expect(await getPin(fresh.id)).toMatchObject({ agentId: current?.assigneeAgentId, snapshot: { role: "worker" } });
    const settled = await getPin(fresh.id);
    await svc.update(fresh.id, { assigneeAgentId: current!.assigneeAgentId });
    expect(await getPin(fresh.id)).toEqual(settled);

    const [oldTask] = await db.insert(issues).values({ companyId, title: "Old", status: "up_next" }).returning();
    await svc.update(oldTask.id, { assigneeAgentId: first });
    expect(await getPin(oldTask.id)).toBeNull();

    const conversation = { title: "Chat", assigneeAgentId: first, conversationAgentId: first,
      conversationState: "waiting" as const, status: "ready_for_review" as const };
    const legacyInput = { ...conversation, conversationUserId: "someone-else" };
    const [legacyChat] = await db.insert(issues).values({ ...legacyInput, companyId }).returning();
    expect((await svc.create(companyId, legacyInput)).id).toBe(legacyChat.id);
    expect(await getPin(legacyChat.id)).toBeNull();

    const inputs = { ...conversation, conversationUserId: "chat-owner" };
    const chats = await Promise.all([svc.create(companyId, inputs), svc.create(companyId, inputs)]);
    expect(chats[0].id).toBe(chats[1].id);
    expect(await getPin(chats[0].id)).toMatchObject({ agentId: first, snapshot: { role: "worker" } });
  });

  it("retains role decisions in a signed task context through promotion and demotion", async () => {
    const companyId = await company();
    const manager = await agent(companyId, "manager", { permissions: { canCreateAgents: true } });
    const worker = await agent(companyId, "worker", { permissions: { canCreateSkills: false } });
    const ceo = await agent(companyId, "ceo");
    const managerTask = await task(companyId, manager);
    const workerTask = await task(companyId, worker);
    const managerActor = await run(companyId, manager, managerTask.id);
    const workerActor = await run(companyId, worker, workerTask.id);
    const ceoActor = await run(companyId, ceo, (await task(companyId, ceo)).id);
    const service = authorizationService(db);
    const resource = { type: "company" as const, companyId };
    const target = { type: "issue" as const, companyId, assigneeAgentId: worker };
    const board: AuthorizationActor = { type: "board", source: "local_implicit" };
    const assign = (actor: AuthorizationActor) => service.decide({
      actor, action: "tasks:assign", resource: target, scope: { assigneeAgentId: worker },
    });
    const hire = (actor: AuthorizationActor, scope?: Record<string, unknown>) => service.decide({
      actor, action: "agents:create", resource, scope,
    });
    expect(await assign(managerActor)).toMatchObject({ allowed: true });
    expect(await assign(workerActor)).toMatchObject({ allowed: false });
    expect(await assign(ceoActor)).toMatchObject({ allowed: true });
    expect(await assign(board)).toMatchObject({ allowed: true });
    expect(await hire(board)).toMatchObject({ allowed: true });
    expect(await hire(managerActor)).toMatchObject({ allowed: false });
    expect(await hire(managerActor, {})).toMatchObject({ allowed: false });
    expect(await hire(managerActor, boardApprovedAgentMutationScope)).toMatchObject({ allowed: true });

    await db.update(agents).set({ role: "advisor", permissions: { canCreateAgents: false } }).where(eq(agents.id, manager));
    await db.update(agents).set({ role: "manager" }).where(eq(agents.id, worker));
    expect(await assign(await run(companyId, manager, managerTask.id))).toMatchObject({ allowed: true });
    expect(await assign(await run(companyId, worker, workerTask.id))).toMatchObject({ allowed: false });
    expect(await assign(await run(companyId, manager, (await task(companyId, manager)).id))).toMatchObject({ allowed: false });
    expect(await assign(await run(companyId, worker, (await task(companyId, worker)).id))).toMatchObject({ allowed: true });
    expect(await assign({ ...managerActor, source: "agent_key" })).toMatchObject({ allowed: false });
    expect(await loadActorRolePin(db, { ...managerActor, runId: workerActor.runId })).toBeNull();
    expect(await loadActorRolePin(db, { ...managerActor, runId: "arbitrary" })).toBeNull();

    const [currentManager] = await db.select().from(agents).where(eq(agents.id, manager));
    expect(await service.hasLegacyAgentCreatorCapability(managerActor, currentManager)).toBe(true);
    expect(await service.hasLegacyAgentCreatorCapability({ ...managerActor, source: "agent_key" }, currentManager)).toBe(false);
    const [currentCeo] = await db.update(agents).set({ role: "advisor" }).where(eq(agents.id, ceo)).returning();
    expect(await service.hasLegacyAgentCreatorCapability(ceoActor, currentCeo, { allowCeo: true })).toBe(true);
    expect(await service.hasLegacyAgentCreatorCapability({ ...ceoActor, source: "agent_key" }, currentCeo, { allowCeo: true })).toBe(false);
    const [promotedCeo] = await db.update(agents).set({ role: "ceo" }).where(eq(agents.id, worker)).returning();
    expect(await service.hasLegacyAgentCreatorCapability(workerActor, promotedCeo, { allowCeo: true })).toBe(false);
    expect(await service.hasLegacyAgentCreatorCapability({ ...workerActor, source: "agent_key" }, promotedCeo, { allowCeo: true })).toBe(true);
    expect(await hire(managerActor)).toMatchObject({ allowed: false });
  });

  it("preserves a historical specialty pin after its agent becomes a Manager", async () => {
    const companyId = await company();
    const manager = await agent(companyId, "manager", { activeMembership: true });
    const worker = await agent(companyId, "worker", { reportsTo: manager });
    const existingTask = await task(companyId, manager);
    await db.update(issueAgentRolePins).set({
      snapshot: {
        version: 1, role: "engineer", canDelegate: false, canCreateAgents: false,
        canCreateSkills: false, policy: {}, grants: [], trustPreset: "standard",
      },
    }).where(eq(issueAgentRolePins.issueId, existingTask.id));

    const actor = await run(companyId, manager, existingTask.id);
    expect(await loadActorRolePin(db, actor)).toMatchObject({ role: "engineer", canDelegate: false });
    const assign = (acting: AuthorizationActor) => authorizationService(db).decide({
      actor: acting, action: "tasks:assign",
      resource: { type: "issue", companyId, assigneeAgentId: worker },
      scope: { assigneeAgentId: worker },
    });
    expect(await assign(actor)).toMatchObject({ allowed: false });
    const newTask = await task(companyId, manager);
    expect(await assign(await run(companyId, manager, newTask.id))).toMatchObject({ allowed: true });
  });

  it("keeps target policy, scope, membership, and verified external intake live", async () => {
    const companyId = await company();
    const manager = await agent(companyId, "manager", { activeMembership: true });
    const peer = await agent(companyId, "manager", { activeMembership: true });
    const policy = { authorizationPolicy: { assignmentPolicy: { mode: "protected" } } };
    const report = await agent(companyId, "worker", { reportsTo: manager, permissions: policy });
    const outside = await agent(companyId, "worker", { reportsTo: peer, permissions: policy });
    for (const principalId of [manager, peer]) {
      await db.insert(principalPermissionGrants).values({
        companyId, principalType: "agent", principalId, permissionKey: "tasks:assign_scope", scope: { subtreeRootAgentId: principalId },
      });
    }
    const actor = await run(companyId, manager, (await task(companyId, manager)).id);
    const svc = authorizationService(db);
    const assign = (assigneeAgentId: string) => svc.decide({ actor, action: "tasks:assign",
      resource: { type: "issue", companyId, assigneeAgentId }, scope: { assigneeAgentId },
    });
    expect(await assign(report)).toMatchObject({ allowed: true });
    expect(await assign(outside)).toMatchObject({ allowed: false });
    await db.update(agents).set({ reportsTo: peer }).where(eq(agents.id, report));
    expect(await assign(report)).toMatchObject({ allowed: false });
    await db.update(agents).set({ reportsTo: manager }).where(eq(agents.id, report));
    await db.update(companyMemberships).set({ status: "suspended" }).where(eq(companyMemberships.principalId, manager));
    expect(await assign(report)).toMatchObject({ allowed: false });

    const external = await agent(companyId, "worker");
    expect(await svc.decideBoundExternalSelfIntake({ companyId, agentId: external, projectId: null })).toMatchObject({ allowed: true });
    expect(await svc.decide({ actor: { type: "agent", source: "agent_key", companyId, agentId: external },
      action: "tasks:assign", resource: { type: "issue", companyId, assigneeAgentId: external } })).toMatchObject({ allowed: false });
  });

  it("uses retained role subjects for skill policy and preserves low-trust confinement at admission", async () => {
    const companyId = await company();
    const standard = await agent(companyId, "worker", { activeMembership: true, permissions: { canCreateSkills: false } });
    const lowIssueId = randomUUID();
    const low = await agent(companyId, "advisor", { permissions: {
      authorizationPolicy: { trustBoundary: {
        mode: "low_trust_review", companyId, issueIds: [lowIssueId], allowedToolClasses: [], allowedSecretBindingIds: [],
      } },
    } });
    const normalTask = await task(companyId, standard);
    const lowTask = await issueService(db).create(companyId, {
      id: lowIssueId, title: "Contained", status: "up_next", assigneeAgentId: low,
    });
    await db.insert(companySkillPolicies).values({
      companyId, revision: 1, defaultEffect: "deny",
      rules: [{ id: "workers-import", priority: 0, effect: "allow",
        subject: { type: "roles", roles: ["worker"] }, actions: ["skills.import"] }],
    });
    const standardActor = await run(companyId, standard, normalTask.id);
    const lowActor = await run(companyId, low, lowTask.id);
    await db.update(agents).set({ role: "advisor" }).where(eq(agents.id, standard));
    await db.update(agents).set({ role: "worker", permissions: {} }).where(eq(agents.id, low));
    const skills = companySkillPolicyService(db);
    const skillInput = { companyId, principal: await skills.resolveAgentPrincipal(companyId, standard), action: "skills.import" as const };
    expect((await loadActorRolePin(db, standardActor))?.canCreateSkills).toBe(false);
    expect(await skills.evaluateForActor(skillInput, standardActor)).toMatchObject({ allowed: true, matchedRuleId: "workers-import" });
    expect(await skills.evaluateForActor(skillInput, { ...standardActor, source: "agent_key" })).toMatchObject({ allowed: false });
    const platform = authorizationService(db);
    const resource = { type: "company" as const, companyId };
    expect(await platform.decide({ actor: standardActor, action: "skill_config:update", resource })).toMatchObject({
      allowed: false, reason: "deny_no_grant",
    });
    const retained = await resolveAndRetainRunTrustPreset(db, {
      companyId, agentId: low, runId: lowActor.runId!, agent: { companyId, permissions: {} }, issue: lowTask,
    });
    expect(retained.trustPreset).toMatchObject({ kind: "low_trust_review", boundary: { allowedToolClasses: [], allowedSecretBindingIds: [] } });
    expect(retained.assignedRole).toEqual({ role: "advisor", canDelegate: false, canCreateAgents: false, canCreateSkills: true });
    expect(await platform.decide({ actor: lowActor, action: "skill_config:update", resource })).toMatchObject({ allowed: false, reason: "deny_low_trust_boundary" });
    expect(await platform.decide({ actor: lowActor, action: "agents:create", resource,
      scope: boardApprovedAgentMutationScope })).toMatchObject({ allowed: false });
  });

  it("automatically inherits safe defaults for a newly hired agent", async () => {
    const companyId = await company();
    const manager = await agent(companyId, "manager");
    const existing = await agent(companyId, "worker", { activeMembership: true, reportsTo: manager,
      permissions: { canCreateAgents: false, canCreateSkills: false } });
    const hire = await createAgentLifecycle(db).requestHire(companyId, {
      name: "New operator", role: "worker", reportsTo: manager, adapterType: "process", status: "idle",
    }, { runnerResolved: true, companyAccess: { grantedByUserId: null } });
    expect(hire.permissions).toMatchObject({ canCreateAgents: false, canCreateSkills: false });
    const roles = await listAgentRoles(db, companyId);
    expect(roles.find(role => role.role === "worker")).toMatchObject({
      baseline: { canCreateAgents: false, canCreateSkills: false, grants: [] },
      members: expect.arrayContaining([expect.objectContaining({ id: existing }), expect.objectContaining({ id: hire.id })]),
    });
  });

  it("applies omitted settings after setup or approval and preserves explicit hire permissions", async () => {
    const companyId = await company();
    await agent(companyId, "worker", { permissions: { canCreateAgents: false, canCreateSkills: false } });
    const lifecycle = createAgentLifecycle(db);
    const config = { name: "Candidate", role: "worker", adapterType: "process", status: "idle" };
    const staged = await lifecycle.requestHire(companyId, config, { setupOnly: true, runnerResolved: true });
    const ready = await lifecycle.requestHire(companyId, config, { setupAgentId: staged.id, runnerResolved: true });
    expect(ready.permissions).toMatchObject({ canCreateAgents: false, canCreateSkills: false });
    expect((await db.select({ permissions: agents.permissions }).from(agents).where(eq(agents.id, ready.id)))[0].permissions)
      .toEqual(ready.permissions);

    const pending = { ...config, status: "pending_approval" };
    const candidate = await lifecycle.requestHire(companyId, pending, { runnerResolved: true });
    expect((await lifecycle.approveHire(candidate.id))?.agent?.permissions)
      .toMatchObject({ canCreateAgents: false, canCreateSkills: false });
    const explicit = await lifecycle.requestHire(companyId, { ...pending,
      permissions: { canCreateAgents: true, canCreateSkills: true } }, { runnerResolved: true });
    expect((await lifecycle.approveHire(explicit.id))?.agent?.permissions)
      .toMatchObject({ canCreateAgents: true, canCreateSkills: true });
  });
});
