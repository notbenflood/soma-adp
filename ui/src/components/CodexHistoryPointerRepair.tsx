import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { agentsApi, type CodexHistoryPointerPreview } from "../api/agents";
import { activityApi } from "../api/activity";
import { queryKeys } from "../lib/queryKeys";
import { Button } from "./ui/button";
import { cn } from "../lib/utils";

function isInputTooLarge(errorCode: string | null | undefined) {
  return errorCode === "codex_input_too_large" || errorCode === "command_payload_too_large";
}

export function CodexHistoryPointerRepair({ issueId, agentId, onRepaired, className, canRepair, hasActiveRun = false }: {
  issueId: string; agentId: string; onRepaired: () => void; className?: string; canRepair: boolean; hasActiveRun?: boolean;
}) {
  const { data: runs } = useQuery({ queryKey: queryKeys.issues.runs(issueId), queryFn: () => activityApi.runsForIssue(issueId) });
  // Activity-linked runs can belong to a different task. A genuine repair
  // candidate is explicitly tied to this task by the issue-runs projection.
  const taskRuns = runs?.filter(run => run.taskBound ?? run.contextIssueId === issueId) ?? [];
  if (hasActiveRun || taskRuns.some(run => run.status === "running" || run.status === "queued" || run.status === "scheduled_retry")) return null;
  const latestOutcome = taskRuns.find(run =>
    run.agentId === agentId &&
    (run.status === "succeeded" || run.status === "failed" || run.status === "timed_out" || run.status === "interrupted" ||
      (run.status === "cancelled" && run.startedAt !== null)),
  );
  if (isInputTooLarge(latestOutcome?.errorCode)) {
    return (
      <section aria-label="Prompt too large" className={cn("task-context-notice space-y-2", className)}>
        <p>This run’s input exceeded the size limit. Shorten the task description or message before trying again.</p>
      </section>
    );
  }
  if (!canRepair || !latestOutcome?.codexHistoryRepairCandidate || latestOutcome.errorCode !== "codex_history_unavailable") return null;
  return <HistoryPointerRepairControls key={latestOutcome.runId} issueId={issueId} agentId={agentId} onRepaired={onRepaired} className={className} />;
}

function HistoryPointerRepairControls({ issueId, agentId, onRepaired, className }: {
  issueId: string; agentId: string; onRepaired: () => void; className?: string;
}) {
  const [preview, setPreview] = useState<CodexHistoryPointerPreview | null>(null);
  const [repaired, setRepaired] = useState(false);
  const inspect = useMutation({ mutationFn: () => agentsApi.previewCodexHistoryPointer(agentId, issueId),
    onMutate: () => { setPreview(null); setRepaired(false); }, onSuccess: setPreview });
  const repair = useMutation({ mutationFn: () => agentsApi.repairCodexHistoryPointer(agentId, issueId, preview!.token),
    onSuccess: () => { setRepaired(true); setPreview(null); onRepaired(); }, onError: () => setPreview(null) });
  return <section aria-label="Saved conversation recovery" className={cn("task-context-notice space-y-2", className)}>
    <p>{repaired ? "Saved conversation repaired. Send a new message when ready to continue." : "Check whether a verified saved conversation can repair this task's history pointer."}</p>
    {!repaired && <Button variant="outline" size="sm" onClick={() => inspect.mutate()} disabled={inspect.isPending || repair.isPending}>
      {inspect.isPending ? "Checking saved conversation…" : "Preview saved conversation repair"}
    </Button>}
    {preview && <div role="status" className="space-y-2">
      <p>Use saved conversation {preview.sessionId.slice(0, 12)} from completed run {preview.sourceRunId.slice(0, 8)}. Repair updates the pointer; continuation requires a new message.</p>
      <Button variant="outline" size="sm" onClick={() => repair.mutate()} disabled={repair.isPending}>{repair.isPending ? "Repairing…" : "Repair saved conversation pointer"}</Button>
    </div>}
    {(inspect.error || repair.error) && <p role="alert">{(inspect.error || repair.error) instanceof Error ? (inspect.error || repair.error)!.message : "Saved conversation repair is unavailable. Refresh and inspect the task."}</p>}
  </section>;
}
