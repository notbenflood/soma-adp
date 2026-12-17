import { describe, expect, it } from "vitest";
import { sanitizeRememberedPathForCompany } from "./company-page-memory";

describe("remembered nested task routes", () => {
  it("keeps same-company child identifiers and rejects other company identifiers", () => {
    expect(sanitizeRememberedPathForCompany({ path: "/issues/SC2-4.1.2", companyPrefix: "SC2" })).toBe("/issues/SC2-4.1.2");
    expect(sanitizeRememberedPathForCompany({ path: "/issues/SC2-4.1.2", companyPrefix: "DEMO" })).toBe("/dashboard");
    expect(sanitizeRememberedPathForCompany({ path: "/issues/DEMO-13", companyPrefix: "DEMO" })).toBe("/issues/DEMO-13");
  });
});
