import { randomUUID } from "node:crypto";
import type { TaskCheckReport } from "@soma-adp/shared";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startFixture, type Actor, type Fixture } from "./fixture.js";
import {
  ACCEPTANCE_CHECK, checkpointTurn, managedTree, ok, startAssignment, submit, writeDocument, writeEvidence,
} from "./managed-fixture.js";

let fixture: Fixture;
beforeAll(async () => { fixture = await startFixture(); });
afterAll(async () => { await fixture?.close(); });

const reviewPath = (issueId: string) => `/issues/${issueId}/manager-review`;
const readReview = (issueId: string) => fixture.request("GET", reviewPath(issueId)).then(ok);
const expectedReceipt = (review: Awaited<ReturnType<typeof readReview>>) => ({
  expectedStatusVersion: review.statusVersion,
  submissionActivityId: review.submission.activityId,
});

function accept(issueId: string, review: Awaited<ReturnType<typeof readReview>>, verification?: TaskCheckReport[], actor?: Actor) {
  return fixture.request("POST", reviewPath(issueId), {
    actor, body: { action: "accept", requestId: randomUUID(), ...expectedReceipt(review), verification },
  });
}

function outputBody(artifactRevisionId: string, check: { outcome: string; executedCount?: number }, output: string, submissionActivityId?: string) {
  return `<!-- paperclip-check-evidence ${JSON.stringify({
    artifactRevisionId, submissionActivityId, checks: [{ checkIndex: 1, ...check }],
  })} -->\n${output}`;
}

it.each([
  { name: "original A44 with handoff and artifact only", state: "missing" },
  { name: "old handoff-only submission", state: "missing" },
  { name: "unreported legacy test", state: "missing" },
  { name: "legacy test reported zero", state: "zero_executed" },
  { name: "failed test", state: "failed" },
  { name: "test not run", state: "not_run" },
  { name: "green command with zero tests in the output", state: "zero_executed" },
  { name: "explicit test without an executed count", state: "missing" },
  { name: "wrong artifact revision in otherwise well-formed output", state: "wrong_revision" },
  { name: "handoff reused as machine evidence", state: "invalid_evidence" },
  { name: "prose-only impostor log", state: "invalid_evidence" },
] as const)("holds $name in Ready for Review", async ({ name, state }) => {
  const legacy = name.startsWith("legacy") || name.includes("legacy test") || name.startsWith("old") || name.startsWith("original A44");
  const { child, companyId, engineer, manager, assignmentRevisionId } = await managedTree(fixture, false,
    [legacy ? ACCEPTANCE_CHECK : { description: ACCEPTANCE_CHECK, kind: "test" }]);
  fixture.scripts.set(engineer.id, async turn => {
    expect(turn.taskMarkdown).toContain(ACCEPTANCE_CHECK);
    expect(turn.taskMarkdown).toContain("submission.checks");
    const actor = fixture.actorFor(turn);
    if (name.startsWith("original A44")) {
      const artifact = await writeDocument(fixture, {
        actor, issueId: child.id, key: "csv-artifact", body: "name,fixture-id\nfixture,14",
      });
      const handoff = await writeDocument(fixture, {
        actor, issueId: child.id, key: "result-handoff",
        body: `## Submitted revision\n${artifact.latestRevisionId}\n\n## Checks and evidence\nThe CSV fixture passed.`,
      });
      ok(await submit(fixture, child.id, actor, assignmentRevisionId, {
        evidenceRevisionIds: [handoff.latestRevisionId, artifact.latestRevisionId],
      }));
      return;
    }
    const result = await writeEvidence(fixture, child.id, actor, "corrected");
    if (name === "old handoff-only submission") {
      ok(await submit(fixture, child.id, actor, assignmentRevisionId, { evidenceRevisionIds: [result.handoff] }));
      return;
    }
    const check = { ...result.checks[0]! };
    if (name === "legacy test reported zero") check.executedCount = 0;
    if (name === "failed test") check.outcome = "failed";
    if (name === "test not run") check.outcome = "not_run";
    if (name === "handoff reused as machine evidence") check.evidenceRevisionId = result.handoff;
    if (name === "explicit test without an executed count") delete check.executedCount;
    const body = name === "green command with zero tests in the output"
      ? outputBody(result.artifact, { outcome: "passed", executedCount: 0 }, "exit 0, 0 tests executed")
      : name === "wrong artifact revision in otherwise well-formed output"
        ? outputBody(result.handoff, { outcome: "passed", executedCount: 1 }, "1 test passed against a different revision")
        : name === "explicit test without an executed count"
          ? outputBody(result.artifact, { outcome: "passed" }, "command exited 0 without an executed count")
          : name === "prose-only impostor log" ? "All tests passed on the exact revision." : null;
    if (body) {
      const document = await writeDocument(fixture, { actor, issueId: child.id, key: "claimed-test-output", body });
      check.evidenceRevisionId = document.latestRevisionId;
      result.evidenceRevisionIds.push(document.latestRevisionId);
    }
    ok(await submit(fixture, child.id, actor, assignmentRevisionId, {
      ...result, checks: name === "unreported legacy test" ? [] : [check],
    }));
  });
  await startAssignment(fixture, child);
  const review = await readReview(child.id);
  expect(review).toMatchObject({
    status: "ready_for_review",
    requiredChecks: [{ checkIndex: 1, description: ACCEPTANCE_CHECK, kind: legacy ? null : "test" }],
    acceptance: { reason: expect.any(String), checks: [{ state }] },
  });
  expect(review.allowedActions).toContain("return_for_correction");
  expect(review.allowedActions).not.toContain("accept");
  const reviewer = fixture.actorFor(checkpointTurn(fixture, manager.id, "review", child.id, review.submission.activityId));
  expect(await accept(child.id, review, undefined, reviewer)).toMatchObject({
    status: 409, body: { details: { code: "TASK_ACCEPTANCE_CHECKS_REQUIRED", acceptance: { checks: [{ state }] } } },
  });
  if (name === "legacy test reported zero") {
    expect((await accept(child.id, review, [{
      method: "inspection", outcome: "passed", checkIndex: 1, artifactRevisionId: review.submission.artifactRevisionId,
      observation: "The header looks correct.",
    }], reviewer)).status).toBe(409);
  }
  expect(await fixture.issue(child.id)).toMatchObject({ status: "ready_for_review", statusVersion: review.statusVersion });
  expect(await fixture.events(companyId, child.id, "issue.result_accepted")).toEqual([]);
});

