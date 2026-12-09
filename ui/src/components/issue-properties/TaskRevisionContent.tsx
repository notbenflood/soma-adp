import { useQuery } from "@tanstack/react-query";
import { issuesApi } from "@/api/issues";
import { MarkdownBody } from "@/components/MarkdownBody";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/queryKeys";

export function TaskRevisionContent({ issueId, docKey, revisionId }: {
  issueId: string;
  docKey: string;
  revisionId: string;
}) {
  const revision = useQuery({
    queryKey: queryKeys.issues.documentRevision(issueId, docKey, revisionId),
    queryFn: () => issuesApi.getDocumentRevision(issueId, docKey, revisionId),
    staleTime: Infinity,
    retry: false,
  });
  const data = revision.data;
  if (revision.isPending) return <p role="status" className="text-sm text-muted-foreground">Loading revision…</p>;
  if (!data || data.id !== revisionId || data.issueId !== issueId || data.key !== docKey) {
    return <div className="flex items-center gap-2">
      <p role="alert" className="text-sm text-destructive">Could not load this exact revision.</p>
      <Button type="button" variant="ghost" size="sm" onClick={() => void revision.refetch()}>Retry</Button>
    </div>;
  }
  return <div className="space-y-2">
    <p className="text-xs text-muted-foreground">{data.title ? `${data.title} · ` : ""}Revision {data.revisionNumber}</p>
    {data.format === "markdown" ? <MarkdownBody>{data.body}</MarkdownBody> : <pre className="whitespace-pre-wrap break-words text-sm">{data.body}</pre>}
  </div>;
}
