import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpCircle } from "lucide-react";
import { api } from "@/api/client";
import { accessApi } from "@/api/access";
import { queryKeys } from "@/lib/queryKeys";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const laterKey = "soma-adp-local-app-update-later";

type UpdateCheck = {
  nextCheckAt: number;
  update: { commit: string; reviewUrl: string } | null;
};

export function LocalAppUpdateNotice({ rail }: { rail: boolean }) {
  const { data: board } = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    staleTime: 30_000,
    retry: false,
  });
  const { data } = useQuery({
    queryKey: ["instance", "local-app-update"],
    queryFn: () => api.get<UpdateCheck | null>("/instance/local-app-update"),
    enabled: board?.source === "local_implicit" || board?.isInstanceAdmin === true,
    staleTime: (query) => Math.max(0, (query.state.data?.nextCheckAt ?? 0) - query.state.dataUpdatedAt),
    refetchInterval: (query) => query.state.data?.nextCheckAt
      ? Math.max(1_000, query.state.data.nextCheckAt - Date.now())
      : false,
    retry: false,
  });
  const [later, setLater] = useState(() => {
    try { return localStorage.getItem(laterKey); }
    catch { return null; }
  });
  if (!(board?.source === "local_implicit" || board?.isInstanceAdmin) || !data?.update) return null;
  const { commit, reviewUrl } = data.update;
  const snooze = `${commit}:${data.nextCheckAt}`;
  if (later === snooze) return null;

  function dismiss() {
    setLater(snooze);
    try { localStorage.setItem(laterKey, snooze); }
    catch { /* In-memory dismissal works with storage disabled. */ }
  }

  const prompt = (
    <div aria-label="Soma ADP update" className="space-y-2">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <ArrowUpCircle className="size-4 shrink-0" aria-hidden="true" />
        Update available
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant="outline" asChild>
          <a href={reviewUrl} target="_blank" rel="noreferrer">Review update</a>
        </Button>
        <Button size="sm" variant="ghost" onClick={dismiss}>Later</Button>
      </div>
    </div>
  );

  return rail ? (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="mx-auto mb-1 flex" aria-label="Update available">
          <ArrowUpCircle className="size-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="right" align="end" className="w-auto p-3">{prompt}</PopoverContent>
    </Popover>
  ) : <div className="mb-2 rounded-lg border border-border bg-sidebar p-2">{prompt}</div>;
}
