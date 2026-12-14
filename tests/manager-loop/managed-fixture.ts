import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { TaskAcceptanceCriterion, TaskCheckReport } from "@soma-adp/shared";
import type { Actor, Fixture, Task, Turn } from "./fixture.js";

export const APPROVED_OUTCOME = "Export exactly one stable CSV row.";
export const APPROVED_REQUIREMENT = "The row must include the synthetic fixture ID.";
export const DRAFT_OUTCOME = "Replace the CSV with an unapproved JSON export.";
export const ACCEPTANCE_CHECK = "Run the CSV fixture with exactly one test.";

export function ok(response: { status: number; body: any }) {
  expect(response.status, JSON.stringify(response.body)).toBeGreaterThanOrEqual(200);
  expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
  return response.body;
}

export async function writeDocument(fixture: Fixture, input: {
  issueId: string; key: string; body: string; actor?: Actor; baseRevisionId?: string;
}): Promise<{ id: string; latestRevisionId: string }> {
  const response = await fixture.request("PUT", `/issues/${input.issueId}/documents/${input.key}`, {
    actor: input.actor,
    body: { title: input.key, format: "markdown", body: input.body, baseRevisionId: input.baseRevisionId },
  });
  const document = ok(response);
  expect(document).toMatchObject({ id: expect.any(String), latestRevisionId: expect.any(String) });
  return document;
}

export async function approvePlan(fixture: Fixture, root: Task) {
  const approved = await writeDocument(fixture, {
    issueId: root.id, key: "plan", body: `## Outcome\n${APPROVED_OUTCOME}\n\n## Requirements\n${APPROVED_REQUIREMENT}`,
  });
  const confirmation = ok(await fixture.request("POST", `/issues/${root.id}/interactions`, {
    body: {
      kind: "request_confirmation", idempotencyKey: randomUUID(), continuationPolicy: "none",
      payload: {
        version: 1, prompt: "Approve the fixture plan revision?",
        target: { type: "issue_document", issueId: root.id, documentId: approved.id, key: "plan", revisionId: approved.latestRevisionId },
      },
    },
  }));
  const accepted = ok(await fixture.request("POST", `/issues/${root.id}/interactions/${confirmation.id}/accept`, { body: {} }));
  expect(accepted.status).toBe("accepted");
  return { issueId: root.id, revisionId: approved.latestRevisionId };
}

export async function issueAssignment(fixture: Fixture, root: Task, planRevisionId: string, engineerIds: string[], actor?: Actor, acceptanceCriteria: TaskAcceptanceCriterion[] = [ACCEPTANCE_CHECK]) {
  const data = ok(await fixture.request("POST", `/issues/${root.id}/accepted-plan-decompositions`, {
    actor, body: {
      acceptedPlanRevisionId: planRevisionId,
      children: engineerIds.map((assigneeAgentId, index) => ({
        title: `Verify fixture export ${index + 1}`, description: "Use the scoped synthetic fixture.",
        assigneeAgentId, acceptanceCriteria, status: actor ? "up_next" : "inbox",
      })),
    },
  }));
  expect(data.childIssueIds).toHaveLength(engineerIds.length);
  const children = await Promise.all((data.childIssueIds as string[]).map(id => fixture.issue(id)));
  return { assignmentRevisionId: data.decomposition.id as string, children };
}

export async function managedTree(fixture: Fixture, withSibling = false, acceptanceCriteria?: TaskAcceptanceCriterion[]) {
  const companyId = await fixture.company();
  const ceo = await fixture.agent(companyId, "Fixture CEO", "ceo");
  const manager = await fixture.agent(companyId, "Engineering", "manager", ceo.id, "CTO");
  const optimizer = await fixture.agent(companyId, "Fixture Optimizer", "manager", ceo.id, "Autonomous Optimization Architect");
  const engineer = await fixture.agent(companyId, "Agentic Systems Engineer", "worker", manager.id);
  const optimizationEngineer = await fixture.agent(companyId, "Agentic Systems Engineer", "worker", optimizer.id);
  const root = await fixture.task(companyId, manager.id, "Engineering export plan");
  const siblingAgent = withSibling ? await fixture.agent(companyId, "Sibling specialist", "worker", manager.id) : null;
  const plan = await approvePlan(fixture, root);
  const assignment = await issueAssignment(fixture, root, plan.revisionId, [engineer.id, ...(siblingAgent ? [siblingAgent.id] : [])], undefined, acceptanceCriteria);
  await fixture.drain();
  const [child, sibling] = assignment.children;
  return { companyId, ceo, manager, optimizer, engineer, optimizationEngineer, root, siblingAgent, child: child!, sibling, plan, ...assignment };
}

