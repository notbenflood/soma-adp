import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ExecutionBlocker } from "@paperclipai/shared";
import { executionWorkspacesApi } from "../api/execution-workspaces";
import { heartbeatsApi } from "../api/heartbeats";
import { activityApi } from "../api/activity";
import { queryKeys } from "../lib/queryKeys";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Link } from "../lib/router";
import { cn } from "../lib/utils";

/**
 * Board-only bookkeeping repair for a task held by a stopped local run. It checks the
 * stopped run's lease without restarting the provider; it is never a retry.
 */
export function StoppedLocalRunCheck({ companyId: _companyId, issueId, blocker, onChecked, className }: {
  className?: string;
  companyId: string;
  issueId: string;
  blocker: ExecutionBlocker;
  onChecked: () => void;
}) {
  const queryClient = useQueryClient();
  const [attestation, setAttestation] = useState({ target: "", confirmed: false, evidence: "" });
  const eligible = blocker.cause === "execution_owner_active" && Boolean(blocker.runId);
  const { data: stoppedRun } = useQuery({
    queryKey: ["stopped-local-lease-check", blocker.runId],
    queryFn: () => heartbeatsApi.get(blocker.runId!),
    enabled: eligible,
  });
  const { data: runs, error: runsError } = useQuery({
    queryKey: queryKeys.issues.runs(issueId),
    queryFn: () => activityApi.runsForIssue(issueId),
    enabled: eligible,
  });
  const targetLease = runs?.find(run => run.runId === blocker.runId)?.environmentLease;
  const { data: persistentWorkspace } = useQuery({
    queryKey: ["stopped-local-workspace-check", targetLease?.executionWorkspaceId],
    queryFn: () => executionWorkspacesApi.get(targetLease!.executionWorkspaceId!),
    enabled: eligible && Boolean(targetLease?.executionWorkspaceId),
  });
  const workspaceMetadata = persistentWorkspace?.metadata ?? {};
  const fingerprint = workspaceMetadata.configFingerprint as Record<string, unknown> | undefined;
  const workspaceSnapshot = persistentWorkspace && persistentWorkspace.cwd && persistentWorkspace.projectId && persistentWorkspace.projectWorkspaceId
    && typeof fingerprint?.workspaceHash === "string" ? {
      id: persistentWorkspace.id, updatedAt: new Date(persistentWorkspace.updatedAt).toISOString(),
      generation: typeof workspaceMetadata.lifecycleGeneration === "number" ? workspaceMetadata.lifecycleGeneration : 0,
      cwd: persistentWorkspace.cwd, projectId: persistentWorkspace.projectId,
      projectWorkspaceId: persistentWorkspace.projectWorkspaceId, workspaceHash: fingerprint.workspaceHash,
    } : undefined;
  const attestationTarget = JSON.stringify([blocker.runId, stoppedRun?.processPid, stoppedRun?.processGroupId, targetLease?.id, workspaceSnapshot]);
  const sameLocalInstance = attestation.target === attestationTarget && attestation.confirmed;
  const localEvidence = attestation.target === attestationTarget ? attestation.evidence : "";
  const reconcile = useMutation({
    mutationFn: () => heartbeatsApi.reconcileStoppedLocalLeases(blocker.runId!, {
      confirmSameLocalInstance: true, localInstanceEvidence: localEvidence,
      expected: { processPid: stoppedRun!.processPid!, processGroupId: stoppedRun!.processGroupId!,
        leaseIds: [runs!.find(run => run.runId === blocker.runId)!.environmentLease!.id],
        ...(workspaceSnapshot ? { workspace: workspaceSnapshot } : {}) },
    }),
    onSuccess: () => {
      onChecked();
      void queryClient.invalidateQueries({ queryKey: queryKeys.issues.detail(issueId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.issues.runs(issueId) });
    },
  });
  if (!eligible || blocker.workspaceRepairRequired) return null;
  return (
    <div role="status" aria-label="Stopped local run" className={cn("task-context-notice flex flex-wrap items-center justify-between gap-2", className)}>
      <div className="min-w-0 flex-1 break-words">
        <p>Recovery needed.{blocker.runError ? ` ${blocker.runError}` : ""}</p>
        <p>{blocker.nextAction}</p>
      </div>
      {blocker.agentId && (
        <Button variant="outline" size="sm" asChild>
          <Link to={`/agents/${blocker.agentId}/runs/${blocker.runId}`}>Inspect run</Link>
        </Button>
      )}
      <div className="w-full space-y-2">
        <p>This checks the stopped run without restarting it. Verify its saved logs show it ran on this computer; leave it held if unsure.</p>
        <p>Run: {blocker.runId}. Process: {stoppedRun?.processPid ?? "unknown"}. Group: {stoppedRun?.processGroupId ?? "unknown"}.
          Lease: {runs?.find(run => run.runId === blocker.runId)?.environmentLease?.id ?? "unknown"}.</p>
        {targetLease?.executionWorkspaceId && <p>Persistent workspace: {persistentWorkspace?.cwd ?? "loading"}. Files and workspace records stay in place.</p>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={sameLocalInstance}
          onChange={event => setAttestation({ target: attestationTarget, confirmed: event.target.checked,
            evidence: attestation.target === attestationTarget ? attestation.evidence : "" })} />I verified this run executed on this computer.</label>
        <Input aria-label="Local execution evidence" placeholder="Saved log or migration record confirming this computer" maxLength={500}
          value={localEvidence} onChange={event => setAttestation({ target: attestationTarget,
            confirmed: attestation.target === attestationTarget && attestation.confirmed, evidence: event.target.value })} />
        <Button variant="outline" size="sm" disabled={reconcile.isPending || !sameLocalInstance || localEvidence.trim().length < 20
          || !stoppedRun?.processPid || !stoppedRun.processGroupId || !runs?.find(run => run.runId === blocker.runId)?.environmentLease?.id
          || Boolean(targetLease?.executionWorkspaceId && !workspaceSnapshot)}
          onClick={() => reconcile.mutate()}>{reconcile.isPending ? "Checking…" : "Check stopped run"}</Button>
      </div>
      {reconcile.isError && <p role="alert" className="w-full text-destructive">{reconcile.error.message}</p>}
      {runsError && <p role="alert" className="w-full text-destructive">{runsError.message}</p>}
    </div>
  );
}
