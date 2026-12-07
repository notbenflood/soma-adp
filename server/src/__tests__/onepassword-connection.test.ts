import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { ConnectToolAppResult } from "@paperclipai/shared";
import {
  agents, companies, companyMemberships, createDb, heartbeatRuns, issues,
  connectionGrants, projects, toolAccessAuditEvents, toolActionRequests, toolApplications, toolCatalogEntries,
  toolConnectionInstalls, toolConnections, toolInvocations, toolProfileBindings,
  toolPolicies, toolProfileEntries, toolProfiles, toolStdioCommandTemplates,
} from "@paperclipai/db";
import { buildPaperclipRuntimeMcpServers } from "../services/heartbeat/run-preparation.js";
import { errorHandler } from "../middleware/index.js";
import { toolAccessRoutes } from "../routes/tool-access.js";
import { resolveNativeRuntimeMcpSnapshot } from "../services/native-runtime/runtime-context.js";
import { createToolGatewayService } from "../services/tool-gateway.js";
import { createLocalStdioProjectScope } from "../services/connectors/onepassword/project-credentials.js";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

const fixture = vi.hoisted(() => ({
  vaultId: "a".repeat(26),
  itemId: "b".repeat(26),
  canary: "synthetic-private-field-1password",
  list: vi.fn(),
  get: vi.fn(),
}));

vi.mock("@1password/sdk", () => ({
  createClient: async () => ({ items: { list: fixture.list, get: fixture.get } }),
}));

vi.mock("node:worker_threads", async importOriginal => {
  const actual = await importOriginal<typeof import("node:worker_threads")>();
  const { EventEmitter } = await import("node:events");
  return {
    ...actual,
    Worker: class extends EventEmitter {
      stdout = { resume() {} };
      stderr = { resume() {} };
      constructor(_url: unknown, options: { workerData: {
        token: string; tool: string; parameters: unknown; mode?: string; vaultId: string;
        fields: Parameters<typeof import("../services/connectors/onepassword/sdk.js").readOnePasswordFields>[2];
      } }) {
        super();
        const { token, tool, parameters, mode, vaultId, fields } = options.workerData;
        void import("../services/connectors/onepassword/sdk.js")
          .then(({ executeOnePasswordSdk, readOnePasswordFields }) => mode === "project_fields"
            ? readOnePasswordFields(token, vaultId, fields)
            : executeOnePasswordSdk(token, tool, parameters))
          .then(result => this.emit("message", { result }), error => this.emit("error", error));
      }
      async terminate() { return 0; }
    },
  };
});

let temp: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: ReturnType<typeof createDb>;
beforeAll(async () => {
  vi.stubEnv("PAPERCLIP_API_URL", "http://127.0.0.1:3100");
  temp = await startEmbeddedPostgresTestDatabase("onepassword-connector-");
  db = createDb(temp.connectionString);
}, 60_000);
afterAll(async () => {
  await db?.$client.end();
  await temp?.cleanup();
  vi.unstubAllEnvs();
});

