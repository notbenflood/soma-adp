import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { authApi } from "../api/auth";
import { queryKeys } from "../lib/queryKeys";
import type { AgentLeadershipTier } from "../lib/agent-leadership";

export type AgentRosterStatusTab = "all" | "active" | "paused" | "error" | "builtin";
export const agentRosterFields = [
  ["role", "Role"],
  ["manager", "Reports to"],
  ["status", "Status"],
  ["harness", "Harness"],
] as const;

export type AgentRosterField = (typeof agentRosterFields)[number][0];
export type AgentRosterGroup = AgentRosterField | "none";
export type AgentRosterSort = { field: AgentRosterField | "name"; direction: "asc" | "desc" };

type Filters = {
  search: string;
  tier: AgentLeadershipTier;
  statusTab: AgentRosterStatusTab;
  view: "list" | "org" | null;
  groupBy: AgentRosterGroup;
  sort: AgentRosterSort;
};
const defaults: Filters = {
  search: "",
  tier: "all",
  statusTab: "all",
  view: null,
  groupBy: "none",
  sort: { field: "name", direction: "asc" },
};

function isRosterField(value: unknown): value is AgentRosterField {
  return agentRosterFields.some(([field]) => field === value);
}

const statusTabs = new Set(["all", "active", "paused", "error", "builtin"]);
const tiers = new Set(["all", "leadership", "ceo", "team_leads", "other"]);
function read(key: string | null): Filters {
  try {
    const value = key ? JSON.parse(localStorage.getItem(key) ?? "null") : null;
    return { search: typeof value?.search === "string" ? value.search : "",
      tier: tiers.has(value?.tier) ? value.tier : "all",
      statusTab: statusTabs.has(value?.statusTab) ? value.statusTab : "all",
      view: value?.view === "list" || value?.view === "org" ? value.view : null,
      groupBy: isRosterField(value?.groupBy) ? value.groupBy : defaults.groupBy,
      sort: (value?.sort?.field === "name" || isRosterField(value?.sort?.field))
        && (value.sort.direction === "asc" || value.sort.direction === "desc")
        ? { field: value.sort.field, direction: value.sort.direction }
        : defaults.sort,
    };
  } catch { return defaults; }
}

/** Roster choices belong to the current company and signed-in user. */
export function useAgentRosterFilters(companyId: string | null | undefined) {
  const { data: session, isSuccess } = useQuery({ queryKey: queryKeys.auth.session, queryFn: () => authApi.getSession() });
  const userId = session?.user?.id ?? session?.session?.userId ?? "board";
  const key = companyId && isSuccess ? `paperclip:agent-roster:v1:${encodeURIComponent(companyId)}:${encodeURIComponent(userId)}` : null;
  const [state, setState] = useState(() => ({ key, filters: read(key) }));
  const filters = state.key === key ? state.filters : read(key);
  const update = useCallback((patch: Partial<Filters>) => {
    setState(previous => {
      const filters = { ...(previous.key === key ? previous.filters : read(key)), ...patch };
      if (key) {
        try { localStorage.setItem(key, JSON.stringify(filters)); } catch { /* Keep filters usable if storage is denied. */ }
      }
      return { key, filters };
    });
  }, [key]);
  const setStatusTab = useCallback((statusTab: AgentRosterStatusTab) => update({ statusTab }), [update]);
  const setView = useCallback((view: "list" | "org") => update({ view }), [update]);
  return {
    ...filters,
    resolved: key !== null,
    setStatusTab,
    setView,
    setSearch: (search: string) => update({ search }),
    setTier: (tier: AgentLeadershipTier) => update({ tier }),
    setGroupBy: (groupBy: AgentRosterGroup) => update({ groupBy }),
    setSort: (sort: AgentRosterSort) => update({ sort }),
  };
}
