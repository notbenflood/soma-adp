import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authApi } from "@/api/auth";
import { issuesApi } from "@/api/issues";
import { projectsApi } from "@/api/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { queryKeys } from "@/lib/queryKeys";
import { Link } from "@/lib/router";
import { clearLocalInboxArchive } from "@/lib/inboxArchiveCache";

const pageSize = 50;

export function ArchivedChats() {
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const session = useQuery({ queryKey: queryKeys.auth.session, queryFn: () => authApi.getSession(), retry: false });
  useEffect(() => { setBreadcrumbs([{ label: "Settings", href: "/company/settings" }, { label: "Archived chats" }]); }, [setBreadcrumbs]);
  if (!selectedCompanyId) return <p className="p-4 text-sm text-muted-foreground">Select a company to view archived chats.</p>;
  if (session.isPending) return <p className="p-4 text-sm text-muted-foreground" role="status">Loading archived chats…</p>;
  if (session.isError) return <div className="space-y-2 p-4"><p role="alert">Could not verify your session.</p><Button onClick={() => void session.refetch()}>Retry</Button></div>;
  const userId = session.data?.user.id ?? session.data?.session.userId ?? "board";
  return <ArchivedChatsList key={`${selectedCompanyId}:${userId}`} companyId={selectedCompanyId} userId={userId} />;
}

function ArchivedChatsList({ companyId, userId }: { companyId: string; userId: string }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const queryClient = useQueryClient();
  const prefix = ["archived-chats", companyId, userId] as const;
  const archived = useQuery({
    queryKey: [...prefix, search.trim(), page],
    queryFn: () => issuesApi.list(companyId, { archiveState: "archived", q: search.trim() || undefined,
      sortField: "archived", sortDir: "desc", limit: pageSize + 1, offset: page * pageSize }),
  });
  const projects = useQuery({ queryKey: ["archived-chat-projects", companyId, userId], queryFn: () => projectsApi.list(companyId, { includeArchived: true }) });
  const restore = useMutation({
    mutationFn: (id: string) => issuesApi.unarchiveFromInbox(id),
    onSuccess: async (_data, id) => {
      clearLocalInboxArchive(companyId, id);
      setPage(0);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: prefix }),
        queryClient.invalidateQueries({ queryKey: ["task-navigation", companyId] }),
        // All existing Inbox list keys share this company issue prefix.
        queryClient.invalidateQueries({ queryKey: queryKeys.issues.list(companyId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sidebarBadges(companyId) }),
      ]);
    },
  });
  const rows = archived.data?.slice(0, pageSize) ?? [];
  return <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4">
    <header className="space-y-1"><h1 className="text-lg font-semibold">Archived chats</h1><p className="text-sm text-muted-foreground">Your archived chats in this company, newest archive first.</p></header>
    <Input aria-label="Search archived chats" placeholder="Search archived chats…" value={search}
      onChange={event => { setSearch(event.target.value); setPage(0); }} />
    {restore.isError ? <p role="alert" className="text-sm text-destructive">Could not restore this chat. Try again.</p> : null}
    {archived.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading archived chats…</p> : archived.isError ? (
      <div className="space-y-2"><p role="alert">Could not load archived chats.</p><Button onClick={() => void archived.refetch()}>Retry</Button></div>
    ) : rows.length === 0 ? <div className="space-y-2"><p className="text-sm text-muted-foreground">{search.trim() ? "No archived chats match your search." : "No archived chats."}</p>
      {search ? <Button variant="outline" onClick={() => { setSearch(""); setPage(0); }}>Clear search</Button> : null}</div> : (
      <ul className="divide-y divide-border rounded-md border border-border">
        {rows.map(issue => {
          const projectName = issue.project?.name ?? projects.data?.find(project => project.id === issue.projectId)?.name;
          const archivedAt = issue.inboxArchivedAt ? new Date(issue.inboxArchivedAt) : null;
          return <li key={issue.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="min-w-0 flex-1 space-y-1">
              <Link to={`/issues/${encodeURIComponent(issue.identifier ?? issue.id)}`} className="block break-words text-sm font-medium hover:underline">{issue.title || issue.identifier || "Untitled chat"}</Link>
              <p className="text-xs text-muted-foreground">{issue.projectId ? projectName ?? (projects.isError ? "Project unavailable" : projects.isPending ? "Loading project…" : "Project unavailable") : "No project"}</p>
              <p className="text-xs text-muted-foreground">Archived {archivedAt && Number.isFinite(archivedAt.getTime()) ? <time dateTime={archivedAt.toISOString()}>{archivedAt.toLocaleString()}</time> : "date unavailable"}</p>
            </div>
            <Button variant="outline" size="sm" disabled={restore.isPending} onClick={() => restore.mutate(issue.id)} aria-label={`Restore ${issue.title || issue.identifier || "chat"}`}>
              {restore.isPending && restore.variables === issue.id ? "Restoring…" : "Restore"}
            </Button>
          </li>;
        })}
      </ul>
    )}
    {!archived.isError && (page > 0 || (archived.data?.length ?? 0) > pageSize) ? <nav aria-label="Archived chats pages" className="flex items-center justify-between gap-2">
      <Button variant="outline" disabled={page === 0 || archived.isPending} onClick={() => setPage(value => value - 1)}>Previous</Button>
      <span className="text-sm text-muted-foreground">Page {page + 1}</span>
      <Button variant="outline" disabled={archived.isPending || (archived.data?.length ?? 0) <= pageSize} onClick={() => setPage(value => value + 1)}>Next</Button>
    </nav> : null}
  </div>;
}
