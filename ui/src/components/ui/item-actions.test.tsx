// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openItemActions } from "@/lib/item-actions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  document.addEventListener("contextmenu", openItemActions);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.removeEventListener("contextmenu", openItemActions);
  host.remove();
});

function Actions({ name, disabled, onOpenChange }: {
  name: string;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return <DropdownMenu modal={false} onOpenChange={onOpenChange}>
    <DropdownMenuTrigger itemActions disabled={disabled} aria-label={`Actions for ${name}`}>…</DropdownMenuTrigger>
    <DropdownMenuContent>
      <DropdownMenuItem>{`Open ${name}`}</DropdownMenuItem>
      <DropdownMenuItem disabled>{`Delete ${name}`}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

async function contextMenu(selector: string) {
  const event = new MouseEvent("contextmenu", { button: 2, bubbles: true, cancelable: true });
  await act(async () => host.querySelector(selector)!.dispatchEvent(event));
  return event.defaultPrevented;
}

function menuItems() {
  return [...document.querySelectorAll("[role=menuitem]")].map(item => ({
    label: item.textContent,
    disabled: item.hasAttribute("data-disabled"),
  }));
}

it("opens the exact nested item's existing actions without selecting or navigating the row", async () => {
  const select = vi.fn();
  const outerOpen = vi.fn();
  await act(async () => root.render(
    <div data-item-actions onClick={select}>
      <Actions name="Project" onOpenChange={outerOpen} />
      <div data-item-actions>
        <a id="task" href="/issues/DEMO-68" onClick={select}>Task title</a>
        <Actions name="Task" />
      </div>
    </div>,
  ));

  expect(await contextMenu("#task")).toBe(true);
  const expected = [{ label: "Open Task", disabled: false }, { label: "Delete Task", disabled: true }];
  expect(menuItems()).toEqual(expected);
  expect(select).not.toHaveBeenCalled();
  expect(outerOpen).not.toHaveBeenCalled();

  const item = document.querySelector('[role=menuitem]')!;
  await act(async () => item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(menuItems()).toEqual([]);
  const trigger = host.querySelector('[aria-label="Actions for Task"]')!;
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  await act(async () => trigger.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerType: "mouse", bubbles: true })));
  expect(menuItems()).toEqual(expected);
});

it("keeps the native context menu on input fields, other controls, disabled items and unscoped areas", async () => {
  await act(async () => root.render(
    <>
      <div data-item-actions>
        <input id="input" />
        <button id="other-control">Other action</button>
        <a id="nested-link-button" data-slot="button" href="/other">Other navigation</a>
        <div data-item-actions id="no-menu">Empty group</div>
        <Actions name="Available" />
      </div>
      <div data-item-actions id="disabled"><Actions name="Disabled" disabled /></div>
      <div id="outside">Outside</div>
    </>,
  ));
  for (const selector of ["#input", "#other-control", "#nested-link-button", "#no-menu", "#disabled", "#outside"]) {
    expect(await contextMenu(selector), selector).toBe(false);
  }
  expect(menuItems()).toEqual([]);
});
