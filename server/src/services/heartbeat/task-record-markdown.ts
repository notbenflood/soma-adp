import type { issueReferenceService } from "../issue-references.js";
import type { getTaskDependencyContext } from "../task-dependency-context.js";
import { taskMarkdownSections, type ApprovedTaskPlan } from "../task-plan-context.js";
import type { AcceptedTaskResult, IssuedTaskAssignment, TaskCheckpoint } from "../task-record-context.js";

export type TaskRecordMarkdownInput = {
  assignment: IssuedTaskAssignment | null;
  plan: ApprovedTaskPlan | null;
  issuedPlan: ApprovedTaskPlan | null;
  checkpoint: TaskCheckpoint | null;
  previousResults: { issueId: string; accepted: AcceptedTaskResult }[];
  dependencies: Awaited<ReturnType<typeof getTaskDependencyContext>> | null;
  references: Awaited<ReturnType<ReturnType<typeof issueReferenceService>["listTaskEvidenceReferences"]>>;
};

function taskPath(issueId: string) {
  return `/api/issues/${issueId}`;
}

function revisionPath(issueId: string, key: string, revisionId: string) {
  return `${taskPath(issueId)}/documents/${encodeURIComponent(key)}/revisions/${revisionId}`;
}

function renderPlan(plan: ApprovedTaskPlan, resolvedLabel: string, fence: (value: string) => string) {
  return [
    "",
    `## ${resolvedLabel}`,
    `${JSON.stringify(plan.title ?? "Plan")}, revision ${plan.revisionNumber} (${plan.revisionId}) · ${revisionPath(plan.issueId, "plan", plan.revisionId)}`,
    ...(plan.approvalId ? [`Approval ${plan.approvalId} · ${taskPath(plan.issueId)}/interactions`] : []),
    ...((plan.sections.length ? plan.sections : [plan.body]).map(fence)),
  ];
}

function renderAssignment(assignment: IssuedTaskAssignment, fence: (value: string) => string, correction = false) {
  return [
    "",
    `## Issued assignment ${assignment.revisionId}`,
    ...(assignment.outcome ? ["### Outcome", fence(assignment.outcome)] : []),
    ...(assignment.scopeAndConstraints ? ["### Scope and constraints", fence(assignment.scopeAndConstraints)] : []),
    ...(assignment.startingPoint ? [correction ? "### Original starting point" : "### Starting point", fence(assignment.startingPoint)] : []),
    ...(assignment.acceptanceChecks.length ? ["### Acceptance checks", fence(assignment.acceptanceChecks.map(check => `- ${check}`).join("\n"))] : []),
  ];
}

function renderEvidence(result: AcceptedTaskResult["result"], issueId: string) {
  return result.evidence.map(item =>
    `- ${JSON.stringify(item.title ?? item.key)}, revision ${item.number} (${item.id}) · ${revisionPath(issueId, item.key, item.id)}`,
  );
}

