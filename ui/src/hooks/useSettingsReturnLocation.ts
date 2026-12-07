import { useEffect, useRef, useSyncExternalStore } from "react";
import { useLocation } from "@/lib/router";
import { useCompany } from "@/context/CompanyContext";
import { useAccountIdentity } from "@/api/companies-query";
import { isSettingsSurface, readSettingsReturnLocation, rememberSettingsReturnLocation, clearSettingsReturnLocation } from "@/lib/shell-navigation";

/** Track entry once; Settings-to-Settings navigation never replaces the origin. */
export function useTrackSettingsReturnLocation(projectNavigationEnabled: boolean) {
  const location = useLocation();
  const { selectedCompany } = useCompany();
  const { userId, settled } = useAccountIdentity();
  const prefix = selectedCompany?.issuePrefix;
  const scope = settled && prefix ? `${userId ?? "board"}:${prefix}` : null;
  const previous = useRef<{ scope: string; path: string; settings: boolean } | null>(null);
  useEffect(() => {
    if (!scope || !prefix) return;
    const path = `${location.pathname}${location.search}${location.hash}`;
    const settings = isSettingsSurface(location.pathname, prefix, projectNavigationEnabled);
    if (previous.current && previous.current.scope !== scope) {
      clearSettingsReturnLocation(previous.current.scope);
      clearSettingsReturnLocation(scope);
    } else if (settings && previous.current && !previous.current.settings) {
      rememberSettingsReturnLocation(scope, prefix, previous.current.path, projectNavigationEnabled);
    }
    previous.current = { scope, path, settings };
  }, [scope, prefix, projectNavigationEnabled, location.pathname, location.search, location.hash]);
}

export function useSettingsReturnLocation(projectNavigationEnabled: boolean) {
  const { selectedCompany } = useCompany();
  const { userId, settled } = useAccountIdentity();
  const prefix = selectedCompany?.issuePrefix;
  const read = () => readSettingsReturnLocation(settled && prefix ? `${userId ?? "board"}:${prefix}` : null, prefix, projectNavigationEnabled);
  useSyncExternalStore(listener => {
    window.addEventListener("paperclip:settings-return", listener);
    return () => window.removeEventListener("paperclip:settings-return", listener);
  }, read, () => prefix ? `/${prefix}/inbox` : "/inbox");
  return read;
}
