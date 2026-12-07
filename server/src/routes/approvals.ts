import { Router, type Request, type Response } from "express";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { agents, issueThreadInteractions, issues, type Db } from "@paperclipai/db";
import { accessService, approvalService, issueApprovalService } from "../services/index.js";
import { assertBoard, assertCompanyAccess, getAccessibleResource } from "./authz.js";
import { redactEventPayload } from "../redaction.js";
import { approvalReadSqlCondition, canActorReadApproval, issueReadSqlCondition } from "../services/authorization.js";
import { evaluateAgentInvokability } from "../services/agent-invokability.js";

function redactApprovalPayload<T extends { payload: Record<string, unknown> }>(approval: T): T {
  return {
    ...approval,
    payload: redactEventPayload(approval.payload) ?? {},
  };
}

export function approvalRoutes(db: Db) {
  const router = Router();
  router.param("id", async (req, res, next, id) => {
    try {
      if (!(await canActorReadApproval(db, req.actor, id))) {
        res.status(404).json({ error: "Approval not found" });
        return;
      }
      next();
    } catch (error) { next(error); }
  });
  const svc = approvalService(db);
  const access = accessService(db);
  const issueApprovalsSvc = issueApprovalService(db);

  async function assertApprovalAccessAllowed(req: Request, res: Response, companyId: string) {
    const decision = await access.decide({
      actor: req.actor,
      action: "company_scope:read",
      resource: { type: "company", companyId },
    });
    if (decision.allowed) return true;
    res.status(403).json({ error: "Approvals are outside this actor's authorization boundary" });
    return false;
  }

  router.get("/companies/:companyId/approvals", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertApprovalAccessAllowed(req, res, companyId))) return;
    const status = req.query.status as string | undefined;
    const result = await svc.list(companyId, status, await approvalReadSqlCondition(db, req.actor));
    res.json(result.map((approval) => redactApprovalPayload(approval)));
  });

  router.get("/companies/:companyId/approvals/task-requests", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    if (!req.actor.userId) {
      res.status(403).json({ error: "Board user context required" });
      return;
    }
    if (!(await assertApprovalAccessAllowed(req, res, companyId))) return;
    const interaction = issueThreadInteractions;
    const rows = await db
      .select({
        id: interaction.id,
        issueId: interaction.issueId,
        issueIdentifier: issues.identifier,
        issueTitle: issues.title,
        addresseeAgentId: interaction.addresseeAgentId,
      })
      .from(interaction)
      .innerJoin(issues, and(eq(issues.id, interaction.issueId), eq(issues.companyId, interaction.companyId)))
      .where(and(
        eq(interaction.companyId, companyId),
        eq(interaction.status, "pending"),
        or(isNull(interaction.addresseeUserId), eq(interaction.addresseeUserId, req.actor.userId)),
        or(
          eq(interaction.kind, "connection_intent"),
          and(
            eq(interaction.kind, "request_confirmation"),
            sql`${interaction.payload} ?| ARRAY['toolAction', 'secretProposal', 'connectionAuthorization']`,
          ),
        ),
        await issueReadSqlCondition(db, req.actor),
      ))
      .orderBy(desc(interaction.updatedAt), desc(interaction.id));
    const roster = rows.some(row => row.addresseeAgentId)
      ? await db.select({
          id: agents.id,
          companyId: agents.companyId,
          name: agents.name,
          reportsTo: agents.reportsTo,
          status: agents.status,
        }).from(agents).where(eq(agents.companyId, companyId))
      : [];
    const byId = new Map(roster.map(agent => [agent.id, agent]));
    const boardRows = rows.filter(row =>
      !row.addresseeAgentId || !evaluateAgentInvokability(byId.get(row.addresseeAgentId), roster).invokable,
    );
    res.json(boardRows.map(({ id, issueId, issueIdentifier, issueTitle }) => ({ id, issueId, issueIdentifier, issueTitle })));
  });

  router.get("/approvals/:id", async (req, res) => {
    const id = req.params.id as string;
    const approval = await getAccessibleResource(req, res, svc.getById(id), "Approval not found");
    if (!approval) return;
    if (!(await assertApprovalAccessAllowed(req, res, approval.companyId))) return;
    res.json(redactApprovalPayload(approval));
  });

  router.get("/approvals/:id/issues", async (req, res) => {
    const id = req.params.id as string;
    const approval = await getAccessibleResource(req, res, svc.getById(id), "Approval not found");
    if (!approval) return;
    if (!(await assertApprovalAccessAllowed(req, res, approval.companyId))) return;
    const issues = await issueApprovalsSvc.listIssuesForApproval(id);
    res.json(issues);
  });

  router.get("/approvals/:id/comments", async (req, res) => {
    const id = req.params.id as string;
    const approval = await getAccessibleResource(req, res, svc.getById(id), "Approval not found");
    if (!approval) return;
    const comments = await svc.listComments(id);
    res.json(comments);
  });

  return router;
}
