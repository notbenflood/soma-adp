import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startRunnerApiTestServer } from "./helpers/runner-api-server.js";

describe("connection eval real-server fixtures", () => {
  let server: Awaited<ReturnType<typeof startRunnerApiTestServer>>;
  beforeAll(async () => {
    vi.stubEnv("PAPERCLIP_AGENT_JWT_SECRET", randomUUID());
    server = await startRunnerApiTestServer();
  }, 60_000);
  afterAll(async () => { await server?.close(); vi.unstubAllEnvs(); });
  const call = (fixture: Awaited<ReturnType<typeof server.fixture>>, tool: string, args: unknown) => fixture.authority.execute({ tool, callId: randomUUID(), arguments: args });

  it.each(["fresh", "pending", "declined", "custom", "foreign", "stale_owner", "ready"] as const)(
    "does not expose retired discovery or request tools for %s state", async (connectionScenario) => {
      const fixture = await server.fixture({ connectionScenario });
      const before = await fixture.snapshot();
      for (const tool of ["connections_search", "connection_request"]) {
        await expect(call(fixture, tool, { query: "Notion", service: "notion" }))
          .rejects.toThrow("paperclip_runner_tool_not_advertised");
      }
      const after = await fixture.snapshot();
      expect(after.connectionInteractions).toEqual(before.connectionInteractions);
      expect(after.connections).toEqual(before.connections);
    },
  );

  it("resets paired attempts without carrying prior connections and rejects unknown scenarios", async () => {
    const first = await server.fixture({ connectionScenario: "ready", reset: true });
    const second = await server.fixture({ connectionScenario: "fresh", reset: true });
    expect(second.responsibleUserId).toBe(first.responsibleUserId);
    expect(second.companyId).toBe(first.companyId);
    expect((await second.snapshot()).connections).toEqual([]);
    await expect(server.fixture({ connectionScenario: "unknown" as never })).rejects.toThrow("Unknown connection eval scenario");
  });
});
