import { useEffect, useState } from "react";
import { loadTaskCollectionPreferences, saveTaskCollectionPreferences } from "../lib/task-collection-preferences";

/** Persist typed search separately from shared presentation preferences. */
export function useTaskCollectionSearch(input: {
  companyId: string | null | undefined; userId: string | null; collectionKey: string;
  projectId?: string; initialSearch?: string;
}) {
  const location = { companyId: input.companyId ?? "__unscoped__",
    collectionKey: `search:${JSON.stringify([input.collectionKey, input.projectId ?? null, input.userId])}` };
  const ready = Boolean(input.companyId && input.userId);
  const context = JSON.stringify([location.companyId, location.collectionKey, input.initialSearch]);
  const load = () => input.initialSearch ?? (ready ? loadTaskCollectionPreferences({
    ...location, defaultViewState: { search: "" }, defaultColumns: [],
    normalizeViewState: value => ({ search: value && typeof value === "object" && "search" in value && typeof value.search === "string" ? value.search : "" }),
    normalizeColumns: () => [],
  }).viewState.search : "");
  const [state, setState] = useState(() => ({ context, search: load() }));
  const search = state.context === context ? state.search : load();
  useEffect(() => {
    setState(previous => previous.context === context ? previous : { context, search: load() });
  }, [context, ready]);
  const save = (value: string) => {
    if (ready) saveTaskCollectionPreferences(location, { viewState: { search: value }, columns: [] });
  };
  // An explicit address-bar query is itself a selection, including ?q=.
  // Missing q never writes a default over the saved choice during hydration.
  useEffect(() => {
    if (input.initialSearch !== undefined) save(input.initialSearch);
  }, [context, ready]);
  const setSearch = (value: string) => { save(value); setState({ context, search: value }); };
  return [search, setSearch] as const;
}
