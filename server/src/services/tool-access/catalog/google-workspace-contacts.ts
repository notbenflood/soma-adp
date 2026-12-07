import { z } from "zod";
import { badRequest, conflict, HttpError } from "../../../errors.js";

const origin = "https://people.googleapis.com/v1/";
const mask = "metadata,names,emailAddresses,phoneNumbers,organizations";
const namePart = z.string().trim().min(1).max(200);
const contactFields = z.object({
  names: z.array(z.object({ givenName: namePart.optional(), familyName: namePart.optional() }).strict()
    .refine(value => Boolean(value.givenName || value.familyName))).max(1).optional(),
  emailAddresses: z.array(z.object({ value: z.email() }).strict()).max(10).optional(),
  phoneNumbers: z.array(z.object({ value: z.string().trim().min(1).max(64) }).strict()).max(10).optional(),
  organizations: z.array(z.object({ name: namePart }).strict()).max(10).optional(),
}).strict();
const findInput = z.object({ query: z.string().trim().min(1).max(200) }).strict();
const createInput = z.object({
  fields: contactFields.refine(fields => Object.values(fields).some(values => values?.length), "Add at least one contact field"),
}).strict();
const updateInput = z.object({
  resourceName: z.string().regex(/^people\/[A-Za-z0-9_-]{1,128}$/),
  etag: z.string().min(1).max(512),
  fields: contactFields.refine(fields => Object.keys(fields).length > 0, "Select at least one field to replace"),
}).strict();

export const googleWorkspaceContactTools = [
  { name: "people__find_contacts", description: "Find saved Google contacts by name, phone, email, or organization. Results include a contact resource name and version for precise updates.",
    inputSchema: z.toJSONSchema(findInput), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } },
  { name: "people__create_contact", description: "Create one saved Google contact with the specified names, email addresses, phone numbers, or organizations.",
    inputSchema: z.toJSONSchema(createInput), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } },
  { name: "people__update_contact", description: "Update one saved Google contact using the resource name and version from a fresh lookup. Only the supplied field lists are replaced.",
    inputSchema: z.toJSONSchema(updateInput), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } },
];

const contactSource = z.object({ type: z.literal("CONTACT"), id: z.string().min(1), etag: z.string().min(1) });
const person = z.object({
  resourceName: z.string().regex(/^people\/[A-Za-z0-9_-]{1,128}$/),
  metadata: z.object({ sources: z.array(z.unknown()) }),
  names: z.array(z.object({ givenName: z.string().optional(), familyName: z.string().optional(), displayName: z.string().optional() })).optional(),
  emailAddresses: z.array(z.object({ value: z.string() })).optional(),
  phoneNumbers: z.array(z.object({ value: z.string() })).optional(),
  organizations: z.array(z.object({ name: z.string().optional() })).optional(),
});

function sourceFor(value: z.infer<typeof person>) {
  for (const entry of value.metadata.sources) {
    const source = contactSource.safeParse(entry);
    if (source.success) return source.data;
  }
  return null;
}

function resultContact(value: z.infer<typeof person>) {
  const source = sourceFor(value);
  if (!source) return null;
  const { metadata: _metadata, ...fields } = value;
  return { ...fields, etag: source.etag };
}

function googleContactUrl(path: string, parameters: Record<string, string>) {
  const url = new URL("./" + path, origin);
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
  return url;
}

function parseArgs<T extends z.ZodType>(schema: T, args: unknown): z.output<T> {
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw badRequest("Check the fields for this Google Contacts action.");
  return parsed.data;
}

export async function executeGoogleWorkspaceContact(
  action: string,
  args: unknown,
  request: (url: URL, init?: RequestInit) => Promise<Response>,
) {
  async function call(url: URL, init?: RequestInit) {
    const response = await request(url, init);
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: { status?: string; details?: { reason?: string }[] } } | null;
      if (response.status === 409 || response.status === 412 || error?.error?.status === "FAILED_PRECONDITION"
        || error?.error?.details?.some(item => item.reason === "failedPrecondition")) {
        throw conflict("This contact changed. Look it up again before updating.");
      }
      throw new HttpError(response.status, "Google Contacts could not complete this request.");
    }
    return await response.json() as unknown;
  }

  if (action === "people__find_contacts") {
    const { query } = parseArgs(findInput, args);
    const parameters = { readMask: mask, sources: "READ_SOURCE_TYPE_CONTACT", pageSize: "10" };
    // Google serves a cache for prefix search and documents an empty-query warmup.
    await call(googleContactUrl("people:searchContacts", { ...parameters, query: "" }));
    const response = z.object({ results: z.array(z.object({ person: z.unknown() })).default([]) })
      .parse(await call(googleContactUrl("people:searchContacts", { ...parameters, query })));
    return { contacts: response.results.flatMap(entry => {
      const parsed = person.safeParse(entry.person);
      const result = parsed.success ? resultContact(parsed.data) : null;
      return result ? [result] : [];
    }) };
  }

  if (action === "people__create_contact") {
    const { fields } = parseArgs(createInput, args);
    const created = await call(googleContactUrl("people:createContact", { personFields: mask }),
      { method: "POST", body: JSON.stringify(fields) });
    return { contact: resultContact(person.parse(created)) };
  }

  if (action === "people__update_contact") {
    const { resourceName, etag, fields } = parseArgs(updateInput, args);
    const current = person.parse(await call(googleContactUrl(resourceName, { personFields: mask, sources: "READ_SOURCE_TYPE_CONTACT" })));
    const source = sourceFor(current);
    if (current.resourceName !== resourceName || !source || source.etag !== etag) {
      throw conflict("This contact changed. Look it up again before updating.");
    }
    const updated = await call(googleContactUrl(resourceName + ":updateContact",
      { personFields: mask, updatePersonFields: Object.keys(fields).join(",") }), {
      method: "PATCH", body: JSON.stringify({ resourceName, metadata: { sources: [source] }, ...fields }),
    });
    return { contact: resultContact(person.parse(updated)) };
  }

  throw badRequest("Unknown Google Contacts action.");
}
