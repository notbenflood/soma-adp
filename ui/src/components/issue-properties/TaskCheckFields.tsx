import type { TaskAcceptanceReview, TaskCheckReport, TaskCheckRequirement, TaskCheckReview } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type TaskCheckDraft = {
  outcome: TaskCheckReport["outcome"] | "";
  method: NonNullable<TaskCheckReport["method"]> | "";
  evidenceRevisionId: string;
  executedCount: string;
  observation: string;
};

export type TaskCheckDrafts = Record<number, TaskCheckDraft>;
export type CheckEvidenceOption = { revisionId: string; label: string };

const emptyDraft: TaskCheckDraft = { outcome: "", method: "", evidenceRevisionId: "", executedCount: "", observation: "" };
const checkStateLabel: Record<TaskCheckReview["state"], string> = {
  passed: "Passed",
  missing: "Missing check report",
  failed: "Failed",
  not_run: "Not run",
  zero_executed: "Zero checks executed",
  wrong_revision: "Evidence is for a different artifact revision",
  invalid_evidence: "Evidence is invalid",
};

function recordedCheck(check: TaskCheckRequirement): TaskCheckReview | undefined {
  return "state" in check ? check as TaskCheckReview : undefined;
}

function fixedMethod(check: TaskCheckRequirement) {
  if (check.kind) return check.kind === "inspection" ? "inspection" : "execution";
  const existing = recordedCheck(check);
  if (existing?.state === "zero_executed" || existing?.report?.method === "execution" ||
      existing?.report?.executedCount !== undefined ||
      (existing?.report?.outcome === "not_run" && !existing.report.method)) return "execution";
}

function needsPositiveCount(check: TaskCheckRequirement) {
  const existing = recordedCheck(check);
  return check.kind === "test" || existing?.state === "zero_executed" || existing?.report?.executedCount !== undefined;
}

export function collectTaskCheckReports(
  checks: TaskCheckRequirement[],
  drafts: TaskCheckDrafts,
  artifactRevisionId: string,
  evidence: CheckEvidenceOption[],
  verifying: boolean,
): TaskCheckReport[] | null {
  const reports: TaskCheckReport[] = [];
  for (const check of checks) {
    const draft = drafts[check.checkIndex] ?? emptyDraft;
    const outcome = verifying ? "passed" : draft.outcome;
    if (!artifactRevisionId || !outcome) return null;
    const method = fixedMethod(check) ?? draft.method;
    if (outcome !== "not_run" && !method) return null;
    const inspected = outcome !== "not_run" && method === "inspection";
    const executed = outcome !== "not_run" && method === "execution";
    const observation = draft.observation.trim();
    const count = executed && draft.executedCount !== "" ? Number(draft.executedCount) : undefined;
    const selectedEvidence = outcome !== "not_run" ? draft.evidenceRevisionId : "";
    if (selectedEvidence && !evidence.some(option => option.revisionId === selectedEvidence)) return null;
    if (count !== undefined && (!Number.isSafeInteger(count) || count < 0)) return null;
    if (inspected && !observation) return null;
    if (outcome === "passed" && executed &&
        (!selectedEvidence || count === 0 || (needsPositiveCount(check) && count === undefined))) return null;
    const evidenceRevisionId = selectedEvidence || (inspected ? artifactRevisionId : undefined);
    reports.push({
      checkIndex: check.checkIndex,
      artifactRevisionId,
      outcome,
      ...(check.kind === null && method ? { method } : {}),
      ...(evidenceRevisionId ? { evidenceRevisionId } : {}),
      ...(count !== undefined ? { executedCount: count } : {}),
      ...(observation ? { observation } : {}),
    });
  }
  return reports;
}

