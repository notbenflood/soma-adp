import { useId, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Issue } from "@paperclipai/shared";
import { activityApi } from "@/api/activity";
import { issuesApi, type TaskReviewCapability, type TaskReviewCommand, type TaskReviewSnapshot } from "@/api/issues";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useIssueDocuments } from "@/hooks/useIssueDocuments";
import { queryKeys } from "@/lib/queryKeys";
import { Link } from "@/lib/router";
import { collectTaskCheckReports, TaskCheckFields, TaskCheckSummary, type TaskCheckDrafts } from "./TaskCheckFields";
import { TaskRevisionContent } from "./TaskRevisionContent";

const actionLabels: Record<TaskReviewCapability, string> = {
  start: "Start review",
  accept: "Accept result",
  verify_accept: "Verify and accept",
  return_for_correction: "Return for correction",
  cancel: "Cancel task",
  fail: "Mark failed",
  investigate: "Flag for investigation",
  submit: "Submit for review",
};

const actionDescriptions: Record<TaskReviewCapability, string> = {
  start: "Record that review has started for the displayed submission.",
  accept: "Complete this task using the exact result shown for review.",
  verify_accept: "Verify the outstanding checks for this artifact revision before completing the task.",
  return_for_correction: "Return the result to its Worker with a correction and the check to rerun.",
  cancel: "Close this task as Cancelled and preserve its evidence.",
  fail: "Close this task as Failed and preserve its evidence.",
  investigate: "Send evidence to the investigation Manager for review.",
  submit: "Choose the saved handoff and evidence revisions for this assignment.",
};

function ReviewField({ name, label }: { name: string; label: string }) {
  const id = useId();
  return <div className="space-y-1.5">
    <label htmlFor={id} className="text-sm font-medium">{label}</label>
    <Textarea id={id} name={name} required maxLength={4000} />
  </div>;
}

