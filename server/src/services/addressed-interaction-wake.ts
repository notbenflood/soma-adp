import { and, eq, or, sql } from "drizzle-orm";
import { agentWakeupRequests, heartbeatRuns, issueThreadInteractions, type Db } from "@paperclipai/db";
import { issueThreadInteractionAttentionAgentAllowed } from "./issue-thread-interaction-resolution.js";

/** An addressed card grants a response turn under its exact, recorded wake. */
export async function readAddressedInteractionWake(
  db: Db,
  input: { companyId: string; issueId: string; agentId: string; runId: string },
) {
  const [card] = await db.select({ interaction: issueThreadInteractions })
    .from(heartbeatRuns)
    .innerJoin(agentWakeupRequests, and(
      eq(agentWakeupRequests.id, heartbeatRuns.wakeupRequestId),
      eq(agentWakeupRequests.runId, heartbeatRuns.id),
      eq(agentWakeupRequests.companyId, heartbeatRuns.companyId),
      eq(agentWakeupRequests.agentId, heartbeatRuns.agentId),
      eq(agentWakeupRequests.source, "automation"),
    ))
    .innerJoin(issueThreadInteractions, and(
      eq(issueThreadInteractions.companyId, heartbeatRuns.companyId),
      eq(issueThreadInteractions.issueId, input.issueId),
      eq(issueThreadInteractions.addresseeAgentId, input.agentId),
      sql`${issueThreadInteractions.id}::text = ${heartbeatRuns.contextSnapshot}->>'interactionId'`,
      sql`${agentWakeupRequests.payload}->>'interactionId' = ${issueThreadInteractions.id}::text`,
      sql`${agentWakeupRequests.idempotencyKey} = 'interaction-pending:' || ${issueThreadInteractions.id}::text`,
      or(
        and(eq(agentWakeupRequests.requestedByActorType, "agent"),
          sql`${agentWakeupRequests.requestedByActorId} = ${issueThreadInteractions.createdByAgentId}::text`),
        and(eq(agentWakeupRequests.requestedByActorType, "user"),
          sql`${agentWakeupRequests.requestedByActorId} = ${issueThreadInteractions.createdByUserId}`),
      ),
    ))
    .where(and(
      eq(heartbeatRuns.id, input.runId),
      eq(heartbeatRuns.companyId, input.companyId),
      eq(heartbeatRuns.agentId, input.agentId),
      sql`${heartbeatRuns.contextSnapshot}->>'wakeReason' = 'interaction_pending'`,
      sql`${heartbeatRuns.contextSnapshot}->>'source' = 'issue.interaction.created'`,
      sql`${agentWakeupRequests.payload}->>'issueId' = ${input.issueId}`,
    ))
    .limit(1);
  const interaction = card?.interaction;
  if (!interaction) return null;
  const governedAction = interaction.kind === "request_confirmation" &&
    typeof interaction.payload === "object" && interaction.payload !== null &&
    "toolAction" in interaction.payload && interaction.payload.toolAction !== undefined;
  return issueThreadInteractionAttentionAgentAllowed({ agentId: input.agentId, interaction, governedAction })
    ? interaction
    : null;
}
