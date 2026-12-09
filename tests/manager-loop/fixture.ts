import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import express from "express";
import { and, eq } from "drizzle-orm";
import { expect, vi } from "vitest";
import { selectPaperclipPromptSections, selectPaperclipTaskMarkdown } from "../../packages/adapter-utils/src/server-utils.js";
import {
  activityLog, agents, agentWakeupRequests, applyPendingMigrations, authUsers, companies, companyMemberships,
  createDb, heartbeatRuns, issues, startEmbeddedPostgresTestDatabase,
} from "../../packages/db/src/index.js";
import { createLocalAgentJwt } from "../../server/src/agent-auth-jwt.js";
import type { AdapterExecutionContext, AdapterExecutionResult } from "../../server/src/adapters/types.js";
import { actorMiddleware } from "../../server/src/middleware/auth.js";
import { errorHandler } from "../../server/src/middleware/index.js";
import { approvalRoutes } from "../../server/src/routes/approvals.js";
import { agentRoutes } from "../../server/src/routes/agents.js";
import { companyRoutes } from "../../server/src/routes/companies.js";
import { issueRoutes } from "../../server/src/routes/issues.js";
import { heartbeatService } from "../../server/src/services/heartbeat.js";
import { createLocalDiskStorageProvider } from "../../server/src/storage/local-disk-provider.js";
import { createStorageService } from "../../server/src/storage/service.js";
import { requireIsolatedDatabaseUrl } from "./test-database.js";

const execute = vi.hoisted(() => vi.fn<(input: AdapterExecutionContext) => Promise<AdapterExecutionResult>>());

vi.mock("../../server/src/adapters/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../server/src/adapters/index.js")>();
  return {
    ...actual,
    getServerAdapter: (type: string) => ({ ...actual.getServerAdapter(type), execute, supportsLocalAgentJwt: false }),
  };
});

export type Actor = { companyId: string; agentId: string; runId: string };
export type Task = typeof issues.$inferSelect;
export type Turn = Pick<AdapterExecutionContext, "agent" | "runId" | "runtime" | "context" | "executionContinuation"> & {
  freshHandoff: string | null;
  prompt: string;
  taskMarkdown: string;
};

async function startDatabase() {
  if (!process.env.MANAGER_LOOP_TEST_DATABASE_URL) return startEmbeddedPostgresTestDatabase("manager-loop-db-");
  const external = requireIsolatedDatabaseUrl(process.env.MANAGER_LOOP_TEST_DATABASE_URL);
  const probe = createDb(external);
  try {
    const [row] = await probe.$client`select count(*)::integer as count from pg_tables where schemaname = 'public'`;
    if (row?.count !== 0) throw new Error("The Manager loop test database must be empty before the suite starts.");
  } finally {
    await probe.$client.end({ timeout: 0 });
  }
  await applyPendingMigrations(external);
  return { connectionString: external, cleanup: async () => {} };
}