it("admits an owner tool only in the current assigned task project", async () => {
  const [company] = await db.insert(companies).values({ name: "Scoped local tools fixture", issuePrefix: "SLT" }).returning();
  const companyId = company!.id;
  const [project, other] = await db.insert(projects).values([{ companyId, name: "Owner" }, { companyId, name: "Other" }]).returning();
  const projectId = project!.id;
  const [agent] = await db.insert(agents).values({ companyId, name: "Fixture agent", role: "engineer", adapterType: "process" }).returning();
  const agentId = agent!.id;
  const [issue] = await db.insert(issues).values({ companyId, projectId, title: "Scoped tool", assigneeAgentId: agentId }).returning();
  const issueId = issue!.id;
  const [run] = await db.insert(heartbeatRuns).values({ companyId, agentId, issueId,
    scopeKind: "issue", invocationSource: "automation", status: "running", contextSnapshot: { issueId, projectId } }).returning();
  const configDir = await mkdtemp(join(tmpdir(), "owner-tool-scope-"));
  const configPath = join(configDir, "config.json");
  const originalConfig = process.env.PAPERCLIP_CONFIG;
  try {
    await writeFile(configPath, JSON.stringify({
      $meta: { version: 1, updatedAt: new Date().toISOString(), source: "configure" },
      server: {}, database: {}, logging: { mode: "file" },
      secrets: { localStdioProjectScopes: { [companyId]: { "owner-tool": projectId } } },
    }));
    process.env.PAPERCLIP_CONFIG = configPath;
    const { check: checkScope } = createLocalStdioProjectScope(db);
    const context = { companyId, projectId, agentId, issueId, runId: run!.id };
    await expect(checkScope(context, "other-tool")).resolves.toBeNull();
    await expect(checkScope({ ...context, projectId: null }, "owner-tool")).rejects.toMatchObject({ status: 403 });
    await expect(checkScope({ ...context, projectId: other!.id }, "owner-tool")).rejects.toMatchObject({ status: 403 });
    const revalidate = await checkScope(context, "owner-tool");
    expect(revalidate).toBeTypeOf("function");
    for (const status of ["done", "cancelled"] as const) {
      await db.update(issues).set({ status }).where(eq(issues.id, issueId));
      await expect(checkScope(context, "owner-tool")).rejects.toMatchObject({ status: 403 });
      await expect(revalidate!()).rejects.toMatchObject({ status: 403 });
    }
    await db.update(issues).set({ status: "todo" }).where(eq(issues.id, issueId));
    await db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, run!.id));
    await expect(revalidate!()).rejects.toMatchObject({ status: 403 });
    const approved = await checkScope({ ...context, approvedInvocationId: randomUUID() }, "owner-tool");
    expect(approved).toBeTypeOf("function");
    await db.update(issues).set({ status: "done" }).where(eq(issues.id, issueId));
    await expect(approved!()).rejects.toMatchObject({ status: 403 });
    await db.update(issues).set({ status: "todo" }).where(eq(issues.id, issueId));
    await db.update(heartbeatRuns).set({ status: "running" }).where(eq(heartbeatRuns.id, run!.id));
    await db.update(issues).set({ projectId: other!.id }).where(eq(issues.id, issueId));
    await expect(revalidate!()).rejects.toMatchObject({ status: 403 });
  } finally {
    if (originalConfig === undefined) delete process.env.PAPERCLIP_CONFIG;
    else process.env.PAPERCLIP_CONFIG = originalConfig;
    await rm(configDir, { recursive: true, force: true });
  }
});

async function connectorFixture(issuePrefix: string) {
  fixture.list.mockClear();
  fixture.list.mockResolvedValue([{
    id: fixture.itemId, title: fixture.canary, notes: fixture.canary,
    fields: [{ value: fixture.canary }], urls: [fixture.canary],
  }]);
  const actor = { actorType: "user" as const, actorId: "onepassword-fixture-owner" };
  const credential = `ops_${Buffer.from(JSON.stringify({ signInAddress: "fixture.1password.com" })).toString("base64url")}`;
  const [company] = await db.insert(companies).values({ name: "Fixture company", issuePrefix }).returning();
  await db.insert(companyMemberships).values({ companyId: company!.id, principalType: "user", principalId: actor.actorId, membershipRole: "admin", status: "active" });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = { type: "board", source: "session", userId: actor.actorId, companyIds: [company!.id],
      memberships: [{ companyId: company!.id, membershipRole: "admin", status: "active" }] };
    next();
  });
  app.use("/api", toolAccessRoutes(db, { deploymentMode: "authenticated", paperclipCloudConnector: null }));
  app.use(errorHandler);
  const toolsPath = `/api/companies/${company!.id}/tools`;
  const gallery = await request(app).get(`${toolsPath}/gallery`).expect(200);
  expect(gallery.body.apps.map((entry: { slug: string }) => entry.slug)).toContain("1password");
  const setup = {
    galleryKey: "1password", connectionMethodKey: "service-account", grantKind: "user",
    configValues: { vaultId: fixture.vaultId }, credentialValues: { "credentials.authorization": credential },
  };
  await request(app).post(`${toolsPath}/apps/connect`).send({ ...setup, configValues: { vaultId: "invalid" } }).expect(400);
  expect(fixture.list).not.toHaveBeenCalled();
  const connectedResponse = await request(app).post(`${toolsPath}/apps/connect`).send(setup).expect(201);
  const connected: ConnectToolAppResult = connectedResponse.body;
  expect(connected.catalog.map(entry => entry.toolName)).toEqual(["onepassword_list_items"]);
  return { actor, credential, company: company!, app, toolsPath, connected };
}

