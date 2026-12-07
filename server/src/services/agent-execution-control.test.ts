import { describe, expect, it } from "vitest";
import { canControlAgentExecution } from "./agent-execution-control.js";

const agent = (id: string, reportsTo: string | null = null, companyId = "company") => ({ id, reportsTo, companyId });
const issue = (id: string, assigneeAgentId: string | null, parentId: string | null = null, companyId = "company") => ({ id, assigneeAgentId, parentId, companyId });
function check(input: {
  agents?: ReturnType<typeof agent>[];
  issues?: ReturnType<typeof issue>[];
  issueId?: string;
}) {
  const rows = input.agents ?? [agent("parent"), agent("child")];
  return canControlAgentExecution({
    actorAgentId: "parent", targetAgentId: "child", companyId: "company", issueId: input.issueId,
    getAgent: async id => rows.find(row => row.id === id) ?? null,
    getIssue: async id => input.issues?.find(row => row.id === id) ?? null,
  });
}

describe("parent execution authority", () => {
  it("permits direct and transitive reporting parents", async () => {
    expect(await check({ agents: [agent("parent"), agent("child", "parent")] })).toBe(true);
    expect(await check({ agents: [agent("parent"), agent("lead", "parent"), agent("child", "lead")] })).toBe(true);
  });
  it("permits a task parent across department lines", async () => {
    expect(await check({ issueId: "child-task", issues: [issue("child-task", "child", "middle"), issue("middle", null, "root"), issue("root", "parent")] })).toBe(true);
  });
  it("denies peers, unassigned tasks and forged task scope", async () => {
    expect(await check({})).toBe(false);
    expect(await check({ issueId: "missing" })).toBe(false);
    expect(await check({ issueId: "wrong", issues: [issue("wrong", "peer", "root"), issue("root", "parent")] })).toBe(false);
    expect(await check({ issueId: "none", issues: [issue("none", null, "root"), issue("root", "parent")] })).toBe(false);
  });
  it("denies cross-company agents and ancestry", async () => {
    expect(await check({ agents: [agent("parent"), agent("child", "parent", "other")] })).toBe(false);
    expect(await check({ issueId: "task", issues: [issue("task", "child", "root"), issue("root", "parent", null, "other")] })).toBe(false);
  });
  it("denies cyclic and broken reporting chains", async () => {
    expect(await check({ agents: [agent("parent", "child"), agent("child", "parent")] })).toBe(false);
    expect(await check({ agents: [agent("parent"), agent("child", "missing")] })).toBe(false);
  });
  it("denies cyclic and broken task ancestry", async () => {
    expect(await check({ issueId: "task", issues: [issue("task", "child", "root"), issue("root", "parent", "task")] })).toBe(false);
    expect(await check({ issueId: "task", issues: [issue("task", "child", "missing")] })).toBe(false);
  });
  it("preserves self continuation", async () => {
    expect(await canControlAgentExecution({ actorAgentId: "child", targetAgentId: "child", companyId: "company", getAgent: async () => agent("child"), getIssue: async () => null })).toBe(true);
  });
});
