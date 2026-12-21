import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { adapterAuthSessions, heartbeatRuns, issueRecoveryActions, nativeRunFinalizations, type Db } from "@soma-adp/db";
import type { createDeliveryWorkCoordinator } from "./delivery-work-coordinator.js";
import { DELIVERY_QUEUES, type DeliveryQueue } from "./delivery-work-notifications.js";
import { EXECUTION_RECONCILIATION_INTERVAL_MS } from "./execution-control-deadline.js";
import { obsoleteExecutionConversationHold, unresolvedExecutionDispositions } from "./execution-recovery-resolution.js";
import { deliverPendingChildHandbacks, reconcileParkedChildHandbacks, type ChildRunHandbackWake } from "./recovery/child-run-handback.js";
import { nativeReplacementPending } from "./native-runtime/native-safe-replacement.js";

export function childHandbackDuty(
  db: Db,
  wakeup: ChildRunHandbackWake,
  dispatchNativeStatusWakeups: Parameters<typeof deliverPendingChildHandbacks>[2],
  reviewedHandbackPredecessorRunId?: string,
) {
  let reconciledParkedHandbacks = false;
  return {
    queue: DELIVERY_QUEUES.childHandbacks,
    run: async () => {
      if (!reconciledParkedHandbacks) {
        if (reviewedHandbackPredecessorRunId === undefined) {
          await reconcileParkedChildHandbacks(db, wakeup);
        } else {
          await reconcileParkedChildHandbacks(db, wakeup, reviewedHandbackPredecessorRunId);
        }
        reconciledParkedHandbacks = true;
      }
      return deliverPendingChildHandbacks(db, wakeup, dispatchNativeStatusWakeups);
    },
    next: executionControlSchedule(db).childHandbacks,
  };
}

export function registerExecutionControlWork(
  coordinator: ReturnType<typeof createDeliveryWorkCoordinator>,
  duties: ReadonlyArray<{
    queue: DeliveryQueue;
    run: () => Promise<unknown>;
    next: () => Promise<number | null>;
  }>,
  canRun: () => boolean = () => true,
) {
  const workers = duties.map(duty => {
    let requested = 1;
    let reconciled = 0;
    let next: number | null = null;
    let earliestRunAt = 0;
    return coordinator.register(duty.queue, {
      retryMs: EXECUTION_RECONCILIATION_INTERVAL_MS,
      pausePassiveMaintenance: true,
      onSettled: () => { requested += 1; },
      run: async () => {
        if (!canRun()) { requested += 1; next = null; return; }
        const now = Date.now();
        if (now < earliestRunAt) {
          if (reconciled !== requested || (next !== null && next <= now)) next = earliestRunAt;
          return;
        }
        const generation = ++requested;
        earliestRunAt = now + EXECUTION_RECONCILIATION_INTERVAL_MS;
        await duty.run();
        const deadline = await duty.next();
        next = deadline === null ? null : Math.max(deadline, earliestRunAt);
        reconciled = generation;
      },
      hasPending: async () => reconciled !== requested,
      nextRunAt: () => next,
    });
  });
  return { ready: Promise.all(workers.map(worker => worker.ready)) };
}

export function executionControlSchedule(db: Db) {
  const retry = () => Date.now() + EXECUTION_RECONCILIATION_INTERVAL_MS;
  const deadline = (dates: Array<Date | null | undefined>) => {
    const at = dates.flatMap(date => date ? [date.getTime()] : []);
    if (!at.length) return null;
    const earliest = Math.min(...at);
    return earliest > Date.now() ? earliest : retry();
  };
  return {
    async childHandbacks() {
      const rows = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
        sql`${heartbeatRuns.resultJson}->'childRunHandback'->>'state' = 'pending'`,
        sql`${heartbeatRuns.status} in ('succeeded', 'failed', 'timed_out', 'interrupted', 'cancelled')`,
      )).limit(1);
      return rows.length ? retry() : null;
    },
    async finalization() {
      const [native, legacy] = await Promise.all([
        db.select({ at: nativeRunFinalizations.controlDeadlineAt }).from(nativeRunFinalizations)
          .where(isNotNull(nativeRunFinalizations.controlDeadlineAt)).orderBy(asc(nativeRunFinalizations.controlDeadlineAt)).limit(1),
        db.select({ at: heartbeatRuns.executionControlDeadlineAt }).from(heartbeatRuns)
          .where(isNotNull(heartbeatRuns.executionControlDeadlineAt)).orderBy(asc(heartbeatRuns.executionControlDeadlineAt)).limit(1),
      ]);
      return deadline([native[0]?.at, legacy[0]?.at]);
    },
    async replacement() {
      const rows = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
        .innerJoin(nativeRunFinalizations, eq(nativeRunFinalizations.runId, heartbeatRuns.id))
        .where(nativeReplacementPending()).limit(1);
      return rows.length ? retry() : null;
    },
    async continuation() {
      const rows = await db.select({ id: issueRecoveryActions.id }).from(issueRecoveryActions).where(and(
        eq(issueRecoveryActions.status, "resolved"),
        sql`${issueRecoveryActions.evidence}->>'continuationDelivery' = 'pending'`,
      )).limit(1);
      return rows.length ? retry() : null;
    },
    async status() {
      const rows = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
        .where(isNotNull(heartbeatRuns.executionStatusDeliveryId)).limit(1);
      return rows.length ? retry() : null;
    },
    async disposition() {
      const [conversation, execution] = await Promise.all([
        db.select({ id: issueRecoveryActions.id }).from(issueRecoveryActions).where(obsoleteExecutionConversationHold()).limit(1),
        unresolvedExecutionDispositions(db, 1),
      ]);
      return conversation.length || execution.length ? retry() : null;
    },
    async localLogin() {
      const rows = await db.select({ at: adapterAuthSessions.expiresAt }).from(adapterAuthSessions).where(and(
        eq(adapterAuthSessions.connectionMethod, "local_subscription"), isNotNull(adapterAuthSessions.expiresAt),
      )).orderBy(asc(adapterAuthSessions.expiresAt)).limit(1);
      return deadline([rows[0]?.at]);
    },
  };
}