it("admits the scoped metadata tool and keeps private provider fields out of responses and persisted history", async () => {
  const { actor, credential, company, app, toolsPath, connected } = await connectorFixture("OPFIX");
  const [agent] = await db.insert(agents).values({ companyId: company!.id, name: "Fixture agent", role: "engineer", adapterType: "process" }).returning();
  await request(app).post(`${toolsPath}/apps/${connected.connectionId}/finish`).send({
    enabledCatalogEntryIds: connected.catalog.map(entry => entry.id), askFirstCatalogEntryIds: [], access: { agentIds: [agent!.id] },
  }).expect(200);
  await db.insert(toolConnectionInstalls).values({ companyId: company!.id, connectionId: connected.connectionId, targetType: "agent", targetId: agent!.id }).onConflictDoNothing();
  const [issue] = await db.insert(issues).values({ companyId: company!.id, title: "Metadata pilot fixture", assigneeAgentId: agent!.id }).returning();
  const [run] = await db.insert(heartbeatRuns).values({ companyId: company!.id, agentId: agent!.id, issueId: issue!.id,
    scopeKind: "issue", invocationSource: "on_demand", status: "running", responsibleUserId: actor.actorId, contextSnapshot: { issueId: issue!.id } }).returning();
  const gateway = createToolGatewayService(db);
  const snapshot = await resolveNativeRuntimeMcpSnapshot({ db, agent: agent!, runId: run!.id });
  const servers = await buildPaperclipRuntimeMcpServers({ db, agent: agent!, runId: run!.id, expectedAssignmentDigest: snapshot.digest });
  expect(servers).toHaveLength(1);
  const gatewayPublicId = new URL(servers[0]!.url).pathname.split("/").at(-1)!;
  const bearerToken = servers[0]!.token!;
  const tools = await gateway.listToolsForNamedGateway({ gatewayPublicId, bearerToken });
  expect(tools.map(tool => tool.upstreamToolName)).toEqual(["onepassword_list_items"]);
  const name = tools[0]!.name;
  const call = (tool: string, parameters: unknown) => gateway.executeTool({ sessionToken: bearerToken, gatewayPublicId, tool, parameters: parameters as Record<string, unknown>, idempotencyKey: randomUUID() });
  const result = await call(name, { vaultId: fixture.vaultId });
  expect(result.result).toMatchObject({ data: { structuredContent: [{ id: fixture.itemId }] } });
  expect(JSON.stringify(result)).not.toContain(fixture.canary);
  expect(JSON.stringify(result)).not.toContain(credential);

  const calls = fixture.list.mock.calls.length;
  await expect(call(name, { vaultId: "c".repeat(26) })).rejects.toThrow();
  for (const action of ["list_vaults", "get_item", "resolve_secret", "create_item", "update_item", "archive_item", "delete_item"]) {
    await expect(call(name.replace("list-items", action.replaceAll("_", "-")), { vaultId: fixture.vaultId })).rejects.toThrow();
  }
  expect(fixture.list).toHaveBeenCalledTimes(calls);
  expect(fixture.list.mock.calls.every(([id]) => id === fixture.vaultId)).toBe(true);

  const invocations = await db.select().from(toolInvocations).where(eq(toolInvocations.runId, run!.id));
  const audit = await db.select().from(toolAccessAuditEvents).where(eq(toolAccessAuditEvents.companyId, company!.id));
  expect(invocations.some(invocation => invocation.resultHash !== null)).toBe(true);
  const history = JSON.stringify({ invocations, audit });
  expect(history).not.toContain(fixture.canary);
  expect(history).not.toContain(credential);
}, 30_000);

