import { beforeEach, describe, expect, it, vi } from "vitest";

const YOLO_WARNING = "YOLO mode is enabled. All tool calls will be automatically approved.";

const {
  ensureAdapterExecutionTargetCommandResolvable,
  ensureAdapterExecutionTargetRuntimeCommandInstalled,
  prepareCodexRuntimeConfig,
  readPaperclipRuntimeSkillEntries,
  resolveAdapterExecutionTargetCommandForLogs,
  runAdapterExecutionTargetProcess,
  tempCodexHome,
} = vi.hoisted(() => ({
  ensureAdapterExecutionTargetCommandResolvable: vi.fn(async () => undefined),
  ensureAdapterExecutionTargetRuntimeCommandInstalled: vi.fn(async () => undefined),
  prepareCodexRuntimeConfig: vi.fn(async () => ({ cleanup: vi.fn(async () => undefined), notes: [] })),
  readPaperclipRuntimeSkillEntries: vi.fn(async () => []),
  resolveAdapterExecutionTargetCommandForLogs: vi.fn(async () => "codex"),
  runAdapterExecutionTargetProcess: vi.fn(),
  tempCodexHome: "/tmp/paperclip-codex-stderr-error-test-home",
}));

vi.mock("./acp.js", () => ({
  createCodexAcpExecutor: () => vi.fn(),
  formatCodexAcpFallbackMessage: (reason: string) =>
    `[paperclip] Codex ACP default unavailable; falling back to Codex CLI. ${reason} Set engine=acp to require ACP or engine=cli to silence this fallback.\n`,
  resolveCodexExecutionEngineForRun: async () => ({ engine: "cli", explicit: true }),
}));

vi.mock("@paperclipai/adapter-utils/execution-target", async () => {
  const actual = await vi.importActual<typeof import("@paperclipai/adapter-utils/execution-target")>(
    "@paperclipai/adapter-utils/execution-target",
  );
  return {
    ...actual,
    ensureAdapterExecutionTargetCommandResolvable,
    ensureAdapterExecutionTargetRuntimeCommandInstalled,
    resolveAdapterExecutionTargetCommandForLogs,
    runAdapterExecutionTargetProcess,
  };
});

vi.mock("@paperclipai/adapter-utils/server-utils", async () => {
  const actual = await vi.importActual<typeof import("@paperclipai/adapter-utils/server-utils")>(
    "@paperclipai/adapter-utils/server-utils",
  );
  return {
    ...actual,
    readPaperclipRuntimeSkillEntries,
  };
});

vi.mock("./codex-home.js", async () => {
  const actual = await vi.importActual<typeof import("./codex-home.js")>("./codex-home.js");
  return {
    ...actual,
    evaluateCodexCredentialReadiness: vi.fn(async () => ({
      managed: true,
      authMode: "api",
      ready: true,
      effectiveHome: tempCodexHome,
      sharedSourceHome: tempCodexHome,
    })),
    isManagedCodexHomePath: vi.fn(() => true),
    prepareManagedCodexHome: vi.fn(async () => ({ status: "seeded", home: tempCodexHome })),
    resolveManagedCodexHomeDir: vi.fn(() => tempCodexHome),
    seedManagedCodexHome: vi.fn(async () => ({ status: "seeded", home: tempCodexHome })),
  };
});

vi.mock("./runtime-config.js", async () => {
  const actual = await vi.importActual<typeof import("./runtime-config.js")>("./runtime-config.js");
  return {
    ...actual,
    prepareCodexRuntimeConfig,
  };
});

import { execute, firstMeaningfulStderrLine } from "./execute.js";

function mockFailedProcess(stderr: string) {
  runAdapterExecutionTargetProcess.mockImplementation(async () => ({
    exitCode: 1,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr,
    pid: 123,
    startedAt: new Date().toISOString(),
  }));
}

