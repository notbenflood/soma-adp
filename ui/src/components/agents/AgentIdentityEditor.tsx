import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AGENT_PALETTE_IDS,
  AGENT_ROLES,
  appearanceForPalette,
  resolveAgentAppearance,
  type Agent,
  type AgentPaletteId,
} from "@paperclipai/shared";
import { agentsApi } from "@/api/agents";
import { AgentAvatar } from "@/components/AgentAvatar";
import { roleLabels } from "@/components/agent-config-primitives";
import { ReportsToPicker } from "@/components/ReportsToPicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NativeSelect } from "@/components/ui/select";
import { queryKeys } from "@/lib/queryKeys";

function reportingBranch(agent: Agent, companyAgents: Agent[]) {
  const excluded = new Set([agent.id]);
  let added = true;
  while (added) {
    added = false;
    for (const member of companyAgents) {
      if (member.reportsTo && excluded.has(member.reportsTo) && !excluded.has(member.id)) {
        excluded.add(member.id);
        added = true;
      }
    }
  }
  return [...excluded];
}

export function AgentIdentityEditor({ agent, companyAgents }: { agent: Agent; companyAgents: Agent[] }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [role, setRole] = useState<string>(agent.role);
  const [reportsTo, setReportsTo] = useState<string | null>(null);
  const [palette, setPalette] = useState<AgentPaletteId | "">("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const queryClient = useQueryClient();
  const appearance = resolveAgentAppearance(agent.appearance, agent.id);
  const savedPalette = appearance.customAvatarAssetId ? "" : appearance.paletteId;
  const patch: Record<string, unknown> = {};
  if ((title.trim() || null) !== (agent.title ?? null)) patch.title = title.trim() || null;
  if (role !== agent.role) patch.role = role;
  if (reportsTo !== (agent.reportsTo ?? null)) patch.reportsTo = reportsTo;
  if (palette && palette !== savedPalette) patch.appearance = appearanceForPalette(palette);

  const save = useMutation({
    mutationFn: (changes: Record<string, unknown>) => agentsApi.update(agent.id, changes, agent.companyId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.agents.detail(agent.id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.agents.detail(agent.urlKey) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.agents.list(agent.companyId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.agents.configRevisions(agent.id) }),
      ]);
      setOpen(false);
    },
  });

  function changeOpen(next: boolean) {
    if (save.isPending) return;
    if (next) {
      setTitle(agent.title ?? "");
      setRole(agent.role);
      setReportsTo(agent.reportsTo ?? null);
      setPalette(savedPalette);
      setPaletteOpen(false);
      save.reset();
    }
    setOpen(next);
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" aria-label="Edit agent identity">Edit</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Edit identity</DialogTitle></DialogHeader>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!save.isPending && Object.keys(patch).length > 0) save.mutate(patch); }}>
          <div className="space-y-1.5">
            <label htmlFor="agent-identity-title" className="text-sm">Title</label>
            <Input id="agent-identity-title" value={title} onChange={(event) => setTitle(event.target.value)} disabled={save.isPending} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="agent-identity-role" className="text-sm">Role</label>
            <NativeSelect id="agent-identity-role" value={role} onChange={(event) => setRole(event.target.value)} disabled={save.isPending}>
              {!AGENT_ROLES.some((value) => value === agent.role) && <option value={agent.role}>{roleLabels[agent.role] ?? agent.role}</option>}
              {AGENT_ROLES.map((value) => <option key={value} value={value}>{roleLabels[value]}</option>)}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <div className="text-sm">Reports to</div>
            <ReportsToPicker
              agents={companyAgents}
              value={reportsTo}
              onChange={setReportsTo}
              disabled={save.isPending}
              excludeAgentIds={reportingBranch(agent, companyAgents)}
              chooseLabel="No manager"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="agent-identity-palette" className="text-sm">Avatar colour</label>
            <Popover open={paletteOpen} onOpenChange={setPaletteOpen}>
              <PopoverTrigger asChild>
                <Button id="agent-identity-palette" type="button" variant="outline" disabled={save.isPending}
                  className="h-auto w-full justify-start gap-2 px-2 py-1.5 capitalize">
                  <AgentAvatar appearance={palette ? appearanceForPalette(palette) : appearance} size={24} />
                  {palette ? palette.replaceAll("-", " ") : "Custom avatar"}
                  <ChevronDown className="ml-auto size-4 text-muted-foreground" aria-hidden />
                </Button>
              </PopoverTrigger>
              <PopoverContent aria-label="Avatar choices" align="start"
                className="grid max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-2rem)] grid-cols-5 gap-1 overflow-y-auto p-2 sm:grid-cols-6">
                {appearance.customAvatarAssetId && (
                  <Button type="button" variant={palette === "" ? "secondary" : "ghost"} size="icon"
                    aria-label="Custom avatar" aria-pressed={palette === ""} title="Custom avatar"
                    onClick={() => { setPalette(""); setPaletteOpen(false); }}>
                    <AgentAvatar appearance={appearance} size={32} />
                  </Button>
                )}
                {AGENT_PALETTE_IDS.map(value => {
                  const name = value.replaceAll("-", " ");
                  return (
                    <Button key={value} type="button" variant={palette === value ? "secondary" : "ghost"} size="icon"
                      aria-label={name} aria-pressed={palette === value} title={name}
                      onClick={() => { setPalette(value); setPaletteOpen(false); }}>
                      <AgentAvatar appearance={appearanceForPalette(value)} size={32} />
                    </Button>
                  );
                })}
              </PopoverContent>
            </Popover>
          </div>
          {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => changeOpen(false)} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" disabled={save.isPending || Object.keys(patch).length === 0}>Save changes</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
