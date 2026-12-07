import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { once } from "node:events";
import express from "express";
import request from "supertest";
import WebSocket from "ws";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workspaceOperations, agents, approvals, assets, chatEndpoints, chatExternalPrincipals, chatConversations, chatIdentityLinks, chatDeliveries, toolApplications, toolConnections, executionWorkspaces, authUsers, companies, companyMemberships, createDb, heartbeatRuns, issueAccessGrants, issues, projectAccessMembers, projects, startEmbeddedPostgresTestDatabase } from "@paperclipai/db";
import type { AuthorizationActor } from "../services/authorization.js";

import { canActorReadWorkspaceOperation } from "../services/heartbeat-run-privacy.js";

// Production regressions and the approved downward-only sharing contract.
describe("private task production review", () => {
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    process.env.PAPERCLIP_ISSUE_PRIVACY_MODE = "enforce";
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-private-review-");
    db = createDb(tempDb.connectionString);
    // Load the current route dependency graph during setup, outside assertion timeouts.
    await Promise.all([import("../routes/issues.js"), import("../routes/projects.js")]);
  }, 120_000);
  afterAll(async () => { await tempDb?.cleanup(); });

  async function fixture() {
    const [company] = await db.insert(companies).values({ name: randomUUID(), issuePrefix: `T${randomUUID().slice(0, 5)}` }).returning();
    const owner = randomUUID(), outsider = randomUUID();
    await db.insert(authUsers).values([owner, outsider].map(id => ({ id, name: id, email: `${id}@example.test`, createdAt: new Date(), updatedAt: new Date() })));
    await db.insert(companyMemberships).values([owner, outsider].map(principalId => ({ companyId: company.id, principalType: "user", principalId, status: "active", membershipRole: "operator" })));
    const [agent] = await db.insert(agents).values({ companyId: company.id, name: "Shared agent", role: "engineer", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    const actor = (userId: string): AuthorizationActor => ({ type: "board", userId, source: "session", companyIds: [company.id] });
    return { company, owner, outsider, agent, actor };
  }

  it("binds native runs and keeps missing-task history fail closed", async () => {
    const f = await fixture();
    const [task] = await db.insert(issues).values({ companyId: f.company.id, title: "Private", visibility: "private", responsibleUserId: f.owner }).returning();
    const [run] = await db.insert(heartbeatRuns).values({ companyId: f.company.id, agentId: f.agent.id, invocationSource: "on_demand", status: "succeeded", nativeIssueId: task.id }).returning();
    expect(run).toMatchObject({ scopeKind: "issue", issueId: task.id });
    await db.update(heartbeatRuns).set({ contextSnapshot: {}, scopeKind: "company" }).where(eq(heartbeatRuns.id, run.id));
    expect(await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, run.id))).toMatchObject([{ scopeKind: "issue", issueId: task.id }]);
    const [orphan] = await db.insert(heartbeatRuns).values({ companyId: f.company.id, agentId: f.agent.id, invocationSource: "on_demand", status: "succeeded", contextSnapshot: { issueId: randomUUID() } }).returning();
    expect(orphan).toMatchObject({ scopeKind: "issue", issueId: null });
  });

  it("protects attachment assets even after their attachment or task is deleted", async () => {
    const f = await fixture();
    const [task] = await db.insert(issues).values({ companyId: f.company.id, title: "Private", visibility: "private", responsibleUserId: f.owner }).returning();
    const [asset] = await db.insert(assets).values({ companyId: f.company.id, provider: "local_disk", objectKey: `${f.company.id}/issues/${task.id}/file.txt`, contentType: "text/plain", byteSize: 6, sha256: "test" }).returning();
    const { assetRoutes } = await import("../routes/assets.js");
    const appFor = (userId: string) => {
      const app = express();
      app.use((req, _res, next) => { req.actor = f.actor(userId) as Express.Request["actor"]; next(); });
      app.use("/api", assetRoutes(db, { getObject: async () => ({ stream: Readable.from("SECRET"), contentLength: 6 }) } as any));
      return app;
    };
    await request(appFor(f.owner)).get(`/api/assets/${asset.id}/content`).expect(200, "SECRET");
    await request(appFor(f.outsider)).get(`/api/assets/${asset.id}/content`).expect(200, "SECRET");
    await db.delete(issues).where(eq(issues.id, task.id));
    await request(appFor(f.owner)).get(`/api/assets/${asset.id}/content`).expect(404);
  });

});
