// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Issue, IssueComment } from "@paperclipai/shared";
import { afterEach, expect, it, vi } from "vitest";
import { TaskForkDialog, taskForkSnapshot } from "./TaskForkDialog";
import { issuesApi } from "../api/issues";
vi.mock("../api/issues", () => ({ issuesApi: { get: vi.fn(), listComments: vi.fn(), create: vi.fn() } }));
vi.mock("./ui/dialog", () => ({ Dialog: ({ open, children }: any) => open ? <div>{children}</div> : null,
 DialogContent: ({ children }: any) => <div>{children}</div>, DialogHeader: ({ children }: any) => <div>{children}</div>, DialogTitle: ({ children }: any) => <h2>{children}</h2>, DialogDescription: ({ children }: any) => <p>{children}</p>, DialogFooter: ({ children }: any) => <div>{children}</div> }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const issue = { id: "source", identifier: "PAP-1", companyId: "company", title: "Task", description: "Description" } as Issue;
const comment = (body: string) => ({ body, authorType: "user", createdAt: "2026-11-05" }) as unknown as IssueComment;
let root: ReturnType<typeof createRoot> | undefined; let host: HTMLDivElement;
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); vi.clearAllMocks(); });
it("bounds snapshot content, preserves source link and chronological context", () => {
 const result = taskForkSnapshot({ ...issue, description: "x".repeat(20_000) }, [comment("new"), comment("old")], "/PAP/issues/PAP-1");
 expect(result).toContain("[PAP-1: Task](/PAP/issues/PAP-1)"); expect(result.indexOf("old")).toBeLessThan(result.indexOf("new")); expect(result).toContain("Snapshot truncated"); expect(result.length).toBeLessThan(33_000);
});
async function render() { host = document.createElement("div"); document.body.append(host); root = createRoot(host); await act(async () => root!.render(<QueryClientProvider client={new QueryClient()}><TaskForkDialog issue={issue} href="/PAP/issues/PAP-1" open onOpenChange={() => {}} /></QueryClientProvider>)); }
async function submit() { await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); }
it("creates an explicitly private unassigned backlog snapshot without session reuse", async () => {
 vi.mocked(issuesApi.get).mockResolvedValue({ ...issue, projectId: "source-project", priority: "high" }); vi.mocked(issuesApi.listComments).mockResolvedValue([comment("Visible conversation")]); vi.mocked(issuesApi.create).mockResolvedValue({ ...issue, id: "fork" });
 await render(); await submit(); expect(issuesApi.listComments).toHaveBeenCalledWith("source", { order: "desc", limit: 51 });
 expect(issuesApi.create).toHaveBeenCalledWith("company", expect.objectContaining({ status: "backlog", visibility: "private", projectId: "source-project", priority: "high", parentId: null, assigneeAgentId: null, assigneeUserId: null, idempotencyKey: expect.stringContaining("task-snapshot-fork:"), description: expect.stringContaining("Visible conversation") }));
});
it("does not create a partial fork when source context cannot be read", async () => {
 vi.mocked(issuesApi.get).mockRejectedValueOnce(new Error("Source unavailable")); await render(); await submit();
 expect(issuesApi.create).not.toHaveBeenCalled(); expect(host.querySelector('[role="alert"]')?.textContent).toBe("Source unavailable");
});
