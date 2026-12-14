// @vitest-environment jsdom

import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IssueFiltersPopover } from "./IssueFiltersPopover";
import { defaultIssueFilterState } from "../lib/issue-filters";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../hooks/useTaskFilterPresets", async importOriginal => ({...await importOriginal<typeof import("../hooks/useTaskFilterPresets")>(), useTaskFilterPresets: (_context: unknown, _user: unknown, _state: unknown, onChange: unknown) => ({scope: "fixture", enabled: false, change: onChange})}));

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div data-testid="popover-content" className={className}>
      {children}
    </div>
  ),
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));

vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ checked, onCheckedChange, "aria-label": label }: { checked?: boolean; onCheckedChange?: (checked: boolean) => void; "aria-label"?: string }) => <input type="checkbox" aria-label={label} checked={checked} onChange={event => onCheckedChange?.(event.target.checked)} />,
}));

vi.mock("./StatusIcon", () => ({
  StatusIcon: ({ status, working }: { status: string; working?: boolean }) => <span data-task-status={status} data-task-working={working || undefined}>{status}</span>,
}));

vi.mock("./PriorityIcon", () => ({
  PriorityIcon: ({ priority }: { priority: string }) => <span>{priority}</span>,
}));

describe("IssueFiltersPopover", () => {
  let container: HTMLDivElement;
  let resize: (width: number) => void;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { resize = width => callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver); }
      observe() { resize(960); }
      disconnect() {}
    });
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("uses four expanded columns including Projects when the actual popover is wide", () => {
    const root = createRoot(container);

    act(() => {
      root.render(
        <IssueFiltersPopover
          presentation="streamlined"
          state={defaultIssueFilterState}
          onChange={vi.fn()}
          activeFilterCount={0}
          agents={[{ id: "agent-1", name: "Agent One" }]}
          projects={[{ id: "project-1", name: "Project One" }]}
          labels={[{ id: "label-1", name: "Bug", color: "#ff0000" }]}
          enableAgentCreatedVisibilityFilter
        />,
      );
    });

    const popoverContent = container.querySelector("[data-testid='popover-content']");
    expect(popoverContent).not.toBeNull();

    expect(popoverContent?.textContent).toContain("Status");
    expect(popoverContent?.textContent).not.toContain("Priority");
    expect(popoverContent?.querySelector('[data-filter-options="workspaces"]')).toBeNull();
    expect(popoverContent?.textContent).not.toContain("Workspace");
    expect(popoverContent?.className).toContain("overflow-y-auto");
    expect(popoverContent?.className).toContain("max-h-(--sz-calc-9)");
    expect(popoverContent?.querySelectorAll(".overflow-y-auto").length).toBe(0);

    const layoutGrid = popoverContent?.querySelector('[data-filter-layout="wide"]');
    expect(layoutGrid?.className).toContain("grid-cols-4");
    expect(layoutGrid?.children.length).toBe(4);
    expect(layoutGrid?.lastElementChild?.textContent).toContain("Projects");
    for (const section of container.querySelectorAll('[data-filter-section]')) {
      const button = section.querySelector<HTMLButtonElement>('button[aria-controls]')!;
      expect(button.getAttribute("aria-expanded")).toBe("true");
      const content = document.getElementById(button.getAttribute("aria-controls")!)!;
      expect(content.hidden).toBe(false);
      act(() => button.click());
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(content.hidden).toBe(true);
      act(() => button.click());
      expect(content.hidden).toBe(false);
    }
    expect(popoverContent?.textContent).toContain("Live runs only");
    const creationToggle = Array.from(popoverContent?.querySelectorAll("label") ?? []).find((label) => label.textContent?.includes("show agent-created tasks"));
    expect(creationToggle?.textContent).toBe("show agent-created tasks");
    expect(creationToggle?.querySelector("input")?.checked).toBe(false);
  });

  it("turns every group into an accordion in a narrow panel and preserves search through resizing", () => {
    const root = createRoot(container);
    act(() => root.render(<IssueFiltersPopover presentation="streamlined" state={{ ...defaultIssueFilterState, assignees: ["6"] }} onChange={vi.fn()} activeFilterCount={1}
      agents={Array.from({ length: 7 }, (_, index) => ({ id: String(index), name: `Agent ${index}` }))}
      projects={[{ id: "project", name: "My project" }]} />));
    act(() => resize(400));
    expect(container.querySelector('[data-filter-layout="compact"]')?.className).toContain("grid-cols-1");
    for (const section of container.querySelectorAll('[data-filter-section]')) {
      expect(section.querySelector('button[aria-expanded="false"]')).not.toBeNull();
    }
    const responsible = container.querySelector('[data-filter-section="Responsible"]')!;
    act(() => (responsible.querySelector('button[aria-controls]') as HTMLButtonElement).click());
    expect(responsible.querySelector('button[aria-expanded="true"]')).not.toBeNull();
    const input = responsible.querySelector<HTMLInputElement>('input[aria-label="Search responsible"]')!;
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Agent 6"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => resize(960));
    expect(container.querySelector('[data-filter-layout="wide"]')).not.toBeNull();
    expect(input.value).toBe("Agent 6");
    expect(responsible.querySelectorAll('input[type="checkbox"]:checked').length).toBe(1);
    act(() => resize(400));
    expect(responsible.querySelector('button[aria-expanded="true"]')).not.toBeNull();
    expect(input.value).toBe("Agent 6");
    expect(responsible.querySelectorAll('input[type="checkbox"]:checked').length).toBe(1);
    act(() => root.unmount());
  });

  it("keeps all agents selectable in the Responsible filter", () => {
    const root = createRoot(container);
    act(() => root.render(<IssueFiltersPopover currentUserId="user-1" state={defaultIssueFilterState} onChange={vi.fn()} activeFilterCount={0} agents={[
      { id: "chief", name: "Chief" },
      { id: "lead", name: "Lead" },
      { id: "worker", name: "Worker" },
    ]} />));
    const options = container.querySelector('[data-filter-options="responsible"]')!;
    expect(Array.from(options.querySelectorAll("label")).map(label => label.textContent)).toEqual(["No responsible", "Me", "Chief", "Lead", "Worker"]);
    expect(options.querySelector("h4")).toBeNull();
    act(() => root.unmount());
  });

  it("uses workflow order, exclusive quick chips, archived icon and no Creator controls", () => {
    const onChange = vi.fn(); const root = createRoot(container);
    act(() => root.render(<IssueFiltersPopover enableArchiveFilter state={defaultIssueFilterState} onChange={onChange} activeFilterCount={0}
      creators={[{id: "user:u1", label: "User One", kind: "user"}]} />));
    const labels = Array.from(container.querySelectorAll('[data-filter-section="Status"] label'));
    expect(labels.map(label => label.querySelector('span.text-sm')?.textContent)).toEqual([
      "Inbox", "Up Next", "In Progress", "Blocked", "Ready for Review", "Complete", "Cancelled", "Failed", "Archived",
    ]);
    expect(labels.at(-1)?.querySelector('svg.lucide-archive')).not.toBeNull();
    expect(container.querySelector('[data-filter-section="Creator"]')).toBeNull();
    expect(container.querySelector('input[placeholder="Search creators..."]')).toBeNull();
    const quick = (text: string) => Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === text)!;
    act(() => quick("Inbox").click()); expect(onChange).toHaveBeenLastCalledWith({statuses: ["inbox"]});
    act(() => quick("Blocked").click()); expect(onChange).toHaveBeenLastCalledWith({statuses: ["blocked"]});
    expect(Array.from(container.querySelectorAll('button')).some(button => button.textContent === "Complete")).toBe(false);
    act(() => root.unmount());
  });

  it("does not leave a blank fourth column when Projects is unavailable", () => {
    const root = createRoot(container);
    act(() => root.render(<IssueFiltersPopover state={defaultIssueFilterState} onChange={vi.fn()} activeFilterCount={0} />));
    expect(container.querySelector('[data-filter-layout="wide"]')?.children.length).toBe(3);
    expect(container.querySelector('[data-filter-layout="wide"]')?.className).toContain("grid-cols-3");
    act(() => root.unmount());
  });

  it("keeps Archived a visibility toggle and the Status choices static in the refreshed filter", () => {
    const root = createRoot(container);
    const onChange = vi.fn();
    act(() => root.render(<IssueFiltersPopover presentation="refreshed" enableArchiveFilter
      state={{ ...defaultIssueFilterState, statuses: ["up_next"] }} onChange={onChange} activeFilterCount={1} />));
    const statuses = container.querySelector('[data-filter-options="statuses"]')!;
    const archived = statuses.querySelector<HTMLInputElement>('input[aria-label="Archived"]')!;
    expect(statuses.querySelector('svg.lucide-archive')).not.toBeNull();
    expect(statuses.querySelector('[data-task-status="in_progress"]')).not.toBeNull();
    expect(statuses.querySelectorAll('[data-task-working]')).toHaveLength(1);
    expect(statuses.querySelector('[data-task-working]')?.getAttribute('data-task-status')).toBe('in_progress');
    act(() => archived.click());
    expect(onChange).toHaveBeenLastCalledWith({ archiveState: "all" });
    act(() => root.unmount());
  });

  it("includes archived chats from Status without changing selected statuses in either layout", () => {
    const root = createRoot(container);
    const onChange = vi.fn();
    const state = { ...defaultIssueFilterState, statuses: ["up_next"] };
    const checkbox = () => Array.from(container.querySelectorAll<HTMLLabelElement>('[data-filter-section="Status"] label'))
      .find(label => label.textContent === "Archived")?.querySelector<HTMLInputElement>('input')!;
    act(() => root.render(<IssueFiltersPopover enableArchiveFilter state={state} onChange={onChange} activeFilterCount={1} />));
    expect(checkbox().checked).toBe(false);
    expect(container.querySelector('[data-filter-section="Visibility"] select')).toBeNull();
    act(() => checkbox().click());
    expect(onChange).toHaveBeenLastCalledWith({ archiveState: "all" });
    act(() => root.render(<IssueFiltersPopover enableArchiveFilter state={{ ...state, archiveState: "all" }} onChange={onChange} activeFilterCount={2} />));
    expect(checkbox().checked).toBe(true);
    act(() => resize(400));
    expect(checkbox().checked).toBe(true);
    act(() => checkbox().click());
    expect(onChange).toHaveBeenLastCalledWith({ archiveState: "active" });
    expect(state.statuses).toEqual(["up_next"]);
    act(() => root.render(<IssueFiltersPopover enableArchiveFilter state={{...state, archiveState: "all"}} onChange={onChange} activeFilterCount={2} />));
    const clear = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent === "Clear")!;
    act(() => clear.click());
    expect(onChange).toHaveBeenLastCalledWith(defaultIssueFilterState);
    act(() => root.render(<IssueFiltersPopover enableArchiveFilter state={defaultIssueFilterState} onChange={onChange} activeFilterCount={0} />));
    expect(checkbox().checked).toBe(false);
    act(() => root.render(<IssueFiltersPopover state={state} onChange={onChange} activeFilterCount={1} />));
    expect(checkbox()).toBeUndefined();
    act(() => root.unmount());
  });

  it("hides the Priority filter section while priority UI is off (PAP-411)", () => {
    const root = createRoot(container);

    act(() => {
      root.render(
        <IssueFiltersPopover
          presentation="streamlined"
          state={defaultIssueFilterState}
          onChange={vi.fn()}
          activeFilterCount={0}
          agents={[{ id: "agent-1", name: "Agent One" }]}
          projects={[{ id: "project-1", name: "Project One" }]}
          labels={[{ id: "label-1", name: "Bug", color: "#ff0000" }]}
          enableAgentCreatedVisibilityFilter
        />,
      );
    });

    const popoverContent = container.querySelector("[data-testid='popover-content']");
    expect(popoverContent).not.toBeNull();
    // Status section still renders, Priority section is gated off (PAP-411).
    expect(popoverContent?.textContent).toContain("Status");
    expect(popoverContent?.textContent).not.toContain("Priority");
  });

  it("searches long option lists while the popover remains the only scroll owner", () => {
    const root = createRoot(container);
    const agents = Array.from({ length: 7 }, (_, index) => ({
      id: `agent-${index + 1}`,
      name: `Agent ${index + 1}`,
    }));

    act(() => {
      root.render(
        <IssueFiltersPopover
          presentation="streamlined"
          state={defaultIssueFilterState}
          onChange={vi.fn()}
          activeFilterCount={0}
          agents={agents}
          enableExternalObjectFilters={false}
        />,
      );
    });

    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search responsible"]');
    expect(input).not.toBeNull();
    act(() => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      valueSetter?.call(input, "Agent 7");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const responsibleOptions = container.querySelector('[data-filter-options="responsible"]');
    expect(responsibleOptions?.textContent).toContain("Agent 7");
    expect(responsibleOptions?.textContent).not.toContain("Agent 1");
    expect(container.querySelector('[data-testid="popover-content"]')?.querySelectorAll(".overflow-y-auto").length).toBe(0);

    act(() => root.unmount());
  });

  it("restores per-section scrolling and hides added option searches in legacy presentation", () => {
    const root = createRoot(container);
    const agents = Array.from({ length: 7 }, (_, index) => ({
      id: `agent-${index + 1}`,
      name: `Agent ${index + 1}`,
    }));

    act(() => {
      root.render(
        <IssueFiltersPopover
          state={defaultIssueFilterState}
          onChange={vi.fn()}
          activeFilterCount={0}
          agents={agents}
          projects={Array.from({ length: 7 }, (_, index) => ({
            id: `project-${index + 1}`,
            name: `Project ${index + 1}`,
          }))}
          presentation="legacy"
          enableExternalObjectFilters={false}
        />,
      );
    });

    const popoverContent = container.querySelector("[data-testid='popover-content']");
    expect(popoverContent?.className).toContain("overflow-y-auto");
    expect(container.querySelector('input[aria-label="Search responsible"]')).toBeNull();
    expect(container.querySelector('[data-filter-options="responsible"]')?.className).toContain("overflow-y-auto");
    expect(container.querySelector('[data-filter-options="projects"]')?.className).toContain("overflow-y-auto");

    act(() => root.unmount());
  });

  it("integrates Inbox category and approval status into the filter menu", () => {
    const root = createRoot(container);
    const onChange = vi.fn();
    const onCategoryChange = vi.fn();
    const onApprovalStatusChange = vi.fn();
    const onClear = vi.fn();

    act(() => {
      root.render(
        <IssueFiltersPopover
          presentation="streamlined"
          state={defaultIssueFilterState}
          onChange={onChange}
          activeFilterCount={2}
          enableExternalObjectFilters={false}
          inboxScopeFilters={{
            category: "approvals",
            approvalStatus: "actionable",
            showApprovalStatus: true,
            onCategoryChange,
            onApprovalStatusChange,
            onClear,
          }}
        />,
      );
    });

    const categoryOptions = container.querySelector('[data-filter-options="inbox-category"]');
    const approvalOptions = container.querySelector('[data-filter-options="inbox-approval-status"]');
    expect(categoryOptions?.textContent).toContain("All categories");
    expect(categoryOptions?.querySelector('button[aria-pressed="true"]')?.textContent).toContain("Approvals");
    expect(approvalOptions?.querySelector('button[aria-pressed="true"]')?.textContent).toContain("Needs action");

    const allCategoriesButton = Array.from(categoryOptions?.querySelectorAll("button") ?? [])
      .find((button) => button.textContent?.includes("All categories"));
    const resolvedButton = Array.from(approvalOptions?.querySelectorAll("button") ?? [])
      .find((button) => button.textContent?.includes("Resolved"));
    act(() => allCategoriesButton?.click());
    act(() => resolvedButton?.click());
    expect(onCategoryChange).toHaveBeenCalledWith("everything");
    expect(onApprovalStatusChange).toHaveBeenCalledWith("resolved");

    const clearButton = Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Clear");
    act(() => clearButton?.click());
    expect(onChange).toHaveBeenCalledWith(defaultIssueFilterState);
    expect(onClear).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });
});
