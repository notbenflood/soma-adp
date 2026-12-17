---
name: "mcp-tool-development"
slug: "mcp-tool-development"
key: "soma-adp/starter/mcp-tool-development"
description: "Design, implement, or verify an MCP tool contract exposed to agents."
---

# MCP tool development

Keep tool contracts narrow. Document inputs, permissions, side effects, expected output, and what happens when access is missing. Reuse the project's existing transport, authorization, and logging.

- Choose tool names that are unambiguous — `search_tickets_by_status` not `query`
- Define typed parameters with Zod (TypeScript) or Pydantic (Python) — every input validated, optional params have sensible defaults
- Add input validation at the boundary — never trust what the agent sends
- Verify valid and invalid inputs, denied permissions, timeouts, retries, and duplicate requests. Exercise the tool in a representative agent task.

Source: Paperclip MCP Builder instructions.
