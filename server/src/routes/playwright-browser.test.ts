import express, { type Request } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@paperclipai/db";
import { errorHandler } from "../middleware/index.js";
import { playwrightBrowserRoutes } from "./playwright-browser.js";

vi.mock("../services/playwright-browser-host.js", () => ({
  createBrowserHostResolver: () => async () => ({ key: "fixture" }),
}));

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
  it("binds each signed-in viewer and validates input without returning its contents", async () => {
    const issue = { id: issueId, companyId, agentId: "assigned-agent", runId: activeRunId };
    const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [issue] }) }) }) } as unknown as Db;
    const input = vi.fn(async (_owner: unknown, _view: unknown, _input: unknown, _viewer: string) => ({ epoch: 1, control: "mine", private: true }));
    const watch = vi.fn(async () => new Response(new Uint8Array([1, 0, 0, 0, 0])));
    const service = { input, watch };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = req.get("fixture-user")
        ? { type: "board", source: "local_implicit", userId: req.get("fixture-user"), companyIds: [companyId] }
        : { type: "none", source: "none" };
      next();
    });
    app.use(playwrightBrowserRoutes(db, service as never));
    app.use(errorHandler);
    const url = `/issues/${issueId}/playwright-browser`;
    const sessionId = "44444444-4444-4444-8444-444444444444";
    const connection = "55555555-5555-4555-8555-555555555555";
    const viewer = "66666666-6666-4666-8666-666666666666";
    const body = { sessionId, pageId: "page", connection, epoch: 0, sequence: 1, action: "text", text: "synthetic" };
    await request(app).post(`${url}/input`).set("x-paperclip-browser-viewer", viewer).send(body).expect(403);
    await request(app).post(`${url}/input`).set("fixture-user", "alpha").set("x-paperclip-browser-viewer", viewer)
      .send({ ...body, extra: "synthetic-invalid-marker" }).expect(400)
      .expect((res) => expect(res.text).not.toContain("synthetic-invalid-marker"));
    await request(app).post(`${url}/input`).set("fixture-user", "alpha").set("x-paperclip-browser-viewer", viewer).send(body).expect(200)
      .expect((res) => expect(res.text).not.toContain("synthetic"));
    await request(app).post(`${url}/input`).set("fixture-user", "beta").set("x-paperclip-browser-viewer", viewer).send(body).expect(200);
    expect(input).toHaveBeenCalledTimes(2);
    expect(input.mock.calls[0]?.[3]).not.toEqual(input.mock.calls[1]?.[3]);
    await request(app).get(`${url}/live`).query({ sessionId, pageId: "page", connection, mode: "frames" })
      .set("fixture-user", "alpha").set("x-paperclip-browser-viewer", viewer).expect(200);
    expect(watch).toHaveBeenCalledWith(expect.objectContaining({ issueId, companyId }), expect.objectContaining({ sessionId, pageId: "page" }), input.mock.calls[0]?.[3], expect.any(AbortSignal));
  });

});
