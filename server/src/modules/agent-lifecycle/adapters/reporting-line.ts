import { and, eq } from "drizzle-orm";
import { agents, type Db } from "@paperclipai/db";
import { conflict } from "../../../errors.js";

export async function assertManagerReportingLine(db: Db, companyId: string, role: string | undefined, reportsTo: string | null | undefined) {
  if (role !== "manager" || !reportsTo) return;
  const [supervisor] = await db.select({ role: agents.role }).from(agents).where(and(
    eq(agents.companyId, companyId), eq(agents.id, reportsTo),
  )).for("share");
  if (supervisor?.role !== "ceo") throw conflict("Managers can report directly to the CEO.");
}

export async function assertCeoCanChangeRole(db: Db, companyId: string, agentId: string) {
  const [directManager] = await db.select({ id: agents.id }).from(agents).where(and(
    eq(agents.companyId, companyId), eq(agents.reportsTo, agentId), eq(agents.role, "manager"),
  )).limit(1);
  if (directManager) throw conflict("Assign the CEO's Manager reports before changing this role.");
}
