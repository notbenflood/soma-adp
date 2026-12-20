import { Router } from "express";
import { agents, type Db } from "@soma-adp/db";
import { and, eq } from "drizzle-orm";
import { projectToolContext } from "../services/project-tool-context.js";
import { isProjectToolDiscovery, PROJECT_TOOL_MCP_PATH } from "../services/project-tool-protocol.js";
import { agentRunWritesRevoked } from "../agent-run-cancellation.js";
import { SAVED_WORKSPACE_HANDBACK_DENIED } from "../services/recovery/origins.js";
import { callProjectTool, projectToolDefinitions, PROJECT_TASK_PROPOSAL_TOOL } from "../services/project-tools.js";
import { assertCompanyAccess } from "./authz.js";
import { forbidden } from "../errors.js";
import {
  canSetTaskIntroduction,
  setTaskIntroduction,
  TASK_INTRODUCTION_TOOL,
} from "../services/task-introduction.js";

/** Mounted after actor middleware; connection-scoped tokens cannot authenticate here. */
export function projectToolRoutes(db: Db) {
  const router = Router();
  router.post(PROJECT_TOOL_MCP_PATH, async (req, res) => {
    const context = await projectToolContext(db, req.actor);
    assertCompanyAccess(req, context.run.companyId);
    const handbackIssueId = res.locals.savedWorkspaceHandbackProjectIssueId;
    if (handbackIssueId && agentRunWritesRevoked(context.run)) {
      return res.status(403).json({ error: "This run was cancelled", code: "agent_run_cancelled" });
    }
    if (handbackIssueId && (handbackIssueId !== context.issue.id || !isProjectToolDiscovery(req))) {
      throw forbidden(SAVED_WORKSPACE_HANDBACK_DENIED);
    }
    const { id = null, method, params } = req.body;
    const send = (result: unknown) => res.json({ jsonrpc: "2.0", id, result });
    if (method === "initialize") return send({ protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "paperclip-project-tools", version: "1" } });
    if (method === "notifications/initialized") return res.status(202).end();
    if (handbackIssueId && method === "tools/list") return send({ tools: [] });
    const projectDefinitions: Array<{ name: string; description: string; inputSchema: unknown }> = projectToolDefinitions(context.issue.workMode, true);
    const [agent] = await db.select({ role: agents.role }).from(agents).where(and(
      eq(agents.id, context.run.agentId), eq(agents.companyId, context.run.companyId),
    ));
    if (agent?.role === "ceo" && ["standard", "planning"].includes(context.issue.workMode)) {
      projectDefinitions.push(PROJECT_TASK_PROPOSAL_TOOL);
    }
    const definitions = canSetTaskIntroduction(context)
      ? [...projectDefinitions, TASK_INTRODUCTION_TOOL]
      : projectDefinitions;
    if (method === "tools/list") return send({ tools: definitions });
    if (method !== "tools/call") return res.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
    try {
      if (!definitions.some(tool => tool.name === params?.name)) throw forbidden("Tool is unavailable in this mode");
      if (params.name === TASK_INTRODUCTION_TOOL.name) {
        const result = await setTaskIntroduction(db, req.actor, params.arguments ?? {});
        return send({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
      }
      const apiUrl = process.env.PAPERCLIP_API_URL;
      if (!apiUrl) throw new Error("Soma API origin is unavailable");
      const result = await callProjectTool({
        name: params.name, arguments: params.arguments ?? {}, apiUrl,
        token: req.header("authorization")!.replace(/^Bearer\s+/i, ""),
        companyId: context.run.companyId, issueId: context.issue.id, agentId: context.run.agentId,
        conversation: Boolean(context.issue.conversationAgentId),
      });
      return send({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
    } catch (error) {
      return send({ isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Project tool failed" }] });
    }
  });
  return router;
}