export async function startFixture(heartbeatOptions?: Parameters<typeof heartbeatService>[1]) {
  const home = process.env.PAPERCLIP_HOME;
  if (!home) throw new Error("Run the Manager loop Vitest config to isolate Paperclip state.");
  const database = await startDatabase();
  const db = createDb(database.connectionString);
  const heartbeat = heartbeatService(db, heartbeatOptions);
  const responsibleUserId = "local-board";
  const app = express();
  const storage = createStorageService(createLocalDiskStorageProvider(join(home, "storage")));
  app.use(express.json());
  const localActor = actorMiddleware(db, { deploymentMode: "local_trusted" });
  const sessionActor = actorMiddleware(db, {
    deploymentMode: "authenticated",
    resolveSession: async req => {
      const userId = req.header("x-fixture-board-user");
      return userId ? { user: { id: userId }, session: { id: userId, userId } } : null;
    },
  });
  app.use((req, res, next) => {
    const authenticate = req.header("x-fixture-board-user") ? sessionActor : localActor;
    return authenticate(req, res, next);
  });
  app.use("/api", issueRoutes(db, storage));
  app.use("/api", approvalRoutes(db));
  app.use("/api", agentRoutes(db));
  app.use("/api/companies", companyRoutes(db, storage));
  app.use(errorHandler);
  const server = createServer(app);
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    await db.insert(authUsers).values({
      id: responsibleUserId,
      name: "Fixture operator",
      email: "manager-loop@example.invalid",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  } catch (error) {
    server.close();
    await db.$client.end({ timeout: 0 });
    await database.cleanup();
    throw error;
  }
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  const turns: Turn[] = [];
  const scripts = new Map<string, (turn: Turn) => Promise<void>>();
  const adapterErrors: unknown[] = [];
  execute.mockImplementation(async (input) => {
    try {
      const resumedSession = Boolean(input.runtime.sessionParams);
      const { taskContextNote, wakePrompt } = selectPaperclipPromptSections(input.context, { resumedSession });
      const turn: Turn = {
        agent: input.agent,
        runId: input.runId,
        runtime: structuredClone(input.runtime),
        context: structuredClone(input.context),
        executionContinuation: input.executionContinuation,
        freshHandoff: input.runtime.sessionParams ? null : await input.getFreshSessionHandoff?.() ?? null,
        prompt: [taskContextNote, wakePrompt].join("\n\n"),
        taskMarkdown: selectPaperclipTaskMarkdown(input.context, { resumedSession, includeCommunicationGuidance: false }),
      };
      turns.push(turn);
      await scripts.get(turn.agent.id)?.(turn);
      const sessionId = input.runtime.sessionId ?? `fixture-${input.runId}`;
      return { exitCode: 0, signal: null, timedOut: false, sessionId, summary: "Synthetic provider fixture completed." };
    } catch (error) {
      adapterErrors.push(error);
      throw error;
    }
  });

  async function request(method: string, path: string, options: { actor?: Actor; boardUserId?: string; body?: unknown } = {}) {
    const headers: Record<string, string> = {};
    if (options.actor) {
      const { agentId, companyId, runId } = options.actor;
      const token = createLocalAgentJwt(agentId, companyId, "process", runId, responsibleUserId);
      if (!token) throw new Error("Fixture JWT signing is unavailable.");
      headers.authorization = `Bearer ${token}`;
      headers["x-paperclip-run-id"] = runId;
    }
    if (options.boardUserId) headers["x-fixture-board-user"] = options.boardUserId;
    if (options.body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${url}${path}`, {
      method, headers, signal: AbortSignal.timeout(15_000),
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    return { status: response.status, body: await response.json() };
  }

  async function company() {
    const id = randomUUID();
    await db.insert(companies).values({ id, name: "Synthetic engineering", issuePrefix: `M${id.slice(0, 6)}`, defaultResponsibleUserId: responsibleUserId });
    await db.insert(companyMemberships).values({ companyId: id, principalType: "user", principalId: responsibleUserId, status: "active", membershipRole: "operator" });
    return id;
  }

  async function agent(companyId: string, name: string, role: string, reportsTo?: string, title?: string) {
    const [row] = await db.insert(agents).values({
      companyId, name, role, reportsTo, title, status: "idle", adapterType: "process",
      adapterConfig: { cwd: home },
      runtimeConfig: { heartbeat: { enabled: false, wakeOnDemand: true, maxConcurrentRuns: 1 } },
    }).returning();
    return row!;
  }

  async function task(companyId: string, assigneeAgentId: string, title: string, input: Partial<typeof issues.$inferInsert> = {}) {
    const [row] = await db.insert(issues).values({
      ...input, companyId, title, assigneeAgentId, status: input.status ?? "in_progress",
      responsibleUserId, createdByUserId: responsibleUserId,
    }).returning();
    return row!;
  }

  async function seedRun(task: Task): Promise<Actor> {
    const agentId = task.assigneeAgentId!;
    const [run] = await db.insert(heartbeatRuns).values({
      companyId: task.companyId, agentId, issueId: task.id, status: "running", invocationSource: "assignment",
      contextSnapshot: { issueId: task.id }, startedAt: new Date(), responsibleUserId,
    }).returning({ id: heartbeatRuns.id });
    return { companyId: task.companyId, agentId, runId: run!.id };
  }

  async function drain() {
    await heartbeat.drainActiveRunExecutions();
    if (adapterErrors.length) throw adapterErrors.shift();
  }

  return {
    db, heartbeat, request, company, agent, task, seedRun, turns, scripts, drain,
    actorFor: (turn: Turn): Actor => ({ companyId: turn.agent.companyId, agentId: turn.agent.id, runId: turn.runId }),
    async issue(id: string) {
      const [row] = await db.select().from(issues).where(eq(issues.id, id));
      expect(row, `persisted issue ${id}`).toBeDefined();
      return row!;
    },
    events: (companyId: string, issueId: string, action: string) => db.select().from(activityLog).where(and(
      eq(activityLog.companyId, companyId), eq(activityLog.entityId, issueId), eq(activityLog.action, action),
    )),
    wakes: (companyId: string, agentId: string) => db.select().from(agentWakeupRequests).where(and(
      eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, agentId),
    )),
    close: async () => {
      try {
        await drain();
      } finally {
        const closed = once(server, "close");
        server.close();
        await closed;
        await db.$client.end({ timeout: 0 });
        await database.cleanup();
      }
    },
  };
}

export type Fixture = Awaited<ReturnType<typeof startFixture>>;
