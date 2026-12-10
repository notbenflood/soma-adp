import type { Db } from "@paperclipai/db";
import { HttpError } from "../errors.js";
import { localBrowserHost, type BrowserHost, type BrowserTransport } from "./playwright-browser-runtime.js";

const SERVICE_BASE = "http://127.0.0.1:8765";
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SCREENSHOT_CHARS = 20_000_000;
const ACTIONS = new Set(["snapshot", "screenshot", "resize", "refresh", "navigate", "back", "forward", "click", "type", "press", "takeover", "resume", "close"]);

export type PlaywrightBrowserOwner = {
  companyId: string;
  issueId: string;
  workspaceId: string | null;
  agentId: string | null;
  runId: string | null;
  host?: BrowserHost | null;
};

type Session = { sessionId: string; viewerToken: string; agentToken: string; agentId: string | null; workspaceId: string | null; expiresAt: number; hostKey: string; transport: BrowserTransport; lifetime: AbortController };
type ServiceValue = Record<string, unknown>;
type PublicState = { pageId?: string; url?: string; title?: string; text?: string; png?: string; takenOver?: boolean; tabs?: { pageId: string; url: string; title: string }[] };
type Actor = { type: "board" } | { type: "agent"; agentId: string; runId: string };

function sessionKey(owner: PlaywrightBrowserOwner) {
  return `${owner.companyId}:${owner.issueId}`;
}

function safeValue(value: unknown): ServiceValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(503, "Shared Playwright service returned an invalid response");
  }
  const result = value as ServiceValue;
  if (typeof result.png === "string" && result.png.length > MAX_SCREENSHOT_CHARS) {
    throw new HttpError(502, "Browser screenshot exceeded the response limit");
  }
  return result;
}

function publicState(value: unknown): PublicState {
  const result = safeValue(value);
  const allowed: PublicState = {};
  for (const key of ["pageId", "url", "title", "text", "png"] as const) {
    if (typeof result[key] === "string") allowed[key] = result[key];
  }
  if (typeof result.takenOver === "boolean") allowed.takenOver = result.takenOver;
  if (Array.isArray(result.tabs)) allowed.tabs = publicTabs(result.tabs);
  return allowed;
}

function publicTabs(value: unknown) {
  if (!Array.isArray(value) || value.length > 32) throw new HttpError(503, "Shared Playwright service returned invalid tabs");
  return value.map((entry) => {
    const tab = safeValue(entry);
    if (typeof tab.pageId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tab.pageId)) {
      throw new HttpError(503, "Shared Playwright service returned an invalid tab");
    }
    return { pageId: tab.pageId, url: typeof tab.url === "string" ? tab.url : "", title: typeof tab.title === "string" ? tab.title : "" };
  });
}

function pagePath(sessionId: string, action: string, pageId?: string) {
  if (pageId !== undefined && !/^[A-Za-z0-9_-]{1,128}$/.test(pageId)) throw new HttpError(400, "Invalid browser tab");
  return `/v1/sessions/${encodeURIComponent(sessionId)}/${action}${pageId ? `?pageId=${encodeURIComponent(pageId)}` : ""}`;
}

/** Server-side adapter for the shared /tools/playwright service. Capabilities
 * stay in this process and are never returned to the PWA. */
