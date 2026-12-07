// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MobileBottomNav } from "./MobileBottomNav";
vi.mock("@/lib/router", () => ({ useLocation: () => ({ pathname: "/PAP/work/audit" }), NavLink: ({ to, children }: { to: string; children: ReactNode | ((value: { isActive: boolean }) => ReactNode) }) => <a href={to}>{typeof children === "function" ? children({ isActive: false }) : children}</a> }));
vi.mock("../context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company" }) }));
vi.mock("../context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: vi.fn() }) }));
vi.mock("../hooks/useInboxBadge", () => ({ useInboxBadge: () => ({ inbox: 2 }) }));
vi.mock("@/hooks/useAgentChatEnabled", () => ({ useAgentChatEnabled: () => ({ enabled: false }) }));
it("moves mobile organization navigation into Settings in the tree experience", async () => {
  const onSearch = vi.fn();
  const host = document.createElement("div"), root = createRoot(host);
  await act(async () => root.render(<MobileBottomNav onSearch={onSearch} visible projectTaskNavigation />));
  expect(host.querySelector('a[href="/work/audit"]')).toBeNull();
  const searchButton = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Search");
  expect(searchButton).toBeDefined();
  await act(async () => searchButton!.click());
  expect(onSearch).toHaveBeenCalledOnce();
  expect(host.querySelector('a[href="/company/settings"]')?.textContent).toContain("Settings");
  expect(host.textContent).not.toContain("Agents"); expect(host.textContent).not.toContain("Home");
  await act(async () => root.render(<MobileBottomNav onSearch={onSearch} visible />));
  expect(host.textContent).toContain("Agents"); expect(host.textContent).toContain("Home");
  await act(async () => root.unmount());
});