it("delivers the current field only to the approved tool and fails closed across project runs", async () => {
  const { actor, credential, company, connected, app: setupApp, toolsPath } = await connectorFixture("OPRUN");
  await request(setupApp).post(`${toolsPath}/apps/${connected.connectionId}/finish`).send({
    enabledCatalogEntryIds: connected.catalog.map(entry => entry.id), askFirstCatalogEntryIds: [], access: { agentIds: [] },
  }).expect(200);
  const companyId = company.id;
  const [grant] = await db.select().from(connectionGrants).where(eq(connectionGrants.connectionId, connected.connectionId));
  expect(grant?.kind).toBe("user");
  const [agent] = await db.insert(agents).values({ companyId, name: "Project fixture agent", role: "engineer", adapterType: "process" }).returning();
  const [birch, quartz, unbound] = await db.insert(projects).values([
    { companyId, name: "Project Birch fixture" }, { companyId, name: "Project Quartz fixture" }, { companyId, name: "Unbound fixture" },
  ]).returning();
  const [app] = await db.insert(toolApplications).values({ companyId, applicationKey: "project-test", name: "Project fixture tool", type: "mcp_stdio" }).returning();
  const templateKey = "test.project-credential";
  const operation = { name: "check", title: "Check credential", description: "Check credential", inputSchema: { type: "object", additionalProperties: false } };
  await db.insert(toolStdioCommandTemplates).values({
    companyId, templateKey, name: "Approved test tool", command: process.execPath, envKeys: ["SERVICE_TOKEN"], tools: [operation],
    args: ["-e", `
      require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
        const message = JSON.parse(line);
        const value = process.env.SERVICE_TOKEN;
        const result = message.method === "initialize" ? { protocolVersion: "2024-11-05", capabilities: {} }
          : { content: [], structuredContent: { revision: value?.split("-").at(-1), echoed: value, [value]: true,
              hasBootstrap: !!process.env.OP_SERVICE_ACCOUNT_TOKEN, hasSelection: !!message.params?.arguments?.paperclipCredentials } };
        if (message.id) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
      });`],
  });
  const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: app!.id,
    name: "Project test tool", uid: "test/project-credential", transport: "local_stdio", status: "active", enabled: true, healthStatus: "ok",
    credentialPolicy: "shared", config: { templateId: templateKey }, transportConfig: { templateId: templateKey },
  }).returning();
  await db.insert(toolConnectionInstalls).values({ companyId, connectionId: connection!.id, targetType: "company", targetId: companyId });
  await db.insert(connectionGrants).values({ companyId, connectionId: connection!.id, kind: "organization", status: "active", isDefault: true });
  await db.insert(toolCatalogEntries).values({ companyId, applicationId: app!.id, connectionId: connection!.id,
    entryKind: "tool", ...operation, toolName: operation.name, status: "active", versionHash: randomUUID(), riskLevel: "read",
  });
  const [profile] = await db.insert(toolProfiles).values({ companyId, profileKey: "fixture-project-tool", name: "Fixture tool access", defaultAction: "deny" }).returning();
  await db.insert(toolProfileBindings).values({ companyId, profileId: profile!.id, targetType: "agent", targetId: agent!.id });
  await db.insert(toolProfileEntries).values({ companyId, profileId: profile!.id, selectorType: "connection", effect: "include", connectionId: connection!.id });

  const secondVault = "c".repeat(26);
  const thirdVault = "d".repeat(26);
  const firstValue = "fixture-only-project-credential-v1";
  const secondValue = "fixture-only-project-credential-v2";
  const otherValue = "fixture-only-project-credential-v3";
  const sharedValue = "fixture-only-project-credential-shared";
  let current = firstValue;
  fixture.get.mockReset().mockImplementation(async (vaultId: string, id: string) => ({ id, vaultId, fields: [
    { id: "production", value: vaultId === fixture.vaultId ? current : vaultId === secondVault ? otherValue : sharedValue },
    { id: "test", value: fixture.canary },
  ] }));
  const originalConfig = process.env.PAPERCLIP_CONFIG;
  const configDir = await mkdtemp(join(tmpdir(), "paperclip-onepassword-config-"));
  try {
    const configPath = join(configDir, "config.json");
    const production = { name: "Production", itemId: fixture.itemId, fieldId: "production" };
    const vault = (name: string, vaultId: string, fields = [production]) => ({ name, vaultId, fields: { SERVICE_TOKEN: fields } });
    const onePassword = [{
      companyId, grantId: grant!.id, shared: vault("Shared", thirdVault), toolTemplates: [templateKey],
      projects: {
        [birch!.id]: vault("Project Birch", fixture.vaultId, [production, { ...production, name: "Test", fieldId: "test" }]),
        [quartz!.id]: vault("Project Quartz", secondVault),
      },
    }];
    await writeFile(configPath, JSON.stringify({
      $meta: { version: 1, updatedAt: new Date().toISOString(), source: "configure" },
      server: {}, database: {}, logging: { mode: "file" }, secrets: { onePassword },
    }));
    process.env.PAPERCLIP_CONFIG = configPath;
    const gateway = createToolGatewayService(db, { toolActionSigningSecret: "fixture-only-project-scope-approval-signing-secret" });
    async function start(projectId: string | null, projectCredentialSelection = true, existingIssue?: typeof issues.$inferSelect) {
      const issue = existingIssue ?? (await db.insert(issues).values({ companyId, projectId, title: "Credential pilot fixture", assigneeAgentId: agent!.id }).returning())[0]!;
      const [run] = await db.insert(heartbeatRuns).values({ companyId, agentId: agent!.id, issueId: issue!.id,
        scopeKind: "issue", invocationSource: "automation", status: "running", contextSnapshot: { issueId: issue!.id, projectId } }).returning();
      const snapshot = await resolveNativeRuntimeMcpSnapshot({ db, agent: agent!, runId: run!.id });
      const servers = await buildPaperclipRuntimeMcpServers({ db, agent: agent!, runId: run!.id, expectedAssignmentDigest: snapshot.digest });
      expect(servers).toHaveLength(1);
      const gatewayPublicId = new URL(servers[0]!.url).pathname.split("/").at(-1)!;
      const tool = `mcp.project-test-${connection!.id.slice(0, 8)}:check`;
      const descriptor = (await gateway.listToolsForNamedGateway({ gatewayPublicId, bearerToken: servers[0]!.token! })).find((row) => row.name === tool);
      expect(descriptor).toBeDefined();
      if (projectCredentialSelection) expect(descriptor?.parametersSchema).toHaveProperty("properties.paperclipCredentials");
      else expect(descriptor?.parametersSchema).not.toHaveProperty("properties.paperclipCredentials");
      return { issue, runId: run!.id, call: (vault?: string, name?: string) => gateway.executeTool({
        sessionToken: servers[0]!.token!, gatewayPublicId, tool, idempotencyKey: randomUUID(),
        parameters: vault ? { paperclipCredentials: { SERVICE_TOKEN: { vault, name } } } : {},
      }) };
    }
    const birchRun = await start(birch!.id);
    const assertRead = async (run: Awaited<ReturnType<typeof start>>, revision: string, vault?: string, name?: string) => {
      const result = await run.call(vault, name);
      expect(result.result).toMatchObject({ data: { structuredContent: { revision, echoed: "***REDACTED***", "***REDACTED***": true, hasBootstrap: false, hasSelection: false } } });
      for (const secret of [firstValue, secondValue, otherValue, sharedValue, credential, fixture.canary]) expect(JSON.stringify(result)).not.toContain(secret);
    };
    await expect(birchRun.call()).rejects.toThrow("Choose a 1Password vault");
    await expect(birchRun.call("Project Birch")).rejects.toThrow("Choose a 1Password vault");
    await assertRead(birchRun, "v1", "Project Birch", "Production");
    current = secondValue;
    await assertRead(await start(birch!.id), "v2", "Project Birch", "Production");
    const quartzRun = await start(quartz!.id);
    await assertRead(quartzRun, "v3", "Project Quartz");
    await expect(quartzRun.call("Project Birch")).rejects.toThrow("unavailable to this project");
    await assertRead(birchRun, "shared", "Shared");
    await assertRead(await start(unbound!.id), "shared");
    await expect((await start(null)).call()).rejects.toThrow("approved 1Password binding");
    await db.update(issues).set({ projectId: unbound!.id }).where(eq(issues.id, birchRun.issue.id));
    await expect(birchRun.call()).rejects.toThrow();
    expect(fixture.get.mock.calls).toEqual([
      [fixture.vaultId, fixture.itemId], [fixture.vaultId, fixture.itemId], [secondVault, fixture.itemId],
      [thirdVault, fixture.itemId], [thirdVault, fixture.itemId],
    ]);
    const movingRun = await start(birch!.id);
    fixture.get.mockImplementationOnce(async (vaultId: string, id: string) => {
      await db.update(issues).set({ projectId: unbound!.id }).where(eq(issues.id, movingRun.issue.id));
      return { id, vaultId, fields: [{ id: "production", value: current }] };
    });
    await expect(movingRun.call("Project Birch", "Production")).rejects.toThrow("approved 1Password binding");
    await db.update(connectionGrants).set({ status: "revoked" }).where(eq(connectionGrants.id, grant!.id));
    await expect((await start(quartz!.id)).call("Shared")).rejects.toThrow("binding is unavailable");

    const ownerConfigPath = join(configDir, "owner-tool-config.json");
    await writeFile(ownerConfigPath, JSON.stringify({
      $meta: { version: 1, updatedAt: new Date().toISOString(), source: "configure" },
      server: {}, database: {}, logging: { mode: "file" },
      secrets: { localStdioProjectScopes: { [companyId]: { [templateKey]: birch!.id } } },
    }));
    process.env.PAPERCLIP_CONFIG = ownerConfigPath;
    const readsBeforeOwnerCall = fixture.get.mock.calls.length;
    const ownerRun = await start(birch!.id, false);
    expect((await ownerRun.call()).result).toMatchObject({ data: { structuredContent: { hasBootstrap: false } } });
    const projectDenial = { status: 403, reasonCode: "local_stdio_project_scope_required" };
    const otherProjectRun = await start(quartz!.id, false);
    const contextGateway = await gateway.createNamedGateway({ companyId, body: { name: "Owner tool context", profileId: profile!.id } });
    const contextToken = await gateway.createNamedGatewayToken({ companyId, gatewayId: contextGateway.id, body: { name: "Context fixture" } });
    const namedContext = { gatewayId: contextGateway.id, bearerToken: contextToken.token };
    await expect(gateway.executeContextForNamedGateway({ ...namedContext, method: "resources/list" })).resolves.toEqual({ resources: [] });
    await expect(gateway.executeContextForNamedGateway({ ...namedContext, method: "prompts/list" })).resolves.toEqual({ prompts: [] });
    const [askFirst] = await db.insert(toolPolicies).values({ companyId, name: "Ask about owner calls", policyType: "require_approval", selectors: { connectionId: connection!.id } }).returning();
    await expect(otherProjectRun.call()).rejects.toMatchObject(projectDenial);
    await expect((await start(null, false)).call()).rejects.toMatchObject(projectDenial);
    expect(await db.select().from(toolActionRequests).where(eq(toolActionRequests.companyId, companyId))).toHaveLength(0);

    const approvalRun = await start(birch!.id, false);
    await expect(approvalRun.call()).rejects.toMatchObject({ reasonCode: "approval_required" });
    const [action] = await db.select().from(toolActionRequests).where(eq(toolActionRequests.issueId, approvalRun.issue.id));
    expect(action?.status).toBe("pending");
    await db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, approvalRun.runId));
    await gateway.approveActionRequest({ companyId, actionRequestId: action!.id, actor: { userId: actor.actorId } });
    const [executed] = await db.select().from(toolActionRequests).where(eq(toolActionRequests.id, action!.id));
    expect(executed?.status).toBe("executed");
    const [movedApprovalIssue] = await db.update(issues).set({ projectId: unbound!.id }).where(eq(issues.id, approvalRun.issue.id)).returning();
    await expect((await start(unbound!.id, false, movedApprovalIssue)).call()).rejects.toMatchObject(projectDenial);
    await db.delete(toolPolicies).where(eq(toolPolicies.id, askFirst!.id));

    await db.update(issues).set({ projectId: unbound!.id }).where(eq(issues.id, ownerRun.issue.id));
    await expect(ownerRun.call()).rejects.toMatchObject({ status: 401, reasonCode: "gateway_token_run_context_invalid" });

    const handshakeDir = join(configDir, "handshake");
    await mkdir(handshakeDir);
    await db.update(toolStdioCommandTemplates).set({ args: ["-e", `
      const fs = require("node:fs");
      const dir = process.argv[1];
      require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
        const request = JSON.parse(line);
        if (request.method === "initialize") {
          const watcher = fs.watch(dir, (_event, filename) => {
            if (filename !== "release") return;
            watcher.close();
            const result = { protocolVersion: "2024-11-05", capabilities: {} };
            process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\\n");
          });
          fs.writeFileSync(dir + "/ready", "ready");
        }
        if (request.method === "tools/call") fs.writeFileSync(dir + "/dispatched", "dispatched");
      });`, handshakeDir] }).where(eq(toolStdioCommandTemplates.templateKey, templateKey));
    const initializingRun = await start(birch!.id, false);
    const initializingCall = initializingRun.call().catch(error => error);
    try {
      await vi.waitFor(async () => expect(await readFile(join(handshakeDir, "ready"), "utf8")).toBe("ready"), { timeout: 5_000 });
      await db.update(issues).set({ projectId: unbound!.id }).where(eq(issues.id, initializingRun.issue.id));
    } finally {
      await writeFile(join(handshakeDir, "release"), "release");
    }
    expect(await initializingCall).toMatchObject(projectDenial);
    await expect(readFile(join(handshakeDir, "dispatched"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(fixture.get).toHaveBeenCalledTimes(readsBeforeOwnerCall);

    const history = JSON.stringify({
      audit: await db.select().from(toolAccessAuditEvents).where(eq(toolAccessAuditEvents.companyId, companyId)),
      invocations: await db.select().from(toolInvocations).where(eq(toolInvocations.companyId, companyId)),
    });
    for (const secret of [firstValue, secondValue, otherValue, sharedValue, credential, fixture.canary]) expect(history).not.toContain(secret);
  } finally {
    if (originalConfig === undefined) delete process.env.PAPERCLIP_CONFIG;
    else process.env.PAPERCLIP_CONFIG = originalConfig;
    await rm(configDir, { recursive: true, force: true });
  }
}, 30_000);
