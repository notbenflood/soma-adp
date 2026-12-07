import { aggregatorContinuationInstruction, type Agent, type ToolConnection } from "@paperclipai/shared";
import type { AggregatorAppRoute } from "@paperclipai/shared/aggregator-app-catalog";
import { isAgentTaskTarget } from "./company-members";

// Connect consumer accounts live in For You, separately from developer projects.
// Composio resolves the organization placeholder for the signed-in user.
export const COMPOSIO_APP_MANAGEMENT_URL = "https://dashboard.composio.dev/~/org/connect/apps";

type SetupAgent = Pick<Agent, "id" | "name" | "role" | "reportsTo" | "createdAt" | "status" | "orgChainHealth">;

export function aggregatorSetupAgent(agents: SetupAgent[]) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const depth = (agent: SetupAgent) => {
    const seen = new Set([agent.id]);
    let parent = agent.reportsTo;
    while (parent && byId.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = byId.get(parent)!.reportsTo;
    }
    return seen.size - 1;
  };
  const leadership: Partial<Record<Agent["role"], number>> = { ceo: 0, cto: 1, cfo: 2, cmo: 3 };
  const createdAt = (agent: SetupAgent) => {
    const time = new Date(agent.createdAt).getTime();
    return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
  };
  const isDefault = (agent: SetupAgent) => agent.name.trim().toLowerCase() === "default agent";
  // Prefer the named default, then organizational rank, then the oldest hire.
  return agents.filter(isAgentTaskTarget).sort((a, b) =>
    Number(isDefault(b)) - Number(isDefault(a))
    || depth(a) - depth(b)
    || (leadership[a.role] ?? 4) - (leadership[b.role] ?? 4)
    || createdAt(a) - createdAt(b)
    || a.id.localeCompare(b.id),
  )[0];
}

export function aggregatorAppSetupTask(appName: string, route: AggregatorAppRoute, account?: Pick<ToolConnection, "id" | "name">, agents: SetupAgent[] = []) {
  const providerName = route.provider === "composio" ? "Composio" : "Arcade";
  const accountInstruction = account ? ` Use the saved connection "${account.name}" (connection ID ${account.id}).` : "";
  const permissionInstruction = "Use the service tools and saved connection configured for this instance. If access is missing, tell the requester which account or permission is needed.";
  const agent = aggregatorSetupAgent(agents);
  return {
    navigateOnCreate: true,
    ...(agent ? { assigneeAgentId: agent.id } : {}),
    title: `Connect ${appName} through ${providerName}`,
    description: `Help me connect ${appName} through ${providerName}, using my existing ${providerName} gateway.${accountInstruction} The provider toolkit is ${route.toolkit}. Do not switch providers or create another gateway.\n\nHandle this connection setup directly. Do not hire agents or delegate the setup. If a human needs to sign in or authorize access, provide the browser link and wait for them.\n\n${permissionInstruction}\n\n${aggregatorContinuationInstruction(route.provider, appName)}`,
  };
}
