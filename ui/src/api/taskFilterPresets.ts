import { api } from "./client";
import type { IssueFilterState } from "../lib/issue-filters";
export type PresetFilters = IssueFilterState & {
  inboxCategory?: string;
  inboxApprovalStatus?: string;
};
export type FilterPreset = {
  id: string;
  name: string;
  filters: PresetFilters;
};
export type FilterPresetCollection = {
  presets: FilterPreset[];
  defaultPresetId: string | null;
};
export type FilterPresetOperation = ({
  operation: "save";
  id: string;
  name: string;
  filters: PresetFilters;
} | {
  operation: "rename";
  id: string;
  name: string;
  filters?: IssueFilterState;
} | {
  operation: "setDefault";
  id: string | null;
  name?: string;
  filters?: IssueFilterState;
} | {
  operation: "remove";
  id: string;
});
export type FilterPresetMutation = {
  collectionKey: string;
} & FilterPresetOperation;
export const taskFilterPresetsApi = {
  list: (companyId: string, collectionKey: string) => api.get<FilterPresetCollection>(`/companies/${companyId}/task-filter-presets/me?${new URLSearchParams({
    collectionKey
  })}`),
  mutate: (companyId: string, input: FilterPresetMutation) => api.post<FilterPresetCollection>(`/companies/${companyId}/task-filter-presets/me`, input)
};
