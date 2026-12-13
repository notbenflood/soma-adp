import { AGENT_FILTER_TABS } from "./agent-filter-tabs";

export type ContextualSidebarSurface =
  | "settings"
  | "apps"
  | "agent"
  | "routine"
  | "skills"
  | `plugin:${string}`;

export interface ShellRouteClassification {
  companySegments: string[];
  isTaskDetail: boolean;
  builtInContextualSurface: Exclude<ContextualSidebarSurface, `plugin:${string}`> | null;
}

export const MOBILE_SETTINGS_PATH = "/company/settings/navigation";

/** Legacy project-navigation destinations that now open a Settings page. */
export const PROJECT_NAV_SETTINGS_REDIRECTS = {
  projects: "/company/settings/projects",
  agents: "/company/settings/agents",
  skills: "/company/settings/skills",
  apps: "/company/settings/connectors",
  timeline: "/company/settings/timeline",
  costs: "/company/settings/costs",
  "activity/commentary": "/company/settings/commentary",
} as const;

const CONTEXTUAL_ORIGIN_KEY_PREFIX = "paperclip.contextualSidebar.origin";

export function getCompanyPathSegments(pathname: string, companyPrefix: string | undefined): string[] {
  if (!companyPrefix) return [];
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return [];
  if (segments[0]?.toUpperCase() !== companyPrefix.toUpperCase()) return [];
  return segments.slice(1);
}

export function classifyShellRoute(
  pathname: string,
  companyPrefix: string | undefined,
): ShellRouteClassification {
  const companySegments = getCompanyPathSegments(pathname, companyPrefix);
  const root = companySegments[0]?.toLowerCase();
  const isCompanySettings = root === "company" && ["settings", "export", "import"].includes(
    companySegments[1]?.toLowerCase() ?? "",
  );
  const agentSegment = companySegments[1]?.toLowerCase();
  const isAgentDetail = root === "agents"
    && Boolean(agentSegment)
    && agentSegment !== "new"
    && !["all", "active", "paused", "error", "builtin"].includes(agentSegment ?? "");
  const isRoutineDetail = root === "routines" && companySegments.length >= 2;
  const isSkillsSurface = root === "skills";

  return {
    companySegments,
    isTaskDetail: (root === "issues" || root === "chats") && companySegments.length >= 2,
    builtInContextualSurface: isCompanySettings
      ? "settings"
      : root === "apps" || root === "tools"
        ? "apps"
        : isAgentDetail
          ? "agent"
          : isRoutineDetail
            ? "routine"
            : isSkillsSurface
              ? "skills"
        : null,
  };
}

function contextualOriginStorageKey(surface: ContextualSidebarSurface, companyPrefix: string) {
  return `${CONTEXTUAL_ORIGIN_KEY_PREFIX}:${companyPrefix.toUpperCase()}:${surface}`;
}

function isCompanyPath(pathname: string, companyPrefix: string) {
  const first = pathname.split("/").filter(Boolean)[0];
  return first?.toUpperCase() === companyPrefix.toUpperCase();
}

export function rememberContextualSidebarOrigin({
  surface,
  companyPrefix,
  previousPathname,
}: {
  surface: ContextualSidebarSurface;
  companyPrefix: string;
  previousPathname: string;
}) {
  if (typeof window === "undefined" || !isCompanyPath(previousPathname, companyPrefix)) return;

  try {
    window.sessionStorage.setItem(
      contextualOriginStorageKey(surface, companyPrefix),
      previousPathname,
    );
  } catch {
    // Navigation still has a deterministic fallback when storage is unavailable.
  }
}

export function readContextualSidebarOrigin({
  surface,
  companyPrefix,
  fallbackTo,
}: {
  surface: ContextualSidebarSurface;
  companyPrefix: string | null | undefined;
  fallbackTo: string;
}) {
  if (typeof window === "undefined" || !companyPrefix) return fallbackTo;

  try {
    const stored = window.sessionStorage.getItem(contextualOriginStorageKey(surface, companyPrefix));
    return stored && isCompanyPath(stored, companyPrefix) ? stored : fallbackTo;
  } catch {
    return fallbackTo;
  }
}

const SETTINGS_RETURN_KEY = "paperclip.contextualSidebar.settingsReturn:v1:";

export function isSettingsSurface(pathname: string, companyPrefix: string, projectNavigationEnabled: boolean): boolean {
  const { companySegments, builtInContextualSurface } = classifyShellRoute(pathname, companyPrefix);
  const segments = companySegments.map((segment) => segment.toLowerCase());
  const [section, page] = segments;
  const route = segments.join("/");
  if (builtInContextualSurface === "settings" || section === "settings" || route === "org") return true;
  if (section === "instance" && page === "settings") return true;
  if (!projectNavigationEnabled) return false;

  return builtInContextualSurface === "apps"
    || Object.hasOwn(PROJECT_NAV_SETTINGS_REDIRECTS, route)
    || (section === "agents" && segments.length === 2 && AGENT_FILTER_TABS.some((tab) => tab === page));
}

export function validSettingsReturnLocation(path: string, companyPrefix: string, projectNavigationEnabled = false): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || /[\\\u0000-\u0020]/.test(path)) return false;
  try {
    const url = new URL(path, "https://paperclip.invalid");
    const decoded = decodeURIComponent(url.pathname);
    return url.origin === "https://paperclip.invalid"
      && isCompanyPath(decoded, companyPrefix)
      && !decoded.includes("\\")
      && !/(?:^|\/)auth(?:\/|$)/i.test(decoded)
      && !isSettingsSurface(decoded, companyPrefix, projectNavigationEnabled);
  } catch { return false; }
}

export function rememberSettingsReturnLocation(scope: string, prefix: string, path: string, projectNavigationEnabled: boolean) {
  if (!validSettingsReturnLocation(path, prefix, projectNavigationEnabled)) return;
  try { window.sessionStorage.setItem(SETTINGS_RETURN_KEY + scope, path); window.dispatchEvent(new Event("paperclip:settings-return")); } catch {}
}

export function clearSettingsReturnLocation(scope: string) {
  try { window.sessionStorage.removeItem(SETTINGS_RETURN_KEY + scope); window.dispatchEvent(new Event("paperclip:settings-return")); } catch {}
}

export function readSettingsReturnLocation(scope: string | null, prefix: string | undefined, projectNavigationEnabled: boolean): string {
  const fallback = prefix ? `/${prefix}/inbox` : "/inbox";
  if (!scope || !prefix) return fallback;
  try {
    const path = window.sessionStorage.getItem(SETTINGS_RETURN_KEY + scope);
    return path && validSettingsReturnLocation(path, prefix, projectNavigationEnabled) ? path : fallback;
  } catch { return fallback; }
}