function buildContext(config: Record<string, unknown> = {}, context: Record<string, unknown> = {}) {
  return {
    runId: "run-1",
    agent: {
      id: "agent-1",
      companyId: "company-1",
      name: "Codex Coder",
      adapterType: "codex_local",
      adapterConfig: {},
    },
    runtime: {
      sessionId: null,
      sessionParams: null,
      sessionDisplayId: null,
      taskKey: null,
    },
    config: {
      outputInactivityTimeoutMs: null,
      env: { OPENAI_API_KEY: "test-key" },
      ...config,
    },
    context,
    onLog: vi.fn(async () => {}),
  };
}

describe("codex_local stderr fallback error derivation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tries the newest older Sol after an explicit rejection on a new task", async () => {
    const model = "gpt-6.2-sol";
    const sessionId = "fallback-thread";
    const ctx = buildContext({ model });
    const output = (events: Record<string, unknown>[]) => events.map((event) => JSON.stringify(event)).join("\n");
    runAdapterExecutionTargetProcess.mockResolvedValueOnce({
      exitCode: 1, signal: null, timedOut: false, stderr: "",
      stdout: output([
        { type: "thread.started", thread_id: "rejected-thread" },
        { type: "turn.failed", error: { message: `The '${model}' model is not supported when using Codex with a ChatGPT account.` } },
      ]),
    }).mockResolvedValueOnce({
      exitCode: 0, signal: null, timedOut: false, stderr: "",
      stdout: output([
        { type: "thread.started", thread_id: sessionId },
        { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 2 } },
      ]),
    });

    expect(await execute(ctx as never)).toMatchObject({
      exitCode: 0, model: "gpt-6.1-sol", sessionId,
      resultJson: { requestedModel: model, effectiveModel: "gpt-6.1-sol" },
    });
    const [first, fallback] = runAdapterExecutionTargetProcess.mock.calls;
    expect(runAdapterExecutionTargetProcess).toHaveBeenCalledTimes(2);
    expect(first?.[3]).toContain(model);
    expect(fallback?.[3]).toContain("gpt-6.1-sol");
    expect(fallback?.[4]?.stdin).toBe(first?.[4]?.stdin);
  });

  it("keeps the requested model when refreshing the catalog stalls", async () => {
    mockFailedProcess("failed to refresh models: timed out\nModel metadata for `gpt-6.2-sol` not found");
    const result = await execute(buildContext({ model: "gpt-6.2-sol" }) as never);
    expect(result.model).toBe("gpt-6.2-sol");
    expect(runAdapterExecutionTargetProcess).toHaveBeenCalledOnce();
  });

  it("does not replay a turn after Codex starts an item", async () => {
    runAdapterExecutionTargetProcess.mockResolvedValueOnce({
      exitCode: 1, signal: null, timedOut: false, stderr: "",
      stdout: [
        { type: "item.started", item: { type: "command_execution", id: "item-1" } },
        { type: "error", message: "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account." },
      ].map((event) => JSON.stringify(event)).join("\n"),
    });
    const result = await execute(buildContext({ model: "gpt-6.2-sol" }) as never);
    expect(result.model).toBe("gpt-6.2-sol");
    expect(runAdapterExecutionTargetProcess).toHaveBeenCalledOnce();
  });

  it("preserves a missing saved thread without resending its turn into a new thread", async () => {
    const sessionId = "missing-thread";
    const ctx = buildContext();
    const sessionParams = { sessionId };
    Object.assign(ctx.runtime, { sessionId, sessionParams, sessionDisplayId: sessionId });
    mockFailedProcess(`Error: no rollout found for thread id ${sessionId}`);
    expect(await execute(ctx as never)).toMatchObject({
      exitCode: 1, errorCode: "codex_session_unavailable", errorFamily: null,
      sessionId, sessionParams, sessionDisplayId: sessionId, clearSession: false,
    });
    expect(runAdapterExecutionTargetProcess).toHaveBeenCalledOnce();
    expect(runAdapterExecutionTargetProcess.mock.calls[0]?.[3]).toEqual(expect.arrayContaining(["resume", sessionId]));
  });

  it("skips the benign YOLO approvals warning and surfaces the real stderr error", async () => {
    mockFailedProcess(
      [
        YOLO_WARNING,
        "Error: unexpected status 400 Bad Request: {\"error\":{\"message\":\"The requested model 'gpt-5.3-codex-spark' does not exist.\",\"code\":\"model_not_found\"}}",
      ].join("\n"),
    );

    const result = await execute(buildContext() as never);

    expect(result.exitCode).toBe(1);
    expect(result.errorMessage).toContain("model_not_found");
    expect(result.errorMessage).not.toContain("YOLO mode");
  });

  it("skips adapter-injected [paperclip] diagnostic lines when picking the fallback error", async () => {
    mockFailedProcess(
      [
        "[paperclip] Codex ACP default unavailable; falling back to Codex CLI. Set engine=acp to require ACP or engine=cli to silence this fallback.",
        YOLO_WARNING,
        "Error: stream disconnected before completion",
      ].join("\n"),
    );

    const result = await execute(buildContext() as never);

    expect(result.errorMessage).toBe("Error: stream disconnected before completion");
  });

  it("rejects oversized formatted stdin before starting a Codex process", async () => {
    const result = await execute(buildContext({}, { paperclipTaskMarkdown: "🧪".repeat(1_048_577) }) as never);
    expect(result).toMatchObject({
      errorCode: "codex_input_too_large",
      errorMessage: expect.stringContaining("1,048,577 characters. Codex allows 1,048,576"),
      clearSession: false,
    });
    expect(runAdapterExecutionTargetProcess).not.toHaveBeenCalled();
  });

  it("passes exactly the Codex limit of Unicode characters without changing the input", async () => {
    mockFailedProcess("test provider boundary");
    const taskText = "🧪".repeat(1_048_576);
    await execute(buildContext({}, { paperclipTaskMarkdown: taskText }) as never);
    expect(runAdapterExecutionTargetProcess).toHaveBeenCalledOnce();
    expect(runAdapterExecutionTargetProcess.mock.calls[0]?.[4]?.stdin === taskText).toBe(true);
  });

  it("surfaces a rejected oversized turn as an input error rather than a transient crash", async () => {
    mockFailedProcess('Error: turn/start failed: Input exceeds the maximum length of 1048576 characters. (code -32602), data: {"input_error_code":"input_too_large","max_chars":1048576,"actual_chars":1278633}');
    const result = await execute(buildContext() as never);
    expect(result.errorCode).toBe("codex_input_too_large");
    expect(result.errorMessage).toContain("1,278,633 characters. Codex allows 1,048,576");
    expect(result.errorFamily).toBeNull();
    expect(runAdapterExecutionTargetProcess).toHaveBeenCalledTimes(1);
  });

  it("falls back to the first non-empty stderr line when every line is benign", async () => {
    mockFailedProcess(`${YOLO_WARNING}\n`);

    const result = await execute(buildContext() as never);

    expect(result.errorMessage).toBe(YOLO_WARNING);
  });

  it("falls back to the exit-code message when stderr is empty", async () => {
    mockFailedProcess("\n  \n");

    const result = await execute(buildContext() as never);

    expect(result.errorMessage).toBe("Codex exited with code 1");
  });
});

describe("firstMeaningfulStderrLine", () => {
  it("returns the first line that is not a known benign warning", () => {
    expect(firstMeaningfulStderrLine(`${YOLO_WARNING}\nError: boom`)).toBe("Error: boom");
    expect(firstMeaningfulStderrLine("[paperclip] Confining Codex with workspace scope.\nError: boom")).toBe(
      "Error: boom",
    );
  });

  it("keeps the first non-empty line when all lines are benign", () => {
    expect(firstMeaningfulStderrLine(`${YOLO_WARNING}\n[paperclip] note\n`)).toBe(YOLO_WARNING);
  });

  it("returns an empty string for blank input", () => {
    expect(firstMeaningfulStderrLine("")).toBe("");
    expect(firstMeaningfulStderrLine(" \n\t\n")).toBe("");
  });
});
