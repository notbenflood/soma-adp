import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { runAdapterExecutionTargetProcess } from "@paperclipai/adapter-utils/execution-target";

const { launch } = vi.hoisted(() => ({
  launch: vi.fn<typeof runAdapterExecutionTargetProcess>().mockImplementation(async () => ({
    exitCode: 0, signal: null, timedOut: false, stderr: "", pid: null, startedAt: null,
    stdout: '{"type":"thread.started","thread_id":"effective-worker-session"}\n',
  })),
}));

vi.mock("@paperclipai/adapter-utils/execution-target", async importOriginal => ({
  ...await importOriginal<typeof import("@paperclipai/adapter-utils/execution-target")>(),
  ensureAdapterExecutionTargetCommandResolvable: vi.fn(),
  resolveAdapterExecutionTargetCommandForLogs: vi.fn(async () => "/fixture/codex"),
  runAdapterExecutionTargetProcess: launch,
}));

import { execute } from "./execute.js";

describe("managed Worker correction at the Direct Codex provider boundary", () => {
  let root: string | undefined;
  afterEach(async () => {
    launch.mockClear();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it.each(["fresh", "resume"] as const)("sends the exact current task brief to the %s provider attempt", async mode => {
    root = await mkdtemp(path.join(os.tmpdir(), "paperclip-manager-correction-"));
    const cwd = path.join(root, "workspace");
    const codexHome = path.join(root, "codex");
    await Promise.all([mkdir(cwd), mkdir(codexHome)]);

    const threadId = "exact-submitted-worker-session";
    const outcome = "Preserve the original verification record.";
    const requirements = "Do not overwrite the submitted artifact.";
    const correction = "Add the missing comparison to artifact revision revision-8.";
    const rerun = "Rerun the exact-byte comparison against revision-8.";
    const assignmentParts = [
      "## Worker assignment",
      `### Outcome\n${outcome}\n### Requirements\n${requirements}`,
      `### Correction\n${correction}\n### Check to rerun\n${rerun}`,
    ];
    const resumed = mode === "resume";
    const intro = "Optional: call set_task_introduction or continue with the assignment.";
    await execute({
      runId: "correction-test-run",
      agent: { id: "worker", companyId: "fixture", name: "Worker", adapterType: "codex_local", adapterConfig: {} },
      config: { command: "codex", engine: "cli", env: { CODEX_HOME: codexHome }, promptTemplate: "Use the current task brief." },
      runtime: { sessionId: resumed ? threadId : null, sessionDisplayId: resumed ? threadId : null,
        sessionParams: resumed ? { sessionId: threadId, codexHome, cwd } : null, taskKey: "worker-task" },
      context: {
        forceFreshSession: !resumed,
        paperclipTaskCommunicationGuidance: intro,
        paperclipWorkspace: { cwd, source: "project_primary" },
        paperclipTaskAssignmentParts: assignmentParts,
        paperclipWake: { reason: "issue_result_correction_requested", issue: { id: "worker-task", title: "Worker correction" } },
      },
      onLog: async () => {},
    });

    expect(launch).toHaveBeenCalledTimes(1);
    const args = launch.mock.calls[0]![3];
    const stdin = launch.mock.calls[0]![4].stdin;
    expect(args.includes("resume")).toBe(resumed);
    expect(String(stdin).includes(intro)).toBe(!resumed);
    expect(args.includes(threadId)).toBe(resumed);
    for (const exactText of [outcome, requirements, correction, rerun]) {
      expect(stdin).toContain(exactText);
    }
  });
});
