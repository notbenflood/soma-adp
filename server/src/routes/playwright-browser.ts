import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Router, type Request } from "express";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { heartbeatRuns, issues, type Db } from "@paperclipai/db";
import { forbidden, HttpError } from "../errors.js";
import { assertBoard, getAccessibleResource } from "./authz.js";
import { taskBrowserService, type PlaywrightBrowserOwner } from "../services/playwright-browser.js";

import { createBrowserHostResolver } from "../services/playwright-browser-host.js";
import { environmentRuntimeService, type EnvironmentRuntimeService } from "../services/environment-runtime.js";
import type { BrowserHost } from "../services/playwright-browser-runtime.js";

const issueIdSchema = z.string().uuid();
const pageIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const pageInput = { pageId: pageIdSchema.optional() };
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open") }).strict(),
  z.object({ action: z.enum(["snapshot", "screenshot"]), ...pageInput }).strict(),
  z.object({ action: z.literal("resize"), ...pageInput, width: z.number().int().min(320).max(3840), height: z.number().int().min(240).max(2160) }).strict(),
  z.object({ action: z.enum(["takeover", "resume", "close"]) }).strict(),
  z.object({ action: z.literal("navigate"), ...pageInput, url: z.string().url().max(4096) }).strict(),
  z.object({ action: z.enum(["back", "forward"]), ...pageInput }).strict(),
  z.object({ action: z.literal("refresh"), ...pageInput }).strict(),
  z.object({ action: z.literal("click"), ...pageInput, x: z.number().finite().min(0).max(3840), y: z.number().finite().min(0).max(2160) }).strict(),
  z.object({ action: z.literal("type"), ...pageInput, text: z.string().max(2000) }).strict(),
  z.object({ action: z.literal("press"), ...pageInput, key: z.enum(["Enter", "Tab", "Escape", "ArrowUp", "ArrowDown", "Backspace"]) }).strict(),
]);

const viewerId = z.string().uuid();
const connection = z.string().uuid();
const mode = z.enum(["frames", "video"]);
const binding = { sessionId: z.string().uuid(), pageId: pageIdSchema, connection };
const inputBinding = { ...binding, sequence: z.number().int().positive(), epoch: z.number().int().nonnegative() };
const unit = z.number().finite().min(0).max(1);
const wheel = z.number().finite().min(-4000).max(4000);
const key = z.string().regex(/^(?:(?:ControlOrMeta|Shift|Alt|Control|Meta)\+){0,4}(?:[A-Za-z0-9]|Enter|Tab|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Backspace|Delete|PageUp|PageDown|Home|End|Space)$/);
const liveInput = z.discriminatedUnion("action", [
  z.object({ ...inputBinding, action: z.enum(["takeover", "release", "back", "forward", "refresh"]) }).strict(),
  z.object({ ...inputBinding, action: z.literal("privacy"), enabled: z.boolean() }).strict(),
  z.object({ ...inputBinding, action: z.literal("pointer"), x: unit, y: unit, button: z.enum(["left", "middle", "right"]), count: z.number().int().min(1).max(3) }).strict(),
  z.object({ ...inputBinding, action: z.literal("wheel"), x: wheel, y: wheel }).strict(),
  z.object({ ...inputBinding, action: z.literal("key"), key }).strict(),
  z.object({ ...inputBinding, action: z.literal("text"), text: z.string().min(1).max(2000) }).strict(),
  z.object({ ...inputBinding, action: z.literal("navigate"), url: z.string().url().max(4096) }).strict(),
]);

function viewerFor(req: Request) {
  if (req.actor.type !== "board" || !req.actor.userId) throw forbidden("A signed-in user is required");
  const client = viewerId.parse(req.get("x-paperclip-browser-viewer"));
  return createHash("sha256").update(JSON.stringify([req.actor.userId, client])).digest("hex");
}

