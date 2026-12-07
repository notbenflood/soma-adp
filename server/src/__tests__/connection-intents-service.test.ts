import { subscribeDeliveryWork } from "../services/delivery-work-notifications.js";
import { DELIVERY_QUEUES } from "../services/delivery-work-notifications.js";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  authUsers,
  aiProviderDefaults,
  agentWakeupRequests,
  issueComments,
  companies,
  companyMemberships,
  companySecretBindings,
  companySecrets,
  connectionGrantDelegations,
  connectionGrants,
  createDb,
  goals,
  heartbeatRuns,
  issueThreadInteractions,
  issues,
  toolApplications,
  toolCatalogEntries,
  connectionIntentDeliveries,
  toolConnectionInstalls,
  toolConnections,
  toolProfileBindings,
  toolProfiles,
  toolPolicies,
  toolProfileEntries,
  userSecretDefinitions,
} from "@paperclipai/db";
import type { RuntimeToolsTokenClaims } from "../runtime-tools-token.js";
import { wakeConnectionIntentAfterResolution } from "../routes/connection-intents.js";
import { connectionIntentDeliveryService } from "../services/connection-intent-delivery.js";
import { issueThreadInteractionService } from "../services/issue-thread-interactions.js";
import { PaperclipRunnerToolAuthority } from "../services/native-runtime/paperclip-runner-tool-authority.js";
import { materializeNativeInteractionResponses } from "../services/native-runtime/native-interaction-bridge.js";
import { toolAccessService } from "../services/tool-access.js";
import { toolAccessPolicyService } from "../services/tool-access-policy.js";
import { connectionIntentService } from "../services/connection-intents.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describe("wakeConnectionIntentAfterResolution", () => {
  it("preserves the fresh-session fence for repaired provider authentication", async () => {
    const wakeup = vi.fn().mockResolvedValue(null);
    await wakeConnectionIntentAfterResolution({ wakeup } as Parameters<typeof wakeConnectionIntentAfterResolution>[0], {
      loaded: { issue: { id: "issue-1", assigneeAgentId: "agent-1", status: "in_progress" }, interaction: { id: "interaction-1", payload: { purpose: "ai" } } },
      status: "accepted", actorId: "user-1",
    });
    expect(wakeup.mock.calls[0][1].contextSnapshot).toMatchObject({ forceFreshSession: true });
    expect(wakeup.mock.calls[0][1].contextSnapshot.refreshTools).toBeUndefined();
  });
  it("preserves resolved interaction evidence in the queued run snapshot", async () => {
    const wakeup = vi.fn().mockResolvedValue(null);
    await wakeConnectionIntentAfterResolution(
      { wakeup } as Parameters<typeof wakeConnectionIntentAfterResolution>[0],
      {
        loaded: {
          issue: { id: "issue-1", assigneeAgentId: "agent-1", status: "in_progress" },
          interaction: {
            id: "interaction-1",
            resolvedAt: "2026-08-28T13:30:00.000Z",
          },
        },
        status: "accepted",
        actorId: "user-1",
      },
    );

    expect(wakeup).toHaveBeenCalledWith("agent-1", expect.objectContaining({
      contextSnapshot: expect.objectContaining({
        interactionId: "interaction-1",
        interactionKind: "connection_intent",
        interactionStatus: "accepted",
        interactionResolvedAt: "2026-08-28T13:30:00.000Z",
        mutation: "interaction",
        wakeReason: "issue_commented",
        refreshTools: true,
      }),
    }));
    expect(wakeup.mock.calls[0][1].contextSnapshot.forceFreshSession).toBeUndefined();
  });
});

