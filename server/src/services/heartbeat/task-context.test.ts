import { randomUUID } from "node:crypto";
import {
  activityLog,
  agents,
  applyPendingMigrations,
  companies,
  createDb,
  heartbeatRuns,
  issuePlanDecompositions,
  issueRelations,
  issues,
  issueThreadInteractions,
} from "@soma-adp/db";
import { selectPaperclipPromptSections } from "@soma-adp/adapter-utils/server-utils";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { documentService } from "../documents.js";
import { getTaskDependencyContext } from "../task-dependency-context.js";
import { issueService } from "../issues.js";
import { readTaskPlanRevision } from "../task-plan-context.js";
import { readTaskEvidenceRevisions, resolveIssuedTaskAssignment } from "../task-record-context.js";
import { createHeartbeatRunPreparation } from "./run-preparation.js";
import { prepareHeartbeatTaskContext } from "./task-context.js";

const disposableDatabaseUrl = process.env.MANAGER_LOOP_CONTEXT_TEST_DATABASE_URL;
const support = disposableDatabaseUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
const fixtureCompanyName = "Task context fixture";

async function startContextDatabase() {
  if (!disposableDatabaseUrl) return startEmbeddedPostgresTestDatabase("manager-task-context-");
  const url = new URL(disposableDatabaseUrl);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port ||
    !/^\/manager_loop_context(?:_[a-z0-9]+)*_test$/.test(url.pathname) || url.search) {
    throw new Error("The task context suite requires a disposable manager_loop_context_*_test database on loopback.");
  }
  const probe = createDb(disposableDatabaseUrl);
  try {
    const [schema] = await probe.$client`select to_regclass('public.companies') is not null as migrated`;
    if (schema?.migrated) {
      const [unrelated] = await probe.$client`select id from public.companies where name <> ${fixtureCompanyName} limit 1`;
      if (unrelated) throw new Error("The task context database contains another fixture or non-test company.");
    }
  } finally {
    await probe.$client.end({ timeout: 0 });
  }
  await applyPendingMigrations(disposableDatabaseUrl);
  return { connectionString: disposableDatabaseUrl, cleanup: async () => {} };
}

