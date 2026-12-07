// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { useInboxBadge } from "./useInboxBadge";
const state = vi.hoisted(() => ({ feed: [] as unknown[], archived: false, requests: [] as string[] }));
vi.mock("./useSharedPolling", () => ({useSharedPollingQuery: () => ({}), usePublishSharedQueryData: () => {}}));
vi.mock("../api/client", async importOriginal => {
  const original = await importOriginal<typeof import("../api/client")>();
  return {...original, api: {...original.api, get: vi.fn(async (path: string) => {
    state.requests.push(path);
    if (path.includes("get-session")) return {user: {id: "u1"}};
    if (path.includes("/attention")) return {items: state.feed};
    if (path === "/issues/chat") return {id: "chat", companyId: "company", parentId: "root"};
    if (path === "/issues/root") return {id: "root", companyId: "company", parentId: null, inboxArchivedAt: state.archived ? "2026-01-01" : null};
    return path.includes("/dashboard") ? undefined : [];
  })}};
});
vi.mock("../api/auth", () => ({authApi: {getSession: async () => ({user: {id: "u1"}})}}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
it("refreshes pending decisions by polling and rechecks issue archive on existing issue invalidation", async () => {
  vi.useFakeTimers(); localStorage.clear(); state.feed = []; state.archived = false; state.requests = [];
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  const container = document.createElement("div"); document.body.append(container); const root = createRoot(container);
  function Fixture() { const badge = useInboxBadge("company"); return <output>{badge.inbox}</output>; }
  async function settle() { await act(async () => { await vi.advanceTimersByTimeAsync(10); }); }
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><Fixture /></QueryClientProvider>));
    for (let i = 0; i < 5; i++) await settle();
    expect(container.textContent).toBe("0");
    state.feed = [{sourceKind: "decision", relatedIssue: {kind: "issue", id: "chat"}, subject: {metadata: {}}}];
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    for (let i = 0; i < 5; i++) await settle();
    expect(state.requests).toContain("/companies/company/attention?all=true");
    expect(container.textContent).toBe("1");
    expect(state.requests).toContain("/issues/root");
    state.archived = true;
    await act(async () => { await client.invalidateQueries({queryKey: ["issues", "company"]}); });
    for (let i = 0; i < 3; i++) await settle();
    expect(container.textContent).toBe("0");
    state.archived = false; state.feed = [];
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    for (let i = 0; i < 3; i++) await settle();
    expect(container.textContent).toBe("0");
  } finally { await act(async () => root.unmount()); client.clear(); container.remove(); vi.useRealTimers(); }
});