export async function startAssignment(fixture: Fixture, child: Task) {
  const current = await fixture.issue(child.id);
  expect(current.status).toBe("inbox");
  ok(await fixture.request("PATCH", `/issues/${child.id}`, {
    body: { status: "up_next", expectedStatusVersion: current.statusVersion },
  }));
  await fixture.drain();
}

export async function writeEvidence(fixture: Fixture, childId: string, actor: Actor, result: "first" | "corrected", base?: { log: string; artifact: string; handoff: string }) {
  const first = result === "first";
  const csv = first ? "name\nfixture" : "name,fixture-id\nfixture,14";
  const passed = csv.split("\n")[0]!.split(",").includes("fixture-id");
  const artifact = await writeDocument(fixture, {
    actor, issueId: childId, key: "csv-artifact", baseRevisionId: base?.artifact, body: csv,
  });
  const revision = artifact.latestRevisionId;
  const outcome = passed ? "passed" : "failed";
  const log = await writeDocument(fixture, {
    actor, issueId: childId, key: "check-output", baseRevisionId: base?.log,
    body: `<!-- paperclip-check-evidence ${JSON.stringify({ artifactRevisionId: revision, checks: [{ checkIndex: 1, outcome, executedCount: 1 }] })} -->\n` +
      `Artifact revision ${revision}. One check executed. ${passed ? "Passed." : "Failed. Expected fixture-id column."}`,
  });
  const handoff = await writeDocument(fixture, {
    actor, issueId: childId, key: "result-handoff", baseRevisionId: base?.handoff,
    body: `## What changed\n${first ? "Initial CSV export." : "Added the fixture ID column."}\n\n` +
      `## Submitted revision\n[CSV artifact](/api/issues/${childId}/documents/csv-artifact/revisions/${revision})\n\n## Checks and evidence\n` +
      `- ${ACCEPTANCE_CHECK} ${passed ? "Passed" : "Failed"}. [Check output](/api/issues/${childId}/documents/check-output/revisions/${log.latestRevisionId})\n\n` +
      `## Open items\n${first ? "Add the fixture ID column." : "None."}`,
  });
  const checks: TaskCheckReport[] = [{
    checkIndex: 1, artifactRevisionId: revision, method: "execution", outcome, evidenceRevisionId: log.latestRevisionId, executedCount: 1,
  }];
  return { log: log.latestRevisionId, handoff: handoff.latestRevisionId, artifact: revision, evidenceRevisionIds: [handoff.latestRevisionId, revision, log.latestRevisionId], checks };
}

export async function submit(fixture: Fixture, childId: string, actor: Actor, assignmentRevisionId: string, evidence: {
  evidenceRevisionIds: string[];
  artifact?: string;
  checks?: TaskCheckReport[];
}) {
  return fixture.request("PATCH", `/issues/${childId}`, {
    actor, body: {
      status: "ready_for_review",
      submission: {
        expectedStatusVersion: (await fixture.issue(childId)).statusVersion, assignmentRevisionId,
        evidenceRevisionIds: evidence.evidenceRevisionIds, artifactRevisionId: evidence.artifact, checks: evidence.checks,
      },
    },
  });
}

export function checkpointTurn(fixture: Fixture, agentId: string, kind: "review" | "blocked" | "correction", issueId: string, activityId: string): Turn {
  const matching = fixture.turns.filter(turn => {
    const record = turn.context.taskRecord as { kind?: string; issueId?: string; activityId?: string } | undefined;
    return turn.agent.id === agentId && record?.kind === kind && record.issueId === issueId && record.activityId === activityId;
  });
  expect(matching, `${kind} adapter dispatch for ${activityId}`).toHaveLength(1);
  return matching[0]!;
}

export async function assertNativeDelivery(fixture: Fixture, turn: Turn) {
  const wakes = await fixture.wakes(turn.agent.companyId, turn.agent.id);
  const forTurn = wakes.filter(wake => wake.runId === turn.runId);
  const intents = forTurn.filter(wake => wake.requestedByActorId === "native-status-committer");
  const deliveries = forTurn.filter(wake => wake.requestedByActorId?.startsWith("native-status-wake-dispatch:"));
  expect(intents).toMatchObject([{ payload: { taskRecord: turn.context.taskRecord } }]);
  expect(deliveries).toMatchObject([{
    requestedByActorId: `native-status-wake-dispatch:${intents[0]!.id}`,
    payload: { taskRecord: turn.context.taskRecord },
  }]);
}
