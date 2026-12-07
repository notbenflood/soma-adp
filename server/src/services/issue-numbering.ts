import { and, eq, sql } from "drizzle-orm";
import { companies, issues, type Db } from "@paperclipai/db";
import { notFound } from "../errors.js";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Allocate inside the issue creation transaction. Never renumber existing links. */
export async function allocateIssueIdentifier(
  tx: Transaction,
  companyId: string,
  parentId?: string | null,
): Promise<{ issueNumber: number | null; identifier: string }> {
  // Match import and company-prefix changes: company before parent. A weaker
  // non-key lock allows foreign-key checks while serializing allocations.
  const [owner] = await tx.select({ id: companies.id }).from(companies)
    .where(eq(companies.id, companyId)).for("no key update");
  if (!owner) throw notFound("Target company not found");
  if (parentId) {
    // Updating the parent serializes concurrent children and retains a high-water
    // mark after deletion or reparenting, so old identifiers are never reused.
    const [parent] = await tx.update(issues)
      .set({ childCounter: sql`${issues.childCounter} + 1` })
      .where(and(eq(issues.id, parentId), eq(issues.companyId, companyId)))
      .returning({ identifier: issues.identifier, childCounter: issues.childCounter });
    if (!parent) throw notFound("Parent issue not found");
    let parentIdentifier = parent.identifier;
    if (!parentIdentifier) {
      // Legacy/imported rows may predate identifiers. Give the parent its first
      // stable root identifier; existing UUID links and non-null identifiers stay.
      const allocated = await allocateIssueIdentifier(tx, companyId);
      await tx.update(issues).set(allocated)
        .where(and(eq(issues.id, parentId), eq(issues.companyId, companyId)));
      parentIdentifier = allocated.identifier;
    }
    return { issueNumber: null, identifier: `${parentIdentifier}.${parent.childCounter}` };
  }
  const [maxRow] = await tx.select({ maxNum: sql<number>`coalesce(max(${issues.issueNumber}), 0)` })
    .from(issues).where(eq(issues.companyId, companyId));
  const [company] = await tx.update(companies)
    .set({ issueCounter: sql`greatest(${companies.issueCounter}, ${maxRow?.maxNum ?? 0}) + 1` })
    .where(eq(companies.id, companyId))
    .returning({ issueCounter: companies.issueCounter, issuePrefix: companies.issuePrefix });
  if (!company) throw notFound("Target company not found");
  return { issueNumber: company.issueCounter, identifier: `${company.issuePrefix}-${company.issueCounter}` };
}
