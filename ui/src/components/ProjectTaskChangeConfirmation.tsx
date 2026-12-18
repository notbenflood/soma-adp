import type { RequestConfirmationInteraction } from "@soma-adp/shared";
import { Link } from "@/lib/router";

export function projectTaskChangeReviewText(interaction: RequestConfirmationInteraction): string | null {
  // The server places the complete human-readable snapshot in a literal text
  // fence. Strip that wrapper so the review can wrap without a code disclosure.
  return interaction.payload.detailsMarkdown?.match(/^(`{3,})text\n([\s\S]+)\n\1$/)?.[2] ?? null;
}

export function ProjectTaskChangeReview({ text }: { text: string | null }) {
  return (
    <div role="group" aria-label="Project task changes to review" className="min-w-0 space-y-2 text-sm">
      {text ? (
        <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>
      ) : (
        <p role="status">The full review list is unavailable. Reload the task to review it.</p>
      )}
    </div>
  );
}

export function ProjectTaskChangeReceipt({ interaction }: { interaction: RequestConfirmationInteraction }) {
  const changes = interaction.payload.projectTaskChanges?.changes;
  const appliedIds = interaction.result?.projectTaskChangeIssueIds;
  if (!changes || interaction.status !== "accepted") return null;

  // The receipt and proposal share request order. A partial or inconsistent
  // response cannot establish which new UUID belongs to which frozen draft.
  if (interaction.result?.outcome !== "accepted" || !appliedIds
    || appliedIds.length !== changes.length || new Set(appliedIds).size !== appliedIds.length
    || changes.some((change, index) => change.action === "promote" && change.issueId !== appliedIds[index])) {
    return <p role="status" className="text-sm">Applied task links are unavailable.</p>;
  }

  return (
    <div className="min-w-0 space-y-2 text-sm">
      <p className="font-medium">Applied project task changes</p>
      <ol aria-label="Applied project task changes" className="space-y-2">
        {changes.map((change, index) => {
          const taskId = appliedIds[index]!;
          return (
            <li key={taskId} className="min-w-0 wrap-anywhere">
              <Link to={`/issues/${taskId}`} disableIssueQuicklook className="font-medium underline underline-offset-2">
                {change.action === "create" ? change.title : `Moved task ${index + 1}`}
              </Link>
              <div className="text-muted-foreground">{change.projectName}</div>
              <div className="text-muted-foreground">{taskId}</div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
