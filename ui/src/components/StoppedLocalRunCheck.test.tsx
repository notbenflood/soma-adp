// @vitest-environment jsdom
import { act, type AnchorHTMLAttributes } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StoppedLocalRunCheck } from "./StoppedLocalRunCheck";
import { executionWorkspacesApi } from "../api/execution-workspaces";
import { heartbeatsApi } from "../api/heartbeats";
import { activityApi } from "../api/activity";

vi.mock("../lib/router", () => ({
  Link: ({ to, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) => <a href={to} {...props} />,
}));
vi.mock("../api/execution-workspaces", () => ({ executionWorkspacesApi: { get: vi.fn() } }));
vi.mock("../api/heartbeats", () => ({ heartbeatsApi: { reconcileStoppedLocalLeases: vi.fn(), get: vi.fn() } }));
vi.mock("../api/activity", () => ({ activityApi: { runsForIssue: vi.fn() } }));

describe("stopped local run check", () => {
  let root: Root;
  let container: HTMLDivElement;
  let client: QueryClient;
  const onChecked = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  });
  afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const renderBlocker = (runId: string, nextAction: string) => act(async () => root.render(<QueryClientProvider client={client}>
    <StoppedLocalRunCheck companyId="company" issueId="task" onChecked={onChecked} blocker={{
      runId, agentId: "agent", cause: "execution_owner_active", recoveryActionId: null, nextAction,
    }} />
  </QueryClientProvider>));
  const attest = async () => {
    await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => {
      const input = container.querySelector<HTMLInputElement>('input[aria-label="Local execution evidence"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Verified this run in local instance logs");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("checks a stopped local hold without retrying a provider turn", async () => {
    vi.mocked(heartbeatsApi.reconcileStoppedLocalLeases).mockResolvedValue(undefined);
    vi.mocked(heartbeatsApi.get).mockResolvedValue({ processPid: 123, processGroupId: 123 } as never);
    vi.mocked(activityApi.runsForIssue).mockResolvedValue([{ runId: "old-run", status: "cancelled", environmentLease: { id: "lease" } }] as never);
    await renderBlocker("old-run", "Wait for lease cleanup");
    const button = [...container.querySelectorAll("button")].find(entry => entry.textContent === "Check stopped run");
    expect(button).toBeDefined();
    expect(button!.disabled).toBe(true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    await attest();
    await act(async () => button!.click());
    expect(heartbeatsApi.reconcileStoppedLocalLeases).toHaveBeenCalledWith("old-run", {
      confirmSameLocalInstance: true, localInstanceEvidence: "Verified this run in local instance logs",
      expected: { processPid: 123, processGroupId: 123, leaseIds: ["lease"] },
    });
    await renderBlocker("different-run", "Wait for cleanup");
    expect(container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Local execution evidence"]')!.value).toBe("");
  });

  it("binds persistent repair to the loaded workspace snapshot and resets confirmation when it changes", async () => {
    vi.mocked(heartbeatsApi.reconcileStoppedLocalLeases).mockResolvedValue(undefined);
    vi.mocked(heartbeatsApi.get).mockResolvedValue({ processPid: 123, processGroupId: 123 } as never);
    vi.mocked(activityApi.runsForIssue).mockResolvedValue([{ runId: "persistent-run", status: "cancelled",
      environmentLease: { id: "lease", executionWorkspaceId: "workspace" } }] as never);
    const workspace = { id: "workspace", cwd: "/canonical/source", projectId: "project", projectWorkspaceId: "project-workspace",
      updatedAt: "2026-11-05T16:38:41.080Z", metadata: { configFingerprint: { workspaceHash: "hash" } } };
    vi.mocked(executionWorkspacesApi.get).mockResolvedValue(workspace as never);
    await renderBlocker("persistent-run", "Check lease");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(container.textContent).toContain("/canonical/source");
    await attest();
    const button = [...container.querySelectorAll("button")].find(entry => entry.textContent === "Check stopped run")!;
    await act(async () => button.click());
    expect(heartbeatsApi.reconcileStoppedLocalLeases).toHaveBeenCalledWith("persistent-run", expect.objectContaining({
      expected: { processPid: 123, processGroupId: 123, leaseIds: ["lease"], workspace: {
        id: "workspace", cwd: "/canonical/source", projectId: "project", projectWorkspaceId: "project-workspace",
        updatedAt: "2026-11-05T16:38:41.080Z", generation: 0, workspaceHash: "hash",
      } },
    }));
    await act(async () => client.setQueryData(["stopped-local-workspace-check", "workspace"], { ...workspace, updatedAt: "2026-11-05T17:00:00.000Z" }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Local execution evidence"]')!.value).toBe("");
  });
});
