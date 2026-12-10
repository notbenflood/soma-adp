// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskWorkspace } from "./TaskWorkspace";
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
    browser.pages = [...browser.pages, tab];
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
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  async function click(selector: string) {
    await act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
  }
  async function selectTab(name: string) {
    const tab = workspaceTab(name);
    await act(async () => tab.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  }

  function workspaceTab(name: string) {
    return [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find((tab) => tab.textContent === name)!;
  }

  async function renderWorkspace(mobile = false, primaryLabel?: "Chat") {
    await act(async () => root.render(
      <TaskWorkspace companyId="company-1" issueId="issue-1" mobile={mobile} primaryLabel={primaryLabel}>
        <textarea aria-label="Task draft" />
      </TaskWorkspace>,
    ));
  }

  async function openFirstPage() {
    await renderWorkspace();
    await selectTab("First page");
  }

  it("shows existing pages alongside Task without taking over the browser", async () => {
    await renderWorkspace();
    expect(workspaceTab("Task").getAttribute("aria-selected")).toBe("true");
    expect(workspaceTab("First page")).toBeDefined();
    expect(workspaceTab("Second page")).toBeDefined();
    expect(container.querySelector('[role="toolbar"][aria-label="Browser"]')).toBeNull();
    expect(browser.action).not.toHaveBeenCalled();
  });

  it("labels an ongoing agent conversation Chat", async () => {
    await renderWorkspace(false, "Chat");
    expect(workspaceTab("Chat").getAttribute("aria-selected")).toBe("true");
    await selectTab("First page");
    expect(container.querySelector('button[aria-label="Show chat beside browser"]')).not.toBeNull();
  });

  it("creates, selects and closes the exact pages from the workspace strip", async () => {
    await renderWorkspace();
    await selectTab("Second page");
    expect(workspaceTab("Second page").getAttribute("aria-selected")).toBe("true");
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "screenshot", pageId: "page-2" });
    await click('button[aria-label="New browser tab"]');
    expect(browser.create).toHaveBeenCalledWith("issue-1");
    expect(workspaceTab("Third page").getAttribute("aria-selected")).toBe("true");
    await click('button[aria-label="Close tab: First page"]');
    expect(browser.close).toHaveBeenLastCalledWith("issue-1", "page-1");
    expect(workspaceTab("Third page").getAttribute("aria-selected")).toBe("true");
    await click('button[aria-label="Close tab: Third page"]');
    expect(browser.close).toHaveBeenLastCalledWith("issue-1", "page-3");
    expect(workspaceTab("Second page").getAttribute("aria-selected")).toBe("true");
    await click('button[aria-label="Close tab: Second page"]');
    expect(workspaceTab("Task").getAttribute("aria-selected")).toBe("true");
  });

  it("keeps the post-close tab list if the remaining preview is unavailable", async () => {
    await openFirstPage();
    browser.action.mockRejectedValueOnce(new Error("Screenshot unavailable"));
    await click('button[aria-label="Close tab: First page"]');
    expect(workspaceTab("First page")).toBeUndefined();
    expect(workspaceTab("Second page").getAttribute("aria-selected")).toBe("true");
    expect(container.textContent).toContain("Browser preview unavailable");
    await click('button[aria-label="Refresh page"]');
    expect(container.querySelector('[alt^="Playwright browser page"]')).not.toBeNull();
  });

  it("keeps Task selected when clicked during a pending browser request", async () => {
    await renderWorkspace();
    let finishCreate!: () => void;
    const waitForCreate = new Promise<void>((resolve) => { finishCreate = resolve; });
    const createTab = browser.create.getMockImplementation()!;
    browser.create.mockImplementationOnce(async () => {
      await waitForCreate;
      return createTab();
    });
    await click('button[aria-label="New browser tab"]');
    await click('[role="tab"][aria-selected="true"]');
    await act(async () => finishCreate());
    expect(workspaceTab("Third page")).toBeDefined();
    expect(workspaceTab("Task").getAttribute("aria-selected")).toBe("true");
  });

  it("preserves the same draft when switching pages or using split view", async () => {
    await renderWorkspace();
    const draft = container.querySelector<HTMLTextAreaElement>("textarea")!;
    draft.value = "A draft in progress";
    await selectTab("First page");
    expect(draft.closest('[role="tabpanel"]')?.hasAttribute("inert")).toBe(true);
    await click('button[aria-label="Show task beside browser"]');
    expect(draft.closest('[role="tabpanel"]')?.hasAttribute("inert")).toBe(false);
    await selectTab("Second page");
    expect(draft.closest('[role="tabpanel"]')?.hasAttribute("inert")).toBe(false);
    await selectTab("Task");
    expect(container.querySelector("textarea")).toBe(draft);
    expect(draft.value).toBe("A draft in progress");
  });

  it("preserves the mobile draft while displaying a browser tab", async () => {
    await renderWorkspace(true);
    const draft = container.querySelector<HTMLTextAreaElement>("textarea")!;
    draft.value = "Mobile draft";
    await selectTab("First page");
    expect(draft.closest('[role="tabpanel"]')?.classList.contains("hidden")).toBe(true);
    expect(container.querySelector('button[aria-label="Show task beside browser"]')).toBeNull();
    await selectTab("Task");
    expect(container.querySelector("textarea")).toBe(draft);
    expect(draft.value).toBe("Mobile draft");
  });

  it("opens a browser on request and accepts a bare hostname", async () => {
    browser.sessionAvailable = false;
    await renderWorkspace();
    expect(browser.action).not.toHaveBeenCalled();
    await click('button[aria-label="New browser tab"]');
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "open" });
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
    await openFirstPage();
    await click('button[aria-label="Go back"]');
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "back", pageId: "page-1" });
    await click('button[aria-label="Go forward"]');
    expect(browser.action).toHaveBeenCalledWith("issue-1", { action: "forward", pageId: "page-1" });
  });
  it("offers a drag-to-annotate control for the current page", async () => {
    await openFirstPage();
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
    await openFirstPage();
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
    await openFirstPage();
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
