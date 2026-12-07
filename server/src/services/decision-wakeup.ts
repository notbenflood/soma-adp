import type { ArchiveNotificationBatch } from "./decision-retention.js";

type HeartbeatWakeup = (
  agentId: string,
  options: {
    source: "automation";
    triggerDetail: "system";
    reason: string;
    payload: Record<string, unknown>;
  },
) => Promise<unknown>;

export function createDecisionRetentionNotifyOriginAgent(
  wakeup: HeartbeatWakeup | null,
): (batch: ArchiveNotificationBatch) => Promise<unknown> {
  if (!wakeup) return async () => null;
  return async (batch) => wakeup(batch.agentId, {
    source: "automation",
    triggerDetail: "system",
    reason: "attention_auto_archived",
    payload: {
      issueIds: [...new Set(batch.items.map((item) => item.issueId))],
      archives: batch.items.map((item) => ({
        sourceKind: item.sourceKind,
        sourceId: item.sourceId,
        archiveVersion: item.archiveVersion,
      })),
    },
  });
}
