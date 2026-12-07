import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./test-embedded-postgres.js";

const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("permanent task ownership migration", () => {
  it("restores the original executor before freezing a pending legacy review", async () => {
    const database = await startEmbeddedPostgresTestDatabase("task-owner-migration-");
    const sql = postgres(database.connectionString, { max: 1 });
    try {
      const migration = await readFile(new URL("./migrations/0376_keep_task_owner.sql", import.meta.url), "utf8");
      await sql`DROP TRIGGER issues_keep_owner ON issues`;
      await sql`DROP FUNCTION paperclip_keep_task_owner()`;

      const companyId = randomUUID(), otherCompanyId = randomUUID();
      const ownerId = randomUUID(), reviewerId = randomUUID(), foreignAgentId = randomUUID();
      await sql`INSERT INTO companies (id, name, issue_prefix)
        VALUES (${companyId}, 'Task owner test', 'MIG'), (${otherCompanyId}, 'Foreign company', 'FRG')`;
      await sql`INSERT INTO agents (id, company_id, name, adapter_type)
        VALUES (${ownerId}, ${companyId}, 'Executor', 'process'),
          (${reviewerId}, ${companyId}, 'Reviewer', 'process'),
          (${foreignAgentId}, ${otherCompanyId}, 'Foreign agent', 'process')`;

      const historical = randomUUID(), alreadyFixed = randomUUID(), foreignReturn = randomUUID(), humanReview = randomUUID();
      const reviewState = (returnAgentId: string) => ({
        status: "pending",
        currentParticipant: { type: "agent", agentId: reviewerId },
        returnAssignee: { type: "agent", agentId: returnAgentId },
      });
      await sql`INSERT INTO issues (id, company_id, title, status, assignee_agent_id, assignee_user_id, execution_state)
        VALUES
          (${historical}, ${companyId}, 'Legacy review', 'in_review', ${reviewerId}, NULL, ${sql.json(reviewState(ownerId))}),
          (${alreadyFixed}, ${companyId}, 'Fixed assignment', 'todo', ${ownerId}, NULL, ${sql.json(reviewState(reviewerId))}),
          (${foreignReturn}, ${companyId}, 'Foreign executor', 'in_review', ${reviewerId}, NULL, ${sql.json(reviewState(foreignAgentId))}),
          (${humanReview}, ${companyId}, 'Human review', 'in_review', NULL, 'review-user', ${sql.json({
            status: "pending",
            currentParticipant: { type: "user", userId: "review-user" },
            returnAssignee: { type: "agent", agentId: ownerId },
          })})`;

      await sql.begin(async tx => {
        for (const statement of migration.split("--> statement-breakpoint")) {
          if (statement.trim()) await tx.unsafe(statement);
        }
      });
      const rows = await sql`SELECT id, assignee_agent_id, assignee_user_id, status
        FROM issues WHERE company_id = ${companyId}`;
      expect(rows).toHaveLength(4);
      expect(rows.find(row => row.id === historical)).toMatchObject({ assignee_agent_id: ownerId, status: "in_review" });
      expect(rows.find(row => row.id === alreadyFixed)).toMatchObject({ assignee_agent_id: ownerId, status: "todo" });
      expect(rows.find(row => row.id === foreignReturn)).toMatchObject({ assignee_agent_id: reviewerId });
      expect(rows.find(row => row.id === humanReview)).toMatchObject({ assignee_agent_id: ownerId, assignee_user_id: null });
      await expect(sql`UPDATE issues SET assignee_agent_id = ${reviewerId} WHERE id = ${historical}`)
        .rejects.toMatchObject({ code: "23514", constraint_name: "issues_owner_permanent" });
    } finally {
      await sql.end();
      await database.cleanup();
    }
  }, 30_000);
});
