import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { taskFilterPresetsApi, type FilterPresetOperation, type PresetFilters } from "../api/taskFilterPresets";
import { normalizeIssueFilterState, type IssueFilterState } from "../lib/issue-filters";
export type TaskFilterPresetContext = {
  companyId: string | null | undefined;
  collectionKey: string;
  allowDefault: boolean;
  ready?: boolean;
};
export function useTaskFilterPresets(context: TaskFilterPresetContext | undefined, userId: string | null | undefined, state: PresetFilters, onChange: (patch: Partial<PresetFilters>) => void) {
  const client = useQueryClient();
  const key = ["task-filter-presets", context?.companyId, userId, context?.collectionKey];
  const scope = JSON.stringify(key);
  const fingerprint = JSON.stringify(normalizeTaskPresetFilters(state));
  const ready = context?.ready !== false;
  const guard = useRef({
    scope,
    fingerprint,
    ready,
    customized: false,
    applied: false
  });
  if (guard.current.scope !== scope) guard.current = {
    scope,
    fingerprint,
    ready,
    customized: false,
    applied: false
  };
  if (ready && guard.current.ready && guard.current.fingerprint !== fingerprint) guard.current.customized = true;
  guard.current.fingerprint = fingerprint;
  guard.current.ready = ready;
  const query = useQuery({
    queryKey: key,
    queryFn: () => taskFilterPresetsApi.list(context!.companyId!, context!.collectionKey),
    enabled: !!context?.companyId && !!userId,
    retry: false
  });
  const mutate = useMutation({
    onMutate: () => client.cancelQueries({queryKey: key}),
    mutationFn: async (input: FilterPresetOperation) => {
      const targetKey = key;
      const data = await taskFilterPresetsApi.mutate(context!.companyId!, {
        ...input,
        collectionKey: context!.collectionKey
      });
      return {
        data,
        targetKey
      };
    },
    onSuccess: result => client.setQueryData(result.targetKey, result.data)
  });
  useEffect(() => {
    mutate.reset();
  }, [scope]);
  const change = (patch: Partial<PresetFilters>) => {
    guard.current.customized = true;
    onChange(patch);
  };
  useEffect(() => {
    if (!ready || !context?.allowDefault || guard.current.customized || guard.current.applied || !query.data) return;
    guard.current.applied = true;
    const preset = query.data.presets.find(preset => preset.id === query.data.defaultPresetId);
    if (preset) onChange(normalizeTaskPresetFilters(preset.filters));
  }, [ready, context?.allowDefault, scope, query.data, onChange]);
  return {
    scope,
    data: query.data,
    loading: query.isPending,
    error: query.error ?? mutate.error,
    pending: mutate.isPending,
    change,
    save: (input: FilterPresetOperation) => {
      guard.current.customized = true;
      return mutate.mutateAsync(input).then(result => result.data);
    },
    enabled: !!context?.companyId && !!userId && query.isSuccess
  };
}

/** View/tab selects the collection; any explicit filter/search parameter, even empty, wins. */
export function hasExplicitTaskFilterUrl(search: string) {
  return [...new URLSearchParams(search).keys()].some(key => !["view", "tab"].includes(key));
}
export function normalizeTaskPresetFilters(value: unknown): PresetFilters {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    ...normalizeIssueFilterState(value),
    ...(["everything", "issues_i_touched", "join_requests", "approvals", "failed_runs", "alerts"].includes(String(raw.inboxCategory)) ? {
      inboxCategory: String(raw.inboxCategory)
    } : {}),
    ...(["all", "actionable", "resolved"].includes(String(raw.inboxApprovalStatus)) ? {
      inboxApprovalStatus: String(raw.inboxApprovalStatus)
    } : {})
  };
}
