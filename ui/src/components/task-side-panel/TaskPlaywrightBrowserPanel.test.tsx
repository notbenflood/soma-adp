// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskPlaywrightBrowserPanel } from "./TaskPlaywrightBrowserPanel";
import { issuesApi } from "@/api/issues";
import { CommentSubmissionUnknownError } from "@/lib/comment-submit-result";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const browser = vi.hoisted(() => ({
  sessionAvailable: true,
  pages: [{ pageId: "page-1", title: "First page", url: "https://one.example/" }, { pageId: "page-2", title: "Second page", url: "https://two.example/" }],
  action: vi.fn(async (_issueId: string, input: { action: string; pageId?: string }) => {
    if (input.action === "open") browser.sessionAvailable = true;
    const tab = browser.pages.find((page) => page.pageId === input.pageId);
    return input.action === "screenshot" ? { available: true, pageId: input.pageId, png: "cG5n" }
      : { available: true, ...tab, text: "Accessible page snapshot", tabs: browser.pages };
  }),
  create: vi.fn(async () => {
    const tab = { pageId: "page-3", title: "Third page", url: "about:blank" };
    browser.pages.push(tab);
    return { available: true, ...tab, tabs: browser.pages };
  }),
  close: vi.fn(async (_issueId: string, pageId: string) => {
    browser.pages = browser.pages.filter((tab) => tab.pageId !== pageId);
    return { available: true, tabs: browser.pages };
  }),
}));
vi.mock("@/api/playwright-browser", () => ({ playwrightBrowserApi: {
  tabs: vi.fn(async () => ({ available: browser.sessionAvailable, tabs: browser.sessionAvailable ? browser.pages : [] })),
  action: browser.action, createTab: browser.create, closeTab: browser.close,
} }));
vi.mock("@/api/issues", () => ({ issuesApi: {
  uploadAttachment: vi.fn(async () => ({ id: "attachment-1" })),
  addComment: vi.fn(async () => ({ id: "comment-1" })),
  deleteAttachment: vi.fn(async () => ({ ok: true })),
} }));

