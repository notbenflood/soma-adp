import { useState, type ReactNode } from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { SidePanelLauncherItem, SidePanelLauncherSection } from "./types";

export interface SidePanelLauncherProps {
  sections: SidePanelLauncherSection[];
  onSelect: (item: SidePanelLauncherItem) => void;
  presentation?: "panel" | "popover" | "mobile";
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title?: string;
  description?: string;
  placeholder?: string;
  emptyMessage?: string;
  className?: string;
}

function LauncherContent({
  sections,
  onSelect,
  placeholder,
  emptyMessage,
  panel,
  mobile,
}: Pick<SidePanelLauncherProps, "sections" | "onSelect" | "placeholder" | "emptyMessage"> & { panel: boolean; mobile: boolean }) {
  return (
    <Command className={cn(
      panel && "border border-border shadow-sm",
      mobile && "min-h-0 rounded-none bg-background text-foreground **:data-[slot=command-input-wrapper]:h-12 **:data-[slot=command-input-wrapper]:shrink-0 **:data-[slot=command-input-wrapper]:px-4",
    )}>
      <CommandInput placeholder={placeholder} aria-label={placeholder} />
      <CommandList className={cn(
        panel && "max-h-none flex-1",
        mobile && "min-h-0 max-h-none flex-1 overscroll-contain px-2 py-1",
      )}>
        <CommandEmpty>{emptyMessage}</CommandEmpty>
        {sections.map((section, sectionIndex) => (
          <div key={section.id}>
            {sectionIndex > 0 ? <CommandSeparator /> : null}
            <CommandGroup heading={section.label}>
              {section.loading ? (
                <div className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground" role="status">
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Loading…
                </div>
              ) : null}
              {section.error ? (
                <div className="flex items-start gap-2 px-2 py-3 text-sm text-muted-foreground" role="status">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>{section.error}</span>
                </div>
              ) : null}
              {section.items.map((item) => (
                <CommandItem
                  key={item.id}
                  value={`${item.label} ${item.description ?? ""} ${item.searchText ?? ""}`}
                  disabled={item.disabled}
                  title={item.disabledReason}
                  onSelect={() => onSelect(item)}
                  className={cn("min-h-10", mobile && "min-h-(--sz-44px) gap-3 rounded-md px-3")}
                >
                  {item.icon ? <span className="flex size-4 shrink-0 items-center justify-center">{item.icon}</span> : null}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{item.label}</span>
                    {(item.description || item.disabledReason) ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.disabledReason ?? item.description}
                      </span>
                    ) : null}
                  </span>
                  {item.alreadyOpen ? <Check className="size-4 text-muted-foreground" aria-label="Already open" /> : null}
                  {item.shortcut ? <CommandShortcut>{item.shortcut}</CommandShortcut> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </div>
        ))}
      </CommandList>
    </Command>
  );
}

export function SidePanelLauncher({
  sections,
  onSelect,
  presentation = "panel",
  trigger,
  open: controlledOpen,
  onOpenChange,
  title = "Open a side panel tab",
  description = "Choose a view or resource to open.",
  placeholder = "Search tabs and resources…",
  emptyMessage = "No matching tabs or resources.",
  className,
}: SidePanelLauncherProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = onOpenChange ?? setUncontrolledOpen;
  const content = (
    <LauncherContent
      sections={sections}
      onSelect={(item) => {
        onSelect(item);
        if (presentation === "popover") setOpen(false);
      }}
      placeholder={placeholder}
      emptyMessage={emptyMessage}
      panel={presentation === "panel"}
      mobile={presentation === "mobile"}
    />
  );

  if (presentation === "mobile") return content;

  if (presentation === "popover") {
    if (!trigger) return null;
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent align="start" className={cn("w-(--side-panel-launcher-width) overflow-hidden p-0", className)}>
          <div className="sr-only">
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
          {content}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <div className={cn("mx-auto flex h-full w-full max-w-xl flex-col justify-center gap-4 p-4", className)}>
      <div className="space-y-1 text-center">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {content}
    </div>
  );
}
