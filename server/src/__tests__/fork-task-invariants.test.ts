import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { authUsers, companyMemberships, issues, projects } from "@soma-adp/db";
import request from "supertest";
import { expect, it } from "vitest";
import { issueRoutes } from "../routes/issues.js";
import { projectRoutes } from "../routes/projects.js";
import { authorizationService } from "../services/authorization.js";
import { canActorReadHeartbeatRun } from "../services/heartbeat-run-privacy.js";
import { issueService } from "../services/issues.js";
import {
  describeEmbeddedPostgres,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

describeEmbeddedPostgres("Paperclip fork task invariants", () => {
  const ctx = useEmbeddedPostgres("paperclip-fork-invariants-");

  it("accepts one initial claim and rejects owner changes across the route, service, checkout and SQL", async () => {
    const { companyId, userId, actor } = await seedCompanyWithBoardAccess(ctx.db, "Fixed ownership");
    const [task] = await ctx.db.insert(issues).values({ companyId, title: "Original task", status: "up_next" }).returning();
    const service = issueService(ctx.db);
    const claims = await Promise.allSettled([
      service.update(task.id, { assigneeUserId: userId }),
      service.update(task.id, { assigneeUserId: `second-${randomUUID()}` }),
    ]);
    expect(claims.map(claim => claim.status).sort()).toEqual(["fulfilled", "rejected"]);
    const original = await service.getById(task.id);
    expect(original?.assigneeUserId).toBeTruthy();

    const app = routeApp(ctx.db, actor, issueRoutes);
    await request(app).patch(`/api/issues/${task.id}`).send({ assigneeUserId: null }).expect(400);
    await expect(service.update(task.id, { assigneeUserId: null })).rejects.toMatchObject({ status: 409 });
    await expect(service.checkout(task.id, randomUUID(), ["up_next"], null)).rejects.toMatchObject({ status: 409 });
    await expect(ctx.db.update(issues).set({ assigneeUserId: null }).where(eq(issues.id, task.id))).rejects.toBeDefined();
    expect((await service.getById(task.id))?.assigneeUserId).toBe(original?.assigneeUserId);
  });

  it("opens historical private tasks, projects and their run history within the company", async () => {
    const owner = await seedCompanyWithBoardAccess(ctx.db, "Company-wide visibility");
    const outsider = await seedCompanyWithBoardAccess(ctx.db, "Another company");
    const memberId = `member-${randomUUID()}`;
    const now = new Date();
    await ctx.db.insert(authUsers).values({
      id: memberId, name: "Member", email: `${memberId}@example.test`, createdAt: now, updatedAt: now,
    });
    await ctx.db.insert(companyMemberships).values({
      companyId: owner.companyId, principalId: memberId, principalType: "user", membershipRole: "operator", status: "active",
    });
    const member = {
      ...owner.actor, userId: memberId, isInstanceAdmin: false,
      memberships: [{ companyId: owner.companyId, membershipRole: "operator", status: "active" }],
    };
    const [project] = await ctx.db.insert(projects).values({
      companyId: owner.companyId, name: "Former private project", visibility: "private",
    }).returning();
    const [task] = await ctx.db.insert(issues).values({
      companyId: owner.companyId, projectId: project.id, title: "Former private task",
      visibility: "private", createdByUserId: owner.userId, responsibleUserId: owner.userId,
    }).returning();
    const memberApp = routeApp(ctx.db, member, issueRoutes, projectRoutes);
    await request(memberApp).get(`/api/issues/${task.id}`).expect(200);
    await request(memberApp).get(`/api/projects/${project.id}`).expect(200);
    await request(memberApp).get(`/api/issues/${task.id}/access-grants`).expect(404);
    await request(memberApp).get(`/api/projects/${project.id}/access-members`).expect(404);
    await request(memberApp).patch(`/api/issues/${task.id}`).send({ visibility: "private" }).expect(400);

    const outsiderApp = routeApp(ctx.db, outsider.actor, issueRoutes, projectRoutes);
    await request(outsiderApp).get(`/api/issues/${task.id}`).expect(404);
    await request(outsiderApp).get(`/api/projects/${project.id}`).expect(404);
    const access = authorizationService(ctx.db);
    const run = { companyId: owner.companyId, issueId: task.id, scopeKind: "issue" } as const;
    expect(await canActorReadHeartbeatRun(ctx.db, access, member, run)).toBe(true);
    expect(await canActorReadHeartbeatRun(ctx.db, access, outsider.actor, run)).toBe(false);
  });

  it("rejects making a task the child of its own descendant", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Acyclic task tree");
    const [parent] = await ctx.db.insert(issues).values({ companyId, title: "Parent" }).returning();
    const [child] = await ctx.db.insert(issues).values({
      companyId, title: "Child", parentId: parent.id,
    }).returning();
    await expect(issueService(ctx.db).update(parent.id, { parentId: child.id })).rejects.toMatchObject({ status: 422 });
  });
});
