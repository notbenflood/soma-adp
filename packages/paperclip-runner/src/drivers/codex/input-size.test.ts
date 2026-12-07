import { describe, expect, it } from "vitest";
import { assertCodexInputSize } from "./input-size.js";

describe("Codex request size", () => {
  const half = "🧪".repeat(524_288);

  it("accepts the aggregate Unicode boundary and excludes typed media and skills", () => {
    expect(() => assertCodexInputSize([
      { type: "text", text: half },
      { type: "text", text: half },
      { type: "image", url: half },
      { type: "localImage", path: half },
      { type: "skill", name: half },
    ])).not.toThrow();
  });

  it("rejects one extra scalar even when each individual input fits", () => {
    expect(() => assertCodexInputSize([{ type: "text", text: half }, { type: "text", text: half + "x" }]))
      .toThrow(expect.objectContaining({
        code: "codex_input_too_large",
        message: expect.stringContaining("1,048,577 characters. Codex allows 1,048,576"),
      }));
  });
});