export function createPlaywrightBrowserService(request: typeof fetch = fetch) {
  const sessions = new Map<string, Session>();
  const pendingOpens = new Map<string, { actorKey: string; owner: PlaywrightBrowserOwner; lifetime: AbortController; promise: Promise<{ available: true; sessionId: string; expiresInMs?: number }> }>();

  async function connect(owner: PlaywrightBrowserOwner): Promise<BrowserTransport> {
    if (request === fetch) {
      if (owner.host === null) throw new HttpError(503, "The selected browser host is unavailable");
      return (owner.host ?? localBrowserHost()).connect();
    }
    const token = process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN;
    if (!token) throw new HttpError(503, "Shared Playwright service is not configured");
    return { token, request: (path, init) => request(`${SERVICE_BASE}${path}`, init) };
  }

  const hostKey = (owner: PlaywrightBrowserOwner) => owner.host === null ? "unavailable" : (owner.host?.key ?? "local");

  function forget(key: string, session: Session) {
    if (sessions.get(key) === session) sessions.delete(key);
    session.lifetime.abort();
  }

  async function upstream(transport: BrowserTransport, path: string, method: "GET" | "POST", token?: string, body?: unknown, viewer?: string, signal?: AbortSignal) {
    const adapterToken = transport.token;
    if (!adapterToken || !/^[A-Za-z0-9_-]{32,256}$/.test(adapterToken)) {
      throw new HttpError(503, "Shared Playwright service is not configured");
    }
    let response: Response;
    try {
      response = await transport.request(path, {
        method,
        redirect: "error",
        signal: signal ?? AbortSignal.timeout(40_000),
        headers: {
          "content-type": "application/json",
          "x-playwright-adapter-token": adapterToken,
          ...(viewer ? { "x-playwright-viewer": viewer } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new HttpError(503, "Shared Playwright service is unavailable");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const status = [400, 403, 404, 409, 423, 429].includes(response.status) ? response.status : 503;
      throw new HttpError(status, response.status === 503
        ? "Shared Playwright service is disabled or unavailable"
        : "Shared Playwright service refused the request");
    }
    return response;
  }

  async function call(transport: BrowserTransport, path: string, method: "GET" | "POST", token?: string, body?: unknown, viewer?: string, signal?: AbortSignal) {
    const response = await upstream(transport, path, method, token, body, viewer, signal);
    try {
      return safeValue(await response.json());
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, "Shared Playwright service returned an invalid response");
    }
  }

  async function current(owner: PlaywrightBrowserOwner) {
    const key = sessionKey(owner);
    const session = sessions.get(key);
    if (!session) return null;
    if (session.transport.closed?.aborted || Date.now() >= session.expiresAt) {
      forget(key, session);
      return null;
    }
    if (session.agentId !== owner.agentId || session.workspaceId !== owner.workspaceId || session.hostKey !== hostKey(owner)) {
      forget(key, session);
      try {
        await discard(session);
      } catch {
        // Locally invalidate even if the remote browser already expired or is unavailable.
      }
      return null;
    }
    return session;
  }

  function assertCurrentRun(owner: PlaywrightBrowserOwner, actor: Actor) {
    if (actor.type === "agent" && (!owner.runId || actor.agentId !== owner.agentId || actor.runId !== owner.runId)) {
      throw new HttpError(403, "Browser control requires the current task run");
    }
  }

  function tokenFor(session: Session, owner: PlaywrightBrowserOwner, actor: Actor) {
    assertCurrentRun(owner, actor);
    return actor.type === "board" ? session.viewerToken : session.agentToken;
  }

  async function createOrReuse(owner: PlaywrightBrowserOwner, lifetime: AbortController) {
    const existing = await current(owner);
    if (existing && !existing.lifetime.signal.aborted) return { available: true as const, sessionId: existing.sessionId };
    const transport = await connect(owner);
    if (lifetime.signal.aborted) throw new HttpError(409, "The task workspace closed");
    const created = await call(transport, "/v1/sessions", "POST", undefined, {
      owner: {
        app: "paperclip",
        companyId: owner.companyId,
        workspaceId: owner.workspaceId ?? owner.issueId,
        taskId: owner.issueId,
        agentId: owner.agentId ?? "",
        runId: owner.runId ?? "",
      },
    });
    if (typeof created.sessionId !== "string" || typeof created.viewerToken !== "string" || typeof created.capabilityToken !== "string") {
      throw new HttpError(503, "Shared Playwright service returned an invalid session");
    }
    const session: Session = {
      sessionId: created.sessionId,
      viewerToken: created.viewerToken,
      agentToken: created.capabilityToken,
      agentId: owner.agentId,
      workspaceId: owner.workspaceId,
      expiresAt: Date.now() + SESSION_TTL_MS,
      hostKey: hostKey(owner),
      transport,
      lifetime: new AbortController(),
    };
    if (lifetime.signal.aborted) {
      await discard(session);
      throw new HttpError(409, "The task workspace closed");
    }
    if (transport.closed?.aborted) throw new HttpError(503, "The browser host is unavailable");
    const key = sessionKey(owner);
    sessions.set(key, session);
    transport.closed?.addEventListener("abort", () => forget(key, session), {
      once: true,
      signal: session.lifetime.signal,
    });
    // The service also returns an agent capability; never forward it.
    return { ...publicState(created), available: true as const, sessionId: session.sessionId, expiresInMs: typeof created.expiresInMs === "number" ? created.expiresInMs : SESSION_TTL_MS };
  }

  async function open(owner: PlaywrightBrowserOwner, actor: Actor = { type: "board" }) {
    const key = sessionKey(owner);
    assertCurrentRun(owner, actor);
    const actorKey = JSON.stringify([owner.workspaceId, owner.agentId, hostKey(owner)]);
    const pending = pendingOpens.get(key);
    if (pending) {
      if (pending.actorKey === actorKey) return pending.promise;
      await pending.promise.catch(() => undefined);
      return open(owner, actor);
    }
    // Defer work until after the promise is registered, so overlapping calls
    // cannot both observe a missing session and create orphaned browsers.
    for (const [id, session] of sessions) {
      if (Date.now() < session.expiresAt) continue;
      forget(id, session);
    }
    const lifetime = new AbortController();
    const promise = Promise.resolve().then(() => createOrReuse(owner, lifetime));
    pendingOpens.set(key, { actorKey, owner, lifetime, promise });
    try {
      return await promise;
    } finally {
      if (pendingOpens.get(key)?.promise === promise) pendingOpens.delete(key);
    }
  }

  async function discard(session: Session) {
    session.lifetime.abort();
    const response = await upstream(session.transport, `/v1/sessions/${encodeURIComponent(session.sessionId)}/close`, "POST", session.viewerToken, undefined, undefined, AbortSignal.timeout(3000));
    await response.body?.cancel();
  }

  async function retire(matches: (key: string, workspaceId: string | null) => boolean) {
    for (const [key, pending] of pendingOpens) {
      if (matches(key, pending.owner.workspaceId)) pending.lifetime.abort();
    }
    const closures = [];
    for (const [key, session] of sessions) {
      if (!matches(key, session.workspaceId)) continue;
      forget(key, session);
      closures.push(discard(session));
    }
    await Promise.allSettled(closures);
  }

  return {
    retireWorkspace: (companyId: string, workspaceId: string) =>
      retire((key, candidate) => key.startsWith(`${companyId}:`) && candidate === workspaceId),
    shutdown: () => retire(() => true),

    async current(owner: PlaywrightBrowserOwner, actor: Actor = { type: "board" }, pageId?: string) {
      const session = await current(owner);
      if (!session) return { available: false };
      try {
        const state = await call(session.transport, pagePath(session.sessionId, "snapshot", pageId), "GET", tokenFor(session, owner, actor));
        session.expiresAt = Date.now() + SESSION_TTL_MS;
        return { ...publicState(state), available: true, sessionId: session.sessionId };
      } catch (error) {
        if (error instanceof HttpError && error.status === 404 && sessions.get(sessionKey(owner)) === session) {
          forget(sessionKey(owner), session);
        }
        throw error;
      }
    },

    open,

    async tabs(owner: PlaywrightBrowserOwner, actor: Actor = { type: "board" }) {
      const session = await current(owner);
      if (!session) return { available: false, tabs: [], ...(owner.host === null ? { unavailable: true } : {}) };
      try {
        const result = await call(session.transport, `/v1/sessions/${encodeURIComponent(session.sessionId)}/tabs`, "GET", tokenFor(session, owner, actor));
        session.expiresAt = Date.now() + SESSION_TTL_MS;
        return { ...publicState(result), tabs: publicTabs(result.tabs), available: true, sessionId: session.sessionId };
      } catch (error) {
        if (session.transport.closed?.aborted || (error instanceof HttpError && error.status === 404)) {
          forget(sessionKey(owner), session);
          return { available: false, tabs: [], ended: true };
        }
        throw error;
      }
    },

    async createTab(owner: PlaywrightBrowserOwner, actor: Actor = { type: "board" }) {
      const session = await current(owner);
      if (!session) throw new HttpError(404, "Browser session is not open");
      const result = await call(session.transport, `/v1/sessions/${encodeURIComponent(session.sessionId)}/tabs`, "POST", tokenFor(session, owner, actor), {});
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      return { ...publicState(result), available: true, sessionId: session.sessionId };
    },

    async closeTab(owner: PlaywrightBrowserOwner, pageId: string, actor: Actor = { type: "board" }, viewer?: string) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(pageId)) throw new HttpError(400, "Invalid browser tab");
      const session = await current(owner);
      if (!session) throw new HttpError(404, "Browser session is not open");
      const result = await call(session.transport, `/v1/sessions/${encodeURIComponent(session.sessionId)}/tabs/${encodeURIComponent(pageId)}/close`, "POST", tokenFor(session, owner, actor), {}, viewer);
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      return { ...publicState(result), tabs: publicTabs(result.tabs), available: true, sessionId: session.sessionId };
    },

    async watch(owner: PlaywrightBrowserOwner, view: { sessionId: string; pageId: string; connection: string; mode: string }, viewer: string, signal: AbortSignal) {
      const session = sessions.get(sessionKey(owner))?.sessionId === view.sessionId ? await current(owner) : null;
      if (!session || session.sessionId !== view.sessionId || session.lifetime.signal.aborted) {
        throw new HttpError(409, "The browser session ended");
      }
      const path = `${pagePath(session.sessionId, "live", view.pageId)}&connection=${view.connection}&mode=${view.mode}`;
      return upstream(session.transport, path, "GET", session.viewerToken, undefined, viewer, AbortSignal.any([signal, session.lifetime.signal]));
    },

    async input(owner: PlaywrightBrowserOwner, view: { sessionId: string; pageId: string }, input: unknown, viewer: string) {
      const session = sessions.get(sessionKey(owner))?.sessionId === view.sessionId ? await current(owner) : null;
      if (!session || session.sessionId !== view.sessionId || session.lifetime.signal.aborted) {
        throw new HttpError(409, "The browser session ended");
      }
      try {
        const signal = AbortSignal.any([session.lifetime.signal, AbortSignal.timeout(40_000)]);
        const result = await call(session.transport, pagePath(session.sessionId, "input", view.pageId), "POST", session.viewerToken, input, viewer, signal);
        return { epoch: result.epoch, control: result.control, private: result.private };
      } catch (error) {
        if (session.lifetime.signal.aborted) throw new HttpError(409, "The browser session ended");
        throw error;
      }
    },

    async action(owner: PlaywrightBrowserOwner, input: Record<string, unknown>, actor: Actor = { type: "board" }) {
      const action = input.action;
      if (typeof action !== "string" || !ACTIONS.has(action) || action === "open") {
        throw new HttpError(400, "Unsupported browser action");
      }
      const session = await current(owner);
      if (!session) throw new HttpError(404, "Browser session is not open");
      const token = tokenFor(session, owner, actor);
      if (actor.type === "agent" && ["takeover", "resume", "close"].includes(action)) {
        throw new HttpError(403, "This browser action is available to board users only");
      }
      const method = action === "snapshot" || action === "screenshot" ? "GET" : "POST";
      const body = action === "navigate" ? { url: input.url }
        : action === "resize" ? { width: input.width, height: input.height }
        : action === "click" ? { x: input.x, y: input.y }
          : action === "type" ? { text: input.text }
            : action === "press" ? { key: input.key } : {};
      const pageId = typeof input.pageId === "string" ? input.pageId : undefined;
      const result = await call(session.transport, pagePath(session.sessionId, action, pageId), method, token, method === "POST" ? body : undefined);
      if (action === "close") {
        forget(sessionKey(owner), session);
        return { available: false };
      }
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      return { ...publicState(result), available: true, sessionId: session.sessionId };
    },
  };
}

const browserServices = new WeakMap<Db, ReturnType<typeof createPlaywrightBrowserService>>();

export function taskBrowserService(db: Db) {
  let service = browserServices.get(db);
  if (!service) {
    service = createPlaywrightBrowserService();
    browserServices.set(db, service);
  }
  return service;
}
