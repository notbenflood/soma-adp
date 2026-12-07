import express, { type Request } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@paperclipai/db";
import { errorHandler } from "../middleware/index.js";
import { playwrightBrowserRoutes } from "./playwright-browser.js";

const issueId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const activeRunId = "33333333-3333-4333-8333-333333333333";

describe("shared Playwright browser route authorization", () => {
  it("rejects an agent whose run no longer matches the assigned active task", async () => {
    const issue = { id: issueId, companyId, agentId: "assigned-agent", runId: activeRunId };
    const db = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [issue] }) }) }),
    } as unknown as Db;
    const service = {
      current: vi.fn(),
      open: vi.fn(),
      action: vi.fn(),
      tabs: vi.fn(),
      createTab: vi.fn(),
      closeTab: vi.fn(),
    };
    const actor = {
      type: "agent" as const,
      source: "agent_key" as const,
      agentId: "assigned-agent",
      companyId,
      runId: "44444444-4444-4444-8444-444444444444",
    } as Request["actor"];
    const app = express();
    app.use((req, _res, next) => { req.actor = actor; next(); });
    app.use(playwrightBrowserRoutes(db, service as never));
    app.use(errorHandler);

    await request(app).get(`/issues/${issueId}/playwright-browser`).expect(404);
    await request(app).get(`/issues/${issueId}/playwright-browser/tabs`).expect(404);
    await request(app).post(`/issues/${issueId}/playwright-browser/tabs`).send({}).expect(404);
    await request(app).delete(`/issues/${issueId}/playwright-browser/tabs/page-1`).expect(404);
    expect(service.tabs).not.toHaveBeenCalled();
    expect(service.createTab).not.toHaveBeenCalled();
    expect(service.closeTab).not.toHaveBeenCalled();
    expect(service.current).not.toHaveBeenCalled();
    expect(service.open).not.toHaveBeenCalled();
    expect(service.action).not.toHaveBeenCalled();
  });
});
