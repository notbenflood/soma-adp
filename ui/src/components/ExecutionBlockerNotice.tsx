import type { TaskInterruptionPresentation } from "@paperclipai/shared";
import { Button } from "./ui/button";
import { cn } from "../lib/utils";
import { useSecondTick } from "../hooks/useSecondTick";
import { TaskChatComposerPanel } from "./task-chat/TaskChatComposerPanel";

/** Retry sits in the same composer panel as approval and other task actions. */
export function ExecutionBlockerNotice({ presentation, canRetry, onRetry, optimistic, takingLonger, error, mobile, className }: {
  presentation: TaskInterruptionPresentation | null | undefined;
  canRetry: boolean;
  onRetry: () => void;
  optimistic?: boolean;
  takingLonger?: boolean;
  error?: Error | null;
  mobile?: boolean;
  className?: string;
}) {
  useSecondTick(presentation?.state === "retry_scheduled");
  const rejected = Boolean(error && !optimistic && !takingLonger);
  const stalled = presentation?.responsibility === "system" &&
    (presentation.state === "failed" || presentation.state === "retry_scheduled");
  if (!rejected && !takingLonger && (optimistic || !stalled)) return null;

  const seconds = Math.max(0, Math.ceil((Date.parse(presentation?.nextRetryAt ?? "") - Date.now()) / 1000));
  const message = rejected ? error?.message
    : takingLonger ? "Taking longer than usual…"
    : presentation?.state === "retry_scheduled"
      ? `Trying again in ${seconds > 60 ? `${Math.ceil(seconds / 60)}m` : `${seconds}s`}…`
      : "Couldn’t finish this attempt. Your message is saved.";
  return (
    <TaskChatComposerPanel mobile={mobile} className={className} aria-label="Task recovery">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">Task recovery</h2>
          <p role={rejected ? "alert" : "status"} className={cn("mt-1 text-sm", rejected ? "text-destructive" : "text-muted-foreground")}>
            {message}
          </p>
        </div>
        {canRetry && (rejected || takingLonger || presentation?.canRetry) && (
          <Button type="button" size="sm" onClick={onRetry}>Retry</Button>
        )}
      </div>
    </TaskChatComposerPanel>
  );
}
