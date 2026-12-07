import { useTaskFilterPresets, type TaskFilterPresetContext } from "../hooks/useTaskFilterPresets";
import type { PresetFilters } from "../api/taskFilterPresets";
import { TaskFilterPresetPills } from "./TaskFilterPresetPills";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Archive, Check, ChevronDown, Filter, Search, User, X } from "lucide-react";
import { PriorityIcon } from "./PriorityIcon";
import { SHOW_TASK_PRIORITY_UI } from "../lib/ui-flags";
import { StatusIcon } from "./StatusIcon";
import {
  defaultIssueFilterState,
  externalObjectFilterLabel,
  externalObjectFilterOrder,
  issueFilterArraysEqual,
  issueFilterLabel,
  issuePriorityOrder,
  issueQuickFilterPresets,
  issueStatusOrder,
  searchIssueFilterOptions,
  toggleIssueFilterValue,
  type IssueFilterState,
} from "../lib/issue-filters";
import { externalObjectIconForCategory } from "../lib/external-objects";
import { externalObjectStatusIcon } from "../lib/status-colors";
import type { InboxApprovalFilter, InboxCategoryFilter } from "../lib/inbox";
import { cn } from "../lib/utils";
import { IssueFilterPanel } from "./IssueFilterPanel";
import { FlyoutAppearanceProvider } from "./ui/flyout";

type AgentOption = { id: string; name: string };

type ProjectOption = {
  id: string;
  name: string;
};

type LabelOption = {
  id: string;
  name: string;
  color: string;
};

type CreatorOption = {
  id: string;
  label: string;
  kind: "agent" | "user";
  searchText?: string;
};

type InboxScopeFilters = {
  category: InboxCategoryFilter;
  approvalStatus: InboxApprovalFilter;
  showApprovalStatus: boolean;
  onCategoryChange: (value: InboxCategoryFilter) => void;
  onApprovalStatusChange: (value: InboxApprovalFilter) => void;
  onClear: () => void;
};

const INBOX_CATEGORY_OPTIONS: ReadonlyArray<[InboxCategoryFilter, string]> = [
  ["everything", "All categories"],
  ["issues_i_touched", "My recent tasks"],
  ["join_requests", "Join requests"],
  ["approvals", "Approvals"],
  ["alerts", "Alerts"],
];

const INBOX_APPROVAL_STATUS_OPTIONS: ReadonlyArray<[InboxApprovalFilter, string]> = [
  ["all", "All approval statuses"],
  ["actionable", "Needs action"],
  ["resolved", "Resolved"],
];

const SEARCHABLE_FILTER_THRESHOLD = 6;

function FilterOptionSearch({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={`Search ${label.toLowerCase()}...`}
        aria-label={`Search ${label.toLowerCase()}`}
        className="h-8 pl-7 text-xs"
      />
    </div>
  );
}

function FilterSection({ title, wide, children, optionGroup }: { title: string; wide: boolean; children: ReactNode; optionGroup?: string }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? wide;
  const id = useId();
  return <section className="min-w-0 space-y-1" data-filter-section={title} data-filter-options={optionGroup}>
    <button type="button" className="flex w-full items-center justify-between py-2 text-left text-xs text-muted-foreground"
      aria-expanded={expanded} aria-controls={id} onClick={() => setOpen(!expanded)}>
      {title}<ChevronDown className={cn("h-3.5 w-3.5", expanded && "rotate-180")} />
    </button>
    <div id={id} hidden={!expanded} className="space-y-1">{children}</div>
  </section>;
}

