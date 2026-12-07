import { hasRemoteTerminationReceipt } from "./remote-execution-termination.js";
import { aiConnectionService } from "./ai-connections.js";
import { aiRuntimeConnectionBindingSchema, aiConnectionMetadataSchema } from "@paperclipai/shared";
import { adapterExecutionControls } from "./adapter-execution-control.js";
import { createHash } from "node:crypto";
import path from "node:path";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { agents, agentConfigRevisions, companySecrets, projects, projectWorkspaces, agentTaskSessions, environmentLeases, heartbeatRuns, issues, nativeRunFinalizations, type Db } from "@paperclipai/db";
import { withVerifiedCodexHistoryCheckpoint } from "@paperclipai/adapter-codex-local/server";
import { resolvePaperclipInstanceRootForAdapter } from "@paperclipai/adapter-utils/server-utils";
import { conflict } from "../errors.js";
import { persistActivity } from "./activity-log.js";

const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const paramsRemoteConfig = (value: unknown) => Boolean(object(value).remoteExecution || object(value).executionTarget);
const refuse = () => conflict("Saved Codex history does not match a safely repairable task session. Refresh and inspect the task.", { code: "codex_history_pointer_repair_unavailable" });
export type HistoryPointerPreview = { token: string; sourceRunId: string; previousRunId: string; previousSessionId: string; sessionId: string; repaired: boolean };
export function codexHistoryPointerRepair(db: Db, options: {
  root?: string; verify?: typeof withVerifiedCodexHistoryCheckpoint; identity?: (db: Db, config: Record<string, unknown>, userId: string | null, agentId: string, companyId: string) => Promise<string>;
} = {}) {
  return async (input: { companyId: string; agentId: string; issueId: string; actorId: string; expectedToken?: string }): Promise<HistoryPointerPreview> => {
    const prepare = async (tx: Db) => {
    const [issue] = await tx.select().from(issues).where(and(eq(issues.id, input.issueId), eq(issues.companyId, input.companyId))).for("update");
    const [agent] = await tx.select().from(agents).where(and(eq(agents.id, input.agentId), eq(agents.companyId, input.companyId))).for("update");
    if (!issue || !agent || issue.assigneeAgentId !== agent.id || issue.assigneeUserId || issue.conversationAgentId ||
        agent.adapterType !== "codex_local" || object(agent.adapterConfig).engine !== "cli" ||
        !["todo", "in_progress", "blocked", "in_review"].includes(issue.status)) throw refuse();
    const overrides = object(issue.assigneeAdapterOverrides);
    if (Object.keys(overrides).length || paramsRemoteConfig(agent.adapterConfig)) throw refuse();
    if ((overrides.engine !== undefined && overrides.engine !== "cli") ||
        (object(overrides.adapterConfig).engine !== undefined && object(overrides.adapterConfig).engine !== "cli")) throw refuse();
    const sessions = await tx.select().from(agentTaskSessions).where(and(
      eq(agentTaskSessions.companyId, input.companyId), eq(agentTaskSessions.agentId, agent.id),
      eq(agentTaskSessions.adapterType, "codex_local"), inArray(agentTaskSessions.taskKey, [issue.id, issue.identifier ?? issue.id]),
    )).for("update");
    if (sessions.length !== 1) throw refuse();
    const session = sessions[0]!, params = object(session.sessionParamsJson);
    if (typeof params.sessionId !== "string" || typeof params.codexHistoryScope !== "string" || typeof params.cwd !== "string" || !session.lastRunId) throw refuse();
    const binding = or(eq(heartbeatRuns.issueId, issue.id), eq(heartbeatRuns.nativeIssueId, issue.id), sql`${heartbeatRuns.contextSnapshot}->>'issueId' = ${issue.id}`);
    const [active] = await tx.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(eq(heartbeatRuns.companyId, input.companyId), binding,
      or(inArray(heartbeatRuns.status, ["running", "queued", "scheduled_retry"]), sql`${heartbeatRuns.controllerLeaseExpiresAt} > now()`),
    )).limit(1);
    if (active) throw refuse();
    const taskRuns = await tx.select().from(heartbeatRuns).where(and(eq(heartbeatRuns.companyId, input.companyId), binding)).orderBy(desc(heartbeatRuns.createdAt));
    const ids = taskRuns.map(run => run.id);
    const taskLeases = await tx.select().from(environmentLeases).where(and(eq(environmentLeases.companyId, input.companyId),
      or(eq(environmentLeases.issueId, issue.id), ids.length ? inArray(environmentLeases.heartbeatRunId, ids) : undefined),
    ));
    const unsafeLease = taskLeases.some(lease => !lease.releasedAt || lease.status === "pending_cleanup" || lease.cleanupStatus === "failed" ||
      (lease.provider !== "local" && !hasRemoteTerminationReceipt(lease)));
    const [coordinator] = ids.length ? await tx.select({ id: nativeRunFinalizations.runId }).from(nativeRunFinalizations).where(and(
      eq(nativeRunFinalizations.companyId, input.companyId), inArray(nativeRunFinalizations.runId, ids),
    )).limit(1) : [];
    if (unsafeLease || coordinator || taskRuns.some(run => adapterExecutionControls.has(run.id))) throw refuse();
    const failed = taskRuns.find(run => run.id === session.lastRunId);
    if (!failed || failed.runtimeMode !== "legacy" || failed.agentId !== agent.id || failed.errorCode !== "codex_history_unavailable" || failed.status !== "failed" ||
        object(object(failed.resultJson).codexHistoryFailure).phase !== "prepare_or_restore") throw refuse();
    const source = taskRuns.find(run => run.agentId === agent.id && run.status === "succeeded" && run.runtimeMode === "legacy" && run.sessionIdAfter && !run.errorCode);
    if (!source || !source.finishedAt || source.createdAt >= failed.createdAt || source.sessionIdAfter === params.sessionId) throw refuse();
    for (const bound of [source, failed]) {
      if ((bound.issueId && bound.issueId !== issue.id) || (bound.nativeIssueId && bound.nativeIssueId !== issue.id) ||
          (object(bound.contextSnapshot).issueId && object(bound.contextSnapshot).issueId !== issue.id)) throw refuse();
    }
    if (failed.processPid !== null || failed.processGroupId !== null || failed.processStartedAt !== null || failed.nativeSessionId !== null) throw refuse();
    const resultFreshness = object(object(object(source.resultJson).configFreshness).session);
    const sourceFreshness = typeof resultFreshness.nextFingerprint === "string" ? resultFreshness
      : object(object(object(source.usageJson).configFreshness).session);
    if (!params.__paperclipConfigFingerprint || params.__paperclipConfigFingerprint !== sourceFreshness.nextFingerprint) throw refuse();
    const [revision] = await tx.select({ id: agentConfigRevisions.id }).from(agentConfigRevisions).where(and(
      eq(agentConfigRevisions.companyId, input.companyId), eq(agentConfigRevisions.agentId, agent.id), gt(agentConfigRevisions.createdAt, source.createdAt),
    )).limit(1);
    if (revision) throw refuse();
    if (issue.projectId) {
      const [project] = await tx.select({ updatedAt: projects.updatedAt }).from(projects).where(and(eq(projects.id, issue.projectId), eq(projects.companyId, input.companyId)));
      if (!project || project.updatedAt > source.createdAt) throw refuse();
    }
    if (typeof params.workspaceId === "string") {
      const [workspace] = await tx.select().from(projectWorkspaces).where(and(eq(projectWorkspaces.id, params.workspaceId), eq(projectWorkspaces.companyId, input.companyId)));
      if (!workspace || workspace.updatedAt > source.createdAt) throw refuse();
    }
    // Match heartbeat preparation: connection choice belongs to runtimeConfig,
    // while engine/model settings belong to adapterConfig.
    const effective = { ...object(agent.adapterConfig), ...object(overrides.adapterConfig),
      aiConnection: object(agent.runtimeConfig).aiConnection };
    const identity = options.identity ?? (async (metadataDb, config, userId, agentId, companyId) => {
      const parsed = aiRuntimeConnectionBindingSchema.safeParse(config.aiConnection);
      if (!parsed.success || parsed.data.mode === "router") {
        throw conflict("The agent's runtime AI connection is unavailable for saved history repair.",
          { code: "codex_history_pointer_repair_identity_unavailable" });
      }
      const binding = parsed.data;
      const selection = await aiConnectionService(metadataDb).select({ companyId, userId, agentId, adapterType: "codex_local", binding,
        model: config.model, runnerProvider: config.provider, acpxAgent: config.acpxAgent });
      const routing = aiConnectionMetadataSchema.parse(selection.connection.config.ai).routing;
      if (routing?.auth === "none") return `${selection.grant.id}:${userId ?? "shared"}:no-auth`;
      const ref = selection.grant.credentialSecretRefs.find(ref => ref.configPath === "ai.credential");
      if (!ref) throw refuse();
      const [secret] = await metadataDb.select({ epoch: companySecrets.aiSessionEpoch }).from(companySecrets).where(and(eq(companySecrets.id, ref.secretId), eq(companySecrets.companyId, companyId)));
      if (!secret) throw refuse();
      return `${selection.grant.id}:${userId ?? "shared"}:${ref.secretId}:${secret.epoch}`;
    });
    const currentIdentity = await identity(tx, effective, source.responsibleUserId, agent.id, input.companyId);
    if (params.paperclipAiCredentialIdentity !== currentIdentity) throw refuse();
    const workspace = object(object(source.contextSnapshot).paperclipWorkspace);
    const scope = [input.companyId, agent.id, session.taskKey, path.resolve(params.cwd as string),
      [workspace.workspaceId, workspace.repoUrl, workspace.repoRef, workspace.worktreePath, workspace.strategy], null, currentIdentity];
    if (hash(scope) !== params.codexHistoryScope) throw refuse();
    return { issue, agent, session, params, failed, source, currentIdentity, scope };

    };
    const first = await db.transaction(tx => prepare(tx as unknown as Db));
    const verify = options.verify ?? withVerifiedCodexHistoryCheckpoint;
    return verify({ root: options.root ?? path.join(resolvePaperclipInstanceRootForAdapter(), "runtime", "codex-history"),
      scopeId: first.params.codexHistoryScope as string, sessionId: first.source.sessionIdAfter!, scope: first.scope }, verified => db.transaction(async tx => {
      const { issue, agent, session, params, failed, source, currentIdentity } = await prepare(tx as unknown as Db);
      if (session.id !== first.session.id || params.codexHistoryScope !== first.params.codexHistoryScope ||
          source.id !== first.source.id || source.sessionIdAfter !== verified.sessionId) throw refuse();
      if (verified.scope[0] !== input.companyId || verified.scope[1] !== agent.id || verified.scope[2] !== session.taskKey ||
          verified.scope[3] !== path.resolve(params.cwd as string) || verified.scope[5] !== null || params.remoteExecution || verified.scope[6] !== currentIdentity ||
          !Array.isArray(verified.scope[4]) ||
          (params.workspaceId !== undefined && verified.scope[4][0] !== params.workspaceId) ||
          (params.repoUrl !== undefined && verified.scope[4][1] !== params.repoUrl) ||
          (params.repoRef !== undefined && verified.scope[4][2] !== params.repoRef)) throw refuse();
      for (const pid of [source.processPid, source.processGroupId ? -source.processGroupId : null]) {
        if (pid === null) continue;
        try { process.kill(pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") continue; throw refuse(); }
        throw refuse();
      }
      const token = hash([input.actorId, issue, agent.adapterConfig, agent.runtimeConfig, agent.updatedAt, session, source.id, source.sessionIdAfter, verified.receiptHash]);
      if (input.expectedToken !== undefined && input.expectedToken !== token) throw conflict("The repair preview changed. Preview again before repairing.", { code: "codex_history_pointer_repair_stale" });
      if (input.expectedToken) {
        const [updated] = await tx.update(agentTaskSessions).set({ sessionParamsJson: { ...params, sessionId: source.sessionIdAfter },
          sessionDisplayId: source.sessionIdAfter, lastRunId: source.id, lastError: null, updatedAt: new Date() }).where(and(
          eq(agentTaskSessions.id, session.id), eq(agentTaskSessions.lastRunId, failed.id),
          sql`${agentTaskSessions.sessionParamsJson} = ${JSON.stringify(session.sessionParamsJson)}::jsonb`,
          sql`${agentTaskSessions.sessionParamsJson}->>'sessionId' = ${params.sessionId}`,
        )).returning({ id: agentTaskSessions.id });
        if (!updated) throw refuse();
        await persistActivity(tx as unknown as Db, { companyId: input.companyId, actorType: "user", actorId: input.actorId,
          action: "issue.codex_history_pointer_repaired", entityType: "issue", entityId: issue.id,
          details: { sourceRunId: source.id, previousRunId: failed.id, previousSessionId: params.sessionId, sessionId: source.sessionIdAfter } });
      }
      return { token, sourceRunId: source.id, previousRunId: failed.id, previousSessionId: params.sessionId as string,
        sessionId: source.sessionIdAfter!, repaired: Boolean(input.expectedToken) };
    }));
  };
}
