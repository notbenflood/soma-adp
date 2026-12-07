import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hoistModuleGraph } from "./helpers/hoist-module-graph.js";

const mockApprovalService = vi.hoisted(() => ({
  list: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  requestRevision: vi.fn(),
  resubmit: vi.fn(),
  listComments: vi.fn(),
  addComment: vi.fn(),
}));

const mockHeartbeatService = vi.hoisted(() => ({
  wakeup: vi.fn(),
}));

const mockIssueApprovalService = vi.hoisted(() => ({
  listIssuesForApproval: vi.fn(),
  linkManyForApproval: vi.fn(),
}));

const mockSecretService = vi.hoisted(() => ({
  normalizeHireApprovalPayloadForPersistence: vi.fn(),
}));

const mockLogActivity = vi.hoisted(() => vi.fn());
const mockAccessService = vi.hoisted(() => ({
  decide: vi.fn(),
}));

function registerModuleMocks() {
  vi.doMock("../services/authorization.js", async (importActual) => ({
    ...await importActual<typeof import("../services/authorization.js")>(),
    canActorReadApproval: async () => true,
  }));
  vi.doMock("../services/index.js", () => ({
    accessService: () => mockAccessService,
    approvalService: () => mockApprovalService,
    heartbeatService: () => mockHeartbeatService,
    issueApprovalService: () => mockIssueApprovalService,
    logActivity: mockLogActivity,
    secretService: () => mockSecretService,
  }));
}

const routeModules = hoistModuleGraph(registerModuleMocks, async () => {
  const { errorHandler } = await import("../middleware/index.js");
  const { approvalRoutes } = await import("../routes/approvals.js");
  return { errorHandler, approvalRoutes };
});

async function createApp(actorOverrides: Record<string, unknown> = {}) {
  const { errorHandler, approvalRoutes } = routeModules.value;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = {
      type: "board",
      userId: "user-1",
      companyIds: ["company-1"],
      source: "session",
      isInstanceAdmin: false,
      ...actorOverrides,
    };
    next();
  });
  app.use("/api", approvalRoutes(createRouteDb()));
  app.use(errorHandler);
  return app;
}

function createRouteDb(contextSnapshot: Record<string, unknown> = {}, runId = "run-1", agentId = "agent-1") {
  const runRows = [{
    id: runId,
    companyId: "company-1",
    agentId,
    contextSnapshot,
  }];
  return {
    select: vi.fn((selection: Record<string, unknown> = {}) => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          then: async (resolve: (rows: unknown[]) => unknown) => resolve(
            Object.keys(selection).includes("contextSnapshot") ? runRows : [],
          ),
        })),
      })),
    })),
  } as any;
}

describe("standalone approval routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccessService.decide.mockResolvedValue({ allowed: true });
  });

  it.each([
    "/companies/company-1/approvals",
    "/approvals/approval-1/approve",
    "/approvals/approval-1/reject",
    "/approvals/approval-1/request-revision",
    "/approvals/approval-1/resubmit",
    "/approvals/approval-1/comments",
  ])("rejects the retired POST %s without side effects", async (path) => {
    const result = await request(await createApp()).post(`/api${path}`);
    expect(result.status).toBe(404);
    for (const operation of ["create", "approve", "reject", "requestRevision", "resubmit", "addComment"] as const) {
      expect(mockApprovalService[operation]).not.toHaveBeenCalled();
    }
    expect(mockLogActivity).not.toHaveBeenCalled();
    expect(mockHeartbeatService.wakeup).not.toHaveBeenCalled();
  });

  it("keeps the approval record and its comments readable", async () => {
    const approval = { id: "approval-1", companyId: "company-1", status: "approved", payload: {} };
    const comments = [{ id: "comment-1", body: "Reviewed the supporting evidence." }];
    mockApprovalService.getById.mockResolvedValue(approval);
    mockApprovalService.listComments.mockResolvedValue(comments);
    const app = await createApp();
    const result = await request(app).get("/api/approvals/approval-1");
    expect(result.status).toBe(200);
    expect(result.body).toEqual(approval);
    const history = await request(app).get("/api/approvals/approval-1/comments");
    expect(history.status).toBe(200);
    expect(history.body).toEqual(comments);
  });
});
