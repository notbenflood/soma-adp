import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { execute } from "@soma-adp/adapter-codex-local/server";
import { cleanupGitHubOperationLaunchers } from "@soma-adp/adapter-utils/execution-target";
import { prepareHeartbeatGitHubLaunchers } from "../services/heartbeat-github-launchers.js";
import { createRuntimeToolsToken, verifyRuntimeToolsToken } from "../runtime-tools-token.js";

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

// A disposable Codex command applies the adapter's actual shell policy, then
// runs both managed launchers. It does not call a model or a real GitHub account.
const codexFixture = `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
require('node:fs').readFileSync(0, 'utf8');
const prefix = 'shell_environment_policy.include_only=';
const policy = process.argv.find(arg => arg.startsWith(prefix));
const keys = JSON.parse(policy.slice(prefix.length));
const env = Object.fromEntries(keys.filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
const results = [];
for (const name of ['gh', 'git']) {
  const child = spawnSync('/bin/sh', ['-c', name + ' fixture-repository'], { env, encoding: 'utf8' });
  process.stderr.write(child.stderr || '');
  if (child.status !== 0) process.exit(child.status || 1);
  results.push(JSON.parse(child.stdout));
}
console.log(JSON.stringify({ type: 'thread.started', thread_id: 'fixture-thread' }));
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(results) } }));
console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }));
`;

// Report only predicates, never credential values. Both binaries require the
// same broker-selected dummy credential and receive the selected repository.
const operationFixture = `#!/usr/bin/env node
console.log(JSON.stringify({
  managed: process.env.GH_TOKEN === 'fixture-managed-credential',
  repository: process.argv[2],
  ambient: ['GH_TOKEN', 'GITHUB_TOKEN'].some(key => process.env[key] === 'fixture-ambient-credential'),
  unrelated: Boolean(process.env.HOST_PRIVATE_TOKEN || process.env.PAPERCLIP_NATIVE_MCP_TOKEN || process.env.OPENAI_API_KEY),
  hostConfig: process.env.GIT_CONFIG_GLOBAL !== '/dev/null',
}));
`;

