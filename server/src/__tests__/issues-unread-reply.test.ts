import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { companies, issues, issueComments, createDb } from "@paperclipai/db";
import { issueService } from "../services/issues.js";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: ReturnType<typeof createDb>;
const companyId = randomUUID(), userId = "fixture-user";
beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("unread-reply-");
  db = createDb(database.connectionString);
  await db.insert(companies).values({id: companyId, name: "Fixture", issuePrefix: "REP"});
}, 90_000);
afterAll(async () => { await db?.$client.end({timeout: 0}); await database?.cleanup(); });
it("actual list projection excludes system/progress notices, own and deleted text but retains legacy replies", async () => {
  const cases = [
    { name: "system", authorType: "system" as const },
    { name: "notice", authorType: "agent" as const, presentation: {kind: "system_notice" as const, tone: "neutral" as const, detailsDefaultOpen: false} },
    { name: "deleted", authorType: "agent" as const, deletedAt: new Date() },
    { name: "own", authorType: "user" as const, authorUserId: userId },
    { name: "reply", authorType: "agent" as const },
    { name: "legacy", authorType: null },
  ];
  for (const entry of cases) {
    const id = randomUUID();
    await db.insert(issues).values({id, companyId, title: entry.name, createdByUserId: userId, createdAt: new Date("2026-01-01")});
    const {name, ...comment} = entry;
    await db.insert(issueComments).values({companyId, issueId: id, body: "Fixture", createdAt: new Date("2026-01-02"), ...comment});
  }
  const rows = await issueService(db).list(companyId, {touchedByUserId: userId});
  expect(Object.fromEntries(rows.map(row => [row.title, row.isUnreadReplyForMe]))).toEqual({
    system: false, notice: false, deleted: false, own: false, reply: true, legacy: true,
  });
});
