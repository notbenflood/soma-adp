import { AgentRosterBulkActions } from "@/components/AgentRosterBulkActions";
import { lazy, Suspense, useState, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Filter, X } from "lucide-react";
import { AGENT_ROLE_LABELS, type Agent } from "@paperclipai/shared";
import { aiConnectionsApi } from "@/api/ai-connections";
import { getAdapterLabel } from "@/adapters/adapter-display-registry";
import { agentConnection, agentDefaultModel, agentDefaultReasoningEffort, bulkAgentDisabledReason, bulkAgentHarness, bulkConnectionName } from "@/lib/bulk-agent-settings";
import { CollectionToolbar } from "@/components/CollectionToolbar";
import { IssueGroupHeader } from "@/components/IssueGroupHeader";
import { TaskCollectionChoiceMenu } from "@/components/TaskCollectionToolbar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NativeSelect } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { agentRosterFields, type AgentRosterField, type AgentRosterGroup, type AgentRosterSort } from "@/hooks/useAgentRosterFilters";

const AgentBulkSettingsSheet = lazy(() => import("./AgentBulkSettingsSheet").then(m => ({ default: m.AgentBulkSettingsSheet })));

type RosterFilters = Partial<Record<AgentRosterField, string>>;
const roleLabels: Record<string, string> = { ...AGENT_ROLE_LABELS, agent: "Agent" };

function fieldValue(agent: Agent, field: AgentRosterField) {
  switch (field) {
    case "role": return agent.role;
    case "manager": return agent.reportsTo ?? "";
    case "status": return agent.status === "active" ? "idle" : agent.status;
    case "harness": return bulkAgentHarness(agent);
  }
}

function fieldLabel(field: AgentRosterField, value: string, agentsById: ReadonlyMap<string, Agent>) {
  switch (field) {
    case "role": return roleLabels[value] ?? value;
    case "manager": return value ? agentsById.get(value)?.name ?? "Unknown manager" : "No manager";
    case "status": return value.slice(0, 1).toUpperCase() + value.slice(1).replaceAll("_", " ");
    case "harness": return getAdapterLabel(value);
  }
}

