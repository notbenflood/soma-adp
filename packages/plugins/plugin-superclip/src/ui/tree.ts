import type { TaskNavigationModel } from "@soma-adp/plugin-sdk/ui";
export type Task = TaskNavigationModel["tasks"][number];
export type Counts = { total: number; done: number; running: number; blocked: number; review: number; unread: number; attention: number; failed: number };
export const emptyCounts = (): Counts => ({ total: 0, done: 0, running: 0, blocked: 0, review: 0, unread: 0, attention: 0, failed: 0 });
export function taskSignals(task: Task) {
  const run = task.activeRun?.status;
  const paused = task.navigationPaused === true;
  const waiting = task.blockedInboxAttention?.state === "awaiting_decision";
  const attention: string[] = [];
  if (waiting) attention.push(task.blockedInboxAttention?.approvalId ? "approval" : task.blockedInboxAttention?.interactionId ? "input" : "decision");
  if (task.status === "ready_for_review" && task.reviewAttention?.state === "covered") {
    for (const path of task.reviewAttention.paths) {
      const label = path.kind === "approval" ? "approval" : path.kind === "human_reviewer" ? "review" : null;
      if (label && !attention.includes(label)) attention.push(label);
    }
  }
  const projection = task.activeRun?.execution;
  if (projection?.phase === "waiting_for_access" && !attention.includes("permission")) attention.push("permission");
  if (projection?.phase === "waiting_for_answer" && !attention.includes("input")) attention.push("input");
  const interruption = task.interruption?.state !== "resolved" ? task.interruption : null;
  if (interruption?.state === "waiting_for_user") {
    const reason = interruption.userAction?.replaceAll("_", " ") ?? "decision";
    if (!attention.includes(reason)) attention.push(reason);
  }
  const interruptionLabel = interruption?.state === "working" ? "recovering" : interruption?.state === "retry_scheduled" ? "retry scheduled" : interruption?.state === "failed" ? "failed" : interruption?.state === "waiting_for_user" ? "waiting" : null;
  const execution = paused ? "paused" : projection?.label ?? (run === "running" ? "running" : run === "queued" ? "queued" : interruptionLabel);
  return { execution, waiting: attention.length > 0, attention, unread: !!task.isUnreadForMe, failed: run === "failed" || run === "timed_out" || projection?.phase === "failed" || interruption?.state === "failed", interrupted: interruption?.state === "failed" || interruption?.state === "waiting_for_user", paused };
}
/** One visible dot; lifecycle, execution and human attention remain separate in its detail label. */
export function taskDot(task: Task) {
  const signals = taskSignals(task);
  if (signals.failed) return { state: "failed", color: "var(--status-agent-error)", active: false };
  if (signals.waiting) return { state: "attention", color: "var(--status-agent-paused)", active: false };
  if (signals.paused) return { state: "paused", color: "var(--status-agent-paused)", active: false };
  if (task.activeRun?.status === "running" || task.interruption?.state === "working") return { state: "running", color: "var(--status-agent-running)", active: true };
  if (task.activeRun?.status === "queued" || task.interruption?.state === "retry_scheduled") return { state: "queued", color: "var(--status-agent-running)", active: false };
  return { state: task.status, color: `var(--status-task-icon-${task.status})`, active: false };
}
export function countTasks(tasks: Task[]): Counts {
  const counts = emptyCounts();
  for (const task of tasks) {
    const signals = taskSignals(task); counts.total++;
    if (task.status === "complete") counts.done++;
    if (!signals.paused && (task.activeRun?.status === "running" || task.activeRun?.status === "queued")) counts.running++;
    if (task.status === "blocked") counts.blocked++;
    if (task.status === "ready_for_review") counts.review++;
    if (signals.unread) counts.unread++;
    if (signals.waiting) counts.attention++;
    if (signals.failed) counts.failed++;
  }
  return counts;
}
// Preserve the ordering of the saved "Status" sort across the rename.
const statusSortOrder: Record<Task["status"], number> = {
  inbox: 0,
  blocked: 1,
  cancelled: 2,
  complete: 3,
  failed: 4,
  in_progress: 5,
  ready_for_review: 6,
  up_next: 7,
};

export function sortProjectTasks(tasks: readonly Task[], sort: string): Task[] {
  return [...tasks].sort((a, b) => {
    const order = sort === "name" ? a.title.localeCompare(b.title)
      : sort === "status" ? statusSortOrder[a.status] - statusSortOrder[b.status]
      : new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    return order || a.id.localeCompare(b.id);
  });
}
