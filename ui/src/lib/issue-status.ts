import { ISSUE_STATUS_LABELS } from "@paperclipai/shared";

export const issueStatusLabels: Record<string, string> = ISSUE_STATUS_LABELS;
export function isTerminalTaskStatus(status: string): boolean {
  return status === "done" || status === "cancelled" || status === "failed";
}

export function issueStatusLabel(status: string): string {
  return issueStatusLabels[status] ?? status.replace(/_/g, " ").replace(/\b\w/g, character => character.toUpperCase());
}
