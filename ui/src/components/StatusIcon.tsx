import { issueStatusLabel } from "../lib/issue-status";
import { useState } from "react";
import { ISSUE_STATUSES, type IssueBlockerAttention } from "@paperclipai/shared";
import { cn } from "../lib/utils";
import { StatusGlyph, type StatusGlyphSize } from "./StatusGlyph";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";

const editableStatuses = ISSUE_STATUSES.filter(status => status !== "failed");

function statusLabel(status: string): string {
  return issueStatusLabel(status);
}

interface StatusIconProps {
  status: string;
  working?: boolean;
  unread?: boolean;
  externalConversationState?: "active" | "waiting" | null;
  blockerAttention?: IssueBlockerAttention | null;
  onChange?: (status: string) => void;
  statusOptions?: readonly string[];
  className?: string;
  /** Optional layout wrapper around the glyph. Does not change glyph dimensions. */
  glyphContainerClassName?: string;
  showLabel?: boolean;
  needsViewerDecision?: boolean;
  /** Glyph size (PAP-243a). Default `md` (16px); lists/detail/mentions use `lg` (20px). */
  size?: StatusGlyphSize;
}

function blockedAttentionLabel(blockerAttention: IssueBlockerAttention | null | undefined) {
  if (!blockerAttention || blockerAttention.state === "none") return issueStatusLabel("blocked");

  if (blockerAttention.reason === "active_child") {
    const count = blockerAttention.coveredBlockerCount;
    if (count === 1 && blockerAttention.sampleBlockerIdentifier) {
      return `Waiting on team · active subtask ${blockerAttention.sampleBlockerIdentifier}`;
    }
    if (count === 1) return "Waiting on team · 1 active subtask";
    return `Waiting on team · ${count} active subtasks`;
  }

  if (blockerAttention.reason === "active_dependency") {
    const count = blockerAttention.coveredBlockerCount;
    if (count === 1 && blockerAttention.sampleBlockerIdentifier) {
      return `Waiting on team · active dependency ${blockerAttention.sampleBlockerIdentifier}`;
    }
    if (count === 1) return "Waiting on team · 1 active dependency";
    return `Waiting on team · ${count} active dependencies`;
  }

  if (blockerAttention.reason === "stalled_review") {
    const count = blockerAttention.stalledBlockerCount;
    const leaf = blockerAttention.sampleStalledBlockerIdentifier ?? blockerAttention.sampleBlockerIdentifier;
    if (count === 1 && leaf) return `Team stalled · review stalled on ${leaf}`;
    if (count === 1) return "Team stalled · review stalled with no clear next step";
    return `Team stalled · ${count} reviews stalled with no clear next step`;
  }

  if (blockerAttention.reason === "attention_required") {
    const count = blockerAttention.attentionBlockerCount || blockerAttention.unresolvedBlockerCount;
    if (count === 0) return statusLabel("blocked");
    const attentionCopy = `${count} ${count === 1 ? "blocker needs" : "blockers need"} attention`;
    const coveredCount = blockerAttention.coveredBlockerCount;
    if (coveredCount > 0) {
      return `Team needs attention · ${attentionCopy}; ${coveredCount} covered by active work`;
    }
    return `Team needs attention · ${attentionCopy}`;
  }

  return issueStatusLabel("blocked");
}

/** Shared accessible/tooltip copy, including waiting and covered-blocker states. */
export function getStatusIconLabel(status: string, externalConversationState?: "active" | "waiting" | null, blockerAttention?: IssueBlockerAttention | null): string {
  // A task awaiting review is shown as Ready for Review, never as a separate idle state.
  const displayStatus = status;
  return status === "blocked" ? blockedAttentionLabel(blockerAttention) : statusLabel(displayStatus);
}

/**
 * Task/issue status indicator — renders the unified, color-blind-safe
 * {@link StatusGlyph} (one distinct shape per status). With `onChange` it also
 * acts as a status picker (popover). This one component drives every standalone
 * status surface: list, kanban, detail header, properties row + picker flyout,
 * sub-task / blocked-by pills, blocked inbox, quicklook, sibling nav, filters,
 * search, columns, dashboard.
 *
 * A "covered" blocked task (waiting on active work) maps to the `in_queue`
 * glyph — the blocked shape recoloured blue — while the full blocked reason
 * still rides on the accessible label.
 */
export function StatusIcon({ status, working, unread, externalConversationState, blockerAttention, onChange, statusOptions = editableStatuses, className, glyphContainerClassName, showLabel, needsViewerDecision = false, size = "md" }: StatusIconProps) {
  const [open, setOpen] = useState(false);
  const displayStatus = status;
  const isCoveredBlocked = status === "blocked" && blockerAttention?.state === "covered";
  const displayLabel = statusLabel(displayStatus);
  const statusDetail = needsViewerDecision ? "Needs your decision" : status === "blocked" ? blockedAttentionLabel(blockerAttention) : displayLabel;
  const ariaLabel = statusDetail === displayLabel ? displayLabel : `${displayLabel} · ${statusDetail}`;
  const glyphStatus = isCoveredBlocked ? "in_queue" : displayStatus;

  const glyphIcon = (
    <StatusGlyph
      status={glyphStatus}
      unread={unread}
      working={working && !needsViewerDecision}
      size={size}
      className={cn(onChange && !showLabel && "cursor-pointer", className)}
      title={ariaLabel}
    />
  );
  const glyph = glyphContainerClassName ? (
    <span className={glyphContainerClassName} data-status-glyph-container="true">
      {glyphIcon}
    </span>
  ) : glyphIcon;

  if (!onChange) {
    return showLabel ? (
      <span className="inline-flex items-center gap-1.5">
        {glyph}
        <span className="text-sm">{displayLabel}</span>
      </span>
    ) : (
      glyph
    );
  }

  const trigger = showLabel ? (
    <button
      type="button"
      aria-label={`Change status (current: ${ariaLabel})`}
      className="inline-flex min-h-5 items-center gap-1.5 cursor-pointer hover:bg-accent/50 rounded px-1 -mx-1 py-0.5 transition-colors"
    >
      {glyph}
      <span className="text-sm">{displayLabel}</span>
    </button>
  ) : (
    <button
      type="button"
      data-slot="icon-button"
      aria-label={`Change status (current: ${ariaLabel})`}
      className="inline-flex cursor-pointer items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-(length:--rad-3) focus-visible:ring-ring"
    >
      {glyph}
    </button>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-40 p-1" align="start">
        {statusOptions.map((s) => (
          <Button
            key={s}
            variant="ghost"
            size="sm"
            className={cn("w-full justify-start gap-2 text-xs", s === status && "bg-accent")}
            onClick={() => {
              onChange(s);
              setOpen(false);
            }}
          >
            <StatusIcon status={s} size="lg" />
            {statusLabel(s)}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
