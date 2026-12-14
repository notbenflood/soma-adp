import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { agents, companies, createDb, issueComments, issueInboxArchives, issues } from "@soma-adp/db";
import { issueService } from "../services/issues.js";
import { issueRoutes } from "../routes/issues.js";
import { errorHandler } from "../middleware/index.js";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: ReturnType<typeof createDb>;
const companyId = randomUUID(), activeId = randomUUID(), archivedId = randomUUID(), otherUserId = randomUUID(), reactivatedId = randomUUID();
const user = "board-one", other = "board-two";
const older = new Date("2026-01-01"), archived = new Date("2026-01-02"), newer = new Date("2026-01-03");
beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("issue-archive-state-"); db = createDb(database.connectionString);
  await db.insert(companies).values({ id: companyId, name: "Archive fixture", issuePrefix: "ARX" });
  await db.insert(issues).values([activeId, archivedId, otherUserId, reactivatedId].map((id, index) => ({ id, companyId, title: `Searchable archive fixture ${index}`, status: "up_next", updatedAt: older, createdAt: older, createdByUserId: [activeId, archivedId].includes(id) ? user : null })));
  await db.insert(issueInboxArchives).values([
    { companyId, issueId: archivedId, userId: user, archivedAt: archived },
    { companyId, issueId: otherUserId, userId: other, archivedAt: archived },
    { companyId, issueId: reactivatedId, userId: user, archivedAt: archived },
  ]);
  await db.insert(issueComments).values({ companyId, issueId: archivedId, body: "Unread pre-archive external activity", createdAt: new Date("2026-01-01T12:00:00Z") });
  await db.insert(issueComments).values({ companyId, issueId: reactivatedId, authorUserId: other, body: "New human reply reactivates this archive", createdAt: newer });
}, 90_000);
afterAll(async () => { await db?.$client.end({ timeout: 0 }); await database?.cleanup(); });
const ids = (rows: { id: string }[]) => rows.map(row => row.id).sort();
it("filters active/archived/all before pagination and count using per-user fresh archive semantics", async () => {
  const svc = issueService(db);
  expect(ids(await svc.list(companyId, { archiveState: "active", archiveUserId: user }))).toEqual([activeId, otherUserId, reactivatedId].sort());
  const rows = await svc.list(companyId, { archiveState: "archived", archiveUserId: user, limit: 1 });
  expect(ids(rows)).toEqual([archivedId]); expect(rows[0]!.archivedAt).toBeTruthy();
  expect(await svc.count(companyId, { archiveState: "archived", archiveUserId: user })).toBe(1);
  expect(await svc.count(companyId, { archiveState: "active", archiveUserId: user })).toBe(3);
  expect(ids(await svc.list(companyId, { archiveState: "all", archiveUserId: user }))).toHaveLength(4);
  expect(ids(await svc.list(companyId, { archiveState: "archived", archiveUserId: other }))).toEqual([otherUserId]);
  expect(ids(await svc.list(companyId, { archiveState: "archived", archiveUserId: user, q: "Searchable" }))).toEqual([archivedId]);
});
function app(actor: Express.Request["actor"]) {
  const result = express(); result.use((req, _res, next) => { req.actor = actor; next(); });
  result.use("/api", issueRoutes(db, {} as never)); result.use(errorHandler); return result;
}
const board = { type: "board", source: "local_implicit", userId: user, isInstanceAdmin: true } as Express.Request["actor"];
it("binds archive state to the board actor rather than a query-selected user", async () => {
  const response = await request(app(board)).get(`/api/companies/${companyId}/issues?archiveState=archived&archiveUserId=${other}`);
  expect(response.status, JSON.stringify(response.body)).toBe(200); expect(ids(response.body)).toEqual([archivedId]);
  const compact = await request(app(board)).get(`/api/companies/${companyId}/issues?archiveState=archived&view=compact&limit=1`);
  expect(compact.status, JSON.stringify(compact.body)).toBe(200); expect(ids(compact.body)).toEqual([archivedId]);
  expect(compact.body[0].archivedAt).toBeTruthy();
  const invalid = await request(app(board)).get(`/api/companies/${companyId}/issues?archiveState=bogus`);
  expect(invalid.status).toBe(422);
});
it("rejects agent archive-state selection and preserves the old active-inbox parameter", async () => {
  const agent = { type: "agent", source: "agent_key", companyId, agentId: randomUUID() } as Express.Request["actor"];
  expect((await request(app(agent)).get(`/api/companies/${companyId}/issues?archiveState=all`)).status).toBe(403);
  expect(ids(await issueService(db).list(companyId, { inboxArchivedByUserId: user }))).toEqual([activeId, otherUserId, reactivatedId].sort());
});