function TaskReviewDialog({ issue, action, snapshot, current, close, onSaved, requests }: {
  issue: Pick<Issue, "id" | "identifier" | "companyId" | "parentId">;
  action: TaskReviewCapability;
  snapshot: TaskReviewSnapshot;
  current: boolean;
  close: () => void;
  onSaved: (notice: { text: string; investigationIssueId?: string }) => void;
  requests: Map<string, string>;
}) {
  const issueId = issue.id;
  const client = useQueryClient();
  const submitting = action === "submit";
  const verifying = action === "verify_accept";
  const selectionRequired = submitting || (action === "investigate" && !snapshot.submission?.evidenceRevisionIds.length);
  const documents = useIssueDocuments(selectionRequired || verifying ? issueId : null);
  const [selection, setSelection] = useState<string[]>([]);
  const [handoff, setHandoff] = useState("");
  const [artifact, setArtifact] = useState("");
  const [drafts, setDrafts] = useState<TaskCheckDrafts>({});
  const inFlight = useRef(false);
  const evidence = (documents.data ?? []).flatMap(doc => doc.latestRevisionId
    ? [{ key: doc.key, revisionId: doc.latestRevisionId, label: `${doc.title ?? doc.key} · Revision ${doc.latestRevisionNumber}` }]
    : []);
  const checks = submitting ? (snapshot.requiredChecks ?? [])
    : verifying ? (snapshot.acceptance?.checks ?? []).filter(check => check.state !== "passed") : [];
  const artifactRevisionId = verifying
    ? (snapshot.acceptance?.artifactRevisionId ?? snapshot.submission?.artifactRevisionId ?? "")
    : artifact;
  const submittedDocuments = snapshot.submission?.evidence ?? [];
  const handoffRevisionId = snapshot.submission?.evidenceRevisionIds[0];
  const reservedDocumentKeys = new Set(submittedDocuments.filter(doc =>
    doc.revisionId === handoffRevisionId || doc.revisionId === artifactRevisionId).map(doc => doc.key));
  const checkEvidence = evidence.filter(doc => doc.revisionId !== handoff && doc.revisionId !== artifactRevisionId &&
    (!verifying || (!snapshot.submission?.evidenceRevisionIds.includes(doc.revisionId) && !reservedDocumentKeys.has(doc.key))));
  const reports = collectTaskCheckReports(checks, drafts, artifactRevisionId, checkEvidence, verifying);
  const linkedEvidence = new Set([handoff, artifact, ...(reports ?? []).map(report => report.evidenceRevisionId ?? "")].filter(Boolean));
  const submittedEvidence = [...new Set([...linkedEvidence, ...selection])];
  const validWorkerSubmission = Boolean(snapshot.issuedAssignmentRevisionId && evidence.some(doc => doc.revisionId === handoff)) &&
    (!artifact || (artifact !== handoff && evidence.some(doc => doc.revisionId === artifact))) &&
    reports !== null && submittedEvidence.length <= 12;
  const validVerification = Boolean(snapshot.submission && artifactRevisionId && reports?.length);
  function changeArtifact(revisionId: string) {
    setArtifact(revisionId);
    setDrafts({});
  }
  const save = useMutation({
    mutationFn: async (input: FormData | null) => {
      const field = (name: string) => String(input?.get(name) ?? "").trim();
      const expectedStatusVersion = snapshot.statusVersion;
      const submissionActivityId = snapshot.submission?.activityId;
      const boundSubmission = submissionActivityId ? { submissionActivityId } : {};
      const binding = { expectedStatusVersion };
      const withRequestId = <T extends typeof binding>(body: T) => {
        const fingerprint = JSON.stringify({ action, ...body });
        let requestId = requests.get(fingerprint);
        if (!requestId) {
          requestId = crypto.randomUUID();
          requests.set(fingerprint, requestId);
        }
        return { ...body, requestId };
      };
      if (submitting) {
        if (!snapshot.issuedAssignmentRevisionId || !validWorkerSubmission) throw new Error("Select the result handoff and complete the required check reports.");
        await issuesApi.submitTaskResult(issueId, {
          ...binding,
          assignmentRevisionId: snapshot.issuedAssignmentRevisionId,
          evidenceRevisionIds: submittedEvidence,
          ...(artifact ? { artifactRevisionId: artifact } : {}),
          ...(reports?.length ? { checks: reports } : {}),
        });
        return { text: "Result submitted for review." };
      }
      if (action === "investigate") {
        const result = await issuesApi.flagTaskInvestigation(issueId, withRequestId({
          ...binding, ...boundSubmission, expected: field("expected"), observed: field("observed"), reason: field("reason"),
          evidenceRevisionIds: snapshot.submission?.evidenceRevisionIds.length ? snapshot.submission.evidenceRevisionIds : selection,
        }));
        return { text: "Investigation requested.", investigationIssueId: result.investigationIssueId };
      }
      let command: TaskReviewCommand;
      if (action === "cancel" || action === "fail") {
        command = { ...boundSubmission, action, reason: field("reason") };
      } else {
        if (!submissionActivityId) throw new Error("The current result is unavailable. Refresh the task.");
        if (action === "verify_accept") {
          if (!validVerification || !reports) throw new Error("Complete the outstanding verification checks.");
          command = { action: "accept", submissionActivityId, verification: reports };
        } else if (action === "return_for_correction") {
          command = {
            action, submissionActivityId, correction: field("correction"), checkToRerun: field("checkToRerun"),
            session: field("session") === "fresh" ? "fresh" : "resume",
          };
        } else {
          command = { action, submissionActivityId };
        }
      }
      await issuesApi.reviewTaskResult(issueId, withRequestId({ ...binding, ...command }));
      return { text: verifying ? "Result verified and accepted." : action === "return_for_correction" ? "Correction sent." : `${actionLabels[action]} recorded.` };
    },
    onSuccess: (notice) => {
      onSaved(notice);
      close();
    },
    onSettled: async () => {
      try {
        await Promise.all([
          ...Array.from(new Set([issueId, issue.identifier, issue.parentId])).flatMap(ref =>
            ref ? [client.invalidateQueries({ queryKey: queryKeys.issues.detail(ref) })] : []),
          client.invalidateQueries({ queryKey: queryKeys.issues.activity(issueId) }),
          client.invalidateQueries({ queryKey: ["issues", "task-dependency-context"] }),
          client.invalidateQueries({ queryKey: queryKeys.issues.list(issue.companyId) }),
          client.invalidateQueries({ queryKey: ["task-navigation", issue.companyId] }),
        ]);
      } finally {
        inFlight.current = false;
      }
    },
  });
  const ready = current && !save.isPending &&
    (submitting ? validWorkerSubmission : verifying ? validVerification : !selectionRequired || selection.length > 0);
  const error = save.error?.message;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || inFlight.current) return;
    inFlight.current = true;
    save.mutate(new FormData(event.currentTarget));
  }
  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) close(); }}>
    <DialogContent className="max-h-(--sz-85vh) overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{actionLabels[action]}</DialogTitle>
        <DialogDescription>{actionDescriptions[action]}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        {action === "return_for_correction" && <>
          <ReviewField name="correction" label="Correction" />
          <ReviewField name="checkToRerun" label="Check to rerun" />
          <label className="block space-y-1.5 text-sm">
            <span>Worker session</span>
            <NativeSelect name="session" defaultValue="resume">
              <option value="resume">Resume existing session</option>
              <option value="fresh">Start fresh session</option>
            </NativeSelect>
          </label>
        </>}
        {action === "investigate" && <>
          <ReviewField name="expected" label="Expected result" />
          <ReviewField name="observed" label="Observed result" />
        </>}
        {(action === "fail" || action === "cancel" || action === "investigate") && <ReviewField name="reason" label="Reason" />}
        {selectionRequired && <>
          {submitting && <label className="block space-y-1.5 text-sm">
            <span>Result handoff</span>
            <NativeSelect value={handoff} required onChange={event => {
              setHandoff(event.target.value);
              if (event.target.value === artifact) changeArtifact("");
            }}>
              <option value="">Select a saved revision</option>
              {evidence.map(doc => <option key={doc.revisionId} value={doc.revisionId}>{doc.label}</option>)}
            </NativeSelect>
          </label>}
          {submitting && evidence.length > 0 && <label className="block space-y-1.5 text-sm">
            <span>{checks.length ? "Artifact revision" : "Artifact revision (optional)"}</span>
            <NativeSelect aria-label="Artifact revision" value={artifact} required={checks.length > 0}
              onChange={event => changeArtifact(event.target.value)}>
              <option value="">Select a saved artifact revision</option>
              {evidence.filter(doc => doc.revisionId !== handoff).map(doc => (
                <option key={doc.revisionId} value={doc.revisionId}>{doc.label}</option>
              ))}
            </NativeSelect>
          </label>}
          {submitting && checks.length > 0 && artifact && <TaskCheckFields
            checks={checks} drafts={drafts} artifactRevisionId={artifact} evidence={checkEvidence}
            onDraftChange={(index, draft) => setDrafts(prev => ({ ...prev, [index]: draft }))}
          />}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{submitting && artifact ? "Additional evidence revisions" : "Evidence revisions"}</legend>
            {documents.isError ? <p role="alert" className="text-sm text-destructive">Could not load task documents.</p>
              : evidence.length === 0 && <p className="text-sm text-muted-foreground">{documents.isPending ? "Loading documents…" : "Save an evidence document on this task first."}</p>}
            {evidence.filter(doc => !linkedEvidence.has(doc.revisionId)).map(doc => (
              <label key={doc.revisionId} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={selection.includes(doc.revisionId)}
                  disabled={!selection.includes(doc.revisionId) && submittedEvidence.length >= 12}
                  onChange={event => setSelection(prev => event.target.checked ? [...prev, doc.revisionId] : prev.filter(id => id !== doc.revisionId))} />
                {doc.label}
              </label>
            ))}
            {submitting && submittedEvidence.length > 12 &&
              <p role="alert" className="text-sm text-destructive">Choose up to 12 evidence revisions including the handoff and artifact.</p>}
          </fieldset>
        </>}
        {verifying && snapshot.submission && (artifactRevisionId && checks.length > 0
          ? <>
            {documents.isError && <p role="alert" className="text-sm text-destructive">Could not load task documents.</p>}
            <TaskCheckFields checks={checks} drafts={drafts} artifactRevisionId={artifactRevisionId}
              evidence={checkEvidence} submissionActivityId={snapshot.submission.activityId}
              onDraftChange={(index, draft) => setDrafts(prev => ({ ...prev, [index]: draft }))} />
          </>
          : <p role="alert" className="text-sm text-destructive">The artifact or outstanding checks are unavailable. Refresh the task.</p>)}
        {!current && <p role="alert" className="text-sm text-destructive">The task or review changed. Reopen this action to review the current result.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter className="justify-between sm:justify-between">
          <Button type="button" variant="outline" disabled={save.isPending} onClick={close}>Back</Button>
          <Button type="submit" disabled={!ready}>{actionLabels[action]}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function TaskReviewPanel({ issue, review }: {
  issue: Pick<Issue, "id" | "identifier" | "companyId" | "parentId" | "status" | "statusVersion">;
  review: TaskReviewSnapshot;
}) {
  const [dialog, setDialog] = useState<{ action: TaskReviewCapability; snapshot: TaskReviewSnapshot } | null>(null);
  const [notice, setNotice] = useState<{ text: string; investigationIssueId?: string } | null>(null);
  const [selectedEvidence, setSelectedEvidence] = useState<string | null>(null);
  const requests = useRef(new Map<string, string>());
  const activity = useQuery({
    queryKey: queryKeys.issues.activity(issue.id),
    queryFn: () => activityApi.forIssue(issue.id),
    enabled: review.status === "in_progress",
  });
  const correction = activity.data?.find(event => event.action === "issue.result_correction_requested" && event.details?.statusVersion === review.statusVersion)?.details;
  const synchronized = issue.status === review.status && (issue.statusVersion == null || issue.statusVersion === review.statusVersion);
  const submission = synchronized && review.submission?.statusVersion === review.statusVersion ? review.submission : null;
  const evidence = submission?.evidence ?? [];
  const selected = evidence.find(entry => entry.revisionId === selectedEvidence) ?? evidence[0];
  const actions = synchronized ? (review.allowedActions ?? []).filter(action =>
    submission || (action !== "start" && action !== "accept" && action !== "verify_accept" && action !== "return_for_correction")) : [];
  if (!submission && actions.length === 0 && !correction && !dialog && !notice) return null;

  return <section aria-label="Task review" className="space-y-3 rounded-md border border-border p-3">
    <h2 className="text-sm font-medium">{submission ? "Submitted result" : "Task review"}</h2>
    {submission && <>
      {selected ? <>
        {evidence.length > 1 && <label className="block space-y-1.5 text-sm">
          <span>Evidence revision</span>
          <NativeSelect value={selected.revisionId} onChange={event => setSelectedEvidence(event.target.value)}>
            {evidence.map(entry => <option key={entry.revisionId} value={entry.revisionId}>
              {entry.revisionId === submission.evidenceRevisionIds[0] ? "Result handoff"
                : entry.revisionId === submission.artifactRevisionId ? `Artifact · ${entry.key}` : entry.key}
            </option>)}
          </NativeSelect>
        </label>}
        <TaskRevisionContent issueId={issue.id} docKey={selected.key} revisionId={selected.revisionId} />
      </> : <p className="text-sm text-muted-foreground">The submitted handoff is unavailable.</p>}
      {review.acceptance && <TaskCheckSummary acceptance={review.acceptance} evidence={evidence} onOpenEvidence={setSelectedEvidence} />}
    </>}
    {correction && synchronized && <dl className="space-y-2 text-sm">
      <div><dt className="font-medium">Correction</dt><dd className="whitespace-pre-wrap">{String(correction.correction ?? "")}</dd></div>
      <div><dt className="font-medium">Check to rerun</dt><dd className="whitespace-pre-wrap">{String(correction.checkToRerun ?? "")}</dd></div>
      <div><dt className="font-medium">Worker session</dt><dd>{correction.session === "fresh" ? "Start fresh session" : "Resume existing session"}</dd></div>
    </dl>}
    {actions.length > 0 && <div className="flex flex-wrap gap-2">
      {actions.map(action => <Button key={action} type="button" variant="outline" size="sm"
        onClick={() => { setNotice(null); setDialog({ action, snapshot: review }); }}>
        {actionLabels[action]}
      </Button>)}
    </div>}
    {notice && <p role="status" className="text-sm">
      {notice.text} {notice.investigationIssueId && <Link className="underline" to={`/issues/${notice.investigationIssueId}`}>Open investigation</Link>}
    </p>}
    {dialog && <TaskReviewDialog issue={issue} action={dialog.action} snapshot={dialog.snapshot}
      current={synchronized && actions.includes(dialog.action) && review.statusVersion === dialog.snapshot.statusVersion
        && review.submission?.activityId === dialog.snapshot.submission?.activityId
        && review.acceptance?.artifactRevisionId === dialog.snapshot.acceptance?.artifactRevisionId
        && review.issuedAssignmentRevisionId === dialog.snapshot.issuedAssignmentRevisionId}
      close={() => setDialog(null)} onSaved={setNotice} requests={requests.current} />}
  </section>;
}
