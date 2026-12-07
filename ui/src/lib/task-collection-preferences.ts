import { useCallback, useMemo, useSyncExternalStore } from "react";
import { defaultIssueFilterState, normalizeIssueFilterState, type IssueFilterState } from "./issue-filters";
import type { BlockedInboxGroupBy, BlockedInboxSort } from "./blockedInbox";

export const TASK_COLLECTION_PREFERENCES_CHANGED = "paperclip:task-collection-preferences-changed";

export const TASK_COLLECTION_PREFERENCES_VERSION = 1 as const;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const sharedFilterKeys = (Object.keys(defaultIssueFilterState) as (keyof IssueFilterState)[])
  .filter((key) => key !== "projects" && key !== "workspaces");
type SharedTaskFilters = Partial<Omit<IssueFilterState, "projects" | "workspaces">>;
export type SharedTaskGrouping = "none" | "assignee" | "project" | "workspace" | "status" | "priority" | "parent" | "type";

type SharedTaskView = {
  filters?: SharedTaskFilters;
  groupBy?: SharedTaskGrouping;
  nestingEnabled?: boolean;
  showDateGroupSeparators?: boolean;
  columns?: string[];
  blockedGroupBy?: BlockedInboxGroupBy;
  blockedSortBy?: BlockedInboxSort;
};

export function sharesTaskCollectionView(collectionKey: string): boolean {
  return collectionKey === "paperclip:project-issues-view" || collectionKey === "paperclip:issues-view";
}

export function sharedTaskViewStorageKey(companyId: string): string {
  return `paperclip:task-view:v1:${encodeURIComponent(companyId)}`;
}

function sharedTaskFilters(patch: Partial<IssueFilterState>): SharedTaskFilters {
  const normalized = normalizeIssueFilterState(patch);
  return Object.fromEntries(
    sharedFilterKeys.filter((key) => Object.hasOwn(patch, key)).map((key) => [key, normalized[key]]),
  );
}

function readSharedTaskView(value: string | null): SharedTaskView {
  try {
    const parsed = value ? JSON.parse(value) as SharedTaskView : null;
    if (!parsed || typeof parsed !== "object") return {};
    const { groupBy, filters, nestingEnabled, showDateGroupSeparators, columns, blockedGroupBy, blockedSortBy } = parsed;
    return {
      filters: filters && typeof filters === "object" ? sharedTaskFilters(filters) : undefined,
      groupBy: groupBy && ["none", "assignee", "project", "workspace", "status", "priority", "parent", "type"].includes(groupBy) ? groupBy : undefined,
      nestingEnabled: typeof nestingEnabled === "boolean" ? nestingEnabled : undefined,
      showDateGroupSeparators: typeof showDateGroupSeparators === "boolean" ? showDateGroupSeparators : undefined,
      columns: Array.isArray(columns) ? columns.filter((column) => typeof column === "string") : undefined,
      blockedGroupBy: blockedGroupBy === "none" || blockedGroupBy === "blocker_type" ? blockedGroupBy : undefined,
      blockedSortBy: blockedSortBy === "urgency" || blockedSortBy === "most_recent" || blockedSortBy === "longest_stopped" ? blockedSortBy : undefined,
    };
  } catch {
    return {};
  }
}

function readSharedTaskViewSnapshot(companyId: string | null | undefined): string | null {
  try {
    return companyId ? browserStorage()?.getItem(sharedTaskViewStorageKey(companyId)) ?? null : null;
  } catch {
    return null;
  }
}

export function loadSharedTaskView(companyId: string | null | undefined): SharedTaskView {
  return readSharedTaskView(readSharedTaskViewSnapshot(companyId));
}

export function saveSharedTaskView(companyId: string | null | undefined, patch: SharedTaskView): void {
  if (!companyId) return;
  const { filters, ...view } = patch;
  const filterPatch = sharedTaskFilters(filters ?? {});
  if (Object.keys(view).length === 0 && Object.keys(filterPatch).length === 0) return;
  try {
    const storage = browserStorage();
    if (!storage) return;
    const current = loadSharedTaskView(companyId);
    const next = { ...current, ...view, filters: { ...current.filters, ...filterPatch } };
    const key = sharedTaskViewStorageKey(companyId);
    const encoded = JSON.stringify(next);
    if (storage.getItem(key) === encoded) return;
    storage.setItem(key, encoded);
    queueMicrotask(() => window.dispatchEvent(new Event(TASK_COLLECTION_PREFERENCES_CHANGED)));
  } catch {
    // A blocked preference store must not break the view.
  }
}

