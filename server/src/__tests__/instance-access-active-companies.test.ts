import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { authUsers, companies, companyMemberships, createDb } from "@paperclipai/db";
import { accessRoutes } from "../routes/access.js";
import { errorHandler } from "../middleware/index.js";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: ReturnType<typeof createDb>; let app: express.Express;
const userId = randomUUID();
const activeId = randomUUID(), archivedId = randomUUID(), pausedId = randomUUID(), historicalId = randomUUID();
beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("instance-access-active-"); db = createDb(database.connectionString);
  await db.insert(authUsers).values({ id: userId, name: "Fixture", email: `${userId}@example.invalid`, createdAt: new Date(), updatedAt: new Date() });
  await db.insert(companies).values([
    { id: activeId, name: "Northstar Labs fixture", issuePrefix: "ACT", status: "active" },
    { id: archivedId, name: "Agency fixture", issuePrefix: "ARC", status: "archived" },
    { id: pausedId, name: "Paused fixture", issuePrefix: "PAU", status: "paused" },
    { id: historicalId, name: "Historical fixture", issuePrefix: "HIS", status: "active" },
  ]);
  await db.insert(companyMemberships).values([activeId, archivedId, pausedId, historicalId].map(companyId => ({ companyId, principalId: userId, principalType: "user" as const, membershipRole: "operator" as const, status: companyId === historicalId ? "archived" as const : "active" as const })));
  app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.actor = { type: "board", userId: "fixture-admin", source: "local_implicit", isInstanceAdmin: true } as Express.Request["actor"]; next(); });
  app.use("/api", accessRoutes(db, { deploymentMode: "authenticated", deploymentExposure: "private", bindHost: "127.0.0.1", allowedHostnames: [] })); app.use(errorHandler);
}, 90_000);
afterAll(async () => { await db?.$client.end({ timeout: 0 }); await database?.cleanup(); });
it("counts only active memberships in active organizations and preserves hidden/history records on Save", async () => {
  const listed = await request(app).get("/api/admin/users");
  expect(listed.status).toBe(200);
  expect(listed.body.find((user: { id: string }) => user.id === userId).activeCompanyMembershipCount).toBe(1);
  const before = await db.select().from(companyMemberships).where(eq(companyMemberships.principalId, userId));
  const saved = await request(app).put(`/api/admin/users/${userId}/company-access`).send({ companyIds: [activeId, archivedId, pausedId] });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const after = await db.select().from(companyMemberships).where(eq(companyMemberships.principalId, userId));
  expect(after).toEqual(before);
  expect(saved.body.companyAccess.find((membership: { companyId: string }) => membership.companyId === archivedId)).toMatchObject({ status: "active", companyStatus: "archived" });
  expect(saved.body.companyAccess.find((membership: { companyId: string }) => membership.companyId === historicalId).status).toBe("archived");
});