it("explicit archive retrieval overrides only legacy archive exclusion, retaining touched/unread membership", async () => {
  const svc = issueService(db);
  const mine = { archiveUserId: user, inboxArchivedByUserId: user, touchedByUserId: user };
  expect(ids(await svc.list(companyId, { ...mine, archiveState: "archived" }))).toEqual([archivedId]);
  expect(ids(await svc.list(companyId, { ...mine, archiveState: "all" }))).toEqual([activeId, archivedId].sort());
  expect(await svc.count(companyId, { ...mine, archiveState: "all" })).toBe(2);
  expect(ids(await svc.list(companyId, { ...mine, archiveState: "archived", unreadForUserId: user }))).toEqual([archivedId]);
  expect(await svc.count(companyId, { ...mine, archiveState: "archived", unreadForUserId: user })).toBe(1);
});

it("includes explicitly archived conversations and sorts by this user's archive timestamp before pagination", async () => {
  const agentId = randomUUID(), conversationId = randomUUID();
  await db.insert(agents).values({ id: agentId, companyId, name: "Fixture agent", role: "worker", adapterType: "codex_local" });
  await db.insert(issues).values({ id: conversationId, companyId, title: "Archived conversation", status: "ready_for_review", conversationAgentId: agentId, assigneeAgentId: agentId, conversationUserId: user, conversationState: "waiting", createdAt: older, updatedAt: older });
  await db.insert(issueInboxArchives).values({ companyId, issueId: conversationId, userId: user, archivedAt: new Date("2026-01-04") });
  const options = { archiveState: "archived" as const, archiveUserId: user, sortField: "archived" as const };
  const svc = issueService(db);
  expect((await svc.list(companyId, { ...options, limit: 1 })).map(row => row.id)).toEqual([conversationId]);
  expect((await svc.list(companyId, { ...options, offset: 1, limit: 1 })).map(row => row.id)).toEqual([archivedId]);
  expect(await svc.count(companyId, options)).toBe(2);
  expect((await svc.list(companyId, { archiveState: "all", archiveUserId: user })).some(row => row.id === conversationId)).toBe(false);
  const response = await request(app(board)).get(`/api/companies/${companyId}/issues?archiveState=archived&sortField=archived&view=compact&limit=1`);
  expect(response.status, JSON.stringify(response.body)).toBe(200); expect(response.body[0].id).toBe(conversationId); expect(response.body[0].archivedAt).toBeTruthy(); expect(response.body[0].inboxArchivedAt).toBe("2026-01-04T00:00:00.000Z");
});

it("all-state metadata matches active archive freshness after own comments without reviving reopened receipts", async () => {
  await db.insert(issueComments).values({ companyId, issueId: archivedId, authorUserId: user, body: "Own reply does not reopen inbox", createdAt: newer });
  const rows = await issueService(db).list(companyId, { archiveState: "all", archiveUserId: user });
  expect(rows.find(row => row.id === archivedId)?.inboxArchivedAt?.toISOString()).toBe(archived.toISOString());
  expect(rows.find(row => row.id === reactivatedId)?.inboxArchivedAt).toBeUndefined();
});
