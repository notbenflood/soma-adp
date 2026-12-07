// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryKeys } from "../lib/queryKeys";
import { useSidebarSectionOpen } from "./useSidebarSectionOpen";

vi.mock("../api/auth", () => ({ authApi: { getSession: vi.fn(async () => null) } }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
const key = (company: string, user: string, section = "organization") =>
  `paperclip.sidebarSection:${company}:${user}:${section}`;
function Fixture({ company = "c1", section = "organization" }: {
  company?: string; section?: Parameters<typeof useSidebarSectionOpen>[0];
}) {
  const [open, setOpen] = useSidebarSectionOpen(section, company);
  return <button onClick={() => setOpen(!open)}>{String(open)}</button>;
}
async function render(company = "c1", section: Parameters<typeof useSidebarSectionOpen>[0] = "organization") {
  await act(async () => { root.render(<QueryClientProvider client={client}>
    <Fixture company={company} section={section} />
  </QueryClientProvider>); });
}
async function toggle() {
  await act(async () => { container.querySelector("button")!.click(); });
}
beforeEach(() => {
  localStorage.clear();
  container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKeys.auth.session, { user: { id: "u1" } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); client.clear(); vi.restoreAllMocks();
});
it.each(["work", "organization", "agents", "agents-visible", "projects"] as const)("remembers %s collapsed and expanded across fresh mounts", async (section) => {
  await render("c1", section); expect(container.textContent).toBe("true");
  await toggle(); expect(localStorage.getItem(key("c1", "u1", section))).toBe("false");
  await act(async () => root.unmount()); root = createRoot(container);
  await render("c1", section); expect(container.textContent).toBe("false");
  await toggle();
  await act(async () => root.unmount()); root = createRoot(container);
  await render("c1", section); expect(container.textContent).toBe("true");
});
it("isolates companies, users and sections when scope changes without remounting", async () => {
  await render(); await toggle();
  await render("c2"); expect(container.textContent).toBe("true");
  await render("c1"); expect(container.textContent).toBe("false");
  await render("c1", "agents"); expect(container.textContent).toBe("true");
  await act(async () => { client.setQueryData(queryKeys.auth.session, { user: { id: "u2" } });
    await new Promise(resolve => setTimeout(resolve, 10)); });
  await render(); expect(container.textContent).toBe("true");
  expect(localStorage.getItem(key("c1", "u1"))).toBe("false");
  expect(localStorage.getItem(key("c1", "u2"))).toBeNull();
});
it("restores local-trusted board preferences when session is null", async () => {
  client.setQueryData(queryKeys.auth.session, null);
  localStorage.setItem(key("c1", "board"), "false");
  await render(); expect(container.textContent).toBe("false");
});
it("synchronizes storage updates and clear events", async () => {
  await render();
  await act(async () => {
    localStorage.setItem(key("c1", "u1"), "false");
    window.dispatchEvent(new StorageEvent("storage", { key: key("c1", "u1") }));
  });
  expect(container.textContent).toBe("false");
  await act(async () => { localStorage.clear(); window.dispatchEvent(new StorageEvent("storage", { key: null })); });
  expect(container.textContent).toBe("true");
});
it("keeps toggling usable if storage is blocked", async () => {
  const methods = window.localStorage instanceof window.Storage ? window.Storage.prototype : window.localStorage;
  vi.spyOn(methods, "getItem").mockImplementation(() => { throw new Error("Storage denied"); });
  vi.spyOn(methods, "setItem").mockImplementation(() => { throw new Error("Storage denied"); });
  await render(); await toggle(); expect(container.textContent).toBe("false");
  await toggle(); expect(container.textContent).toBe("true");
});
