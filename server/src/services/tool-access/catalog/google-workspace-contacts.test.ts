import { describe, expect, it, vi } from "vitest";
import { executeGoogleWorkspaceContact } from "./google-workspace-contacts.js";

const resourceName = "people/c123";
const source = { type: "CONTACT", id: "123", etag: "version-one" };
const savedContact = { resourceName, metadata: { sources: [source] }, names: [{ givenName: "Example" }] };

describe("Google Workspace Contacts actions", () => {
  it("finds saved contacts and returns the exact resource and version for edits", async () => {
    const request = vi.fn(async (url: URL) => {
      expect(url.origin + url.pathname).toBe("https://people.googleapis.com/v1/people:searchContacts");
      expect(url.searchParams.get("sources")).toBe("READ_SOURCE_TYPE_CONTACT");
      return Response.json({ results: url.searchParams.get("query") ? [{ person: savedContact }] : [] });
    });
    await expect(executeGoogleWorkspaceContact("people__find_contacts", { query: "Example" }, request))
      .resolves.toEqual({ contacts: [{ resourceName, etag: "version-one", names: [{ givenName: "Example" }] }] });
    expect(request.mock.calls.map(([url]) => url.searchParams.get("query"))).toEqual(["", "Example"]);
  });

  it("creates a single contact through the fixed People API endpoint", async () => {
    const fields = { names: [{ givenName: "Example" }] };
    const request = vi.fn(async (url: URL, init?: RequestInit) => {
      expect(url.origin + url.pathname).toBe("https://people.googleapis.com/v1/people:createContact");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual(fields);
      return Response.json(savedContact);
    });
    await expect(executeGoogleWorkspaceContact("people__create_contact", { fields }, request))
      .resolves.toMatchObject({ contact: { resourceName, etag: "version-one" } });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("uses an explicit update mask and the provider contact version, preserving other fields", async () => {
    const fields = { phoneNumbers: [{ value: "5550100" }] };
    const request = vi.fn(async (url: URL, init?: RequestInit) => {
      if (!init) {
        expect(url.pathname).toBe("/v1/people/c123");
        return Response.json(savedContact);
      }
      expect(url.pathname).toBe("/v1/people/c123:updateContact");
      expect(init.method).toBe("PATCH");
      expect(url.searchParams.get("updatePersonFields")).toBe("phoneNumbers");
      expect(JSON.parse(String(init.body))).toEqual({ resourceName, metadata: { sources: [source] }, ...fields });
      return Response.json({ ...savedContact, ...fields, metadata: { sources: [{ ...source, etag: "version-two" }] } });
    });
    await expect(executeGoogleWorkspaceContact("people__update_contact", { resourceName, etag: source.etag, fields }, request))
      .resolves.toMatchObject({ contact: { resourceName, etag: "version-two", ...fields } });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("fails closed on a stale version or an invalid resource name", async () => {
    const fields = { names: [{ familyName: "Example" }] };
    const request = vi.fn(async () => Response.json(savedContact));
    await expect(executeGoogleWorkspaceContact("people__update_contact", { resourceName, etag: "stale", fields }, request))
      .rejects.toMatchObject({ status: 409 });
    expect(request).toHaveBeenCalledTimes(1);
    await expect(executeGoogleWorkspaceContact("people__update_contact", { resourceName: "people/../people", etag: source.etag, fields }, request))
      .rejects.toMatchObject({ status: 400 });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
