import type { Agent } from "@paperclipai/shared";
import { isAgentTaskTarget } from "./company-members";

export type AgentLeadershipTier = "all" | "leadership" | "ceo" | "team_leads" | "other";
/** Current company hierarchy: one root CEO and its direct team leads.
 * Titles and generic role strings never grant assignment eligibility. */
export function companyLeadership(agents: Agent[]) {
  const available = agents.filter(isAgentTaskTarget);
  if (new Set(available.map(agent => agent.companyId)).size > 1) return { ceo: undefined, leads: [] as Agent[], eligibleIds: new Set<string>() };
  const roots = available.filter(agent => !agent.reportsTo);
  const explicit = roots.filter(agent => agent.role === "ceo");
  const managers = new Set(available.map(agent => agent.reportsTo));
  const candidates = explicit.length > 0 ? explicit
    : roots.length === 1 ? roots
    : roots.filter(agent => managers.has(agent.id));
  const ceo = candidates.length === 1 ? candidates[0] : undefined;
  const leads = ceo ? available.filter(agent => agent.reportsTo === ceo.id && agent.companyId === ceo.companyId) : [];
  return { ceo, leads, eligibleIds: new Set([...(ceo ? [ceo.id] : []), ...leads.map(agent => agent.id)]) };
}
export function matchesLeadershipTier(agent: Agent, agents: Agent[], tier: AgentLeadershipTier) {
  if (tier === "all") return true;
  const leadership = companyLeadership(agents);
  if (tier === "leadership") return leadership.eligibleIds.has(agent.id);
  if (tier === "ceo") return agent.id === leadership.ceo?.id;
  if (tier === "team_leads") return leadership.leads.some(lead => lead.id === agent.id);
  return !leadership.eligibleIds.has(agent.id) && !agents.some(
    (report) => report.companyId === agent.companyId && report.reportsTo === agent.id && isAgentTaskTarget(report),
  );
}
