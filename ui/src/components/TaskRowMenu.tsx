import { useOptionalToastActions } from "../context/ToastContext";
import { clearLocalInboxArchive } from "../lib/inboxArchiveCache";
import { useState, type FormEvent, type ReactNode } from "react";
import type { Issue } from "@paperclipai/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Copy, Eye, FileText, GitFork, Link2, MoreVertical, Pencil } from "lucide-react";
import { issuesApi } from "../api/issues";
import { taskForkSnapshot } from "./TaskForkDialog";
import { useCopyToast } from "../lib/use-copy-action";
import { queryKeys } from "../lib/queryKeys";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";

export function TaskRowMenu({ issue, href, onArchive, archiveDisabled, archiveLabel = "Archive from inbox", onFork, children, onOpenChange, triggerTabIndex, quickArchive = false }: {
  issue: Pick<Issue, "id" | "identifier" | "companyId" | "title" | "archivedAt">; href: string; onArchive?: () => void | Promise<void>; archiveDisabled?: boolean; archiveLabel?: string; onFork?: () => void; children?: ReactNode; onOpenChange?: (open: boolean) => void; triggerTabIndex?: number; quickArchive?: boolean;
}) {
  const client = useQueryClient();
  const toast = useOptionalToastActions();
  const copyWithToast = useCopyToast();
  const [renaming, setRenaming] = useState(false), [title, setTitle] = useState(issue.title);
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  async function act(operation: () => Promise<unknown> | void, refresh = false, archive = false) {
    setPending(true); setError(null);
    try {
      await operation();
      if (refresh) await Promise.all([
        client.invalidateQueries({ queryKey: ["issues"] }),
        client.invalidateQueries({ queryKey: ["task-navigation", issue.companyId] }),
        client.invalidateQueries({ queryKey: ["archived-chats", issue.companyId] }),
        client.invalidateQueries({ queryKey: queryKeys.sidebarBadges(issue.companyId) }),
      ]);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Task action failed";
      setError(message);
      if (archive) toast?.pushToast({title: message, tone: "error"});
    }
    finally { setPending(false); }
  }
  async function rename(event: FormEvent) {
    event.preventDefault();
    await act(async () => {
      const updated = await issuesApi.update(issue.id, { title: title.trim() });
      client.setQueryData(queryKeys.issues.detail(issue.id), updated); setRenaming(false);
    }, true);
  }
  const identifier = issue.identifier ?? issue.id;
  return <span className="inline-flex shrink-0 items-center gap-1" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    {quickArchive && !issue.archivedAt ? <Button type="button" variant="ghost" size="icon" className="pct-quick-archive h-7 w-7" tabIndex={-1} aria-keyshortcuts="A" title="Archive (A)" aria-label={`Archive ${identifier}`} disabled={archiveDisabled || pending} onClick={event => { event.preventDefault(); event.stopPropagation(); if (event.detail === 0) event.currentTarget.closest<HTMLElement>('[role="tree"]')?.focus({ preventScroll: true }); void act(() => onArchive ? onArchive() : issuesApi.archiveFromInbox(issue.id), true, true); }} onPointerDown={event => event.stopPropagation()}><Archive className="h-4 w-4" /></Button> : null}
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger itemActions asChild>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`Actions for ${identifier}`} disabled={pending} tabIndex={triggerTabIndex}
          onClick={event => { event.preventDefault(); event.stopPropagation(); }} onPointerDown={event => event.stopPropagation()}>
          <MoreVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={event => event.stopPropagation()}>
        <DropdownMenuItem onSelect={() => { setTitle(issue.title); setError(null); setRenaming(true); }}><Pencil />Rename</DropdownMenuItem>
        <DropdownMenuItem disabled={archiveDisabled || pending} onSelect={() => void act(() => issue.archivedAt ? issuesApi.unarchiveFromInbox(issue.id).then(result => { clearLocalInboxArchive(issue.companyId, issue.id); return result; }) : onArchive ? onArchive() : issuesApi.archiveFromInbox(issue.id), true, true)}>{issue.archivedAt ? <ArchiveRestore /> : <Archive />}{issue.archivedAt ? "Restore to inbox" : archiveLabel}</DropdownMenuItem>
        <DropdownMenuItem disabled={!onFork} onSelect={onFork}><GitFork />Fork</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void act(async () => { await copyWithToast(identifier, "Copied ID"); })}><Copy />Copy ID</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void act(async () => { await copyWithToast(new URL(href, window.location.origin).href, "Copied deeplink"); })}><Link2 />Copy deeplink</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void act(async () => {
          const [source, comments] = await Promise.all([issuesApi.get(issue.id), issuesApi.listComments(issue.id, { order: "desc", limit: 51 })]);
          await copyWithToast(taskForkSnapshot(source, comments, new URL(href, window.location.origin).href, "copy"), "Copied Markdown");
        })}><FileText />Copy Markdown</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={pending} onSelect={() => void act(() => issuesApi.markUnread(issue.id), true)}><Eye aria-hidden="true" />Mark unread</DropdownMenuItem>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
    {error && !renaming ? <span role="alert" className="text-xs text-destructive">{error}</span> : null}
    <Dialog open={renaming} onOpenChange={open => { if (!pending) setRenaming(open); }}>
      <DialogContent className="sm:max-w-md"><form className="grid gap-4" onSubmit={event => void rename(event)}>
        <DialogHeader><DialogTitle>Rename task</DialogTitle><DialogDescription>Choose a short, clear name.</DialogDescription></DialogHeader>
        <Input aria-label="Task name" autoFocus value={title} disabled={pending} onChange={event => setTitle(event.target.value)} />
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter><Button type="button" variant="outline" disabled={pending} onClick={() => setRenaming(false)}>Cancel</Button><Button type="submit" disabled={pending || !title.trim()}>{pending ? "Saving..." : "Save"}</Button></DialogFooter>
      </form></DialogContent>
    </Dialog>
  </span>;
}
