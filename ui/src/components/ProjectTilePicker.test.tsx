// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectTilePicker } from "./ProjectTilePicker";
vi.mock("./ui/flyout-appearance", () => ({ useFlyoutAppearance: () => "default" }));
let root: ReturnType<typeof createRoot>;
afterEach(async () => { if (root) await act(async () => root.unmount()); document.body.innerHTML = ""; });
it("keeps a stable grid for all, one and no results, resets filtered scroll and keeps native selection open", async () => {
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const select = vi.fn();
  await act(async () => root.render(<ProjectTilePicker color={null} icon="folder" onSelect={select} />));
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  const popup = document.querySelector('[data-slot="popover-content"]')!;
  expect(popup.className).toContain("max-h-(--radix-popover-content-available-height)");
  expect(popup.className).toContain("overflow-y-auto");
  const grid = popup.querySelector<HTMLDivElement>(".grid-cols-7")!;
  const input = popup.querySelector<HTMLInputElement>('input[placeholder="Search icons..."]')!;
  async function search(value: string) {
    grid.scrollTop = 124;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(grid.scrollTop).toBe(0);
    expect(grid.classList).toContain("h-40"); expect(grid.classList).toContain("content-start");
    expect(document.activeElement).toBe(input);
  }
  await search("Comet");
  expect(grid.querySelectorAll("button")).toHaveLength(1);
  await act(async () => grid.querySelector<HTMLButtonElement>("button")!.click());
  expect(select).toHaveBeenCalledWith({ icon: "comet" }); expect(document.querySelector('[data-slot="popover-content"]')).not.toBeNull();
  await search("no-matching-icon"); expect(grid.textContent).toContain("No icons match");
  await search(""); expect(grid.querySelectorAll("button").length).toBeGreaterThan(10);
  const firstShape = grid.querySelector<HTMLButtonElement>("button")!;
  expect(firstShape.getAttribute("aria-label")).toBe("Sharp square");
  await act(async () => firstShape.click());
  expect(select).toHaveBeenLastCalledWith({ icon: "sharp-square" });
  const swatches = popup.querySelector(".grid-cols-5")!;
  const neutral = swatches.querySelector<HTMLButtonElement>('[aria-label="Reset to neutral gray"]')!;
  expect(swatches.querySelector("svg")).toBeNull();
  expect(swatches.querySelectorAll("button")).toHaveLength(10);
  expect(swatches.lastElementChild).toBe(neutral);
  expect(neutral.getAttribute("aria-pressed")).toBe("true");
  await act(async () => neutral.click());
  expect(select).toHaveBeenCalledWith({ color: null }); expect(document.querySelector('[data-slot="popover-content"]')).not.toBeNull();
});

it("keeps the sharp square when changing a project's background image", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const select = vi.fn();
  const render = (icon: string) => act(async () => root.render(<ProjectTilePicker color={null} icon={icon} onSelect={select} />));
  await render("image:ocean-blue");
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  const sharp = document.querySelector<HTMLButtonElement>('button[aria-label="Sharp square"]')!;
  await act(async () => sharp.click());
  expect(select).toHaveBeenLastCalledWith({ icon: "image:ocean-blue:sharp-square" });
  await render("image:ocean-blue:sharp-square");
  expect(sharp.getAttribute("aria-pressed")).toBe("true");
  const gold = document.querySelector<HTMLButtonElement>('button[aria-label="Gold"]')!;
  await act(async () => gold.click());
  expect(select).toHaveBeenLastCalledWith({ icon: "image:gold:sharp-square" });
  const rounded = document.querySelector<HTMLButtonElement>('button[aria-label="Full square"]')!;
  await act(async () => rounded.click());
  expect(select).toHaveBeenLastCalledWith({ icon: "image:ocean-blue" });
});
