import type { Agent } from "@paperclipai/shared";
import { describe, expect, it } from "vitest";
import { companyLeadership, matchesLeadershipTier } from "./agent-leadership";
const agent = (id: string, reportsTo: string | null, extra: Partial<Agent> = {}) => ({ id, reportsTo, companyId: "company", role: "general", status: "idle", ...extra }) as Agent;
describe("new-task leadership from the company hierarchy", () => {
  it("permits the actual generic-role root and direct heads, not nested managers", () => {
    const agents = [agent("ceo", null), agent("engineering", "ceo"), agent("qa-director", "engineering"), agent("tester", "qa-director")];
    expect([...companyLeadership(agents).eligibleIds]).toEqual(["ceo", "engineering"]);
    expect(agents.filter(agent => matchesLeadershipTier(agent, agents, "leadership")).map(agent => agent.id)).toEqual(["ceo", "engineering"]);
    expect(matchesLeadershipTier(agents[1]!, agents, "team_leads")).toBe(true);
    expect(matchesLeadershipTier(agents[2]!, agents, "other")).toBe(false);
    expect(matchesLeadershipTier(agents[3]!, agents, "other")).toBe(true);
  });
  it("ignores standalone root agents when there is one reporting hierarchy", () => {
    const agents = [
      agent("ceo", null),
      agent("engineering", "ceo"),
      agent("developer", "engineering"),
      agent("standalone-pilot", null),
    ];
    expect([...companyLeadership(agents).eligibleIds]).toEqual(["ceo", "engineering"]);
    expect(matchesLeadershipTier(agents[3]!, agents, "leadership")).toBe(false);
  });

  it("requires a unique hierarchy unless one root is explicitly designated CEO", () => {
    const agents = [
      agent("one", null),
      agent("one-report", "one"),
      agent("two", null),
      agent("two-report", "two"),
    ];
    expect(companyLeadership(agents).eligibleIds.size).toBe(0);
    const designated = [agent("one", null, { role: "ceo" }), ...agents.slice(1)];
    expect([...companyLeadership(designated).eligibleIds]).toEqual(["one", "one-report"]);
  });

  it("refuses ambiguous roots, orphans and cycles without guessing job titles", () => {
    expect(companyLeadership([agent("one", null), agent("two", null)]).eligibleIds.size).toBe(0);
    expect(companyLeadership([agent("orphan", "missing"), agent("a", "b"), agent("b", "a")]).eligibleIds.size).toBe(0);
  });
  it("excludes archived or invalid agents and cross-company links", () => {
    const agents = [agent("ceo", null), agent("archived", "ceo", { status: "terminated" }), agent("pending", "ceo", { status: "pending_approval" }), agent("foreign", "ceo", { companyId: "other" })];
    expect(companyLeadership(agents).eligibleIds.size).toBe(0);
    expect([...companyLeadership(agents.filter(agent => agent.companyId === "company")).eligibleIds]).toEqual(["ceo"]);
  });
});
