import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentWorkflowRoleSelect } from "./AgentWorkflowRoleSelect";

describe("AgentWorkflowRoleSelect", () => {
  it("shows the four canonical roles", () => {
    const html = renderToStaticMarkup(<AgentWorkflowRoleSelect value="worker" onChange={() => {}} />);
    expect(html.match(/<option/g)).toHaveLength(4);
    for (const role of ["ceo", "manager", "worker", "advisor"]) {
      expect(html).toContain(`value="${role}"`);
    }
    expect(html).toContain('value="worker" selected="">Worker');
  });
});
