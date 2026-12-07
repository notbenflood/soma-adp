// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import { CompanyProvider, useCompany } from "@/context/CompanyContext";
import { InstanceAccess } from "./InstanceAccess";

const mocks = vi.hoisted(() => ({
  list: vi.fn(), directory: vi.fn(), detachInflightList: vi.fn(), detachInflightDirectory: vi.fn(),
  getSession: vi.fn(), searchAdminUsers: vi.fn(), getUserCompanyAccess: vi.fn(),
  setUserCompanyAccess: vi.fn(), setBreadcrumbs: vi.fn(), pushToast: vi.fn(),
}));
vi.mock("@/api/companies", () => ({ companiesApi: mocks }));
vi.mock("@/api/auth", () => ({ authApi: mocks }));
vi.mock("@/api/access", () => ({ accessApi: mocks }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => mocks }));
vi.mock("@/context/ToastContext", () => ({ useToast: () => mocks }));

const companyA = { id: "company-a", name: "Company A", issuePrefix: "CPA", status: "active" };
const companyB = { id: "company-b", name: "Company B", issuePrefix: "CPB", status: "active" };
const user = { id: "admin", name: "Admin", email: "admin@example.com", isInstanceAdmin: true };
const membershipA = {
  id: "membership-a", companyId: companyA.id, companyName: companyA.name,
  status: "active", membershipRole: "owner", updatedAt: "2020-01-01T00:00:00Z",
};

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

function NavigationProbe() {
  const { companies } = useCompany();
  return <nav data-testid="navigation">{companies.map((company) => company.name).join(", ")}</nav>;
}

async function renderPage() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <CompanyProvider><NavigationProbe /><InstanceAccess /></CompanyProvider>
      </QueryClientProvider>,
    );
  });
}

async function eventually(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    assertion();
  });
}

function button(text: string) {
  return [...container.querySelectorAll("button")].find((element) => element.textContent === text);
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  mocks.getSession.mockResolvedValue({ session: { id: "session-admin", userId: user.id }, user });
  mocks.list.mockResolvedValue([companyA]);
  mocks.directory.mockResolvedValue([companyA, companyB]);
  mocks.searchAdminUsers.mockResolvedValue([user]);
  mocks.getUserCompanyAccess.mockResolvedValue({ user, companyAccess: [membershipA] });
  mocks.setUserCompanyAccess.mockResolvedValue({});
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
});

describe("InstanceAccess company directory", () => {
  it("lets admins grant access outside their navigation list and refreshes their own navigation", async () => {
    await renderPage();
    await eventually(() => {
      expect(button("Save organization access")).toBeDefined();
      expect(container.querySelector("nav")?.textContent).toBe("Company A");
    });
    const otherCompany = [...container.querySelectorAll("label")].find((label) => label.textContent?.includes("Company B"));
    const checkbox = otherCompany?.querySelector<HTMLButtonElement>('[role="checkbox"]');
    expect(checkbox?.getAttribute("aria-checked")).toBe("false");
    mocks.setUserCompanyAccess.mockImplementation(async () => {
      mocks.list.mockResolvedValue([companyA, companyB]);
      mocks.getUserCompanyAccess.mockResolvedValue({ user, companyAccess: [membershipA, {
        ...membershipA, id: "membership-b", companyId: companyB.id, companyName: companyB.name,
      }] });
      return {};
    });
    await act(async () => checkbox!.click());
    await act(async () => button("Save organization access")!.click());
    await eventually(() => {
      expect(mocks.setUserCompanyAccess).toHaveBeenCalledWith(user.id, [companyA.id, companyB.id]);
      expect(container.querySelector("nav")?.textContent).toBe("Company A, Company B");
    });
  });

  it("prevents editing an incomplete directory and lets the admin retry", async () => {
    mocks.directory.mockRejectedValue(new Error("Unavailable"));
    await renderPage();
    await eventually(() => {
      expect(container.textContent).toContain("Failed to load organizations.");
      expect(container.querySelector("nav")?.textContent).toBe("Company A");
    });
    expect(button("Save organization access")).toBeUndefined();
    expect(mocks.setUserCompanyAccess).not.toHaveBeenCalled();
    mocks.directory.mockResolvedValue([companyA, companyB]);
    await act(async () => button("Try again")!.click());
    await eventually(() => expect(button("Save organization access")).toBeDefined());
  });

  it("keeps archived organizations and memberships in collapsed history without changing desired access", async () => {
    const archivedCompany = { ...companyB, status: "archived", name: "Agency Agents" };
    const pausedCompany = { ...companyB, id: "paused-company", status: "paused", name: "Paused organization" };
    mocks.directory.mockResolvedValue([companyA, archivedCompany, pausedCompany]);
    mocks.getUserCompanyAccess.mockResolvedValue({ user, companyAccess: [
      { ...membershipA, companyStatus: "active" },
      { ...membershipA, id: "archived-company-member", companyId: archivedCompany.id, companyName: archivedCompany.name, companyStatus: "archived" },
      { ...membershipA, id: "archived-membership", companyId: "old-company", companyName: "Former membership", status: "archived", companyStatus: "active" },
      { ...membershipA, id: "paused-membership", companyId: pausedCompany.id, companyName: pausedCompany.name, companyStatus: "paused" },
      { ...membershipA, id: "unknown-company", companyId: "unknown", companyName: "Unknown organization", companyStatus: null },
    ] });
    await renderPage();
    await eventually(() => expect(container.querySelector('[aria-label="Current memberships"]')?.textContent).toContain("Paused organization"));
    const editableOrganizations = Array.from(container.querySelectorAll("label")).filter(label => label.querySelector('[role="checkbox"]'));
    expect(editableOrganizations.map(label => label.textContent)).toEqual([expect.stringContaining("Company A")]);
    expect(editableOrganizations[0]?.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
    const current = container.querySelector('[aria-label="Current memberships"]')!;
    expect(current.textContent).toContain("Company A");
    expect(current.textContent).toContain("Unknown organization");
    expect(current.textContent).not.toContain("Agency Agents");
    expect(current.textContent).not.toContain("Former membership");
    const history = container.querySelector<HTMLDetailsElement>('details[aria-label="Historical memberships"]')!;
    expect(history.open).toBe(false);
    expect(history.querySelector("summary")?.textContent).toBe("Historical memberships (2)");
    expect(history.textContent).toContain("Agency Agents");
    expect(history.textContent).toContain("Organization: archived • Membership: active");
    expect(history.textContent).toContain("Organization: active • Membership: archived");
    await act(async () => { history.open = true; history.dispatchEvent(new Event("toggle")); });
    expect(history.open).toBe(true);
    await act(async () => button("Save organization access")!.click());
    expect(mocks.setUserCompanyAccess).toHaveBeenCalledWith(user.id, [companyA.id, archivedCompany.id, pausedCompany.id, "unknown"]);
  });

  it("does not render historical controls when no archived entries exist", async () => {
    await renderPage();
    await eventually(() => expect(container.querySelector('[aria-label="Current memberships"]')?.textContent).toContain("Company A"));
    expect(container.querySelector('details[aria-label="Historical memberships"]')).toBeNull();
  });

  it("does not request the directory when instance administration is forbidden", async () => {
    mocks.searchAdminUsers.mockRejectedValue(new ApiError("Forbidden", 403, {}));
    await renderPage();
    await eventually(() => expect(container.textContent).toContain("Instance admin access is required"));
    expect(mocks.directory).not.toHaveBeenCalled();
  });
});
