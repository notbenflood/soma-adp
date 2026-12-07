// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeSelect } from "./select";

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  HTMLElement.prototype.scrollIntoView ??= () => {};
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});

async function key(target: Element, value: string) {
  await act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
  });
}

it("selects an empty option by keyboard and submits its native value once", async () => {
  const onChange = vi.fn();
  const formChange = vi.fn();
  await act(() => {
    root.render(
      <form onChange={formChange}>
        <label htmlFor="target">Target</label>
        <NativeSelect id="target" name="target" defaultValue="workspace" onChange={event => onChange(event.currentTarget.value)}>
          <option value="workspace">Workspace</option>
          <optgroup label="Unavailable" disabled><option value="other">Other workspace</option></optgroup>
          <option value="">No workspace</option>
        </NativeSelect>
      </form>,
    );
  });
  const form = host.querySelector("form")!;
  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  expect(trigger.labels?.[0]?.textContent).toBe("Target");
  expect(host.querySelectorAll("select")).toHaveLength(1);
  expect(host.querySelector("select")?.hidden).toBe(true);
  expect(trigger.textContent).toBe("Workspace");
  trigger.focus();
  await key(trigger, "ArrowDown");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Workspace"));
  await key(document.activeElement!, "ArrowDown");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("No workspace"));
  await key(document.activeElement!, "Enter");
  expect(onChange).toHaveBeenCalledExactlyOnceWith("");
  expect(formChange).toHaveBeenCalledTimes(1);
  expect(new FormData(form).getAll("target")).toEqual([""]);
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  await act(async () => form.reset());
  expect(new FormData(form).get("target")).toBe("workspace");
  expect(trigger.textContent).toBe("Workspace");
  expect(onChange).toHaveBeenCalledTimes(1);
});

it("reads dynamic controlled options and focuses the visible trigger on invalid submission", async () => {
  const render = (ready: boolean) => act(() => root.render(
    <form>
      <NativeSelect name="target" aria-label="Target" value="" required>
        {ready ? <option value="">Choose a target</option> : null}
        {ready ? <option value="workspace">Workspace</option> : null}
      </NativeSelect>
    </form>,
  ));
  await render(false);
  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  expect(trigger.disabled).toBe(true);
  await render(true);
  expect(trigger.disabled).toBe(false);
  expect(trigger.textContent).toBe("Choose a target");
  await act(() => expect(host.querySelector("form")!.checkValidity()).toBe(false));
  expect(trigger.getAttribute("aria-invalid")).toBe("true");
  expect(host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  expect(document.activeElement).toBe(trigger);
});
