import { createClient, type Client } from "@1password/sdk";
import { onePasswordArguments, onePasswordId } from "./catalog.js";

export async function executeOnePasswordSdk(
  token: string,
  tool: string,
  parameters: unknown,
  authenticate: (token: string) => Promise<Client> = auth =>
    createClient({ auth, integrationName: "Paperclip", integrationVersion: "1.0.0" }),
) {
  const { vaultId } = onePasswordArguments(tool, parameters);
  const client = await authenticate(token);
  const items = await client.items.list(vaultId);
  return items.map(item => ({ id: onePasswordId.parse(item.id) }));
}

export type OnePasswordField = { itemId: string; fieldId: string; sectionId?: string };

/** Private worker operation. Keep entire items inside the SDK worker. */
export async function readOnePasswordFields(token: string, vaultId: string, fields: OnePasswordField[]) {
  const client = await createClient({ auth: token, integrationName: "Paperclip", integrationVersion: "1.0.0" });
  const items = new Map<string, Awaited<ReturnType<Client["items"]["get"]>>>();
  for (const itemId of new Set(fields.map((field) => field.itemId))) {
    const item = await client.items.get(vaultId, itemId);
    if (item.id !== itemId || item.vaultId !== vaultId) return null;
    items.set(itemId, item);
  }
  return fields.map(({ itemId, fieldId, sectionId }) => {
    const matches = items.get(itemId)!.fields.filter((field) =>
      field.id === fieldId && (sectionId === undefined || field.sectionId === sectionId));
    return matches.length === 1 ? matches[0]!.value : null;
  });
}