(support.supported ? describe : describe.skip)("native records in the heartbeat assignment", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  const companyId = randomUUID();
  const managerId = randomUUID();
  const workerId = randomUUID();
  const parentId = randomUUID();
  const childId = randomUUID();
  const approvedText = "## Outcome\n\nShip exactly one improvement.\n## Requirements\n\n- Do **not** delete verified evidence.\n  Preserve the trail.\n";
  const updatedText = "## Outcome\n\nRetain the original outcome.\n## Requirements\n\n- Also run the release check.";

  beforeAll(async () => {
    database = await startContextDatabase();
    db = createDb(database.connectionString);
    await db.insert(companies).values({
      id: companyId, issuePrefix: `CTX${companyId.slice(0, 6).toUpperCase()}`, name: fixtureCompanyName,
    });
    await db.insert(agents).values([
      { id: managerId, companyId, name: "Manager", role: "manager", adapterType: "codex_local" },
      { id: workerId, companyId, name: "Worker", role: "worker", adapterType: "codex_local", reportsTo: managerId },
    ]);
    await db.insert(issues).values([
      { id: parentId, companyId, assigneeAgentId: managerId, title: "Parent", status: "in_progress" },
      {
        id: childId, companyId, parentId, assigneeAgentId: workerId, title: "Child", status: "in_progress",
        description: "Mutable description.\n## Acceptance Criteria\n\n- Repeated current check",
      },
    ]);
  }, 90_000);

  afterAll(async () => {
    await db?.$client.end({ timeout: 0 });
    await database?.cleanup();
  });

  async function writeDocument(issueId: string, key: string, body: string, baseRevisionId?: string) {
    const { document } = await documentService(db).upsertIssueDocument({
      issueId, key, body, format: "markdown", title: key, baseRevisionId, createdByAgentId: workerId,
    });
    return { documentId: document.id, revisionId: document.latestRevisionId!, revisionNumber: document.latestRevisionNumber };
  }

  async function approve(issueId: string, revision: Awaited<ReturnType<typeof writeDocument>>) {
    const [interaction] = await db.insert(issueThreadInteractions).values({
      companyId, issueId, kind: "request_confirmation", status: "accepted", resolvedAt: new Date(),
      payload: { version: 1, prompt: "Approve the fixture revision.", target: { type: "issue_document", key: "plan", issueId, ...revision } },
    }).returning({ id: issueThreadInteractions.id });
    return interaction.id;
  }

  async function prepare(issueId: string, agentId: string, wake: Record<string, unknown> = {}, lastRunId?: string) {
    const preparation = createHeartbeatRunPreparation(db);
    const issue = await preparation.getIssueExecutionContext(companyId, issueId);
    if (!issue) throw new Error("Missing test issue");
    const context = { issueId, wakeReason: "issue_commented", ...wake };
    await prepareHeartbeatTaskContext(db, {
      run: { id: randomUUID() },
      agent: { id: agentId, companyId, adapterType: "codex_local", role: agentId === managerId ? "manager" : "worker" },
      task: { issueRef: issue, issueContext: issue, wakeCommentContext: null, context, taskSession: lastRunId ? { lastRunId } : null },
      services: { issuesSvc: issueService(db), getPinnedSkillTestContext: preparation.getPinnedSkillTestContext },
      policy: { trustPreset: { kind: "standard" }, experimentalInstanceSettings: {} },
    });
    return context;
  }

  function assignmentPrompts(context: Record<string, unknown>) {
    return [false, true].map(resumedSession =>
      selectPaperclipPromptSections(context, { resumedSession }).taskContextNote);
  }

  it("delivers the issued batch checks and exact approved plan through fresh and resumed prompt selection", async () => {
    const approved = await writeDocument(parentId, "plan", approvedText + "## Appendix\nOmit this appendix.");
    const approvalId = await approve(parentId, approved);
    const [batch] = await db.insert(issuePlanDecompositions).values({
      companyId, sourceIssueId: parentId, acceptedPlanRevisionId: approved.revisionId, acceptedInteractionId: approvalId,
      status: "completed", requestFingerprint: "fixture", childIssueIds: [childId],
      requestedChildCount: 1, requestedChildren: [{
        title: "Child outcome", description: "Binding scope.\n## Acceptance Criteria\n\n- Duplicate check",
        acceptanceCriteria: ["Run the original check"],
      }],
    }).returning({ id: issuePlanDecompositions.id });
    const draft = await writeDocument(parentId, "plan", updatedText, approved.revisionId);
    const context = await prepare(childId, workerId);
    expect(JSON.stringify(context)).not.toContain("Mutable description");
    const exactPlanLink = `/api/issues/${parentId}/documents/plan/revisions/${approved.revisionId}`;
    for (const prompt of assignmentPrompts(context)) {
      expect(prompt).toContain("Do **not** delete verified evidence.\n  Preserve the trail.");
      expect(prompt).toContain(exactPlanLink);
      expect(prompt).toContain(batch.id);
      expect(prompt.match(/Run the original check/g)).toHaveLength(1);
      expect(prompt).not.toMatch(/Duplicate check|Mutable description|Omit this appendix|Also run the release check/);
    }
    expect((await readTaskPlanRevision({ db, companyId, issueId: parentId, revisionId: approved.revisionId }))?.body)
      .toContain(approvedText);
    expect(await readTaskPlanRevision({ db, companyId, issueId: childId, revisionId: approved.revisionId })).toBeNull();
    expect(await resolveIssuedTaskAssignment({ db, companyId, issueId: parentId, revisionId: batch.id })).toBeNull();

    await approve(parentId, draft);
    for (const prompt of assignmentPrompts(await prepare(childId, workerId))) {
      expect(prompt).toContain("Also run the release check.");
      expect(prompt).toContain("Do **not** delete verified evidence.");
      expect(prompt).toContain("Approved plan governing the issued assignment");
    }
  });

  it("renders the exact result and correction after document and description edits", async () => {
    const plan = await writeDocument(childId, "plan", "## Outcome\n\nExecute the recorded correction.");
    await approve(childId, plan);
    const [issued] = await db.insert(activityLog).values({
      companyId, action: "issue.assignment_issued", actorType: "agent", actorId: managerId,
      entityType: "issue", entityId: childId, details: {
        plan: { issueId: childId, revisionId: plan.revisionId },
        outcome: "Worker outcome", scopeAndConstraints: "Keep the original task",
        startingPoint: "revision A", acceptanceChecks: ["Run original check"],
      },
    }).returning({ id: activityLog.id });
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({ id: runId, companyId, issueId: childId, agentId: workerId, status: "succeeded" });
    const handoff = await writeDocument(childId, "result", "## What changed\n\nApplied the fix.\n## Submitted revision\n\nverified-revision-B\n## Checks and evidence\n\nOriginal check passed.");
    const evidence = await writeDocument(childId, "check", "Original check recorded.");
    await writeDocument(childId, "result", "Replacement draft cannot replace the submission.", handoff.revisionId);
    const [submittedTask] = await db.update(issues).set({ status: "ready_for_review" }).where(eq(issues.id, childId))
      .returning({ statusVersion: issues.statusVersion });
    const [receipt] = await db.insert(activityLog).values({
      companyId, action: "issue.result_ready", actorType: "agent", actorId: workerId, agentId: workerId, runId,
      entityType: "issue", entityId: childId, details: {
        statusVersion: submittedTask.statusVersion, assignmentRevisionId: issued.id, plan: { issueId: childId, revisionId: plan.revisionId },
        evidenceRevisionIds: [handoff.revisionId, evidence.revisionId],
      },
    }).returning({ id: activityLog.id });
    const review = { kind: "review", issueId: childId, activityId: receipt.id };
    for (const prompt of assignmentPrompts(await prepare(parentId, managerId, { taskRecord: review }))) {
      expect(prompt).toContain("verified-revision-B");
      expect(prompt).toContain(`/api/issues/${childId}/documents/check/revisions/${evidence.revisionId}`);
      expect(prompt).not.toContain("Replacement draft");
    }
    expect(await readTaskEvidenceRevisions({ db, companyId, issueId: parentId, revisionIds: [evidence.revisionId] })).toEqual([]);

    const [returnedTask] = await db.update(issues).set({ status: "in_progress" }).where(eq(issues.id, childId))
      .returning({ statusVersion: issues.statusVersion });
    const [correction] = await db.insert(activityLog).values({
      companyId, action: "issue.result_correction_requested", actorType: "agent", actorId: managerId,
      entityType: "issue", entityId: childId, details: {
        statusVersion: returnedTask.statusVersion, submissionActivityId: receipt.id, correction: "Restore the saved note.",
        checkToRerun: "Check that the note survives reload.",
      },
    }).returning({ id: activityLog.id });
    const taskRecord = { kind: "correction", issueId: childId, activityId: correction.id };
    for (const context of [await prepare(childId, workerId, { taskRecord }), await prepare(childId, workerId)]) {
      for (const prompt of assignmentPrompts(context)) {
        expect(prompt).toContain("verified-revision-B");
        expect(prompt).toContain("Restore the saved note.");
        expect(prompt).toContain("Check that the note survives reload.");
        expect(prompt).not.toContain("Replacement draft");
      }
    }
    for (const prompt of assignmentPrompts(await prepare(parentId, managerId, { taskRecord: review }))) {
      expect(prompt).not.toContain("verified-revision-B");
    }
  });

  it("offers an introduction to a new root task and a delegated task for the same Direct Codex agent", async () => {
    const service = issueService(db);
    const root = await service.create(companyId, {
      assigneeAgentId: workerId, description: "Operator task", createdByUserId: "local-board",
    });
    const { issue: child } = await service.createChild(parentId, {
      assigneeAgentId: workerId, title: "Manager task", createdByAgentId: managerId, actorAgentId: managerId,
    });
    for (const task of [root, child]) {
      const wake = { wakeReason: "issue_assigned" };
      expect(await prepare(task.id, workerId, wake)).toMatchObject({ paperclipOfferTaskIntroduction: true });
      expect(await prepare(task.id, workerId, wake, randomUUID())).toMatchObject({ paperclipOfferTaskIntroduction: false });
    }
    await db.update(issues).set({ taskIntroduction: { emoji: "🪁" } }).where(eq(issues.id, child.id));
    expect(await prepare(child.id, workerId)).toMatchObject({ paperclipOfferTaskIntroduction: false });
  });

  it("keeps legacy description context and excludes an unapproved plan draft", async () => {
    const [task] = await db.insert(issues).values({
      companyId, parentId, assigneeAgentId: workerId, title: "Legacy task", description: "Legacy assigned brief.",
    }).returning({ id: issues.id });
    await writeDocument(task.id, "plan", "This draft was never approved.");
    const [fresh, resumed] = assignmentPrompts(await prepare(task.id, workerId));
    expect(fresh).toContain("Legacy assigned brief.");
    expect(resumed).toContain("Legacy assigned brief.");
    expect(fresh).not.toContain("This draft was never approved.");
    expect(resumed).not.toContain("This draft was never approved.");
  });

  it("uses native readiness to identify immediately unlocked work and other blockers", async () => {
    const [blocker, first, second, extra] = await db.insert(issues).values([
      { companyId, assigneeAgentId: workerId, title: "Prerequisite", status: "in_progress", parentId },
      { companyId, assigneeAgentId: workerId, title: "First dependent", status: "blocked", parentId },
      { companyId, assigneeAgentId: workerId, title: "Second dependent", status: "blocked", parentId },
      { companyId, assigneeAgentId: workerId, title: "Extra prerequisite", status: "up_next" },
    ]).returning({ id: issues.id });
    await db.insert(issueRelations).values([
      { companyId, issueId: blocker.id, relatedIssueId: first.id, type: "blocks" },
      { companyId, issueId: blocker.id, relatedIssueId: second.id, type: "blocks" },
      { companyId, issueId: extra.id, relatedIssueId: second.id, type: "blocks" },
    ]);
    const input = { db, companyId, issueId: parentId, impactIssueId: blocker.id };
    expect((await getTaskDependencyContext(input)).wouldUnlock.map(task => task.id)).toEqual([first.id]);
    await db.update(issues).set({ status: "complete" }).where(eq(issues.id, blocker.id));
    const context = await getTaskDependencyContext(input);
    expect(context.canStart.map(task => task.id)).toContain(first.id);
    expect(context.held.find(task => task.id === second.id)?.waitingOn).toEqual([extra.id]);
    await db.insert(issueThreadInteractions).values({
      companyId, issueId: first.id, kind: "request_confirmation", status: "pending",
      payload: { version: 1, prompt: "Approve running the dependent." },
    });
    const held = await getTaskDependencyContext(input);
    expect(held.canStart.map(task => task.id)).not.toContain(first.id);
    expect(held.held.find(task => task.id === first.id)?.pendingDecision).toBe(true);
  });
});
