// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DndContextProps, Modifier } from "@dnd-kit/core";
import type { Transform } from "@dnd-kit/utilities";
import { NativeProjectDragArea, NativeProjectSortableRow } from "./TaskNavigationMenus";

const capture = vi.hoisted(() => ({
  events: null as DndContextProps | null, mouse: vi.fn(), sortable: vi.fn(),
  mobile: false, reduced: false, dragging: false,
  transform: null as Transform | null, transition: undefined as string | undefined,
}));
vi.mock("@/context/SidebarContext", () => ({ useSidebar: () => ({ isMobile: capture.mobile }) }));
vi.mock("motion/react", async original => ({ ...await original<typeof import("motion/react")>(), useReducedMotion: () => capture.reduced }));
vi.mock("@dnd-kit/core", async original => ({ ...await original<typeof import("@dnd-kit/core")>(), DndContext: (props: DndContextProps) => { capture.events = props; return props.children; } }));
vi.mock("@dnd-kit/sortable", async original => ({
  ...await original<typeof import("@dnd-kit/sortable")>(),
  SortableContext: ({ children }: { children: React.ReactNode }) => children,
  useSortable: (options: unknown) => {
    capture.sortable(options);
    return { setNodeRef: () => {}, listeners: { onMouseDown: capture.mouse },
      isDragging: capture.dragging, transform: capture.transform, transition: capture.transition };
  },
}));
let host: HTMLDivElement, root: Root;
const click = vi.fn(), move = vi.fn(), key = vi.fn();
async function render() {
  await act(async () => root.render(<NativeProjectDragArea ids={["a", "b"]} move={move}>
    <NativeProjectSortableRow project={{ id: "a" } as never} row={
      <div role="treeitem" aria-level={1} aria-expanded={false} tabIndex={0}
        style={{ position: "absolute", top: 96 }} onClick={click} onKeyDown={key}>
        <span>Project</span><button>Menu</button>
      </div>
    } />
  </NativeProjectDragArea>));
  return host.firstElementChild as HTMLElement;
}
beforeEach(() => {
  vi.clearAllMocks(); capture.mobile = capture.reduced = capture.dragging = false;
  capture.transform = null; capture.transition = undefined; capture.events = null;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("reorders project IDs only, suppresses drag/cancel clicks and excludes nested controls", async () => {
  const row = await render(); row.click(); expect(click).toHaveBeenCalledTimes(1);
  row.querySelector("button")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(capture.mouse).not.toHaveBeenCalled();
  row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); expect(capture.mouse).toHaveBeenCalledOnce();
  capture.events!.onDragStart!({} as never);
  capture.events!.onDragEnd!({ active: { id: "a" }, over: { id: "b" } } as never);
  row.click(); expect(click).toHaveBeenCalledTimes(1); expect(move).toHaveBeenCalledWith("a", "b");
  capture.events!.onDragCancel!({} as never); row.click(); expect(click).toHaveBeenCalledTimes(1);
});

it("applies moving/sibling transforms and transitions without losing absolute tree positioning or keyboard behavior", async () => {
  capture.transform = { x: 0, y: 32, scaleX: 1, scaleY: 1 };
  capture.transition = "transform 200ms ease";
  let row = await render();
  expect(row.style.transform).toContain("translate3d(0px, 32px, 0)");
  expect(row.style.transition).toBe(capture.transition); expect(row.style.top).toBe("96px");
  expect(row.getAttribute("role")).toBe("treeitem"); expect(row.getAttribute("aria-level")).toBe("1");
  row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); expect(key).toHaveBeenCalledOnce();
  capture.dragging = true; capture.transition = undefined; row = await render();
  expect(row.dataset.projectDragging).toBe("true"); expect(row.className).toContain("bg-sidebar-accent");
  expect(row.style.zIndex).toBe("var(--z-1)"); expect(row.style.opacity).toBe("");
});

it("disables physical mobile sorting and reduced-motion transitions while preserving direct positioning", async () => {
  capture.mobile = true; capture.reduced = true;
  capture.transform = { x: 0, y: 32, scaleX: 1, scaleY: 1 }; capture.transition = "transform 200ms ease";
  const row = await render();
  expect(capture.sortable).toHaveBeenCalledWith({ id: "a", disabled: true });
  expect(row.style.transition).toBe("none"); expect(row.style.transform).toContain("32px");
});

it("constrains movement to the vertical list/scrollport intersection without scaling", async () => {
  await render(); const modifier = capture.events!.modifiers![0];
  const rect = (top: number, bottom: number) => ({ top, bottom, left: 8, right: 308, width: 300, height: bottom - top });
  const args = { transform: { x: 900, y: 900, scaleX: 2, scaleY: 2 }, draggingNodeRect: rect(200, 232),
    containerNodeRect: rect(100, 700), scrollableAncestorRects: [rect(120, 500)] } as Parameters<Modifier>[0];
  expect(modifier(args)).toEqual({ x: 0, y: 268, scaleX: 1, scaleY: 1 });
  expect(modifier({ ...args, transform: { ...args.transform, y: -900 } }).y).toBe(-80);
  expect(modifier({ ...args, scrollableAncestorRects: [] }).y).toBe(468);
  expect(modifier({ ...args, containerNodeRect: null }).y).toBe(268);
  expect(modifier({ ...args, draggingNodeRect: null, activeNodeRect: null })).toEqual({ x: 0, y: 0, scaleX: 1, scaleY: 1 });
  expect(modifier({ ...args, containerNodeRect: null, scrollableAncestorRects: [] }).y).toBe(0);
});
