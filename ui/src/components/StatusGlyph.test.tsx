// @vitest-environment node

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusGlyph } from "./StatusGlyph";
import { taskStatusIconVar } from "../lib/status-colors";

/**
 * The unified status glyph renders every status from ONE Lucide icon per status
 * (all on a shared `viewBox="0 0 24 24"`, at a `sm 14 / md 16 / lg 20` scale),
 * coloured from the AA-tuned `--status-task-icon-*` vars. These tests lock the
 * icon mapping, the size scale, the colour wiring and `in_queue`.
 */

/** Status → the Lucide class token its icon renders (`lucide-<kebab-name>`). */
const STATUS_ICON_CLASS: Record<string, string> = {
  inbox: "lucide-circle-dashed",
  up_next: "lucide-circle",
  in_progress: "lucide-task-progress-spinner",
  ready_for_review: "lucide-circle-dot",
  complete: "lucide-circle-check",
  blocked: "lucide-circle-minus",
  cancelled: "lucide-ban",
  in_queue: "lucide-circle-minus",
};

describe("StatusGlyph", () => {
  it("renders one 24-unit viewBox for every status (proportional scaling)", () => {
    for (const status of Object.keys(taskStatusIconVar)) {
      const html = renderToStaticMarkup(<StatusGlyph status={status} />);
      expect(html).toContain('viewBox="0 0 24 24"');
      expect(html).toContain('stroke-width="2"');
      expect(html).toContain("<svg");
    }
  });

  it("maps sm/md/lg to 14/16/20 px", () => {
    for (const status of Object.keys(taskStatusIconVar)) {
      expect(renderToStaticMarkup(<StatusGlyph status={status} size="sm" />)).toContain('width="14"');
      expect(renderToStaticMarkup(<StatusGlyph status={status} size="md" />)).toContain('width="16"');
      expect(renderToStaticMarkup(<StatusGlyph status={status} size="lg" />)).toContain('width="20"');
    }
    // Default size is md.
    expect(renderToStaticMarkup(<StatusGlyph status="up_next" />)).toContain('width="16"');
  });

  it("colours each status from its --status-task-icon-* var", () => {
    for (const [status, cssVar] of Object.entries(taskStatusIconVar)) {
      const html = renderToStaticMarkup(<StatusGlyph status={status} />);
      expect(html).toContain(`var(${cssVar})`);
    }
  });

  it("falls back to the backlog icon + var for unknown statuses", () => {
    const html = renderToStaticMarkup(<StatusGlyph status="mystery" />);
    expect(html).toContain("var(--status-task-icon-inbox)");
    expect(html).toContain("lucide-circle-dashed");
  });

  it("maps each status to its Lucide icon", () => {
    for (const [status, iconClass] of Object.entries(STATUS_ICON_CLASS)) {
      const html = renderToStaticMarkup(<StatusGlyph status={status} />);
      expect(html).toContain(iconClass);
    }
  });

  it("exposes activity separately from workflow and animates the native fallback only for observed work", () => {
    for (const status of Object.keys(taskStatusIconVar)) {
      const html = renderToStaticMarkup(<StatusGlyph status={status} />);
      expect(html).toContain('data-slot="task-status-glyph"');
      expect(html).toContain(`data-task-status="${status}"`);
      expect(html).not.toContain("data-task-working");
      expect(html).not.toContain("motion-safe:animate-spin");
    }
    const working = renderToStaticMarkup(<StatusGlyph status="in_progress" working />);
    expect(working).toContain('data-task-working="true"');
    expect(working).toContain("motion-safe:animate-spin");
    for (const status of ["inbox", "up_next", "ready_for_review", "complete", "blocked", "cancelled"]) {
      expect(renderToStaticMarkup(<StatusGlyph status={status} working />)).not.toContain("data-task-working");
    }
  });

  it("uses the same circle radius and stroke for the spinner as other task icons", () => {
    for (const status of ["in_progress", "up_next", "complete", "blocked", "cancelled"]) {
      const html = renderToStaticMarkup(<StatusGlyph status={status} />);
      expect(html).toContain('<circle cx="12" cy="12" r="10"');
      expect(html).toContain('stroke-width="2"');
    }
    const spinner = renderToStaticMarkup(<StatusGlyph status="in_progress" />);
    expect(spinner).toContain('pathLength="100"');
    expect(spinner).toContain('stroke-dasharray="80 20"');
  });

  it.each(["sm", "md", "lg"] as const)("draws the sidebar ring and unread center in one SVG at %s", size => {
    const html = renderToStaticMarkup(<StatusGlyph status="ready_for_review" size={size} unread />);
    const overlay = html.split('data-slot="task-status-ring"')[1].split("</svg>")[0];
    expect(overlay).toContain('data-part="ring" cx="50%" cy="50%"');
    expect(overlay).toContain('<circle cx="50%" cy="50%" r="15.625%"');
  });

  it("exposes the unread marker and label without changing the glyph size", () => {
    const unread = renderToStaticMarkup(<StatusGlyph status="blocked" title="Blocked" size="sm" unread />);
    expect(unread).toContain('data-task-unread="true"');
    expect(unread).toContain('aria-label="Blocked · Unread"');
    expect(unread).toContain('width="14"');
    expect(unread).toContain('data-slot="task-status-unread"');
    expect(unread).toContain("inset-0 m-auto");
    for (const status of ["complete", "cancelled"]) {
      const terminal = renderToStaticMarkup(<StatusGlyph status={status} title={status} unread />);
      expect(terminal).toContain('data-slot="task-status-unread"');
      expect(terminal).toContain("right-0 top-0");
      expect(terminal).toContain(STATUS_ICON_CLASS[status]);
    }
    const read = renderToStaticMarkup(<StatusGlyph status="blocked" title="Blocked" />);
    expect(read).not.toContain("data-task-unread");
    expect(read).not.toContain("task-status-unread");
  });

  it("gives todo the plain circle (not a compound circle icon)", () => {
    const html = renderToStaticMarkup(<StatusGlyph status="up_next" />);
    expect(html).toContain("lucide-circle");
    for (const compound of ["circle-dashed", "circle-dot", "circle-check", "circle-minus"]) {
      expect(html).not.toContain(compound);
    }
  });

  it("renders in_queue as the blocked icon recoloured blue (in_queue var)", () => {
    const queue = renderToStaticMarkup(<StatusGlyph status="in_queue" />);
    const blocked = renderToStaticMarkup(<StatusGlyph status="blocked" />);
    // Same icon as blocked (circle-minus)…
    expect(queue).toContain("lucide-circle-minus");
    // …but coloured from the in_queue (blue) icon var, not blocked's red.
    expect(queue).toContain("var(--status-task-icon-in_queue)");
    expect(queue).not.toContain("var(--status-task-icon-blocked)");
    expect(blocked).toContain("var(--status-task-icon-blocked)");
  });

  it("is decorative by default and labelled when given a title", () => {
    expect(renderToStaticMarkup(<StatusGlyph status="up_next" />)).toContain('aria-hidden="true"');
    const labelled = renderToStaticMarkup(<StatusGlyph status="up_next" title="Up Next" />);
    expect(labelled).toContain('role="img"');
    expect(labelled).toContain('aria-label="Up Next"');
    expect(labelled).toContain("<title>Up Next</title>");
  });
});

it("renders Ready for Review with the existing In Progress blue icon token", () => {
  expect(taskStatusIconVar.ready_for_review).toBe(taskStatusIconVar.in_progress);
});
