import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { execute } from "./execute.js";
import { sessionCodec } from "./index.js";

it.each(["fresh", "legacy resume"] as const)("sends changed authority once after a %s turn", async initialMode => {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-authority-resume-"));
  try {
    const cwd = path.join(root, "workspace");
    const home = path.join(root, "codex");
    const command = path.join(root, "codex-fixture");
    const stdinPath = path.join(root, "stdin");
    const argsPath = path.join(root, "args");
    const threadId = "fixture-authority-thread";
    await Promise.all([mkdir(cwd), mkdir(home)]);
    await writeFile(command, `#!/bin/sh
set -eu
cat > "$FIXTURE_STDIN"
printf '%s\n' "$@" > "$FIXTURE_ARGS"
printf '%s\n' '{"type":"thread.started","thread_id":"${threadId}"}' '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'
`, { mode: 0o700 });

    const oldAuthority = "The Manager may approve changes to the output format.";
    const currentAuthority = "Only the board may approve changes to the output format.";
    const currentPlan = "Preserve the original verification record.";
    const exactSubmission = "Submitted revision fixture-8.";
    const oldDescription = "Original task description from the initial assignment.";
    let sessionParams: Record<string, unknown> | null = initialMode === "legacy resume" ? { sessionId: threadId, cwd, codexHome: home } : null;
    const run = (runId: string, instructionsFilePath: string, forceFreshSession = false) => execute({
      runId,
      agent: { id: "manager", companyId: "fixture", name: "Manager", adapterType: "codex_local", adapterConfig: {} },
      config: { command, engine: "cli", instructionsFilePath, env: { CODEX_HOME: home, FIXTURE_STDIN: stdinPath, FIXTURE_ARGS: argsPath } },
      runtime: { sessionId: sessionParams ? threadId : null, sessionParams, sessionDisplayId: null, taskKey: "manager-task" },
      context: {
        forceFreshSession,
        paperclipWorkspace: { cwd, source: "project_primary" },
        paperclipTaskAssignmentParts: ["## Manager review", oldDescription, `${currentPlan}\n${exactSubmission}`],
        paperclipWake: { reason: "issue_children_completed", issue: { id: "manager-task", title: "Manager review" } },
      },
      onLog: async () => {},
    });

    for (const [index, authority] of [oldAuthority, currentAuthority, currentAuthority].entries()) {
      const resumed = sessionParams !== null;
      // Managed instruction working-copy paths can change on every turn.
      const copy = path.join(root, `instructions-${index}`);
      await mkdir(copy);
      const instructionsFilePath = path.join(copy, "AGENTS.md");
      await writeFile(instructionsFilePath, `# Manager instructions\n\n${authority}\n`);
      const result = await run(`authority-fixture-${index}`, instructionsFilePath);
      expect(result.exitCode, result.errorMessage ?? undefined).toBe(0);
      expect(result.sessionId).toBe(threadId);
      sessionParams = sessionCodec.deserialize(sessionCodec.serialize(result.sessionParams ?? null));
      const [stdin, argsText] = await Promise.all([readFile(stdinPath, "utf8"), readFile(argsPath, "utf8")]);
      const args = argsText.split("\n");
      expect(args.includes("resume")).toBe(resumed);
      expect(args.includes(threadId)).toBe(resumed);
      expect(stdin).toContain(currentPlan);
      expect(stdin).toContain(exactSubmission);
      expect(stdin.includes(oldDescription)).toBe(!resumed);
      expect(stdin.includes(oldAuthority)).toBe(index === 0);
      expect(stdin.includes(currentAuthority)).toBe(index === 1);
      if (index === 1) {
        expect(stdin).toContain("Use this current revision of the agent instructions in place of earlier revisions");
        expect(stdin).toContain(`Resolve any relative file references from ${copy}/.`);
      }
    }

    await Promise.all([rm(stdinPath), rm(argsPath)]);
    const missing = path.join(root, "missing-instructions.md");
    for (const [runId, source, forceFresh] of [
      ["missing-instructions", missing, false],
      ["non-file-instructions", cwd, false],
      ["no-current-instructions", "", false],
      ["fresh-missing-instructions", missing, true],
    ] as const) {
      expect(await run(runId, source, forceFresh)).toMatchObject({
        exitCode: 1,
        errorCode: "codex_instructions_unavailable",
        sessionId: threadId,
        sessionParams,
        clearSession: false,
        resultJson: { executionRecovery: { kind: "bootstrap", providerWorkStarted: false } },
      });
      await expect(readFile(stdinPath)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(argsPath)).rejects.toMatchObject({ code: "ENOENT" });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
