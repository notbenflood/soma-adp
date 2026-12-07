import { beforeEach, expect, it, vi } from "vitest";
import { applyTaskTreeControl } from "./task-tree-actions";
import { issuesApi } from "@/api/issues";
import { waitForStoppedRuns } from "./wait-for-stopped-runs";
vi.mock("@/api/issues", () => ({ issuesApi: { getTreeControlState: vi.fn(), releaseTreeHold: vi.fn(), createTreeHold: vi.fn() } }));
vi.mock("./wait-for-stopped-runs", () => ({ waitForStoppedRuns: vi.fn() }));
beforeEach(() => vi.clearAllMocks());
it("keeps pause pending through native stop verification", async () => {
  vi.mocked(issuesApi.createTreeHold).mockResolvedValue({ hold: { id: "hold" }, preview: { activeRuns: [{ id: "run" }] } } as never);
  await applyTaskTreeControl("task", { mode: "pause", scope: "leaf" });
  expect(issuesApi.createTreeHold).toHaveBeenCalledWith("task", expect.objectContaining({ releasePolicy: { strategy: "manual", note: "leaf_pause" } }));
  expect(waitForStoppedRuns).toHaveBeenCalledWith(["run"]);
});
it("does not resume after the company changes while state is loading", async () => {
  let current = true;
  vi.mocked(issuesApi.getTreeControlState).mockImplementation(async () => { current = false; return { activePauseHold: { isRoot: true, holdId: "hold" } } as never; });
  await expect(applyTaskTreeControl("task", { mode: "resume", scope: "subtree", isCurrent: () => current })).rejects.toThrow("Company changed");
  expect(issuesApi.releaseTreeHold).not.toHaveBeenCalled();
});
it("does not release an inherited pause through a child menu", async () => {
  vi.mocked(issuesApi.getTreeControlState).mockResolvedValue({ activePauseHold: { isRoot: false, holdId: "parent-hold" } } as never);
  await expect(applyTaskTreeControl("child", { mode: "resume", scope: "subtree" })).rejects.toThrow("owns this pause");
  expect(issuesApi.releaseTreeHold).not.toHaveBeenCalled();
});
