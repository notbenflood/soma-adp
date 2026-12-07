import { Children, Fragment, isValidElement, startTransition, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpDown, Check, Layers, ListTree, Search, SquarePen } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { CollectionToolbar, COLLECTION_TOOLBAR_CREATE_CLASS, COLLECTION_TOOLBAR_CONTROL_HEIGHT } from "./CollectionToolbar";
import { cn } from "@/lib/utils";
import { shouldBlurPageSearchOnEnter, shouldBlurPageSearchOnEscape } from "@/lib/keyboardShortcuts";

type ControlKind = "filter" | "sort" | "group" | "columns";
const controlOrder: ControlKind[] = ["filter", "sort", "group", "columns"];
export function TaskToolbarControl({ kind, children }: { kind: ControlKind; children: ReactNode }) {
 return <div data-task-toolbar-control={kind} className="flex h-8 shrink-0 items-center justify-center">{children}</div>;
}

export function TaskCollectionNestingToggle({ enabled, onToggle }: { enabled: boolean; onToggle(): void }) {
  const label = enabled ? "Disable parent-child nesting" : "Enable parent-child nesting";
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className={cn("hidden h-8 w-8 shrink-0 sm:inline-flex", enabled && "bg-accent")}
      onClick={onToggle}
      title={label}
      aria-label={label}
      aria-pressed={enabled}
    >
      <ListTree className="h-3.5 w-3.5" />
    </Button>
  );
}

export function TaskCollectionChoiceMenu<Value extends string>({
  kind,
  options,
  value,
  onChange,
  direction,
}: {
  kind: "group" | "sort";
  options: readonly (readonly [Value, string])[];
  value: Value;
  onChange(value: Value): void;
  direction?: "asc" | "desc";
}) {
  const grouping = kind === "group";
  const label = grouping ? "Group" : "Sort";
  const Icon = grouping ? Layers : ArrowUpDown;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={cn("h-8 w-8 shrink-0", grouping && value !== "none" && "bg-accent")}
          title={label}
          aria-label={label}
        >
          <Icon className="h-3.5 w-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className={cn("p-0", grouping ? "w-44" : "w-48")}>
        <div className="space-y-0.5 p-2">
          {options.map(([option, title]) => {
            const selected = value === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={selected}
                className={cn(
                  "flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-sm",
                  selected ? "bg-accent/50 text-foreground" : "text-muted-foreground hover:bg-accent/50",
                )}
                onClick={() => onChange(option)}
              >
                <span>{title}</span>
                {selected && (direction ? (
                  <span
                    className="text-xs text-muted-foreground"
                    aria-label={direction === "asc" ? "Ascending" : "Descending"}
                  >
                    {direction === "asc" ? "↑" : "↓"}
                  </span>
                ) : <Check className="h-3.5 w-3.5" aria-hidden="true" />)}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function orderedControls(children: ReactNode): ReactNode[] {
 const nodes: ReactNode[] = [];
 function collect(value: ReactNode) { Children.forEach(value, node => { if(isValidElement<{children?:ReactNode}>(node) && node.type === Fragment) collect(node.props.children); else if(node && !(typeof node === "string" && !node.trim())) nodes.push(node); }); }
 collect(children);
 return nodes.map((node,index)=>({node,index,rank:isValidElement<{kind?:ControlKind}>(node) && node.type===TaskToolbarControl ? controlOrder.indexOf(node.props.kind!)+1 : 0})).sort((a,b)=>a.rank-b.rank||a.index-b.index).map(({node},index)=><Fragment key={index}>{node}</Fragment>);
}
export function TaskCreateButton({ onCreate, label="New Task" }: { onCreate(): void; label?: string }) {
 return <Button size="sm" variant="outline" className={COLLECTION_TOOLBAR_CREATE_CLASS} aria-label={label} onClick={onCreate}><SquarePen className="h-4 w-4 sm:mr-1"/><span className="hidden sm:inline">{label}</span></Button>;
}
export function TaskCollectionSearch({ value, onChange, placeholder="Search tasks...", label="Search tasks" }: { value:string; onChange(value:string):void; placeholder?:string; label?:string }) {
 return <div data-slot="task-collection-search" className="relative w-full sm:w-64 md:w-80"><Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"/><Input type="search" value={value} onChange={event=>onChange(event.target.value)} onKeyDown={event=>{const context={key:event.key,isComposing:event.nativeEvent.isComposing,currentValue:event.currentTarget.value};if(shouldBlurPageSearchOnEnter(context)||shouldBlurPageSearchOnEscape(context))event.currentTarget.blur();}} placeholder={placeholder} aria-label={label} className={cn(COLLECTION_TOOLBAR_CONTROL_HEIGHT,"pl-7 text-xs sm:text-sm")} data-page-search-target="true"/></div>;
}
export function DebouncedTaskCollectionSearch({
  value,
  initialSearch,
  onDebouncedChange,
}: {
  value: string;
  initialSearch?: string;
  onDebouncedChange?(value: string): void;
}) {
  const [draft, setDraft] = useState({ value, initialSearch, text: value });
  const committed = useRef(value);
  const hasCurrentSource = draft.value === value && draft.initialSearch === initialSearch;
  const text = hasCurrentSource ? draft.text : value;
  if (!hasCurrentSource) {
    setDraft({ value, initialSearch, text: value });
  }
  useEffect(() => {
    committed.current = value;
  }, [value, initialSearch]);
  useEffect(() => {
    if (!onDebouncedChange || !hasCurrentSource || text === committed.current) return;
    const timer = window.setTimeout(() => {
      committed.current = text;
      startTransition(() => onDebouncedChange(text));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [hasCurrentSource, text, value, initialSearch, onDebouncedChange]);

  return <TaskCollectionSearch value={text} onChange={next => setDraft({ value, initialSearch, text: next })} />;
}
export function TaskCollectionToolbar({onCreate,createLabel,context,search,controls,className,compact=false,ariaLabel="Task controls"}:{onCreate():void;createLabel?:string;context?:ReactNode;search:ReactNode;controls?:ReactNode;className?:string;compact?:boolean;ariaLabel?:string}) {
 return <CollectionToolbar compact={compact} className={cn("task-collection-toolbar",className)} ariaLabel={ariaLabel} primary={<div data-slot="task-toolbar-primary" className={cn("flex min-w-0 items-center gap-2 sm:w-auto sm:flex-none",compact ? "w-auto shrink-0" : "w-full")}><TaskCreateButton onCreate={onCreate} label={createLabel}/><div data-slot="collection-toolbar-search" className="min-w-0 flex-1 sm:flex-none">{search}</div></div>} context={context} controls={<>{orderedControls(controls)}</>}/>;
}
