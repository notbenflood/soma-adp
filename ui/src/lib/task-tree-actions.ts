import type { IssueTreeControlMode } from "@paperclipai/shared";
import { issuesApi } from "@/api/issues";
import { waitForStoppedRuns } from "./wait-for-stopped-runs";

/** Native tree mutation owner, shared by task detail and navigation menus. */
export async function applyTaskTreeControl(issueId: string, {
  mode, scope, runId, wakeAgents = false, onPauseRequested, isCurrent,
}: { mode: IssueTreeControlMode; scope: "leaf" | "subtree"; runId?: string; wakeAgents?: boolean; onPauseRequested?: () => void; isCurrent?: () => boolean }) {
  const assertCurrent = () => { if (isCurrent && !isCurrent()) throw new Error("Company changed. Reopen this task."); };
  assertCurrent();
  if (mode === "resume") {
    const state = await issuesApi.getTreeControlState(issueId);
    assertCurrent();
    const pause = state.activePauseHold;
    if (!pause?.isRoot) throw new Error("Resume the task that owns this pause.");
    const hold = await issuesApi.releaseTreeHold(issueId, pause.holdId, { reason: null, metadata: { wakeAgents } });
    return { kind: "release" as const, hold };
  }
  const created = await issuesApi.createTreeHold(issueId, {
    mode, reason: null,
    releasePolicy: { strategy: "manual", ...(mode === "pause" ? { note: scope === "leaf" ? "leaf_pause" : "full_pause" } : {}) },
    ...(runId ? { metadata: { source: "issue_active_run_control", runId } } : {}),
    ...(mode === "restore" ? { metadata: { wakeAgents } } : {}),
  });
  if (mode === "pause") {
    onPauseRequested?.();
    await waitForStoppedRuns(created.preview.activeRuns.map(run => run.id));
  }
  return { kind: "create" as const, hold: created.hold, preview: created.preview };
}
