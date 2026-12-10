import { describe, expect, it } from "vitest";
import { AGENT_ROLE_LABELS } from "@paperclipai/shared";
import { DEFAULT_AGENT_NAME, nextAgentNameForRole } from "./onboarding-agent-role";

describe("nextAgentNameForRole", () => {
  it("fills the name from the role when the field is empty", () => {
    expect(nextAgentNameForRole({ currentName: "", nextRole: "manager" })).toBe(
      AGENT_ROLE_LABELS.manager,
    );
  });

  it("replaces the default name the wizard supplied", () => {
    expect(nextAgentNameForRole({ currentName: DEFAULT_AGENT_NAME, nextRole: "advisor" })).toBe(
      AGENT_ROLE_LABELS.advisor,
    );
  });

  it("replaces a label left by a previous role", () => {
    // Picking CTO then CMO should leave "CMO", not "CTO".
    expect(nextAgentNameForRole({ currentName: AGENT_ROLE_LABELS.manager, nextRole: "advisor" })).toBe(
      AGENT_ROLE_LABELS.advisor,
    );
  });

  it("keeps a name the customer typed", () => {
    // The failure this prevents is silent: the field still holds a plausible
    // name afterwards, so the loss is invisible until the agent is hired.
    expect(nextAgentNameForRole({ currentName: "Ada", nextRole: "worker" })).toBe("Ada");
  });

  it("keeps a typed name that only differs by surrounding space", () => {
    expect(nextAgentNameForRole({ currentName: "  Ada  ", nextRole: "worker" })).toBe("  Ada  ");
  });

  it("treats a whitespace-only field as empty", () => {
    expect(nextAgentNameForRole({ currentName: "   ", nextRole: "worker" })).toBe(AGENT_ROLE_LABELS.worker);
  });
});
