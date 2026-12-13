import type { Writable } from "node:stream";
import type { AdapterManagedSubscriptionRefresh } from "@paperclipai/adapter-utils";
import {
  asString,
  parseObject,
  type LocalProcessProtocol,
} from "@paperclipai/adapter-utils/server-utils";
import type { NativeCodexSettings } from "./native-settings.js";

type RpcId = number | string;

function transcriptItem(item: Record<string, unknown>) {
  const id = item.id;
  switch (item.type) {
    case "agentMessage":
      return { id, type: "agent_message", text: item.text };
    case "reasoning":
      return { id, type: "reasoning" };
    case "commandExecution":
      return { id, type: "command_execution", exit_code: item.exitCode, status: item.status };
    case "fileChange":
      return { id, type: "file_change", status: item.status };
    case "mcpToolCall":
      return { id, type: "mcp_tool_call", server: item.server, tool: item.tool, status: item.status };
    case "webSearch":
      return { id, type: "web_search" };
    default:
      return null;
  }
}


export function nativeCodexProtocol(input: {
  settings: NativeCodexSettings;
  cwd: string;
  prompt: string;
  resumeSessionId?: string | null;
  developerInstructions?: string;
  model: string;
  refreshManagedSubscription?: AdapterManagedSubscriptionRefresh;
  signal?: AbortSignal;
}): LocalProcessProtocol & { completed: boolean } {
  let stdin: Writable | undefined;
  let pending = "";
  let thread: string | undefined;
  let turn: string | undefined;
  let usage: Record<string, unknown> | undefined;
  let terminal = false;
  const output: Record<string, unknown>[] = [];
  const tokens = [input.settings.auth.accessToken];
  const disconnected = new AbortController();
  const refreshSignal = input.signal ? AbortSignal.any([input.signal, disconnected.signal]) : disconnected.signal;
  let refreshAttempted = false;

  const send = (message: unknown) => {
    if (stdin && !stdin.destroyed && !stdin.writableEnded) stdin.write(JSON.stringify(message) + "\n");
  };
  const request = (id: number, method: string, params: unknown = {}) => send({ id, method, params });
  const emit = (event: Record<string, unknown>) => output.push(event);
  const finish = (success: boolean, message?: string) => {
    if (terminal) return;
    terminal = true;
    const redact = (value: string) => tokens.reduce((safe, token) =>
      safe.replaceAll(token, "[REDACTED]"), value).slice(0, 2000);
    emit(success
      ? { type: "turn.completed", usage }
      : { type: "turn.failed", error: { message: redact(message || "Codex App Server turn failed") }, usage });
    stdin?.end();
  };
  const session = () => {
    const resume = input.resumeSessionId;
    const params = {
      cwd: input.cwd,
      ...(input.settings.bypass ? { sandbox: "danger-full-access" } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.developerInstructions ? { developerInstructions: input.developerInstructions } : {}),
      ...(resume ? { threadId: resume, excludeTurns: true } : {}),
    };
    request(6, resume ? "thread/resume" : "thread/start", params);
  };
  const respond = (id: RpcId, method: string, params: Record<string, unknown>) => {
    if (method === "account/chatgptAuthTokens/refresh") {
      const refresh = input.refreshManagedSubscription;
      const accountId = input.settings.auth.chatgptAccountId;
      const decline = () => send({ id, error: { code: -32000, message: "Managed Codex subscription refresh is unavailable" } });
      if (!refresh || refreshAttempted || refreshSignal.aborted || params.reason !== "unauthorized" ||
        (params.previousAccountId != null && params.previousAccountId !== accountId)) {
        decline();
        return;
      }
      refreshAttempted = true;
      void Promise.resolve().then(() => refresh(refreshSignal)).then(next => {
        if (terminal || refreshSignal.aborted) return;
        if (next.accountId !== accountId || !next.accessToken || tokens.includes(next.accessToken)) {
          decline();
          return;
        }
        tokens.push(next.accessToken);
        send({ id, result: { accessToken: next.accessToken, chatgptAccountId: next.accountId } });
      }, () => {
        if (!terminal && !refreshSignal.aborted) decline();
      });
      return;
    }

    // Match the headless adapter's unattended policy for interactive requests.
    const result = method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval"
      ? { decision: "decline" } : null;
    send(result
      ? { id, result }
      : { id, error: { code: -32000, message: "Interactive requests are unavailable in this Codex run" } });
  };

  function handle(message: Record<string, unknown>) {
    const id = message.id;
    const method = asString(message.method, "");
    if (method && (typeof id === "number" || typeof id === "string")) {
      respond(id, method, parseObject(message.params));
      return;
    }
    if (message.error && id !== undefined) {
      finish(false, asString(parseObject(message.error).message, "Codex App Server request failed"));
      return;
    }
    const result = parseObject(message.result);
    switch (id) {
      case 1:
        send({ method: "initialized", params: {} });
        request(2, "account/login/start", { type: "chatgptAuthTokens", ...input.settings.auth });
        return;
      case 2:
        if (result.type !== "chatgptAuthTokens") return finish(false, "Codex did not accept the selected managed login");
        request(3, "getAuthStatus", { includeToken: false, refreshToken: false });
        return;
      case 3:
        if (result.authMethod !== "chatgptAuthTokens") return finish(false, "Codex is using an unexpected credential source");
        request(4, "config/read", { cwd: input.cwd });
        return;
      case 4: {
        const servers = parseObject(parseObject(result.config).mcp_servers);
        const enabled = Object.entries(servers).filter(([, value]) => parseObject(value).enabled !== false);
        if (enabled.length !== input.settings.gateways.size ||
          enabled.some(([name, value]) => parseObject(value).url !== input.settings.gateways.get(name))) {
          return finish(false, "Codex App Server MCP configuration differs from the current Paperclip tool grants");
        }
        if (input.settings.skillsRoot) request(5, "skills/extraRoots/set", { extraRoots: [input.settings.skillsRoot] });
        else session();
        return;
      }
      case 5:
        session();
        return;
      case 6: {
        thread = asString(parseObject(result.thread).id, "");
        if (!thread || (input.resumeSessionId && thread !== input.resumeSessionId)) {
          return finish(false, "Codex App Server did not reopen the saved thread");
        }
        emit({ type: "thread.started", thread_id: thread });
        request(7, "turn/start", { threadId: thread, input: [{ type: "text", text: input.prompt }] });
        return;
      }
      case 7:
        turn = asString(parseObject(result.turn).id, turn ?? "");
        return;
    }
    const params = parseObject(message.params);
    if (!thread || params.threadId !== thread) return;
    if (method === "turn/started") {
      turn = asString(parseObject(params.turn).id, turn ?? "");
      emit({ type: "turn.started" });
    } else if (method === "thread/tokenUsage/updated" && (!turn || params.turnId === turn)) {
      const last = parseObject(parseObject(params.tokenUsage).last);
      usage = { input_tokens: last.inputTokens, cached_input_tokens: last.cachedInputTokens, output_tokens: last.outputTokens };
    } else if ((method === "item/started" || method === "item/completed") && (!turn || params.turnId === turn)) {
      const item = transcriptItem(parseObject(params.item));
      if (item) emit({ type: method.replace("/", "."), item });
    } else if (method === "turn/completed") {
      const ended = parseObject(params.turn);
      if (turn && ended.id !== turn) return;
      finish(ended.status === "completed", asString(parseObject(ended.error).message, ""));
    }
  }

  return {
    get completed() { return terminal; },
    start(input) {
      stdin = input;
      input.once("close", () => disconnected.abort());
      request(1, "initialize", { clientInfo: { name: "paperclip_codex_local", version: "1" }, capabilities: { experimentalApi: true } });
    },
    receive(chunk) {
      if (terminal) return "";
      pending += chunk;
      if (!stdin) return "";
      // Only framed protocol messages enter the parser. Keep malformed or
      // unbounded output out of Paperclip's normal run logs.
      while (true) {
        const newline = pending.indexOf("\n");
        if (newline < 0 || terminal) break;
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        try { handle(parseObject(JSON.parse(line))); }
        catch { finish(false, "Invalid response from Codex App Server"); }
      }
      if (pending.length > 8 * 1024 * 1024) finish(false, "Codex App Server response is too large");
      return output.splice(0).map(row => JSON.stringify(row) + "\n").join("");
    },
  };
}
