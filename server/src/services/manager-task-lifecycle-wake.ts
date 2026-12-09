import type { Db, issues } from "@paperclipai/db";
import type { ReviewScope } from "./manager-task-scope.js";
import { persistNativeStatusWakeIntent } from "./native-runtime/status-decision-committer.js";

type Task = typeof issues.$inferSelect;

export async function persistManagerTaskCheckpoint(input: {
  tx: Db;
  task: Pick<Task, "id" | "companyId" | "status" | "statusVersion">;
  parent: ReviewScope;
  kind: "review" | "blocked";
  activityId: string;
  dependencyReadyStateKey?: string;
}) {
  const { tx, task, parent, activityId, kind } = input;
  if (!parent.assigneeAgentId || !["manager", "ceo"].includes(parent.ownerRole ?? "") ||
      ["backlog", "done", "cancelled", "failed"].includes(parent.status)) return null;
  const idempotencyKey = `manager-task-checkpoint:${parent.id}:${task.id}:${task.statusVersion}:${kind}`;
  const taskRecord = { kind, issueId: task.id, activityId };
  await persistNativeStatusWakeIntent({
    tx,
    companyId: task.companyId,
    issueId: parent.id,
    agentId: parent.assigneeAgentId,
    reason: "issue_children_completed",
    idempotencyKey,
    payload: {
      taskRecord,
      managerTaskStatusVersion: task.statusVersion,
      ...(input.dependencyReadyStateKey ? { dependencyReadyStateKey: input.dependencyReadyStateKey } : {}),
    },
    contextSnapshot: { taskRecord, childResultActivityId: activityId, managerTaskStatusVersion: task.statusVersion },
  });
  return idempotencyKey;
}
