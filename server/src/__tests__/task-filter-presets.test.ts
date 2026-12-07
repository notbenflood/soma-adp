import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { agents, companies, createDb, userCompanyPreferences } from "@paperclipai/db";
import { taskFilterPresetService } from "../services/task-filter-presets.js";
import { sidebarPreferenceRoutes } from "../routes/sidebar-preferences.js";
import { errorHandler } from "../middleware/index.js";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: ReturnType<typeof createDb>;
const companyId = randomUUID();
const filters = { statuses: ["todo"], projects: [], showChildTasks: false };
const save = (collectionKey: string, name = "Saved") => ({ operation: "save" as const, collectionKey, id: randomUUID(), name, filters });
beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("filter-presets-");
  db = createDb(database.connectionString);
  await db.insert(companies).values({ id: companyId, name: "Fixture", issuePrefix: "PRE" });
}, 90_000);
afterAll(async () => { await db?.$client.end({ timeout: 0 }); await database?.cleanup(); });
function app(userId: string, type = "board", allowed = companyId) {
  const result = express();
  result.use(express.json());
  result.use((req, _res, next) => {
    req.actor = type === "board"
      ? { type: "board", source: "session", userId, companyIds: [allowed], memberships: [{ companyId: allowed, membershipRole: "admin", status: "active" }] }
      : { type: "agent", agentId: randomUUID(), companyId };
    next();
  });
  result.use(sidebarPreferenceRoutes(db)); result.use(errorHandler);
  return result;
}
const endpoint = `/companies/${companyId}/task-filter-presets/me`;
it("isolates users, companies and collections and uses authenticated identity", async () => {
  const operation = save("mine");
  await request(app("alice")).post(endpoint).send({ ...operation, userId: "bob" }).expect(200);
  expect((await request(app("alice")).get(endpoint).query({ collectionKey: "mine" })).body.presets).toHaveLength(1);
  expect((await request(app("bob")).get(endpoint).query({ collectionKey: "mine" })).body.presets).toHaveLength(0);
  expect(await taskFilterPresetService(db).get(companyId, "alice", "recent")).toEqual({ presets: [], defaultPresetId: null });
  await request(app("alice", "board", randomUUID())).get(endpoint).query({ collectionKey: "mine" }).expect(403);
  await request(app("alice", "agent")).post(endpoint).send(save("mine")).expect(403);
});
it("persists rename/default/removal and preserves unrelated primary-agent preference", async () => {
  const userId = "primary", agentId = randomUUID();
  await db.insert(agents).values({ id: agentId, companyId, name: "Primary", role: "agent" });
  await db.insert(userCompanyPreferences).values({ companyId, userId, primaryAgentId: agentId, primaryAgentInitialized: true });
  const operation = save("project-A"), svc = taskFilterPresetService(db);
  await svc.mutate(companyId, userId, operation);
  await svc.mutate(companyId, userId, { operation: "rename", collectionKey: "project-A", id: operation.id, name: "Renamed" });
  await svc.mutate(companyId, userId, { operation: "setDefault", collectionKey: "project-A", id: operation.id });
  const restored = await taskFilterPresetService(db).get(companyId, userId, "project-A");
  expect(restored).toMatchObject({ defaultPresetId: operation.id, presets: [{ name: "Renamed", filters }] });
  const [row] = await db.select().from(userCompanyPreferences).where(and(eq(userCompanyPreferences.companyId, companyId), eq(userCompanyPreferences.userId, userId)));
  expect(row).toMatchObject({ primaryAgentId: agentId, primaryAgentInitialized: true });
  await svc.mutate(companyId, userId, { operation: "remove", collectionKey: "project-A", id: operation.id });
  expect(await svc.get(companyId, userId, "project-A")).toEqual({ presets: [], defaultPresetId: null });
});
it("atomically seeds built-in name/default overrides without allowing deletion", async () => {
  const svc = taskFilterPresetService(db), userId = "builtins";
  await svc.mutate(companyId, userId, { operation: "rename", collectionKey: "mine", id: "builtin:all", name: "Everything", filters });
  await svc.mutate(companyId, userId, { operation: "setDefault", collectionKey: "mine", id: "builtin:needs-input", name: "Questions", filters: { statuses: ["blocked"] } });
  const result = await svc.get(companyId, userId, "mine");
  expect(result.presets).toHaveLength(2); expect(result.defaultPresetId).toBe("builtin:needs-input");
  await expect(svc.mutate(companyId, userId, { operation: "remove", collectionKey: "mine", id: "builtin:all" })).rejects.toMatchObject({ status: 409 });
  await expect(svc.mutate(companyId, userId, { operation: "setDefault", collectionKey: "mine", id: randomUUID() })).rejects.toMatchObject({ status: 404 });
});
it("replays an identical save but refuses a conflicting ID", async () => {
  const operation = save("retry"), svc = taskFilterPresetService(db);
  await svc.mutate(companyId, "retry", operation); await svc.mutate(companyId, "retry", operation);
  expect((await svc.get(companyId, "retry", "retry")).presets).toHaveLength(1);
  await expect(svc.mutate(companyId, "retry", { ...operation, name: "Changed" })).rejects.toMatchObject({ status: 409 });
});
it("serializes independent first-row writers without losing either preset", async () => {
  const other = createDb(database.connectionString), userId = "concurrent";
  let entered!: () => void, release!: () => void;
  const held = new Promise<void>((resolve) => { entered = resolve; });
  const unblock = new Promise<void>((resolve) => { release = resolve; });
  const first = db.transaction(async (tx) => {
    await taskFilterPresetService(tx as unknown as typeof db).mutate(companyId, userId, save("mine", "First"));
    entered(); await unblock;
  });
  await held;
  let secondFinished = false;
  const second = taskFilterPresetService(other).mutate(companyId, userId, save("mine", "Second")).then(() => { secondFinished = true; });
  try {
    await new Promise((resolve) => setTimeout(resolve, 30)); expect(secondFinished).toBe(false);
  } finally { release(); }
  await Promise.all([first, second]);
  expect((await taskFilterPresetService(db).get(companyId, userId, "mine")).presets.map((preset) => preset.name).sort()).toEqual(["First", "Second"]);
  await other.$client.end({ timeout: 0 });
});
it("validates bounded payloads and stale IDs without changing preferences", async () => {
  await request(app("validation")).post(endpoint).send({ ...save("mine"), filters: { huge: "x".repeat(50_001) } }).expect(400);
  await request(app("validation")).post(endpoint).send({ operation: "rename", collectionKey: "mine", id: randomUUID(), name: "Unknown" }).expect(404);
  expect(await taskFilterPresetService(db).get(companyId, "validation", "mine")).toEqual({ presets: [], defaultPresetId: null });
});
