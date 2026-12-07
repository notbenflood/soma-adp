// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MobileSidebar } from "./MobileSidebar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Fixture() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <main>
        <button type="button" onClick={() => setOpen(true)}>Open sidebar</button>
        <button type="button">Workspace action</button>
      </main>
      <MobileSidebar open={open} onOpenChange={setOpen} footer={<button type="button">Account</button>}>
        <button type="button">Tasks</button>
      </MobileSidebar>
    </>
  );
}

it("traps mobile navigation focus and restores the opener after Escape", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Fixture />));
    const opener = host.querySelector<HTMLButtonElement>("main button")!;
    await act(async () => {
      opener.focus();
      opener.click();
    });

    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    const first = dialog.querySelector<HTMLButtonElement>('button')!;
    expect(dialog.classList.contains("inset-0")).toBe(true);
    expect(document.activeElement).toBe(first);
    expect(host.querySelector("main")?.getAttribute("aria-hidden")).toBe("true");

    const last = [...dialog.querySelectorAll<HTMLButtonElement>("button")].at(-1)!;
    await act(async () => {
      last.focus();
      last.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(first);

    await act(async () => {
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector("main")?.hasAttribute("aria-hidden")).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
