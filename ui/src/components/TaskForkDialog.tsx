import { useEffect, useState, useRef } from "react";
import type { Issue, IssueComment } from "@paperclipai/shared";
import { useQueryClient } from "@tanstack/react-query";
import { issuesApi } from "../api/issues";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

export function taskForkSnapshot(issue: Issue, comments: IssueComment[], href: string, kind: "fork" | "copy" = "fork") {
  const selected = comments.slice(0, 50).reverse();
  const context = selected.map(comment => `### ${comment.authorType} · ${comment.createdAt}\n\n${comment.body}`).join("\n\n");
  const description = (issue.description ?? "").slice(0, 16_000);
  const transcript = context.slice(0, 16_000);
  const truncated = (issue.description?.length ?? 0) > 16_000 || context.length > 16_000 || comments.length > 50;
  return `${kind === "fork" ? "Snapshot fork of" : "Task snapshot of"} [${issue.identifier ?? issue.id}: ${issue.title}](${href}).\n\nThis is copied context, not a provider conversation branch or a resumed session.\n\n## Source description\n\n${description}\n\n## Latest visible conversation snapshot\n\n${transcript || "No visible comments."}${truncated ? "\n\n[Snapshot truncated; open the source for complete context.]" : ""}`;
}
export function TaskForkDialog({ issue, href, open, onOpenChange, onCreated }: {
  issue: Issue; href: string; open: boolean; onOpenChange: (open: boolean) => void; onCreated?: (issue: Issue) => void;
}) {
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const client = useQueryClient();
  const [title, setTitle] = useState(`Fork: ${issue.title}`), [key, setKey] = useState("");
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setTitle(`Fork: ${issue.title}`); setKey(`task-snapshot-fork:${crypto.randomUUID()}`); setError(null); } }, [open, issue.id]);
  async function submit() {
    setPending(true); setError(null);
    try {
      const [source, comments] = await Promise.all([issuesApi.get(issue.id), issuesApi.listComments(issue.id, { order: "desc", limit: 51 })]);
      if (!mounted.current) return;
      const created = await issuesApi.create(issue.companyId, { title: title.trim(), description: taskForkSnapshot(source, comments, href),
        status: "backlog", visibility: "private", projectId: source.projectId, priority: source.priority, parentId: null, assigneeAgentId: null, assigneeUserId: null, idempotencyKey: key });
      await client.invalidateQueries({ queryKey: ["issues"] });
      onOpenChange(false); onCreated?.(created);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Unable to fork task"); }
    finally { setPending(false); }
  }
  return <Dialog open={open} onOpenChange={value => { if (!pending) onOpenChange(value); }}>
    <DialogContent className="sm:max-w-md" onClick={event => event.stopPropagation()}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <DialogHeader><DialogTitle>Fork task snapshot</DialogTitle><DialogDescription>Creates a private draft in the same project with the description and latest 50 comments. Attachments aren’t copied. No work starts until you assign it.</DialogDescription></DialogHeader>
        <Input autoFocus aria-label="Fork task name" value={title} disabled={pending} onChange={event => setTitle(event.target.value)} />
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter><Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={pending || !title.trim() || !key}>{pending ? "Creating..." : "Create fork"}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
