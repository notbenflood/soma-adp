// @vitest-environment jsdom
import { useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SidebarAppearance } from "../../../packages/plugins/plugin-superclip/src/ui/balanced-smoke";
import { SuperclipAppearance } from "../../../packages/plugins/plugin-superclip/src/ui/index";
import superclipManifest from "../../../packages/plugins/plugin-superclip/src/manifest";
import { PluginAppShellOverlays } from "./PluginAppShellOverlays";

const state = vi.hoisted(() => ({ userId: "alice" as string | null, settled: true, company: "first", onboarding: false, dismissed: false, pathname: "/ACME/issues", context: {} as Record<string, unknown>, failed: false, enabled: true, appearance: false, mounts: 0, disposals: 0 }));
const appearanceConfig = vi.hoisted(() => vi.fn());
vi.mock("@soma-adp/plugin-sdk/ui", () => ({
  usePluginData: appearanceConfig,
}));
vi.mock("@/api/companies-query", () => ({ useAccountIdentity: () => ({ userId: state.userId, settled: state.settled }) }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: state.company, selectedCompany: { issuePrefix: "ACME" }, loading: false }) }));
vi.mock("@/context/DialogContext", () => ({ useDialogState: () => ({ onboardingOpen: state.onboarding, onboardingRouteDismissed: state.dismissed }) }));
vi.mock("@/lib/router", () => ({ useLocation: () => ({ pathname: state.pathname }) }));
vi.mock("@/plugins/slots", () => ({
  usePluginSlots: () => ({ errorMessage: state.failed ? "unavailable" : null, slots: state.enabled ? [{ pluginId: "fixture", pluginVersion: "1.0.0", id: "overlay" }] : [] }),
  PluginSlotMount: ({ context }: { context: Record<string, unknown> }) => {
    state.context = context;
    const [draft, setDraft] = useState("");
    useEffect(() => { state.mounts++; return () => { state.disposals++; }; }, []);
    if (state.appearance) return <SidebarAppearance />;
    return <button onClick={() => setDraft("private draft")}>{draft || "empty"}</button>;
  },
}));
let root: Root | undefined;
let container: HTMLDivElement;
function render(localTrusted = false) {
  if (!root) { container = document.createElement("div"); document.body.append(container); root = createRoot(container); }
  flushSync(() => root!.render(<PluginAppShellOverlays localTrusted={localTrusted} />));
}
afterEach(() => {
  if (root) flushSync(() => root!.unmount());
  root = undefined; container?.remove();
  Object.assign(state, { userId: "alice", settled: true, company: "first", onboarding: false, dismissed: false, pathname: "/ACME/issues", context: {}, failed: false, enabled: true, appearance: false, mounts: 0, disposals: 0 });
});
describe("persistent app-shell plugin lifecycle", () => {
  it("registers soma-adp-sidebar navigation and gates its overlay on the plugin setting", () => {
    expect(superclipManifest).toMatchObject({ id: "soma.superclip", displayName: "soma-adp-sidebar" });
    expect(superclipManifest.ui?.slots).toEqual([
      expect.objectContaining({ type: "companyNavigation", exportName: "ProjectTaskNavigation" }),
      expect.objectContaining({ type: "appShellOverlay", exportName: "SuperclipAppearance" }),
    ]);

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const draw = () => flushSync(() => root!.render(<SuperclipAppearance />));
    const smoke = () => container.querySelector<HTMLStyleElement>('[data-superclip-appearance="paseo"]');
    const taskStyles = () => container.querySelector<HTMLStyleElement>('[data-superclip-appearance="task-status"]');
    appearanceConfig.mockReturnValue({ loading: true, data: null, error: null });
    draw();
    expect(smoke()).toBeNull();
    expect(taskStyles()).not.toBeNull();
    appearanceConfig.mockReturnValue({ loading: false, data: { balancedSmoke: true }, error: null });
    draw();
    expect(smoke()).not.toBeNull();
    expect(smoke()!.textContent).toContain("background-color: var(--primary-sidebar-background)");
    expect(smoke()!.textContent).not.toContain("backdrop-filter");
    appearanceConfig.mockReturnValue({ loading: false, data: { balancedSmoke: false }, error: null });
    draw();
    expect(smoke()).toBeNull();
    const rules = [...taskStyles()!.sheet!.cssRules];
    const motion = rules.find(rule => rule.cssText.startsWith("@media")) as CSSMediaRule;
    expect(motion.conditionText).toBe("(prefers-reduced-motion: no-preference)");
    expect(motion.cssText).toContain('[data-part="arc"]');
    const styleRules = rules.filter((rule): rule is CSSStyleRule => "selectorText" in rule);
    const ring = styleRules.find(rule => rule.selectorText.includes('[data-part="ring"]') && rule.style.getPropertyValue("r"));
    expect(ring?.style.getPropertyValue("r")).toContain("--superclip-task-ring-size");
    expect(ring?.style.getPropertyValue("stroke-width")).toBe("var(--sz-1px)");
    expect(ring?.selectorText).toContain('[data-part="arc"]');
    const workingBase = styleRules.find(rule => rule.selectorText.includes('[data-task-working="true"]')
      && rule.style.getPropertyValue("stroke"));
    expect(workingBase?.style.getPropertyValue("stroke")).toBe("var(--superclip-task-blue-base)");
    expect(workingBase?.style.getPropertyValue("stroke-width")).toBe("");
    const colors = [
      ["up_next", "stone"], ["in_progress", "blue"], ["blocked", "amber"], ["in_queue", "amber"], ["ready_for_review", "green"], ["complete", "green"],
    ];
    for (const [status, color] of colors) {
      const rule = styleRules.find(rule => rule.selectorText.includes(`[data-task-status="${status}"]`)
        && rule.style.getPropertyValue("--superclip-task-mark"))
        ?? styleRules.find(rule => rule.selectorText === '[data-slot="task-status-glyph"]');
      expect(rule?.style.getPropertyValue("--superclip-task-mark")).toBe(`var(--superclip-task-${color})`);
    }
    const overlay = styleRules.find(rule => rule.selectorText.endsWith('svg[data-slot="task-status-ring"]'));
    expect(overlay?.style.getPropertyValue("display")).toBe("block");
    const size = styleRules.find(rule => rule.selectorText === ":root");
    expect(size?.style.getPropertyValue("--superclip-task-ring-size")).toBe("42%");
    const unread = styleRules.find(rule => rule.selectorText.includes('[data-task-unread="true"]')
      && rule.selectorText.endsWith('[data-part="ring"]'));
    expect(unread?.style.getPropertyValue("fill").toLowerCase()).toBe("currentcolor");
    expect(unread?.selectorText).toContain('[data-task-working="true"]');
    const oldDot = styleRules.find(rule => rule.selectorText.includes("circle:not([data-part])"));
    expect(oldDot?.style.getPropertyValue("display")).toBe("none");
    const done = styleRules.find(rule => rule.selectorText.includes('[data-task-status="complete"]')
      && rule.style.getPropertyValue("--superclip-task-ring-size"));
    expect(done?.style.getPropertyValue("--superclip-task-ring-size")).toBe("75%");
    expect(appearanceConfig).toHaveBeenCalledWith("appearance");
    appearanceConfig.mockClear();
  });

  it("passes the complete host context promised by PluginWidgetProps", () => {
    render();
    expect(state.context).toEqual({ companyId: "first", companyPrefix: "ACME", projectId: null, entityId: null, entityType: null, parentEntityId: null, userId: "alice" });
  });
  it("disposes drafts on route-driven onboarding and remounts after dismissal", () => {
    render(); flushSync(() => container.querySelector("button")!.click());
    state.pathname = "/ACME/onboarding"; render();
    expect(state.onboarding).toBe(false); expect(container.textContent).toBe(""); expect(state.disposals).toBe(1);
    state.dismissed = true; render(); expect(container.textContent).toBe("empty");
  });
  it("keeps a draft during shell rerenders and clears it on account/company transitions", () => {
    render(); flushSync(() => container.querySelector("button")!.click());
    render(); expect(container.textContent).toBe("private draft"); expect(state.mounts).toBe(1);
    state.userId = "bob"; render(); expect(container.textContent).toBe("empty"); expect(state.disposals).toBe(1);
    flushSync(() => container.querySelector("button")!.click());
    state.company = "second"; render(); expect(container.textContent).toBe("empty"); expect(state.disposals).toBe(2);
  });
  it("disposes private UI on sign-out and waits for a settled identity", () => {
    render(); state.userId = null; render(); expect(container.textContent).toBe(""); expect(state.disposals).toBe(1);
    state.userId = "bob"; state.settled = false; render(); expect(state.mounts).toBe(1);
    state.settled = true; render(); expect(state.mounts).toBe(2);
  });
  it("does not render during onboarding or contribution errors", () => {
    state.onboarding = true; render(); expect(state.mounts).toBe(0);
    state.onboarding = false; state.failed = true; render(); expect(container.textContent).toBe("");
  });
  it("clears account state when returning to the sessionless local board", () => {
    render(true); flushSync(() => container.querySelector("button")!.click());
    state.settled = false; render(true); expect(container.textContent).toBe(""); expect(state.disposals).toBe(1);
    state.userId = null; state.settled = true; render(true);
    expect(container.textContent).toBe("empty"); expect(state.mounts).toBe(2);
    flushSync(() => container.querySelector("button")!.click());
    state.userId = "bob"; render(true); expect(container.textContent).toBe("empty"); expect(state.disposals).toBe(2);
  });
  it("keeps optional appearance through app/Settings routes and removes it on disable", () => {
    state.appearance = true;
    localStorage.setItem("paperclip.theme", "dark");
    render();
    const style = document.querySelector('[data-sidebar-appearance="balanced-smoke"]');
    expect(style).not.toBeNull();
    state.pathname = "/ACME/company/settings/projects"; render();
    expect(document.querySelector('[data-sidebar-appearance="balanced-smoke"]')).toBe(style);
    state.enabled = false; render();
    expect(document.querySelector('[data-sidebar-appearance="balanced-smoke"]')).toBeNull();
    state.enabled = true; render();
    expect(document.querySelector('[data-sidebar-appearance="balanced-smoke"]')).not.toBe(style);
    expect(localStorage.getItem("paperclip.theme")).toBe("dark");
    localStorage.removeItem("paperclip.theme");
  });
  it("isolates appearance disposal from other contributions and cleans up on sign-out", () => {
    const other = document.createElement("style");
    other.dataset.otherContribution = "fixture"; document.head.append(other);
    state.appearance = true; render();
    const first = document.querySelector('[data-sidebar-appearance="balanced-smoke"]');
    state.company = "second"; render();
    expect(first?.isConnected).toBe(false);
    expect(document.querySelector('[data-sidebar-appearance="balanced-smoke"]')).not.toBeNull();
    state.userId = null; render();
    expect(document.querySelector('[data-sidebar-appearance="balanced-smoke"]')).toBeNull();
    expect(other.isConnected).toBe(true); other.remove();
  });

  it("styles shared portaled surfaces only in dark mode and releases them on disable", () => {
    const portal = document.createElement("section"); document.body.append(portal);
    const surface = document.createElement("div"); surface.dataset.slot = "popover-content";
    const input = document.createElement("input"); input.dataset.slot = "input";
    input.value = "preserved filter"; surface.append(input); portal.append(surface);
    state.appearance = true; render();
    const style = document.querySelector<HTMLStyleElement>('[data-sidebar-appearance="balanced-smoke"]')!;
    const rules = [...style.sheet!.cssRules] as CSSStyleRule[];
    const material = rules.find(rule => rule.selectorText?.includes('[data-slot="popover-content"]'))!;
    expect(surface.matches(material.selectorText)).toBe(false);
    document.documentElement.classList.add("dark");
    expect(surface.matches(material.selectorText)).toBe(true);
    expect(input.matches(material.selectorText)).toBe(false);
    for (const slot of ["dropdown-menu-content", "dropdown-menu-sub-content", "dialog-content", "sheet-content"]) {
      surface.dataset.slot = slot; expect(surface.matches(material.selectorText)).toBe(true);
    }
    surface.dataset.slot = "dialog-content";
    surface.dataset.floatingSurface = "transparent";
    expect(surface.matches(material.selectorText)).toBe(false);
    delete surface.dataset.floatingSurface;
    surface.dataset.slot = "tooltip-content"; expect(surface.matches(material.selectorText)).toBe(false);
    state.enabled = false; render();
    expect(style.isConnected).toBe(false);
    expect(input.value).toBe("preserved filter"); expect(portal.isConnected).toBe(true);
    document.documentElement.classList.remove("dark"); portal.remove();
  });
  it("keeps opaque fallback outside feature queries and restores it for reduced transparency", () => {
    state.appearance = true; render();
    const style = document.querySelector<HTMLStyleElement>('[data-sidebar-appearance="balanced-smoke"]')!;
    const rules = [...style.sheet!.cssRules];
    const palette = rules.find(rule => (rule as CSSStyleRule).selectorText === ".dark") as CSSStyleRule;
    const opaqueColor = palette.style.getPropertyValue("--floating-smoke-opaque");
    expect(opaqueColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(palette.style.getPropertyValue("--sidebar-smoke-opaque")).toBe(opaqueColor);
    expect(palette.style.getPropertyValue("--floating-smoke-translucent")).toMatch(/^#[0-9a-f]{8}$/i);
    expect(palette.style.getPropertyValue("--floating-smoke-blur")).toBe("16px");
    const base = rules.find(rule => (rule as CSSStyleRule).selectorText?.includes('[data-slot="popover-content"]')) as CSSStyleRule;
    expect(base.style.getPropertyValue("background-color")).toBe("var(--floating-smoke-opaque)");
    expect(base.style.getPropertyValue("backdrop-filter")).toBe("");
    const supported = rules.find(rule => rule.cssText.startsWith("@supports")) as CSSGroupingRule;
    const glass = [...supported.cssRules].find(rule => (rule as CSSStyleRule).selectorText?.includes('[data-slot="popover-content"]')) as CSSStyleRule;
    expect(glass.style.getPropertyValue("background-color")).toBe("var(--floating-smoke-translucent)");
    const reduced = rules.find(rule => rule.cssText.startsWith("@media")) as CSSMediaRule;
    expect(reduced.conditionText).toBe("(prefers-reduced-transparency: reduce)");
    const opaque = [...reduced.cssRules].find(rule => (rule as CSSStyleRule).selectorText?.includes('[data-slot="popover-content"]')) as CSSStyleRule;
    expect(opaque.style.getPropertyValue("background-color")).toBe(base.style.getPropertyValue("background-color"));
    expect(opaque.style.getPropertyValue("backdrop-filter")).toBe("none");
    expect(rules.indexOf(reduced)).toBeGreaterThan(rules.indexOf(supported));
  });

});
