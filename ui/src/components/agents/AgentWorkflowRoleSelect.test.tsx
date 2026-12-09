import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentWorkflowRoleSelect } from "./AgentWorkflowRoleSelect";

describe("AgentWorkflowRoleSelect", () => {
  it("offers ordinary workflow roles and keeps the saved historical role readable", () => {
    const html = renderToStaticMarkup(<AgentWorkflowRoleSelect
      agent={{ role: "cto", adapterType: "codex_local", adapterConfig: {} }}
      value="cto" onChange={() => {}} />);
    for (const role of ["ceo", "manager", "worker", "advisor"]) {
      expect(html).toContain(`value="${role}"`);
    }
    expect(html).toContain('value="cto" selected="">CTO');
    expect(html).not.toContain('value="engineer"');
  });

  it("preserves external agent role options", () => {
    const html = renderToStaticMarkup(<AgentWorkflowRoleSelect
      agent={{ role: "general", adapterType: "paperclip_runner", adapterConfig: { provider: "openai_dot" } }}
      value="general" onChange={() => {}} />);
    expect(html).toContain('value="general" selected="">General');
    expect(html).toContain('value="engineer"');
    expect(html).not.toContain('value="manager"');
  });
});
