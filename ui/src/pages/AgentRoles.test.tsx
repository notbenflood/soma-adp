// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentRoleSummary } from "@paperclipai/shared";
import { expect, it, vi } from "vitest";
import { AgentRoles } from "./AgentRoles";
import { queryKeys } from "@/lib/queryKeys";

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "org" }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
  useLocation: () => ({ hash: "#worker" }),
}));

it("shows read-only role defaults, concrete reporting corrections, conflicts and an empty role", async () => {
  const fixtures: AgentRoleSummary[] = [
    {
      role: "worker",
      baseline: {
        canDelegate: false, canCreateAgents: false, canCreateSkills: true,
        trustPreset: "low_trust_review", policy: { authorizationPolicy: { trustBoundary: { projectIds: ["fixture-project"] } } },
        grants: [],
      },
      members: [{ id: "worker", name: "Engineer", reportingMismatch: { expected: "manager", current: null } }],
      conflicts: [],
    },
    {
      role: "advisor", baseline: null,
      members: [{ id: "advisor", name: "Reviewer", reportingMismatch: null }],
      conflicts: ["skills"],
    },
    { role: "manager", baseline: null, members: [], conflicts: [] },
  ];
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(queryKeys.agents.roles("org"), fixtures);
  const element = document.createElement("div");
  const root = createRoot(element);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><AgentRoles /></QueryClientProvider>));
    const worker = element.querySelector("#worker");
    expect(worker?.hasAttribute("open")).toBe(true);
    expect(worker?.textContent).toContain("Shared defaults");
    expect(worker?.textContent).toContain("Low-trust review");
    expect(worker?.textContent).toContain("fixture-project");
    expect(worker?.textContent).toContain("Set Reports to on the Identity card to a Manager");
    expect(element.querySelector("#advisor")?.textContent).toContain("Skill creation or import");
    expect(element.querySelector("a[href='/agents/advisor/permissions']")?.textContent).toBe("Reviewer");
    expect(element.querySelector("#manager summary")?.textContent).toContain("No baseline");
    expect(element.querySelector("button, input, select, textarea")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});
