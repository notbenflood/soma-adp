// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryKeys } from "../lib/queryKeys";
import { authApi } from "../api/auth";
import { AgentRosterRedirect } from "./AgentRosterRedirect";
const scope = vi.hoisted(() => ({ companyId: "c1" }));
vi.mock("../context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: scope.companyId }) }));
vi.mock("../lib/router", () => ({ Navigate: ({ to }: { to: string }) => <output>{to}</output> }));
vi.mock("../api/auth", () => ({ authApi: { getSession: vi.fn(async () => null) } }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root; let host: HTMLDivElement; let client: QueryClient;
const key = (company = "c1", user = "u1") => `paperclip:agent-roster:v1:${company}:${user}`;
async function render() { await act(async () => root.render(<QueryClientProvider client={client}><AgentRosterRedirect /></QueryClientProvider>)); }
beforeEach(() => { localStorage.clear(); scope.companyId = "c1"; host = document.createElement("div"); document.body.append(host); root = createRoot(host);
 client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } }); client.setQueryData(queryKeys.auth.session, { user: { id: "u1" } }); });
afterEach(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); vi.restoreAllMocks(); });
it("restores the selected status on the bare route after a fresh mount", async () => {
 localStorage.setItem(key(), JSON.stringify({ statusTab: "paused", search: "Engineering", tier: "leadership", view: "org" }));
 await render(); expect(host.textContent).toBe("/agents/paused");
 await act(async () => root.unmount()); root = createRoot(host); await render(); expect(host.textContent).toBe("/agents/paused");
 expect(JSON.parse(localStorage.getItem(key())!)).toMatchObject({ search: "Engineering", tier: "leadership", view: "org" });
});
it("isolates company and user status preferences", async () => {
 localStorage.setItem(key(), JSON.stringify({ statusTab: "error" })); await render(); expect(host.textContent).toBe("/agents/error");
 scope.companyId = "c2"; await render(); expect(host.textContent).toBe("/agents/all");
 scope.companyId = "c1"; await render(); expect(host.textContent).toBe("/agents/error");
 await act(async () => { client.setQueryData(queryKeys.auth.session, { user: { id: "u2" } }); await new Promise(resolve => setTimeout(resolve, 10)); });
 expect(host.textContent).toBe("/agents/all");
});
it("does not redirect or overwrite preferences until identity is resolved", async () => {
 client.clear(); vi.mocked(authApi.getSession).mockImplementation(() => new Promise(() => {}));
 localStorage.setItem(key("c1", "board"), JSON.stringify({ statusTab: "paused" })); localStorage.setItem(key(), JSON.stringify({ statusTab: "error" }));
 await render(); expect(host.textContent).toBe("");
 await act(async () => { client.setQueryData(queryKeys.auth.session, { user: { id: "u1" } }); await new Promise(resolve => setTimeout(resolve, 10)); });
 expect(host.textContent).toBe("/agents/error"); expect(JSON.parse(localStorage.getItem(key("c1", "board"))!)).toEqual({ statusTab: "paused" });
});
it("falls back to All for malformed saved tabs", async () => {
 localStorage.setItem(key(), JSON.stringify({ statusTab: "../admin" })); await render(); expect(host.textContent).toBe("/agents/all");
});
