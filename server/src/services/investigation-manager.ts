import { and, eq, inArray, ne } from "drizzle-orm";
import { agents, type Db } from "@paperclipai/db";

export async function readEligibleInvestigationManager(db: Db, companyId: string, agentId: string) {
  const chiefExecutives = db.select({ id: agents.id }).from(agents).where(and(
    eq(agents.companyId, companyId),
    eq(agents.role, "ceo"),
    ne(agents.status, "terminated"),
  ));
  const [manager] = await db.select({ id: agents.id }).from(agents).where(and(
    eq(agents.id, agentId),
    eq(agents.companyId, companyId),
    eq(agents.role, "manager"),
    eq(agents.lifecycleState, "ready"),
    inArray(agents.status, ["idle", "running", "active"]),
    inArray(agents.reportsTo, chiefExecutives),
  )).limit(1);
  return manager ?? null;
}
