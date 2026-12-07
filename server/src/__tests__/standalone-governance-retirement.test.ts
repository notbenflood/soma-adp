import type { Db } from "@paperclipai/db";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { approvalRoutes } from "../routes/approvals.js";
import { authorizationService } from "../services/authorization.js";
import { assertConversationInteractionAvailable } from "../services/issue-thread-interactions.js";

const companyId = "company-1";
const agentId = "agent-1";
const db = {} as Db;

describe("standalone governance retirement", () => {
  it("rejects new standalone approval records before writing", async () => {
    const app = express();
    app.use("/api", approvalRoutes(db));

    const result = await request(app).post(`/api/companies/${companyId}/approvals`);
    expect(result.status).toBe(404);
  });

  it("rejects agent creation and peer changes without verified board approval", async () => {
    const service = authorizationService(db);
    const actor = { type: "agent", source: "agent_jwt", companyId, agentId } as const;

    await expect(service.decide({
      actor,
      action: "agents:create",
      resource: { type: "company", companyId },
    })).resolves.toMatchObject({ allowed: false, reason: "deny_no_grant" });

    await expect(service.decide({
      actor,
      action: "agent_config:update",
      resource: { type: "agent", companyId, agentId: "agent-2" },
      scope: { requiresChangeGrant: true, consentedChange: true },
    })).resolves.toMatchObject({ allowed: false, reason: "deny_no_grant" });
  });

  it("keeps plan confirmations and questions while rejecting standalone decision cards", () => {
    expect(() => assertConversationInteractionAvailable("ask_user_questions", null)).not.toThrow();
    expect(() => assertConversationInteractionAvailable("request_confirmation", {
      type: "issue_document",
      key: "plan",
    })).not.toThrow();
    for (const kind of ["request_confirmation", "request_checkbox_confirmation", "request_item_verdicts"]) {
      expect(() => assertConversationInteractionAvailable(kind, null)).toThrow("Standalone decision cards are turned off");
    }
  });
});
