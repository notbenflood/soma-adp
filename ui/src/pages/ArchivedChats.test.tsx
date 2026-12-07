// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArchivedChats } from "./ArchivedChats";
import { queryKeys } from "@/lib/queryKeys";
import { beginLocalInboxArchive, clearLocalInboxArchive, getLocalInboxArchiveIssueIds } from "@/lib/inboxArchiveCache";
const mocks = vi.hoisted(() => ({ session: vi.fn(), list: vi.fn(), restore: vi.fn(), projects: vi.fn(), companyId: "company-a", breadcrumbs: vi.fn() }));
vi.mock("@/api/auth", () => ({ authApi: { getSession: mocks.session } }));
vi.mock("@/api/issues", () => ({ issuesApi: { list: mocks.list, unarchiveFromInbox: mocks.restore } }));
vi.mock("@/api/projects", () => ({ projectsApi: { list: mocks.projects } }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: mocks.companyId }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.breadcrumbs }) }));
vi.mock("@/lib/router", () => ({ Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => <a href={to} {...props}>{children}</a> }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const row = (id: string) => ({ id, identifier: `PAP-${id}`, title: `Chat ${id}`, projectId: "project-a", inboxArchivedAt: "2026-11-05T20:00:00.000Z" });
async function flush() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); }); }
describe("Archived chats Settings", () => {
  let container: HTMLDivElement, root: Root, client: QueryClient;
  const render = () => { root.render(<QueryClientProvider client={client}><ArchivedChats /></QueryClientProvider>); };
  beforeEach(() => {
    vi.clearAllMocks(); mocks.companyId = "company-a";
    mocks.session.mockResolvedValue({ user: { id: "user-a" }, session: { userId: "user-a" } });
    mocks.projects.mockResolvedValue([{ id: "project-a", name: "Associated project" }]);
    mocks.list.mockResolvedValue([row("1")]); mocks.restore.mockResolvedValue({ ok: true });
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); clearLocalInboxArchive("company-a", "1"); client.clear(); container.remove(); });
  it("requests current-user archives newest first and renders project, date, open and Restore", async () => {
    act(render); await flush(); await flush();
    expect(mocks.list).toHaveBeenCalledWith("company-a", { archiveState: "archived", q: undefined, sortField: "archived", sortDir: "desc", limit: 51, offset: 0 });
    expect(container.textContent).toContain("Associated project");
    expect(container.querySelector("time")?.dateTime).toBe("2026-11-05T20:00:00.000Z");
    expect(container.querySelector('a[href="/issues/PAP-1"]')?.textContent).toBe("Chat 1");
    beginLocalInboxArchive("company-a", "1");
    mocks.list.mockResolvedValue([]);
    act(() => (container.querySelector('button[aria-label="Restore Chat 1"]') as HTMLButtonElement).click());
    await flush(); await flush();
    expect(mocks.restore).toHaveBeenCalledWith("1");
    expect(getLocalInboxArchiveIssueIds("company-a").has("1")).toBe(false);
    expect(container.textContent).toContain("No archived chats.");
  });
  it("searches the server across pages, resets offset and offers Clear search", async () => {
    mocks.list.mockImplementation(async (_company, filters) => filters.q ? [] : Array.from({ length: 51 }, (_, index) => row(String(index + filters.offset))));
    act(render); await flush(); await flush();
    act(() => Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Next")!.click());
    await flush();
    expect(mocks.list.mock.calls.at(-1)?.[1].offset).toBe(50);
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search archived chats"]')!;
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "forgotten words"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect(mocks.list.mock.calls.at(-1)?.[1]).toMatchObject({ q: "forgotten words", offset: 0 });
    expect(container.textContent).toContain("No archived chats match your search.");
    act(() => Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Clear search")!.click());
    await flush(); expect(input.value).toBe("");
  });
  it("does not load archives before identity resolves and clears old company rows on switch", async () => {
    let resolve!: (value: unknown) => void;
    mocks.session.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    act(render); await flush(); expect(mocks.list).not.toHaveBeenCalled();
    await act(async () => resolve({ user: { id: "user-a" } })); await flush();
    expect(container.textContent).toContain("Chat 1");
    mocks.companyId = "company-b"; mocks.list.mockImplementation(() => new Promise(() => undefined));
    act(render);
    expect(container.textContent).not.toContain("Chat 1");
    expect(container.textContent).toContain("Loading archived chats");
    expect(mocks.list.mock.calls.at(-1)?.[0]).toBe("company-b");
  });
  it("shows load and restore errors without claiming restoration", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline")); act(render); await flush(); await flush();
    expect(container.textContent).toContain("Could not load archived chats.");
    act(() => Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Retry")!.click());
    await flush();
    mocks.restore.mockRejectedValueOnce(new Error("denied"));
    act(() => (container.querySelector('button[aria-label="Restore Chat 1"]') as HTMLButtonElement).click()); await flush();
    expect(container.textContent).toContain("Could not restore this chat.");
    expect(container.textContent).toContain("Chat 1");
  });
  it("does not reuse the previous user's archived list when identity changes", async () => {
    act(render); await flush(); await flush();
    expect(container.textContent).toContain("Chat 1");
    mocks.list.mockImplementation(() => new Promise(() => undefined));
    act(() => { client.setQueryData(queryKeys.auth.session, { user: { id: "user-b" }, session: { userId: "user-b" } }); });
    await flush();
    expect(container.textContent).not.toContain("Chat 1");
    expect(container.textContent).toContain("Loading archived chats");
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });
});