/** Shared by both roster layouts. Mount with a company key to isolate selection. */
export function AgentBulkRoster({ companyId, agents, visibleAgents, renderAgent, groupBy, onGroupByChange, sort, onSortChange }: {
  companyId: string;
  agents: Agent[];
  visibleAgents: Agent[];
  renderAgent: (agent: Agent) => ReactNode;
  groupBy: AgentRosterGroup;
  onGroupByChange: (value: AgentRosterGroup) => void;
  sort: AgentRosterSort;
  onSortChange: (value: AgentRosterSort) => void;
}) {
  const agentsById = useMemo(() => new Map(agents.map(agent => [agent.id, agent])), [agents]);
  const [selected, setSelected] = useState<string[]>([]);
  const [filters, setFilters] = useState<RosterFilters>({});
  const [editing, setEditing] = useState<{ agents: Agent[]; field: "connection" | "model" } | null>(null);
  const [notice, setNotice] = useState("");
  const accounts = useQuery({ queryKey: ["ai-connections", companyId], queryFn: () => aiConnectionsApi.list(companyId), retry: false });
  const activeFilters = agentRosterFields.filter(([field]) => filters[field] !== undefined);
  const visible = visibleAgents.filter(agent => activeFilters.every(([field]) => fieldValue(agent, field) === filters[field]));
  const sortLabel = (agent: Agent) => sort.field === "name" ? agent.name : fieldLabel(sort.field, fieldValue(agent, sort.field), agentsById);
  const sortDirection = sort.direction === "asc" ? 1 : -1;
  visible.sort((a, b) => sortDirection * sortLabel(a).localeCompare(sortLabel(b)) || a.name.localeCompare(b.name));
  const rosterGroups = new Map<string, Agent[]>();
  for (const agent of visible) {
    const key = groupBy === "none" ? "" : fieldValue(agent, groupBy);
    const group = rosterGroups.get(key);
    if (group) group.push(agent);
    else rosterGroups.set(key, [agent]);
  }
  const tableGroups = [...rosterGroups];
  if (groupBy !== "none") {
    const direction = groupBy === sort.field ? sortDirection : 1;
    tableGroups.sort(([a], [b]) => direction * fieldLabel(groupBy, a, agentsById).localeCompare(fieldLabel(groupBy, b, agentsById)));
  }
  const selectable = visible.filter(a => !bulkAgentDisabledReason(a));
  const selectedAgents = agents.filter(a => selected.includes(a.id) && !bulkAgentDisabledReason(a));
  const all = selectable.length > 0 && selectable.every(a => selected.includes(a.id));
  const some = selectable.some(a => selected.includes(a.id));
  const hidden = selectedAgents.filter(a => !visible.includes(a)).length;
  const toggleAll = () => setSelected(all ? selected.filter(id => !selectable.some(a => a.id === id)) : [...new Set([...selected, ...selectable.map(a => a.id)])]);

  return <div className="space-y-4">
    <CollectionToolbar
      ariaLabel="Agent roster controls"
      context={<span className="text-xs text-muted-foreground">{visible.length} {visible.length === 1 ? "agent" : "agents"}</span>}
      controls={<>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="icon" aria-label="Filter agents" title="Filter"
              className={cn("relative h-8 w-8 shrink-0", activeFilters.length > 0 && "bg-accent")}>
              <Filter className="h-3.5 w-3.5" aria-hidden />
              {activeFilters.length > 0 && <span aria-hidden className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-blue-600 text-(length:--text-nano) font-bold text-white">{activeFilters.length}</span>}
            </Button>
          </PopoverTrigger>
          <PopoverContent aria-label="Agent filters" align="end" className="w-64 space-y-3 p-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Filters</span>
              {activeFilters.length > 0 && <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setFilters({})}>Clear all</Button>}
            </div>
            {agentRosterFields.map(([field, label]) => {
              const options = [...new Set(agents.map(agent => fieldValue(agent, field)))].map(value => ({
                value, label: fieldLabel(field, value, agentsById),
              })).sort((a, b) => a.label.localeCompare(b.label));
              const selected = filters[field];
              return <label key={field} className="block space-y-1 text-xs text-muted-foreground">
                <span>{label}</span>
                <NativeSelect aria-label={`Filter by ${label}`} value={selected ?? "__all"}
                  onChange={event => {
                    const value = event.currentTarget.value;
                    setFilters(previous => ({ ...previous, [field]: value === "__all" ? undefined : value }));
                  }}>
                  <option value="__all">All</option>
                  {selected !== undefined && !options.some(option => option.value === selected) && <option value={selected}>{fieldLabel(field, selected, agentsById)}</option>}
                  {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </NativeSelect>
              </label>;
            })}
          </PopoverContent>
        </Popover>
        <TaskCollectionChoiceMenu<AgentRosterSort["field"]> kind="sort" options={[["name", "Name"], ...agentRosterFields]}
          value={sort.field} direction={sort.direction} onChange={field => onSortChange({
            field, direction: sort.field === field && sort.direction === "asc" ? "desc" : "asc",
          })} />
        <TaskCollectionChoiceMenu<AgentRosterGroup> kind="group" options={[["none", "None"], ...agentRosterFields]}
          value={groupBy} onChange={onGroupByChange} />
      </>}
    />
    {selectedAgents.length > 0 && <div role="region" aria-label="Bulk actions" className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-md border bg-muted p-3">
      <span className="text-sm font-medium">{selectedAgents.length} selected</span>
      {hidden > 0 && <span className="text-xs text-muted-foreground">{hidden} hidden by filters</span>}
      <div className="flex flex-1 items-center justify-end gap-2">
        <AgentRosterBulkActions companyId={companyId} agents={selectedAgents} roster={agents}
          onEditRuntime={(field, agents) => setEditing({ field, agents })}
          onApplied={ids => setSelected(current => current.filter(id => !ids.includes(id)))} />
        <Button size="icon-sm" variant="ghost" aria-label="Clear selection" onClick={() => setSelected([])}><X className="size-4" /></Button>
      </div>
    </div>}
    {notice && <p role="status" className="flex items-center gap-2 text-sm"><Check className="size-4" aria-hidden />{notice}</p>}
    {accounts.error && <p className="text-xs text-destructive">Connection names couldn’t be loaded. <Button variant="link" size="sm" onClick={() => void accounts.refetch()}>Retry</Button></p>}
    <div className="overflow-x-auto"><table aria-label="Agent roster" className="w-full text-left text-sm">
      <thead className="text-xs text-muted-foreground [&_th]:px-3 [&_th]:py-3 [&_th]:font-normal"><tr>
        <th className="w-10"><Checkbox aria-label="Select all visible editable agents" checked={all ? true : some ? "indeterminate" : false} disabled={!selectable.length} onCheckedChange={toggleAll} /></th>
        <th>Agent</th><th>Harness</th><th>Connection</th><th>Default model</th><th>Reasoning effort</th><th>Reports to</th>
      </tr></thead>
      {tableGroups.map(([key, members]) => <tbody key={key}>
        {groupBy !== "none" && <tr className="border-t border-border bg-muted/30">
          <th colSpan={7} scope="rowgroup">
            <IssueGroupHeader label={fieldLabel(groupBy, key, agentsById)} />
          </th>
        </tr>}
        {members.map(agent => <tr key={agent.id} data-state={selected.includes(agent.id) ? "selected" : undefined} className="border-t border-border data-[state=selected]:bg-accent/30 [&_td]:px-3">
          <td title={bulkAgentDisabledReason(agent)}><Checkbox aria-label={`Select ${agent.name}`} checked={selectedAgents.some(a => a.id === agent.id)} disabled={!!bulkAgentDisabledReason(agent)} onCheckedChange={value => setSelected(value ? [...new Set([...selected, agent.id])] : selected.filter(id => id !== agent.id))} /></td>
          <td className="min-w-64 p-0">{renderAgent(agent)}</td>
          <td className="whitespace-nowrap text-xs">{getAdapterLabel(bulkAgentHarness(agent))}</td>
          <td className="text-xs">{["http", "process"].includes(agent.adapterType) ? "Managed externally" : bulkConnectionName(agentConnection(agent), accounts.data)}</td>
          <td className="font-mono text-xs">{agentDefaultModel(agent) ?? "Harness default"}</td>
          <td className="text-xs">{agentDefaultReasoningEffort(agent)}</td>
          <td className="text-xs">{(agent.reportsTo && agentsById.get(agent.reportsTo)?.name) || "—"}</td>
        </tr>)}
      </tbody>)}
    </table></div>
    {!visible.length && <p className="py-8 text-center text-sm text-muted-foreground">No agents match these filters.</p>}
    {editing && <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading editor…</p>}><AgentBulkSettingsSheet companyId={companyId} agents={editing.agents} field={editing.field} totalSelected={selectedAgents.length} onClose={(updatedIds, complete) => {
      setEditing(null);
      if (updatedIds.length) {
        setSelected(ids => ids.filter(id => !(complete ? editing.agents.map(a => a.id) : updatedIds).includes(id)));
        setNotice(`Updated ${updatedIds.length} ${getAdapterLabel(bulkAgentHarness(editing.agents[0]))} ${updatedIds.length === 1 ? "agent" : "agents"}.`);
      }
    }} /></Suspense>}
  </div>;
}
