import { useRef, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { ADAPTER_AGNOSTIC_KEYS, EXTERNAL_AGENT_ROLES, WORKFLOW_AGENT_ROLES, AGENT_ROLE_LABELS, agentHarnessType, isAiConnectionCompatible, paperclipRunnerProfileForHarness, type Agent, type AiConnectionBinding } from "@paperclipai/shared";
import { DEFAULT_CURSOR_LOCAL_MODEL } from "@paperclipai/adapter-cursor-local";
import { DEFAULT_GEMINI_LOCAL_MODEL } from "@paperclipai/adapter-gemini-local";
import { DEFAULT_KIMI_LOCAL_MODEL, KIMI_SUPPORTED_EFFORTS } from "@paperclipai/adapter-kimi-local";
import { DEFAULT_OPENCODE_LOCAL_MODEL } from "@paperclipai/adapter-opencode-local";
import { getAdapterDisplay, getAdapterLabel } from "@/adapters/adapter-display-registry";
import { adaptersApi } from "@/api/adapters";
import { agentsApi } from "@/api/agents";
import { aiProviderForAdapter } from "@/components/ai-connections/AiConnectionField";
import { ReportsToPicker } from "@/components/ReportsToPicker";
import { hasExternalAgentRoleOptions } from "@/components/agents/AgentWorkflowRoleSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { useToast } from "@/context/ToastContext";
import { agentConnection, agentDefaultModel, agentReasoningKey, bulkAgentDisabledReason, bulkAgentHarness, bulkRuntimeDisabledReason, mapBulkAgents } from "@/lib/bulk-agent-settings";
import { setupEfforts } from "@/lib/agent-setup-fields";
import { queryKeys } from "@/lib/queryKeys";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type RuntimeField = "model" | "connection";
const actionLabels = {
  harness: "Change harness",
  effort: "Change reasoning effort",
  search: "Enable web search",
  role: "Change role",
  manager: "Change reports to",
  terminate: "Terminate agents",
};
type Action = keyof typeof actionLabels;

const switchDefaults: Partial<Record<string, string>> = {
  cursor: DEFAULT_CURSOR_LOCAL_MODEL,
  gemini_local: DEFAULT_GEMINI_LOCAL_MODEL,
  kimi_local: DEFAULT_KIMI_LOCAL_MODEL,
  opencode_local: DEFAULT_OPENCODE_LOCAL_MODEL,
};

function isInSelectedBranch(agent: Agent, selected: ReadonlySet<string>, roster: ReadonlyMap<string, Agent>) {
  const visited = new Set<string>();
  let current = agent.reportsTo;
  while (current && !visited.has(current)) {
    if (selected.has(current)) return true;
    visited.add(current);
    current = roster.get(current)?.reportsTo ?? null;
  }
  return false;
}

function availableEfforts(agent: Agent): readonly string[] {
  const harness = bulkAgentHarness(agent);
  if (harness === "kimi_local") return KIMI_SUPPORTED_EFFORTS;
  if (harness === "opencode_local") return ["minimal", "low", "medium", "high", "xhigh", "max"];
  return setupEfforts(harness, agentDefaultModel(agent) ?? "");
}

function supportsAction(agent: Agent, action: Action) {
  if (action === "search") return agent.adapterType === "codex_local";
  if (action === "effort") return !!agentReasoningKey(agent);
  if (action === "harness") return !bulkRuntimeDisabledReason(agent);
  return true;
}

function harnessPatch(agent: Agent, harness: string): Record<string, unknown> {
  const model = switchDefaults[harness];
  const binding = agentConnection(agent);
  let replacement: AiConnectionBinding | undefined;
  if (binding && (binding.mode === "router" || !isAiConnectionCompatible(binding, harness, model))) {
    const provider = aiProviderForAdapter(harness);
    if (!provider || binding.mode === "router") throw new Error("Configure a compatible connection on this agent’s configuration page.");
    replacement = {
      provider,
      method: provider === "openrouter" || provider === "google" ? "api_key" : "subscription",
      mode: "responsible_user",
    };
  }
  return {
    adapterType: harness,
    ...(paperclipRunnerProfileForHarness(harness) ? { runner: "auto" } : {}),
    replaceAdapterConfig: true,
    adapterConfig: {
      ...Object.fromEntries(ADAPTER_AGNOSTIC_KEYS.filter(key => agent.adapterConfig[key] !== undefined).map(key => [key, agent.adapterConfig[key]])),
      ...(model ? { model } : {}),
    },
    ...(replacement ? { runtimeConfig: { ...agent.runtimeConfig, aiConnection: replacement } } : {}),
  };
}

export function AgentRosterBulkActions({ companyId, agents, roster, onEditRuntime, onApplied }: {
  companyId: string;
  agents: Agent[];
  roster: Agent[];
  onEditRuntime: (field: RuntimeField, agents: Agent[]) => void;
  onApplied: (ids: string[]) => void;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [value, setValue] = useState("");
  const [manager, setManager] = useState<string | null>();
  const [saving, setSaving] = useState(false);
  const [failures, setFailures] = useState<{ id: string; name: string; message: string }[]>([]);
  const savingRef = useRef(false);
  const client = useQueryClient();
  const { pushToast } = useToast();

  const runtimeGroups = (field: RuntimeField) => {
    const groups = new Map<string, Agent[]>();
    for (const agent of agents) {
      const harness = bulkAgentHarness(agent);
      if (bulkRuntimeDisabledReason(agent) || (field === "connection" && !aiProviderForAdapter(harness))) continue;
      groups.set(harness, [...(groups.get(harness) ?? []), agent]);
    }
    return [...groups];
  };
  const targets = action ? agents.filter(agent => supportsAction(agent, action)) : [];
  const skipped = agents.length - targets.length;
  const selected = new Set(targets.map(agent => agent.id));
  const rosterById = new Map(roster.map(agent => [agent.id, agent]));
  const descendants = action === "manager" || action === "terminate"
    ? roster.filter(agent => !selected.has(agent.id) && isInSelectedBranch(agent, selected, rosterById))
    : [];
  const managerCandidates = action === "manager"
    ? roster.filter(agent => !bulkAgentDisabledReason(agent) && !selected.has(agent.id) && !descendants.includes(agent))
    : [];
  const environments = [...new Set(targets.map(agent => agent.defaultEnvironmentId ?? null))];
  const adapterQueries = useQueries({
    queries: action === "harness" ? environments.map(environmentId => ({
      queryKey: queryKeys.adapters.availability(companyId, environmentId),
      queryFn: () => adaptersApi.list({ companyId, environmentId }),
    })) : [],
  });
  const harnesses = (adapterQueries[0]?.data ?? []).filter(adapter =>
    adapter.source === "builtin" && (adapter.type.endsWith("_local") || adapter.type === "cursor")
    && !getAdapterDisplay(adapter.type).hideFromVisualSelection
    && adapterQueries.every(query => query.data?.some(candidate => candidate.type === adapter.type && candidate.loaded && !candidate.disabled)),
  );
  const effortTargets = action === "effort" ? targets : [];
  const efforts = effortTargets.length ? availableEfforts(effortTargets[0]).filter(effort =>
    effortTargets.every(agent => availableEfforts(agent).includes(effort)),
  ) : [];
  const customVariant = effortTargets.length > 0 && effortTargets.every(agent => bulkAgentHarness(agent) === "opencode_local");
  const normalized = value.trim();
  const externalCount = targets.filter(hasExternalAgentRoleOptions).length;
  const roleOptions = externalCount === 0 ? WORKFLOW_AGENT_ROLES
    : externalCount === targets.length ? EXTERNAL_AGENT_ROLES
    : ["ceo"] as const;
  const canApply = !saving && targets.length > 0 && (
    action === "terminate" || action === "search"
    || (action === "manager" && manager !== undefined && (manager === null || managerCandidates.some(agent => agent.id === manager)))
    || (action === "harness" && harnesses.some(adapter => adapter.type === value))
    || (action === "role" && roleOptions.some(role => role === value))
    || (action === "effort" && (normalized.toLowerCase() === "auto" || (customVariant && normalized.length > 0)
      || efforts.includes(normalized)))
  );

  function open(next: Action) {
    setAction(next);
    setValue("");
    setManager(undefined);
    setFailures([]);
  }

  async function apply() {
    if (!action || !canApply || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const results = await mapBulkAgents(targets, async agent => {
      if (action === "terminate") {
        const latest = await agentsApi.get(agent.id, companyId);
        return latest.status === "terminated" ? latest : agentsApi.terminate(agent.id, companyId);
      }
      if (action === "role" || action === "manager") {
        const patch = action === "role" ? { role: value } : { reportsTo: manager };
        if (action === "role" ? agent.role === value : agent.reportsTo === manager) return agent;
        return agentsApi.update(agent.id, patch, companyId);
      }
      const latest = await agentsApi.get(agent.id, companyId);
      if (bulkAgentDisabledReason(latest) || !supportsAction(latest, action)) throw new Error("This agent can no longer apply this setting.");
      if (action === "harness" && agentHarnessType(latest.adapterType, latest.adapterConfig) === value) return latest;
      if (bulkAgentHarness(latest) !== bulkAgentHarness(agent) || latest.defaultEnvironmentId !== agent.defaultEnvironmentId
        || (action === "effort" && agentDefaultModel(latest) !== agentDefaultModel(agent))) {
        throw new Error("The harness, model, or environment changed. Review this agent again.");
      }
      if (action === "harness") return agentsApi.update(agent.id, harnessPatch(latest, value), companyId);
      const adapterConfig = action === "search" ? { search: true }
        : { [agentReasoningKey(latest)!]: normalized.toLowerCase() === "auto" ? null : normalized };
      if (Object.entries(adapterConfig).every(([key, next]) => latest.adapterConfig[key] === next)) return latest;
      return agentsApi.update(agent.id, { adapterConfig }, companyId);
    });
    const failed: typeof failures = [];
    const updated: Agent[] = [];
    results.forEach((result, index) => {
      if (result.status === "fulfilled") updated.push(result.value);
      else failed.push({ id: targets[index].id, name: targets[index].name, message: result.reason instanceof Error ? result.reason.message : "Couldn’t apply the change." });
    });
    client.setQueryData<Agent[]>(queryKeys.agents.list(companyId), current =>
      current?.map(agent => updated.find(item => item.id === agent.id) ?? agent));
    void client.invalidateQueries({ queryKey: queryKeys.agents.list(companyId) });
    void client.invalidateQueries({ queryKey: queryKeys.org(companyId) });
    for (const agent of updated) {
      void client.invalidateQueries({ queryKey: queryKeys.agents.detail(agent.id) });
      void client.invalidateQueries({ queryKey: queryKeys.agents.configRevisions(agent.id) });
    }
    onApplied(updated.map(agent => agent.id));
    setFailures(failed);
    if (updated.length) pushToast({
      tone: failed.length || skipped ? "warn" : "success",
      title: `${action === "terminate" ? "Terminated" : "Updated"} ${updated.length} of ${targets.length} agents`,
      body: skipped ? `${skipped} selected agents were skipped.` : undefined,
    });
    if (!failed.length) setAction(null);
    setSaving(false);
    savingRef.current = false;
  }

  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={!agents.length}>Bulk actions ({agents.length})</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!agents.some(agent => supportsAction(agent, "harness"))} onSelect={() => open("harness")}>{actionLabels.harness}…</DropdownMenuItem>
        {(["model", "connection"] as const).map(field => {
          const groups = runtimeGroups(field);
          const label = field === "model" ? "Change default model" : "Change connection";
          if (groups.length < 2) return <DropdownMenuItem key={field} disabled={!groups.length} onSelect={() => onEditRuntime(field, groups[0][1])}>{label}…</DropdownMenuItem>;
          return <DropdownMenuSub key={field}>
            <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>{groups.map(([harness, members]) =>
              <DropdownMenuItem key={harness} onSelect={() => onEditRuntime(field, members)}>{getAdapterLabel(harness)} ({members.length})</DropdownMenuItem>)}</DropdownMenuSubContent>
          </DropdownMenuSub>;
        })}
        {(["effort", "search", "role", "manager"] as const).map(id =>
          <DropdownMenuItem key={id} disabled={!agents.some(agent => supportsAction(agent, id))} onSelect={() => open(id)}>{actionLabels[id]}…</DropdownMenuItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => open("terminate")}>Terminate agents…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {action && <Dialog open onOpenChange={open => { if (!open && !savingRef.current) setAction(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{actionLabels[action]}</DialogTitle>
          <DialogDescription>Apply to {targets.length} selected {targets.length === 1 ? "agent" : "agents"}.{skipped > 0 && ` ${skipped} selected ${skipped === 1 ? "agent" : "agents"} will be skipped.`}</DialogDescription>
        </DialogHeader>
        <ul aria-label="Agents to update" className="max-h-28 overflow-y-auto text-sm text-muted-foreground">
          {targets.map(agent => <li key={agent.id}>{agent.name}</li>)}
        </ul>
        {action === "harness" && <div className="space-y-2">
          <NativeSelect aria-label="Harness" disabled={saving} value={value} onChange={event => setValue(event.currentTarget.value)}>
            <option value="">Choose a harness</option>
            {harnesses.map(adapter => <option key={adapter.type} value={adapter.type}>{getAdapterLabel(adapter.type)}</option>)}
          </NativeSelect>
          {adapterQueries.some(query => query.isPending) && <p role="status" className="text-sm">Loading harnesses…</p>}
          {adapterQueries.some(query => query.isError) && <p role="alert" className="text-sm text-destructive">Couldn’t load harnesses for every selected environment.</p>}
          <p className="text-sm text-muted-foreground">Switching harness resets provider-specific settings and may start a new session. An incompatible connection switches to your default for the new provider if available.</p>
        </div>}
        {action === "effort" && (customVariant
          ? <Input aria-label="Reasoning variant" disabled={saving} value={value} onChange={event => setValue(event.currentTarget.value)} placeholder="Variant name or Auto" />
          : <NativeSelect aria-label="Reasoning effort" disabled={saving} value={value} onChange={event => setValue(event.currentTarget.value)}>
            <option value="">Choose reasoning effort</option>
            <option value="auto">Auto</option>
            {efforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
          </NativeSelect>)}
        {action === "search" && <p className="text-sm text-muted-foreground">Enables live web search for future runs on Codex agents.</p>}
        {action === "role" && <NativeSelect aria-label="Role" disabled={saving} value={value} onChange={event => setValue(event.currentTarget.value)}>
          <option value="">Choose a role</option>
          {roleOptions.map(role => <option key={role} value={role}>{AGENT_ROLE_LABELS[role]}</option>)}
        </NativeSelect>}
        {action === "manager" && <div className="space-y-2">
          <ReportsToPicker agents={managerCandidates} value={manager ?? null} onChange={setManager}
            disabled={saving} chooseLabel={manager === null ? "No manager" : "Choose manager…"} />
        </div>}
        {action === "terminate" && <p className="text-sm text-destructive">
          Termination is permanent and stops active work. Task history is preserved.
          {descendants.length > 0 && ` ${descendants.length} other reporting agents may be blocked until reassigned.`}
        </p>}
        {failures.length > 0 && <div role="alert" className="max-h-32 space-y-1 overflow-y-auto text-sm text-destructive">
          {failures.map(failure => <p key={failure.id}>{failure.name}: {failure.message}</p>)}
        </div>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => setAction(null)}>Cancel</Button>
          <Button type="button" variant={action === "terminate" ? "destructive" : "default"} disabled={!canApply} onClick={() => void apply()}>
            {saving ? "Applying…" : action === "terminate" ? `Terminate ${targets.length} ${targets.length === 1 ? "agent" : "agents"}` : "Apply"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;
}
