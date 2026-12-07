import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { selectPaperclipPromptSections as selectSections } from "./server-utils.js";
import { createPromptContextFixture } from "./test-fixtures/prompt-context.js";

describe("task and event section ownership", () => {
  it("materializes only the assignment needed by the current Codex attempt", () => {
    const fixture = createPromptContextFixture();
    const context = {
      ...fixture,
      paperclipTaskAssignmentParts: ["Task metadata", fixture.executionContinuation.objective, "Plan metadata"],
      paperclipTaskMarkdownAssignment: "Previously saved assignment",
    };
    expect(selectSections(context).taskContextNote).toBe(
      `${fixture.paperclipTaskCommunicationGuidance}\n\nTask metadata\n${fixture.executionContinuation.objective}\nPlan metadata`,
    );
    expect(selectSections(context, { resumedSession: true }).taskContextNote).toBe("Task metadata\nPlan metadata");
    expect(selectSections({
      ...context, paperclipWake: { ...fixture.paperclipWake, reason: "issue_assigned" },
    }, { resumedSession: true }).taskContextNote).toContain(fixture.executionContinuation.objective);
    expect(selectSections(context).wakePrompt).toContain('"id":"comment-first"');
  });

  it("omits empty first-assignment history when the same brief revision is already present", () => {
    const context = createPromptContextFixture();
    const continuation = {
      ...context.executionContinuation,
      trigger: { reason: "issue_assigned", interactionId: null, sourceRunId: null },
      messages: [],
      originCommentIds: [],
      completedActions: [],
      resumeDelta: undefined,
      coverage: { kind: "full_task_history" as const, throughCommentId: null, summaryThroughCommentId: null },
    };
    const wake = {
      ...context.paperclipWake,
      reason: "issue_assigned",
      comments: [],
      commentWindow: { requestedCount: 0, includedCount: 0, missingCount: 0 },
      executionContinuation: continuation,
    };
    const assignment = { ...context, paperclipWake: wake };
    const fresh = selectSections(assignment);
    expect(fresh.taskContextNote).toContain(continuation.objective);
    expect(fresh.wakePrompt).not.toContain("Current request and continuation context");
    expect(selectSections(assignment, { resumedSession: true }).wakePrompt).toContain("Current request and continuation context");
    for (const changes of [
      { objectiveSource: { ...continuation.objectiveSource, revision: "edited" } },
      { messages: context.executionContinuation.messages },
      { completedActions: context.executionContinuation.completedActions },
      { unresolvedInteractionIds: ["pending-approval"] },
      { interruptedRunId: "previous-run" },
      { originCommentIds: undefined },
    ]) {
      const updated = { ...wake, executionContinuation: { ...continuation, ...changes } };
      expect(selectSections({ ...assignment, paperclipWake: updated }).wakePrompt).toContain("Current request and continuation context");
    }
  });

  it("preserves resumed wake data without reintroducing generic procedures", () => {
    const context = createPromptContextFixture();
    for (const includeExecutionContract of [undefined, false, true]) {
      const sections = selectSections(context, { resumedSession: true, includeExecutionContract });
      expect(sections.taskContextNote).toBe(context.paperclipTaskMarkdownAssignmentCompact);
      expect(sections.wakePrompt).toContain('"id":"comment-second"');
      expect(sections.wakePrompt).not.toContain("Execution contract:");
    }
  });

  it("preserves user repetition and distinct same-body comments under their source owners", () => {
    const context = createPromptContextFixture();
    const { taskContextNote, wakePrompt } = selectSections(context);
    expect(taskContextNote).toContain(context.paperclipTaskMarkdownAssignment);
    expect(taskContextNote).toContain(context.paperclipWake.issue.description);
    expect(taskContextNote).not.toContain("comment-first");
    expect(wakePrompt).not.toContain(context.paperclipWake.issue.description);
    expect(wakePrompt).not.toContain('"objective":');
    expect(wakePrompt).toContain('"objectiveSource":{"kind":"description","id":"issue-1"');
    for (const message of context.executionContinuation.messages) {
      expect(wakePrompt).toContain(`"id":"${message.id}"`);
      expect(wakePrompt).toContain(message.body);
    }
    expect(wakePrompt.indexOf('"id":"comment-first"')).toBeLessThan(wakePrompt.indexOf('"id":"comment-second"'));
    expect(wakePrompt.indexOf('"id":"comment-second"')).toBeLessThan(wakePrompt.indexOf('"id":"comment-scope"'));
    expect(wakePrompt).toContain('"sourceTrust":"human"');
    expect(wakePrompt).toContain("Untrusted continuation evidence");
    expect(wakePrompt).toContain("receipt-1");
    expect(wakePrompt).toContain("Do not repeat completed actions");
  });

  it("keeps a large assignment brief once when the wake carries a truncated copy", () => {
    const fixture = createPromptContextFixture();
    const description = "Long task brief. ".repeat(35_000).trim();
    const source = { kind: "description" as const, id: "issue-1", revision: createHash("sha256").update(description).digest("hex") };
    const context = {
      ...fixture,
      paperclipTaskMarkdownAssignment: description,
      paperclipTurnContext: { ...fixture.paperclipTurnContext, assignment: { owner: "task_markdown", description: source } },
      paperclipWake: {
        ...fixture.paperclipWake,
        issue: { ...fixture.paperclipWake.issue, description: description.slice(0, 12_000), descriptionTruncated: true },
        executionContinuation: { ...fixture.executionContinuation, objective: description, objectiveSource: source },
      },
    };
    const fresh = selectSections(context);
    expect(fresh.taskContextNote).toContain(description);
    expect(fresh.wakePrompt).not.toContain('"objective":');
    expect(fresh.taskContextNote.length + fresh.wakePrompt.length).toBeLessThan(1_048_576);
    expect(selectSections(context, { resumedSession: true }).wakePrompt).toContain(description);
    expect(selectSections({
      ...context,
      paperclipTurnContext: { ...context.paperclipTurnContext, assignment: { owner: "task_markdown", description: { ...source, revision: "other" } } },
    }).wakePrompt).toContain(description);
  });

  it("reselects full bootstrap and history when the attempt becomes fresh", () => {
    const context = createPromptContextFixture();
    const resumed = selectSections(context, { resumedSession: true });
    expect(resumed.taskContextNote).toBe(context.paperclipTaskMarkdownAssignmentCompact);
    expect(resumed.wakePrompt).not.toContain('"id":"comment-first"');
    const fresh = selectSections(context, { resumedSession: false });
    expect(fresh.taskContextNote).toContain(context.paperclipTaskCommunicationGuidance);
    expect(fresh.taskContextNote).toContain(context.paperclipTaskMarkdownAssignment);
    expect(fresh.wakePrompt).toContain('"id":"comment-first"');
    expect(context.executionContinuation.messages).toHaveLength(3);
  });

  it("retains old input fields and the wake description when no assignment was provided", () => {
    const context = createPromptContextFixture();
    expect(selectSections({ paperclipTaskMarkdown: "Legacy assignment" }).taskContextNote).toBe("Legacy assignment");
    const sections = selectSections({ paperclipWake: context.paperclipWake });
    expect(sections.taskContextNote).toBe("");
    expect(sections.wakePrompt).toContain(context.paperclipWake.issue.description);
  });
});
