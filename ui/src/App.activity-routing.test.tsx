// @vitest-environment jsdom

vi.mock("./plugins/slots", async (importOriginal) => ({ ...await importOriginal<object>(), useCompanyNavigationSlot: () => navigationUiState.enabled ? { id: "tree" } : null }));

// Regression guard for the Audit hub: Activity remains the canonical root,
// while Runs, Costs, and Budgets live beneath it. Company-prefixed and bare
// legacy routes must keep resolving with their query filters intact; `/audit`
// specifically retains the historical Agent Actions preset. This drives the
// real <App> route table so removing either registration fails loudly.

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { INBOX_LAST_TAB_KEY, saveLastInboxTab } from "./lib/inbox";
import { TASK_LAST_VIEW_KEY, saveLastTaskView } from "./lib/task-views";

const navigationUiState = vi.hoisted(() => ({ enabled: false }));
// jsdom's CSS parser rejects the custom-property marker rule stitches inserts
// (`--sxs{--sxs:N}`), pulled into <App>'s eager import graph transitively via
// @codesandbox/sandpack-react. Substitute a benign, valid rule on parse failure
// so stitches' index bookkeeping stays intact and the module graph evaluates.
vi.hoisted(() => {
  const sheetProto = window.CSSStyleSheet.prototype as unknown as {
    insertRule: (rule: string, index?: number) => number;
    __papActivityRoutingPatched?: boolean;
  };
  if (!sheetProto.__papActivityRoutingPatched) {
    const original = sheetProto.insertRule;
    sheetProto.insertRule = function patched(this: CSSStyleSheet, rule: string, index?: number) {
      try {
        return original.call(this, rule, index);
      } catch {
        try {
          return original.call(this, ".pap16302-noop{}", index);
        } catch {
          return this.cssRules?.length ?? 0;
        }
      }
    };
    sheetProto.__papActivityRoutingPatched = true;
  }
});

// Real Layout renders the full authenticated shell (sidebar, data queries) and
// owns the "No company matches prefix" NotFound. For routing we only need it to
// resolve the :companyPrefix segment and render its nested routes.
vi.mock("./components/Layout", async () => {
  const { Outlet } = await import("react-router-dom");
  return { Layout: () => <Outlet /> };
});

// Rendered by <App> outside <Routes> and needs DialogProvider; irrelevant here.
vi.mock("./components/OnboardingWizardVariant", () => ({
  OnboardingWizardVariant: () => null,
}));

// Cloud access is unrelated to the route-table regression. Let it fall through
// synchronously so this test does not poll its query transitions.
vi.mock("./components/CloudAccessGate", async () => {
  const { Outlet } = await import("react-router-dom");
  return { CloudAccessGate: () => <Outlet /> };
});

// Sentinel page that also reports the resolved path + query, so we can assert
// the merged route *and* the preset mode a redirect carried into it.
vi.mock("./pages/audit/CompanyActivity", () => ({
  CompanyActivity: () => {
    const location = useLocation();
    return <div>{`ACTIVITY_PAGE@${location.pathname}${location.search}`}</div>;
  },
}));

vi.mock("./pages/audit/AuditHub", () => ({
  AuditHub: ({ section }: { section: string }) => {
    const location = useLocation();
    return <div>{`AUDIT_${section.toUpperCase()}@${location.pathname}${location.search}`}</div>;
  },
}));

vi.mock("./pages/OrgChart", () => ({
  OrgChart: () => {
    const { pathname, search, hash } = useLocation();
    return <div>{`ORG_CHART@${pathname}${search}${hash}`}</div>;
  },
}));

vi.mock("./pages/Projects", () => ({ Projects: () => { const location = useLocation(); return <div>{`PROJECTS_PAGE@${location.pathname}${location.search}`}</div>; } }));

vi.mock("./pages/Inbox", () => ({ Inbox: () => {
  const location = useLocation();
  return <div>{`INBOX_PAGE@${location.pathname}${location.search}${location.hash}`}</div>;
} }));
vi.mock("./pages/Issues", () => ({
  Issues: () => {
    const location = useLocation();
    return <div>{`TASKS_PAGE@${location.pathname}${location.search}`}</div>;
  },
}));

vi.mock("./pages/Costs", () => ({
  Costs: () => {
    const location = useLocation();
    return <div>{`SHARED_COSTS@${location.pathname}${location.search}`}</div>;
  },
}));

vi.mock("./pages/NotFound", () => ({
  NotFoundPage: ({ scope }: { scope: string }) => <div>{`NOT_FOUND:${scope}`}</div>,
}));

vi.mock("./pages/PluginPage", () => ({
  PluginPage: () => <div>PRODUCTION_PLUGIN_FALLBACK</div>,
}));

