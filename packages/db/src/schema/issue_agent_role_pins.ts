import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";
import { issues } from "./issues.js";

export const issueAgentRolePins = pgTable("issue_agent_role_pins", {
  issueId: uuid("issue_id").primaryKey().references(() => issues.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
}, (table) => ({
  assignmentCheck: check("issue_agent_role_pins_assignment_check",
    sql`(${table.agentId} is null) = (${table.snapshot} is null)`),
}));
