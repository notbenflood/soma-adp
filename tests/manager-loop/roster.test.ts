import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { agents } from "../../packages/db/src/index.js";
import { startFixture, type Fixture } from "./fixture.js";

let fixture: Fixture;
beforeAll(async () => { fixture = await startFixture(); });
afterAll(async () => { await fixture?.close(); });

it("requires board approval to change the Manager roster while retaining existing permissions", async () => {
  const companyId = await fixture.company();
  const ceo = await fixture.agent(companyId, "CEO", "ceo");
  const advisor = await fixture.agent(companyId, "Engineering lead", "advisor", ceo.id, "Engineering Lead");
  await fixture.db.update(agents).set({ permissions: { canCreateAgents: true } }).where(eq(agents.id, advisor.id));
  const actor = await fixture.seedRun(await fixture.task(companyId, advisor.id, "Evaluate roster setup"));

  const agentPath = `/agents/${advisor.id}`;
  const companyPath = `/companies/${companyId}`;
  const proposedManager = { name: "Proposed Manager", role: "manager", adapterType: "process", reportsTo: ceo.id };
  for (const path of [`${companyPath}/agents`, `${companyPath}/agent-hires`]) {
    const denied = await fixture.request("POST", path, { actor, body: proposedManager });
    expect(denied).toMatchObject({ status: 403, body: { error: expect.stringContaining("board user must approve") } });
  }
  for (const role of ["manager", "ceo"]) {
    const denied = await fixture.request("PATCH", agentPath, { actor, body: { role } });
    expect(denied).toMatchObject({ status: 403, body: { error: "Changing a Manager or CEO role requires board approval." } });
  }

  const promoted = await fixture.request("PATCH", agentPath, { body: { role: "manager" } });
  expect(promoted).toMatchObject({ status: 200, body: {
    id: advisor.id, role: "manager", reportsTo: ceo.id, title: "Engineering Lead", permissions: { canCreateAgents: true },
  } });
  const otherManager = await fixture.agent(companyId, "Another Manager", "manager", ceo.id);
  const nested = await fixture.request("PATCH", agentPath, { body: { reportsTo: otherManager.id } });
  expect(nested).toMatchObject({ status: 409, body: { error: "Managers can report directly to the CEO." } });
});
