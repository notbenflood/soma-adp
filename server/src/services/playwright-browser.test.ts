import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlaywrightBrowserService } from "./playwright-browser.js";

const owner = { companyId: "company-1", issueId: "issue-1", workspaceId: "workspace-1", agentId: "agent-1", runId: "run-1" };

describe("shared Playwright browser adapter", () => {
  const oldToken = process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN;
  afterEach(() => {
    if (oldToken === undefined) delete process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN;
    else process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN = oldToken;
  });

  it("keeps session capabilities server-side and proxies board actions", async () => {
    process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN = "p".repeat(40);
    const requestMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === "/v1/sessions") return Response.json({ sessionId: "session-1", capabilityToken: "agent-secret", viewerToken: "viewer-secret", expiresInMs: 60000 }, { status: 201 });
      if (path.endsWith("/snapshot")) return Response.json({ title: "Example", url: "https://example.com/", text: "page text", capabilityToken: "must-not-leak", viewerToken: "must-not-leak" });
      if (path.endsWith("/screenshot")) return Response.json({ png: "cG5n", capabilityToken: "must-not-leak" });
      if (path.endsWith("/close")) return Response.json({ ok: true });
      return Response.json({ ok: true });
    });
    const request = requestMock as unknown as typeof fetch;
    const service = createPlaywrightBrowserService(request);

    const opened = await service.open(owner);
    expect(opened).toEqual({ available: true, sessionId: "session-1", expiresInMs: 60000 });
    expect(JSON.stringify(opened)).not.toContain("agent-secret");
    expect(JSON.stringify(opened)).not.toContain("viewer-secret");

    await service.action(owner, { action: "navigate", url: "https://example.com/" });
    expect(requestMock).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8765/v1/sessions/session-1/navigate",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          authorization: "Bearer viewer-secret",
          "x-playwright-adapter-token": "p".repeat(40),
        }),
        body: JSON.stringify({ url: "https://example.com/" }),
      }),
    );
    await service.action(owner, { action: "back", pageId: "page-1" });
    expect(requestMock).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8765/v1/sessions/session-1/back?pageId=page-1",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
    await service.action(owner, { action: "forward", pageId: "page-1" });
    expect(requestMock).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8765/v1/sessions/session-1/forward?pageId=page-1",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
    await service.action(owner, { action: "resize", pageId: "page-1", width: 1180, height: 760 });
    expect(requestMock).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8765/v1/sessions/session-1/resize?pageId=page-1",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ width: 1180, height: 760 }) }),
    );
    await service.action(owner, { action: "refresh", pageId: "page-1" });
    expect(requestMock).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8765/v1/sessions/session-1/refresh?pageId=page-1",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
    await service.action(owner, { action: "snapshot" }, { type: "agent", agentId: "agent-1", runId: "run-1" });
    expect(new Headers(requestMock.mock.calls.at(-1)?.[1]?.headers).get("authorization")).toBe("Bearer agent-secret");
    await expect(service.action(owner, { action: "snapshot" }, { type: "agent", agentId: "agent-2", runId: "run-2" }))
      .rejects.toMatchObject({ status: 403 });
    const snapshot = await service.action(owner, { action: "snapshot" });
    expect(snapshot).toMatchObject({ available: true, title: "Example", text: "page text" });
    expect(JSON.stringify(snapshot)).not.toContain("must-not-leak");
    const screenshot = await service.action(owner, { action: "screenshot" });
    expect(screenshot).toMatchObject({ available: true, png: "cG5n" });
    expect(JSON.stringify(screenshot)).not.toContain("must-not-leak");
    expect(await service.action(owner, { action: "close" })).toEqual({ available: false });
    expect(await service.current(owner)).toEqual({ available: false });
  });

  it("deduplicates simultaneous opens for the same task run", async () => {
    process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN = "p".repeat(40);
    let finishOpen!: (response: Response) => void;
    const openResponse = new Promise<Response>((resolve) => { finishOpen = resolve; });
    const requestMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (new URL(String(url)).pathname === "/v1/sessions") return openResponse;
      return Response.json({ ok: true });
    });
    const service = createPlaywrightBrowserService(requestMock as unknown as typeof fetch);
    const actor = { type: "agent" as const, agentId: "agent-1", runId: "run-1" };

    const first = service.open(owner, actor);
    const second = service.open(owner, actor);
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalledTimes(1));
    finishOpen(Response.json({ sessionId: "session-1", capabilityToken: "agent-secret", viewerToken: "viewer-secret" }, { status: 201 }));

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult).toEqual(secondResult);
    expect(firstResult.sessionId).toBe("session-1");
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it("keeps tabs over a run change and closes them on a workspace change", async () => {
    process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN = "p".repeat(40);
    let sessionCount = 0;
    const requestMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === "/v1/sessions") {
        sessionCount += 1;
        return Response.json({ sessionId: `session-${sessionCount}`, capabilityToken: `agent-secret-${sessionCount}`, viewerToken: `viewer-secret-${sessionCount}` }, { status: 201 });
      }
      if (path.endsWith("/close")) return Response.json({ ok: true });
      if (path.endsWith("/snapshot")) return Response.json({ text: "current" });
      return Response.json({ ok: true });
    });
    const service = createPlaywrightBrowserService(requestMock as unknown as typeof fetch);
    const oldActor = { type: "agent" as const, agentId: "agent-1", runId: "run-1" };
    const newActor = { type: "agent" as const, agentId: "agent-1", runId: "run-2" };

    expect((await service.open(owner, oldActor)).sessionId).toBe("session-1");
    const replacementOwner = { ...owner, runId: "run-2" };
    expect((await service.open(replacementOwner, newActor)).sessionId).toBe("session-1");
    expect(sessionCount).toBe(1);
    expect(await service.current({ ...replacementOwner, runId: null })).toMatchObject({ available: true, sessionId: "session-1" });
    await expect(service.action(replacementOwner, { action: "snapshot" }, oldActor)).rejects.toMatchObject({ status: 403 });
    await service.action(replacementOwner, { action: "snapshot" }, newActor);
    expect(new Headers(requestMock.mock.calls.at(-1)?.[1]?.headers).get("authorization")).toBe("Bearer agent-secret-1");

    const movedOwner = { ...replacementOwner, workspaceId: "workspace-2" };
    expect(await service.current(movedOwner)).toEqual({ available: false });
    expect(requestMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/v1/sessions/session-1/close",
      expect.objectContaining({ headers: expect.objectContaining({ authorization: "Bearer viewer-secret-1" }) }),
    );
    expect((await service.open(movedOwner, newActor)).sessionId).toBe("session-2");
    const reassignedOwner = { ...movedOwner, agentId: "agent-2", runId: "run-3" };
    expect(await service.current(reassignedOwner)).toEqual({ available: false });
  });

  it("targets each browser tab explicitly and strips extra tab fields", async () => {
    process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN = "p".repeat(40);
    const tabs = [{ pageId: "page-1", url: "about:blank", title: "First", capabilityToken: "must-not-leak" }];
    const requestMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === "/v1/sessions") return Response.json({ sessionId: "session-1", capabilityToken: "agent-secret", viewerToken: "viewer-secret", pageId: "page-1", tabs });
      if (path.endsWith("/tabs") && init?.method === "POST") return Response.json({ pageId: "page-2", tabs: [...tabs, { pageId: "page-2", url: "about:blank", title: "Second" }] });
      if (path.endsWith("/tabs")) return Response.json({ tabs });
      if (path.endsWith("/tabs/page-2/close")) return Response.json({ tabs });
      return Response.json({ pageId: "page-2", png: "cG5n", tabs });
    });
    const service = createPlaywrightBrowserService(requestMock as unknown as typeof fetch);
    const opened = await service.open(owner);
    expect(JSON.stringify(opened)).not.toContain("must-not-leak");
    expect(await service.tabs(owner)).toMatchObject({ available: true, tabs: [{ pageId: "page-1", title: "First" }] });
    const created = await service.createTab(owner);
    expect(created.pageId).toBe("page-2");
    await service.action(owner, { action: "navigate", pageId: "page-2", url: "https://example.com/" });
    expect(requestMock).toHaveBeenLastCalledWith("http://127.0.0.1:8765/v1/sessions/session-1/navigate?pageId=page-2", expect.objectContaining({ body: JSON.stringify({ url: "https://example.com/" }) }));
    await service.action(owner, { action: "screenshot", pageId: "page-1" });
    expect(requestMock).toHaveBeenLastCalledWith("http://127.0.0.1:8765/v1/sessions/session-1/screenshot?pageId=page-1", expect.objectContaining({ method: "GET" }));
    await service.action(owner, { action: "resize", pageId: "page-2", width: 1024, height: 680 });
    expect(requestMock).toHaveBeenLastCalledWith("http://127.0.0.1:8765/v1/sessions/session-1/resize?pageId=page-2", expect.objectContaining({ body: JSON.stringify({ width: 1024, height: 680 }) }));
    const closed = await service.closeTab(owner, "page-2");
    expect(closed.tabs).toEqual([{ pageId: "page-1", url: "about:blank", title: "First" }]);
    expect(JSON.stringify(closed)).not.toContain("must-not-leak");
  });

  it("keeps the shared service's fail-closed response visible as unavailable", async () => {
    process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN = "p".repeat(40);
    const service = createPlaywrightBrowserService(async () => new Response("disabled", { status: 503 }));
    await expect(service.open(owner)).rejects.toMatchObject({ status: 503, message: "Shared Playwright service is disabled or unavailable" });
  });
  it("retires the matching workspace and rejects input for the former session", async () => {
    process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN = "p".repeat(40);
    let ordinal = 0;
    const request = vi.fn(async (url: string | URL | Request) => {
      const path = new URL(String(url)).pathname;
      if (path === "/v1/sessions") return Response.json({
        sessionId: `session-${++ordinal}`, viewerToken: "viewer", capabilityToken: "agent",
      });
      return Response.json({ ok: true, tabs: [] });
    });
    const service = createPlaywrightBrowserService(request as unknown as typeof fetch);
    const unrelated = { ...owner, issueId: "other-task", workspaceId: "other-workspace" };
    const other = await service.open(unrelated);
    const first = await service.open(owner);
    await service.retireWorkspace(owner.companyId, owner.workspaceId);
    expect(request).toHaveBeenCalledWith(
      `http://127.0.0.1:8765/v1/sessions/${first.sessionId}/close`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(await service.tabs(unrelated)).toMatchObject({ sessionId: other.sessionId });
    const replacement = await service.open(owner);
    await expect(service.input(owner, { sessionId: first.sessionId, pageId: "page" }, {}, "viewer")).rejects.toMatchObject({ status: 409 });
    expect(await service.tabs(owner)).toMatchObject({ sessionId: replacement.sessionId });
  });

});
