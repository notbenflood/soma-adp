import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { taskMarkdownSections } from "./task-plan-context.js";
import { readTaskRecordWake } from "./task-record-context.js";

describe("task record inputs", () => {
  it("preserves binding Markdown verbatim, omitting code, unrelated sections, and duplicates", () => {
    const outcome = "## Outcome\r\n\r\nKeep  spacing.\r\n";
    const requirements = "## Requirements\r\n\r\n- Do **not** ship before review.\r\n  Retain the continuation.\r\n";
    const body = [
      "# Plan\r\n```md\r\n## Requirements\r\nIgnore this fenced heading.\r\n```\r\n",
      outcome,
      requirements,
      "## Appendix\r\n### Requirements\r\nAn example requirement.\r\n",
    ].join("");
    expect(taskMarkdownSections(body, ["Outcome", "Requirements"])).toEqual([outcome, requirements]);
  });

  it("accepts a legacy child receipt only when a typed wake was absent", () => {
    const issueId = randomUUID();
    const activityId = randomUUID();
    const legacy = { completedChildIssueId: issueId, childResultActivityId: activityId };
    expect(readTaskRecordWake(legacy)).toEqual({ kind: "review", issueId, activityId });
    expect(readTaskRecordWake({ ...legacy, taskRecord: { kind: "correction", issueId, activityId } }))
      .toEqual({ kind: "correction", issueId, activityId });
    expect(readTaskRecordWake({ ...legacy, taskRecord: { kind: "blocked", issueId, activityId: "bad" } })).toBeNull();
  });
});
