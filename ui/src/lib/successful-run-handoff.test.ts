import { describe, expect, it } from "vitest";
import {
  SUCCESSFUL_RUN_HANDOFF_ESCALATED_ACTION,
  SUCCESSFUL_RUN_HANDOFF_EXHAUSTED_NOTICE_BODY,
  SUCCESSFUL_RUN_HANDOFF_REQUIRED_ACTION,
  SUCCESSFUL_RUN_HANDOFF_REQUIRED_NOTICE_BODY,
  SUCCESSFUL_RUN_HANDOFF_RESOLVED_ACTION,
  isSuccessfulRunHandoffComment,
  isSuccessfulRunHandoffEscalationComment,
  successfulRunHandoffActivityTone,
  successfulRunHandoffDisplayText,
} from "./successful-run-handoff";

describe("successful run handoff UI helpers", () => {
  it("matches both required and escalated production comments", () => {
    expect(isSuccessfulRunHandoffComment(SUCCESSFUL_RUN_HANDOFF_REQUIRED_NOTICE_BODY)).toBe(true);
    expect(isSuccessfulRunHandoffComment("## This issue still needs a next step\n\n- Source run: abc")).toBe(true);
    expect(isSuccessfulRunHandoffComment("## Successful run missing issue disposition\n\n- Source run: abc")).toBe(true);
    expect(isSuccessfulRunHandoffComment(SUCCESSFUL_RUN_HANDOFF_EXHAUSTED_NOTICE_BODY)).toBe(true);
    expect(
      isSuccessfulRunHandoffComment(
        "Paperclip exhausted the bounded successful-run handoff correction for this issue, but it still has no clear next-step disposition.",
      ),
    ).toBe(true);
    expect(
      isSuccessfulRunHandoffEscalationComment(
        "Paperclip exhausted the bounded successful-run handoff correction for this issue, but it still has no clear next-step disposition.",
      ),
    ).toBe(true);
    expect(isSuccessfulRunHandoffComment("Ordinary issue comment")).toBe(false);
  });

  it.each(["Paperclip", "Soma"])("recognizes and displays %s required and escalated notices", (brand) => {
    const required = `${brand} needs a disposition before this issue can continue.`;
    const exhausted = `${brand} could not resolve this issue's missing disposition automatically. The source assignment is unchanged and a board decision is required.`;
    const escalated = `${brand} exhausted the bounded successful-run handoff correction for this issue.`;

    expect(isSuccessfulRunHandoffComment(required)).toBe(true);
    expect(isSuccessfulRunHandoffEscalationComment(required)).toBe(false);
    expect(successfulRunHandoffDisplayText(required)).toBe(SUCCESSFUL_RUN_HANDOFF_REQUIRED_NOTICE_BODY);
    expect(isSuccessfulRunHandoffEscalationComment(exhausted)).toBe(true);
    expect(successfulRunHandoffDisplayText(exhausted)).toBe(SUCCESSFUL_RUN_HANDOFF_EXHAUSTED_NOTICE_BODY);
    expect(isSuccessfulRunHandoffEscalationComment(escalated)).toBe(true);
    expect(successfulRunHandoffDisplayText(escalated)).toBe("Soma exhausted the bounded successful-run handoff correction for this issue.");
  });

  it("preserves unrelated comments that mention the historical name", () => {
    const comment = "Paperclip needs a disposition for the migration issue.";
    expect(isSuccessfulRunHandoffComment(comment)).toBe(false);
    expect(successfulRunHandoffDisplayText(comment)).toBe(comment);
  });

  it("returns shared tones for required, escalated, and neutral activity", () => {
    expect(successfulRunHandoffActivityTone(SUCCESSFUL_RUN_HANDOFF_REQUIRED_ACTION).className).toContain("amber");
    expect(successfulRunHandoffActivityTone(SUCCESSFUL_RUN_HANDOFF_ESCALATED_ACTION).className).toContain("red");
    expect(successfulRunHandoffActivityTone(SUCCESSFUL_RUN_HANDOFF_RESOLVED_ACTION).className).toContain("border");
  });
});
