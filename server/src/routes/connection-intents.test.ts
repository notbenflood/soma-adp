import express from "express";
import request from "supertest";
import { errorHandler } from "../middleware/error-handler.js";
import { runtimeConnectionIntentRoutes } from "./connection-intents.js";
import { describe, expect, it, vi } from "vitest";
import { wakeConnectionIntentAfterResolution } from "./connection-intents.js";

describe("connection intent continuation wake contract", () => {
  it.each([
    ["accepted", "connected"],
    ["rejected", "declined"],
  ])(
    "emits one idempotent continuation wake for %s intents",
    async (status) => {
      const wakeup = vi.fn().mockResolvedValue(undefined);

      await wakeConnectionIntentAfterResolution({ wakeup } as never, {
        loaded: {
          issue: {
            id: "issue-123",
            assigneeAgentId: "agent-123",
            status: "in_progress",
          },
          interaction: { id: "interaction-123" },
        },
        status,
        actorId: "user-123",
      });

      expect(wakeup).toHaveBeenCalledTimes(1);
      expect(wakeup).toHaveBeenCalledWith(
        "agent-123",
        expect.objectContaining({
          idempotencyKey: `connection-intent:interaction-123:${status}`,
          requestedByActorType: "user",
          requestedByActorId: "user-123",
          contextSnapshot: expect.objectContaining({
            issueId: "issue-123",
            interactionId: "interaction-123",
            interactionStatus: status,
            refreshTools: true,
          }),
        }),
      );
      expect(wakeup.mock.calls[0][1].contextSnapshot.forceFreshSession).toBeUndefined();
    },
  );

  it.each(["inbox", "up_next", "complete", "blocked", "cancelled"])(
    "does not wake a parked or closed %s task",
    async (issueStatus) => {
      const wakeup = vi.fn().mockResolvedValue(undefined);

      await wakeConnectionIntentAfterResolution({ wakeup } as never, {
        loaded: {
          issue: {
            id: "issue-closed",
            assigneeAgentId: "agent-123",
            status: issueStatus,
          },
          interaction: { id: "interaction-123" },
        },
        status: "accepted",
        actorId: "user-123",
      });

      expect(wakeup).not.toHaveBeenCalled();
    },
  );
});

describe("retired runtime catalog routes", () => {
  function app() {
    const server = express();
    server.use(express.json());
    server.use(runtimeConnectionIntentRoutes({} as never));
    server.use(errorHandler);
    return server;
  }
  it.each(["/mcp/runtime-tools", "/runtime-tools/connections/search", "/runtime-tools/connections/request"])(
    "does not serve POST %s", async (path) => {
      await request(app()).post(path).send({ query: "gmail" }).expect(404);
    },
  );
  it("keeps the GitHub credentials capability route mounted and protected", async () => {
    await request(app()).post("/runtime-tools/github/credentials").send({}).expect(401);
  });
});
