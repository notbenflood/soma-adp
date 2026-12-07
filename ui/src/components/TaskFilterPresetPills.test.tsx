// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi, afterEach } from "vitest";
import { TaskFilterPresetPills } from "./TaskFilterPresetPills";
import { defaultIssueFilterState } from "../lib/issue-filters";
vi.mock("./ui/dropdown-menu", () => ({
  DropdownMenu: ({
    children
  }: any) => <>{children}</>,
  DropdownMenuTrigger: ({
    children
  }: any) => children,
  DropdownMenuContent: ({
    children
  }: any) => <>{children}</>,
  DropdownMenuItem: ({
    children,
    onSelect
  }: any) => <button onClick={onSelect}>{children}</button>
}));
vi.mock("./ui/dialog", () => ({
  Dialog: ({
    open,
    children
  }: any) => open ? <>{children}</> : null,
  DialogContent: ({
    children
  }: any) => <div>{children}</div>,
  DialogHeader: ({
    children
  }: any) => <>{children}</>,
  DialogTitle: ({
    children
  }: any) => <h2>{children}</h2>,
  DialogFooter: ({
    children
  }: any) => <>{children}</>
}));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
const state = {
  ...defaultIssueFilterState,
  assignees: ["__me"],
  archiveState: "all" as const,
  showChildTasks: true,
  inboxCategory: "approvals",
  inboxApprovalStatus: "resolved"
};
async function render(data = {
  presets: [],
  defaultPresetId: null
} as any) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const controller = {
    scope: "c1:u1",
    enabled: true,
    data,
    change: vi.fn(),
    save: vi.fn(async () => data)
  };
  await act(async () => root.render(<TaskFilterPresetPills state={state} controller={controller as any} />));
  return controller;
}
async function click(text: string) {
  await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent === text)!.click());
}
async function name(value: string) {
  await act(async () => {
    const input = host.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', {
      bubbles: true
    }));
  });
}
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
it("always shows pills and saves all current dropdown selections as a named custom preset", async () => {
  const controller = await render();
  expect(host.textContent).not.toContain("Quick filters");
  const plus = host.querySelector<HTMLButtonElement>('[aria-label="Save current filters as preset"]')!;
  expect(plus.className).toContain('ml-auto');
  await act(async () => plus.click());
  await name("My work");
  await click("Save");
  expect(controller.save).toHaveBeenCalledWith(expect.objectContaining({
    operation: "save",
    name: "My work",
    filters: expect.objectContaining({
      assignees: ["__me"],
      archiveState: "all",
      showChildTasks: true,
      inboxCategory: "approvals",
      inboxApprovalStatus: "resolved"
    })
  }));
});
it("provides keyboard/touch options for builtins and preserves their statuses when renamed/defaulted", async () => {
  const controller = await render({
    presets: [{
      id: "builtin:inbox",
      name: "Ideas",
      filters: {
        ...defaultIssueFilterState,
        statuses: ["backlog"]
      }
    }],
    defaultPresetId: null
  });
  expect(host.querySelector('[aria-label="Options for Ideas"]')).not.toBeNull();
  await click("Ideas");
  expect(controller.change).toHaveBeenCalledWith({
    statuses: ["backlog"]
  });
  const rename = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).filter(button => button.textContent === 'Rename')[2]!;
  await act(async () => rename.click());
  await name("Later");
  await click("Save");
  expect(controller.save).toHaveBeenCalledWith(expect.objectContaining({
    operation: "rename",
    id: "builtin:inbox",
    name: "Later",
    filters: expect.objectContaining({
      statuses: ["backlog"]
    })
  }));
  const defaults = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).filter(button => button.textContent === 'Set as default');
  await act(async () => defaults[2]!.click());
  expect(controller.save).toHaveBeenLastCalledWith(expect.objectContaining({
    operation: "setDefault",
    id: "builtin:inbox",
    filters: expect.objectContaining({
      statuses: ["backlog"]
    })
  }));
});
it("allows removal only for custom pills and reports mutation failures", async () => {
  const controller = await render({
    presets: [{
      id: "custom",
      name: "Saved",
      filters: state
    }],
    defaultPresetId: null
  });
  expect(Array.from(host.querySelectorAll('button')).filter(button => button.textContent === 'Remove')).toHaveLength(1);
  controller.save.mockRejectedValueOnce(new Error("Not saved"));
  await click("Remove");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Not saved');
});
