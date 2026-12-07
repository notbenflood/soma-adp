import { and, eq, sql } from "drizzle-orm";
import { documents, heartbeatRuns, issueDocuments, issueThreadInteractions, type Db } from "@paperclipai/db";
import { createAgentHireSchema, updateAgentSchema, type RequestConfirmationPayload, type RequestConfirmationResult } from "@paperclipai/shared";
import { z } from "zod";
import { forbidden } from "../errors.js";
import { accessService } from "./access.js";
import { boundRunIssueIdSql } from "./run-task-binding.js";
import { sha256Digest } from "./feedback-redaction.js";

const approvedOperation = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("create_agent"), body: z.record(z.string(), z.unknown()) }).strict(),
  z.object({
    operation: z.literal("edit_agent"),
    agentId: z.uuid(),
    body: z.record(z.string(), z.unknown()),
  }).strict(),
]);

export type ApprovedAgentOperation = z.infer<typeof approvedOperation>;

export async function consumeBoardApprovedAgentMutation(db: Db, input: {
  approvalId: string;
  companyId: string;
  agentId: string;
  runId: string;
  change: ApprovedAgentOperation;
  consume?: boolean;
}) {
  const denied = () => forbidden("A board-approved current plan must show this exact agent change.", {
    code: "board_agent_change_approval_required",
  });
  if (!z.uuid().safeParse(input.approvalId).success) throw denied();
  const [row] = await db.select({
    interaction: issueThreadInteractions,
    documentId: documents.id,
    planBody: documents.latestBody,
    latestRevisionId: documents.latestRevisionId,
  }).from(issueThreadInteractions)
    .innerJoin(issueDocuments, and(
      eq(issueDocuments.companyId, issueThreadInteractions.companyId),
      eq(issueDocuments.issueId, issueThreadInteractions.issueId),
      eq(issueDocuments.key, "plan"),
    ))
    .innerJoin(heartbeatRuns, and(
      eq(heartbeatRuns.id, input.runId),
      eq(heartbeatRuns.companyId, input.companyId),
      eq(heartbeatRuns.agentId, input.agentId),
      eq(heartbeatRuns.status, "running"),
      sql`${issueThreadInteractions.issueId}::text = ${boundRunIssueIdSql()}`,
    ))
    .innerJoin(documents, eq(documents.id, issueDocuments.documentId))
    .where(and(
      eq(issueThreadInteractions.id, input.approvalId),
      eq(issueThreadInteractions.companyId, input.companyId),
      eq(issueThreadInteractions.createdByAgentId, input.agentId),
      eq(issueThreadInteractions.kind, "request_confirmation"),
      eq(issueThreadInteractions.status, "accepted"),
    )).limit(1);
  const interaction = row?.interaction;
  const result = interaction?.result as (RequestConfirmationResult & { agentMutationConsumedByRunId?: string }) | null;
  const consumedBy = result?.agentMutationConsumedByRunId;
  const target = (interaction?.payload as RequestConfirmationPayload | undefined)?.target;
  if (!interaction?.sourceRunId || interaction.sourceRunId === input.runId
    || !interaction.resolvedByUserId || interaction.resolvedByAgentId || result?.outcome !== "accepted"
    || target?.type !== "issue_document" || target.key !== "plan"
    || target.issueId !== interaction.issueId || !target.revisionId
    || (target.documentId && target.documentId !== row.documentId)
    || target.revisionId !== row.latestRevisionId
    || (consumedBy && (input.consume !== false || consumedBy !== input.runId))) throw denied();
  // Only the first, visible block of the approved plan can authorize a change.
  const json = row.planBody.match(/^\x60\x60\x60json[ \t]*\r?\n([\s\S]+?)\r?\n\x60\x60\x60[ \t]*(?:\r?\n|$)/)?.[1];
  if (!json) throw denied();
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw denied();
  }
  const proposal = approvedOperation.safeParse(value);
  if (!proposal.success) throw denied();
  const requestSchema = proposal.data.operation === "create_agent"
    ? createAgentHireSchema.omit({ boardApprovalInteractionId: true })
    : updateAgentSchema.omit({ boardApprovalInteractionId: true });
  const body = requestSchema.safeParse(proposal.data.body);
  if (!body.success || sha256Digest({ ...proposal.data, body: body.data }) !== sha256Digest(input.change)) throw denied();
  const permission = input.change.operation === "create_agent" ? "agents:create" : "agents:configure";
  if (!await accessService(db).canUser(input.companyId, interaction.resolvedByUserId, permission)) throw denied();

  if (input.consume === false) return;

  const [consumed] = await db.update(issueThreadInteractions).set({
    result: sql`jsonb_set(${issueThreadInteractions.result}, '{agentMutationConsumedByRunId}', to_jsonb(${input.runId}::text))`,
    updatedAt: new Date(),
  }).where(and(
    eq(issueThreadInteractions.id, interaction.id),
    eq(issueThreadInteractions.status, "accepted"),
    eq(issueThreadInteractions.resolvedByUserId, interaction.resolvedByUserId),
    sql`${issueThreadInteractions.result}->>'agentMutationConsumedByRunId' IS NULL`,
    sql`EXISTS (
      SELECT 1 FROM ${documents}
      WHERE ${documents.id} = ${row.documentId}
      AND ${documents.latestRevisionId} = ${target.revisionId}
    )`,
  )).returning({ id: issueThreadInteractions.id });
  if (!consumed) throw denied();
}
