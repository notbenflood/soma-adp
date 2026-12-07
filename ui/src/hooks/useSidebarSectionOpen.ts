import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { authApi } from "../api/auth";
import { queryKeys } from "../lib/queryKeys";

const UPDATED_EVENT = "paperclip:sidebar-section-updated";
type Section = "work" | "organization" | "agents" | "agents-visible" | "projects";

function readOpen(key: string | null): boolean {
  try {
    return !key || window.localStorage.getItem(key) !== "false";
  } catch {
    return true;
  }
}

/** Remember each accordion per company and user across browser sessions. */
export function useSidebarSectionOpen(section: Section, companyId: string | null | undefined) {
  const { data: session, isSuccess } = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });
  const userId = session?.user?.id ?? session?.session?.userId ?? "board";
  // Wait for identity resolution before reading or writing the local-trusted fallback.
  const key = companyId && isSuccess
    ? `paperclip.sidebarSection:${companyId}:${userId}:${section}`
    : null;
  const [state, setState] = useState(() => ({ key, open: readOpen(key) }));
  const open = state.key === key ? state.open : readOpen(key);

  useEffect(() => {
    setState({ key, open: readOpen(key) });
    const sync = () => setState({ key, open: readOpen(key) });
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) sync();
    };
    const onUpdate = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) sync();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(UPDATED_EVENT, onUpdate);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(UPDATED_EVENT, onUpdate);
    };
  }, [key]);

  const setOpen = useCallback((nextOpen: boolean) => {
    setState({ key, open: nextOpen });
    if (!key) return;
    try {
      window.localStorage.setItem(key, String(nextOpen));
    } catch {
      // Keep the accordion usable when browser storage is unavailable.
      return;
    }
    window.dispatchEvent(new CustomEvent(UPDATED_EVENT, { detail: key }));
  }, [key]);

  return [open, setOpen] as const;
}
