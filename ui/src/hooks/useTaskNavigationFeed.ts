import { useEffect, useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { issuesApi } from "@/api/issues";
import type { NavigationPage } from "@/lib/task-navigation-cache";

export const TASK_NAVIGATION_PAGE_SIZE = 250;

export function useTaskNavigationFeed(companyId: string | null, userId: string | null, enabled: boolean) {
  const queryKey = ["task-navigation", companyId, userId] as const;
  const query = useInfiniteQuery({
    queryKey,
    initialPageParam: "",
    queryFn: async ({ pageParam, signal }): Promise<NavigationPage> => {
      const rows = await issuesApi.listSidebar(companyId!, {
        limit: TASK_NAVIGATION_PAGE_SIZE,
        sortField: "id",
        sortDir: "asc",
        afterId: pageParam || undefined,
        archiveState: "all",
        includeAgentCreatedTasks: true,
        includeBlockedBy: true,
        includeBlockedInboxAttention: true,
      }, { signal });
      return { rows, next: rows.length === TASK_NAVIGATION_PAGE_SIZE ? rows.at(-1)!.id : undefined };
    },
    getNextPageParam: page => page.next,
    enabled: !!companyId && enabled,
    staleTime: 30_000,
  });

  // Both the sidebar and the thread menu may observe the same company feed.
  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  useEffect(() => {
    if (enabled && hasNextPage && !isFetching && !isError) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [enabled, hasNextPage, isFetching, isError, fetchNextPage]);

  const rows = useMemo(() => {
    const pages = query.data?.pages ?? [];
    return [...new Map(pages.flatMap(page => page.rows).map(row => [row.id, row])).values()];
  }, [query.data]);
  return { query, queryKey, rows, complete: query.isSuccess && !hasNextPage };
}
