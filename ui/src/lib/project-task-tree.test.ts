import { describe, expect, it } from "vitest";
import type { SidebarIssue } from "@soma-adp/shared";
import { countTasks, sortProjectTasks, taskSignals, taskDot } from "../../../packages/plugins/plugin-superclip/src/ui/tree";
function task(id: string, parentId: string | null = null, extra: Partial<SidebarIssue> = {}): SidebarIssue {
  return { id, companyId: "company", projectId: "project", parentId, title: id, identifier: id, status: "up_next", priority: "medium", assigneeAgentId: null, assigneeUserId: null, updatedAt: new Date(0), hiddenAt: null, ...extra };
}
describe("project task navigation model", () => {
  it("keeps lifecycle, execution, unread and input signals independent", () => {
    const paused = task("a", null, { status: "in_progress", navigationPaused: true, isUnreadForMe: true });
    expect(taskSignals(paused)).toMatchObject({ execution: "paused", unread: true });
    expect(paused.status).toBe("in_progress");
    expect(countTasks([paused, task("b", "a", { status: "complete" })])).toMatchObject({ total: 2, done: 1, unread: 1 });
  });
  it("sorts sidebar tasks without changing their input order", () => {
    const tasks = [task("b", null, { updatedAt: new Date(1) }), task("a", null, { status: "complete" })];
    expect(sortProjectTasks(tasks, "name").map(row => row.id)).toEqual(["a", "b"]);
    expect(sortProjectTasks(tasks, "status").map(row => row.id)).toEqual(["a", "b"]);
    expect(sortProjectTasks(tasks, "recent").map(row => row.id)).toEqual(["b", "a"]);
    expect(tasks.map(row => row.id)).toEqual(["b", "a"]);
  });
});

it("does not report recovered or automatically retrying interruptions as failures or human waits", () => {
  const presentation = { intentId: null, responsibility: "system", state: "resolved", nextRetryAt: null, canRetry: false, userAction: null, sourceRunIds: [], observedRunId: null } satisfies NonNullable<SidebarIssue["interruption"]>;
  const resolved = task("resolved", null, { interruption: presentation });
  expect(taskSignals(resolved)).toMatchObject({ execution: null, failed: false, waiting: false });
  expect(countTasks([resolved]).failed).toBe(0);
  const retrying = task("retry", null, { interruption: { ...presentation, state: "retry_scheduled" } });
  expect(taskSignals(retrying)).toMatchObject({ execution: "retry scheduled", failed: false, waiting: false });
});

describe("task status dots", () => {
 it.each(["inbox","up_next","in_progress","ready_for_review","blocked","complete","cancelled"] as const)("uses the authoritative %s lifecycle token when no execution or attention overrides exist", status => {
   expect(taskDot(task("dot",null,{status}))).toEqual({state:status,color:`var(--status-task-icon-${status})`,active:false});
 });
 it("prioritizes failure, attention and pause without changing the lifecycle", () => {
   const row=task("dot",null,{status:"complete",navigationPaused:true,activeRun:{status:"failed"} as never});
   expect(taskDot(row).state).toBe("failed");
   expect(taskDot({...row,activeRun:null,blockedInboxAttention:{state:"awaiting_decision"} as never}).state).toBe("attention");
   expect(taskDot({...row,activeRun:null}).state).toBe("paused");
   expect(row.status).toBe("complete");
 });
 it("pulses only observed running/recovery and keeps queued work static", () => {
   expect(taskDot(task("run",null,{activeRun:{status:"running"} as never}))).toMatchObject({state:"running",active:true});
   expect(taskDot(task("queue",null,{activeRun:{status:"queued"} as never}))).toMatchObject({state:"queued",active:false});
   expect(taskDot(task("recover",null,{interruption:{state:"working"} as never}))).toMatchObject({state:"running",active:true});
 });
});
