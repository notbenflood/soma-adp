import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createDb, companyMemberships, toolApplications, toolConnections } from "@paperclipai/db";
import { getAvailableConnectionMethod, getConnectableAppDefinition } from "@paperclipai/shared";

/** Existing-account repair remains supported after fresh catalog setup retires. */
export async function retainedSetupInput(db: ReturnType<typeof createDb>, companyId: string, input: any) {
  if (!input.galleryKey || input.resumeConnectionId || input.reconnectConnectionId) return input;
  const definition = getConnectableAppDefinition(input.galleryKey);
  if (!definition || definition.methods.some((method) => method.purpose === "ai")) return input;
  const method = getAvailableConnectionMethod(definition, input.connectionMethodKey) ?? definition.methods[0]!;
  const [member] = await db.select().from(companyMemberships).where(eq(companyMemberships.companyId, companyId)).limit(1);
  const [application] = await db.insert(toolApplications).values({ companyId,
    applicationKey: `app-gallery:${definition.slug}:${randomUUID()}`, name: input.name ?? definition.name,
    type: "mcp_http", metadata: { sourceTemplateKey: definition.slug, galleryKey: definition.slug } }).returning();
  const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: application!.id,
    uid: randomUUID(), name: input.name ?? definition.name, transport: method.transport,
    authKind: method.auth, ownership: method.oauthStrategy === "paperclip_cloud_connector" ? "platform_shared" : "customer", credentialPolicy: input.grantKind === "user" ? "per_user" : "shared",
    createdByUserId: member?.principalId ?? "board-user", status: "draft",
    config: { sourceTemplateKey: definition.slug, connectionMethodKey: method.key },
  }).returning();
  return { ...input, resumeConnectionId: connection!.id };
}
