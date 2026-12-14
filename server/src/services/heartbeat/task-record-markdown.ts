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
    ...(assignment.requiredChecks.length ? [
      "### Acceptance checks",
      fence(assignment.requiredChecks.map(check => `${check.checkIndex}. ${check.description}${check.kind ? ` [${check.kind}]` : ""}`).join("\n")),
    ] : []),
  ];
}

function renderEvidence(evidence: AcceptedTaskResult["result"]["evidence"], issueId: string) {
  return evidence.map(item =>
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
  if (assignment?.requiredChecks.length) {
    lines.push(
      "",
      "### Submitting acceptance evidence",
      'Submit through PATCH /api/issues/{taskId} with status "ready_for_review" and the existing submission binding. Include artifactRevisionId for the pinned artifact (or a document recording its exact immutable source), distinct from the first evidenceRevisionIds entry (the handoff).',
      'In submission.checks, use each issued checkIndex, artifactRevisionId, and outcome ("passed", "failed", or "not_run"). For an untyped criterion, declare the method used ("execution" or "inspection").',
      'An inspection records an observation about the exact artifact. For execution, link the pinned evidenceRevisionId from this run with its actual output. Begin the evidence Markdown with this binding, then include the output:',
      '<!-- paperclip-check-evidence {"artifactRevisionId":"ARTIFACT_REVISION_UUID","checks":[{"checkIndex":1,"outcome":"passed","executedCount":1}]} -->',
      "For tests report the actual number executed in both the check and its evidence header. Use the observed count and outcome. For a command without a test count, omit executedCount in both places.",
    );
  }
  if (plan && !assignment) {
    lines.push("When issuing child acceptanceCriteria, use {description, kind} for new criteria that require a test count (test), other command output (execution), or direct inspection (inspection).");
  }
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
      if (checkpoint.kind === "review" && result.assignment?.requiredChecks.length) {
        lines.push(
          `Check coverage and allowed actions: ${taskPath(checkpoint.issueId)}/manager-review`,
          'If you independently verify a check, use POST manager-review with action "accept" and verification reports bound to this submission and its artifact. Record a concrete observation for inspection. For an execution recheck, pin your own output with the same evidence header and include submissionActivityId in that header.',
        );
      }
      if (result.artifactRevisionId) lines.push(`Submitted artifact revision ${result.artifactRevisionId}`);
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
          ...renderEvidence(result.evidence, checkpoint.issueId),
        );
        if (result.checks.length) {
          lines.push("Worker-reported checks", fence(result.checks.map(check =>
            `${check.checkIndex}. ${check.outcome} · artifact ${check.artifactRevisionId}` +
              (check.executedCount === undefined ? "" : ` · ${check.executedCount} executed`) +
              (check.evidenceRevisionId ? ` · evidence ${check.evidenceRevisionId}` : ""),
          ).join("\n")));
        }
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
      const { result, verdictId, verification, verificationEvidence } = accepted;
      lines.push(`- Accepted result ${result.activityId}, verdict ${verdictId} · ${taskPath(issueId)}/activity`);
      if (result.handoff) {
        const baseline = taskMarkdownSections(result.handoff.body, ["Submitted revision", "Checks and evidence"]);
        for (const section of baseline) lines.push(fence(section));
      }
      lines.push(...renderEvidence(result.evidence, issueId));
      if (verification.length) {
        lines.push("Manager verification", fence(verification.map(check =>
          `${check.checkIndex}. ${check.outcome} · artifact ${check.artifactRevisionId}` +
            (check.observation ? ` · ${check.observation}` : ""),
        ).join("\n")), ...renderEvidence(verificationEvidence, issueId));
      }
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