export function TaskCheckFields({
  checks, drafts, onDraftChange, artifactRevisionId, evidence, submissionActivityId,
}: {
  checks: TaskCheckRequirement[];
  drafts: TaskCheckDrafts;
  onDraftChange: (index: number, draft: TaskCheckDraft) => void;
  artifactRevisionId: string;
  evidence: CheckEvidenceOption[];
  submissionActivityId?: string;
}) {
  const verifying = Boolean(submissionActivityId);
  const executionCheck = checks.find(check => (fixedMethod(check) ?? drafts[check.checkIndex]?.method) === "execution");
  const example = executionCheck ? {
    artifactRevisionId: artifactRevisionId || "artifact-revision-id",
    ...(submissionActivityId ? { submissionActivityId } : {}),
    checks: [{
      checkIndex: executionCheck.checkIndex, outcome: "passed",
      ...(needsPositiveCount(executionCheck) ? { executedCount: 1 } : {}),
    }],
  } : null;
  return (
    <section className="space-y-3" aria-label={verifying ? "Verify required checks" : "Report required checks"}>
      <h3 className="text-sm font-medium">{verifying ? "Verify required checks" : "Report required checks"}</h3>
      {example && <details className="space-y-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer">Execution evidence format</summary>
        <p>Start a Markdown document on this task with this header. Include an entry for each check the output supports, then paste the captured output below it.</p>
        <pre className="whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono">{`<!-- paperclip-check-evidence ${JSON.stringify(example)} -->`}</pre>
      </details>}
      {checks.map(check => {
        const draft = drafts[check.checkIndex] ?? emptyDraft;
        const prefix = `Check ${check.checkIndex}`;
        const priorState = recordedCheck(check)?.state;
        const outcome = verifying ? "passed" : draft.outcome;
        const inferred = fixedMethod(check);
        const method = inferred ?? draft.method;
        const showingEvidence = Boolean(method) && (outcome === "passed" || outcome === "failed");
        const execution = method === "execution";
        const positiveCount = outcome === "passed" && needsPositiveCount(check);
        const change = (patch: Partial<TaskCheckDraft>) => onDraftChange(check.checkIndex, { ...draft, ...patch });
        return <fieldset key={check.checkIndex} className="space-y-2 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium">{check.checkIndex}. {check.description}</legend>
          {verifying && priorState && <p className="text-sm text-muted-foreground">
            {checkStateLabel[priorState]}
          </p>}
          {!verifying && <label className="block space-y-1 text-sm">
            <span>Outcome</span>
            <NativeSelect aria-label={`${prefix} outcome`} value={draft.outcome} required
              onChange={event => change({ outcome: event.target.value as TaskCheckDraft["outcome"] })}>
              <option value="">Choose outcome</option>
              <option value="passed">Passed</option>
              <option value="failed">Failed</option>
              <option value="not_run">Not run</option>
            </NativeSelect>
          </label>}
          {check.kind === null && !inferred && <label className="block space-y-1 text-sm">
            <span>Evidence method</span>
            <NativeSelect aria-label={`${prefix} evidence method`} value={draft.method}
              required={Boolean(outcome) && outcome !== "not_run"}
              onChange={event => change({ method: event.target.value as TaskCheckDraft["method"], evidenceRevisionId: "", executedCount: "", observation: "" })}>
              <option value="">Choose method</option>
              <option value="execution">Execution</option>
              <option value="inspection">Inspection</option>
            </NativeSelect>
          </label>}
          {showingEvidence && <>
            <label className="block space-y-1 text-sm">
              <span>{verifying && execution ? "New evidence revision" : "Evidence revision"}</span>
              <NativeSelect aria-label={`${prefix} evidence revision`} value={draft.evidenceRevisionId}
                required={outcome === "passed" && execution} onChange={event => change({ evidenceRevisionId: event.target.value })}>
                <option value="">{execution ? "Select saved evidence" : "Cite artifact revision"}</option>
                {evidence.map(item => <option key={item.revisionId} value={item.revisionId}>{item.label}</option>)}
              </NativeSelect>
            </label>
            {execution && <label className="block space-y-1 text-sm">
              <span>{positiveCount ? "Executed count" : "Executed count (optional)"}</span>
              <Input aria-label={`${prefix} executed count`} type="number" min={outcome === "passed" ? 1 : 0} step={1}
                required={positiveCount} value={draft.executedCount} onChange={event => change({ executedCount: event.target.value })} />
            </label>}
          </>}
          {outcome && method === "inspection" && <label className="block space-y-1 text-sm">
            <span>What you observed{outcome === "not_run" ? " (optional)" : ""}</span>
            <Textarea aria-label={`${prefix} observation`} maxLength={4000} required={showingEvidence}
              value={draft.observation} onChange={event => change({ observation: event.target.value })} />
          </label>}
        </fieldset>;
      })}
    </section>
  );
}

export function TaskCheckSummary({ acceptance, evidence, onOpenEvidence }: {
  acceptance: TaskAcceptanceReview;
  evidence: readonly { revisionId: string }[];
  onOpenEvidence: (revisionId: string) => void;
}) {
  return <section className="space-y-2" aria-label="Acceptance checks">
    <h3 className="text-sm font-medium">Acceptance checks</h3>
    {acceptance.reason && <p role="status" className="text-sm text-muted-foreground">{acceptance.reason}</p>}
    <ol className="space-y-2 text-sm">
      {acceptance.checks.map(check => {
        const evidenceId = check.report?.evidenceRevisionId;
        return <li key={check.checkIndex} className="space-y-1">
          <p>{check.checkIndex}. {check.description}</p>
          <p className="text-muted-foreground">
            {checkStateLabel[check.state]}
            {check.source && (check.source === "manager" ? " · Manager evidence" : " · Worker evidence")}
            {check.report?.executedCount !== undefined && ` · ${check.report.executedCount} executed`}
          </p>
          {check.report?.observation && <p className="whitespace-pre-wrap break-words">{check.report.observation}</p>}
          {evidenceId && evidence.some(item => item.revisionId === evidenceId) && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0"
              onClick={() => onOpenEvidence(evidenceId)}>View check {check.checkIndex} evidence</Button>
          )}
        </li>;
      })}
    </ol>
  </section>;
}
