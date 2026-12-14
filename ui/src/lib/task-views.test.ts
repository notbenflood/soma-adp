import { describe, expect, it } from "vitest";
import {
  DEFAULT_TASK_VIEW,
  TASK_VIEW_GROUPS,
  TASK_VIEW_KEYS,
  isTaskViewKey,
  normalizeTaskViewKey,
  resolveInitialTaskView,
  taskView,
  taskViewPath,
  taskViewPreferenceKey,
} from "./task-views";

describe("task views registry (PAP-670)", () => {
  it("covers every legacy Inbox tab and task status preset exactly once", () => {
    const keys = TASK_VIEW_GROUPS.flatMap((group) => group.views.map((view) => view.key));
    expect(keys).toEqual([...TASK_VIEW_KEYS]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("routes My-work views to the inbox surface with a tab, and organization views to the task list with statuses", () => {
    const [myWork, organization] = TASK_VIEW_GROUPS;

    expect(myWork.views.map((view) => view.inboxTab)).toEqual(["mine", "blocked", "recent", "all"]);
    for (const view of myWork.views) {
      expect(view.surface).toBe("inbox");
      expect(view.statuses).toBeUndefined();
    }

    for (const view of organization.views) {
      expect(view.surface).toBe("issues");
      expect(view.inboxTab).toBeUndefined();
      expect(Array.isArray(view.statuses)).toBe(true);
    }
    expect(taskView("all").statuses).toEqual([]);
    expect(taskView("active").statuses).toEqual(["up_next", "in_progress", "ready_for_review", "blocked"]);
    expect(taskView("inbox").statuses).toEqual(["inbox"]);
    expect(taskView("complete").statuses).toEqual(["complete", "cancelled"]);
  });

  it("every view carries a label and a hint for the Views menu", () => {
    for (const key of TASK_VIEW_KEYS) {
      expect(taskView(key).label.length).toBeGreaterThan(0);
      expect(taskView(key).hint.length).toBeGreaterThan(0);
    }
  });

  it("normalizes unknown view keys to null rather than guessing", () => {
    expect(normalizeTaskViewKey("blocked")).toBe("blocked");
    expect(normalizeTaskViewKey("everything")).toBe("everything");
    expect(normalizeTaskViewKey("nonsense")).toBeNull();
    expect(normalizeTaskViewKey(null)).toBeNull();
    expect(normalizeTaskViewKey("")).toBeNull();
    expect(isTaskViewKey("mine")).toBe(true);
    expect(isTaskViewKey("Mine")).toBe(false);
  });

  it("addresses views on the Tasks route", () => {
    expect(taskViewPath("everything")).toBe("/issues?view=everything");
    expect(taskViewPath(normalizeTaskViewKey("backlog")!)).toBe("/issues?view=inbox");
    expect(taskViewPath(normalizeTaskViewKey("done")!)).toBe("/issues?view=complete");
    expect(taskViewPreferenceKey("inbox")).toBe("paperclip:issues-view:backlog");
    expect(taskViewPreferenceKey("complete")).toBe("paperclip:issues-view:done");
  });
});

describe("resolveInitialTaskView", () => {
  it("prefers an explicit ?view=", () => {
    expect(resolveInitialTaskView("blocked", false, "complete")).toBe("blocked");
    expect(resolveInitialTaskView("inbox", true, "complete")).toBe("inbox");
  });

  it("falls back to the last-used view on a bare /issues", () => {
    expect(resolveInitialTaskView(null, false, "inbox")).toBe("inbox");
    expect(resolveInitialTaskView("nonsense", false, "inbox")).toBe("inbox");
    expect(resolveInitialTaskView(null, false, DEFAULT_TASK_VIEW)).toBe("mine");
  });

  it("opens All tasks when an explicit inbox view carries an organization filter", () => {
    // Inbox views can't apply ?participantAgentId= and friends.
    expect(resolveInitialTaskView("mine", true, "mine")).toBe("all");
    expect(resolveInitialTaskView("everything", true, "mine")).toBe("all");
  });

  it("opens All tasks for an organization-scoped deep link so its filter is not silently dropped", () => {
    // /issues?assignee=… and friends mean the org task list; landing them on a
    // My-work view would drop the filter they carry.
    expect(resolveInitialTaskView(null, true, "mine")).toBe("all");
    expect(resolveInitialTaskView(null, true, "blocked")).toBe("all");
  });
});
