import { describe, expect, it } from "vitest";
import { encodeEnvValue, updateEnvFileContents } from "./env-file.js";

describe("env file editor", () => {
  it("pins minimal and JSON value encoding", () => {
    expect(encodeEnvValue("plain-value", "minimal")).toBe("plain-value");
    expect(encodeEnvValue("#439edb", "minimal")).toBe('"#439edb"');
    expect(encodeEnvValue("plain-value", "json")).toBe('"plain-value"');
  });

  it("preserves unrelated content and CRLF while updating every stale duplicate", () => {
    const original = [
      "# operator comment",
      "UNKNOWN='keep this encoding'",
      "",
      "export SOMA_ADP_HOME = '/old path'  # managed path",
      "SOMA_ADP_DUPLICATE=stale",
      'SOMA_ADP_DUPLICATE="current"',
      "TRAILING=untouched",
      "",
    ].join("\r\n");

    const updated = updateEnvFileContents(
      original,
      {
        SOMA_ADP_HOME: "/new path",
        SOMA_ADP_DUPLICATE: "current",
        SOMA_ADP_WORKTREE_COLOR: "#439edb",
      },
      { valueEncoding: "minimal" },
    );

    expect(updated).toBe([
      "# operator comment",
      "UNKNOWN='keep this encoding'",
      "",
      'export SOMA_ADP_HOME = "/new path"  # managed path',
      "SOMA_ADP_DUPLICATE=current",
      'SOMA_ADP_DUPLICATE="current"',
      "TRAILING=untouched",
      'SOMA_ADP_WORKTREE_COLOR="#439edb"',
      "",
    ].join("\r\n"));
    expect(updated.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("uses JSON encoding for changed values without re-encoding current assignments", () => {
    const original = [
      "SOMA_ADP_CURRENT=plain-value",
      "SOMA_ADP_CHANGED=old",
      "UNKNOWN=\"operator value\"",
      "",
    ].join("\n");

    expect(
      updateEnvFileContents(
        original,
        {
          SOMA_ADP_CURRENT: "plain-value",
          SOMA_ADP_CHANGED: "new",
          SOMA_ADP_ADDED: "added",
        },
        { valueEncoding: "json" },
      ),
    ).toBe([
      "SOMA_ADP_CURRENT=plain-value",
      'SOMA_ADP_CHANGED="new"',
      'UNKNOWN="operator value"',
      'SOMA_ADP_ADDED="added"',
      "",
    ].join("\n"));
  });

  it("does not treat an unquoted dotenv comment as the managed value", () => {
    expect(
      updateEnvFileContents(
        ["SOMA_ADP_COLOR=#439edb", "SOMA_ADP_HOME=old# keep this comment"].join("\n"),
        {
          SOMA_ADP_COLOR: "#439edb",
          SOMA_ADP_HOME: "new",
        },
        { valueEncoding: "minimal" },
      ),
    ).toBe(
      ['SOMA_ADP_COLOR="#439edb"#439edb', "SOMA_ADP_HOME=new# keep this comment"].join("\n"),
    );
  });

  it("is a no-op when every managed duplicate is already current", () => {
    const original = [
      "export SOMA_ADP_HOME = '/same path' # first",
      'SOMA_ADP_HOME="/same path"',
      "UNKNOWN=value",
    ].join("\n");

    expect(updateEnvFileContents(original, { SOMA_ADP_HOME: "/same path" })).toBe(original);
  });
});