describe("Direct Codex managed GitHub shell delivery", () => {
  it.each([
    ["authorized", false], ["authorized", true], ["missing", false],
    ["expired", false], ["cross-run", false], ["ineligible", false], ["ambient-only", false],
  ] as const)("runs %s with resumed=%s without ambient credentials", async (mode, resumed) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "codex-managed-github-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const home = path.join(root, "codex-home");
    const bin = path.join(root, "bin");
    const workspace = path.join(root, "workspace");
    for (const dir of [home, bin, workspace]) await mkdir(dir);
    await writeFile(path.join(home, "auth.json"), '{"OPENAI_API_KEY":"fixture-provider-credential"}');
    const command = path.join(bin, "codex");
    await writeFile(command, codexFixture, { mode: 0o700 });
    for (const name of ["gh", "git"]) await writeFile(path.join(bin, name), operationFixture, { mode: 0o700 });
    vi.stubEnv("CODEX_HOME", home);
    vi.stubEnv("SOMA_ADP_HOME", path.join(root, "soma-home"));
    vi.stubEnv("SOMA_ADP_AGENT_JWT_SECRET", "fixture-signing-secret");
    vi.stubEnv("HOST_PRIVATE_TOKEN", "fixture-unrelated-secret");
    vi.stubEnv("GH_TOKEN", "fixture-ambient-credential");
    vi.stubEnv("GITHUB_TOKEN", "fixture-ambient-credential");
    const runId = `fixture-${path.basename(root)}`;
    const claims = { agentId: "fixture-agent", companyId: "fixture-company", runId,
      responsibleUserId: "fixture-owner", scope: "github_credentials" as const };
    // Use the real signer/verifier; only live eligibility and credential lookup
    // are simulated here. The operation-credentials suite covers those owners.
    if (mode === "expired") vi.spyOn(Date, "now").mockReturnValue(Date.now() - 31 * 86400_000);
    const capability = createRuntimeToolsToken({ ...claims, ...(mode === "cross-run" ? { runId: "other-run" } : {}) })!.token;
    vi.restoreAllMocks();
    vi.stubEnv("PAPERCLIP_GITHUB_BROKER_TOKEN", capability);
    let requests = 0;
    let rejected = 0;
    const broker = createServer((req, res) => {
      requests++;
      const token = req.headers["x-paperclip-github-capability"];
      const verified = typeof token === "string" ? verifyRuntimeToolsToken(token, "github_credentials") : null;
      res.setHeader("content-type", "application/json");
      if (req.url !== "/runtime-tools/github/credentials" || req.method !== "POST" || !verified ||
          verified.run_id !== runId || verified.sub !== claims.agentId || verified.company_id !== claims.companyId) {
        rejected++;
        res.writeHead(403).end('{}');
      } else {
        res.end(JSON.stringify(mode === "ineligible"
          ? { status: "unavailable", reason: "Fixture run has no eligible grant", env: {} }
          : { status: "available", env: { GH_TOKEN: "fixture-managed-credential" } }));
      }
    });
    await new Promise<void>(resolve => broker.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>(resolve => broker.close(() => resolve())));
    const url = `http://127.0.0.1:${(broker.address() as { port: number }).port}`;
    const prepared = await prepareHeartbeatGitHubLaunchers({
      native: false, githubConfigured: true, agentId: claims.agentId, runId, target: null, cwd: workspace,
      env: { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, CODEX_HOME: home, HOME: root,
        PAPERCLIP_NATIVE_MCP_TOKEN: "fixture-native-secret", OPENAI_API_KEY: "fixture-provider-credential" },
      brokerUrl: url, createBrokerToken: () => mode === "missing" || mode === "ambient-only" ? "" : capability,
    });
    cleanups.push(() => cleanupGitHubOperationLaunchers(prepared.cleanupLocation!));
    if (mode === "ambient-only") delete prepared.env.PAPERCLIP_GITHUB_BROKER_TOKEN;
    const logs: string[] = [];
    const metadata: unknown[] = [];
    const result = await execute({
      runId, agent: { id: claims.agentId, companyId: claims.companyId, name: "Fixture", adapterType: "codex_local", adapterConfig: {} },
      runtime: { sessionId: resumed ? "fixture-thread" : null,
        sessionParams: resumed ? { sessionId: "fixture-thread", cwd: workspace, codexHome: home } : null,
        sessionDisplayId: null, taskKey: null },
      config: { engine: "cli", command, cwd: workspace, env: prepared.env },
      context: {}, authToken: "fixture-run-api-key",
      onLog: async (_stream, chunk) => { logs.push(chunk); },
      onMeta: async meta => { metadata.push(meta); },
    });
    expect(result.exitCode).toBe(0);
    const item = logs.join("").split("\n").filter(Boolean).flatMap(line => {
      try { const event = JSON.parse(line); return event.item?.type === "agent_message" ? [JSON.parse(event.item.text)] : []; }
      catch { return []; }
    }).at(-1);
    expect(item).toEqual(["gh", "git"].map(() => ({ managed: mode === "authorized", repository: "fixture-repository",
      ambient: false, unrelated: false, hostConfig: false })));
    expect(requests).toBe(mode === "missing" || mode === "ambient-only" ? 0 : 2);
    expect(rejected).toBe(mode === "expired" || mode === "cross-run" ? 2 : 0);
    const visible = JSON.stringify({ logs, metadata, result });
    for (const secret of [capability, "fixture-managed-credential", "fixture-ambient-credential", "fixture-unrelated-secret",
      "fixture-native-secret", "fixture-provider-credential", "fixture-run-api-key"]) expect(visible.includes(secret)).toBe(false);
    for (const name of await readdir(prepared.env.PAPERCLIP_GITHUB_LAUNCHER_DIR)) {
      if (name === "gh-config") continue;
      expect((await readFile(path.join(prepared.env.PAPERCLIP_GITHUB_LAUNCHER_DIR, name), "utf8")).includes(capability)).toBe(false);
    }
    if (resumed) expect(JSON.stringify(metadata)).toContain("resume");
  }, 30_000);
});
