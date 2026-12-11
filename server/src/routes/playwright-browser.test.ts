import { randomUUID } from "node:crypto";
import express, { type Request } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@paperclipai/db";
import type { CommandManagedDuplexChannel } from "@paperclipai/adapter-utils/command-managed-runtime";
import { errorHandler } from "../middleware/index.js";
import { createPlaywrightBrowserService } from "../services/playwright-browser.js";
import { remoteBrowserHost } from "../services/playwright-browser-remote.js";
import type { BrowserHost } from "../services/playwright-browser-runtime.js";
import { playwrightBrowserRoutes } from "./playwright-browser.js";

const createResolver = vi.hoisted(() => vi.fn<() => () => Promise<unknown>>(() => async () => ({ key: "fixture" })));
vi.mock("../services/playwright-browser-host.js", () => ({ createBrowserHostResolver: createResolver }));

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
class BrowserRelayFixture {
  readonly creates = vi.fn();
  readonly inputs = vi.fn();
  tabStatus = 200;
  holdInventory: (() => void) | undefined;
  private data?: (bytes: Uint8Array) => void;
  private exit?: Parameters<CommandManagedDuplexChannel["onExit"]>[0];

  constructor(readonly sessionId: string) {}

  readonly channel: CommandManagedDuplexChannel = {
    onData: (listener) => { this.data = listener; },
    onExit: (listener) => { this.exit = listener; },
    stop: () => undefined,
    close: async () => undefined,
    write: (bytes) => {
      const { id, path } = JSON.parse(Buffer.from(bytes).toString("utf8"));
      if (!id) { this.emit({ ready: true }); return; }
      if (!path) return;
      if (path === "/v1/sessions") {
        this.creates();
        this.respond(id, { sessionId: this.sessionId, viewerToken: "viewer", capabilityToken: "agent" });
      } else if (path.endsWith("/tabs")) {
        if (this.holdInventory) this.holdInventory();
        else this.respond(id, { tabs: [{ pageId: "fixture-page" }] }, this.tabStatus);
      } else if (path.includes("/live?")) {
        this.emit({ id, status: 200 });
        this.emit({ id, chunk: Buffer.from("fixture frame").toString("base64") });
      } else if (path.includes("/input?")) {
        this.inputs();
        this.respond(id, { epoch: 1, control: "mine" });
      } else this.respond(id, {});
    },
  };

  terminate() { this.exit?.({ exitCode: null, transportClosed: true }); }

  private respond(id: number, value: object, status = 200) {
    this.emit({ id, status });
    this.emit({ id, chunk: Buffer.from(JSON.stringify(value)).toString("base64") });
    this.emit({ id, end: true });
  }

  private emit(message: object) {
    queueMicrotask(() => this.data?.(Buffer.from(JSON.stringify(message) + "\n")));
  }
}

