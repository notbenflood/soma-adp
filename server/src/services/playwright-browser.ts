import { HttpError } from "../errors.js";
import { localPlaywrightAdapterToken } from "./playwright-browser-runtime.js";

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
};

type Session = { sessionId: string; viewerToken: string; agentToken: string; agentId: string | null; workspaceId: string | null; expiresAt: number };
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
  const pendingOpens = new Map<string, { actorKey: string; promise: Promise<{ available: true; sessionId: string; expiresInMs?: number }> }>();

  async function call(path: string, method: "GET" | "POST", token?: string, body?: unknown) {
    // Injected transports are used by contract tests. Production starts its
    // own loopback child and keeps this capability out of agent environments.
    const adapterToken = request === fetch
      ? await localPlaywrightAdapterToken()
      : process.env.PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN;
    if (!adapterToken || !/^[A-Za-z0-9_-]{32,256}$/.test(adapterToken)) {
      throw new HttpError(503, "Shared Playwright service is not configured");
    }
    let response: Response;
    try {
      response = await request(`${SERVICE_BASE}${path}`, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(40_000),
        headers: {
          "content-type": "application/json",
          "x-playwright-adapter-token": adapterToken,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new HttpError(503, "Shared Playwright service is unavailable");
    }
    if (!response.ok) {
      const status = [400, 403, 404, 409, 423, 429].includes(response.status) ? response.status : 503;
      throw new HttpError(status, response.status === 503
        ? "Shared Playwright service is disabled or unavailable"
        : "Shared Playwright service refused the request");
    }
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
    if (!session || Date.now() >= session.expiresAt) {
      sessions.delete(key);
      return null;
    }
    if (session.agentId !== owner.agentId || session.workspaceId !== owner.workspaceId) {
      sessions.delete(key);
      try {
        await call(`/v1/sessions/${encodeURIComponent(session.sessionId)}/close`, "POST", session.viewerToken);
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

  async function createOrReuse(owner: PlaywrightBrowserOwner) {
    const existing = await current(owner);
    if (existing) return { available: true as const, sessionId: existing.sessionId };
    const created = await call("/v1/sessions", "POST", undefined, {
      owner: {
        app: "paperclip",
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
    };
    sessions.set(sessionKey(owner), session);
    // The service also returns an agent capability; never forward it.
    return { ...publicState(created), available: true as const, sessionId: session.sessionId, expiresInMs: typeof created.expiresInMs === "number" ? created.expiresInMs : SESSION_TTL_MS };
  }

  async function open(owner: PlaywrightBrowserOwner, actor: Actor = { type: "board" }) {
    const key = sessionKey(owner);
    assertCurrentRun(owner, actor);
    const actorKey = JSON.stringify([owner.workspaceId, owner.agentId]);
    const pending = pendingOpens.get(key);
    if (pending) {
      if (pending.actorKey === actorKey) return pending.promise;
      await pending.promise.catch(() => undefined);
      return open(owner, actor);
    }
    // Defer work until after the promise is registered, so overlapping calls
    // cannot both observe a missing session and create orphaned browsers.
    const promise = Promise.resolve().then(() => createOrReuse(owner));
    pendingOpens.set(key, { actorKey, promise });
    try {
      return await promise;
    } finally {
      if (pendingOpens.get(key)?.promise === promise) pendingOpens.delete(key);
    }
  }

  return {
    async current(owner: PlaywrightBrowserOwner, actor: Actor = { type: "board" }, pageId?: string) {
      const session = await current(owner);
      if (!session) return { available: false };
      try {
        const state = await call(pagePath(session.sessionId, "snapshot", pageId), "GET", tokenFor(session, owner, actor));
        session.expiresAt = Date.now() + SESSION_TTL_MS;
        return { ...publicState(state), available: true, sessionId: session.sessionId };
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) sessions.delete(sessionKey(owner));
        throw error;
      }
    },

    open,

    async tabs(owner: PlaywrightBrowserOwner, actor: Actor = { type: "board" }) {
      const session = await current(owner);
      if (!session) return { available: false, tabs: [] };
      const result = await call(`/v1/sessions/${encodeURIComponent(session.sessionId)}/tabs`, "GET", tokenFor(session, owner, actor));
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      return { ...publicState(result), tabs: publicTabs(result.tabs), available: true, sessionId: session.sessionId };
    },

    async createTab(owner: PlaywrightBrowserOwner, actor: Actor = { type: "board" }) {
      const session = await current(owner);
      if (!session) throw new HttpError(404, "Browser session is not open");
      const result = await call(`/v1/sessions/${encodeURIComponent(session.sessionId)}/tabs`, "POST", tokenFor(session, owner, actor), {});
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      return { ...publicState(result), available: true, sessionId: session.sessionId };
    },

    async closeTab(owner: PlaywrightBrowserOwner, pageId: string, actor: Actor = { type: "board" }) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(pageId)) throw new HttpError(400, "Invalid browser tab");
      const session = await current(owner);
      if (!session) throw new HttpError(404, "Browser session is not open");
      const result = await call(`/v1/sessions/${encodeURIComponent(session.sessionId)}/tabs/${encodeURIComponent(pageId)}/close`, "POST", tokenFor(session, owner, actor), {});
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      return { ...publicState(result), tabs: publicTabs(result.tabs), available: true, sessionId: session.sessionId };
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
      const result = await call(pagePath(session.sessionId, action, pageId), method, token, method === "POST" ? body : undefined);
      if (action === "close") {
        sessions.delete(sessionKey(owner));
        return { available: false };
      }
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      return { ...publicState(result), available: true, sessionId: session.sessionId };
    },
  };
}