describe("task Playwright browser tabs", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    browser.sessionAvailable = true;
    browser.pages = [{ pageId: "page-1", title: "First page", url: "https://one.example/" }, { pageId: "page-2", title: "Second page", url: "https://two.example/" }];
    browser.action.mockClear(); browser.create.mockClear(); browser.close.mockClear();
    vi.mocked(issuesApi.uploadAttachment).mockReset().mockResolvedValue({ id: "attachment-1" } as never);
    vi.mocked(issuesApi.addComment).mockReset().mockResolvedValue({ id: "comment-1" } as never);
    vi.mocked(issuesApi.deleteAttachment).mockReset().mockResolvedValue({ ok: true } as never);
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });
  async function click(selector: string) {
    await act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
  }
  async function openTabsMenu() {
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="Switch browser tab"]')!
      .dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
  }
  it("selects, creates and closes pages without targeting the wrong page", async () => {
    await act(async () => root.render(<TaskPlaywrightBrowserPanel companyId="company-1" issueId="issue-1" />));
    expect(container.querySelector('[role="toolbar"][aria-label="Browser"]')).not.toBeNull();
    expect(container.querySelector('[role="group"][aria-label="Browser tabs"]')).toBeNull();
    await openTabsMenu();
    const second = document.querySelector('[role="menuitem"][aria-label="Select browser tab Second page"]');
    await act(async () => (second as HTMLElement).click());
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "screenshot", pageId: "page-2" });
    await openTabsMenu();
    const newTab = Array.from(document.querySelectorAll('[role="menuitem"]')).find((item) => item.textContent?.includes("New tab"));
    await act(async () => (newTab as HTMLElement).click());
    expect(browser.create).toHaveBeenCalledWith("issue-1");
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "screenshot", pageId: "page-3" });
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!
      .dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    const close = Array.from(document.querySelectorAll('[role="menuitem"]')).find((item) => item.textContent?.includes("Close current tab"))!;
    await act(async () => close.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(browser.close).toHaveBeenCalledWith("issue-1", "page-3");
    expect(browser.action).toHaveBeenLastCalledWith("issue-1", { action: "snapshot", pageId: "page-1" });
  });
  it("opens its session automatically and accepts a bare hostname", async () => {
    browser.sessionAvailable = false;
    await act(async () => root.render(<TaskPlaywrightBrowserPanel companyId="company-1" issueId="issue-1" />));
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "open" });
    expect(container.textContent).not.toContain("Open a browser session for this task.");
    const address = container.querySelector<HTMLInputElement>('input[aria-label="Browser address"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(address, "google.com");
      address.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLFormElement>("form")!.requestSubmit());
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "navigate", pageId: "page-1", url: "https://google.com" });
    for (const [query, url] of [
      ["weather tomorrow", "https://www.google.com/search?q=weather%20tomorrow"],
      ["weather", "https://www.google.com/search?q=weather"],
    ]) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(address, query);
        address.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => container.querySelector<HTMLFormElement>("form")!.requestSubmit());
      expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "navigate", pageId: "page-1", url });
    }
  });
  it("sends real back and forward actions to the selected tab", async () => {
    await act(async () => root.render(<TaskPlaywrightBrowserPanel companyId="company-1" issueId="issue-1" />));
    await click('button[aria-label="Go back"]');
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "back", pageId: "page-1" });
    await click('button[aria-label="Go forward"]');
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "forward", pageId: "page-1" });
  });
  it("offers a drag-to-annotate control for the current page", async () => {
    await act(async () => root.render(<TaskPlaywrightBrowserPanel companyId="company-1" issueId="issue-1" />));
    await click('button[aria-label="Annotate page"]');
    const viewport = container.querySelector<HTMLDivElement>(".cursor-crosshair")!;
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) });
    const image = container.querySelector<HTMLImageElement>("img")!;
    const setPointerCapture = vi.fn();
    Object.defineProperty(viewport, "setPointerCapture", { configurable: true, value: setPointerCapture });
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) });
    await act(async () => {
      image.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 100, clientY: 100 }));
      viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 220, clientY: 180 }));
      viewport.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 220, clientY: 180 }));
      expect(setPointerCapture).toHaveBeenCalledWith(1);
      // Pointer capture retargets the resulting click to the common ancestor.
      viewport.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 220, clientY: 180 }));
    });
    expect(document.body.textContent).toContain("Annotate page");
    expect(document.querySelector('[aria-label="Annotation note"]')).not.toBeNull();
    expect(issuesApi.uploadAttachment).not.toHaveBeenCalled();
    expect(browser.action).not.toHaveBeenCalledWith("issue-1", expect.objectContaining({ action: "click" }));
    await act(async () => image.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 220, clientY: 180 })));
    expect(browser.action).toHaveBeenCalledWith("issue-1", expect.objectContaining({ action: "click", pageId: "page-1" }));
  });
  it("keeps an uploaded screenshot when comment acceptance is uncertain", async () => {
    vi.stubGlobal("ResizeObserver", undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn(), setLineDash: vi.fn(), strokeRect: vi.fn(), set strokeStyle(_value: string) {}, set lineWidth(_value: number) {} } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(new Blob(["png"], { type: "image/png" })));
    vi.mocked(issuesApi.addComment).mockRejectedValueOnce(new CommentSubmissionUnknownError());
    await act(async () => root.render(<TaskPlaywrightBrowserPanel companyId="company-1" issueId="issue-1" />));
    await click('button[aria-label="Annotate page"]');
    const viewport = container.querySelector<HTMLDivElement>(".cursor-crosshair")!;
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) });
    await act(async () => {
      viewport.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 100, clientY: 100 }));
      viewport.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 220, clientY: 180 }));
    });
    const note = document.querySelector<HTMLTextAreaElement>('[aria-label="Annotation note"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "Look at this button");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.includes("Add comment"))!.click());
    expect(issuesApi.uploadAttachment).toHaveBeenCalledWith("company-1", "issue-1", expect.any(File));
    expect(issuesApi.deleteAttachment).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("check the task conversation before trying again");
  });
  it("keeps the page canvas clear and puts agent controls and page text on demand", async () => {
    await act(async () => root.render(<TaskPlaywrightBrowserPanel companyId="company-1" issueId="issue-1" />));
    expect(container.querySelector("pre")).toBeNull();
    expect(container.querySelector('button[aria-label="Refresh page"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Browser options"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Annotate page"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Take control"]')).toBeNull();
    expect(container.querySelector('input[aria-label="Text to type in browser"]')).toBeNull();
    expect(container.querySelector('img[alt="Playwright browser page. Click the page to interact."]')).not.toBeNull();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Browser options"]')!
        .dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    });
    const menuItem = Array.from(document.querySelectorAll('[role="menuitem"]')).find((item) => item.textContent === "View page text");
    expect(menuItem).toBeDefined();
    await act(async () => (menuItem as HTMLElement).click());
    expect(document.body.textContent).toContain("Page text");
    expect(document.querySelector("pre")?.textContent).toContain("Accessible page snapshot");
  });
});