export function renderTaskRecordMarkdown(input: TaskRecordMarkdownInput, fence: (value: string) => string) {
  const lines: string[] = [];
  const { assignment, plan, issuedPlan, checkpoint, dependencies } = input;
  if (plan) lines.push(...renderPlan(plan, "Current approved plan", fence));
  if (issuedPlan && issuedPlan.revisionId !== plan?.revisionId) {
    lines.push(...renderPlan(issuedPlan, "Approved plan governing the issued assignment", fence));
  }
  if (assignment?.plan && !issuedPlan) {
    lines.push(`Issued plan revision ${assignment.plan.revisionId} is unavailable from its approved source.`);
  }
  if (assignment) lines.push(...renderAssignment(assignment, fence, checkpoint?.kind === "correction"));
  if (checkpoint) {
    const source = `${JSON.stringify(checkpoint.label)} · ${taskPath(checkpoint.issueId)}`;
    if (checkpoint.kind === "blocked") {
      lines.push("", "## Blocked child", source, `Checkpoint ${checkpoint.activityId}`);
      if (checkpoint.action) lines.push("Action needed", fence(checkpoint.action));
      if (checkpoint.summary) lines.push("Reported blocker", fence(checkpoint.summary));
    } else {
      const { result } = checkpoint;
      lines.push("", checkpoint.kind === "review" ? "## Child ready for review" : "## Return for correction", source);
      lines.push(`Submission ${result.activityId} · ${taskPath(checkpoint.issueId)}/activity`);
      if (checkpoint.kind === "correction") {
        lines.push(`Correction ${checkpoint.activityId}`);
        if (checkpoint.correction) lines.push("Requested correction", fence(checkpoint.correction));
        if (checkpoint.checkToRerun) lines.push("Check to rerun", fence(checkpoint.checkToRerun));
      }
      if (result.assignment && result.assignment.revisionId !== assignment?.revisionId) {
        lines.push(...renderAssignment(result.assignment, fence));
      }
      if (result.assignmentRevisionId && !result.assignment) {
        lines.push(`Issued assignment ${result.assignmentRevisionId} is unavailable.`);
      }
      if (result.plan && result.plan.revisionId !== plan?.revisionId && result.plan.revisionId !== issuedPlan?.revisionId) {
        lines.push(...renderPlan(result.plan, "Approved plan governing the submission", fence));
      }
      if (result.planReference && !result.plan) {
        lines.push(`Submitted plan revision ${result.planReference.revisionId} is unavailable from its approved source.`);
      }
      if (result.handoff) {
        lines.push(
          checkpoint.kind === "correction" ? "Prior submission and starting revision" : "Exact submitted handoff",
          fence(result.handoff.body),
          ...renderEvidence(result, checkpoint.issueId),
        );
      } else {
        lines.push("The submission receipt has no linked handoff revision available in this task.");
      }
    }
  }
  if (dependencies && (dependencies.canStart.length || dependencies.held.length || dependencies.wouldUnlock.length)) {
    lines.push("", "## Can start");
    for (const task of dependencies.canStart) lines.push(`- ${JSON.stringify(task.label)} · ${taskPath(task.id)}`);
    if (!dependencies.canStart.length) lines.push("No eligible child tasks in the listed work.");
    for (const task of dependencies.held) {
      const conditions = [
        ...task.waitingOn.map(id => `${taskPath(id)}${task.waitingForWorkspace.includes(id) ? " (workspace finalization)" : ""}`),
        ...(task.pendingDecision ? ["pending question or approval"] : []),
      ];
      lines.push(`- ${JSON.stringify(task.label)} is waiting on ${conditions.join(", ") || "its recorded blocker"} · ${taskPath(task.id)}`);
    }
    if (dependencies.wouldUnlock.length) {
      lines.push("### Would unlock when the remaining prerequisite is available");
      for (const task of dependencies.wouldUnlock) lines.push(`- ${JSON.stringify(task.label)} · ${taskPath(task.id)}`);
    }
    if (dependencies.truncated) lines.push("Additional tasks are available from the task tree.");
  }
  if (input.references.length || input.previousResults.length || dependencies?.waitingOn.length || dependencies?.pendingDecision) {
    lines.push("", "## Related work");
    if (dependencies?.pendingDecision) lines.push("- A task question or approval is pending. Read the task's interactions and approvals.");
    for (const id of dependencies?.waitingOn ?? []) {
      lines.push(`- Waiting on ${taskPath(id)}${dependencies?.waitingForWorkspace.includes(id) ? " workspace finalization" : ""}`);
    }
    for (const { issueId, accepted } of input.previousResults) {
      const { result, verdictId } = accepted;
      lines.push(`- Accepted result ${result.activityId}, verdict ${verdictId} · ${taskPath(issueId)}/activity`);
      if (result.handoff) {
        const baseline = taskMarkdownSections(result.handoff.body, ["Submitted revision", "Checks and evidence"]);
        for (const section of baseline) lines.push(fence(section));
      }
      lines.push(...renderEvidence(result, issueId));
    }
    for (const reference of input.references) {
      const source = taskPath(reference.sourceIssueId);
      const link = reference.commentId ? `${source}/comments/${reference.commentId}`
        : reference.documentKey ? `${source}/documents/${encodeURIComponent(reference.documentKey)}`
        : source;
      const label = reference.identifier ?? reference.title;
      const detail = reference.annotationThreadId ? `annotation ${reference.annotationThreadId}` : reference.sourceKind;
      lines.push(`- ${JSON.stringify(label)} · ${taskPath(reference.issueId)} · ${detail} source ${link}`);
    }
  }
  return lines;
}
