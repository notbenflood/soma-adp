import { and, eq, sql } from "drizzle-orm";
import { agentWakeupRequests, heartbeatRuns, type Db } from "@soma-adp/db";

import { SAVED_WORKSPACE_HANDBACK_ACTOR } from "../services/recovery/origins.js";

export function loadAgentRunAuthentication(db: Db, input: {
  runId: string;
  companyId: string;
  agentId: string;
}) {
  return db.select({
    activeIdentityContextId: heartbeatRuns.activeIdentityContextId,
    responsibleUserId: heartbeatRuns.responsibleUserId,
    status: heartbeatRuns.status,
    savedWorkspaceHandback: agentWakeupRequests.payload,
    savedWorkspaceHandbackSource: sql<string | null>`${heartbeatRuns.contextSnapshot}->>'source'`,
    resultJson: sql<Record<string, unknown>>`jsonb_build_object(
      'executionCancellation', jsonb_build_object(
        'state', ${heartbeatRuns.resultJson}->'executionCancellation'->'state'
      )
    )`,
    contextSnapshot: sql<Record<string, unknown>>`jsonb_build_object(
      'conversationMode', ${heartbeatRuns.contextSnapshot}->'conversationMode'
    )`,
  }).from(heartbeatRuns).leftJoin(agentWakeupRequests, and(
    eq(agentWakeupRequests.id, heartbeatRuns.wakeupRequestId),
    eq(agentWakeupRequests.companyId, heartbeatRuns.companyId),
    eq(agentWakeupRequests.agentId, heartbeatRuns.agentId),
    eq(agentWakeupRequests.runId, heartbeatRuns.id),
    eq(agentWakeupRequests.requestedByActorType, "system"),
    eq(agentWakeupRequests.requestedByActorId, SAVED_WORKSPACE_HANDBACK_ACTOR),
  )).where(and(
    eq(heartbeatRuns.id, input.runId),
    eq(heartbeatRuns.companyId, input.companyId),
    eq(heartbeatRuns.agentId, input.agentId),
  ));
}
