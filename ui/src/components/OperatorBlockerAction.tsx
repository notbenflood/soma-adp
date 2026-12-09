import type { Issue } from "@paperclipai/shared";
import { cn } from "@/lib/utils";

export function OperatorBlockerAction({
  issue,
  userLabelById,
  className,
}: {
  issue: Issue;
  userLabelById?: ReadonlyMap<string, string>;
  className?: string;
}) {
  const blocker = issue.blockedInboxAttention;
  if (issue.status !== "blocked" || blocker?.reason !== "operator_action_required") return null;
  const { owner, action } = blocker;
  const ownerLabel = owner.label ?? (owner.userId ? userLabelById?.get(owner.userId) : null) ?? "You";
  return (
    <span data-testid="task-operator-blocker" className={cn("block min-w-0 whitespace-pre-wrap wrap-anywhere text-muted-foreground", className)}>
      <span className="font-medium text-foreground">Unblock owner</span>{" "}
      {ownerLabel}
      <span className="block">{action.detail}</span>
    </span>
  );
}
