// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { readMuseInvitationDraft, saveMuseInvitationDraft } from "./muse-invitation-draft";

afterEach(() => localStorage.clear());
it("retains only name and role in the exact company and operator scope", () => {
  const draft = { name: "Maia", role: "advisor" as const, ticket: "secret-not-to-save", setupInstruction: "private setup" };
  saveMuseInvitationDraft("company-a", "operator-a", draft);
  expect(readMuseInvitationDraft("company-a", "operator-a")).toEqual({ name: "Maia", role: "advisor" });
  expect(readMuseInvitationDraft("company-b", "operator-a").name).toBe("");
  expect(readMuseInvitationDraft("company-a", "operator-b").name).toBe("");
  expect(readMuseInvitationDraft("company-a", null).name).toBe("");
  expect(localStorage.getItem(localStorage.key(0)!)).not.toContain("secret-not-to-save");
  expect(localStorage.getItem(localStorage.key(0)!)).not.toContain("setupInstruction");
});
it("defaults saved legacy and invalid roles to Worker while retaining the name", () => {
  saveMuseInvitationDraft("company", null, { name: "Anonymous", role: "worker" });
  expect(localStorage.length).toBe(0);
  for (const role of ["researcher", "invented", undefined]) {
    localStorage.setItem("paperclip.muse-invitation.company.operator", JSON.stringify({ name: "Maia", role }));
    expect(readMuseInvitationDraft("company", "operator")).toEqual({ name: "Maia", role: "worker" });
  }
});
