import {
  InitializeRequestSchema,
  InitializedNotificationSchema,
  JSONRPCNotificationSchema,
  JSONRPCRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

export const PROJECT_TOOL_MCP_PATH = "/mcp/project-tools";

/** Handback runs need discovery for Codex startup. This stateless route handles one message per POST. */
export function isProjectToolDiscovery(request: { method: string; originalUrl: string; body: unknown }) {
  if (request.method !== "POST" || request.originalUrl !== `/api${PROJECT_TOOL_MCP_PATH}`) return false;
  const { body } = request;
  if (JSONRPCRequestSchema.safeParse(body).success) {
    return InitializeRequestSchema.safeParse(body).success || ListToolsRequestSchema.safeParse(body).success;
  }
  return JSONRPCNotificationSchema.safeParse(body).success && InitializedNotificationSchema.safeParse(body).success;
}
