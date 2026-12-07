import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { heartbeatRuns, issues, type Db } from "@paperclipai/db";
import { forbidden, HttpError } from "../errors.js";
import { assertBoard, getAccessibleResource } from "./authz.js";
import { createPlaywrightBrowserService, type PlaywrightBrowserOwner } from "../services/playwright-browser.js";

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

export function playwrightBrowserRoutes(db: Db, service = createPlaywrightBrowserService()) {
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
    res.locals.playwrightBrowserOwner = {
      companyId: accessible.companyId,
      issueId: accessible.id,
      agentId: accessible.agentId,
      runId: accessible.runId,
      workspaceId: accessible.workspaceId,
    } satisfies PlaywrightBrowserOwner;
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
  router.get(`${basePath}/tabs`, async (req, res) => {
    res.json(await service.tabs(res.locals.playwrightBrowserOwner, actorFor(req)));
  });
  router.post(`${basePath}/tabs`, async (req, res) => {
    z.object({}).strict().parse(req.body ?? {});
    res.json(await service.createTab(res.locals.playwrightBrowserOwner, actorFor(req)));
  });
  router.delete(`${basePath}/tabs/:pageId`, async (req, res) => {
    res.json(await service.closeTab(res.locals.playwrightBrowserOwner, pageIdSchema.parse(req.params.pageId), actorFor(req)));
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
