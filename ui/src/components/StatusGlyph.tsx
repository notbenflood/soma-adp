import type { CSSProperties } from "react";
import {
  Ban,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleMinus,
  CircleX,
  createLucideIcon,
  type LucideIcon,
} from "lucide-react";
import { isTerminalTaskStatus } from "../lib/issue-status";
import { cn } from "../lib/utils";
import { taskStatusIconVar, taskStatusIconVarDefault } from "../lib/status-colors";

/**
 * Unified task status glyph — the single source-of-truth icon for every
 * task/issue status. Each status maps to one Lucide icon (all drawn on the same
 * `viewBox="0 0 24 24"` so they scale proportionally at any size), so the whole
 * set reads as one consistent icon family:
 *
 *   inbox → circle-dashed · up_next → circle · in_progress → animated open circle ·
 *   ready_for_review → circle-dot · complete → circle-check · blocked → circle-minus ·
 *   cancelled → ban · in_queue → circle-minus (blocked recoloured blue).
 *
 * Expose the workflow and observed activity to app-shell appearance plugins.
 * A workflow status alone does not prove a run is working.
 *
 * Colour comes from the `--status-task-icon-*` CSS vars (AA-tuned, mode-aware;
 * see `index.css`). The glyph paints in `currentColor`, and the component
 * defaults `color` to the status' icon var — so it renders correctly
 * standalone, but a call site can recolour it by setting `color` on the SVG or
 * any ancestor (e.g. a chip pointing it at its foreground hue).
 */

export type StatusGlyphSize = "sm" | "md" | "lg";

/** sm 14 / md 16 / lg 20 — the only sizes the unified glyph ships at. */
const SIZE_PX: Record<StatusGlyphSize, number> = { sm: 14, md: 16, lg: 20 };

export type StatusGlyphStatus =
  | "inbox"
  | "up_next"
  | "in_progress"
  | "ready_for_review"
  | "complete"
  | "blocked"
  | "cancelled"
  | "failed"
  | "in_queue";

// LoaderCircle uses a 9-unit radius. Keep its open arc, but use the same
// 10-unit circle and unscaled stroke as the other task glyphs.
const TaskProgressSpinner = createLucideIcon("TaskProgressSpinner", [
  ["circle", { cx: "12", cy: "12", r: "10", pathLength: "100", strokeDasharray: "80 20", key: "progress" }],
]);

/** Status → Lucide icon. `in_queue` borrows the blocked icon; its colour var resolves to blue. */
const STATUS_ICON: Record<string, LucideIcon> = {
  idle: Circle,
  inbox: CircleDashed,
  up_next: Circle,
  in_progress: TaskProgressSpinner,
  ready_for_review: CircleDot,
  complete: CircleCheck,
  blocked: CircleMinus,
  cancelled: Ban,
  failed: CircleX,
  in_queue: CircleMinus,
};

/** Unknown statuses fall back to the Inbox icon (matches the colour-var fallback). */
const STATUS_ICON_DEFAULT = CircleDashed;

interface StatusGlyphProps {
  status: string;
  working?: boolean;
  unread?: boolean;
  /** sm 14 / md 16 / lg 20. Default `md`. */
  size?: StatusGlyphSize;
  className?: string;
  /** Accessible label; when set the SVG gets `role="img"`, else it's decorative. */
  title?: string;
}

const sizeClasses: Record<StatusGlyphSize, string> = { sm: "size-3.5", md: "size-4", lg: "size-5" };

export function StatusGlyph({ status, working, unread, size = "md", className, title }: StatusGlyphProps) {
  const px = SIZE_PX[size];
  const Icon = STATUS_ICON[status] ?? STATUS_ICON_DEFAULT;
  const cssVar = taskStatusIconVar[status] ?? taskStatusIconVarDefault;
  const showWork = status === "in_progress" && working;
  const terminal = isTerminalTaskStatus(status);
  const unreadSize = status === "inbox" || status === "idle" ? "18.75%" : "31.25%";
  const label = title && unread ? `${title} · Unread` : title;
  const a11y = label
    ? ({ role: "img", "aria-label": label } as const)
    : ({ "aria-hidden": true } as const);
  return (
    <span
      className={cn("relative inline-flex shrink-0 items-center justify-center align-middle", sizeClasses[size], className)}
      data-slot="task-status-glyph"
      data-task-status={STATUS_ICON[status] ? status : "inbox"}
      data-task-unread={unread || undefined}
      data-task-working={showWork ? "true" : undefined}
      title={label}
      {...a11y}
    >
      <Icon
        aria-hidden="true"
        size={px}
        className={cn("size-full", showWork && "motion-safe:animate-spin")}
        style={{ color: `var(${cssVar})` } as CSSProperties}
      >
        {label ? <title>{label}</title> : null}
      </Icon>
      {["up_next", "in_progress", "blocked", "in_queue", "ready_for_review", "complete"].includes(status) && (
        <svg data-slot="task-status-ring" className="hidden" aria-hidden="true" focusable="false">
          <circle data-part="ring" cx="50%" cy="50%" fill="none" stroke="currentColor" />
          {showWork && <circle data-part="arc" cx="50%" cy="50%" fill="none" stroke="currentColor" pathLength="100" strokeDasharray="25 75" />}
          {status === "complete" && <svg width="75%" height="75%" x="12.5%" y="12.5%" viewBox="0 0 24 24"><path d="m6 12 4 4 8-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
          {unread && !terminal && <circle cx="50%" cy="50%" r="15.625%" fill="currentColor" />}
        </svg>
      )}
      {unread && (
        <span
          data-slot="task-status-unread"
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute block rounded-full",
            terminal ? "right-0 top-0" : "inset-0 m-auto",
          )}
          style={{
            width: unreadSize,
            height: unreadSize,
            backgroundColor: `var(--superclip-task-mark, var(${cssVar}))`,
          }}
        />
      )}
    </span>
  );
}