function subscribeSharedTaskView(onChange: () => void) {
  window.addEventListener(TASK_COLLECTION_PREFERENCES_CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(TASK_COLLECTION_PREFERENCES_CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useSharedTaskView(companyId: string | null | undefined): SharedTaskView {
  const getSnapshot = useCallback(() => readSharedTaskViewSnapshot(companyId), [companyId]);
  const snapshot = useSyncExternalStore(subscribeSharedTaskView, getSnapshot, () => null);
  return useMemo(() => readSharedTaskView(snapshot), [snapshot]);
}

export function sharedIssueViewPatch(patch: Partial<IssueFilterState> & Omit<SharedTaskView, "filters">): SharedTaskView {
  const { groupBy, nestingEnabled, showDateGroupSeparators } = patch;
  return {
    filters: sharedTaskFilters(patch),
    ...(groupBy !== undefined ? { groupBy } : {}),
    ...(nestingEnabled !== undefined ? { nestingEnabled } : {}),
    ...(showDateGroupSeparators !== undefined ? { showDateGroupSeparators } : {}),
  };
}

export interface TaskCollectionPreferenceEnvelope<TViewState, TColumn extends string> {
  version: typeof TASK_COLLECTION_PREFERENCES_VERSION;
  companyId: string;
  collectionKey: string;
  viewState: TViewState;
  viewStateSource?: "stored" | "default";
  columns: TColumn[];
}

export interface TaskCollectionPreferenceLocation {
  companyId: string;
  collectionKey: string;
  legacyViewStorageKey?: string;
  legacyColumnsStorageKey?: string;
}

export interface LoadTaskCollectionPreferenceOptions<TViewState, TColumn extends string>
  extends TaskCollectionPreferenceLocation {
  storage?: StorageLike | null;
  defaultViewState: TViewState;
  defaultColumns: TColumn[];
  normalizeViewState: (value: unknown) => TViewState;
  normalizeColumns: (value: unknown) => TColumn[];
}

function browserStorage(): StorageLike | null {
  if (typeof localStorage === "undefined") return null;
  return localStorage;
}

function parseStoredJson(storage: StorageLike, key: string | undefined): unknown {
  if (!key) return null;
  try {
    const value = storage.getItem(key);
    return value == null ? null : JSON.parse(value);
  } catch {
    return null;
  }
}

export function taskCollectionPreferencesStorageKey({
  companyId,
  collectionKey,
}: Pick<TaskCollectionPreferenceLocation, "companyId" | "collectionKey">): string {
  return `paperclip:task-collection:v${TASK_COLLECTION_PREFERENCES_VERSION}:${encodeURIComponent(companyId)}:${encodeURIComponent(collectionKey)}`;
}

function isCurrentEnvelope<TViewState, TColumn extends string>(
  value: unknown,
  location: TaskCollectionPreferenceLocation,
): value is TaskCollectionPreferenceEnvelope<TViewState, TColumn> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<TaskCollectionPreferenceEnvelope<TViewState, TColumn>>;
  return candidate.version === TASK_COLLECTION_PREFERENCES_VERSION
    && candidate.companyId === location.companyId
    && candidate.collectionKey === location.collectionKey
    && "viewState" in candidate
    && Array.isArray(candidate.columns);
}

export function saveTaskCollectionPreferences<TViewState, TColumn extends string>(
  location: TaskCollectionPreferenceLocation,
  value: { viewState: TViewState; columns: TColumn[]; viewStateSource?: "stored" | "default" },
  storage: StorageLike | null = browserStorage(),
): void {
  if (!storage) return;
  const envelope: TaskCollectionPreferenceEnvelope<TViewState, TColumn> = {
    version: TASK_COLLECTION_PREFERENCES_VERSION,
    companyId: location.companyId,
    collectionKey: location.collectionKey,
    viewState: value.viewState,
    viewStateSource: value.viewStateSource ?? "stored",
    columns: value.columns,
  };

  try {
    storage.setItem(taskCollectionPreferencesStorageKey(location), JSON.stringify(envelope));
    if (typeof window !== "undefined" && storage === browserStorage()) {
      queueMicrotask(() => window.dispatchEvent(new Event(TASK_COLLECTION_PREFERENCES_CHANGED)));
    }
    // Dual-write during migration so older builds using the same worktree keep
    // reading the latest presentation state.
    if (location.legacyViewStorageKey) {
      storage.setItem(location.legacyViewStorageKey, JSON.stringify(value.viewState));
    }
    if (location.legacyColumnsStorageKey) {
      storage.setItem(location.legacyColumnsStorageKey, JSON.stringify(value.columns));
    }
  } catch {
    // Preferences are an enhancement; storage denial must not break the list.
  }
}

export function loadTaskCollectionPreferences<TViewState, TColumn extends string>({
  storage = browserStorage(),
  defaultViewState,
  defaultColumns,
  normalizeViewState,
  normalizeColumns,
  ...location
}: LoadTaskCollectionPreferenceOptions<TViewState, TColumn>): {
  viewState: TViewState;
  columns: TColumn[];
  migrated: boolean;
  source: "current" | "legacy" | "default";
} {
  if (!storage) {
    return { viewState: defaultViewState, columns: defaultColumns, migrated: false, source: "default" };
  }

  const current = parseStoredJson(storage, taskCollectionPreferencesStorageKey(location));
  if (isCurrentEnvelope<TViewState, TColumn>(current, location)) {
    return {
      viewState: normalizeViewState(current.viewState),
      columns: normalizeColumns(current.columns),
      migrated: false,
      source: current.viewStateSource === "default" ? "default" : "current",
    };
  }

  const legacyView = parseStoredJson(storage, location.legacyViewStorageKey);
  const legacyColumns = parseStoredJson(storage, location.legacyColumnsStorageKey);
  const hasLegacyState = legacyView !== null || legacyColumns !== null;
  const preferences = {
    viewState: legacyView === null ? defaultViewState : normalizeViewState(legacyView),
    columns: legacyColumns === null ? defaultColumns : normalizeColumns(legacyColumns),
  };

  if (hasLegacyState) {
    saveTaskCollectionPreferences(location, {
      ...preferences,
      viewStateSource: legacyView === null ? "default" : "stored",
    }, storage);
  }
  return {
    ...preferences,
    migrated: hasLegacyState,
    source: legacyView !== null ? "legacy" : "default",
  };
}
