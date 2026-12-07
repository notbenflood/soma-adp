import { guardPersistentLocalLease, type PersistentLocalLeaseSnapshot } from "./persistent-local-lease-guard.js";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { environmentLeases, heartbeatRuns, issues, nativeRunFinalizations, type Db } from "@paperclipai/db";
import { conflict } from "../errors.js";
import { readRunCancellation } from "./run-cancellation.js";
import { readProcessStartedAt } from "./hot-restart.js";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function hasCleanupAuthority(value: unknown): boolean {
  return Object.entries(object(value)).some(([key, entry]) =>
    (/command|workspaceRestore|shutdownWorkspace|pendingCleanup|sandboxStop|nativeWorkspace/i.test(key)
      && entry !== null && entry !== undefined && entry !== "" && entry !== false)
    || (entry !== null && typeof entry === "object" && hasCleanupAuthority(entry)));
}

/** No signals: ESRCH proves absence; permission/inspection failures retain ownership. */
function processMayExist(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

/** Explicit board repair of bookkeeping only. Never stops a process, runs cleanup,
 * touches files, deletes history, wakes work, or releases another run's lease. */
export async function reconcileStoppedLocalLeases(db: Db, runId: string, input: {
  actorId: string;
  localInstanceEvidence: string;
  expected: { processPid: number; processGroupId: number; leaseIds: string[]; workspace?: PersistentLocalLeaseSnapshot };
  hasRuntimeOwner: (runId: string) => boolean;
  processMayExist?: (pid: number) => boolean;
}) {
  const deny = () => conflict("The stopped execution cannot safely release its local leases. Inspect its process and workspace recovery state.");
  if (typeof input.localInstanceEvidence !== "string" || input.localInstanceEvidence.trim().length < 20
    || input.localInstanceEvidence.length > 500 || !input.expected || !Array.isArray(input.expected.leaseIds)
    || !input.expected.leaseIds.length) throw deny();
  const [hint] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, runId));
  if (!hint) throw deny();
  const issueReferences = [hint.issueId, hint.nativeIssueId, object(hint.contextSnapshot).issueId]
    .filter((id): id is string => typeof id === "string");
  const issueId = issueReferences[0];
  if (!issueId || new Set(issueReferences).size !== 1) throw deny();
  return db.transaction(async tx => {
    // Same issue -> run -> lease ordering as terminal workspace settlement.
    const [issue] = await tx.select().from(issues).where(and(eq(issues.id, issueId), eq(issues.companyId, hint.companyId))).for("update");
    const [run] = await tx.select().from(heartbeatRuns).where(and(eq(heartbeatRuns.id, runId), eq(heartbeatRuns.companyId, hint.companyId))).for("update");
    const cancellation = readRunCancellation(run?.resultJson);
    if (!issue || !run || run.status !== "cancelled" || run.runtimeMode !== "legacy" || !run.runtimeModeResolvedAt
      || !run.startedAt || !run.finishedAt || !run.controllerBootId || !run.controllerLeaseExpiresAt
      || run.controllerLeaseExpiresAt.getTime() > Date.now()
      || run.processPid !== input.expected.processPid || run.processGroupId !== input.expected.processGroupId
      || [run.issueId, run.nativeIssueId, object(run.contextSnapshot).issueId].some(id => typeof id === "string" && id !== issueId)
      || cancellation?.expected !== true || cancellation.source !== "operator" || cancellation.initiator.type !== "user"
      || input.hasRuntimeOwner(runId) || hasCleanupAuthority(run.resultJson)
      || !Number.isInteger(run.processPid) || (run.processPid ?? 0) <= 0
      || !Number.isInteger(run.processGroupId) || (run.processGroupId ?? 0) <= 0) throw deny();
    const [coordinator] = await tx.select({ id: nativeRunFinalizations.runId }).from(nativeRunFinalizations).where(eq(nativeRunFinalizations.runId, runId));
    const [successor] = await tx.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
      eq(heartbeatRuns.companyId, run.companyId), ne(heartbeatRuns.id, runId),
      or(eq(heartbeatRuns.issueId, issueId), eq(heartbeatRuns.nativeIssueId, issueId),
        sql`${heartbeatRuns.contextSnapshot}->>'issueId' = ${issueId}`),
      inArray(heartbeatRuns.status, ["running", "queued", "scheduled_retry"]),
    )).limit(1);
    if (coordinator || successor) throw deny();
    const probe = input.processMayExist ?? processMayExist;
    let pidAlive = probe(run.processPid!);
    if (pidAlive && run.processStartedAt && !input.processMayExist) {
      const observed = await readProcessStartedAt(run.processPid!).catch(() => null);
      if (observed && new Date(observed).getTime() !== run.processStartedAt.getTime()) pidAlive = false;
    }
    if (pidAlive || probe(-run.processGroupId!)) throw deny();
    const leases = await tx.select().from(environmentLeases).where(and(
      eq(environmentLeases.companyId, run.companyId), eq(environmentLeases.heartbeatRunId, runId),
      eq(environmentLeases.status, "active"),
    )).for("update");
    const expectedIds = [...new Set(input.expected.leaseIds)].sort();
    const activeIds = leases.map(lease => lease.id).sort();
    // An exact replay may observe the same repaired rows; no other historical
    // row, new lease or changed target can borrow this operator attestation.
    if (!leases.length) {
      const previous = await tx.select().from(environmentLeases).where(and(
        eq(environmentLeases.companyId, run.companyId), eq(environmentLeases.heartbeatRunId, runId),
        inArray(environmentLeases.id, expectedIds),
      ));
      if (previous.length !== expectedIds.length || previous.some(lease => {
        const proof = object(lease.metadata?.localOrphanReconciliation);
        const workspace = object(proof.persistentWorkspace);
        return lease.status !== "released" || proof.runId !== runId
          || (lease.executionWorkspaceId ? !input.expected.workspace || ["id", "updatedAt", "generation", "workspaceHash"].some(
            key => workspace[key] !== (input.expected.workspace as unknown as Record<string, unknown>)[key]) : Boolean(input.expected.workspace));
      })) throw deny();
    } else if (JSON.stringify(activeIds) !== JSON.stringify(expectedIds)) throw deny();
    if (leases.some(lease => lease.issueId !== issueId || lease.provider !== "local" || lease.leasePolicy !== "ephemeral"
      || lease.providerLeaseId || lease.releasedAt || lease.cleanupStatus || lease.failureReason
      || hasCleanupAuthority(lease.metadata))) throw deny();
    const workspaceProofs = new Map<string, Awaited<ReturnType<typeof guardPersistentLocalLease>>>();
    for (const lease of leases) {
      if (lease.executionWorkspaceId) workspaceProofs.set(lease.id,
        await guardPersistentLocalLease(tx, lease, input.expected.workspace, runId, issueId));
      else if (input.expected.workspace) throw deny();
    }
    if (input.hasRuntimeOwner(runId)) throw deny();
    const now = new Date();
    const released: string[] = [];
    for (const lease of leases) {
      const [updated] = await tx.update(environmentLeases).set({ status: "released", releasedAt: now,
        lastUsedAt: now, updatedAt: now, cleanupStatus: "success",
        metadata: { ...lease.metadata, localOrphanReconciliation: { schema: "paperclip.local-orphan-lease.v1",
          actorId: input.actorId, runId, ...(workspaceProofs.has(lease.id) ? { persistentWorkspace: workspaceProofs.get(lease.id) } : {}), controllerBootId: run.controllerBootId,
          recordedProcessPid: run.processPid, recordedProcessGroupId: run.processGroupId,
          hostScope: "board_verified_same_local_instance", localInstanceEvidence: input.localInstanceEvidence.trim(), reconciledAt: now.toISOString(), proof: "recorded_process_and_group_absent" } },
      }).where(and(eq(environmentLeases.id, lease.id), eq(environmentLeases.heartbeatRunId, runId), eq(environmentLeases.status, "active"))).returning({ id: environmentLeases.id });
      if (!updated) throw deny();
      released.push(updated.id);
    }
    return { runId, releasedLeaseIds: released };
  });
}
