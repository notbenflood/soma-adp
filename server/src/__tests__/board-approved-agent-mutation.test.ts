import { randomUUID } from "node:crypto";
import type { Db } from "@paperclipai/db";
import { createAgentHireSchema } from "@paperclipai/shared";
import { describe, expect, it, vi } from "vitest";
import { consumeBoardApprovedAgentMutation, type ApprovedAgentOperation } from "../services/board-approved-agent-mutation.js";

const { canUser } = vi.hoisted(() => ({ canUser: vi.fn() }));
vi.mock("../services/access.js", () => ({ accessService: () => ({ canUser }) }));

const companyId = randomUUID();
const agentId = randomUUID();
const approvalId = randomUUID();
const runId = randomUUID();
const change = { operation: "edit_agent", agentId: randomUUID(), body: { title: "Developer" } } satisfies ApprovedAgentOperation;

function fixture(proposal: ApprovedAgentOperation = change) {
  const issueId = randomUUID();
  const documentId = randomUUID();
  const latestRevisionId = randomUUID();
  const fence = String.fromCharCode(96).repeat(3);
  const row = {
    documentId,
    latestRevisionId,
    planBody: [fence + "json", JSON.stringify(proposal), fence, "", "Review this agent change."].join("\n"),
    interaction: {
      id: approvalId,
      issueId,
      sourceRunId: randomUUID(),
      resolvedByUserId: "board-user",
      resolvedByAgentId: null,
      result: { outcome: "accepted", agentMutationConsumedByRunId: undefined as string | undefined },
      payload: { target: { type: "issue_document", key: "plan", issueId, revisionId: latestRevisionId } },
    },
  };
  canUser.mockReset().mockResolvedValue(true);
  const returning = vi.fn().mockResolvedValue([{ id: approvalId }]);
  const update = vi.fn(() => ({ set: () => ({ where: () => ({ returning }) }) }));
  const limit = vi.fn().mockResolvedValue([row]);
  const select = {
    from: () => select,
    innerJoin: () => select,
    where: () => select,
    limit,
  };
  const db = { select: () => select, update } as unknown as Db;
  return { row, update, limit, returning, apply: (input: Partial<Parameters<typeof consumeBoardApprovedAgentMutation>[1]> = {}) =>
    consumeBoardApprovedAgentMutation(db, { approvalId, companyId, agentId, runId, change, ...input }) };
}

describe("board-approved agent changes", () => {
  it("checks board authority and consumes an exact approved hire or edit", async () => {
    const edit = fixture();
    await edit.apply({ consume: false });
    expect(edit.update).not.toHaveBeenCalled();
    await edit.apply();
    expect(canUser).toHaveBeenLastCalledWith(companyId, "board-user", "agents:configure");
    expect(edit.update).toHaveBeenCalledOnce();

    const hire = fixture({ operation: "create_agent", body: { name: "New Developer" } });
    await hire.apply({ change: { operation: "create_agent", body: createAgentHireSchema.parse({ name: "New Developer" }) } });
    expect(canUser).toHaveBeenLastCalledWith(companyId, "board-user", "agents:create");
    expect(hire.update).toHaveBeenCalledOnce();
  });

  it("rejects different changes, a stale plan, and invalid run or board context", async () => {
    const denied = { status: 403 };
    const fixtureData = fixture();
    await expect(fixtureData.apply({ change: { ...change, body: { title: "Administrator" } } })).rejects.toMatchObject(denied);
    await expect(fixtureData.apply({ runId: fixtureData.row.interaction.sourceRunId })).rejects.toMatchObject(denied);
    fixtureData.row.latestRevisionId = randomUUID();
    await expect(fixtureData.apply()).rejects.toMatchObject(denied);
    expect(fixtureData.update).not.toHaveBeenCalled();

    const unauthorized = fixture();
    canUser.mockResolvedValue(false);
    await expect(unauthorized.apply()).rejects.toMatchObject(denied);
    expect(unauthorized.update).not.toHaveBeenCalled();

    const noRunBinding = fixture();
    noRunBinding.limit.mockResolvedValue([]);
    await expect(noRunBinding.apply()).rejects.toMatchObject(denied);
    expect(noRunBinding.update).not.toHaveBeenCalled();
  });

  it("rejects reused approvals and concurrent consumption", async () => {
    const saved = fixture();
    saved.row.interaction.result.agentMutationConsumedByRunId = runId;
    await expect(saved.apply()).rejects.toMatchObject({ status: 403 });
    expect(saved.update).not.toHaveBeenCalled();

    const race = fixture();
    race.returning.mockResolvedValue([]);
    await expect(race.apply()).rejects.toMatchObject({ status: 403 });
  });
});