it("allows deliberate Manager inspection of a legacy subjective check and supports checkless legacy submissions", async () => {
  const criterion = "The fixture column labels make the export easy to read.";
  for (const checks of [[criterion], []]) {
    const { child, companyId, engineer, manager, assignmentRevisionId } = await managedTree(fixture, false, checks);
    fixture.scripts.set(engineer.id, async turn => {
      const actor = fixture.actorFor(turn);
      const result = await writeEvidence(fixture, child.id, actor, "corrected");
      ok(await submit(fixture, child.id, actor, assignmentRevisionId, checks.length ? {
        ...result, checks: [{ checkIndex: 1, method: "inspection", artifactRevisionId: result.artifact, outcome: "not_run" }],
      } : { evidenceRevisionIds: [result.handoff] }));
    });
    await startAssignment(fixture, child);
    const review = await readReview(child.id);
    const reviewer = fixture.actorFor(checkpointTurn(fixture, manager.id, "review", child.id, review.submission.activityId));
    if (checks.length) {
      expect(review).toMatchObject({ requiredChecks: [{ description: criterion, kind: null }], acceptance: { checks: [{ state: "not_run" }] } });
      expect(review.allowedActions).toContain("verify_accept");
      const observation = "I opened the pinned CSV and verified that name and fixture-id identify both columns.";
      const verification: TaskCheckReport[] = [{
        checkIndex: 1, method: "inspection", outcome: "passed", artifactRevisionId: review.submission.artifactRevisionId, observation,
      }];
      ok(await accept(child.id, review, verification, reviewer));
      expect(await fixture.events(companyId, child.id, "issue.result_accepted")).toMatchObject([{
        details: { verification, acceptance: { checks: [{ state: "passed", source: "manager", report: { observation } }] } },
      }]);
    } else {
      expect(review).toMatchObject({ requiredChecks: [], acceptance: { checks: [] } });
      expect(review.allowedActions).toContain("accept");
      ok(await accept(child.id, review, undefined, reviewer));
    }
    expect((await fixture.issue(child.id)).status).toBe("complete");
  }
});

it("uses the exact typed criterion authored on a direct assignment and accepts command output without a test count", async () => {
  const companyId = await fixture.company();
  const manager = await fixture.agent(companyId, "Fixture Manager", "manager");
  const worker = await fixture.agent(companyId, "Fixture Worker", "worker", manager.id);
  const root = await fixture.task(companyId, manager.id, "Inspect export metadata");
  const criterion = { description: "Run the header linter on the export.", kind: "execution" } as const;
  const child = ok(await fixture.request("POST", `/issues/${root.id}/children`, {
    body: { title: "Lint the fixture", status: "inbox", assigneeAgentId: worker.id, acceptanceCriteria: [criterion] },
  }));
  const assignment = await readReview(child.id);
  expect(assignment.requiredChecks).toEqual([{ checkIndex: 1, ...criterion }]);
  fixture.scripts.set(worker.id, async turn => {
    const actor = fixture.actorFor(turn);
    const result = await writeEvidence(fixture, child.id, actor, "corrected");
    const log = await writeDocument(fixture, {
      actor, issueId: child.id, key: "lint-output",
      body: outputBody(result.artifact, { outcome: "passed" }, "fixture lint: valid header, exit 0"),
    });
    ok(await submit(fixture, child.id, actor, assignment.issuedAssignmentRevisionId, {
      ...result, evidenceRevisionIds: [result.handoff, result.artifact, log.latestRevisionId],
      checks: [{ checkIndex: 1, artifactRevisionId: result.artifact, outcome: "passed", evidenceRevisionId: log.latestRevisionId }],
    }));
  });
  await startAssignment(fixture, child);
  const review = await readReview(child.id);
  expect(review.acceptance.checks).toMatchObject([{ ...criterion, state: "passed", source: "worker" }]);
  expect(review.allowedActions).toContain("accept");
  ok(await accept(child.id, review));
});

