import { AgentAvatar } from "@/components/AgentAvatar";
import { useState } from "react";
import type { Agent } from "@paperclipai/shared";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { User } from "lucide-react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "../lib/utils";
import { roleLabels } from "./agent-config-primitives";

export function ReportsToPicker({
  agents,
  value,
  onChange,
  disabled = false,
  excludeAgentIds = [],
  disabledEmptyLabel = "Reports to: N/A (CEO)",
  chooseLabel = "Reports to...",
  triggerLabel = "Reports to",
}: {
  agents: Agent[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  excludeAgentIds?: string[];
  disabledEmptyLabel?: string;
  chooseLabel?: string;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const exclude = new Set(excludeAgentIds);
  const rows = agents.filter(
    (a) => a.status !== "terminated" && !exclude.has(a.id),
  );
  function select(id: string | null) {
    onChange(id);
    setOpen(false);
  }
  const current = value ? agents.find((a) => a.id === value) : null;
  const terminatedManager = current?.status === "terminated";
  const unknownManager = Boolean(value && !current);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex max-w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md border border-border px-2 py-1 text-xs hover:bg-accent/50 transition-colors",
            terminatedManager && "border-amber-600/45 bg-amber-500/5",
            disabled && "opacity-60 cursor-not-allowed",
          )}
          disabled={disabled}
          aria-label={triggerLabel + (current ? ` ${current.name}` : "")}
        >
          {unknownManager ? (
            <>
              <User className="h-3 w-3 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate text-muted-foreground">Unknown manager (stale ID)</span>
            </>
          ) : current ? (
            <>
              <AgentAvatar agent={current} size={16} className="h-3 w-3 shrink-0 text-muted-foreground"/>
              <span
                className={cn(
                  "min-w-0 truncate",
                  terminatedManager && "text-amber-900 dark:text-amber-200",
                )}
              >
                {`Reports to ${current.name}${terminatedManager ? " (terminated)" : ""}`}
              </span>
            </>
          ) : (
            <>
              <User className="h-3 w-3 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">
                {disabled ? disabledEmptyLabel : chooseLabel}
              </span>
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 max-w-[calc(100vw-2rem)] p-0" align="start">
        {terminatedManager && (
          <p className="border-b px-3 py-2 text-xs text-muted-foreground">Current manager: {current.name} (terminated)</p>
        )}
        {unknownManager && (
          <p className="border-b px-3 py-2 text-xs text-muted-foreground">The saved manager is missing. Choose another agent or clear it.</p>
        )}
        <Command>
          <CommandInput aria-label="Search managers" placeholder="Search managers…" />
          <CommandList>
            <CommandEmpty>No matching agents.</CommandEmpty>
            <CommandItem value="no-manager" keywords={["none", "board"]} onSelect={() => select(null)}>
              No manager
            </CommandItem>
            {rows.map((a) => (
              <CommandItem
                key={a.id}
                value={a.id}
                keywords={[a.name, a.title ?? "", roleLabels[a.role] ?? a.role]}
                onSelect={() => select(a.id)}
              >
                <AgentAvatar agent={a} size={16} className="shrink-0" />
                <span className="min-w-0 truncate">{a.name}</span>
                <span className="ml-auto min-w-0 max-w-32 truncate text-xs text-muted-foreground">{a.title || roleLabels[a.role] || a.role}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
