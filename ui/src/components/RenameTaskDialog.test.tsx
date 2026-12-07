// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RenameTaskDialog } from "./RenameTaskDialog";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe("RenameTaskDialog", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });
  const input = () => document.querySelector<HTMLInputElement>('input[aria-label="Task name"]')!;
  async function change(value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function submit() { await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); }

  it("loads the saved title, saves a trimmed name and closes only after success", async () => {
    const save = vi.fn().mockResolvedValue({ title: "New name" });
    const close = vi.fn();
    await act(async () => root.render(<RenameTaskDialog title="Old name" onSave={save} onClose={close} />));
    expect(input().value).toBe("Old name");
    await change("  New name  "); await submit();
    expect(save).toHaveBeenCalledWith("New name"); expect(close).toHaveBeenCalledOnce();
  });

  it("cancel does not save; reopening uses the current server title", async () => {
    const save = vi.fn(); const close = vi.fn();
    await act(async () => root.render(<RenameTaskDialog title="Original" onSave={save} onClose={close} />));
    await change("Unsaved");
    await act(async () => { Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Cancel")!.click(); });
    expect(save).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    await act(async () => root.render(<RenameTaskDialog title="Saved after reload" onSave={save} onClose={close} />));
    expect(input().value).toBe("Saved after reload");
  });

  it("retains the edit and shows a retryable inline error when persistence fails", async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error("server unavailable")).mockResolvedValueOnce({});
    const close = vi.fn();
    await act(async () => root.render(<RenameTaskDialog title="Original" onSave={save} onClose={close} />));
    await change("Keep this edit"); await submit();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Try Save again");
    expect(input().value).toBe("Keep this edit"); expect(close).not.toHaveBeenCalled();
    await submit(); expect(close).toHaveBeenCalledOnce();
  });

  it("rejects blank names and prevents duplicate saves while persistence is pending", async () => {
    let finish!: () => void;
    const save = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    await act(async () => root.render(<RenameTaskDialog title="Original" onSave={save} onClose={() => {}} />));
    await change("  "); await submit(); expect(save).not.toHaveBeenCalled();
    await change("New"); await submit(); await submit();
    expect(save).toHaveBeenCalledOnce(); expect(input().disabled).toBe(true);
    await act(async () => finish());
  });
});
