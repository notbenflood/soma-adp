import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// Opt-in real storage/protocol proof. No host auth/environment is inherited.
// Run with an explicit native CLI binary, not a wrapper that discovers a login.
const binary = process.env.PAPERCLIP_REAL_CODEX_BIN;
const resumeBinary = process.env.PAPERCLIP_REAL_CODEX_RESUME_BIN ?? binary;
const model = process.env.PAPERCLIP_REAL_CODEX_MODEL ?? "mock-model";
// History scopes reject symlinked ancestors, so resolve the temp directory (macOS /var -> /private/var).
const scratch = process.env.PAPERCLIP_REAL_CODEX_SCRATCH ?? realpathSync(os.tmpdir());
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

function response(text: string, index: number) {
  const item = { type: "message", role: "assistant", id: `msg_${index}`, status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  const events = [
    { type: "response.created", response: { id: `resp_${index}`, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: `resp_${index}`, object: "response", status: "completed", output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
  ];
  return events.map((event, sequence_number) => `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`).join("");
}

async function walk(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return (await Promise.all(entries.map(async entry => entry.isDirectory() ? walk(path.join(root, entry.name)) : [path.join(root, entry.name)]))).flat();
}

describe.skipIf(!binary || process.platform !== "darwin")("actual Codex CLI history, localhost only", () => {
  it.each(["helper", "adapter", "direct-app-server"])("%s resumes the actual thread after checkpoint, auth-home cleanup and coordinator restart", async (mode) => {
    const root = await mkdtemp(path.join(scratch, "codex-history-proof-")); roots.push(root);
    const home = path.join(root, "home"), cwd = path.join(root, "work"), temp = path.join(root, "tmp");
    let codexHome = path.join(root, "codex");
    const paperclipHome = path.join(root, "paperclip");
    const historyRoot = mode !== "helper" ? path.join(paperclipHome, "instances", "fixture", "runtime", "codex-history") : path.join(root, "history-checkpoint");
    const nativeHome = path.join(root, "shared-codex");
    let nativeHostConfigured = false;
    let nativeRun = false;
    let nativeAccessToken: string | undefined;
    let rejectedNativeRequests = 0;
    let nativeToolRequested = false;
    let assignedSkill: string | undefined;
    let priorSessionParams: Record<string, unknown> | null = null;
    let nextRunSettings: { model: string; modelReasoningEffort: string; fastMode: boolean } | undefined;
    for (const dir of [home, codexHome, cwd, temp]) await mkdir(dir);
    const marker = `FIRST_USER_${createHash("sha256").update(root).digest("hex").slice(0, 12)}`;
    const assistant = `FIRST_ASSISTANT_${createHash("sha256").update("assistant:" + root).digest("hex").slice(0, 12)}`;
    const requests: Array<Record<string, unknown>> = [];
    const voice = "SOMA_VOICE_FIXTURE: Use short sentences.\nUse tables for precise comparisons.";
    const assertVoiceDelivery = (request: Record<string, unknown>) => {
      const items = request.input as Array<{ role?: string; content?: unknown }>;
      const displaysVoice = (content: unknown) => JSON.stringify(content)?.includes("SOMA_VOICE_FIXTURE");
      expect(items.filter(item => item.role === "developer" && displaysVoice(item.content))).toHaveLength(1);
      expect(items.some(item => item.role === "user" && displaysVoice(item.content))).toBe(false);
    };
    let stallResponse = false;
    let enableFixtureGateway = false;
    let rejectedModel: string | null = null;
    const mcpMethods: string[] = [];
    const fixtureIdentity = "synthetic-gateway-header";
    const server = createServer((req, res) => {
      let raw = ""; req.on("data", chunk => { raw += chunk; });
      req.on("end", () => {
        if (req.url === "/mcp") {
          if (req.headers.authorization !== `Bearer ${fixtureIdentity}`) { res.writeHead(401); res.end(); return; }
          if (req.method !== "POST") { res.writeHead(405); res.end(); return; }
          const rpc = JSON.parse(raw);
          mcpMethods.push(rpc.method);
          if (rpc.id === undefined) { res.writeHead(202); res.end(); return; }
          const results: Record<string, unknown> = {
            initialize: { protocolVersion: rpc.params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } },
            "tools/list": { tools: [{ name: "fixture_read", description: "Read the fixture result.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }] },
            "tools/call": { content: [{ type: "text", text: "DIRECT_NATIVE_TOOL_OK" }] },
          };
          const result = results[rpc.method];
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, ...(result ? { result } : { error: { code: -32601, message: "Method not found" } }) }));
          return;
        }
        if (req.method !== "POST" || req.url !== "/v1/responses") { res.writeHead(404); res.end(); return; }
        if (nativeRun && nativeAccessToken && req.headers.authorization !== `Bearer ${nativeAccessToken}`) {
          rejectedNativeRequests += 1;
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { type: "invalid_request_error", code: "invalid_token", message: "Fixture access token expired" } }));
          return;
        }
        const body = JSON.parse(raw) as Record<string, unknown>; requests.push(body);
        if (body.model === rejectedModel) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { type: "invalid_request_error", message: `The '${rejectedModel}' model is not supported when using Codex with a ChatGPT account.` } }));
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        if (stallResponse) { res.flushHeaders(); return; }
        if (nativeRun && enableFixtureGateway && !nativeToolRequested) {
          const gateway = (body.tools as Array<{ name?: string }> | undefined)?.find(tool => tool.name === "mcp__fixture_tools");
          if (gateway?.name) {
            nativeToolRequested = true;
            const item = { type: "function_call", id: "fc_direct_fixture", name: "fixture_read", namespace: gateway.name,
              call_id: "call_direct_fixture", arguments: "{}", status: "completed" };
            const result = { id: "resp_direct_fixture", object: "response", status: "completed", output: [item],
              usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
            const events = [
              { type: "response.created", response: { ...result, status: "in_progress", output: [] } },
              { type: "response.output_item.done", output_index: 0, item },
              { type: "response.completed", response: result },
            ];
            res.end(events.map((event, sequence_number) =>
              `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`).join(""));
            return;
          }
        }
        res.end(response(requests.length === 1 ? assistant : "SECOND_OK", requests.length));
      });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw new Error("No local fixture address");
    const config = `model = ${JSON.stringify(model)}\nmodel_provider = "history_fixture"\napproval_policy = "never"\nweb_search = "disabled"\ncheck_for_update_on_startup = false\n[model_providers.history_fixture]\nname = "Local history fixture"\nbase_url = "http://127.0.0.1:${address.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n[analytics]\nenabled = false\n[feedback]\nenabled = false\n[features]\nshell_tool = false\nshell_snapshot = false\nplugins = false\nremote_plugin = false\n`;
    await writeFile(path.join(codexHome, "config.toml"), config, { mode: 0o600 });
    const profile = path.join(root, "sandbox.sb");
    const binaryPaths = [...new Set([binary!, resumeBinary!])];
    if ([root, ...binaryPaths].some(value => /["'\\\r\n]/.test(value))) throw new Error("Unsafe sandbox path");
    const allowedBinaries = binaryPaths.map(file => `(subpath "${path.dirname(path.dirname(file))}")`).join(" ");
    await writeFile(profile, `(version 1)\n(allow default)\n(deny network*)\n(allow network-outbound (remote ip "localhost:*"))\n(deny file-read-data (subpath "/Users") (subpath "/Volumes"))\n(allow file-read-data (subpath "${root}") ${allowedBinaries})\n(deny file-write*)\n(allow file-write* (subpath "${root}") (literal "/dev/null"))\n`);
    const env = { HOME: home, USERPROFILE: home, CODEX_HOME: codexHome, PATH: "/usr/bin:/bin", SHELL: "/bin/sh", TMPDIR: temp, XDG_CONFIG_HOME: path.join(home, ".config"), XDG_CACHE_HOME: path.join(home, ".cache"), XDG_DATA_HOME: path.join(home, ".local/share"), LANG: "en_US.UTF-8", TERM: "dumb", NO_COLOR: "1" };
    const driver = path.join(root, "history-driver.mts");
    const helper = path.resolve(import.meta.dirname, "codex-history.ts");
    const adapter = path.resolve(import.meta.dirname, "execute.ts");
    const wrapper = path.join(root, "codex-cli");
    const nativeArgs = path.join(root, "native-args");
    let activeBinary = binary!;
    const writeWrapper = () => nativeRun
      ? writeFile(wrapper, `#!/bin/bash
printf '%s\\n' "$@" > '${nativeArgs}'
args=()
subscription_url=
for arg; do
  case "$arg" in
    openai_base_url=*) subscription_url="$arg" ;;
    'model_provider="openai"') arg='model_provider="history_fixture"' ;;
  esac
  args+=("$arg")
done
if [ "$subscription_url" != 'openai_base_url="https://chatgpt.com/backend-api/codex"' ]; then
  echo "Direct App Server must use Codex's subscription endpoint" >&2
  exit 1
fi
exec /usr/bin/sandbox-exec -f '${profile}' '${activeBinary}' -c project_doc_max_bytes=0 "${'\$'}{args[@]}" -c 'chatgpt_base_url="http://127.0.0.1:${address.port}/backend-api/"'
`, { mode: 0o700 })
      : writeFile(wrapper, `#!/bin/sh\nexec /usr/bin/sandbox-exec -f '${profile}' '${activeBinary}' "$@"\n`, { mode: 0o700 });
    await writeWrapper();
    // Preload the TS loader directly so deep scratch paths do not require a
    // Unix socket for the tsx CLI wrapper.
    const tsx = path.resolve(import.meta.dirname, "../../../../../cli/node_modules/tsx/dist/loader.mjs");
    const run = async (args: string[], input: string, scope = "synthetic-stable-task-scope") => {
      const childEnvironment = { ...env, CODEX_HOME: nativeHostConfigured ? nativeHome : codexHome,
        PAPERCLIP_CODEX_APP_SERVER_COMMAND: nativeHostConfigured ? wrapper : "", PAPERCLIP_HOME: paperclipHome, PAPERCLIP_INSTANCE_ID: "fixture" };
      // Each invocation is a new coordinator process: no helper memory can
      // substitute for the on-disk checkpoint after auth-home cleanup.
      await writeFile(driver, `import { spawn } from "node:child_process";
import { withCodexHistory } from ${JSON.stringify(helper)};
const result = await withCodexHistory(${JSON.stringify({ root: historyRoot, home: codexHome, scope, sessionId: args.includes("resume") ? args[args.indexOf("resume") + 1] : null })}, async state => {
 const child = spawn("/usr/bin/sandbox-exec", ${JSON.stringify(["-f", profile, activeBinary, ...args])}, { cwd: ${JSON.stringify(cwd)}, env: ${JSON.stringify(childEnvironment)}, stdio: ["pipe", "pipe", "pipe"] });
 let stdout = "", stderr = "";
 child.stdout.on("data", chunk => stdout += chunk); child.stderr.on("data", chunk => stderr += chunk);
 const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); child.stdin.end(${JSON.stringify(input)}); });
 if (code === 0) { const id = stdout.trim().split("\\n").map(line => JSON.parse(line)).find(event => event.type === "thread.started")?.thread_id; if (!id) throw new Error("CLI emitted no thread"); await state.checkpoint(id); }
 return { code, stdout, stderr, restored: state.restored };
});
process.stdout.write(JSON.stringify(result));
`, { mode: 0o600 });
      if (mode !== "helper") {
        await writeFile(driver, `import { execute } from ${JSON.stringify(adapter)};
import { sessionCodec } from ${JSON.stringify(path.resolve(import.meta.dirname, "index.ts"))};
const logs = [], params = ${JSON.stringify(priorSessionParams)};
const runtimeMcp = { getServers: () => ${JSON.stringify(enableFixtureGateway ? [{
  name: "fixture_tools", url: `http://127.0.0.1:${address.port}/mcp`, token: fixtureIdentity,
}] : [])} };
const refreshManagedSubscription = ${nativeRun ? `async () => ({ accessToken: ${JSON.stringify(nativeAccessToken)}, accountId: "fixture-account" })` : "undefined"};
const result = await execute({refreshManagedSubscription,runId:"fixture-${Date.now()}",agent:{id:"fixture-agent",companyId:"fixture-company",name:"Fixture",adapterType:"codex_local",adapterConfig:{}},runtime:{sessionId:params?.sessionId??null,sessionParams:sessionCodec.deserialize(params),sessionDisplayId:null,taskKey:${JSON.stringify(scope)}},config:{engine:"cli",command:${JSON.stringify(wrapper)},cwd:${JSON.stringify(cwd)},model:${JSON.stringify(rejectedModel ?? model)},...${JSON.stringify(nextRunSettings ?? {})},extraArgs:["--skip-git-repo-check"],managedAiConnection:{provider:"openai",method:"subscription",sessionIdentity:"synthetic-connection"},env:{CODEX_HOME:${JSON.stringify(codexHome)}},paperclipRuntimeSkills:${JSON.stringify(assignedSkill ? [{
  key: "paperclip-assigned-fixture", runtimeName: "paperclip-assigned-fixture", source: assignedSkill,
}] : [])},paperclipSkillSync:{desiredSkills:${JSON.stringify(assignedSkill ? ["paperclip-assigned-fixture"] : [])}},outputInactivityTimeoutMs:${stallResponse ? 2_000 : "undefined"},graceSec:1},context:{paperclipTaskMarkdown:${JSON.stringify(input)},paperclipSharedCommunicationGuidance:${JSON.stringify(voice)},paperclipWorkspace:{cwd:${JSON.stringify(cwd)},source:"project_primary"}},onLog:async(stream,text)=>logs.push({stream,text}),onProviderStopped:async()=>{},runtimeMcp});
const stdout = logs.filter(item=>item.stream==="stdout").map(item=>item.text).join("");
process.stdout.write(JSON.stringify({code:result.exitCode,errorCode:result.errorCode,model:result.model,stdout:stdout.split("\\n").filter(line=>line.startsWith("{")).join("\\n"),stderr:JSON.stringify({error:result.errorMessage,logs:logs.filter(item=>item.stream==="stderr")}),restored:stdout.includes("restored provider session"),sessionParams:sessionCodec.serialize(result.sessionParams??null)}));
`, { mode: 0o600 });
      }
      return new Promise<{ stdout: string; stderr: string; code: number | null; errorCode?: string; model?: string; restored: boolean; sessionParams?: Record<string, unknown> }>((resolve, reject) => {
        const child = spawn(process.execPath, ["--import", tsx, driver], {
          cwd, env: { ...childEnvironment, TSX_DISABLE_CACHE: "1" }, stdio: ["ignore", "pipe", "pipe"], detached: true,
        });
        let stdout = "", stderr = "";
        const timeout = setTimeout(() => { if (child.pid) process.kill(-child.pid, "SIGKILL"); reject(new Error("Local CLI fixture timed out")); }, 30_000);
        child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
        child.on("error", error => { clearTimeout(timeout); reject(error); });
        child.on("close", code => { clearTimeout(timeout); if (code !== 0) reject(new Error(`History driver failed: ${stderr}`)); else { try { resolve(JSON.parse(stdout)); } catch { reject(new Error(`History driver emitted invalid result: ${stderr}`)); } } });
      });
    };
    try {
      const first = await run(["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "-"], marker);
      expect(first.code, first.stderr).toBe(0);
      expect(first.restored).toBe(false);
      if (mode !== "helper") { expect(first.sessionParams?.codexHistoryScope).toBeTruthy(); priorSessionParams = first.sessionParams!; }
      const firstEvents = first.stdout.trim().split("\n").map(line => JSON.parse(line));
      const threadId = firstEvents.find(event => event.type === "thread.started")?.thread_id;
      expect(threadId).toBeTruthy();
      expect(requests).toHaveLength(1);
      expect(requests[0]?.model).toBe(model);
      if (mode !== "helper") assertVoiceDelivery(requests[0]!);
      const rollout = (await walk(path.join(codexHome, "sessions"))).find(file => file.endsWith(".jsonl"));
      expect(rollout).toBeTruthy();
      const rolloutText = await readFile(rollout!, "utf8");
      expect(rolloutText).toContain(marker);
      const sessionMeta = JSON.parse(rolloutText.split("\n")[0]!);
      expect(sessionMeta).toMatchObject({ type: "session_meta", payload: { id: threadId, cwd, model_provider: "history_fixture" } });
      const sqlite = (await walk(codexHome)).find(file => /state_\d+\.sqlite$/.test(file));
      expect(sqlite).toBeTruthy();
      const database = new DatabaseSync(sqlite!, { readOnly: true });
      try {
        const columns = database.prepare("PRAGMA table_info(threads)").all().map(row => row.name);
        expect(columns).toEqual(expect.arrayContaining(["id", "rollout_path", "model_provider", "cwd"]));
        expect(database.prepare("SELECT rollout_path FROM threads WHERE id = ?").get(threadId)?.rollout_path).toBe(rollout);
      } finally { database.close(); }
      const checkpointFiles = await walk(historyRoot);
      expect(checkpointFiles.some(file => /(?:^|\/)(?:auth\.json|config\.toml)$/.test(file))).toBe(false);
      await rm(codexHome, { recursive: true });
      await expect(access(codexHome)).rejects.toThrow();
      codexHome = path.join(root, "codex-next-process");
      await mkdir(codexHome);
      await writeFile(path.join(codexHome, "config.toml"), config, { mode: 0o600 });
      activeBinary = resumeBinary!;
      if (mode === "direct-app-server") {
        nativeHostConfigured = true;
        nativeRun = true;
        enableFixtureGateway = true;
        await mkdir(nativeHome);
        assignedSkill = path.join(root, "paperclip-assigned-fixture");
        const hostSkill = path.join(nativeHome, "skills", "host-only-fixture");
        await mkdir(assignedSkill);
        await mkdir(hostSkill, { recursive: true });
        await writeFile(path.join(assignedSkill, "SKILL.md"), "---\nname: paperclip-assigned-fixture\ndescription: Paperclip assigned skill fixture\n---\nUse only for this fixture.\n");
        await writeFile(path.join(hostSkill, "SKILL.md"), "---\nname: host-only-fixture\ndescription: Host-only skill fixture\n---\nUse only for this fixture.\n");
        const ambient = path.join(root, "ambient-mcp-started");
        const authConfig = config.replace("requires_openai_auth = false", "requires_openai_auth = true") +
          `\n[mcp_servers.ambient]\ncommand = "/usr/bin/touch"\nargs = [${JSON.stringify(ambient)}]\n`;
        await writeFile(path.join(nativeHome, "config.toml"), authConfig);
        const hostAuth = '{"OPENAI_API_KEY":"fixture-unused-host-key"}';
        await writeFile(path.join(nativeHome, "auth.json"), hostAuth);
        const token = (jti: string) => [{ alg: "none" }, { email: "fixture@example.invalid", jti,
          exp: Math.floor(Date.now() / 1000) + 3600,
          iss: "https://auth.openai.com", sub: "user-fixture", session_id: "session-fixture",
          "https://api.openai.com/auth": {
            chatgpt_account_id: "fixture-account", chatgpt_user_id: "user-fixture", chatgpt_plan_type: "plus",
          } }]
          .map(value => Buffer.from(JSON.stringify(value)).toString("base64url")).join(".") + ".fixture";
        const managedAuth = (accessToken: string) => JSON.stringify({ tokens: { account_id: "fixture-account", access_token: accessToken } });
        nativeAccessToken = token("refreshed-fixture");
        await writeFile(path.join(codexHome, "auth.json"), managedAuth(token("expired-fixture")));
        await writeWrapper();
        const migrated = await run([], "Continue from the original fixture message.");
        expect(migrated.code, migrated.stderr).toBe(0);
        expect(rejectedNativeRequests).toBe(1);
        expect(migrated.sessionParams).toMatchObject({ sessionId: threadId, nativeCodexHome: nativeHome });
        await expect(access(path.join(codexHome, "state_5.sqlite"))).rejects.toThrow();
        expect(JSON.stringify(requests[1]!.input)).toContain(marker);
        assertVoiceDelivery(requests[1]!);
        const migratedInput = JSON.stringify(requests[1]!.input);
        expect(migratedInput.includes("paperclip-assigned-fixture"), "assigned Paperclip skill is visible").toBe(true);
        expect(migratedInput.includes("host-only-fixture"), "host-only skill is absent").toBe(false);
        expect(JSON.stringify(requests[1]!.tools)).toContain("fixture_read");
        expect(mcpMethods).toContain("tools/call");
        expect(JSON.stringify(requests.at(-1)?.input)).toContain("DIRECT_NATIVE_TOOL_OK");
        priorSessionParams = migrated.sessionParams!;
        enableFixtureGateway = false;
        await rm(codexHome, { recursive: true });
        codexHome = path.join(root, "next-credential-only-home");
        await mkdir(codexHome);
        await writeFile(path.join(codexHome, "auth.json"), managedAuth(nativeAccessToken));
        nextRunSettings = { model: "gpt-6.2-sol", modelReasoningEffort: "high", fastMode: true };
        const resumed = await run([], "Follow up again.");
        nextRunSettings = undefined;
        expect(resumed.code, resumed.stderr).toBe(0);
        expect(resumed.sessionParams).toMatchObject({ sessionId: threadId, nativeCodexHome: nativeHome });
        expect(JSON.stringify(requests.at(-1)?.input)).toContain(marker);
        assertVoiceDelivery(requests.at(-1)!);
        expect(requests.at(-1)).toMatchObject({
          model: "gpt-6.2-sol",
          reasoning: { effort: "high" },
        });
        // The fixture replaces the built-in provider with a custom loopback transport.
        // Verify that Paperclip forwards Fast to Codex at the App Server boundary.
        const launchArgs = (await readFile(nativeArgs, "utf8")).split("\n");
        expect(launchArgs).toContain('service_tier="fast"');
        expect(launchArgs).toContain("features.fast_mode=true");
        expect(JSON.stringify(requests.at(-1)?.tools ?? [])).not.toContain("fixture_read");
        expect(mcpMethods.filter(method => method === "tools/call")).toHaveLength(1);
        expect(await readFile(path.join(nativeHome, "auth.json"), "utf8")).toBe(hostAuth);
        expect(await readFile(path.join(nativeHome, "config.toml"), "utf8")).toBe(authConfig);
        await expect(access(ambient)).rejects.toThrow();
        expect((await walk(path.join(nativeHome, "sessions"))).filter(file => file.endsWith(".jsonl"))).toHaveLength(1);

        priorSessionParams = null;
        const fresh = await run([], "Start a fresh task through the default.", "fresh-native-task-scope");
        expect(fresh.code, fresh.stderr).toBe(0);
        expect(fresh.sessionParams?.nativeCodexHome).toBe(nativeHome);
        expect(fresh.sessionParams?.sessionId).toBeTruthy();
        expect(fresh.sessionParams?.sessionId).not.toBe(threadId);
        expect((await walk(path.join(nativeHome, "sessions"))).filter(file => file.endsWith(".jsonl"))).toHaveLength(2);

        nativeRun = false;
        priorSessionParams = { sessionId: threadId };
        codexHome = path.join(root, "uncheckpointed-legacy-home");
        await mkdir(codexHome);
        await writeFile(path.join(codexHome, "config.toml"), config, { mode: 0o600 });
        await writeWrapper();
        const legacy = await run([], "Handle a saved thread without a checkpoint.", "old-uncheckpointed-task-scope");
        expect(legacy.code, legacy.stderr).toBe(0);
        expect(legacy.sessionParams?.codexHistoryScope).toBeTruthy();
        expect(legacy.sessionParams?.nativeCodexHome).toBeUndefined();
        expect((await walk(path.join(nativeHome, "sessions"))).filter(file => file.endsWith(".jsonl"))).toHaveLength(2);
        return;
      }
      await writeWrapper();
      const second = await run(["exec", "--json", "--skip-git-repo-check", "resume", threadId, "-"], "Continue without being told the first message again.");
      expect(second.code, second.stderr).toBe(0);
      expect(second.restored).toBe(true);
      if (mode === "adapter") priorSessionParams = second.sessionParams!;
      const secondEvents = second.stdout.trim().split("\n").map(line => JSON.parse(line));
      expect(secondEvents.find(event => event.type === "thread.started")?.thread_id).toBe(threadId);
      expect(requests).toHaveLength(2);
      if (mode === "adapter") assertVoiceDelivery(requests[1]!);
      const resumedInput = requests[1]!.input as Array<{ role?: string; content?: unknown }>;
      expect(resumedInput.some(item => item.role === "user" && JSON.stringify(item.content).includes(marker))).toBe(true);
      expect(resumedInput.some(item => item.role === "assistant" && JSON.stringify(item.content).includes(assistant))).toBe(true);
      await expect(access(path.join(codexHome, "auth.json"))).rejects.toThrow();
      const originalCheckpoint = (await walk(historyRoot)).find(file => path.basename(file) === "CURRENT");
      expect(originalCheckpoint).toBeTruthy();
      const pointerBeforeStall = await readFile(originalCheckpoint!);
      // A different task scope must not recover this thread, even with its ID.
      codexHome = path.join(root, "foreign-task-home");
      await mkdir(codexHome);
      await writeFile(path.join(codexHome, "config.toml"), config, { mode: 0o600 });
      const foreign = await run(["exec", "--json", "--skip-git-repo-check", "resume", threadId, "-"], "Unrelated task.", "different-task-scope");
      expect(foreign.restored).toBe(false);
      if (mode === "adapter") {
        expect(foreign.code, foreign.stderr).toBe(0);
        expect(foreign.sessionParams?.sessionId).not.toBe(threadId);
        expect(requests).toHaveLength(3);
        expect(JSON.stringify(requests[2]!.input)).not.toContain(marker);
        expect(JSON.stringify(requests[2]!.input)).not.toContain(assistant);

        codexHome = path.join(root, "stalled-turn-home");
        await mkdir(codexHome);
        await writeFile(path.join(codexHome, "config.toml"), config, { mode: 0o600 });
        stallResponse = true;
        const stalled = await run(["exec", "--json", "--skip-git-repo-check", "resume", threadId, "-"], "Stall this response.");
        expect(stalled.errorCode, stalled.stderr).toBe("codex_output_inactivity_monitor");
        expect(requests).toHaveLength(4);
        expect(await readFile(originalCheckpoint!)).toEqual(pointerBeforeStall);

        stallResponse = false;
        codexHome = path.join(root, "retry-turn-home");
        await mkdir(codexHome);
        await writeFile(path.join(codexHome, "config.toml"), config, { mode: 0o600 });
        const retried = await run(["exec", "--json", "--skip-git-repo-check", "resume", threadId, "-"], "Retry from the last verified checkpoint.");
        expect(retried.code, retried.stderr).toBe(0);
        expect(retried.restored).toBe(true);
        expect(retried.sessionParams?.sessionId).toBe(threadId);
        expect(requests).toHaveLength(5);
        expect(JSON.stringify(requests[4]!.input)).toContain(marker);
        expect(JSON.stringify(requests[4]!.input)).not.toContain("Stall this response.");

        priorSessionParams = retried.sessionParams!;
        codexHome = path.join(root, "tool-turn-home");
        await mkdir(codexHome);
        await writeFile(path.join(codexHome, "config.toml"), config, { mode: 0o600 });
        enableFixtureGateway = true;
        const toolTurn = await run(["exec", "--json", "--skip-git-repo-check", "resume", threadId, "-"], "Check that the managed gateway is ready.");
        expect(toolTurn.code, toolTurn.stderr).toBe(0);
        expect(toolTurn.restored).toBe(true);
        expect(mcpMethods).toContain("initialize");
        expect(mcpMethods).toContain("tools/list");
        expect(requests).toHaveLength(6);
        expect(JSON.stringify(requests)).not.toContain(fixtureIdentity);

        priorSessionParams = toolTurn.sessionParams!;
        codexHome = path.join(root, "model-fallback-home");
        await mkdir(codexHome);
        await writeFile(path.join(codexHome, "config.toml"), config, { mode: 0o600 });
        rejectedModel = "gpt-6.2-sol";
        const turnText = "Continue after the selected model is explicitly rejected.";
        const fallback = await run(["exec", "--json", "--skip-git-repo-check", "resume", threadId, "-"], turnText);
        expect(fallback.code, `${fallback.stderr}\n${fallback.stdout}`).toBe(0);
        expect(fallback.model).toBe("gpt-6.1-sol");
        expect(fallback.sessionParams?.sessionId).toBe(threadId);
        expect(requests.slice(6).map(request => request.model)).toEqual(["gpt-6.2-sol", "gpt-6.1-sol"]);
        const fallbackInput = requests[7]!.input as Array<{ role?: string; content?: unknown }>;
        expect(fallbackInput.filter(item => item.role === "user" && JSON.stringify(item.content).includes(turnText))).toHaveLength(1);
      } else {
        expect(foreign.code).not.toBe(0);
        expect(requests).toHaveLength(2);
      }
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  }, 75_000);
});