it("replaces a legacy result in a fresh session and binds independent recheck evidence to the exact current submission", async () => {
  const { child, sibling, companyId, engineer, manager, siblingAgent, assignmentRevisionId } = await managedTree(fixture, true,
    [{ description: ACCEPTANCE_CHECK, kind: "test" }]);
  fixture.scripts.set(siblingAgent!.id, async turn => {
    const actor = fixture.actorFor(turn);
    ok(await submit(fixture, sibling!.id, actor, assignmentRevisionId, await writeEvidence(fixture, sibling!.id, actor, "corrected")));
  });
  await startAssignment(fixture, sibling!);
  const baseline = await readReview(sibling!.id);
  const baselineVerdict = ok(await accept(sibling!.id, baseline));
  let old: Awaited<ReturnType<typeof writeEvidence>> | undefined;
  fixture.scripts.set(engineer.id, async turn => {
    const actor = fixture.actorFor(turn);
    if (!old) {
      old = await writeEvidence(fixture, child.id, actor, "corrected");
      ok(await submit(fixture, child.id, actor, assignmentRevisionId, { evidenceRevisionIds: old.evidenceRevisionIds }));
      return;
    }
    expect(turn.runtime.sessionId).toBeNull();
    const current = await writeEvidence(fixture, child.id, actor, "corrected", old);
    ok(await submit(fixture, child.id, actor, assignmentRevisionId, {
      ...current, evidenceRevisionIds: [current.handoff, current.artifact, old.log],
      checks: [{ ...current.checks[0]!, evidenceRevisionId: old.log }],
    }));
  });
  await startAssignment(fixture, child);
  const legacy = await readReview(child.id);
  expect(legacy.acceptance.checks).toMatchObject([{ state: "missing" }]);
  ok(await fixture.request("POST", reviewPath(child.id), { body: {
    action: "return_for_correction", requestId: randomUUID(), ...expectedReceipt(legacy),
    correction: "Pin the replacement artifact and the exact current test output.", checkToRerun: ACCEPTANCE_CHECK, session: "fresh",
  } }));
  await fixture.drain();
  const review = await readReview(child.id);
  expect(review.submission.runId).not.toBe(legacy.submission.runId);
  expect(review.acceptance.checks).toMatchObject([{ state: "invalid_evidence" }]);
  expect((await accept(child.id, legacy)).status).toBe(409);
  expect((await accept(child.id, review)).status).toBe(409);
  const actor = fixture.actorFor(checkpointTurn(fixture, manager.id, "review", child.id, review.submission.activityId));
  const artifactRevisionId = review.submission.artifactRevisionId as string;
  const currentCsv = ok(await fixture.request("GET", `/issues/${child.id}/documents/csv-artifact/revisions/${artifactRevisionId}`, { actor })).body as string;
  expect(currentCsv.split("\n")[0]?.split(",")).toContain("fixture-id");
  const observed = { outcome: "passed", executedCount: 1 } as const;
  const saveVerification = (submissionActivityId: string, key: string) => writeDocument(fixture, {
    actor, issueId: child.id, key, body: outputBody(artifactRevisionId, observed, "1 test executed: fixture-id found", submissionActivityId),
  });
  const verificationFor = (evidenceRevisionId: string): TaskCheckReport => ({
    checkIndex: 1, artifactRevisionId, evidenceRevisionId, method: "execution", ...observed,
  });
  const staleEvidence = await saveVerification(legacy.submission.activityId, "stale-independent-output");
  expect((await accept(child.id, review, [verificationFor(staleEvidence.latestRevisionId)], actor)).status).toBe(409);
  const evidence = await saveVerification(review.submission.activityId, "independent-output");
  const verification = [verificationFor(evidence.latestRevisionId)];
  const future = await writeDocument(fixture, {
    actor, issueId: child.id, key: "csv-artifact", baseRevisionId: artifactRevisionId,
    body: currentCsv + "\nfuture,15",
  });
  expect((await accept(child.id, review, [{ ...verification[0]!, artifactRevisionId: future.latestRevisionId }], actor)).status).toBe(409);
  const body = { action: "accept", requestId: randomUUID(), ...expectedReceipt(review), verification };
  const [first, replay] = await Promise.all([
    fixture.request("POST", reviewPath(child.id), { actor, body }).then(ok),
    fixture.request("POST", reviewPath(child.id), { actor, body }).then(ok),
  ]);
  expect(first).toEqual(replay);
  expect(await fixture.events(companyId, child.id, "issue.result_accepted")).toMatchObject([{
    id: first.activityId, details: { verification, acceptance: { artifactRevisionId, checks: [{ state: "passed", source: "manager" }] } },
  }]);
  expect(await fixture.events(companyId, sibling!.id, "issue.result_accepted")).toMatchObject([{ id: baselineVerdict.activityId }]);
});