const PAP_COMPANY = {
  id: "company-1",
  name: "Paperclip",
  issuePrefix: "PAP",
  status: "active",
};
const ACME_COMPANY = {
  id: "company-2",
  name: "Acme",
  issuePrefix: "ACME",
  status: "active",
};

// Mutable so a test can put the *selected* company out of step with the company
// in the URL — that mismatch is what catches a redirect that re-resolves the
// company from context instead of keeping the one the deep link named.
let companyState = {
  companies: [PAP_COMPANY] as Array<typeof PAP_COMPANY>,
  selected: PAP_COMPANY as typeof PAP_COMPANY | null,
};
vi.mock("./context/CompanyContext", () => ({
  useCompany: () => ({
    companies: companyState.companies,
    selectedCompanyId: companyState.selected?.id ?? null,
    selectedCompany: companyState.selected,
    loading: false,
  }),
  CompanyProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

function renderAppAt(container: HTMLElement, path: string) {
  const root = createRoot(container);
  flushSync(() => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    );
  });
  return root;
}

/**
 * Waits on the condition, not on a fixed number of turns. The previous version
 * yielded at most five macrotasks before asserting, which is ample on an idle
 * machine and not when the suite is running many workers in parallel — the
 * container was still empty and the assertion failed on a route that resolves
 * perfectly well. `vi.waitFor` retries against a time budget instead, so a
 * loaded worker gets more turns rather than a failure.
 */
async function waitForRoute(container: HTMLElement, text: string) {
  await vi.waitFor(() => expect(container.textContent).toContain(text), { timeout: 3_000 });
}

describe("App Activity routing (PAP-16302)", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    companyState = { companies: [PAP_COMPANY], selected: PAP_COMPANY };
    navigationUiState.enabled = false;
  });

  afterEach(() => {
    localStorage.removeItem(INBOX_LAST_TAB_KEY);
    localStorage.removeItem(TASK_LAST_VIEW_KEY);
    container.remove();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  it.each([false, true])("preserves Org Chart deep links with Superclip enabled=%s", async (enabled) => {
    navigationUiState.enabled = enabled;
    const root = renderAppAt(container, "/PAP/org?view=reports#operations");
    await waitForRoute(container, "ORG_CHART@/PAP/company/settings/org?view=reports#operations");
    flushSync(() => root.unmount());
  });

  it("serves the merged Activity page at /:company/activity", async () => {
    const root = renderAppAt(container, "/PAP/activity");
    await waitForRoute(container, "ACTIVITY_PAGE@/PAP/activity");
    expect(container.textContent).not.toContain("No organization matches prefix");
    flushSync(() => root.unmount());
  });

  it("serves organization and entity-scoped run history beneath Activity", async () => {
    const root = renderAppAt(
      container,
      "/PAP/activity/runs?entityType=routine&entityId=routine-1",
    );
    await waitForRoute(
      container,
      "AUDIT_RUNS@/PAP/activity/runs?entityType=routine&entityId=routine-1",
    );
    flushSync(() => root.unmount());
  });

  it("redirects /:company/audit to Activity with the agent-actions mode preset", async () => {
    const root = renderAppAt(container, "/PAP/audit");
    await waitForRoute(container, "ACTIVITY_PAGE@/PAP/activity?mode=agents");
    flushSync(() => root.unmount());
  });

  it("serves each canonical Audit section under Activity", async () => {
    const root = renderAppAt(container, "/PAP/activity/runs?agentId=agent-1");
    await waitForRoute(container, "AUDIT_RUNS@/PAP/activity/runs?agentId=agent-1");
    flushSync(() => root.unmount());
  });

  it("redirects legacy costs and preserves its deep-link filters", async () => {
    const root = renderAppAt(container, "/PAP/costs?range=30d#usage");
    await waitForRoute(container, "AUDIT_COSTS@/PAP/activity/costs?range=30d");
    flushSync(() => root.unmount());
  });

  it("redirects legacy Audit sections to their canonical destination", async () => {
    const root = renderAppAt(container, "/PAP/audit/budgets?projectId=project-1");
    await waitForRoute(
      container,
      "AUDIT_BUDGETS@/PAP/activity/budgets?projectId=project-1",
    );
    flushSync(() => root.unmount());
  });

  it("keeps the company from the URL when /:company/audit is not the selected company", async () => {
    // A shared /ACME/audit link opened by someone whose selected company is PAP
    // must still show ACME's activity. The redirect target is written absolute
    // (`/activity?mode=agents`) and relies on `@/lib/router`'s prefix-aware
    // <Navigate>, which resolves the company from the route param ahead of the
    // selected company. Importing <Navigate> from `react-router-dom` instead —
    // the import most files use — would send this deep link to the *viewer's*
    // company, so pin the behaviour here.
    companyState = { companies: [PAP_COMPANY, ACME_COMPANY], selected: PAP_COMPANY };
    const root = renderAppAt(container, "/ACME/audit");
    await waitForRoute(container, "ACTIVITY_PAGE@/ACME/activity?mode=agents");
    expect(container.textContent).not.toContain("ACTIVITY_PAGE@/PAP/activity");
    flushSync(() => root.unmount());
  });

  it("redirects the bare /audit deep link through to the prefixed Activity page", async () => {
    const root = renderAppAt(container, "/audit");
    await waitForRoute(container, "ACTIVITY_PAGE@/PAP/activity?mode=agents");
    expect(container.textContent).not.toContain("No organization matches prefix");
    flushSync(() => root.unmount());
  });

  it("redirects the bare /tasks post-login target to the real task list", async () => {
    const root = renderAppAt(container, "/tasks");
    await waitForRoute(container, "TASKS_PAGE@/PAP/issues");
    expect(container.textContent).not.toContain("/tasks/dashboard");
    flushSync(() => root.unmount());
  });

  it("redirects a bare legacy section through to the prefixed Audit hub", async () => {
    const root = renderAppAt(container, "/runs?runStatus=succeeded");
    await waitForRoute(container, "AUDIT_RUNS@/PAP/activity/runs?runStatus=succeeded");
    flushSync(() => root.unmount());
  });

  it("opens Activity and preserves the date range on the Costs deep link", async () => {
    const activityRoot = renderAppAt(container, "/PAP/activity");
    await waitForRoute(container, "ACTIVITY_PAGE@/PAP/activity");
    flushSync(() => activityRoot.unmount());

    const costsRoot = renderAppAt(container, "/PAP/costs?range=30d");
    await waitForRoute(container, "AUDIT_COSTS@/PAP/activity/costs?range=30d");
    flushSync(() => costsRoot.unmount());
  });

  it("serves all Audit tab destinations", async () => {
    for (const section of ["runs", "costs", "budgets", "timeline", "commentary"]) {
      const path = `/PAP/activity/${section}?agentId=agent-1`;
      const root = renderAppAt(container, path);
      await waitForRoute(container, `AUDIT_${section.toUpperCase()}@${path}`);
      expect(container.textContent).not.toContain("NOT_FOUND");
      flushSync(() => root.unmount());
    }
  });

  it("opens Dashboard as Work Audit's default with tree navigation enabled", async () => {
    navigationUiState.enabled = true;
    const root = renderAppAt(container, "/PAP/dashboard?range=30d");
    await waitForRoute(container, "AUDIT_DASHBOARD@/PAP/work/audit?range=30d");
    flushSync(() => root.unmount());
  });
  it.each(["/", "/PAP"])("defaults bare landing %s to Tasks Mine", async (path) => {
    navigationUiState.enabled = true;
    const root = renderAppAt(container, path);
    await waitForRoute(container, "TASKS_PAGE@/PAP/issues?view=mine");
    flushSync(() => root.unmount());
  });
  it("uses the saved Tasks view for the home page independently of Inbox", async () => {
    saveLastInboxTab("blocked");
    saveLastTaskView("active");
    const root = renderAppAt(container, "/PAP");
    await waitForRoute(container, "TASKS_PAGE@/PAP/issues?view=active");
    flushSync(() => root.unmount());
  });
  it.each(["", "/unread", "/all", "/blocked"])("opens the dedicated Inbox at /inbox%s", async (tab) => {
    const path = `/PAP/inbox${tab}?q=restore#details`;
    const root = renderAppAt(container, path);
    await waitForRoute(container, `INBOX_PAGE@${path}`);
    flushSync(() => root.unmount());
  });
  it("opens Inbox directly on a phone with the sidebar plugin enabled", async () => {
    navigationUiState.enabled = true;
    vi.stubGlobal("innerWidth", 390);
    const root = renderAppAt(container, "/PAP/inbox");
    try {
      await waitForRoute(container, "INBOX_PAGE@/PAP/inbox");
    } finally {
      flushSync(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
  it("keeps saved My work views on Tasks", async () => {
    const root = renderAppAt(container, "/PAP/issues?view=mine");
    await waitForRoute(container, "TASKS_PAGE@/PAP/issues?view=mine");
    flushSync(() => root.unmount());
  });
  it("moves legacy project management to Settings while preserving its query", async () => {
    navigationUiState.enabled = true;
    const root = renderAppAt(container, "/PAP/projects?view=list");
    await waitForRoute(container, "PROJECTS_PAGE@/PAP/company/settings/projects?view=list");
    flushSync(() => root.unmount());
  });

});
