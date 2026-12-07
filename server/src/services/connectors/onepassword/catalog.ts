import { z } from "zod";
import { badRequest } from "../../../errors.js";
import { descriptorHash, stableHash } from "../../tool-catalog-hash.js";

export const ONEPASSWORD_METHOD = "service-account";
export const ONEPASSWORD_URL = "https://my.1password.com/";
export const ONEPASSWORD_LIST_ITEMS = "onepassword_list_items";

type Connection = { transport: string; config?: Record<string, unknown> };

export function isOnePasswordConnection(connection: Connection) {
  return connection.transport === "rest_api" && connection.config?.sourceTemplateKey === "1password"
    && connection.config.connectionMethodKey === ONEPASSWORD_METHOD && connection.config.url === ONEPASSWORD_URL;
}

export const onePasswordId = z.string().regex(/^[a-z0-9]{26}$/);
const listArguments = z.object({ vaultId: onePasswordId }).strict();

export function onePasswordVaultId(connection: Pick<Connection, "config">) {
  const config = connection.config?.methodConfig as { vaultId?: unknown } | undefined;
  const vaultId = onePasswordId.safeParse(config?.vaultId);
  if (!vaultId.success) throw badRequest("Configure an approved 1Password vault ID.");
  return vaultId.data;
}

export const ONEPASSWORD_TOOLS = [{
  name: ONEPASSWORD_LIST_ITEMS,
  title: ONEPASSWORD_LIST_ITEMS,
  description: "List item identifiers in the configured 1Password vault.",
  inputSchema: z.toJSONSchema(listArguments),
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}];

export const isOnePasswordToolName = (name: string) => name === ONEPASSWORD_LIST_ITEMS;
export function onePasswordRisk(name: string): "read" | "destructive" {
  return isOnePasswordToolName(name) ? "read" : "destructive";
}

const tool = ONEPASSWORD_TOOLS[0]!;
export function isCurrentOnePasswordEntry(entry: { toolName: string; versionHash: string; schemaHash: string | null; riskLevel: string }) {
  return isOnePasswordToolName(entry.toolName) && entry.riskLevel === "read"
    && entry.versionHash === descriptorHash(tool, "read") && entry.schemaHash === stableHash(tool.inputSchema);
}

export function onePasswordArguments(name: string, parameters: unknown) {
  if (!isOnePasswordToolName(name)) throw badRequest("Unsupported 1Password action.");
  const parsed = listArguments.safeParse(parameters);
  if (!parsed.success) throw badRequest("Invalid 1Password list arguments.");
  return parsed.data;
}
