// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSettingsReturnLocation, useTrackSettingsReturnLocation } from "./useSettingsReturnLocation";
import { rememberSettingsReturnLocation, validSettingsReturnLocation } from "@/lib/shell-navigation";
const state = vi.hoisted(() => ({ userId: "user1", prefix: "VAR", pathname: "/VAR/projects/real-estate/issues", search: "?sort=name", hash: "#task", projectNavigationEnabled: false }));
vi.mock("@/api/companies-query", () => ({ useAccountIdentity: () => ({ userId: state.userId, settled: true }) }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompany: { issuePrefix: state.prefix } }) }));
vi.mock("@/lib/router", () => ({ useLocation: () => state }));
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
function View() { useTrackSettingsReturnLocation(state.projectNavigationEnabled); const read = useSettingsReturnLocation(state.projectNavigationEnabled); return <a href={read()}>Back to app</a>; }
async function render(path: string) { const url = new URL(path, "https://paperclip.invalid"); Object.assign(state, { pathname: url.pathname, search: url.search, hash: url.hash }); await act(async () => root.render(<View />)); }
beforeEach(() => { sessionStorage.clear(); Object.assign(state, { userId: "user1", prefix: "VAR", projectNavigationEnabled: false }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
it("preserves exact project origin across Settings tabs and reload", async () => {
  await render("/VAR/projects/real-estate/issues?sort=name#task");
  await render("/VAR/company/settings/projects");
  await render("/VAR/company/settings/agents");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/VAR/projects/real-estate/issues?sort=name#task");
  await act(async () => root.unmount()); root = createRoot(host);
  await render("/VAR/company/settings/agents");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/VAR/projects/real-estate/issues?sort=name#task");
});
it("remembers Inbox view and falls back safely on account/company changes", async () => {
  await render("/VAR/inbox/unread?group=project#top"); await render("/VAR/company/settings");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/VAR/inbox/unread?group=project#top");
  state.userId = "user2"; await render("/VAR/company/settings");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/VAR/inbox");
  state.prefix = "NEW"; await render("/NEW/company/settings");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/NEW/inbox");
});
it("uses Inbox for direct Settings entry", async () => { await render("/VAR/company/settings/projects"); expect(host.querySelector("a")?.getAttribute("href")).toBe("/VAR/inbox"); });
it("returns to work through the Connectors alias and settings redirects", async () => {
  state.projectNavigationEnabled = true;
  await render("/VAR/inbox/unread?group=project#top");
  await render("/VAR/apps");
  await render("/VAR/company/settings/connectors");
  await render("/VAR/apps/connect?source=google-workspace");
  await render("/VAR/company/settings/connections");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/VAR/inbox/unread?group=project#top");
});
it.each([
  ["/projects", "/company/settings/projects"],
  ["/agents", "/company/settings/agents"],
  ["/agents/paused", "/company/settings/agents"],
  ["/skills", "/company/settings/skills"],
  ["/timeline", "/company/settings/timeline"],
  ["/costs", "/company/settings/costs"],
  ["/activity/commentary", "/company/settings/commentary"],
])("keeps the work URL when %s redirects into Settings", async (alias, destination) => {
  state.projectNavigationEnabled = true;
  const work = "/VAR/projects/real-estate/issues?sort=name#task";
  await render(work);
  await render(`/VAR${alias}`);
  await render(`/VAR${destination}`);
  expect(host.querySelector("a")?.getAttribute("href")).toBe(work);
});
it("still returns to project detail and other work routes with Superclip enabled", () => {
  for (const path of [
    "/VAR/projects/real-estate/issues?sort=name#task",
    "/VAR/agents/agent-1/instructions",
    "/VAR/skills/studio?view=authored",
    "/VAR/activity/timeline",
  ]) {
    expect(validSettingsReturnLocation(path, "VAR", true)).toBe(true);
  }
});
it("uses Inbox when storage holds an old Projects shortcut", async () => {
  rememberSettingsReturnLocation("user1:VAR", "VAR", "/VAR/projects?view=list", false);
  state.projectNavigationEnabled = true;
  await render("/VAR/company/settings/projects");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/VAR/inbox");
  expect(validSettingsReturnLocation("/VAR/projects", "VAR")).toBe(true);
});
it.each(["/org", "/settings", "/settings/profile"])("skips the old Settings URL %s with native navigation", async (alias) => {
  const work = "/VAR/skills/studio?view=authored";
  await render(work);
  await render(`/VAR${alias}`);
  await render("/VAR/company/settings/org");
  expect(host.querySelector("a")?.getAttribute("href")).toBe(work);
});
it("falls back from a stored Connectors alias when Connectors moves into Settings", async () => {
  rememberSettingsReturnLocation("user1:VAR", "VAR", "/VAR/apps", false);
  state.projectNavigationEnabled = true;
  await render("/VAR/company/settings/connectors");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/VAR/inbox");
  expect(validSettingsReturnLocation("/VAR/apps", "VAR")).toBe(true);
});
it.each(["https://evil.test/VAR/issues", "//evil.test/VAR/issues", "/OTHER/issues", "/VAR/company/settings", "/VAR/company/export", "/VAR/%63ompany/settings", "/VAR/auth", "/VAR/../auth", "/VAR/\\evil"])("rejects unsafe or looping target %s", target => { expect(validSettingsReturnLocation(target, "VAR")).toBe(false); });