describeEmbeddedPostgres("connectionIntentService", () => {
  let db!: ReturnType<typeof createDb>;
  let connectionString!: string;
  let cleanup: (() => Promise<void>) | undefined;
  let claims!: RuntimeToolsTokenClaims;
  let runId!: string;

  beforeAll(async () => {
    const tempDb = await startEmbeddedPostgresTestDatabase("paperclip-connection-intents-");
    cleanup = tempDb.cleanup;
    connectionString = tempDb.connectionString;
    db = createDb(connectionString);
    const companyId = randomUUID();
    const agentId = randomUUID();
    const goalId = randomUUID();
    const issueId = randomUUID();
    runId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Connection tests",
      issuePrefix: "CONN",
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(authUsers).values({ id: "responsible-user", name: "Responsible user", email: "responsible@example.test", createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: "responsible-user",
      status: "active",
      membershipRole: "member",
    });
    await db.insert(goals).values({
      id: goalId,
      companyId,
      title: "Connect a service",
      level: "task",
      status: "active",
    });
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Researcher",
      role: "researcher",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    await db.insert(issues).values({
      id: issueId,
      companyId,
      goalId,
      title: "Read Notion",
      status: "in_progress",
      priority: "medium",
      assigneeAgentId: agentId,
    });
    await db.insert(heartbeatRuns).values({
      id: runId,
      companyId,
      agentId,
      status: "running",
      responsibleUserId: "responsible-user",
      contextSnapshot: { issueId },
    });
    claims = {
      sub: agentId,
      company_id: companyId,
      run_id: runId,
      responsible_user_id: "responsible-user",
      scope: "connection_intents",
      iat: 1,
      exp: 2,
      instance_id: "test",
    };
  }, 120_000);

  afterAll(async () => {
    await cleanup?.();
  });

  it("has no catalog search surface and refuses tool setup without creating a card", async () => {
    const service = connectionIntentService(db);
    expect(service).not.toHaveProperty("search");
    for (const source of ["notion", "gmail", "composio", "agentmail"]) {
      await expect(service.request(claims, source)).rejects.toMatchObject({ status: 404 });
    }
    expect(await db.select().from(issueThreadInteractions)).toEqual([]);
  });

  it("keeps runtime authentication separate from obsolete Anthropic tool requests", async () => {
    const companyId = claims.company_id;
    const agentId = randomUUID();
    const issueId = randomUUID();
    const aiRunId = randomUUID();
    const binding = { provider: "anthropic", method: "subscription", mode: "responsible_user" } as const;
    await db.insert(agents).values({ id: agentId, companyId, name: "AI Agent", adapterType: "claude_local", runtimeConfig: { aiConnection: binding } });
    await db.insert(issues).values({ id: issueId, companyId, title: "AI authentication", status: "in_progress", assigneeAgentId: agentId });
    await db.insert(heartbeatRuns).values({ id: aiRunId, companyId, agentId, status: "running", responsibleUserId: claims.responsible_user_id, contextSnapshot: { issueId } });
    const [app] = await db.insert(toolApplications).values({ companyId, applicationKey: "ai-intent-fixture", name: "AI intent fixture", type: "mcp_http", metadata: { sourceTemplateKey: "anthropic" } }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: app!.id, name: "Personal Claude API", uid: `ai-${randomUUID()}`, connectionPurpose: "ai", transport: "runtime_auth", authKind: "api_key", credentialPolicy: "per_user", healthStatus: "ok", status: "active", enabled: true, config: { sourceTemplateKey: "anthropic", ai: { provider: "anthropic", method: "api_key" } } }).returning();
    const [grant] = await db.insert(connectionGrants).values({ companyId, connectionId: connection!.id, kind: "user", subjectUserId: claims.responsible_user_id, createdByUserId: claims.responsible_user_id }).returning();
    await db.insert(aiProviderDefaults).values({ companyId, userId: claims.responsible_user_id!, provider: "anthropic", grantId: grant!.id });
    const aiClaims = { ...claims, sub: agentId, run_id: aiRunId };
    const service = connectionIntentService(db);
    await expect(service.request(aiClaims, "anthropic")).rejects.toMatchObject({
      status: 404,
      message: "The built-in connections catalog has been removed. Use the shared SSD tools.",
    });
    // Preserve an intent created before the obsolete REST method was removed.
    // It must neither alias the AI request nor accept an AI account as tools.
    const toolRequest = await issueThreadInteractionService(db).createConnectionIntent(
      { id: issueId, companyId },
      {
        payload: {
          version: 1,
          serviceSlug: "anthropic",
          serviceName: "Anthropic",
          serviceLogoUrl: null,
          requestingAgentId: agentId,
          requestingAgentName: "AI Agent",
          phase: "requested",
        },
        sourceRunId: aiRunId,
        addresseeUserId: claims.responsible_user_id!,
        idempotencyKey: `connection-intent:${aiRunId}:${claims.responsible_user_id}:anthropic`,
      },
    );
    const aiRequest = await service.request(aiClaims, "anthropic", { purpose: "ai" });
    expect(aiRequest.state).toBe("needs_user_action");
    expect(aiRequest.interactionId).not.toBe(toolRequest.id);
    expect((await service.setupOptions(aiRequest.interactionId!)).aiConnection).toEqual(binding);
    expect((await service.setupOptions(aiRequest.interactionId!)).aiRepair?.connection).toMatchObject({ id: connection!.id, method: "api_key" });
    expect((await service.setupOptions(toolRequest.id)).existingConnections).toEqual([]);
    await expect(service.complete(toolRequest.id, connection!.id, claims.responsible_user_id!)).rejects.toThrow("cannot satisfy");
    await expect(service.complete(aiRequest.interactionId!, connection!.id, claims.responsible_user_id!)).resolves.toMatchObject({ status: "accepted" });
    expect((await service.request(aiClaims, "anthropic", { purpose: "ai" })).state).toBe("ready");
    expect(service).not.toHaveProperty("search");
    await expect(service.request(aiClaims, "anthropic")).rejects.toMatchObject({ status: 404 });
  });
});
