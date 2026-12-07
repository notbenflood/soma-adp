// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PROJECT_ICON_NAMES, createProjectSchema, updateProjectSchema } from "@paperclipai/shared";
import { PROJECT_ICONS, PROJECT_ICON_LABELS, getProjectIcon } from "./project-icons";

const additions = ["tree-palm", "triangle", "dog", "comet", "plane", "sailboat", "hard-hat", "utensils", "sun", "moon"] as const;
it.each(additions)("accepts persisted %s and renders the registered outline", icon => {
  expect(PROJECT_ICON_NAMES).toContain(icon);
  expect(createProjectSchema.parse({ name: "Fixture", icon }).icon).toBe(icon);
  expect(updateProjectSchema.parse({ icon }).icon).toBe(icon);
  expect(getProjectIcon(icon)).toBe(PROJECT_ICONS[icon]);
  expect(PROJECT_ICON_LABELS[icon]).toBeTruthy();
  const markup = renderToStaticMarkup(createElement(getProjectIcon(icon)));
  expect(markup).toContain('viewBox="0 0 24 24"');
  expect(markup).toContain('stroke="currentColor"');
  expect(markup).toContain('stroke-width="2"');
});
it("keeps existing keys and rejects an unsupported saved icon", () => {
  for (const icon of ["folder", "rocket", "building-2", "house", "dollar-sign", "waves"]) expect(updateProjectSchema.safeParse({ icon }).success).toBe(true);
  expect(updateProjectSchema.safeParse({ icon: "not-an-icon" }).success).toBe(false);
  expect(getProjectIcon("not-an-icon")).toBe(PROJECT_ICONS.folder);
});
it("uses all four official Comet paths with native Lucide dimensions", () => {
  const markup = renderToStaticMarkup(createElement(PROJECT_ICONS.comet));
  expect(markup.match(/<path /g)).toHaveLength(4);
  expect(markup).toContain('d="M4 4l7 7"');
});
