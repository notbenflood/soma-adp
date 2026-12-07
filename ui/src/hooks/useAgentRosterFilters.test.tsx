// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authApi } from "../api/auth";
import { queryKeys } from "../lib/queryKeys";
import { useAgentRosterFilters } from "./useAgentRosterFilters";
vi.mock("../api/auth", () => ({ authApi: { getSession: vi.fn(async () => null) } }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root; let container: HTMLDivElement; let client: QueryClient;
const key = (company = "c1", user = "u1") => `paperclip:agent-roster:v1:${company}:${user}`;
function Fixture({ company }: { company: string }) {
  const filters = useAgentRosterFilters(company);
  return <><output>{JSON.stringify({ search: filters.search, tier: filters.tier })}</output>
    <button onClick={() => filters.setSearch("Engineering")}>Search</button>
    <button onClick={() => filters.setTier("leadership")}>Leaders</button>
    <button onClick={() => { filters.setSearch(""); filters.setTier("all"); }}>Clear</button></>;
}
async function render(company = "c1") { await act(async () => { root.render(<QueryClientProvider client={client}><Fixture company={company} /></QueryClientProvider>); }); }
async function click(label: string) { await act(async () => { [...container.querySelectorAll("button")].find(button => button.textContent === label)!.click(); }); }
const value = () => JSON.parse(container.querySelector("output")!.textContent!);
beforeEach(() => {
  localStorage.clear(); container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKeys.auth.session, { user: { id: "u1" } });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); vi.restoreAllMocks(); });
it("restores search and combined leadership filter after a fresh mount, including explicit clearing", async () => {
  await render(); await click("Search"); await click("Leaders");
  expect(JSON.parse(localStorage.getItem(key())!)).toMatchObject({ search: "Engineering", tier: "leadership" });
  await act(async () => root.unmount()); root = createRoot(container); await render();
  expect(value()).toEqual({ search: "Engineering", tier: "leadership" });
  await click("Clear"); await act(async () => root.unmount()); root = createRoot(container); await render();
  expect(value()).toEqual({ search: "", tier: "all" });
});
it("restores independent company and user choices without remounting", async () => {
  await render(); await click("Search"); await click("Leaders");
  await render("c2"); expect(value()).toEqual({ search: "", tier: "all" }); await click("Leaders");
  await render("c1"); expect(value()).toEqual({ search: "Engineering", tier: "leadership" });
  await act(async () => { client.setQueryData(queryKeys.auth.session, { user: { id: "u2" } }); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(value()).toEqual({ search: "", tier: "all" }); await click("Search");
  expect(JSON.parse(localStorage.getItem(key("c1", "u1"))!)).toMatchObject({ search: "Engineering", tier: "leadership" });
  expect(JSON.parse(localStorage.getItem(key("c1", "u2"))!)).toMatchObject({ search: "Engineering", tier: "all" });
});
it("ignores malformed preferences and keeps in-memory filters usable when storage fails", async () => {
  localStorage.setItem(key(), JSON.stringify({ search: 42, tier: "admin" })); await render();
  expect(value()).toEqual({ search: "", tier: "all" });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
  await click("Search"); await click("Leaders"); expect(value()).toEqual({ search: "Engineering", tier: "leadership" });
});
it("waits for identity instead of reading another user's local-board preferences", async () => {
  client.clear(); vi.mocked(authApi.getSession).mockImplementation(() => new Promise(() => {}));
  localStorage.setItem(key("c1", "board"), JSON.stringify({ search: "board", tier: "ceo" }));
  localStorage.setItem(key(), JSON.stringify({ search: "personal", tier: "leadership" }));
  await render(); expect(value()).toEqual({ search: "", tier: "all" });
  expect(localStorage.getItem(key("c1", "board"))).toContain("board");
  await act(async () => { client.setQueryData(queryKeys.auth.session, { user: { id: "u1" } }); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(value()).toEqual({ search: "personal", tier: "leadership" });
});
