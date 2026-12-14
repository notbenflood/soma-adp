import { randomUUID } from "node:crypto";
import request from "supertest";
import { expect, it } from "vitest";
import { issues } from "@soma-adp/db";
import { issueRoutes } from "../routes/issues.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

/**
 * Regression coverage for https://github.com/paperclipai/paperclip/issues/4628.
 * Express's `qs` parser hands the list route either a string or an array for
 * `?status=`, and the route normalizes both shapes.
 */

describeEmbeddedPostgres("issue list status query parsing", () => {
  const ctx = useEmbeddedPostgres("paperclip-issues-list-query-parsing-", {
    resetEach: resetCompanyIssueFixtures,
  });

  async function listStatuses(query: string) {
    const company = await seedCompanyWithBoardAccess(ctx.db, "Status parsing");
    const companyId = company.companyId;
    await ctx.db.insert(issues).values([
      { id: randomUUID(), companyId, title: "Up Next", status: "up_next", priority: "medium" },
      { id: randomUUID(), companyId, title: "In progress", status: "in_progress", priority: "medium" },
      { id: randomUUID(), companyId, title: "Done", status: "complete", priority: "medium" },
    ]);
    const res = await request(routeApp(ctx.db, company.actor, issueRoutes))
      .get(`/api/companies/${companyId}/issues${query}`)
      .expect(200);
    return (res.body as { status: string }[]).map((issue) => issue.status).sort();
  }

  it("accepts a single ?status=up_next", async () => {
    expect(await listStatuses("?status=up_next")).toEqual(["up_next"]);
  });

  it("accepts comma-separated ?status=up_next,in_progress", async () => {
    expect(await listStatuses("?status=up_next,in_progress")).toEqual(["in_progress", "up_next"]);
  });

  it("accepts repeated ?status=up_next&status=in_progress", async () => {
    expect(await listStatuses("?status=up_next&status=in_progress")).toEqual(["in_progress", "up_next"]);
  });

  it("accepts mixed array and CSV ?status=up_next,in_progress&status=complete", async () => {
    expect(await listStatuses("?status=up_next,in_progress&status=complete"))
      .toEqual(["complete", "in_progress", "up_next"]);
  });

  it("returns every status when ?status is absent", async () => {
    expect(await listStatuses("")).toEqual(["complete", "in_progress", "up_next"]);
  });
});
