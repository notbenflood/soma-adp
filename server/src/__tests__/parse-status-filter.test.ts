import { describe, expect, it } from "vitest";
import { parseStatusFilter } from "../services/issues.ts";

/**
 * Unit tests for the helper introduced in https://github.com/paperclipai/paperclip/issues/4628
 *
 * Express's default `qs` parser binds repeated query keys (`?status=up_next&status=in_progress`)
 * to a `string[]`, but `services/issues.ts` previously called `.split(",")`
 * unconditionally and crashed with a 500. `parseStatusFilter` normalizes all
 * shapes the route can legitimately receive:
 *   - `undefined`
 *   - single string  (`?status=up_next`)
 *   - comma-separated string (`?status=up_next,in_progress`)
 *   - string array (`?status=up_next&status=in_progress`)
 *   - mixed array+CSV (`?status=up_next,in_progress&status=complete`)
 */

describe("parseStatusFilter", () => {
  it("returns [] for undefined", () => {
    expect(parseStatusFilter(undefined)).toEqual([]);
  });

  it("returns [] for empty string", () => {
    expect(parseStatusFilter("")).toEqual([]);
  });

  it("returns single-element array for a single status", () => {
    expect(parseStatusFilter("up_next")).toEqual(["up_next"]);
  });

  it("splits comma-separated values (preserves prior CSV behavior)", () => {
    expect(parseStatusFilter("up_next,in_progress,complete")).toEqual([
      "up_next",
      "in_progress",
      "complete",
    ]);
  });

  it("accepts string[] from repeated query keys (the bug fix)", () => {
    expect(parseStatusFilter(["up_next", "in_progress"])).toEqual([
      "up_next",
      "in_progress",
    ]);
  });

  it("flattens mixed array + CSV (?status=up_next,in_progress&status=complete)", () => {
    expect(parseStatusFilter(["up_next,in_progress", "complete"])).toEqual([
      "up_next",
      "in_progress",
      "complete",
    ]);
  });

  it("trims surrounding whitespace", () => {
    expect(parseStatusFilter(" up_next ")).toEqual(["up_next"]);
    expect(parseStatusFilter(" up_next , in_progress ")).toEqual(["up_next", "in_progress"]);
  });

  it("filters out empty entries from trailing/extra commas", () => {
    expect(parseStatusFilter("up_next,")).toEqual(["up_next"]);
    expect(parseStatusFilter(",")).toEqual([]);
    expect(parseStatusFilter(",,up_next,,")).toEqual(["up_next"]);
  });

  it("does not mutate caller-supplied arrays", () => {
    const input: readonly string[] = ["up_next", "in_progress"];
    const out = parseStatusFilter(input);
    expect(out).not.toBe(input);
    expect(input).toEqual(["up_next", "in_progress"]);
  });

  it("handles hostile non-string entries inside an array via type-defensive guard", () => {
    // The TypeScript signature forbids this, but Express casts hide a lot at
    // runtime — confirm we don't throw if a stray non-string slips in.
    const out = parseStatusFilter([
      "up_next",
      // @ts-expect-error intentional: simulate a route-layer cast slipping a non-string through
      42,
      "complete",
    ]);
    expect(out).toEqual(["up_next", "complete"]);
  });
});
