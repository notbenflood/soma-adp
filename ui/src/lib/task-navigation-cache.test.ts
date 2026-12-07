import { expect, it } from "vitest";
import type { SidebarIssue } from "@paperclipai/shared";
import { reconcileNavigationPages, navigationScopeChanged } from "./task-navigation-cache";
const task = (id: string, title = id) => ({ id, title } as SidebarIssue);
it("patches live subsets and removes revoked/deleted tasks while keeping pagination stable", () => {
  const pages = [{ rows: [task("a"), task("b")], next: "b" }, { rows: [task("c")], next: undefined }];
  const fresh = reconcileNavigationPages(pages, ["a", "b", "d"], [task("b", "Updated"), task("d")]);
  expect(fresh.map(page => page.next)).toEqual(["b", undefined]);
  expect(fresh.flatMap(page => page.rows.map(row => row.id))).toEqual(["d", "b", "c"]);
  expect(fresh[0].rows[1].title).toBe("Updated");
  expect(pages[0].rows.map(row => row.id)).toEqual(["a", "b"]);
});

it("recognizes root hold and inherited-access changes as full-scope reconciliations", () => {
  expect(navigationScopeChanged({ entityType: "issue", action: "issue.tree_hold_created", entityId: "parent" })).toBe(true);
  expect(navigationScopeChanged({ entityType: "issue", action: "issue.updated", details: { changes: { visibility: { from: "open", to: "private" } } } })).toBe(true);
  expect(navigationScopeChanged({ entityType: "project", action: "project.access_member_removed" })).toBe(true);
  expect(navigationScopeChanged({ entityType: "company", action: "company.member_removed" })).toBe(true);
  expect(navigationScopeChanged({ entityType: "issue", action: "issue.read_marked" })).toBe(false);
});
