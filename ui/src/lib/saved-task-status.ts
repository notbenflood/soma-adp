import { ISSUE_STATUSES, type IssueStatus } from "@soma-adp/shared";

const renamedStatuses = new Map<string, IssueStatus>([
  ["backlog", "inbox"],
  ["todo", "up_next"],
  ["in_review", "ready_for_review"],
  ["done", "complete"],
]);

/** Read a task status from a saved preference, draft, or link. */
export function normalizeSavedTaskStatus(value: unknown): IssueStatus | undefined {
  if (typeof value !== "string") return undefined;
  return renamedStatuses.get(value) ?? ISSUE_STATUSES.find((status) => status === value);
}

export function normalizeSavedTaskStatuses(value: unknown): IssueStatus[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(normalizeSavedTaskStatus).filter((status) => status !== undefined))];
}