export function IssueFiltersPopover({
  state,
  onChange: onChangeFilters,
  presetContext,
  activeFilterCount,
  agents,
  projects,
  labels,
  currentUserId,
  creators,
  enableExternalObjectFilters = true,
  enableAgentCreatedVisibilityFilter = false,
  enableArchiveFilter = false,
  buttonVariant = "ghost",
  iconOnly = false,
  presentation = "legacy",
  inboxScopeFilters,
}: {
  presetContext?: TaskFilterPresetContext;
  state: IssueFilterState;
  onChange: (patch: Partial<IssueFilterState>) => void;
  activeFilterCount: number;
  agents?: AgentOption[];
  projects?: ProjectOption[];
  labels?: LabelOption[];
  currentUserId?: string | null;
  enableExternalObjectFilters?: boolean;
  enableAgentCreatedVisibilityFilter?: boolean;
  enableArchiveFilter?: boolean;
  buttonVariant?: "ghost" | "outline";
  iconOnly?: boolean;
  creators?: CreatorOption[];
  presentation?: "legacy" | "streamlined" | "refreshed";
  inboxScopeFilters?: InboxScopeFilters;
}) {
  const presetState = {...state, ...(inboxScopeFilters ? {inboxCategory: inboxScopeFilters.category, inboxApprovalStatus: inboxScopeFilters.approvalStatus} : {})};
  const applyPresetFilters = (patch: Partial<PresetFilters>) => {
    const {inboxCategory, inboxApprovalStatus, ...filters} = patch;
    onChangeFilters(filters);
    if (inboxCategory && inboxScopeFilters) inboxScopeFilters.onCategoryChange(inboxCategory as InboxCategoryFilter);
    if (inboxApprovalStatus && inboxScopeFilters) inboxScopeFilters.onApprovalStatusChange(inboxApprovalStatus as InboxApprovalFilter);
  };
  const presets = useTaskFilterPresets(presetContext, currentUserId, presetState, applyPresetFilters);
  const onChange = presets.change;
  const streamlined = presentation === "streamlined";
  const refreshed = presentation === "refreshed";
  const [layoutElement, setLayoutElement] = useState<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const element = layoutElement;
    if (!element) return;
    // Measure the actual constrained popover, including narrow embedded panels.
    const update = (width: number) => setWide(width >= 880);
    update(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(entries => update(entries[0]?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, [layoutElement]);

  const [assigneeSearch, setAssigneeSearch] = useState("");
  const [projectSearch, setProjectSearch] = useState("");
  const [labelSearch, setLabelSearch] = useState("");
  const visibleAgents = useMemo(
    () => searchIssueFilterOptions(agents, assigneeSearch, (option) => option.name),
    [agents, assigneeSearch],
  );
  const visibleProjects = useMemo(
    () => searchIssueFilterOptions(projects, projectSearch, (option) => option.name),
    [projects, projectSearch],
  );
  const visibleLabels = useMemo(
    () => searchIssueFilterOptions(labels, labelSearch, (option) => option.name),
    [labels, labelSearch],
  );
  const clearFilters = () => {
    onChange(defaultIssueFilterState);
    inboxScopeFilters?.onClear();
  };

  const popover = (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant={buttonVariant} size={iconOnly ? "icon" : "sm"} className={`text-xs ${iconOnly ? "relative h-8 w-8 shrink-0" : ""} ${activeFilterCount > 0 ? "text-blue-600 dark:text-blue-400" : ""}`} title={iconOnly ? (activeFilterCount > 0 ? `Filters: ${activeFilterCount}` : "Filter") : undefined}>
          <Filter className={iconOnly ? "h-3.5 w-3.5" : "h-3.5 w-3.5 sm:h-3 sm:w-3 sm:mr-1"} />
          {!iconOnly && <span className="hidden sm:inline">{activeFilterCount > 0 ? `Filters: ${activeFilterCount}` : "Filter"}</span>}
          {!iconOnly && activeFilterCount > 0 ? <span className="ml-0.5 text-(length:--text-nano) font-medium sm:hidden">{activeFilterCount}</span> : null}
          {iconOnly && activeFilterCount > 0 ? <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-blue-600 text-(length:--text-nano) font-bold text-white">{activeFilterCount}</span> : null}
          {!iconOnly && activeFilterCount > 0 ? (
            <X
              className="ml-1 hidden h-3 w-3 sm:block"
              onClick={(event) => {
                event.stopPropagation();
                clearFilters();
              }}
            />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="Filters"
        align="end"
        className={refreshed ? "task-filters-popover" : "w-(--task-filter-popover-width) max-h-(--sz-calc-9) overflow-y-auto overscroll-contain p-0"}
      >
        {refreshed ? <IssueFilterPanel state={state} onChange={onChange} activeFilterCount={activeFilterCount} agents={agents} projects={projects} labels={labels} creators={creators} currentUserId={currentUserId} enableArchiveFilter={enableArchiveFilter} onClear={clearFilters} /> : <div ref={setLayoutElement} className="space-y-3 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Filters</span>
            {activeFilterCount > 0 ? (
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={clearFilters}
              >
                Clear
              </button>
            ) : null}
          </div>

          {inboxScopeFilters ? (
            <>
              <div className={cn("grid gap-4", wide ? "grid-cols-2" : "grid-cols-1")}>
                <FilterSection title="Category" wide={wide} optionGroup="inbox-category">
                  <div className="space-y-0.5">
                    {INBOX_CATEGORY_OPTIONS.map(([value, label]) => {
                      const selected = inboxScopeFilters.category === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={selected}
                          className={cn(
                            "flex w-full items-center justify-between rounded-sm px-2 py-1 text-left text-sm",
                            selected
                              ? "bg-accent/50 text-foreground"
                              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                          )}
                          onClick={() => inboxScopeFilters.onCategoryChange(value)}
                        >
                          <span>{label}</span>
                          {selected ? <Check className="h-3.5 w-3.5" /> : null}
                        </button>
                      );
                    })}
                  </div>
                </FilterSection>

                {inboxScopeFilters.showApprovalStatus ? (
                  <FilterSection title="Approval status" wide={wide} optionGroup="inbox-approval-status">
                    <div className="space-y-0.5">
                      {INBOX_APPROVAL_STATUS_OPTIONS.map(([value, label]) => {
                        const selected = inboxScopeFilters.approvalStatus === value;
                        return (
                          <button
                            key={value}
                            type="button"
                            aria-pressed={selected}
                            className={cn(
                              "flex w-full items-center justify-between rounded-sm px-2 py-1 text-left text-sm",
                              selected
                                ? "bg-accent/50 text-foreground"
                                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                            )}
                            onClick={() => inboxScopeFilters.onApprovalStatusChange(value)}
                          >
                            <span>{label}</span>
                            {selected ? <Check className="h-3.5 w-3.5" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  </FilterSection>
                ) : null}
              </div>

              <div className="border-t border-border" />
            </>
          ) : null}

          <TaskFilterPresetPills key={presets.scope} state={presetState} controller={presets} />

          <div className="border-t border-border" />

          <div data-filter-layout={wide ? "wide" : "compact"} className={cn("grid gap-4", wide ? projects?.length ? "grid-cols-4" : "grid-cols-3" : "grid-cols-1")}>
            <div className="min-w-0 space-y-3">
              <FilterSection title="Status" wide={wide}>
                <div className="space-y-0.5">
                  {issueStatusOrder.map((status) => (
                    <label key={status} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                      <Checkbox
                        checked={state.statuses.includes(status)}
                        onCheckedChange={() => onChange({ statuses: toggleIssueFilterValue(state.statuses, status) })}
                      />
                      <StatusIcon status={status} working={status === "in_progress"} />
                      <span className="text-sm">{issueFilterLabel(status)}</span>
                    </label>
                  ))}
                  {enableArchiveFilter ? (
                    <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                      <Checkbox
                        checked={state.archiveState === "all" || state.archiveState === "archived"}
                        onCheckedChange={(checked) => onChange({ archiveState: checked === true ? "all" : "active" })}
                      />
                      <Archive className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      <span className="text-sm">Archived</span>
                    </label>
                  ) : null}
                </div>
              </FilterSection>

              {/* PAP-411: Priority filter section hidden behind SHOW_TASK_PRIORITY_UI (filter state stays intact). */}
              {SHOW_TASK_PRIORITY_UI && (
              <FilterSection title="Priority" wide={wide}>
                <div className="space-y-0.5">
                  {issuePriorityOrder.map((priority) => (
                    <label key={priority} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                      <Checkbox
                        checked={state.priorities.includes(priority)}
                        onCheckedChange={() => onChange({ priorities: toggleIssueFilterValue(state.priorities, priority) })}
                      />
                      <PriorityIcon priority={priority} />
                      <span className="text-sm">{issueFilterLabel(priority)}</span>
                    </label>
                  ))}
                </div>
              </FilterSection>
              )}
            </div>

            <div className="min-w-0 space-y-3">
              <FilterSection title="Responsible" wide={wide}>
                {streamlined && (agents?.length ?? 0) + (currentUserId ? 2 : 1) > SEARCHABLE_FILTER_THRESHOLD ? (
                  <FilterOptionSearch value={assigneeSearch} onChange={setAssigneeSearch} label="Responsible" />
                ) : null}
                <div data-filter-options="responsible" className={streamlined ? "space-y-0.5" : "max-h-32 space-y-0.5 overflow-y-auto"}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                    <Checkbox
                      checked={state.assignees.includes("__unassigned")}
                      onCheckedChange={() => onChange({ assignees: toggleIssueFilterValue(state.assignees, "__unassigned") })}
                    />
                    <span className="text-sm">No responsible</span>
                  </label>
                  {currentUserId ? (
                    <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                      <Checkbox
                        checked={state.assignees.includes("__me")}
                        onCheckedChange={() => onChange({ assignees: toggleIssueFilterValue(state.assignees, "__me") })}
                      />
                      <User className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-sm">Me</span>
                    </label>
                  ) : null}
                  {(streamlined ? visibleAgents : agents ?? []).map(agent => (
                    <label key={agent.id} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                      <Checkbox checked={state.assignees.includes(agent.id)} onCheckedChange={() => onChange({ assignees: toggleIssueFilterValue(state.assignees, agent.id) })} />
                      <span className="text-sm">{agent.name}</span>
                    </label>
                  ))}
                </div>
              </FilterSection>


            </div>

            <div className="min-w-0 space-y-3">
              {labels && labels.length > 0 ? (
                <FilterSection title="Labels" wide={wide}>
                  {streamlined && labels.length > SEARCHABLE_FILTER_THRESHOLD ? (
                    <FilterOptionSearch value={labelSearch} onChange={setLabelSearch} label="Labels" />
                  ) : null}
                  <div data-filter-options="labels" className={streamlined ? "space-y-0.5" : "max-h-32 space-y-0.5 overflow-y-auto"}>
                    {(streamlined ? visibleLabels : labels).map((label) => (
                      <label key={label.id} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                        <Checkbox
                          checked={state.labels.includes(label.id)}
                          onCheckedChange={() => onChange({ labels: toggleIssueFilterValue(state.labels, label.id) })}
                        />
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: label.color }} />
                        <span className="text-sm">{label.name}</span>
                      </label>
                    ))}
                  </div>
                </FilterSection>
              ) : null}

              {enableExternalObjectFilters ? (
                <FilterSection title="External object status" wide={wide}>
                  <div className="space-y-0.5">
                    {externalObjectFilterOrder.map((value) => {
                      const iconCategory = value === "failed" ? "failed"
                        : value === "waiting" ? "waiting"
                        : value === "running" ? "running"
                        : value === "auth_required" ? "auth_required"
                        : value === "unreachable" ? "unreachable"
                        : value === "stale" ? "unknown"
                        : "closed";
                      const Icon = externalObjectIconForCategory(iconCategory);
                      const tone = externalObjectStatusIcon[iconCategory] ?? "";
                      const textTone = tone.split(" ").filter((c) => c.startsWith("text-")).join(" ");
                      return (
                        <label
                          key={value}
                          className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50"
                        >
                          <Checkbox
                            checked={state.externalObjectStatuses.includes(value)}
                            onCheckedChange={() => onChange({ externalObjectStatuses: toggleIssueFilterValue(state.externalObjectStatuses, value) })}
                          />
                          <Icon className={`h-3.5 w-3.5 shrink-0 ${textTone}`} aria-hidden="true" />
                          <span className="text-sm">{externalObjectFilterLabel(value)}</span>
                        </label>
                      );
                    })}
                  </div>
                </FilterSection>
              ) : null}

              <FilterSection title="Visibility" wide={wide}>
                <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                  <Checkbox
                    checked={state.liveOnly}
                    onCheckedChange={(checked) => onChange({ liveOnly: checked === true })}
                  />
                  <span className="text-sm">Live runs only</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                  <Checkbox
                    checked={state.showChildTasks === true}
                    onCheckedChange={(checked) => onChange({ showChildTasks: checked === true })}
                  />
                  <span className="text-sm">Show child tasks</span>
                </label>
                {enableAgentCreatedVisibilityFilter ? (
                  <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                    <Checkbox
                      checked={state.showAgentCreatedTasks}
                      onCheckedChange={(checked) => onChange({ showAgentCreatedTasks: checked === true })}
                    />
                    <span className="text-sm">show agent-created tasks</span>
                  </label>
                ) : null}
              </FilterSection>
            </div>
            {projects && projects.length > 0 ? <div className="min-w-0 space-y-3">
                <FilterSection title="Projects" wide={wide}>
                  {streamlined && projects.length > SEARCHABLE_FILTER_THRESHOLD ? (
                    <FilterOptionSearch value={projectSearch} onChange={setProjectSearch} label="Projects" />
                  ) : null}
                  <div data-filter-options="projects" className={streamlined ? "space-y-0.5" : "max-h-32 space-y-0.5 overflow-y-auto"}>
                    {(streamlined ? visibleProjects : projects).map((project) => (
                      <label key={project.id} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent/50">
                        <Checkbox
                          checked={state.projects.includes(project.id)}
                          onCheckedChange={() => onChange({ projects: toggleIssueFilterValue(state.projects, project.id) })}
                        />
                        <span className="text-sm">{project.name}</span>
                      </label>
                    ))}
                  </div>
                </FilterSection>
            </div> : null}
          </div>
        </div>}
      </PopoverContent>
    </Popover>
  );
  return refreshed ? <FlyoutAppearanceProvider>{popover}</FlyoutAppearanceProvider> : popover;
}
