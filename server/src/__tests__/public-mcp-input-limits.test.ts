import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { publicMcpIngressRoutes } from "../routes/public-mcp.js";
import type { PublicMcpOAuth } from "../services/public-mcp/oauth.js";

function fixture() {
  const execute = vi.fn(async () => ({ outcome: "completed" as const }));
  const oauth = {
    config: { origin: "https://paperclip.example", resource: "https://paperclip.example/mcp/paperclip" },
    assertEnabled: async () => {},
    authenticate: async (token: string) => { if (token !== "fixture-token") throw new Error(); return {}; },
  } as unknown as PublicMcpOAuth;
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(publicMcpIngressRoutes(oauth, execute as never));
  return { app, execute };
}

describe("MCP input limits before schema validation", () => {
  it.each(["array", "record", "nested"])("rejects an oversized %s before calling a capability", async (kind) => {
    const { app, execute } = fixture();
    let value: unknown = kind === "array" ? Array(10_001).fill(0)
      : Object.fromEntries(Array.from({ length: 10_001 }, (_, index) => [String(index), 0]));
    if (kind === "nested") {
      value = 0;
      for (let depth = 0; depth < 80; depth++) value = { child: value };
    }
    const response = await request(app).post("/mcp/paperclip")
      .set("Authorization", "Bearer fixture-token")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_task", arguments: { value } } });
    expect(response.status).toBe(413);
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps authentication ahead of structural validation", async () => {
    const { app, execute } = fixture();
    const response = await request(app).post("/mcp/paperclip").send({ value: Array(10_001).fill(0) });
    expect(response.status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });
});
