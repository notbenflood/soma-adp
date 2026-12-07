// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { CodexHistoryPointerRepair } from "./CodexHistoryPointerRepair";
import type { RunForIssue } from "../api/activity";
import { queryKeys } from "../lib/queryKeys";
const mocks = vi.hoisted(() => ({ preview: vi.fn(), repair: vi.fn(), runs: vi.fn() }));
vi.mock("../api/agents", () => ({ agentsApi: { previewCodexHistoryPointer: mocks.preview, repairCodexHistoryPointer: mocks.repair } }));
vi.mock("../api/activity", () => ({ activityApi: { runsForIssue: mocks.runs } }));
const cleanups: Array<() => void> = [];
function run(overrides: Partial<RunForIssue> = {}): RunForIssue {
  return { runId: "old-failure", agentId: "agent", adapterType: "codex_local", status: "failed",
    contextIssueId: "task-a", codexHistoryRepairCandidate: true, errorCode: "codex_history_unavailable", createdAt: "2026-11-05T10:00:00Z",
    startedAt: null, finishedAt: "2026-11-05T10:00:01Z", invocationSource: "on_demand", usageJson: null, resultJson: null,
    ...overrides };
}
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await act(async () => cleanup()); vi.resetAllMocks(); });
it("requires explicit preview then repair and scopes completion to the mounted task", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.runs.mockImplementation(async (issueId: string) => [run({ contextIssueId: issueId })]);
  mocks.preview.mockResolvedValue({ token: "verified", sessionId: "new-session", sourceRunId: "completed-run", repaired: false });
  mocks.repair.mockResolvedValue({ repaired: true });
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  cleanups.push(() => { root.unmount(); client.clear(); host.remove(); });
  const done = vi.fn();
  const render = async (issueId: string) => act(async () => { root.render(<QueryClientProvider client={client}><CodexHistoryPointerRepair key={issueId} issueId={issueId} agentId="agent" canRepair onRepaired={done} /></QueryClientProvider>); });
  await render("task-a");
  await vi.waitFor(() => expect(host.textContent).toContain("Preview saved conversation repair"));
  expect(mocks.preview).not.toHaveBeenCalled(); expect(mocks.repair).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Repair saved conversation pointer"));
  expect(mocks.repair).not.toHaveBeenCalled();
  const button = [...host.querySelectorAll("button")].find(button => button.textContent === "Repair saved conversation pointer")!;
  await act(async () => button.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Saved conversation repaired"));
  expect(mocks.repair).toHaveBeenCalledWith("agent", "task-a", "verified"); expect(done).toHaveBeenCalledOnce();
  const success = run({ runId: "new-success", status: "succeeded", errorCode: null, createdAt: "2026-11-05T11:00:00Z" });
  await act(async () => { client.setQueryData(queryKeys.issues.runs("task-a"), [success, run()]); await new Promise(resolve => setTimeout(resolve, 0)); });
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Saved conversation recovery"]')).toBeNull());
  await act(async () => { client.setQueryData(queryKeys.issues.runs("task-a"), [run({ runId: "new-failure", createdAt: "2026-11-05T12:00:00Z" }), success, run()]); await new Promise(resolve => setTimeout(resolve, 0)); });
  await vi.waitFor(() => expect(host.textContent).toContain("Preview saved conversation repair"));
  expect(host.textContent).not.toContain("Saved conversation repaired");
  await render("task-b");
  await vi.waitFor(() => expect(host.textContent).toContain("Preview saved conversation repair"));
  expect(host.textContent).not.toContain("Saved conversation repaired");
});

it.each(["successful", "running", "queued", "newer failure", "canceled before starting", "other owner", "other task", "unidentified task"])("shows recovery only when unresolved after a newer %s run", async kind => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Actual API order: newest created first. Activity-linked runs may belong to
  // another owner/task; a never-dispatched canceled retry has no start time.
  const newer = run({ runId: "newer", createdAt: "2026-11-05T11:00:00Z", status: "succeeded", errorCode: null,
    ...(kind === "running" ? { status: "running" } : {}),
    ...(kind === "queued" ? { status: "queued" } : {}),
    ...(kind === "newer failure" ? { status: "failed", errorCode: "workspace_validation_failed" } : {}),
    ...(kind === "canceled before starting" ? { status: "cancelled", startedAt: null } : {}),
    ...(kind === "other owner" ? { agentId: "other-agent" } : {}),
    ...(kind === "other task" ? { contextIssueId: "other-task" } : {}),
    ...(kind === "unidentified task" ? { contextIssueId: null, codexHistoryRepairCandidate: false } : {}) });
  mocks.runs.mockResolvedValue([newer, run()]);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  cleanups.push(() => { root.unmount(); client.clear(); host.remove(); });
  await act(async () => { root.render(<QueryClientProvider client={client}><CodexHistoryPointerRepair issueId="task-a" agentId="agent" canRepair onRepaired={vi.fn()} /></QueryClientProvider>); });
  await vi.waitFor(() => expect(client.getQueryState(queryKeys.issues.runs("task-a"))?.status).toBe("success"));
  if (["successful", "running", "queued", "newer failure"].includes(kind)) expect(host.querySelector('[aria-label="Saved conversation recovery"]')).toBeNull();
  else await vi.waitFor(() => expect(host.textContent).toContain("Preview saved conversation repair"));
  expect(mocks.preview).not.toHaveBeenCalled(); expect(mocks.repair).not.toHaveBeenCalled();
});

it.each(["timed_out", "interrupted"] as const)("drops an older input-size notice after a newer %s run", async status => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.runs.mockResolvedValue([
    run({ status, errorCode: null, codexHistoryRepairCandidate: false }),
    run({ errorCode: "codex_input_too_large", codexHistoryRepairCandidate: false }),
  ]);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  cleanups.push(() => { root.unmount(); client.clear(); host.remove(); });
  await act(async () => {
    root.render(<QueryClientProvider client={client}><CodexHistoryPointerRepair issueId="task-a" agentId="agent" canRepair onRepaired={vi.fn()} /></QueryClientProvider>);
  });
  await vi.waitFor(() => {
    expect(client.getQueryState(queryKeys.issues.runs("task-a"))?.status).toBe("success");
    expect(host.querySelector("section")).toBeNull();
  });
});

it.each([
  ["codex_input_too_large", "codex_local", false, "Prompt too large"],
  ["codex_input_too_large", "paperclip_runner", false, "Prompt too large"],
  ["command_payload_too_large", "paperclip_runner", false, "Prompt too large"],
  ["codex_input_too_large", "codex_local", true, "Prompt too large"],
  ["codex_history_unavailable", "codex_local", false, null],
  ["codex_history_unavailable", "codex_local", true, null],
])("shows the appropriate task notice for %s from %s with repair access=%s", async (errorCode, adapterType, canRepair, expectedNotice) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.runs.mockResolvedValue([run({ errorCode, adapterType, codexHistoryRepairCandidate: false }), run()]);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  cleanups.push(() => { root.unmount(); client.clear(); host.remove(); });

  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <CodexHistoryPointerRepair issueId="task-a" agentId="agent" canRepair={canRepair} onRepaired={vi.fn()} />
      </QueryClientProvider>,
    );
  });

  await vi.waitFor(() => {
    expect(client.getQueryState(queryKeys.issues.runs("task-a"))?.status).toBe("success");
    expect(host.querySelector("section")?.getAttribute("aria-label") ?? null).toBe(expectedNotice);
    expect(host.querySelector('[aria-label="Saved conversation recovery"]')).toBeNull();
  });
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(mocks.repair).not.toHaveBeenCalled();
});
