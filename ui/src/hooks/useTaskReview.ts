import { useQuery } from "@tanstack/react-query";
import { ISSUE_STATUSES, type Issue } from "@soma-adp/shared";
import { ApiError } from "@/api/client";
import { issuesApi } from "@/api/issues";
import { isTerminalTaskStatus } from "@/lib/issue-status";
import { queryKeys } from "@/lib/queryKeys";

export function useTaskReview(issue: Pick<Issue, "id" | "parentId" | "assigneeAgentId"> | null | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.issues.managerReview(issue?.id ?? ""),
    enabled: enabled && Boolean(issue?.parentId && issue.assigneeAgentId),
    retry: false,
    queryFn: async () => {
      try {
        return await issuesApi.getTaskReview(issue!.id);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
}

export function managedTaskStatusOptions(status: Issue["status"], review: ReturnType<typeof useTaskReview>) {
  if (status === "failed" || review.isError) return [];
  if (!review.data && !review.isFetching) return undefined;
  if (status === "ready_for_review" || isTerminalTaskStatus(status)) return [];
  return ISSUE_STATUSES.filter(value => value !== "ready_for_review" && !isTerminalTaskStatus(value));
}