export function playwrightBrowserRoutes(
  db: Db,
  service = taskBrowserService(db),
  runtime: EnvironmentRuntimeService = environmentRuntimeService(db),
) {
  const resolveHost = createBrowserHostResolver(db, runtime);
  const router = Router();
  const basePath = "/issues/:issueId/playwright-browser";
  router.use(basePath, async (req, res, next) => {
    if (req.actor.type === "board") assertBoard(req);
    else if (req.actor.type !== "agent") throw forbidden("Browser access requires an active task agent or board user");
    const issueId = req.params.issueId;
    if (!issueIdSchema.safeParse(issueId).success) throw new HttpError(404, "Task not found");
    const [issue] = await db.select({
      id: issues.id,
      companyId: issues.companyId,
      agentId: issues.assigneeAgentId,
      runId: issues.executionRunId,
      workspaceId: issues.executionWorkspaceId,
      projectId: issues.projectId,
      executionWorkspaceSettings: issues.executionWorkspaceSettings,
    }).from(issues).where(eq(issues.id, issueId)).limit(1);
    const accessible = await getAccessibleResource(req, res, issue, "Task not found");
    if (!accessible) return;
    if (req.actor.type === "agent") {
      const agentId = req.actor.agentId;
      const runId = req.actor.runId;
      if (!agentId || !runId || accessible.agentId !== agentId || accessible.runId !== runId) {
        throw new HttpError(404, "Task run not found");
      }
      const [run] = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
        eq(heartbeatRuns.id, runId),
        eq(heartbeatRuns.issueId, accessible.id),
        eq(heartbeatRuns.companyId, accessible.companyId),
        eq(heartbeatRuns.agentId, agentId),
        eq(heartbeatRuns.status, "running"),
      )).limit(1);
      if (!run) throw new HttpError(404, "Task run not found");
    }
    const owner: PlaywrightBrowserOwner = {
      companyId: accessible.companyId,
      issueId: accessible.id,
      agentId: accessible.agentId,
      runId: accessible.runId,
      workspaceId: accessible.workspaceId,
    };
    if (owner.workspaceId) {
      const { assertTaskWorkspaceExecutionAccess } = await import("../services/task-workspace-access.js");
      await assertTaskWorkspaceExecutionAccess(db, req.actor, owner.companyId, { issueId, workspaceId: owner.workspaceId });
    }
    let host: BrowserHost | null;
    try { host = await resolveHost(owner, accessible); }
    catch { host = null; }
    res.locals.playwrightBrowserOwner = { ...owner, host };
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
    next();
  });

  router.get(basePath, async (_req, res) => {
    const actor = _req.actor.type === "agent"
      ? { type: "agent" as const, agentId: _req.actor.agentId ?? "", runId: _req.actor.runId ?? "" }
      : { type: "board" as const };
    const pageId = _req.query.pageId === undefined ? undefined : pageIdSchema.parse(_req.query.pageId);
    res.json(await service.current(res.locals.playwrightBrowserOwner, actor, pageId));
  });
  const actorFor = (req: import("express").Request) => req.actor.type === "agent"
    ? { type: "agent" as const, agentId: req.actor.agentId ?? "", runId: req.actor.runId ?? "" }
    : { type: "board" as const };
  router.get(`${basePath}/live`, async (req, res) => {
    const viewer = viewerFor(req);
    const view = z.object({ ...binding, mode }).strict().parse(req.query);
    const disconnected = new AbortController();
    res.once("close", () => disconnected.abort());
    const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(30_000)]);
    const upstream = await service.watch(res.locals.playwrightBrowserOwner, view, viewer, signal);
    if (!upstream.body) throw new HttpError(503, "Browser preview is unavailable");
    res.set({
      "Content-Type": "application/octet-stream",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    await pipeline(Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream), res, { signal })
      .catch(() => undefined);
  });
  router.post(`${basePath}/input`, async (req, res) => {
    const viewer = viewerFor(req);
    const parsed = liveInput.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, "Invalid browser input");
    const { sessionId, pageId, ...input } = parsed.data;
    res.json(await service.input(res.locals.playwrightBrowserOwner, { sessionId, pageId }, input, viewer));
  });
  router.get(`${basePath}/tabs`, async (req, res) => {
    res.json(await service.tabs(res.locals.playwrightBrowserOwner, actorFor(req)));
  });
  router.post(`${basePath}/tabs`, async (req, res) => {
    z.object({}).strict().parse(req.body ?? {});
    res.json(await service.createTab(res.locals.playwrightBrowserOwner, actorFor(req)));
  });
  router.delete(`${basePath}/tabs/:pageId`, async (req, res) => {
    res.json(await service.closeTab(res.locals.playwrightBrowserOwner, pageIdSchema.parse(req.params.pageId), actorFor(req), req.get("x-paperclip-browser-viewer") ? viewerFor(req) : undefined));
  });
  router.post(`${basePath}/actions`, async (req, res) => {
    const input = actionSchema.parse(req.body);
    const owner = res.locals.playwrightBrowserOwner as PlaywrightBrowserOwner;
    const actor = req.actor.type === "agent"
      ? { type: "agent" as const, agentId: req.actor.agentId ?? "", runId: req.actor.runId ?? "" }
      : { type: "board" as const };
    if (input.action === "open") res.json(await service.open(owner, actor));
    else res.json(await service.action(owner, input, actor));
  });
  return router;
}
