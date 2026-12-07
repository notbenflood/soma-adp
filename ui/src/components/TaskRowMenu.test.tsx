// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Issue } from "@paperclipai/shared";
import { afterEach, expect, it, vi } from "vitest";
import { TaskRowMenu } from "./TaskRowMenu";
import { issuesApi } from "../api/issues";
import { copyTextToClipboard } from "../lib/clipboard";
const toast = vi.hoisted(() => vi.fn());
vi.mock("../context/ToastContext", () => ({useOptionalToastActions: () => ({pushToast: toast})}));
vi.mock("../api/issues", () => ({ issuesApi: { update: vi.fn(async () => ({})), archiveFromInbox: vi.fn(async () => ({})), markUnread: vi.fn(async () => ({})), unarchiveFromInbox: vi.fn(async () => ({})), get: vi.fn(), listComments: vi.fn() } }));
vi.mock("../lib/clipboard", () => ({ copyTextToClipboard: vi.fn(async () => {}) }));
vi.mock("./ui/dropdown-menu", () => ({ DropdownMenu: ({ children }: any) => <div>{children}</div>, DropdownMenuTrigger: ({ children }: any) => children,
 DropdownMenuContent: ({ children }: any) => <div>{children}</div>, DropdownMenuSeparator: () => <hr />,
 DropdownMenuItem: ({ children, onSelect, disabled }: any) => <button disabled={disabled} onClick={() => onSelect?.()}>{children}</button> }));
vi.mock("./ui/dialog", () => ({ Dialog: ({ open, children }: any) => open ? <div>{children}</div> : null,
 DialogContent: ({ children }: any) => <div>{children}</div>, DialogHeader: ({ children }: any) => <div>{children}</div>, DialogTitle: ({ children }: any) => <h2>{children}</h2>, DialogDescription: ({ children }: any) => <p>{children}</p>, DialogFooter: ({ children }: any) => <div>{children}</div> }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const issue = { id: "uuid", identifier: "PAP-1", companyId: "company", title: "Task", description: "Context" } as Issue;
let root: ReturnType<typeof createRoot> | undefined; let host: HTMLDivElement;
async function render(extra = {}, task = issue) { host = document.createElement("div"); document.body.append(host); root = createRoot(host); await act(async () => root!.render(<QueryClientProvider client={new QueryClient()}><TaskRowMenu issue={task} href="/PAP/issues/PAP-1" {...extra} /></QueryClientProvider>)); }
async function click(label: string) { await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === label)!.click()); }
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); vi.clearAllMocks(); });
it("copies ID, absolute link and existing task markdown format", async () => {
 vi.mocked(issuesApi.get).mockResolvedValue(issue); vi.mocked(issuesApi.listComments).mockResolvedValue([{ body: "Visible conversation", authorType: "user", createdAt: "2026-11-05" } as any]);
 await render(); await click("Copy ID"); await click("Copy deeplink"); await click("Copy Markdown");
 const copied = vi.mocked(copyTextToClipboard).mock.calls.map(call => call[0]);
 expect(copied.slice(0, 2)).toEqual(["PAP-1", new URL("/PAP/issues/PAP-1", location.origin).href]);
 expect(copied[2]).toContain("Task snapshot of"); expect(copied[2]).toContain("Visible conversation");
 expect(issuesApi.listComments).toHaveBeenCalledWith("uuid", { order: "desc", limit: 51 });
});
it("reuses archive callback, forks through caller and marks unread using the eye action", async () => {
 const archive = vi.fn(), fork = vi.fn(); await render({ onArchive: archive, onFork: fork });
 expect(host.textContent).not.toContain("Restore to inbox");
 await click("Archive from inbox"); await click("Fork"); const unread = [...host.querySelectorAll("button")].find(button => button.textContent === "Mark unread");
 expect(unread?.querySelector("svg.lucide-eye")).toBeTruthy(); await click("Mark unread");
 expect(archive).toHaveBeenCalledOnce(); expect(issuesApi.archiveFromInbox).not.toHaveBeenCalled(); expect(fork).toHaveBeenCalledOnce(); expect(issuesApi.markUnread).toHaveBeenCalledWith("uuid");
});
it("renames using existing update API and exposes action errors", async () => {
 await render(); await click("Rename");
 await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
 expect(issuesApi.update).toHaveBeenCalledWith("uuid", { title: "Task" });
 vi.mocked(issuesApi.archiveFromInbox).mockRejectedValueOnce(new Error("Archive failed")); await click("Archive from inbox");
 expect(host.querySelector('[role="alert"]')?.textContent).toBe("Archive failed");
});

it("restores an archived task instead of invoking the archive callback", async () => {
 const archive = vi.fn(); await render({ onArchive: archive }, { ...issue, archivedAt: new Date() }); await click("Restore to inbox");
 expect([...host.querySelectorAll("button")].some(button => button.textContent === "Archive from inbox")).toBe(false);
 expect(issuesApi.unarchiveFromInbox).toHaveBeenCalledWith("uuid"); expect(archive).not.toHaveBeenCalled(); expect(issuesApi.archiveFromInbox).not.toHaveBeenCalled();
});

it("shows archive restrictions as a standard notification without success or cache removal", async () => {
 const message = "Change this task’s status before archiving.";
 vi.mocked(issuesApi.archiveFromInbox).mockRejectedValueOnce(new Error(message));
 await render({}, {...issue, status: "blocked"}); await click("Archive from inbox");
 expect(toast).toHaveBeenCalledWith({title: message, tone: "error"});
 expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
});