describe("task browser host recovery", () => {
  const originalId = "44444444-4444-4444-8444-444444444444";
  const replacementId = "55555555-5555-4555-8555-555555555555";
  const viewer = "66666666-6666-4666-8666-666666666666";
  const connection = "77777777-7777-4777-8777-777777777777";
  const pageId = "fixture-page";
  const view = { sessionId: originalId, pageId, connection, mode: "frames" };
  const owner = { issueId, companyId, workspaceId: null, agentId: null, runId: null };
  const base = `/issues/${issueId}/playwright-browser`;

  function appFor(host: BrowserHost, service: ReturnType<typeof createPlaywrightBrowserService>) {
    createResolver.mockReturnValueOnce(async () => host);
    const issue = { id: issueId, companyId, agentId: null, runId: null, workspaceId: null };
    const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [issue] }) }) }) } as unknown as Db;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = { type: "board", source: "local_implicit", userId: "fixture-user", companyIds: [companyId] };
      next();
    });
    app.use(playwrightBrowserRoutes(db, service));
    app.use(errorHandler);
    return request(app);
  }

  it("preserves the native browser after viewer disconnect and a temporary inventory 503", async () => {
    const first = new BrowserRelayFixture(originalId);
    const connect = vi.fn(async () => first.channel);
    const host = remoteBrowserHost(randomUUID(), connect);
    const service = createPlaywrightBrowserService();
    const app = appFor(host, service);
    try {
      await app.post(`${base}/actions`).send({ action: "open" }).expect(200);
      const watched = await service.watch({ ...owner, host }, view, viewer, new AbortController().signal);
      const reader = watched.body!.getReader();
      expect((await reader.read()).done).toBe(false);
      await reader.cancel();

      first.tabStatus = 503;
      await app.get(`${base}/tabs`).expect(503);
      await app.post(`${base}/actions`).send({ action: "open" }).expect(200, { available: true, sessionId: originalId });
      first.tabStatus = 200;
      await app.get(`${base}/tabs`).expect(200).expect((result) => {
        expect(result.body).toMatchObject({ available: true, sessionId: originalId, tabs: [{ pageId }] });
      });
      expect(connect).toHaveBeenCalledTimes(1);
      expect(first.creates).toHaveBeenCalledTimes(1);
    } finally {
      await service.shutdown();
      first.terminate();
    }
  });

  it("retires a terminated relay, rejects old bindings and opens one replacement through the native routes", async () => {
    const first = new BrowserRelayFixture(originalId);
    const second = new BrowserRelayFixture(replacementId);
    const connect = vi.fn().mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel);
    const host = remoteBrowserHost(randomUUID(), connect);
    const service = createPlaywrightBrowserService();
    const app = appFor(host, service);
    const staleInput = () => app.post(`${base}/input`).set("x-paperclip-browser-viewer", viewer)
      .send({ sessionId: originalId, pageId, connection, sequence: 1, epoch: 0, action: "key", key: "Enter" });
    try {
      await app.post(`${base}/actions`).send({ action: "open" }).expect(200);
      const watched = await service.watch({ ...owner, host }, view, viewer, new AbortController().signal);
      const reader = watched.body!.getReader();
      expect((await reader.read()).done).toBe(false);
      let inventoryStarted!: () => void;
      const started = new Promise<void>((resolve) => { inventoryStarted = resolve; });
      first.holdInventory = inventoryStarted;
      const inFlight = app.get(`${base}/tabs`).then((response) => response);
      await started;
      first.terminate();
      await expect(reader.read()).rejects.toMatchObject({ status: 503 });
      expect((await inFlight).body).toMatchObject({ available: false, tabs: [], ended: true });
      const polls = await Promise.all([app.get(`${base}/tabs`).expect(200), app.get(`${base}/tabs`).expect(200)]);
      expect(polls.map((response) => response.body)).toEqual([
        { available: false, tabs: [] }, { available: false, tabs: [] },
      ]);
      await staleInput().expect(409);
      await app.get(`${base}/live`).set("x-paperclip-browser-viewer", viewer).query(view).expect(409);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(second.creates).not.toHaveBeenCalled();

      const opens = await Promise.all([
        app.post(`${base}/actions`).send({ action: "open" }).expect(200),
        app.post(`${base}/actions`).send({ action: "open" }).expect(200),
      ]);
      expect(opens.map((response) => response.body.sessionId)).toEqual([replacementId, replacementId]);
      expect(connect).toHaveBeenCalledTimes(2);
      expect(second.creates).toHaveBeenCalledTimes(1);
      await staleInput().expect(409);
      expect(second.inputs).not.toHaveBeenCalled();
      await app.get(`${base}/tabs`).expect(200).expect((result) => {
        expect(result.body).toMatchObject({ available: true, sessionId: replacementId, tabs: [{ pageId }] });
      });
    } finally {
      await service.shutdown();
      first.terminate();
      second.terminate();
    }
  });

  it("keeps a replacement session when the previous host reports termination later", async () => {
    const first = new BrowserRelayFixture(originalId);
    const second = new BrowserRelayFixture(replacementId);
    const firstOwner = { ...owner, host: remoteBrowserHost(randomUUID(), async () => first.channel) };
    const moved = { ...owner, host: remoteBrowserHost(randomUUID(), async () => second.channel) };
    const service = createPlaywrightBrowserService();
    try {
      expect((await service.open(firstOwner)).sessionId).toBe(originalId);
      expect((await service.open(moved)).sessionId).toBe(replacementId);
      first.terminate();
      expect(await service.tabs(moved)).toMatchObject({ available: true, sessionId: replacementId });
      expect(second.creates).toHaveBeenCalledTimes(1);
    } finally {
      await service.shutdown();
      first.terminate();
      second.terminate();
    }
  });
});
