import { useState, type FormEvent } from "react";
import { MoreVertical, Plus, Star } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "./ui/dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "./ui/dropdown-menu";
import { defaultIssueFilterState, issueQuickFilterPresets, issueFilterArraysEqual, normalizeIssueFilterState, type IssueFilterState } from "../lib/issue-filters";
import type { FilterPreset, PresetFilters } from "../api/taskFilterPresets";
import { normalizeTaskPresetFilters, type useTaskFilterPresets } from "../hooks/useTaskFilterPresets";
const builtinIds = ["all", "active", "inbox", "needs-input"];
export function TaskFilterPresetPills({
  state,
  controller
}: {
  state: PresetFilters;
  controller: ReturnType<typeof useTaskFilterPresets>;
}) {
  const [editing, setEditing] = useState<FilterPreset | "new" | null>(null),
    [name, setName] = useState("");
  const [menu, setMenu] = useState<string | null>(null),
    [error, setError] = useState<string | null>(null);
  const builtins = issueQuickFilterPresets.map((preset, index) => ({
    id: `builtin:${builtinIds[index]}`,
    name: controller.data?.presets.find(row => row.id === `builtin:${builtinIds[index]}`)?.name ?? preset.label,
    filters: {
      ...defaultIssueFilterState,
      statuses: preset.statuses
    }
  }));
  const presets = [...builtins, ...(controller.data?.presets ?? []).filter(preset => !preset.id.startsWith("builtin:"))];
  async function run(operation: () => Promise<unknown>) {
    setError(null);
    try {
      await operation();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save filter preset");
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      if (editing === "new") await controller.save({
        operation: "save",
        id: crypto.randomUUID(),
        name: name.trim(),
        filters: normalizeTaskPresetFilters(state)
      });else if (editing) await controller.save({
        operation: "rename",
        id: editing.id,
        name: name.trim(),
        filters: editing.filters
      });
      setEditing(null);
    });
  }
  return <>
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Filter presets">
      {presets.map(preset => {
        const builtin = preset.id.startsWith("builtin:");
        const selected = builtin ? issueFilterArraysEqual(state.statuses, preset.filters.statuses) : JSON.stringify(normalizeTaskPresetFilters(state)) === JSON.stringify(normalizeTaskPresetFilters(preset.filters));
        return <span key={preset.id} className="inline-flex items-center rounded-full border border-border" onContextMenu={event => {
          if (!controller.enabled || event.defaultPrevented || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
          event.preventDefault();
          setMenu(preset.id);
        }}>
          <button type="button" aria-pressed={selected} className={selected ? "rounded-full bg-primary px-2.5 py-1 text-xs text-primary-foreground" : "rounded-full px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"} onClick={() => controller.change(builtin ? {
            statuses: selected ? [] : [...preset.filters.statuses]
          } : normalizeTaskPresetFilters(preset.filters))}>
            {preset.name}{controller.data?.defaultPresetId === preset.id ? <Star className="ml-1 inline h-3 w-3" aria-label="Default" /> : null}
          </button>
          {controller.enabled ? <DropdownMenu open={menu === preset.id} onOpenChange={open => setMenu(open ? preset.id : null)}><DropdownMenuTrigger asChild><button type="button" aria-label={`Options for ${preset.name}`} className="rounded-full px-1 py-1 text-muted-foreground"><MoreVertical className="h-3 w-3" /></button></DropdownMenuTrigger>
            <DropdownMenuContent><DropdownMenuItem onSelect={() => {
                setEditing(preset);
                setName(preset.name);
              }}>Rename</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void run(() => controller.save({
                operation: "setDefault",
                id: preset.id,
                name: preset.name,
                filters: preset.filters
              }))}>Set as default</DropdownMenuItem>
              {!builtin ? <DropdownMenuItem onSelect={() => void run(() => controller.save({
                operation: "remove",
                id: preset.id
              }))}>Remove</DropdownMenuItem> : null}
            </DropdownMenuContent></DropdownMenu> : null}
        </span>;
      })}
      <Button type="button" variant="ghost" size="icon" className="ml-auto" aria-label="Save current filters as preset" disabled={!controller.enabled || controller.pending} onClick={() => {
        setEditing("new");
        setName("");
        setError(null);
      }}><Plus className="h-4 w-4" /></Button>
    </div>
    {error || controller.error ? <p role="alert" className="text-xs text-destructive">{error ?? (controller.error instanceof Error ? controller.error.message : "Could not load filter presets")}</p> : null}
    <Dialog open={editing !== null} onOpenChange={open => {
      if (!open) setEditing(null);
    }}><DialogContent><form onSubmit={event => void submit(event)} className="space-y-4"><DialogHeader><DialogTitle>{editing === "new" ? "Save filter preset" : "Rename filter preset"}</DialogTitle></DialogHeader><Input aria-label="Preset name" value={name} maxLength={80} onChange={event => setName(event.target.value)} autoFocus /><DialogFooter><Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button type="submit" disabled={!name.trim() || controller.pending}>Save</Button></DialogFooter></form></DialogContent></Dialog>
  </>;
}
