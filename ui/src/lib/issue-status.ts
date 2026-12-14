import { ISSUE_STATUS_LABELS } from "@soma-adp/shared";

export { issueStatusLabel } from "@soma-adp/shared";

export const issueStatusLabels: Record<string, string> = ISSUE_STATUS_LABELS;
export function isTerminalTaskStatus(status: string): boolean {
  return status === "complete" || status === "cancelled" || status === "failed";
}
